/**
 * reorderSuggestionService.ts — Database service for predictive inventory reorder suggestions.
 *
 * Implements DentalPin predictive reorder model:
 * - Aggregates 90-day historical consumption from inventory_transactions.
 * - Computes daily usage, lead time demand, reorder point, and suggested order quantity.
 * - Kopeck-exact valuation of purchase orders.
 */

import {
	REORDER_COVER_DAYS,
	REORDER_LOOKBACK_DAYS,
	type ReorderItemInput,
	type ReorderSuggestionsResponse,
	computeReorderSuggestions,
	parseStrictFiniteNumber,
	resolveCostKopecks,
} from "@dental/shared";
import { eq } from "drizzle-orm";
import { requireSafeKopecksNumber } from "../core/safeJson.js";
import { withTenantReadCtx, type TenantDb } from "../db/rls.js";
import { inventoryItems } from "../db/schema.js";
import {
	DEFAULT_LEAD_TIME_DAYS,
	aggregateNetInventoryConsumption,
	aggregateOpenPurchaseOrderUnits,
	loadSupplierProcurementContext,
	resolveInventorySafetyStock,
} from "./inventory/inventoryConsumptionSql.js";

export class ReorderSuggestionService {
	/**
	 * Computes predictive reorder suggestions for an organization's inventory.
	 */
	static async getSuggestions(
		organizationId: string,
		options: {
			onlyNeedingReorder?: boolean;
			lookbackDays?: number;
			coverDays?: number;
			tx?: TenantDb;
		} = {},
	): Promise<ReorderSuggestionsResponse> {
		const lookbackDays = options.lookbackDays ?? REORDER_LOOKBACK_DAYS;
		const coverDays = options.coverDays ?? REORDER_COVER_DAYS;
		const cutoffDate = new Date(Date.now() - lookbackDays * 86_400_000);

		const loadData = async (tx: TenantDb) => {
			// 1. Fetch active inventory items (projected columns, bounded)
			const fetchedItems = await tx
				.select({
					id: inventoryItems.id,
					name: inventoryItems.name,
					category: inventoryItems.category,
					unit: inventoryItems.unit,
					stockQuantity: inventoryItems.stockQuantity,
					currentQty: inventoryItems.currentQty,
					minQty: inventoryItems.minQty,
					criticalThreshold: inventoryItems.criticalThreshold,
					pricePerUnit: inventoryItems.pricePerUnit,
					unitCostKopecks: inventoryItems.unitCostKopecks,
					pricePerUnitKopecks: inventoryItems.pricePerUnitKopecks,
				})
				.from(inventoryItems)
				.where(eq(inventoryItems.organizationId, organizationId))
				.limit(2000);

			if (fetchedItems.length === 0) {
				return {
					items: fetchedItems,
					consumptionMap: new Map<string, number>(),
					onOrderByItemId: new Map<string, number>(),
					supplierById: new Map<string, { id: string; name: string; leadTimeDays: number }>(),
					mappingByItemId: new Map<string, { supplierId: string; lastUnitCostKopecks: bigint }>(),
				};
			}

			// 2. Fetch net historical consumption (storno subtracted, SQL GROUP BY), open POs, and supplier lead times sequentially inside single PG18 tx
			const { primaryByItemId } = await aggregateNetInventoryConsumption(tx, organizationId, {
				primaryCutoffDate: cutoffDate,
			});
			const onOrderByItemId = await aggregateOpenPurchaseOrderUnits(tx, organizationId);
			const supplierContext = await loadSupplierProcurementContext(tx, organizationId);

			return {
				items: fetchedItems,
				consumptionMap: primaryByItemId,
				onOrderByItemId,
				supplierById: supplierContext.supplierById,
				mappingByItemId: supplierContext.mappingByItemId,
			};
		};

		const { items, consumptionMap, onOrderByItemId, supplierById, mappingByItemId } = options.tx
			? await loadData(options.tx)
			: await withTenantReadCtx(organizationId, loadData);

		if (items.length === 0) {
			return {
				summary: {
					totalItemsEvaluated: 0,
					itemsNeedingReorder: 0,
					totalSuggestedQuantity: 0,
					totalEstimatedCostKopecks: 0,
					totalEstimatedCostRub: 0,
				},
				suggestions: [],
			};
		}

		// 3. Build reorder inputs
		const inputs: ReorderItemInput[] = items.map((item) => {
			const stockQty = parseStrictFiniteNumber(item.currentQty ?? item.stockQuantity) ?? 0;
			const minQty = resolveInventorySafetyStock(item.criticalThreshold, item.minQty);
			const usage90d = consumptionMap.get(item.id) ?? 0;
			const onOrder = onOrderByItemId.get(item.id) ?? 0;
			const mapping = mappingByItemId.get(item.id);
			const supplier = mapping ? supplierById.get(mapping.supplierId) : undefined;
			const leadTimeDays = supplier?.leadTimeDays ?? DEFAULT_LEAD_TIME_DAYS;
			const resolvedCostKop =
				mapping && mapping.lastUnitCostKopecks > 0n
					? mapping.lastUnitCostKopecks
					: resolveCostKopecks(
							item.unitCostKopecks,
							undefined,
							item.pricePerUnitKopecks,
							item.pricePerUnit,
						);
			const unitCostKopecks =
				resolvedCostKop > 0n
					? requireSafeKopecksNumber(resolvedCostKop, "reorderSuggestionService.unitCostKopecks")
					: 0;

			return {
				inventoryItemId: item.id,
				itemName: item.name,
				category: item.category ?? "material",
				unit: item.unit ?? "шт",
				stockQuantity: stockQty,
				minQuantity: minQty,
				usage90d,
				onOrder,
				leadTimeDays,
				supplierId: supplier?.id ?? null,
				supplierName: supplier?.name ?? null,
				unitPriceRub: 0,
				unitPriceKopecks: unitCostKopecks,
			};
		});

		// 4. Compute suggestions via pure engine
		return computeReorderSuggestions(inputs, {
			lookbackDays,
			coverDays,
			...(options.onlyNeedingReorder !== undefined
				? { onlyNeedingReorder: options.onlyNeedingReorder }
				: {}),
		});
	}
}

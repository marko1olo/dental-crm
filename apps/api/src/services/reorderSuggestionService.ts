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
import { and, eq, gte, sql } from "drizzle-orm";
import { withTenantReadCtx, type TenantDb } from "../db/rls.js";
import { inventoryItems, inventoryTransactions } from "../db/schema.js";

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
				const emptyConsumptionRows: Array<{ itemId: string; totalConsumed: string }> = [];
				return {
					items: fetchedItems,
					consumptionRows: emptyConsumptionRows,
				};
			}

			// 2. Fetch 90-day historical consumption
			// Sum negative movements (consumption / auto-deductions)
			const fetchedConsumptionRows = await tx
				.select({
					itemId: sql<string>`coalesce(${inventoryTransactions.inventoryItemId}, ${inventoryTransactions.itemId})`,
					totalConsumed: sql<string>`sum(abs(cast(coalesce(${inventoryTransactions.qty}, ${inventoryTransactions.quantityChanged}, 0) as numeric)))`,
				})
				.from(inventoryTransactions)
				.where(
					and(
						eq(inventoryTransactions.organizationId, organizationId),
						gte(inventoryTransactions.createdAt, cutoffDate),
						sql`(cast(coalesce(${inventoryTransactions.qty}, ${inventoryTransactions.quantityChanged}, 0) as numeric) < 0 or ${inventoryTransactions.transactionType} in ('auto_deduct', 'consumption', 'writeoff', 'manual_writeoff'))`,
					),
				)
				.groupBy(
					sql`coalesce(${inventoryTransactions.inventoryItemId}, ${inventoryTransactions.itemId})`,
				);

			return { items: fetchedItems, consumptionRows: fetchedConsumptionRows };
		};

		const { items, consumptionRows } = options.tx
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

		const consumptionMap = new Map<string, number>();
		for (const row of consumptionRows) {
			if (row.itemId) {
				const parsedConsumed =
					row.totalConsumed === null || row.totalConsumed === undefined
						? 0
						: parseStrictFiniteNumber(row.totalConsumed);
				if (parsedConsumed === null) {
					throw new RangeError(`Invalid totalConsumed for item ${row.itemId}: ${String(row.totalConsumed)}`);
				}
				consumptionMap.set(row.itemId, parsedConsumed);
			}
		}

		// 3. Build reorder inputs
		const inputs: ReorderItemInput[] = items.map((item) => {
			const stockQty = Number(item.stockQuantity ?? item.currentQty ?? 0);
			const minQty = Number(item.minQty ?? item.criticalThreshold ?? 0);
			const usage90d = consumptionMap.get(item.id) ?? 0;
			const unitCostRub = Number(item.pricePerUnit ?? 0);
			const resolvedCostKop = resolveCostKopecks(
				item.unitCostKopecks,
				undefined,
				item.pricePerUnitKopecks,
				item.pricePerUnit,
			);
			const unitCostKopecks = resolvedCostKop > 0n ? Number(resolvedCostKop) : undefined;

			return {
				inventoryItemId: item.id,
				itemName: item.name,
				category: item.category ?? "material",
				unit: item.unit ?? "шт",
				stockQuantity: stockQty,
				minQuantity: minQty,
				usage90d,
				onOrder: 0, // open POs if supported
				leadTimeDays: 5, // default 5 days lead time
				supplierId: null,
				supplierName: null,
				unitPriceRub: unitCostRub,
				...(unitCostKopecks !== undefined ? { unitPriceKopecks: unitCostKopecks } : {}),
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

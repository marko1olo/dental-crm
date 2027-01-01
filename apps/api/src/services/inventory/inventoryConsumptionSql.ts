/**
 * inventoryConsumptionSql.ts — Single Source of Truth (SSOT) for signed net inventory consumption,
 * open purchase orders (`onOrder`), supplier procurement context, and threshold parsing.
 *
 * Prevents divergence between 30-day procurement forecast (`procurementForecastService`)
 * and 90-day predictive reorder suggestions (`ReorderSuggestionService`):
 * - Uses PostgreSQL `GROUP BY coalesce(inventory_item_id, item_id)` with `SUM(CASE ...)` and
 *   `FILTER (WHERE created_at >= ...)` so 4 GB RAM / HDD hosts never pull tens of thousands of raw
 *   transaction rows into Node.js memory.
 * - Uses `coalesce(quantity_changed, qty, 0)` so legacy positive `qty` rows on
 *   `emergency_overdraft` / `auto_deduct` never turn into fake receipts.
 * - Counts all consumption transaction types identically across both engines.
 * - Subtracts `storno` reversals so cancelled write-offs never inflate reorder demand.
 */

import { parseStrictFiniteNumber } from "@dental/shared";
import { and, asc, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { TenantDb } from "../../db/rls.js";
import {
	inventorySuppliers,
	inventoryTransactions,
	purchaseOrderItems,
	purchaseOrders,
	supplierSkuMappings,
} from "../../db/schema.js";
import { createApiLogger } from "../../observability/logger.js";

const logger = createApiLogger("inventoryConsumptionSql");

export const DEFAULT_LEAD_TIME_DAYS = 5;

export function multiplyAbsDecimalQtyByKopecksBigInt(
	rawQty: string | number | null | undefined,
	unitCostKop: bigint,
): bigint {
	if (rawQty === null || rawQty === undefined || unitCostKop <= 0n) return 0n;
	let decimalStr: string;
	if (typeof rawQty === "number") {
		if (!Number.isFinite(rawQty) || rawQty === 0) return 0n;
		decimalStr = Math.abs(rawQty).toFixed(6);
	} else {
		const trimmed = rawQty.trim().replace(/^[+-]/, "");
		if (trimmed.length === 0) return 0n;
		decimalStr = trimmed;
	}
	const match = /^(\d+)(?:\.(\d+))?$/.exec(decimalStr);
	if (!match) return 0n;
	const intPart = match[1] ?? "0";
	const fracPart = match[2] ?? "";
	const scaledQty = BigInt(`${intPart}${fracPart}`);
	if (scaledQty === 0n) return 0n;
	const scale = 10n ** BigInt(fracPart.length);
	return (unitCostKop * scaledQty + scale / 2n) / scale;
}

export const INVENTORY_CONSUMPTION_TX_TYPES = [
	"auto_deduct",
	"consumption",
	"writeoff",
	"write_off",
	"manual_writeoff",
	"emergency_overdraft",
	"shift_batch_deduction",
	"treatment_consumable",
	"usage",
] as const;

export const INVENTORY_REVERSAL_TX_TYPES = ["storno"] as const;

export const OPEN_PURCHASE_ORDER_STATUSES = [
	"sent",
	"partially_received",
] as const;

const CONSUMPTION_TYPE_SET: ReadonlySet<string> = new Set(INVENTORY_CONSUMPTION_TX_TYPES);
const REVERSAL_TYPE_SET: ReadonlySet<string> = new Set(INVENTORY_REVERSAL_TX_TYPES);

/**
 * Computes signed delta contribution to net consumption for a single inventory transaction row.
 * Mirrors the exact PostgreSQL `CASE` expression in `aggregateNetInventoryConsumption` 1:1.
 * Positive returned value = consumed units; negative returned value = reversed (`storno`) units.
 * Returns 0 for receipts and unrelated positive adjustments.
 */
export function computeNetConsumptionDelta(
	transactionType: string,
	signedQuantity: number,
): number {
	if (!Number.isFinite(signedQuantity) || signedQuantity === 0) {
		return 0;
	}
	if (REVERSAL_TYPE_SET.has(transactionType)) {
		return -Math.abs(signedQuantity);
	}
	if (CONSUMPTION_TYPE_SET.has(transactionType) || signedQuantity < 0) {
		return Math.abs(signedQuantity);
	}
	return 0;
}

/**
 * Resolves effective non-negative safety stock / reorder threshold identically in both engines.
 */
export function resolveInventorySafetyStock(
	criticalThreshold: unknown,
	minQty: unknown,
): number {
	const parsedCritical = parseStrictFiniteNumber(criticalThreshold);
	const parsedMinQty = parseStrictFiniteNumber(minQty);
	if (parsedCritical !== null && parsedCritical > 0) {
		return parsedCritical;
	}
	if (parsedMinQty !== null && parsedMinQty > 0) {
		return parsedMinQty;
	}
	return 0;
}

export interface AggregatedInventoryConsumption {
	readonly primaryByItemId: Map<string, number>;
	readonly secondaryByItemId: Map<string, number>;
}

/**
 * Aggregates signed net inventory consumption directly inside PostgreSQL 18 using `GROUP BY`
 * (optionally computing a shorter secondary lookback window in the same single scan via `FILTER`).
 * Bounded by `LIMIT` to protect 4 GB RAM / HDD hosts from unbounded result sets.
 */
export async function aggregateNetInventoryConsumption(
	tx: TenantDb,
	organizationId: string,
	params: {
		readonly primaryCutoffDate: Date;
		readonly secondaryCutoffDate?: Date | undefined;
		readonly maxItems?: number | undefined;
	},
): Promise<AggregatedInventoryConsumption> {
	const maxItems = params.maxItems ?? 5000;
	const outerTx = alias(inventoryTransactions, "tx_outer");
	const itemIdExpr = sql<string>`coalesce(${outerTx.inventoryItemId}, ${outerTx.itemId})`;
	const signedQtyExpr = sql`cast(coalesce(${outerTx.quantityChanged}, ${outerTx.qty}, 0) as numeric)`;
	const reversalSqlList = sql.join(
		INVENTORY_REVERSAL_TX_TYPES.map((t) => sql`${t}`),
		sql`, `,
	);
	const consumptionSqlList = sql.join(
		INVENTORY_CONSUMPTION_TX_TYPES.map((t) => sql`${t}`),
		sql`, `,
	);
	const relevantSqlList = sql.join(
		[...INVENTORY_CONSUMPTION_TX_TYPES, ...INVENTORY_REVERSAL_TX_TYPES].map((t) => sql`${t}`),
		sql`, `,
	);

	// NOTE (schema limitation — DDL 0365+ candidate): inventory_transactions has no parent_transaction_id FK.
	// When visitId IS NULL: if metadata->>'reversedTransactionId' is present, check that original write-off's created_at;
	// otherwise manual unlinked storno still subtracts within the cutoff window until parent_transaction_id DDL lands.
	const buildDeltaCaseExpr = (cutoffDate: Date) => sql`CASE
		WHEN ${outerTx.transactionType} IN (${reversalSqlList}) THEN
			CASE
				WHEN ${outerTx.visitId} IS NOT NULL THEN
					CASE
						WHEN EXISTS (
							SELECT 1 FROM inventory_transactions AS orig
							WHERE orig.organization_id = ${organizationId}::uuid
								AND orig.visit_id = "tx_outer"."visit_id"
								AND coalesce(orig.inventory_item_id, orig.item_id) = coalesce("tx_outer"."inventory_item_id", "tx_outer"."item_id")
								AND orig.created_at >= ${cutoffDate}
								AND orig.transaction_type NOT IN (${reversalSqlList})
								AND (orig.transaction_type IN (${consumptionSqlList}) OR cast(coalesce(orig.quantity_changed, orig.qty, 0) as numeric) < 0)
						) THEN -ABS(${signedQtyExpr})
						ELSE 0
					END
				WHEN ("tx_outer"."metadata"->>'reversedTransactionId') IS NOT NULL THEN
					CASE
						WHEN EXISTS (
							SELECT 1 FROM inventory_transactions AS orig
							WHERE orig.organization_id = ${organizationId}::uuid
								AND orig.id::text = ("tx_outer"."metadata"->>'reversedTransactionId')
								AND orig.created_at >= ${cutoffDate}
						) THEN -ABS(${signedQtyExpr})
						ELSE 0
					END
				ELSE -ABS(${signedQtyExpr})
			END
		WHEN ${outerTx.transactionType} IN (${consumptionSqlList}) OR ${signedQtyExpr} < 0 THEN ABS(${signedQtyExpr})
		ELSE 0
	END`;

	const primaryDeltaCaseExpr = buildDeltaCaseExpr(params.primaryCutoffDate);
	const secondaryExpr = params.secondaryCutoffDate
		? sql<string | null>`COALESCE(SUM(${buildDeltaCaseExpr(params.secondaryCutoffDate)}) FILTER (WHERE ${outerTx.createdAt} >= ${params.secondaryCutoffDate}), 0)::text`
		: sql<string | null>`NULL`;

	const rows = await tx
		.select({
			targetItemId: itemIdExpr,
			primaryNet: sql<string>`COALESCE(SUM(${primaryDeltaCaseExpr}), 0)::text`,
			secondaryNet: secondaryExpr,
		})
		.from(outerTx)
		.where(
			and(
				eq(outerTx.organizationId, organizationId),
				gte(outerTx.createdAt, params.primaryCutoffDate),
				sql`${itemIdExpr} IS NOT NULL`,
				sql`(${signedQtyExpr} < 0 OR ${outerTx.transactionType} IN (${relevantSqlList}))`,
			),
		)
		.groupBy(itemIdExpr)
		.orderBy(itemIdExpr)
		.limit(maxItems);

	const primaryByItemId = new Map<string, number>();
	const secondaryByItemId = new Map<string, number>();

	for (const row of rows) {
		const targetId = row.targetItemId;
		if (!targetId) continue;

		const parsedPrimary = parseStrictFiniteNumber(row.primaryNet);
		if (parsedPrimary === null) {
			logger.warn(
				{ organizationId, inventoryItemId: targetId, rawValue: row.primaryNet },
				"[inventoryConsumptionSql] Failed to parse aggregated primary consumption",
			);
		} else if (parsedPrimary > 0) {
			primaryByItemId.set(targetId, parsedPrimary);
		}

		if (params.secondaryCutoffDate && row.secondaryNet !== null) {
			const parsedSecondary = parseStrictFiniteNumber(row.secondaryNet);
			if (parsedSecondary === null) {
				logger.warn(
					{ organizationId, inventoryItemId: targetId, rawValue: row.secondaryNet },
					"[inventoryConsumptionSql] Failed to parse aggregated secondary consumption",
				);
			} else if (parsedSecondary > 0) {
				secondaryByItemId.set(targetId, parsedSecondary);
			}
		}
	}

	return { primaryByItemId, secondaryByItemId };
}

/**
 * Aggregates currently open on-order base units from `sent` / `partially_received` purchase orders.
 * Shared across both procurement engines so `onOrder` never diverges.
 */
export async function aggregateOpenPurchaseOrderUnits(
	tx: TenantDb,
	organizationId: string,
	options?: { readonly maxItems?: number | undefined },
): Promise<Map<string, number>> {
	const maxItems = options?.maxItems ?? 5000;
	const rows = await tx
		.select({
			inventoryItemId: purchaseOrderItems.inventoryItemId,
			onOrderUnits: sql<string>`COALESCE(SUM(GREATEST(0, ${purchaseOrderItems.orderedBaseUnits} - ${purchaseOrderItems.receivedBaseUnits})), 0)::text`,
		})
		.from(purchaseOrderItems)
		.innerJoin(
			purchaseOrders,
			and(
				eq(purchaseOrders.id, purchaseOrderItems.purchaseOrderId),
				eq(purchaseOrders.organizationId, purchaseOrderItems.organizationId),
			),
		)
		.where(
			and(
				eq(purchaseOrderItems.organizationId, organizationId),
				inArray(purchaseOrders.status, [...OPEN_PURCHASE_ORDER_STATUSES]),
			),
		)
		.groupBy(purchaseOrderItems.inventoryItemId)
		.orderBy(asc(purchaseOrderItems.inventoryItemId))
		.limit(maxItems);

	const onOrderByItemId = new Map<string, number>();
	for (const row of rows) {
		const parsed = parseStrictFiniteNumber(row.onOrderUnits);
		if (parsed === null) {
			logger.warn(
				{
					organizationId,
					inventoryItemId: row.inventoryItemId,
					rawValue: row.onOrderUnits,
				},
				"[inventoryConsumptionSql] Failed to parse aggregated onOrder quantity",
			);
			continue;
		}
		if (parsed > 0) {
			onOrderByItemId.set(row.inventoryItemId, parsed);
		}
	}
	return onOrderByItemId;
}

export interface SupplierProcurementContext {
	readonly supplierById: Map<string, typeof inventorySuppliers.$inferSelect>;
	readonly mappingByItemId: Map<string, typeof supplierSkuMappings.$inferSelect>;
}

/**
 * Loads active suppliers and latest SKU mappings with explicit bounds for 4 GB RAM / HDD hosts.
 */
export async function loadSupplierProcurementContext(
	tx: TenantDb,
	organizationId: string,
	options?: {
		readonly supplierIdFilter?: string | undefined;
		readonly maxSuppliers?: number | undefined;
		readonly maxMappings?: number | undefined;
	},
): Promise<SupplierProcurementContext> {
	const maxSuppliers = options?.maxSuppliers ?? 2000;
	const maxMappings = options?.maxMappings ?? 5000;

	const suppliers = await tx
		.select()
		.from(inventorySuppliers)
		.where(
			and(
				eq(inventorySuppliers.organizationId, organizationId),
				eq(inventorySuppliers.isActive, true),
			),
		)
		.orderBy(asc(inventorySuppliers.createdAt), asc(inventorySuppliers.id))
		.limit(maxSuppliers);

	const mappings = await tx
		.select()
		.from(supplierSkuMappings)
		.where(eq(supplierSkuMappings.organizationId, organizationId))
		.orderBy(desc(supplierSkuMappings.lastMatchedAt), asc(supplierSkuMappings.id))
		.limit(maxMappings);

	const supplierById = new Map(suppliers.map((s) => [s.id, s]));
	const mappingByItemId = new Map<string, typeof supplierSkuMappings.$inferSelect>();
	for (const m of mappings) {
		if (options?.supplierIdFilter && m.supplierId !== options.supplierIdFilter) {
			continue;
		}
		if (!mappingByItemId.has(m.inventoryItemId)) {
			mappingByItemId.set(m.inventoryItemId, m);
		}
	}

	return { supplierById, mappingByItemId };
}

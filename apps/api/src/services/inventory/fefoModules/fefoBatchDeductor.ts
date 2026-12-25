/**
 * @file fefoBatchDeductor.ts
 * Списание требуемого объема материала с активных партий stock_batches по алгоритму FEFO (Мандат 8b).
 */

import { resolveCostKopecks } from "@dental/shared";
import { isExpiredInClinicTimeZone } from "@dental/shared/time/clinicTime";
import { and, eq } from "drizzle-orm";
import { stockBatches } from "../../../db/schema/inventory.js";
import type { DbTransaction, FefoBatchUsage } from "./types.js";
import type { InventoryTransactionInsert } from "./auditLogging.js";

export async function deductFromActiveBatches(
	tx: DbTransaction,
	params: {
		readonly organizationId: string;
		readonly itemId: string;
		readonly activeBatches: Array<typeof stockBatches.$inferSelect>;
		readonly requiredQty: number;
		readonly warehouseId?: string | null;
		readonly visitId?: string | null;
		readonly userId?: string | null;
		readonly transactionType: string;
		readonly notes?: string | null;
		readonly defaultUnitCostRub?: string | null;
		readonly defaultUnitCostKopecks?: number | bigint | null | undefined;
		readonly metadata?: Record<string, unknown> | null | undefined;
		readonly timeZone?: string | null | undefined;
		readonly now?: Date | undefined;
	},
) {
	let needed = Number(params.requiredQty.toFixed(3));
	const batchesUsed: FefoBatchUsage[] = [];
	const batchTransactions: InventoryTransactionInsert[] = [];
	const referenceNow = params.now ?? new Date();

	for (const batch of params.activeBatches) {
		if (needed <= 0) break;
		if (
			batch.expirationDate &&
			isExpiredInClinicTimeZone(batch.expirationDate, params.timeZone, referenceNow)
		) {
			continue;
		}
		const remaining = Number(batch.remainingQty);
		if (!Number.isFinite(remaining) || remaining <= 0) continue;

		const take = Number(Math.min(remaining, needed).toFixed(3));
		if (take <= 0) continue;
		const newRemaining = Math.max(0, Number((remaining - take).toFixed(3)));
		const isDepleted = newRemaining <= 0;

		await tx
			.update(stockBatches)
			.set({
				remainingQty: String(newRemaining),
				status: isDepleted ? "depleted" : "active",
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(stockBatches.id, batch.id),
					eq(stockBatches.organizationId, params.organizationId),
				),
			);

		batchesUsed.push({
			batchId: batch.id,
			batchNumber: batch.batchNumber,
			expirationDate: batch.expirationDate,
			quantityDeducted: take,
		});

		batchTransactions.push({
			organizationId: params.organizationId,
			visitId: params.visitId ?? null,
			itemId: params.itemId,
			inventoryItemId: params.itemId,
			batchId: batch.id,
			warehouseId: batch.warehouseId ?? params.warehouseId ?? null,
			qty: String(-take),
			quantityChanged: String(-take),
			unitCostKopecks: resolveCostKopecks(
				batch.purchasePricePerUnitKopecks,
				batch.purchasePricePerUnit,
				params.defaultUnitCostKopecks,
				params.defaultUnitCostRub,
			),
			transactionType: params.transactionType,
			isOverdraft: false,
			userId: params.userId ?? null,
			metadata: params.metadata ?? null,
			notes: params.notes ?? (params.visitId ? `Списание по визиту ${params.visitId} (партия ${batch.batchNumber})` : null),
		});

		needed = Math.max(0, Number((needed - take).toFixed(3)));
	}

	return { needed, batchesUsed, batchTransactions };
}

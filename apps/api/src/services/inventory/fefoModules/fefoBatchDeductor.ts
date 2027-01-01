/**
 * @file fefoBatchDeductor.ts
 * Списание требуемого объема материала с активных партий stock_batches по алгоритму FEFO (Мандат 8b).
 */

import { parseStrictRublesToKopecks } from "@dental/shared";
import { isExpiredInClinicTimeZone } from "@dental/shared/time/clinicTime";
import { and, eq } from "drizzle-orm";
import { stockBatches } from "../../../db/schema/inventory.js";
import type { DbTransaction, FefoBatchUsage } from "./types.js";
import type { InventoryTransactionInsert } from "./auditLogging.js";

function parseStrictDefaultUnitCostKopecks(
	val: bigint | number | string | null | undefined,
): bigint | null {
	if (val === null || val === undefined) return null;
	if (typeof val === "bigint") {
		if (val < 0n) {
			throw new RangeError("Себестоимость материала не может быть отрицательной.");
		}
		return val;
	}
	if (typeof val === "number") {
		if (!Number.isFinite(val) || !Number.isSafeInteger(val) || val < 0) {
			throw new RangeError(
				`Некорректное значение себестоимости в копейках: ${String(val)}. Передайте неотрицательное целое число копеек.`,
			);
		}
		return BigInt(val === 0 ? 0 : val);
	}
	const trimmed = val.trim();
	if (trimmed.length === 0) return null;
	if (/^-\d+$/.test(trimmed)) {
		throw new RangeError("Себестоимость материала не может быть отрицательной.");
	}
	if (/^\d+$/.test(trimmed)) {
		return BigInt(trimmed);
	}
	throw new RangeError(
		`Некорректное значение себестоимости в копейках: «${trimmed}». Передайте целое число копеек.`,
	);
}

function resolveStrictBatchUnitCostKopecks(
	batchKopecks: bigint | null | undefined,
	batchPriceRub: string | null | undefined,
	defaultCostKopecks: bigint | null,
): bigint {
	if (batchKopecks !== null && batchKopecks !== undefined) {
		if (batchKopecks < 0n) {
			throw new RangeError("Закупочная цена партии не может быть отрицательной.");
		}
		if (batchKopecks > 0n) {
			return batchKopecks;
		}
	}

	if (typeof batchPriceRub === "string" && batchPriceRub.trim().length > 0) {
		const parsedRubKop = parseStrictRublesToKopecks(batchPriceRub);
		if (parsedRubKop === null) {
			throw new RangeError(
				`Некорректная закупочная цена партии в рублях: «${batchPriceRub.trim()}».`,
			);
		}
		if (parsedRubKop < 0) {
			throw new RangeError("Закупочная цена партии не может быть отрицательной.");
		}
		// Явная цена "0" / "0.00" сохраняется как 0n (бесплатный образец), а не заменяется значением по умолчанию.
		return BigInt(parsedRubKop);
	}

	return defaultCostKopecks ?? 0n;
}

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
		readonly defaultUnitCostKopecks?: bigint | number | string | null | undefined;
		readonly metadata?: Record<string, unknown> | null | undefined;
		readonly timeZone?: string | null | undefined;
		readonly now?: Date | undefined;
	},
) {
	let needed = Number(params.requiredQty.toFixed(3));
	const batchesUsed: FefoBatchUsage[] = [];
	const batchTransactions: InventoryTransactionInsert[] = [];
	const referenceNow = params.now ?? new Date();
	const parsedDefaultCostKopecks = parseStrictDefaultUnitCostKopecks(
		params.defaultUnitCostKopecks,
	);
	let nextActiveBatch: { expirationDate: string | null; batchNumber: string } | null = null;

	for (const batch of params.activeBatches) {
		if (needed <= 0 && nextActiveBatch !== null) break;
		if (
			batch.expirationDate &&
			isExpiredInClinicTimeZone(batch.expirationDate, params.timeZone, referenceNow)
		) {
			continue;
		}
		const remaining = Number(batch.remainingQty);
		if (!Number.isFinite(remaining) || remaining <= 0) continue;

		if (needed <= 0) {
			nextActiveBatch = {
				expirationDate: batch.expirationDate,
				batchNumber: batch.batchNumber,
			};
			break;
		}

		const take = Number(Math.min(remaining, needed).toFixed(3));
		if (take <= 0) continue;
		const newRemaining = Math.max(0, Number((remaining - take).toFixed(3)));
		const isDepleted = newRemaining <= 0;
		if (!isDepleted && nextActiveBatch === null) {
			nextActiveBatch = {
				expirationDate: batch.expirationDate,
				batchNumber: batch.batchNumber,
			};
		}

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
			unitCostKopecks: resolveStrictBatchUnitCostKopecks(
				batch.purchasePricePerUnitKopecks,
				batch.purchasePricePerUnit,
				parsedDefaultCostKopecks,
			),
			transactionType: params.transactionType,
			isOverdraft: false,
			userId: params.userId ?? null,
			metadata: params.metadata ?? null,
			notes: params.notes ?? (params.visitId ? `Списание по визиту ${params.visitId} (партия ${batch.batchNumber})` : null),
		});

		needed = Math.max(0, Number((needed - take).toFixed(3)));
	}

	return { needed, batchesUsed, batchTransactions, nextActiveBatch };
}

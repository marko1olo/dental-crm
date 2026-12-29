/**
 * consumableFefoAllocator.ts — Layer 1: FEFO (First Expired, First Out) batch selection,
 * write-off cost calculation in integer kopecks, and Mandate 8e soft-overdraft response builders.
 */

import {
	formatKopecksToRubles,
	kopecksToNumericString,
	parseKopecks,
	rublesToKopecks,
} from "@dental/shared";
import { InsufficientStockError } from "../../../services/treatmentConsumablesService.js";
import type {
	FefoAllocatedBatchSlice,
	FefoAllocationSummary,
	FefoBatchCandidate,
	SoftOverdraftContext,
	SoftOverdraftFallbackResponse,
} from "./types.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";

const fefoAllocatorLog = createApiLogger("consumableFefoAllocator");

/**
 * Converts a ruble amount (number or numeric string) into integer kopecks without IEEE-754 drift.
 */
export function rubToKopecks(rub: number | string | null | undefined): number {
	if (rub === null || rub === undefined || rub === "") return 0;
	if (typeof rub === "string") {
		try {
			return parseKopecks(rub);
		} catch (err: unknown) {
			fefoAllocatorLog.warn(
				{ err: safeLogError(err), rub },
				"Failed to parse ruble string in FEFO allocator, defaulting to 0",
			);
			return 0;
		}
	}
	if (!Number.isFinite(rub) || rub < 0) return 0;
	return rublesToKopecks(rub);
}

/**
 * Formats integer kopecks back into a canonical ruble decimal string ("123.45").
 */
export function kopecksToRubString(kopecks: number): string {
	if (!Number.isFinite(kopecks)) return "0.00";
	return kopecksToNumericString(BigInt(Math.round(kopecks)));
}

/**
 * Calculates the write-off cost in integer kopecks for a given quantity and unit cost in kopecks.
 */
export function calculateWriteOffCostKopecks(
	quantity: number,
	unitCostKopecks: number,
): number {
	if (!Number.isFinite(quantity) || quantity <= 0) return 0;
	if (!Number.isFinite(unitCostKopecks) || unitCostKopecks <= 0) return 0;
	return Math.round(quantity * unitCostKopecks);
}

/**
 * Compares two FEFO batch candidates by earliest expirationDate ASC, then createdAt ASC, then batchId ASC.
 * Batches without an expiration date are placed after dated batches.
 */
export function compareFefoBatches(a: FefoBatchCandidate, b: FefoBatchCandidate): number {
	const expA = a.expirationDate ? String(a.expirationDate).trim() : null;
	const expB = b.expirationDate ? String(b.expirationDate).trim() : null;

	if (expA && expB && expA !== expB) {
		return expA.localeCompare(expB);
	}
	if (expA && !expB) return -1;
	if (!expA && expB) return 1;

	const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
	const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
	if (Number.isFinite(timeA) && Number.isFinite(timeB) && timeA !== timeB) {
		return timeA - timeB;
	}

	return a.batchId.localeCompare(b.batchId);
}

/**
 * Pure FEFO (First Expired, First Out) batch allocator and kopeck cost calculator.
 * Selects batches with earliest expiration dates first, computes exact write-off cost in kopecks,
 * and evaluates unbatched fallback or soft-overdraft deficit (Mandate 8e).
 */
export function allocateFefoBatches(params: {
	inventoryItemId: string;
	requiredQty: number;
	batches: FefoBatchCandidate[];
	totalCardStockQty?: number | string | null | undefined;
	fallbackUnitCostRub?: number | string | null | undefined;
	fallbackUnitCostKopecks?: number | null | undefined;
}): FefoAllocationSummary {
	const {
		inventoryItemId,
		requiredQty,
		batches,
		totalCardStockQty,
		fallbackUnitCostRub,
		fallbackUnitCostKopecks,
	} = params;

	const defaultUnitCostKopecks =
		fallbackUnitCostKopecks != null && Number.isFinite(fallbackUnitCostKopecks)
			? Math.max(0, Math.round(fallbackUnitCostKopecks))
			: rubToKopecks(fallbackUnitCostRub);

	if (!Number.isFinite(requiredQty) || requiredQty <= 0) {
		return {
			inventoryItemId,
			requiredQty: 0,
			allocatedFromBatchesQty: 0,
			unbatchedFallbackQty: 0,
			deficitQty: 0,
			isOverdraft: false,
			totalCostKopecks: 0,
			totalCostRub: "0.00",
			slices: [],
		};
	}

	const sortedBatches = [...batches].sort(compareFefoBatches);
	let needed = Number(requiredQty.toFixed(4));
	let allocatedFromBatchesQty = 0;
	let totalCostKopecks = 0;
	const slices: FefoAllocatedBatchSlice[] = [];

	for (const batch of sortedBatches) {
		if (needed <= 0) break;
		const remaining = Number(batch.remainingQty);
		if (!Number.isFinite(remaining) || remaining <= 0) continue;

		const take = Number(Math.min(remaining, needed).toFixed(4));
		if (take <= 0) continue;

		const remainingAfter = Number(Math.max(0, remaining - take).toFixed(3));
		const batchUnitCostKopecks =
			batch.unitCostKopecks != null && Number.isFinite(batch.unitCostKopecks)
				? Math.max(0, Math.round(batch.unitCostKopecks))
				: batch.unitCostRub != null
					? rubToKopecks(batch.unitCostRub)
					: defaultUnitCostKopecks;

		const sliceCostKopecks = calculateWriteOffCostKopecks(take, batchUnitCostKopecks);

		slices.push({
			batchId: batch.batchId,
			batchNumber: batch.batchNumber,
			expirationDate: batch.expirationDate ?? null,
			quantityDeducted: take,
			remainingAfter,
			depleted: remainingAfter <= 0,
			unitCostKopecks: batchUnitCostKopecks,
			totalSliceCostKopecks: sliceCostKopecks,
			warehouseId: batch.warehouseId ?? null,
		});

		allocatedFromBatchesQty = Number((allocatedFromBatchesQty + take).toFixed(4));
		totalCostKopecks += sliceCostKopecks;
		needed = Number((needed - take).toFixed(4));
	}

	let unbatchedFallbackQty = 0;
	let deficitQty = 0;

	if (needed > 0) {
		const cardStock =
			totalCardStockQty != null && Number.isFinite(Number(totalCardStockQty))
				? Number(totalCardStockQty)
				: allocatedFromBatchesQty;
		const availableUnbatched = Math.max(0, Number((cardStock - allocatedFromBatchesQty).toFixed(4)));
		unbatchedFallbackQty = Number(Math.min(needed, availableUnbatched).toFixed(4));
		deficitQty = Number(Math.max(0, needed - unbatchedFallbackQty).toFixed(4));

		// Cost of unbatched + overdraft units is valued at the item's fallback unit cost in kopecks
		totalCostKopecks += calculateWriteOffCostKopecks(
			unbatchedFallbackQty + deficitQty,
			defaultUnitCostKopecks,
		);
	}

	return {
		inventoryItemId,
		requiredQty,
		allocatedFromBatchesQty,
		unbatchedFallbackQty,
		deficitQty,
		isOverdraft: deficitQty > 0,
		totalCostKopecks,
		totalCostRub: kopecksToRubString(totalCostKopecks),
		slices,
	};
}

/**
 * Checks if a caught error represents an InsufficientStockError from the warehouse layer.
 */
export function isInsufficientStockError(err: unknown): boolean {
	if (!err || typeof err !== "object") return false;
	return (
		err instanceof InsufficientStockError ||
		Reflect.get(err, "error") === "InsufficientStock" ||
		Reflect.get(err, "name") === "InsufficientStockError" ||
		Reflect.get(err, "code") === "InsufficientStock"
	);
}

/**
 * Builds the non-blocking HTTP 200 soft-overdraft payload (Mandate 8e: Doctor Autonomy).
 * Preserves 1:1 exact messages for visit, tooth_treatment, and emergency_writeoff contexts.
 */
export function buildSoftOverdraftResponse(
	err: unknown,
	context: SoftOverdraftContext,
): SoftOverdraftFallbackResponse {
	const itemErr = err && typeof err === "object" ? err : null;
	const rawItemId = itemErr ? Reflect.get(itemErr, "inventoryItemId") : undefined;
	const rawItemName = itemErr ? Reflect.get(itemErr, "inventoryItemName") : undefined;
	const rawAvail = itemErr ? Reflect.get(itemErr, "availableStock") : undefined;
	const rawReq = itemErr ? Reflect.get(itemErr, "requiredStock") : undefined;
	const invItemId = typeof rawItemId === "string" ? rawItemId : "unknown";
	const invItemName = typeof rawItemName === "string" ? rawItemName : "Материал";
	const avail = Number(rawAvail ?? 0);
	const req = Number(rawReq ?? 1);

	let warning: string;
	let itemWarningMessage: string;

	if (context === "visit") {
		warning = `Недостаточно остатков на складе по материалу «${invItemName}» (в наличии ${avail}, требовалось ${req}). Списание прошло в минус — приём можно продолжать.`;
		itemWarningMessage = `Недостаточно остатков по материалу «${invItemName}» (в наличии ${avail}, требовалось ${req}) — списание прошло в минус.`;
	} else if (context === "tooth_treatment") {
		warning = `Недостаточно остатков на складе по материалу «${invItemName}» (в наличии ${avail}, требовалось ${req}). Списание прошло в минус — процедуру можно продолжать.`;
		itemWarningMessage = `Недостаточно остатков по материалу «${invItemName}» (в наличии ${avail}, требовалось ${req}) — списание прошло в минус.`;
	} else {
		warning = `Недостаточно остатков на складе по материалу «${invItemName}» (в наличии ${avail}, требовалось ${req}). Списание прошло в минус — операцию можно продолжать.`;
		itemWarningMessage = `Недостаточно остатков по материалу «${invItemName}» (в наличии ${avail}, требовалось ${req}) — списание прошло в минус.`;
	}

	return {
		success: true,
		isOverdraft: true,
		warning,
		inventoryItemId: invItemId,
		inventoryItemName: invItemName,
		availableStock: avail,
		requiredStock: req,
		deductions: [],
		warnings: [
			{
				type: "out_of_stock",
				itemId: invItemId,
				itemName: invItemName,
				message: itemWarningMessage,
				currentStock: avail - req,
				criticalThreshold: 0,
			},
		],
	};
}

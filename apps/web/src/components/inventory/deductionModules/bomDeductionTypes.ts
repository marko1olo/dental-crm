/**
 * bomDeductionTypes.ts — Типы данных и интерфейсы движка автосписания технологических карт (BOM).
 */

import type { InventoryItem } from "../inventoryDataMappers.js";
import type { BatchCandidate } from "./bomBatchMatcher.js";
import type { OverdraftAlertPayload } from "./bomDeductionValidator.js";

export interface NormalizedRenderedService {
	readonly serviceCode: string;
	readonly serviceTitle: string;
	readonly quantity: number;
	readonly toothNumber: number | null;
}

export interface PerformAutoVisitBomDeductionOptions {
	readonly visitId: string;
	readonly visitNumber?: string | undefined;
	readonly patientId: string;
	readonly patientFullName?: string | undefined;
	readonly doctorId: string;
	readonly doctorFullName?: string | undefined;
	readonly visitDate?: string | undefined;
	readonly chairId?: string | undefined;
	readonly cabinetId?: string | undefined;
	readonly cabinetName?: string | undefined;
	readonly renderedServices: ReadonlyArray<{
		readonly serviceCode?: string | undefined;
		readonly code?: string | undefined;
		readonly name?: string | undefined;
		readonly serviceTitle?: string | undefined;
		readonly title?: string | undefined;
		readonly quantity?: number | undefined;
		readonly toothNumber?: number | string | null | undefined;
	}>;
	readonly warehouseItems?: readonly (InventoryItem & {
		readonly cabinetId?: string | undefined;
		readonly chairId?: string | undefined;
		readonly locationId?: string | undefined;
	})[] | undefined;
	readonly batches?: readonly BatchCandidate[] | undefined;
	readonly currentStockMap?: Record<string, number> | undefined;
	readonly allowOverdraft?: boolean | undefined;
	readonly includeStandardPpe?: boolean | undefined;
	readonly organizationId?: string | undefined;
	readonly fetchFn?: typeof fetch | undefined;
	readonly onToast?: ((message: string, type: "success" | "warning" | "info" | "error") => void) | undefined;
	readonly onOverdraftAlert?: ((alert: OverdraftAlertPayload) => void) | undefined;
	readonly onExpiredBatchBlocked?: ((warning: {
		readonly batchNumber: string;
		readonly expiryDate: string;
		readonly alertMessage: string;
		readonly itemName: string;
	}) => void) | undefined;
}

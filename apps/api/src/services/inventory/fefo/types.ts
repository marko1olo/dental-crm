import type { SupplierPurchaseOrder } from "@dental/shared";
import type { db } from "../../../db/client.js";
import type { TenantDb } from "../../../db/rls.js";
import type { inventoryItems } from "../../../db/schema/inventory.js";

export type DbTransaction =
	| typeof db
	| Parameters<Parameters<typeof db.transaction>[0]>[0]
	| TenantDb;

export interface FefoBatchUsage {
	batchId: string;
	batchNumber: string;
	expirationDate: string;
	quantityDeducted: number;
}

export interface FefoDeductionResult {
	inventoryItemId: string;
	inventoryItemName: string;
	requiredQty: number;
	deductedQty: number;
	batchesUsed: FefoBatchUsage[];
	transactionIds?: string[] | undefined;
	isOverdraft: boolean;
	deficitQty: number;
	isNegativeStock?: boolean | undefined;
	requiresReplenishment?: boolean | undefined;
	warning?: string | undefined;
	purchaseOrder?: SupplierPurchaseOrder | null | undefined;
}

export interface ReceiveBatchInput {
	organizationId: string;
	inventoryItemId: string;
	warehouseId?: string | null | undefined;
	batchNumber: string;
	expirationDate: string;
	/** When true, expirationDate stores an internal PG18 NOT NULL placeholder rather than a supplier-confirmed expiry date. */
	expirationUnknown?: boolean | undefined;
	manufactureDate?: string | null | undefined;
	quantity: number;
	unit?: string | null | undefined;
	unitsPerPack?: number | null | undefined;
	purchasePricePerUnit?: number | null | undefined;
	purchasePricePerUnitKopecks?: number | bigint | null | undefined;
	barcode?: string | null | undefined;
	userId?: string | null | undefined;
	notes?: string | null | undefined;
}

export interface WriteOffScrapInput {
	organizationId: string;
	inventoryItemId: string;
	warehouseId?: string | null | undefined;
	batchId?: string | null | undefined;
	quantity: number;
	reason: "expired" | "scrap" | "quarantine" | "defect";
	actNumber: string;
	notes?: string | null | undefined;
	userId?: string | null | undefined;
}

export interface DeductFefoParams {
	organizationId: string;
	inventoryItemId: string;
	requiredQty: number;
	unit?: string | null | undefined;
	unitsPerPack?: number | null | undefined;
	warehouseId?: string | null | undefined;
	visitId?: string | null | undefined;
	userId?: string | null | undefined;
	allowOverdraft?: boolean | undefined;
	notes?: string | null | undefined;
	transactionType?: string | undefined;
	metadata?: Record<string, unknown> | null | undefined;
	now?: Date | undefined;
	prelockedItem?: typeof inventoryItems.$inferSelect | undefined;
	clinicTimeZone?: string | null | undefined;
}

export interface DeductForProcedureParams {
	organizationId: string;
	serviceId?: string | undefined;
	serviceIdOrCode?: string | undefined;
	serviceQuantity?: number | undefined;
	warehouseId?: string | null | undefined;
	visitId?: string | null | undefined;
	userId?: string | null | undefined;
	allowOverdraft?: boolean | undefined;
	transactionType?: string | undefined;
	notes?: string | undefined;
}

export type DeductForProcedureResult = FefoDeductionResult[] & {
	totalMaterials: number;
	hasOverdraft: boolean;
};

export interface WriteOffResult {
	success: boolean;
	writtenOffQty: number;
}

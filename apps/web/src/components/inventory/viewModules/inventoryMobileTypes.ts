import type React from "react";
import { generateUuidV7 } from "@dental/shared";
import { adjustInventoryStockRawApi } from "../../../services/inventoryApi.js";
import { clientLogger } from "../../../services/logging/clientLogger.js";
import type { InventoryItem } from "../useInventoryLogic.js";
import type { InventoryStockAdjustMode } from "../InventoryStockAdjustTypeToggle.js";
import type { WarehouseInventoryAuditDocument } from "../warehouseInventoryEngine.js";
import type { InventoryItemFormData } from "../InventoryItemFormModal.js";
import type { InventoryCategoryFilter } from "./useInventoryViewCategories.js";

export interface InventoryConfirmDialogState {
	isOpen: boolean;
	title: string;
	message: string;
	onConfirm: () => void;
	confirmLabel?: string;
}

export interface InventoryExternalModalsProps {
	isInboundWaybillOpen?: boolean;
	isInboundInvoiceModalOpen?: boolean;
	isAcceptanceWaybillsOpen?: boolean;
	onCloseInboundInvoiceModal?: () => void;
	onCloseAcceptanceWaybills?: () => void;
	isBatchWriteoffOpen?: boolean;
	isClinicalWriteoffOpen?: boolean;
	isProcedureDeductionOpen?: boolean;
	isWarehouseManagerOpen?: boolean;
	onCloseClinicalWriteoff?: () => void;
	onCloseProcedureDeduction?: () => void;
	onCloseWarehouseManager?: () => void;
	isInventoryAuditOpen?: boolean;
	onCloseInventoryAudit?: () => void;
	onOpenInventoryAudit?: () => void;
	onApplyInventoryAudit?: (doc: WarehouseInventoryAuditDocument) => Promise<void> | void;
	isMdlpScanningOpen?: boolean;
	onCloseMdlpScanning?: () => void;
	onOpenMdlpScanning?: () => void;
	isMdlpDisposalOpen?: boolean;
	onCloseMdlpDisposal?: () => void;
	isDeductingMaterials?: boolean;
	setIsDeductingMaterials?: (isDeducting: boolean) => void;
	isNurseCarpuleModalOpen?: boolean;
	onCloseNurseCarpuleModal?: () => void;
	[key: string]: unknown;
}

export interface InventoryViewMobileLayoutProps {
	readonly items: readonly InventoryItem[];
	readonly organizationId: string;
	readonly searchQuery: string;
	readonly setSearchQuery: (q: string) => void;
	readonly selectedCategory: InventoryCategoryFilter;
	readonly setSelectedCategory:
		| React.Dispatch<React.SetStateAction<InventoryCategoryFilter>>
		| ((c: InventoryCategoryFilter) => void);
	readonly openEditModal: (it: InventoryItem) => void;
	readonly openAddModal: () => void;
	readonly setIsInboundInvoiceModalOpen: (b: boolean) => void;
	readonly setIsAcceptanceWaybillsOpen: (b: boolean) => void;
	readonly handleQuickWriteoffCarpules?:
		| ((options?: { carpulesCount?: number; drugName?: string }) => Promise<void>)
		| undefined;
	readonly isWritingOffCarpules?: boolean | undefined;
	readonly fetchItems: () => Promise<void> | void;
	readonly getHeaders: (h?: Record<string, string>) => Record<string, string>;
	readonly showModal: boolean;
	readonly setShowModal: (b: boolean) => void;
	readonly editingItem: InventoryItem | null;
	readonly formData: InventoryItemFormData;
	readonly setFormData:
		| React.Dispatch<React.SetStateAction<InventoryItemFormData>>
		| ((data: InventoryItemFormData) => void);
	readonly handleSaveItem: (e: React.FormEvent) => Promise<void>;
	readonly isSavingItem: boolean;
	readonly confirmDialog: InventoryConfirmDialogState | null;
	readonly setConfirmDialog:
		| React.Dispatch<React.SetStateAction<InventoryConfirmDialogState | null>>
		| ((val: InventoryConfirmDialogState | null) => void);
	readonly externalModalsProps?: InventoryExternalModalsProps | null | undefined;
	readonly auditInitialDoc: WarehouseInventoryAuditDocument;
	readonly isShiftDeductionOpen?: boolean | undefined;
	readonly setIsShiftDeductionOpen?: ((open: boolean) => void) | undefined;
	readonly onOpenShiftDeduction?: (() => void) | undefined;
	readonly onOpenSupply?: (() => void) | undefined;
	readonly onOpenStorno?: (() => void) | undefined;
	readonly isStornoPickerOpen?: boolean | undefined;
	readonly setIsStornoPickerOpen?: ((open: boolean) => void) | undefined;
	readonly adjustingItem?: InventoryItem | null | undefined;
	readonly setAdjustingItem?: ((it: InventoryItem | null) => void) | undefined;
	readonly adjustType?: InventoryStockAdjustMode | undefined;
	readonly setAdjustType?: ((t: InventoryStockAdjustMode) => void) | undefined;
	readonly adjustAmount?: string | undefined;
	readonly setAdjustAmount?: ((a: string) => void) | undefined;
	readonly adjustReason?: string | undefined;
	readonly setAdjustReason?: ((r: string) => void) | undefined;
	readonly adjustError?: string | null | undefined;
	readonly handleAdjustStock?: ((e: React.FormEvent) => Promise<void>) | undefined;
	readonly isAdjustingStock?: boolean | undefined;
	readonly locationScopeHeader?: React.ReactNode | undefined;
	readonly locationScopedEmptyState?: React.ReactNode | undefined;
	readonly loadError?: string | null | undefined;
	readonly onRetry?: (() => void) | undefined;
}

export async function mobileQuickDeduct(
	organizationId: string,
	itemId: string,
	qty: number | undefined,
	getHeaders: (h?: Record<string, string>) => Record<string, string>,
	fetchItems: () => Promise<void> | void,
) {
	const res = await adjustInventoryStockRawApi(
		organizationId,
		itemId,
		{ adjustment: -(qty || 1), allowOverdraft: true },
		{
			headers: getHeaders({ "Content-Type": "application/json" }),
			idempotencyKey: generateUuidV7(),
		},
	);
	if (res.ok) {
		fetchItems();
	} else {
		clientLogger.warn("[inventoryMobileTypes] Quick deduct failed", {
			status: res.status,
			itemId,
		});
	}
}

export async function mobileReceiveItem(
	organizationId: string,
	itemId: string,
	qty: number | undefined,
	lotNumber: string | undefined,
	expDate: string | undefined,
	getHeaders: (h?: Record<string, string>) => Record<string, string>,
	fetchItems: () => Promise<void> | void,
) {
	const res = await adjustInventoryStockRawApi(
		organizationId,
		itemId,
		{
			adjustment: qty || 1,
			allowOverdraft: false,
			...(lotNumber !== undefined ? { lotNumber } : {}),
			...(expDate !== undefined ? { expirationDate: expDate } : {}),
		},
		{
			headers: getHeaders({ "Content-Type": "application/json" }),
			idempotencyKey: generateUuidV7(),
		},
	);
	if (res.ok) {
		fetchItems();
	} else {
		clientLogger.warn("[inventoryMobileTypes] Mobile receive failed", {
			status: res.status,
			itemId,
		});
	}
}

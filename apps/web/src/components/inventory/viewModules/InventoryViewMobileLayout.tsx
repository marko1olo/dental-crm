import React, { useState, Suspense } from "react";
import { money } from "../../../AppHelpers.js";
import { lazyWithRetry } from "../../../lib/lazyWithRetry.js";
import { DenteModalLoadingFallback, DenteSelect, ResponsiveModalSurface } from "../../ui/index.js";
import { MobileInventoryGroupedList, type MobileInventoryCategoryType } from "../MobileInventoryGroupedList.js";
import { InventoryItemFormModal } from "../InventoryItemFormModal.js";
import { InventoryStockAdjustModal } from "../InventoryStockAdjustModal.js";
import { InventoryConfirmDialog } from "../InventoryConfirmDialog.js";

const InboundWaybillModal = lazyWithRetry(() =>
	import("../InboundWaybillModal.js").then((m) => ({ default: m.InboundWaybillModal })),
);
const ConsumablesBatchWriteoffModal = lazyWithRetry(() =>
	import("../ConsumablesBatchWriteoffModal.js").then((m) => ({ default: m.ConsumablesBatchWriteoffModal })),
);
const WarehouseInventoryAuditModal = lazyWithRetry(() =>
	import("../WarehouseInventoryAuditModal.js").then((m) => ({ default: m.WarehouseInventoryAuditModal })),
);
const MdlpScanningModal = lazyWithRetry(() =>
	import("../../mdlp/MdlpScanningModal.js").then((m) => ({ default: m.MdlpScanningModal })),
);
import {
	type InventoryViewMobileLayoutProps,
	mobileQuickDeduct,
	mobileReceiveItem,
} from "./inventoryMobileTypes.js";

export type { InventoryViewMobileLayoutProps };

function toMobileInventoryCategory(category: string): MobileInventoryCategoryType {
	if (category === "therapy" || category === "composite") return "filling";
	if (category === "disposables") return "ppe";
	if (
		category === "all" ||
		category === "materials" ||
		category === "anesthesia" ||
		category === "endo" ||
		category === "implant" ||
		category === "surgery" ||
		category === "impression"
	) {
		return category;
	}
	return "all";
}

export const InventoryViewMobileLayout: React.FC<InventoryViewMobileLayoutProps> = (props) => {
	const {
		items, organizationId, searchQuery, setSearchQuery, selectedCategory, setSelectedCategory,
		openEditModal, openAddModal, setIsInboundInvoiceModalOpen, setIsAcceptanceWaybillsOpen,
		handleQuickWriteoffCarpules, isWritingOffCarpules, fetchItems, getHeaders,
		showModal, setShowModal, editingItem, formData, setFormData, handleSaveItem, isSavingItem,
		confirmDialog, setConfirmDialog, externalModalsProps, auditInitialDoc,
		isShiftDeductionOpen, setIsShiftDeductionOpen, onOpenShiftDeduction, onOpenSupply, onOpenStorno,
		isStornoPickerOpen, setIsStornoPickerOpen,
		adjustingItem, setAdjustingItem, adjustType, setAdjustType, adjustAmount, setAdjustAmount,
		adjustReason, setAdjustReason, adjustError, handleAdjustStock, isAdjustingStock,
		locationScopeHeader, locationScopedEmptyState, loadError, onRetry,
	} = props;

	const [isMobileWaybillOpen, setIsMobileWaybillOpen] = useState(false);
	const [isMobileBatchOpen, setIsMobileBatchOpen] = useState(false);
	const [internalStornoPickerOpen, setInternalStornoPickerOpen] = useState(false);
	const [localMobileCategory, setLocalMobileCategory] = useState<MobileInventoryCategoryType | null>(null);
	const effectiveMobileCategory = localMobileCategory ?? toMobileInventoryCategory(selectedCategory);
	const effectiveStornoPickerOpen = isStornoPickerOpen ?? internalStornoPickerOpen;
	const closeStornoPicker = () => {
		setIsStornoPickerOpen?.(false);
		setInternalStornoPickerOpen(false);
	};

	const isWaybillActive = Boolean(
		isMobileWaybillOpen || externalModalsProps?.isInboundWaybillOpen ||
		externalModalsProps?.isAcceptanceWaybillsOpen || externalModalsProps?.isInboundInvoiceModalOpen,
	);
	const isBatchActive = Boolean(
		isMobileBatchOpen || isShiftDeductionOpen ||
		externalModalsProps?.isBatchWriteoffOpen || externalModalsProps?.isClinicalWriteoffOpen,
	);

	const handleCloseWaybill = () => {
		setIsMobileWaybillOpen(false);
		setIsInboundInvoiceModalOpen(false);
		setIsAcceptanceWaybillsOpen(false);
	};
	const handleCloseBatch = () => {
		setIsMobileBatchOpen(false);
		if (setIsShiftDeductionOpen) setIsShiftDeductionOpen(false);
	};

	return (
		<div className="w-full flex-1 min-h-0 flex flex-col overflow-y-auto bg-[var(--paper)] text-[var(--ink)]">
			{locationScopeHeader}
			{locationScopedEmptyState ? (
				locationScopedEmptyState
			) : (
				<MobileInventoryGroupedList
					items={items} organizationId={organizationId} searchQuery={searchQuery}
					onSearchChange={setSearchQuery} onClearSearch={() => setSearchQuery("")}
					hideTitleText={false}
					selectedCategory={effectiveMobileCategory}
					onSelectCategory={(cat: MobileInventoryCategoryType) => {
						if (cat === "materials" || cat === "implant" || cat === "impression") {
							setLocalMobileCategory(cat);
							setSelectedCategory("all");
						} else if (cat === "filling") {
							setLocalMobileCategory(null);
							setSelectedCategory("composite");
						} else if (cat === "ppe") {
							setLocalMobileCategory(null);
							setSelectedCategory("disposables");
						} else {
							setLocalMobileCategory(null);
							setSelectedCategory(cat);
						}
					}}
					onQuickDeduct={(item, qty) => mobileQuickDeduct(organizationId, item.id, qty, getHeaders, fetchItems)}
					onReceiveItem={(item, qty, lotNumber, expDate) => mobileReceiveItem(organizationId, item.id, qty, lotNumber, expDate, getHeaders, fetchItems)}
					onSelectItem={(item) => openEditModal(item)} onEditItem={(item) => openEditModal(item)}
					onOpenAddModal={openAddModal} onOpenInboundInvoice={() => setIsMobileWaybillOpen(true)}
					onOpenWaybills={() => setIsMobileWaybillOpen(true)}
					onOpenShiftDeduction={onOpenShiftDeduction || (() => setIsMobileBatchOpen(true))}
					onOpenSupply={onOpenSupply}
					onOpenStorno={onOpenStorno}
					onOpenMdlpScanning={externalModalsProps?.onOpenMdlpScanning}
					onQuickWriteoffCarpules={handleQuickWriteoffCarpules} isWritingOffCarpules={isWritingOffCarpules}
					onRefresh={() => fetchItems()} money={money}
					getHeaders={getHeaders}
					loadError={loadError}
					onRetry={onRetry ?? (() => void fetchItems())}
				/>
			)}

			<InventoryItemFormModal
				isOpen={showModal} onClose={() => setShowModal(false)}
				editingItem={editingItem} formData={formData} setFormData={setFormData}
				onSubmit={handleSaveItem} isSaving={isSavingItem}
			/>

			{effectiveStornoPickerOpen && !adjustingItem && setAdjustingItem && setAdjustType && setAdjustAmount && (
				<ResponsiveModalSurface
					open={effectiveStornoPickerOpen}
					onClose={closeStornoPicker}
					title="Выберите материал для сторно"
					subtitle="Позиция не выбирается автоматически — укажите нужный материал"
					size="sm"
					mobilePresentation="bottom-sheet"
					testId="mobile-storno-item-picker-modal"
				>
					<DenteSelect
						id="mobile-storno-item-select"
						label="Материал со склада"
						value=""
						searchable
						placeholder="Выберите материал"
						searchPlaceholder="Поиск по названию"
						options={items.map((it) => ({
							value: it.id,
							label: it.name,
							description: `Остаток: ${it.stockQuantity} ${it.unit || "шт."}`,
						}))}
						onChange={(nextId) => {
							const matched = items.find((it) => it.id === nextId);
							if (!matched) return;
							closeStornoPicker();
							setAdjustType("storno");
							setAdjustAmount("");
							setAdjustingItem(matched);
						}}
						testId="mobile-storno-item-select"
					/>
				</ResponsiveModalSurface>
			)}

			{adjustingItem && setAdjustingItem && adjustType && setAdjustType && setAdjustAmount && handleAdjustStock && (
				<InventoryStockAdjustModal
					adjustingItem={adjustingItem}
					onClose={() => setAdjustingItem(null)}
					adjustType={adjustType}
					setAdjustType={setAdjustType}
					adjustAmount={adjustAmount ?? ""}
					setAdjustAmount={setAdjustAmount}
					adjustReason={adjustReason}
					setAdjustReason={setAdjustReason}
					adjustError={adjustError}
					onAdjustSubmit={handleAdjustStock}
					isAdjusting={Boolean(isAdjustingStock)}
					availableItems={items}
					onSelectItem={(nextItem) => setAdjustingItem(nextItem)}
				/>
			)}

			{confirmDialog?.isOpen && (
				<InventoryConfirmDialog
					title={confirmDialog.title} message={confirmDialog.message}
					onConfirm={confirmDialog.onConfirm} onCancel={() => setConfirmDialog(null)}
				/>
			)}

			{isWaybillActive && (
				<Suspense fallback={<DenteModalLoadingFallback />}>
					<InboundWaybillModal
						isOpen={isWaybillActive} onClose={handleCloseWaybill}
						organizationId={organizationId} inventoryItems={items}
						onWaybillPosted={fetchItems} onInvoicePosted={fetchItems} getHeaders={getHeaders}
					/>
				</Suspense>
			)}

			{isBatchActive && (
				<Suspense fallback={<DenteModalLoadingFallback />}>
					<ConsumablesBatchWriteoffModal
						isOpen={isBatchActive} onClose={handleCloseBatch}
						organizationId={organizationId} warehouseItems={items} onDeductionComplete={fetchItems}
						getHeaders={getHeaders}
						onGenerateSupplierOrder={
							onOpenSupply
								? () => {
										handleCloseBatch();
										onOpenSupply();
									}
								: undefined
						}
					/>
				</Suspense>
			)}

			{externalModalsProps?.isInventoryAuditOpen && (
				<Suspense fallback={<DenteModalLoadingFallback />}>
					<WarehouseInventoryAuditModal
						isOpen={externalModalsProps.isInventoryAuditOpen}
						onClose={externalModalsProps.onCloseInventoryAudit ?? (() => {})}
						initialDocument={auditInitialDoc}
						onApplyAudit={async (doc) => {
							if (externalModalsProps.onApplyInventoryAudit) {
								await externalModalsProps.onApplyInventoryAudit(doc);
							}
						}}
						onDocumentSaved={fetchItems}
					/>
				</Suspense>
			)}

			{externalModalsProps?.isMdlpScanningOpen && (
				<Suspense fallback={<DenteModalLoadingFallback />}>
					<MdlpScanningModal
						isOpen={externalModalsProps.isMdlpScanningOpen}
						onClose={externalModalsProps.onCloseMdlpScanning ?? (() => {})}
					/>
				</Suspense>
			)}
		</div>
	);
};

export default InventoryViewMobileLayout;

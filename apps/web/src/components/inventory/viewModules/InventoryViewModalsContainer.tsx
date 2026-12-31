import React, { Suspense } from "react";
import { lazyWithRetry } from "../../../lib/lazyWithRetry.js";
import { DenteModalLoadingFallback } from "../../ui/index.js";
import { InventoryItemFormModal } from "../InventoryItemFormModal.js";
import { InventoryStockAdjustModal } from "../InventoryStockAdjustModal.js";
import { InventoryConfirmDialog } from "../InventoryConfirmDialog.js";
import { InventoryExternalModals } from "../InventoryExternalModals.js";

const InboundWaybillModal = lazyWithRetry(() =>
	import("../InboundWaybillModal.js").then((m) => ({ default: m.InboundWaybillModal })),
);
const ConsumablesBatchWriteoffModal = lazyWithRetry(() =>
	import("../ConsumablesBatchWriteoffModal.js").then((m) => ({ default: m.ConsumablesBatchWriteoffModal })),
);
const WarehouseInventoryAuditModal = lazyWithRetry(() =>
	import("../WarehouseInventoryAuditModal.js").then((m) => ({ default: m.WarehouseInventoryAuditModal })),
);
import {
	computeBatchWriteoffState,
	computeWaybillState,
	type InventoryViewModalsContainerProps,
} from "./inventoryModalsState.js";

export type { InventoryViewModalsContainerProps };

export const InventoryViewModalsContainer: React.FC<InventoryViewModalsContainerProps> = (props) => {
	const {
		organizationId, items, showModal, setShowModal, editingItem, formData, setFormData,
		handleSaveItem, isSavingItem, adjustingItem, setAdjustingItem, adjustType, setAdjustType,
		adjustAmount, setAdjustAmount, adjustReason, setAdjustReason, adjustError, handleAdjustStock, isAdjustingStock, confirmDialog, setConfirmDialog,
		auditInitialDoc, externalModalsProps, isConsumablesDeductionOpen, stockMap, fetchItems,
		getHeaders, handleQuickWriteoffCarpules, onOpenSupply,
	} = props;

	const { isWaybillOpen, handleCloseWaybill } = computeWaybillState(props);
	const { isBatchOpen, handleCloseBatchWriteoff } = computeBatchWriteoffState(props);

	return (
		<>
			<InventoryItemFormModal
				isOpen={showModal} onClose={() => setShowModal(false)}
				editingItem={editingItem} formData={formData} setFormData={setFormData}
				onSubmit={handleSaveItem} isSaving={isSavingItem}
			/>

			<InventoryStockAdjustModal
				adjustingItem={adjustingItem} onClose={() => setAdjustingItem(null)}
				adjustType={adjustType} setAdjustType={setAdjustType}
				adjustAmount={adjustAmount} setAdjustAmount={setAdjustAmount}
				adjustReason={adjustReason} setAdjustReason={setAdjustReason}
				adjustError={adjustError}
				onAdjustSubmit={handleAdjustStock} isAdjusting={isAdjustingStock}
			/>

			{confirmDialog?.isOpen && (
				<InventoryConfirmDialog
					title={confirmDialog.title} message={confirmDialog.message}
					onConfirm={confirmDialog.onConfirm} onCancel={() => setConfirmDialog(null)}
				/>
			)}

			{isWaybillOpen && (
				<Suspense fallback={<DenteModalLoadingFallback />}>
					<InboundWaybillModal
						isOpen={isWaybillOpen}
						onClose={handleCloseWaybill}
						organizationId={organizationId}
						inventoryItems={items}
						onWaybillPosted={async () => {
							if (fetchItems) await fetchItems();
						}}
						getHeaders={getHeaders}
					/>
				</Suspense>
			)}

			{isBatchOpen && (
				<Suspense fallback={<DenteModalLoadingFallback />}>
					<ConsumablesBatchWriteoffModal
						isOpen={isBatchOpen} onClose={handleCloseBatchWriteoff}
						organizationId={organizationId} currentStockMap={stockMap}
						warehouseItems={items} onDeductionComplete={fetchItems}
						procedureTitle={isConsumablesDeductionOpen ? "Препарирование и пломба светового отверждения" : undefined}
						serviceCode={isConsumablesDeductionOpen ? "A16.07.002.011" : undefined}
						getHeaders={getHeaders}
						onGenerateSupplierOrder={
							onOpenSupply
								? () => {
										handleCloseBatchWriteoff();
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

			<InventoryExternalModals
				{...externalModalsProps}
				organizationId={organizationId}
				items={items}
				auditInitialDoc={auditInitialDoc}
				isClinicalWriteoffOpen={false}
				onCloseClinicalWriteoff={() => {
					externalModalsProps?.onCloseClinicalWriteoff?.();
				}}
				isInventoryAuditOpen={false}
				onCloseInventoryAudit={() => {
					externalModalsProps?.onCloseInventoryAudit?.();
				}}
				isMdlpDisposalOpen={Boolean(
					externalModalsProps?.isMdlpDisposalOpen,
				)}
				onCloseMdlpDisposal={() => {
					externalModalsProps?.onCloseMdlpDisposal?.();
				}}
				isWarehouseManagerOpen={false}
				onCloseWarehouseManager={() => {
					externalModalsProps?.onCloseWarehouseManager?.();
				}}
				isMdlpScanningOpen={Boolean(
					externalModalsProps?.isMdlpScanningOpen,
				)}
				onCloseMdlpScanning={() => {
					externalModalsProps?.onCloseMdlpScanning?.();
				}}
				isAcceptanceWaybillsOpen={false}
				onCloseAcceptanceWaybills={() => {
					externalModalsProps?.onCloseAcceptanceWaybills?.();
				}}
				isInboundInvoiceModalOpen={false}
				onCloseInboundInvoiceModal={() => {
					externalModalsProps?.onCloseInboundInvoiceModal?.();
				}}
				isDeductingMaterials={Boolean(
					externalModalsProps?.isDeductingMaterials,
				)}
				setIsDeductingMaterials={(isDeducting: boolean) => {
					externalModalsProps?.setIsDeductingMaterials?.(isDeducting);
				}}
				fetchItems={fetchItems}
				getHeaders={getHeaders}
				onQuickWriteoffCarpules={handleQuickWriteoffCarpules}
			/>
		</>
	);
};

export default InventoryViewModalsContainer;

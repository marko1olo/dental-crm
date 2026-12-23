import React, { lazy, Suspense } from "react";
import { OverlayLoadingFallback } from "../../../app/orchestratorModules/OverlayLoadingFallback.js";
import { isPlainRecord } from "../../../lib/apiResponseHandler.js";
import type { WarehouseInventoryAuditDocument } from "../warehouseInventoryEngine.js";
import type { ClinicalWriteoffDocument } from "../writeoff/clinicalWriteoffEngine.js";

function isClinicalWriteoffDocument(doc: unknown): doc is ClinicalWriteoffDocument {
	return (
		isPlainRecord(doc) &&
		typeof doc.actNumber === "string" &&
		Array.isArray(doc.lines) &&
		isPlainRecord(doc.totals)
	);
}

const ConsumablesBatchWriteoffModal = lazy(() =>
	import("../ConsumablesBatchWriteoffModal.js").then((module) => ({
		default: module.ConsumablesBatchWriteoffModal,
	})),
);
const WarehouseInventoryAuditModal = lazy(() =>
	import("../WarehouseInventoryAuditModal.js").then((module) => ({
		default: module.WarehouseInventoryAuditModal,
	})),
);

export interface InventoryClinicalModalsProps {
	readonly organizationId?: string | undefined;
	readonly warehouseItems?: readonly unknown[] | undefined;
	readonly getHeaders?: ((extra?: Record<string, string>) => Record<string, string>) | undefined;
	readonly isClinicalWriteoffOpen: boolean;
	readonly onCloseClinicalWriteoff: () => void;
	readonly onConfirmClinicalWriteoff: (doc: ClinicalWriteoffDocument) => Promise<void>;
	readonly isInventoryAuditOpen: boolean;
	readonly onCloseInventoryAudit: () => void;
	readonly auditInitialDoc: WarehouseInventoryAuditDocument;
	readonly onApplyInventoryAudit: (doc: WarehouseInventoryAuditDocument) => Promise<void>;
	readonly onDocumentSavedInventoryAudit: () => void;
}

export const InventoryClinicalModals: React.FC<InventoryClinicalModalsProps> = ({
	organizationId,
	warehouseItems,
	getHeaders,
	isClinicalWriteoffOpen,
	onCloseClinicalWriteoff,
	onConfirmClinicalWriteoff,
	isInventoryAuditOpen,
	onCloseInventoryAudit,
	auditInitialDoc,
	onApplyInventoryAudit,
	onDocumentSavedInventoryAudit,
}) => {
	return (
		<>
			{isClinicalWriteoffOpen && (
				<Suspense fallback={<OverlayLoadingFallback label="Открытие списания материалов…" />}>
					<ConsumablesBatchWriteoffModal
						isOpen={isClinicalWriteoffOpen}
						onClose={onCloseClinicalWriteoff}
						organizationId={organizationId}
						warehouseItems={warehouseItems}
						getHeaders={getHeaders}
						onDeductionComplete={onDocumentSavedInventoryAudit}
						onConfirmWriteoff={(doc) => {
							if (isClinicalWriteoffDocument(doc)) {
								return onConfirmClinicalWriteoff(doc);
							}
							return undefined;
						}}
					/>
				</Suspense>
			)}

			{isInventoryAuditOpen && (
				<Suspense fallback={<OverlayLoadingFallback label="Открытие инвентаризации…" />}>
					<WarehouseInventoryAuditModal
						isOpen={isInventoryAuditOpen}
						onClose={onCloseInventoryAudit}
						initialDocument={auditInitialDoc}
						onApplyAudit={onApplyInventoryAudit}
						onDocumentSaved={onDocumentSavedInventoryAudit}
					/>
				</Suspense>
			)}
		</>
	);
};

export default InventoryClinicalModals;

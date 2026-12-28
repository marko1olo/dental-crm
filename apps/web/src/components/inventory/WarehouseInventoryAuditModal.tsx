/**
 * WAREHOUSE INVENTORY AUDIT MODAL (FEFO & CLINICAL INVENTORY)
 * HUD управления инвентаризацией стоматологических расходных материалов,
 * формирования ведомостей остатков, сличительных описей и актов списания клиники.
 * Декомпозирован до <= 120 строк (Мандаты 8b, 8d, 8e).
 */

import type React from "react";
import { createPortal } from "react-dom";
import type {
	WarehouseInventoryAuditDocument,
	WarehouseAuditWriteoffAct,
	WarehouseTorg16WriteoffAct,
} from "./warehouseInventoryEngine.js";
import { WarehouseAuditCategoryBar } from "./auditTab/WarehouseAuditCategoryBar.js";
import { WarehouseAuditFooter } from "./auditTab/WarehouseAuditFooter.js";
import { WarehouseAuditModalHeader } from "./auditTab/WarehouseAuditModalHeader.js";
import { WarehouseAuditToolbar } from "./auditTab/WarehouseAuditToolbar.js";
import { useWarehouseAuditState, type InventoryCategoryFilter } from "./auditTab/useWarehouseAuditState.js";
import "./warehouseInventory.css";
import { WarehouseInventoryAuditTable } from "./WarehouseInventoryAuditTable.js";
import { WarehouseInventoryKpisGrid } from "./WarehouseInventoryKpisGrid.js";

export interface WarehouseInventoryAuditModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly initialDocument?: WarehouseInventoryAuditDocument | undefined;
	readonly onDocumentSaved?: ((doc: WarehouseInventoryAuditDocument) => void) | undefined;
	readonly onApplyAudit?: ((doc: WarehouseInventoryAuditDocument) => void | Promise<void>) | undefined;
	readonly onAuditWriteoffGenerated?: ((act: WarehouseAuditWriteoffAct) => void) | undefined;
	readonly onTorg16Generated?: ((act: WarehouseTorg16WriteoffAct) => void) | undefined;
}

export type { InventoryCategoryFilter };

export const WarehouseInventoryAuditModal: React.FC<WarehouseInventoryAuditModalProps> = ({
	isOpen,
	onClose,
	initialDocument,
	onDocumentSaved,
	onApplyAudit,
	onAuditWriteoffGenerated,
	onTorg16Generated,
}) => {
	const state = useWarehouseAuditState({
		isOpen,
		initialDocument,
		onDocumentSaved,
		onApplyAudit,
		onAuditWriteoffGenerated,
		onTorg16Generated,
	});

	if (!isOpen) return null;

	const modalContent = (
		<div className="warehouse-inventory-overlay" role="dialog" aria-modal="true">
			<div className="warehouse-inventory-modal">
				<WarehouseAuditModalHeader
					docNumber={state.docNumber}
					orderNumber={state.orderNumber}
					orderDate={state.orderDate}
					warehouseNameRu={state.warehouseNameRu}
					status={state.status}
					currentDocument={state.currentDocument}
					onPrintDocument={state.handlePrintDocument}
					onClose={onClose}
				/>

				<div className="warehouse-inventory-scroll-body">
					<div className="md:hidden text-xs text-[var(--ink-muted)] leading-snug px-4 pt-2 pb-1">
						{state.molFullName.trim() && state.molFullName.trim() !== "Ответственный сотрудник" && state.molFullName.trim() !== state.molPosition.trim()
							? `Ответственный: ${state.molFullName.trim()}${state.molPosition.trim() ? ` (${state.molPosition.trim()})` : ""}`
							: `Ответственный: ${state.molPosition.trim() || "не указан"}`}
						{state.commission.length > 1 ? ` · Комиссия: ${state.commission.length} чел.` : ""}
					</div>
					<WarehouseInventoryKpisGrid totals={state.totals} />

					<WarehouseAuditCategoryBar
						categoryFilter={state.categoryFilter}
						onSelectCategory={state.setCategoryFilter}
						categoryCounts={state.categoryCounts}
					/>

					<WarehouseAuditToolbar
						searchQuery={state.searchQuery}
						onSearchChange={state.setSearchQuery}
						filterTab={state.filterTab}
						onFilterTabChange={state.setFilterTab}
						totalItemsCount={state.items.length}
						totals={state.totals}
						sortOrder={state.sortOrder}
						onSortOrderChange={state.setSortOrder}
						onAutofillFactByBook={state.handleAutofillFactByBook}
						onCreateWriteoffAct={state.handleCreateAuditWriteoffAct}
						onCreateAuditWriteoffAct={state.handleCreateAuditWriteoffAct}
						onCreateTorg16={state.handleCreateTorg16}
						onExportCsv={state.handleExportCsv}
						onExportDiscrepanciesCsv={state.handleExportDiscrepanciesCsv}
						onExport1C={state.handleExport1C}
					/>

					<WarehouseInventoryAuditTable
						filteredItems={state.filteredItems}
						onQuantityChange={state.handleQuantityChange}
					/>
				</div>

				<WarehouseAuditFooter
					toastMessage={state.toastMessage}
					molFullName={state.molFullName}
					molPosition={state.molPosition}
					commission={state.commission}
					status={state.status}
					onExportCsv={state.handleExportCsv}
					onExportDiscrepanciesCsv={state.handleExportDiscrepanciesCsv}
					onExportInv19Csv={state.handleExportInv19Csv}
					onExport1C={state.handleExport1C}
					onSave={state.handleSave}
					onApply={state.handleApply}
				/>
			</div>
		</div>
	);

	if (typeof document === "undefined") {
		return modalContent;
	}

	return createPortal(modalContent, document.body);
};

export default WarehouseInventoryAuditModal;

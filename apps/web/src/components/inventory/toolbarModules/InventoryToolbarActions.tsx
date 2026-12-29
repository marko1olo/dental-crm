import { Search, Truck, Zap } from "lucide-react";
import React from "react";
import { DenteButton, DenteInput, DenteSelect } from "../../ui/index.js";
import { CopilotContextActionButton } from "../../copilot/CopilotContextActionButton";
import { InventoryOperationsMenu } from "../InventoryOperationsMenu.js";

export interface InventoryToolbarActionsProps {
	readonly activeSubTab?: string | undefined;
	readonly searchQuery: string;
	readonly setSearchQuery: (q: string) => void;
	readonly isOpsMenuOpen: boolean;
	readonly setIsOpsMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
	readonly setIsAcceptanceWaybillsOpen: (open: boolean) => void;
	readonly setIsWarehouseManagerOpen: (open: boolean) => void;
	readonly setIsMdlpScanningOpen: (open: boolean) => void;
	readonly setIsClinicalWriteoffOpen: (open: boolean) => void;
	readonly setIsProcedureDeductionOpen: (open: boolean) => void;
	readonly setIsInventoryAuditOpen: (open: boolean) => void;
	readonly setIsMdlpDisposalOpen: (open: boolean) => void;
	readonly setIsNurseCarpuleModalOpen?: (open: boolean) => void;
	readonly onOpenShiftDeductionModal?: () => void;
	readonly onOpenSterilizationCycleModal?: () => void;
	readonly onOpenProtocolDeduction?: () => void;
	readonly handleQuickWriteoffStandardKit: () => void;
	readonly handleQuickWriteoffAnestheticCarpule: () => void;
	readonly handleQuickWriteoffSterilizationKit: () => void;
	readonly handleQuickWriteoffCarpules?: () => Promise<void> | void;
	readonly handleQuickWriteoffVisitBundle: (bundle: "therapy" | "surgery") => void;
	readonly handleQuickWriteoffShiftBundle: (bundle: "therapy" | "orthopedics" | "surgery") => void;
	readonly setIsInboundInvoiceModalOpen: (open: boolean) => void;
	readonly openAddModal: () => void;
	readonly setIsQuickPackagesOpen: React.Dispatch<React.SetStateAction<boolean>>;
	readonly selectedCategory?: string | undefined;
	readonly onSelectCategory?: ((catId: string) => void) | undefined;
	readonly categoryOptions?: readonly { id: string; label: string }[] | undefined;
	readonly totalItems?: number | undefined;
	readonly lowStockCount?: number | undefined;
}

export const InventoryToolbarActions: React.FC<InventoryToolbarActionsProps> = (props) => {
	const {
		activeSubTab, searchQuery, setSearchQuery, isOpsMenuOpen, setIsOpsMenuOpen,
		setIsAcceptanceWaybillsOpen, onOpenShiftDeductionModal, onOpenProtocolDeduction,
		openAddModal, selectedCategory, onSelectCategory, categoryOptions,
		totalItems = 0, lowStockCount = 0,
	} = props;
	const isWaybillsTab = activeSubTab === "waybills";

	return (
		<div className="flex items-center gap-1.5 min-w-0 flex-wrap">
			{!isWaybillsTab && (
				<>
					<div className="shrink-0 min-w-[160px] w-44 xl:w-52">
						<DenteInput
							value={searchQuery}
							onChange={(e) => setSearchQuery(e.target.value)}
							onClear={() => setSearchQuery("")}
							leftIcon={<Search strokeWidth={1.75} />}
							placeholder="Поиск материала"
							data-testid="inventory-search-input"
						/>
					</div>

					{categoryOptions && categoryOptions.length > 0 && onSelectCategory && (
						<div className="w-36 xl:w-40 shrink-0" data-testid="inventory-category-select">
							<DenteSelect
								value={selectedCategory ?? "all"}
								onChange={onSelectCategory}
								ariaLabel="Категория материалов"
								options={categoryOptions.map((cat) => ({ value: cat.id, label: cat.label }))}
							/>
						</div>
					)}

					<DenteButton
						variant="primary"
						size="md"
						leftIcon={<Truck strokeWidth={1.75} />}
						onClick={() => setIsAcceptanceWaybillsOpen(true)}
						data-testid="btn-acceptance-waybills"
					>
						+ Принять накладную
					</DenteButton>

					{onOpenShiftDeductionModal && (
						<DenteButton
							variant="secondary"
							size="md"
							leftIcon={<Zap strokeWidth={1.75} />}
							onClick={onOpenShiftDeductionModal}
							title="Автоматическое списание расходных материалов за смену по закрытым визитам"
							data-testid="btn-open-shift-batch-deduction"
						>
							Списать смену
						</DenteButton>
					)}

					<CopilotContextActionButton
						variant="secondary"
						size="md"
						label="Дозаказ"
						shortLabel="Ассистент"
						iconOnlyOnMobile
						title="Спросить ассистента по критическим остаткам и дозаказу на складе"
						prompt={`Проверь критические и отрицательные остатки на складе (всего позиций: ${totalItems}, дефицит: ${lowStockCount}) и составь список позиций к дозаказу.`}
						sourceView="inventory"
						focusedEntity={{
							kind: "inventory",
							id: selectedCategory && selectedCategory !== "all" ? selectedCategory : null,
							label: "Склад материалов",
							summary: `Позиций: ${totalItems}, критический остаток: ${lowStockCount}`,
						}}
						data-testid="btn-inventory-ask-copilot"
					/>
				</>
			)}

			<InventoryOperationsMenu
				isOpen={isOpsMenuOpen} onToggle={() => setIsOpsMenuOpen((prev) => !prev)} onClose={() => setIsOpsMenuOpen(false)}
				onOpenAcceptanceWaybills={() => props.setIsAcceptanceWaybillsOpen(true)} onOpenWarehouseManager={() => props.setIsWarehouseManagerOpen(true)}
				onOpenMdlpScanning={() => props.setIsMdlpScanningOpen(true)} onOpenClinicalWriteoff={() => props.setIsClinicalWriteoffOpen(true)}
				onOpenProcedureDeduction={onOpenProtocolDeduction ?? (() => props.setIsProcedureDeductionOpen(true))}
				onOpenInventoryAudit={() => props.setIsInventoryAuditOpen(true)} onOpenMdlpDisposal={() => props.setIsMdlpDisposalOpen(true)}
				onOpenShiftDeductionModal={props.onOpenShiftDeductionModal} onOpenSterilizationCycleModal={props.onOpenSterilizationCycleModal}
				onOpenAddModal={openAddModal}
				onQuickWriteoffStandardKit={props.handleQuickWriteoffStandardKit} onQuickWriteoffAnestheticCarpule={props.handleQuickWriteoffAnestheticCarpule}
				onQuickWriteoffSterilizationKit={props.handleQuickWriteoffSterilizationKit} onQuickWriteoffCarpules={() => { props.handleQuickWriteoffCarpules?.(); }}
				onQuickWriteoffVisitBundle={props.handleQuickWriteoffVisitBundle} onQuickWriteoffShiftBundle={props.handleQuickWriteoffShiftBundle}
			/>
		</div>
	);
};

export default InventoryToolbarActions;

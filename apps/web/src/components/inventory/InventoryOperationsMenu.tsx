import { ChevronDown, PackageCheck } from "lucide-react";
import React from "react";
import { DenteButton, DentePopover } from "../ui/index.js";
import { InventoryOperationsDocsGroup } from "./operationsMenu/InventoryOperationsDocsGroup.js";
import { InventoryOperationsQuickGroup } from "./operationsMenu/InventoryOperationsQuickGroup.js";

export interface InventoryOperationsMenuProps {
	readonly isOpen: boolean;
	readonly onToggle: () => void;
	readonly onClose: () => void;
	readonly onOpenAcceptanceWaybills: () => void;
	readonly onOpenWarehouseManager: () => void;
	readonly onOpenMdlpScanning: () => void;
	readonly onOpenClinicalWriteoff: () => void;
	readonly onOpenProcedureDeduction?: (() => void) | undefined;
	readonly onOpenInventoryAudit: () => void;
	readonly onOpenMdlpDisposal: () => void;
	readonly onOpenNurseCarpuleModal?: (() => void) | undefined;
	readonly onOpenShiftDeductionModal?: (() => void) | undefined;
	readonly onOpenSterilizationCycleModal?: (() => void) | undefined;
	readonly onQuickWriteoffStandardKit: () => void;
	readonly onQuickWriteoffAnestheticCarpule: () => void;
	readonly onQuickWriteoffSterilizationKit: () => void;
	readonly onQuickWriteoffCarpules: () => void;
	readonly onQuickWriteoffVisitBundle: (bundle: "therapy" | "surgery") => void;
	readonly onQuickWriteoffShiftBundle: (bundle: "therapy" | "orthopedics" | "surgery") => void;
	readonly onOpenAddModal?: (() => void) | undefined;
}

/**
 * Выпадающее меню складских операций через Portal-backed DentePopover (Мандаты 8b, 8d, 8e).
 */
export const InventoryOperationsMenu: React.FC<InventoryOperationsMenuProps> = ({
	isOpen,
	onToggle,
	onClose,
	onOpenAcceptanceWaybills,
	onOpenWarehouseManager,
	onOpenMdlpScanning,
	onOpenClinicalWriteoff,
	onOpenInventoryAudit,
	onOpenMdlpDisposal,
	onOpenShiftDeductionModal,
	onOpenSterilizationCycleModal,
	onOpenProcedureDeduction,
	onOpenAddModal,
	onQuickWriteoffStandardKit,
	onQuickWriteoffSterilizationKit,
	onQuickWriteoffVisitBundle,
	onQuickWriteoffShiftBundle,
}) => {
	return (
		<DentePopover
			open={isOpen}
			onOpenChange={(next) => {
				if (next && !isOpen) {
					onToggle();
				} else if (!next && isOpen) {
					onClose();
				}
			}}
			align="end"
			widthPx={300}
			ariaLabel="Операции со складом"
			className="warehouse-ops-menu p-1.5"
			trigger={
				<DenteButton
					variant="secondary"
					size="md"
					leftIcon={<PackageCheck strokeWidth={1.75} />}
					rightIcon={
						<ChevronDown
							strokeWidth={1.75}
							className={`transition-transform duration-150 ${isOpen ? "rotate-180" : ""}`}
						/>
					}
					title="Операции со складом: списание по наряду, перемещения, инвентаризация, маркировка, нормы расхода"
					aria-expanded={isOpen}
					data-testid="btn-warehouse-ops-menu"
				>
					Операции
				</DenteButton>
			}
		>
			{(close) => {
				const handleClose = () => {
					close();
					onClose();
				};
				return (
					<div className="flex flex-col gap-0.5 text-xs text-[var(--ink)]" role="menu">
						<InventoryOperationsDocsGroup
							onClose={handleClose}
							onOpenAcceptanceWaybills={onOpenAcceptanceWaybills}
							onOpenWarehouseManager={onOpenWarehouseManager}
							onOpenMdlpScanning={onOpenMdlpScanning}
							onOpenClinicalWriteoff={onOpenClinicalWriteoff}
							onOpenInventoryAudit={onOpenInventoryAudit}
							onOpenMdlpDisposal={onOpenMdlpDisposal}
							onOpenAddModal={onOpenAddModal}
							onOpenProtocolDeduction={onOpenProcedureDeduction}
						/>

						<div className="my-1 border-t border-[var(--line)]" />

						<InventoryOperationsQuickGroup
							onClose={handleClose}
							onOpenShiftDeductionModal={onOpenShiftDeductionModal}
							onOpenSterilizationCycleModal={onOpenSterilizationCycleModal}
							onQuickWriteoffStandardKit={onQuickWriteoffStandardKit}
							onQuickWriteoffSterilizationKit={onQuickWriteoffSterilizationKit}
							onQuickWriteoffVisitBundle={onQuickWriteoffVisitBundle}
							onQuickWriteoffShiftBundle={onQuickWriteoffShiftBundle}
						/>
					</div>
				);
			}}
		</DentePopover>
	);
};

export default InventoryOperationsMenu;

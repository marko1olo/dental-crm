import { Flame, PackageCheck } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui/index.js";
import { InventoryOperationsBundleGroup } from "./InventoryOperationsBundleGroup.js";

export interface InventoryOperationsQuickGroupProps {
	readonly onClose: () => void;
	readonly onOpenShiftDeductionModal?: (() => void) | undefined;
	readonly onOpenSterilizationCycleModal?: (() => void) | undefined;
	readonly onQuickWriteoffStandardKit: () => void;
	readonly onQuickWriteoffSterilizationKit: () => void;
	readonly onQuickWriteoffVisitBundle: (bundle: "therapy" | "surgery") => void;
	readonly onQuickWriteoffShiftBundle: (bundle: "therapy" | "orthopedics" | "surgery") => void;
}

export const InventoryOperationsQuickGroup: React.FC<InventoryOperationsQuickGroupProps> = ({
	onClose,
	onOpenShiftDeductionModal,
	onOpenSterilizationCycleModal,
	onQuickWriteoffStandardKit,
	onQuickWriteoffSterilizationKit,
	onQuickWriteoffVisitBundle,
	onQuickWriteoffShiftBundle,
}) => {
	return (
		<>
			{onOpenShiftDeductionModal && (
				<DenteButton
					variant="ghost"
					size="sm"
					fullWidth
					leftIcon={<PackageCheck strokeWidth={1.75} />}
					className="justify-start font-medium text-[var(--ink)]"
					data-testid="nurse-menu-shift-batch-deduction-btn"
					onClick={() => {
						onOpenShiftDeductionModal();
						onClose();
					}}
					role="menuitem"
					title="Списание расходников смены по оказанным услугам"
				>
					Списать расходники смены
				</DenteButton>
			)}

			{onOpenSterilizationCycleModal && (
				<DenteButton
					variant="ghost"
					size="sm"
					fullWidth
					leftIcon={<Flame strokeWidth={1.75} />}
					className="justify-start font-medium text-[var(--ink)]"
					data-testid="nurse-menu-sterilization-batch-cycle-btn"
					onClick={() => {
						onOpenSterilizationCycleModal();
						onClose();
					}}
					role="menuitem"
					title="Цикл автоклавирования: списание крафт-пакетов и индикаторов со склада"
				>
					Стерилизация в автоклаве
				</DenteButton>
			)}

			<DenteButton
				variant="ghost"
				size="sm"
				fullWidth
				leftIcon={<PackageCheck strokeWidth={1.75} />}
				className="justify-start font-medium text-[var(--ink)]"
				data-testid="nurse-menu-quick-standard-kit-btn"
				onClick={() => {
					onQuickWriteoffStandardKit();
					onClose();
				}}
				role="menuitem"
				title="Быстрое списание базового набора приёма (перчатки, маска, слюноотсос, нагрудник, валики)"
			>
				Списать базовый набор
			</DenteButton>

			<DenteButton
				variant="ghost"
				size="sm"
				fullWidth
				leftIcon={<PackageCheck strokeWidth={1.75} />}
				className="justify-start font-medium text-[var(--ink)]"
				data-testid="nurse-menu-quick-sterilization-kit-btn"
				onClick={() => {
					onQuickWriteoffSterilizationKit();
					onClose();
				}}
				role="menuitem"
				title="Быстрое списание набора стерилизации: 1 лоток в крафт-пакете + перчатки"
			>
				Набор стерилизации (1 лоток + перчатки)
			</DenteButton>

			<InventoryOperationsBundleGroup
				onClose={onClose}
				onQuickWriteoffVisitBundle={onQuickWriteoffVisitBundle}
				onQuickWriteoffShiftBundle={onQuickWriteoffShiftBundle}
			/>
		</>
	);
};

export default InventoryOperationsQuickGroup;

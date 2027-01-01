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
	onOpenSterilizationCycleModal,
	onQuickWriteoffStandardKit,
	onQuickWriteoffSterilizationKit,
	onQuickWriteoffVisitBundle,
	onQuickWriteoffShiftBundle,
}) => {
	return (
		<>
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
					title="Цикл автоклавирования: пакетное списание упаковок и индикаторов со склада"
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
				title="Списание базового набора приёма (средства защиты и одноразовые расходники)"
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
				title="Пакетное списание набора стерилизации и упаковочных расходников"
			>
				Набор стерилизации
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

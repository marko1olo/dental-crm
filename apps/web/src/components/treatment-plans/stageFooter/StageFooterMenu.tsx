import React, { useEffect, useRef, useState } from "react";
import { MoreVertical } from "lucide-react";
import type { TreatmentPlanStage, TreatmentPlanStageStatus } from "../types";
import type { StageStatusConfigItem } from "../TreatmentPlanStageFooter";
import type { StageFooterActionFlags } from "./stageFooterHelpers";
import { StageFooterStatusPicker } from "./StageFooterStatusPicker";
import { StageFooterSecondaryActions } from "./StageFooterSecondaryActions";
import { DenteButton } from "../../ui/DenteButton";

export interface StageFooterMenuProps {
	readonly stage: TreatmentPlanStage;
	readonly currentStatus: TreatmentPlanStageStatus;
	readonly stageStatusConfig: Record<TreatmentPlanStageStatus, StageStatusConfigItem>;
	readonly flags: StageFooterActionFlags;
	readonly onSelectStatus: (newStatus: TreatmentPlanStageStatus, e?: React.MouseEvent) => void;
	readonly onExecuteWriteOffStage?: ((stage: TreatmentPlanStage) => void) | undefined;
	readonly onPayStage?: ((stage: TreatmentPlanStage) => void) | undefined;
	readonly onExportStageEstimate?: ((stage: TreatmentPlanStage) => void) | undefined;
	readonly onOpenLabOrder?: ((teeth?: number[], options?: Record<string, unknown>) => void) | undefined;
	readonly onOneClickLabOrder?: ((teeth?: number[]) => void) | undefined;
	readonly onApplyStageDiscount?: ((stage: TreatmentPlanStage) => void) | undefined;
	readonly onOpenInstallment?: ((stage: TreatmentPlanStage) => void) | undefined;
	readonly onDeleteStage?: ((stage: TreatmentPlanStage) => void) | undefined;
}

export const StageFooterMenu: React.FC<StageFooterMenuProps> = ({
	stage,
	currentStatus,
	stageStatusConfig,
	flags,
	onSelectStatus,
	onExecuteWriteOffStage,
	onPayStage,
	onExportStageEstimate,
	onOpenLabOrder,
	onOneClickLabOrder,
	onApplyStageDiscount,
	onOpenInstallment,
	onDeleteStage,
}) => {
	const [isOpen, setIsOpen] = useState(false);
	const menuRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		if (!isOpen) return;
		const handleKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") setIsOpen(false);
		};
		const handleClickOutside = (e: MouseEvent) => {
			if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
				setIsOpen(false);
			}
		};
		document.addEventListener("keydown", handleKeyDown);
		document.addEventListener("mousedown", handleClickOutside);
		return () => {
			document.removeEventListener("keydown", handleKeyDown);
			document.removeEventListener("mousedown", handleClickOutside);
		};
	}, [isOpen]);

	return (
		<div className="relative inline-flex items-center" ref={menuRef}>
			<DenteButton
				variant="secondary"
				size="md"
				onClick={() => setIsOpen((prev) => !prev)}
				className="max-md:min-h-[44px] max-md:min-w-[44px] sm:!w-9 !px-0 shrink-0"
				title="Дополнительные действия этапа"
				aria-label="Дополнительные действия этапа"
				aria-expanded={isOpen}
				data-testid={`stage-${stage.stageNumber}-menu-btn`}
				leftIcon={<MoreVertical className="w-3.5 h-3.5 text-[var(--ink-muted)]" />}
			/>

			{isOpen && (
				<div
					className="absolute right-0 bottom-full mb-1.5 z-50 flex flex-col gap-0.5 p-1.5 bg-[var(--paper-strong,var(--paper,#ffffff))] border border-[var(--line,var(--border,#cbd5e1))] rounded-xl shadow-xl min-w-[220px] text-xs animate-in fade-in zoom-in-95 duration-100"
					role="menu"
				>
					<StageFooterStatusPicker
						currentStatus={currentStatus}
						stageStatusConfig={stageStatusConfig}
						onSelectStatus={onSelectStatus}
						onClose={() => setIsOpen(false)}
					/>

					<div className="my-1 border-t border-[var(--line,var(--border,#cbd5e1))]" />

					<StageFooterSecondaryActions
						stage={stage}
						flags={flags}
						onClose={() => setIsOpen(false)}
						onExecuteWriteOffStage={onExecuteWriteOffStage}
						onPayStage={onPayStage}
						onExportStageEstimate={onExportStageEstimate}
						onOpenLabOrder={onOpenLabOrder}
						onOneClickLabOrder={onOneClickLabOrder}
						onApplyStageDiscount={onApplyStageDiscount}
						onOpenInstallment={onOpenInstallment}
						onDeleteStage={onDeleteStage}
					/>
				</div>
			)}
		</div>
	);
};

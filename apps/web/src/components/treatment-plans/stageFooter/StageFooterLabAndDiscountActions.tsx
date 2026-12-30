import React from "react";
import { CreditCard, Percent, Trash2 } from "lucide-react";
import type { TreatmentPlanStage } from "../types";
import type { StageFooterActionFlags } from "./stageFooterHelpers";
import { StageFooterLabOrderButtons } from "./StageFooterLabOrderButtons";
import { DenteButton } from "../../ui/DenteButton";

export interface StageFooterLabAndDiscountActionsProps {
	readonly stage: TreatmentPlanStage;
	readonly flags: StageFooterActionFlags;
	readonly onClose: () => void;
	readonly onOpenLabOrder?: ((teeth?: number[], options?: Record<string, unknown>) => void) | undefined;
	readonly onOneClickLabOrder?: ((teeth?: number[]) => void) | undefined;
	readonly onApplyStageDiscount?: ((stage: TreatmentPlanStage) => void) | undefined;
	readonly onOpenInstallment?: ((stage: TreatmentPlanStage) => void) | undefined;
	readonly onDeleteStage?: ((stage: TreatmentPlanStage) => void) | undefined;
}

export const StageFooterLabAndDiscountActions: React.FC<StageFooterLabAndDiscountActionsProps> = ({
	stage,
	flags,
	onClose,
	onOpenLabOrder,
	onOneClickLabOrder,
	onApplyStageDiscount,
	onOpenInstallment,
	onDeleteStage,
}) => {
	return (
		<>
			<StageFooterLabOrderButtons
				stage={stage}
				flags={flags}
				onClose={onClose}
				onOpenLabOrder={onOpenLabOrder}
				onOneClickLabOrder={onOneClickLabOrder}
			/>

			{onApplyStageDiscount && (
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={() => {
						onClose();
						onApplyStageDiscount(stage);
					}}
					className="!w-full !justify-start !px-2.5 text-xs font-semibold"
					title="Применить скидку к этапу лечения"
					data-testid={`stage-${stage.stageNumber}-discount-btn`}
					role="menuitem"
					leftIcon={<Percent className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />}
				>
					Скидка на этап
				</DenteButton>
			)}

			{onOpenInstallment && stage.totalRub > 0 && (
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={() => {
						onClose();
						onOpenInstallment(stage);
					}}
					className="!w-full !justify-start !px-2.5 text-xs font-semibold !text-emerald-800 dark:!text-emerald-200 hover:!bg-emerald-500/10"
					title={`Оформить беспроцентную банковскую рассрочку на этап №${stage.stageNumber}`}
					data-testid={`stage-${stage.stageNumber}-installment-btn`}
					role="menuitem"
					leftIcon={<CreditCard className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />}
				>
					Рассрочка на этап
				</DenteButton>
			)}

			{onDeleteStage && (
				<>
					<div className="my-1 border-t border-[var(--line,var(--border,#cbd5e1))]" />
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={() => {
							onClose();
							onDeleteStage(stage);
						}}
						className="!w-full !justify-start !px-2.5 text-xs font-semibold !text-rose-600 dark:!text-rose-400 hover:!bg-rose-500/10"
						title="Удалить этот этап из плана лечения"
						data-testid={`stage-${stage.stageNumber}-delete-btn`}
						role="menuitem"
						leftIcon={<Trash2 className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" />}
					>
						Удалить этап
					</DenteButton>
				</>
			)}
		</>
	);
};

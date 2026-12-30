import React from "react";
import { CreditCard, Package, Play, Printer } from "lucide-react";
import type { TreatmentPlanStage } from "../types";
import type { StageFooterActionFlags } from "./stageFooterHelpers";
import { DenteButton } from "../../ui/DenteButton";

export interface StageFooterPrimaryActionsProps {
	readonly stage: TreatmentPlanStage;
	readonly flags: StageFooterActionFlags;
	readonly onStartStageClick: (e?: React.MouseEvent) => void;
	readonly onExecuteWriteOffStage?: ((stage: TreatmentPlanStage) => void) | undefined;
	readonly onExportStageEstimate?: ((stage: TreatmentPlanStage) => void) | undefined;
	readonly onPayStage?: ((stage: TreatmentPlanStage) => void) | undefined;
}

export const StageFooterPrimaryActions: React.FC<StageFooterPrimaryActionsProps> = ({
	stage,
	flags,
	onStartStageClick,
	onExecuteWriteOffStage,
	onExportStageEstimate,
	onPayStage,
}) => {
	return (
		<>
			{/* Action 1 */}
			{flags.isAction1Start ? (
				<DenteButton
					variant="secondary"
					size="md"
					onClick={onStartStageClick}
					className="max-md:min-h-[44px] shrink-0"
					title={`Взять этап №${stage.stageNumber} «${stage.title}» в работу`}
					data-testid={`stage-${stage.stageNumber}-start-btn`}
					leftIcon={<Play className="w-3.5 h-3.5 text-[var(--primary-text)] fill-current" />}
				>
					В работу
				</DenteButton>
			) : flags.isAction1WriteOff ? (
				<DenteButton
					variant="secondary"
					size="md"
					onClick={() => onExecuteWriteOffStage?.(stage)}
					className="max-md:min-h-[44px] !text-[var(--primary-text)] !bg-[var(--primary-soft)] !border-[var(--primary)]/30 shrink-0"
					title="Сформировать акт выполненных работ и списать материалы со склада"
					data-testid={`stage-${stage.stageNumber}-writeoff-btn`}
					leftIcon={<Package className="w-3.5 h-3.5 text-[var(--primary-text)]" />}
				>
					Акт и списание
				</DenteButton>
			) : null}

			{/* Action 2 */}
			{flags.isAction2Pay ? (
				<DenteButton
					variant="secondary"
					size="md"
					onClick={() => onPayStage?.(stage)}
					className="max-md:min-h-[44px] !text-[var(--primary-text)] !bg-[var(--primary-soft)] !border-[var(--primary)]/30 shrink-0"
					title={`Сформировать счёт в кассу за этап №${stage.stageNumber} (${(stage.totalRub || 0).toLocaleString("ru-RU")} ₽)`}
					data-testid={`stage-${stage.stageNumber}-pay-btn`}
					leftIcon={<CreditCard className="w-3.5 h-3.5" />}
				>
					Создать счёт из этапа
				</DenteButton>
			) : flags.isAction2Estimate ? (
				<DenteButton
					variant="secondary"
					size="md"
					onClick={() => onExportStageEstimate?.(stage)}
					className="max-md:min-h-[44px] shrink-0"
					title={`Печать сметы и спецификации по этапу №${stage.stageNumber}`}
					data-testid={`stage-${stage.stageNumber}-estimate-btn`}
					leftIcon={<Printer className="w-3.5 h-3.5 text-[var(--ink-muted)]" />}
				>
					Смета
				</DenteButton>
			) : flags.isAction2WriteOff ? (
				<DenteButton
					variant="secondary"
					size="md"
					onClick={() => onExecuteWriteOffStage?.(stage)}
					className="max-md:min-h-[44px] !text-[var(--primary-text)] !bg-[var(--primary-soft)] !border-[var(--primary)]/30 shrink-0"
					title="Сформировать акт выполненных работ и списать материалы со склада"
					data-testid={`stage-${stage.stageNumber}-writeoff-btn`}
					leftIcon={<Package className="w-3.5 h-3.5 text-[var(--primary-text)]" />}
				>
					Акт и списание
				</DenteButton>
			) : null}
		</>
	);
};

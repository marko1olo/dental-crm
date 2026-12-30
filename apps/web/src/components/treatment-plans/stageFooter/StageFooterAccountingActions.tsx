import React from "react";
import { CalendarPlus, CreditCard, Package, Printer } from "lucide-react";
import type { TreatmentPlanStage } from "../types";
import type { StageFooterActionFlags } from "./stageFooterHelpers";
import { DenteButton } from "../../ui/DenteButton";
import { navigateClinicHash } from "../../../router/hashRouteBus";

export interface StageFooterAccountingActionsProps {
	readonly stage: TreatmentPlanStage;
	readonly flags: StageFooterActionFlags;
	readonly onClose: () => void;
	readonly onExecuteWriteOffStage?: ((stage: TreatmentPlanStage) => void) | undefined;
	readonly onPayStage?: ((stage: TreatmentPlanStage) => void) | undefined;
	readonly onExportStageEstimate?: ((stage: TreatmentPlanStage) => void) | undefined;
}

export const StageFooterAccountingActions: React.FC<StageFooterAccountingActionsProps> = ({
	stage,
	flags,
	onClose,
	onExecuteWriteOffStage,
	onPayStage,
	onExportStageEstimate,
}) => {
	return (
		<>
			<DenteButton
				variant="ghost"
				size="sm"
				onClick={() => {
					onClose();
					navigateClinicHash({ view: "schedule", preserveParams: true });
				}}
				className="!w-full !justify-start !px-2.5 text-xs font-semibold"
				title="Перейти в расписание для записи пациента на этот этап"
				data-testid={`stage-${stage.stageNumber}-book-slot-btn`}
				role="menuitem"
				leftIcon={<CalendarPlus className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />}
			>
				Записать на этот этап
			</DenteButton>

			{flags.showWriteOffInMenu && (
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={() => {
						onClose();
						onExecuteWriteOffStage?.(stage);
					}}
					className="!w-full !justify-start !px-2.5 text-xs font-semibold !text-[var(--primary-text)]"
					title="Сформировать акт выполненных работ и списать материалы со склада"
					data-testid={`stage-${stage.stageNumber}-writeoff-menu-btn`}
					role="menuitem"
					leftIcon={<Package className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />}
				>
					Акт и списание
				</DenteButton>
			)}

			{flags.showPayInMenu && (
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={() => {
						onClose();
						onPayStage?.(stage);
					}}
					className="!w-full !justify-start !px-2.5 text-xs font-semibold !text-[var(--success)]"
					title={`Принять оплату за этап №${stage.stageNumber} (${(stage.totalRub || 0).toLocaleString("ru-RU")} ₽)`}
					data-testid={`stage-${stage.stageNumber}-pay-menu-btn`}
					role="menuitem"
					leftIcon={<CreditCard className="w-3.5 h-3.5 text-[var(--success)] shrink-0" />}
				>
					Создать счёт из этапа
				</DenteButton>
			)}

			{flags.showEstimateInMenu && (
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={() => {
						onClose();
						onExportStageEstimate?.(stage);
					}}
					className="!w-full !justify-start !px-2.5 text-xs font-semibold"
					title="Распечатать или скачать смету этого этапа"
					data-testid={`stage-${stage.stageNumber}-export-btn`}
					role="menuitem"
					leftIcon={<Printer className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />}
				>
					Печать сметы этапа
				</DenteButton>
			)}
		</>
	);
};

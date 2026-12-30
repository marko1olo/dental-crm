import React from "react";
import { Zap } from "lucide-react";
import { DentalLabOrder } from "../../icons/DentalIcons.js";
import type { TreatmentPlanStage } from "../types";
import type { StageFooterActionFlags } from "./stageFooterHelpers";
import { useWorkspaceProfile } from "../../../hooks/useWorkspaceProfile";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import { DenteButton } from "../../ui/DenteButton";

export interface StageFooterLabOrderButtonsProps {
	readonly stage: TreatmentPlanStage;
	readonly flags: StageFooterActionFlags;
	readonly onClose: () => void;
	readonly onOpenLabOrder?: ((teeth?: number[], options?: Record<string, unknown>) => void) | undefined;
	readonly onOneClickLabOrder?: ((teeth?: number[]) => void) | undefined;
}

export const StageFooterLabOrderButtons: React.FC<StageFooterLabOrderButtonsProps> = ({
	stage,
	flags,
	onClose,
	onOpenLabOrder,
	onOneClickLabOrder,
}) => {
	const { hasDentalLab } = useWorkspaceProfile();
	if (hasDentalLab === false && !isDemoShowcaseMode()) {
		return null;
	}
	const stageTeeth = stage.items
		.map((it) => it.toothNumber)
		.filter((t): t is number => typeof t === "number" && t > 0);

	return (
		<>
			{onOpenLabOrder && flags.isLabOrderEligible && (
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={() => {
						onClose();
						onOpenLabOrder(stageTeeth.length > 0 ? stageTeeth : undefined, {
							selectedTeeth: stageTeeth.length > 0 ? stageTeeth : undefined,
							stageId: stage.id,
							stageNumber: stage.stageNumber,
							stageTitle: stage.title,
							priceRub: stage.totalRub,
							doctorId: stage.assignedDoctorId ?? stage.doctorId,
							doctorName: stage.assignedDoctorName ?? stage.doctorName,
						});
					}}
					className="!w-full !justify-start !px-2.5 text-xs font-semibold"
					title="Оформить наряд-заказ в зуботехническую лабораторию"
					data-testid={`stage-${stage.stageNumber}-lab-order-btn`}
					role="menuitem"
					leftIcon={<DentalLabOrder size={14} className="text-[var(--primary-text)] shrink-0" />}
				>
					Наряд-заказ в ЗТЛ
				</DenteButton>
			)}

			{onOneClickLabOrder && flags.isLabOrderEligible && (
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={() => {
						onClose();
						onOneClickLabOrder(stageTeeth.length > 0 ? stageTeeth : undefined);
					}}
					className="!w-full !justify-start !px-2.5 text-xs font-bold !text-amber-900 dark:!text-amber-200 hover:!bg-amber-500/15"
					title="Оформить наряд в ЗТЛ (диоксид циркония или прессованная керамика, цвет VITA A2, +7 раб. дней)"
					data-testid={`stage-${stage.stageNumber}-lab-order-one-click-btn`}
					role="menuitem"
					leftIcon={<Zap className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />}
				>
					Наряд ЗТЛ (Цирконий A2)
				</DenteButton>
			)}
		</>
	);
};

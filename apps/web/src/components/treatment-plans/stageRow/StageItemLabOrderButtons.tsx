import React from "react";
import { Zap } from "lucide-react";
import { DentalLabOrder } from "../../icons/DentalIcons.js";
import type { TreatmentPlanItem } from "../types";
import { useWorkspaceProfile } from "../../../hooks/useWorkspaceProfile";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import { DenteButton } from "../../ui/DenteButton";

export interface StageItemLabOrderButtonsProps {
	readonly item: TreatmentPlanItem;
	readonly onOpenLabOrder?: ((teeth?: number[], options?: Record<string, unknown>) => void) | undefined;
	readonly onOneClickLabOrder?: ((teeth?: number[]) => void) | undefined;
}

export const StageItemLabOrderButtons: React.FC<StageItemLabOrderButtonsProps> = ({
	item,
	onOpenLabOrder,
	onOneClickLabOrder,
}) => {
	const { hasDentalLab } = useWorkspaceProfile();
	if (!onOpenLabOrder || (hasDentalLab === false && !isDemoShowcaseMode())) {
		return null;
	}

	const itemTeeth = item.toothNumber ? [item.toothNumber] : undefined;

	return (
		<div className="flex items-center gap-1.5">
			<DenteButton
				variant="secondary"
				size="sm"
				onClick={() => {
					onOpenLabOrder(itemTeeth, {
						selectedTeeth: itemTeeth,
						itemName: item.name,
						priceRub: item.totalPriceRub || item.unitPriceRub || item.priceRub,
						doctorId: item.assignedDoctorId ?? item.doctorId,
						doctorName: item.assignedDoctorName ?? item.doctorName,
					});
				}}
				className="sm:!h-7 max-md:min-h-[44px] !text-[var(--primary-text)] !bg-[var(--primary-soft)] !border-[var(--primary)]/30 shrink-0"
				title={`Оформить наряд-заказ в зуботехническую лабораторию для ${item.name}`}
				data-testid={`item-lab-order-btn-${item.id}`}
				leftIcon={<DentalLabOrder size={13} className="text-[var(--primary-text)] shrink-0" />}
			>
				Наряд в ЗТЛ
			</DenteButton>
			{onOneClickLabOrder && (
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={() => onOneClickLabOrder(itemTeeth)}
					className="sm:!h-7 max-md:min-h-[44px] !text-[var(--warning,#d97706)] !bg-[var(--warning-soft)] !border-[var(--warning,#d97706)]/30 shrink-0"
					title={`Наряд ЗТЛ: Коронка цирконий VITA A2 (+7 раб. дн.) для ${item.name}`}
					data-testid={`item-lab-order-one-click-btn-${item.id}`}
					leftIcon={<Zap className="w-3.5 h-3.5 text-[var(--warning,#d97706)] shrink-0" />}
				>
					Экспресс
				</DenteButton>
			)}
		</div>
	);
};

import React from "react";
import { DenteEmptyState } from "../ui/DenteEmptyState";

export interface TreatmentPlan3TierEmptyStateProps {
	readonly className?: string | undefined;
}

export const TreatmentPlan3TierEmptyState: React.FC<TreatmentPlan3TierEmptyStateProps> = ({
	className = "",
}) => {
	return (
		<DenteEmptyState
			illustration="generic"
			testId="treatment-plan-empty-state"
			className={`treatment-3tier-empty border-dashed w-full ${className}`.trim()}
			title="План лечения ещё не составлен"
			description="В одонтограмме пациента нет патологий или план лечения пуст. Добавьте услуги из каталога или примените клинический пакет."
		/>
	);
};

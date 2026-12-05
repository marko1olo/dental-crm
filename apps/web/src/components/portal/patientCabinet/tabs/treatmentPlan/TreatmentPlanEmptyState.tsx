import React from "react";
import { Calendar } from "lucide-react";
import { DenteButton, DenteEmptyState } from "../../../../ui";

interface TreatmentPlanEmptyStateProps {
	readonly curatingDoctor?: string;
	readonly onBookAppointment: () => void;
}

export const TreatmentPlanEmptyState: React.FC<TreatmentPlanEmptyStateProps> = ({
	onBookAppointment,
}) => {
	return (
		<DenteEmptyState
			illustration="documents"
			testId="pc-treatment-plan-empty"
			className="pc-empty-state"
			title="Планы лечения не назначены"
			description="Индивидуальный план комплексного лечения ещё не составлен лечащим врачом. Запишитесь на первичную консультацию и диагностику к врачу клиники."
		>
			<div className="pt-1.5">
				<DenteButton
					variant="primary"
					size="md"
					leftIcon={<Calendar className="w-4 h-4 shrink-0" strokeWidth={1.75} />}
					onClick={onBookAppointment}
				>
					Записаться на консультацию
				</DenteButton>
			</div>
		</DenteEmptyState>
	);
};

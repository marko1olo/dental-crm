import React from "react";
import { Calendar, Percent } from "lucide-react";
import { DenteButton } from "../../../../ui/DenteButton";

interface TreatmentPlanEmptyStateProps {
	readonly curatingDoctor?: string;
	readonly onBookAppointment: () => void;
}

export const TreatmentPlanEmptyState: React.FC<TreatmentPlanEmptyStateProps> = ({
	curatingDoctor,
	onBookAppointment,
}) => {
	return (
		<div className="pc-empty-state" data-testid="pc-treatment-plan-empty">
			<Percent size={40} className="pc-icon-muted" />
			<h4 className="pc-empty-title">Планы лечения не назначены</h4>
			<p className="pc-empty-desc">
				Индивидуальный план комплексного лечения ещё не составлен лечащим врачом.
				Запишитесь на первичную консультацию и диагностику к врачу клиники.
			</p>
			<DenteButton
				variant="primary"
				size="md"
				leftIcon={<Calendar className="w-4 h-4 shrink-0" />}
				onClick={onBookAppointment}
			>
				Записаться на консультацию
			</DenteButton>
		</div>
	);
};

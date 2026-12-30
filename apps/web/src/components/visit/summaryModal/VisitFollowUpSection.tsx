import type React from "react";
import { Calendar, Save } from "lucide-react";
import { DenteButton } from "../../ui";

export interface VisitFollowUpSectionProps {
	onScheduleNextStage: () => void;
}

export const VisitFollowUpSection: React.FC<VisitFollowUpSectionProps> = ({
	onScheduleNextStage,
}) => {
	return (
		<div className="flex items-center justify-between gap-2.5 p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] text-xs flex-wrap">
			<div className="flex items-center gap-2 min-w-0">
				<div className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse shrink-0" />
				<span className="font-semibold text-[var(--ink)] text-sm">
					Клинический протокол готов к финализации
				</span>
			</div>
			<div className="flex flex-wrap items-center gap-2 min-w-0 sm:ml-auto">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onScheduleNextStage}
					title="Записать пациента на следующий этап через 5-7 дней"
					data-testid="ribbon-schedule-next-stage-btn"
					leftIcon={<Calendar className="w-3.5 h-3.5 text-[var(--teal-text)] shrink-0" />}
				>
					<span>Записать на след. этап (+5 дней)</span>
				</DenteButton>
				<div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--paper)] border border-[var(--line)] text-[var(--muted)] text-xs font-medium shrink-0">
					<Save size={12} className="text-emerald-500 shrink-0" />
					<span>Автосохранено</span>
				</div>
			</div>
		</div>
	);
};

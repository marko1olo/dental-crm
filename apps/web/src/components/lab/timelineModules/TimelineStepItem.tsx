import React from "react";
import { Check } from "lucide-react";
import { DenteButton } from "../../ui/index.js";

export function getStagePartyRu(stageId: string): string {
	switch (stageId) {
		case "sent":
		case "impression_taken":
			return "Врач-ортопед";
		case "courier_sent":
			return "Курьер ЗТЛ";
		case "in_progress":
		case "framework_fitting":
			return "Зубной техник";
		case "fitting":
		case "ceramic_layering":
			return "Примерка";
		case "ready":
		case "ready_in_clinic":
			return "В клинике";
		case "completed":
		case "patient_fixation":
			return "Фиксация";
		default:
			return "ЗТЛ";
	}
}

export interface TimelineStepItemProps {
	step: { id: string; shortLabelRu: string };
	idx: number;
	isPassed: boolean;
	isCurrent: boolean;
	onClick: () => void;
}

export function TimelineStepItem({
	step, idx, isPassed, isCurrent, onClick,
}: TimelineStepItemProps): React.JSX.Element {
	return (
		<DenteButton
			type="button"
			variant="secondary"
			size="lg"
			onClick={onClick}
			className={`min-h-[44px] sm:min-h-[48px] h-auto p-2 text-left flex-col items-stretch justify-between touch-manipulation select-none ${
				isCurrent
					? "bg-[var(--teal-soft)] border-[var(--primary)] ring-2 ring-[var(--primary)]/30 text-[var(--ink)] font-bold"
					: isPassed
					? "bg-[var(--paper-soft)] border-[var(--primary)]/30"
					: "opacity-75"
			}`}
			data-testid={`timeline-step-${step.id}`}
			data-active={isCurrent ? "true" : "false"}
		>
			<div className="flex items-center justify-between gap-1 w-full mb-1">
				<span className="text-[10px] font-mono font-bold text-[var(--ink-muted)]">
					Этап {idx + 1}
				</span>
				{isCurrent ? (
					<span className="w-2 h-2 rounded-full bg-[var(--primary)] animate-pulse" />
				) : isPassed ? (
					<Check className="w-3 h-3 text-[var(--primary-text)]" />
				) : null}
			</div>

			<div className="text-[11px] font-bold leading-snug line-clamp-2">
				{step.shortLabelRu}
			</div>

			<div className="text-[9.5px] text-[var(--ink-muted)] mt-1 truncate">
				{getStagePartyRu(step.id)}
			</div>
		</DenteButton>
	);
}

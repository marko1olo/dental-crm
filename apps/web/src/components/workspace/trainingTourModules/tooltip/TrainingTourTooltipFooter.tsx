import React from "react";
import { CheckCircle2, ChevronLeft, ChevronRight } from "lucide-react";
import { DenteButton } from "../../../ui/DenteButton";
import type { QuestStep, QuestTrack } from "../trainingTourTypes";

export interface TrainingTourTooltipFooterProps {
	readonly activeTrack: QuestTrack;
	readonly currentStepIndex: number;
	readonly onNeverShowAgain: () => void;
	readonly onPrev: () => void;
	readonly onSkip: () => void;
	readonly onStepAccomplished: () => void;
}

export function TrainingTourTooltipFooter({
	activeTrack,
	currentStepIndex,
	onNeverShowAgain,
	onPrev,
	onSkip,
	onStepAccomplished,
}: TrainingTourTooltipFooterProps) {
	return (
		<div className="px-3.5 py-2.5 bg-[var(--paper-soft,#f8fafc)] border-t border-[var(--line,#e2e8f0)] flex flex-wrap items-center justify-between gap-2">
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={onNeverShowAgain}
				className="px-2 text-[10px] hover:text-rose-600 dark:hover:text-rose-400"
				style={{ minHeight: "44px" }}
				title="Запомнить выбор навсегда и больше не показывать обучение"
				data-testid="coach-mark-never-show-btn"
			>
				<span style={{ fontSize: "10px" }}>Больше не показывать</span>
			</DenteButton>

			<div className="flex items-center gap-1.5 flex-shrink-0">
				{currentStepIndex > 0 && (
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						leftIcon={<ChevronLeft size={14} aria-hidden="true" />}
						onClick={onPrev}
						style={{ minHeight: "44px" }}
						aria-label="Предыдущий шаг"
					>
						<span>Назад</span>
					</DenteButton>
				)}

				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={onSkip}
					style={{ minHeight: "44px" }}
					title="Пропустить текущий шаг без выполнения действия"
				>
					<span>Пропустить</span>
				</DenteButton>

				{currentStepIndex < activeTrack.steps.length - 1 ? (
					<DenteButton
						type="button"
						variant="primary"
						size="lg"
						rightIcon={<ChevronRight size={14} aria-hidden="true" />}
						onClick={onStepAccomplished}
						style={{ minHeight: "44px" }}
						aria-label="Следующий шаг"
						data-testid="coach-mark-next-btn"
					>
						<span>Далее</span>
					</DenteButton>
				) : (
					<DenteButton
						type="button"
						variant="primary"
						size="lg"
						leftIcon={<CheckCircle2 size={14} aria-hidden="true" />}
						onClick={onStepAccomplished}
						style={{ minHeight: "44px" }}
						aria-label="Завершить квест"
						data-testid="coach-mark-finish-btn"
					>
						<span>Квест завершён!</span>
					</DenteButton>
				)}
			</div>
		</div>
	);
}

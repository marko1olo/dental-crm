import React from "react";
import { CheckCircle2, ChevronRight } from "lucide-react";
import { DenteButton } from "../../../ui/DenteButton";
import { pluralizeRu } from "../../../../lib/russianPlural";
import type { QuestProgressState, QuestTrack, QuestTrackId } from "../trainingTourTypes";
import { CLINICAL_QUEST_TRACKS } from "../questCatalogTracks";

export interface TrainingTourTooltipCompletedViewProps {
	readonly activeTrack: QuestTrack;
	readonly progress: QuestProgressState;
	readonly nextTrack: QuestTrack | null;
	readonly onResetTrack: (id: QuestTrackId) => void;
	readonly onTrackChange: (id: QuestTrackId) => void;
	readonly onClose: () => void;
}

export function TrainingTourTooltipCompletedView({
	activeTrack,
	progress,
	nextTrack,
	onResetTrack,
	onTrackChange,
	onClose,
}: TrainingTourTooltipCompletedViewProps) {
	const stepCount = activeTrack.steps.length;
	const completedSummary =
		stepCount === 0
			? "В этом направлении пока нет шагов."
			: stepCount === 1
				? "Ключевой шаг направления выполнен."
				: stepCount === 2
					? "Оба ключевых шага направления выполнены."
					: stepCount % 10 === 1 && stepCount % 100 !== 11
						? `${stepCount} ключевой шаг направления выполнен.`
						: `Все ${stepCount} ${pluralizeRu(stepCount, "ключевой шаг", "ключевых шага", "ключевых шагов")} направления выполнены.`;

	return (
		<div className="px-3.5 py-3 space-y-2.5 text-xs">
			<div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400">
				<CheckCircle2 size={18} className="shrink-0" />
				<h3 className="text-sm font-bold m-0 text-[var(--ink,#0f172a)]">
					Квест «{activeTrack.shortTitle}» пройден!
				</h3>
			</div>
			<p className="text-[11px] text-[var(--muted,#64748b)] m-0 leading-relaxed">
				{completedSummary}
			</p>
			<div className="p-2 rounded-lg bg-[var(--paper-soft,#f8fafc)] border border-[var(--line,#e2e8f0)] flex items-center gap-1.5 flex-wrap">
				{CLINICAL_QUEST_TRACKS.map((t) => (
					<span
						key={t.id}
						className={`px-1.5 py-0.5 rounded text-[9px] font-semibold flex items-center gap-1 ${
							progress.tracksProgress[t.id]?.completed
								? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20"
								: "bg-[var(--line,#e2e8f0)] text-[var(--muted,#64748b)]"
						}`}
					>
						{progress.tracksProgress[t.id]?.completed && <CheckCircle2 size={9} />}
						<span>{t.shortTitle}</span>
					</span>
				))}
			</div>
			<div className="pt-2 flex items-center justify-between gap-2 border-t border-[var(--line,#e2e8f0)]">
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={() => onResetTrack(activeTrack.id)}
					style={{ minHeight: "44px" }}
				>
					<span>Пройти заново</span>
				</DenteButton>
				{nextTrack ? (
					<DenteButton
						type="button"
						variant="primary"
						size="lg"
						rightIcon={<ChevronRight size={14} aria-hidden="true" />}
						onClick={() => onTrackChange(nextTrack.id)}
						style={{ minHeight: "44px" }}
						data-testid="coach-mark-next-track-btn"
					>
						<span>К треку: {nextTrack.shortTitle}</span>
					</DenteButton>
				) : (
					<DenteButton
						type="button"
						variant="primary"
						size="lg"
						onClick={onClose}
						style={{ minHeight: "44px" }}
						data-testid="coach-mark-complete-all-btn"
					>
						<span>Завершить обучение</span>
					</DenteButton>
				)}
			</div>
		</div>
	);
}

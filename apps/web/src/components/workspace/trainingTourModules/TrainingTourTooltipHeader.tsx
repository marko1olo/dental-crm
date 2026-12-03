import React from "react";
import { X } from "lucide-react";
import type { QuestProgressState, QuestTrackId } from "./trainingTourTypes";
import { CLINICAL_QUEST_TRACKS } from "./questCatalogTracks";

export interface TrainingTourTooltipHeaderProps {
	readonly progress: QuestProgressState;
	readonly progressPercentage: number;
	readonly onTrackChange: (id: QuestTrackId) => void;
	readonly onClose: () => void;
}

export function TrainingTourTooltipHeader({
	progress,
	progressPercentage,
	onTrackChange,
	onClose,
}: TrainingTourTooltipHeaderProps) {
	return (
		<>
			<div className="px-3 py-2 bg-[var(--paper-soft)] border-b border-[var(--line)] flex items-center justify-between gap-2">
				<div className="flex items-center gap-2 min-w-0 flex-1">
					<select
						aria-label="Выбор ролевого сценария обучения"
						value={progress.activeTrackId}
						onChange={(e) => onTrackChange(e.target.value as QuestTrackId)}
						className="h-9 max-md:h-11 w-full min-w-0 rounded-lg border border-[var(--line)] bg-[var(--paper)] px-2.5 text-xs font-semibold text-[var(--ink)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/25"
						data-testid="training-tour-track-select"
					>
						{CLINICAL_QUEST_TRACKS.map((track) => {
							const isDone = progress.tracksProgress[track.id]?.completed;
							return (
								<option key={track.id} value={track.id}>
									{isDone ? `✓ ${track.shortTitle} — ${track.title}` : `${track.shortTitle} — ${track.title}`}
								</option>
							);
						})}
					</select>
				</div>

				<button
					type="button"
					onClick={onClose}
					className="min-h-[44px] min-w-[44px] w-10 h-10 flex items-center justify-center rounded-lg text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper)] transition-colors cursor-pointer shrink-0"
					aria-label="Закрыть обучение"
					title="Закрыть"
				>
					<X size={16} aria-hidden="true" />
				</button>
			</div>

			<div className="w-full bg-[var(--line)] h-1">
				<div
					className="bg-[var(--primary)] h-1 transition-all duration-300"
					style={{ width: `${progressPercentage}%` }}
				/>
			</div>
		</>
	);
}

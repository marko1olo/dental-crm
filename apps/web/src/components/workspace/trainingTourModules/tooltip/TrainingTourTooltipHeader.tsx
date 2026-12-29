import React from "react";
import { X } from "lucide-react";
import { DenteButton } from "../../../ui/DenteButton";
import { DenteSelect } from "../../../ui/DenteSelect";
import type { QuestProgressState, QuestTrackId } from "../trainingTourTypes";
import { CLINICAL_QUEST_TRACKS } from "../questCatalogTracks";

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
	const handleTrackSelect = (value: string) => {
		const matched = CLINICAL_QUEST_TRACKS.find((track) => track.id === value);
		if (matched) {
			onTrackChange(matched.id);
		}
	};

	return (
		<>
			<div className="px-3 py-2 bg-[var(--paper-soft,#f8fafc)] border-b border-[var(--line,#e2e8f0)] flex items-center justify-between gap-2">
				<div className="min-w-0 flex-1">
					<DenteSelect
						options={CLINICAL_QUEST_TRACKS.map((track) => {
							const isDone = progress.tracksProgress[track.id]?.completed;
							return {
								value: track.id,
								label: isDone ? `✓ ${track.title}` : track.title,
							};
						})}
						value={progress.activeTrackId}
						onChange={handleTrackSelect}
						ariaLabel="Выбор ролевого сценария обучения"
						testId="training-tour-track-select"
					/>
				</div>

				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					leftIcon={<X size={16} aria-hidden="true" />}
					onClick={onClose}
					className="shrink-0"
					style={{ minHeight: "44px", minWidth: "44px" }}
					aria-label="Закрыть обучение"
					title="Закрыть"
				/>
			</div>

			<div className="w-full bg-[var(--line,#e2e8f0)] h-1">
				<div
					className="bg-[var(--primary,#0d9488)] h-1 transition-all duration-300"
					style={{ width: `${progressPercentage}%` }}
				/>
			</div>
		</>
	);
}

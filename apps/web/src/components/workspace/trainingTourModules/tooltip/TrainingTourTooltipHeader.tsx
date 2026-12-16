import React from "react";
import { CheckCircle2, X } from "lucide-react";
import { DenteButton } from "../../../ui/DenteButton";
import type { QuestProgressState, QuestTrack, QuestTrackId } from "../trainingTourTypes";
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
	return (
		<>
			<div className="px-3 py-2 bg-[var(--paper-soft,#f8fafc)] border-b border-[var(--line,#e2e8f0)] flex items-center justify-between gap-1.5">
				<div className="flex items-center gap-1 overflow-x-auto no-scrollbar py-0.5">
					{CLINICAL_QUEST_TRACKS.map((t) => {
						const isActive = t.id === progress.activeTrackId;
						const isDone = progress.tracksProgress[t.id]?.completed;
						return (
							<DenteButton
								key={t.id}
								type="button"
								variant={isActive ? "primary" : "secondary"}
								size="sm"
								leftIcon={isDone ? <CheckCircle2 size={10} className="text-emerald-400" /> : undefined}
								onClick={() => onTrackChange(t.id)}
								className="shrink-0"
								style={{ fontSize: "10px", fontWeight: 600 }}
							>
								<span style={{ fontSize: "10px", fontWeight: 600 }}>{t.shortTitle}</span>
							</DenteButton>
						);
					})}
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
					title="Закрыть (Esc)"
				/>
			</div>

			<div className="w-full bg-[var(--line,#e2e8f0)] h-1">
				<div
					className="bg-[var(--teal,#0d9488)] h-1 transition-all duration-300"
					style={{ width: `${progressPercentage}%` }}
				/>
			</div>
		</>
	);
}

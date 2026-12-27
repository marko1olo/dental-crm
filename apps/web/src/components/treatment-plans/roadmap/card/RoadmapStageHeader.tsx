import React from "react";
import { Check, CheckCircle2, ChevronDown, ChevronUp, Clock } from "lucide-react";
import type { RoadmapStageData } from "../types.js";
import { DenteButton } from "../../../ui/DenteButton";

interface HeaderProps {
	readonly stage: RoadmapStageData;
	readonly isExpanded: boolean;
	readonly onToggle: () => void;
}

export const RoadmapStageHeader: React.FC<HeaderProps> = ({ stage, isExpanded, onToggle }) => {
	return (
		<div className="roadmap-stage-header flex-col sm:flex-row">
			<div className="flex items-start gap-3 flex-1 min-w-0 w-full">
				<div className={`roadmap-stage-num-badge ${stage.status}`}>
					{stage.status === "completed" ? <Check className="w-4 h-4" /> : <span>{stage.stageNumber}</span>}
				</div>

				<div className="roadmap-stage-title-wrap min-w-0 flex-1">
					<div className="roadmap-stage-name break-normal">{stage.titleRu}</div>
					<div className="roadmap-stage-desc break-normal">{stage.subtitleRu}</div>
				</div>
			</div>

			<div className="flex items-center gap-2 w-full sm:w-auto justify-between sm:justify-end shrink-0">
				<div className={`roadmap-stage-status-badge ${stage.status}`}>
					{stage.status === "completed" && (
						<>
							<CheckCircle2 className="w-3.5 h-3.5" />
							<span>Этап выполнен</span>
						</>
					)}
					{stage.status === "in_progress" && (
						<>
							<Clock className="w-3.5 h-3.5" />
							<span>В процессе</span>
						</>
					)}
					{stage.status === "planned" && <span>Запланировано</span>}
				</div>

				{stage.status === "completed" && (
					<span
						className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-black bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 shrink-0"
						data-testid={`stage-paid-badge-${stage.stageNumber}`}
					>
						<Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400 stroke-[3]" />
						<span>✓ ОПЛАЧЕНО 100%</span>
					</span>
				)}

				<DenteButton
					variant="ghost"
					size="sm"
					onClick={onToggle}
					className="max-md:min-h-[44px] max-md:min-w-[44px] sm:!h-8 sm:!w-8 !px-0"
					aria-label={isExpanded ? "Свернуть" : "Развернуть"}
					data-testid={`toggle-stage-btn-${stage.stageNumber}`}
					leftIcon={isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
				/>
			</div>
		</div>
	);
};

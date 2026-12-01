import * as React from "react";
import {
	type PipelineResponse,
	type PipelineStage,
	PIPELINE_STAGES,
	STAGE_CONFIG,
} from "./types";

export interface TreatmentPipelineMobileStagesProps {
	data: PipelineResponse | null;
	activeMobileStage: PipelineStage;
	onSelectMobileStage: (stage: PipelineStage) => void;
}

export const TreatmentPipelineMobileStages: React.FC<TreatmentPipelineMobileStagesProps> = ({
	data,
	activeMobileStage,
	onSelectMobileStage,
}) => {
	return (
		<div className="md:hidden" data-testid="pipeline-mobile-stages-bar">
			<div
				className="flex items-center gap-1.5 overflow-x-auto no-scrollbar [scrollbar-width:none] [&::-webkit-scrollbar]:hidden p-1 bg-[var(--paper-soft)] rounded-xl border border-[var(--line-subtle)]"
				role="tablist"
				aria-label="Этапы воронки планов лечения"
			>
				{PIPELINE_STAGES.map((stg) => {
					const cfg = STAGE_CONFIG[stg];
					const count = data?.summary.counts[stg] || 0;
					const isActive = activeMobileStage === stg;
					const hasOverdueDot = stg === "in_progress_abandoned" && count > 0;

					return (
						<button
							key={stg}
							type="button"
							role="tab"
							aria-selected={isActive}
							onClick={() => onSelectMobileStage(stg)}
							className={`min-h-[48px] h-12 px-3 rounded-lg text-xs font-semibold transition inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 touch-manipulation cursor-pointer ${
								isActive
									? "bg-[var(--paper)] text-[var(--ink)] shadow-sm border border-[var(--line)]"
									: "bg-transparent text-[var(--ink-muted)] hover:bg-[var(--paper-hover)]/30 hover:text-[var(--ink)] border border-transparent"
							}`}
							data-testid={`pipeline-mobile-stage-${stg}`}
						>
							{hasOverdueDot && (
								<span
									className="w-2 h-2 rounded-full shrink-0"
									style={{ backgroundColor: cfg.accentColor }}
									aria-hidden="true"
								/>
							)}
							<span className="leading-tight whitespace-nowrap">{cfg.shortTitle}</span>
							<span className="px-1.5 py-0.5 rounded-full text-xs font-mono font-semibold leading-none tabular-nums bg-[var(--paper-soft)] text-[var(--ink-muted)] border border-[var(--line)]">
								{count}
							</span>
						</button>
					);
				})}
			</div>
		</div>
	);
};

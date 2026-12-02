import * as React from "react";
import { DenteButton } from "../../../components/ui/DenteButton";
import type { PipelineResponse, PipelineStageFilter } from "./types";
import { formatRub, PIPELINE_STAGES, STAGE_CONFIG } from "./types";

export interface PipelineKpiSummaryProps {
	data: PipelineResponse;
	selectedStage?: PipelineStageFilter;
	onSelectStage?: (stage: PipelineStageFilter) => void;
}

export const PipelineKpiSummary: React.FC<PipelineKpiSummaryProps> = ({
	data,
	selectedStage = "all",
	onSelectStage,
}) => {
	const isTotalActive = selectedStage === "all";
	const analytics = data.summary.analytics;
	const averagePlanRub = analytics?.averagePlanRub ?? 0;

	return (
		<div className="hidden sm:grid sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
			{/* All Stages (Total) Button */}
			<DenteButton
				variant="secondary"
				size="md"
				onClick={() => onSelectStage?.("all")}
				className={`h-auto px-3.5 py-3 rounded-2xl flex-col items-stretch justify-start text-left shadow-sm space-y-1 relative ${
					isTotalActive
						? "bg-[var(--paper-soft)] border-[var(--primary)] shadow-md"
						: "bg-[var(--paper)] hover:border-[var(--line-strong)] hover:shadow-md"
				}`}
				style={{
					borderTop: "3px solid var(--primary)",
				}}
			>
				<div className="flex items-center justify-between gap-1 w-full">
					<div className="text-xs font-semibold text-[var(--muted)] truncate">
						Все этапы
					</div>
					{isTotalActive && (
						<span className="w-2 h-2 rounded-full bg-[var(--primary)] shrink-0" title="Выбран" />
					)}
				</div>
				<div className="text-base sm:text-lg font-bold font-mono tracking-tight text-[var(--primary)] flex items-center justify-between gap-1 w-full">
					<span>
						{data.summary.counts.total}{" "}
						<span className="text-xs font-normal text-[var(--muted)]">пл.</span>
					</span>
					{analytics && data.summary.counts.total > 0 && (
						<span
							className="text-xs font-mono px-1.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-semibold tabular-nums"
							title="Процент принятых планов лечения"
						>
							Конверсия {analytics.acceptanceRatePercent}%
						</span>
					)}
				</div>
				<div className="flex items-center justify-between text-xs font-semibold text-[var(--text)] truncate w-full">
					<span className="truncate">{formatRub(data.summary.totalsRub.total)}</span>
					{averagePlanRub > 0 && (
						<span className="text-xs text-[var(--muted)] font-mono ml-1 shrink-0 tabular-nums" title="Средний чек комплексного плана">
							~{formatRub(averagePlanRub)}
						</span>
					)}
				</div>
			</DenteButton>

			{/* 5 Stages */}
			{PIPELINE_STAGES.map((stg) => {
				const cfg = STAGE_CONFIG[stg];
				const count = data.summary.counts[stg] || 0;
				const totalRub = data.summary.totalsRub[stg] || 0;
				const isActive = selectedStage === stg;

				return (
					<DenteButton
						key={stg}
						variant="secondary"
						size="md"
						onClick={() => onSelectStage?.(stg)}
						className={`h-auto px-3.5 py-3 rounded-2xl flex-col items-stretch justify-start text-left shadow-sm space-y-1 relative ${
							isActive
								? "bg-[var(--paper-soft)] border-[var(--primary)] shadow-md"
								: "bg-[var(--paper)] hover:border-[var(--line-strong)] hover:shadow-md"
						}`}
						style={{
							borderTop: `3px solid ${cfg.accentColor}`,
						}}
					>
						<div className="flex items-center justify-between gap-1 w-full">
							<div className="text-xs font-semibold text-[var(--muted)] truncate">
								{cfg.title}
							</div>
							{isActive && (
								<span className="w-2 h-2 rounded-full bg-[var(--primary)] shrink-0" title="Выбран" />
							)}
						</div>
						<div className="text-base sm:text-lg font-bold font-mono tracking-tight text-[var(--text)] w-full">
							{count}{" "}
							<span className="text-xs font-normal text-[var(--muted)]">пл.</span>
						</div>
						<div className="text-xs font-semibold text-[var(--text)] truncate w-full">
							{formatRub(totalRub)}
						</div>
					</DenteButton>
				);
			})}
		</div>
	);
};

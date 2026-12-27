import React from "react";
import { AlertCircle, Clock, ShieldCheck } from "lucide-react";
import { pluralizeRu } from "../../../../lib/russianPlural.js";
import { formatFdiToothName } from "../../../portal/patientPortalEngine.js";
import { CANONICAL_ROADMAP_META } from "../roadmapPriceHelpers.js";
import type { RoadmapStageData } from "../types.js";

interface DetailsProps {
	readonly stage: RoadmapStageData;
}

export const RoadmapStageClinicalDetails: React.FC<DetailsProps> = ({ stage }) => {
	const meta = CANONICAL_ROADMAP_META[stage.stageKind] || CANONICAL_ROADMAP_META.stage_2_therapy;
	const completedProcsCount = stage.procedures.filter((p) => p.isCompleted).length;
	const percent = stage.procedures.length > 0 ? Math.round((completedProcsCount / stage.procedures.length) * 100) : 0;
	const totalProcNoun = pluralizeRu(stage.procedures.length, "процедуры", "процедур", "процедур");

	return (
		<>
			{stage.procedures.length > 0 && (
				<div className="roadmap-stage-progress-indicator mb-3" data-testid={`stage-progress-${stage.stageNumber}`}>
					<div className="flex items-center justify-between gap-2 text-xs mb-1.5 flex-wrap">
						<span className="font-medium text-[var(--muted,var(--ink-muted))]">Прогресс этапа:</span>
						<span className="font-semibold text-[var(--ink)] tabular-nums">
							{`Выполнено ${completedProcsCount} из ${stage.procedures.length} ${totalProcNoun} (${percent}%)`}
						</span>
					</div>
					<div className="w-full h-1.5 rounded-full bg-[var(--paper-soft)] overflow-hidden">
						<div className="h-full rounded-full bg-emerald-500 transition-all duration-300" style={{ width: `${percent}%` }} />
					</div>
				</div>
			)}

			<div className="text-xs font-medium text-[var(--muted,var(--ink-muted))] pb-3 mb-3 border-b border-[var(--line)] leading-relaxed">
				<strong className="text-[var(--ink)] font-semibold">Цель этапа: </strong>
				{stage.patientGoalRu}
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-3 pb-3 border-b border-[var(--line)] text-xs">
				<div className="min-w-0">
					<div className="text-xs font-semibold text-cyan-700 dark:text-cyan-400 flex items-center gap-1.5 mb-0.5">
						<Clock size={13} className="shrink-0" />
						<span>Сроки и длительность</span>
					</div>
					<div className="text-xs font-medium text-[var(--ink)] leading-relaxed">{stage.timelineRu || meta.timelineRu}</div>
				</div>

				<div className="min-w-0">
					<div className="text-xs font-semibold text-amber-700 dark:text-amber-400 flex items-center gap-1.5 mb-0.5">
						<AlertCircle size={13} className="shrink-0" />
						<span>Подготовка пациента</span>
					</div>
					<div className="text-xs font-medium text-[var(--muted,var(--ink-muted))] leading-relaxed">{stage.preparationRu || meta.preparationRu}</div>
				</div>

				<div className="min-w-0">
					<div className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5 mb-0.5">
						<ShieldCheck size={13} className="shrink-0" />
						<span>Гарантия клиники</span>
					</div>
					<div className="text-xs font-medium text-[var(--muted,var(--ink-muted))] leading-relaxed">{stage.warrantyRu || meta.warrantyRu}</div>
				</div>
			</div>

			{Boolean(stage.teethFdiList && stage.teethFdiList.length > 0) && (
				<div className="roadmap-teeth-row">
					<span className="text-xs font-medium text-[var(--muted,var(--ink-muted))] mr-1 self-center">Зубы:</span>
					{stage.teethFdiList.map((tooth) => (
						<span key={tooth} className="roadmap-tooth-tag" title={formatFdiToothName(tooth)}>{tooth}</span>
					))}
				</div>
			)}
		</>
	);
};

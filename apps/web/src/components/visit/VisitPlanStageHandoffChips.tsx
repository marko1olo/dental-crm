import React from "react";
import { Layers } from "lucide-react";
import { DenteButton } from "../ui";
import type { PlanStageOption } from "./visitPlanStageHandoff";

export interface VisitPlanStageHandoffChipsProps {
	readonly stages: readonly PlanStageOption[];
	readonly allPlanItemsCount: number;
	readonly selectedStageKey: number | "all";
	readonly onSelectStageKey: (key: number | "all") => void;
}

export const VisitPlanStageHandoffChips: React.FC<VisitPlanStageHandoffChipsProps> = ({
	stages,
	allPlanItemsCount,
	selectedStageKey,
	onSelectStageKey,
}) => {
	return (
		<div
			data-testid="handoff-stage-chips-selector"
			className="pt-1.5 border-t border-[var(--teal,#0d9488)]/20 flex items-center gap-1.5 flex-wrap"
		>
			<span className="text-[11px] font-semibold text-[var(--muted,#64748b)] mr-1 flex items-center gap-1">
				<Layers size={13} />
				<span>Этап визита:</span>
			</span>

			{stages.map((stg) => {
				const isSelected = selectedStageKey === stg.stageNumber;
				const isTarget = stg.isCurrentTarget;

				return (
					<DenteButton
						key={stg.stageNumber}
						type="button"
						variant={isSelected ? "primary" : "secondary"}
						size="sm"
						data-testid={`handoff-stage-chip-${stg.stageNumber}`}
						onClick={() => onSelectStageKey(stg.stageNumber)}
						className="font-medium shadow-2xs"
					>
						<span>Этап {stg.stageNumber}</span>
						{stg.isCompleted && (
							<span
								data-testid={`handoff-stage-chip-${stg.stageNumber}-completed`}
								className={`text-[10px] font-bold ${isSelected ? "text-white" : "text-emerald-600 dark:text-emerald-400"}`}
								title="Этап выполнен"
							>
								✓
							</span>
						)}
						{isTarget && (
							<span
								style={{
									backgroundColor: isSelected
										? "rgba(255,255,255,0.25)"
										: "var(--teal-surface, rgba(13,148,136,0.12))",
									color: isSelected ? "#ffffff" : "var(--primary-text, var(--teal))",
								}}
								className="text-[9px] px-1 py-0.5 rounded font-bold"
								title="Целевой этап из записи расписания"
							>
								Запись
							</span>
						)}
						<span className="opacity-80 text-[10px]">({stg.items.length})</span>
					</DenteButton>
				);
			})}

			<DenteButton
				type="button"
				variant={selectedStageKey === "all" ? "primary" : "secondary"}
				size="sm"
				data-testid="handoff-stage-chip-all"
				onClick={() => onSelectStageKey("all")}
				className="font-medium shadow-2xs"
			>
				<span>Все услуги</span>
				<span className="opacity-80 text-[10px]">({allPlanItemsCount})</span>
			</DenteButton>
		</div>
	);
};

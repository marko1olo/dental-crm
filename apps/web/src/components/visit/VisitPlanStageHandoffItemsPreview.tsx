import React from "react";
import { Tag } from "lucide-react";
import type { PlanStageItem } from "./visitPlanStageHandoff";

export type VisitPlanStageHandoffItem = PlanStageItem;

export interface VisitPlanStageHandoffItemsPreviewProps {
	readonly selectedItems: readonly VisitPlanStageHandoffItem[];
}

export const VisitPlanStageHandoffItemsPreview: React.FC<VisitPlanStageHandoffItemsPreviewProps> = ({
	selectedItems,
}) => {
	if (selectedItems.length === 0) return null;

	return (
		<div
			data-testid="handoff-stage-items-preview"
			className="text-[11px] text-[var(--ink-muted)] bg-[var(--paper-soft)] p-2 rounded-lg border border-[var(--line)] flex items-center gap-1.5 flex-wrap"
		>
			<span className="font-semibold text-[var(--ink)] shrink-0 flex items-center gap-1">
				<Tag size={11} className="text-[var(--primary-text)]" />
				<span>Включает:</span>
			</span>
			{selectedItems.slice(0, 4).map((it, idx) => {
				const tooth = it.toothNumber || it.toothCode ? ` (зуб ${it.toothNumber || it.toothCode})` : "";
				const title = it.name || it.title || it.medicalTitleRu || it.priceId || "Услуга";
				return (
					<span
						key={it.id || idx}
						className="px-1.5 py-0.5 rounded bg-[var(--paper)] border border-[var(--line)] text-[10px] text-[var(--ink)]"
					>
						{title}
						{tooth}
					</span>
				);
			})}
			{selectedItems.length > 4 && (
				<span className="text-[10px] text-[var(--muted,#94a3b8)]">
					+ ещё {selectedItems.length - 4}
				</span>
			)}
		</div>
	);
};

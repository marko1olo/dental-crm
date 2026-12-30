/**
 * RadiologyArchiveStats.tsx — Сводная статистика картотеки снимков (Мандат 8b).
 */

import React from "react";
import type { ImagingStudy } from "@dental/shared";

export interface RadiologyArchiveStatsProps {
	readonly studies: ImagingStudy[];
	readonly analysisJobsSummary?: {
		readonly total: number;
		readonly active: number;
		readonly completed: number;
		readonly failed: number;
	} | undefined;
}

export const RadiologyArchiveStats: React.FC<RadiologyArchiveStatsProps> = ({
	studies,
	analysisJobsSummary,
}) => {
	const total = studies.length;
	const cbctCount = studies.filter((s) => s.modality === "CT" || s.modality === "DX").length;
	const boundCount = studies.filter((s) => Boolean(s.patientId)).length;
	const unassignedCount = total - boundCount;

	return (
		<div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-1.5 bg-[var(--paper)] border-b border-[var(--line)] text-xs text-[var(--ink-muted)] shrink-0">
			<span className="whitespace-nowrap">
				Всего: <strong className="text-[var(--ink)]">{total}</strong>
			</span>
			<span className="whitespace-nowrap">
				КТ 3D: <strong className="text-[var(--primary-text)]">{cbctCount}</strong>
			</span>
			<span className="whitespace-nowrap">
				В картах: <strong className="text-[var(--ink)]">{boundCount}</strong>
			</span>
			<span className="whitespace-nowrap">
				Без карты: <strong className={unassignedCount > 0 ? "text-[var(--warn-fg)]" : "text-[var(--ink)]"}>{unassignedCount}</strong>
			</span>
			{analysisJobsSummary && analysisJobsSummary.total > 0 ? (
				<span className="whitespace-nowrap" data-testid="radiology-analysis-jobs-badge">
					Анализ снимков:{" "}
					<strong className="text-[var(--ink)]">
						{analysisJobsSummary.active > 0
							? `в работе ${analysisJobsSummary.active}`
							: `готово ${analysisJobsSummary.completed}`}
					</strong>
				</span>
			) : null}
		</div>
	);
};

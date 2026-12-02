import React from "react";
import {
	type PatientRadiationExposureRecord,
	dentalRadiologyStudyLabels,
} from "@dental/shared";
import { DenteBadge, DenteCard, DenteEmptyState, DenteVirtualTable, type DenteVirtualColumn } from "../../../ui/index.js";

export interface RadiationDoseTableProps {
	records: PatientRadiationExposureRecord[];
}

export const RadiationDoseTable: React.FC<RadiationDoseTableProps> = ({ records }) => {
	const getStudyLabel = (studyType: string): string => {
		const entry = Object.entries(dentalRadiologyStudyLabels).find(([k]) => k === studyType);
		return entry ? String(entry[1]) : studyType;
	};

	const columns: DenteVirtualColumn<PatientRadiationExposureRecord>[] = [
		{
			key: "date",
			header: "Дата",
			widthClass: "w-28",
			render: (r) => <span className="text-xs text-[var(--ink)]">{r.studyDate}</span>,
		},
		{
			key: "studyType",
			header: "Вид исследования",
			render: (r) => <span className="text-xs font-medium text-[var(--ink)]">{getStudyLabel(r.studyType)}</span>,
		},
		{
			key: "area",
			header: "Область",
			widthClass: "w-32",
			render: (r) => <span className="text-xs text-[var(--ink-muted)]">{r.anatomicalArea}</span>,
		},
		{
			key: "apparatus",
			header: "Аппарат",
			widthClass: "w-40",
			render: (r) => <span className="text-xs text-[var(--ink-muted)]">{r.apparatusModel}</span>,
		},
		{
			key: "doseMsv",
			header: "Доза (мЗв)",
			align: "right",
			widthClass: "w-24",
			render: (r) => (
				<span className="font-mono font-semibold text-xs text-[var(--ink)] tabular-nums">
					{Number(r.effectiveDoseMsv ?? 0).toFixed(4)}
				</span>
			),
		},
		{
			key: "doseUsv",
			header: "Доза (мкЗв)",
			align: "right",
			widthClass: "w-24",
			render: (r) => (
				<span className="font-mono text-xs text-[var(--ink-muted)] tabular-nums">
					{Number(r.effectiveDoseMicrosieverts ?? (r.effectiveDoseMsv ? r.effectiveDoseMsv * 1000 : 0)).toFixed(1)}
				</span>
			),
		},
		{
			key: "radiologist",
			header: "Исполнитель",
			widthClass: "w-36",
			render: (r) => <span className="text-xs text-[var(--ink)]">{r.radiologistFullName}</span>,
		},
	];

	return (
		<DenteVirtualTable
			rows={records}
			columns={columns}
			getRowKey={(r, idx) => r.id || `dose-${idx}`}
			ariaLabel="Таблица дозовых нагрузок"
			emptyState={
				<DenteEmptyState
					title="Исследования не зарегистрированы"
					description="Добавьте снимок или исследование выше для расчёта годовой дозы."
				/>
			}
			renderMobileCard={(r) => (
				<DenteCard padding="sm" className="space-y-1.5">
					<div className="flex items-center justify-between gap-2">
						<span className="text-xs font-semibold text-[var(--ink)]">{getStudyLabel(r.studyType)}</span>
						<DenteBadge tone="info">
							{Number(r.effectiveDoseMsv ?? 0).toFixed(4)} мЗв
						</DenteBadge>
					</div>
					<div className="text-xs text-[var(--ink-muted)]">
						{r.studyDate} · {r.anatomicalArea} · {r.apparatusModel}
					</div>
					<div className="text-[11px] text-[var(--ink-muted)]">Исполнитель: {r.radiologistFullName}</div>
				</DenteCard>
			)}
		/>
	);
};

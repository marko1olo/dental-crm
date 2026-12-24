import React from "react";
import {
	type PatientRadiationExposureRecord,
	dentalRadiologyStudyLabels,
} from "@dental/shared";
import { DenteBadge, DenteCard, DenteEmptyState, DenteVirtualTable, type DenteVirtualColumn } from "../../../ui/index.js";
import { parseStrictFiniteNumber } from "../../../../utils/strictNumberParsing";

function formatDoseValue(value: unknown, digits: number): string {
	const parsed = parseStrictFiniteNumber(value);
	return parsed === null ? "—" : parsed.toFixed(digits);
}

function formatMicrosieverts(record: PatientRadiationExposureRecord): string {
	const direct = parseStrictFiniteNumber(record.effectiveDoseMicrosieverts);
	if (direct !== null) return direct.toFixed(1);
	const msv = parseStrictFiniteNumber(record.effectiveDoseMsv);
	return msv === null ? "—" : (msv * 1000).toFixed(1);
}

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
					{formatDoseValue(r.effectiveDoseMsv, 4)}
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
					{formatMicrosieverts(r)}
				</span>
			),
		},
		{
			key: "radiologist",
			header: "Исполнитель",
			widthClass: "w-36",
			render: (r) => <span className="text-xs text-[var(--ink)]">{r.radiologistFullName || "—"}</span>,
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
							{formatDoseValue(r.effectiveDoseMsv, 4)} мЗв
						</DenteBadge>
					</div>
					<div className="text-xs text-[var(--ink-muted)]">
						{r.studyDate} · {r.anatomicalArea} · {r.apparatusModel}
					</div>
					<div className="text-[11px] text-[var(--ink-muted)]">Исполнитель: {r.radiologistFullName || "—"}</div>
				</DenteCard>
			)}
		/>
	);
};

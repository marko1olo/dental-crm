import { dentalRadiologyStudyLabels } from "@dental/shared";
import type React from "react";
import { ShieldCheck } from "lucide-react";
import { DenteEmptyState, DenteVirtualTable, type DenteVirtualColumn } from "../ui";
import type { RadiationSafetyRecord } from "./radiationSafetyTypes.js";

const RADIATION_SAFETY_COLUMNS: readonly DenteVirtualColumn<RadiationSafetyRecord>[] = [
	{
		key: "studyDate",
		header: "Дата",
		widthClass: "w-28",
		render: (rec) => <span className="font-mono text-[var(--muted)]">{rec.studyDate}</span>,
	},
	{
		key: "studyType",
		header: "Исследование",
		widthClass: "min-w-[160px]",
		render: (rec) => (
			<span className="font-semibold text-[var(--ink)]">
				{dentalRadiologyStudyLabels[rec.studyType] || rec.studyType}
			</span>
		),
	},
	{
		key: "anatomicalArea",
		header: "Область",
		widthClass: "min-w-[120px]",
		render: (rec) => <span className="text-[var(--ink)]">{rec.anatomicalArea}</span>,
	},
	{
		key: "apparatusName",
		header: "Аппарат",
		widthClass: "min-w-[120px]",
		render: (rec) => <span className="text-[var(--muted)]">{rec.apparatusName}</span>,
	},
	{
		key: "effectiveDoseMsv",
		header: "Доза (мЗв)",
		align: "right",
		widthClass: "w-28",
		render: (rec) => (
			<span className="font-mono font-bold text-[var(--primary-text,var(--accent-text))]">
				{rec.effectiveDoseMsv.toFixed(4)}
			</span>
		),
	},
	{
		key: "effectiveDoseMicrosv",
		header: "мкЗв",
		align: "right",
		widthClass: "w-24",
		render: (rec) => <span className="font-mono text-[var(--muted)]">{rec.effectiveDoseMicrosv.toFixed(1)}</span>,
	},
	{
		key: "doctorName",
		header: "Врач",
		widthClass: "min-w-[130px]",
		render: (rec) => <span className="text-[var(--muted)]">{rec.doctorName}</span>,
	},
];

export const RadiationSafetyTable: React.FC<{
	records: RadiationSafetyRecord[];
}> = ({ records }) => {
	if (records.length === 0) {
		return (
			<div data-testid="dose-records-empty">
				<DenteEmptyState
					icon={<ShieldCheck className="w-10 h-10 stroke-1" />}
					title="Записи о лучевой нагрузке отсутствуют"
					description="При регистрации прицельных снимков и КЛКТ дозиметрия рассчитывается автоматически по нормам радиационной безопасности."
				/>
			</div>
		);
	}

	return (
		<div data-testid="dose-records-table">
			<DenteVirtualTable
				rows={records}
				columns={RADIATION_SAFETY_COLUMNS}
				getRowKey={(rec) => rec.id}
				rowHeightPx={46}
				containerHeightPx={360}
				ariaLabel="Журнал лучевой нагрузки пациента"
				renderMobileCard={(rec) => (
					<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] space-y-1.5 text-xs">
						<div className="flex items-center justify-between gap-2">
							<span className="font-semibold text-[var(--ink)]">
								{dentalRadiologyStudyLabels[rec.studyType] || rec.studyType}
							</span>
							<span className="font-mono font-bold text-[var(--primary-text,var(--accent-text))]">
								{rec.effectiveDoseMsv.toFixed(4)} мЗв
							</span>
						</div>
						<div className="flex items-center justify-between gap-2 text-[var(--muted)]">
							<span>{rec.anatomicalArea} · {rec.apparatusName}</span>
							<span className="font-mono">{rec.studyDate}</span>
						</div>
						<div className="text-[var(--muted)]">Врач: {rec.doctorName}</div>
					</div>
				)}
			/>
		</div>
	);
};

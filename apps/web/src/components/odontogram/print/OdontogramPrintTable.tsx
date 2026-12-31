import React from "react";
import { DenteVirtualTable, type DenteVirtualColumn } from "../../ui";
import {
	TOOTH_STATE_LABELS,
	type ToothData,
	type ToothState,
} from "../ToothChart";
import {
	getToothAnatomicalNameRu,
	getToothFolkAndAnatomicalNameRu,
} from "../../../lib/clinicalProtocols";

export interface OdontogramPrintTableProps {
	teethData: ToothData[];
}

const LEGEND_ITEMS = [
	{ color: "bg-red-600", label: "Кариес (Caries)" },
	{ color: "bg-rose-600", label: "Пульпит (Pulpitis)" },
	{ color: "bg-orange-500", label: "Периодонтит (Periodontitis)" },
	{ color: "bg-teal-600", label: "Пломба (Filled)" },
	{ color: "bg-blue-600", label: "Коронка (Crown)" },
	{ color: "bg-purple-600", label: "Имплантат (Implant)" },
	{ color: "bg-indigo-600", label: "Имплантат в плане" },
	{ color: "bg-slate-400", label: "Отсутствует (Missing)" },
	{ color: "bg-[var(--ok-fg)] print:bg-emerald-700", label: "Здоров (Healthy)" },
];

export const OdontogramPrintTable: React.FC<OdontogramPrintTableProps> = ({ teethData }) => {
	const pathologyTeeth = teethData.filter((t) => t.state && t.state !== "Healthy");

	return (
		<div className="mt-4 pt-3 border-t border-[var(--line)] print:border-slate-200 text-xs" style={{ pageBreakInside: "avoid", breakInside: "avoid" }}>
			<div className="mb-3">
				<h3 className="font-bold text-[var(--ink)] print:text-slate-900 mb-1.5 text-[11px] tracking-wide">
					Условные обозначения патологий и состояний зубов:
				</h3>
				<div className="flex flex-wrap items-center gap-3 text-[11px]">
					{LEGEND_ITEMS.map((item) => (
						<div key={item.label} className="flex items-center gap-1.5">
							<span className={`w-3 h-3 rounded-full ${item.color} inline-block shrink-0 border border-[var(--line)] print:border-slate-400`} />
							<span>{item.label}</span>
						</div>
					))}
				</div>
			</div>

			<div>
				<h3 className="font-bold text-[var(--ink)] print:text-slate-900 mb-1.5 text-xs tracking-wide">
					Таблица выявленных патологий и анатомический статус:
				</h3>
				{pathologyTeeth.length === 0 ? (
					<div className="p-2.5 rounded-lg border border-[var(--line)] print:border-slate-200 bg-[var(--paper-soft)] print:bg-slate-50 text-[var(--ink-muted)] print:text-slate-600 text-xs italic">
						Все зубы зубного ряда интактны (клинически здоровы, патологий не выявлено).
					</div>
				) : (
					<DenteVirtualTable
						rows={pathologyTeeth}
						getRowKey={(t) => String(t.toothNumber)}
						rowHeightPx={40}
						containerHeightPx={1800}
						className="print:border-slate-300"
						ariaLabel="Таблица выявленных патологий и анатомический статус"
						columns={[
							{
								key: "toothNumber",
								header: "Зуб",
								align: "center",
								widthClass: "w-16",
								render: (t) => <span className="font-mono font-bold">{t.toothNumber}</span>,
							},
							{
								key: "folkName",
								header: "Обиходное название",
								render: (t) => <span className="font-medium">{getToothFolkAndAnatomicalNameRu(t.toothNumber)}</span>,
							},
							{
								key: "anatName",
								header: "Анатомическое название",
								render: (t) => <span className="text-[var(--ink-2)] print:text-slate-700">{getToothAnatomicalNameRu(t.toothNumber)}</span>,
							},
							{
								key: "surfaces",
								header: "Поверхности",
								render: (t) => (
									<span className="text-[var(--ink-muted)] print:text-slate-600">
										{t.surfaces && t.surfaces.length > 0 ? t.surfaces.join(", ") : "—"}
									</span>
								),
							},
							{
								key: "state",
								header: "Клинический статус",
								render: (t) => (
									<span className="font-bold text-[var(--ink)] print:text-slate-900">
										{TOOTH_STATE_LABELS[t.state] || t.state}
									</span>
								),
							},
						]}
					/>
				)}
			</div>
		</div>
	);
};

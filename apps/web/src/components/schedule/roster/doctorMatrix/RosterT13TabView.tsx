import React, { useMemo } from "react";
import { CalendarDays } from "lucide-react";
import {
	DenteEmptyState,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../../../ui";
import { RosterHeaderToolbar } from "./RosterHeaderToolbar";
import type { MonthNormInfo, T13RowData } from "./types";

interface RosterT13TabViewProps {
	monthNormObj?: MonthNormInfo | undefined;
	selectedYear: number;
	t13Matrix: T13RowData[];
	onOpenT13Timesheet?: (() => void) | undefined;
	onOpenInternalT13Modal: () => void;
	onExportT13: () => void;
	onClose: () => void;
}

function getCodeToneClass(code: string): string {
	switch (code) {
		case "Я":
			return "bg-[var(--ok-bg)] text-[var(--ok-fg)]";
		case "Н":
			return "bg-[var(--paper-soft)] text-[var(--primary-text)]";
		case "Б":
			return "bg-[var(--bad-bg)] text-[var(--bad-fg)]";
		case "ОТ":
			return "bg-[var(--primary-soft)] text-[var(--ink-muted)]";
		default:
			return "text-[var(--ink-muted)]";
	}
}

export const RosterT13TabView: React.FC<RosterT13TabViewProps> = ({
	monthNormObj,
	selectedYear,
	t13Matrix,
	onOpenT13Timesheet,
	onOpenInternalT13Modal,
	onExportT13,
	onClose,
}) => {
	const dayTemplate = t13Matrix[0]?.days ?? [];

	const columns = useMemo<readonly DenteVirtualColumn<T13RowData>[]>(
		() => [
			{
				key: "tabNumber",
				header: "Таб №",
				widthClass: "w-[56px]",
				render: (row) => <span className="font-bold tabular-nums">{row.tabNumber}</span>,
			},
			{
				key: "staffName",
				header: "ФИО сотрудника",
				widthClass: "w-[180px]",
				render: (row) => (
					<div>
						<div className="font-semibold text-[var(--ink)]">{row.staffName}</div>
						<div className="text-[11px] text-[var(--ink-muted)]">{row.position}</div>
					</div>
				),
			},
			...dayTemplate.map<DenteVirtualColumn<T13RowData>>((d, idx) => ({
				key: `day-${d.dayOfMonth}`,
				header: String(d.dayOfMonth),
				align: "center",
				render: (row) => {
					const dayCell = row.days[idx];
					if (!dayCell) return <span className="text-[var(--ink-muted)]">—</span>;
					return (
						<div className="flex flex-col items-center leading-tight gap-0.5">
							<span className={`px-1 rounded text-[11px] font-semibold ${getCodeToneClass(dayCell.code)}`}>
								{dayCell.code}
							</span>
							<span className="text-[10px] text-[var(--ink-muted)] tabular-nums">
								{dayCell.hours > 0 ? dayCell.hours.toFixed(1) : ""}
							</span>
						</div>
					);
				},
			})),
			{
				key: "daysTotal",
				header: "Дней",
				align: "right",
				render: (row) => <span className="font-bold tabular-nums">{row.totalMonthDays}</span>,
			},
			{
				key: "hoursTotal",
				header: "Часов",
				align: "right",
				render: (row) => (
					<span className="font-bold text-[var(--primary-text)] tabular-nums">
						{row.totalMonthHours.toFixed(1)}
					</span>
				),
			},
			{
				key: "nightTotal",
				header: "Ночных",
				align: "right",
				render: (row) => <span className="tabular-nums">{row.totalNightHours.toFixed(1)}</span>,
			},
			{
				key: "overtimeTotal",
				header: "Сверхуроч.",
				align: "right",
				render: (row) => (
					<span className={row.overtimeHours > 0 ? "text-[var(--bad-fg)] font-semibold tabular-nums" : "tabular-nums"}>
						{row.overtimeHours > 0 ? `+${row.overtimeHours.toFixed(1)}` : "—"}
					</span>
				),
			},
		],
		[dayTemplate],
	);

	return (
		<div className="flex flex-col gap-4">
			<RosterHeaderToolbar
				monthNormObj={monthNormObj}
				selectedYear={selectedYear}
				onOpenT13Timesheet={onOpenT13Timesheet}
				onOpenInternalT13Modal={onOpenInternalT13Modal}
				onExportT13={onExportT13}
				onClose={onClose}
			/>

			<div className="t13-table-wrapper">
				<DenteVirtualTable
					rows={t13Matrix}
					columns={columns}
					getRowKey={(row) =>
						row.tabNumber !== undefined && row.tabNumber !== ""
							? String(row.tabNumber)
							: `${row.staffName ?? "staff"}-${row.position ?? ""}`
					}
					rowHeightPx={56}
					containerHeightPx={480}
					ariaLabel="Табель учёта рабочего времени (форма Т-13)"
					emptyState={
						<DenteEmptyState
							icon={<CalendarDays className="w-8 h-8" />}
							title="Нет данных для формирования табеля учёта времени"
							description="Добавьте врачей и ассистентов в разделе персонала"
						>
							<a
								href="/settings?tab=staff"
								className="roster-btn roster-btn-secondary inline-flex items-center gap-2 min-h-[36px] no-underline"
							>
								+ Добавить врачей и ассистентов
							</a>
						</DenteEmptyState>
					}
					renderMobileCard={(row) => (
						<div className="space-y-2 text-xs">
							<div className="flex items-start justify-between gap-2">
								<div>
									<div className="font-bold text-sm text-[var(--ink)]">{row.staffName}</div>
									<div className="text-[var(--ink-muted)]">
										Таб № {row.tabNumber} • {row.position}
									</div>
								</div>
								<span className="font-bold text-[var(--primary-text)] tabular-nums shrink-0">
									{row.totalMonthHours.toFixed(1)} ч ({row.totalMonthDays} дн.)
								</span>
							</div>
							<div className="grid grid-cols-7 gap-1 pt-1.5 border-t border-[var(--line)]">
								{row.days.map((d) => (
									<div
										key={d.dayOfMonth}
										className={`rounded p-1 text-center ${getCodeToneClass(d.code)}`}
									>
										<div className="text-[10px] opacity-75">{d.dayOfMonth}</div>
										<div className="font-semibold text-[11px]">{d.code}</div>
									</div>
								))}
							</div>
						</div>
					)}
				/>
			</div>
		</div>
	);
};

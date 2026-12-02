import React, { useMemo } from "react";
import {
	DenteBadge,
	DenteEmptyState,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../../ui/index.js";
import type { BactericidalLogItem } from "./useBactericidalState";

export interface BactericidalDesktopTableProps {
	readonly logs: readonly BactericidalLogItem[];
	readonly loading: boolean;
}

const MODE_LABELS: Readonly<Record<string, string>> = {
	continuous_presence: "В присутствии людей",
	pre_op_preparation: "Предоперационная подготовка",
	post_cleaning: "Заключительная после уборки",
};

export function BactericidalDesktopTable({ logs, loading }: BactericidalDesktopTableProps) {
	const columns = useMemo<readonly DenteVirtualColumn<BactericidalLogItem>[]>(
		() => [
			{
				key: "date",
				header: "Дата сеанса",
				render: (log) => <span className="font-semibold text-[var(--ink)]">{log.date}</span>,
			},
			{
				key: "room",
				header: "Кабинет / Аппарат",
				render: (log) => (
					<div>
						<div className="font-medium text-[var(--ink)]">{log.roomName}</div>
						<div className="text-xs text-[var(--ink-muted)]">
							{log.deviceBrand} (№{log.serialNumber})
						</div>
					</div>
				),
			},
			{
				key: "time",
				header: "Время работы",
				render: (log) => (
					<span className="tabular-nums text-[var(--ink)]">
						{new Date(log.sessionStartTime).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}
						{" — "}
						{new Date(log.sessionEndTime).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}
					</span>
				),
			},
			{
				key: "duration",
				header: "Длительность",
				align: "right",
				render: (log) => (
					<span className="tabular-nums">
						<span className="font-semibold">{log.durationMinutes} мин</span>{" "}
						<span className="text-xs text-[var(--ink-muted)]">({log.durationHours} ч)</span>
					</span>
				),
			},
			{
				key: "mode",
				header: "Режим обеззараживания",
				render: (log) => (
					<DenteBadge tone="neutral">
						{MODE_LABELS[log.operatingMode] ?? "Периодический"}
					</DenteBadge>
				),
			},
			{
				key: "cumulative",
				header: "Наработка (ч)",
				align: "right",
				render: (log) => (
					<span className="font-semibold text-[var(--primary)] tabular-nums">
						{log.cumulativeHoursAfterSession} ч
					</span>
				),
			},
			{
				key: "operator",
				header: "Ответственный",
				render: (log) => (
					<span className="text-xs text-[var(--ink-2)]">
						{log.operatorName || "Медсестра кабинета"}
					</span>
				),
			},
		],
		[],
	);

	if (loading) {
		return (
			<div className="hidden md:block py-8 text-center text-sm text-[var(--ink-muted)]">
				Загрузка журнала сеансов...
			</div>
		);
	}

	return (
		<div className="hidden md:block">
			<DenteVirtualTable
				rows={logs}
				columns={columns}
				getRowKey={(log) => log.id}
				rowHeightPx={52}
				containerHeightPx={420}
				ariaLabel="Журнал работы бактерицидных облучателей"
				emptyState={
					<DenteEmptyState
						title="Сеансы бактерицидной обработки не зафиксированы"
						description="Запустите обеззараживание или зафиксируйте сеанс за смену."
					/>
				}
			/>
		</div>
	);
}

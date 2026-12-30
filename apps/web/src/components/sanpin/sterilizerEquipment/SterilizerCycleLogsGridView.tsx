import { Activity, CheckCircle2, Clock, ShieldCheck } from "lucide-react";
import React, { useMemo } from "react";
import {
	DenteBadge,
	DenteCard,
	DenteEmptyState,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../../ui/index.js";
import type { SterilizerCycleLogItem } from "./types.js";

export interface SterilizerCycleLogsGridViewProps {
	readonly logs: SterilizerCycleLogItem[];
}

export function SterilizerCycleLogsGridView({ logs }: SterilizerCycleLogsGridViewProps) {
	const columns = useMemo<readonly DenteVirtualColumn<SterilizerCycleLogItem>[]>(
		() => [
			{
				key: "num",
				header: "№",
				widthClass: "w-16",
				render: (log) => (
					<span className="font-bold text-[var(--ink)] tabular-nums">#{log.cycleNumber}</span>
				),
			},
			{
				key: "timestamp",
				header: "Дата / Время",
				render: (log) => <span className="tabular-nums text-[var(--ink)]">{log.timestamp}</span>,
			},
			{
				key: "regime",
				header: "Режим",
				render: (log) => (
					<span className="font-semibold text-[var(--primary-text)]">{log.regimeName}</span>
				),
			},
			{
				key: "indicators",
				header: "Индикаторы КТ-1..КТ-5",
				render: (log) => (
					<span className="inline-flex items-center gap-1 text-[var(--ok-fg)]">
						<ShieldCheck className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
						<span>{log.indicatorResult}</span>
					</span>
				),
			},
			{
				key: "packs",
				header: "Упаковок",
				align: "right",
				render: (log) => (
					<span className="tabular-nums">
						{log.packsCount !== null ? `${log.packsCount} уп.` : "—"}
					</span>
				),
			},
			{
				key: "operator",
				header: "Ответственный",
				render: (log) => (
					<span className="text-[var(--ink-muted)]">{log.operatorName}</span>
				),
			},
			{
				key: "result",
				header: "Результат",
				align: "right",
				render: (log) =>
					log.status === "rejected" ? (
						<DenteBadge tone="danger">Брак</DenteBadge>
					) : log.status === "unchecked" ? (
						<DenteBadge tone="neutral">Не проверено</DenteBadge>
					) : (
						<DenteBadge
							tone="success"
							icon={<CheckCircle2 className="w-3 h-3 shrink-0" strokeWidth={1.75} />}
						>
							Стерильно
						</DenteBadge>
					),
			},
		],
		[],
	);

	return (
		<DenteCard
			padding="none"
			title={
				<span className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--ink)]">
					<Clock className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" strokeWidth={1.75} />
					<span>Журнал автоклавирования</span>
				</span>
			}
			headerActions={
				<span className="text-xs text-[var(--ink-muted)] tabular-nums">
					Записей: {logs.length}
				</span>
			}
		>
			<DenteVirtualTable
				rows={logs}
				columns={columns}
				getRowKey={(log) => log.id}
				rowHeightPx={44}
				containerHeightPx={320}
				ariaLabel="Журнал автоклавирования аппарата"
				emptyState={
					<DenteEmptyState
						icon={<Activity className="w-8 h-8 opacity-50" strokeWidth={1.5} />}
						title="В текущей смене циклов стерилизации ещё не зафиксировано"
						description="Нажмите «Зафиксировать цикл 134°C» для внесения записи."
					/>
				}
			/>
		</DenteCard>
	);
}

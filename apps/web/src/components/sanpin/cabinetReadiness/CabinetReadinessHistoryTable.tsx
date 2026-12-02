/**
 * @file CabinetReadinessHistoryTable.tsx
 * @description Layer 4: Audit history log table for cabinet readiness shift inspections.
 */

import { Clock } from "lucide-react";
import React, { useMemo } from "react";
import {
	DenteBadge,
	DenteCard,
	DenteEmptyState,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../../ui/index.js";
import type { CabinetReadinessHistoryTableProps, CabinetReadinessRecord } from "./types";

export function CabinetReadinessHistoryTable({
	historyRecords,
}: CabinetReadinessHistoryTableProps) {
	const columns = useMemo<readonly DenteVirtualColumn<CabinetReadinessRecord>[]>(
		() => [
			{
				key: "time",
				header: "Время",
				render: (rec) => (
					<span className="whitespace-nowrap tabular-nums">
						{new Date(rec.timestamp).toLocaleTimeString("ru-RU", {
							hour: "2-digit",
							minute: "2-digit",
						})}
					</span>
				),
			},
			{
				key: "cabinet",
				header: "Кабинет",
				render: (rec) => <span className="font-semibold">{rec.cabinetNumber}</span>,
			},
			{
				key: "profile",
				header: "Профиль",
				render: (rec) => <span>{rec.appointmentTypeTitleRu.split("(")[0]}</span>,
			},
			{
				key: "status",
				header: "Статус",
				render: (rec) => (
					<DenteBadge tone={rec.isFullyReady ? "success" : "warning"}>
						{rec.summaryBadgeRu}
					</DenteBadge>
				),
			},
			{
				key: "disinfection",
				header: "Дезинфекция",
				render: (rec) => (
					<span>
						{rec.surfaceDisinfection.disinfectantBrand} (
						{rec.surfaceDisinfection.exposureMinutes} мин)
					</span>
				),
			},
			{
				key: "handpieces",
				header: "Наконечники",
				render: (rec) => (
					<span>{rec.handpiecesSterility.class5IndicatorsVerified ? "5 кл. ОК" : "—"}</span>
				),
			},
			{
				key: "tray",
				header: "Лоток",
				render: (rec) => (
					<span>{rec.sterileTray.isCompleted ? "Укомплектован" : "—"}</span>
				),
			},
			{
				key: "operator",
				header: "Исполнитель",
				render: (rec) => <span>{rec.operatorStaffFullName}</span>,
			},
			{
				key: "hash",
				header: "Штамп ЭЦП",
				render: (rec) => (
					<span className="font-mono text-xs text-[var(--ink-muted)]">
						{rec.digitalStampHash}
					</span>
				),
			},
		],
		[],
	);

	return (
		<DenteCard
			className="cabinet-readiness-history-card mt-3.5"
			title={
				<span className="inline-flex items-center gap-2 text-base font-semibold text-[var(--ink)]">
					<Clock className="w-4 h-4 text-[var(--primary)] shrink-0" strokeWidth={1.75} />
					<span>История проверок готовности кабинетов за смену</span>
				</span>
			}
		>
			<DenteVirtualTable
				rows={historyRecords}
				columns={columns}
				getRowKey={(rec) => rec.id}
				rowHeightPx={48}
				containerHeightPx={360}
				ariaLabel="История проверок готовности кабинетов"
				emptyState={
					<DenteEmptyState
						title="Проверок готовности пока нет"
						description="Проведите отметку готовности кабинета перед началом приёма."
					/>
				}
				renderMobileCard={(rec) => (
					<div className="flex flex-col gap-1.5 w-full min-w-0">
						<div className="flex items-center justify-between gap-2">
							<span className="font-semibold text-sm text-[var(--ink)]">
								{rec.cabinetNumber} ·{" "}
								{new Date(rec.timestamp).toLocaleTimeString("ru-RU", {
									hour: "2-digit",
									minute: "2-digit",
								})}
							</span>
							<DenteBadge tone={rec.isFullyReady ? "success" : "warning"}>
								{rec.summaryBadgeRu}
							</DenteBadge>
						</div>
						<div className="text-xs text-[var(--ink-muted)]">
							{rec.appointmentTypeTitleRu.split("(")[0]} ·{" "}
							{rec.surfaceDisinfection.disinfectantBrand}
						</div>
						<div className="text-xs text-[var(--ink-muted)]">
							{rec.operatorStaffFullName}
						</div>
					</div>
				)}
			/>
		</DenteCard>
	);
}

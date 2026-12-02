import type { GeneralCleaningLog } from "@dental/shared";
import { CheckCircle2, UserCheck } from "lucide-react";
import React, { useMemo } from "react";
import {
	DenteBadge,
	DenteButton,
	DenteEmptyState,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../ui/index.js";
import { GeneralCleaningMobileCards } from "./GeneralCleaningMobileCards.js";

export interface GeneralCleaningLogTableProps {
	logs: GeneralCleaningLog[];
	loading: boolean;
	onVerify: (id: string) => void;
}

export function GeneralCleaningLogTable({
	logs,
	loading,
	onVerify,
}: GeneralCleaningLogTableProps) {
	const columns = useMemo<readonly DenteVirtualColumn<GeneralCleaningLog>[]>(
		() => [
			{
				key: "dates",
				header: "План / Факт дата",
				render: (log) => (
					<div>
						<div className="font-semibold text-[var(--ink)]">{log.scheduledDate}</div>
						<div className="text-xs text-[var(--ink-muted)]">
							Факт: {new Date(log.actualDateTime).toLocaleDateString("ru-RU")}
						</div>
					</div>
				),
			},
			{
				key: "room",
				header: "Помещение",
				render: (log) => (
					<div className="space-y-1">
						<div className="font-semibold text-[var(--ink)]">{log.roomName}</div>
						<DenteBadge tone="neutral">
							{log.cleaningType === "general" ? "Генеральная" : "Текущая"}
						</DenteBadge>
					</div>
				),
			},
			{
				key: "area",
				header: "Площадь (м²)",
				align: "right",
				render: (log) => <span className="tabular-nums">{log.treatedAreaM2} м²</span>,
			},
			{
				key: "disinfectant",
				header: "Дезсредство / Концентрация",
				render: (log) => (
					<div>
						<div className="font-medium text-[var(--ink)]">{log.disinfectantName}</div>
						<div className="text-xs text-[var(--ink-muted)]">
							Концентрация: {log.solutionConcentrationPercent}%
						</div>
					</div>
				),
			},
			{
				key: "exposure",
				header: "Экспозиция",
				align: "right",
				render: (log) => <span className="tabular-nums">{log.exposureTimeMinutes} мин</span>,
			},
			{
				key: "uv",
				header: "УФ-обеззараживание",
				align: "right",
				render: (log) => (
					<span className="font-semibold text-[var(--primary)] tabular-nums">
						{log.uvIrradiationMinutes} мин
					</span>
				),
			},
			{
				key: "vent",
				header: "Проветривание",
				align: "right",
				render: (log) => <span className="tabular-nums">{log.ventilationMinutes} мин</span>,
			},
			{
				key: "operator",
				header: "Исполнитель",
				render: (log) => (
					<span className="text-xs text-[var(--ink-2)]">
						{log.operatorName || "Санитарка / Медсестра"}
					</span>
				),
			},
			{
				key: "status",
				header: "Контроль / Подпись",
				align: "center",
				render: (log) =>
					log.status === "verified_by_inspector" ? (
						<DenteBadge
							tone="success"
							icon={<CheckCircle2 className="w-3 h-3 shrink-0" strokeWidth={1.75} />}
						>
							Проверено
						</DenteBadge>
					) : (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							leftIcon={<UserCheck className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />}
							onClick={() => onVerify(log.id)}
						>
							Заверить
						</DenteButton>
					),
			},
		],
		[onVerify],
	);

	return (
		<div className="sanpin-table-wrapper">
			<GeneralCleaningMobileCards logs={logs} loading={loading} onVerify={onVerify} />

			<div className="hidden md:block">
				{loading ? (
					<div className="py-8 text-center text-sm text-[var(--ink-muted)]">
						Загрузка журнала генеральных уборок...
					</div>
				) : (
					<DenteVirtualTable
						rows={logs}
						columns={columns}
						getRowKey={(log) => log.id}
						rowHeightPx={56}
						containerHeightPx={420}
						ariaLabel="Журнал генеральных уборок"
						emptyState={
							<DenteEmptyState
								title="Записи генеральных уборок не найдены"
								description="Зафиксируйте уборку или сформируйте график с помощью кнопок на панели выше."
							/>
						}
					/>
				)}
			</div>
		</div>
	);
}

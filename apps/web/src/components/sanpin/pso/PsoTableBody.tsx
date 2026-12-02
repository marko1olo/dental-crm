import React, { useMemo } from "react";
import type { PsoCleaningLog } from "@dental/shared";
import {
	DenteBadge,
	DenteEmptyState,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../../ui/index.js";

export interface PsoTableBodyProps {
	readonly loading: boolean;
	readonly logs: PsoCleaningLog[];
	readonly logsSlice: PsoCleaningLog[];
}

export const PsoTableBody: React.FC<PsoTableBodyProps> = ({
	loading,
	logs,
	logsSlice,
}) => {
	const columns = useMemo<readonly DenteVirtualColumn<PsoCleaningLog>[]>(
		() => [
			{
				key: "date",
				header: "Дата и время",
				widthClass: "w-[140px]",
				render: (log) => (
					<span className="text-xs whitespace-nowrap tabular-nums">
						{log.timestamp
							? new Date(log.timestamp).toLocaleString("ru-RU", {
									day: "2-digit",
									month: "2-digit",
									year: "numeric",
									hour: "2-digit",
									minute: "2-digit",
								})
							: "—"}
					</span>
				),
			},
			{
				key: "instruments",
				header: "Обработанный инструментарий",
				render: (log) => (
					<div>
						<div className="font-semibold text-sm text-[var(--ink)]">{log.instrumentName}</div>
						{log.detergentBrand ? (
							<div className="text-xs text-[var(--ink-muted)]">Моющее: {log.detergentBrand}</div>
						) : null}
					</div>
				),
			},
			{
				key: "batch",
				header: "Объем партии",
				align: "center",
				widthClass: "w-[110px]",
				render: (log) => <span className="font-semibold tabular-nums">{log.batchItemCount} шт</span>,
			},
			{
				key: "sample",
				header: "Проба (шт)",
				align: "center",
				widthClass: "w-[110px]",
				render: (log) => <span className="font-semibold tabular-nums">{log.testedSampleCount} шт</span>,
			},
			{
				key: "azopyram",
				header: "Азопирам",
				align: "center",
				widthClass: "w-[130px]",
				render: (log) => (
					<DenteBadge tone={log.isAzopyramNegative ? "success" : "danger"}>
						{log.isAzopyramNegative ? "Отрицательно" : "Положительно"}
					</DenteBadge>
				),
			},
			{
				key: "phenol",
				header: "Фенолфталеин",
				align: "center",
				widthClass: "w-[130px]",
				render: (log) => (
					<DenteBadge tone={log.isPhenolphthaleinNegative ? "success" : "danger"}>
						{log.isPhenolphthaleinNegative ? "Отрицательно" : "Положительно"}
					</DenteBadge>
				),
			},
			{
				key: "verdict",
				header: "Заключение",
				align: "center",
				widthClass: "w-[140px]",
				render: (log) => (
					<DenteBadge tone={log.isBatchApproved ? "success" : "danger"}>
						{log.isBatchApproved ? "Допущено" : "Брак"}
					</DenteBadge>
				),
			},
			{
				key: "operator",
				header: "Ответственный",
				widthClass: "w-[160px]",
				render: (log) => (
					<span className="text-xs font-medium text-[var(--ink-2)]">
						{log.operatorName || "Медсестра ЦСО"}
					</span>
				),
			},
		],
		[],
	);

	if (loading && logs.length === 0) {
		return (
			<div className="py-8 text-center text-sm text-[var(--ink-muted)]">
				Загрузка журнала проб...
			</div>
		);
	}

	return (
		<DenteVirtualTable
			rows={logsSlice}
			columns={columns}
			getRowKey={(log) => log.id}
			rowHeightPx={56}
			containerHeightPx={420}
			ariaLabel="Журнал проб предстерилизационной очистки"
			emptyState={
				<DenteEmptyState
					title="Нет записей проб за выбранный период"
					description="Зафиксируйте пробу предстерилизационной очистки в шапке экрана."
				/>
			}
			renderMobileCard={(log) => (
				<div className="flex flex-col gap-1.5 w-full min-w-0">
					<div className="flex items-center justify-between gap-2">
						<span className="font-semibold text-sm text-[var(--ink)] truncate">
							{log.instrumentName}
						</span>
						<DenteBadge tone={log.isBatchApproved ? "success" : "danger"}>
							{log.isBatchApproved ? "Допущено" : "Брак"}
						</DenteBadge>
					</div>
					<div className="flex flex-wrap gap-1.5 text-xs">
						<DenteBadge tone={log.isAzopyramNegative ? "success" : "danger"}>
							Азопирам: {log.isAzopyramNegative ? "Отр." : "Пол."}
						</DenteBadge>
						<DenteBadge tone={log.isPhenolphthaleinNegative ? "success" : "danger"}>
							Фенол.: {log.isPhenolphthaleinNegative ? "Отр." : "Пол."}
						</DenteBadge>
					</div>
					<div className="text-xs text-[var(--ink-muted)]">
						Партия: {log.batchItemCount} шт · Проба: {log.testedSampleCount} шт ·{" "}
						{log.operatorName || "Медсестра ЦСО"}
					</div>
				</div>
			)}
		/>
	);
};

/**
 * apps/web/src/components/analytics/AssistantPayrollTable.tsx
 *
 * Таблица начислений ассистентам клиники на <DenteVirtualTable> (десктоп + Apple HIG Grouped Cards).
 */

import React, { useMemo } from "react";
import { toExactKopecks } from "@dental/shared";
import { Users } from "lucide-react";
import { clientLogger } from "../../services/logging/clientLogger";
import { parseStrictRublesToKopecks } from "../../utils/strictNumberParsing";
import {
	DenteBadge,
	DenteEmptyState,
	DenteMoney,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../ui";
import type { AssistantPayrollItem } from "./doctorPayrollExportUtils";

export interface AssistantPayrollTableProps {
	readonly assistantRows: readonly AssistantPayrollItem[];
	readonly loading: boolean;
}

function resolveKop(kop: number | undefined, rub: number | string | undefined): number {
	if (typeof kop === "number" && Number.isFinite(kop)) return kop;
	if (rub === undefined || rub === "") return toExactKopecks(0);
	const parsed = parseStrictRublesToKopecks(rub);
	if (parsed !== null) return parsed;
	clientLogger.warn(
		"[AssistantPayrollTable] Некорректная сумма начисления ассистента",
		{ rub },
		{ module: "Payroll" },
	);
	return toExactKopecks(0);
}

export const AssistantPayrollTable: React.FC<AssistantPayrollTableProps> = ({
	assistantRows,
	loading,
}) => {
	const columns = useMemo<readonly DenteVirtualColumn<AssistantPayrollItem>[]>(
		() => [
			{
				key: "assistant",
				header: "Ассистент клиники",
				render: (ast) => (
					<div className="min-w-0">
						<div className="font-semibold text-[var(--ink)] truncate">{ast.assistantName}</div>
						<div className="text-[11px] text-[var(--ink-muted)] truncate">{ast.role}</div>
					</div>
				),
			},
			{
				key: "shifts",
				header: "Смен / Часов",
				align: "center",
				render: (ast) => (
					<span className="tabular-nums text-[var(--ink)] whitespace-nowrap">
						{ast.shiftsCount} см / {ast.hoursWorked} ч
					</span>
				),
			},
			{
				key: "appointments",
				header: "Приёмов",
				align: "center",
				render: (ast) => <span className="tabular-nums">{ast.appointmentsAssisted}</span>,
			},
			{
				key: "extras",
				header: "Снимки / Хирургия",
				align: "center",
				render: (ast) => (
					<span className="tabular-nums text-[var(--ink-muted)] whitespace-nowrap">
						{ast.radiographCount} сн / {ast.surgeryCount} хир
					</span>
				),
			},
			{
				key: "base",
				header: "Базовая ставка",
				align: "right",
				render: (ast) =>
					ast.rateConfigured === false ? (
						<DenteBadge tone="warning">Ставка не задана</DenteBadge>
					) : (
						<DenteMoney
							kopecks={resolveKop(ast.baseShiftPayoutKopecks, ast.baseShiftPayoutRub)}
							size="sm"
						/>
					),
			},
			{
				key: "bonus",
				header: "Доплаты",
				align: "right",
				render: (ast) => (
					<DenteMoney
						kopecks={
							resolveKop(ast.radiographPayoutKopecks, ast.radiographPayoutRub) +
							resolveKop(ast.surgeryPayoutKopecks, ast.surgeryPayoutRub)
						}
						size="sm"
						emphasize="muted"
					/>
				),
			},
			{
				key: "ndfl",
				header: "НДФЛ",
				align: "right",
				render: (ast) => {
					if (ast.rateConfigured === false) {
						return <span className="text-xs text-[var(--ink-muted)]">—</span>;
					}
					const tax = Math.abs(resolveKop(ast.ndflTaxKopecks, ast.ndflTaxRub));
					return <DenteMoney kopecks={tax > 0 ? -tax : 0} size="sm" emphasize="muted" />;
				},
			},
			{
				key: "payout",
				header: "К выплате",
				align: "right",
				render: (ast) =>
					ast.rateConfigured === false ? (
						<span className="text-xs font-medium text-[var(--ink-muted)]">Не рассчитано</span>
					) : (
						<DenteMoney
							kopecks={resolveKop(ast.payoutKopecks, ast.payoutRub)}
							size="md"
							emphasize="positive"
						/>
					),
			},
		],
		[],
	);

	return (
		<DenteVirtualTable
			rows={assistantRows}
			columns={columns}
			getRowKey={(ast) => ast.assistantId}
			rowHeightPx={54}
			containerHeightPx={480}
			ariaLabel="Ведомость начислений ассистентам"
			emptyState={
				<DenteEmptyState
					icon={<Users className="w-10 h-10" strokeWidth={1.5} />}
					title={loading ? "Формирование ведомости..." : "Нет данных по ассистентам"}
					description="За выбранный период начислений ассистентам не найдено."
				/>
			}
			renderMobileCard={(ast) => {
				const basePlusBonus =
					resolveKop(ast.baseShiftPayoutKopecks, ast.baseShiftPayoutRub) +
					resolveKop(ast.radiographPayoutKopecks, ast.radiographPayoutRub) +
					resolveKop(ast.surgeryPayoutKopecks, ast.surgeryPayoutRub);
				const tax = Math.abs(resolveKop(ast.ndflTaxKopecks, ast.ndflTaxRub));
				return (
					<div data-testid="payroll-card-assistant" className="space-y-2.5 min-w-0">
						<div className="flex items-center justify-between gap-2">
							<div className="min-w-0 flex-1">
								<div className="text-sm font-bold text-[var(--ink)] truncate">{ast.assistantName}</div>
								<div className="text-xs text-[var(--ink-muted)] truncate">{ast.role}</div>
							</div>
							<DenteBadge tone="neutral">
								{ast.shiftsCount} см / {ast.hoursWorked} ч
							</DenteBadge>
						</div>

						<div className="grid grid-cols-3 gap-2 pt-2 border-t border-[var(--line-subtle)] text-xs">
							<div>
								<span className="text-[var(--ink-muted)] block text-[11px]">Приёмов</span>
								<span className="font-medium text-[var(--ink)] tabular-nums">{ast.appointmentsAssisted}</span>
							</div>
							<div>
								<span className="text-[var(--ink-muted)] block text-[11px]">Снимки</span>
								<span className="text-[var(--ink-muted)] tabular-nums">{ast.radiographCount} шт</span>
							</div>
							<div>
								<span className="text-[var(--ink-muted)] block text-[11px]">Хирургия</span>
								<span className="text-[var(--ink-muted)] tabular-nums">{ast.surgeryCount} опер</span>
							</div>
						</div>

						<div className="flex items-center justify-between pt-2 border-t border-[var(--line-subtle)] text-xs">
							<span className="text-[var(--ink-muted)]">Ставка и доплаты</span>
							{ast.rateConfigured === false ? (
								<DenteBadge tone="warning">Ставка не задана</DenteBadge>
							) : (
								<DenteMoney kopecks={basePlusBonus} size="xs" />
							)}
						</div>

						<div className="flex items-center justify-between text-xs">
							<span className="text-[var(--ink-muted)]">НДФЛ</span>
							{ast.rateConfigured === false ? (
								<span className="text-[var(--ink-muted)]">—</span>
							) : (
								<DenteMoney kopecks={tax > 0 ? -tax : 0} size="xs" emphasize="muted" />
							)}
						</div>

						<div className="flex items-center justify-between pt-2 border-t border-[var(--line-subtle)]">
							<span className="text-xs font-medium text-[var(--ink-muted)]">К выплате на руки</span>
							{ast.rateConfigured === false ? (
								<span className="text-xs font-medium text-[var(--ink-muted)]">Укажите ставку в настройках</span>
							) : (
								<DenteMoney
									kopecks={resolveKop(ast.payoutKopecks, ast.payoutRub)}
									size="md"
									emphasize="positive"
								/>
							)}
						</div>
					</div>
				);
			}}
		/>
	);
};

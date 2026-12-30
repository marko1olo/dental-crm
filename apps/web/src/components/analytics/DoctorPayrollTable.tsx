/**
 * apps/web/src/components/analytics/DoctorPayrollTable.tsx
 *
 * Детализированная таблица (Десктоп) и Grouped List Cards (Мобильные <= 768px)
 * расчёта заработной платы врачей клиники на базе DenteVirtualTable.
 */

import React, { useMemo } from "react";
import { rublesToKopecks } from "@dental/shared";
import { Calculator } from "lucide-react";
import type { DoctorPayrollItem } from "./doctorPayrollExportUtils";
import {
	DenteBadge,
	DenteEmptyState,
	DenteMoney,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../ui";

export interface DoctorPayrollTableProps {
	readonly rows: readonly DoctorPayrollItem[];
	readonly loading: boolean;
	readonly onOpenStudio: () => void;
}

export const DoctorPayrollTable: React.FC<DoctorPayrollTableProps> = ({
	rows,
	loading,
	onOpenStudio,
}) => {
	const columns = useMemo<readonly DenteVirtualColumn<DoctorPayrollItem>[]>(
		() => [
			{
				key: "doctorName",
				header: "Врач клиники",
				render: (row) => (
					<span className="font-semibold text-[var(--ink)]">{row.doctorName}</span>
				),
			},
			{
				key: "specialty",
				header: "Специализация",
				render: (row) => <span className="text-[var(--ink-muted)]">{row.specialty}</span>,
			},
			{
				key: "servicesRendered",
				header: "Оказано услуг",
				align: "right",
				render: (row) => (
					<DenteMoney
						kopecks={row.servicesRenderedKopecks ?? rublesToKopecks(row.servicesRenderedRub)}
						size="xs"
					/>
				),
			},
			{
				key: "materialsCost",
				header: "Списано техкарт",
				align: "right",
				render: (row) => (
					<DenteMoney
						kopecks={row.materialsCostKopecks ?? rublesToKopecks(row.materialsCostRub)}
						size="xs"
						emphasize="muted"
					/>
				),
			},
			{
				key: "labCost",
				header: "Лаборатория (ЗТЛ)",
				align: "right",
				render: (row) => (
					<DenteMoney
						kopecks={row.labCostKopecks ?? rublesToKopecks(row.labCostRub || 0)}
						size="xs"
						emphasize="muted"
					/>
				),
			},
			{
				key: "netRevenue",
				header: "Чистая выручка",
				align: "right",
				render: (row) => (
					<DenteMoney
						kopecks={row.netRevenueKopecks ?? rublesToKopecks(row.netRevenueRub)}
						size="xs"
					/>
				),
			},
			{
				key: "commission",
				header: "Ставка %",
				align: "right",
				render: (row) => (
					<span className="font-mono tabular-nums text-[var(--ink)]">
						{row.commissionPercent.toFixed(1)}%
					</span>
				),
			},
			{
				key: "payout",
				header: "К выплате",
				align: "right",
				render: (row) => (
					<div className="flex flex-col items-end">
						<DenteMoney
							kopecks={row.payoutKopecks ?? rublesToKopecks(row.payoutRub)}
							size="xs"
							emphasize="positive"
							className="font-bold text-[var(--primary-text)]"
						/>
						{(row.priorDebtDeductedKopecks ?? 0) > 0 && (
							<div className="text-[11px] font-normal text-[var(--danger)] flex items-center gap-1">
								<span>Удержан долг −</span>
								<DenteMoney
									kopecks={row.priorDebtDeductedKopecks ?? 0}
									size="xs"
									emphasize="debt"
									className="text-[11px]"
								/>
							</div>
						)}
						{(row.negativeCarryOverKopecks ?? 0) > 0 && (
							<div className="text-[11px] font-normal text-[var(--warning)] flex items-center gap-1">
								<span>Перенос долга</span>
								<DenteMoney
									kopecks={row.negativeCarryOverKopecks ?? 0}
									size="xs"
									className="text-[11px] text-[var(--warning)]"
								/>
							</div>
						)}
					</div>
				),
			},
		],
		[],
	);

	return (
		<DenteVirtualTable
			rows={rows}
			columns={columns}
			getRowKey={(row) => row.doctorId}
			rowHeightPx={56}
			containerHeightPx={460}
			ariaLabel="Ведомость начислений врачей"
			emptyState={
				<DenteEmptyState
					icon={<Calculator className="w-10 h-10" />}
					title={loading ? "Формирование ведомости..." : "Начислений за выбранный период не найдено"}
					description="Проведите приёмы в расписании или откройте расчётную ведомость в Студии зарплат."
					actionLabel={!loading ? "Открыть ведомость" : undefined}
					onAction={!loading ? onOpenStudio : undefined}
					actionIcon={!loading ? <Calculator className="w-4 h-4" /> : undefined}
				/>
			}
			renderMobileCard={(row) => (
				<div data-testid="payroll-card-doctor" className="space-y-2.5 min-h-[52px]">
					<div className="flex items-center justify-between gap-2">
						<div className="min-w-0 pr-2">
							<div className="text-sm font-bold text-[var(--ink)] truncate">{row.doctorName}</div>
							<div className="text-[11px] text-[var(--ink-muted)] truncate">{row.specialty}</div>
						</div>
						<DenteBadge tone="neutral">{row.commissionPercent.toFixed(1)}%</DenteBadge>
					</div>

					<div className="grid grid-cols-3 gap-2 pt-2 border-t border-[var(--line-subtle)] text-xs">
						<div>
							<span className="text-[var(--ink-muted)] block text-[11px]">Оказано:</span>
							<DenteMoney
								kopecks={row.servicesRenderedKopecks ?? rublesToKopecks(row.servicesRenderedRub)}
								size="xs"
								align="left"
							/>
						</div>
						<div>
							<span className="text-[var(--ink-muted)] block text-[11px]">Материалы:</span>
							<DenteMoney
								kopecks={row.materialsCostKopecks ?? rublesToKopecks(row.materialsCostRub)}
								size="xs"
								emphasize="muted"
								align="left"
							/>
						</div>
						<div>
							<span className="text-[var(--ink-muted)] block text-[11px]">ЗТЛ:</span>
							<DenteMoney
								kopecks={row.labCostKopecks ?? rublesToKopecks(row.labCostRub || 0)}
								size="xs"
								emphasize="muted"
								align="left"
							/>
						</div>
					</div>

					<div className="flex items-center justify-between pt-2 border-t border-[var(--line-subtle)]">
						<span className="text-xs font-medium text-[var(--ink-muted)]">Итого к выплате:</span>
						<div className="text-right">
							<DenteMoney
								kopecks={row.payoutKopecks ?? rublesToKopecks(row.payoutRub)}
								size="sm"
								emphasize="positive"
								className="font-bold text-[var(--primary-text)]"
							/>
							{(row.priorDebtDeductedKopecks ?? 0) > 0 && (
								<div className="text-[11px] text-[var(--danger)] flex items-center justify-end gap-1">
									<span>Удержан долг −</span>
									<DenteMoney
										kopecks={row.priorDebtDeductedKopecks ?? 0}
										size="xs"
										emphasize="debt"
										className="text-[11px]"
									/>
								</div>
							)}
							{(row.negativeCarryOverKopecks ?? 0) > 0 && (
								<div className="text-[11px] text-[var(--warning)] flex items-center justify-end gap-1">
									<span>Перенос долга</span>
									<DenteMoney
										kopecks={row.negativeCarryOverKopecks ?? 0}
										size="xs"
										className="text-[11px] text-[var(--warning)]"
									/>
								</div>
							)}
						</div>
					</div>
				</div>
			)}
		/>
	);
};

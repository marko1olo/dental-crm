import type React from "react";
import { PieChart, Wallet } from "lucide-react";
import { DEPARTMENT_METADATA_RU, rublesToKopecks, type ManagerialPnlReport } from "@dental/shared";
import { DenteEmptyState, DenteMoney, DenteVirtualTable, type DenteVirtualColumn } from "../../../ui";

export interface PnlRevenueSectionProps {
	readonly report: ManagerialPnlReport;
}

type DeptRow = ManagerialPnlReport["departmentRevenue"][number];
type CashBoxRow = ManagerialPnlReport["cashBoxRevenue"][number];

const DEPT_COLUMNS: readonly DenteVirtualColumn<DeptRow>[] = [
	{
		key: "department",
		header: "Направление",
		widthClass: "min-w-[160px]",
		render: (dept) => {
			const color = DEPARTMENT_METADATA_RU[dept.department]?.color || "var(--teal)";
			return (
				<div>
					<div className="font-semibold text-[var(--ink)]">{dept.titleRu}</div>
					<div className="pnl-progress-bar-bg">
						<div className="pnl-progress-bar-fill" style={{ width: `${dept.sharePct}%`, background: color }} />
					</div>
				</div>
			);
		},
	},
	{
		key: "revenue",
		header: "Выручка",
		align: "right",
		render: (dept) => <DenteMoney kopecks={rublesToKopecks(dept.revenueRub)} size="xs" />,
	},
	{
		key: "share",
		header: "Доля",
		align: "right",
		render: (dept) => <span className="font-mono">{dept.sharePct}%</span>,
	},
	{
		key: "cogs",
		header: "Затраты",
		align: "right",
		render: (dept) => <DenteMoney kopecks={rublesToKopecks(dept.directCostsRub)} size="xs" emphasize="debt" />,
	},
	{
		key: "margin",
		header: "Маржа",
		align: "right",
		render: (dept) => <DenteMoney kopecks={rublesToKopecks(dept.marginRub)} size="xs" emphasize="positive" />,
	},
	{
		key: "marginPct",
		header: "Рент.",
		align: "right",
		render: (dept) => <span className="font-mono font-semibold">{dept.marginPct}%</span>,
	},
	{
		key: "avg",
		header: "Ср. чек",
		align: "right",
		render: (dept) => <DenteMoney kopecks={rublesToKopecks(dept.averageBillRub)} size="xs" emphasize="muted" />,
	},
];

const CASHBOX_COLUMNS: readonly DenteVirtualColumn<CashBoxRow>[] = [
	{
		key: "boxName",
		header: "Кассовый счёт",
		widthClass: "min-w-[150px]",
		render: (box) => <span className="font-semibold text-[var(--ink)]">{box.boxName}</span>,
	},
	{
		key: "boxType",
		header: "Тип счёта",
		render: (box) => <span className="text-[var(--muted)] font-mono text-xs">{box.boxType}</span>,
	},
	{
		key: "revenueRub",
		header: "Поступления",
		align: "right",
		render: (box) => <DenteMoney kopecks={rublesToKopecks(box.revenueRub)} size="xs" />,
	},
	{
		key: "sharePct",
		header: "Доля",
		align: "right",
		render: (box) => <span className="font-mono">{box.sharePct}%</span>,
	},
];

export const PnlRevenueSection: React.FC<PnlRevenueSectionProps> = ({ report }) => {
	return (
		<div className="pnl-grid-two-col">
			{/* Направления клиники */}
			<div className="space-y-2">
				<h3 className="pnl-section-title">
					<PieChart className="w-4 h-4 text-[var(--primary-text,var(--accent-text))] shrink-0" aria-hidden="true" />
					<span>1. Выручка по отделениям</span>
				</h3>
				<DenteVirtualTable
					rows={report.departmentRevenue}
					columns={DEPT_COLUMNS}
					getRowKey={(dept) => dept.department}
					rowHeightPx={52}
					containerHeightPx={340}
					ariaLabel="Выручка по отделениям"
					renderMobileCard={(dept) => (
						<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] space-y-1 text-xs">
							<div className="flex items-center justify-between gap-2">
								<span className="font-semibold text-[var(--ink)]">{dept.titleRu}</span>
								<DenteMoney kopecks={rublesToKopecks(dept.revenueRub)} size="sm" />
							</div>
							<div className="flex items-center justify-between text-[var(--muted)]">
								<span>Маржа: {dept.marginPct}%</span>
								<DenteMoney kopecks={rublesToKopecks(dept.marginRub)} size="xs" emphasize="positive" />
							</div>
						</div>
					)}
				/>
				<div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] text-xs font-bold">
					<span>Итого выручка</span>
					<div className="flex items-center gap-4">
						<DenteMoney kopecks={rublesToKopecks(report.grossRevenueRub)} size="sm" />
						<DenteMoney kopecks={rublesToKopecks(report.grossProfitRub)} size="sm" emphasize="positive" />
						<span className="font-mono text-[var(--muted)]">{report.grossMarginPct}%</span>
					</div>
				</div>
			</div>

			{/* Кассовые счета */}
			<div className="space-y-2">
				<h3 className="pnl-section-title">
					<Wallet className="w-4 h-4 text-[var(--primary-text,var(--accent-text))] shrink-0" aria-hidden="true" />
					<span>2. Поступления по кассам ({report.cashBoxRevenue.length})</span>
				</h3>
				<DenteVirtualTable
					rows={report.cashBoxRevenue}
					columns={CASHBOX_COLUMNS}
					getRowKey={(box) => box.boxId}
					rowHeightPx={46}
					containerHeightPx={340}
					ariaLabel="Поступления по кассам"
					emptyState={
						<DenteEmptyState
							icon={<Wallet className="w-8 h-8 stroke-1" />}
							title="Нет поступлений в кассах за период"
						/>
					}
					renderMobileCard={(box) => (
						<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] flex items-center justify-between gap-2 text-xs">
							<div>
								<div className="font-semibold text-[var(--ink)]">{box.boxName}</div>
								<div className="text-[var(--muted)] font-mono">{box.boxType} · {box.sharePct}%</div>
							</div>
							<DenteMoney kopecks={rublesToKopecks(box.revenueRub)} size="sm" />
						</div>
					)}
				/>
				<div className="flex items-center justify-between px-4 py-2.5 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] text-xs font-bold">
					<span>Итого по кассам</span>
					<DenteMoney kopecks={rublesToKopecks(report.grossRevenueRub)} size="sm" />
				</div>
			</div>
		</div>
	);
};

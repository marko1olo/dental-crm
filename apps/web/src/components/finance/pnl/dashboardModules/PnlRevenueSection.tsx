import type React from "react";
import { useMemo } from "react";
import { PieChart, Wallet } from "lucide-react";
import { DEPARTMENT_METADATA_RU, rublesToKopecks } from "@dental/shared";
import { useIsMobile } from "../../../../hooks/useIsMobile";
import {
	DenteBadge,
	DenteEmptyState,
	DenteMoney,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../../../ui";
import {
	DenteChartCard,
	DenteWaterfallChart,
	type ChartLegendItem,
} from "../../../ui/charts";
import {
	buildPnlCashBoxKopecksRows,
	buildPnlDepartmentKopecksRows,
	buildPnlWaterfallSteps,
	formatPnlPercentOrDash,
	type ManagerialPnlReportPayload,
	type PnlCashBoxKopecksRow,
	type PnlDepartmentKopecksRow,
} from "./pnlRevenueModel";

export interface PnlRevenueSectionProps {
	readonly report: ManagerialPnlReportPayload;
}

const WATERFALL_LEGEND: readonly ChartLegendItem[] = [
	{ key: "inflow", label: "Выручка", colorVar: "var(--chart-series-1)" },
	{ key: "outflow", label: "Расходы и налоги", colorVar: "var(--chart-negative)" },
	{ key: "subtotal", label: "Итоги этапов", colorVar: "var(--chart-series-2)" },
	{ key: "result", label: "Чистая прибыль", colorVar: "var(--chart-positive)" },
];

const DEPT_COLUMNS: readonly DenteVirtualColumn<PnlDepartmentKopecksRow>[] = [
	{
		key: "department",
		header: "Направление",
		widthClass: "min-w-[160px]",
		render: (dept) => {
			const color = DEPARTMENT_METADATA_RU[dept.department]?.color || "var(--primary)";
			return (
				<div>
					<div className="font-semibold text-[var(--ink)]">{dept.titleRu}</div>
					<div className="pnl-progress-bar-bg">
						<div
							className="pnl-progress-bar-fill"
							style={{ width: `${Math.max(0, Math.min(100, dept.sharePct ?? 0))}%`, background: color }}
						/>
					</div>
				</div>
			);
		},
	},
	{
		key: "revenue",
		header: "Выручка",
		align: "right",
		render: (dept) => <DenteMoney kopecks={dept.revenueKopecks} size="xs" />,
	},
	{
		key: "share",
		header: "Доля",
		align: "right",
		render: (dept) => <span className="font-mono tabular-nums">{formatPnlPercentOrDash(dept.sharePct)}</span>,
	},
	{
		key: "cogs",
		header: "Затраты",
		align: "right",
		render: (dept) => (
			<DenteMoney kopecks={dept.directCostsKopecks} size="xs" emphasize="debt" />
		),
	},
	{
		key: "margin",
		header: "Маржа",
		align: "right",
		render: (dept) => (
			<DenteMoney kopecks={dept.marginKopecks} size="xs" emphasize="positive" />
		),
	},
	{
		key: "marginPct",
		header: "Маржа %",
		align: "right",
		render: (dept) => (
			<span className="font-mono tabular-nums font-semibold">{formatPnlPercentOrDash(dept.marginPct)}</span>
		),
	},
	{
		key: "avg",
		header: "Ср. чек",
		align: "right",
		render: (dept) => (
			<DenteMoney kopecks={dept.averageBillKopecks} size="xs" emphasize="muted" />
		),
	},
];

const CASHBOX_COLUMNS: readonly DenteVirtualColumn<PnlCashBoxKopecksRow>[] = [
	{
		key: "boxName",
		header: "Кассовый счёт",
		widthClass: "min-w-[140px]",
		render: (box) => (
			<span className="font-semibold text-[var(--ink)]">{box.boxName}</span>
		),
	},
	{
		key: "boxType",
		header: "Тип счёта",
		render: (box) => <DenteBadge tone="neutral">{box.boxTypeLabelRu}</DenteBadge>,
	},
	{
		key: "revenue",
		header: "Поступления",
		align: "right",
		render: (box) => <DenteMoney kopecks={box.revenueKopecks} size="xs" />,
	},
	{
		key: "sharePct",
		header: "Доля",
		align: "right",
		render: (box) => <span className="font-mono tabular-nums">{formatPnlPercentOrDash(box.sharePct)}</span>,
	},
];

export const PnlWaterfallChartCard: React.FC<PnlRevenueSectionProps> = ({ report }) => {
	const isMobile = useIsMobile(768);
	const steps = useMemo(() => buildPnlWaterfallSteps(report), [report]);
	const grossRevenueKopecks = rublesToKopecks(report.grossRevenueRub);
	const totalExpensesKopecks = rublesToKopecks(report.totalExpensesRub);
	const isEmpty = grossRevenueKopecks === 0 && totalExpensesKopecks === 0;

	return (
		<DenteChartCard
			title="Движение выручки к чистой прибыли"
			subtitle="Пошаговый расчёт от валовой выручки через себестоимость и расходы клиники"
			primaryMetricFormatted={`Рентабельность ${formatPnlPercentOrDash(report.netMarginPct)}`}
			legend={WATERFALL_LEGEND}
			isEmpty={isEmpty}
			emptyState={{
				title: "Нет движений по выручке и расходам",
				description: "Диаграмма формирования прибыли появится после проведения оплат или расходов за выбранный период.",
			}}
			heightDesktopPx={isEmpty ? 110 : 185}
			heightMobilePx={isEmpty ? 115 : 180}
			className="pnl-waterfall-card"
		>
			<DenteWaterfallChart steps={steps} height={isMobile ? 160 : isEmpty ? 110 : 180} />
		</DenteChartCard>
	);
};

export const PnlRevenueSection: React.FC<PnlRevenueSectionProps> = ({ report }) => {
	const departmentRows = useMemo(() => buildPnlDepartmentKopecksRows(report), [report]);
	const cashBoxRows = useMemo(() => buildPnlCashBoxKopecksRows(report), [report]);
	const grossRevenueKopecks = rublesToKopecks(report.grossRevenueRub);
	const directCostsKopecks = rublesToKopecks(report.totalCogsRub);
	const grossProfitKopecks = rublesToKopecks(report.grossProfitRub);

	return (
		<div className="space-y-4" data-testid="pnl-revenue-section">
			<PnlWaterfallChartCard report={report} />

			<div className="pnl-grid-two-col">
				{/* Направления клиники */}
				<div className="space-y-2 min-w-0">
					<h3 className="pnl-section-title">
						<PieChart
							className="w-4 h-4 text-[var(--primary-text)] shrink-0"
							aria-hidden="true"
						/>
						<span>1. Выручка по отделениям</span>
					</h3>
					<DenteVirtualTable
						rows={departmentRows}
						columns={DEPT_COLUMNS}
						getRowKey={(dept) => dept.department}
						rowHeightPx={52}
						containerHeightPx={departmentRows.length <= 3 ? 190 : 220}
						ariaLabel="Выручка по отделениям"
						footerCells={[
							<span key="label">Итого выручка</span>,
							<DenteMoney key="rev" kopecks={grossRevenueKopecks} size="xs" />,
							<span key="share" className="font-mono tabular-nums text-[var(--ink-muted)]">{grossRevenueKopecks > 0 ? "100%" : "—"}</span>,
							<DenteMoney key="cogs" kopecks={directCostsKopecks} size="xs" emphasize="debt" />,
							<DenteMoney key="margin" kopecks={grossProfitKopecks} size="xs" emphasize="positive" />,
							<span key="pct" className="font-mono tabular-nums text-[var(--ink-muted)]">{formatPnlPercentOrDash(report.grossMarginPct)}</span>,
							<span key="avg" className="text-[var(--ink-muted)]">—</span>,
						]}
						mobileFooter={
							<div className="flex items-center justify-between gap-2 text-xs font-bold">
								<span>Итого выручка</span>
								<div className="flex items-center gap-3">
									<DenteMoney kopecks={grossRevenueKopecks} size="xs" />
									<DenteMoney kopecks={grossProfitKopecks} size="xs" emphasize="positive" />
									<span className="font-mono tabular-nums text-[var(--ink-muted)]">{formatPnlPercentOrDash(report.grossMarginPct)}</span>
								</div>
							</div>
						}
						renderMobileCard={(dept) => (
							<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] space-y-1 text-xs">
								<div className="flex items-center justify-between gap-2">
									<span className="font-semibold text-[var(--ink)]">{dept.titleRu}</span>
									<DenteMoney kopecks={dept.revenueKopecks} size="sm" />
								</div>
								<div className="flex items-center justify-between text-[var(--ink-muted)]">
									<span>Маржа: {formatPnlPercentOrDash(dept.marginPct)}</span>
									<DenteMoney
										kopecks={dept.marginKopecks}
										size="xs"
										emphasize="positive"
									/>
								</div>
							</div>
						)}
					/>
				</div>

				{/* Кассовые счета */}
				<div className="space-y-2 min-w-0">
					<h3 className="pnl-section-title">
						<Wallet
							className="w-4 h-4 text-[var(--primary-text)] shrink-0"
							aria-hidden="true"
						/>
						<span>2. Поступления по кассам ({cashBoxRows.length})</span>
					</h3>
					<DenteVirtualTable
						rows={cashBoxRows}
						columns={CASHBOX_COLUMNS}
						getRowKey={(box) => box.boxId}
						rowHeightPx={44}
						containerHeightPx={cashBoxRows.length === 0 ? 115 : 220}
						ariaLabel="Поступления по кассам"
						footerCells={[
							<span key="label">Итого по кассам</span>,
							<span key="type" />,
							<DenteMoney key="rev" kopecks={grossRevenueKopecks} size="xs" />,
							<span key="share" className="font-mono tabular-nums text-[var(--ink-muted)]">{grossRevenueKopecks > 0 ? "100%" : "—"}</span>,
						]}
						mobileFooter={
							<div className="flex items-center justify-between gap-2 text-xs font-bold">
								<span>Итого по кассам</span>
								<DenteMoney kopecks={grossRevenueKopecks} size="xs" />
							</div>
						}
						emptyState={
							<DenteEmptyState
								compact
								icon={<Wallet className="w-7 h-7 stroke-1" />}
								title="Нет поступлений в кассах за период"
							/>
						}
						renderMobileCard={(box) => (
							<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] flex items-center justify-between gap-2 text-xs">
								<div className="space-y-1">
									<div className="font-semibold text-[var(--ink)]">{box.boxName}</div>
									<div className="flex items-center gap-2 text-[var(--ink-muted)]">
										<DenteBadge tone="neutral">{box.boxTypeLabelRu}</DenteBadge>
										<span className="font-mono tabular-nums">{formatPnlPercentOrDash(box.sharePct)}</span>
									</div>
								</div>
								<DenteMoney kopecks={box.revenueKopecks} size="sm" />
							</div>
						)}
					/>
					{cashBoxRows.length === 0 ? (
						<div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] text-xs font-bold">
							<span>Итого по кассам</span>
							<DenteMoney kopecks={grossRevenueKopecks} size="sm" />
						</div>
					) : null}
				</div>
			</div>
		</div>
	);
};

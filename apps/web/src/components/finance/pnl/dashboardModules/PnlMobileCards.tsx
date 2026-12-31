import type React from "react";
import { PieChart, TrendingDown, TrendingUp, Wallet } from "lucide-react";
import { DEPARTMENT_METADATA_RU, rublesToKopecks } from "@dental/shared";
import { DenteBadge, DenteMoney } from "../../../ui";
import { PnlWaterfallChartCard } from "./PnlRevenueSection";
import {
	buildPnlCashBoxKopecksRows,
	buildPnlDepartmentKopecksRows,
	formatPnlPercentOrDash,
	type ManagerialPnlReportPayload,
} from "./pnlRevenueModel";

export interface PnlMobileCardsProps {
	readonly report: ManagerialPnlReportPayload;
}

export const PnlMobileCards: React.FC<PnlMobileCardsProps> = ({ report }) => {
	const be = report.breakEven;
	const grossRevKop = rublesToKopecks(report.grossRevenueRub);
	const departmentRows = buildPnlDepartmentKopecksRows(report);
	const cashBoxRows = buildPnlCashBoxKopecksRows(report);

	return (
		<div className="pnl-mobile-view" data-testid="pnl-mobile-cards">
			<PnlWaterfallChartCard report={report} />

			{/* Направления */}
			<div className="pnl-mobile-group">
				<div className="pnl-mobile-group-header">
					<PieChart className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
					<span>Выручка по отделениям ({departmentRows.length})</span>
				</div>
				<div className="pnl-mobile-cards-list">
					{departmentRows.map((dept) => {
						const color = DEPARTMENT_METADATA_RU[dept.department]?.color || "var(--primary)";
						return (
							<div key={dept.department} className="pnl-mobile-card">
								<div className="pnl-mobile-card-row">
									<span className="pnl-mobile-card-title">{dept.titleRu}</span>
									<DenteMoney kopecks={dept.revenueKopecks} size="sm" />
								</div>
								<div className="pnl-progress-bar-bg">
									<div
										className="pnl-progress-bar-fill"
										style={{ width: `${Math.max(0, Math.min(100, dept.sharePct ?? 0))}%`, background: color }}
									/>
								</div>
								<div className="pnl-mobile-card-details">
									<span>Доля: {formatPnlPercentOrDash(dept.sharePct)}</span>
									<span className="inline-flex items-center gap-1 text-[var(--ok-fg)]">
										Маржа: <DenteMoney kopecks={dept.marginKopecks} size="xs" emphasize="positive" />
									</span>
									<span className="inline-flex items-center gap-1">
										Чек: <DenteMoney kopecks={dept.averageBillKopecks} size="xs" emphasize="muted" />
									</span>
								</div>
							</div>
						);
					})}
				</div>
			</div>

			{/* Кассы */}
			<div className="pnl-mobile-group">
				<div className="pnl-mobile-group-header">
					<Wallet className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
					<span>Поступления по кассам ({cashBoxRows.length})</span>
				</div>
				<div className="pnl-mobile-cards-list">
					{cashBoxRows.map((box) => (
						<div key={box.boxId} className="pnl-mobile-card">
							<div className="pnl-mobile-card-row">
								<span className="pnl-mobile-card-title">{box.boxName}</span>
								<DenteMoney kopecks={box.revenueKopecks} size="sm" />
							</div>
							<div className="pnl-mobile-card-details">
								<DenteBadge tone="neutral">{box.boxTypeLabelRu}</DenteBadge>
								<span className="font-mono tabular-nums">Доля: {formatPnlPercentOrDash(box.sharePct)}</span>
							</div>
						</div>
					))}
				</div>
			</div>

			{/* Расходы */}
			<div className="pnl-mobile-group">
				<div className="pnl-mobile-group-header">
					<TrendingDown className="w-4 h-4 text-[var(--bad-fg)] shrink-0" aria-hidden="true" />
					<span>Статьи расходов ({report.statutoryExpenses.length})</span>
				</div>
				<div className="pnl-mobile-cards-list">
					{report.statutoryExpenses.slice(0, 6).map((exp) => (
						<div key={exp.reasonId} className="pnl-mobile-card">
							<div className="pnl-mobile-card-row">
								<span className="pnl-mobile-card-title">{exp.titleRu}</span>
								<DenteMoney
									kopecks={rublesToKopecks(exp.amountRub)}
									size="sm"
									emphasize="debt"
								/>
							</div>
							<div className="pnl-mobile-card-details">
								<span>Доля: {formatPnlPercentOrDash(exp.shareOfExpensesPct)}</span>
								<span>
									{exp.costNature === "direct_cogs"
										? "Себестоимость"
										: exp.costNature === "opex"
											? "Опер. расходы"
											: "Налоги"}
								</span>
							</div>
						</div>
					))}
				</div>
			</div>

			{/* CVP статус */}
			{be && (
				<div className="pnl-mobile-group">
					<div className="pnl-mobile-group-header">
						<TrendingUp className="w-4 h-4 text-[var(--ok-fg)] shrink-0" aria-hidden="true" />
						<span>
							Точка безубыточности:{" "}
							{be.breakEvenRevenueRub === null
								? grossRevKop <= 0
									? "Нет выручки"
									: be.contributionMarginRatio !== null && be.contributionMarginRatio < 0
										? "Маржа в минусе"
										: "Нулевая маржа"
								: be.isBreakEvenReached
									? "Достигнута"
									: "Зона риска"}
						</span>
					</div>
					<div className="pnl-mobile-card">
						<div className="pnl-mobile-card-row">
							<span>Точка безубыточности:</span>
							{be.breakEvenRevenueRub !== null ? (
								<DenteMoney kopecks={rublesToKopecks(be.breakEvenRevenueRub)} size="sm" />
							) : (
								<span className="font-mono tabular-nums text-[var(--ink-muted)]">—</span>
							)}
						</div>
						<div className="pnl-mobile-card-row">
							<span>Запас безопасности:</span>
							{be.breakEvenRevenueRub !== null ? (
								<span className="inline-flex items-center gap-1.5 font-semibold">
									<DenteMoney
										kopecks={rublesToKopecks(be.marginOfSafetyRub)}
										size="sm"
										emphasize={be.isBreakEvenReached ? "positive" : "debt"}
									/>
									<span className="text-xs font-mono tabular-nums text-[var(--ink-muted)]">
										({formatPnlPercentOrDash(be.marginOfSafetyPct)})
									</span>
								</span>
							) : (
								<span className="font-mono tabular-nums text-[var(--ink-muted)]">—</span>
							)}
						</div>
					</div>
				</div>
			)}
		</div>
	);
};

import React, { useState } from "react";
import { PieChart, TrendingDown, TrendingUp, Wallet } from "lucide-react";
import { DEPARTMENT_METADATA_RU, rublesToKopecks } from "@dental/shared";
import { countLabel } from "../../../../lib/russianPlural";
import { navigateClinicHash } from "../../../../router/hashRouteBus";
import { DenteBadge, DenteButton, DenteEmptyState, DenteMoney } from "../../../ui";
import { PnlWaterfallChartCard } from "./PnlRevenueSection";
import {
	buildPnlCashBoxKopecksRows,
	buildPnlDepartmentKopecksRows,
	formatPnlPercentOrDash,
	type ManagerialPnlReportPayload,
} from "./pnlRevenueModel";

export interface PnlMobileCardsProps {
	readonly report: ManagerialPnlReportPayload;
	readonly onClose?: (() => void) | undefined;
}

const INITIAL_EXPENSES_LIMIT = 6;

export const PnlMobileCards: React.FC<PnlMobileCardsProps> = ({ report, onClose }) => {
	const [showAllExpenses, setShowAllExpenses] = useState(false);
	const be = report.breakEven;
	const grossRevKop = rublesToKopecks(report.grossRevenueRub);
	const departmentRows = buildPnlDepartmentKopecksRows(report);
	const cashBoxRows = buildPnlCashBoxKopecksRows(report);
	const isAllDepartmentsEmpty = departmentRows.every(
		(dept) => dept.revenueKopecks === 0 && dept.servicesCount === 0,
	);
	const hiddenExpensesCount = Math.max(0, report.statutoryExpenses.length - INITIAL_EXPENSES_LIMIT);
	const visibleExpenses = showAllExpenses
		? report.statutoryExpenses
		: report.statutoryExpenses.slice(0, INITIAL_EXPENSES_LIMIT);

	const handleNavigate = (target: "#schedule" | "#pricelist" | "#cashbox") => {
		navigateClinicHash(target);
		onClose?.();
	};

	return (
		<div className="pnl-mobile-view" data-testid="pnl-mobile-cards">
			<PnlWaterfallChartCard report={report} />

			{/* Направления */}
			<div className="pnl-mobile-group">
				<div className="pnl-mobile-group-header">
					<PieChart className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
					<span>
						{isAllDepartmentsEmpty
							? "Выручка по отделениям"
							: `Выручка по отделениям (${departmentRows.length})`}
					</span>
				</div>
				{isAllDepartmentsEmpty ? (
					<DenteEmptyState
						compact
						testId="pnl-mobile-departments-empty"
						title="Операций по отделениям пока нет"
						description="Выручка по направлениям появится после первых приёмов и оплат за период."
					>
						<div className="flex flex-wrap items-center justify-center gap-2 pt-1 w-full">
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => handleNavigate("#schedule")}
								className="min-h-[44px] md:min-h-[36px]"
							>
								Открыть расписание
							</DenteButton>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => handleNavigate("#pricelist")}
								className="min-h-[44px] md:min-h-[36px]"
							>
								Заполнить прайс
							</DenteButton>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => handleNavigate("#cashbox")}
								className="min-h-[44px] md:min-h-[36px]"
							>
								Открыть кассу
							</DenteButton>
						</div>
					</DenteEmptyState>
				) : (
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
				)}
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
					{visibleExpenses.map((exp) => (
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
					{hiddenExpensesCount > 0 && (
						<div className="flex flex-col gap-1.5 pt-1">
							{!showAllExpenses && (
								<span className="text-xs text-[var(--ink-muted)] px-1">
									Показано {INITIAL_EXPENSES_LIMIT} из {report.statutoryExpenses.length} · ещё {countLabel(hiddenExpensesCount, "статья", "статьи", "статей")}
								</span>
							)}
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => setShowAllExpenses((prev) => !prev)}
								data-testid="pnl-mobile-toggle-all-expenses"
								className="w-full min-h-[44px] md:min-h-[36px]"
							>
								{showAllExpenses
									? "Свернуть список"
									: `Показать все ${report.statutoryExpenses.length}`}
							</DenteButton>
						</div>
					)}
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

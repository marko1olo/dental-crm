import type React from "react";
import { Building2, TrendingUp } from "lucide-react";
import { rublesToKopecks, type ManagerialPnlReport } from "@dental/shared";
import { countLabel } from "../../../../lib/russianPlural";
import { DenteBadge, DenteMoney } from "../../../ui";
import { PnlChairEconomicsTable } from "./PnlChairEconomicsTable";
import { formatPnlPercentOrDash, formatPnlRatioPercentOrDash } from "./pnlRevenueModel";

export function formatHoursRu(value: number): string {
	if (!Number.isFinite(value)) return "0";
	const rounded = Math.round(value * 10) / 10;
	const normalized = Object.is(rounded, -0) || rounded === 0 ? 0 : rounded;
	return Number.isInteger(normalized)
		? String(normalized)
		: normalized.toFixed(1).replace(".", ",");
}

export interface PnlIndirectCostsSectionProps {
	readonly report: ManagerialPnlReport;
}

export const PnlIndirectCostsSection: React.FC<PnlIndirectCostsSectionProps> = ({ report }) => {
	const be = report.breakEven;
	const ce = report.chairEconomics;
	const grossRevKop = rublesToKopecks(report.grossRevenueRub);
	const breakEvenKop = be && be.breakEvenRevenueRub !== null
		? rublesToKopecks(be.breakEvenRevenueRub)
		: null;
	const diffKop = breakEvenKop !== null ? Math.abs(grossRevKop - breakEvenKop) : null;
	const unavailableReason =
		grossRevKop <= 0
			? "Нет выручки"
			: be?.contributionMarginRatio !== null && be.contributionMarginRatio < 0
				? "Отрицательная маржа"
				: "Нулевая маржа";
	const unavailableBadgeLabel =
		grossRevKop <= 0
			? "Нет выручки"
			: be?.contributionMarginRatio !== null && be.contributionMarginRatio < 0
				? "Маржа в минусе"
				: "Нулевая маржа";
	const unavailableSubLabel =
		grossRevKop <= 0
			? "Недостаточно данных"
			: be?.contributionMarginRatio !== null && be.contributionMarginRatio < 0
				? "Себестоимость выше выручки"
				: "Себестоимость равна выручке";

	return (
		<>
			{be && (
				<div className="pnl-section-block">
					<h3 className="pnl-section-title">
						<TrendingUp className="w-4 h-4 text-[var(--ok-fg)] shrink-0" aria-hidden="true" />
						<span>4. Точка безубыточности (анализ практики)</span>
					</h3>
					<div className="pnl-breakeven-grid">
						<div className="pnl-breakeven-card">
							<span className="pnl-kpi-label">Точка безубыточности</span>
							{breakEvenKop !== null ? (
								<DenteMoney kopecks={breakEvenKop} size="md" align="left" className="!text-[19px] !font-extrabold !text-[var(--primary-text)]" />
							) : (
								<span className="pnl-kpi-val font-mono tabular-nums text-[var(--ink-muted)]">—</span>
							)}
							<span className="pnl-kpi-sub">
								{be.breakEvenVisitsCount !== null
									? <>Требуется визитов: <b>{be.breakEvenVisitsCount}</b></>
									: "Недостаточно данных"}
							</span>
						</div>
						<div className="pnl-breakeven-card">
							<span className="pnl-kpi-label">Постоянные расходы</span>
							<DenteMoney kopecks={rublesToKopecks(be.fixedCostsRub)} size="md" align="left" className="!text-[19px] !font-extrabold" />
							<span className="pnl-kpi-sub">Аренда, оклады, связь, коммуналка</span>
						</div>
						<div className="pnl-breakeven-card">
							<span className="pnl-kpi-label">Переменные расходы</span>
							<DenteMoney kopecks={rublesToKopecks(be.variableCostsRub)} size="md" align="left" emphasize="debt" className="!text-[19px] !font-extrabold" />
							<span className="pnl-kpi-sub">Материалы, ЗТЛ, сдельный ФОТ</span>
						</div>
						<div className="pnl-breakeven-card">
							<span className="pnl-kpi-label">Коэффициент марж. дохода</span>
							<span className="pnl-kpi-val profit font-mono tabular-nums">{formatPnlRatioPercentOrDash(be.contributionMarginRatio)}</span>
							<span className="pnl-kpi-sub inline-flex items-center gap-1">
								<span>Марж. доход:</span>
								<DenteMoney kopecks={rublesToKopecks(be.contributionMarginRub)} size="xs" align="left" emphasize="muted" />
							</span>
						</div>
						<div className="pnl-breakeven-card">
							<span className="pnl-kpi-label">Запас фин. прочности</span>
							{breakEvenKop !== null ? (
								<DenteMoney
									kopecks={rublesToKopecks(be.marginOfSafetyRub)}
									size="md"
									align="left"
									emphasize={be.isBreakEvenReached ? "positive" : "debt"}
									className="!text-[19px] !font-extrabold"
								/>
							) : (
								<span className="pnl-kpi-val font-mono tabular-nums text-[var(--ink-muted)]">—</span>
							)}
							<span className="pnl-kpi-sub">
								{breakEvenKop === null
									? unavailableReason
									: be.isBreakEvenReached
										? `Запас безопасности: +${formatPnlPercentOrDash(be.marginOfSafetyPct)}`
										: "Ниже точки безубыточности"}
							</span>
						</div>
						<div className="pnl-breakeven-card">
							<span className="pnl-kpi-label">Статус безубыточности</span>
							<div className="mt-1">
								{breakEvenKop === null ? (
									<DenteBadge tone={grossRevKop <= 0 ? "neutral" : "danger"}>
										{unavailableBadgeLabel}
									</DenteBadge>
								) : (
									<DenteBadge tone={be.isBreakEvenReached ? "success" : "danger"}>
										{be.isBreakEvenReached ? "Безубыточность достигнута" : "Зона риска"}
									</DenteBadge>
								)}
							</div>
							{diffKop !== null && breakEvenKop !== null ? (
								<span className="pnl-kpi-sub mt-1 inline-flex items-center gap-1">
									<span>{grossRevKop >= breakEvenKop ? "Превышение:" : "Дефицит:"}</span>
									<DenteMoney kopecks={diffKop} size="xs" align="left" emphasize={grossRevKop >= breakEvenKop ? "positive" : "debt"} />
								</span>
							) : (
								<span className="pnl-kpi-sub mt-1">{unavailableSubLabel}</span>
							)}
						</div>
					</div>
				</div>
			)}

			{ce && (
				<div className="pnl-section-block">
					<h3 className="pnl-section-title">
						<Building2 className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
						<span>5. Юнит-экономика стоматологических кресел</span>
					</h3>
					<div className="pnl-chair-summary-grid">
						<div className="pnl-kpi-card">
							<span className="pnl-kpi-label">Активных установок</span>
							<span className="pnl-kpi-val font-mono tabular-nums text-[var(--primary-text)]">{countLabel(ce.activeChairsCount, "кресло", "кресла", "кресел")}</span>
							<span className="pnl-kpi-sub">Фонд часов: {formatHoursRu(ce.totalOperatingHours)} ч</span>
						</div>
						<div className="pnl-kpi-card">
							<span className="pnl-kpi-label">Загрузка фонда кресел</span>
							{ce.chairOccupancyRatePct !== null ? (
								<span className="pnl-kpi-val font-mono tabular-nums">{ce.chairOccupancyRatePct}%</span>
							) : (
								<span className="pnl-kpi-val font-mono tabular-nums text-[var(--ink-muted)]">—</span>
							)}
							<span className="pnl-kpi-sub">Отработано: {formatHoursRu(ce.totalOccupiedHours)} ч</span>
						</div>
						<div className="pnl-kpi-card">
							<span className="pnl-kpi-label">Себестоимость часа доступности</span>
							{ce.costPerAvailableChairHourRub !== null ? (
								<span className="inline-flex items-baseline gap-1">
									<DenteMoney kopecks={rublesToKopecks(ce.costPerAvailableChairHourRub)} size="md" align="left" className="!text-[19px] !font-extrabold" />
									<span className="text-xs text-[var(--ink-muted)]">/ч</span>
								</span>
							) : (
								<span className="pnl-kpi-val font-mono tabular-nums text-[var(--ink-muted)]">—</span>
							)}
							<span className="pnl-kpi-sub">Все расходы / фонд часов</span>
						</div>
						<div className="pnl-kpi-card">
							<span className="pnl-kpi-label">Себестоимость часа приёма</span>
							{ce.costPerOccupiedChairHourRub !== null ? (
								<span className="inline-flex items-baseline gap-1">
									<DenteMoney kopecks={rublesToKopecks(ce.costPerOccupiedChairHourRub)} size="md" align="left" emphasize="debt" className="!text-[19px] !font-extrabold" />
									<span className="text-xs text-[var(--ink-muted)]">/ч</span>
								</span>
							) : (
								<span className="pnl-kpi-val font-mono tabular-nums text-[var(--ink-muted)]">—</span>
							)}
							<span className="pnl-kpi-sub">Все расходы / занятые часы</span>
						</div>
						<div className="pnl-kpi-card">
							<span className="pnl-kpi-label">Выручка на кресло</span>
							{ce.revenuePerChairRub !== null ? (
								<DenteMoney kopecks={rublesToKopecks(ce.revenuePerChairRub)} size="md" align="left" className="!text-[19px] !font-extrabold !text-[var(--primary-text)]" />
							) : (
								<span className="pnl-kpi-val font-mono tabular-nums text-[var(--ink-muted)]">—</span>
							)}
							<span className="pnl-kpi-sub">Средняя выработка</span>
						</div>
						<div className="pnl-kpi-card">
							<span className="pnl-kpi-label">Прибыль на кресло</span>
							{ce.profitPerChairRub !== null ? (
								<DenteMoney
									kopecks={rublesToKopecks(ce.profitPerChairRub)}
									size="md"
									align="left"
									emphasize={ce.profitPerChairRub >= 0 ? "positive" : "debt"}
									className="!text-[19px] !font-extrabold"
								/>
							) : (
								<span className="pnl-kpi-val font-mono tabular-nums text-[var(--ink-muted)]">—</span>
							)}
							<span className="pnl-kpi-sub">Чистый итог</span>
						</div>
					</div>
					<PnlChairEconomicsTable chairEconomics={ce} />
				</div>
			)}
		</>
	);
};

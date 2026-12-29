import React from "react";
import type { CuratorConversionMetrics } from "@dental/shared";
import { Coins, RussianRuble, TrendingUp, Users } from "lucide-react";
import { DenteMoney } from "../../ui";

export interface CuratorKpiCardsGridProps {
	readonly metrics: CuratorConversionMetrics;
}

export const CuratorKpiCardsGrid: React.FC<CuratorKpiCardsGridProps> = ({ metrics }) => {
	const avgPlanKopecks =
		metrics.totalPlansCount > 0
			? Math.round(metrics.totalPlansSumKopecks / metrics.totalPlansCount)
			: 0;
	const remainingKopecks = Math.max(
		0,
		metrics.totalPlansSumKopecks - metrics.totalCollectedRevenueKopecks,
	);

	return (
		<div className="curator-kpi-grid">
			<div className="curator-kpi-card">
				<div className="curator-kpi-header">
					<span className="curator-kpi-label">Планы в работе</span>
					<span className="curator-kpi-badge curator-badge-blue">
						<Users className="w-3 h-3" /> Пациенты
					</span>
				</div>
				<div className="curator-kpi-value">{metrics.totalPlansCount}</div>
				<div className="curator-kpi-subtext">
					Из них завершено: <strong>{metrics.completedPlansCount}</strong>
				</div>
			</div>

			<div className="curator-kpi-card">
				<div className="curator-kpi-header">
					<span className="curator-kpi-label">Общая сумма смет</span>
					<span className="curator-kpi-badge curator-badge-purple">
						<RussianRuble className="w-3 h-3" /> Портфель
					</span>
				</div>
				<div className="curator-kpi-value">
					<DenteMoney kopecks={metrics.totalPlansSumKopecks} size="md" align="left" className="!text-xl !font-bold" />
				</div>
				<div className="curator-kpi-subtext flex items-center gap-1 flex-wrap">
					<span>Средний чек:</span>
					<DenteMoney kopecks={avgPlanKopecks} size="xs" align="left" />
				</div>
			</div>

			<div className="curator-kpi-card">
				<div className="curator-kpi-header">
					<span className="curator-kpi-label">Фактически внесено</span>
					<span className="curator-kpi-badge curator-badge-emerald">
						<TrendingUp className="w-3 h-3" /> Касса и чеки
					</span>
				</div>
				<div className="curator-kpi-value text-[var(--primary-text,var(--primary))]">
					<DenteMoney kopecks={metrics.totalCollectedRevenueKopecks} size="md" align="left" className="!text-xl !font-bold !text-[var(--primary-text,var(--primary))]" />
				</div>
				<div className="curator-kpi-subtext flex items-center gap-1 flex-wrap">
					<span>Остаток к оплате:</span>
					<DenteMoney kopecks={remainingKopecks} size="xs" align="left" />
				</div>
			</div>

			<div className="curator-kpi-card">
				<div className="curator-kpi-header">
					<span className="curator-kpi-label">Комиссия куратора</span>
					<span className="curator-kpi-badge curator-badge-amber">
						<Coins className="w-3 h-3" /> Сдельно {metrics.effectiveCommissionRatePercent}%
					</span>
				</div>
				<div className="curator-kpi-value text-[var(--ink)]">
					<DenteMoney kopecks={metrics.commissionEarnedKopecks} size="md" align="left" className="!text-xl !font-bold !text-[var(--ink)]" />
				</div>
				<div className="curator-kpi-subtext">Начислено по закрытым этапам</div>
			</div>
		</div>
	);
};

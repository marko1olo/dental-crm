/**
 * MarketingKpiCardsGrid.tsx
 *
 * Layer 4: Сетка из 4 сбалансированных KPI-карточек маркетинга:
 * 1. Рекламный бюджет + CPL
 * 2. Обращения / Лиды + % квалификации
 * 3. Первичные визиты + CR
 * 4. Окупаемость ROMI + Выручка
 */

import React from "react";
import { CheckCircle2, Sliders, TrendingUp, Users } from "lucide-react";
import { rublesToKopecks } from "@dental/shared";
import { DenteMoney } from "../../components/ui";
import type { MarketingKpiCardsGridProps } from "./marketingDashboardTypes";

export function MarketingKpiCardsGrid({ summary }: MarketingKpiCardsGridProps) {
	const contactedPercent =
		summary.totalLeads > 0
			? Math.round((summary.contactedLeads / summary.totalLeads) * 100)
			: 0;
	const spendKop = rublesToKopecks(summary.totalMarketingSpendRub || 0);
	const cplKop = rublesToKopecks(summary.cplRub || 0);
	const revKop = summary.totalRevenueKopecks ?? rublesToKopecks(summary.totalRevenueRub || 0);
	const hasRomiBase = spendKop > 0 || revKop > 0;

	return (
		<div className="marketing-dashboard-kpis">
			{/* KPI 1: Ad Spend */}
			<div className="marketing-kpi-card" data-testid="kpi-ad-spend">
				<div className="marketing-kpi-top">
					<span className="marketing-kpi-label">Рекламный бюджет</span>
					<Sliders size={16} className="marketing-kpi-icon" />
				</div>
				<div className="marketing-kpi-value">
					<DenteMoney kopecks={spendKop} size="md" align="left" className="text-xl font-bold" />
				</div>
				<div className="marketing-kpi-sub flex items-center gap-1 flex-wrap">
					<span>Стоимость лида:</span>
					{summary.totalLeads > 0 && spendKop > 0 ? (
						<strong><DenteMoney kopecks={cplKop} size="xs" align="left" /> / лид</strong>
					) : (
						<strong className="font-mono tabular-nums">—</strong>
					)}
				</div>
			</div>

			{/* KPI 2: Total Leads */}
			<div className="marketing-kpi-card" data-testid="kpi-total-leads">
				<div className="marketing-kpi-top">
					<span className="marketing-kpi-label">Обращения / Лиды</span>
					<Users size={16} className="marketing-kpi-icon" />
				</div>
				<div className="marketing-kpi-value">{summary.totalLeads}</div>
				<div className="marketing-kpi-sub">
					<span>Квалифицировано: </span>
					<strong>
						{summary.contactedLeads} ({contactedPercent}%)
					</strong>
				</div>
			</div>

			{/* KPI 3: Show-ups (Visits) */}
			<div className="marketing-kpi-card" data-testid="kpi-show-ups">
				<div className="marketing-kpi-top">
					<span className="marketing-kpi-label">Дошли до клиники</span>
					<CheckCircle2 size={16} className="marketing-kpi-icon" />
				</div>
				<div className="marketing-kpi-value">{summary.showUpLeads}</div>
				<div className="marketing-kpi-sub">
					<span className="marketing-kpi-tag-good">
						Конверсия {summary.showUpRatePercent}% в первичный визит
					</span>
				</div>
			</div>

			{/* KPI 4: Окупаемость рекламы & Выручка */}
			<div className="marketing-kpi-card" data-testid="kpi-romi-revenue">
				<div className="marketing-kpi-top">
					<span className="marketing-kpi-label">Окупаемость рекламы</span>
					<TrendingUp size={16} className="marketing-kpi-icon" />
				</div>
				<div className="marketing-kpi-value">
					{!hasRomiBase
						? "—"
						: summary.romiPercent > 0
							? `+${summary.romiPercent}%`
							: `${summary.romiPercent}%`}
				</div>
				<div className="marketing-kpi-sub flex items-center gap-1 flex-wrap">
					<span>Выручка:</span>
					<strong><DenteMoney kopecks={revKop} size="xs" align="left" /></strong>
				</div>
			</div>
		</div>
	);
}

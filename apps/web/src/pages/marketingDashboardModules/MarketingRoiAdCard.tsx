/**
 * MarketingRoiAdCard.tsx
 *
 * Секция 3 дашборда: Окупаемость рекламы (ROMI, CAC, CPL, лидер по ROMI).
 * Strict <= 120 lines. UTF-8 without BOM.
 */

import React from "react";
import { Flame, TrendingUp } from "lucide-react";
import { rublesToKopecks } from "@dental/shared";
import { DenteMoney } from "../../components/ui";
import type { MarketingMetricsSummary, ChannelFunnelMetric } from "./marketingDashboardTypes";

interface MarketingRoiAdCardProps {
	summary: MarketingMetricsSummary;
	topChannel: ChannelFunnelMetric | null | undefined;
}

export function MarketingRoiAdCard({ summary, topChannel }: MarketingRoiAdCardProps) {
	const totalRevKop = summary.totalRevenueKopecks ?? rublesToKopecks(summary.totalRevenueRub || 0);
	const cacKop = rublesToKopecks(summary.cacRub || 0);
	const cplKop = rublesToKopecks(summary.cplRub || 0);

	return (
		<div className="marketing-section-card" data-testid="marketing-roi-section">
			<div className="marketing-section-card-header">
				<h2 className="marketing-section-title">
					<TrendingUp size={16} className="text-[var(--primary)]" />
					<span>Окупаемость рекламы (ROMI)</span>
				</h2>
				<span className="marketing-section-badge">Эффективность рекламы</span>
			</div>

			<div className="marketing-romi-hero">
				<div className="marketing-romi-main">
					<span className="marketing-romi-val">
						{summary.romiPercent > 0 ? `+${summary.romiPercent}%` : `${summary.romiPercent}%`}
					</span>
					<span className="marketing-romi-label">
						Итоговая рентабельность инвестиций в маркетинг
					</span>
				</div>
				<div className="text-right">
					<div className="text-[13px] font-bold text-[var(--ink)]">
						<DenteMoney kopecks={totalRevKop} size="sm" />
					</div>
					<div className="text-[11px] text-[var(--muted)]">
						Привлеченная выручка
					</div>
				</div>
			</div>

			<div className="marketing-romi-details">
				<div className="marketing-romi-detail-box">
					<span className="marketing-romi-detail-val">
						<DenteMoney kopecks={cacKop} size="sm" align="left" />
					</span>
					<span className="marketing-romi-detail-lbl">
						CAC (Стоимость привлечения пациента)
					</span>
				</div>

				<div className="marketing-romi-detail-box">
					<span className="marketing-romi-detail-val">
						<DenteMoney kopecks={cplKop} size="sm" align="left" />
					</span>
					<span className="marketing-romi-detail-lbl">
						CPL (Стоимость входящей заявки)
					</span>
				</div>
			</div>

			{topChannel && (
				<div className="marketing-best-channel-box flex items-center gap-2 flex-wrap sm:flex-nowrap">
					<Flame size={15} className="shrink-0 text-amber-500" />
					<span className="text-xs leading-normal">
						Лидер по окупаемости: <strong>{topChannel.channelLabel}</strong> ({topChannel.romiPercent}% ROMI)
					</span>
				</div>
			)}
		</div>
	);
}

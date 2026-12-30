/**
 * MarketingSourceCard.tsx
 * Honest acquisition source card with closed 54-FZ receipt revenue.
 * Governed by Mandate 8b (Strict <= 120 lines), Apple HIG >= 44px.
 */

import React from "react";
import { Users, CreditCard, TrendingUp, Sparkles, ChevronRight } from "lucide-react";
import type { AdvertisingChannelMetric } from "@dental/shared";
import { DenteBadge } from "../ui/DenteBadge";
import { DenteButton } from "../ui/DenteButton";
import { DenteMoney } from "../ui/DenteMoney";
import "../../styles/marketingStyles/marketingSourceCards.css";

export interface MarketingSourceCardProps {
	readonly metric: AdvertisingChannelMetric;
	readonly onOpenChannelFunnel?: ((channelKey: string) => void) | undefined;
}

export function MarketingSourceCard({ metric, onOpenChannelFunnel }: MarketingSourceCardProps) {
	const badgeTone: "info" | "success" | "danger" | "neutral" =
		metric.romiStatus === "organic"
			? "info"
			: metric.romiStatus === "super_profitable" || metric.romiStatus === "profitable"
				? "success"
				: metric.romiStatus === "loss"
					? "danger"
					: "neutral";

	return (
		<div className="marketing-source-card" data-testid={`source-card-${metric.id}`}>
			<div className="marketing-source-card-header">
				<div className="min-w-0">
					<h3 className="marketing-source-card-title m-0">{metric.nameRu}</h3>
					<span className="text-[11px] text-[var(--muted)]">{metric.categoryRu}</span>
				</div>
				<DenteBadge tone={badgeTone} className="tabular-nums font-sans shrink-0">
					{metric.romiStatus === "organic" ? "Органика" : `Окупаемость ${metric.romiFormatted}`}
				</DenteBadge>
			</div>

			<div className="my-1">
				<span className="text-[10.5px] font-bold text-[var(--muted)] block">Выручка по кассовым чекам</span>
				<strong className="marketing-source-card-revenue">
					<DenteMoney kopecks={metric.revenueKopecks} size="md" align="left" className="font-bold" />
				</strong>
			</div>

			<div className="marketing-source-card-metrics pt-2 border-t border-[var(--line)]">
				<div className="flex items-center gap-1.5 min-w-0 flex-wrap">
					<Users size={13} className="text-[var(--primary-text)] shrink-0" />
					<span className="truncate">Первичных:</span>
					<strong className="text-[var(--ink)] tabular-nums whitespace-nowrap">{metric.primaryPatientsCount} чел.</strong>
				</div>
				<div className="flex items-center gap-1.5 min-w-0 flex-wrap">
					<CreditCard size={13} className="text-[var(--ink-muted)] shrink-0" />
					<span className="truncate">Средний чек:</span>
					<strong className="text-[var(--ink)] whitespace-nowrap"><DenteMoney kopecks={metric.averageCheckKopecks} size="xs" align="left" /></strong>
				</div>
				<div className="flex items-center gap-1.5 min-w-0 flex-wrap">
					<TrendingUp size={13} className="text-[var(--ink-muted)] shrink-0" />
					<span className="truncate">Потрачено:</span>
					<strong className="text-[var(--ink)] whitespace-nowrap"><DenteMoney kopecks={metric.spentKopecks} size="xs" align="left" /></strong>
				</div>
				<div className="flex items-center gap-1.5 min-w-0 flex-wrap">
					<Sparkles size={13} className="text-[var(--ink-muted)] shrink-0" />
					<span className="truncate">Привлечение:</span>
					<strong className="text-[var(--ink)] whitespace-nowrap"><DenteMoney kopecks={metric.cacKopecks} size="xs" align="left" /></strong>
				</div>
			</div>
			{onOpenChannelFunnel && (
				<DenteButton
					variant="secondary"
					size="sm"
					fullWidth
					className="mt-2"
					onClick={() => onOpenChannelFunnel(metric.channelKey)}
					rightIcon={<ChevronRight className="w-3.5 h-3.5" />}
				>
					Воронка канала
				</DenteButton>
			)}
		</div>
	);
}

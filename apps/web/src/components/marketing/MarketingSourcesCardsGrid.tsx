/**
 * MarketingSourcesCardsGrid.tsx
 * Grid of honest acquisition sources («Откуда узнали») with real 54-FZ revenue.
 * Governed by Mandate 8b (Strict <= 120 lines), Mandate 8n (Solo Doctor Sovereignty).
 */

import React from "react";
import { Compass, RefreshCw } from "lucide-react";
import type { AdvertisingChannelMetric } from "@dental/shared";
import { MarketingSourceCard } from "./MarketingSourceCard";
import { DenteButton } from "../ui/DenteButton";
import "../../styles/marketingStyles/marketingSourceCards.css";

export interface MarketingSourcesCardsGridProps {
	readonly metrics: readonly AdvertisingChannelMetric[];
	readonly onSyncWithCrm?: () => void;
	readonly onOpenChannelFunnel?: ((channelKey: string) => void) | undefined;
}

export function MarketingSourcesCardsGrid({
	metrics,
	onSyncWithCrm,
	onOpenChannelFunnel,
}: MarketingSourcesCardsGridProps) {
	return (
		<div className="flex flex-col gap-3 w-full" data-testid="marketing-sources-grid-section">
			<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
				<div className="flex items-center gap-2 min-w-0">
					<Compass size={16} className="text-[var(--primary-text)] shrink-0" />
					<h3 className="text-sm font-bold text-[var(--ink)] m-0">
						Источники первичных пациентов («Откуда узнали»)
					</h3>
				</div>
				{onSyncWithCrm && (
					<DenteButton
						variant="secondary"
						size="sm"
						className="self-start sm:self-auto shrink-0"
						onClick={onSyncWithCrm}
						title="Пересчитать выручку по кассовым чекам"
						leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
					>
						Сверить с кассовыми чеками
					</DenteButton>
				)}
			</div>

			<div className="marketing-source-cards-grid">
				{metrics.map((m) => (
					<MarketingSourceCard
						key={m.id}
						metric={m}
						onOpenChannelFunnel={onOpenChannelFunnel}
					/>
				))}
			</div>
		</div>
	);
}

import React from "react";
/**
 * DENTE Dental CRM — Funnel Stages Overview Section
 * Mandate 8b (<= 120 lines)
 */

import { FunnelWaterfallSection } from "../FunnelWaterfallSection";
import { FunnelKpiCardsGrid } from "./FunnelKpiCardsGrid";
import {
	FunnelModalHeaderBar,
	type FunnelModalHeaderBarProps,
} from "./FunnelModalHeaderBar";
import type { FunnelStageMetrics, FunnelSummaryMetrics } from "./types";

export { FunnelModalHeaderBar, type FunnelModalHeaderBarProps };

export interface FunnelStagesOverviewSectionProps {
	readonly summary: FunnelSummaryMetrics;
	readonly stages: readonly FunnelStageMetrics[];
	readonly isWaterfallOpen: boolean;
	readonly onToggleWaterfall: () => void;
}

export function FunnelStagesOverviewSection({
	summary,
	stages,
	isWaterfallOpen,
	onToggleWaterfall,
}: FunnelStagesOverviewSectionProps) {
	return (
		<div className="flex flex-col gap-3 min-w-0">
			<div className="order-2 sm:order-1 min-w-0">
				<FunnelKpiCardsGrid summary={summary} />
			</div>

			<div className="order-1 sm:order-2 min-w-0">
				<FunnelWaterfallSection
					stages={stages}
					totalLeads={summary.totalLeads}
					isOpen={isWaterfallOpen}
					onToggle={onToggleWaterfall}
				/>
			</div>
		</div>
	);
}

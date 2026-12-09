import React from "react";
import { denteClinicalReadHeaders } from "../../lib/denteRequestHeaders";
import { ResponsiveModalSurface } from "../ui/ResponsiveModalSurface";
import {
	FunnelBudgetAdjusterPanel,
	FunnelConversionInsightsPanel,
	FunnelModalFooter,
	FunnelModalHeaderBar,
	FunnelSourcesBreakdownTable,
	FunnelStagesOverviewSection,
	type LeadsFunnelAnalyticsModalProps,
	useLeadsFunnelAnalyticsController,
} from "./leadsFunnelAnalyticsModules";

export * from "./leadsFunnelAnalyticsModules";
export type { LeadsFunnelAnalyticsModalProps };

/**
 * Модальное окно сквозной воронки лидов CRM ДЕНТЕ, юнит-экономики CAC/ROMI
 * и конверсии планов на консультации врача у кресла.
 */
export function LeadsFunnelAnalyticsModal(
	props: LeadsFunnelAnalyticsModalProps,
) {
	const ctrl = useLeadsFunnelAnalyticsController({
		...props,
		attributionEndpoint: "/api/marketing/attribution",
		getRequestHeaders: denteClinicalReadHeaders,
	});

	if (!props.isOpen) return null;
	const { summary, stages, channels } = ctrl.analysis;

	return (
		<ResponsiveModalSurface
			open={props.isOpen}
			onClose={props.onClose}
			title="Сквозная воронка и маркетинг"
			subtitle="Первичные обращения, реклама и конверсия"
			size="studio"
			testId="leads-funnel-analytics-modal"
			footer={<FunnelModalFooter onClose={props.onClose} />}
		>
			<div className="space-y-2.5 sm:space-y-4 min-w-0 max-w-full overflow-x-hidden">
				<FunnelModalHeaderBar
					period={ctrl.period}
					onSelectPeriod={ctrl.setPeriod}
					isBudgetDrawerOpen={ctrl.isBudgetDrawerOpen}
					onToggleBudgetDrawer={ctrl.toggleBudgetDrawer}
					onCopySummary={ctrl.handleCopySummary}
					onExportCsv={ctrl.handleExportCsv}
					onClose={props.onClose}
					onOpenLeakDetector={props.onOpenLeakDetector}
				/>
				<FunnelStagesOverviewSection
					summary={summary}
					stages={stages}
					isWaterfallOpen={ctrl.isWaterfallOpen}
					onToggleWaterfall={ctrl.toggleWaterfall}
				/>
				<FunnelBudgetAdjusterPanel
					isOpen={ctrl.isBudgetDrawerOpen}
					customSpends={ctrl.customSpends}
					onBudgetChange={ctrl.handleBudgetChange}
					onResetBudgets={ctrl.handleResetBudgets}
				/>
				<FunnelSourcesBreakdownTable
					channels={channels}
					summary={summary}
					isOpen={ctrl.isChannelsTableOpen}
					onToggle={ctrl.toggleChannelsTable}
				/>
				<FunnelConversionInsightsPanel
					summary={summary}
					onOpenLeakDetector={props.onOpenLeakDetector}
				/>
			</div>
		</ResponsiveModalSurface>
	);
}

export default LeadsFunnelAnalyticsModal;

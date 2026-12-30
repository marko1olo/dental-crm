import React, { useEffect, useState } from "react";
import { denteClinicalReadHeaders } from "../../lib/denteRequestHeaders";
import { useLeadsStore } from "../../store/leadsStore";
import { clientLogger } from "../../services/logging/clientLogger";
import { DenteButton } from "../ui/DenteButton";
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
		getRequestHeaders: denteClinicalReadHeaders,
	});
	const pipelineMetrics = useLeadsStore((s) => s.pipelineMetrics);
	const fetchPipelineMetrics = useLeadsStore((s) => s.fetchPipelineMetrics);
	const [pipelineMetricsError, setPipelineMetricsError] = useState<string | null>(null);

	useEffect(() => {
		if (!props.isOpen) return;
		const controller = new AbortController();
		setPipelineMetricsError(null);
		void fetchPipelineMetrics(controller.signal).catch((err: unknown) => {
			if (controller.signal.aborted) return;
			clientLogger.warn("[LeadsFunnelAnalyticsModal] Pipeline metrics load failed", err);
			setPipelineMetricsError(
				err instanceof Error
					? err.message
					: "Не удалось загрузить серверные показатели воронки.",
			);
		});
		return () => controller.abort();
	}, [props.isOpen, fetchPipelineMetrics]);

	if (!props.isOpen) return null;
	const { summary, stages, channels } = ctrl.analysis;
	const serverTotalLeads =
		pipelineMetrics && typeof pipelineMetrics.totalLeads === "number"
			? pipelineMetrics.totalLeads
			: null;
	const serverConversionPct =
		pipelineMetrics && typeof pipelineMetrics.conversionRatePercent === "number"
			? pipelineMetrics.conversionRatePercent
			: pipelineMetrics && typeof pipelineMetrics.conversionPercent === "number"
				? pipelineMetrics.conversionPercent
				: null;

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
				{pipelineMetricsError ? (
					<div
						className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--danger-line,var(--line))] bg-[var(--danger-soft)] px-3 py-2 text-xs text-[var(--danger)]"
						role="alert"
					>
						<span>{pipelineMetricsError}</span>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => {
								setPipelineMetricsError(null);
								void fetchPipelineMetrics().catch((err: unknown) => {
									clientLogger.warn("[LeadsFunnelAnalyticsModal] Pipeline metrics retry failed", err);
									setPipelineMetricsError(
										err instanceof Error
											? err.message
											: "Не удалось загрузить серверные показатели воронки.",
									);
								});
							}}
						>
							Повторить
						</DenteButton>
					</div>
				) : serverTotalLeads !== null || serverConversionPct !== null ? (
					<div
						className="flex flex-wrap items-center gap-4 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] px-3.5 py-2 text-xs text-[var(--ink-muted)]"
						data-testid="leads-pipeline-server-metrics"
					>
						{serverTotalLeads !== null ? (
							<span>
								Обращений в базе:{" "}
								<strong className="text-[var(--ink)] font-mono tabular-nums">
									{serverTotalLeads}
								</strong>
							</span>
						) : null}
						{serverConversionPct !== null ? (
							<span>
								Конверсия воронки:{" "}
								<strong className="text-[var(--primary-text)] font-mono tabular-nums">
									{Math.round(serverConversionPct)}%
								</strong>
							</span>
						) : null}
					</div>
				) : null}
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

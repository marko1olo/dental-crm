/**
 * AnalyticsInsightsPanel.tsx — Единая панель сводных отчётов, прогноза кассы, когорт LTV и контроля расхождений.
 *
 * Инварианты:
 * - При `showFinancialTab === false` финансовые подвкладки («Прогноз и LTV», «Контроль»)
 *   физически не рендерятся (`0px`).
 * - Строго 1 компактный `<DenteSegmented>` без стен кнопок на 1-м слое.
 */

import React, { useCallback, useEffect, useState } from "react";
import { BarChart3, ShieldAlert, TrendingUp } from "lucide-react";
import { useAppStore } from "../../store/appStore";
import { DenteSegmented, type DenteSegmentedOption } from "../ui";
import { canAccessFraudAudit } from "./fraudAuditAccess";
import { AnalyticsForecastLtvSubtab } from "./insights/AnalyticsForecastLtvSubtab";
import { AnalyticsFraudAuditSubtab } from "./insights/AnalyticsFraudAuditSubtab";
import { AnalyticsReportsOverviewSubtab } from "./insights/AnalyticsReportsOverviewSubtab";

export type AnalyticsInsightsSubtab = "overview" | "forecast" | "fraud";

export interface AnalyticsInsightsPanelProps {
	readonly period: string;
	readonly showFinancialTab: boolean;
	readonly showFraudAuditTab?: boolean | undefined;
	readonly initialSubtab?: AnalyticsInsightsSubtab | undefined;
	readonly workspaceRole?: string | undefined;
	readonly isSoloDoctor: boolean;
	readonly clinicTimezone?: string | null | undefined;
}

export const AnalyticsInsightsPanel: React.FC<AnalyticsInsightsPanelProps> = ({
	period,
	showFinancialTab,
	showFraudAuditTab,
	initialSubtab,
	workspaceRole,
	isSoloDoctor,
	clinicTimezone,
}) => {
	const storeWorkspaceRole = useAppStore((s) => s.selectedWorkspaceRole);
	const effectiveRole = workspaceRole ?? storeWorkspaceRole;
	const canShowFraudTab = isSoloDoctor
		? false
		: showFraudAuditTab !== undefined
			? showFraudAuditTab
			: showFinancialTab && canAccessFraudAudit(effectiveRole, false);

	const resolveAllowedSubtab = useCallback(
		(requested: AnalyticsInsightsSubtab | undefined): AnalyticsInsightsSubtab => {
			if (requested === "fraud" && canShowFraudTab) return "fraud";
			if (requested === "forecast" && showFinancialTab) return "forecast";
			return "overview";
		},
		[canShowFraudTab, showFinancialTab],
	);

	const [subtab, setSubtab] = useState<AnalyticsInsightsSubtab>(() =>
		resolveAllowedSubtab(initialSubtab),
	);

	useEffect(() => {
		if (initialSubtab) {
			setSubtab(resolveAllowedSubtab(initialSubtab));
		}
	}, [initialSubtab, resolveAllowedSubtab]);

	useEffect(() => {
		if (!showFinancialTab && subtab === "forecast") {
			setSubtab("overview");
		} else if (!canShowFraudTab && subtab === "fraud") {
			setSubtab("overview");
		}
	}, [showFinancialTab, canShowFraudTab, subtab]);

	const subtabOptions: DenteSegmentedOption<AnalyticsInsightsSubtab>[] = [
		{
			value: "overview",
			label: "Отчёты",
			icon: <BarChart3 className="w-4 h-4" />,
			testId: "insights-subtab-overview",
		},
		...(showFinancialTab
			? [
					{
						value: "forecast" as const,
						label: "Прогноз и доход",
						icon: <TrendingUp className="w-4 h-4" />,
						testId: "insights-subtab-forecast",
					},
				]
			: []),
		...(canShowFraudTab
			? [
					{
						value: "fraud" as const,
						label: "Контроль",
						icon: <ShieldAlert className="w-4 h-4" />,
						testId: "insights-subtab-fraud",
					},
				]
			: []),
	];

	return (
		<div
			className="space-y-2.5 sm:space-y-4 max-w-full overflow-x-clip pb-20"
			data-testid="analytics-insights-panel"
		>
			{subtabOptions.length > 1 && (
				<div className="static flex items-center justify-between gap-1.5 sm:gap-2 max-w-full overflow-x-auto">
					<DenteSegmented
						ariaLabel="Подразделы аналитической сводки"
						size="sm"
						className="max-sm:w-full max-sm:[&_[role=tab]]:flex-1 max-sm:[&_[role=tab]]:px-2 max-sm:[&_[role=tab]]:text-xs max-sm:[&_[role=tab]_svg]:hidden"
						value={subtab}
						onChange={setSubtab}
						options={subtabOptions}
					/>
				</div>
			)}

			{subtab === "overview" && (
				<AnalyticsReportsOverviewSubtab
					period={period}
					showFinancialTab={showFinancialTab}
					isSoloDoctor={isSoloDoctor}
					clinicTimezone={clinicTimezone}
				/>
			)}

			{subtab === "forecast" && showFinancialTab && (
				<AnalyticsForecastLtvSubtab isSoloDoctor={isSoloDoctor} />
			)}

			{subtab === "fraud" && canShowFraudTab && (
				<AnalyticsFraudAuditSubtab clinicTimezone={clinicTimezone} />
			)}
		</div>
	);
};

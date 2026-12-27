/**
 * ManagementViewRouter — Аналитика, канбан обращений, лаборатория и воронка (Мандат 8b, <= 120 строк).
 */

import React, { Suspense } from "react";
import { lazyWithRetry } from "../../../lib/lazyWithRetry";
import { viewLabels } from "../../../workspaceShell";
import { AppLoadingState } from "../../../AppBootState";
import { WorkspaceRouteErrorBoundary } from "../../../workspaceRouteErrorBoundary";
import { useWorkspaceProfile } from "../../../hooks/useWorkspaceProfile";
import { hasCapability, resolveClinicMode } from "../../../lib/clinicCapabilities";
import { useAppStore } from "../../../store/appStore";
import { ClinicalErrorBoundary } from "../../common/ClinicalErrorBoundary";
import { DenteButton } from "../../ui";
import { getLocalizedViewLabel, useTranslation } from "../../../i18n";
import { BusinessOperationsViewRouter } from "./BusinessOperationsViewRouter";
import type { AppViewRouterProps } from "../types";

const AnalyticsDashboardView = lazyWithRetry(() =>
	import("../../../pages/analyticsDashboard/AnalyticsDashboardView").then((m) => ({ default: m.AnalyticsDashboardView })),
);
const LeadsKanbanView = lazyWithRetry(() =>
	import("../../leads/LeadsKanbanView").then((m) => ({ default: m.LeadsKanbanView })),
);
const LabOrdersPage = lazyWithRetry(() =>
	import("../../../pages/LabOrdersPage").then((m) => ({ default: m.LabOrdersPage })),
);
const TreatmentPipeline = lazyWithRetry(() =>
	import("../../../pages/coordinator/TreatmentPipeline").then((m) => ({ default: m.TreatmentPipeline })),
);

export function ManagementViewRouter(props: AppViewRouterProps) {
	const { t } = useTranslation("nav");
	const { currentView, dashboard } = props;
	const featureFlags = useWorkspaceProfile();
	const clinicMode = resolveClinicMode(dashboard?.clinicSettings?.profile?.mode);
	const allowMarketingAndLeads = hasCapability(clinicMode, "marketingSection") && featureFlags.hasLeadsKanban !== false;

	if (currentView === "analytics") {
		return (
			<WorkspaceRouteErrorBoundary view="analytics" label={getLocalizedViewLabel("analytics", t)} panelClassName="panel analytics-panel" panelId="analytics">
				<Suspense fallback={<AppLoadingState message={t("nav.loadingNamedSection", { section: getLocalizedViewLabel("analytics", t) })} />}>
					<AnalyticsDashboardView />
				</Suspense>
			</WorkspaceRouteErrorBoundary>
		);
	}

	if (currentView === "leads") {
		if (!allowMarketingAndLeads) {
			return (
				<div className="m-6 rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-6 shadow-xs flex flex-col items-start gap-3 max-w-lg" role="alert">
					<h2 className="text-base font-semibold text-[var(--ink)]">{t("nav.leadsDisabledTitle")}</h2>
					<p className="text-sm text-[var(--ink-muted)]">{t("nav.leadsDisabledBody")}</p>
					<DenteButton
						type="button"
						variant="primary"
						size="md"
						onClick={() => useAppStore.getState().setCurrentView("schedule")}
					>
						{t("nav.goToScheduleBtn")}
					</DenteButton>
				</div>
			);
		}
		return (
			<WorkspaceRouteErrorBoundary view="leads" label={getLocalizedViewLabel("leads", t) || viewLabels.leads} panelClassName="panel leads-panel" panelId="leads">
				<Suspense fallback={<AppLoadingState message={t("nav.loadingNamedSection", { section: getLocalizedViewLabel("leads", t) })} />}>
					<ClinicalErrorBoundary workspaceName={t("nav.workspaceLeadsKanban")} workspaceKey="leads">
						<LeadsKanbanView />
					</ClinicalErrorBoundary>
				</Suspense>
			</WorkspaceRouteErrorBoundary>
		);
	}

	if (currentView === "lab") {
		return (
			<WorkspaceRouteErrorBoundary view="lab" label={getLocalizedViewLabel("lab", t) || viewLabels.lab} panelClassName="panel lab-panel p-2 sm:p-3 overflow-hidden max-w-full" panelId="lab">
				<Suspense fallback={<AppLoadingState message={t("nav.loadingNamedSection", { section: getLocalizedViewLabel("lab", t) })} />}>
					<LabOrdersPage />
				</Suspense>
			</WorkspaceRouteErrorBoundary>
		);
	}

	if (currentView === "pipeline") {
		return (
			<WorkspaceRouteErrorBoundary view="pipeline" label={getLocalizedViewLabel("pipeline", t) || viewLabels.pipeline} panelClassName="panel pipeline-panel p-2 sm:p-4 overflow-hidden max-w-full" panelId="pipeline">
				<Suspense fallback={<AppLoadingState message={t("nav.loadingNamedSection", { section: getLocalizedViewLabel("pipeline", t) })} />}>
					<TreatmentPipeline />
				</Suspense>
			</WorkspaceRouteErrorBoundary>
		);
	}

	return <BusinessOperationsViewRouter {...props} />;
}

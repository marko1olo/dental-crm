/**
 * AdministrativeViewRouter — Маршрутизатор расписания, пациентов, кассы и документов (Мандат 8b, <= 120 строк).
 */

import React, { Suspense } from "react";
import { lazyWithRetry } from "../../../lib/lazyWithRetry";
import { ScheduleView } from "../../../ScheduleView";
import { PatientsView } from "../../../PatientsView";
import { viewLabels } from "../../../workspaceShell";
import { WorkspaceRouteErrorBoundary } from "../../../workspaceRouteErrorBoundary";
import { ClinicalErrorBoundary } from "../../common/ClinicalErrorBoundary";
import { getLocalizedViewLabel, useTranslation } from "../../../i18n";
import type { AppViewRouterProps } from "../types";

const DocumentsView = lazyWithRetry(() =>
	import("../../../DocumentsView").then((m) => ({ default: m.DocumentsView })),
);
const FinanceView = lazyWithRetry(() =>
	import("../../../views/financeView").then((m) => ({ default: m.FinanceView })),
);
const CommunicationsView = lazyWithRetry(() =>
	import("../../../CommunicationsView").then((m) => ({ default: m.CommunicationsView })),
);

function AdministrativeViewSkeleton({ title }: { readonly title: string }) {
	return (
		<div className="p-4 flex flex-col gap-3 w-full" aria-busy="true" aria-label={title}>
			<div className="h-10 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] animate-pulse" />
			<div className="h-64 rounded-2xl bg-[var(--paper-soft)] border border-[var(--line)] animate-pulse" />
		</div>
	);
}

export function AdministrativeViewRouter({ currentView }: AppViewRouterProps) {
	const { t } = useTranslation("nav");
	if (currentView === "schedule") {
		return (
			<WorkspaceRouteErrorBoundary view="schedule" label={getLocalizedViewLabel("schedule", t) || viewLabels.schedule} panelClassName="schedule-panel border-0 bg-transparent p-0 shadow-none" panelId="schedule">
				<ClinicalErrorBoundary workspaceName={t("nav.workspaceSchedule")} workspaceKey="schedule">
					<ScheduleView />
				</ClinicalErrorBoundary>
			</WorkspaceRouteErrorBoundary>
		);
	}

	if (currentView === "patients") {
		return (
			<WorkspaceRouteErrorBoundary view="patients" label={getLocalizedViewLabel("patients", t) || viewLabels.patients} panelClassName="patients-panel border-0 bg-transparent p-0 shadow-none" panelId="patients">
				<ClinicalErrorBoundary workspaceName={t("nav.workspacePatients")} workspaceKey="patients">
					<PatientsView />
				</ClinicalErrorBoundary>
			</WorkspaceRouteErrorBoundary>
		);
	}

	if (currentView === "documents") {
		return (
			<WorkspaceRouteErrorBoundary view="documents" label={getLocalizedViewLabel("documents", t) || viewLabels.documents} panelClassName="panel documents-panel" panelId="documents">
				<Suspense fallback={<AdministrativeViewSkeleton title={t("nav.workspaceDocuments")} />}>
					<DocumentsView />
				</Suspense>
			</WorkspaceRouteErrorBoundary>
		);
	}

	if (currentView === "finance") {
		return (
			<WorkspaceRouteErrorBoundary view="finance" label={getLocalizedViewLabel("finance", t) || viewLabels.finance} panelClassName="finance-panel border-0 bg-transparent p-0 shadow-none" panelId="finance">
				<Suspense fallback={<AdministrativeViewSkeleton title={t("nav.workspaceFinance")} />}>
					<FinanceView />
				</Suspense>
			</WorkspaceRouteErrorBoundary>
		);
	}

	if (currentView === "communications") {
		return (
			<WorkspaceRouteErrorBoundary view="communications" label={getLocalizedViewLabel("communications", t) || viewLabels.communications} panelClassName="communications-panel border-0 bg-transparent p-0 shadow-none" panelId="communications">
				<Suspense fallback={<AdministrativeViewSkeleton title={t("nav.workspaceCommunications")} />}>
					<CommunicationsView />
				</Suspense>
			</WorkspaceRouteErrorBoundary>
		);
	}

	return null;
}

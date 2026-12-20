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
	if (currentView === "schedule") {
		return (
			<WorkspaceRouteErrorBoundary view="schedule" label={viewLabels.schedule} panelClassName="schedule-panel border-0 bg-transparent p-0 shadow-none" panelId="schedule">
				<ClinicalErrorBoundary workspaceName="Расписание приёмов" workspaceKey="schedule">
					<ScheduleView />
				</ClinicalErrorBoundary>
			</WorkspaceRouteErrorBoundary>
		);
	}

	if (currentView === "patients") {
		return (
			<WorkspaceRouteErrorBoundary view="patients" label={viewLabels.patients} panelClassName="patients-panel border-0 bg-transparent p-0 shadow-none" panelId="patients">
				<ClinicalErrorBoundary workspaceName="Реестр пациентов" workspaceKey="patients">
					<PatientsView />
				</ClinicalErrorBoundary>
			</WorkspaceRouteErrorBoundary>
		);
	}

	if (currentView === "documents") {
		return (
			<WorkspaceRouteErrorBoundary view="documents" label={viewLabels.documents} panelClassName="panel documents-panel" panelId="documents">
				<Suspense fallback={<AdministrativeViewSkeleton title="Документы клиники" />}>
					<DocumentsView />
				</Suspense>
			</WorkspaceRouteErrorBoundary>
		);
	}

	if (currentView === "finance") {
		return (
			<WorkspaceRouteErrorBoundary view="finance" label={viewLabels.finance} panelClassName="finance-panel border-0 bg-transparent p-0 shadow-none" panelId="finance">
				<Suspense fallback={<AdministrativeViewSkeleton title="Касса и оплаты" />}>
					<FinanceView />
				</Suspense>
			</WorkspaceRouteErrorBoundary>
		);
	}

	if (currentView === "communications") {
		return (
			<WorkspaceRouteErrorBoundary view="communications" label={viewLabels.communications} panelClassName="communications-panel border-0 bg-transparent p-0 shadow-none" panelId="communications">
				<Suspense fallback={<AdministrativeViewSkeleton title="Обращения и звонки" />}>
					<CommunicationsView />
				</Suspense>
			</WorkspaceRouteErrorBoundary>
		);
	}

	return null;
}

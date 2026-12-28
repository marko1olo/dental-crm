/**
 * ClinicalViewRouter — Маршрутизатор клинических представлений (приём, смена, снимки) (Мандат 8b, <= 120 строк).
 */

import React, { Suspense } from "react";
import { lazyWithRetry } from "../../../lib/lazyWithRetry";
import { viewLabels } from "../../../workspaceShell";
import { WorkspaceRouteErrorBoundary } from "../../../workspaceRouteErrorBoundary";
import { ClinicalErrorBoundary } from "../../common/ClinicalErrorBoundary";
import { loadStoredTeethData } from "../../odontogram/odontogramStorage";
import type { AppViewRouterProps } from "../types";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { getLocalizedViewLabel, useTranslation } from "../../../i18n";
import { resolvePatientCockpitScope } from "../../../shiftViewModules/patientCockpitScope";

const VisitView = lazyWithRetry(() =>
	import("../../../VisitView").then((m) => ({ default: m.VisitView })),
);
const ShiftView = lazyWithRetry(() =>
	import("../../../ShiftView").then((m) => ({ default: m.ShiftView })),
);
const PatientCockpit = lazyWithRetry(() =>
	import("../../../ShiftView").then((m) => ({ default: m.PatientCockpit })),
);
const ImagingView = lazyWithRetry(() =>
	import("../../../ImagingView").then((m) => ({ default: m.ImagingView })),
);
const TreatmentPlanStudioModal = lazyWithRetry(() =>
	import("../../treatment-plans/TreatmentPlanStudioModal").then((m) => ({
		default: m.TreatmentPlanStudioModal,
	})),
);
const OrthodonticsStudioModal = lazyWithRetry(() =>
	import("../../orthodontics/OrthodonticsStudioModal").then((m) => ({
		default: m.OrthodonticsStudioModal,
	})),
);

function ClinicalViewSkeleton({ title }: { readonly title: string }) {
	const { t } = useTranslation("nav");
	return (
		<div
			className="p-4 sm:p-6 w-full flex items-center justify-center min-h-[240px]"
			aria-busy="true"
			aria-label={title}
			data-testid="clinical-view-skeleton"
		>
			<div className="flex items-center gap-3 px-4 py-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] max-w-sm w-full">
				<span
					className="w-4 h-4 rounded-full border-2 border-[var(--primary)] border-t-transparent animate-spin shrink-0"
					aria-hidden="true"
				/>
				<div className="min-w-0">
					<div className="text-sm font-medium text-[var(--ink)]">{title}</div>
					<div className="text-xs text-[var(--ink-muted)]">{t("nav.loadingSection")}</div>
				</div>
			</div>
		</div>
	);
}

export function ClinicalViewRouter({
	currentView,
	dashboard,
	activeVisitPatient,
	activePatient,
	activePatientInsight,
	activeCommunicationTasks,
	activeImagingStudies,
	activeUsableDocuments,
	patientId,
	perspective,
	appLogicValue,
}: AppViewRouterProps) {
	const { t } = useTranslation("nav");
	if (currentView === "shift") {
		const activeVisitStatus = String(dashboard?.activeVisit?.status ?? "").toLowerCase();
		const isActiveVisitOpen =
			Boolean(activeVisitStatus) && ["draft", "open", "in_progress"].includes(activeVisitStatus);
		const inChairTodayAppt = (dashboard?.appointments ?? []).find((app) =>
			["in_chair", "in_treatment", "in_progress"].includes(String(app.status ?? "").toLowerCase()),
		);
		const inChairPatient = inChairTodayAppt?.patientId
			? (dashboard?.patients ?? []).find((p) => p.id === inChairTodayAppt.patientId) ?? null
			: null;
		const cockpitPatient = (isActiveVisitOpen ? activeVisitPatient : null) || inChairPatient || activeVisitPatient || activePatient;
		const cockpitScope = resolvePatientCockpitScope({
			cockpitPatient,
			activePatient,
			activePatientInsight,
			dashboard,
			activeCommunicationTasks,
			activeImagingStudies,
			activeUsableDocuments,
		});
		return (
			<>
				<WorkspaceRouteErrorBoundary view="shift" label={getLocalizedViewLabel("shift", t) || viewLabels.shift} panelClassName="shift-panel border-0 bg-transparent p-0 shadow-none" panelId="shift">
					<Suspense fallback={<ClinicalViewSkeleton title={t("nav.workspaceShift")} />}>
						<ShiftView />
					</Suspense>
				</WorkspaceRouteErrorBoundary>
				<WorkspaceRouteErrorBoundary view="shift" label={t("nav.workspacePatientCard")} panelClassName="patient-cockpit" panelId="patient-cockpit">
					<Suspense fallback={<ClinicalViewSkeleton title={t("nav.workspacePatientCard")} />}>
						<PatientCockpit
							key={cockpitPatient?.id ?? "empty"}
							activePatient={cockpitPatient}
							activePatientInsight={cockpitScope.cockpitPatientInsight}
							dashboard={dashboard}
							activeCommunicationTasks={cockpitScope.cockpitCommunicationTasks}
							activeImagingStudies={cockpitScope.cockpitImagingStudies}
							activeUsableDocuments={cockpitScope.cockpitUsableDocuments}
						/>
					</Suspense>
				</WorkspaceRouteErrorBoundary>
			</>
		);
	}

	if (currentView === "imaging") {
		const extraProps = appLogicValue && typeof appLogicValue === "object" ? appLogicValue : {};
		return (
			<WorkspaceRouteErrorBoundary view="imaging" label={getLocalizedViewLabel("imaging", t) || viewLabels.imaging} panelClassName="panel imaging-panel" panelId="imaging">
				<Suspense fallback={<ClinicalViewSkeleton title={t("nav.workspaceImaging")} />}>
					<ImagingView
						{...extraProps}
						activePatient={activePatient}
						{...(activeImagingStudies ? { activeImagingStudies: [...activeImagingStudies] } : {})}
						currentView={currentView}
					/>
				</Suspense>
			</WorkspaceRouteErrorBoundary>
		);
	}

	if (currentView === "visit") {
		const normalizedRoutePatientId = patientId?.trim() || "";
		const targetPatientId = normalizedRoutePatientId || activeVisitPatient?.id || activePatient?.id;
		const targetPatientName =
			targetPatientId && activeVisitPatient?.id === targetPatientId
				? activeVisitPatient.fullName
				: targetPatientId && activePatient?.id === targetPatientId
					? activePatient.fullName
					: undefined;
		const matchedActiveVisitId =
			dashboard?.activeVisit?.id &&
			targetPatientId &&
			dashboard.activeVisit.patientId === targetPatientId
				? dashboard.activeVisit.id
				: undefined;
		const presentationPatientId = normalizedRoutePatientId || activePatient?.id || "";
		const presentationPatientName =
			presentationPatientId && activePatient?.id === presentationPatientId
				? (activePatient.fullName ?? "")
				: presentationPatientId && activeVisitPatient?.id === presentationPatientId
					? (activeVisitPatient.fullName ?? "")
					: "";
		const orthoProps = {
			isOpen: true as const,
			onClose: () => {
				if (typeof window !== "undefined") {
					const url = new URL(window.location.href);
					url.searchParams.delete("perspective");
					window.history.replaceState({}, "", url.pathname + url.search);
					emitClinicEvent("visit:perspective-changed", { perspective: "default" });
				}
			},
			...(targetPatientId ? { patientId: targetPatientId } : {}),
			...(targetPatientName ? { patientName: targetPatientName } : {}),
			...(matchedActiveVisitId ? { visitId: matchedActiveVisitId } : {}),
		};

		return (
			<WorkspaceRouteErrorBoundary view="visit" label={getLocalizedViewLabel("visit", t) || viewLabels.visit} panelClassName="visit-panel border-0 bg-transparent p-0 shadow-none" panelId="visit">
				{perspective === "orthodontic" ? (
					<Suspense fallback={<ClinicalViewSkeleton title={t("nav.workspaceOrthoCard")} />}>
						<OrthodonticsStudioModal key={`ortho:${targetPatientId || "empty"}`} {...orthoProps} />
					</Suspense>
				) : perspective === "presentation" ? (
					<Suspense fallback={<ClinicalViewSkeleton title={t("nav.workspaceTreatmentPlan")} />}>
						<TreatmentPlanStudioModal
							key={`tp:${presentationPatientId || "draft"}`}
							isOpen={true}
							onClose={() => {
								if (typeof window !== "undefined") {
									const url = new URL(window.location.href);
									url.searchParams.delete("perspective");
									window.history.replaceState({}, "", url.pathname + url.search);
									emitClinicEvent("visit:perspective-changed", { perspective: "default" });
								}
							}}
							patientId={presentationPatientId}
							patientName={presentationPatientName}
							teeth={(presentationPatientId && loadStoredTeethData(presentationPatientId)) || []}
						/>
					</Suspense>
				) : (
					<ClinicalErrorBoundary
						workspaceName={t("nav.workspaceVisit")}
						workspaceKey="visit"
						{...(dashboard?.activeVisit?.id ? { visitId: dashboard.activeVisit.id } : {})}
					>
						<Suspense fallback={<ClinicalViewSkeleton title={t("nav.workspaceVisit")} />}>
							<VisitView key={dashboard?.activeVisit?.id || targetPatientId || "visit-root"} />
						</Suspense>
					</ClinicalErrorBoundary>
				)}
			</WorkspaceRouteErrorBoundary>
		);
	}

	return null;
}

/**
 * ClinicalViewRouter — Маршрутизатор клинических представлений (приём, смена, снимки) (Мандат 8b, <= 120 строк).
 */

import React, { Suspense } from "react";
import { lazyWithRetry } from "../../../lib/lazyWithRetry";
import { VisitView } from "../../../VisitView";
import { ShiftView, PatientCockpit } from "../../../ShiftView";
import { viewLabels } from "../../../workspaceShell";
import { WorkspaceRouteErrorBoundary } from "../../../workspaceRouteErrorBoundary";
import { ClinicalErrorBoundary } from "../../common/ClinicalErrorBoundary";
import { loadStoredTeethData } from "../../odontogram/odontogramStorage";
import type { AppViewRouterProps } from "../types";
import { emitClinicEvent } from "../../../lib/clinicEventBus";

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
	return (
		<div className="p-4 flex flex-col gap-3 w-full" aria-busy="true" aria-label={title}>
			<div className="h-10 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] animate-pulse" />
			<div className="h-72 rounded-2xl bg-[var(--paper-soft)] border border-[var(--line)] animate-pulse" />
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
	if (currentView === "shift") {
		return (
			<>
				<WorkspaceRouteErrorBoundary view="shift" label={viewLabels.shift} panelClassName="shift-panel border-0 bg-transparent p-0 shadow-none" panelId="shift">
					<ShiftView />
				</WorkspaceRouteErrorBoundary>
				<WorkspaceRouteErrorBoundary view="shift" label="Карточка пациента" panelClassName="patient-cockpit" panelId="patient-cockpit">
					<PatientCockpit
						activePatient={activeVisitPatient || activePatient}
						activePatientInsight={activePatientInsight}
						dashboard={dashboard}
						activeCommunicationTasks={activeCommunicationTasks ?? []}
						activeImagingStudies={activeImagingStudies ?? []}
						activeUsableDocuments={activeUsableDocuments ?? []}
					/>
				</WorkspaceRouteErrorBoundary>
			</>
		);
	}

	if (currentView === "imaging") {
		const extraProps = appLogicValue && typeof appLogicValue === "object" ? appLogicValue : {};
		return (
			<WorkspaceRouteErrorBoundary view="imaging" label={viewLabels.imaging} panelClassName="panel imaging-panel" panelId="imaging">
				<Suspense fallback={<ClinicalViewSkeleton title="Снимки пациента" />}>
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
		const targetPatientId = patientId || activeVisitPatient?.id || activePatient?.id;
		const targetPatientName = activeVisitPatient?.fullName || activePatient?.fullName;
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
			...(dashboard?.activeVisit?.id ? { visitId: dashboard.activeVisit.id } : {}),
		};

		return (
			<WorkspaceRouteErrorBoundary view="visit" label={viewLabels.visit} panelClassName="visit-panel border-0 bg-transparent p-0 shadow-none" panelId="visit">
				{perspective === "orthodontic" ? (
					<Suspense fallback={<ClinicalViewSkeleton title="Ортодонтическая карта" />}>
						<OrthodonticsStudioModal key={`ortho:${targetPatientId || "empty"}`} {...orthoProps} />
					</Suspense>
				) : perspective === "presentation" ? (
					<Suspense fallback={<ClinicalViewSkeleton title="План лечения" />}>
						<TreatmentPlanStudioModal
							key={`tp:${patientId || "draft"}`}
							isOpen={true}
							onClose={() => {
								if (typeof window !== "undefined") {
									const url = new URL(window.location.href);
									url.searchParams.delete("perspective");
									window.history.replaceState({}, "", url.pathname + url.search);
									emitClinicEvent("visit:perspective-changed", { perspective: "default" });
								}
							}}
							patientId={patientId || "anonymous"}
							patientName={activePatient?.fullName || "Пациент"}
							teeth={(patientId && loadStoredTeethData(patientId)) || []}
						/>
					</Suspense>
				) : (
					<ClinicalErrorBoundary
						workspaceName="Приём пациента"
						workspaceKey="visit"
						{...(dashboard?.activeVisit?.id ? { visitId: dashboard.activeVisit.id } : {})}
					>
						<VisitView key={dashboard?.activeVisit?.id || targetPatientId || "visit-root"} />
					</ClinicalErrorBoundary>
				)}
			</WorkspaceRouteErrorBoundary>
		);
	}

	return null;
}

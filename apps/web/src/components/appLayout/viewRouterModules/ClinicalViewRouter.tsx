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
					<div className="text-xs text-[var(--ink-muted)]">Загружаем раздел…</div>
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
	if (currentView === "shift") {
		return (
			<>
				<WorkspaceRouteErrorBoundary view="shift" label={viewLabels.shift} panelClassName="shift-panel border-0 bg-transparent p-0 shadow-none" panelId="shift">
					<Suspense fallback={<ClinicalViewSkeleton title="Смена и поток пациентов" />}>
						<ShiftView />
					</Suspense>
				</WorkspaceRouteErrorBoundary>
				<WorkspaceRouteErrorBoundary view="shift" label="Карточка пациента" panelClassName="patient-cockpit" panelId="patient-cockpit">
					<Suspense fallback={<ClinicalViewSkeleton title="Карточка пациента" />}>
						<PatientCockpit
							activePatient={activeVisitPatient || activePatient}
							activePatientInsight={activePatientInsight}
							dashboard={dashboard}
							activeCommunicationTasks={activeCommunicationTasks ?? []}
							activeImagingStudies={activeImagingStudies ?? []}
							activeUsableDocuments={activeUsableDocuments ?? []}
						/>
					</Suspense>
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
						<Suspense fallback={<ClinicalViewSkeleton title="Приём пациента" />}>
							<VisitView key={dashboard?.activeVisit?.id || targetPatientId || "visit-root"} />
						</Suspense>
					</ClinicalErrorBoundary>
				)}
			</WorkspaceRouteErrorBoundary>
		);
	}

	return null;
}

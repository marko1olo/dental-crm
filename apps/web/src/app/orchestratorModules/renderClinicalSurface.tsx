import React from "react";
import { lazyWithRetry } from "../../lib/lazyWithRetry.js";
import { DenteButton, ResponsiveModalSurface } from "../../components/ui/index.js";
import { normalizePatientCardTab, normalizeRecordTab } from "../modalOrchestratorHelpers.js";
import type { OrthoStudioTabId } from "../../components/orthodontics/OrthodonticsTabsContent.js";
import type { ModalOrchestratorRenderContext } from "./orchestratorShared.js";

function normalizeOrthoStudioTab(tab: string | undefined): OrthoStudioTabId | undefined {
	if (!tab) return undefined;
	if (tab === "ipr_tad") return "brackets";
	if (tab === "stages_retention") return "aligners";
	if (
		tab === "brackets" ||
		tab === "aligners" ||
		tab === "remote_inbox" ||
		tab === "photo_trg" ||
		tab === "timelapse" ||
		tab === "biometrics" ||
		tab === "diary"
	) {
		return tab;
	}
	return undefined;
}

const PatientCardModal = lazyWithRetry(() =>
	import("../../components/patients/PatientCardModal.js").then((m) => ({
		default: m.PatientCardModal,
	})),
);
const MedicalRecordStudioModal = lazyWithRetry(() =>
	import("../../components/emr/MedicalRecordStudioModal.js").then((m) => ({
		default: m.MedicalRecordStudioModal,
	})),
);
const OdontogramModule = lazyWithRetry(() =>
	import("../../components/odontogram/OdontogramModule.js").then((m) => ({
		default: m.OdontogramModule,
	})),
);
const PerioStudioModal = lazyWithRetry(() =>
	import("../../components/perio/PerioStudioModal.js").then((m) => ({
		default: m.PerioStudioModal,
	})),
);
const EndodonticStudioModal = lazyWithRetry(() =>
	import("../../components/endo/EndodonticStudioModal.js").then((m) => ({
		default: m.EndodonticStudioModal,
	})),
);
const ChairsideSurgeryHubModal = lazyWithRetry(() =>
	import("../../components/surgery/ChairsideSurgeryHubModal.js").then((m) => ({
		default: m.ChairsideSurgeryHubModal,
	})),
);
const OrthopedicsChairsidePanel = lazyWithRetry(() =>
	import("../../components/orthopedics/OrthopedicsChairsidePanel.js").then((m) => ({
		default: m.OrthopedicsChairsidePanel,
	})),
);
const OrthodonticsStudioModal = lazyWithRetry(() =>
	import("../../components/orthodontics/OrthodonticsStudioModal.js").then((m) => ({
		default: m.OrthodonticsStudioModal,
	})),
);
const HygieneStudioModal = lazyWithRetry(() =>
	import("../../components/hygiene/HygieneStudioModal.js").then((m) => ({
		default: m.HygieneStudioModal,
	})),
);
const PediatricMixedDentitionModal = lazyWithRetry(() =>
	import("../../components/odontogram/PediatricMixedDentitionModal.js").then((m) => ({
		default: m.PediatricMixedDentitionModal,
	})),
);
const PediatricBraveryDiplomaModal = lazyWithRetry(() =>
	import("../../components/pediatric/PediatricBraveryDiplomaModal.js").then((m) => ({
		default: m.PediatricBraveryDiplomaModal,
	})),
);
const StandaloneClinicalBundlesHost = lazyWithRetry(() =>
	import("../../components/visit/StandaloneClinicalBundlesHost.js").then((m) => ({
		default: m.StandaloneClinicalBundlesHost,
	})),
);
const EmergencyRescueModal = lazyWithRetry(() =>
	import("../../components/emergency/EmergencyRescueModal.js").then((m) => ({
		default: m.EmergencyRescueModal,
	})),
);
const ClinicalTasksPanel = lazyWithRetry(() =>
	import("../../ClinicalTasksPanel.js").then((m) => ({
		default: m.ClinicalTasksPanel,
	})),
);
const ToothContextDrawer = lazyWithRetry(() =>
	import("../../components/diagnostics/ToothContextDrawer.js").then((m) => ({
		default: m.ToothContextDrawer,
	})),
);
const TreatmentPlanStudioModal = lazyWithRetry(() =>
	import("../../components/treatment-plans/TreatmentPlanStudioModal.js").then((m) => ({
		default: m.TreatmentPlanStudioModal,
	})),
);
const Dsd2StudioModal = lazyWithRetry(() =>
	import("../../components/dsd/Dsd2StudioModal.js").then((m) => ({
		default: m.Dsd2StudioModal,
	})),
);
const GnathoTmjStudioModal = lazyWithRetry(() =>
	import("../../components/gnathology/GnathoTmjStudioModal.js").then((m) => ({
		default: m.GnathoTmjStudioModal,
	})),
);

export function renderClinicalSurface(ctx: ModalOrchestratorRenderContext): React.ReactNode {
	const {
		effectiveSurface,
		remountKey,
		resolvedPatientId,
		resolvedPatient,
		resolvedPatientName,
		doctorName,
		clinicName,
		activeToothNumber,
		resolvedToothNum,
		reactiveToothData,
		backStackCount,
		bridgedStaffUserId,
		handleClose,
	} = ctx;

	switch (effectiveSurface.kind) {
		case "patient_card":
			return (
				<PatientCardModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					isOverlayHosted={true}
					patientId={resolvedPatientId ?? null}
					patient={resolvedPatient ?? null}
					mode={effectiveSurface.mode ?? "view"}
					initialTab={normalizePatientCardTab(effectiveSurface.initialTab)}
				/>
			);
		case "emr_record":
			return (
				<MedicalRecordStudioModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					onBack={backStackCount > 0 ? handleClose : undefined}
					backLabel={backStackCount > 0 ? "Назад" : undefined}
					patientId={resolvedPatientId}
					visitId={effectiveSurface.visitId}
					initialTab={normalizeRecordTab(effectiveSurface.initialTab)}
				/>
			);
		case "odontogram_fullscreen":
			return resolvedPatientId ? (
				<ResponsiveModalSurface
					key={remountKey}
					open={true}
					onClose={handleClose}
					title="Зубная формула"
					subtitle={resolvedPatientName}
					size="studio"
					opaqueBackdrop={true}
					mobilePresentation="fullscreen-sheet"
					testId="odontogram-fullscreen-studio"
					footer={
						<div className="flex items-center justify-end gap-2.5 w-full">
							<DenteButton
								type="button"
								variant="primary"
								size="md"
								onClick={handleClose}
								data-testid="odontogram-fullscreen-done-btn"
								className="max-md:w-full max-md:min-h-[44px]"
							>
								Готово
							</DenteButton>
						</div>
					}
				>
					<OdontogramModule
						patientId={resolvedPatientId}
						dentitionMode={effectiveSurface.dentitionMode}
						initialSelectedTooth={effectiveSurface.toothFdi}
					/>
				</ResponsiveModalSurface>
			) : null;
		case "perio":
			return (
				<PerioStudioModal
					key={remountKey}
					isOpen={true}
					isModal={true}
					onClose={handleClose}
					patientId={resolvedPatientId}
					patientName={resolvedPatientName}
				/>
			);
		case "endo": {
			const endoTooth = effectiveSurface.toothFdi ?? activeToothNumber ?? undefined;
			return (
				<EndodonticStudioModal
					key={`${remountKey}:${endoTooth ?? "unselected"}`}
					isOpen={true}
					onClose={handleClose}
					toothNumber={endoTooth}
					patientId={resolvedPatientId}
					patientName={resolvedPatientName}
					doctorName={doctorName}
					clinicName={clinicName}
				/>
			);
		}
		case "surgery": {
			const surgeryTooth = effectiveSurface.toothFdi ?? activeToothNumber ?? undefined;
			return (
				<ChairsideSurgeryHubModal
					key={`${remountKey}:${surgeryTooth ?? "unselected"}`}
					isOpen={true}
					onClose={handleClose}
					{...(resolvedPatientId ? { patientId: resolvedPatientId } : {})}
					{...(resolvedPatientName ? { patientName: resolvedPatientName } : {})}
					doctorName={doctorName}
					{...(surgeryTooth !== undefined ? { initialTooth: surgeryTooth } : {})}
					initialScenario={effectiveSurface.scenario ?? "implant"}
					initialTab={effectiveSurface.initialTab ?? "protocol"}
				/>
			);
		}
		case "orthopedics": {
			const orthoTooth = effectiveSurface.toothFdi ?? activeToothNumber ?? undefined;
			const orthoOrgId =
				ctx.dashboard?.clinicSettings?.profile?.organizationId ?? undefined;
			const orthoVisitId =
				ctx.dashboard?.activeVisit?.id ?? undefined;
			return (
				<ResponsiveModalSurface
					key={remountKey}
					open={true}
					onClose={handleClose}
					title="Ортопедия и зуботехническая лаборатория"
					mobileTitle="Ортопедия и лаборатория"
					subtitle={resolvedPatientName}
					size="xl"
					testId="orthopedics-studio-modal"
				>
					<OrthopedicsChairsidePanel
						organizationId={orthoOrgId}
						visitId={orthoVisitId}
						patientId={resolvedPatientId}
						patientName={resolvedPatientName}
						doctorName={doctorName}
						activeToothFdi={orthoTooth}
					/>
				</ResponsiveModalSurface>
			);
		}
		case "orthodontics":
			return (
				<OrthodonticsStudioModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					initialTab={normalizeOrthoStudioTab(effectiveSurface.initialTab)}
					patientId={resolvedPatientId}
					patientName={resolvedPatientName}
					doctorName={doctorName}
				/>
			);
		case "dsd":
			return (
				<Dsd2StudioModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					patientId={resolvedPatientId ?? ""}
					patientName={resolvedPatientName}
					visitId={effectiveSurface.visitId}
				/>
			);
		case "gnathology":
			return (
				<GnathoTmjStudioModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					patientId={resolvedPatientId ?? ""}
					patientName={resolvedPatientName}
					visitId={effectiveSurface.visitId}
					clinicMode={ctx.bridgedClinicMode}
					staffRole={ctx.bridgedStaffRole}
				/>
			);
		case "hygiene":
			return (
				<HygieneStudioModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					patientId={resolvedPatientId}
					visitId={effectiveSurface.visitId}
					patientName={resolvedPatientName}
					doctorName={doctorName}
					clinicName={clinicName}
				/>
			);
		case "pediatric":
			return effectiveSurface.mode === "diploma" ? (
				<PediatricBraveryDiplomaModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					patientId={resolvedPatientId}
					patientName={resolvedPatientName}
					doctorName={doctorName}
					clinicName={clinicName}
				/>
			) : (
				<PediatricMixedDentitionModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					patientId={resolvedPatientId}
					patientName={resolvedPatientName}
					doctorName={doctorName}
					clinicName={clinicName}
				/>
			);
		case "clinical_bundles":
			return (
				<div
					data-fullscreen-backdrop="true"
					className="fixed inset-0 z-[100] bg-[var(--paper)] text-[var(--ink)] overflow-y-auto"
				>
					<StandaloneClinicalBundlesHost onClose={handleClose} />
				</div>
			);
		case "emergency_rescue":
			return (
				<EmergencyRescueModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					initialPatientName={resolvedPatientName}
					clinicName={clinicName}
					clinicAddress={ctx.dashboard?.clinicSettings?.profile?.address ?? undefined}
					clinicPhone={ctx.dashboard?.clinicSettings?.profile?.phone ?? undefined}
					doctorFullName={doctorName}
				/>
			);
		case "clinical_tasks":
			return (
				<ResponsiveModalSurface
					key={remountKey}
					open={true}
					onClose={handleClose}
					title="Клинические задачи"
					size="xl"
					testId="clinical-tasks-modal"
				>
					<ClinicalTasksPanel
						patientId={effectiveSurface.patientId ?? resolvedPatientId ?? null}
						assignedDoctorId={bridgedStaffUserId}
					/>
				</ResponsiveModalSurface>
			);
		case "tooth_context":
			if (resolvedToothNum === null || reactiveToothData === null) {
				return (
					<ResponsiveModalSurface
						key={`${remountKey}:tooth-unselected`}
						open={true}
						onClose={handleClose}
						title="Карточка зуба"
						size="sm"
						testId="tooth-context-unselected-modal"
						footer={
							<div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5 w-full">
								<DenteButton variant="secondary" size="md" onClick={handleClose} className="w-full sm:w-auto">
									Отмена
								</DenteButton>
								<DenteButton
									variant="primary"
									size="md"
									onClick={() =>
										ctx.openSurface({
											kind: "odontogram_fullscreen",
											...(resolvedPatientId ? { patientId: resolvedPatientId } : {}),
										})
									}
									className="w-full sm:w-auto"
								>
									Открыть зубную формулу
								</DenteButton>
							</div>
						}
					>
						<p className="text-sm text-[var(--ink-muted)] m-0">
							Зуб ещё не выбран. Откройте зубную формулу и нажмите на нужный зуб, чтобы заполнить поверхности и каналы.
						</p>
					</ResponsiveModalSurface>
				);
			}
			return (
				<ToothContextDrawer
					key={`${remountKey}:${resolvedToothNum}`}
					isOpen={true}
					onClose={handleClose}
					toothNumber={resolvedToothNum}
					toothData={reactiveToothData}
				/>
			);
		case "treatment_plan_presenter":
			return (
				<TreatmentPlanStudioModal
					key={`${remountKey}:${effectiveSurface.planId ?? "tp"}`}
					isOpen={true}
					onClose={handleClose}
					patientId={effectiveSurface.patientId ?? resolvedPatientId ?? null}
					patientName={resolvedPatientName ?? null}
					planId={effectiveSurface.planId ?? null}
					doctorFullName={doctorName}
					clinicName={clinicName}
				/>
			);
		default:
			return null;
	}
}

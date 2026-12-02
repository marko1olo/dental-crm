/**
 * apps/web/src/app/ModalOrchestrator.tsx
 *
 * Единый глобальный оркестратор модальных окон и клинических студий (Wave F1-B).
 * Заменяет 5 старых модальных хостов (AppDirectModals, AppDirectSpecialtyModals,
 * AppModalsContainer, standalone/*, DirectShiftLauncher) + TopBarModalsHost + GlobalDoctorPayrollModal.
 *
 * Гарантирует:
 * - Ровно 1 точка монтирования в AppShell.tsx
 * - Max Modal Depth = 1 (не более 1 активного диалога в DOM)
 * - 100% lazyWithRetry (0 статических импортов тяжёлых студий)
 * - Keyed Remount и сброс черновиков при закрытии и при смене активного пациента
 * - Проброс AppLogicProvider + AuthProvider через appSessionBridgeStore для студий,
 *   требующих useAppLogicContext() (PatientCardModal, OdontogramModule, OnboardingWizardModal)
 */

import React, { Suspense, useCallback, useEffect, useMemo } from "react";
import { UserCheck, Users } from "lucide-react";
import { rublesToKopecks, type DentalSpecialty, type WorkspaceOverlayStudio } from "@dental/shared";
import { lazyWithRetry } from "../lib/lazyWithRetry.js";
import { isDemoShowcaseMode } from "../lib/demoMode.js";
import { pushModalBackHandler } from "../native/mobile/modalBackStack.js";
import { createOfflineFallbackDashboard, getCachedClinicDashboard } from "../lib/offlineStorage.js";
import { AppLogicProvider, useOptionalAppLogicContext } from "../contexts/AppLogicContext.js";
import { AuthProvider } from "../contexts/AuthContext.js";
import { useAppSessionBridgeStore } from "../store/appSessionBridgeStore.js";
import { useAppStore } from "../store/appStore.js";
import { usePatientStore } from "../store/patientStore.js";
import { useVisitStore } from "../store/visitStore.js";
import { useImagingStore } from "../store/imagingStore.js";
import { useDocumentBrandingStore } from "../store/documentBrandingStore.js";
import { useUiSurfaceStore, type PrimaryModalState } from "../store/uiSurfaceStore.js";
import {
	ORCHESTRATED_PRIMARY_MODAL_IDS,
	useModalOrchestratorStore,
	type DicomViewerModalPayload,
	type LabOrderModalPayload,
	type LoyaltyModalContext,
	type OrchestratedModalSurface,
} from "../store/modalOrchestratorStore.js";
import { DenteButton, ResponsiveModalSurface } from "../components/ui/index.js";
import { normalizeToothState } from "../components/treatment-plans/tierStages/toothStateHelpers.js";
import { normalizeConsentDocId } from "../components/consents/consentCatalogData.js";
import type { ToothData } from "../components/odontogram/ToothChart.js";
import type { DocumentTemplateKey } from "../components/documents/types.js";
import type { PatientCardTab } from "../components/patients/patientCardModalModules/patientCardModalTypes.js";
import type { RecordTabType } from "../components/emr/types/recordDataTypes.js";
import type { ClinicalGuideTab } from "../components/help/index.js";
import type { DentalLabStudioModalProps } from "../components/lab/DentalLabStudioModal.js";
import type { PayrollServiceOrder } from "../components/payroll/payrollCatalogData.js";
import type { OnboardingWizardModalProps } from "../components/onboarding/wizard/types.js";
import type { ImagingStudy } from "../components/imaging/types.js";
import type { EgiszHubActiveDocType, EgiszHubModalTab } from "../components/egisz/EgiszRemdHubModal.js";

const PatientCardModal = lazyWithRetry(() =>
	import("../components/patients/PatientCardModal.js").then((m) => ({ default: m.PatientCardModal })),
);
const CashRegisterStudioModal = lazyWithRetry(() =>
	import("../components/cashbox/CashRegisterStudioModal.js").then((m) => ({ default: m.CashRegisterStudioModal })),
);
const QuickBookingDrawer = lazyWithRetry(() =>
	import("../components/schedule/QuickBookingDrawer.js").then((m) => ({ default: m.QuickBookingDrawer })),
);
const MedicalRecordStudioModal = lazyWithRetry(() =>
	import("../components/emr/MedicalRecordStudioModal.js").then((m) => ({ default: m.MedicalRecordStudioModal })),
);
const OdontogramModule = lazyWithRetry(() =>
	import("../components/odontogram/OdontogramModule.js").then((m) => ({ default: m.OdontogramModule })),
);
const PerioStudioModal = lazyWithRetry(() =>
	import("../components/perio/PerioStudioModal.js").then((m) => ({ default: m.PerioStudioModal })),
);
const EndodonticStudioModal = lazyWithRetry(() =>
	import("../components/endo/EndodonticStudioModal.js").then((m) => ({ default: m.EndodonticStudioModal })),
);
const ChairsideSurgeryHubModal = lazyWithRetry(() =>
	import("../components/surgery/ChairsideSurgeryHubModal.js").then((m) => ({ default: m.ChairsideSurgeryHubModal })),
);
const OrthopedicsChairsidePanel = lazyWithRetry(() =>
	import("../components/orthopedics/OrthopedicsChairsidePanel.js").then((m) => ({ default: m.OrthopedicsChairsidePanel })),
);
const OrthodonticsStudioModal = lazyWithRetry(() =>
	import("../components/orthodontics/OrthodonticsStudioModal.js").then((m) => ({ default: m.OrthodonticsStudioModal })),
);
const HygieneStudioModal = lazyWithRetry(() =>
	import("../components/hygiene/HygieneStudioModal.js").then((m) => ({ default: m.HygieneStudioModal })),
);
const PediatricMixedDentitionModal = lazyWithRetry(() =>
	import("../components/odontogram/PediatricMixedDentitionModal.js").then((m) => ({ default: m.PediatricMixedDentitionModal })),
);
const PediatricBraveryDiplomaModal = lazyWithRetry(() =>
	import("../components/pediatric/PediatricBraveryDiplomaModal.js").then((m) => ({ default: m.PediatricBraveryDiplomaModal })),
);
const ClinicalPhotoProtocolModal = lazyWithRetry(() =>
	import("../components/photography/ClinicalPhotoProtocolModal.js").then((m) => ({ default: m.ClinicalPhotoProtocolModal })),
);
const ChairsidePhotoQrBridgeModal = lazyWithRetry(() =>
	import("../components/photography/ChairsidePhotoQrBridgeModal.js").then((m) => ({ default: m.ChairsidePhotoQrBridgeModal })),
);
const DsdAestheticStudioModal = lazyWithRetry(() =>
	import("../components/photography/dsd/DsdAestheticStudioModal.js").then((m) => ({ default: m.DsdAestheticStudioModal })),
);
const DirectRvgCaptureModal = lazyWithRetry(() =>
	import("../components/radiology/DirectRvgCaptureModal.js").then((m) => ({ default: m.DirectRvgCaptureModal })),
);
const CashShiftClosingModal = lazyWithRetry(() =>
	import("../components/shift/CashShiftClosingModal.js").then((m) => ({ default: m.CashShiftClosingModal })),
);
const ShiftStudioModal = lazyWithRetry(() =>
	import("../components/shift/ShiftStudioModal.js").then((m) => ({ default: m.ShiftStudioModal })),
);
const DoctorMobileShiftModal = lazyWithRetry(() =>
	import("../components/doctor-portal/DoctorMobileShiftModal.js").then((m) => ({ default: m.DoctorMobileShiftModal })),
);
const CopilotStudioModal = lazyWithRetry(() =>
	import("../components/copilot/CopilotStudioModal.js").then((m) => ({ default: m.CopilotStudioModal })),
);
const PrescriptionStudioModal = lazyWithRetry(() =>
	import("../components/prescriptions/PrescriptionStudioModal.js").then((m) => ({ default: m.PrescriptionStudioModal })),
);
const PatientRecallsHubModal = lazyWithRetry(() =>
	import("../components/recalls/PatientRecallsHubModal.js").then((m) => ({ default: m.PatientRecallsHubModal })),
);
const WarrantyPassportModal = lazyWithRetry(() =>
	import("../components/warranty/WarrantyPassportModal.js").then((m) => ({ default: m.WarrantyPassportModal })),
);
const DocumentsStudioModal = lazyWithRetry(() =>
	import("../components/documents/DocumentsStudioModal.js").then((m) => ({ default: m.DocumentsStudioModal })),
);
const UkepDocumentSigningModal = lazyWithRetry(() =>
	import("../components/documents/ukep/UkepDocumentSigningModal.js").then((m) => ({ default: m.UkepDocumentSigningModal })),
);
const DmsStudioModal = lazyWithRetry(() =>
	import("../components/insurance/DmsStudioModal.js").then((m) => ({ default: m.DmsStudioModal })),
);
const LoyaltyStudioModal = lazyWithRetry(() =>
	import("../components/loyalty/LoyaltyStudioModal.js").then((m) => ({ default: m.LoyaltyStudioModal })),
);
const SterilizationBatchCycleModal = lazyWithRetry(() =>
	import("../components/sanpin/SterilizationBatchCycleModal.js").then((m) => ({ default: m.SterilizationBatchCycleModal })),
);
const TelephonyStudioModal = lazyWithRetry(() =>
	import("../components/telephony/TelephonyStudioModal.js").then((m) => ({ default: m.TelephonyStudioModal })),
);
const KnowledgeBaseHubModal = lazyWithRetry(() =>
	import("../components/knowledge/KnowledgeBaseHubModal.js").then((m) => ({ default: m.KnowledgeBaseHubModal })),
);
const WaitlistMatchesBlock = lazyWithRetry(() =>
	import("../components/schedule/waitlist/WaitlistMatchesBlock.js").then((m) => ({ default: m.WaitlistMatchesBlock })),
);
const TomorrowRemindersModal = lazyWithRetry(() =>
	import("../components/schedule/TomorrowRemindersModal.js").then((m) => ({ default: m.TomorrowRemindersModal })),
);
const StandaloneClinicalBundlesHost = lazyWithRetry(() =>
	import("../components/visit/StandaloneClinicalBundlesHost.js").then((m) => ({ default: m.StandaloneClinicalBundlesHost })),
);
const DoctorPayrollStudioModal = lazyWithRetry(() =>
	import("../components/payroll/DoctorPayrollStudioModal.js").then((m) => ({ default: m.DoctorPayrollStudioModal })),
);
const PublicBookingWidget = lazyWithRetry(() =>
	import("../components/booking/PublicBookingWidget.js").then((m) => ({ default: m.PublicBookingWidget })),
);
const DemoCaseViewerModal = lazyWithRetry(() =>
	import("../components/demo/DemoCaseViewerModal").then((m) => ({ default: m.DemoCaseViewerModal })),
);
const DentalLabStudioModal = lazyWithRetry(() =>
	import("../components/lab/DentalLabStudioModal.js").then((m) => ({ default: m.DentalLabStudioModal })),
);
const DicomViewerModal = lazyWithRetry(() =>
	import("../components/imaging/DicomViewerModal.js").then((m) => ({ default: m.DicomViewerModal })),
);
const RadiologyConsultationSplit = lazyWithRetry(() =>
	import("../components/radiology/RadiologyConsultationSplit.js").then((m) => ({ default: m.RadiologyConsultationSplit })),
);
const ImagingExportModal = lazyWithRetry(() =>
	import("../components/imaging/ImagingExportModal.js").then((m) => ({ default: m.ImagingExportModal })),
);
const CbctMprImplantStudioModal = lazyWithRetry(() =>
	import("../components/radiology/CbctMprImplantStudioModal.js").then((m) => ({ default: m.CbctMprImplantStudioModal })),
);
const EgiszRemdHubModal = lazyWithRetry(() =>
	import("../components/egisz/EgiszRemdHubModal.js").then((m) => ({ default: m.EgiszRemdHubModal })),
);
const EgiszCertificatesHubModal = lazyWithRetry(() =>
	import("../components/egisz/EgiszCertificatesHubModal.js").then((m) => ({ default: m.EgiszCertificatesHubModal })),
);
const RapidLaunchWizard = lazyWithRetry(() =>
	import("../components/onboarding/RapidLaunchWizard.js").then((m) => ({ default: m.RapidLaunchWizard })),
);
const OnboardingWizardModal = lazyWithRetry(() =>
	import("../components/onboarding/OnboardingWizardModal.js").then((m) => ({ default: m.OnboardingWizardModal })),
);
const EmergencyRescueModal = lazyWithRetry(() =>
	import("../components/emergency/EmergencyRescueModal.js").then((m) => ({ default: m.EmergencyRescueModal })),
);
const ClinicalTasksPanel = lazyWithRetry(() =>
	import("../ClinicalTasksPanel.js").then((m) => ({ default: m.ClinicalTasksPanel })),
);
const ToothContextDrawer = lazyWithRetry(() =>
	import("../components/diagnostics/ToothContextDrawer.js").then((m) => ({ default: m.ToothContextDrawer })),
);
const CtSelectorModal = lazyWithRetry(() =>
	import("../components/radiology/CtSelectorModal.js").then((m) => ({ default: m.CtSelectorModal })),
);
const DoctorWalletOverlayModal = lazyWithRetry(() =>
	import("../components/finance/doctorPayoutWallet/DoctorWalletOverlayModal").then((m) => ({
		default: m.DoctorWalletOverlayModal,
	})),
);
const TreatmentPlanStudioModal = lazyWithRetry(() =>
	import("../components/treatment-plans/TreatmentPlanStudioModal.js").then((m) => ({
		default: m.TreatmentPlanStudioModal,
	})),
);

const PATIENT_BOUND_STUDIOS = new Set<OrchestratedModalSurface["kind"]>([
	"emr_record",
	"odontogram_fullscreen",
	"perio",
	"endo",
	"surgery",
	"orthopedics",
	"orthodontics",
	"hygiene",
	"warranty",
	"prescriptions",
	"loyalty",
]);

function readPayloadString(payload: unknown, key: string): string | undefined {
	if (!payload || typeof payload !== "object" || !(key in payload)) return undefined;
	const value = (payload as { readonly [k: string]: unknown })[key];
	return typeof value === "string" ? value : undefined;
}

function mapPrimaryModalToSurface(primaryModal: PrimaryModalState | null): OrchestratedModalSurface | null {
	if (!primaryModal || !ORCHESTRATED_PRIMARY_MODAL_IDS.has(primaryModal.id)) {
		return null;
	}
	const payload =
		primaryModal.payload && typeof primaryModal.payload === "object"
			? primaryModal.payload
			: undefined;

	switch (primaryModal.id) {
		case "loyalty":
			return {
				kind: "loyalty",
				patientId: readPayloadString(payload, "patientId"),
			};
		case "emergency_rescue":
			return { kind: "emergency_rescue" };
		case "doctor_payroll":
		case "payroll":
			return { kind: "doctor_payroll" };
		case "lab_order":
		case "dental_lab":
		case "lab":
		case "lab_hub":
			return {
				kind: "lab_order",
				payload: payload as LabOrderModalPayload | undefined,
			};
		case "dicom_viewer":
			return {
				kind: "dicom_viewer",
				payload: payload as DicomViewerModalPayload | undefined,
			};
		case "cbct_implant_studio":
			return {
				kind: "cbct_direct",
				patientId: readPayloadString(payload, "patientId"),
				studyId: readPayloadString(payload, "studyId"),
			};
		case "medical_record":
			return {
				kind: "emr_record",
				patientId: readPayloadString(payload, "patientId"),
			};
		default:
			return null;
	}
}

function normalizePayrollCategory(value: string | undefined): PayrollServiceOrder["category"] {
	switch (value) {
		case "therapy":
		case "endo":
			return "therapy";
		case "hygiene":
			return "hygiene";
		case "surgery":
		case "implant":
			return "surgery";
		case "ortho":
		case "orthopedics":
			return "orthopedics";
		case "orthodontics":
			return "orthodontics";
		default:
			return "therapy";
	}
}

function normalizeEgiszDocType(value: string | undefined): EgiszHubActiveDocType {
	return value === "fns_tax" ? "fns_tax" : "cda_semd";
}

function normalizeEgiszModalTab(value: string | undefined): EgiszHubModalTab {
	switch (value) {
		case "clinical":
		case "tax_deduction":
		case "preflight":
		case "signature":
		case "xml_preview":
		case "journal":
		case "xml":
		case "signing":
			return value;
		default:
			return "signature";
	}
}

function hasOnboardingWizardProps(
	logic: unknown,
): logic is OnboardingWizardModalProps {
	if (!logic || typeof logic !== "object") return false;
	const candidate = logic as {
		currentOnboardingIndex?: unknown;
		onboardingSteps?: unknown;
	};
	return (
		typeof candidate.currentOnboardingIndex === "number" &&
		Array.isArray(candidate.onboardingSteps)
	);
}

const OverlayLoadingFallback: React.FC = () => (
	<div
		className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40"
		role="status"
		aria-live="polite"
	>
		<div className="px-5 py-3 rounded-xl bg-[var(--paper)] border border-[var(--line)] text-sm text-[var(--ink)] shadow-lg">
			Открытие модуля…
		</div>
	</div>
);

interface HonestPatientPickerProps {
	readonly onClose: () => void;
	readonly onSelectPatient: (patientId: string) => void;
}

export const HonestStudioPatientPicker: React.FC<HonestPatientPickerProps> = ({
	onClose,
	onSelectPatient,
}) => {
	const patients = useAppStore((s) => s.dashboard?.patients ?? []);
	return (
		<ResponsiveModalSurface
			open={true}
			onClose={onClose}
			title="Выберите пациента"
			size="sm"
			cancelLabel="Отмена"
			primaryAction={{
				label: "Открыть пациентов",
				onClick: () => {
					onClose();
					if (typeof window !== "undefined") {
						window.location.hash = "#patients";
					}
				},
			}}
			testId="orchestrator-patient-picker"
		>
			{patients.length === 0 ? (
				<div className="py-6 flex flex-col items-center text-center gap-2.5">
					<Users className="w-10 h-10 text-[var(--ink-muted)]" />
					<p className="text-sm text-[var(--ink-muted)] m-0">
						Выберите пациента в картотеке или расписании для работы с клинической студией.
					</p>
				</div>
			) : (
				<div className="space-y-2 max-h-64 overflow-y-auto">
					{patients.slice(0, 8).map((p) => (
						<DenteButton
							key={p.id}
							variant="secondary"
							fullWidth
							onClick={() => onSelectPatient(p.id)}
							className="justify-between text-left"
							rightIcon={<UserCheck className="w-4 h-4 shrink-0 text-[var(--primary)]" />}
						>
							<span className="truncate">{p.fullName}</span>
						</DenteButton>
					))}
				</div>
			)}
		</ResponsiveModalSurface>
	);
};

export const ModalOrchestrator: React.FC = () => {
	const active = useModalOrchestratorStore((s) => s.active);
	const backStackCount = useModalOrchestratorStore((s) => s.backStack.length);
	const draftResetNonce = useModalOrchestratorStore((s) => s.draftResetNonce);
	const openSurface = useModalOrchestratorStore((s) => s.open);
	const closeSurface = useModalOrchestratorStore((s) => s.close);
	const syncFromLocation = useModalOrchestratorStore((s) => s.syncFromLocation);
	const onPatientChanged = useModalOrchestratorStore((s) => s.onPatientChanged);

	const primaryModal = useUiSurfaceStore((s) => s.primaryModal);
	const bridgedSession = useAppSessionBridgeStore((s) => s.session);
	const optionalAppLogic = useOptionalAppLogicContext();

	const selectedPatientId = usePatientStore((s) => s.selectedPatientId);
	const patientCoreFullName = usePatientStore((s) => s.patientCoreDraft.fullName);
	const dashboard = useAppStore((s) => s.dashboard);
	const appActivePatientId = useAppStore((s) => s.activePatientId);
	const activeDoctorName = useAppStore((s) => s.activeDoctorName);
	const activeToothNumber = useVisitStore((s) => s.activeToothNumber);
	const visitToothRecord = useVisitStore((s) =>
		activeToothNumber ? s.visitToothRecordsByCode[String(activeToothNumber)] : undefined,
	);
	const selectedImagingStudyId = useImagingStore((s) => s.selectedImagingStudyId);
	const brandingClinicName = useDocumentBrandingStore((s) => s.clinicName);

	const effectiveSurface = useMemo(
		() => active ?? mapPrimaryModalToSurface(primaryModal),
		[active, primaryModal],
	);

	const handleClose = useCallback(() => {
		if (active) {
			closeSurface();
			return;
		}
		if (primaryModal && ORCHESTRATED_PRIMARY_MODAL_IDS.has(primaryModal.id)) {
			useUiSurfaceStore.getState().closePrimaryModal(primaryModal.id);
		}
	}, [active, closeSurface, primaryModal]);

	useEffect(() => {
		syncFromLocation();
		window.addEventListener("hashchange", syncFromLocation);
		window.addEventListener("popstate", syncFromLocation);
		return () => {
			window.removeEventListener("hashchange", syncFromLocation);
			window.removeEventListener("popstate", syncFromLocation);
		};
	}, [syncFromLocation]);

	useEffect(() => {
		if (!effectiveSurface) return undefined;
		return pushModalBackHandler(
			"global-modal-orchestrator",
			() => {
				handleClose();
				return true;
			},
			25,
		);
	}, [effectiveSurface, handleClose]);

	const surfacePatientId =
		effectiveSurface && "patientId" in effectiveSurface && typeof effectiveSurface.patientId === "string"
			? effectiveSurface.patientId
			: undefined;

	const resolvedPatientId =
		surfacePatientId ||
		selectedPatientId ||
		appActivePatientId ||
		dashboard?.activeVisit?.patientId ||
		undefined;

	useEffect(() => {
		onPatientChanged(resolvedPatientId ?? null);
	}, [onPatientChanged, resolvedPatientId]);

	const resolvedPatient = useMemo(() => {
		if (!resolvedPatientId) return undefined;
		return dashboard?.patients?.find((p) => p.id === resolvedPatientId);
	}, [dashboard?.patients, resolvedPatientId]);

	const resolvedPatientName =
		(effectiveSurface && "patientName" in effectiveSurface && typeof effectiveSurface.patientName === "string"
			? effectiveSurface.patientName
			: undefined) ||
		resolvedPatient?.fullName ||
		patientCoreFullName?.trim() ||
		undefined;

	const doctorName =
		bridgedSession?.sessionAuth?.activeStaffUser?.fullName ||
		activeDoctorName?.trim() ||
		"Лечащий врач";
	const clinicName =
		dashboard?.clinicSettings?.profile?.clinicName ||
		brandingClinicName ||
		"Клиника ДЕНТЕ";
	const allStudies = dashboard?.imagingStudies ?? [];

	const exportStudy: ImagingStudy | undefined = useMemo(() => {
		if (selectedImagingStudyId) {
			const found = allStudies.find((st) => String(st.id) === String(selectedImagingStudyId));
			if (found) {
				return {
					...found,
					kind: found.kind,
					title: found.title || "Снимок",
					capturedAt: found.capturedAt || new Date().toISOString(),
				};
			}
		}
		if (resolvedPatientId) {
			const patientStudies = allStudies.filter((st) => String(st.patientId) === String(resolvedPatientId));
			const matched =
				(activeToothNumber
					? patientStudies.find((st) => String(st.toothCode) === String(activeToothNumber))
					: undefined) ?? patientStudies[0];
			if (matched) {
				return {
					...matched,
					kind: matched.kind,
					title: matched.title || "Снимок",
					capturedAt: matched.capturedAt || new Date().toISOString(),
				};
			}
			return {
				id: `study-patient-${resolvedPatientId}`,
				patientId: resolvedPatientId,
				title: activeToothNumber
					? `Прицельный снимок визиографа (зуб ${activeToothNumber})`
					: "Прицельный снимок визиографа",
				toothCode: activeToothNumber ? String(activeToothNumber) : undefined,
				capturedAt: new Date().toISOString(),
				date: new Date().toISOString(),
				kind: "rvg",
			};
		}
		return undefined;
	}, [activeToothNumber, allStudies, resolvedPatientId, selectedImagingStudyId]);

	if (!effectiveSurface) return null;

	const requiresPatient =
		PATIENT_BOUND_STUDIOS.has(effectiveSurface.kind) ||
		(effectiveSurface.kind === "patient_card" && effectiveSurface.mode !== "create");

	if (requiresPatient && !resolvedPatientId && !isDemoShowcaseMode()) {
		return (
			<HonestStudioPatientPicker
				onClose={handleClose}
				onSelectPatient={(patientId) => {
					usePatientStore.getState().setSelectedPatientId(patientId);
					useAppStore.getState().setActivePatientId(patientId);
					openSurface({ ...effectiveSurface, patientId } as OrchestratedModalSurface, {
						patientId,
					});
				}}
			/>
		);
	}

	const remountKey = `${effectiveSurface.kind}:${resolvedPatientId ?? "none"}:${draftResetNonce}`;
	const loyaltyPayload =
		primaryModal?.id === "loyalty" && primaryModal.payload && typeof primaryModal.payload === "object"
			? (primaryModal.payload as LoyaltyModalContext)
			: null;
	const resolvedToothNum =
		(effectiveSurface.kind === "tooth_context" ? effectiveSurface.toothNumber : undefined) ??
		activeToothNumber ??
		11;
	const reactiveToothData: ToothData = visitToothRecord
		? {
				toothNumber: resolvedToothNum,
				state: normalizeToothState(visitToothRecord.state),
				surfaces: visitToothRecord.surfaces ?? [],
		  }
		: { toothNumber: resolvedToothNum, state: "Healthy", surfaces: [] };

	const effectiveAppLogic = optionalAppLogic ?? bridgedSession?.appLogic ?? null;

	const modalBody = (
		<Suspense fallback={<OverlayLoadingFallback />}>
			{effectiveSurface.kind === "patient_card" && (
				<PatientCardModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					isOverlayHosted={true}
					patientId={resolvedPatientId ?? null}
					patient={resolvedPatient ?? null}
					mode={effectiveSurface.mode ?? "view"}
					initialTab={(effectiveSurface.initialTab as PatientCardTab | undefined) ?? "general"}
				/>
			)}
			{effectiveSurface.kind === "cashbox" && (
				<CashRegisterStudioModal
					key={`${remountKey}:${effectiveSurface.invoiceId ?? "noinv"}`}
					isOpen={true}
					onClose={handleClose}
					mode={effectiveSurface.mode ?? "studio"}
					initialTab={effectiveSurface.mode === "shift" ? "drawer" : "checkout"}
					totalDueKopecks={effectiveSurface.amountKopecks}
					patientId={resolvedPatientId}
					patientName={resolvedPatientName}
					invoiceId={effectiveSurface.invoiceId}
					doctorFullName={effectiveSurface.doctorName ?? doctorName}
					serviceTitle={effectiveSurface.serviceTitle}
					onSuccess={handleClose}
				/>
			)}
			{effectiveSurface.kind === "quick_booking" && (
				<QuickBookingDrawer
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					initialSlot={{
						startsAt: effectiveSurface.slotIso ?? new Date().toISOString(),
						durationMinutes: 30,
						...(effectiveSurface.chairId ? { chairId: effectiveSurface.chairId } : {}),
						...(effectiveSurface.doctorId ? { doctorUserId: effectiveSurface.doctorId } : {}),
						...(resolvedPatientId ? { patientId: resolvedPatientId } : {}),
						...(resolvedPatientName ? { patientName: resolvedPatientName } : {}),
						...(effectiveSurface.emergency ? { isCitoEmergency: true } : {}),
					}}
				/>
			)}
			{effectiveSurface.kind === "emr_record" && (
				<MedicalRecordStudioModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					onBack={backStackCount > 0 ? handleClose : undefined}
					backLabel={backStackCount > 0 ? "Назад" : undefined}
					patientId={resolvedPatientId}
					visitId={effectiveSurface.visitId}
					initialTab={(effectiveSurface.initialTab as RecordTabType | undefined) ?? "overview"}
				/>
			)}
			{effectiveSurface.kind === "odontogram_fullscreen" && resolvedPatientId && (
				<ResponsiveModalSurface
					key={remountKey}
					open={true}
					onClose={handleClose}
					title={`Зубная формула${resolvedPatientName ? ` · ${resolvedPatientName}` : ""}`}
					size="studio"
					mobilePresentation="fullscreen-sheet"
					testId="odontogram-fullscreen-studio"
				>
					<OdontogramModule
						patientId={resolvedPatientId}
						dentitionMode={effectiveSurface.dentitionMode}
					/>
				</ResponsiveModalSurface>
			)}
			{effectiveSurface.kind === "perio" && (
				<PerioStudioModal
					key={remountKey}
					isOpen={true}
					isModal={true}
					onClose={handleClose}
					patientId={resolvedPatientId}
					patientName={resolvedPatientName ?? "Пациент приёма"}
				/>
			)}
			{effectiveSurface.kind === "endo" && (
				<EndodonticStudioModal
					key={`${remountKey}:${effectiveSurface.toothFdi ?? activeToothNumber ?? 16}`}
					isOpen={true}
					onClose={handleClose}
					toothNumber={effectiveSurface.toothFdi ?? activeToothNumber ?? 16}
					patientId={resolvedPatientId}
					patientName={resolvedPatientName}
					doctorName={doctorName}
					clinicName={clinicName}
				/>
			)}
			{effectiveSurface.kind === "surgery" && (
				<ChairsideSurgeryHubModal
					key={`${remountKey}:${effectiveSurface.toothFdi ?? activeToothNumber ?? 46}`}
					isOpen={true}
					onClose={handleClose}
					{...(resolvedPatientId ? { patientId: resolvedPatientId } : {})}
					{...(resolvedPatientName ? { patientName: resolvedPatientName } : {})}
					doctorName={doctorName}
					initialTooth={effectiveSurface.toothFdi ?? activeToothNumber ?? 46}
					initialScenario={effectiveSurface.scenario ?? "implant"}
					initialTab={effectiveSurface.initialTab ?? "protocol"}
				/>
			)}
			{effectiveSurface.kind === "orthopedics" && (
				<ResponsiveModalSurface
					key={remountKey}
					open={true}
					onClose={handleClose}
					title="Ортопедия и зуботехническая лаборатория"
					size="xl"
					testId="orthopedics-studio-modal"
				>
					<OrthopedicsChairsidePanel
						patientId={resolvedPatientId}
						patientName={resolvedPatientName}
						doctorName={doctorName}
						activeToothFdi={effectiveSurface.toothFdi ?? activeToothNumber ?? 16}
					/>
				</ResponsiveModalSurface>
			)}
			{effectiveSurface.kind === "orthodontics" && (
				<OrthodonticsStudioModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					patientId={resolvedPatientId}
					patientName={resolvedPatientName}
					doctorName={doctorName}
				/>
			)}
			{effectiveSurface.kind === "hygiene" && (
				<HygieneStudioModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					patientId={resolvedPatientId}
					visitId={effectiveSurface.visitId}
					patientName={resolvedPatientName}
					doctorName={doctorName}
				/>
			)}
			{effectiveSurface.kind === "pediatric" && effectiveSurface.mode === "diploma" && (
				<PediatricBraveryDiplomaModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					patientId={resolvedPatientId}
					patientName={resolvedPatientName}
					doctorName={doctorName}
					clinicName={clinicName}
				/>
			)}
			{effectiveSurface.kind === "pediatric" && effectiveSurface.mode !== "diploma" && (
				<PediatricMixedDentitionModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					patientId={resolvedPatientId}
					patientName={resolvedPatientName}
					doctorName={doctorName}
					clinicName={clinicName}
				/>
			)}
			{effectiveSurface.kind === "photo_protocol" && effectiveSurface.mode === "dsd" && (
				<DsdAestheticStudioModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					patientId={resolvedPatientId}
					patientName={resolvedPatientName}
				/>
			)}
			{effectiveSurface.kind === "photo_protocol" && effectiveSurface.mode === "qr" && resolvedPatientId && (
				<ChairsidePhotoQrBridgeModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					patientId={resolvedPatientId}
					patientName={resolvedPatientName}
				/>
			)}
			{effectiveSurface.kind === "photo_protocol" &&
				effectiveSurface.mode !== "dsd" &&
				(effectiveSurface.mode !== "qr" || !resolvedPatientId) && (
					<ClinicalPhotoProtocolModal
						key={remountKey}
						isOpen={true}
						onClose={handleClose}
						patientId={resolvedPatientId}
						patientName={resolvedPatientName}
						doctorName={doctorName}
						clinicName={clinicName}
					/>
				)}
			{effectiveSurface.kind === "rvg_capture" && (
				<DirectRvgCaptureModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					patientId={resolvedPatientId}
					patientName={resolvedPatientName ?? "Пациент приёма"}
					patientCardNumber={resolvedPatientId ? `ЭМК №${resolvedPatientId.slice(0, 8)}` : undefined}
					doctorName={doctorName}
					initialToothFdi={
						effectiveSurface.toothFdi
							? String(effectiveSurface.toothFdi)
							: activeToothNumber
								? String(activeToothNumber)
								: undefined
					}
				/>
			)}
			{effectiveSurface.kind === "shift_close" && (
				<CashShiftClosingModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					cashierFullName={doctorName}
					clinicLegalName={clinicName}
					onShiftClosed={handleClose}
				/>
			)}
			{effectiveSurface.kind === "shift_studio" && (
				<ShiftStudioModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					initialTab={effectiveSurface.mode === "journal" ? "journal" : "current"}
				/>
			)}
			{effectiveSurface.kind === "doctor_mobile_shift" && (
				<DoctorMobileShiftModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					initialDoctorId={effectiveSurface.doctorId || "doc-1"}
					initialDoctorName={doctorName}
					initialDoctorSpecialty="Терапевт-ортопед"
					initialShiftDateIso={dashboard?.todayIso || new Date().toISOString().slice(0, 10)}
					rawAppointments={dashboard?.appointments}
					patients={dashboard?.patients}
					chairs={dashboard?.clinicSettings?.chairs}
				/>
			)}
			{effectiveSurface.kind === "copilot" && (
				<CopilotStudioModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					patientId={resolvedPatientId ?? null}
					patientName={resolvedPatientName ?? null}
					activeTooth={activeToothNumber ?? null}
					initialTab={effectiveSurface.initialTab}
				/>
			)}
			{effectiveSurface.kind === "prescriptions" && (
				<PrescriptionStudioModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					patient={
						resolvedPatient
							? {
									id: resolvedPatient.id,
									fullName: resolvedPatient.fullName,
									...(resolvedPatient.birthDate ? { birthDate: resolvedPatient.birthDate } : {}),
							  }
							: null
					}
					patientName={resolvedPatientName}
					doctorName={doctorName}
					clinicName={clinicName}
				/>
			)}
			{effectiveSurface.kind === "recalls" && (
				<PatientRecallsHubModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					clinicName={clinicName}
					onBookAppointment={(candidate) => {
						openSurface(
							{
								kind: "quick_booking",
								patientId: candidate.patientId,
								...(candidate.attendingDoctorId ? { doctorId: candidate.attendingDoctorId } : {}),
								...(candidate.dueDate ? { slotIso: `${candidate.dueDate}T10:00:00` } : {}),
							} as WorkspaceOverlayStudio,
							{ pushBack: { kind: "recalls" } },
						);
					}}
				/>
			)}
			{effectiveSurface.kind === "warranty" && (
				<WarrantyPassportModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					clinicName={clinicName}
					doctorName={doctorName}
					patient={
						resolvedPatient
							? {
									id: resolvedPatient.id,
									fullName: resolvedPatient.fullName,
									phone: resolvedPatient.phone,
									birthDate: resolvedPatient.birthDate ?? undefined,
							  }
							: undefined
					}
				/>
			)}
			{effectiveSurface.kind === "consents" && (() => {
				const isTaxDoc =
					effectiveSurface.docId === "tax_deduction" ||
					Boolean(effectiveSurface.docId?.startsWith("tax_deduction:"));
				const taxTab =
					isTaxDoc && effectiveSurface.docId?.includes(":")
						? effectiveSurface.docId.split(":")[1]
						: isTaxDoc
							? "form"
							: undefined;
				return (
					<DocumentsStudioModal
						key={remountKey}
						isOpen={true}
						onClose={handleClose}
						patient={resolvedPatient}
						patientId={resolvedPatientId}
						patientName={resolvedPatientName}
						patientBirthDate={resolvedPatient?.birthDate ?? undefined}
						initialTemplate={(isTaxDoc ? "tax_deduction" : "informed_consent") as DocumentTemplateKey}
						initialTab={taxTab}
						initialDocId={
							isTaxDoc ? undefined : effectiveSurface.docId ? normalizeConsentDocId(effectiveSurface.docId) : "therapy"
						}
					/>
				);
			})()}
			{effectiveSurface.kind === "ukep" && (
				<UkepDocumentSigningModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					patientId={resolvedPatientId}
					patientFullName={resolvedPatientName}
					onPrintPaper={() => window.print()}
				/>
			)}
			{effectiveSurface.kind === "dms" && (
				<DmsStudioModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					patient={
						resolvedPatient
							? { id: resolvedPatient.id, fullName: resolvedPatient.fullName }
							: undefined
					}
				/>
			)}
			{effectiveSurface.kind === "loyalty" && (
				<LoyaltyStudioModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					clinicName={clinicName}
					patientId={loyaltyPayload?.patientId ?? resolvedPatientId}
					patientName={loyaltyPayload?.patientName ?? resolvedPatientName}
					initialPointsBalance={loyaltyPayload?.initialPointsBalance ?? 0}
					currentInvoiceAmountKop={loyaltyPayload?.currentInvoiceAmountKop ?? 0}
					medicalCardNumber={loyaltyPayload?.medicalCardNumber ?? ""}
				/>
			)}
			{effectiveSurface.kind === "sanpin" && (
				<SterilizationBatchCycleModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					initialTab={effectiveSurface.initialTab}
				/>
			)}
			{effectiveSurface.kind === "telephony" && (
				<TelephonyStudioModal key={remountKey} isOpen={true} onClose={handleClose} />
			)}
			{effectiveSurface.kind === "knowledge_base" && (
				<KnowledgeBaseHubModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					initialTab={(effectiveSurface.initialTab as ClinicalGuideTab | undefined) ?? "schedule"}
				/>
			)}
			{effectiveSurface.kind === "waitlist_matches" && (
				<ResponsiveModalSurface
					key={remountKey}
					open={true}
					onClose={handleClose}
					title="Лист ожидания и свободные окна"
					size="xl"
					testId="waitlist-matches-modal"
				>
					<WaitlistMatchesBlock />
				</ResponsiveModalSurface>
			)}
			{effectiveSurface.kind === "tomorrow_reminders" && (
				<TomorrowRemindersModal
					key={remountKey}
					dashboard={
						dashboard ||
						getCachedClinicDashboard() ||
						createOfflineFallbackDashboard({ scale: "solo", hasDemoData: false })
					}
					isOpen={true}
					onClose={handleClose}
				/>
			)}
			{effectiveSurface.kind === "clinical_bundles" && (
				<div className="fixed inset-0 z-[100] bg-[var(--paper)] text-[var(--ink)] overflow-y-auto">
					<StandaloneClinicalBundlesHost onClose={handleClose} />
				</div>
			)}
			{effectiveSurface.kind === "doctor_payroll" && (
				<DoctorPayrollStudioModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					clinicName={clinicName}
				/>
			)}
			{effectiveSurface.kind === "doctor_payroll_detail" && (() => {
				const detail = effectiveSurface.detail;
				const doc = detail?.doctor;
				const initialServices: readonly PayrollServiceOrder[] | undefined = doc?.visits
					? doc.visits.map((v, idx) => ({
							id: v.visitId || `srv-${idx}`,
							orderNumber: v.orderNumber || `ОРТ-${idx + 100}`,
							dateIso: v.closedAt?.slice(0, 10) || new Date().toISOString().slice(0, 10),
							patientName: v.patientName || "Пациент",
							medicalCardNumber: v.patientCardNumber || "Карта пациента",
							serviceNameRu: v.serviceName || "Стоматологическая услуга",
							category: normalizePayrollCategory(v.serviceCategory),
							categoryLabelRu: v.categoryLabelRu || "Терапия",
							grossKopecks:
								v.patientPaidKopecks ?? v.grossRevenueKop ?? rublesToKopecks(v.patientPaidRub || 0),
							labCostKopecks:
								v.labCostKopecks ?? v.labCostKop ?? rublesToKopecks(v.withheldLabRub || 0),
							materialCostKopecks:
								v.materialCostKopecks ?? v.materialCostKop ?? rublesToKopecks(v.withheldMaterialRub || 0),
							isPaid54Fz: Boolean(v.isPaid54Fz ?? true),
							paidKopecks:
								v.patientPaidKopecks ?? v.grossRevenueKop ?? rublesToKopecks(v.patientPaidRub || 0),
							doctorId: doc?.doctorUserId || detail?.doctorId || "",
					  }))
					: ((detail?.orders ?? detail?.services) as readonly PayrollServiceOrder[] | undefined);
				const doctorsList = doc
					? [
							{
								id: doc.doctorUserId || "",
								name: doc.doctorName || "Врач",
								specialtyId: doc.specialtyId || (doc.role === "doctor" ? "solo-doctor" : doc.role || "doctor"),
							},
					  ].filter((d) => Boolean(d.id && d.name))
					: undefined;
				return (
					<DoctorPayrollStudioModal
						key={`${remountKey}:${doc?.doctorUserId || detail?.doctorId || "detail"}`}
						isOpen={true}
						onClose={handleClose}
						clinicName={clinicName}
						initialDoctorId={doc?.doctorUserId || detail?.doctorId}
						doctorsList={doctorsList}
						orders={initialServices}
					/>
				);
			})()}
			{effectiveSurface.kind === "public_booking" && (
				<ResponsiveModalSurface
					key={remountKey}
					open={true}
					onClose={handleClose}
					title="Онлайн-запись"
					size="xl"
					testId="public-booking-modal"
				>
					<PublicBookingWidget compact={false} />
				</ResponsiveModalSurface>
			)}
			{effectiveSurface.kind === "demo_cases" && (
				<DemoCaseViewerModal
					key={remountKey}
					isOpen={true}
					activeRoleKey="surgeon"
					onClose={handleClose}
				/>
			)}
			{effectiveSurface.kind === "lab_order" && (
				<DentalLabStudioModal
					key={`${remountKey}:${effectiveSurface.payload?.orderId ?? "new"}`}
					isOpen={true}
					onClose={handleClose}
					{...((effectiveSurface.payload ?? {}) as Partial<DentalLabStudioModalProps>)}
				/>
			)}
			{effectiveSurface.kind === "dicom_viewer" && (
				<DicomViewerModal
					key={`${remountKey}:${effectiveSurface.payload?.studyId ?? "viewer"}`}
					isOpen={true}
					onClose={handleClose}
					{...(effectiveSurface.payload ?? {})}
				/>
			)}
			{effectiveSurface.kind === "visiograph_comparison" && (
				<RadiologyConsultationSplit
					key={remountKey}
					isOpen={true}
					asModal={true}
					onClose={handleClose}
					patientName={resolvedPatientName}
					activeToothFdi={
						effectiveSurface.toothFdi
							? String(effectiveSurface.toothFdi)
							: activeToothNumber
								? String(activeToothNumber)
								: undefined
					}
				/>
			)}
			{effectiveSurface.kind === "imaging_export" && (
				<ImagingExportModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					study={exportStudy}
					patient={{
						fullName: resolvedPatientName || "Пациент не выбран",
						medicalCardNumber: "",
					}}
					doctorName={doctorName}
					clinicName={clinicName}
					patientId={resolvedPatientId}
					toothCode={
						effectiveSurface.toothFdi
							? String(effectiveSurface.toothFdi)
							: activeToothNumber
								? String(activeToothNumber)
								: undefined
					}
				/>
			)}
			{effectiveSurface.kind === "cbct_direct" && (
				<CbctMprImplantStudioModal
					key={`${remountKey}:${effectiveSurface.studyId ?? "cbct"}`}
					isOpen={true}
					onClose={handleClose}
					patientName={resolvedPatientName}
					patientId={resolvedPatientId}
					autoLoadDemo={false}
				/>
			)}
			{effectiveSurface.kind === "egisz_remd" && (
				<EgiszRemdHubModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					initialDocType={normalizeEgiszDocType(effectiveSurface.initialDocType)}
					initialTab={normalizeEgiszModalTab(effectiveSurface.initialTab)}
				/>
			)}
			{effectiveSurface.kind === "egisz_certificates" && (
				<EgiszCertificatesHubModal
					key={remountKey}
					isOpen={true}
					initialSection={effectiveSurface.section ?? "queue"}
					onClose={handleClose}
				/>
			)}
			{effectiveSurface.kind === "rapid_onboarding" && (
				<RapidLaunchWizard
					key={remountKey}
					isModal={true}
					onClose={handleClose}
					onFinished={handleClose}
					onSkipped={handleClose}
				/>
			)}
			{effectiveSurface.kind === "onboarding_wizard" &&
				effectiveAppLogic &&
				hasOnboardingWizardProps(effectiveAppLogic) && (
					<OnboardingWizardModal
						key={remountKey}
						{...effectiveAppLogic}
						initialShowRapidWizard={true}
						selectedSpecialty={
							(effectiveAppLogic.selectedSpecialty as DentalSpecialty | undefined) ?? "universal"
						}
					/>
				)}
			{effectiveSurface.kind === "emergency_rescue" && (
				<EmergencyRescueModal key={remountKey} isOpen={true} onClose={handleClose} />
			)}
			{effectiveSurface.kind === "clinical_tasks" && (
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
						assignedDoctorId={bridgedSession?.sessionAuth?.activeStaffUser?.id ?? null}
					/>
				</ResponsiveModalSurface>
			)}
			{effectiveSurface.kind === "tooth_context" && (
				<ToothContextDrawer
					key={`${remountKey}:${resolvedToothNum}`}
					isOpen={true}
					onClose={handleClose}
					toothNumber={resolvedToothNum}
					toothData={reactiveToothData}
				/>
			)}
			{effectiveSurface.kind === "ct_selector" && (
				<CtSelectorModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					patientName={resolvedPatientName ?? "Пациент"}
					cardNumber={
						resolvedPatient && "cardNumber" in resolvedPatient && typeof resolvedPatient.cardNumber === "string"
							? resolvedPatient.cardNumber
							: ""
					}
				/>
			)}
			{effectiveSurface.kind === "doctor_wallet" && (
				<DoctorWalletOverlayModal key={remountKey} isOpen={true} onClose={handleClose} />
			)}
			{effectiveSurface.kind === "treatment_plan_presenter" && (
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
			)}
		</Suspense>
	);

	if (effectiveAppLogic && !optionalAppLogic) {
		return (
			<AppLogicProvider value={effectiveAppLogic}>
				<AuthProvider>{modalBody}</AuthProvider>
			</AppLogicProvider>
		);
	}

	return modalBody;
};

export default ModalOrchestrator;

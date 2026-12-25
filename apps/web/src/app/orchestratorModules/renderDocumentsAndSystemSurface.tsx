import React from "react";
import { lazyWithRetry } from "../../lib/lazyWithRetry.js";
import { normalizeConsentDocId } from "../../components/consents/consentCatalogData.js";
import {
	normalizeClinicalGuideTab,
	normalizeEgiszDocType,
	normalizeEgiszModalTab,
} from "../modalOrchestratorHelpers.js";
import type { ModalOrchestratorRenderContext } from "./orchestratorShared.js";

const CopilotStudioModal = lazyWithRetry(() =>
	import("../../components/copilot/CopilotStudioModal.js").then((m) => ({
		default: m.CopilotStudioModal,
	})),
);
const PrescriptionStudioModal = lazyWithRetry(() =>
	import("../../components/prescriptions/PrescriptionStudioModal.js").then((m) => ({
		default: m.PrescriptionStudioModal,
	})),
);
const WarrantyPassportModal = lazyWithRetry(() =>
	import("../../components/warranty/WarrantyPassportModal.js").then((m) => ({
		default: m.WarrantyPassportModal,
	})),
);
const DocumentsStudioModal = lazyWithRetry(() =>
	import("../../components/documents/DocumentsStudioModal.js").then((m) => ({
		default: m.DocumentsStudioModal,
	})),
);
const UkepDocumentSigningModal = lazyWithRetry(() =>
	import("../../components/documents/ukep/UkepDocumentSigningModal.js").then((m) => ({
		default: m.UkepDocumentSigningModal,
	})),
);
const DmsStudioModal = lazyWithRetry(() =>
	import("../../components/insurance/DmsStudioModal.js").then((m) => ({
		default: m.DmsStudioModal,
	})),
);
const LoyaltyStudioModal = lazyWithRetry(() =>
	import("../../components/loyalty/LoyaltyStudioModal.js").then((m) => ({
		default: m.LoyaltyStudioModal,
	})),
);
const PatientDuplicateMergeModal = lazyWithRetry(() =>
	import("../../components/crm/PatientDuplicateMergeModal.js").then((m) => ({
		default: m.PatientDuplicateMergeModal,
	})),
);
const SterilizationBatchCycleModal = lazyWithRetry(() =>
	import("../../components/sanpin/SterilizationBatchCycleModal.js").then((m) => ({
		default: m.SterilizationBatchCycleModal,
	})),
);
const TelephonyStudioModal = lazyWithRetry(() =>
	import("../../components/telephony/TelephonyStudioModal.js").then((m) => ({
		default: m.TelephonyStudioModal,
	})),
);
const KnowledgeBaseHubModal = lazyWithRetry(() =>
	import("../../components/knowledge/KnowledgeBaseHubModal.js").then((m) => ({
		default: m.KnowledgeBaseHubModal,
	})),
);
const DemoCaseViewerModal = lazyWithRetry(() =>
	import("../../components/demo/DemoCaseViewerModal").then((m) => ({
		default: m.DemoCaseViewerModal,
	})),
);
const EgiszRemdHubModal = lazyWithRetry(() =>
	import("../../components/egisz/EgiszRemdHubModal.js").then((m) => ({
		default: m.EgiszRemdHubModal,
	})),
);
const EgiszCertificatesHubModal = lazyWithRetry(() =>
	import("../../components/egisz/EgiszCertificatesHubModal.js").then((m) => ({
		default: m.EgiszCertificatesHubModal,
	})),
);
const ClinicLaunchWizard = lazyWithRetry(() =>
	import("../../features/settings-onboarding/onboarding/index.js").then((m) => ({
		default: m.ClinicLaunchWizard,
	})),
);
const RoleWelcomeSheet = lazyWithRetry(() =>
	import("../../features/settings-onboarding/onboarding/index.js").then((m) => ({
		default: m.RoleWelcomeSheet,
	})),
);

export function renderDocumentsAndSystemSurface(
	ctx: ModalOrchestratorRenderContext,
): React.ReactNode {
	const {
		effectiveSurface,
		remountKey,
		resolvedPatientId,
		resolvedPatient,
		resolvedPatientName,
		doctorName,
		clinicName,
		activeToothNumber,
		loyaltyPayload,
		bridgedStaffRole,
		bridgedClinicMode,
		bridgedStaffFullName,
		handleClose,
	} = ctx;

	switch (effectiveSurface.kind) {
		case "copilot":
			return (
				<CopilotStudioModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					patientId={resolvedPatientId ?? null}
					patientName={resolvedPatientName ?? null}
					activeTooth={activeToothNumber ?? null}
					initialTab={effectiveSurface.initialTab}
				/>
			);
		case "prescriptions":
			return (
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
			);
		case "warranty":
			return (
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
			);
		case "consents": {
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
					initialTemplate={isTaxDoc ? "tax_deduction" : "informed_consent"}
					initialTab={taxTab}
					initialDocId={
						isTaxDoc
							? undefined
							: effectiveSurface.docId
								? normalizeConsentDocId(effectiveSurface.docId)
								: "therapy"
					}
				/>
			);
		}
		case "ukep":
			return (
				<UkepDocumentSigningModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					patientId={resolvedPatientId}
					patientFullName={resolvedPatientName}
					onPrintPaper={() => window.print()}
				/>
			);
		case "dms":
			return (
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
			);
		case "loyalty":
			return (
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
			);
		case "duplicate_merge":
			return (
				<PatientDuplicateMergeModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					patientId={effectiveSurface.patientId ?? resolvedPatientId}
					patientName={resolvedPatientName}
				/>
			);
		case "sanpin":
			return (
				<SterilizationBatchCycleModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					initialTab={effectiveSurface.initialTab}
				/>
			);
		case "telephony":
			return <TelephonyStudioModal key={remountKey} isOpen={true} onClose={handleClose} />;
		case "knowledge_base":
			return (
				<KnowledgeBaseHubModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					initialTab={normalizeClinicalGuideTab(effectiveSurface.initialTab)}
				/>
			);
		case "demo_cases":
			return (
				<DemoCaseViewerModal
					key={remountKey}
					isOpen={true}
					activeRoleKey="surgeon"
					onClose={handleClose}
				/>
			);
		case "egisz_remd":
			return (
				<EgiszRemdHubModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					initialDocType={normalizeEgiszDocType(effectiveSurface.initialDocType)}
					initialTab={normalizeEgiszModalTab(effectiveSurface.initialTab)}
				/>
			);
		case "egisz_certificates":
			return (
				<EgiszCertificatesHubModal
					key={remountKey}
					isOpen={true}
					initialSection={effectiveSurface.section ?? "queue"}
					onClose={handleClose}
				/>
			);
		case "rapid_onboarding":
		case "onboarding_wizard":
			return (
				<ClinicLaunchWizard
					key={remountKey}
					open={true}
					onClose={handleClose}
					onFinished={() => {
						// Success screen inside ClinicLaunchWizard handles navigation or user clicks close
					}}
				/>
			);
		case "role_welcome":
			return (
				<RoleWelcomeSheet
					key={remountKey}
					open={true}
					onClose={handleClose}
					role={effectiveSurface.role ?? bridgedStaffRole ?? "doctor"}
					clinicMode={effectiveSurface.clinicMode ?? bridgedClinicMode}
					staffName={effectiveSurface.staffName ?? bridgedStaffFullName}
				/>
			);
		default:
			return null;
	}
}

import type React from "react";
import { useContext } from "react";
import { createPortal } from "react-dom";
import { QueryClientContext } from "@tanstack/react-query";
import { useAppLogicContext } from "../../contexts/AppLogicContext";
import {
	readActiveBranchTimezoneFromQueryClient,
	resolveEffectiveClinicTimezone,
	useEffectiveClinicTimezone,
} from "../../lib/effectiveClinicTimezone";
import { denteQueryClient } from "../../lib/queryClient";
import { useAppStore } from "../../store/appStore";
import { PatientMemoPrintModal } from "./PatientMemoPrintModal";
import {
	type VisitSummaryModalProps,
	useVisitSummaryModalState,
	VisitSummaryModalContent,
	VisitSummarySequentialFlow,
} from "./summaryModal";

export {
	type RadiologySnapshotItem,
	VisitSummaryRadiologyGallery,
	RadiologyZoomLightbox,
} from "./VisitSummaryRadiologyGallery";
export { VisitSummaryDiarySections } from "./VisitSummaryDiarySections";
export type { VisitSummaryModalProps };

// Retains test anchors in facade: summary-quick-memo-btn, summary-print-memo-btn
// Plain clinical term contract: "Электронная карта (Госуслуги)"
export const VisitSummaryModal: React.FC<VisitSummaryModalProps> = (props) => {
	const appLogic = useAppLogicContext();
	const state = useVisitSummaryModalState(props, appLogic);
	const queryClient = useContext(QueryClientContext) ?? denteQueryClient;
	const storeClinicTimezone = useEffectiveClinicTimezone(props.clinicTimezone);
	const appDashboardProfile = appLogic?.dashboard?.clinicSettings?.profile;
	const storeState = useAppStore.getState();
	const effectiveClinicTimezone = appDashboardProfile?.timezone
		? resolveEffectiveClinicTimezone({
				explicitTimezone: props.clinicTimezone,
				activeBranchTimezone: readActiveBranchTimezoneFromQueryClient(
					queryClient,
					storeState.activeClinicId,
					appDashboardProfile.organizationId ??
						storeState.dashboard?.clinicSettings?.profile?.organizationId,
				),
				dashboardProfileTimezone: appDashboardProfile.timezone,
				draftProfileTimezone: storeState.clinicProfileDraft?.timezone,
			})
		: storeClinicTimezone;

	if (!props.isOpen) return null;

	// Anti-Matryoshka (Sin 6, Mandate 8d): Render sequentially with depth strictly 1.
	const { isProtocolGeneratorOpen, isNextStageModalOpen, isPaymentModalOpen } = state;
	if (isProtocolGeneratorOpen) {
		return <VisitSummarySequentialFlow props={props} state={state} appLogic={appLogic} />;
	}
	if (isNextStageModalOpen) {
		return <VisitSummarySequentialFlow props={props} state={state} appLogic={appLogic} />;
	}
	if (isPaymentModalOpen) {
		return <VisitSummarySequentialFlow props={props} state={state} appLogic={appLogic} />;
	}

	const isMemoModalOpen = state.isMemoModalOpen;
	const isCompleting = state.isCompleting ?? false;

	const content = (
		<>
			<VisitSummaryModalContent
				props={{ ...props, clinicTimezone: effectiveClinicTimezone }}
				state={state}
			/>
			<PatientMemoPrintModal
				isOpen={isMemoModalOpen}
				onClose={() => state.setIsMemoModalOpen(false)}
				initialMemoId={
					props.diary.treatmentDescription?.toLowerCase().includes("удален") ||
					props.diary.diagnosisIcd10?.startsWith("K01")
						? "surgery_extraction"
						: props.diary.diagnosisIcd10?.startsWith("K04") ||
						  props.diary.treatmentDescription?.toLowerCase().includes("канал")
						? "endodontics"
						: "anesthesia_caries"
				}
				patient={
					props.patient
						? {
								fullName: state.patientName,
								birthDate: props.patient.birthDate || props.patient.dateOfBirth,
								phone: props.patient.phone,
								cardNumber:
									props.patient.cardNumber ||
									props.patient.medicalCardNumber ||
									props.patient.chartNumber,
						  }
						: null
				}
				doctorName={props.doctorName}
				doctorSpecialty={props.doctorSpecialty ?? ""}
				clinicName={props.clinicName ?? appLogic?.dashboard?.clinicSettings?.profile?.clinicName ?? null}
				clinicAddress={props.clinicAddress ?? appLogic?.dashboard?.clinicSettings?.profile?.address ?? null}
				clinicPhone={props.clinicPhone ?? appLogic?.dashboard?.clinicSettings?.profile?.phone ?? null}
				clinicTimezone={effectiveClinicTimezone}
				toothNumber={state.abnormalTeeth[0]?.toothNumber}
			/>
		</>
	);

	return typeof document !== "undefined" ? createPortal(content, document.body) : content;
};

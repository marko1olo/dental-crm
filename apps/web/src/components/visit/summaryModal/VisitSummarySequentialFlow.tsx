import React, { useContext } from "react";
import { QueryClientContext } from "@tanstack/react-query";
import { isValidOdontogramToothNumber, parseStrictInteger, rublesToKopecks } from "@dental/shared";
import { getClinicTodayYmd } from "@dental/shared/time/clinicTime";
import {
	readActiveBranchTimezoneFromQueryClient,
	resolveEffectiveClinicTimezone,
} from "../../../lib/effectiveClinicTimezone";
import { denteQueryClient } from "../../../lib/queryClient";
import { useAppStore } from "../../../store/appStore";
import { QuickBookingDrawer } from "../../schedule/QuickBookingDrawer";
import type { VisitDiaryEntry043 } from "../../emr";
import { ClinicalProtocolsCatalogModal } from "../clinicalCatalog/ClinicalProtocolsCatalogModal";
import { CashRegisterStudioModal } from "../../cashbox/CashRegisterStudioModal.js";
import type { CashboxTenderType } from "../../cashbox/cashRegisterCatalogData.js";
import type { AppLogicContextType } from "../../../contexts/AppLogicContext";
import type { VisitSummaryModalProps } from "./types";
import type { useVisitSummaryModalState } from "./useVisitSummaryModalState";
import { buildEnrichedReceiptItems } from "./summaryReceiptEnricher";
import { useClinicDomainInvalidation } from "../../../lib/query/index";

export interface VisitSummarySequentialFlowProps {
	readonly props: VisitSummaryModalProps;
	readonly state: ReturnType<typeof useVisitSummaryModalState>;
	readonly appLogic?: AppLogicContextType | Partial<AppLogicContextType> | null | undefined;
}

export function resolveSequentialFlowTimezone(
	appLogic: AppLogicContextType | Partial<AppLogicContextType> | null | undefined,
	queryClient: NonNullable<React.ContextType<typeof QueryClientContext>>,
): string {
	const storeState = useAppStore.getState();
	const appProfile = appLogic?.dashboard?.clinicSettings?.profile;
	return resolveEffectiveClinicTimezone({
		activeBranchTimezone: readActiveBranchTimezoneFromQueryClient(
			queryClient,
			storeState.activeClinicId,
			appProfile?.organizationId ??
				storeState.dashboard?.clinicSettings?.profile?.organizationId,
		),
		dashboardProfileTimezone:
			appProfile?.timezone ??
			storeState.dashboard?.clinicSettings?.profile?.timezone,
		draftProfileTimezone: storeState.clinicProfileDraft?.timezone,
	});
}

export function VisitSummarySequentialFlow({
	props,
	state,
	appLogic,
}: VisitSummarySequentialFlowProps): React.ReactElement | null {
	const invalidateDomains = useClinicDomainInvalidation();
	const queryClient = useContext(QueryClientContext) ?? denteQueryClient;
	const { isProtocolGeneratorOpen, isNextStageModalOpen, isPaymentModalOpen } = state;

	if (isProtocolGeneratorOpen) {
		const rawToothCandidate = props.diary.diagnosisTooth ?? state.abnormalTeeth[0]?.toothNumber;
		const parsedToothNum = parseStrictInteger(rawToothCandidate);
		const resolvedToothNum =
			parsedToothNum !== null && isValidOdontogramToothNumber(parsedToothNum)
				? parsedToothNum
				: null;

		return (
			<ClinicalProtocolsCatalogModal
				isOpen={true}
				onClose={() => state.setIsProtocolGeneratorOpen(false)}
				activeTooth={resolvedToothNum}
				onApplyPatch={(patch) => {
					const tz = resolveSequentialFlowTimezone(appLogic, queryClient);
					const synthesized: VisitDiaryEntry043 = {
						id: `diary-${Date.now()}`,
						entryDate: getClinicTodayYmd(tz),
						doctorFullName: props.doctorName || "",
						subjectiveComplaints: patch.complaint || patch.anamnesis || "",
						objectiveStatusLocalis: patch.objectiveStatus || "",
						assessmentDiagnosisText: patch.diagnosis || "",
						assessmentIcd10Code: (patch.diagnosis || "").trim().match(/^[A-Z]\d{2}(?:\.\d{1,2})?/i)?.[0]?.toUpperCase() ?? "",
						procedureProtocol: patch.treatmentPlan || "",
						homeCareRecommendations: patch.recommendations || null,
						toothNumber: resolvedToothNum !== null ? String(resolvedToothNum) : null,
					};
					state.setSynthesizedDiaryPreview(synthesized);
					props.onApplySynthesizedDiary?.(synthesized);
					state.setIsProtocolGeneratorOpen(false);
				}}
			/>
		);
	}

	if (isNextStageModalOpen) {
		const nextVisitPatientKey =
			state.nextVisitDraft?.patientId || props.patient?.id || appLogic?.activePatientId || "none";
		const nextVisitIdKey =
			(typeof appLogic?.activeVisitId === "string" && appLogic.activeVisitId.trim()
				? appLogic.activeVisitId.trim()
				: "") ||
			state.nextVisitDraft?.startsAt ||
			"none";
		return (
			<QuickBookingDrawer
				key={`${nextVisitPatientKey}:${nextVisitIdKey}`}
				isOpen={true}
				onClose={() => state.setIsNextStageModalOpen(false)}
				initialSlot={
					state.nextVisitDraft
						? {
								patientId: state.nextVisitDraft.patientId || props.patient?.id,
								patientName: state.patientName !== "—" ? state.patientName : undefined,
								startsAt: state.nextVisitDraft.startsAt,
								doctorUserId: state.nextVisitDraft.doctorUserId,
								chairId: state.nextVisitDraft.chairId,
								durationMinutes: 45,
								reason: state.nextVisitDraft.reason || "Следующий этап лечения",
								comment: state.nextVisitDraft.comment || undefined,
						  }
						: undefined
				}
				dashboard={appLogic?.dashboard ?? undefined}
				auth={appLogic?.auth}
				onAppointmentCreated={() => {
					state.setIsNextStageModalOpen(false);
					void invalidateDomains(["schedule", "visit", "patients"]);
				}}
			/>
		);
	}

	if (isPaymentModalOpen) {
		const rawEffectiveTooth = props.diary.diagnosisTooth ?? state.abnormalTeeth[0]?.toothNumber;
		const parsedEffectiveTooth = parseStrictInteger(rawEffectiveTooth);
		const effectiveTooth =
			parsedEffectiveTooth !== null && isValidOdontogramToothNumber(parsedEffectiveTooth)
				? parsedEffectiveTooth
				: undefined;

		const enrichedItems = buildEnrichedReceiptItems(state.effectiveChairsideServices, effectiveTooth);
		const defaultMethod: CashboxTenderType =
			state.selectedPaymentMethod === "sbp_qr" || state.selectedPaymentMethod === "sbp"
				? "sbp"
				: state.selectedPaymentMethod === "cash"
					? "cash"
					: state.selectedPaymentMethod === "split"
						? "split"
						: state.selectedPaymentMethod === "deposit"
							? "deposit"
							: state.selectedPaymentMethod === "warranty"
								? "warranty"
								: "card";

		return (
			<CashRegisterStudioModal
				isOpen={true}
				onClose={() => state.setIsPaymentModalOpen(false)}
				patientId={props.patient?.id || appLogic?.activePatientId || ""}
				patientName={state.patientName !== "—" ? state.patientName : ""}
				patientPhone={props.patient?.phone || ""}
				visitId={(appLogic?.activeVisitId as string | undefined) ?? undefined}
				totalDueKopecks={rublesToKopecks(state.effectiveTotalDueRub)}
				amountKopecks={rublesToKopecks(state.effectiveTotalDueRub)}
				defaultMethod={defaultMethod}
				patientDepositKopecks={rublesToKopecks(state.effectiveDepositRub)}
				patientFamilyBalanceKopecks={rublesToKopecks(state.effectiveFamilyBalanceRub)}
				cashierFullName={props.doctorName || ""}
				doctorFullName={props.doctorName || appLogic?.activeDoctor?.fullName || ""}
				clinicLegalName={appLogic?.dashboard?.clinicSettings?.profile?.legalName?.trim() || appLogic?.dashboard?.clinicSettings?.profile?.clinicName?.trim() || ""}
				serviceTitle={enrichedItems[0]?.name || "Стоматологические услуги"}
				onSuccess={state.handlePaymentSuccessCallback}
			/>
		);
	}

	return null;
}

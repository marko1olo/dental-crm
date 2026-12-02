import type { PostVisitCareTopic } from "@dental/shared";
import { postVisitCarePresets } from "../../postVisitCareData";
import { useAppStore } from "../../store/appStore";
import { useDocumentStore } from "../../store/documentStore";
import { useShallow } from "zustand/react/shallow";

export function useClinicalVisitLogic() {
	// 1. Odontogram Surface option (from useAppStore)
	const {
		odontogramUseSurfaces,
		setOdontogramUseSurfaces,
		odontogramViewMode,
		setOdontogramViewMode,
	} = useAppStore(useShallow((s) => ({ odontogramUseSurfaces: s.odontogramUseSurfaces, setOdontogramUseSurfaces: s.setOdontogramUseSurfaces, odontogramViewMode: s.odontogramViewMode, setOdontogramViewMode: s.setOdontogramViewMode })));

	// 2. Treatment Plan, Acceptance, Record Extract, Post Visit Care Plan (from useDocumentStore)
	const {
		// Treatment Plan & Clinical Tooth Rows
		clinicalToothRowsText,
		setClinicalToothRowsText,
		treatmentPlanClinicalReason,
		setTreatmentPlanClinicalReason,
		treatmentPlanDiagnosisSummary,
		setTreatmentPlanDiagnosisSummary,
		treatmentPlanTeethOrArea,
		setTreatmentPlanTeethOrArea,
		treatmentPlanGoals,
		setTreatmentPlanGoals,
		treatmentPlanStages,
		setTreatmentPlanStages,
		treatmentPlanEstimatedTotalRub,
		setTreatmentPlanEstimatedTotalRub,
		treatmentPlanAlternatives,
		setTreatmentPlanAlternatives,
		treatmentPlanRisks,
		setTreatmentPlanRisks,
		treatmentPlanPrognosis,
		setTreatmentPlanPrognosis,
		treatmentPlanControlPlan,
		setTreatmentPlanControlPlan,
		treatmentPlanDoctorFullName,
		setTreatmentPlanDoctorFullName,
		treatmentPlanPlannedAt,
		setTreatmentPlanPlannedAt,
		treatmentPlanQuestionsAnswered,
		setTreatmentPlanQuestionsAnswered,
		treatmentPlanSeparateConsentAcknowledged,
		setTreatmentPlanSeparateConsentAcknowledged,
		treatmentPlanNewApprovalAcknowledged,
		setTreatmentPlanNewApprovalAcknowledged,

		// Treatment Acceptance
		treatmentAcceptanceVariant,
		setTreatmentAcceptanceVariant,
		treatmentAcceptanceClinicalGoal,
		setTreatmentAcceptanceClinicalGoal,
		treatmentAcceptanceDiagnosisSummary,
		setTreatmentAcceptanceDiagnosisSummary,
		treatmentAcceptanceTeethOrArea,
		setTreatmentAcceptanceTeethOrArea,
		treatmentAcceptanceStages,
		setTreatmentAcceptanceStages,
		treatmentAcceptanceEstimatedTotalRub,
		setTreatmentAcceptanceEstimatedTotalRub,
		treatmentAcceptanceEstimateValidUntil,
		setTreatmentAcceptanceEstimateValidUntil,
		treatmentAcceptancePaymentTerms,
		setTreatmentAcceptancePaymentTerms,
		treatmentAcceptanceRejectedAlternatives,
		setTreatmentAcceptanceRejectedAlternatives,
		treatmentAcceptanceRisks,
		setTreatmentAcceptanceRisks,
		treatmentAcceptanceWarrantyTerms,
		setTreatmentAcceptanceWarrantyTerms,
		treatmentAcceptanceDoctorFullName,
		setTreatmentAcceptanceDoctorFullName,
		treatmentAcceptanceAcceptedAt,
		setTreatmentAcceptanceAcceptedAt,
		treatmentAcceptanceQuestionsAnswered,
		setTreatmentAcceptanceQuestionsAnswered,
		treatmentAcceptanceAlternativesUnderstood,
		setTreatmentAcceptanceAlternativesUnderstood,
		treatmentAcceptanceCostChangeUnderstood,
		setTreatmentAcceptanceCostChangeUnderstood,
		treatmentAcceptanceRevisionAcknowledged,
		setTreatmentAcceptanceRevisionAcknowledged,

		// Clinical Record Extract / Anamnesis / Objective Status
		recordExtractPeriodStart,
		setRecordExtractPeriodStart,
		recordExtractPeriodEnd,
		setRecordExtractPeriodEnd,
		recordExtractSourceVisitIds,
		setRecordExtractSourceVisitIds,
		recordExtractComplaintAndAnamnesis,
		setRecordExtractComplaintAndAnamnesis,
		recordExtractObjectiveStatus,
		setRecordExtractObjectiveStatus,
		recordExtractDiagnosis,
		setRecordExtractDiagnosis,
		recordExtractTreatmentProvided,
		setRecordExtractTreatmentProvided,
		recordExtractRecommendations,
		setRecordExtractRecommendations,
		recordExtractDoctorFullName,
		setRecordExtractDoctorFullName,
		recordExtractRecipientFullName,
		setRecordExtractRecipientFullName,
		recordExtractRecipientAuthority,
		setRecordExtractRecipientAuthority,
		recordExtractIssuedAt,
		setRecordExtractIssuedAt,
		recordExtractPreparedFromSignedRecords,
		setRecordExtractPreparedFromSignedRecords,
		recordExtractThirdPartyDataChecked,
		setRecordExtractThirdPartyDataChecked,

		// Post Visit Care Plan
		postVisitCareTopic,
		setPostVisitCareTopic,
		postVisitProcedureName,
		setPostVisitProcedureName,
		postVisitToothOrArea,
		setPostVisitToothOrArea,
		postVisitPerformedAt,
		setPostVisitPerformedAt,
		postVisitDoctorFullName,
		setPostVisitDoctorFullName,
		postVisitManualEdited,
		setPostVisitManualEdited,
		postVisitPresetFeedback,
		setPostVisitPresetFeedback,
		postVisitAllowedAfter,
		setPostVisitAllowedAfter,
		postVisitRestrictions,
		setPostVisitRestrictions,
		postVisitMedicationAndRinsePlan,
		setPostVisitMedicationAndRinsePlan,
		postVisitHygieneInstructions,
		setPostVisitHygieneInstructions,
		postVisitNutritionInstructions,
		setPostVisitNutritionInstructions,
		postVisitUrgentWarningSigns,
		setPostVisitUrgentWarningSigns,
		postVisitFollowUpAt,
		setPostVisitFollowUpAt,
		postVisitClinicContactInstruction,
		setPostVisitClinicContactInstruction,
		postVisitTelegramSummary,
		setPostVisitTelegramSummary,
		postVisitPrintedCopyReceived,
		setPostVisitPrintedCopyReceived,
		postVisitUrgentSignsUnderstood,
		setPostVisitUrgentSignsUnderstood,
		postVisitTelegramSafe,
		setPostVisitTelegramSafe,
	} = useDocumentStore(useShallow((s) => ({ clinicalToothRowsText: s.clinicalToothRowsText, setClinicalToothRowsText: s.setClinicalToothRowsText, treatmentPlanClinicalReason: s.treatmentPlanClinicalReason, setTreatmentPlanClinicalReason: s.setTreatmentPlanClinicalReason, treatmentPlanDiagnosisSummary: s.treatmentPlanDiagnosisSummary, setTreatmentPlanDiagnosisSummary: s.setTreatmentPlanDiagnosisSummary, treatmentPlanTeethOrArea: s.treatmentPlanTeethOrArea, setTreatmentPlanTeethOrArea: s.setTreatmentPlanTeethOrArea, treatmentPlanGoals: s.treatmentPlanGoals, setTreatmentPlanGoals: s.setTreatmentPlanGoals, treatmentPlanStages: s.treatmentPlanStages, setTreatmentPlanStages: s.setTreatmentPlanStages, treatmentPlanEstimatedTotalRub: s.treatmentPlanEstimatedTotalRub, setTreatmentPlanEstimatedTotalRub: s.setTreatmentPlanEstimatedTotalRub, treatmentPlanAlternatives: s.treatmentPlanAlternatives, setTreatmentPlanAlternatives: s.setTreatmentPlanAlternatives, treatmentPlanRisks: s.treatmentPlanRisks, setTreatmentPlanRisks: s.setTreatmentPlanRisks, treatmentPlanPrognosis: s.treatmentPlanPrognosis, setTreatmentPlanPrognosis: s.setTreatmentPlanPrognosis, treatmentPlanControlPlan: s.treatmentPlanControlPlan, setTreatmentPlanControlPlan: s.setTreatmentPlanControlPlan, treatmentPlanDoctorFullName: s.treatmentPlanDoctorFullName, setTreatmentPlanDoctorFullName: s.setTreatmentPlanDoctorFullName, treatmentPlanPlannedAt: s.treatmentPlanPlannedAt, setTreatmentPlanPlannedAt: s.setTreatmentPlanPlannedAt, treatmentPlanQuestionsAnswered: s.treatmentPlanQuestionsAnswered, setTreatmentPlanQuestionsAnswered: s.setTreatmentPlanQuestionsAnswered, treatmentPlanSeparateConsentAcknowledged: s.treatmentPlanSeparateConsentAcknowledged, setTreatmentPlanSeparateConsentAcknowledged: s.setTreatmentPlanSeparateConsentAcknowledged, treatmentPlanNewApprovalAcknowledged: s.treatmentPlanNewApprovalAcknowledged, setTreatmentPlanNewApprovalAcknowledged: s.setTreatmentPlanNewApprovalAcknowledged, treatmentAcceptanceVariant: s.treatmentAcceptanceVariant, setTreatmentAcceptanceVariant: s.setTreatmentAcceptanceVariant, treatmentAcceptanceClinicalGoal: s.treatmentAcceptanceClinicalGoal, setTreatmentAcceptanceClinicalGoal: s.setTreatmentAcceptanceClinicalGoal, treatmentAcceptanceDiagnosisSummary: s.treatmentAcceptanceDiagnosisSummary, setTreatmentAcceptanceDiagnosisSummary: s.setTreatmentAcceptanceDiagnosisSummary, treatmentAcceptanceTeethOrArea: s.treatmentAcceptanceTeethOrArea, setTreatmentAcceptanceTeethOrArea: s.setTreatmentAcceptanceTeethOrArea, treatmentAcceptanceStages: s.treatmentAcceptanceStages, setTreatmentAcceptanceStages: s.setTreatmentAcceptanceStages, treatmentAcceptanceEstimatedTotalRub: s.treatmentAcceptanceEstimatedTotalRub, setTreatmentAcceptanceEstimatedTotalRub: s.setTreatmentAcceptanceEstimatedTotalRub, treatmentAcceptanceEstimateValidUntil: s.treatmentAcceptanceEstimateValidUntil, setTreatmentAcceptanceEstimateValidUntil: s.setTreatmentAcceptanceEstimateValidUntil, treatmentAcceptancePaymentTerms: s.treatmentAcceptancePaymentTerms, setTreatmentAcceptancePaymentTerms: s.setTreatmentAcceptancePaymentTerms, treatmentAcceptanceRejectedAlternatives: s.treatmentAcceptanceRejectedAlternatives, setTreatmentAcceptanceRejectedAlternatives: s.setTreatmentAcceptanceRejectedAlternatives, treatmentAcceptanceRisks: s.treatmentAcceptanceRisks, setTreatmentAcceptanceRisks: s.setTreatmentAcceptanceRisks, treatmentAcceptanceWarrantyTerms: s.treatmentAcceptanceWarrantyTerms, setTreatmentAcceptanceWarrantyTerms: s.setTreatmentAcceptanceWarrantyTerms, treatmentAcceptanceDoctorFullName: s.treatmentAcceptanceDoctorFullName, setTreatmentAcceptanceDoctorFullName: s.setTreatmentAcceptanceDoctorFullName, treatmentAcceptanceAcceptedAt: s.treatmentAcceptanceAcceptedAt, setTreatmentAcceptanceAcceptedAt: s.setTreatmentAcceptanceAcceptedAt, treatmentAcceptanceQuestionsAnswered: s.treatmentAcceptanceQuestionsAnswered, setTreatmentAcceptanceQuestionsAnswered: s.setTreatmentAcceptanceQuestionsAnswered, treatmentAcceptanceAlternativesUnderstood: s.treatmentAcceptanceAlternativesUnderstood, setTreatmentAcceptanceAlternativesUnderstood: s.setTreatmentAcceptanceAlternativesUnderstood, treatmentAcceptanceCostChangeUnderstood: s.treatmentAcceptanceCostChangeUnderstood, setTreatmentAcceptanceCostChangeUnderstood: s.setTreatmentAcceptanceCostChangeUnderstood, treatmentAcceptanceRevisionAcknowledged: s.treatmentAcceptanceRevisionAcknowledged, setTreatmentAcceptanceRevisionAcknowledged: s.setTreatmentAcceptanceRevisionAcknowledged, recordExtractPeriodStart: s.recordExtractPeriodStart, setRecordExtractPeriodStart: s.setRecordExtractPeriodStart, recordExtractPeriodEnd: s.recordExtractPeriodEnd, setRecordExtractPeriodEnd: s.setRecordExtractPeriodEnd, recordExtractSourceVisitIds: s.recordExtractSourceVisitIds, setRecordExtractSourceVisitIds: s.setRecordExtractSourceVisitIds, recordExtractComplaintAndAnamnesis: s.recordExtractComplaintAndAnamnesis, setRecordExtractComplaintAndAnamnesis: s.setRecordExtractComplaintAndAnamnesis, recordExtractObjectiveStatus: s.recordExtractObjectiveStatus, setRecordExtractObjectiveStatus: s.setRecordExtractObjectiveStatus, recordExtractDiagnosis: s.recordExtractDiagnosis, setRecordExtractDiagnosis: s.setRecordExtractDiagnosis, recordExtractTreatmentProvided: s.recordExtractTreatmentProvided, setRecordExtractTreatmentProvided: s.setRecordExtractTreatmentProvided, recordExtractRecommendations: s.recordExtractRecommendations, setRecordExtractRecommendations: s.setRecordExtractRecommendations, recordExtractDoctorFullName: s.recordExtractDoctorFullName, setRecordExtractDoctorFullName: s.setRecordExtractDoctorFullName, recordExtractRecipientFullName: s.recordExtractRecipientFullName, setRecordExtractRecipientFullName: s.setRecordExtractRecipientFullName, recordExtractRecipientAuthority: s.recordExtractRecipientAuthority, setRecordExtractRecipientAuthority: s.setRecordExtractRecipientAuthority, recordExtractIssuedAt: s.recordExtractIssuedAt, setRecordExtractIssuedAt: s.setRecordExtractIssuedAt, recordExtractPreparedFromSignedRecords: s.recordExtractPreparedFromSignedRecords, setRecordExtractPreparedFromSignedRecords: s.setRecordExtractPreparedFromSignedRecords, recordExtractThirdPartyDataChecked: s.recordExtractThirdPartyDataChecked, setRecordExtractThirdPartyDataChecked: s.setRecordExtractThirdPartyDataChecked, postVisitCareTopic: s.postVisitCareTopic, setPostVisitCareTopic: s.setPostVisitCareTopic, postVisitProcedureName: s.postVisitProcedureName, setPostVisitProcedureName: s.setPostVisitProcedureName, postVisitToothOrArea: s.postVisitToothOrArea, setPostVisitToothOrArea: s.setPostVisitToothOrArea, postVisitPerformedAt: s.postVisitPerformedAt, setPostVisitPerformedAt: s.setPostVisitPerformedAt, postVisitDoctorFullName: s.postVisitDoctorFullName, setPostVisitDoctorFullName: s.setPostVisitDoctorFullName, postVisitManualEdited: s.postVisitManualEdited, setPostVisitManualEdited: s.setPostVisitManualEdited, postVisitPresetFeedback: s.postVisitPresetFeedback, setPostVisitPresetFeedback: s.setPostVisitPresetFeedback, postVisitAllowedAfter: s.postVisitAllowedAfter, setPostVisitAllowedAfter: s.setPostVisitAllowedAfter, postVisitRestrictions: s.postVisitRestrictions, setPostVisitRestrictions: s.setPostVisitRestrictions, postVisitMedicationAndRinsePlan: s.postVisitMedicationAndRinsePlan, setPostVisitMedicationAndRinsePlan: s.setPostVisitMedicationAndRinsePlan, postVisitHygieneInstructions: s.postVisitHygieneInstructions, setPostVisitHygieneInstructions: s.setPostVisitHygieneInstructions, postVisitNutritionInstructions: s.postVisitNutritionInstructions, setPostVisitNutritionInstructions: s.setPostVisitNutritionInstructions, postVisitUrgentWarningSigns: s.postVisitUrgentWarningSigns, setPostVisitUrgentWarningSigns: s.setPostVisitUrgentWarningSigns, postVisitFollowUpAt: s.postVisitFollowUpAt, setPostVisitFollowUpAt: s.setPostVisitFollowUpAt, postVisitClinicContactInstruction: s.postVisitClinicContactInstruction, setPostVisitClinicContactInstruction: s.setPostVisitClinicContactInstruction, postVisitTelegramSummary: s.postVisitTelegramSummary, setPostVisitTelegramSummary: s.setPostVisitTelegramSummary, postVisitPrintedCopyReceived: s.postVisitPrintedCopyReceived, setPostVisitPrintedCopyReceived: s.setPostVisitPrintedCopyReceived, postVisitUrgentSignsUnderstood: s.postVisitUrgentSignsUnderstood, setPostVisitUrgentSignsUnderstood: s.setPostVisitUrgentSignsUnderstood, postVisitTelegramSafe: s.postVisitTelegramSafe, setPostVisitTelegramSafe: s.setPostVisitTelegramSafe })));

	const applyPostVisitCarePreset = (topic: PostVisitCareTopic) => {
		const preset = postVisitCarePresets[topic];
		if (!preset) return;
		setPostVisitCareTopic(topic);
		setPostVisitProcedureName(preset.procedureName);
		setPostVisitAllowedAfter(preset.allowedAfter);
		setPostVisitRestrictions(preset.temporaryRestrictions);
		setPostVisitMedicationAndRinsePlan(preset.medicationAndRinsePlan);
		setPostVisitHygieneInstructions(preset.hygieneInstructions);
		setPostVisitNutritionInstructions(preset.nutritionInstructions);
		setPostVisitUrgentWarningSigns(preset.urgentWarningSigns);
		setPostVisitFollowUpAt(preset.plannedFollowUpAt);
		setPostVisitTelegramSummary(preset.telegramSummary);
		setPostVisitManualEdited(false);
	};

	const resetClinicalVisitForm = () => {
		setClinicalToothRowsText("");
		setTreatmentPlanClinicalReason("");
		setTreatmentPlanDiagnosisSummary("");
		setTreatmentPlanTeethOrArea("");
		setTreatmentPlanGoals("");
		setTreatmentPlanStages("");
		setTreatmentPlanEstimatedTotalRub("");
		setTreatmentPlanAlternatives("");
		setTreatmentPlanRisks("");
		setTreatmentPlanPrognosis("");
		setTreatmentPlanControlPlan("");
		setTreatmentPlanDoctorFullName("");
		setTreatmentPlanPlannedAt("");
		setTreatmentPlanQuestionsAnswered(false);
		setTreatmentPlanSeparateConsentAcknowledged(false);
		setTreatmentPlanNewApprovalAcknowledged(false);
	};

	const toggleClinicalRule = async (_rule: { id?: string; active?: boolean } | string | unknown) => {};

	return {
		// Odontogram Surface Option
		odontogramUseSurfaces,
		setOdontogramUseSurfaces,
		odontogramViewMode,
		setOdontogramViewMode,
		toggleClinicalRule,

		// Treatment Plan & Clinical Tooth Rows
		clinicalToothRowsText,
		setClinicalToothRowsText,
		treatmentPlanClinicalReason,
		setTreatmentPlanClinicalReason,
		treatmentPlanDiagnosisSummary,
		setTreatmentPlanDiagnosisSummary,
		treatmentPlanTeethOrArea,
		setTreatmentPlanTeethOrArea,
		treatmentPlanGoals,
		setTreatmentPlanGoals,
		treatmentPlanStages,
		setTreatmentPlanStages,
		treatmentPlanEstimatedTotalRub,
		setTreatmentPlanEstimatedTotalRub,
		treatmentPlanAlternatives,
		setTreatmentPlanAlternatives,
		treatmentPlanRisks,
		setTreatmentPlanRisks,
		treatmentPlanPrognosis,
		setTreatmentPlanPrognosis,
		treatmentPlanControlPlan,
		setTreatmentPlanControlPlan,
		treatmentPlanDoctorFullName,
		setTreatmentPlanDoctorFullName,
		treatmentPlanPlannedAt,
		setTreatmentPlanPlannedAt,
		treatmentPlanQuestionsAnswered,
		setTreatmentPlanQuestionsAnswered,
		treatmentPlanSeparateConsentAcknowledged,
		setTreatmentPlanSeparateConsentAcknowledged,
		treatmentPlanNewApprovalAcknowledged,
		setTreatmentPlanNewApprovalAcknowledged,

		// Treatment Acceptance
		treatmentAcceptanceVariant,
		setTreatmentAcceptanceVariant,
		treatmentAcceptanceClinicalGoal,
		setTreatmentAcceptanceClinicalGoal,
		treatmentAcceptanceDiagnosisSummary,
		setTreatmentAcceptanceDiagnosisSummary,
		treatmentAcceptanceTeethOrArea,
		setTreatmentAcceptanceTeethOrArea,
		treatmentAcceptanceStages,
		setTreatmentAcceptanceStages,
		treatmentAcceptanceEstimatedTotalRub,
		setTreatmentAcceptanceEstimatedTotalRub,
		treatmentAcceptanceEstimateValidUntil,
		setTreatmentAcceptanceEstimateValidUntil,
		treatmentAcceptancePaymentTerms,
		setTreatmentAcceptancePaymentTerms,
		treatmentAcceptanceRejectedAlternatives,
		setTreatmentAcceptanceRejectedAlternatives,
		treatmentAcceptanceRisks,
		setTreatmentAcceptanceRisks,
		treatmentAcceptanceWarrantyTerms,
		setTreatmentAcceptanceWarrantyTerms,
		treatmentAcceptanceDoctorFullName,
		setTreatmentAcceptanceDoctorFullName,
		treatmentAcceptanceAcceptedAt,
		setTreatmentAcceptanceAcceptedAt,
		treatmentAcceptanceQuestionsAnswered,
		setTreatmentAcceptanceQuestionsAnswered,
		treatmentAcceptanceAlternativesUnderstood,
		setTreatmentAcceptanceAlternativesUnderstood,
		treatmentAcceptanceCostChangeUnderstood,
		setTreatmentAcceptanceCostChangeUnderstood,
		treatmentAcceptanceRevisionAcknowledged,
		setTreatmentAcceptanceRevisionAcknowledged,

		// Clinical Record Extract / Anamnesis / Objective Status
		recordExtractPeriodStart,
		setRecordExtractPeriodStart,
		recordExtractPeriodEnd,
		setRecordExtractPeriodEnd,
		recordExtractSourceVisitIds,
		setRecordExtractSourceVisitIds,
		recordExtractComplaintAndAnamnesis,
		setRecordExtractComplaintAndAnamnesis,
		recordExtractComplaintAndAnamnesisValue: recordExtractComplaintAndAnamnesis,
		setRecordExtractComplaintAndAnamnesisValue:
			setRecordExtractComplaintAndAnamnesis,
		recordExtractObjectiveStatus,
		setRecordExtractObjectiveStatus,
		recordExtractObjectiveStatusValue: recordExtractObjectiveStatus,
		setRecordExtractObjectiveStatusValue: setRecordExtractObjectiveStatus,
		recordExtractDiagnosis,
		setRecordExtractDiagnosis,
		recordExtractDiagnosisValue: recordExtractDiagnosis,
		setRecordExtractDiagnosisValue: setRecordExtractDiagnosis,
		recordExtractTreatmentProvided,
		setRecordExtractTreatmentProvided,
		recordExtractTreatmentProvidedValue: recordExtractTreatmentProvided,
		setRecordExtractTreatmentProvidedValue: setRecordExtractTreatmentProvided,
		recordExtractRecommendations,
		setRecordExtractRecommendations,
		recordExtractDoctorFullName,
		setRecordExtractDoctorFullName,
		recordExtractRecipientFullName,
		setRecordExtractRecipientFullName,
		recordExtractRecipientAuthority,
		setRecordExtractRecipientAuthority,
		recordExtractIssuedAt,
		setRecordExtractIssuedAt,
		recordExtractPreparedFromSignedRecords,
		setRecordExtractPreparedFromSignedRecords,
		recordExtractThirdPartyDataChecked,
		setRecordExtractThirdPartyDataChecked,

		// Post Visit Care Plan
		postVisitCareTopic,
		setPostVisitCareTopic,
		postVisitProcedureName,
		setPostVisitProcedureName,
		postVisitToothOrArea,
		setPostVisitToothOrArea,
		postVisitPerformedAt,
		setPostVisitPerformedAt,
		postVisitDoctorFullName,
		setPostVisitDoctorFullName,
		postVisitManualEdited,
		setPostVisitManualEdited,
		postVisitPresetFeedback,
		setPostVisitPresetFeedback,
		postVisitAllowedAfter,
		setPostVisitAllowedAfter,
		postVisitRestrictions,
		setPostVisitRestrictions,
		postVisitMedicationAndRinsePlan,
		setPostVisitMedicationAndRinsePlan,
		postVisitHygieneInstructions,
		setPostVisitHygieneInstructions,
		postVisitNutritionInstructions,
		setPostVisitNutritionInstructions,
		postVisitUrgentWarningSigns,
		setPostVisitUrgentWarningSigns,
		postVisitFollowUpAt,
		setPostVisitFollowUpAt,
		postVisitClinicContactInstruction,
		setPostVisitClinicContactInstruction,
		postVisitTelegramSummary,
		setPostVisitTelegramSummary,
		postVisitPrintedCopyReceived,
		setPostVisitPrintedCopyReceived,
		postVisitUrgentSignsUnderstood,
		setPostVisitUrgentSignsUnderstood,
		postVisitTelegramSafe,
		setPostVisitTelegramSafe,

		// Helper Functions
		applyPostVisitCarePreset,
		resetClinicalVisitForm,
	};
}

export type UseClinicalVisitLogicReturn = ReturnType<
	typeof useClinicalVisitLogic
>;

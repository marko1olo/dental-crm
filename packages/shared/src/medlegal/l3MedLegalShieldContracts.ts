import { z } from "zod";
import { toExactKopecks } from "../money.js";
import {
	DISPUTE_BASIS_CODES,
	DISPUTE_DOMAIN_IDS,
} from "./disputeDomainProfiles.js";
import {
	normalizeFdiToothCode,
	PUBLIC_REVIEW_PLATFORMS,
} from "./reclamationMedLegalHelpers.js";

export const EXTENDED_WARRANTY_STATUSES = [
	"active",
	"extended_active",
	"extended_suspended_checkup_missed",
	"expired",
	"not_applicable",
] as const;
export type ExtendedWarrantyStatus = (typeof EXTENDED_WARRANTY_STATUSES)[number];

export const WARRANTY_CHECKUP_CYCLE_STATUSES = [
	"scheduled",
	"notified_1",
	"notified_2",
	"completed_on_time",
	"grace_period",
	"missed_confirmed",
] as const;
export type WarrantyCheckupCycleStatus =
	(typeof WARRANTY_CHECKUP_CYCLE_STATUSES)[number];

export const WARRANTY_CLAIM_STATUSES = [
	"opened",
	"vkk_review",
	"rework_assigned",
	"resolved_reworked",
	"resolved_refunded",
	"rejected_patient_fault",
	"closed",
] as const;
export type WarrantyClaimStatus = (typeof WARRANTY_CLAIM_STATUSES)[number];

export const WARRANTY_CLAIM_RESPONSIBILITY = [
	"original_doctor_fault",
	"lab_fault",
	"material_defect",
	"clinic_system_fault",
	"patient_noncompliance",
	"undetermined",
] as const;
export type WarrantyClaimResponsibility =
	(typeof WARRANTY_CLAIM_RESPONSIBILITY)[number];

export const createWarrantyClaimBodySchema = z
	.object({
		certificateId: z.string().uuid().nullable().optional(),
		patientId: z.string().uuid(),
		visitId: z.string().uuid().nullable().optional(),
		toothNumberFdi: z.number().int().min(11).max(85).nullable().optional(),
		defectDescription: z.string().trim().min(5).max(4000),
		responsibility: z
			.enum(WARRANTY_CLAIM_RESPONSIBILITY)
			.default("undetermined"),
		originalDoctorId: z.string().uuid().nullable().optional(),
		reworkDoctorId: z.string().uuid().nullable().optional(),
		labOrderId: z.string().uuid().nullable().optional(),
		materialLossKopecks: z.number().int().min(0).default(0),
		labRemakeCostKopecks: z.number().int().min(0).default(0),
		clawbackCandidateKopecks: z.number().int().min(0).default(0),
		applyClawback: z.boolean().default(false),
		reason: z.string().trim().max(1000).nullable().optional(),
	})
	.strict();
export type CreateWarrantyClaimBody = z.infer<
	typeof createWarrantyClaimBodySchema
>;

export const checkupCycleNoticeBodySchema = z
	.object({
		noticeStage: z.enum(["notice_1_t14d", "notice_2_t7d"]),
		channel: z
			.enum(["sms", "whatsapp", "telegram", "vk", "max"])
			.default("sms"),
	})
	.strict();
export type CheckupCycleNoticeBody = z.infer<typeof checkupCycleNoticeBodySchema>;

export const checkupCycleCompleteBodySchema = z
	.object({
		completedVisitId: z.string().uuid().nullable().optional(),
		notes: z.string().trim().max(1000).nullable().optional(),
	})
	.strict();
export type CheckupCycleCompleteBody = z.infer<
	typeof checkupCycleCompleteBodySchema
>;

export const evaluateWarrantyMissBodySchema = z
	.object({
		notes: z.string().trim().max(1000).nullable().optional(),
	})
	.strict();
export type EvaluateWarrantyMissBody = z.infer<
	typeof evaluateWarrantyMissBodySchema
>;

export const vkkInvitationBodySchema = z
	.object({
		commissionDateIso: z.string().datetime({ offset: true }),
		locationText: z.string().trim().min(3).max(500).optional(),
		commissionMembers: z.array(z.string().trim().min(2).max(160)).max(12).optional(),
		agendaNotes: z.string().trim().max(2000).optional(),
		sendChannel: z
			.enum(["sms", "email", "portal", "paper_print"])
			.default("sms"),
	})
	.strict();
export type VkkInvitationBody = z.infer<typeof vkkInvitationBodySchema>;

export const RECLAMATION_OUTCOME_STATUSES = [
	"resolved",
	"denied_awaiting_reaction",
	"escalated_regulator",
	"escalated_court",
] as const;
export type ReclamationOutcomeStatus = (typeof RECLAMATION_OUTCOME_STATUSES)[number];

export const formalResponseBodySchema = z
	.object({
		decision: z.enum([
			"satisfied",
			"partially_satisfied",
			"denied",
			"mediation_proposed",
		]),
		responseText: z.string().trim().min(10).max(8000),
		refundApprovedKopecks: z.number().int().min(0).default(0),
		reworkOffered: z.boolean().default(false),
		reworkDoctorHandover: z.boolean().default(false),
		domainId: z.enum(DISPUTE_DOMAIN_IDS).optional(),
		disputeBasis: z.enum(DISPUTE_BASIS_CODES).optional(),
		sendChannel: z
			.enum(["sms", "email", "portal", "paper_print"])
			.default("paper_print"),
		outcomeStatus: z.enum(RECLAMATION_OUTCOME_STATUSES).optional(),
		patientNoShowAct: z.boolean().default(false),
		rpoTrackingNumber: z.string().trim().max(64).optional(),
	})
	.strict();
export type FormalResponseBody = z.infer<typeof formalResponseBodySchema>;

export const reclamationIntakeUpdateSchema = z
	.object({
		domainId: z.enum(DISPUTE_DOMAIN_IDS).optional(),
		disputeBasis: z.enum(DISPUTE_BASIS_CODES).optional(),
		targetTeeth: z
			.array(
				z
					.string()
					.trim()
					.min(2)
					.max(4)
					.refine((val) => normalizeFdiToothCode(val) !== null, {
						message: "Укажите корректный номер зуба FDI (например, 16 или 1.6).",
					}),
			)
			.max(32)
			.optional(),
		claimedAmountKopecks: z.number().int().min(0).optional(),
		requestedEmkExtract: z.boolean().optional(),
		outcomeStatus: z.enum(RECLAMATION_OUTCOME_STATUSES).optional(),
		patientNoShowAct: z.boolean().optional(),
		rpoTrackingNumber: z.string().trim().max(64).optional(),
	})
	.strict();
export type ReclamationIntakeUpdate = z.infer<
	typeof reclamationIntakeUpdateSchema
>;

export const VKK_COMMISSION_ROLES = [
	"chair",
	"deputy",
	"member",
	"secretary",
] as const;
export type VkkCommissionRole = (typeof VKK_COMMISSION_ROLES)[number];

export const vkkCommissionMemberSchema = z
	.object({
		name: z.string().trim().min(2).max(200),
		roleInCommission: z.enum(VKK_COMMISSION_ROLES),
		doctorId: z.string().uuid().nullable().optional(),
	})
	.strict();
export type VkkCommissionMemberInput = z.infer<typeof vkkCommissionMemberSchema>;

export const vkkProtocolGenerateBodySchema = z
	.object({
		domainId: z.enum(DISPUTE_DOMAIN_IDS).default("therapy_endo"),
		disputeBasis: z.enum(DISPUTE_BASIS_CODES).default("quality_claim"),
		targetTeeth: z
			.array(
				z
					.string()
					.trim()
					.min(2)
					.max(4)
					.refine((val) => normalizeFdiToothCode(val) !== null, {
						message: "Укажите корректный номер зуба FDI (например, 16 или 1.6).",
					}),
			)
			.max(32)
			.default([]),
		claimedAmountKopecks: z.number().int().min(0).optional(),
		requestedEmkExtract: z.boolean().default(false),
		commissionMembers: z.array(vkkCommissionMemberSchema).min(3).max(15),
		speakerDoctorId: z.string().uuid().nullable().optional(),
		speakerDoctorName: z.string().trim().min(2).max(200).optional(),
		icd10Codes: z.array(z.string().trim().min(2).max(16)).max(20).default([]),
		rpoTrackingNumber: z.string().trim().max(64).optional(),
		agendaNotes: z.string().trim().max(2000).optional(),
		patientNoShowAct: z.boolean().default(false),
		labFaultSuspected: z.boolean().default(false),
		requesterRole: z.enum(["patient", "legal_representative"]).default("patient"),
		representativeDocumentRef: z.string().trim().max(240).optional(),
		issueImmediately: z.boolean().default(true),
	})
	.strict();
export type VkkProtocolGenerateBody = z.infer<
	typeof vkkProtocolGenerateBodySchema
>;

export const medicalExtractIssueBodySchema = z
	.object({
		includeImagingLinks: z.boolean().default(true),
		deliveryMethod: z
			.enum(["hand_receipt", "registered_mail", "portal"])
			.default("hand_receipt"),
		requesterRole: z.enum(["patient", "legal_representative"]).default("patient"),
		recipientRepresentative: z.string().trim().max(200).optional(),
		representativeDocumentRef: z.string().trim().max(240).optional(),
		rpoTrackingNumber: z.string().trim().max(64).optional(),
		scopeDescription: z.string().trim().max(1000).optional(),
	})
	.strict();
export type MedicalExtractIssueBody = z.infer<
	typeof medicalExtractIssueBodySchema
>;

export const publicReviewReplyBodySchema = z
	.object({
		platform: z.enum(PUBLIC_REVIEW_PLATFORMS).default("prodoctorov"),
		draftText: z.string().trim().min(10).max(4000),
		clinicContactChannel: z.string().trim().max(200).optional(),
		rejectOnViolation: z.boolean().default(false),
	})
	.strict();
export type PublicReviewReplyBody = z.infer<typeof publicReviewReplyBodySchema>;

export const ORTHO_HANDOVER_TYPES = [
	"doctor_transfer",
	"clinic_transfer_art32_zozpp",
	"patient_termination_art32_zozpp",
] as const;
export type OrthoHandoverType = (typeof ORTHO_HANDOVER_TYPES)[number];

export const orthoHandoverClinicalSnapshotSchema = z
	.object({
		angleClass: z.string().trim().max(80).nullable().optional(),
		stageLabel: z.string().trim().max(160).nullable().optional(),
		archwireTop: z.string().trim().max(120).nullable().optional(),
		archwireBottom: z.string().trim().max(120).nullable().optional(),
		elasticsScheme: z.string().trim().max(240).nullable().optional(),
		activatedMilestonesCount: z.number().int().min(0).default(0),
		remainingMilestonesCount: z.number().int().min(0).default(0),
		notes: z.string().trim().max(2000).nullable().optional(),
	})
	.strict();

export const createOrthodonticHandoverActBodySchema = z
	.object({
		courseId: z.string().uuid(),
		reason: z.string().trim().min(3).max(2000),
		handoverType: z.enum(ORTHO_HANDOVER_TYPES),
		newDoctorId: z.string().uuid().nullable().optional(),
		targetClinicName: z.string().trim().max(255).nullable().optional(),
		clinicalSnapshot: orthoHandoverClinicalSnapshotSchema,
		totalCoursePriceKopecks: z.number().int().min(0).optional(),
		totalPaidKopecks: z.number().int().min(0).optional(),
		incurredActualCostKopecks: z.number().int().min(0),
		doctorEarnedKopecks: z.number().int().min(0),
		doctorAlreadyPaidKopecks: z.number().int().min(0).default(0),
		newDoctorPoolKopecks: z.number().int().min(0).optional(),
	})
	.strict();
export type CreateOrthodonticHandoverActBody = z.infer<
	typeof createOrthodonticHandoverActBodySchema
>;

export interface OrthoHandoverFinancialBreakdown {
	readonly totalCoursePriceKopecks: number;
	readonly totalPaidKopecks: number;
	readonly incurredActualCostKopecks: number;
	readonly doctorEarnedKopecks: number;
	readonly doctorAlreadyPaidKopecks: number;
	readonly refundDueToPatientKopecks: number;
	readonly patientAdditionalDueKopecks: number;
	readonly doctorClawbackOrHoldKopecks: number;
	readonly unearnedAdvanceBalanceKopecks: number;
	readonly newDoctorPoolKopecks: number;
}

export function calculateOrthoHandoverFinancials(input: {
	totalCoursePriceKopecks: number;
	totalPaidKopecks: number;
	incurredActualCostKopecks: number;
	doctorEarnedKopecks: number;
	doctorAlreadyPaidKopecks?: number | undefined;
	newDoctorPoolKopecks?: number | undefined;
}): OrthoHandoverFinancialBreakdown {
	const totalCoursePrice = toExactKopecks(input.totalCoursePriceKopecks);
	const totalPaid = toExactKopecks(input.totalPaidKopecks);
	const incurredActualCost = toExactKopecks(input.incurredActualCostKopecks);
	const doctorEarned = toExactKopecks(input.doctorEarnedKopecks);
	const doctorAlreadyPaid = toExactKopecks(
		input.doctorAlreadyPaidKopecks ?? 0,
	);

	const paidBig = BigInt(totalPaid);
	const incurredBig = BigInt(incurredActualCost);
	const refundBig = paidBig > incurredBig ? paidBig - incurredBig : 0n;
	const additionalDueBig = incurredBig > paidBig ? incurredBig - paidBig : 0n;
	const earnedBig = BigInt(doctorEarned);
	const alreadyPaidBig = BigInt(doctorAlreadyPaid);
	const doctorClawbackBig =
		alreadyPaidBig > earnedBig ? alreadyPaidBig - earnedBig : 0n;
	const unearnedAdvanceBig = refundBig;
	const computedPoolBig =
		BigInt(totalCoursePrice) > incurredBig
			? BigInt(totalCoursePrice) - incurredBig
			: 0n;
	const newDoctorPool =
		input.newDoctorPoolKopecks !== undefined
			? toExactKopecks(input.newDoctorPoolKopecks)
			: Number(computedPoolBig);

	return {
		totalCoursePriceKopecks: totalCoursePrice,
		totalPaidKopecks: totalPaid,
		incurredActualCostKopecks: incurredActualCost,
		doctorEarnedKopecks: doctorEarned,
		doctorAlreadyPaidKopecks: doctorAlreadyPaid,
		refundDueToPatientKopecks: Number(refundBig),
		patientAdditionalDueKopecks: Number(additionalDueBig),
		doctorClawbackOrHoldKopecks: Number(doctorClawbackBig),
		unearnedAdvanceBalanceKopecks: Number(unearnedAdvanceBig),
		newDoctorPoolKopecks: newDoctorPool,
	};
}

export function canSuspendExtendedWarrantyForMissedCheckup(input: {
	deliveredServiceNoticesCount: number;
	completedAt: Date | string | null | undefined;
	windowEndDate: Date | string;
	now?: Date | undefined;
}): { eligibleToSuspend: boolean; reason: string } {
	if (input.completedAt) {
		return {
			eligibleToSuspend: false,
			reason: "Профосмотр уже пройден в текущем цикле.",
		};
	}
	const now = input.now ?? new Date();
	const windowEnd =
		input.windowEndDate instanceof Date
			? input.windowEndDate
			: new Date(input.windowEndDate);
	if (Number.isNaN(windowEnd.getTime()) || now.getTime() <= windowEnd.getTime()) {
		return {
			eligibleToSuspend: false,
			reason: "Окно профосмотра ещё не истекло.",
		};
	}
	if (input.deliveredServiceNoticesCount < 2) {
		return {
			eligibleToSuspend: false,
			reason:
				"Для приостановки расширенной гарантии требуется минимум 2 подтверждённых сервисных уведомления (T-14д и T-7д). Базовая гарантия по ЗоЗПП сохраняется в полном объёме.",
		};
	}
	return {
		eligibleToSuspend: true,
		reason:
			"Подтверждены >=2 доставленных сервисных уведомления при истёкшем окне профосмотра. Приостановлена только расширенная гарантия; базовая гарантия остаётся активной.",
	};
}

export const EMK_COPY_URGENCY = ["standard_30d", "urgent_1bd"] as const;
export type EmkCopyUrgency = (typeof EMK_COPY_URGENCY)[number];

export const EMK_COPY_FORMATS = [
	"pdf_bundle",
	"dicom_plus_pdf",
	"paper_certified",
	"portal_download",
] as const;
export type EmkCopyFormat = (typeof EMK_COPY_FORMATS)[number];

export const EMK_COPY_STATUSES = [
	"requested",
	"assembling",
	"ready",
	"issued",
	"rejected",
] as const;
export type EmkCopyStatus = (typeof EMK_COPY_STATUSES)[number];

export const EMK_REQUESTER_KINDS = [
	"patient",
	"legal_representative",
	"court_inquiry",
	"insurer_dms",
	"prosecutor_roszdravnadzor",
] as const;
export type EmkRequesterKind = (typeof EMK_REQUESTER_KINDS)[number];

export const createEmkCopyRequestBodySchema = z
	.object({
		patientId: z.string().uuid(),
		requesterKind: z.enum(EMK_REQUESTER_KINDS).default("patient"),
		requesterFullName: z.string().trim().min(2).max(200),
		requesterDocumentRef: z.string().trim().max(255).nullable().optional(),
		urgency: z.enum(EMK_COPY_URGENCY).default("standard_30d"),
		deliveryFormat: z.enum(EMK_COPY_FORMATS).default("pdf_bundle"),
		scopeDescription: z.string().trim().min(3).max(2000),
		includeDicom: z.boolean().default(false),
		visitIds: z.array(z.string().uuid()).max(200).optional(),
	})
	.strict();
export type CreateEmkCopyRequestBody = z.infer<
	typeof createEmkCopyRequestBodySchema
>;

export const issueEmkCopyRequestBodySchema = z
	.object({
		watermarkLabel: z.string().trim().min(3).max(240).optional(),
		issuedChannel: z
			.enum(["in_clinic_paper", "portal_download", "courier_certified", "official_dispatch"])
			.default("in_clinic_paper"),
		verificationNotes: z.string().trim().max(1000).optional(),
	})
	.strict();
export type IssueEmkCopyRequestBody = z.infer<
	typeof issueEmkCopyRequestBodySchema
>;

export const JUDICIAL_DOSSIER_PURPOSES = [
	"court_defense",
	"roszdravnadzor_audit",
	"rospotrebnadzor_claim",
	"patient_ombudsman",
	"internal_vkk",
] as const;
export type JudicialDossierPurpose = (typeof JUDICIAL_DOSSIER_PURPOSES)[number];

export const createJudicialDossierBodySchema = z
	.object({
		patientId: z.string().uuid(),
		caseReference: z.string().trim().max(160).nullable().optional(),
		purpose: z.enum(JUDICIAL_DOSSIER_PURPOSES).default("court_defense"),
		includeVisitIds: z.array(z.string().uuid()).max(200).optional(),
		includeAuditChain: z.boolean().default(true),
		includeMediaManifest: z.boolean().default(true),
	})
	.strict();
export type CreateJudicialDossierBody = z.infer<
	typeof createJudicialDossierBodySchema
>;

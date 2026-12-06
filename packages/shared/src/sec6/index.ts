import { z } from "zod";

export const DlpForeignCardLimitReached = "DlpForeignCardLimitReached" as const;
export const DlpKeysetScrapeThrottled = "DlpKeysetScrapeThrottled" as const;
export const OwnerExportOnly = "OwnerExportOnly" as const;
export const DlpExportApprovalRequired = "DlpExportApprovalRequired" as const;
export const DlpExportApprovalInvalid = "DlpExportApprovalInvalid" as const;
export const DlpVerificationFailed = "DlpVerificationFailed" as const;
export const DlpVerificationMethodUnavailable = "DlpVerificationMethodUnavailable" as const;

export const SEC6_DLP_ERRORS = {
	FOREIGN_CARD_LIMIT_REACHED: DlpForeignCardLimitReached,
	KEYSET_SCRAPE_THROTTLED: DlpKeysetScrapeThrottled,
	OWNER_EXPORT_ONLY: OwnerExportOnly,
	EXPORT_APPROVAL_REQUIRED: DlpExportApprovalRequired,
	EXPORT_APPROVAL_INVALID: DlpExportApprovalInvalid,
	VERIFICATION_FAILED: DlpVerificationFailed,
	VERIFICATION_METHOD_UNAVAILABLE: DlpVerificationMethodUnavailable,
} as const;

export const DLP_EXPORT_APPROVAL_HEADER = "X-Dlp-Export-Approval" as const;
export const DLP_EXPORT_APPROVAL_TTL_SECONDS = 300;
export const DLP_DEFAULT_FOREIGN_CARDS_HOURLY_LIMIT = 45;
export const DLP_DEFAULT_KEYSET_PAGES_PER_MINUTE_LIMIT = 8;

export const dlpRevealReasonSchema = z.enum([
	"callback",
	"whatsapp",
	"reception",
	"emergency",
	"click_to_call",
]);
export type DlpRevealReason = z.infer<typeof dlpRevealReasonSchema>;

export const dlpIncidentTriggerKindSchema = z.enum([
	"foreign_cards_hourly_spike",
	"keyset_scrape_burst",
	"phone_reveal_spike",
	"unauthorized_export_attempt",
]);
export type DlpIncidentTriggerKind = z.infer<typeof dlpIncidentTriggerKindSchema>;

export const dlpIncidentStatusSchema = z.enum([
	"open",
	"acknowledged_benign",
	"confirmed_leak",
	"resolved",
]);
export type DlpIncidentStatus = z.infer<typeof dlpIncidentStatusSchema>;

export const dlpExportScopeSchema = z.enum([
	"patients_csv",
	"patients_xlsx",
	"patients_pdf",
	"finance_registry",
	"full_backup_manual",
]);
export type DlpExportScope = z.infer<typeof dlpExportScopeSchema>;

export const dlpVerificationMethodSchema = z.enum([
	"password_reauth",
	"telegram_otp",
	"totp",
]);
export type DlpVerificationMethod = z.infer<typeof dlpVerificationMethodSchema>;

export const dlpSoloBypassReasonSchema = z
	.enum(["clinic_mode_solo", "single_staff_member"])
	.nullable();
export type DlpSoloBypassReason = z.infer<typeof dlpSoloBypassReasonSchema>;

export const dlpClinicPolicySchema = z
	.object({
		organizationId: z.string().uuid(),
		enabled: z.boolean(),
		autoBypassSoloDoctor: z.boolean(),
		maskPhonesInLists: z.boolean(),
		maskExemptRoles: z.array(z.string().min(1).max(64)).max(20),
		foreignCardsHourlyLimit: z.number().int().min(10).max(500),
		keysetPagesPerMinuteLimit: z.number().int().min(3).max(60),
		requireOwnerStepupForExport: z.boolean(),
		watermarkPdfExports: z.boolean(),
		notifyOwnerTelegram: z.boolean(),
		updatedByUserId: z.string().uuid().nullable(),
		updatedAt: z.string(),
	})
	.strict();
export type DlpClinicPolicy = z.infer<typeof dlpClinicPolicySchema>;

export const dlpEffectivePolicySchema = z
	.object({
		policyConfigured: z.boolean(),
		shieldActive: z.boolean(),
		bypassSoloMode: z.boolean(),
		soloBypassReason: dlpSoloBypassReasonSchema,
		clinicMode: z.string(),
		activeStaffCount: z.number().int().nonnegative(),
	})
	.strict();
export type DlpEffectivePolicy = z.infer<typeof dlpEffectivePolicySchema>;

export const dlpPolicyResponseSchema = z
	.object({
		policy: dlpClinicPolicySchema,
		effective: dlpEffectivePolicySchema,
	})
	.strict();
export type DlpPolicyResponse = z.infer<typeof dlpPolicyResponseSchema>;

export const dlpClinicPolicyUpdateSchema = z
	.object({
		enabled: z.boolean().optional(),
		autoBypassSoloDoctor: z.boolean().optional(),
		maskPhonesInLists: z.boolean().optional(),
		maskExemptRoles: z.array(z.string().min(1).max(64)).max(20).optional(),
		foreignCardsHourlyLimit: z.number().int().min(10).max(500).optional(),
		keysetPagesPerMinuteLimit: z.number().int().min(3).max(60).optional(),
		requireOwnerStepupForExport: z.boolean().optional(),
		watermarkPdfExports: z.boolean().optional(),
		notifyOwnerTelegram: z.boolean().optional(),
	})
	.strict();
export type DlpClinicPolicyUpdate = z.infer<typeof dlpClinicPolicyUpdateSchema>;

export const dlpPatientIdParamsSchema = z
	.object({
		id: z.string().uuid(),
	})
	.strict();

export const revealPhoneRequestSchema = z
	.object({
		reason: dlpRevealReasonSchema,
		mode: z.enum(["reveal", "click_to_call"]).default("reveal"),
		clinicId: z.string().uuid().nullable().optional(),
	})
	.strict();
export type RevealPhoneRequest = z.infer<typeof revealPhoneRequestSchema>;

export const revealPhoneResponseSchema = z
	.object({
		ok: z.literal(true),
		patientId: z.string().uuid(),
		phone: z.string().nullable(),
		phoneMasked: z.string().nullable(),
		phoneRevealed: z.boolean(),
		clickToCallInitiated: z.boolean(),
		callId: z.string().nullable(),
		wasInActorSchedule: z.boolean(),
		reason: dlpRevealReasonSchema,
	})
	.strict();
export type RevealPhoneResponse = z.infer<typeof revealPhoneResponseSchema>;

export const dlpIncidentSchema = z
	.object({
		id: z.string().uuid(),
		organizationId: z.string().uuid(),
		actorUserId: z.string().uuid(),
		triggerKind: dlpIncidentTriggerKindSchema,
		observedCount: z.number().int().nonnegative(),
		thresholdValue: z.number().int().nonnegative(),
		samplePatientIds: z.array(z.string().uuid()),
		softBlockedUntil: z.string().nullable(),
		status: dlpIncidentStatusSchema,
		resolvedByUserId: z.string().uuid().nullable(),
		resolutionNote: z.string().nullable(),
		ipAddress: z.string().nullable(),
		userAgent: z.string().nullable(),
		detectedAt: z.string(),
	})
	.strict();
export type DlpIncident = z.infer<typeof dlpIncidentSchema>;

export const dlpIncidentListQuerySchema = z
	.object({
		status: dlpIncidentStatusSchema.optional(),
		limit: z.coerce.number().int().min(1).max(100).default(50),
	})
	.strict();

export const dlpIncidentIdParamsSchema = z
	.object({
		incidentId: z.string().uuid(),
	})
	.strict();

export const dlpIncidentPatchSchema = z
	.object({
		status: z.enum(["acknowledged_benign", "confirmed_leak", "resolved"]),
		resolutionNote: z.string().trim().max(1000).nullable().optional(),
		clearSoftBlock: z.boolean().default(true),
	})
	.strict();
export type DlpIncidentPatch = z.infer<typeof dlpIncidentPatchSchema>;

export const createExportApprovalRequestSchema = z
	.object({
		exportScope: dlpExportScopeSchema,
		verificationMethod: dlpVerificationMethodSchema.default("password_reauth"),
		secret: z.string().min(1).max(256),
	})
	.strict();
export type CreateExportApprovalRequest = z.infer<
	typeof createExportApprovalRequestSchema
>;

export const createExportApprovalResponseSchema = z
	.object({
		ok: z.literal(true),
		approvalId: z.string().uuid(),
		approvalToken: z.string().min(16),
		headerName: z.literal(DLP_EXPORT_APPROVAL_HEADER),
		exportScope: dlpExportScopeSchema,
		verificationMethod: dlpVerificationMethodSchema,
		expiresAt: z.string(),
		ttlSeconds: z.number().int().positive(),
		singleUse: z.literal(true),
	})
	.strict();
export type CreateExportApprovalResponse = z.infer<
	typeof createExportApprovalResponseSchema
>;

/**
 * Formats a phone number into non-recoverable masked representation:
 * +7 (9**) ***-45-67 for 10/11-digit RU/CIS phones, or generic ***-XX-YY fallback.
 */
export function maskDlpPhoneNumber(rawPhone: string | null | undefined): string | null {
	if (!rawPhone) return null;
	const trimmed = rawPhone.trim();
	if (!trimmed) return null;

	const digits = trimmed.replace(/\D/g, "");
	if (digits.length === 11 && (digits.startsWith("7") || digits.startsWith("8"))) {
		const firstRegionDigit = digits.charAt(1);
		const pairA = digits.slice(7, 9);
		const pairB = digits.slice(9, 11);
		return `+7 (${firstRegionDigit}**) ***-${pairA}-${pairB}`;
	}
	if (digits.length === 10) {
		const firstRegionDigit = digits.charAt(0);
		const pairA = digits.slice(6, 8);
		const pairB = digits.slice(8, 10);
		return `+7 (${firstRegionDigit}**) ***-${pairA}-${pairB}`;
	}
	if (digits.length >= 6) {
		const prefix = trimmed.startsWith("+") ? `+${digits.slice(0, 1)}` : digits.slice(0, 1);
		const pairA = digits.slice(-4, -2);
		const pairB = digits.slice(-2);
		return `${prefix} (***) ***-${pairA}-${pairB}`;
	}
	if (digits.length >= 2) {
		return `***-${digits.slice(-2)}`;
	}
	return "***";
}

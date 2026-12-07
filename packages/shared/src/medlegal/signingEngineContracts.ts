import { z } from "zod";

export const PEP_SIGNER_ROLES = ["patient", "legal_representative"] as const;
export type PepSignerRole = (typeof PEP_SIGNER_ROLES)[number];

export const PEP_ESTABLISHMENT_METHODS = [
	"in_clinic_passport",
	"esia",
	"ukep",
	"portal_confirmed",
] as const;
export type PepEstablishmentMethod = (typeof PEP_ESTABLISHMENT_METHODS)[number];

export const SIGNING_AGE_REGIMES = [
	"minor_under_15",
	"minor_15_to_17",
	"adult_18_plus",
] as const;
export type SigningAgeRegime = (typeof SIGNING_AGE_REGIMES)[number];

export const SIGNING_CHANNELS = [
	"in_clinic_kiosk",
	"sms_link",
	"patient_portal",
	"vk_miniapp",
	"max_miniapp",
	"telegram_miniapp",
	"paper_scan",
] as const;
export type SigningChannel = (typeof SIGNING_CHANNELS)[number];

export const LEGAL_SIGNATURE_CLASSES = [
	"pep_63fz_sms",
	"pep_63fz_portal",
	"pep_esia_10fz",
	"ukep_63fz_crypto",
	"une_63fz_crypto",
	"handwritten_paper_scan",
	"touch_vector_advisory",
] as const;
export type LegalSignatureClass = (typeof LEGAL_SIGNATURE_CLASSES)[number];

export const VERIFICATION_LEVELS = [
	"verified_sms_otp",
	"verified_ukep_pkcs7",
	"verified_esia",
	"paper_archive_attested",
	"advisory_vector_only",
] as const;
export type VerificationLevel = (typeof VERIFICATION_LEVELS)[number];

export const SIGNING_PACKET_STATUSES = [
	"draft",
	"sent",
	"otp_verified",
	"partially_signed",
	"completed",
	"expired",
	"superseded",
	"voided",
] as const;
export type SigningPacketStatus = (typeof SIGNING_PACKET_STATUSES)[number];

export const OTP_PURPOSES = [
	"pep_sign_packet",
	"pep_sign_document",
	"pep_sign_consent",
	"pep_sign_treatment_plan",
	"pep_agreement_accept",
] as const;
export type OtpPurpose = (typeof OTP_PURPOSES)[number];

export const createPepAgreementBodySchema = z
	.object({
		patientId: z.string().uuid(),
		representativeId: z.string().uuid().nullable().optional(),
		signerRole: z.enum(PEP_SIGNER_ROLES).default("patient"),
		trustedPhoneE164: z
			.string()
			.trim()
			.min(10, "Укажите доверенный номер телефона в формате E.164.")
			.max(24),
		establishedVia: z.enum(PEP_ESTABLISHMENT_METHODS).default("in_clinic_passport"),
		agreementVersion: z.string().trim().min(1).max(32).default("v1.0-63fz"),
		clinicDocumentId: z.string().uuid().nullable().optional(),
		otpCode: z.string().trim().min(4).max(12).optional(),
	})
	.strict();
export type CreatePepAgreementBody = z.infer<typeof createPepAgreementBodySchema>;

export const createSigningPacketBodySchema = z
	.object({
		patientId: z.string().uuid(),
		visitId: z.string().uuid().nullable().optional(),
		channel: z.enum(SIGNING_CHANNELS).default("sms_link"),
		documentIds: z.array(z.string().uuid()).min(1).max(30),
		signerRole: z.enum(PEP_SIGNER_ROLES).optional(),
		representativeId: z.string().uuid().nullable().optional(),
		ttlHours: z.number().int().min(1).max(168).default(72),
		sendSmsLink: z.boolean().default(false),
	})
	.strict();
export type CreateSigningPacketBody = z.infer<
	typeof createSigningPacketBodySchema
>;

export const publicSendOtpBodySchema = z
	.object({
		channel: z
			.enum(["sms", "whatsapp", "telegram", "vk", "max"])
			.default("sms"),
	})
	.strict();
export type PublicSendOtpBody = z.infer<typeof publicSendOtpBodySchema>;

export const publicSignPacketBodySchema = z
	.object({
		otpCode: z.string().trim().min(4).max(12).optional(),
		signatureSvg: z.string().trim().max(120_000).optional(),
		acceptPepAgreement: z.boolean().default(true),
		pepAgreementVersion: z.string().trim().min(1).max(32).optional(),
		channel: z.enum(SIGNING_CHANNELS).optional(),
		deviceMeta: z.string().trim().max(255).optional(),
		geolocationHint: z.string().trim().max(120).optional(),
	})
	.strict();
export type PublicSignPacketBody = z.infer<typeof publicSignPacketBodySchema>;

export const LEGAL_CLINICAL_PROFILES = [
	"therapeutic_caries",
	"endodontics",
	"surgery_extraction",
	"implantation",
	"prosthetics_ortho_prep",
	"orthodontics",
	"pediatric_under_15",
	"pediatric_15_to_17",
	"dms_visit",
	"refusal_override",
] as const;
export type LegalClinicalProfile = (typeof LEGAL_CLINICAL_PROFILES)[number];

export interface ClinicalEvidenceMissingItem {
	readonly code: string;
	readonly titleRu: string;
	readonly weightPercent: number;
	readonly severity: "mandatory" | "recommended";
	readonly satisfied: boolean;
	readonly statutoryBasis: string;
}

export interface ClinicalEvidenceEvaluationResult {
	readonly visitId: string;
	readonly patientId: string;
	readonly profile: LegalClinicalProfile;
	readonly ageRegime: SigningAgeRegime;
	readonly ageYears: number | null;
	readonly isMinor: boolean;
	readonly requiresRepresentativeSigner: boolean;
	readonly representativeSignAvailable: boolean;
	readonly isDmsVisit: boolean;
	readonly refusalOverrideApplied: boolean;
	readonly scorePercent: number;
	readonly ctaDisabled: false;
	readonly items: readonly ClinicalEvidenceMissingItem[];
	readonly missingRequiredCodes: readonly string[];
	readonly missingRequiredTitlesRu: readonly string[];
	readonly evaluatedAt: string;
}

export const dailyEvidenceDigestQuerySchema = z
	.object({
		date: z
			.string()
			.regex(/^\d{4}-\d{2}-\d{2}$/)
			.optional(),
		thresholdPercent: z.coerce.number().int().min(1).max(100).default(100),
	})
	.strict();
export type DailyEvidenceDigestQuery = z.infer<
	typeof dailyEvidenceDigestQuerySchema
>;

import { z } from "zod";

export const consentKindSchema = z.enum([
	"informed_consent",
	"procedure_specific_consent_packet",
	"anesthesia_consent_log",
	"personal_data_processing_consent",
	"minor_legal_representative_consent",
	"photo_video_consent",
	"medical_intervention_refusal",
	"marketing_communications_consent",
	"personal_data_dissemination_consent",
	"general_treatment",
	"sedation",
	"implantology",
	"orthodontics",
	"pediatric",
	"radiation_xray",
]);

export type ConsentKind = z.infer<typeof consentKindSchema>;

export const saveConsentBodySchema = z
	.object({
		kind: consentKindSchema.optional(),
		consentType: z.string().optional(),
		title: z.string().min(1).default("Информированное согласие на лечение"),
		isSigned: z.boolean().optional(),
		signedAt: z.string().optional(),
		signatureType: z.enum([
			"digital_canvas",
			"paper_scanned",
			"tablet_stylus",
			"paper_signed",
			"sms_otp",
			"patient_portal",
		]).optional(),
		doctorFullName: z.string().optional(),
		visitId: z.string().uuid().optional(),
		documentId: z.string().uuid().optional(),
		verificationMethod: z.enum([
			"paper_signed",
			"tablet_stylus",
			"sms_otp",
			"patient_portal",
			"digital_canvas",
			"paper_scanned",
		]).default("paper_signed"),
		signatureSvg: z.string().optional(),
		integrityHash: z
			.string()
			.regex(/^[0-9a-f]{64}$/i, "integrityHash должен быть SHA-256 в hex-формате (64 символа)")
			.optional(),
		payload: z.record(z.unknown()).optional(),
		notes: z.string().optional(),
	})
	.strict();

export type SaveConsentBody = z.infer<typeof saveConsentBodySchema>;

export const shareConsentLinkSchema = z
	.object({
		kind: consentKindSchema.default("informed_consent"),
		title: z.string().optional(),
		visitId: z.string().uuid().optional(),
		channel: z.enum(["sms", "telegram", "vk", "max", "whatsapp", "qr"]).default("sms"),
		phone: z.string().optional(),
	})
	.strict();

export type ShareConsentLinkInput = z.infer<typeof shareConsentLinkSchema>;

export const sendPublicConsentOtpSchema = z
	.object({
		token: z.string().min(1),
		phone: z.string().min(5).max(32).optional(),
	})
	.strict();

export type SendPublicConsentOtpInput = z.infer<typeof sendPublicConsentOtpSchema>;

export const publicSignConsentSchema = z
	.object({
		token: z.string().min(1),
		signatureSvg: z.string().optional(),
		integrityHash: z
			.string()
			.regex(/^[0-9a-f]{64}$/i, "integrityHash должен быть SHA-256 в hex-формате (64 символа)")
			.optional(),
		signatureType: z
			.enum([
				"digital_canvas",
				"paper_scanned",
				"tablet_stylus",
				"paper_signed",
				"sms_otp",
				"patient_portal",
			])
			.optional(),
		pepCode: z.string().trim().min(4).max(12).optional(),
		notes: z.string().optional(),
	})
	.strict();

export type PublicSignConsentInput = z.infer<typeof publicSignConsentSchema>;

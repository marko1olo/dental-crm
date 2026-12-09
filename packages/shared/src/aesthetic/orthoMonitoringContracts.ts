/**
 * packages/shared/src/aesthetic/orthoMonitoringContracts.ts
 *
 * Ortho Cockpit 2.0 contracts: relational activation logs, IPR soft guard,
 * PWA 3-angle home check-ins (dHash duplicate detection), Doctor Swipe Inbox,
 * and st. 152.1 GK RF consent-gated timelapse exports.
 */

import { z } from "zod";
import { VALID_FDI_TOOTH_NUMBERS } from "../schemas/installmentAndLabOrderSchemas.js";

export const fdiToothStringSchema = z
	.string()
	.trim()
	.refine(
		(val) => /^\d{2}$/.test(val) && VALID_FDI_TOOTH_NUMBERS.has(Number(val)),
		"Некорректный код зуба по FDI",
	);

export const iprSiteEntrySchema = z.object({
	pair: z.string().trim().min(3).max(16),
	mm: z.number().min(0).max(2.0),
	completedAt: z.string().optional(),
});
export type IprSiteEntry = z.infer<typeof iprSiteEntrySchema>;

export interface IprSafetyEvaluation {
	readonly totalMm: number;
	readonly hasExcessSiteWarning: boolean;
	readonly maxSingleSiteMm: number;
	readonly warningMessageRu: string | null;
}

/**
 * Evaluates interproximal enamel reduction (IPR) for soft clinician warnings (>0.5mm per contact).
 * Mandate 8e: warning is purely informational and NEVER disables the save button.
 */
export function evaluateIprSafety(entries: readonly IprSiteEntry[]): IprSafetyEvaluation {
	let totalMm = 0;
	let maxSingleSiteMm = 0;
	for (const entry of entries) {
		totalMm += entry.mm;
		if (entry.mm > maxSingleSiteMm) maxSingleSiteMm = entry.mm;
	}
	const roundedTotal = Number(totalMm.toFixed(2));
	const hasExcessSiteWarning = maxSingleSiteMm > 0.5;
	return {
		totalMm: roundedTotal,
		hasExcessSiteWarning,
		maxSingleSiteMm,
		warningMessageRu: hasExcessSiteWarning
			? `Внимание: сепарация ${maxSingleSiteMm.toFixed(2)} мм превышает стандартный порог 0.5 мм на контакт.`
			: null,
	};
}

export const createOrthoActivationSchema = z
	.object({
		courseId: z.string().uuid().nullable().optional(),
		visitId: z.string().uuid().nullable().optional(),
		arch: z.enum(["upper", "lower", "both"]).default("both"),
		activationDate: z.string().optional(),
		upperWireSpec: z.string().trim().max(120).nullable().optional(),
		lowerWireSpec: z.string().trim().max(120).nullable().optional(),
		alignerStepNumber: z.number().int().min(0).max(200).nullable().optional(),
		elasticsConfig: z.string().trim().max(200).nullable().optional(),
		iprPerformedJson: z.array(iprSiteEntrySchema).max(40).default([]),
		attachmentsJson: z
			.array(
				z.object({
					toothFdi: fdiToothStringSchema,
					surface: z.enum(["buccal", "lingual", "occlusal"]).default("buccal"),
					shape: z.string().trim().max(60).default("rect"),
				}),
			)
			.max(32)
			.default([]),
		tadPositionsFdi: z.array(fdiToothStringSchema).max(16).default([]),
		retentionPlan: z.string().trim().max(400).nullable().optional(),
		milestoneFeeKopecks: z.number().int().nonnegative().default(0),
		consumablesWrittenOff: z.boolean().default(false),
		nextActivationDueAt: z.string().nullable().optional(),
		notes: z.string().trim().max(1500).nullable().optional(),
	})
	.strict();
export type CreateOrthoActivationInput = z.infer<typeof createOrthoActivationSchema>;

export const alignerCheckinAngleDataSchema = z
	.object({
		imageDataUri: z.string().min(32).max(4_000_000),
		blurVariance: z.number().min(0).max(100_000).optional(),
		dHash: z.string().regex(/^[0-9a-f]{16}$/i).optional(),
	})
	.strict();

export const submitPatientAlignerCheckinSchema = z
	.object({
		orthoCourseId: z.string().uuid().nullable().optional(),
		alignerStep: z.number().int().min(1).max(200).default(1),
		deviceType: z.enum(["aligners", "brackets"]).default("aligners"),
		patientPainScore: z.number().int().min(0).max(10).nullable().optional(),
		front: alignerCheckinAngleDataSchema,
		left: alignerCheckinAngleDataSchema,
		right: alignerCheckinAngleDataSchema,
		notes: z.string().trim().max(600).optional(),
	})
	.strict();
export type SubmitPatientAlignerCheckinInput = z.infer<typeof submitPatientAlignerCheckinSchema>;

export const checkinAnnotationSchema = z.object({
	angle: z.enum(["front", "left", "right"]),
	xRatio: z.number().min(0).max(1),
	yRatio: z.number().min(0).max(1),
	labelRu: z.string().trim().min(1).max(160),
});
export type CheckinAnnotation = z.infer<typeof checkinAnnotationSchema>;

export const doctorCheckinVerdictEnum = z.enum([
	"approved_next_stage",
	"hold_wear_extra_days",
	"urgent_visit_required",
	"retake_photo",
]);
export type DoctorCheckinVerdict = z.infer<typeof doctorCheckinVerdictEnum>;

export const submitDoctorCheckinVerdictSchema = z
	.object({
		verdict: doctorCheckinVerdictEnum,
		comment: z.string().trim().max(600).nullable().optional(),
		annotations: z.array(checkinAnnotationSchema).max(20).default([]),
		extraWearDays: z.number().int().min(1).max(30).optional(),
	})
	.strict();
export type SubmitDoctorCheckinVerdictInput = z.infer<typeof submitDoctorCheckinVerdictSchema>;

export const createOrthoTimelapseSchema = z
	.object({
		courseId: z.string().uuid().nullable().optional(),
		audienceScope: z.enum(["patient_private", "clinic_portfolio_public"]).default("patient_private"),
		consentSignatureId: z.string().uuid().nullable().optional(),
		eyeBlurApplied: z.boolean().default(true),
		cropPreset: z.enum(["intraoral_occlusal", "smile_macro", "full_face_blurred"]).default("intraoral_occlusal"),
		frameIds: z.array(z.string().min(1).max(120)).min(2).max(120),
		exportFormat: z.enum(["mp4", "gif", "collage_png"]).default("collage_png"),
	})
	.strict();
export type CreateOrthoTimelapseInput = z.infer<typeof createOrthoTimelapseSchema>;

/**
 * Computes Hamming distance between two 64-bit hex dHash strings.
 * Distance <= 4 indicates visually identical / recycled home check-in photos.
 */
export function hammingDistanceHex64(hashA: string, hashB: string): number | null {
	if (!/^[0-9a-f]{16}$/i.test(hashA) || !/^[0-9a-f]{16}$/i.test(hashB)) {
		return null;
	}
	const valA = BigInt(`0x${hashA}`);
	const valB = BigInt(`0x${hashB}`);
	let xor = valA ^ valB;
	let distance = 0;
	while (xor > 0n) {
		distance += Number(xor & 1n);
		xor >>= 1n;
	}
	return distance;
}

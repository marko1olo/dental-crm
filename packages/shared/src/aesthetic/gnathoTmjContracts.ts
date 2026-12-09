/**
 * packages/shared/src/aesthetic/gnathoTmjContracts.ts
 *
 * Gnathology & TMJ Studio contracts + Mandate 8n visibility guard
 * (`0px` in solo_doctor and non-prosthetic/non-ortho therapists).
 */

import { z } from "zod";
import { fdiToothStringSchema } from "./orthoMonitoringContracts.js";

export const gnathoOpeningTrajectorySchema = z.enum([
	"straight",
	"deviation_left",
	"deviation_right",
	"deflection_left",
	"deflection_right",
	"s_curve",
]);
export type GnathoOpeningTrajectory = z.infer<typeof gnathoOpeningTrajectorySchema>;

export const gnathoSplintTypeSchema = z.enum([
	"michigan",
	"repositioning",
	"deprogrammer",
	"night_guard",
]);
export type GnathoSplintType = z.infer<typeof gnathoSplintTypeSchema>;

export const gnathoMuscleKeySchema = z.enum([
	"masseterLeft",
	"masseterRight",
	"temporalisLeft",
	"temporalisRight",
	"medialPterygoidLeft",
	"medialPterygoidRight",
	"lateralPterygoidLeft",
	"lateralPterygoidRight",
	"digastricLeft",
	"digastricRight",
]);
export type GnathoMuscleKey = z.infer<typeof gnathoMuscleKeySchema>;

export const gnathoMusclePalpationSchema = z.object({
	masseterLeft: z.number().int().min(0).max(3).default(0),
	masseterRight: z.number().int().min(0).max(3).default(0),
	temporalisLeft: z.number().int().min(0).max(3).default(0),
	temporalisRight: z.number().int().min(0).max(3).default(0),
	medialPterygoidLeft: z.number().int().min(0).max(3).default(0),
	medialPterygoidRight: z.number().int().min(0).max(3).default(0),
	lateralPterygoidLeft: z.number().int().min(0).max(3).default(0),
	lateralPterygoidRight: z.number().int().min(0).max(3).default(0),
	digastricLeft: z.number().int().min(0).max(3).default(0),
	digastricRight: z.number().int().min(0).max(3).default(0),
});
export type GnathoMusclePalpation = z.infer<typeof gnathoMusclePalpationSchema>;

export const gnathoTmjNoisesSchema = z.object({
	leftClickOpening: z.boolean().default(false),
	leftClickClosing: z.boolean().default(false),
	leftCrepitus: z.boolean().default(false),
	rightClickOpening: z.boolean().default(false),
	rightClickClosing: z.boolean().default(false),
	rightCrepitus: z.boolean().default(false),
});
export type GnathoTmjNoises = z.infer<typeof gnathoTmjNoisesSchema>;

export const gnathoOcclusiogramContactSchema = z.object({
	toothFdi: fdiToothStringSchema,
	cusp: z.enum(["buccal", "palatal_lingual", "central_fossa"]).default("central_fossa"),
	intensity: z.union([z.literal(1), z.literal(2), z.literal(3)]).default(2),
	isPremature: z.boolean().default(false),
	isBalancingInterference: z.boolean().default(false),
});
export type GnathoOcclusiogramContact = z.infer<typeof gnathoOcclusiogramContactSchema>;

export const createGnathoAssessmentSchema = z
	.object({
		patientId: z.string().uuid(),
		visitId: z.string().uuid().nullable().optional(),
		vasPainScore: z.number().int().min(0).max(10).default(0),
		maxOpeningMm: z.number().min(0).max(90).nullable().optional(),
		openingTrajectory: gnathoOpeningTrajectorySchema.default("straight"),
		tmjNoisesJson: gnathoTmjNoisesSchema.default({}),
		musclePalpationJson: gnathoMusclePalpationSchema.default({}),
		occlusiogramContactsJson: z.array(gnathoOcclusiogramContactSchema).max(64).default([]),
		centricRelationNote: z.string().trim().max(500).nullable().optional(),
		splintType: gnathoSplintTypeSchema.nullable().optional(),
		splintFeeKopecks: z.number().int().nonnegative().default(0),
		createSplintLabOrder: z.boolean().default(false),
		attachToProstheticPlanId: z.string().uuid().nullable().optional(),
		notes: z.string().trim().max(1500).nullable().optional(),
	})
	.strict();
export type CreateGnathoAssessmentInput = z.infer<typeof createGnathoAssessmentSchema>;

export const GNATHO_MUSCLE_LABELS: ReadonlyArray<{
	readonly key: GnathoMuscleKey;
	readonly side: "left" | "right";
	readonly labelRu: string;
}> = [
	{ key: "masseterLeft", side: "left", labelRu: "Жевательная слева" },
	{ key: "masseterRight", side: "right", labelRu: "Жевательная справа" },
	{ key: "temporalisLeft", side: "left", labelRu: "Височная слева" },
	{ key: "temporalisRight", side: "right", labelRu: "Височная справа" },
	{ key: "medialPterygoidLeft", side: "left", labelRu: "Медиальная крыловидная (Л)" },
	{ key: "medialPterygoidRight", side: "right", labelRu: "Медиальная крыловидная (П)" },
	{ key: "lateralPterygoidLeft", side: "left", labelRu: "Латеральная крыловидная (Л)" },
	{ key: "lateralPterygoidRight", side: "right", labelRu: "Латеральная крыловидная (П)" },
	{ key: "digastricLeft", side: "left", labelRu: "Двубрюшная слева" },
	{ key: "digastricRight", side: "right", labelRu: "Двубрюшная справа" },
];

export const GNATHO_SPLINT_LABELS: Readonly<Record<GnathoSplintType, string>> = {
	michigan: "Мичиганская стабилизирующая шина",
	repositioning: "Репозиционирующая сплинт-капа",
	deprogrammer: "Депрограмматор Койса / передний",
	night_guard: "Защитная ночная капа при бруксизме",
};

/**
 * Mandate 8n isolation guard for Gnathology & TMJ:
 * - `solo_doctor` clinics see 0px of complex Gnathology/TMJ chrome.
 * - Non-specialist general therapists, hygienists, assistants, and registrars see 0px.
 * - Enabled for prosthodontists, orthodontists, gnathologists, head_doctor, and clinic owner/admin
 *   in multi-chair clinics (or when explicitly unlocked via `gnathologyEnabled`).
 */
export function canAccessGnathologyModule(params: {
	readonly clinicMode?: string | null | undefined;
	readonly staffRole?: string | null | undefined;
	readonly specialty?: string | null | undefined;
	readonly gnathologyEnabled?: boolean | undefined;
}): boolean {
	if (params.clinicMode === "solo_doctor") {
		return false;
	}
	const role = (params.staffRole ?? "").toLowerCase();
	const specialty = (params.specialty ?? "").toLowerCase();

	if (
		role === "registrar" ||
		role === "assistant" ||
		role === "senior_nurse" ||
		role === "marketer" ||
		role === "accountant" ||
		role === "call_center" ||
		role === "hygienist"
	) {
		return false;
	}

	if (params.gnathologyEnabled === true) {
		return role !== "therapist" && specialty !== "therapy";
	}

	if (
		specialty === "gnathology" ||
		specialty === "orthopedics" ||
		specialty === "prosthodontics" ||
		specialty === "orthodontics"
	) {
		return true;
	}

	return role === "head_doctor" || role === "owner";
}

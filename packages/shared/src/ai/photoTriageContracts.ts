/**
 * @file packages/shared/src/ai/photoTriageContracts.ts
 * @description Contracts for non-blocking background photo triage (`photo_triage_vision`)
 * with confidence gates (auto-assign >= 0.85, HITL confirmation 0.55..0.85, silent/reject < 0.55).
 */

import { z } from "zod";

export const PHOTO_TRIAGE_AUTO_ASSIGN_THRESHOLD = 0.85;
export const PHOTO_TRIAGE_CONFIRM_THRESHOLD = 0.55;

export const PHOTO_TRIAGE_CATEGORIES = [
	"frontal_smile",
	"upper_occlusal",
	"lower_occlusal",
	"lateral_left",
	"lateral_right",
	"portrait",
	"periapical",
	"opg",
	"cbct_screen",
	"blur_reject",
	"unknown",
] as const;

export const photoTriageCategorySchema = z.enum(PHOTO_TRIAGE_CATEGORIES);
export type PhotoTriageCategory = z.infer<typeof photoTriageCategorySchema>;

export const PHOTO_TRIAGE_DECISIONS = [
	"auto_assigned",
	"needs_confirmation",
	"untagged_silent",
	"rejected_quality",
] as const;

export const photoTriageDecisionSchema = z.enum(PHOTO_TRIAGE_DECISIONS);
export type PhotoTriageDecision = z.infer<typeof photoTriageDecisionSchema>;

export const photoTriageResultSchema = z
	.object({
		attachmentId: z.string().uuid(),
		organizationId: z.string().uuid(),
		patientId: z.string().uuid().nullable(),
		category: photoTriageCategorySchema,
		protocolSlotId: z.string().min(1).max(64).nullable(),
		confidence: z.number().min(0).max(1),
		decision: photoTriageDecisionSchema,
		isMirroredThroughMirror: z.boolean(),
		blurScore: z.number().min(0).max(1).nullable(),
		suggestedCaption: z.string().max(240).nullable(),
		modelUsed: z.string().max(160).nullable(),
		providerUsed: z.string().max(80).nullable(),
		processedAt: z.string().min(1).max(64),
		warnings: z.array(z.string()),
	})
	.strict();

export type PhotoTriageResult = z.infer<typeof photoTriageResultSchema>;

export function mapPhotoTriageCategoryToProtocolSlot(
	category: PhotoTriageCategory,
): string | null {
	switch (category) {
		case "frontal_smile":
			return "intraoral_front";
		case "upper_occlusal":
			return "upper_arch";
		case "lower_occlusal":
			return "lower_arch";
		case "lateral_left":
			return "left_buccal";
		case "lateral_right":
			return "right_buccal";
		case "portrait":
			return "portrait_rest";
		case "periapical":
			return "periapical";
		case "opg":
			return "opg";
		case "cbct_screen":
			return "cbct_screen";
		case "blur_reject":
		case "unknown":
		default:
			return null;
	}
}

export function resolvePhotoTriageDecision(
	category: PhotoTriageCategory,
	confidence: number,
): PhotoTriageDecision {
	if (category === "blur_reject") {
		return "rejected_quality";
	}
	if (confidence >= PHOTO_TRIAGE_AUTO_ASSIGN_THRESHOLD && category !== "unknown") {
		return "auto_assigned";
	}
	if (confidence >= PHOTO_TRIAGE_CONFIRM_THRESHOLD && category !== "unknown") {
		return "needs_confirmation";
	}
	return "untagged_silent";
}

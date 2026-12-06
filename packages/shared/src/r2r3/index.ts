import { z } from "zod";

export const communicationPriorityTierSchema = z.enum(["P0", "P1", "P2", "P3"]);
export type CommunicationPriorityTier = z.infer<
	typeof communicationPriorityTierSchema
>;

export const autopilotSequenceKindSchema = z.enum([
	"plan_proposal",
	"plan_stage_gap",
	"plan_price_freeze",
	"warranty_recall",
	"hygiene_recall",
	"sleeping_reactivation",
	"tax_deduction_13",
	"birthday_congrats",
	"birthday_gift_burn",
	"bonus_expiry",
	"abonement_expiry",
	"gift_certificate_nudge",
	"missed_visit_followup",
	"missed_call_instant",
	"dormant_deposit",
	"ztl_ready_fixation",
	"implant_osseointegration",
	"post_op_care_d1",
	"post_op_suture_d7",
]);
export type AutopilotSequenceKind = z.infer<typeof autopilotSequenceKindSchema>;

export const autopilotSequenceStatusSchema = z.enum([
	"active",
	"paused_ai",
	"waiting_human",
	"snoozed",
	"converted",
	"stopped_opt_out",
	"stopped_manual",
	"completed_no_reply",
]);
export type AutopilotSequenceStatus = z.infer<
	typeof autopilotSequenceStatusSchema
>;

export const waitlistOfferStatusSchema = z.enum([
	"pending_match",
	"awaiting_approval",
	"open",
	"claiming",
	"claimed",
	"filled_externally",
	"expired",
	"cancelled",
]);
export type WaitlistOfferStatus = z.infer<typeof waitlistOfferStatusSchema>;

export const waitlistCandidatePoolSchema = z.enum([
	"waitlist",
	"move_earlier",
	"treatment_plan",
	"recall",
]);
export type WaitlistCandidatePool = z.infer<typeof waitlistCandidatePoolSchema>;

export const waitlistClaimStatusSchema = z.enum([
	"queued",
	"sent",
	"won",
	"lost_race",
	"declined",
	"expired",
	"failed",
]);
export type WaitlistClaimStatus = z.infer<typeof waitlistClaimStatusSchema>;

export const npsShieldOutcomeSchema = z.enum([
	"escalated_private",
	"routed_public",
	"routed_referral",
	"thanked_no_links",
]);
export type NpsShieldOutcome = z.infer<typeof npsShieldOutcomeSchema>;

export const reviewPlatformCodeSchema = z.enum([
	"yandex_maps",
	"2gis",
	"prodoctorov",
	"sberhealth",
	"napopravku",
	"referral",
]);
export type ReviewPlatformCode = z.infer<typeof reviewPlatformCodeSchema>;

export const gapOfferClaimRequestSchema = z
	.object({
		nonce: z.string().min(8).max(256).optional(),
		action: z.enum(["claim", "decline"]).default("claim"),
	})
	.strict();
export type GapOfferClaimRequest = z.infer<typeof gapOfferClaimRequestSchema>;

export const resolveNpsBodySchema = z
	.object({
		resolutionNote: z.string().trim().min(1).max(2000),
		acknowledgeOnly: z.boolean().optional(),
	})
	.strict();
export type ResolveNpsBody = z.infer<typeof resolveNpsBodySchema>;

export const stopAutopilotSequenceBodySchema = z
	.object({
		reason: z.string().trim().min(1).max(500).optional(),
	})
	.strict();
export type StopAutopilotSequenceBody = z.infer<
	typeof stopAutopilotSequenceBodySchema
>;

export const launchGapOfferBodySchema = z
	.object({
		maxCandidates: z.number().int().min(1).max(20).optional(),
	})
	.strict();
export type LaunchGapOfferBody = z.infer<typeof launchGapOfferBodySchema>;

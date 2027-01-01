/**
 * planCopilotCommandTypes.ts — Типы команд модификации плана лечения (вынесены из удалённого treatmentPlanCopilot).
 */

export type CopilotCommandType =
	| "budget_optimize"
	| "implant_to_bridge"
	| "all_on_4_upper"
	| "all_on_4_lower"
	| "bone_graft_bio_oss"
	| "recalculate_anesthesia_isolation"
	| "tier_economy"
	| "tier_optimum"
	| "tier_premium"
	| "custom_ai";

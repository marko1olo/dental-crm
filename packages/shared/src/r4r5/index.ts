import { z } from "zod";

export const r4TelephonyProviderSchema = z.enum([
	"mango",
	"uis",
	"novofon",
	"zadarma",
	"asterisk",
]);
export type R4TelephonyProvider = z.infer<typeof r4TelephonyProviderSchema>;

export const callAiSttStatusSchema = z.enum([
	"pending",
	"skipped_short",
	"skipped_staff",
	"skipped_spam",
	"skipped_silence",
	"skipped_too_large",
	"skipped_quota",
	"transcribed_native",
	"transcribed_gemini",
	"failed",
]);
export type CallAiSttStatus = z.infer<typeof callAiSttStatusSchema>;

export const callAiRescueStatusSchema = z.enum([
	"none",
	"suggested",
	"sent",
	"booked",
	"dismissed",
]);
export type CallAiRescueStatus = z.infer<typeof callAiRescueStatusSchema>;

export const callIntentSchema = z.enum([
	"new_booking",
	"reschedule",
	"cancellation",
	"price_inquiry",
	"complaint",
	"post_op_question",
	"spam",
	"internal",
	"other",
]);
export type CallIntent = z.infer<typeof callIntentSchema>;

export const callAiOutcomeSchema = z.enum([
	"booked",
	"lost_price",
	"lost_no_slot",
	"lost_unclear",
	"transferred",
	"resolved",
	"missed_no_callback",
]);
export type CallAiOutcome = z.infer<typeof callAiOutcomeSchema>;

export const callCoachingChecklistSchema = z.object({
	greeting: z.boolean(),
	identifiedNeed: z.boolean(),
	presentedDoctorOrValue: z.boolean(),
	offeredConcreteSlots: z.boolean(),
	handledObjection: z.boolean(),
	attemptedBooking: z.boolean(),
	notes: z.string().max(500).optional(),
});
export type CallCoachingChecklist = z.infer<typeof callCoachingChecklistSchema>;

export const callIntelligenceQuerySchema = z
	.object({
		outcome: callAiOutcomeSchema.optional(),
		rescueStatus: callAiRescueStatusSchema.optional(),
		limit: z.coerce.number().int().min(1).max(100).default(30),
		cursor: z.string().min(1).max(200).optional(),
	})
	.strict();
export type CallIntelligenceQuery = z.infer<typeof callIntelligenceQuerySchema>;

export const rescueCallParamsSchema = z
	.object({
		analysisId: z.string().uuid(),
	})
	.strict();

export const rescueCallBodySchema = z
	.object({
		channel: z.enum(["auto", "whatsapp", "telegram", "sms"]).default("auto"),
		messageText: z.string().trim().min(3).max(1500).optional(),
		dismiss: z.boolean().optional(),
	})
	.strict();
export type RescueCallBody = z.infer<typeof rescueCallBodySchema>;

export const createPatientAbonementBodySchema = z
	.object({
		patientId: z.string().uuid(),
		sellingClinicId: z.string().uuid(),
		serviceCatalogItemId: z.string().uuid().optional(),
		title: z.string().trim().min(2).max(200),
		totalUnits: z.number().int().min(1).max(100),
		purchasePriceKopecks: z.number().int().positive(),
		listPricePerUnitKopecks: z.number().int().nonnegative(),
		paymentMethod: z.enum(["cash", "card", "sbp", "online", "bank_transfer"]).default("card"),
		cashBoxId: z.string().uuid().optional(),
		allowFamilyMembers: z.boolean().default(false),
		familyGroupId: z.string().uuid().optional(),
		earnedBonusPoints: z.number().int().nonnegative().default(0),
		expiresAt: z.string().datetime().optional(),
		clientMutationId: z.string().min(4).max(128).optional(),
	})
	.strict();
export type CreatePatientAbonementBody = z.infer<typeof createPatientAbonementBodySchema>;

export const redeemAbonementParamsSchema = z
	.object({
		id: z.string().uuid(),
	})
	.strict();

export const redeemAbonementBodySchema = z
	.object({
		redeemingClinicId: z.string().uuid(),
		patientId: z.string().uuid().optional(),
		doctorUserId: z.string().uuid(),
		visitId: z.string().uuid().optional(),
		appointmentId: z.string().uuid().optional(),
		unitsToDeduct: z.number().int().min(1).max(20).default(1),
		idempotencyKey: z.string().min(4).max(128).optional(),
	})
	.strict();
export type RedeemAbonementBody = z.infer<typeof redeemAbonementBodySchema>;

export const zozppRefundCalculationModeSchema = z.enum([
	"pro_rata_package_price",
	"deduct_full_list_price_capped_at_paid",
]);
export type ZoZppRefundCalculationMode = z.infer<typeof zozppRefundCalculationModeSchema>;

export const abonementBonusClawbackPolicySchema = z.enum([
	"bonus_debt_only",
	"deduct_from_refund",
]);
export type AbonementBonusClawbackPolicy = z.infer<typeof abonementBonusClawbackPolicySchema>;

export const refundAbonementBodySchema = z
	.object({
		calculationMode: zozppRefundCalculationModeSchema.default("pro_rata_package_price"),
		bonusClawbackPolicy: abonementBonusClawbackPolicySchema.default("bonus_debt_only"),
		cashBoxId: z.string().uuid().optional(),
		method: z.enum(["cash", "card", "sbp", "online", "bank_transfer"]).optional(),
		reasonText: z.string().trim().max(500).optional(),
		operatorId: z.string().uuid().optional(),
	})
	.strict();
export type RefundAbonementBody = z.infer<typeof refundAbonementBodySchema>;

export const patientAbonementsListQuerySchema = z
	.object({
		patientId: z.string().uuid().optional(),
		status: z.enum(["active", "exhausted", "expired", "refunded"]).optional(),
		limit: z.coerce.number().int().min(1).max(100).default(50),
	})
	.strict();

export const createClinicalHandoffBodySchema = z
	.object({
		clinicId: z.string().uuid().optional(),
		patientId: z.string().uuid(),
		treatmentPlanId: z.string().uuid().optional(),
		fromDoctorId: z.string().uuid(),
		toDoctorId: z.string().uuid().optional(),
		targetSpecialty: z.string().trim().min(2).max(120),
		urgency: z.enum(["urgent", "routine", "planned"]).default("routine"),
		reason: z.string().trim().min(3).max(1000),
		slaHours: z.number().int().min(1).max(720).default(48),
	})
	.strict();
export type CreateClinicalHandoffBody = z.infer<typeof createClinicalHandoffBodySchema>;

export const listClinicalHandoffsQuerySchema = z
	.object({
		status: z.enum(["pending", "scheduled", "completed", "declined", "lost"]).optional(),
		toDoctorId: z.string().uuid().optional(),
		limit: z.coerce.number().int().min(1).max(100).default(50),
	})
	.strict();

export const revenueAttributionQuerySchema = z
	.object({
		from: z.string().datetime().optional(),
		to: z.string().datetime().optional(),
		sourceChannel: z.string().min(1).max(64).optional(),
		limit: z.coerce.number().int().min(1).max(100).default(50),
	})
	.strict();
export type RevenueAttributionQuery = z.infer<typeof revenueAttributionQuerySchema>;

export const curatorBriefParamsSchema = z
	.object({
		planId: z.string().uuid(),
	})
	.strict();

export const curatorBriefBodySchema = z
	.object({
		focusQuestion: z.string().trim().max(500).optional(),
	})
	.strict();

export const growthTickBodySchema = z
	.object({
		includeWarrantyRecall: z.boolean().default(true),
		includeNdfl13: z.boolean().default(true),
		includeBirthdays: z.boolean().default(true),
		includeHandoffs: z.boolean().default(true),
		includeClinicalLoops: z.boolean().default(true),
		referenceDateIso: z.string().datetime().optional(),
	})
	.strict();
export type GrowthTickBody = z.infer<typeof growthTickBodySchema>;

/**
 * Splits abonement purchase price across N units using exact integer division.
 * Invariant: unitAllocatedKopecks * (totalUnits - 1) + lastUnitAllocatedKopecks === purchasePriceKopecks.
 */
export function computeAbonementUnitAllocations(
	purchasePriceKopecks: number,
	totalUnits: number,
): {
	unitAllocatedKopecks: number;
	lastUnitAllocatedKopecks: number;
} {
	if (!Number.isSafeInteger(purchasePriceKopecks) || purchasePriceKopecks <= 0) {
		throw new RangeError("purchasePriceKopecks must be a positive safe integer");
	}
	if (!Number.isSafeInteger(totalUnits) || totalUnits <= 0) {
		throw new RangeError("totalUnits must be a positive safe integer");
	}
	const priceBig = BigInt(purchasePriceKopecks);
	const unitsBig = BigInt(totalUnits);
	const base = priceBig / unitsBig;
	const remainder = priceBig % unitsBig;
	return {
		unitAllocatedKopecks: Number(base),
		lastUnitAllocatedKopecks: Number(base + remainder),
	};
}

/**
 * Calculates refund kopecks under ст. 32 ЗоЗПП (factual expenses incurred) plus bonus clawback.
 */
export function calculateZoZppAbonementRefund(params: {
	purchasePriceKopecks: number;
	unitAllocatedKopecks: number;
	lastUnitAllocatedKopecks: number;
	listPricePerUnitKopecks: number;
	totalUnits: number;
	remainingUnits: number;
	calculationMode: ZoZppRefundCalculationMode;
	earnedBonusPoints: number;
	spentEarnedBonusPoints: number;
	bonusClawbackPolicy: AbonementBonusClawbackPolicy;
}): {
	usedUnits: number;
	consumedValueKopecks: number;
	grossRefundKopecks: number;
	bonusPointsToClawback: number;
	unearnedSpentBonusPoints: number;
	bonusDeductedFromRefundKopecks: number;
	bonusDebtKopecks: number;
	netCashRefundKopecks: number;
} {
	const {
		purchasePriceKopecks,
		unitAllocatedKopecks,
		lastUnitAllocatedKopecks,
		listPricePerUnitKopecks,
		totalUnits,
		remainingUnits,
		calculationMode,
		earnedBonusPoints,
		spentEarnedBonusPoints,
		bonusClawbackPolicy,
	} = params;
	const usedUnits = Math.max(0, Math.min(totalUnits, totalUnits - remainingUnits));
	let consumedValueKop = 0n;
	if (usedUnits > 0) {
		if (calculationMode === "deduct_full_list_price_capped_at_paid") {
			const rawListConsumed = BigInt(usedUnits) * BigInt(listPricePerUnitKopecks);
			const paidBig = BigInt(purchasePriceKopecks);
			consumedValueKop = rawListConsumed > paidBig ? paidBig : rawListConsumed;
		} else if (usedUnits === totalUnits) {
			consumedValueKop = BigInt(purchasePriceKopecks);
		} else {
			const _last = lastUnitAllocatedKopecks;
			void _last;
			consumedValueKop = BigInt(usedUnits) * BigInt(unitAllocatedKopecks);
		}
	}

	const grossRefundKop = BigInt(purchasePriceKopecks) - consumedValueKop;
	const safeGrossRefundKop = grossRefundKop > 0n ? grossRefundKop : 0n;

	// Proportional unearned bonus reversal: keep proportional bonus only for actually used units
	const earnedBig = BigInt(Math.max(0, earnedBonusPoints));
	const keptBonus =
		totalUnits > 0 ? (earnedBig * BigInt(usedUnits)) / BigInt(totalUnits) : 0n;
	const bonusToClawback = earnedBig > keptBonus ? earnedBig - keptBonus : 0n;
	const spentBig = BigInt(Math.max(0, spentEarnedBonusPoints));
	const unearnedSpent = spentBig > keptBonus ? spentBig - keptBonus : 0n;

	let deductedFromRefund = 0n;
	let bonusDebt = 0n;
	if (unearnedSpent > 0n) {
		// 1 bonus point = 100 kopecks (1 RUB) when offset or debt tracked in kopecks
		const unearnedSpentKopecks = unearnedSpent * 100n;
		if (bonusClawbackPolicy === "deduct_from_refund") {
			deductedFromRefund =
				unearnedSpentKopecks > safeGrossRefundKop
					? safeGrossRefundKop
					: unearnedSpentKopecks;
			bonusDebt = unearnedSpentKopecks - deductedFromRefund;
		} else {
			bonusDebt = unearnedSpentKopecks;
		}
	}

	const netCashRefund = safeGrossRefundKop - deductedFromRefund;
	return {
		usedUnits,
		consumedValueKopecks: Number(consumedValueKop),
		grossRefundKopecks: Number(safeGrossRefundKop),
		bonusPointsToClawback: Number(bonusToClawback),
		unearnedSpentBonusPoints: Number(unearnedSpent),
		bonusDeductedFromRefundKopecks: Number(deductedFromRefund),
		bonusDebtKopecks: Number(bonusDebt),
		netCashRefundKopecks: Number(netCashRefund > 0n ? netCashRefund : 0n),
	};
}

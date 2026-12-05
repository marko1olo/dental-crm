import { z } from "zod";
import { cisCurrencyCodeSchema, regulatoryProfileSchema } from "../money.js";

export const BOOKING_CHANNEL_CODES = [
	"prodoctorov_medflex",
	"sberhealth",
	"napopravku",
	"yandex_maps",
	"2gis",
	"dente_widget",
] as const;

export const bookingChannelCodeSchema = z.enum(BOOKING_CHANNEL_CODES);
export type BookingChannelCode = z.infer<typeof bookingChannelCodeSchema>;

export const BOOKING_COMMISSION_MODELS = [
	"none",
	"fixed_per_visit",
	"percent_first_visit",
] as const;

export const bookingCommissionModelSchema = z.enum(BOOKING_COMMISSION_MODELS);
export type BookingCommissionModel = z.infer<typeof bookingCommissionModelSchema>;

export const upsertBookingChannelSchema = z
	.object({
		clinicId: z.string().uuid(),
		externalClinicId: z.string().trim().min(1).max(160),
		webhookSecret: z.string().trim().min(8).max(512).optional(),
		commissionModel: bookingCommissionModelSchema.default("none"),
		commissionValue: z.number().int().nonnegative().max(1_000_000_000).default(0),
		slotHorizonDays: z.number().int().min(1).max(365).default(30),
		isEnabled: z.boolean().default(true),
	})
	.strict();

export type UpsertBookingChannelInput = z.infer<typeof upsertBookingChannelSchema>;

export const bookingChannelConnectionDtoSchema = z
	.object({
		id: z.string().uuid(),
		organizationId: z.string().uuid(),
		clinicId: z.string().uuid(),
		channelCode: bookingChannelCodeSchema,
		externalClinicId: z.string(),
		secretVaultKey: z.string().nullable(),
		commissionModel: bookingCommissionModelSchema,
		commissionValue: z.number().int().nonnegative(),
		slotHorizonDays: z.number().int().positive(),
		isEnabled: z.boolean(),
		lastSyncAt: z.string().nullable(),
		lastError: z.string().nullable(),
	})
	.strict();

export type BookingChannelConnectionDto = z.infer<
	typeof bookingChannelConnectionDtoSchema
>;

export const bookingWebhookActionSchema = z.enum([
	"create",
	"cancel",
	"reschedule",
]);
export type BookingWebhookAction = z.infer<typeof bookingWebhookActionSchema>;

export const bookingWebhookPayloadSchema = z
	.object({
		externalClinicId: z.string().trim().min(1).max(160),
		externalBookingId: z.string().trim().min(1).max(200),
		action: bookingWebhookActionSchema.default("create"),
		doctorUserId: z.string().uuid(),
		chairId: z.string().uuid().nullable().optional(),
		startsAt: z.string().datetime({ offset: true }),
		endsAt: z.string().datetime({ offset: true }),
		patient: z
			.object({
				fullName: z.string().trim().min(1).max(240),
				phone: z.string().trim().min(6).max(40),
				birthDate: z.string().trim().max(20).nullable().optional(),
				email: z.string().trim().email().max(240).nullable().optional(),
			})
			.strict(),
		reason: z.string().trim().max(500).nullable().optional(),
		firstVisitCommissionKopecks: z
			.number()
			.int()
			.nonnegative()
			.max(1_000_000_000)
			.optional(),
		serviceTotalKopecks: z
			.number()
			.int()
			.nonnegative()
			.max(10_000_000_000)
			.optional(),
	})
	.strict();

export type BookingWebhookPayload = z.infer<typeof bookingWebhookPayloadSchema>;

export const resyncSlotsBodySchema = z
	.object({
		clinicId: z.string().uuid().optional(),
		horizonDays: z.number().int().min(1).max(90).optional(),
		outboundWebhookUrl: z.string().url().max(500).optional(),
	})
	.strict();

export type ResyncSlotsBody = z.infer<typeof resyncSlotsBodySchema>;

export const bookingSlotAlternativeSchema = z
	.object({
		startsAt: z.string(),
		endsAt: z.string(),
		doctorUserId: z.string().uuid(),
		chairId: z.string().uuid().nullable(),
	})
	.strict();

export type BookingSlotAlternative = z.infer<typeof bookingSlotAlternativeSchema>;

// --- Automated DMS Clearinghouse ---

export const DMS_COVERAGE_RULE_KINDS = [
	"allow_804n_prefix",
	"exclude_804n_prefix",
	"allow_icd10_prefix",
	"exclude_icd10_prefix",
	"co_pay_bps",
] as const;

export const dmsCoverageRuleKindSchema = z.enum(DMS_COVERAGE_RULE_KINDS);
export type DmsCoverageRuleKind = z.infer<typeof dmsCoverageRuleKindSchema>;

export const dmsCoverageRuleInputSchema = z
	.object({
		ruleKind: dmsCoverageRuleKindSchema,
		codePattern: z.string().trim().max(80).nullable().optional(),
		coPayBps: z.number().int().min(0).max(10000).nullable().optional(),
		maxQty: z.number().int().positive().max(1000).nullable().optional(),
	})
	.strict();

export type DmsCoverageRuleInput = z.infer<typeof dmsCoverageRuleInputSchema>;

export const parseDmsGuaranteeDocumentSchema = z
	.object({
		patientId: z.string().uuid(),
		insuranceContractId: z.string().uuid().optional(),
		fileName: z.string().trim().min(1).max(240).optional(),
		mimeType: z.string().trim().min(1).max(120).default("text/plain"),
		documentText: z.string().trim().min(10).max(200_000).optional(),
		documentBase64: z.string().min(4).max(4_000_000).optional(),
	})
	.strict()
	.refine(
		(val) => Boolean(val.documentText || val.documentBase64),
		"Необходимо передать documentText или documentBase64",
	);

export type ParseDmsGuaranteeDocumentInput = z.infer<
	typeof parseDmsGuaranteeDocumentSchema
>;

export const dmsCoverageCheckRequestSchema = z
	.object({
		patientId: z.string().uuid(),
		guaranteeLetterId: z.string().uuid().optional(),
		items: z
			.array(
				z
					.object({
						serviceCode804n: z.string().trim().max(80).nullable().optional(),
						icd10Code: z.string().trim().max(32).nullable().optional(),
						serviceTitle: z.string().trim().min(1).max(240),
						quantity: z.number().int().positive().max(100).default(1),
						unitPriceKopecks: z.number().int().nonnegative().max(10_000_000_000),
					})
					.strict(),
			)
			.min(1)
			.max(200),
	})
	.strict();

export type DmsCoverageCheckRequest = z.infer<
	typeof dmsCoverageCheckRequestSchema
>;

export const dmsCoverageCheckItemOutcomeSchema = z
	.object({
		serviceCode804n: z.string().nullable(),
		icd10Code: z.string().nullable(),
		serviceTitle: z.string(),
		covered: z.boolean(),
		reason: z.string(),
		insurerShareKopecks: z.number().int().nonnegative(),
		patientCoPayKopecks: z.number().int().nonnegative(),
		coPayBpsApplied: z.number().int().min(0).max(10000),
	})
	.strict();

export type DmsCoverageCheckItemOutcome = z.infer<
	typeof dmsCoverageCheckItemOutcomeSchema
>;

// --- Corporate B2B Contracts & Co-Pay ---

export const createCorporateContractSchema = z
	.object({
		companyName: z.string().trim().min(2).max(240),
		companyInn: z.string().trim().regex(/^\d{10}$|^\d{12}$/).nullable().optional(),
		depositBalanceKopecks: z.number().int().nonnegative().max(100_000_000_000).default(0),
		defaultEmployeeLimitKopecks: z
			.number()
			.int()
			.nonnegative()
			.max(10_000_000_000)
			.nullable()
			.optional(),
		defaultCopayCompanyBps: z.number().int().min(0).max(10000).default(10000),
		validFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
		validTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
		isActive: z.boolean().default(true),
		members: z
			.array(
				z
					.object({
						patientId: z.string().uuid(),
						personalLimitKopecks: z
							.number()
							.int()
							.nonnegative()
							.max(10_000_000_000)
							.nullable()
							.optional(),
						isActive: z.boolean().default(true),
					})
					.strict(),
			)
			.max(500)
			.optional(),
	})
	.strict();

export type CreateCorporateContractInput = z.infer<
	typeof createCorporateContractSchema
>;

export const addCorporateContractMemberSchema = z
	.object({
		patientId: z.string().uuid(),
		personalLimitKopecks: z
			.number()
			.int()
			.nonnegative()
			.max(10_000_000_000)
			.nullable()
			.optional(),
		isActive: z.boolean().default(true),
	})
	.strict();

export type AddCorporateContractMemberInput = z.infer<
	typeof addCorporateContractMemberSchema
>;

export const settleCorporateCopaySchema = z
	.object({
		patientId: z.string().uuid(),
		visitId: z.string().uuid().nullable().optional(),
		clinicId: z.string().uuid().nullable().optional(),
		totalAmountKopecks: z.number().int().positive().max(10_000_000_000),
		employeePaymentMethod: z.enum(["cash", "card", "sbp"]).default("card"),
		companyCopayBpsOverride: z.number().int().min(0).max(10000).optional(),
		note: z.string().trim().max(500).nullable().optional(),
	})
	.strict();

export type SettleCorporateCopayInput = z.infer<
	typeof settleCorporateCopaySchema
>;

export const generateCorporateMonthlyActSchema = z
	.object({
		periodStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
		periodEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
	})
	.strict();

export type GenerateCorporateMonthlyActInput = z.infer<
	typeof generateCorporateMonthlyActSchema
>;

// --- CIS Multi-Currency & Consolidation ---

export const updateClinicCurrencySchema = z
	.object({
		currencyCode: cisCurrencyCodeSchema,
		minorUnitDigits: z.union([z.literal(0), z.literal(2)]).optional(),
		displayFractionDigits: z.union([z.literal(0), z.literal(2)]).optional(),
		regulatoryProfile: regulatoryProfileSchema.optional(),
	})
	.strict();

export type UpdateClinicCurrencyInput = z.infer<
	typeof updateClinicCurrencySchema
>;

export const upsertCurrencyExchangeSnapshotSchema = z
	.object({
		baseCurrency: cisCurrencyCodeSchema,
		quoteCurrency: cisCurrencyCodeSchema,
		rateMicros: z.number().int().positive().max(1_000_000_000_000),
		effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
		sourceCode: z.string().trim().min(1).max(64).default("manual"),
	})
	.strict();

export type UpsertCurrencyExchangeSnapshotInput = z.infer<
	typeof upsertCurrencyExchangeSnapshotSchema
>;

export const consolidateMultiCurrencySchema = z
	.object({
		targetCurrency: cisCurrencyCodeSchema,
		effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
		entries: z
			.array(
				z
					.object({
						branchLabel: z.string().trim().min(1).max(120),
						currencyCode: cisCurrencyCodeSchema,
						amountMinor: z.number().int().safe(),
					})
					.strict(),
			)
			.min(1)
			.max(200),
	})
	.strict();

export type ConsolidateMultiCurrencyInput = z.infer<
	typeof consolidateMultiCurrencySchema
>;

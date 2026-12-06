import { z } from "zod";

export const V3B6_ANOMALY_RULE_CODES = [
	"ghost_visit_with_clinical_trace",
	"completed_visit_zero_billing",
	"cash_refund_spike",
	"unattributed_implant_writeoff",
	"off_hours_financial_mutation",
	"ledger_drift_detected",
	"price_override_abuse",
	"shift_cash_discrepancy",
	"acquiring_zreport_mismatch",
] as const;

export type V3B6AnomalyRuleCode = (typeof V3B6_ANOMALY_RULE_CODES)[number];
export const v3b6AnomalyRuleCodeSchema = z.enum(V3B6_ANOMALY_RULE_CODES);

export const V3B6_ANOMALY_SEVERITIES = ["medium", "high", "critical"] as const;
export type V3B6AnomalySeverity = (typeof V3B6_ANOMALY_SEVERITIES)[number];
export const v3b6AnomalySeveritySchema = z.enum(V3B6_ANOMALY_SEVERITIES);

export const V3B6_ANOMALY_STATUSES = [
	"open",
	"acknowledged",
	"resolved",
	"false_positive",
] as const;
export type V3B6AnomalyStatus = (typeof V3B6_ANOMALY_STATUSES)[number];
export const v3b6AnomalyStatusSchema = z.enum(V3B6_ANOMALY_STATUSES);

export const V3B6_ADJUSTMENT_NOTE_KINDS = ["debit_note", "credit_note"] as const;
export type V3B6AdjustmentNoteKind = (typeof V3B6_ADJUSTMENT_NOTE_KINDS)[number];
export const v3b6AdjustmentNoteKindSchema = z.enum(V3B6_ADJUSTMENT_NOTE_KINDS);

export const V3B6_ADJUSTMENT_REFERENCE_ENTITY_TYPES = [
	"payment",
	"invoice",
	"lab_settlement_act",
	"payroll_statement",
	"dms_registry",
	"expense",
] as const;
export type V3B6AdjustmentReferenceEntityType =
	(typeof V3B6_ADJUSTMENT_REFERENCE_ENTITY_TYPES)[number];
export const v3b6AdjustmentReferenceEntityTypeSchema = z.enum(
	V3B6_ADJUSTMENT_REFERENCE_ENTITY_TYPES,
);

export const V3B6_HANDOVER_RESOLUTION_MODES = [
	"pending_review",
	"writeoff_clinic",
	"staff_liability",
	"found_next_shift",
] as const;
export type V3B6HandoverResolutionMode =
	(typeof V3B6_HANDOVER_RESOLUTION_MODES)[number];
export const v3b6HandoverResolutionModeSchema = z.enum(
	V3B6_HANDOVER_RESOLUTION_MODES,
);

export const V3B6_ACQUIRING_PROVIDERS = [
	"sberbank",
	"tbank",
	"sbp",
	"manual_csv",
	"other",
] as const;
export type V3B6AcquiringProvider = (typeof V3B6_ACQUIRING_PROVIDERS)[number];
export const v3b6AcquiringProviderSchema = z.enum(V3B6_ACQUIRING_PROVIDERS);

export const V3B6_ACQUIRING_MATCH_STATUSES = [
	"matched",
	"terminal_only_unrecorded_in_crm",
	"crm_only_missing_on_terminal",
	"amount_mismatch",
] as const;
export type V3B6AcquiringMatchStatus =
	(typeof V3B6_ACQUIRING_MATCH_STATUSES)[number];
export const v3b6AcquiringMatchStatusSchema = z.enum(
	V3B6_ACQUIRING_MATCH_STATUSES,
);

const yearMonthSchema = z
	.string()
	.trim()
	.regex(/^\d{4}-\d{2}$/, "Формат месяца должен быть YYYY-MM");

const isoDateSchema = z
	.string()
	.trim()
	.regex(/^\d{4}-\d{2}-\d{2}$/, "Формат даты должен быть YYYY-MM-DD");

export const cohortsLtvQuerySchema = z
	.object({
		fromYm: yearMonthSchema.optional(),
		toYm: yearMonthSchema.optional(),
		clinicId: z.string().uuid().optional(),
	})
	.strict();

export type CohortsLtvQuery = z.infer<typeof cohortsLtvQuerySchema>;

export const cashflowForecastQuerySchema = z
	.object({
		horizonDays: z.coerce
			.number()
			.int()
			.refine((val) => val === 30 || val === 60, {
				message: "Горизонт прогноза должен быть 30 или 60 дней",
			})
			.default(30),
		clinicId: z.string().uuid().optional(),
	})
	.strict();

export type CashflowForecastQuery = z.infer<typeof cashflowForecastQuerySchema>;

export const warehouseRecomputeBodySchema = z
	.object({
		fromDate: isoDateSchema.optional(),
		toDate: isoDateSchema.optional(),
		clinicId: z.string().uuid().optional(),
	})
	.strict();

export type WarehouseRecomputeBody = z.infer<
	typeof warehouseRecomputeBodySchema
>;

export const createAccountingAdjustmentNoteBodySchema = z
	.object({
		noteKind: v3b6AdjustmentNoteKindSchema,
		targetClosedPeriodYm: yearMonthSchema,
		postingOpenPeriodYm: yearMonthSchema,
		referenceEntityType: v3b6AdjustmentReferenceEntityTypeSchema,
		referenceEntityId: z.string().uuid(),
		signedDeltaKopecks: z
			.number()
			.int()
			.refine((val) => val !== 0 && Number.isSafeInteger(val), {
				message: "Сумма корректировки в копейках не может быть равна нулю",
			}),
		reason: z.string().trim().min(3).max(1000),
		cashBoxId: z.string().uuid().optional(),
		shiftId: z.string().uuid().optional(),
	})
	.strict()
	.refine(
		(val) => val.postingOpenPeriodYm > val.targetClosedPeriodYm,
		{
			message:
				"Открытый период проводки (postingOpenPeriodYm) должен быть строго позже закрытого периода (targetClosedPeriodYm)",
			path: ["postingOpenPeriodYm"],
		},
	);

export type CreateAccountingAdjustmentNoteBody = z.infer<
	typeof createAccountingAdjustmentNoteBodySchema
>;

export const listAccountingAdjustmentNotesQuerySchema = z
	.object({
		targetClosedPeriodYm: yearMonthSchema.optional(),
		postingOpenPeriodYm: yearMonthSchema.optional(),
		noteKind: v3b6AdjustmentNoteKindSchema.optional(),
		limit: z.coerce.number().int().min(1).max(200).default(50),
	})
	.strict();

export type ListAccountingAdjustmentNotesQuery = z.infer<
	typeof listAccountingAdjustmentNotesQuerySchema
>;

export const recordShiftHandoverDiscrepancyBodySchema = z
	.object({
		cashBoxId: z.string().uuid().optional(),
		countedCashKopecks: z.number().int().min(0),
		expectedCashKopecks: z.number().int().min(0).optional(),
		resolutionMode: v3b6HandoverResolutionModeSchema.default("pending_review"),
		incomingCashierUserId: z.string().uuid().optional(),
		comment: z.string().trim().max(1000).optional(),
	})
	.strict();

export type RecordShiftHandoverDiscrepancyBody = z.infer<
	typeof recordShiftHandoverDiscrepancyBodySchema
>;

export const acquiringReconcileTerminalItemSchema = z
	.object({
		externalTransactionId: z.string().trim().min(1).max(128).optional(),
		rrn: z.string().trim().min(1).max(64).optional(),
		sbpOperationId: z.string().trim().min(1).max(128).optional(),
		grossAmountKopecks: z.number().int().positive(),
		transactedAt: z.string().trim().min(8).max(64),
		authCode: z.string().trim().max(32).optional(),
		terminalId: z.string().trim().max(64).optional(),
		rawPayload: z.record(z.string(), z.unknown()).optional(),
	})
	.strict();

export type AcquiringReconcileTerminalItemInput = z.infer<
	typeof acquiringReconcileTerminalItemSchema
>;

export const acquiringReconcileBodySchema = z
	.object({
		provider: v3b6AcquiringProviderSchema.default("sberbank"),
		reconciliationDate: isoDateSchema.optional(),
		terminalTotalKopecks: z.number().int().min(0).optional(),
		terminalItems: z
			.array(acquiringReconcileTerminalItemSchema)
			.max(10_000)
			.optional(),
		rawCsv: z.string().max(2_000_000).optional(),
	})
	.strict();

export type AcquiringReconcileBody = z.infer<
	typeof acquiringReconcileBodySchema
>;

export const resolveAcquiringReconciliationItemBodySchema = z
	.object({
		resolutionNote: z.string().trim().min(2).max(1000),
		resolvedStatus: z.enum(["resolved", "ignored"]).default("resolved"),
	})
	.strict();

export type ResolveAcquiringReconciliationItemBody = z.infer<
	typeof resolveAcquiringReconciliationItemBodySchema
>;

export const listFraudAuditAlertsQuerySchema = z
	.object({
		status: v3b6AnomalyStatusSchema.optional(),
		severity: v3b6AnomalySeveritySchema.optional(),
		ruleCode: v3b6AnomalyRuleCodeSchema.optional(),
		clinicId: z.string().uuid().optional(),
		limit: z.coerce.number().int().min(1).max(200).default(50),
	})
	.strict();

export type ListFraudAuditAlertsQuery = z.infer<
	typeof listFraudAuditAlertsQuerySchema
>;

export const resolveFraudAuditAlertBodySchema = z
	.object({
		status: z.enum(["acknowledged", "resolved", "false_positive"]),
		resolutionNote: z.string().trim().min(2).max(1000),
	})
	.strict();

export type ResolveFraudAuditAlertBody = z.infer<
	typeof resolveFraudAuditAlertBodySchema
>;

export const runFraudAuditScanBodySchema = z
	.object({
		clinicId: z.string().uuid().optional(),
		lookbackDays: z.coerce.number().int().min(1).max(90).default(30),
	})
	.strict();

export type RunFraudAuditScanBody = z.infer<typeof runFraudAuditScanBodySchema>;

export interface CohortLtvMonthlyRow {
	cohortYm: string;
	patientsCount: number;
	returnedPatientsCount: number;
	retentionRateBps: number;
	totalRevenueKopecks: number;
	ltvM1Kopecks: number;
	ltvM3Kopecks: number;
	ltvM6Kopecks: number;
	ltvM12Kopecks: number;
}

export interface CashflowDailyBucket {
	date: string;
	plannedInflowKopecks: number;
	scheduledAppointmentsInflowKopecks: number;
	installmentsInflowKopecks: number;
	dmsInflowKopecks: number;
	plannedOutflowKopecks: number;
	payrollOutflowKopecks: number;
	labOutflowKopecks: number;
	supplyOutflowKopecks: number;
	recurringExpensesOutflowKopecks: number;
	netDeltaKopecks: number;
	cumulativeBalanceKopecks: number;
}

export interface CashflowForecastPayload {
	horizonDays: 30 | 60;
	clinicId: string | null;
	timezone: string;
	openingCashBalanceKopecks: number;
	totalExpectedInflowKopecks: number;
	totalExpectedOutflowKopecks: number;
	projectedClosingBalanceKopecks: number;
	cashGapDates: string[];
	dailyBuckets: CashflowDailyBucket[];
}

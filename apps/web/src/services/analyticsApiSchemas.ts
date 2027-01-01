/**
 * analyticsApiSchemas.ts — Строгие Zod-схемы и типы контрактов API аналитики и отчётов руководителя.
 *
 * Инварианты (Мандаты 8be, 8bi, 8bm):
 * - Никаких слепых `as T` на ответах сети — каждый эндпоинт валидируется схемой Zod.
 * - Денежные поля сохраняют целочисленные копейки (`*Kopecks`) рядом с полями обратной совместимости.
 */

import {
	v3b6AnomalyRuleCodeSchema,
	v3b6AnomalySeveritySchema,
	v3b6AnomalyStatusSchema,
} from "@dental/shared";
import { z } from "zod";

const kopecksNumberSchema = z.union([z.number(), z.string()]).transform((val) => {
	const num = typeof val === "number" ? val : Number(val);
	return Number.isFinite(num) ? Math.trunc(num) : 0;
});

const periodRangeSchema = z.object({
	from: z.string(),
	to: z.string(),
});

// 1. GET /api/reports/financial-summary
export const reportPaymentMethodBreakdownSchema = z.object({
	method: z.enum(["cash", "card", "sbp", "deposit"]),
	label: z.string(),
	amountRub: z.number(),
	amountKopecks: kopecksNumberSchema,
	percent: z.number(),
	count: z.number().int(),
});

export const financialSummaryReportSchema = z
	.object({
		period: periodRangeSchema.optional(),
		totalRevenueRub: z.number(),
		totalRevenueKopecks: kopecksNumberSchema,
		cashInflowRub: z.number(),
		cashInflowKopecks: kopecksNumberSchema,
		depositRealizedRub: z.number(),
		depositRealizedKopecks: kopecksNumberSchema,
		invoicesCount: z.number().int(),
		totalInvoicedRub: z.number(),
		totalInvoicedKopecks: kopecksNumberSchema,
		averageCheckRub: z.number(),
		averageCheckKopecks: kopecksNumberSchema,
		paymentBreakdown: z.object({
			cash: reportPaymentMethodBreakdownSchema,
			card: reportPaymentMethodBreakdownSchema,
			sbp: reportPaymentMethodBreakdownSchema,
			deposit: reportPaymentMethodBreakdownSchema,
		}),
		isEmpty: z.boolean(),
	})
	.passthrough();

export type FinancialSummaryReport = z.infer<typeof financialSummaryReportSchema>;

// 2. GET /api/reports/revenue
export const revenueTimelinePointSchema = z.object({
	bucket: z.string(),
	revenueRub: z.number(),
	revenueKopecks: kopecksNumberSchema.optional(),
	paymentCount: z.number().int(),
	payingPatients: z.number().int(),
});

export const revenueTimelineReportSchema = z
	.object({
		period: periodRangeSchema.optional(),
		granularity: z.enum(["day", "week", "month"]),
		points: z.array(revenueTimelinePointSchema),
		totalRub: z.number(),
		totalKopecks: kopecksNumberSchema.optional(),
		isEmpty: z.boolean(),
	})
	.passthrough();

export type RevenueTimelineReport = z.infer<typeof revenueTimelineReportSchema>;

// 3. GET /api/reports/doctors
export const doctorPerformanceRowSchema = z.object({
	doctorUserId: z.string().nullable(),
	doctorName: z.string(),
	revenueRub: z.number(),
	revenueKopecks: kopecksNumberSchema.optional(),
	appointmentsTotal: z.number().int(),
	appointmentsCompleted: z.number().int(),
	appointmentsCancelled: z.number().int(),
	appointmentsNoShow: z.number().int(),
	completionRate: z.number().nullable(),
	noShowRate: z.number().nullable(),
	averageTicketRub: z.number().nullable(),
	averageTicketKopecks: kopecksNumberSchema.nullable().optional(),
	marginRub: z.null().optional(),
});

export const doctorPerformanceReportSchema = z
	.object({
		period: periodRangeSchema.optional(),
		rows: z.array(doctorPerformanceRowSchema),
		unattributedRevenueRub: z.number(),
		unattributedRevenueKopecks: kopecksNumberSchema.optional(),
		attributionNote: z.string(),
		isEmpty: z.boolean(),
	})
	.passthrough();

export type DoctorPerformanceReport = z.infer<typeof doctorPerformanceReportSchema>;

// 4. GET /api/reports/chairs
export const chairLoadRowSchema = z.object({
	chairId: z.string().nullable(),
	chairName: z.string(),
	appointments: z.number().int(),
	bookedMinutes: z.number(),
	utilization: z.number().nullable(),
});

export const chairLoadReportSchema = z
	.object({
		period: periodRangeSchema.optional(),
		rows: z.array(chairLoadRowSchema),
		basis: z.object({
			workingDays: z.number(),
			minutesPerDay: z.number(),
			totalMinutesPerChair: z.number(),
			note: z.string(),
		}),
		isEmpty: z.boolean(),
	})
	.passthrough();

export type ChairLoadReport = z.infer<typeof chairLoadReportSchema>;

// 5. GET /api/reports/appointments
export const appointmentFunnelReportSchema = z
	.object({
		period: periodRangeSchema.optional(),
		byStatus: z.record(z.string(), z.number()),
		total: z.number().int(),
		arrivalRate: z.number().nullable(),
		completionRate: z.number().nullable(),
		cancellationRate: z.number().nullable(),
		noShowRate: z.number().nullable(),
		lostAppointments: z.number().int(),
		isEmpty: z.boolean(),
	})
	.passthrough();

export type AppointmentFunnelReport = z.infer<typeof appointmentFunnelReportSchema>;

// 6. GET /api/reports/patient-flow
export const patientFlowReportSchema = z
	.object({
		period: periodRangeSchema.optional(),
		points: z.array(
			z.object({
				bucket: z.string(),
				newPatients: z.number().int(),
				returningPatients: z.number().int(),
			}),
		),
		newTotal: z.number().int(),
		returningTotal: z.number().int(),
		isEmpty: z.boolean(),
	})
	.passthrough();

export type PatientFlowReport = z.infer<typeof patientFlowReportSchema>;

// 7. GET /api/reports/schedule-load
export const scheduleLoadReportSchema = z
	.object({
		period: periodRangeSchema.optional(),
		cells: z.array(
			z.object({
				weekday: z.number().int(),
				hour: z.number().int(),
				appointments: z.number().int(),
				bookedMinutes: z.number(),
			}),
		),
		busiestWeekday: z.number().int().nullable(),
		busiestHour: z.number().int().nullable(),
		isEmpty: z.boolean(),
	})
	.passthrough();

export type ScheduleLoadReport = z.infer<typeof scheduleLoadReportSchema>;

// 8. GET /api/reports/reminder-effect
const reminderEffectGroupSchema = z.object({
	appointments: z.number().int(),
	completed: z.number().int(),
	cancelled: z.number().int(),
	noShow: z.number().int(),
	lost: z.number().int(),
	lostRate: z.number().nullable(),
});

export const reminderEffectReportSchema = z
	.object({
		period: periodRangeSchema.optional(),
		reminded: reminderEffectGroupSchema,
		notReminded: reminderEffectGroupSchema,
		lostRateDifference: z.number().nullable(),
		caveat: z.string(),
		smallestGroupSize: z.number().int(),
		enoughData: z.boolean(),
		isEmpty: z.boolean(),
	})
	.passthrough();

export type ReminderEffectReport = z.infer<typeof reminderEffectReportSchema>;

// 9. GET /api/analytics/dashboard
export const analyticsDashboardReportSchema = z
	.object({
		kpis: z
			.object({
				totalPatients: z.number(),
				totalRevenue: z.number(),
				totalRevenueKopecks: kopecksNumberSchema,
				cashKopecks: kopecksNumberSchema.optional(),
				cardKopecks: kopecksNumberSchema.optional(),
				sbpKopecks: kopecksNumberSchema.optional(),
				advanceKopecks: kopecksNumberSchema.optional(),
				totalAppointments: z.number(),
				averageCheck: z.number(),
				averageCheckKopecks: kopecksNumberSchema,
				primaryPatientsCount: z.number(),
				repeatPatientsCount: z.number(),
				chairOccupancyRatePercent: z.number(),
			})
			.passthrough(),
		planFunnelJson: z
			.array(
				z
					.object({
						name: z.string(),
						value: z.number(),
					})
					.passthrough(),
			)
			.default([]),
		tierAcceptance: z
			.object({
				totalConsultations: z.number(),
				consultationToPlanConversionPercent: z.number().nullable(),
				totalPlansCount: z.number(),
				acceptedPlansCount: z.number(),
				overallAcceptancePercent: z.number().nullable(),
				tiers: z.array(
					z
						.object({
							tier: z.string(),
							label: z.string(),
							totalPlans: z.number(),
							acceptedPlans: z.number(),
							acceptanceRatePercent: z.number().nullable(),
							totalKopecks: kopecksNumberSchema,
						})
						.passthrough(),
				),
			})
			.passthrough()
			.optional(),
		isEmpty: z.boolean(),
	})
	.passthrough();

export type AnalyticsDashboardReport = z.infer<typeof analyticsDashboardReportSchema>;

// 10. GET /api/analytics/cashflow/forecast
export const cashflowDailyBucketSchema = z.object({
	date: z.string(),
	plannedInflowKopecks: kopecksNumberSchema,
	scheduledAppointmentsInflowKopecks: kopecksNumberSchema,
	installmentsInflowKopecks: kopecksNumberSchema,
	dmsInflowKopecks: kopecksNumberSchema,
	plannedOutflowKopecks: kopecksNumberSchema,
	payrollOutflowKopecks: kopecksNumberSchema,
	labOutflowKopecks: kopecksNumberSchema,
	supplyOutflowKopecks: kopecksNumberSchema,
	recurringExpensesOutflowKopecks: kopecksNumberSchema,
	netDeltaKopecks: kopecksNumberSchema,
	cumulativeBalanceKopecks: kopecksNumberSchema,
});

export const cashflowForecastResponseSchema = z
	.object({
		horizonDays: z.union([z.literal(30), z.literal(60)]),
		clinicId: z.string().nullable(),
		timezone: z.string(),
		openingCashBalanceKopecks: kopecksNumberSchema,
		totalExpectedInflowKopecks: kopecksNumberSchema,
		totalExpectedOutflowKopecks: kopecksNumberSchema,
		projectedClosingBalanceKopecks: kopecksNumberSchema,
		cashGapDates: z.array(z.string()),
		dailyBuckets: z.array(cashflowDailyBucketSchema),
	})
	.passthrough();

export type CashflowForecastResponse = z.infer<typeof cashflowForecastResponseSchema>;

// 11. GET /api/analytics/cohorts/ltv
export const cohortLtvMonthlyRowSchema = z.object({
	cohortYm: z.string(),
	patientsCount: z.number().int(),
	returnedPatientsCount: z.number().int(),
	retentionRateBps: z.number().int(),
	totalRevenueKopecks: kopecksNumberSchema,
	ltvM1Kopecks: kopecksNumberSchema,
	ltvM3Kopecks: kopecksNumberSchema,
	ltvM6Kopecks: kopecksNumberSchema,
	ltvM12Kopecks: kopecksNumberSchema,
});

export const cohortsLtvResponseSchema = z
	.object({
		timezone: z.string(),
		clinicId: z.string().nullable(),
		fromYm: z.string().nullable(),
		toYm: z.string().nullable(),
		cohorts: z.array(cohortLtvMonthlyRowSchema),
	})
	.passthrough();

export type CohortsLtvResponse = z.infer<typeof cohortsLtvResponseSchema>;

// 12. GET /api/analytics/unit-economics
export const unitEconomicsSummarySchema = z.object({
	visitsCount: z.number().int(),
	totalChairMinutes: z.number(),
	grossBilledKopecks: kopecksNumberSchema,
	discountKopecks: kopecksNumberSchema,
	netPaidKopecks: kopecksNumberSchema,
	materialsBomKopecks: kopecksNumberSchema,
	implantsLotKopecks: kopecksNumberSchema,
	labCostKopecks: kopecksNumberSchema,
	acquiringFeeKopecks: kopecksNumberSchema,
	estimatedTaxKopecks: kopecksNumberSchema,
	payrollCostKopecks: kopecksNumberSchema,
	netContributionKopecks: kopecksNumberSchema,
	averageMarginBps: z.number(),
	chairHourContributionKopecks: kopecksNumberSchema,
	lossVisitsCount: z.number().int(),
	softNegativeVisitsCount: z.number().int(),
});

export const unitEconomicsBreakdownRowSchema = z.object({
	groupKey: z.string(),
	groupLabel: z.string(),
	visitsCount: z.number().int(),
	totalChairMinutes: z.number(),
	netPaidKopecks: kopecksNumberSchema,
	netContributionKopecks: kopecksNumberSchema,
	marginBps: z.number(),
	chairHourContributionKopecks: kopecksNumberSchema,
});

export const unitEconomicsResponseSchema = z
	.object({
		summary: unitEconomicsSummarySchema,
		groupBy: z.enum(["doctor", "chair", "category", "service"]),
		breakdown: z.array(unitEconomicsBreakdownRowSchema),
	})
	.passthrough();

export type UnitEconomicsResponse = z.infer<typeof unitEconomicsResponseSchema>;

// 13. GET /api/analytics/utilization
export const chairUtilizationAnalyticsSchema = z
	.object({
		chairUtilizationJson: z.array(
			z
				.object({
					chairId: z.string().nullable(),
					name: z.string(),
					value: z.number(),
					occupiedMinutes: z.number(),
					availableMinutes: z.number(),
					utilizationPercent: z.number(),
				})
				.passthrough(),
		),
		chairOccupancyRatePercent: z.number(),
		chairHourlyCostRub: z.number(),
		chairHourlyNominalCostRub: z.number(),
		chairHourlyCostKopecks: kopecksNumberSchema,
	})
	.passthrough();

export type ChairUtilizationAnalytics = z.infer<typeof chairUtilizationAnalyticsSchema>;

// 14. GET /api/analytics/ai-diagnostics
export const aiDiagnosticsAnalyticsSchema = z
	.object({
		reportsCount: z.number().int(),
		findingsCount: z.number().int(),
		aiExaminedCount: z.number().int(),
	})
	.passthrough();

export type AiDiagnosticsAnalytics = z.infer<typeof aiDiagnosticsAnalyticsSchema>;

// 15-17. Fraud audit alerts / scan / resolve
export const fraudAuditAlertSchema = z
	.object({
		id: z.string(),
		ruleCode: v3b6AnomalyRuleCodeSchema.or(z.string()),
		severity: v3b6AnomalySeveritySchema.or(z.string()),
		entityType: z.string(),
		entityId: z.string().nullable().optional(),
		estimatedExposureKopecks: kopecksNumberSchema,
		status: v3b6AnomalyStatusSchema.or(z.string()),
		resolutionNote: z.string().nullable().optional(),
		detectedAt: z.string().optional(),
		resolvedAt: z.string().nullable().optional(),
		patientId: z.string().nullable().optional(),
		patientName: z.string().nullable().optional(),
		doctorName: z.string().nullable().optional(),
		occurredAt: z.string().nullable().optional(),
		entityTitle: z.string().nullable().optional(),
		visitId: z.string().nullable().optional(),
		invoiceId: z.string().nullable().optional(),
		shiftId: z.string().nullable().optional(),
	})
	.passthrough();

export type FraudAuditAlert = z.infer<typeof fraudAuditAlertSchema>;

export const fraudAuditAlertsListResponseSchema = z
	.object({
		alerts: z.array(fraudAuditAlertSchema),
	})
	.passthrough();

export const fraudAuditScanResponseSchema = z
	.object({
		scannedRules: z.number().int(),
		alertsDetected: z.number().int(),
		alertsInserted: z.number().int(),
		byRule: z.record(z.string(), z.number()).optional(),
	})
	.passthrough();

export type FraudAuditScanResponse = z.infer<typeof fraudAuditScanResponseSchema>;

export const fraudAuditResolveResponseSchema = z
	.object({
		alert: fraudAuditAlertSchema,
	})
	.passthrough();

// 18. POST /api/analytics/rebooking-conversion
export const recordRebookingConversionResponseSchema = z
	.object({
		success: z.boolean().optional(),
		data: z.record(z.string(), z.unknown()).optional(),
		attribution: z
			.object({
				timeDeltaMinutes: z.number(),
				creditedRole: z.enum(["doctor", "administrator"]),
				attributionReason: z.string(),
			})
			.optional(),
	})
	.passthrough();

export type RecordRebookingConversionResponse = z.infer<
	typeof recordRebookingConversionResponseSchema
>;

// 19. POST /api/analytics/warehouse/recompute
export const warehouseRecomputeResponseSchema = z
	.object({
		rowsUpserted: z.number().int(),
		timezone: z.string(),
	})
	.passthrough();

export type WarehouseRecomputeResponse = z.infer<typeof warehouseRecomputeResponseSchema>;

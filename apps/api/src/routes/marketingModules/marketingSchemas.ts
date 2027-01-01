/**
 * marketingSchemas.ts — Layer 0: Zod-схемы и DTO маркетинговой сквозной аналитики,
 * UTM-кампаний, каналов привлечения и когортного анализа (Фичи #28 и #35).
 */

import { z } from "zod";
import {
	patientFieldRequirementsSchema,
	DEFAULT_PATIENT_FIELD_REQUIREMENTS,
} from "@dental/shared";

export { patientFieldRequirementsSchema, DEFAULT_PATIENT_FIELD_REQUIREMENTS };

/** Zod-схема параметров UTM метки */
export const marketingUtmSchema = z.object({
	utm_source: z.string().optional().default(""),
	utm_medium: z.string().optional().default(""),
	utm_campaign: z.string().optional().default(""),
	utm_content: z.string().optional().default(""),
	utm_term: z.string().optional().default(""),
}).strict();

export type MarketingUtmParams = z.infer<typeof marketingUtmSchema>;

/** Строгий реляционный енам каналов привлечения (Мандат 8ap) */
export const relationalMarketingChannelEnum = z.enum([
	"referral", // сарафан (рекомендации, родственники)
	"maps", // Яндекс Карты / 2ГИС
	"website", // онлайн-запись (сайт клиники)
	"telephony", // АТС (входящие вызовы)
	"partner", // страховая / партнеры
]);

export type RelationalMarketingChannel = z.infer<typeof relationalMarketingChannelEnum>;

/** Допустимые идентификаторы каналов привлечения */
export const marketingChannelKeySchema = z.enum([
	"referral",
	"word_of_mouth",
	"maps",
	"website",
	"telephony",
	"partner",
	"website_widget",
	"yandex_maps",
	"gis2",
	"gis_2",
	"prodoctorov",
	"tg_bot",
	"wa_bot",
]);

export type MarketingChannelKey = z.infer<typeof marketingChannelKeySchema>;

/** Статистика отдельного канала онлайн-самозаписи */
export const channelStatsSchema = z.object({
	key: z.string(),
	nameRu: z.string(),
	categoryRu: z.string(),
	isOnlineSelfBooking: z.boolean().default(true),
	viewsCount: z.number().int().nonnegative().nullable(),
	slotSelectedCount: z.number().int().nonnegative().nullable(),
	bookingsCount: z.number().int().nonnegative(),
	attendedCount: z.number().int().nonnegative(),
	noShowCount: z.number().int().nonnegative(),
	paidPatientsCount: z.number().int().nonnegative(),
	revenueKopecks: z.number().int(),
	spentKopecks: z.number().int(),
	romiPercent: z.number().nullable(),
	cacKopecks: z.number().int().nonnegative().nullable(),
}).strict();

export type ChannelStats = z.infer<typeof channelStatsSchema>;

/** Статистика воронки регистратуры и звонков */
export const telephonyAdminFunnelSchema = z.object({
	incomingCallsCount: z.number().int().nonnegative(),
	answeredCallsCount: z.number().int().nonnegative(),
	bookedAppointmentsCount: z.number().int().nonnegative(),
	attendedCount: z.number().int().nonnegative(),
	noShowCount: z.number().int().nonnegative(),
	paidPatientsCount: z.number().int().nonnegative(),
	revenueKopecks: z.number().int(),
	spentKopecks: z.number().int(),
	avgCallDurationSeconds: z.number().int().nonnegative().nullable(),
	attendanceRatePercent: z.number().nullable(),
	conversionCallToBookingPercent: z.number().nullable(),
}).strict();

export type TelephonyAdminFunnel = z.infer<typeof telephonyAdminFunnelSchema>;

/** Атрибуция отдельного пациента с защитой ПДн (152-ФЗ / 323-ФЗ) */
export const patientAttributionItemSchema = z.object({
	id: z.string(),
	patientId: z.string(),
	patientFullName: z.string(),
	phone: z.string(),
	createdAtIso: z.string(),
	channelKey: z.string(),
	channelNameRu: z.string(),
	categoryRu: z.string(),
	utm: marketingUtmSchema.optional(),
	externalIds: z.record(z.string(), z.string()).default({}),
	currentStage: z.enum(["call", "booked", "attended", "paid_plan"]),
	totalPaidKopecks: z.number().int(),
	treatmentPlanTitle: z.string().nullable(),
	notes: z.string().optional(),
}).strict();

export type PatientAttributionItem = z.infer<typeof patientAttributionItemSchema>;

/** Сводка маркетинговой атрибуции */
export const marketingAttributionSummarySchema = z.object({
	totalOnlineBookings: z.number().int().nonnegative(),
	totalOnlineAttended: z.number().int().nonnegative(),
	totalOnlineRevenueKopecks: z.number().int(),
	totalOnlineSpentKopecks: z.number().int(),
	onlineSharePercent: z.number().nullable(),
	adminSharePercent: z.number().nullable(),
	savedAdminHours: z.number().nullable(),
	totalCount: z.number().int().nonnegative().optional(),
	truncated: z.boolean().optional(),
}).strict();

export type MarketingAttributionSummary = z.infer<typeof marketingAttributionSummarySchema>;

/** Полный ответ эндпоинта /api/marketing/attribution */
export const marketingAttributionResponseSchema = z.object({
	organizationId: z.string(),
	selfBookingChannels: z.array(channelStatsSchema),
	telephonyAdminFunnel: telephonyAdminFunnelSchema,
	attributions: z.array(patientAttributionItemSchema),
	summary: marketingAttributionSummarySchema,
}).strict();

export type MarketingAttributionResponse = z.infer<typeof marketingAttributionResponseSchema>;

/** Шаг воронки онлайн-самозаписи */
export const funnelStepSchema = z.object({
	stage: z.string(),
	title: z.string(),
	count: z.number().int().nonnegative().nullable(),
	dropoffPercent: z.number().nullable(),
}).strict();

export type FunnelStep = z.infer<typeof funnelStepSchema>;

/** Ответ пошаговой воронки онлайн-самозаписи */
export const onlineBookingFunnelResponseSchema = z.object({
	steps: z.array(funnelStepSchema),
	overallConversionPercent: z.number().nullable(),
	attendanceRatePercent: z.number().nullable(),
	totalRevenueKopecks: z.number().int(),
}).strict();

export type OnlineBookingFunnelResponse = z.infer<typeof onlineBookingFunnelResponseSchema>;

const marketingReportDateSchema = z
	.string()
	.trim()
	.regex(/^\d{4}-\d{2}-\d{2}$/, "Ожидается дата в формате YYYY-MM-DD")
	.refine((val) => {
		const [yStr, mStr, dStr] = val.split("-");
		const y = Number(yStr);
		const m = Number(mStr);
		const d = Number(dStr);
		if (m < 1 || m > 12 || d < 1) return false;
		return d <= new Date(Date.UTC(y, m, 0)).getUTCDate();
	}, "Некорректная календарная дата");

/** Параметры запроса сводных маркетинговых отчетов */
export const marketingReportsQuerySchema = z
	.object({
		format: z.enum(["json", "csv"]).optional().default("json"),
		period: z.string().trim().min(1).max(32).optional(),
		from: marketingReportDateSchema.optional(),
		to: marketingReportDateSchema.optional(),
	})
	.strict()
	.refine(
		(q) => !q.from || !q.to || q.from <= q.to,
		{ message: "Дата начала периода не может быть позже даты окончания", path: ["from"] },
	);

export type MarketingReportsQuery = z.infer<typeof marketingReportsQuerySchema>;

/** Когортный анализ маркетинга */
export const marketingCohortSchema = z.object({
	cohortMonth: z.string(), // YYYY-MM
	channelKey: z.string(),
	initialLeads: z.number().int().nonnegative(),
	firstMonthAttended: z.number().int().nonnegative(),
	activePatientsM3: z.number().int().nonnegative(),
	activePatientsM6: z.number().int().nonnegative(),
	retentionRatePercent: z.number().nullable(),
	totalRevenueKopecks: z.number().int(),
	ltvKopecks: z.number().int(),
	cacKopecks: z.number().int().nonnegative().nullable(),
	romiPercent: z.number().nullable(),
}).strict();

export type MarketingCohort = z.infer<typeof marketingCohortSchema>;

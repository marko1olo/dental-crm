/**
 * aggregatorTypes.ts — Типы, константы каналов и строгие Zod-схемы (.strict())
 * для шины агрегаторов и карт РФ + СНГ (Волна W50 / H-24).
 */

import { z } from "zod";
import type { TenantDb } from "../../../db/rls.js";
import type { IntegrationConnectionStatus } from "../integrationAuthHealth.js";

export const AGGREGATOR_CHANNELS = [
	"yandex_maps",
	"two_gis",
	"sberhealth",
	"napopravku",
	"idoctor_kz",
	"one_zero_three_by",
] as const;

export const aggregatorChannelSchema = z.enum(AGGREGATOR_CHANNELS);
export type AggregatorChannel = z.infer<typeof aggregatorChannelSchema>;

export const AGGREGATOR_EVENT_TYPES = [
	"slot_clicked",
	"booked",
	"confirmed",
	"visited",
	"canceled",
	"no_show",
] as const;

export const aggregatorEventTypeSchema = z.enum(AGGREGATOR_EVENT_TYPES);
export type AggregatorEventType = z.infer<typeof aggregatorEventTypeSchema>;

export const AGGREGATOR_COMMISSION_MODELS = [
	"none",
	"fixed_per_visit",
	"percent_first_visit",
] as const;

export const aggregatorCommissionModelSchema = z.enum(AGGREGATOR_COMMISSION_MODELS);
export type AggregatorCommissionModel = z.infer<typeof aggregatorCommissionModelSchema>;

export const AGGREGATOR_DISPLAY_NAMES_RU: Readonly<Record<AggregatorChannel, string>> = {
	yandex_maps: "Яндекс Карты и Яндекс Медицина",
	two_gis: "2ГИС Онлайн-Запись",
	sberhealth: "СберЗдоровье",
	napopravku: "НаПоправку",
	idoctor_kz: "iDoctor.kz (Казахстан)",
	one_zero_three_by: "103.by (Беларусь)",
};

export const AGGREGATOR_CURRENCY_BY_CHANNEL: Readonly<Record<AggregatorChannel, string>> = {
	yandex_maps: "RUR",
	two_gis: "RUB",
	sberhealth: "RUB",
	napopravku: "RUB",
	idoctor_kz: "KZT",
	one_zero_three_by: "BYN",
};

export const aggregatorSlotsQuerySchema = z
	.object({
		organizationId: z.string().uuid().optional(),
		clinicExternalId: z.string().trim().min(1).max(160).optional(),
		doctorId: z.string().trim().min(1).max(160).optional(),
		startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
		endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
		durationMinutes: z.coerce.number().int().min(10).max(240).default(30),
	})
	.strict();

export type AggregatorSlotsQuery = z.infer<typeof aggregatorSlotsQuerySchema>;

export const aggregatorPatientSchema = z
	.object({
		fullName: z.string().trim().min(1).max(240).optional(),
		full_name: z.string().trim().min(1).max(240).optional(),
		name: z.string().trim().min(1).max(240).optional(),
		phone: z.string().trim().min(5).max(40).optional(),
		birthDate: z.string().trim().max(24).nullable().optional(),
		birth_date: z.string().trim().max(24).nullable().optional(),
		email: z.string().trim().max(240).nullable().optional(),
	})
	.strict();

export const aggregatorWebhookBodySchema = z
	.object({
		event: z.string().trim().max(64).optional(),
		action: z.string().trim().max(64).optional(),
		status: z.string().trim().max(64).optional(),
		organizationId: z.string().uuid().optional(),
		organization_id: z.string().uuid().optional(),
		clinicExternalId: z.string().trim().min(1).max(160).optional(),
		clinic_external_id: z.string().trim().min(1).max(160).optional(),
		externalClinicId: z.string().trim().min(1).max(160).optional(),
		deliveryId: z.string().trim().min(1).max(200).optional(),
		delivery_id: z.string().trim().min(1).max(200).optional(),
		bookingId: z.string().trim().min(1).max(200).optional(),
		booking_id: z.string().trim().min(1).max(200).optional(),
		externalBookingId: z.string().trim().min(1).max(200).optional(),
		external_booking_id: z.string().trim().min(1).max(200).optional(),
		orderId: z.string().trim().min(1).max(200).optional(),
		clickId: z.string().trim().min(1).max(200).optional(),
		click_id: z.string().trim().min(1).max(200).optional(),
		doctorId: z.string().trim().min(1).max(160).optional(),
		doctor_id: z.string().trim().min(1).max(160).optional(),
		doctorUserId: z.string().trim().min(1).max(160).optional(),
		doctor_user_id: z.string().trim().min(1).max(160).optional(),
		chairId: z.string().uuid().nullable().optional(),
		chair_id: z.string().uuid().nullable().optional(),
		startsAt: z.string().trim().max(64).optional(),
		starts_at: z.string().trim().max(64).optional(),
		endsAt: z.string().trim().max(64).optional(),
		ends_at: z.string().trim().max(64).optional(),
		durationMinutes: z.coerce.number().int().min(5).max(360).optional(),
		duration_minutes: z.coerce.number().int().min(5).max(360).optional(),
		serviceId: z.string().trim().max(160).optional(),
		service_id: z.string().trim().max(160).optional(),
		servicePriceKopecks: z.union([z.number().int().nonnegative(), z.string().regex(/^\d+$/)]).optional(),
		yandexBusinessPaidContract: z.boolean().optional(),
		utmSource: z.string().trim().max(120).optional(),
		utmCampaign: z.string().trim().max(120).optional(),
		utmMedium: z.string().trim().max(120).optional(),
		reason: z.string().trim().max(500).optional(),
		comment: z.string().trim().max(500).optional(),
		patient: aggregatorPatientSchema.optional(),
		patientName: z.string().trim().max(240).optional(),
		patient_name: z.string().trim().max(240).optional(),
		patientPhone: z.string().trim().max(40).optional(),
		patient_phone: z.string().trim().max(40).optional(),
		patientBirthDate: z.string().trim().max(24).nullable().optional(),
		patientEmail: z.string().trim().max(240).nullable().optional(),
		appointment: z
			.object({
				doctorId: z.string().trim().max(160).optional(),
				doctor_id: z.string().trim().max(160).optional(),
				doctorUserId: z.string().trim().max(160).optional(),
				doctor_user_id: z.string().trim().max(160).optional(),
				chairId: z.string().uuid().nullable().optional(),
				startsAt: z.string().trim().max(64).optional(),
				starts_at: z.string().trim().max(64).optional(),
				endsAt: z.string().trim().max(64).optional(),
				ends_at: z.string().trim().max(64).optional(),
				durationMinutes: z.coerce.number().int().min(5).max(360).optional(),
				reason: z.string().trim().max(500).optional(),
				comment: z.string().trim().max(500).optional(),
			})
			.strict()
			.optional(),
	})
	.strict();

export type AggregatorWebhookBody = z.infer<typeof aggregatorWebhookBodySchema>;

export const slotClickedBodySchema = z
	.object({
		channel: aggregatorChannelSchema.default("yandex_maps"),
		clinicExternalId: z.string().trim().min(1).max(160).optional(),
		doctorId: z.string().uuid().optional(),
		slotStartsAt: z.string().datetime({ offset: true }),
		slotEndsAt: z.string().datetime({ offset: true }).optional(),
		serviceId: z.string().trim().max(160).optional(),
		clickId: z.string().trim().min(1).max(200),
		yandexBusinessPaidContract: z.boolean().optional(),
		utmSource: z.string().trim().max(120).optional(),
		utmCampaign: z.string().trim().max(120).optional(),
		utmMedium: z.string().trim().max(120).optional(),
	})
	.strict();

export type SlotClickedBody = z.infer<typeof slotClickedBodySchema>;

export const aggregatorStatusSyncBodySchema = z
	.object({
		externalBookingId: z.string().trim().min(1).max(200),
		appointmentId: z.string().uuid().optional(),
		status: z.enum(["confirmed", "visited", "canceled", "no_show"]),
		reason: z.string().trim().max(500).optional(),
	})
	.strict();

export type AggregatorStatusSyncBody = z.infer<typeof aggregatorStatusSyncBodySchema>;

export const aggregatorSettingsUpdateSchema = z
	.object({
		channel: aggregatorChannelSchema,
		isEnabled: z.boolean().default(true),
		clinicExternalId: z.string().trim().min(1).max(160),
		orgSlug: z.string().trim().min(2).max(120).optional(),
		webhookUrl: z.string().trim().url().max(512).nullable().optional(),
		healthProbeUrl: z.string().trim().url().max(512).nullable().optional(),
		apiToken: z.string().trim().min(4).max(512).optional(),
		tokenExpiresAt: z.string().datetime({ offset: true }).nullable().optional(),
		webhookSecret: z.string().trim().min(4).max(512).optional(),
		autoConfirmBookings: z.boolean().default(true),
		yandexBusinessPaidContract: z.boolean().default(false),
		commissionModel: aggregatorCommissionModelSchema.default("none"),
		commissionKopecks: z.number().int().nonnegative().max(1_000_000_000).default(0),
		commissionBps: z.number().int().min(0).max(10000).default(0),
		slotHorizonDays: z.number().int().min(1).max(90).default(14),
		defaultChairId: z.string().uuid().nullable().optional(),
	})
	.strict();

export type AggregatorSettingsUpdateBody = z.infer<typeof aggregatorSettingsUpdateSchema>;

export const aggregatorHealthProbeBodySchema = z
	.object({
		healthProbeUrl: z.string().trim().url().max(512).optional(),
	})
	.strict();

export type AggregatorHealthProbeBody = z.infer<typeof aggregatorHealthProbeBodySchema>;

export const aggregatorRoiQuerySchema = z
	.object({
		channel: aggregatorChannelSchema.optional(),
		startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
		endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
	})
	.strict();

export type AggregatorRoiQuery = z.infer<typeof aggregatorRoiQuerySchema>;

export interface AggregatorPublicSlotItem {
	readonly startsAt: string;
	readonly endsAt: string;
	readonly startsAtClinicLocal: string;
	readonly endsAtClinicLocal: string;
	readonly durationMinutes: number;
	readonly clinicTimeZone: string;
}

export interface AggregatorPublicDoctorSlots {
	readonly clinicId: string;
	readonly doctorId: string;
	readonly doctorName: string;
	readonly specialty: string;
	readonly servicePriceKopecks: string;
	readonly serviceTitle: string;
	readonly clinicTimeZone: string;
	readonly availableSlotsCount: number;
	readonly slots: readonly AggregatorPublicSlotItem[];
}

export interface AggregatorPublicSlotsResult {
	readonly success: true;
	readonly channel: AggregatorChannel;
	readonly clinicId: string;
	readonly clinicTimeZone: string;
	readonly startDate: string;
	readonly endDate: string;
	readonly totalAvailableSlots: number;
	readonly doctors: readonly AggregatorPublicDoctorSlots[];
}

export interface AggregatorStoredChannelConfig {
	readonly channel: AggregatorChannel;
	readonly isEnabled: boolean;
	readonly clinicExternalId: string;
	readonly orgSlug?: string | undefined;
	readonly webhookUrl?: string | undefined;
	readonly healthProbeUrl?: string | undefined;
	readonly autoConfirmBookings: boolean;
	readonly yandexBusinessPaidContract: boolean;
	readonly commissionModel: AggregatorCommissionModel;
	readonly commissionKopecks: number;
	readonly commissionBps: number;
	readonly slotHorizonDays: number;
	readonly defaultChairId?: string | null | undefined;
	readonly tokenExpiresAt?: string | null | undefined;
	readonly lastAuthStatus?: IntegrationConnectionStatus | undefined;
	readonly updatedAtIso: string;
}

export interface AggregatorResolvedConfig extends AggregatorStoredChannelConfig {
	readonly organizationId: string;
	readonly apiToken: string | null;
	readonly webhookSecret: string | null;
}

export interface AggregatorNormalizedWebhookEvent {
	readonly channel: AggregatorChannel;
	readonly eventType: AggregatorEventType;
	readonly deliveryId: string;
	readonly externalBookingId: string;
	readonly clinicExternalId?: string | undefined;
	readonly doctorId?: string | undefined;
	readonly chairId?: string | null | undefined;
	readonly startsAtIso?: string | undefined;
	readonly endsAtIso?: string | undefined;
	readonly durationMinutes: number;
	readonly patientName: string;
	readonly patientPhone: string;
	readonly patientBirthDate?: string | null | undefined;
	readonly patientEmail?: string | null | undefined;
	readonly clickId?: string | undefined;
	readonly serviceId?: string | undefined;
	readonly servicePriceKopecks?: bigint | undefined;
	readonly yandexBusinessPaidContract?: boolean | undefined;
	readonly acquisitionChannel: AggregatorChannel;
	readonly utmSource: string;
	readonly utmCampaign?: string | undefined;
	readonly utmMedium?: string | undefined;
	readonly reason?: string | undefined;
	readonly comment?: string | undefined;
}

export interface AggregatorHttpTransportOptions {
	readonly fetchFn?: typeof fetch | undefined;
	readonly timeoutMs?: number | undefined;
	readonly allowTestLoopback?: boolean | undefined;
	readonly explicitAllowedHosts?: readonly string[] | undefined;
}

export interface AggregatorOutboundResult {
	readonly ok: boolean;
	readonly statusCode: number;
	readonly latencyMs: number;
	readonly errorCode?: string | undefined;
	readonly connectionStatus?: IntegrationConnectionStatus | undefined;
	readonly needsReauth?: boolean | undefined;
	readonly retryable?: boolean | undefined;
	readonly tokenExpiresAt?: string | null | undefined;
	readonly humanMessageRu: string;
}

export interface AggregatorStatusSyncRequest {
	readonly organizationId: string;
	readonly channel: AggregatorChannel;
	readonly externalBookingId: string;
	readonly appointmentId: string;
	readonly status: "confirmed" | "visited" | "canceled" | "no_show";
	readonly reason?: string | undefined;
	readonly yandexBusinessPaidContract: boolean;
	readonly clinicTimeZone: string;
	readonly occurredAtIso: string;
	readonly config: AggregatorResolvedConfig;
}

export interface AggregatorClickDispatchRequest {
	readonly organizationId: string;
	readonly clickId: string;
	readonly doctorId?: string | undefined;
	readonly serviceId?: string | undefined;
	readonly slotStartsAt: string;
	readonly yandexBusinessPaidContract: boolean;
	readonly config: AggregatorResolvedConfig;
}

export type AggregatorSpecStatus =
	| "official_public_spec"
	| "rta_polling_required"
	| "closed_partner_spec";

export interface AggregatorAdapter {
	readonly channel: AggregatorChannel;
	readonly displayName: string;
	readonly signatureHeaders: readonly string[];
	readonly specStatus?: AggregatorSpecStatus | undefined;
	readonly specNotes?: string | undefined;
	verifyWebhookAuth(input: {
		readonly rawBodyBuffer: Buffer;
		readonly headers: Readonly<Record<string, string | string[] | undefined>>;
		readonly config: AggregatorResolvedConfig;
	}): boolean;
	parseWebhookPayload(
		body: AggregatorWebhookBody,
		config: AggregatorResolvedConfig,
	): AggregatorNormalizedWebhookEvent;
	formatPublicSlots(
		result: AggregatorPublicSlotsResult,
		config: AggregatorResolvedConfig | null,
	): Record<string, unknown>;
	syncBookingStatus(
		req: AggregatorStatusSyncRequest,
		transport?: AggregatorHttpTransportOptions,
	): Promise<AggregatorOutboundResult>;
	pushClickEvent?(
		req: AggregatorClickDispatchRequest,
		transport?: AggregatorHttpTransportOptions,
	): Promise<AggregatorOutboundResult>;
	healthProbe(
		config: AggregatorResolvedConfig,
		overrideUrl?: string | undefined,
		transport?: AggregatorHttpTransportOptions,
	): Promise<AggregatorOutboundResult>;
}

export interface AggregatorTxRunner {
	readonly runReadTx: <T>(fn: (tx: TenantDb) => Promise<T>) => Promise<T>;
	readonly runWriteTx: <T>(fn: (tx: TenantDb) => Promise<T>) => Promise<T>;
}

export interface AggregatorServiceDeps {
	readonly transport?: AggregatorHttpTransportOptions | undefined;
}

export interface AggregatorRoiChannelStats {
	readonly channel: AggregatorChannel;
	readonly displayName: string;
	readonly yandexBusinessPaidContract: boolean;
	readonly clicksCount: number;
	readonly bookedCount: number;
	readonly confirmedCount: number;
	readonly visitedCount: number;
	readonly canceledCount: number;
	readonly noShowCount: number;
	readonly expectedCommissionKopecks: string;
	readonly commissionSavedKopecks: string;
	readonly revenueKopecks: string;
}

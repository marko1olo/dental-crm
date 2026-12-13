/**
 * yandexMapsBookingAdapter.ts — Адаптер Яндекс Карт и Яндекс Медицины (Booking Partners API).
 *
 * Реализует:
 * - Выдачу свободных слотов в формате Yandex Maps Booking Partners API (Zero-PHI)
 * - Обработку входящих вебхуков бронирования/подтверждения/отмены с HMAC/Bearer timingSafeEqual
 * - Обязательную фиксацию и отправку фактов нажатия `slot_clicked` (требование Яндекса с апреля 2025 г.)
 * - Учёт флага возмездного договора `yandexBusinessPaidContract` (с февраля 2026 г.)
 * - Обратную синхронизацию `visited | canceled | no_show` строго вне PG TX
 */

import {
	executeStandardHealthProbe,
	executeStandardOutboundJsonPost,
	extractStandardWebhookFields,
	verifyAggregatorHmacOrBearer,
} from "./aggregatorTransport.js";
import type {
	AggregatorAdapter,
	AggregatorClickDispatchRequest,
	AggregatorHttpTransportOptions,
	AggregatorNormalizedWebhookEvent,
	AggregatorOutboundResult,
	AggregatorPublicSlotsResult,
	AggregatorResolvedConfig,
	AggregatorStatusSyncRequest,
	AggregatorWebhookBody,
} from "./aggregatorTypes.js";

const YANDEX_SIGNATURE_HEADERS = [
	"x-yandex-signature",
	"x-yandex-maps-signature",
	"x-yandex-booking-signature",
] as const;

export const yandexMapsBookingAdapter: AggregatorAdapter = {
	channel: "yandex_maps",
	displayName: "Яндекс Карты и Яндекс Медицина",
	signatureHeaders: YANDEX_SIGNATURE_HEADERS,

	verifyWebhookAuth(input) {
		return verifyAggregatorHmacOrBearer({
			rawBodyBuffer: input.rawBodyBuffer,
			headers: input.headers,
			signatureHeaders: YANDEX_SIGNATURE_HEADERS,
			config: input.config,
		});
	},

	parseWebhookPayload(
		body: AggregatorWebhookBody,
		config: AggregatorResolvedConfig,
	): AggregatorNormalizedWebhookEvent {
		return extractStandardWebhookFields(
			"yandex_maps",
			body,
			config,
			"Запись через Яндекс Карты",
		);
	},

	formatPublicSlots(
		result: AggregatorPublicSlotsResult,
		config: AggregatorResolvedConfig | null,
	): Record<string, unknown> {
		return {
			success: true,
			channel: "yandex_maps",
			protocol: "yandex_maps_booking_partners_v2",
			clinicId: result.clinicId,
			clinicTimeZone: result.clinicTimeZone,
			yandexBusinessPaidContract: config?.yandexBusinessPaidContract ?? false,
			requiresSlotClickTracking: true,
			startDate: result.startDate,
			endDate: result.endDate,
			totalAvailableSlots: result.totalAvailableSlots,
			resources: result.doctors.map((doc) => ({
				clinicId: doc.clinicId,
				doctorId: doc.doctorId,
				doctorName: doc.doctorName,
				specialty: doc.specialty,
				serviceTitle: doc.serviceTitle,
				servicePriceKopecks: doc.servicePriceKopecks,
				currency: "RUR",
				clinicTimeZone: doc.clinicTimeZone,
				availableSlotsCount: doc.availableSlotsCount,
				slots: doc.slots.map((slot) => ({
					startsAt: slot.startsAt,
					endsAt: slot.endsAt,
					startsAtLocal: slot.startsAtClinicLocal,
					endsAtLocal: slot.endsAtClinicLocal,
					durationMinutes: slot.durationMinutes,
				})),
			})),
		};
	},

	async pushClickEvent(
		req: AggregatorClickDispatchRequest,
		transport?: AggregatorHttpTransportOptions,
	): Promise<AggregatorOutboundResult> {
		return executeStandardOutboundJsonPost({
			channel: "yandex_maps",
			url: req.config.webhookUrl,
			bearerOrSecret: req.config.apiToken ?? req.config.webhookSecret,
			payload: {
				event: "slot_clicked",
				channel: "yandex_maps",
				clinicExternalId: req.config.clinicExternalId,
				clickId: req.clickId,
				doctorId: req.doctorId ?? null,
				serviceId: req.serviceId ?? null,
				slotStartsAt: req.slotStartsAt,
				yandexBusinessPaidContract: req.yandexBusinessPaidContract,
			},
			successMessageRu: "Событие нажатия slot_clicked передано в Яндекс Карты",
			skippedMessageRu: "Событие slot_clicked зафиксировано локально (внешний URL Яндекса не настроен)",
			transport: {
				...transport,
				allowTestLoopback:
					transport?.allowTestLoopback ?? req.config.allowTestLoopback ?? false,
			},
		});
	},

	async syncBookingStatus(
		req: AggregatorStatusSyncRequest,
		transport?: AggregatorHttpTransportOptions,
	): Promise<AggregatorOutboundResult> {
		const yandexStatus =
			req.status === "visited"
				? "VISITED"
				: req.status === "no_show"
					? "NO_SHOW"
					: req.status === "canceled"
						? "CANCELLED"
						: "CONFIRMED";

		return executeStandardOutboundJsonPost({
			channel: "yandex_maps",
			url: req.config.webhookUrl,
			bearerOrSecret: req.config.apiToken ?? req.config.webhookSecret,
			payload: {
				event: "booking_status_changed",
				channel: "yandex_maps",
				clinicExternalId: req.config.clinicExternalId,
				externalBookingId: req.externalBookingId,
				appointmentId: req.appointmentId,
				status: yandexStatus,
				normalizedStatus: req.status,
				yandexBusinessPaidContract: req.yandexBusinessPaidContract,
				clinicTimeZone: req.clinicTimeZone,
				occurredAtIso: req.occurredAtIso,
				...(req.reason ? { reason: req.reason } : {}),
			},
			successMessageRu: `Статус ${req.status} синхронизирован с Яндекс Картами`,
			skippedMessageRu: `Статус ${req.status} сохранён локально (внешний URL Яндекс Карт не настроен)`,
			transport: {
				...transport,
				allowTestLoopback:
					transport?.allowTestLoopback ?? req.config.allowTestLoopback ?? false,
			},
		});
	},

	async healthProbe(
		config: AggregatorResolvedConfig,
		overrideUrl?: string,
		transport?: AggregatorHttpTransportOptions,
	): Promise<AggregatorOutboundResult> {
		return executeStandardHealthProbe({
			channel: "yandex_maps",
			displayName: this.displayName,
			config,
			overrideUrl,
			transport,
		});
	},
};

/**
 * twoGisBookingAdapter.ts — Адаптер 2ГИС Онлайн-Запись (слоты, вебхук, автоподтверждение и отмена).
 */

import {
	executeStandardHealthProbe,
	executeStandardOutboundJsonPost,
	extractStandardWebhookFields,
	verifyAggregatorHmacOrBearer,
} from "./aggregatorTransport.js";
import type {
	AggregatorAdapter,
	AggregatorHttpTransportOptions,
	AggregatorNormalizedWebhookEvent,
	AggregatorOutboundResult,
	AggregatorPublicSlotsResult,
	AggregatorResolvedConfig,
	AggregatorStatusSyncRequest,
	AggregatorWebhookBody,
} from "./aggregatorTypes.js";

const TWO_GIS_SIGNATURE_HEADERS = [
	"x-2gis-signature",
	"x-twogis-signature",
	"x-2gis-token",
] as const;

export const twoGisBookingAdapter: AggregatorAdapter = {
	channel: "two_gis",
	displayName: "2ГИС Онлайн-Запись",
	signatureHeaders: TWO_GIS_SIGNATURE_HEADERS,

	verifyWebhookAuth(input) {
		return verifyAggregatorHmacOrBearer({
			rawBodyBuffer: input.rawBodyBuffer,
			headers: input.headers,
			signatureHeaders: TWO_GIS_SIGNATURE_HEADERS,
			config: input.config,
		});
	},

	parseWebhookPayload(
		body: AggregatorWebhookBody,
		config: AggregatorResolvedConfig,
	): AggregatorNormalizedWebhookEvent {
		return extractStandardWebhookFields(
			"two_gis",
			body,
			config,
			"Запись через 2ГИС Онлайн-Запись",
		);
	},

	formatPublicSlots(
		result: AggregatorPublicSlotsResult,
		config: AggregatorResolvedConfig | null,
	): Record<string, unknown> {
		return {
			success: true,
			channel: "two_gis",
			protocol: "2gis_online_booking_v1",
			clinicId: result.clinicId,
			clinicTimeZone: result.clinicTimeZone,
			autoConfirmBookings: config?.autoConfirmBookings ?? true,
			startDate: result.startDate,
			endDate: result.endDate,
			totalAvailableSlots: result.totalAvailableSlots,
			doctors: result.doctors.map((doc) => ({
				clinicId: doc.clinicId,
				doctorId: doc.doctorId,
				doctorName: doc.doctorName,
				specialty: doc.specialty,
				serviceTitle: doc.serviceTitle,
				servicePriceKopecks: doc.servicePriceKopecks,
				currency: "RUB",
				clinicTimeZone: doc.clinicTimeZone,
				availableSlotsCount: doc.availableSlotsCount,
				slots: doc.slots,
			})),
		};
	},

	async syncBookingStatus(
		req: AggregatorStatusSyncRequest,
		transport?: AggregatorHttpTransportOptions,
	): Promise<AggregatorOutboundResult> {
		return executeStandardOutboundJsonPost({
			channel: "two_gis",
			url: req.config.webhookUrl,
			bearerOrSecret: req.config.apiToken ?? req.config.webhookSecret,
			payload: {
				event: "appointment.status_updated",
				channel: "two_gis",
				clinicExternalId: req.config.clinicExternalId,
				externalBookingId: req.externalBookingId,
				appointmentId: req.appointmentId,
				status: req.status,
				clinicTimeZone: req.clinicTimeZone,
				occurredAtIso: req.occurredAtIso,
				...(req.reason ? { reason: req.reason } : {}),
			},
			successMessageRu: `Статус ${req.status} передан в 2ГИС`,
			skippedMessageRu: `Статус ${req.status} сохранён локально (callback URL 2ГИС не задан)`,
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
			channel: "two_gis",
			displayName: this.displayName,
			config,
			overrideUrl,
			transport,
		});
	},
};

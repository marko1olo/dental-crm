/**
 * naPopravkuAdapter.ts — Адаптер НаПоправку: слоты, бронь, статусы `visited | canceled | no_show`.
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

const NAPOPRAVKU_SIGNATURE_HEADERS = [
	"x-napopravku-signature",
	"x-napopravku-token",
] as const;

export const naPopravkuAdapter: AggregatorAdapter = {
	channel: "napopravku",
	displayName: "НаПоправку",
	signatureHeaders: NAPOPRAVKU_SIGNATURE_HEADERS,

	verifyWebhookAuth(input) {
		return verifyAggregatorHmacOrBearer({
			rawBodyBuffer: input.rawBodyBuffer,
			headers: input.headers,
			signatureHeaders: NAPOPRAVKU_SIGNATURE_HEADERS,
			config: input.config,
		});
	},

	parseWebhookPayload(
		body: AggregatorWebhookBody,
		config: AggregatorResolvedConfig,
	): AggregatorNormalizedWebhookEvent {
		return extractStandardWebhookFields(
			"napopravku",
			body,
			config,
			"Запись через НаПоправку",
		);
	},

	formatPublicSlots(result: AggregatorPublicSlotsResult): Record<string, unknown> {
		return {
			success: true,
			channel: "napopravku",
			protocol: "napopravku_booking_v1",
			clinicId: result.clinicId,
			clinicTimeZone: result.clinicTimeZone,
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
			channel: "napopravku",
			url: req.config.webhookUrl,
			bearerOrSecret: req.config.apiToken ?? req.config.webhookSecret,
			payload: {
				event: "appointment_status",
				channel: "napopravku",
				clinicExternalId: req.config.clinicExternalId,
				externalBookingId: req.externalBookingId,
				appointmentId: req.appointmentId,
				status: req.status,
				commissionWaived: req.status === "canceled" || req.status === "no_show",
				clinicTimeZone: req.clinicTimeZone,
				occurredAtIso: req.occurredAtIso,
				...(req.reason ? { reason: req.reason } : {}),
			},
			successMessageRu: `Статус ${req.status} передан в НаПоправку`,
			skippedMessageRu: `Статус ${req.status} зафиксирован (callback URL НаПоправку не задан)`,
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
			channel: "napopravku",
			displayName: this.displayName,
			config,
			overrideUrl,
			transport,
		});
	},
};

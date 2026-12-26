/**
 * cisAggregatorsAdapter.ts — Адаптеры СНГ-агрегаторов: iDoctor.kz (Казахстан)
 * и 103.by (Беларусь) поверх единого координатора слотов.
 *
 * [ЗАКРЫТАЯ СПЕКА iDoctor.kz / 103.by]:
 * Публичной открытой спецификации вебхуков нет. Заголовки `x-idoctor-signature` /
 * `x-103by-signature` — пользовательские заголовки клиники (НЕ подтверждённый
 * официальный стандарт). Авторизация работает через `Authorization: Bearer` или
 * секрет, согласованный в настройках клиники; для боя сверьте партнёрскую доку.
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

function createCisAggregatorAdapter(spec: {
	readonly channel: "idoctor_kz" | "one_zero_three_by";
	readonly displayName: string;
	readonly signatureHeaders: readonly string[];
	readonly currency: "KZT" | "BYN";
	readonly protocol: string;
	readonly defaultReason: string;
}): AggregatorAdapter {
	return {
		channel: spec.channel,
		displayName: spec.displayName,
		signatureHeaders: spec.signatureHeaders,
		specStatus: "closed_partner_spec",
		specNotes: `Закрытая партнёрская спецификация ${spec.displayName}. Заголовки подписи задаются в настройках клиники; до живого подключения сверьте формат с партнёрской документацией.`,

		verifyWebhookAuth(input) {
			return verifyAggregatorHmacOrBearer({
				rawBodyBuffer: input.rawBodyBuffer,
				headers: input.headers,
				signatureHeaders: spec.signatureHeaders,
				config: input.config,
			});
		},

		parseWebhookPayload(
			body: AggregatorWebhookBody,
			config: AggregatorResolvedConfig,
		): AggregatorNormalizedWebhookEvent {
			return extractStandardWebhookFields(
				spec.channel,
				body,
				config,
				spec.defaultReason,
			);
		},

		formatPublicSlots(result: AggregatorPublicSlotsResult): Record<string, unknown> {
			return {
				success: true,
				channel: spec.channel,
				protocol: spec.protocol,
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
					currency: spec.currency,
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
				channel: spec.channel,
				url: req.config.webhookUrl,
				bearerOrSecret: req.config.apiToken ?? req.config.webhookSecret,
				payload: {
					event: "booking.status",
					channel: spec.channel,
					clinicExternalId: req.config.clinicExternalId,
					externalBookingId: req.externalBookingId,
					appointmentId: req.appointmentId,
					status: req.status,
					commissionWaived: req.status === "canceled" || req.status === "no_show",
					clinicTimeZone: req.clinicTimeZone,
					occurredAtIso: req.occurredAtIso,
					...(req.reason ? { reason: req.reason } : {}),
				},
				successMessageRu: `Статус ${req.status} передан в ${spec.displayName}`,
				skippedMessageRu: `Статус ${req.status} зафиксирован (callback URL ${spec.displayName} не задан)`,
				transport: {
					...transport,
					allowTestLoopback: transport?.allowTestLoopback === true,
				},
			});
		},

		async healthProbe(
			config: AggregatorResolvedConfig,
			overrideUrl?: string,
			transport?: AggregatorHttpTransportOptions,
		): Promise<AggregatorOutboundResult> {
			return executeStandardHealthProbe({
				channel: spec.channel,
				displayName: spec.displayName,
				config,
				overrideUrl,
				transport,
			});
		},
	};
}

export const iDoctorKzAdapter: AggregatorAdapter = createCisAggregatorAdapter({
	channel: "idoctor_kz",
	displayName: "iDoctor.kz (Казахстан)",
	signatureHeaders: ["x-idoctor-signature", "x-idoctor-token"],
	currency: "KZT",
	protocol: "idoctor_kz_v1",
	defaultReason: "Запись через iDoctor.kz",
});

export const oneZeroThreeByAdapter: AggregatorAdapter = createCisAggregatorAdapter({
	channel: "one_zero_three_by",
	displayName: "103.by (Беларусь)",
	signatureHeaders: ["x-103by-signature", "x-103-token"],
	currency: "BYN",
	protocol: "103_by_booking_v1",
	defaultReason: "Запись через 103.by",
});

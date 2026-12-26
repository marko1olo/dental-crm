/**
 * sberHealthAdapter.ts — Адаптер СберЗдоровье (DocDoc): слоты, бронь и обратная
 * синхронизация статусов `visited | canceled | no_show` (защита от комиссии за неявки).
 *
 * [ЗАКРЫТАЯ СПЕКА СберЗдоровье / DocDoc Partner API]:
 * Публичной единой спецификации вебхуков нет. Заголовки `x-sberhealth-signature` /
 * `x-docdoc-signature` / `x-docdoc-token` — настраиваемые заголовки клиники (НЕ
 * подтверждённый официальный стандарт DocDoc); поддерживается и `Authorization: Bearer`.
 * Для боевого запуска сверьте контракт с партнёрской документацией СберЗдоровья.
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

const SBERHEALTH_SIGNATURE_HEADERS = [
	"x-sberhealth-signature",
	"x-docdoc-signature",
	"x-docdoc-token",
] as const;

export const sberHealthAdapter: AggregatorAdapter = {
	channel: "sberhealth",
	displayName: "СберЗдоровье",
	signatureHeaders: SBERHEALTH_SIGNATURE_HEADERS,
	specStatus: "closed_partner_spec",
	specNotes:
		"Закрытая партнёрская спецификация СберЗдоровье (DocDoc). Заголовки подписи задаются в настройках клиники; до живого подключения сверьте формат по партнёрскому PDF.",

	verifyWebhookAuth(input) {
		return verifyAggregatorHmacOrBearer({
			rawBodyBuffer: input.rawBodyBuffer,
			headers: input.headers,
			signatureHeaders: SBERHEALTH_SIGNATURE_HEADERS,
			config: input.config,
		});
	},

	parseWebhookPayload(
		body: AggregatorWebhookBody,
		config: AggregatorResolvedConfig,
	): AggregatorNormalizedWebhookEvent {
		return extractStandardWebhookFields(
			"sberhealth",
			body,
			config,
			"Запись через СберЗдоровье",
		);
	},

	formatPublicSlots(result: AggregatorPublicSlotsResult): Record<string, unknown> {
		return {
			success: true,
			channel: "sberhealth",
			protocol: "sberhealth_docdoc_slots_v2",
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
		const docdocStatus =
			req.status === "visited"
				? "Complete"
				: req.status === "no_show"
					? "DidNotCome"
					: req.status === "canceled"
						? "Cancelled"
						: "Approved";

		return executeStandardOutboundJsonPost({
			channel: "sberhealth",
			url: req.config.webhookUrl,
			bearerOrSecret: req.config.apiToken ?? req.config.webhookSecret,
			payload: {
				method: "updateAppointmentStatus",
				channel: "sberhealth",
				clinicExternalId: req.config.clinicExternalId,
				externalBookingId: req.externalBookingId,
				appointmentId: req.appointmentId,
				status: docdocStatus,
				normalizedStatus: req.status,
				commissionWaived: req.status === "canceled" || req.status === "no_show",
				clinicTimeZone: req.clinicTimeZone,
				occurredAtIso: req.occurredAtIso,
				...(req.reason ? { reason: req.reason } : {}),
			},
			successMessageRu: `Статус ${req.status} синхронизирован со СберЗдоровьем`,
			skippedMessageRu: `Статус ${req.status} зафиксирован (внешний URL СберЗдоровья не задан)`,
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
			channel: "sberhealth",
			displayName: this.displayName,
			config,
			overrideUrl,
			transport,
		});
	},
};

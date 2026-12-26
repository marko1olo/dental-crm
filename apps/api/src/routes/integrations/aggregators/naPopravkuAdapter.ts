/**
 * naPopravkuAdapter.ts — Адаптер НаПоправку: слоты, бронь, статусы `visited | canceled | no_show`.
 *
 * Проверено по официальному клиенту GitHub `https://github.com/napopravku/rta-api-service-client`:
 * - Официальная авторизация: `Authorization: Bearer <accessToken>` (заголовок
 *   `x-napopravku-signature` НЕ входит в публичный RTA API — оставлен только как
 *   пользовательский заголовок клиники для прокси/вебхука).
 * - Реальный поток RTA API — polling (UTC): вызов `getAppointments` (`is_received=false`)
 *   каждые ~2 мин + подтверждение `receiveAppointment` (необработанные записи
 *   автоматически отменяются через 10 мин!).
 */

import {
	buildIntegrationAuthMessageRu,
	isTokenExpiredAt,
} from "../integrationAuthHealth.js";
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
import {
	getAppointments,
	NaPopravkuRtaError,
} from "./naPopravkuRtaClient.js";

const NAPOPRAVKU_SIGNATURE_HEADERS = [
	"x-napopravku-signature",
	"x-napopravku-token",
] as const;

function isRtaApiBaseUrl(rawUrl: string): boolean {
	if (!URL.canParse(rawUrl)) {
		return false;
	}
	const parsed = new URL(rawUrl);
	if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
		return false;
	}
	const normalizedPath = parsed.pathname.replace(/\/+$/, "").toLowerCase();
	return normalizedPath.endsWith("/api/v1");
}

export const naPopravkuAdapter: AggregatorAdapter = {
	channel: "napopravku",
	displayName: "НаПоправку",
	signatureHeaders: NAPOPRAVKU_SIGNATURE_HEADERS,
	specStatus: "rta_polling_required",
	specNotes:
		"Официальный RTA API НаПоправку (github.com/napopravku/rta-api-service-client) использует Bearer-токен и опрос getAppointments(is_received=false) каждые 2 мин с подтверждением receiveAppointment (автоотмена через 10 мин, UTC).",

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
				allowTestLoopback: transport?.allowTestLoopback === true,
			},
		});
	},

	async healthProbe(
		config: AggregatorResolvedConfig,
		overrideUrl?: string,
		transport?: AggregatorHttpTransportOptions,
	): Promise<AggregatorOutboundResult> {
		if (isTokenExpiredAt(config.tokenExpiresAt)) {
			return {
				ok: false,
				statusCode: 401,
				latencyMs: 0,
				errorCode: "AGGREGATOR_TOKEN_EXPIRED",
				connectionStatus: "expired",
				needsReauth: true,
				retryable: false,
				tokenExpiresAt: config.tokenExpiresAt ?? null,
				humanMessageRu: buildIntegrationAuthMessageRu({
					status: "expired",
					integrationName: this.displayName,
					expiresAtIso: config.tokenExpiresAt,
				}),
			};
		}

		const targetUrl = overrideUrl ?? config.healthProbeUrl;
		if (targetUrl && isRtaApiBaseUrl(targetUrl)) {
			const bearerToken = config.apiToken?.trim() ?? "";
			if (!bearerToken) {
				return {
					ok: false,
					statusCode: 401,
					latencyMs: 0,
					errorCode: "AGGREGATOR_REAUTH_REQUIRED",
					connectionStatus: "reauth_required",
					needsReauth: true,
					retryable: false,
					humanMessageRu: buildIntegrationAuthMessageRu({
						status: "reauth_required",
						integrationName: this.displayName,
					}),
				};
			}

			const startedAt = Date.now();
			try {
				// Строго read-only проверка: perPage=1, БЕЗ receiveAppointment (не съедает записи).
				const result = await getAppointments(
					{
						token: bearerToken,
						baseUrl: targetUrl,
						transport: {
							...transport,
							allowTestLoopback: transport?.allowTestLoopback === true,
						},
					},
					{ isReceived: false, page: 1, perPage: 1 },
				);
				return {
					ok: true,
					statusCode: 200,
					latencyMs: Math.max(1, Date.now() - startedAt),
					connectionStatus: "connected",
					needsReauth: false,
					retryable: false,
					humanMessageRu: `Связь с площадкой «${this.displayName}» работает (новых записей: ${result.meta.total})`,
				};
			} catch (err: unknown) {
				if (err instanceof NaPopravkuRtaError) {
					return {
						ok: false,
						statusCode: err.statusCode,
						latencyMs: Math.max(1, Date.now() - startedAt),
						errorCode: err.code,
						connectionStatus: err.needsReauth ? "reauth_required" : "network_error",
						needsReauth: err.needsReauth,
						retryable: err.retryable,
						humanMessageRu: err.humanMessageRu,
					};
				}
				// Пробрасываем AggregatorGatewayError (например 403 SSRF) и прочие системные ошибки.
				throw err;
			}
		}

		return executeStandardHealthProbe({
			channel: "napopravku",
			displayName: this.displayName,
			config,
			overrideUrl,
			transport,
		});
	},
};

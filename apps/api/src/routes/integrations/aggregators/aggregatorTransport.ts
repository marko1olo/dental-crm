/**
 * aggregatorTransport.ts — SSRF-защищённый HTTP-транспорт (AbortController <= 10s,
 * запрет redirect и 127.0.0.1 / 169.254.169.254) + constant-time проверка HMAC/Bearer.
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import { validateExternalHttpUrl } from "../../../ai/c1c4/ssrfEgressGuard.js";
import { outboundCircuitBreakerRegistry } from "../../../lib/outboundCircuitBreaker.js";
import { readResponseTextBounded } from "../../../lib/safeHttpJson.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import {
	buildIntegrationAuthMessageRu,
	isProviderAuthFailure,
	isTimeoutOrAbortError,
	isTokenExpiredAt,
} from "../integrationAuthHealth.js";
import {
	AGGREGATOR_DISPLAY_NAMES_RU,
	type AggregatorChannel,
	type AggregatorHttpTransportOptions,
	type AggregatorOutboundResult,
	type AggregatorResolvedConfig,
	type AggregatorWebhookBody,
} from "./aggregatorTypes.js";

const logger = createApiLogger("aggregatorTransport");
const DEFAULT_AGGREGATOR_TIMEOUT_MS = 10_000;
const MAX_AGGREGATOR_RESPONSE_BYTES = 1024 * 1024;

export class AggregatorGatewayError extends Error {
	readonly code: string;
	readonly statusCode: number;
	readonly channel: AggregatorChannel;

	constructor(
		channel: AggregatorChannel,
		code: string,
		message: string,
		statusCode = 502,
	) {
		super(message);
		this.name = "AggregatorGatewayError";
		this.channel = channel;
		this.code = code;
		this.statusCode = statusCode;
	}
}

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function readHeaderValue(
	headers: Readonly<Record<string, string | string[] | undefined>>,
	candidateNames: readonly string[],
): string | null {
	for (const candidate of candidateNames) {
		const target = candidate.toLowerCase();
		for (const [key, raw] of Object.entries(headers)) {
			if (key.toLowerCase() !== target) continue;
			const first = Array.isArray(raw) ? raw[0] : raw;
			if (typeof first === "string" && first.trim().length > 0) {
				return first.trim();
			}
		}
	}
	return null;
}

export function timingSafeEqualUtf8(expected: string, actual: string): boolean {
	if (!expected || !actual) return false;
	const a = Buffer.from(expected, "utf8");
	const b = Buffer.from(actual, "utf8");
	if (a.length !== b.length) return false;
	return timingSafeEqual(a, b);
}

export function verifyHmacSha256SignatureBuffer(
	secret: string,
	rawBody: Buffer,
	providedSignature: string,
): boolean {
	if (!secret || !providedSignature) return false;
	const clean = providedSignature.replace(/^sha256=/i, "").trim();
	const expectedHex = createHmac("sha256", secret).update(rawBody).digest("hex");
	const expectedB64 = createHmac("sha256", secret).update(rawBody).digest("base64");
	return (
		timingSafeEqualUtf8(expectedHex, clean.toLowerCase()) ||
		timingSafeEqualUtf8(expectedB64, clean)
	);
}

export function verifyAggregatorHmacOrBearer(input: {
	readonly rawBodyBuffer: Buffer;
	readonly headers: Readonly<Record<string, string | string[] | undefined>>;
	readonly signatureHeaders: readonly string[];
	readonly config: AggregatorResolvedConfig;
}): boolean {
	const secret = input.config.webhookSecret?.trim() || "";
	const token = input.config.apiToken?.trim() || "";
	if (!secret && !token) {
		return false;
	}

	const providedSig = readHeaderValue(input.headers, [
		...input.signatureHeaders,
		"x-dente-signature",
		"x-hub-signature-256",
	]);
	if (providedSig && secret) {
		if (verifyHmacSha256SignatureBuffer(secret, input.rawBodyBuffer, providedSig)) {
			return true;
		}
	}

	const authHeader = readHeaderValue(input.headers, ["authorization"]);
	if (authHeader && /^Bearer\s+/i.test(authHeader)) {
		const bearerVal = authHeader.replace(/^Bearer\s+/i, "").trim();
		if (
			(token && timingSafeEqualUtf8(token, bearerVal)) ||
			(secret && timingSafeEqualUtf8(secret, bearerVal))
		) {
			return true;
		}
	}

	const directSecret = readHeaderValue(input.headers, [
		"x-webhook-secret",
		"x-api-key",
		"x-aggregator-token",
	]);
	if (directSecret) {
		if (
			(secret && timingSafeEqualUtf8(secret, directSecret)) ||
			(token && timingSafeEqualUtf8(token, directSecret))
		) {
			return true;
		}
	}

	return false;
}

export async function assertAggregatorSafeUrl(
	channel: AggregatorChannel,
	rawUrl: string,
	transport: AggregatorHttpTransportOptions = {},
): Promise<string> {
	const check = await validateExternalHttpUrl(rawUrl, {
		allowPrivateLan: transport.allowTestLoopback === true,
		explicitAllowedHosts: transport.explicitAllowedHosts,
	});
	if (!check.valid || !check.normalizedUrl) {
		throw new AggregatorGatewayError(
			channel,
			"AGGREGATOR_SSRF_BLOCKED",
			check.error ?? "Адрес агрегатора заблокирован политикой SSRF.",
			403,
		);
	}
	return check.normalizedUrl;
}

export async function ssrfSafeAggregatorFetch(
	channel: AggregatorChannel,
	rawUrl: string,
	init: Omit<RequestInit, "signal" | "redirect">,
	transport: AggregatorHttpTransportOptions = {},
): Promise<{
	readonly ok: boolean;
	readonly status: number;
	readonly rawText: string;
	readonly latencyMs: number;
}> {
	const safeUrl = await assertAggregatorSafeUrl(channel, rawUrl, transport);
	const fetchImpl = transport.fetchFn ?? globalThis.fetch;
	const timeoutMs = Math.min(
		DEFAULT_AGGREGATOR_TIMEOUT_MS,
		Math.max(500, transport.timeoutMs ?? DEFAULT_AGGREGATOR_TIMEOUT_MS),
	);
	const startedAt = Date.now();

	const response = await outboundCircuitBreakerRegistry.execute<Response>(
		`aggregator:${channel}`,
		async (breakerSignal) => {
			const timeoutController = new AbortController();
			const timer = setTimeout(() => timeoutController.abort(), timeoutMs);
			timer.unref?.();
			const combinedSignal =
				typeof AbortSignal.any === "function"
					? AbortSignal.any([breakerSignal, timeoutController.signal])
					: timeoutController.signal;
			try {
				return await fetchImpl(safeUrl, {
					...init,
					redirect: "error",
					signal: combinedSignal,
				});
			} finally {
				clearTimeout(timer);
			}
		},
		{
			requestTimeoutMs: timeoutMs,
			classifyResultFailure: (res) =>
				res.status >= 500 || res.status === 429
					? {
							failed: true,
							reason: `Aggregator HTTP ${res.status}`,
							statusCode: res.status,
						}
					: null,
		},
	);

	const rawText = await readResponseTextBounded(response, MAX_AGGREGATOR_RESPONSE_BYTES);
	return {
		ok: response.ok,
		status: response.status,
		rawText,
		latencyMs: Math.max(1, Date.now() - startedAt),
	};
}

export async function executeStandardOutboundJsonPost(input: {
	readonly channel: AggregatorChannel;
	readonly url: string | undefined;
	readonly bearerOrSecret: string | null;
	readonly payload: Record<string, unknown>;
	readonly successMessageRu: string;
	readonly skippedMessageRu: string;
	readonly transport?: AggregatorHttpTransportOptions | undefined;
}): Promise<AggregatorOutboundResult> {
	if (!input.url) {
		return {
			ok: true,
			statusCode: 200,
			latencyMs: 0,
			humanMessageRu: input.skippedMessageRu,
		};
	}

	const bodyText = JSON.stringify(input.payload);
	const headers: Record<string, string> = {
		"Content-Type": "application/json; charset=utf-8",
		"X-Dente-Channel": input.channel,
	};
	if (input.bearerOrSecret) {
		headers.Authorization = `Bearer ${input.bearerOrSecret}`;
		const sig = createHmac("sha256", input.bearerOrSecret)
			.update(bodyText, "utf8")
			.digest("hex");
		headers["X-Dente-Signature"] = `sha256=${sig}`;
	}

	try {
		const res = await ssrfSafeAggregatorFetch(
			input.channel,
			input.url,
			{
				method: "POST",
				headers,
				body: bodyText,
			},
			input.transport,
		);
		if (!res.ok) {
			const displayName = AGGREGATOR_DISPLAY_NAMES_RU[input.channel];
			if (isProviderAuthFailure(res.status, res.rawText)) {
				return {
					ok: false,
					statusCode: res.status === 403 ? 403 : 401,
					latencyMs: res.latencyMs,
					errorCode: "AGGREGATOR_REAUTH_REQUIRED",
					connectionStatus: "reauth_required",
					needsReauth: true,
					retryable: false,
					humanMessageRu: buildIntegrationAuthMessageRu({
						status: "reauth_required",
						integrationName: displayName,
					}),
				};
			}
			return {
				ok: false,
				statusCode: res.status,
				latencyMs: res.latencyMs,
				errorCode: `AGGREGATOR_HTTP_${res.status}`,
				connectionStatus: "network_error",
				needsReauth: false,
				retryable: res.status >= 500 || res.status === 429,
				humanMessageRu: `Площадка «${displayName}» временно не ответила. Повторите попытку позже.`,
			};
		}
		return {
			ok: true,
			statusCode: res.status,
			latencyMs: res.latencyMs,
			connectionStatus: "connected",
			needsReauth: false,
			retryable: false,
			humanMessageRu: input.successMessageRu,
		};
	} catch (err: unknown) {
		if (err instanceof AggregatorGatewayError) {
			throw err;
		}
		logger.warn(
			{ channel: input.channel, err: safeLogError(err) },
			"Aggregator outbound request failed",
		);
		const isTimeout = isTimeoutOrAbortError(err);
		return {
			ok: false,
			statusCode: isTimeout ? 504 : 502,
			latencyMs: 0,
			errorCode: isTimeout ? "AGGREGATOR_TIMEOUT" : "AGGREGATOR_NETWORK_ERROR",
			connectionStatus: "network_error",
			needsReauth: false,
			retryable: true,
			humanMessageRu: buildIntegrationAuthMessageRu({
				status: "network_error",
				integrationName: AGGREGATOR_DISPLAY_NAMES_RU[input.channel],
			}),
		};
	}
}

export async function executeStandardHealthProbe(input: {
	readonly channel: AggregatorChannel;
	readonly displayName: string;
	readonly config: AggregatorResolvedConfig;
	readonly overrideUrl?: string | undefined;
	readonly transport?: AggregatorHttpTransportOptions | undefined;
}): Promise<AggregatorOutboundResult> {
	if (isTokenExpiredAt(input.config.tokenExpiresAt)) {
		return {
			ok: false,
			statusCode: 401,
			latencyMs: 0,
			errorCode: "AGGREGATOR_TOKEN_EXPIRED",
			connectionStatus: "expired",
			needsReauth: true,
			retryable: false,
			tokenExpiresAt: input.config.tokenExpiresAt ?? null,
			humanMessageRu: buildIntegrationAuthMessageRu({
				status: "expired",
				integrationName: input.displayName,
				expiresAtIso: input.config.tokenExpiresAt,
			}),
		};
	}

	const targetUrl = input.overrideUrl ?? input.config.healthProbeUrl ?? input.config.webhookUrl;
	if (!targetUrl) {
		return {
			ok: true,
			statusCode: 200,
			latencyMs: 1,
			connectionStatus: "connected",
			needsReauth: false,
			retryable: false,
			humanMessageRu: `${input.displayName}: локальный режим (внешний адрес синхронизации не задан)`,
		};
	}

	const mergedTransport: AggregatorHttpTransportOptions = {
		...input.transport,
		allowTestLoopback: input.transport?.allowTestLoopback === true,
	};

	const headers: Record<string, string> = {};
	if (input.config.apiToken) {
		headers.Authorization = `Bearer ${input.config.apiToken}`;
	}

	let res: Awaited<ReturnType<typeof ssrfSafeAggregatorFetch>>;
	try {
		res = await ssrfSafeAggregatorFetch(
			input.channel,
			targetUrl,
			{
				method: "GET",
				headers,
			},
			mergedTransport,
		);
	} catch (err: unknown) {
		if (err instanceof AggregatorGatewayError) {
			throw err;
		}
		logger.warn(
			{ channel: input.channel, err: safeLogError(err) },
			"Aggregator health probe network error",
		);
		const isTimeout = isTimeoutOrAbortError(err);
		return {
			ok: false,
			statusCode: isTimeout ? 504 : 502,
			latencyMs: 0,
			errorCode: isTimeout ? "AGGREGATOR_TIMEOUT" : "AGGREGATOR_NETWORK_ERROR",
			connectionStatus: "network_error",
			needsReauth: false,
			retryable: true,
			humanMessageRu: buildIntegrationAuthMessageRu({
				status: "network_error",
				integrationName: input.displayName,
			}),
		};
	}

	if (!res.ok) {
		if (isProviderAuthFailure(res.status, res.rawText)) {
			return {
				ok: false,
				statusCode: res.status === 403 ? 403 : 401,
				latencyMs: res.latencyMs,
				errorCode: "AGGREGATOR_REAUTH_REQUIRED",
				connectionStatus: "reauth_required",
				needsReauth: true,
				retryable: false,
				humanMessageRu: buildIntegrationAuthMessageRu({
					status: "reauth_required",
					integrationName: input.displayName,
				}),
			};
		}
		return {
			ok: false,
			statusCode: res.status,
			latencyMs: res.latencyMs,
			errorCode: `AGGREGATOR_PROBE_HTTP_${res.status}`,
			connectionStatus: "network_error",
			needsReauth: false,
			retryable: res.status >= 500 || res.status === 429,
			humanMessageRu: buildIntegrationAuthMessageRu({
				status: "network_error",
				integrationName: input.displayName,
			}),
		};
	}
	return {
		ok: true,
		statusCode: res.status,
		latencyMs: res.latencyMs,
		connectionStatus: "connected",
		needsReauth: false,
		retryable: false,
		humanMessageRu: `Связь с площадкой «${input.displayName}» работает`,
	};
}

export function extractStandardWebhookFields(
	channel: AggregatorChannel,
	body: AggregatorWebhookBody,
	config: AggregatorResolvedConfig,
	defaultReason: string,
): {
	readonly channel: AggregatorChannel;
	readonly eventType: "slot_clicked" | "booked" | "confirmed" | "visited" | "canceled" | "no_show";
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
	readonly yandexBusinessPaidContract: boolean;
	readonly acquisitionChannel: AggregatorChannel;
	readonly utmSource: string;
	readonly utmCampaign?: string | undefined;
	readonly utmMedium?: string | undefined;
	readonly reason?: string | undefined;
	readonly comment?: string | undefined;
} {
	const rawEvent = (body.event ?? body.action ?? body.status ?? "booked")
		.trim()
		.toLowerCase();

	let eventType: "slot_clicked" | "booked" | "confirmed" | "visited" | "canceled" | "no_show" =
		"booked";
	if (rawEvent === "slot_clicked" || rawEvent === "click") {
		eventType = "slot_clicked";
	} else if (rawEvent === "cancel" || rawEvent === "cancelled" || rawEvent === "canceled" || rawEvent === "booking_cancelled") {
		eventType = "canceled";
	} else if (rawEvent === "no_show" || rawEvent === "noshow") {
		eventType = "no_show";
	} else if (rawEvent === "visited" || rawEvent === "completed") {
		eventType = "visited";
	} else if (rawEvent === "confirmed" || rawEvent === "confirm") {
		eventType = "confirmed";
	}

	const externalBookingId = (
		body.externalBookingId ??
		body.external_booking_id ??
		body.bookingId ??
		body.booking_id ??
		body.orderId ??
		body.clickId ??
		body.click_id ??
		body.deliveryId ??
		body.delivery_id ??
		""
	).trim();

	const deliveryId = (
		body.deliveryId ??
		body.delivery_id ??
		`${channel}:${externalBookingId}:${eventType}`
	).trim();

	const clinicExternalId =
		body.clinicExternalId ?? body.clinic_external_id ?? body.externalClinicId;

	const doctorId =
		body.appointment?.doctorId ??
		body.appointment?.doctor_id ??
		body.appointment?.doctorUserId ??
		body.appointment?.doctor_user_id ??
		body.doctorId ??
		body.doctor_id ??
		body.doctorUserId ??
		body.doctor_user_id;

	const chairId = body.appointment?.chairId ?? body.chairId ?? body.chair_id;

	const startsAtIso =
		body.appointment?.startsAt ??
		body.appointment?.starts_at ??
		body.startsAt ??
		body.starts_at;

	const endsAtIso =
		body.appointment?.endsAt ??
		body.appointment?.ends_at ??
		body.endsAt ??
		body.ends_at;

	const durationMinutes =
		body.appointment?.durationMinutes ??
		body.durationMinutes ??
		body.duration_minutes ??
		30;

	const patientName =
		(
			body.patient?.fullName ??
			body.patient?.full_name ??
			body.patient?.name ??
			body.patientName ??
			body.patient_name ??
			`Пациент (${channel})`
		).trim() || `Пациент (${channel})`;

	const patientPhone = (
		body.patient?.phone ??
		body.patientPhone ??
		body.patient_phone ??
		""
	).trim();

	const patientBirthDate = body.patient?.birthDate ?? body.patient?.birth_date ?? body.patientBirthDate;
	const patientEmail = body.patient?.email ?? body.patientEmail;

	const rawPrice = body.servicePriceKopecks;
	const servicePriceKopecks =
		rawPrice !== undefined ? BigInt(rawPrice) : undefined;

	const clickId = body.clickId ?? body.click_id;
	const serviceId = body.serviceId ?? body.service_id;
	const reason = body.appointment?.reason ?? body.reason ?? defaultReason;
	const comment = body.appointment?.comment ?? body.comment;

	return {
		channel,
		eventType,
		deliveryId,
		externalBookingId,
		...(clinicExternalId !== undefined ? { clinicExternalId } : {}),
		...(doctorId !== undefined ? { doctorId } : {}),
		...(chairId !== undefined ? { chairId } : {}),
		...(startsAtIso !== undefined ? { startsAtIso } : {}),
		...(endsAtIso !== undefined ? { endsAtIso } : {}),
		durationMinutes,
		patientName,
		patientPhone,
		...(patientBirthDate !== undefined ? { patientBirthDate } : {}),
		...(patientEmail !== undefined ? { patientEmail } : {}),
		...(clickId !== undefined ? { clickId } : {}),
		...(serviceId !== undefined ? { serviceId } : {}),
		...(servicePriceKopecks !== undefined ? { servicePriceKopecks } : {}),
		yandexBusinessPaidContract:
			body.yandexBusinessPaidContract ?? config.yandexBusinessPaidContract,
		acquisitionChannel: channel,
		utmSource: body.utmSource ?? channel,
		...(body.utmCampaign !== undefined ? { utmCampaign: body.utmCampaign } : {}),
		...(body.utmMedium !== undefined ? { utmMedium: body.utmMedium } : {}),
		...(reason !== undefined ? { reason } : {}),
		...(comment !== undefined ? { comment } : {}),
	};
}

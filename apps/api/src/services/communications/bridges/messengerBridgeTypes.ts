/**
 * messengerBridgeTypes.ts — Unified RF Messenger Bridge Contract, 41-FZ / 152-FZ Policy Gates,
 * Anti-Ban Jitter & SSRF-Safe HTTP Transport (W49C / H-23).
 *
 * Enforces:
 * - Strict Zod schemas and zero `any` / unsafe casts (Mandate 8be)
 * - E.164 phone normalization for RF (+7) and CIS (+77, +998, +375, +374, +996, +995)
 * - 152-FZ / 323-FZ zero-diagnosis secrecy guard (`detectMedicalSecrecyLeaks`)
 * - 41-FZ patient messenger consent enforcement & `rfMessengersOnly` sovereign routing
 * - Clinic timezone quiet-hours check via `isQuietHoursInClinicTz` (never server UTC)
 * - Gray-channel anti-ban 12-25s jitter & BoundedTtlMap token bucket
 * - SSRF-safe HTTP fetch with AbortController timeout and redirect ban (zero PG TX held)
 */

import crypto from "node:crypto";
import {
	DEFAULT_CLINIC_TIMEZONE,
	isQuietHoursInClinicTz,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { z } from "zod";
import { readResponseTextBounded } from "../../../lib/safeHttpJson.js";
import { validateExternalHttpUrl } from "../../../ai/c1c4/ssrfEgressGuard.js";
import { BoundedTtlMap } from "../../../lib/boundedTtlMap.js";
import {
	outboundCircuitBreakerRegistry,
	type OutboundCircuitBreakerOptions,
} from "../../../lib/outboundCircuitBreaker.js";
import { createApiLogger, safeLogError } from "../../../observability/index.js";
import {
	detectMedicalSecrecyLeaks,
	sanitizeMedicalSecrecy,
} from "../templateEngine/secrecyDetector.js";

const logger = createApiLogger("messengerBridgeTypes");

const DEFAULT_BRIDGE_TIMEOUT_MS = 10_000;
const DEFAULT_ANTI_BAN_MIN_MS = 12_000;
const DEFAULT_ANTI_BAN_MAX_MS = 25_000;

export const MESSENGER_BRIDGE_PROVIDERS = [
	"wazzup24",
	"green_api",
	"pact",
	"radist",
	"smsc_ru",
] as const;

export const messengerBridgeProviderSchema = z.enum(MESSENGER_BRIDGE_PROVIDERS);
export type MessengerBridgeProviderCode = z.infer<
	typeof messengerBridgeProviderSchema
>;

export const BRIDGE_MESSAGE_CHANNELS = [
	"whatsapp",
	"telegram",
	"viber",
	"vk",
	"sms",
] as const;

export const bridgeMessageChannelSchema = z.enum(BRIDGE_MESSAGE_CHANNELS);
export type BridgeMessageChannel = z.infer<typeof bridgeMessageChannelSchema>;

export const FOREIGN_OR_GRAY_CHANNELS: ReadonlySet<BridgeMessageChannel> =
	new Set(["whatsapp", "telegram", "viber"]);

export const RF_SOVEREIGN_RECOMMENDED_CHANNELS = [
	"push",
	"max",
	"vk",
	"sms",
] as const;

export type BridgeErrorClass =
	| "not_configured"
	| "ssrf_blocked"
	| "auth"
	| "rate_limited"
	| "insufficient_funds"
	| "recipient_unavailable"
	| "bad_request"
	| "medical_secrecy_violation"
	| "consent_required"
	| "rf_messengers_only_blocked"
	| "quiet_hours_blocked"
	| "timeout"
	| "network"
	| "server"
	| "unknown";

export type BridgeNormalizedDeliveryStatus =
	| "in_transit"
	| "delivered"
	| "failed"
	| "unknown";

export class MessengerBridgeError extends Error {
	readonly providerCode: MessengerBridgeProviderCode;
	readonly code: string;
	readonly statusCode: number;
	readonly errorClass: BridgeErrorClass;

	constructor(
		providerCode: MessengerBridgeProviderCode,
		code: string,
		message: string,
		statusCode = 502,
		errorClass: BridgeErrorClass = "server",
	) {
		super(message);
		this.name = "MessengerBridgeError";
		this.providerCode = providerCode;
		this.code = code;
		this.statusCode = statusCode;
		this.errorClass = errorClass;
	}
}

export class BridgeWebhookAuthError extends MessengerBridgeError {
	constructor(
		providerCode: MessengerBridgeProviderCode,
		message: string,
		statusCode: 401 | 403 = 401,
	) {
		super(
			providerCode,
			"BRIDGE_WEBHOOK_UNAUTHORIZED",
			message,
			statusCode,
			"auth",
		);
		this.name = "BridgeWebhookAuthError";
	}
}

export interface BridgeHttpTransportOptions {
	readonly fetchFn?: typeof fetch | undefined;
	readonly timeoutMs?: number | undefined;
	readonly allowTestLoopback?: boolean | undefined;
	readonly explicitAllowedHosts?: readonly string[] | undefined;
	readonly circuitBreakerOptions?: OutboundCircuitBreakerOptions | undefined;
}

export interface BridgeHttpResponse {
	readonly ok: boolean;
	readonly status: number;
	readonly data: Record<string, unknown>;
	readonly rawText: string;
}

export interface BridgeSendTextInput {
	readonly to: string;
	readonly text: string;
	readonly channel?: BridgeMessageChannel | undefined;
	readonly crmMessageId?: string | undefined;
	readonly chatIdOverride?: string | undefined;
	readonly templateId?: string | undefined;
	readonly templateValues?: readonly string[] | undefined;
	readonly secrecyMode?: "block" | "redact" | undefined;
}

export interface BridgeSendMediaInput {
	readonly to: string;
	readonly mediaUrl: string;
	readonly fileName?: string | undefined;
	readonly caption?: string | undefined;
	readonly channel?: BridgeMessageChannel | undefined;
	readonly crmMessageId?: string | undefined;
	readonly chatIdOverride?: string | undefined;
	readonly secrecyMode?: "block" | "redact" | undefined;
}

export type BridgeSendResult =
	| {
			readonly ok: true;
			readonly providerCode: MessengerBridgeProviderCode;
			readonly providerMessageId: string | null;
			readonly crmMessageId: string;
			readonly deduplicated: boolean;
			readonly rawStatus: string;
			readonly segments?: number | null | undefined;
	  }
	| {
			readonly ok: false;
			readonly providerCode: MessengerBridgeProviderCode;
			readonly crmMessageId: string;
			readonly errorClass: BridgeErrorClass;
			readonly errorCode: string | null;
			readonly errorMessage: string;
			readonly httpStatus?: number | undefined;
	  };

export interface BridgeWebhookVerifyInput {
	readonly rawBodyBuffer: Buffer;
	readonly parsedBody: Record<string, unknown>;
	readonly headers: Readonly<Record<string, string | string[] | undefined>>;
	readonly query?: Readonly<Record<string, unknown>> | undefined;
}

export interface BridgeWebhookAuthResult {
	readonly valid: boolean;
	readonly reason?: string | undefined;
}

export interface BridgeWebhookParseInput {
	readonly rawBodyBuffer: Buffer;
	readonly parsedBody: Record<string, unknown>;
	readonly headers: Readonly<Record<string, string | string[] | undefined>>;
	readonly query?: Readonly<Record<string, unknown>> | undefined;
}

export interface BridgeWebhookInboundMessage {
	readonly externalMessageId: string;
	readonly channel: BridgeMessageChannel;
	readonly senderAddress: string;
	readonly senderPhoneE164: string | null;
	readonly senderName: string | null;
	readonly text: string;
	readonly mediaUrl?: string | undefined;
	readonly receivedAtIso: string;
	readonly rawPayload: Record<string, unknown>;
}

export interface BridgeWebhookStatusReceipt {
	readonly providerMessageId: string;
	readonly crmMessageId?: string | undefined;
	readonly status: BridgeNormalizedDeliveryStatus;
	readonly rawStatus: string;
	readonly detail: string;
}

export interface BridgeWebhookParsedResult {
	readonly isHandshakeTest: boolean;
	readonly inboundMessages: readonly BridgeWebhookInboundMessage[];
	readonly statusReceipts: readonly BridgeWebhookStatusReceipt[];
}

export interface BridgeHealthProbeResult {
	readonly ok: boolean;
	readonly providerCode: MessengerBridgeProviderCode;
	readonly latencyMs: number;
	readonly humanMessageRu: string;
	readonly errorCode?: string | undefined;
}

export interface IMessengerBridgeAdapter {
	readonly providerCode: MessengerBridgeProviderCode;
	readonly supportedChannels: readonly BridgeMessageChannel[];
	sendText(input: BridgeSendTextInput): Promise<BridgeSendResult>;
	sendMedia(input: BridgeSendMediaInput): Promise<BridgeSendResult>;
	verifyWebhookSignature(
		input: BridgeWebhookVerifyInput,
	): BridgeWebhookAuthResult;
	parseInboundWebhook(
		input: BridgeWebhookParseInput,
	): BridgeWebhookParsedResult;
	mapDeliveryStatus(rawStatus: string): BridgeNormalizedDeliveryStatus;
	healthProbe(): Promise<BridgeHealthProbeResult>;
}

export function isPlainRecord(val: unknown): val is Record<string, unknown> {
	return Boolean(val) && typeof val === "object" && !Array.isArray(val);
}

export function readStringProp(
	record: Record<string, unknown>,
	key: string,
): string | undefined {
	const val = record[key];
	if (typeof val === "string") {
		const trimmed = val.trim();
		return trimmed.length > 0 ? trimmed : undefined;
	}
	if (typeof val === "number" && Number.isFinite(val)) {
		return String(val);
	}
	return undefined;
}

export function readHeaderCaseInsensitive(
	headers: Readonly<Record<string, string | string[] | undefined>>,
	targetName: string,
): string | undefined {
	const lowerTarget = targetName.toLowerCase();
	for (const [key, value] of Object.entries(headers)) {
		if (key.toLowerCase() !== lowerTarget) continue;
		const first = Array.isArray(value) ? value[0] : value;
		if (typeof first === "string" && first.trim().length > 0) {
			return first.trim();
		}
	}
	return undefined;
}

/**
 * Normalizes RF (+7) and CIS (+77, +998, +375, +374, +996, +995) or international
 * phone strings into strict E.164 (`+79161234567`). Returns `null` if invalid.
 */
export function normalizeE164Phone(
	raw: string | null | undefined,
): string | null {
	if (typeof raw !== "string") return null;
	const strippedSuffix = raw
		.trim()
		.replace(/@(c\.us|s\.whatsapp\.net|g\.us)$/i, "");
	const digits = strippedSuffix.replace(/\D/g, "");
	if (digits.length < 10 || digits.length > 15) return null;

	if (digits.length === 10 && digits.startsWith("9")) {
		return `+7${digits}`;
	}
	if (
		digits.length === 11 &&
		(digits.startsWith("8") || digits.startsWith("7"))
	) {
		return `+7${digits.slice(1)}`;
	}
	if (digits.length === 10) {
		return null;
	}
	return `+${digits}`;
}

export function normalizeDigitsPhone(
	raw: string | null | undefined,
): string | null {
	const e164 = normalizeE164Phone(raw);
	return e164 ? e164.slice(1) : null;
}

/**
 * Constant-time secret comparison via SHA-256 digests so length mismatches
 * never leak via timing side-channels.
 */
export function timingSafeSecretCompare(
	provided: string | null | undefined,
	expected: string | null | undefined,
): boolean {
	if (
		typeof provided !== "string" ||
		typeof expected !== "string" ||
		provided.length === 0 ||
		expected.length === 0
	) {
		return false;
	}
	const aDigest = crypto.createHash("sha256").update(provided, "utf8").digest();
	const bDigest = crypto.createHash("sha256").update(expected, "utf8").digest();
	return crypto.timingSafeEqual(aDigest, bDigest);
}

export function verifyHmacSignatureTimingSafe(params: {
	readonly rawBodyBuffer: Buffer;
	readonly providedSignature: string | undefined;
	readonly secret: string | undefined;
	readonly algorithm?: "sha512" | "sha256" | "sha1" | undefined;
	readonly encoding?: "hex" | "base64" | undefined;
	readonly stripPrefix?: string | undefined;
}): boolean {
	if (!params.secret || !params.providedSignature) return false;
	let provided = params.providedSignature.trim();
	if (
		params.stripPrefix &&
		provided.toLowerCase().startsWith(params.stripPrefix.toLowerCase())
	) {
		provided = provided.slice(params.stripPrefix.length).trim();
	}
	if (!provided) return false;

	const encoding = params.encoding ?? "hex";
	const expected = crypto
		.createHmac(params.algorithm ?? "sha256", params.secret)
		.update(params.rawBodyBuffer)
		.digest(encoding);

	if (encoding === "base64") {
		return timingSafeSecretCompare(provided, expected);
	}
	return timingSafeSecretCompare(provided.toLowerCase(), expected.toLowerCase());
}

export function extractBearerToken(
	headerValue: string | undefined,
): string | undefined {
	if (!headerValue) return undefined;
	const trimmed = headerValue.trim();
	if (/^bearer\s+/i.test(trimmed)) {
		const token = trimmed.replace(/^bearer\s+/i, "").trim();
		return token.length > 0 ? token : undefined;
	}
	return trimmed.length > 0 ? trimmed : undefined;
}

export async function ssrfSafeBridgeFetch(
	providerCode: MessengerBridgeProviderCode,
	circuitKey: string,
	rawUrl: string,
	init: Omit<RequestInit, "signal" | "redirect">,
	transport: BridgeHttpTransportOptions = {},
): Promise<BridgeHttpResponse> {
	const urlCheck = await validateExternalHttpUrl(rawUrl, {
		allowPrivateLan: transport.allowTestLoopback === true,
		explicitAllowedHosts: transport.explicitAllowedHosts,
	});
	if (!urlCheck.valid || !urlCheck.normalizedUrl) {
		throw new MessengerBridgeError(
			providerCode,
			"BRIDGE_SSRF_BLOCKED",
			urlCheck.error ?? "Адрес мессенджер-моста заблокирован политикой SSRF.",
			403,
			"ssrf_blocked",
		);
	}

	const fetchImpl = transport.fetchFn ?? globalThis.fetch;
	const timeoutMs = Math.max(
		500,
		transport.timeoutMs ?? DEFAULT_BRIDGE_TIMEOUT_MS,
	);

	const response = await outboundCircuitBreakerRegistry.execute<Response>(
		circuitKey,
		async (breakerSignal) => {
			const timeoutController = new AbortController();
			const timer = setTimeout(() => timeoutController.abort(), timeoutMs);
			const combinedSignal =
				typeof AbortSignal.any === "function"
					? AbortSignal.any([breakerSignal, timeoutController.signal])
					: timeoutController.signal;
			try {
				return await fetchImpl(urlCheck.normalizedUrl ?? rawUrl, {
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
			...transport.circuitBreakerOptions,
			classifyResultFailure: (res) =>
				res.status >= 500 || res.status === 429
					? {
							failed: true,
							reason: `Bridge HTTP ${res.status}`,
							statusCode: res.status,
						}
					: null,
		},
	);

	const MAX_BRIDGE_RESPONSE_BYTES = 1 * 1024 * 1024;
	const rawText = await readResponseTextBounded(response, MAX_BRIDGE_RESPONSE_BYTES);
	let parsedData: Record<string, unknown> = {};
	if (rawText.trim().length > 0) {
		try {
			const decoded: unknown = JSON.parse(rawText);
			if (isPlainRecord(decoded)) {
				parsedData = decoded;
			} else if (Array.isArray(decoded)) {
				parsedData = { items: decoded };
			}
		} catch (err: unknown) {
			logger.warn(
				{
					providerCode,
					status: response.status,
					err: safeLogError(err),
				},
				"Non-JSON response received from messenger bridge",
			);
		}
	}

	return {
		ok: response.ok,
		status: response.status,
		data: parsedData,
		rawText,
	};
}

export async function validateSafeMediaUrl(
	providerCode: MessengerBridgeProviderCode,
	mediaUrl: string,
	transport: BridgeHttpTransportOptions = {},
): Promise<string> {
	const check = await validateExternalHttpUrl(mediaUrl, {
		allowPrivateLan: transport.allowTestLoopback === true,
		explicitAllowedHosts: transport.explicitAllowedHosts,
	});
	if (!check.valid || !check.normalizedUrl) {
		throw new MessengerBridgeError(
			providerCode,
			"BRIDGE_MEDIA_SSRF_BLOCKED",
			check.error ?? "Ссылка на медиафайл заблокирована политикой SSRF.",
			403,
			"ssrf_blocked",
		);
	}
	return check.normalizedUrl;
}

export type SecrecyGuardOutcome =
	| {
			readonly ok: true;
			readonly text: string;
			readonly redacted: boolean;
			readonly detectedTerms: readonly string[];
	  }
	| {
			readonly ok: false;
			readonly errorClass: "medical_secrecy_violation";
			readonly detectedTerms: readonly string[];
			readonly reasons: readonly string[];
			readonly errorMessage: string;
	  };

/**
 * Zero-Diagnosis 152-FZ / 323-FZ guard over outgoing messenger text.
 */
export function guardMedicalSecrecyText(
	text: string,
	options: {
		readonly mode?: "block" | "redact" | undefined;
		readonly scope?: "service" | "marketing" | undefined;
		readonly allowToothNumbers?: boolean | undefined;
	} = {},
): SecrecyGuardOutcome {
	const leak = detectMedicalSecrecyLeaks(text, {
		scope: options.scope ?? "service",
		allowToothNumbers: options.allowToothNumbers ?? false,
	});
	if (!leak.hasLeak) {
		return { ok: true, text, redacted: false, detectedTerms: [] };
	}
	if (options.mode === "redact") {
		const sanitized = sanitizeMedicalSecrecy(text);
		return {
			ok: true,
			text: sanitized.sanitizedText,
			redacted: true,
			detectedTerms: leak.detectedTerms,
		};
	}
	return {
		ok: false,
		errorClass: "medical_secrecy_violation",
		detectedTerms: leak.detectedTerms,
		reasons: leak.reasons,
		errorMessage: `152-ФЗ / 323-ФЗ ст. 13: Заблокирована отправка врачебной тайны и диагнозов в мессенджер (${leak.reasons.join("; ")}).`,
	};
}

/**
 * Checks clinic quiet hours strictly in `clinicTimezone` (never server UTC).
 */
export function isBridgeQuietHours(
	now: Date | string | number,
	clinicTimezone: string,
	startHour = 21,
	endHour = 9,
): boolean {
	const safeTz = isValidIanaTimeZone(clinicTimezone)
		? clinicTimezone.trim()
		: DEFAULT_CLINIC_TIMEZONE;
	if (safeTz !== clinicTimezone.trim()) {
		logger.warn(
			{ clinicTimezone, fallbackTimezone: DEFAULT_CLINIC_TIMEZONE },
			"Invalid clinicTimezone passed to bridge quiet-hours check, using fallback",
		);
	}
	return isQuietHoursInClinicTz(now, safeTz, startHour, endHour);
}

/**
 * Computes gray-channel anti-ban delay in [12s, 25s] without blocking unit tests.
 */
export function computeAntiBanJitterDelayMs(options: {
	readonly minMs?: number | undefined;
	readonly maxMs?: number | undefined;
	readonly randomUnitFn?: (() => number) | undefined;
} = {}): number {
	const minMs = Math.max(0, Math.floor(options.minMs ?? DEFAULT_ANTI_BAN_MIN_MS));
	const maxMs = Math.max(minMs, Math.floor(options.maxMs ?? DEFAULT_ANTI_BAN_MAX_MS));
	if (minMs === maxMs) return minMs;

	if (options.randomUnitFn) {
		const raw = options.randomUnitFn();
		const unit = Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 0;
		return minMs + Math.round((maxMs - minMs) * unit);
	}
	return minMs + crypto.randomInt(maxMs - minMs + 1);
}

interface BridgeBucketEntry {
	lastReservedAtMs: number;
}

/**
 * Bounded per-channel anti-ban pacing registry using BoundedTtlMap (zero unbounded RAM growth).
 */
export class BridgeAntiBanPacer {
	private readonly buckets = new BoundedTtlMap<string, BridgeBucketEntry>({
		maxEntries: 5000,
		ttlMs: 3_600_000,
	});

	reserveDelayMs(
		bucketKey: string,
		nowMs: number,
		jitterOptions: {
			readonly minMs?: number | undefined;
			readonly maxMs?: number | undefined;
			readonly randomUnitFn?: (() => number) | undefined;
		} = {},
	): { readonly delayMs: number; readonly scheduledAtMs: number } {
		const jitterMs = computeAntiBanJitterDelayMs(jitterOptions);
		const existing = this.buckets.get(bucketKey);
		const baseMs = existing
			? Math.max(nowMs, existing.lastReservedAtMs)
			: nowMs;
		const scheduledAtMs = baseMs + jitterMs;
		this.buckets.set(bucketKey, { lastReservedAtMs: scheduledAtMs });
		return {
			delayMs: Math.max(0, scheduledAtMs - nowMs),
			scheduledAtMs,
		};
	}

	clear(): void {
		this.buckets.clear();
	}
}

export type PatientMessengerConsentState = "granted" | "revoked" | "missing";

export interface BridgeDispatchPolicyInput {
	readonly organizationId: string;
	readonly providerCode: MessengerBridgeProviderCode;
	readonly channel: BridgeMessageChannel;
	readonly text: string;
	readonly scope: "service" | "marketing";
	readonly rfMessengersOnly: boolean;
	readonly consentState: PatientMessengerConsentState;
	readonly requireExplicitMessengerConsent?: boolean | undefined;
	readonly clinicTimezone: string;
	readonly quietHoursStartHour?: number | undefined;
	readonly quietHoursEndHour?: number | undefined;
	readonly isCampaignOrBulk?: boolean | undefined;
	readonly enforceQuietHoursForService?: boolean | undefined;
	readonly secrecyMode?: "block" | "redact" | undefined;
	readonly now?: Date | undefined;
	readonly antiBanMinMs?: number | undefined;
	readonly antiBanMaxMs?: number | undefined;
	readonly randomUnitFn?: (() => number) | undefined;
	readonly pacer?: BridgeAntiBanPacer | undefined;
}

export type BridgeDispatchPolicyResult =
	| {
			readonly allowed: true;
			readonly sanitizedText: string;
			readonly redactedSecrecy: boolean;
			readonly antiBanDelayMs: number;
			readonly scheduledAt: Date;
	  }
	| {
			readonly allowed: false;
			readonly action: "block" | "defer";
			readonly errorClass: BridgeErrorClass;
			readonly reason: string;
			readonly recommendedChannels?: readonly string[] | undefined;
			readonly detectedTerms?: readonly string[] | undefined;
	  };

export function evaluateBridgeDispatchPolicy(
	input: BridgeDispatchPolicyInput,
): BridgeDispatchPolicyResult {
	const now = input.now ?? new Date();

	// 1. Sovereign RF mode blocks foreign/gray messenger channels (WhatsApp/Telegram/Viber)
	if (input.rfMessengersOnly && FOREIGN_OR_GRAY_CHANNELS.has(input.channel)) {
		return {
			allowed: false,
			action: "block",
			errorClass: "rf_messengers_only_blocked",
			reason:
				"Режим «Только отечественные каналы» (rfMessengersOnly): отправка через WhatsApp/Telegram отключена. Используйте Push, MAX, VK или SMS.",
			recommendedChannels: RF_SOVEREIGN_RECOMMENDED_CHANNELS,
		};
	}

	// 2. 41-FZ / 38-FZ patient messenger consent gate
	if (input.consentState === "revoked") {
		return {
			allowed: false,
			action: "block",
			errorClass: "consent_required",
			reason: "Пациент отозвал согласие на получение сообщений по этому каналу.",
		};
	}
	const explicitRequired =
		input.requireExplicitMessengerConsent ??
		(input.scope === "marketing" || input.channel !== "sms");
	if (explicitRequired && input.consentState !== "granted") {
		return {
			allowed: false,
			action: "block",
			errorClass: "consent_required",
			reason:
				"41-ФЗ / 38-ФЗ: отсутствует отдельное согласие пациента на отправку сообщений через мессенджер.",
		};
	}

	// 3. 152-FZ / 323-FZ Zero-Diagnosis secrecy filter
	const secrecy = guardMedicalSecrecyText(input.text, {
		mode: input.secrecyMode ?? "block",
		scope: input.scope,
		allowToothNumbers: false,
	});
	if (!secrecy.ok) {
		return {
			allowed: false,
			action: "block",
			errorClass: secrecy.errorClass,
			reason: secrecy.errorMessage,
			detectedTerms: secrecy.detectedTerms,
		};
	}

	// 4. Quiet hours check strictly in clinicTimezone
	const checkQuiet =
		input.scope === "marketing" ||
		input.isCampaignOrBulk === true ||
		input.enforceQuietHoursForService === true;
	if (
		checkQuiet &&
		isBridgeQuietHours(
			now,
			input.clinicTimezone,
			input.quietHoursStartHour ?? 21,
			input.quietHoursEndHour ?? 9,
		)
	) {
		if (input.scope === "marketing") {
			return {
				allowed: false,
				action: "block",
				errorClass: "quiet_hours_blocked",
				reason: `Тихие часы в часовом поясе клиники (${input.clinicTimezone}): массовые и рекламные рассылки ночью запрещены.`,
			};
		}
		return {
			allowed: false,
			action: "defer",
			errorClass: "quiet_hours_blocked",
			reason: `Тихие часы в часовом поясе клиники (${input.clinicTimezone}): отправка отложена до окончания ночного окна.`,
		};
	}

	// 5. Anti-ban jitter (12-25s) for gray messenger campaigns/bulk dispatches
	let antiBanDelayMs = 0;
	if (
		input.isCampaignOrBulk &&
		FOREIGN_OR_GRAY_CHANNELS.has(input.channel)
	) {
		const jitterOpts = {
			minMs: input.antiBanMinMs,
			maxMs: input.antiBanMaxMs,
			randomUnitFn: input.randomUnitFn,
		};
		if (input.pacer) {
			const reserved = input.pacer.reserveDelayMs(
				`${input.organizationId}:${input.providerCode}:${input.channel}`,
				now.getTime(),
				jitterOpts,
			);
			antiBanDelayMs = reserved.delayMs;
		} else {
			antiBanDelayMs = computeAntiBanJitterDelayMs(jitterOpts);
		}
	}

	return {
		allowed: true,
		sanitizedText: secrecy.text,
		redactedSecrecy: secrecy.redacted,
		antiBanDelayMs,
		scheduledAt: new Date(now.getTime() + antiBanDelayMs),
	};
}

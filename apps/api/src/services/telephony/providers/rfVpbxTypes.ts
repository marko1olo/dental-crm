/**
 * rfVpbxTypes.ts — Canonical Contracts, E.164 Normalizer, SSRF Transport & Pre-STT Spam Guard
 * for RF Cloud VPBX Adapters (W49B / H-22):
 * МегаФон ВАТС, Билайн ОАТС, МТС Exolve, Sipuni, Ростелеком ВАТС.
 */

import {
	getNationalPhoneDigits,
	normalizeInternationalPhoneToE164,
	normalizePhoneDigits,
} from "@dental/shared";
import { z } from "zod";
import { validateExternalHttpUrl } from "../../../ai/c1c4/ssrfEgressGuard.js";
import {
	type OutboundCircuitBreakerOptions,
	outboundCircuitBreakerRegistry,
} from "../../../lib/outboundCircuitBreaker.js";
import { readResponseTextBounded } from "../../../lib/safeHttpJson.js";
import { createApiLogger, safeLogError } from "../../../observability/index.js";
import { timingSafeSecretEqual } from "../../../utils/timingSafeSecretEqual.js";

const logger = createApiLogger("rfVpbxTypes");

export const RF_VPBX_PROVIDERS = [
	"megafon",
	"beeline",
	"mts_exolve",
	"sipuni",
	"rostelecom",
] as const;

export const rfVpbxProviderSchema = z.enum(RF_VPBX_PROVIDERS);
export type RfVpbxProviderCode = z.infer<typeof rfVpbxProviderSchema>;

export const RF_VPBX_SPAM_GUARD_MIN_SECONDS = 8;
export const DEFAULT_VPBX_TIMEOUT_MS = 8_000;

export type RfVpbxErrorCode =
	| "VPBX_CONFIG_ERROR"
	| "VPBX_AUTH_ERROR"
	| "VPBX_SSRF_BLOCKED"
	| "VPBX_TIMEOUT"
	| "VPBX_HTTP_ERROR"
	| "VPBX_API_REJECTED"
	| "VPBX_INVALID_PHONE"
	| "VPBX_CIRCUIT_OPEN"
	| "VPBX_SECRET_DECRYPT_FAILED";

export class RfVpbxGatewayError extends Error {
	public readonly providerCode: RfVpbxProviderCode;
	public readonly code: RfVpbxErrorCode;
	public readonly statusCode: number;
	public readonly retryable: boolean;

	constructor(
		providerCode: RfVpbxProviderCode,
		code: RfVpbxErrorCode,
		message: string,
		statusCode = 502,
		retryable = false,
	) {
		super(message);
		this.name = "RfVpbxGatewayError";
		this.providerCode = providerCode;
		this.code = code;
		this.statusCode = statusCode;
		this.retryable = retryable;
	}
}

export class RfVpbxConfigError extends RfVpbxGatewayError {
	constructor(providerCode: RfVpbxProviderCode, message: string) {
		super(providerCode, "VPBX_CONFIG_ERROR", message, 501, false);
		this.name = "RfVpbxConfigError";
	}
}

export class RfVpbxWebhookAuthError extends RfVpbxGatewayError {
	constructor(providerCode: RfVpbxProviderCode, message: string) {
		super(providerCode, "VPBX_AUTH_ERROR", message, 401, false);
		this.name = "RfVpbxWebhookAuthError";
	}
}

export type VpbxFetchFn = (
	input: string | URL,
	init?: RequestInit,
) => Promise<Response>;

export interface VpbxHttpTransportOptions {
	readonly fetchFn?: VpbxFetchFn | undefined;
	readonly timeoutMs?: number | undefined;
	readonly allowTestLoopback?: boolean | undefined;
	readonly explicitAllowedHosts?: readonly string[] | undefined;
	readonly circuitBreakerOptions?: OutboundCircuitBreakerOptions | undefined;
}

export interface VpbxHttpResponse {
	readonly ok: boolean;
	readonly status: number;
	readonly data: Record<string, unknown>;
	readonly rawText: string;
}

export interface RfCisPhoneNormalization {
	readonly raw: string;
	readonly cleanDigits: string;
	readonly e164: string;
	readonly national10: string;
	readonly isValid: boolean;
	readonly isInternalExtension: boolean;
}

/**
 * Normalizes RF/CIS phone numbers (including "8 (999) 123-45-67" -> "+79991234567",
 * 10-digit numbers, "+77..." KZ, "+375..." BY, "+998..." UZ) into strict E.164.
 */
export function normalizeRfCisPhoneE164(
	rawPhone: string | null | undefined,
	defaultCountryCode = "RU",
): RfCisPhoneNormalization {
	if (!rawPhone || typeof rawPhone !== "string") {
		return {
			raw: "",
			cleanDigits: "",
			e164: "",
			national10: "",
			isValid: false,
			isInternalExtension: false,
		};
	}

	const raw = rawPhone.trim();
	const strippedSip = raw.replace(/^sip:/i, "").split("@")[0] ?? raw;
	const cleanDigits = normalizePhoneDigits(strippedSip);

	if (cleanDigits.length > 0 && cleanDigits.length <= 5 && !strippedSip.startsWith("+")) {
		return {
			raw,
			cleanDigits,
			e164: "",
			national10: cleanDigits,
			isValid: false,
			isInternalExtension: true,
		};
	}

	if (cleanDigits.length < 7) {
		return {
			raw,
			cleanDigits,
			e164: "",
			national10: cleanDigits,
			isValid: false,
			isInternalExtension: false,
		};
	}

	const strictE164 = normalizeInternationalPhoneToE164(
		strippedSip,
		defaultCountryCode,
	);
	const national10 = getNationalPhoneDigits(cleanDigits);

	if (strictE164) {
		return {
			raw,
			cleanDigits,
			e164: strictE164,
			national10,
			isValid: true,
			isInternalExtension: false,
		};
	}

	if (cleanDigits.length === 11 && cleanDigits.startsWith("8")) {
		return {
			raw,
			cleanDigits,
			e164: `+7${cleanDigits.slice(1)}`,
			national10,
			isValid: true,
			isInternalExtension: false,
		};
	}

	if (cleanDigits.length >= 7 && cleanDigits.length <= 15) {
		return {
			raw,
			cleanDigits,
			e164: `+${cleanDigits}`,
			national10,
			isValid: true,
			isInternalExtension: false,
		};
	}

	return {
		raw,
		cleanDigits,
		e164: "",
		national10,
		isValid: false,
		isInternalExtension: false,
	};
}

export interface RfVpbxPreSttGuardInput {
	readonly direction: "inbound" | "outbound" | "internal";
	readonly durationSeconds: number;
	readonly talkDurationSeconds?: number | null | undefined;
	readonly nativeTranscript?: string | null | undefined;
	readonly isSpam?: boolean | undefined;
	readonly isAutoResponder?: boolean | undefined;
	readonly hangupCause?: string | null | undefined;
	readonly minBillableSeconds?: number | undefined;
}

export interface RfVpbxPreSttGuardResult {
	readonly allowStt: boolean;
	readonly sttStatus:
		| "pending"
		| "transcribed_native"
		| "skipped_short"
		| "skipped_spam"
		| "skipped_staff";
	readonly skipReason: string | null;
}

/**
 * Pre-STT Spam Guard (08H §2.2 / H-22):
 * Calls shorter than 8 seconds, internal extensions, or flagged spam/auto-responders
 * are never dispatched to paid STT transcription.
 */
export function evaluateRfVpbxPreSttSpamGuard(
	input: RfVpbxPreSttGuardInput,
): RfVpbxPreSttGuardResult {
	const native = (input.nativeTranscript ?? "").trim();
	if (native.length >= 12) {
		return {
			allowStt: false,
			sttStatus: "transcribed_native",
			skipReason: null,
		};
	}

	if (input.direction === "internal") {
		return {
			allowStt: false,
			sttStatus: "skipped_staff",
			skipReason: "internal_extension_call",
		};
	}

	const hangupNorm = (input.hangupCause ?? "").trim().toLowerCase();
	if (
		input.isSpam ||
		input.isAutoResponder ||
		hangupNorm.includes("voicemail") ||
		hangupNorm.includes("autoinformer") ||
		hangupNorm.includes("autoresponder") ||
		hangupNorm.includes("spam") ||
		hangupNorm.includes("робот")
	) {
		return {
			allowStt: false,
			sttStatus: "skipped_spam",
			skipReason: input.isSpam ? "pbx_spam_tag" : "auto_responder_or_voicemail",
		};
	}

	const minSeconds = Math.max(
		1,
		Math.trunc(input.minBillableSeconds ?? RF_VPBX_SPAM_GUARD_MIN_SECONDS),
	);
	const effectiveTalk =
		typeof input.talkDurationSeconds === "number" &&
		Number.isFinite(input.talkDurationSeconds)
			? Math.min(input.durationSeconds, input.talkDurationSeconds)
			: input.durationSeconds;

	if (input.durationSeconds < minSeconds || effectiveTalk < minSeconds) {
		return {
			allowStt: false,
			sttStatus: "skipped_short",
			skipReason: `duration_below_${minSeconds}s`,
		};
	}

	return {
		allowStt: true,
		sttStatus: "pending",
		skipReason: null,
	};
}

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function readStringProp(
	obj: Readonly<Record<string, unknown>>,
	keys: readonly string[],
): string | undefined {
	for (const key of keys) {
		const value = obj[key];
		if (typeof value === "string") {
			const trimmed = value.trim();
			if (trimmed.length > 0) return trimmed;
		}
		if (typeof value === "number" && Number.isFinite(value)) {
			return String(value);
		}
	}
	return undefined;
}

export function readNumberProp(
	obj: Readonly<Record<string, unknown>>,
	keys: readonly string[],
): number | undefined {
	for (const key of keys) {
		const value = obj[key];
		if (typeof value === "number" && Number.isFinite(value)) {
			return Math.max(0, Math.trunc(value));
		}
		if (typeof value === "string" && value.trim().length > 0) {
			const parsed = Number(value.trim());
			if (Number.isFinite(parsed)) {
				return Math.max(0, Math.trunc(parsed));
			}
		}
	}
	return undefined;
}

export function readBooleanProp(
	obj: Readonly<Record<string, unknown>>,
	keys: readonly string[],
): boolean {
	for (const key of keys) {
		const value = obj[key];
		if (typeof value === "boolean") return value;
		if (typeof value === "number") return value === 1;
		if (typeof value === "string") {
			const norm = value.trim().toLowerCase();
			if (norm === "true" || norm === "1" || norm === "yes") return true;
		}
	}
	return false;
}

export function readHeaderCaseInsensitive(
	headers: Readonly<Record<string, string | string[] | undefined>>,
	headerName: string,
): string | undefined {
	const target = headerName.toLowerCase();
	for (const [k, v] of Object.entries(headers)) {
		if (k.toLowerCase() !== target) continue;
		const val = Array.isArray(v) ? v[0] : v;
		if (typeof val === "string" && val.trim().length > 0) {
			return val.trim();
		}
	}
	return undefined;
}

export function timingSafeSecretCompare(
	provided: string | null | undefined,
	expected: string | null | undefined,
): boolean {
	return timingSafeSecretEqual(provided ?? null, expected ?? null);
}

export function parseVpbxTimestampIso(raw: string | number | undefined): string | undefined {
	if (raw === undefined) return undefined;
	if (typeof raw === "number" && Number.isFinite(raw)) {
		const ms = raw > 1e11 ? raw : raw * 1000;
		const d = new Date(ms);
		return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
	}
	const str = String(raw).trim();
	if (!str) return undefined;
	if (/^\d{10,13}$/.test(str)) {
		const num = Number(str);
		const ms = str.length <= 10 ? num * 1000 : num;
		const d = new Date(ms);
		return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
	}
	// Megafon VPBX compact ISO UTC format: YYYYMMDDTHHMMSSZ
	const compactMatch = str.match(
		/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/i,
	);
	if (compactMatch) {
		const [, yyyy, mm, dd, hh, mi, ss] = compactMatch;
		const iso = `${yyyy}-${mm}-${dd}T${hh}:${mi}:${ss}Z`;
		const d = new Date(iso);
		return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
	}
	const d = new Date(str);
	return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

export function detectAutoResponderOrSpamText(raw: string | undefined): boolean {
	if (!raw) return false;
	const norm = raw.trim().toLowerCase();
	return (
		norm.includes("autoinformer") ||
		norm.includes("autoresponder") ||
		norm.includes("voicemail") ||
		norm.includes("автоответчик") ||
		norm.includes("робот") ||
		norm.includes("spam") ||
		norm.includes("спам")
	);
}

export function extractXmlTagText(xml: string, tagNames: readonly string[]): string | undefined {
	for (const tag of tagNames) {
		const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
		const regex = new RegExp(
			`<(?:[a-zA-Z0-9_-]+:)?${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[a-zA-Z0-9_-]+:)?${escaped}>`,
			"i",
		);
		const match = xml.match(regex);
		if (match?.[1]) {
			const clean = match[1].replace(/<[^>]+>/g, "").trim();
			if (clean.length > 0) return clean;
		}
	}
	return undefined;
}

export async function ssrfSafeVpbxFetch(
	providerCode: RfVpbxProviderCode,
	circuitKey: string,
	rawUrl: string,
	init: Omit<RequestInit, "signal" | "redirect">,
	transport: VpbxHttpTransportOptions = {},
): Promise<VpbxHttpResponse> {
	const urlCheck = await validateExternalHttpUrl(rawUrl, {
		allowPrivateLan: transport.allowTestLoopback === true,
		explicitAllowedHosts: transport.explicitAllowedHosts,
	});
	if (!urlCheck.valid || !urlCheck.normalizedUrl) {
		throw new RfVpbxGatewayError(
			providerCode,
			"VPBX_SSRF_BLOCKED",
			urlCheck.error ?? "Адрес ВАТС заблокирован политикой SSRF.",
			403,
			false,
		);
	}

	const fetchImpl = transport.fetchFn ?? globalThis.fetch;
	const timeoutMs = Math.max(500, transport.timeoutMs ?? DEFAULT_VPBX_TIMEOUT_MS);

	const response = await outboundCircuitBreakerRegistry.execute<Response>(
		circuitKey,
		async (breakerSignal) => {
			const timeoutController = new AbortController();
			const timer = setTimeout(() => timeoutController.abort(), timeoutMs);
			timer.unref?.();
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
							reason: `VPBX HTTP ${res.status}`,
							statusCode: res.status,
						}
					: null,
		},
	);

	const rawText = await readResponseTextBounded(response, 1024 * 1024);
	let parsedData: Record<string, unknown> = {};
	if (rawText.trim().length > 0) {
		try {
			const decoded: unknown = JSON.parse(rawText);
			if (isPlainRecord(decoded)) {
				parsedData = decoded;
			}
		} catch (err: unknown) {
			logger.debug(
				{ providerCode, status: response.status, err: safeLogError(err) },
				"Non-JSON response received from VPBX API",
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

export interface VpbxWebhookInput {
	readonly rawBodyBuffer: Buffer;
	readonly parsedBody: Readonly<Record<string, unknown>>;
	readonly headers: Readonly<Record<string, string | string[] | undefined>>;
	readonly query?: Readonly<Record<string, unknown>> | undefined;
}

export interface VpbxWebhookAuthResult {
	readonly valid: boolean;
	readonly reason?: string | undefined;
}

export type VpbxCallAction = "ringing" | "answered" | "ended" | "missed";
export type VpbxCallDirection = "inbound" | "outbound" | "internal";

export interface VpbxNormalizedCallEvent {
	readonly kind: "call_event";
	readonly providerCode: RfVpbxProviderCode;
	readonly action: VpbxCallAction;
	readonly providerCallId: string;
	readonly direction: VpbxCallDirection;
	readonly callerPhoneE164: string;
	readonly rawCallerPhone: string;
	readonly targetPhoneE164: string;
	readonly rawTargetPhone: string;
	readonly internalExtension: string | null;
	readonly durationSeconds: number;
	readonly talkDurationSeconds: number | null;
	readonly recordingUrl: string | null;
	readonly recordingId: string | null;
	readonly nativeTranscript: string | null;
	readonly hangupCause: string | null;
	readonly isSpam: boolean;
	readonly isAutoResponder: boolean;
	readonly startedAtIso: string | null;
	readonly endedAtIso: string | null;
	readonly spamGuard: RfVpbxPreSttGuardResult;
	readonly rawPayload: Record<string, unknown>;
}

export interface VpbxContactLookupRequest {
	readonly kind: "contact_lookup";
	readonly providerCode: RfVpbxProviderCode;
	readonly providerCallId: string | null;
	readonly callerPhoneE164: string;
	readonly rawCallerPhone: string;
	readonly internalExtension: string | null;
}

export interface VpbxIgnoredWebhookEvent {
	readonly kind: "ignored";
	readonly providerCode: RfVpbxProviderCode;
	readonly reason: string;
}

export type VpbxParsedWebhookResult =
	| VpbxNormalizedCallEvent
	| VpbxContactLookupRequest
	| VpbxIgnoredWebhookEvent;

export interface VpbxContactLookupMatch {
	readonly found: boolean;
	readonly fullName: string | null;
	readonly responsibleExtension?: string | null | undefined;
	readonly comment?: string | null | undefined;
}

export interface VpbxClickToCallInput {
	readonly callId: string;
	readonly phone: string;
	readonly extension: string;
	readonly patientName?: string | undefined;
}

export interface VpbxClickToCallResult {
	readonly dispatched: boolean;
	readonly providerCode: RfVpbxProviderCode;
	readonly providerCallId: string;
	readonly rawData?: Record<string, unknown> | undefined;
}

export interface VpbxRecordingDownloadPlan {
	readonly url: string;
	readonly headers?: Record<string, string> | undefined;
}

export interface VpbxHealthProbeResult {
	readonly ok: boolean;
	readonly providerCode: RfVpbxProviderCode;
	readonly latencyMs: number;
	readonly humanMessageRu: string;
	readonly errorCode?: string | undefined;
}

export interface IRfVpbxProviderAdapter {
	readonly providerCode: RfVpbxProviderCode;
	verifyWebhook(input: VpbxWebhookInput): VpbxWebhookAuthResult;
	parseWebhook(input: VpbxWebhookInput): VpbxParsedWebhookResult;
	formatContactLookupResponse?(
		match: VpbxContactLookupMatch | null,
	): Record<string, unknown>;
	initiateClickToCall(input: VpbxClickToCallInput): Promise<VpbxClickToCallResult>;
	prepareRecordingDownload?(recordingRef: string): VpbxRecordingDownloadPlan;
	healthProbe(): Promise<VpbxHealthProbeResult>;
}

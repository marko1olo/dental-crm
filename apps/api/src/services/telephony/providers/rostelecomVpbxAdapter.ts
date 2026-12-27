/**
 * rostelecomVpbxAdapter.ts — Ростелеком Виртуальная АТС Adapter (W49B / H-22).
 *
 * Verified against official Rostelecom CloudPBX Integration API (`https://api.cloudpbx.rt.ru`):
 * - `X-Client-ID` + `X-Client-Sign` verification via crypto.timingSafeEqual
 *   (`sha256hex(clientId + rawBody + clientSignKey)`)
 * - Call lifecycle parsing (`call_start`, `call_answer`, `call_end`, `call_missed`)
 * - Outbound callback (`POST /call_back` with `{ request_number, from_sipuri | from_pin }`)
 * - Users info / health probe (`POST /users_info` with `{ domain }`)
 */

import { createHash, createHmac } from "node:crypto";
import {
	detectAutoResponderOrSpamText,
	evaluateRfVpbxPreSttSpamGuard,
	type IRfVpbxProviderAdapter,
	normalizeRfCisPhoneE164,
	parseVpbxTimestampIso,
	readBooleanProp,
	readHeaderCaseInsensitive,
	readNumberProp,
	readStringProp,
	RfVpbxConfigError,
	RfVpbxGatewayError,
	ssrfSafeVpbxFetch,
	timingSafeSecretCompare,
	type VpbxCallAction,
	type VpbxCallDirection,
	type VpbxClickToCallInput,
	type VpbxClickToCallResult,
	type VpbxHealthProbeResult,
	type VpbxHttpTransportOptions,
	type VpbxParsedWebhookResult,
	type VpbxWebhookAuthResult,
	type VpbxWebhookInput,
} from "./rfVpbxTypes.js";

const DEFAULT_ROSTELECOM_BASE_URL = "https://api.cloudpbx.rt.ru";

export interface RostelecomVpbxAdapterConfig {
	readonly clientId: string;
	readonly clientSignKey: string;
	readonly domain?: string | undefined;
	readonly baseUrl?: string | undefined;
	readonly defaultPin?: string | undefined;
	readonly transport?: VpbxHttpTransportOptions | undefined;
}

function computeRostelecomSign(
	clientId: string,
	rawBody: string,
	signKey: string,
): string {
	return createHash("sha256")
		.update(`${clientId}${rawBody}${signKey}`)
		.digest("hex");
}

function resolveRostelecomAction(
	rawEvent: string | undefined,
	state: string | undefined,
	durationSeconds: number,
): VpbxCallAction {
	const ev = (rawEvent ?? "").trim().toLowerCase();
	const st = (state ?? "").trim().toLowerCase();
	if (
		ev === "call_missed" ||
		ev.includes("miss") ||
		st === "missed" ||
		st === "no_answer" ||
		st === "busy" ||
		st === "canceled"
	) {
		return "missed";
	}
	if (ev === "call_start" || ev === "new_call" || ev === "incoming" || ev.includes("ring")) {
		return "ringing";
	}
	if (ev === "call_answer" || ev === "connected" || ev.includes("answer")) {
		return "answered";
	}
	if (
		ev === "call_end" ||
		ev === "disconnected" ||
		ev === "hangup" ||
		ev.includes("end") ||
		ev.includes("record")
	) {
		return durationSeconds === 0 && st.length > 0 && st !== "connected" && st !== "answered"
			? "missed"
			: "ended";
	}
	return "ringing";
}

function resolveRostelecomDirection(rawDir: string | undefined): VpbxCallDirection {
	const d = (rawDir ?? "").trim().toLowerCase();
	if (d === "internal" || d === "local") return "internal";
	if (d.includes("out") || d === "outgoing") return "outbound";
	return "inbound";
}

export class RostelecomVpbxAdapter implements IRfVpbxProviderAdapter {
	public readonly providerCode = "rostelecom" as const;
	private readonly config: RostelecomVpbxAdapterConfig;

	constructor(config: RostelecomVpbxAdapterConfig) {
		if (!config.clientId.trim() || !config.clientSignKey.trim()) {
			throw new RfVpbxConfigError(
				"rostelecom",
				"Реквизиты X-Client-ID и X-Client-Sign Ростелеком ВАТС не настроены.",
			);
		}
		this.config = config;
	}

	private getBaseUrl(): string {
		return (this.config.baseUrl?.trim() || DEFAULT_ROSTELECOM_BASE_URL).replace(
			/\/+$/,
			"",
		);
	}

	public verifyWebhook(input: VpbxWebhookInput): VpbxWebhookAuthResult {
		const headerClientId = readHeaderCaseInsensitive(input.headers, "x-client-id");
		const headerSign = readHeaderCaseInsensitive(input.headers, "x-client-sign");

		if (!headerClientId || !headerSign) {
			return {
				valid: false,
				reason: "Отсутствуют заголовки X-Client-ID или X-Client-Sign Ростелеком ВАТС.",
			};
		}

		if (!timingSafeSecretCompare(headerClientId, this.config.clientId)) {
			return {
				valid: false,
				reason: "Неверный X-Client-ID Ростелеком ВАТС.",
			};
		}

		const rawBodyStr =
			input.rawBodyBuffer.length > 0
				? input.rawBodyBuffer.toString("utf8")
				: JSON.stringify(input.parsedBody);

		const expectedSha256Concat = computeRostelecomSign(
			this.config.clientId,
			rawBodyStr,
			this.config.clientSignKey,
		);
		const expectedBodyOnlySha256 = createHash("sha256")
			.update(`${rawBodyStr}${this.config.clientSignKey}`)
			.digest("hex");
		const expectedHmac = createHmac("sha256", this.config.clientSignKey)
			.update(rawBodyStr)
			.digest("hex");

		const signMatch =
			timingSafeSecretCompare(headerSign, expectedSha256Concat) ||
			timingSafeSecretCompare(headerSign, expectedBodyOnlySha256) ||
			timingSafeSecretCompare(headerSign, expectedHmac);

		if (!signMatch) {
			return {
				valid: false,
				reason: "Неверная криптоподпись X-Client-Sign Ростелеком ВАТС.",
			};
		}
		return { valid: true };
	}

	public parseWebhook(input: VpbxWebhookInput): VpbxParsedWebhookResult {
		const body = input.parsedBody;
		const eventName =
			readStringProp(body, ["type", "event", "event_type"]) ?? "";
		const state = readStringProp(body, ["state", "disconnect_reason", "status"]);
		const callId =
			readStringProp(body, ["session_id", "call_id", "request_id", "id"]) ??
			`rostelecom:${Date.now()}`;

		const rawCaller =
			readStringProp(body, ["from_number", "caller", "from", "caller_id"]) ?? "";
		const rawTarget =
			readStringProp(body, ["request_number", "to_number", "callee", "to"]) ?? "";
		const callerNorm = normalizeRfCisPhoneE164(rawCaller);
		const targetNorm = normalizeRfCisPhoneE164(rawTarget);

		const internalExtension =
			readStringProp(body, ["from_pin", "to_pin", "pin", "extension"]) ?? null;
		const durationSeconds =
			readNumberProp(body, ["duration", "duration_seconds", "call_duration"]) ??
			0;
		const talkDurationSeconds =
			readNumberProp(body, ["talk_time", "talk_duration"]) ??
			(durationSeconds > 0 ? durationSeconds : null);

		const direction = resolveRostelecomDirection(
			readStringProp(body, ["direction", "call_direction"]),
		);
		const action = resolveRostelecomAction(eventName, state, durationSeconds);
		const recordingUrl =
			readStringProp(body, ["record_url", "recording_url", "record_link"]) ??
			null;
		const hangupCause = state ?? null;
		const isSpam = readBooleanProp(body, ["is_spam", "isSpam"]);
		const isAutoResponder = detectAutoResponderOrSpamText(hangupCause ?? undefined);

		const spamGuard = evaluateRfVpbxPreSttSpamGuard({
			direction,
			durationSeconds,
			talkDurationSeconds,
			isSpam,
			isAutoResponder,
			hangupCause,
		});

		const startedAtIso =
			parseVpbxTimestampIso(readStringProp(body, ["timestamp", "start_time"])) ??
			null;
		const endedAtIso =
			parseVpbxTimestampIso(readStringProp(body, ["end_time", "ended_at"])) ??
			null;

		return {
			kind: "call_event",
			providerCode: "rostelecom",
			action,
			providerCallId: callId,
			direction,
			callerPhoneE164: callerNorm.e164 || rawCaller,
			rawCallerPhone: rawCaller,
			targetPhoneE164: targetNorm.e164 || rawTarget,
			rawTargetPhone: rawTarget,
			internalExtension,
			durationSeconds,
			talkDurationSeconds,
			recordingUrl,
			recordingId: null,
			nativeTranscript: null,
			hangupCause,
			isSpam,
			isAutoResponder,
			startedAtIso,
			endedAtIso,
			spamGuard,
			rawPayload: { ...body },
		};
	}

	public async initiateClickToCall(
		input: VpbxClickToCallInput,
	): Promise<VpbxClickToCallResult> {
		const normalized = normalizeRfCisPhoneE164(input.phone);
		const toNumber = normalized.e164 || input.phone.trim();
		if (!toNumber) {
			throw new RfVpbxGatewayError(
				"rostelecom",
				"VPBX_INVALID_PHONE",
				"Некорректный номер телефона для Ростелеком ВАТС.",
				400,
				false,
			);
		}
		const fromRef = input.extension.trim() || this.config.defaultPin?.trim() || "";
		if (!fromRef) {
			throw new RfVpbxGatewayError(
				"rostelecom",
				"VPBX_CONFIG_ERROR",
				"Укажите внутренний номер (PIN) или SIP-адрес сотрудника для Ростелеком ВАТС.",
				400,
				false,
			);
		}
		// Official Rostelecom CloudPBX API: POST /call_back with request_number and from_sipuri (or from_pin)
		const callBackBody: Record<string, string> = fromRef.includes("@")
			? {
					request_number: toNumber,
					from_sipuri: fromRef,
				}
			: {
					request_number: toNumber,
					from_pin: fromRef,
				};
		const payloadJson = JSON.stringify(callBackBody);
		const sign = computeRostelecomSign(
			this.config.clientId,
			payloadJson,
			this.config.clientSignKey,
		);

		const url = `${this.getBaseUrl()}/call_back`;
		const res = await ssrfSafeVpbxFetch(
			"rostelecom",
			"telephony:vpbx:rostelecom",
			url,
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					"X-Client-ID": this.config.clientId,
					"X-Client-Sign": sign,
				},
				body: payloadJson,
			},
			this.config.transport,
		);

		if (!res.ok) {
			throw new RfVpbxGatewayError(
				"rostelecom",
				"VPBX_HTTP_ERROR",
				`Ростелеком ВАТС HTTP ${res.status}: ${res.rawText || "Ошибка вызова"}`,
				res.status >= 500 || res.status === 429 ? 502 : res.status,
				res.status >= 500 || res.status === 429,
			);
		}

		const resultCode = readNumberProp(res.data, ["result"]);
		if (resultCode !== undefined && resultCode !== 0 && resultCode !== 200) {
			const msg =
				readStringProp(res.data, ["resultMessage", "message"]) ?? "Ошибка АТС";
			throw new RfVpbxGatewayError(
				"rostelecom",
				"VPBX_API_REJECTED",
				`Ростелеком ВАТС отклонил вызов: ${msg}`,
				422,
				false,
			);
		}

		const providerCallId =
			readStringProp(res.data, ["session_id", "call_id", "request_id"]) ??
			input.callId;

		return {
			dispatched: true,
			providerCode: "rostelecom",
			providerCallId,
			rawData: res.data,
		};
	}

	public async healthProbe(): Promise<VpbxHealthProbeResult> {
		const startedAt = Date.now();
		try {
			const explicitDomain = this.config.domain?.trim();
			const sipDomain =
				!explicitDomain && this.config.defaultPin?.includes("@")
					? this.config.defaultPin.split("@")[1]?.trim()
					: undefined;
			const domain = explicitDomain || sipDomain;
			if (!domain) {
				return {
					ok: false,
					providerCode: "rostelecom",
					latencyMs: Date.now() - startedAt,
					humanMessageRu:
						"Укажите домен Ростелеком ВАТС в настройках телефонии для проверки связи.",
					errorCode: "VPBX_DOMAIN_REQUIRED",
				};
			}
			// Official Rostelecom CloudPBX API: POST /users_info requires { domain }
			const bodyJson = JSON.stringify({ domain });
			const sign = computeRostelecomSign(
				this.config.clientId,
				bodyJson,
				this.config.clientSignKey,
			);
			const url = `${this.getBaseUrl()}/users_info`;
			const res = await ssrfSafeVpbxFetch(
				"rostelecom",
				"telephony:vpbx:rostelecom:probe",
				url,
				{
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						"X-Client-ID": this.config.clientId,
						"X-Client-Sign": sign,
					},
					body: bodyJson,
				},
				this.config.transport,
			);
			const latencyMs = Date.now() - startedAt;
			if (!res.ok) {
				return {
					ok: false,
					providerCode: "rostelecom",
					latencyMs,
					humanMessageRu: `Ростелеком ВАТС ответил кодом ${res.status}.`,
					errorCode: `HTTP_${res.status}`,
				};
			}
			const resultCode = readNumberProp(res.data, ["result"]);
			if (resultCode !== undefined && resultCode !== 0 && resultCode !== 200) {
				const msg =
					readStringProp(res.data, ["resultMessage", "message"]) ?? "Ошибка проверки АТС";
				return {
					ok: false,
					providerCode: "rostelecom",
					latencyMs,
					humanMessageRu: `Ростелеком ВАТС отклонил запрос: ${msg}`,
					errorCode: "VPBX_API_REJECTED",
				};
			}
			return {
				ok: true,
				providerCode: "rostelecom",
				latencyMs,
				humanMessageRu: "Связь с Ростелеком ВАТС подтверждена.",
			};
		} catch (err: unknown) {
			return {
				ok: false,
				providerCode: "rostelecom",
				latencyMs: Date.now() - startedAt,
				humanMessageRu:
					err instanceof Error
						? err.message
						: "Не удалось подключиться к Ростелеком ВАТС.",
				errorCode:
					err instanceof RfVpbxGatewayError ? err.code : "VPBX_PROBE_FAILED",
			};
		}
	}
}

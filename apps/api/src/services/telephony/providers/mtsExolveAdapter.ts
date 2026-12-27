/**
 * mtsExolveAdapter.ts — МТС Exolve Adapter (W49B / H-22).
 *
 * Verified against MTS Exolve docs (`https://docs.exolve.ru`, `https://api.exolve.ru`):
 * - Outbound API auth: `Authorization: Bearer <API_KEY>`
 * - Webhook auth: relies on configured Bearer token or optional custom secret header
 *   (`x-mts-exolve-signature` / `x-exolve-signature` are NOT documented standard Exolve headers;
 *   only accepted when explicitly configured in the clinic's webhook settings)
 * - Outbound click-to-call: `POST /call/v1/MakeCall` with `{ number, destination }`
 *   (note: newer Exolve Voice API docs also document `/voice/v1/MakeCall` with the same fields)
 * - Health probe: `POST /statistics/call-history/v2/GetList` with RFC-3339 `date_from`/`date_to`
 */

import { createHmac } from "node:crypto";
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
	type VpbxRecordingDownloadPlan,
	type VpbxWebhookAuthResult,
	type VpbxWebhookInput,
} from "./rfVpbxTypes.js";

const DEFAULT_MTS_EXOLVE_BASE_URL = "https://api.exolve.ru";

export interface MtsExolveAdapterConfig {
	readonly apiKey: string;
	readonly webhookSecret?: string | undefined;
	readonly baseUrl?: string | undefined;
	readonly defaultSourceNumber?: string | undefined;
	readonly transport?: VpbxHttpTransportOptions | undefined;
}

function resolveExolveAction(
	rawEvent: string | undefined,
	status: string | undefined,
	durationSeconds: number,
): VpbxCallAction {
	const ev = (rawEvent ?? "").trim().toLowerCase();
	const st = (status ?? "").trim().toLowerCase();
	if (
		ev.includes("miss") ||
		st === "missed" ||
		st === "no_answer" ||
		st === "cancel" ||
		st === "busy"
	) {
		return "missed";
	}
	if (ev === "callstart" || ev === "call_start" || ev.includes("ring")) {
		return "ringing";
	}
	if (
		ev === "callanswer" ||
		ev === "callconnected" ||
		ev === "call_answer" ||
		ev.includes("answer")
	) {
		return "answered";
	}
	if (
		ev === "callend" ||
		ev === "callfinished" ||
		ev === "callrecordready" ||
		ev === "call_end" ||
		ev.includes("end") ||
		ev.includes("record")
	) {
		return durationSeconds === 0 && st.length > 0 && st !== "answered" && st !== "completed"
			? "missed"
			: "ended";
	}
	return "ringing";
}

function resolveExolveDirection(rawDir: string | undefined): VpbxCallDirection {
	const d = (rawDir ?? "").trim().toLowerCase();
	if (d === "internal" || d === "local") return "internal";
	if (d.includes("out") || d === "2") return "outbound";
	return "inbound";
}

export class MtsExolveAdapter implements IRfVpbxProviderAdapter {
	public readonly providerCode = "mts_exolve" as const;
	private readonly config: MtsExolveAdapterConfig;

	constructor(config: MtsExolveAdapterConfig) {
		if (!config.apiKey.trim()) {
			throw new RfVpbxConfigError(
				"mts_exolve",
				"API-ключ МТС Exolve не настроен.",
			);
		}
		this.config = config;
	}

	private getBaseUrl(): string {
		return (this.config.baseUrl?.trim() || DEFAULT_MTS_EXOLVE_BASE_URL).replace(
			/\/+$/,
			"",
		);
	}

	public verifyWebhook(input: VpbxWebhookInput): VpbxWebhookAuthResult {
		const authHeader = readHeaderCaseInsensitive(input.headers, "authorization");
		const sigHeader =
			readHeaderCaseInsensitive(input.headers, "x-mts-exolve-signature") ??
			readHeaderCaseInsensitive(input.headers, "x-exolve-signature");
		const expectedSecret = this.config.webhookSecret?.trim() || this.config.apiKey;

		if (authHeader) {
			const bearer = authHeader.startsWith("Bearer ")
				? authHeader.slice(7).trim()
				: authHeader.trim();
			if (
				timingSafeSecretCompare(bearer, this.config.apiKey) ||
				timingSafeSecretCompare(bearer, expectedSecret)
			) {
				return { valid: true };
			}
		}

		if (sigHeader) {
			const cleanSig = sigHeader.toLowerCase().startsWith("sha256=")
				? sigHeader.slice(7).trim()
				: sigHeader.trim();
			if (timingSafeSecretCompare(cleanSig, expectedSecret)) {
				return { valid: true };
			}
			const rawStr =
				input.rawBodyBuffer.length > 0
					? input.rawBodyBuffer.toString("utf8")
					: JSON.stringify(input.parsedBody);
			const expectedHmac = createHmac("sha256", expectedSecret)
				.update(rawStr)
				.digest("hex");
			if (timingSafeSecretCompare(cleanSig, expectedHmac)) {
				return { valid: true };
			}
			return {
				valid: false,
				reason: "Неверная подпись вебхука МТС Exolve.",
			};
		}

		return {
			valid: false,
			reason: "Отсутствует Bearer-ключ или подпись МТС Exolve.",
		};
	}

	public parseWebhook(input: VpbxWebhookInput): VpbxParsedWebhookResult {
		const body = input.parsedBody;
		const eventName =
			readStringProp(body, ["event", "event_type", "type", "eventType"]) ?? "";
		const status = readStringProp(body, ["status", "call_status", "hangup_cause"]);
		const callId =
			readStringProp(body, ["voice_call_id", "call_id", "callId", "id"]) ??
			`mts_exolve:${Date.now()}`;

		const rawCaller =
			readStringProp(body, [
				"number_a",
				"caller",
				"from",
				"caller_number",
				"from_number",
			]) ?? "";
		const rawTarget =
			readStringProp(body, [
				"number_b",
				"callee",
				"to",
				"called_number",
				"to_number",
			]) ?? "";

		const callerNorm = normalizeRfCisPhoneE164(rawCaller);
		const targetNorm = normalizeRfCisPhoneE164(rawTarget);

		const durationSeconds =
			readNumberProp(body, ["duration", "duration_seconds", "durationSeconds"]) ??
			0;
		const talkDurationSeconds =
			readNumberProp(body, ["talk_duration", "talkDurationSeconds", "billsec"]) ??
			(durationSeconds > 0 ? durationSeconds : null);

		const direction = resolveExolveDirection(
			readStringProp(body, ["direction", "call_direction"]),
		);
		const action = resolveExolveAction(eventName, status, durationSeconds);

		const internalExtension =
			readStringProp(body, [
				"extension",
				"internal_number",
				"employee_extension",
			]) ?? null;
		const recordingUrl =
			readStringProp(body, [
				"record_url",
				"recording_url",
				"recordingUrl",
				"record_link",
			]) ?? null;
		const recordingId =
			readStringProp(body, ["record_id", "recording_id"]) ?? null;
		const nativeTranscript =
			readStringProp(body, ["transcript", "full_transcript", "speech_text"]) ??
			null;
		const hangupCause = status ?? null;
		const isSpam =
			readBooleanProp(body, ["is_spam", "isSpam"]) ||
			detectAutoResponderOrSpamText(readStringProp(body, ["spam_label"]));
		const isAutoResponder =
			readBooleanProp(body, ["is_auto_responder", "voicemail"]) ||
			detectAutoResponderOrSpamText(hangupCause ?? undefined);

		const spamGuard = evaluateRfVpbxPreSttSpamGuard({
			direction,
			durationSeconds,
			talkDurationSeconds,
			nativeTranscript,
			isSpam,
			isAutoResponder,
			hangupCause,
		});

		const startedAtIso =
			parseVpbxTimestampIso(
				readStringProp(body, ["start_time", "started_at", "call_start"]),
			) ?? null;
		const endedAtIso =
			parseVpbxTimestampIso(
				readStringProp(body, ["end_time", "ended_at", "call_end"]),
			) ?? null;

		return {
			kind: "call_event",
			providerCode: "mts_exolve",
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
			recordingId,
			nativeTranscript,
			hangupCause,
			isSpam,
			isAutoResponder,
			startedAtIso,
			endedAtIso,
			spamGuard,
			rawPayload: { ...body },
		};
	}

	public prepareRecordingDownload(recordingRef: string): VpbxRecordingDownloadPlan {
		const trimmed = recordingRef.trim();
		const url =
			trimmed.startsWith("http://") || trimmed.startsWith("https://")
				? trimmed
				: `${this.getBaseUrl()}/call/v1/GetRecord?call_id=${encodeURIComponent(trimmed)}`;
		return {
			url,
			headers: {
				Authorization: `Bearer ${this.config.apiKey}`,
			},
		};
	}

	public async initiateClickToCall(
		input: VpbxClickToCallInput,
	): Promise<VpbxClickToCallResult> {
		const normalized = normalizeRfCisPhoneE164(input.phone);
		const destination = normalized.e164 || input.phone.trim();
		if (!destination) {
			throw new RfVpbxGatewayError(
				"mts_exolve",
				"VPBX_INVALID_PHONE",
				"Некорректный номер телефона для МТС Exolve.",
				400,
				false,
			);
		}
		const number =
			input.extension.trim() || this.config.defaultSourceNumber?.trim() || "";
		if (!number) {
			throw new RfVpbxGatewayError(
				"mts_exolve",
				"VPBX_CONFIG_ERROR",
				"Укажите исходящий номер МТС Exolve в настройках телефонии.",
				400,
				false,
			);
		}

		const url = `${this.getBaseUrl()}/call/v1/MakeCall`;
		const res = await ssrfSafeVpbxFetch(
			"mts_exolve",
			"telephony:vpbx:mts_exolve",
			url,
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Authorization: `Bearer ${this.config.apiKey}`,
				},
				body: JSON.stringify({
					number,
					destination,
				}),
			},
			this.config.transport,
		);

		if (!res.ok) {
			throw new RfVpbxGatewayError(
				"mts_exolve",
				"VPBX_HTTP_ERROR",
				`МТС Exolve HTTP ${res.status}: ${res.rawText || "Ошибка вызова"}`,
				res.status >= 500 || res.status === 429 ? 502 : res.status,
				res.status >= 500 || res.status === 429,
			);
		}

		const providerCallId =
			readStringProp(res.data, ["call_id", "voice_call_id", "id"]) ??
			input.callId;

		return {
			dispatched: true,
			providerCode: "mts_exolve",
			providerCallId,
			rawData: res.data,
		};
	}

	public async healthProbe(): Promise<VpbxHealthProbeResult> {
		const startedAt = Date.now();
		try {
			const dateTo = new Date();
			const dateFrom = new Date(dateTo.getTime() - 24 * 60 * 60 * 1000);
			const url = `${this.getBaseUrl()}/statistics/call-history/v2/GetList`;
			const res = await ssrfSafeVpbxFetch(
				"mts_exolve",
				"telephony:vpbx:mts_exolve:probe",
				url,
				{
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${this.config.apiKey}`,
					},
					body: JSON.stringify({
						date_from: dateFrom.toISOString(),
						date_to: dateTo.toISOString(),
						limit: 1,
						offset: 0,
					}),
				},
				this.config.transport,
			);
			const latencyMs = Date.now() - startedAt;
			if (!res.ok) {
				return {
					ok: false,
					providerCode: "mts_exolve",
					latencyMs,
					humanMessageRu: `МТС Exolve ответил кодом ${res.status}.`,
					errorCode: `HTTP_${res.status}`,
				};
			}
			return {
				ok: true,
				providerCode: "mts_exolve",
				latencyMs,
				humanMessageRu: "Связь с МТС Exolve подтверждена.",
			};
		} catch (err: unknown) {
			return {
				ok: false,
				providerCode: "mts_exolve",
				latencyMs: Date.now() - startedAt,
				humanMessageRu:
					err instanceof Error
						? err.message
						: "Не удалось подключиться к МТС Exolve.",
				errorCode:
					err instanceof RfVpbxGatewayError ? err.code : "VPBX_PROBE_FAILED",
			};
		}
	}
}

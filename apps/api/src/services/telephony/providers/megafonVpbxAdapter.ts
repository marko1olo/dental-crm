/**
 * megafonVpbxAdapter.ts — МегаФон ВАТС Adapter (W49B / H-22).
 *
 * Verified against MegaFon Cloud PBX (`megapbx.ru`):
 * - Each clinic has a UNIQUE subdomain URL: `https://<company>.megapbx.ru/sys/crm_api.wcgp`
 *   (legacy OEM setups may also use `.wsoap`). Outbound calls require explicit `apiUrl`
 *   rather than falling back to a shared generic host.
 * - CRM Token verification via crypto.timingSafeEqual (`crm_token` / `token` / `x-crm-token`)
 * - Inbound webhooks: `cmd=event` (`INCOMING`, `ACCEPTED`, `COMPLETED`, `CANCELLED`),
 *   `cmd=history` (CDR + `.mp3` recording link), `cmd=contact` (instant patient screen-pop lookup)
 * - Outbound click-to-call: `cmd=makeCall` with `token`, `user`, `phone`; probe: `cmd=accounts`
 *   (some MegaPBX docs/skins also accept `cmd=users`).
 */

import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import {
	detectAutoResponderOrSpamText,
	evaluateRfVpbxPreSttSpamGuard,
	type IRfVpbxProviderAdapter,
	isPlainRecord,
	normalizeRfCisPhoneE164,
	parseVpbxTimestampIso,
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
	type VpbxContactLookupMatch,
	type VpbxHealthProbeResult,
	type VpbxHttpTransportOptions,
	type VpbxParsedWebhookResult,
	type VpbxWebhookAuthResult,
	type VpbxWebhookInput,
} from "./rfVpbxTypes.js";

const logger = createApiLogger("megafonVpbxAdapter");

export interface MegafonVpbxAdapterConfig {
	readonly crmToken: string;
	readonly apiUrl?: string | undefined;
	readonly defaultExtension?: string | undefined;
	readonly transport?: VpbxHttpTransportOptions | undefined;
}

function parseFormOrBodyRecord(input: VpbxWebhookInput): Record<string, unknown> {
	if (Object.keys(input.parsedBody).length > 0) {
		return { ...input.parsedBody };
	}
	const rawStr = input.rawBodyBuffer.toString("utf8").trim();
	if (!rawStr) return {};
	if (rawStr.startsWith("{")) {
		try {
			const parsed: unknown = JSON.parse(rawStr);
			if (isPlainRecord(parsed)) return parsed;
		} catch (err: unknown) {
			logger.debug({ err: safeLogError(err) }, "[megafonVpbxAdapter] Failed to parse JSON webhook body");
			return {};
		}
	}
	const params = new URLSearchParams(rawStr);
	const out: Record<string, unknown> = {};
	for (const [k, v] of params.entries()) {
		out[k] = v;
	}
	return out;
}

function resolveMegafonAction(
	cmd: string,
	eventType: string | undefined,
	status: string | undefined,
	durationSeconds: number,
): VpbxCallAction {
	const typeUpper = (eventType ?? "").trim().toUpperCase();
	const statusNorm = (status ?? "").trim().toLowerCase();

	if (cmd === "history") {
		if (
			statusNorm === "missed" ||
			statusNorm === "cancel" ||
			statusNorm === "cancelled" ||
			statusNorm === "busy" ||
			statusNorm === "notavailable" ||
			statusNorm === "no_answer"
		) {
			return "missed";
		}
		if (durationSeconds === 0 && statusNorm !== "success") {
			return "missed";
		}
		return "ended";
	}

	if (typeUpper === "INCOMING" || typeUpper === "OUTGOING" || typeUpper === "RINGING") {
		return "ringing";
	}
	if (typeUpper === "ACCEPTED" || typeUpper === "ANSWERED" || typeUpper === "CONNECTED") {
		return "answered";
	}
	if (typeUpper === "CANCELLED" || typeUpper === "CANCELED" || typeUpper === "MISSED") {
		return "missed";
	}
	if (typeUpper === "COMPLETED" || typeUpper === "ENDED" || typeUpper === "HANGUP") {
		return durationSeconds === 0 && statusNorm === "missed" ? "missed" : "ended";
	}
	return "ringing";
}

function resolveMegafonDirection(
	rawDir: string | undefined,
	eventType: string | undefined,
): VpbxCallDirection {
	const dirNorm = (rawDir ?? "").trim().toLowerCase();
	const typeNorm = (eventType ?? "").trim().toLowerCase();
	if (dirNorm === "internal" || dirNorm === "local") return "internal";
	if (dirNorm === "out" || dirNorm === "outbound" || typeNorm === "outgoing") {
		return "outbound";
	}
	return "inbound";
}

export class MegafonVpbxAdapter implements IRfVpbxProviderAdapter {
	public readonly providerCode = "megafon" as const;
	private readonly config: MegafonVpbxAdapterConfig;

	constructor(config: MegafonVpbxAdapterConfig) {
		if (!config.crmToken.trim()) {
			throw new RfVpbxConfigError(
				"megafon",
				"CRM-токен МегаФон ВАТС не настроен.",
			);
		}
		this.config = config;
	}

	private requireApiUrl(): string {
		const raw = this.config.apiUrl?.trim();
		if (!raw) {
			throw new RfVpbxConfigError(
				"megafon",
				"Укажите персональный адрес МегаФон ВАТС (например, https://vatsXXXX.megapbx.ru/sys/crm_api.wcgp) в настройках телефонии.",
			);
		}
		return raw.replace(/\/+$/, "");
	}

	public verifyWebhook(input: VpbxWebhookInput): VpbxWebhookAuthResult {
		const body = parseFormOrBodyRecord(input);
		const candidate =
			readStringProp(body, ["crm_token", "token"]) ??
			readHeaderCaseInsensitive(input.headers, "x-crm-token") ??
			readHeaderCaseInsensitive(input.headers, "x-megafon-token");

		if (!candidate) {
			return { valid: false, reason: "Отсутствует crm_token МегаФон ВАТС." };
		}
		if (!timingSafeSecretCompare(candidate, this.config.crmToken)) {
			return { valid: false, reason: "Неверный crm_token МегаФон ВАТС." };
		}
		return { valid: true };
	}

	public parseWebhook(input: VpbxWebhookInput): VpbxParsedWebhookResult {
		const body = parseFormOrBodyRecord(input);
		const cmd = (readStringProp(body, ["cmd"]) ?? "event").toLowerCase();
		const callId = readStringProp(body, ["callid", "call_id", "id"]) ?? null;
		const rawPhone =
			readStringProp(body, ["phone", "caller_id", "from", "client"]) ?? "";
		const phoneNorm = normalizeRfCisPhoneE164(rawPhone);
		const extension = readStringProp(body, ["user", "ext", "extension"]) ?? null;

		if (cmd === "contact") {
			return {
				kind: "contact_lookup",
				providerCode: "megafon",
				providerCallId: callId,
				callerPhoneE164: phoneNorm.e164 || rawPhone,
				rawCallerPhone: rawPhone,
				internalExtension: extension,
			};
		}

		if (cmd !== "event" && cmd !== "history") {
			return {
				kind: "ignored",
				providerCode: "megafon",
				reason: `Unsupported Megafon cmd=${cmd}`,
			};
		}

		const eventType = readStringProp(body, ["type", "event"]);
		const status = readStringProp(body, ["status"]);
		const durationSeconds = readNumberProp(body, ["duration", "duration_seconds"]) ?? 0;
		const waitDuration = readNumberProp(body, ["wait"]);
		const talkDurationSeconds =
			waitDuration !== undefined && durationSeconds >= waitDuration
				? durationSeconds - waitDuration
				: durationSeconds > 0
					? durationSeconds
					: null;
		const direction = resolveMegafonDirection(
			readStringProp(body, ["direction", "type"]),
			eventType,
		);
		const action = resolveMegafonAction(cmd, eventType, status, durationSeconds);
		const rawTarget = readStringProp(body, ["diversion", "to", "called_did"]) ?? "";
		const targetNorm = normalizeRfCisPhoneE164(rawTarget);
		const recordingUrl = readStringProp(body, ["link", "record_url", "recording_url"]) ?? null;
		const hangupCause = status ?? null;
		const isSpam =
			detectAutoResponderOrSpamText(readStringProp(body, ["tag", "spam_label"])) ||
			readStringProp(body, ["is_spam"]) === "1";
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
			parseVpbxTimestampIso(readStringProp(body, ["start", "start_time"])) ?? null;
		const endedAtIso =
			parseVpbxTimestampIso(readStringProp(body, ["end", "end_time"])) ?? null;

		return {
			kind: "call_event",
			providerCode: "megafon",
			action,
			providerCallId: callId ?? `megafon:${Date.now()}`,
			direction,
			callerPhoneE164: phoneNorm.e164 || rawPhone,
			rawCallerPhone: rawPhone,
			targetPhoneE164: targetNorm.e164 || rawTarget,
			rawTargetPhone: rawTarget,
			internalExtension: extension,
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
			rawPayload: body,
		};
	}

	public formatContactLookupResponse(
		match: VpbxContactLookupMatch | null,
	): Record<string, unknown> {
		if (!match || !match.found || !match.fullName) {
			return {
				contactName: "",
				responsible: "",
			};
		}
		return {
			contactName: match.fullName,
			responsible: match.responsibleExtension ?? "",
		};
	}

	public async initiateClickToCall(
		input: VpbxClickToCallInput,
	): Promise<VpbxClickToCallResult> {
		const normalized = normalizeRfCisPhoneE164(input.phone);
		const targetPhone = normalized.e164 || input.phone.trim();
		if (!targetPhone) {
			throw new RfVpbxGatewayError(
				"megafon",
				"VPBX_INVALID_PHONE",
				"Некорректный номер телефона для МегаФон ВАТС.",
				400,
				false,
			);
		}
		const userExtension =
			input.extension.trim() || this.config.defaultExtension || "101";

		const form = new URLSearchParams({
			cmd: "makeCall",
			phone: targetPhone,
			user: userExtension,
			token: this.config.crmToken,
		});

		const res = await ssrfSafeVpbxFetch(
			"megafon",
			"telephony:vpbx:megafon",
			this.requireApiUrl(),
			{
				method: "POST",
				headers: {
					"Content-Type": "application/x-www-form-urlencoded",
				},
				body: form.toString(),
			},
			this.config.transport,
		);

		if (!res.ok) {
			throw new RfVpbxGatewayError(
				"megafon",
				"VPBX_HTTP_ERROR",
				`МегаФон ВАТС HTTP ${res.status}: ${res.rawText || "Ошибка вызова"}`,
				res.status >= 500 || res.status === 429 ? 502 : res.status,
				res.status >= 500 || res.status === 429,
			);
		}

		const errorText = readStringProp(res.data, ["error", "message"]);
		if (res.data.error && errorText) {
			throw new RfVpbxGatewayError(
				"megafon",
				"VPBX_API_REJECTED",
				`МегаФон ВАТС отклонил вызов: ${errorText}`,
				422,
				false,
			);
		}

		const providerCallId =
			readStringProp(res.data, ["callid", "call_id", "uuid"]) ?? input.callId;

		return {
			dispatched: true,
			providerCode: "megafon",
			providerCallId,
			rawData: res.data,
		};
	}

	public async healthProbe(): Promise<VpbxHealthProbeResult> {
		const startedAt = Date.now();
		try {
			const form = new URLSearchParams({
				cmd: "accounts",
				token: this.config.crmToken,
			});
			const res = await ssrfSafeVpbxFetch(
				"megafon",
				"telephony:vpbx:megafon:probe",
				this.requireApiUrl(),
				{
					method: "POST",
					headers: {
						"Content-Type": "application/x-www-form-urlencoded",
					},
					body: form.toString(),
				},
				this.config.transport,
			);
			const latencyMs = Date.now() - startedAt;
			if (!res.ok) {
				return {
					ok: false,
					providerCode: "megafon",
					latencyMs,
					humanMessageRu: `МегаФон ВАТС ответил кодом ${res.status}.`,
					errorCode: `HTTP_${res.status}`,
				};
			}
			const errorText = readStringProp(res.data, ["error", "message"]);
			if (res.data.error && errorText) {
				return {
					ok: false,
					providerCode: "megafon",
					latencyMs,
					humanMessageRu: `МегаФон ВАТС отклонил проверку: ${errorText}`,
					errorCode: "VPBX_API_REJECTED",
				};
			}
			return {
				ok: true,
				providerCode: "megafon",
				latencyMs,
				humanMessageRu: "Связь с МегаФон ВАТС подтверждена.",
			};
		} catch (err: unknown) {
			return {
				ok: false,
				providerCode: "megafon",
				latencyMs: Date.now() - startedAt,
				humanMessageRu:
					err instanceof Error
						? err.message
						: "Не удалось подключиться к МегаФон ВАТС.",
				errorCode:
					err instanceof RfVpbxGatewayError ? err.code : "VPBX_PROBE_FAILED",
			};
		}
	}
}

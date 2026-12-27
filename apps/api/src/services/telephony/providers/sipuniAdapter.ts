/**
 * sipuniAdapter.ts — Sipuni VPBX Adapter (W49B / H-22).
 *
 * Verified against official Sipuni docs (`https://help.sipuni.com`):
 * - Event codes: `1` = Call start (`ringing`), `2` = Hang-up (`ended`/`missed`),
 *   `3` = Answer (`answered`), `4` = Secondary hang-up / consultation transfer complete (`ended`)
 * - MD5 / HMAC-SHA256 parameter signature verification (`crypto.timingSafeEqual`)
 * - Tree caller-name lookup (`cmd=contact` / `tree_name`)
 * - Click-to-call (`POST /api/callback/call_number`) with MD5 `hash`
 * - Health probe (`POST /api/statistic/operators`) with MD5 `hash`
 */

import { createHash, createHmac } from "node:crypto";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import {
	detectAutoResponderOrSpamText,
	evaluateRfVpbxPreSttSpamGuard,
	type IRfVpbxProviderAdapter,
	isPlainRecord,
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
	type VpbxContactLookupMatch,
	type VpbxHealthProbeResult,
	type VpbxHttpTransportOptions,
	type VpbxParsedWebhookResult,
	type VpbxWebhookAuthResult,
	type VpbxWebhookInput,
} from "./rfVpbxTypes.js";

const logger = createApiLogger("sipuniAdapter");

const DEFAULT_SIPUNI_BASE_URL = "https://sipuni.com";

export interface SipuniAdapterConfig {
	readonly userId: string;
	readonly secretKey: string;
	readonly baseUrl?: string | undefined;
	readonly defaultSipNumber?: string | undefined;
	readonly transport?: VpbxHttpTransportOptions | undefined;
}

function parseSipuniInputBody(input: VpbxWebhookInput): Record<string, unknown> {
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
			logger.debug({ err: safeLogError(err) }, "[sipuniAdapter] Failed to parse JSON webhook body");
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

function resolveSipuniAction(
	rawEvent: string | undefined,
	status: string | undefined,
	durationSeconds: number,
): VpbxCallAction {
	const ev = (rawEvent ?? "").trim().toLowerCase();
	const st = (status ?? "").trim().toLowerCase();
	if (
		st === "noanswer" ||
		st === "cancel" ||
		st === "busy" ||
		ev.includes("miss")
	) {
		return "missed";
	}
	if (ev === "1" || ev === "call_start" || ev === "ringing" || ev.includes("start")) {
		return "ringing";
	}
	// Official Sipuni event codes (help.sipuni.com): 2 = Hang-up, 3 = Answer, 4 = Secondary hang-up
	if (ev === "3" || ev === "answer" || ev === "answered" || ev.includes("answer")) {
		return "answered";
	}
	if (
		ev === "2" ||
		ev === "4" ||
		ev === "hangup" ||
		ev === "end" ||
		ev === "record" ||
		ev.includes("end") ||
		ev.includes("record")
	) {
		return durationSeconds === 0 && st.length > 0 && st !== "answer" && st !== "answered"
			? "missed"
			: "ended";
	}
	return "ringing";
}

function resolveSipuniDirection(rawType: string | undefined): VpbxCallDirection {
	const t = (rawType ?? "").trim().toLowerCase();
	if (t === "3" || t === "internal") return "internal";
	if (t === "2" || t.includes("out")) return "outbound";
	return "inbound";
}

export class SipuniAdapter implements IRfVpbxProviderAdapter {
	public readonly providerCode = "sipuni" as const;
	private readonly config: SipuniAdapterConfig;

	constructor(config: SipuniAdapterConfig) {
		if (!config.secretKey.trim() || !config.userId.trim()) {
			throw new RfVpbxConfigError(
				"sipuni",
				"Параметры user и secretKey для Sipuni не настроены.",
			);
		}
		this.config = config;
	}

	private getBaseUrl(): string {
		return (this.config.baseUrl?.trim() || DEFAULT_SIPUNI_BASE_URL).replace(
			/\/+$/,
			"",
		);
	}

	public verifyWebhook(input: VpbxWebhookInput): VpbxWebhookAuthResult {
		const body = parseSipuniInputBody(input);
		const signature =
			readStringProp(body, ["hash", "sign", "signature"]) ??
			readHeaderCaseInsensitive(input.headers, "x-sipuni-hash") ??
			readHeaderCaseInsensitive(input.headers, "x-sipuni-signature");

		if (!signature) {
			return {
				valid: false,
				reason: "Отсутствует подпись hash/x-sipuni-signature от Sipuni.",
			};
		}

		const clone: Record<string, unknown> = { ...body };
		delete clone.hash;
		delete clone.sign;
		delete clone.signature;

		const sortedConcat = Object.keys(clone)
			.sort()
			.map((k) => String(clone[k] ?? ""))
			.join("");
		const naturalConcat = Object.values(clone)
			.map((v) => String(v ?? ""))
			.join("");

		const expectedSortedMd5 = createHash("md5")
			.update(`${sortedConcat}${this.config.secretKey}`)
			.digest("hex");
		const expectedNaturalMd5 = createHash("md5")
			.update(`${naturalConcat}${this.config.secretKey}`)
			.digest("hex");

		// Canonical Sipuni callback string: call_id + dst_num + dst_type + src_num + src_type + timestamp + type + user + secret
		const canonicalParts = [
			readStringProp(clone, ["call_id"]) ?? "",
			readStringProp(clone, ["dst_num"]) ?? "",
			readStringProp(clone, ["dst_type"]) ?? "",
			readStringProp(clone, ["src_num"]) ?? "",
			readStringProp(clone, ["src_type"]) ?? "",
			readStringProp(clone, ["timestamp", "call_start_timestamp"]) ?? "",
			readStringProp(clone, ["type", "event"]) ?? "",
			readStringProp(clone, ["user"]) ?? this.config.userId,
			this.config.secretKey,
		].join("+");
		const expectedPlusMd5 = createHash("md5")
			.update(canonicalParts)
			.digest("hex");

		const rawBodyStr =
			input.rawBodyBuffer.length > 0
				? input.rawBodyBuffer.toString("utf8")
				: JSON.stringify(body);
		const expectedHmac = createHmac("sha256", this.config.secretKey)
			.update(rawBodyStr)
			.digest("hex");

		const matched =
			timingSafeSecretCompare(signature, expectedSortedMd5) ||
			timingSafeSecretCompare(signature, expectedNaturalMd5) ||
			timingSafeSecretCompare(signature, expectedPlusMd5) ||
			timingSafeSecretCompare(signature, expectedHmac);

		if (!matched) {
			return { valid: false, reason: "Неверная подпись MD5/HMAC от Sipuni." };
		}
		return { valid: true };
	}

	public parseWebhook(input: VpbxWebhookInput): VpbxParsedWebhookResult {
		const body = parseSipuniInputBody(input);
		const cmd = (readStringProp(body, ["cmd", "action"]) ?? "").toLowerCase();
		const callId = readStringProp(body, ["call_id", "callId", "id"]) ?? null;
		const rawCaller =
			readStringProp(body, ["src_num", "from", "caller", "phone"]) ?? "";
		const callerNorm = normalizeRfCisPhoneE164(rawCaller);
		const internalExtension =
			readStringProp(body, ["dst_num", "extension", "sipnumber"]) ?? null;

		if (cmd === "contact" || cmd === "get_name") {
			return {
				kind: "contact_lookup",
				providerCode: "sipuni",
				providerCallId: callId,
				callerPhoneE164: callerNorm.e164 || rawCaller,
				rawCallerPhone: rawCaller,
				internalExtension,
			};
		}

		const rawEvent =
			readStringProp(body, ["event", "event_type"]) ?? undefined;
		const status = readStringProp(body, ["status", "disposition"]);
		const durationSeconds =
			readNumberProp(body, ["duration", "duration_seconds"]) ?? 0;
		const talkDurationSeconds =
			readNumberProp(body, ["talk_duration", "billsec"]) ??
			(durationSeconds > 0 ? durationSeconds : null);

		const direction = resolveSipuniDirection(
			readStringProp(body, ["src_type", "direction", "type"]),
		);
		const action = resolveSipuniAction(rawEvent, status, durationSeconds);
		const rawTarget =
			readStringProp(body, ["treeName", "tree_name", "to", "dst_num"]) ?? "";
		const targetNorm = normalizeRfCisPhoneE164(rawTarget);
		const recordingUrl =
			readStringProp(body, [
				"call_record_link",
				"record_url",
				"recording_url",
				"link",
			]) ?? null;

		const hangupCause = status ?? null;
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
			parseVpbxTimestampIso(
				readStringProp(body, ["call_start_timestamp", "timestamp"]),
			) ?? null;
		const endedAtIso =
			parseVpbxTimestampIso(readStringProp(body, ["call_end_timestamp"])) ??
			null;

		return {
			kind: "call_event",
			providerCode: "sipuni",
			action,
			providerCallId: callId ?? `sipuni:${Date.now()}`,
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
			rawPayload: body,
		};
	}

	public formatContactLookupResponse(
		match: VpbxContactLookupMatch | null,
	): Record<string, unknown> {
		if (!match || !match.found || !match.fullName) {
			return {
				name: "",
				contactName: "",
				comment: "",
			};
		}
		return {
			name: match.fullName,
			contactName: match.fullName,
			comment: match.comment ?? "",
		};
	}

	public async initiateClickToCall(
		input: VpbxClickToCallInput,
	): Promise<VpbxClickToCallResult> {
		const normalized = normalizeRfCisPhoneE164(input.phone);
		const targetPhone = normalized.e164 || input.phone.trim();
		if (!targetPhone) {
			throw new RfVpbxGatewayError(
				"sipuni",
				"VPBX_INVALID_PHONE",
				"Некорректный номер телефона для Sipuni.",
				400,
				false,
			);
		}
		const sipnumber =
			input.extension.trim() || this.config.defaultSipNumber || "101";
		const reverse = "0";
		const antiaon = "0";

		const hash = createHash("md5")
			.update(
				[
					antiaon,
					targetPhone,
					reverse,
					sipnumber,
					this.config.userId,
					this.config.secretKey,
				].join("+"),
			)
			.digest("hex");

		const body = new URLSearchParams({
			user: this.config.userId,
			phone: targetPhone,
			sipnumber,
			reverse,
			antiaon,
			hash,
		});

		const url = `${this.getBaseUrl()}/api/callback/call_number`;
		const res = await ssrfSafeVpbxFetch(
			"sipuni",
			"telephony:vpbx:sipuni",
			url,
			{
				method: "POST",
				headers: {
					"Content-Type": "application/x-www-form-urlencoded",
				},
				body: body.toString(),
			},
			this.config.transport,
		);

		if (!res.ok) {
			throw new RfVpbxGatewayError(
				"sipuni",
				"VPBX_HTTP_ERROR",
				`Sipuni HTTP ${res.status}: ${res.rawText || "Ошибка вызова"}`,
				res.status >= 500 || res.status === 429 ? 502 : res.status,
				res.status >= 500 || res.status === 429,
			);
		}

		if (res.data.success === false) {
			const errMsg = readStringProp(res.data, ["error", "message"]) ?? "Rejected";
			throw new RfVpbxGatewayError(
				"sipuni",
				"VPBX_API_REJECTED",
				`Sipuni отклонил вызов: ${errMsg}`,
				422,
				false,
			);
		}

		const providerCallId =
			readStringProp(res.data, ["call_id", "callId", "id"]) ?? input.callId;

		return {
			dispatched: true,
			providerCode: "sipuni",
			providerCallId,
			rawData: res.data,
		};
	}

	public async healthProbe(): Promise<VpbxHealthProbeResult> {
		const startedAt = Date.now();
		try {
			const hash = createHash("md5")
				.update(`${this.config.userId}+${this.config.secretKey}`)
				.digest("hex");
			const body = new URLSearchParams({
				user: this.config.userId,
				hash,
			});
			const url = `${this.getBaseUrl()}/api/statistic/operators`;
			const res = await ssrfSafeVpbxFetch(
				"sipuni",
				"telephony:vpbx:sipuni:probe",
				url,
				{
					method: "POST",
					headers: {
						"Content-Type": "application/x-www-form-urlencoded",
					},
					body: body.toString(),
				},
				this.config.transport,
			);
			const latencyMs = Date.now() - startedAt;
			if (!res.ok) {
				return {
					ok: false,
					providerCode: "sipuni",
					latencyMs,
					humanMessageRu: `Sipuni ответил кодом ${res.status}.`,
					errorCode: `HTTP_${res.status}`,
				};
			}
			if (res.data.success === false || /^error\b/i.test(res.rawText.trim())) {
				const errMsg =
					readStringProp(res.data, ["error", "message"]) ??
					res.rawText.trim().slice(0, 160);
				return {
					ok: false,
					providerCode: "sipuni",
					latencyMs,
					humanMessageRu: `Sipuni отклонил проверку: ${errMsg}`,
					errorCode: "VPBX_API_REJECTED",
				};
			}
			return {
				ok: true,
				providerCode: "sipuni",
				latencyMs,
				humanMessageRu: "Связь с Sipuni подтверждена.",
			};
		} catch (err: unknown) {
			return {
				ok: false,
				providerCode: "sipuni",
				latencyMs: Date.now() - startedAt,
				humanMessageRu:
					err instanceof Error
						? err.message
						: "Не удалось подключиться к Sipuni.",
				errorCode:
					err instanceof RfVpbxGatewayError ? err.code : "VPBX_PROBE_FAILED",
			};
		}
	}
}

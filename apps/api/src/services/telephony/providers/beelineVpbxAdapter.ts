/**
 * beelineVpbxAdapter.ts — Билайн ОАТС Adapter (W49B / H-22).
 *
 * Verified against Beeline Cloud PBX Portal API (`https://cloudpbx.beeline.ru/apis/portal`):
 * - `X-MPBX-API-AUTH-TOKEN` verification via crypto.timingSafeEqual
 * - Xsi-Events XML and JSON webhook parsing (Alerting/Active/Released/Recording)
 * - Streaming recording URL builder:
 *   `GET /apis/portal/v2/records/{recordId}/download` or
 *   `GET /apis/portal/v2/records/{extTrackingId}/{userId}/download`
 *   (temp direct link alternative: `GET /apis/portal/v2/records/{recordId}/reference`)
 * - Click-to-call (`PUT /apis/portal/abonents/{id}/call`) & Xsi-Events subscription (`PUT /apis/portal/subscription`)
 */

import { parseStrictFiniteNumber } from "@dental/shared";
import {
	detectAutoResponderOrSpamText,
	evaluateRfVpbxPreSttSpamGuard,
	extractXmlTagText,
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
	type VpbxHealthProbeResult,
	type VpbxHttpTransportOptions,
	type VpbxParsedWebhookResult,
	type VpbxRecordingDownloadPlan,
	type VpbxWebhookAuthResult,
	type VpbxWebhookInput,
} from "./rfVpbxTypes.js";

const DEFAULT_BEELINE_OATS_URL = "https://cloudpbx.beeline.ru";

export interface BeelineVpbxAdapterConfig {
	readonly apiToken: string;
	readonly baseUrl?: string | undefined;
	readonly defaultAbonentId?: string | undefined;
	readonly transport?: VpbxHttpTransportOptions | undefined;
}

function buildBeelinePortalPath(baseUrl: string, portalSubpath: string): string {
	const clean = baseUrl.replace(/\/+$/, "");
	if (clean.endsWith("/apis/portal")) {
		return `${clean}${portalSubpath}`;
	}
	return `${clean}/apis/portal${portalSubpath}`;
}

function resolveBeelineAction(
	rawEvent: string | undefined,
	durationSeconds: number,
	releasingReason: string | undefined,
): VpbxCallAction {
	const norm = (rawEvent ?? "").trim().toLowerCase();
	const reasonNorm = (releasingReason ?? "").trim().toLowerCase();
	if (
		norm.includes("miss") ||
		norm.includes("no_answer") ||
		norm.includes("cancel") ||
		reasonNorm.includes("no-answer") ||
		reasonNorm.includes("cancel") ||
		reasonNorm.includes("busy")
	) {
		return "missed";
	}
	if (
		norm.includes("alert") ||
		norm.includes("originat") ||
		norm.includes("ring") ||
		norm.includes("start")
	) {
		return "ringing";
	}
	if (norm.includes("active") || norm.includes("answer") || norm.includes("connect")) {
		return "answered";
	}
	if (
		norm.includes("releas") ||
		norm.includes("end") ||
		norm.includes("finish") ||
		norm.includes("record")
	) {
		return durationSeconds === 0 && reasonNorm.length > 0 ? "missed" : "ended";
	}
	return "ringing";
}

function resolveBeelineDirection(rawDir: string | undefined): VpbxCallDirection {
	const d = (rawDir ?? "").trim().toLowerCase();
	if (d === "internal" || d === "local") return "internal";
	if (d.includes("out") || d.includes("originat")) return "outbound";
	return "inbound";
}

export class BeelineVpbxAdapter implements IRfVpbxProviderAdapter {
	public readonly providerCode = "beeline" as const;
	private readonly config: BeelineVpbxAdapterConfig;

	constructor(config: BeelineVpbxAdapterConfig) {
		if (!config.apiToken.trim()) {
			throw new RfVpbxConfigError(
				"beeline",
				"Токен X-MPBX-API-AUTH-TOKEN для Билайн ОАТС не настроен.",
			);
		}
		this.config = config;
	}

	private getBaseUrl(): string {
		return (this.config.baseUrl?.trim() || DEFAULT_BEELINE_OATS_URL).replace(
			/\/+$/,
			"",
		);
	}

	public verifyWebhook(input: VpbxWebhookInput): VpbxWebhookAuthResult {
		const token =
			readHeaderCaseInsensitive(input.headers, "x-mpbx-api-auth-token") ??
			readHeaderCaseInsensitive(input.headers, "x-beeline-token") ??
			readStringProp(input.parsedBody, ["token", "apiToken"]);

		if (!token) {
			return {
				valid: false,
				reason: "Отсутствует заголовок X-MPBX-API-AUTH-TOKEN Билайн ОАТС.",
			};
		}
		if (!timingSafeSecretCompare(token, this.config.apiToken)) {
			return {
				valid: false,
				reason: "Неверный токен X-MPBX-API-AUTH-TOKEN Билайн ОАТС.",
			};
		}
		return { valid: true };
	}

	public parseWebhook(input: VpbxWebhookInput): VpbxParsedWebhookResult {
		const rawXml = input.rawBodyBuffer.toString("utf8").trim();
		const isXml = rawXml.startsWith("<");

		if (isXml) {
			return this.parseXsiXmlEvent(rawXml);
		}

		const body = input.parsedBody;
		const rawEvent =
			readStringProp(body, ["eventType", "state", "event", "type"]) ?? "";
		const callId =
			readStringProp(body, ["callId", "call_id", "extTrackingId", "id"]) ??
			`beeline:${Date.now()}`;
		const rawPhone =
			readStringProp(body, [
				"phone",
				"remoteNumber",
				"caller",
				"from",
				"phoneNumber",
			]) ?? "";
		const phoneNorm = normalizeRfCisPhoneE164(rawPhone);
		const rawTarget = readStringProp(body, ["calledNumber", "to", "line"]) ?? "";
		const targetNorm = normalizeRfCisPhoneE164(rawTarget);

		const abonent = isPlainRecord(body.abonent) ? body.abonent : undefined;
		const internalExtension =
			readStringProp(body, ["extension", "abonentId", "userId"]) ??
			(abonent ? readStringProp(abonent, ["extension", "userId", "phone"]) : undefined) ??
			null;

		const durationSeconds =
			readNumberProp(body, ["duration", "durationSeconds"]) ?? 0;
		const talkDurationSeconds =
			readNumberProp(body, ["talkDuration", "talk_duration"]) ??
			(durationSeconds > 0 ? durationSeconds : null);
		const recordingId =
			readStringProp(body, ["recordId", "recordingId", "record_id"]) ?? null;
		const rawRecordingUrl =
			readStringProp(body, ["recordingUrl", "recordUrl", "downloadUrl"]) ?? null;
		const recordingUrl =
			rawRecordingUrl ??
			(recordingId ? this.prepareRecordingDownload(recordingId).url : null);

		const hangupCause =
			readStringProp(body, ["releaseCause", "reason", "status"]) ?? null;
		const direction = resolveBeelineDirection(
			readStringProp(body, ["direction", "callType"]),
		);
		const action = resolveBeelineAction(
			rawEvent,
			durationSeconds,
			hangupCause ?? undefined,
		);
		const isSpam = readBooleanProp(body, ["isSpam", "is_spam"]);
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
			parseVpbxTimestampIso(readStringProp(body, ["startTime", "startedAt"])) ??
			null;
		const endedAtIso =
			parseVpbxTimestampIso(readStringProp(body, ["endTime", "endedAt"])) ??
			null;

		return {
			kind: "call_event",
			providerCode: "beeline",
			action,
			providerCallId: callId,
			direction,
			callerPhoneE164: phoneNorm.e164 || rawPhone,
			rawCallerPhone: rawPhone,
			targetPhoneE164: targetNorm.e164 || rawTarget,
			rawTargetPhone: rawTarget,
			internalExtension,
			durationSeconds,
			talkDurationSeconds,
			recordingUrl,
			recordingId,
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

	private parseXsiXmlEvent(xml: string): VpbxParsedWebhookResult {
		const rawEvent =
			extractXmlTagText(xml, ["eventType", "state", "xsi:type"]) ??
			(xml.includes("CallReleasedEvent")
				? "Released"
				: xml.includes("CallAnsweredEvent")
					? "Active"
					: "Alerting");
		const callId =
			extractXmlTagText(xml, ["callId", "extTrackingId"]) ??
			`beeline-xsi:${Date.now()}`;
		const rawPhone =
			extractXmlTagText(xml, ["address", "remotePartyNumber", "phone"]) ?? "";
		const phoneNorm = normalizeRfCisPhoneE164(rawPhone);
		const rawTarget = extractXmlTagText(xml, ["targetId", "userId"]) ?? "";
		const targetNorm = normalizeRfCisPhoneE164(rawTarget);
		const internalExtension =
			extractXmlTagText(xml, ["extension", "abonentId", "userId"]) ?? null;
		const durationRaw = extractXmlTagText(xml, ["duration", "talkDuration"]);
		const parsedDuration = durationRaw ? parseStrictFiniteNumber(durationRaw) : null;
		const durationSeconds = parsedDuration !== null ? Math.max(0, Math.trunc(parsedDuration)) : 0;
		const recordingId =
			extractXmlTagText(xml, ["recordingId", "recordId"]) ?? null;
		const rawUrl =
			extractXmlTagText(xml, ["downloadUrl", "recordUrl", "recordingUrl"]) ??
			null;
		const recordingUrl =
			rawUrl ??
			(recordingId ? this.prepareRecordingDownload(recordingId).url : null);
		const hangupCause =
			extractXmlTagText(xml, ["releaseCause", "releasingParty", "reason"]) ??
			null;
		const rawDir = extractXmlTagText(xml, ["personality", "direction"]);
		const direction = resolveBeelineDirection(rawDir);
		const action = resolveBeelineAction(
			rawEvent,
			durationSeconds,
			hangupCause ?? undefined,
		);
		const isAutoResponder = detectAutoResponderOrSpamText(hangupCause ?? undefined);

		const spamGuard = evaluateRfVpbxPreSttSpamGuard({
			direction,
			durationSeconds,
			talkDurationSeconds: durationSeconds > 0 ? durationSeconds : null,
			isSpam: false,
			isAutoResponder,
			hangupCause,
		});

		return {
			kind: "call_event",
			providerCode: "beeline",
			action,
			providerCallId: callId,
			direction,
			callerPhoneE164: phoneNorm.e164 || rawPhone,
			rawCallerPhone: rawPhone,
			targetPhoneE164: targetNorm.e164 || rawTarget,
			rawTargetPhone: rawTarget,
			internalExtension,
			durationSeconds,
			talkDurationSeconds: durationSeconds > 0 ? durationSeconds : null,
			recordingUrl,
			recordingId,
			nativeTranscript: null,
			hangupCause,
			isSpam: false,
			isAutoResponder,
			startedAtIso:
				parseVpbxTimestampIso(extractXmlTagText(xml, ["startTime"])) ?? null,
			endedAtIso:
				parseVpbxTimestampIso(extractXmlTagText(xml, ["releaseTime"])) ?? null,
			spamGuard,
			rawPayload: {
				format: "xsi_xml",
				eventType: rawEvent,
				callId,
				phone: phoneNorm.e164 || rawPhone,
				recordingId,
			},
		};
	}

	public prepareRecordingDownload(recordingRef: string): VpbxRecordingDownloadPlan {
		const trimmed = recordingRef.trim();
		if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
			return {
				url: trimmed,
				headers: {
					"X-MPBX-API-AUTH-TOKEN": this.config.apiToken,
				},
			};
		}

		// Supports both Beeline Portal API v2 routes:
		// - `recordId` -> GET /v2/records/{recordId}/download
		// - `extTrackingId/userId` -> GET /v2/records/{extTrackingId}/{userId}/download
		const rawSegments = trimmed.split("/").map((s) => s.trim());
		if (rawSegments.some((s) => s === "." || s === "..")) {
			throw new RfVpbxGatewayError(
				"beeline",
				"VPBX_INVALID_PHONE",
				"Некорректный идентификатор записи Билайн ОАТС.",
				400,
				false,
			);
		}
		const segments = rawSegments.filter((s) => s.length > 0);
		const encodedPath =
			segments.length === 2 && segments[0] && segments[1]
				? `/v2/records/${encodeURIComponent(segments[0])}/${encodeURIComponent(segments[1])}/download`
				: `/v2/records/${encodeURIComponent(trimmed)}/download`;

		const url = buildBeelinePortalPath(this.getBaseUrl(), encodedPath);
		return {
			url,
			headers: {
				"X-MPBX-API-AUTH-TOKEN": this.config.apiToken,
			},
		};
	}

	public async setupSubscription(params: {
		webhookUrl: string;
		subscriptionType?: "BASIC_CALL" | "ADVANCED_CALL" | undefined;
		expiresSeconds?: number | undefined;
	}): Promise<{ subscriptionId: string }> {
		const url = buildBeelinePortalPath(this.getBaseUrl(), "/subscription");
		const res = await ssrfSafeVpbxFetch(
			"beeline",
			"telephony:vpbx:beeline",
			url,
			{
				method: "PUT",
				headers: {
					"Content-Type": "application/json",
					"X-MPBX-API-AUTH-TOKEN": this.config.apiToken,
				},
				body: JSON.stringify({
					pattern: "",
					expires: params.expiresSeconds ?? 86400,
					subscriptionType: params.subscriptionType ?? "BASIC_CALL",
					url: params.webhookUrl,
				}),
			},
			this.config.transport,
		);
		if (!res.ok) {
			throw new RfVpbxGatewayError(
				"beeline",
				"VPBX_HTTP_ERROR",
				`Билайн ОАТС subscription HTTP ${res.status}: ${res.rawText}`,
				res.status >= 500 || res.status === 429 ? 502 : res.status,
				res.status >= 500 || res.status === 429,
			);
		}
		return {
			subscriptionId:
				readStringProp(res.data, ["subscriptionId", "id"]) ?? "subscribed",
		};
	}

	public async initiateClickToCall(
		input: VpbxClickToCallInput,
	): Promise<VpbxClickToCallResult> {
		const normalized = normalizeRfCisPhoneE164(input.phone);
		const targetPhone = normalized.e164 || input.phone.trim();
		if (!targetPhone) {
			throw new RfVpbxGatewayError(
				"beeline",
				"VPBX_INVALID_PHONE",
				"Некорректный номер телефона для Билайн ОАТС.",
				400,
				false,
			);
		}
		const abonentId =
			input.extension.trim() || this.config.defaultAbonentId || "101";
		const url = `${buildBeelinePortalPath(
			this.getBaseUrl(),
			`/abonents/${encodeURIComponent(abonentId)}/call`,
		)}?phoneNumber=${encodeURIComponent(targetPhone)}`;

		const res = await ssrfSafeVpbxFetch(
			"beeline",
			"telephony:vpbx:beeline",
			url,
			{
				method: "PUT",
				headers: {
					"Content-Type": "application/json",
					"X-MPBX-API-AUTH-TOKEN": this.config.apiToken,
				},
				body: JSON.stringify({
					phoneNumber: targetPhone,
				}),
			},
			this.config.transport,
		);

		if (!res.ok) {
			throw new RfVpbxGatewayError(
				"beeline",
				"VPBX_HTTP_ERROR",
				`Билайн ОАТС HTTP ${res.status}: ${res.rawText || "Ошибка вызова"}`,
				res.status >= 500 || res.status === 429 ? 502 : res.status,
				res.status >= 500 || res.status === 429,
			);
		}

		const providerCallId =
			readStringProp(res.data, ["callId", "id"]) ?? input.callId;

		return {
			dispatched: true,
			providerCode: "beeline",
			providerCallId,
			rawData: res.data,
		};
	}

	public async healthProbe(): Promise<VpbxHealthProbeResult> {
		const startedAt = Date.now();
		try {
			const url = buildBeelinePortalPath(this.getBaseUrl(), "/abonents");
			const res = await ssrfSafeVpbxFetch(
				"beeline",
				"telephony:vpbx:beeline:probe",
				url,
				{
					method: "GET",
					headers: {
						"X-MPBX-API-AUTH-TOKEN": this.config.apiToken,
					},
				},
				this.config.transport,
			);
			const latencyMs = Date.now() - startedAt;
			if (!res.ok) {
				return {
					ok: false,
					providerCode: "beeline",
					latencyMs,
					humanMessageRu: `Билайн ОАТС ответил кодом ${res.status}.`,
					errorCode: `HTTP_${res.status}`,
				};
			}
			return {
				ok: true,
				providerCode: "beeline",
				latencyMs,
				humanMessageRu: "Связь с Билайн ОАТС подтверждена.",
			};
		} catch (err: unknown) {
			return {
				ok: false,
				providerCode: "beeline",
				latencyMs: Date.now() - startedAt,
				humanMessageRu:
					err instanceof Error
						? err.message
						: "Не удалось подключиться к Билайн ОАТС.",
				errorCode:
					err instanceof RfVpbxGatewayError ? err.code : "VPBX_PROBE_FAILED",
			};
		}
	}
}

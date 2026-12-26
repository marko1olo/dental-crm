import { parseStrictFiniteNumber } from "@dental/shared";
import { namedDevelopmentModeActive } from "../../security/bypass.js";
import {
	organizationExistsInTenantCtx,
	resolveTelephonyClinicOrganizationByPhone,
} from "../../security/publicTokenResolver.js";
import {
	type NormalizedPhone,
	UUID_REGEX,
} from "../../services/telephony/telephonySecurity.js";
import type { NormalizedCallAction, TelephonyProvider, TelephonyWebhookPayload } from "./types.js";

export function detectTelephonyProvider(
	data: TelephonyWebhookPayload,
	rawEvent: string = "",
): TelephonyProvider {
	const eventStr = `${rawEvent} ${data.event || ""} ${data.notification_name || ""} ${data.event_type || ""}`.toLowerCase();
	if (data.provider === "beeline" || eventStr.includes("beeline") || eventStr.includes("xsi")) {
		return "beeline";
	}
	if (
		data.provider === "rostelecom" ||
		eventStr.includes("rostelecom") ||
		data.session_id ||
		data.from_pin
	) {
		return "rostelecom";
	}
	if (
		eventStr.includes("exolve") ||
		eventStr.includes("mts") ||
		data.voice_call_id ||
		data.provider === "mts_exolve" ||
		data.exolve
	) {
		return "mts_exolve";
	}
	if (data.vpbx_api_key || data.sign || eventStr.includes("mango")) return "mango";
	if (data.crm_token || (data.client && data.type) || eventStr.includes("megafon")) return "megafon";
	if (data.cmd || data.callid || eventStr.includes("domru")) return "domru";
	if (data.call_session_id || data.from_number || data.notification_name) return "uis";
	if (data.CallerIdNum || data.uniqueid || data.CalledIdNum) return "asterisk";
	if (data.hash || data.user || eventStr.includes("sipuni")) return "sipuni";
	if (
		eventStr.includes("gravitel") ||
		data.gravitel_call_id ||
		data.provider === "gravitel" ||
		data.gravitel
	) {
		return "gravitel";
	}
	if (data.signature || data.caller_id) return "zadarma";
	return "generic";
}

export function parseTelephonyCallEvent(data: TelephonyWebhookPayload): NormalizedCallAction {
	const raw = (
		data.event ||
		data.notification_name ||
		data.event_type ||
		data.cmd ||
		"ringing"
	).toLowerCase();

	if (
		raw.includes("miss") ||
		raw.includes("no-answer") ||
		raw.includes("no_answer") ||
		raw.includes("lost") ||
		raw.includes("busy") ||
		raw.includes("cancel")
	) {
		return "missed";
	}
	if (raw.includes("ring") || raw.includes("start") || raw.includes("dial-in")) {
		return "ringing";
	}
	if (raw.includes("answer") || raw.includes("connect")) {
		return "answered";
	}
	if (raw.includes("end") || raw.includes("hangup") || raw.includes("cdr") || raw.includes("record")) {
		return "ended";
	}
	return "ringing";
}

export async function resolveWebhookOrgId(
	routeOrgId: string | undefined,
	targetPhone: NormalizedPhone,
): Promise<string | null> {
	if (routeOrgId && UUID_REGEX.test(routeOrgId)) {
		return organizationExistsInTenantCtx(routeOrgId);
	}
	if (!targetPhone.isValid) {
		return null;
	}
	return resolveTelephonyClinicOrganizationByPhone(
		targetPhone.e164,
		targetPhone.national10,
	);
}

function parseStrictTimestampInt(raw: unknown): number {
	if (typeof raw === "number") {
		return Number.isFinite(raw) ? raw : Number.NaN;
	}
	if (typeof raw === "string") {
		const trimmed = raw.trim();
		if (/^\d+$/.test(trimmed)) {
			return Number.parseInt(trimmed, 10);
		}
	}
	return Number.NaN;
}

export function checkReplayTimestamp(
	data: TelephonyWebhookPayload,
): { valid: boolean; reason?: string } {
	const event = parseTelephonyCallEvent(data);
	const isEndedOrCdr = event === "ended" || event === "missed";
	const maxDriftSec = isEndedOrCdr ? 3600 : 300;

	let rawTs = data.timestamp || data.call_end;
	if (rawTs == null && data.call_start != null) {
		const startNum = parseStrictTimestampInt(data.call_start);
		const rawDur = data.duration ?? data.billsec ?? data.call_duration;
		const parsedDur = rawDur != null ? parseStrictFiniteNumber(rawDur) : null;
		const durationSec = parsedDur !== null && parsedDur > 0 ? Math.floor(parsedDur) : 0;
		rawTs =
			Number.isFinite(startNum) && startNum > 0
				? startNum > 1e11
					? startNum + durationSec * 1000
					: startNum + durationSec
				: data.call_start;
	}
	if (rawTs == null) {
		if (namedDevelopmentModeActive()) {
			return { valid: true };
		}
		return { valid: false, reason: "Missing timestamp in production webhook payload" };
	}

	const numTs = parseStrictTimestampInt(rawTs);
	if (!Number.isFinite(numTs) || numTs <= 0) {
		if (namedDevelopmentModeActive()) {
			return { valid: true };
		}
		return { valid: false, reason: "Invalid or non-positive timestamp in production webhook payload" };
	}

	const msgTsSec = numTs > 1e11 ? Math.floor(numTs / 1000) : numTs;
	const nowSec = Math.floor(Date.now() / 1000);
	if (Math.abs(nowSec - msgTsSec) > maxDriftSec) {
		return { valid: false, reason: `Timestamp drift window exceeded (>${maxDriftSec}s)` };
	}
	return { valid: true };
}

import type { R4TelephonyProvider } from "@dental/shared";
import { normalizePhoneNumber } from "./telephonySecurity.js";

export type NormalizedCallDirection = "inbound" | "outbound" | "internal";

export interface TelephonyNormalizedEvent {
	readonly provider: R4TelephonyProvider;
	readonly externalCallId: string;
	readonly direction: NormalizedCallDirection;
	readonly phoneE164: string;
	readonly rawPhone: string;
	readonly internalExtension: string | null;
	readonly durationSeconds: number;
	readonly talkDurationSeconds: number | null;
	readonly recordingUrl: string | null;
	readonly nativeTranscript: string | null;
	readonly hangupCause: string | null;
	readonly isAutoResponder: boolean;
	readonly isSpam: boolean;
	readonly startedAt: Date | null;
	readonly endedAt: Date | null;
}

function asPlainObject(value: unknown): Record<string, unknown> {
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		return {};
	}
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(value)) {
		out[k] = v;
	}
	return out;
}

function readFirstString(obj: Record<string, unknown>, keys: readonly string[]): string | null {
	for (const key of keys) {
		const val = obj[key];
		if (typeof val === "string") {
			const trimmed = val.trim();
			if (trimmed.length > 0) return trimmed;
		}
		if (typeof val === "number" && Number.isFinite(val)) {
			return String(val);
		}
	}
	return null;
}

function readFirstNumber(obj: Record<string, unknown>, keys: readonly string[]): number | null {
	for (const key of keys) {
		const val = obj[key];
		if (typeof val === "number" && Number.isFinite(val)) {
			return Math.max(0, Math.trunc(val));
		}
		if (typeof val === "string" && val.trim().length > 0) {
			const parsed = Number(val.trim());
			if (Number.isFinite(parsed)) return Math.max(0, Math.trunc(parsed));
		}
	}
	return null;
}

function readFirstBool(obj: Record<string, unknown>, keys: readonly string[]): boolean {
	for (const key of keys) {
		const val = obj[key];
		if (typeof val === "boolean") return val;
		if (typeof val === "number") return val === 1;
		if (typeof val === "string") {
			const norm = val.trim().toLowerCase();
			if (norm === "true" || norm === "1" || norm === "yes") return true;
		}
	}
	return false;
}

function parseOptionalDate(raw: string | null): Date | null {
	if (!raw) return null;
	const num = Number(raw);
	if (Number.isFinite(num) && /^\d{10,13}$/.test(raw)) {
		const ms = raw.length <= 10 ? num * 1000 : num;
		const d = new Date(ms);
		return Number.isNaN(d.getTime()) ? null : d;
	}
	const d = new Date(raw);
	return Number.isNaN(d.getTime()) ? null : d;
}

function resolveDirection(
	rawDirection: string | null,
	internalExtension: string | null,
	rawPhone: string,
): NormalizedCallDirection {
	const d = (rawDirection ?? "").trim().toLowerCase();
	if (d === "internal" || d === "local" || d === "intercom") return "internal";
	if (
		internalExtension &&
		rawPhone.replace(/\D/g, "").length > 0 &&
		rawPhone.replace(/\D/g, "").length <= 5
	) {
		return "internal";
	}
	if (d.includes("out") || d === "2" || d === "outbound") return "outbound";
	return "inbound";
}

function detectAutoResponderText(raw: string | null): boolean {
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

/**
 * Normalizes inbound call webhooks from Mango, UIS, Novofon, Zadarma, and Asterisk
 * into one canonical payload shape for Pre-STT filtering and Call Intelligence.
 */
export function normalizeTelephonyProviderEvent(
	provider: R4TelephonyProvider,
	rawPayload: unknown,
): TelephonyNormalizedEvent {
	const root = asPlainObject(rawPayload);
	const nestedFrom = asPlainObject(root.from);
	const nestedTo = asPlainObject(root.to);

	const externalCallId =
		readFirstString(root, [
			"call_id",
			"callId",
			"pbx_call_id",
			"call_session_id",
			"entry_id",
			"uniqueid",
			"Linkedid",
			"id",
		]) ?? `${provider}:${Date.now()}`;

	const rawPhoneCandidate =
		readFirstString(root, [
			"caller_id",
			"callerId",
			"contact_phone_number",
			"caller_number",
			"from_number",
			"src",
			"CallerIDNum",
		]) ??
		readFirstString(nestedFrom, ["number", "phone", "extension"]) ??
		readFirstString(nestedTo, ["number", "phone"]) ??
		"";

	const normalizedPhone = normalizePhoneNumber(rawPhoneCandidate);
	const internalExtension =
		readFirstString(root, [
			"internal_number",
			"internalExtension",
			"extension",
			"employee_extension",
		]) ?? readFirstString(nestedTo, ["extension"]);

	const rawDirection = readFirstString(root, ["direction", "call_direction", "event", "type"]);
	const direction = resolveDirection(rawDirection, internalExtension, rawPhoneCandidate);

	const durationSeconds =
		readFirstNumber(root, [
			"duration",
			"durationSeconds",
			"duration_seconds",
			"billsec",
			"total_time_duration",
		]) ?? 0;

	const talkDurationSeconds = readFirstNumber(root, [
		"talk_duration",
		"talkDurationSeconds",
		"talk_time_duration",
		"billsec",
	]);

	const recordingUrl = readFirstString(root, [
		"recording_url",
		"recordingUrl",
		"record_url",
		"record_link",
		"full_record_file_link",
		"recordingfile",
	]);

	const nativeTranscript = readFirstString(root, [
		"full_transcript",
		"fullTranscript",
		"transcript",
		"speech_text",
	]);

	const hangupCause = readFirstString(root, [
		"hangup_cause",
		"disconnect_reason",
		"disposition",
		"cause",
	]);

	const isSpam =
		readFirstBool(root, ["is_spam", "isSpam", "spam_flag"]) ||
		detectAutoResponderText(readFirstString(root, ["spam_label", "category", "tag"]));

	const isAutoResponder =
		readFirstBool(root, ["is_auto_responder", "isAutoResponder", "voicemail"]) ||
		detectAutoResponderText(hangupCause) ||
		detectAutoResponderText(readFirstString(root, ["scenario_name", "ivr_branch"]));

	const startedAt = parseOptionalDate(
		readFirstString(root, ["start_time", "startedAt", "start", "call_start"]),
	);
	const endedAt = parseOptionalDate(
		readFirstString(root, ["end_time", "endedAt", "finish", "call_end"]),
	);

	return {
		provider,
		externalCallId,
		direction,
		phoneE164: normalizedPhone.e164 || normalizedPhone.cleanDigits || rawPhoneCandidate,
		rawPhone: rawPhoneCandidate,
		internalExtension,
		durationSeconds,
		talkDurationSeconds,
		recordingUrl,
		nativeTranscript,
		hangupCause,
		isAutoResponder,
		isSpam,
		startedAt,
		endedAt,
	};
}

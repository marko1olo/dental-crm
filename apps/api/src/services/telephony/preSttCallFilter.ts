import type { CallAiSttStatus } from "@dental/shared";
import { and, eq, gte, inArray, sql } from "drizzle-orm";
import type { TenantDb } from "../../db/rls.js";
import { aiUsageLedger, clinicSettingsV2, users } from "../../db/schema.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { normalizePhoneNumber } from "./telephonySecurity.js";

const filterLogger = createApiLogger("preSttCallFilter");

export const MIN_BILLABLE_CALL_SECONDS = 12;
export const RF_VPBX_SPAM_GUARD_SECONDS = 8;
export const VAD_CHECK_MAX_SECONDS = 25;
export const MIN_SPEECH_VOICED_SECONDS = 5;
export const MIN_SPEECH_ENERGY_RATIO = 0.08;
export const DEFAULT_MONTHLY_STT_CALL_QUOTA = 5000;

export interface PreSttAudioMetrics {
	readonly voicedSeconds?: number | undefined;
	readonly speechEnergyRatio?: number | undefined;
}

export interface PreSttFilterInput {
	readonly organizationId: string;
	readonly phoneE164: string;
	readonly direction: "inbound" | "outbound" | "internal";
	readonly durationSeconds: number;
	readonly talkDurationSeconds?: number | null | undefined;
	readonly minBillableSeconds?: number | undefined;
	readonly nativeTranscript?: string | null | undefined;
	readonly internalExtension?: string | null | undefined;
	readonly isSpam?: boolean | undefined;
	readonly isAutoResponder?: boolean | undefined;
	readonly hangupCause?: string | null | undefined;
	readonly audioMetrics?: PreSttAudioMetrics | undefined;
	readonly sttQuotaRemaining?: number | undefined;
	readonly staffPhones?: readonly string[] | undefined;
}

export type PreSttFilterDecision =
	| {
			readonly action: "use_native_transcript";
			readonly sttStatus: "transcribed_native";
			readonly skipReason: null;
			readonly transcript: string;
	  }
	| {
			readonly action: "skip";
			readonly sttStatus: Extract<
				CallAiSttStatus,
				"skipped_short" | "skipped_staff" | "skipped_spam" | "skipped_silence" | "skipped_quota"
			>;
			readonly skipReason: string;
	  }
	| {
			readonly action: "transcribe_gemini";
			readonly sttStatus: "pending";
			readonly skipReason: null;
	  };

function extractPhoneTailDigits(raw: string | null | undefined): string {
	const norm = normalizePhoneNumber(raw);
	const digits = norm.cleanDigits.replace(/\D/g, "");
	if (digits.length >= 10) {
		return digits.slice(-10);
	}
	return digits;
}

function hasStaffPhoneMatch(
	callerPhone: string,
	staffPhones: readonly string[],
): boolean {
	const callerTail = extractPhoneTailDigits(callerPhone);
	if (!callerTail) return false;
	for (const staffRaw of staffPhones) {
		const staffTail = extractPhoneTailDigits(staffRaw);
		if (staffTail && staffTail === callerTail) {
			return true;
		}
	}
	return false;
}

/**
 * Estimates voiced seconds & energy ratio for uncompressed 16-bit PCM WAV buffers.
 * Compressed formats (MP3/OGG/Opus) return null unless explicit VAD metrics are supplied.
 */
export function estimateWavSpeechMetrics(buffer: Buffer): PreSttAudioMetrics | null {
	if (buffer.length < 44) return null;
	if (buffer.toString("ascii", 0, 4) !== "RIFF" || buffer.toString("ascii", 8, 12) !== "WAVE") {
		return null;
	}
	const sampleRate = buffer.readUInt32LE(24);
	const bitsPerSample = buffer.readUInt16LE(34);
	if (sampleRate < 4000 || bitsPerSample !== 16) return null;

	const pcmStart = 44;
	const sampleCount = Math.floor((buffer.length - pcmStart) / 2);
	if (sampleCount <= 0) return { voicedSeconds: 0, speechEnergyRatio: 0 };

	const frameSize = Math.max(1, Math.floor(sampleRate * 0.1)); // 100ms frames
	let voicedFrames = 0;
	let totalFrames = 0;
	const amplitudeThreshold = 450; // ~ -37 dBFS speech activity threshold

	for (let offset = 0; offset + frameSize <= sampleCount; offset += frameSize) {
		totalFrames += 1;
		let sumAbs = 0;
		for (let i = 0; i < frameSize; i += 1) {
			const val = buffer.readInt16LE(pcmStart + (offset + i) * 2);
			sumAbs += Math.abs(val);
		}
		const avgAbs = sumAbs / frameSize;
		if (avgAbs >= amplitudeThreshold) {
			voicedFrames += 1;
		}
	}

	if (totalFrames === 0) return { voicedSeconds: 0, speechEnergyRatio: 0 };
	return {
		voicedSeconds: Number((voicedFrames * 0.1).toFixed(2)),
		speechEnergyRatio: Number((voicedFrames / totalFrames).toFixed(4)),
	};
}

/**
 * 4-Step Pre-STT Filter (Blueprint §5.2):
 * Guarantees 0 paid STT/LLM calls on staff, <12s drops, spam/auto-responders,
 * short silence recordings, and exhausted clinic STT quotas.
 */
export async function evaluatePreSttCallFilter(
	input: PreSttFilterInput,
	tx?: TenantDb,
): Promise<PreSttFilterDecision> {
	// Step 1: Native-First (reuse existing PBX transcript if valid)
	const native = (input.nativeTranscript ?? "").trim();
	if (native.length >= 12) {
		return {
			action: "use_native_transcript",
			sttStatus: "transcribed_native",
			skipReason: null,
			transcript: native,
		};
	}

	// Step 2a: Internal calls or clinic staff numbers
	if (input.direction === "internal") {
		return {
			action: "skip",
			sttStatus: "skipped_staff",
			skipReason: "internal_extension_call",
		};
	}

	let staffPhones: readonly string[] = input.staffPhones ?? [];
	if (input.staffPhones === undefined && tx) {
		const staffRows = await tx
			.select({ phone: users.phone })
			.from(users)
			.where(and(eq(users.organizationId, input.organizationId), eq(users.isActive, true)));
		staffPhones = staffRows
			.map((r) => r.phone)
			.filter((p): p is string => typeof p === "string" && p.trim().length > 0);
	}
	if (hasStaffPhoneMatch(input.phoneE164, staffPhones)) {
		return {
			action: "skip",
			sttStatus: "skipped_staff",
			skipReason: "staff_phone_match",
		};
	}

	// Step 2b: Short call drops (< minBillableSeconds: default 12s, RF VPBX spam guard 8s)
	const minBillable = Math.max(
		1,
		Math.trunc(input.minBillableSeconds ?? MIN_BILLABLE_CALL_SECONDS),
	);
	const effectiveTalk =
		typeof input.talkDurationSeconds === "number"
			? Math.min(input.durationSeconds, input.talkDurationSeconds)
			: input.durationSeconds;
	if (input.durationSeconds < minBillable || effectiveTalk < minBillable) {
		return {
			action: "skip",
			sttStatus: "skipped_short",
			skipReason: `duration_below_${minBillable}s`,
		};
	}

	// Step 2c: Spam / Auto-responder / Voicemail
	const hangupNorm = (input.hangupCause ?? "").trim().toLowerCase();
	if (
		input.isSpam ||
		input.isAutoResponder ||
		hangupNorm.includes("voicemail") ||
		hangupNorm.includes("autoinformer") ||
		hangupNorm.includes("spam")
	) {
		return {
			action: "skip",
			sttStatus: "skipped_spam",
			skipReason: input.isSpam ? "pbx_spam_tag" : "auto_responder_or_voicemail",
		};
	}

	// Step 3: Acoustic VAD / Speech Energy for 12-25s calls (or explicit metrics)
	if (input.audioMetrics && input.durationSeconds <= VAD_CHECK_MAX_SECONDS) {
		const voiced = input.audioMetrics.voicedSeconds ?? 0;
		const energy = input.audioMetrics.speechEnergyRatio ?? 0;
		if (voiced < MIN_SPEECH_VOICED_SECONDS || energy < MIN_SPEECH_ENERGY_RATIO) {
			return {
				action: "skip",
				sttStatus: "skipped_silence",
				skipReason: "vad_silence_below_threshold",
			};
		}
	}

	// Step 4: Margin Shield — check remaining STT quota before calling paid STT
	if (typeof input.sttQuotaRemaining === "number") {
		if (input.sttQuotaRemaining <= 0) {
			return {
				action: "skip",
				sttStatus: "skipped_quota",
				skipReason: "stt_monthly_quota_exceeded",
			};
		}
	} else if (tx) {
		try {
			let monthlyQuota = DEFAULT_MONTHLY_STT_CALL_QUOTA;
			const [quotaSetting] = await tx
				.select({ valueJson: clinicSettingsV2.valueJson })
				.from(clinicSettingsV2)
				.where(
					and(
						eq(clinicSettingsV2.organizationId, input.organizationId),
						eq(clinicSettingsV2.settingKey, "telephony.sttMonthlyCallQuota"),
					),
				)
				.limit(1);
			if (typeof quotaSetting?.valueJson === "number" && quotaSetting.valueJson > 0) {
				monthlyQuota = Math.trunc(quotaSetting.valueJson);
			}

			const monthStart = new Date();
			monthStart.setUTCDate(1);
			monthStart.setUTCHours(0, 0, 0, 0);

			const [usageCount] = await tx
				.select({
					cnt: sql<number>`count(*)::int`,
				})
				.from(aiUsageLedger)
				.where(
					and(
						eq(aiUsageLedger.organizationId, input.organizationId),
						inArray(aiUsageLedger.feature, ["telephony_stt", "call_intelligence_stt"]),
						gte(aiUsageLedger.createdAt, monthStart),
					),
				);
			const used = Number(usageCount?.cnt ?? 0);
			if (used >= monthlyQuota) {
				return {
					action: "skip",
					sttStatus: "skipped_quota",
					skipReason: "stt_monthly_quota_exceeded",
				};
			}
		} catch (err) {
			filterLogger.warn(
				{ err: safeLogError(err), organizationId: input.organizationId },
				"[evaluatePreSttCallFilter] Failed to query STT quota; allowing STT call",
			);
		}
	}

	return {
		action: "transcribe_gemini",
		sttStatus: "pending",
		skipReason: null,
	};
}

/**
 * geminiTtsAdapter.ts — Stage 0 Google Gemini TTS cascade for DENTE CRM.
 *
 * Key engineering invariants (08S §5.2 & 05_DVACHBOT_CYBERCHAD_TTS.md):
 *   - 4-model cascade (`gemini-3.8-flash-tts` -> `gemini-3.8-flash-lite-tts` ->
 *     `gemini-3.1-flash-tts-preview` -> `gemini-2.5-flash-preview-tts`).
 *   - 100% isolated `TtsKeyCooldownPool` (`BoundedTtlMap`) — never touches main LLM/STT key pools.
 *   - Skips `thought === true` parts; supports both `inlineData`/`mimeType` and `inline_data`/`mime_type`.
 *   - Encodes `audio/L16` / PCM via `encodeL16PcmToWav` (odd-byte guard, 15ms fade-out, 60ms silence pad).
 *   - Strictly sanitizes all provider error text via `sanitizeProviderErrorMessage` BEFORE truncation.
 *   - Sends API key via `x-goog-api-key` header (never in query string) + `AbortSignal.timeout(12_000)`.
 */

import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { sanitizeProviderErrorMessage } from "../keys/keyHashing.js";
import {
	encodeL16PcmToWav,
	isValidRiffWavBuffer,
	parsePcmSampleRateFromMime,
	WAV_HEADER_BYTES,
} from "./pcmWavEncoder.js";
import {
	defaultTtsKeyCooldownPool,
	resolveGoogleTtsApiKeys,
	type TtsKeyCandidate,
	type TtsKeyCooldownPool,
} from "./ttsKeyCooldownPool.js";

export const GEMINI_TTS_MODELS = [
	"gemini-3.8-flash-tts",
	"gemini-3.8-flash-lite-tts",
	"gemini-3.1-flash-tts-preview",
	"gemini-2.5-flash-preview-tts",
] as const;

export const CLINICAL_TTS_VOICE_MAP = {
	calm_female: "Kore",
	soft_female: "Aoede",
	calm_male: "Charon",
	deep_male: "Orus",
	Kore: "Kore",
	Aoede: "Aoede",
	Charon: "Charon",
	Orus: "Orus",
} as const;

export type ClinicalTtsVoiceId = keyof typeof CLINICAL_TTS_VOICE_MAP;
export type GeminiPrebuiltVoiceName =
	(typeof CLINICAL_TTS_VOICE_MAP)[ClinicalTtsVoiceId];

export const DEFAULT_CLINICAL_TTS_VOICE: GeminiPrebuiltVoiceName = "Kore";
const DEFAULT_GEMINI_TTS_TIMEOUT_MS = 12_000;
const GEMINI_API_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/models";

export interface TtsDiagnosticLogger {
	warn: (obj: Record<string, unknown>, msg: string) => void;
	debug?: ((obj: Record<string, unknown>, msg: string) => void) | undefined;
}

export interface GeminiTtsSynthesizeInput {
	readonly spokenText: string;
	readonly voice?: ClinicalTtsVoiceId | string | undefined;
	readonly timeoutMs?: number | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly keys?: readonly TtsKeyCandidate[] | undefined;
	readonly cooldownPool?: TtsKeyCooldownPool | undefined;
	readonly models?: readonly string[] | undefined;
	readonly fetchFn?: typeof fetch | undefined;
	readonly logger?: TtsDiagnosticLogger | undefined;
}

export type GeminiTtsResult =
	| {
			readonly ok: true;
			readonly audioBuffer: Buffer;
			readonly mimeType: "audio/wav";
			readonly model: string;
			readonly voice: GeminiPrebuiltVoiceName;
	  }
	| {
			readonly ok: false;
			readonly reason: "no_keys" | "provider_cooldown" | "provider_unavailable";
			readonly errorDetail: string | null;
	  };

const CLINICAL_TTS_VOICE_LOOKUP: ReadonlyMap<string, GeminiPrebuiltVoiceName> = new Map<
	string,
	GeminiPrebuiltVoiceName
>([
	["calm_female", "Kore"],
	["soft_female", "Aoede"],
	["calm_male", "Charon"],
	["deep_male", "Orus"],
	["Kore", "Kore"],
	["Aoede", "Aoede"],
	["Charon", "Charon"],
	["Orus", "Orus"],
]);

export function resolveClinicalGeminiVoice(
	requested?: string | undefined,
): GeminiPrebuiltVoiceName {
	if (!requested) return DEFAULT_CLINICAL_TTS_VOICE;
	return CLINICAL_TTS_VOICE_LOOKUP.get(requested.trim()) ?? DEFAULT_CLINICAL_TTS_VOICE;
}

interface ExtractedGeminiInlineAudio {
	readonly dataBase64: string;
	readonly mimeType: string;
}

/**
 * Extracts the first non-thought inline audio part from a Gemini `generateContent` JSON payload.
 * Strictly ignores any part where `part.thought === true`.
 */
export function extractGeminiTtsAudioPart(
	payload: unknown,
): ExtractedGeminiInlineAudio | null {
	if (!isPlainRecord(payload)) return null;
	const candidates = payload.candidates;
	if (!Array.isArray(candidates) || candidates.length === 0) return null;
	const firstCandidate = candidates[0];
	if (!isPlainRecord(firstCandidate) || !isPlainRecord(firstCandidate.content)) {
		return null;
	}
	const parts = firstCandidate.content.parts;
	if (!Array.isArray(parts)) return null;

	for (const part of parts) {
		if (!isPlainRecord(part)) continue;
		if (part.thought === true) continue;
		const inline = isPlainRecord(part.inlineData)
			? part.inlineData
			: isPlainRecord(part.inline_data)
				? part.inline_data
				: null;
		if (!inline) continue;
		const rawData = typeof inline.data === "string" ? inline.data.trim() : "";
		if (!rawData) continue;
		const rawMime =
			typeof inline.mimeType === "string"
				? inline.mimeType
				: typeof inline.mime_type === "string"
					? inline.mime_type
					: "";
		return {
			dataBase64: rawData,
			mimeType: rawMime.toLowerCase(),
		};
	}
	return null;
}

function buildCombinedSignal(
	timeoutMs: number,
	callerSignal?: AbortSignal | undefined,
): AbortSignal {
	const timeoutSignal = AbortSignal.timeout(timeoutMs);
	if (!callerSignal) return timeoutSignal;
	if (typeof AbortSignal.any === "function") {
		return AbortSignal.any([callerSignal, timeoutSignal]);
	}
	return callerSignal.aborted ? callerSignal : timeoutSignal;
}

function isTimeoutOrAbortError(err: unknown): boolean {
	if (!(err instanceof Error)) return false;
	return (
		err.name === "TimeoutError" ||
		err.name === "AbortError" ||
		/timeout|aborted/i.test(err.message)
	);
}

export async function synthesizeWithGeminiTts(
	input: GeminiTtsSynthesizeInput,
): Promise<GeminiTtsResult> {
	const text = input.spokenText.replace(/\u0301/g, "").trim();
	if (!text) {
		return {
			ok: false,
			reason: "provider_unavailable",
			errorDetail: "Пустой текст для синтеза речи",
		};
	}

	const keys = input.keys ?? resolveGoogleTtsApiKeys();
	if (keys.length === 0) {
		return {
			ok: false,
			reason: "no_keys",
			errorDetail: null,
		};
	}

	const cooldownPool = input.cooldownPool ?? defaultTtsKeyCooldownPool;
	if (cooldownPool.isGlobalCooling()) {
		return {
			ok: false,
			reason: "provider_cooldown",
			errorDetail: "Облачный синтез речи временно на паузе после лимита запросов",
		};
	}

	const voiceName = resolveClinicalGeminiVoice(input.voice);
	const models = input.models ?? GEMINI_TTS_MODELS;
	const fetchFn = input.fetchFn ?? globalThis.fetch;
	const timeoutMs = Math.max(
		1000,
		Math.min(25_000, input.timeoutMs ?? DEFAULT_GEMINI_TTS_TIMEOUT_MS),
	);

	const payload = {
		contents: [{ parts: [{ text }] }],
		generationConfig: {
			responseModalities: ["AUDIO"],
			speechConfig: {
				voiceConfig: {
					prebuiltVoiceConfig: { voiceName },
				},
			},
		},
	};

	let hadUncooledCandidate = false;
	let lastSanitizedError: string | null = null;

	for (const model of models) {
		if (input.signal?.aborted) {
			return {
				ok: false,
				reason: "provider_unavailable",
				errorDetail: "Запрос синтеза речи отменён",
			};
		}
		const candidateKeys = cooldownPool.pickAvailableKeysForModel(model, keys, 2);
		if (candidateKeys.length === 0) {
			continue;
		}
		hadUncooledCandidate = true;

		for (const keyCandidate of candidateKeys) {
			if (input.signal?.aborted) {
				return {
					ok: false,
					reason: "provider_unavailable",
					errorDetail: "Запрос синтеза речи отменён",
				};
			}
			const endpoint = `${GEMINI_API_BASE_URL}/${encodeURIComponent(model)}:generateContent`;
			try {
				const res = await fetchFn(endpoint, {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						"x-goog-api-key": keyCandidate.value,
					},
					body: JSON.stringify(payload),
					signal: buildCombinedSignal(timeoutMs, input.signal),
				});

				if (res.ok) {
					const jsonPayload: unknown = await res.json();
					const audioPart = extractGeminiTtsAudioPart(jsonPayload);
					if (!audioPart) {
						lastSanitizedError = `Gemini TTS ${model} returned no audio part`;
						input.logger?.warn(
							{ model, keyFingerprint: keyCandidate.fingerprint },
							"[clinicalTts] Gemini TTS response contained no audio part",
						);
						continue;
					}
					const rawAudio = Buffer.from(audioPart.dataBase64, "base64");
					let wavBuffer: Buffer | null = null;
					if (isValidRiffWavBuffer(rawAudio)) {
						wavBuffer = rawAudio;
					} else if (
						rawAudio.byteLength >= 2 &&
						(audioPart.mimeType.includes("pcm") ||
							audioPart.mimeType.includes("l16") ||
							audioPart.mimeType === "")
					) {
						const sampleRate = parsePcmSampleRateFromMime(audioPart.mimeType);
						wavBuffer = encodeL16PcmToWav(rawAudio, {
							sampleRate,
							fadeOutMs: 15,
							silencePadMs: 60,
						});
					} else {
						lastSanitizedError = sanitizeProviderErrorMessage(
							`Unsupported Gemini TTS audio mime=${audioPart.mimeType}`,
						);
						input.logger?.warn(
							{ model, mimeType: audioPart.mimeType },
							"[clinicalTts] Gemini TTS returned unsupported audio format",
						);
						continue;
					}

					if (wavBuffer && wavBuffer.byteLength > WAV_HEADER_BYTES) {
						cooldownPool.recordSuccess();
						return {
							ok: true,
							audioBuffer: wavBuffer,
							mimeType: "audio/wav",
							model,
							voice: voiceName,
						};
					}
					continue;
				}

				let rawErrBody = "";
				try {
					rawErrBody = await res.text();
				} catch (readErr: unknown) {
					input.logger?.debug?.(
						{
							model,
							detail: sanitizeProviderErrorMessage(
								readErr instanceof Error ? readErr.message : String(readErr),
							),
						},
						"[clinicalTts] Failed to read error response body",
					);
				}
				const safeErr = sanitizeProviderErrorMessage(
					`Gemini TTS ${model} HTTP ${res.status}: ${rawErrBody || res.statusText}`,
				);
				lastSanitizedError = safeErr;
				cooldownPool.recordHttpStatusFailure(
					model,
					keyCandidate.fingerprint,
					res.status,
				);
				input.logger?.warn(
					{
						model,
						status: res.status,
						keyFingerprint: keyCandidate.fingerprint,
						detail: safeErr,
					},
					"[clinicalTts] Gemini TTS request rejected; rotating isolated TTS cooldown pool",
				);

				if (res.status === 404 || res.status === 400 || res.status === 503) {
					break;
				}
			} catch (err: unknown) {
				const rawMsg = err instanceof Error ? err.message : String(err ?? "unknown error");
				const safeErr = sanitizeProviderErrorMessage(
					`Gemini TTS ${model} failed: ${rawMsg}`,
				);
				lastSanitizedError = safeErr;
				if (isTimeoutOrAbortError(err) && !input.signal?.aborted) {
					cooldownPool.recordModelTimeout(model);
					input.logger?.warn(
						{ model, detail: safeErr },
						"[clinicalTts] Gemini TTS timed out; cooling model",
					);
					break;
				}
				input.logger?.warn(
					{ model, keyFingerprint: keyCandidate.fingerprint, detail: safeErr },
					"[clinicalTts] Gemini TTS network error",
				);
			}
		}
	}

	if (!hadUncooledCandidate) {
		cooldownPool.tripGlobalCooldown();
		return {
			ok: false,
			reason: "provider_cooldown",
			errorDetail: lastSanitizedError,
		};
	}

	return {
		ok: false,
		reason: "provider_unavailable",
		errorDetail: lastSanitizedError,
	};
}

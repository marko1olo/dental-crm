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

import {
	AiPrivacyBlockedError,
	type AiPrivacyMode,
} from "../../ai/privacy/aiPrivacyFirewall.js";
import {
	resolveActiveGeminiTtsModels,
	SEED_GEMINI_TTS_MODELS,
} from "../../ai/router/manifestCascadeHelper.js";
import {
	executeSealedGatewayRequest,
	splitGatewayUrlAndPath,
} from "../../ai/sealedGatewayTransport.js";
import { isPlainRecord, parseJsonStringSafe } from "../../lib/safeHttpJson.js";
import { sanitizeProviderErrorMessage } from "../keys/keyHashing.js";
import { resolveSpeechGeminiBatchEndpoint } from "../speechGatewayResolver.js";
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

export { resolveActiveGeminiTtsModels };
export const GEMINI_TTS_MODELS: readonly string[] = SEED_GEMINI_TTS_MODELS;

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
	readonly privacyMode?: AiPrivacyMode | undefined;
	readonly isByok?: boolean | undefined;
	readonly allowDirectFallback?: boolean | undefined;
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

function parseTtsErrorCode(
	rawErrBody: string,
	log?: TtsDiagnosticLogger | undefined,
): string | null {
	const parsed = parseJsonStringSafe(rawErrBody, {
		provider: "gemini_tts",
		operation: "parseTtsErrorCode",
	});
	if (!parsed.ok) {
		log?.debug?.(
			{ detail: sanitizeProviderErrorMessage(rawErrBody) },
			"[clinicalTts] Non-JSON error response body from relay",
		);
		return null;
	}
	if (!isPlainRecord(parsed.data)) return null;
	const errObj = isPlainRecord(parsed.data.error) ? parsed.data.error : null;
	return typeof errObj?.code === "string" ? errObj.code : null;
}

async function decodeGeminiTtsSuccessPayload(params: {
	readonly res: Response;
	readonly model: string;
	readonly keyFingerprint: string;
	readonly logger?: TtsDiagnosticLogger | undefined;
}): Promise<
	| { readonly ok: true; readonly wavBuffer: Buffer }
	| { readonly ok: false; readonly errorDetail: string }
> {
	const jsonPayload: unknown = await params.res.json();
	const audioPart = extractGeminiTtsAudioPart(jsonPayload);
	if (!audioPart) {
		params.logger?.warn(
			{ model: params.model, keyFingerprint: params.keyFingerprint },
			"[clinicalTts] Gemini TTS response contained no audio part",
		);
		return {
			ok: false,
			errorDetail: `Gemini TTS ${params.model} returned no audio part`,
		};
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
		const detail = sanitizeProviderErrorMessage(
			`Unsupported Gemini TTS audio mime=${audioPart.mimeType}`,
		);
		params.logger?.warn(
			{ model: params.model, mimeType: audioPart.mimeType },
			"[clinicalTts] Gemini TTS returned unsupported audio format",
		);
		return { ok: false, errorDetail: detail };
	}

	if (wavBuffer && wavBuffer.byteLength > WAV_HEADER_BYTES) {
		return { ok: true, wavBuffer };
	}
	return {
		ok: false,
		errorDetail: `Gemini TTS ${params.model} returned empty audio buffer`,
	};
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

	const voiceName = resolveClinicalGeminiVoice(input.voice);
	const models = input.models ?? resolveActiveGeminiTtsModels();
	const firstModel = models[0];
	if (!firstModel) {
		return {
			ok: false,
			reason: "provider_unavailable",
			errorDetail: "В активном манифесте не настроена модель синтеза речи.",
		};
	}
	let initialRoute: ReturnType<typeof resolveSpeechGeminiBatchEndpoint>;
	try {
		initialRoute = resolveSpeechGeminiBatchEndpoint({
			model: firstModel,
			isByok: input.isByok,
			privacyMode: input.privacyMode,
			allowDirectFallback: input.allowDirectFallback,
		});
	} catch (err: unknown) {
		if (err instanceof AiPrivacyBlockedError) {
			return {
				ok: false,
				reason: "provider_unavailable",
				errorDetail: err.message,
			};
		}
		throw err;
	}

	const cooldownPool = input.cooldownPool ?? defaultTtsKeyCooldownPool;
	if (cooldownPool.isGlobalCooling()) {
		return {
			ok: false,
			reason: "provider_cooldown",
			errorDetail: "Облачный синтез речи временно на паузе после лимита запросов",
		};
	}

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
	const serializedPayload = JSON.stringify(payload);

	let hadUncooledCandidate = false;
	let lastSanitizedError: string | null = null;

	// Default production path: Sealed VPS AI Gateway (NO local GEMINI_API_KEY required, ZERO client key forwarded).
	if (initialRoute.usesSealedGateway) {
		for (const model of models) {
			if (input.signal?.aborted) {
				return {
					ok: false,
					reason: "provider_unavailable",
					errorDetail: "Запрос синтеза речи отменён",
				};
			}
			if (cooldownPool.isModelCooling(model)) {
				continue;
			}
			hadUncooledCandidate = true;

			let modelRoute: ReturnType<typeof resolveSpeechGeminiBatchEndpoint>;
			try {
				modelRoute = resolveSpeechGeminiBatchEndpoint({
					model,
					isByok: input.isByok,
					privacyMode: input.privacyMode,
					allowDirectFallback: input.allowDirectFallback,
				});
			} catch (err: unknown) {
				if (err instanceof AiPrivacyBlockedError) {
					return {
						ok: false,
						reason: "provider_unavailable",
						errorDetail: err.message,
					};
				}
				throw err;
			}

			try {
				const { gatewayBaseUrl, path } = splitGatewayUrlAndPath(modelRoute.url);
				const sealedRes = await executeSealedGatewayRequest({
					gatewayBaseUrl,
					path,
					method: "POST",
					body: serializedPayload,
					contentType: "application/json",
					privacyMode: input.privacyMode,
					fetchFn,
					signal: buildCombinedSignal(timeoutMs, input.signal),
				});
				const res = sealedRes.response;

				if (res.ok) {
					const decoded = await decodeGeminiTtsSuccessPayload({
						res,
						model,
						keyFingerprint: "sealed-relay",
						logger: input.logger,
					});
					if (decoded.ok) {
						cooldownPool.recordSuccess();
						return {
							ok: true,
							audioBuffer: decoded.wavBuffer,
							mimeType: "audio/wav",
							model,
							voice: voiceName,
						};
					}
					lastSanitizedError = decoded.errorDetail;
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
						"[clinicalTts] Failed to read relay error response body",
					);
				}
				const safeErr = sanitizeProviderErrorMessage(
					`Gemini TTS ${model} HTTP ${res.status}: ${rawErrBody || res.statusText}`,
				);
				lastSanitizedError = safeErr;
				const errCode = parseTtsErrorCode(rawErrBody, input.logger);

				input.logger?.warn(
					{
						model,
						status: res.status,
						keyFingerprint: "sealed-relay",
						detail: safeErr,
					},
					"[clinicalTts] Gemini TTS relay request rejected",
				);

				if (res.status === 403 && errCode === "RF_ONLY_POLICY_VIOLATION") {
					return {
						ok: false,
						reason: "provider_unavailable",
						errorDetail: safeErr,
					};
				}
				if (res.status === 403 && errCode === "MODEL_NOT_ALLOWED") {
					cooldownPool.recordHttpStatusFailure(model, "sealed-relay", 404);
					continue;
				}
				if (res.status === 401 || res.status === 402 || res.status === 403 || res.status === 429) {
					if (res.status === 429) {
						cooldownPool.tripGlobalCooldown();
						return {
							ok: false,
							reason: "provider_cooldown",
							errorDetail: safeErr,
						};
					}
					return {
						ok: false,
						reason: "provider_unavailable",
						errorDetail: safeErr,
					};
				}
				cooldownPool.recordHttpStatusFailure(model, "sealed-relay", res.status);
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
						"[clinicalTts] Gemini TTS relay timed out; cooling model",
					);
					continue;
				}
				input.logger?.warn(
					{ model, keyFingerprint: "sealed-relay", detail: safeErr },
					"[clinicalTts] Gemini TTS relay network error",
				);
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

	// Direct provider path (ONLY when isByok=true or DENTE_AI_ALLOW_DIRECT_FALLBACK=1)
	const keys = input.keys ?? resolveGoogleTtsApiKeys();
	if (keys.length === 0) {
		return {
			ok: false,
			reason: "no_keys",
			errorDetail: null,
		};
	}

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

		let modelRoute: ReturnType<typeof resolveSpeechGeminiBatchEndpoint>;
		try {
			modelRoute = resolveSpeechGeminiBatchEndpoint({
				model,
				isByok: input.isByok,
				privacyMode: input.privacyMode,
				allowDirectFallback: input.allowDirectFallback,
			});
		} catch (err: unknown) {
			if (err instanceof AiPrivacyBlockedError) {
				return {
					ok: false,
					reason: "provider_unavailable",
					errorDetail: err.message,
				};
			}
			throw err;
		}

		for (const keyCandidate of candidateKeys) {
			if (input.signal?.aborted) {
				return {
					ok: false,
					reason: "provider_unavailable",
					errorDetail: "Запрос синтеза речи отменён",
				};
			}
			try {
				const res = await fetchFn(modelRoute.url, {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						"x-goog-api-key": keyCandidate.value,
					},
					body: serializedPayload,
					signal: buildCombinedSignal(timeoutMs, input.signal),
				});

				if (res.ok) {
					const decoded = await decodeGeminiTtsSuccessPayload({
						res,
						model,
						keyFingerprint: keyCandidate.fingerprint,
						logger: input.logger,
					});
					if (decoded.ok) {
						cooldownPool.recordSuccess();
						return {
							ok: true,
							audioBuffer: decoded.wavBuffer,
							mimeType: "audio/wav",
							model,
							voice: voiceName,
						};
					}
					lastSanitizedError = decoded.errorDetail;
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

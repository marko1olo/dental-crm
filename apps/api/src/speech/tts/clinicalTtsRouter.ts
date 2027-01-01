/**
 * clinicalTtsRouter.ts — Clinical TTS orchestration cascade with 152-FZ `rf_only` gate,
 * Zero-PHI `BoundedTtlMap` cache (<= 64 entries / <= 8 MB), and `AsyncMutex` serialization
 * for optional local offline synthesis (Piper/espeak-ng thread-safety).
 */

import { createHash } from "node:crypto";
import type { AiPrivacyMode } from "../../ai/privacy/aiPrivacyFirewall.js";
import { BoundedTtlMap } from "../../lib/boundedTtlMap.js";
import { sanitizeProviderErrorMessage } from "../keys/keyHashing.js";
import {
	buildSpokenSummaryRu,
	hasLikelyPhiForTtsCache,
	isSpeakableTtsText,
} from "./clinicalTtsTextNormalizer.js";
import {
	resolveClinicalGeminiVoice,
	synthesizeWithGeminiTts,
	type ClinicalTtsVoiceId,
	type GeminiPrebuiltVoiceName,
	type TtsDiagnosticLogger,
} from "./geminiTtsAdapter.js";
import {
	defaultTtsKeyCooldownPool,
	type TtsKeyCandidate,
	type TtsKeyCooldownPool,
} from "./ttsKeyCooldownPool.js";

export const TTS_CACHE_MAX_ENTRIES = 64;
export const TTS_CACHE_MAX_BYTES = 8 * 1024 * 1024;
export const TTS_CACHE_TTL_MS = 30 * 60_000;
export const TTS_CACHE_MAX_TEXT_CHARS = 160;
export const DEFAULT_LOCAL_TTS_MUTEX_TIMEOUT_MS = 10_000;

export class LocalTtsBusyError extends Error {
	constructor(timeoutMs: number) {
		super(`Local offline TTS mutex busy for >${timeoutMs}ms`);
		this.name = "LocalTtsBusyError";
	}
}

/**
 * Bounded async mutex for serializing non-thread-safe local TTS engines (e.g. Piper / espeak-ng).
 */
export class AsyncMutex {
	private locked = false;
	private readonly waiters: Array<{
		resolve: (release: () => void) => void;
		reject: (err: Error) => void;
		timer: ReturnType<typeof setTimeout> | null;
	}> = [];

	acquire(timeoutMs = DEFAULT_LOCAL_TTS_MUTEX_TIMEOUT_MS): Promise<() => void> {
		if (!this.locked) {
			this.locked = true;
			return Promise.resolve(this.createReleaser());
		}

		return new Promise<() => void>((resolve, reject) => {
			const entry: {
				resolve: (release: () => void) => void;
				reject: (err: Error) => void;
				timer: ReturnType<typeof setTimeout> | null;
			} = {
				resolve,
				reject,
				timer: null,
			};

			if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
				entry.timer = setTimeout(() => {
					const idx = this.waiters.indexOf(entry);
					if (idx !== -1) {
						this.waiters.splice(idx, 1);
						reject(new LocalTtsBusyError(timeoutMs));
					}
				}, timeoutMs);
				if (typeof entry.timer.unref === "function") {
					entry.timer.unref();
				}
			}

			this.waiters.push(entry);
		});
	}

	async runExclusive<T>(
		fn: () => Promise<T>,
		timeoutMs = DEFAULT_LOCAL_TTS_MUTEX_TIMEOUT_MS,
	): Promise<T> {
		const release = await this.acquire(timeoutMs);
		try {
			return await fn();
		} finally {
			release();
		}
	}

	private createReleaser(): () => void {
		let released = false;
		return () => {
			if (released) return;
			released = true;
			const next = this.waiters.shift();
			if (!next) {
				this.locked = false;
				return;
			}
			if (next.timer) {
				clearTimeout(next.timer);
				next.timer = null;
			}
			next.resolve(this.createReleaser());
		};
	}
}

export type LocalOfflineTtsSynthesizer = (input: {
	readonly spokenText: string;
	readonly voice: GeminiPrebuiltVoiceName;
	readonly lang: string;
	readonly speed: number;
	readonly signal?: AbortSignal | undefined;
}) => Promise<Buffer | null>;

export interface ClinicalTtsRequestInput {
	readonly text: string;
	readonly organizationId?: string | undefined;
	readonly voice?: ClinicalTtsVoiceId | string | undefined;
	readonly lang?: string | undefined;
	readonly clinicLocale?: string | undefined;
	readonly speed?: number | undefined;
	readonly maxChars?: number | undefined;
	readonly privacyMode: AiPrivacyMode;
	readonly signal?: AbortSignal | undefined;
}

export interface ClinicalTtsRouterDeps {
	readonly keys?: readonly TtsKeyCandidate[] | undefined;
	readonly cooldownPool?: TtsKeyCooldownPool | undefined;
	readonly cache?: BoundedTtlMap<string, Buffer> | undefined;
	readonly localMutex?: AsyncMutex | undefined;
	readonly localSynthesizer?: LocalOfflineTtsSynthesizer | undefined;
	readonly fetchFn?: typeof fetch | undefined;
	readonly timeoutMs?: number | undefined;
	readonly logger?: TtsDiagnosticLogger | undefined;
	readonly isByok?: boolean | undefined;
	readonly allowDirectFallback?: boolean | undefined;
}

export type ClinicalTtsSynthesisResult =
	| {
			readonly kind: "audio";
			readonly audioBuffer: Buffer;
			readonly mimeType: "audio/wav";
			readonly spokenText: string;
			readonly provider: "gemini_tts" | "local_piper";
			readonly model: string;
			readonly voice: GeminiPrebuiltVoiceName;
			readonly cached: boolean;
	  }
	| {
			readonly kind: "client_synthesis";
			readonly spokenText: string;
			readonly provider: "browser_speech_synthesis";
			readonly reason:
				| "empty_text"
				| "privacy_disabled"
				| "rf_only_mode"
				| "no_keys"
				| "provider_cooldown"
				| "provider_unavailable";
			readonly cached: false;
	  };

export function createZeroPhiTtsCache(): BoundedTtlMap<string, Buffer> {
	return new BoundedTtlMap<string, Buffer>({
		maxEntries: TTS_CACHE_MAX_ENTRIES,
		maxBytes: TTS_CACHE_MAX_BYTES,
		ttlMs: TTS_CACHE_TTL_MS,
		sizeOf: (buf) => buf.byteLength,
		touchOnGet: true,
	});
}

const sharedZeroPhiTtsCache = createZeroPhiTtsCache();
const sharedLocalTtsMutex = new AsyncMutex();

export function isTtsCacheEligible(rawText: string, spokenText: string): boolean {
	if (!spokenText || spokenText.length > TTS_CACHE_MAX_TEXT_CHARS) {
		return false;
	}
	if (hasLikelyPhiForTtsCache(rawText) || hasLikelyPhiForTtsCache(spokenText)) {
		return false;
	}
	return true;
}

function buildTtsCacheKey(params: {
	readonly voice: string;
	readonly lang: string;
	readonly speed: number;
	readonly spokenText: string;
}): string {
	return createHash("sha256")
		.update(`${params.voice}|${params.lang}|${params.speed.toFixed(2)}|${params.spokenText}`)
		.digest("hex");
}

/**
 * Resolves the strictest applicable privacy mode between server clinic policy and optional client request.
 * A client request may NEVER weaken a clinic's `rf_only` or `disabled` policy.
 */
export function resolveStrictestTtsPrivacyMode(
	serverPolicyMode: AiPrivacyMode,
	requestedMode?: AiPrivacyMode | undefined,
): AiPrivacyMode {
	if (serverPolicyMode === "disabled" || requestedMode === "disabled") {
		return "disabled";
	}
	if (serverPolicyMode === "rf_only" || requestedMode === "rf_only") {
		return "rf_only";
	}
	return "anonymized_cloud";
}

export async function synthesizeClinicalSpeech(
	input: ClinicalTtsRequestInput,
	deps: ClinicalTtsRouterDeps = {},
): Promise<ClinicalTtsSynthesisResult> {
	const maxChars = input.maxChars ?? 260;
	const spokenText = buildSpokenSummaryRu(input.text, maxChars);
	if (!isSpeakableTtsText(spokenText)) {
		return {
			kind: "client_synthesis",
			spokenText: "",
			provider: "browser_speech_synthesis",
			reason: "empty_text",
			cached: false,
		};
	}

	const voice = resolveClinicalGeminiVoice(input.voice);
	const lang =
		(input.lang ?? input.clinicLocale ?? "").trim() ||
		Intl.DateTimeFormat().resolvedOptions().locale;
	const speed =
		typeof input.speed === "number" && Number.isFinite(input.speed)
			? Math.max(0.7, Math.min(1.5, input.speed))
			: 1.0;

	if (input.privacyMode === "disabled") {
		return {
			kind: "client_synthesis",
			spokenText,
			provider: "browser_speech_synthesis",
			reason: "privacy_disabled",
			cached: false,
		};
	}

	// Do NOT emit a phantom `local_piper` claim when no local synthesizer is actually wired.
	// When cloud relay cannot synthesize audio (or clinic runs rf_only/disabled), return an
	// honest structured client_synthesis fallback so client uses native speechSynthesis only as last resort.
	const cache = deps.cache ?? sharedZeroPhiTtsCache;
	// 152-FZ Hard Gate: in `rf_only`, foreign Gemini TTS cache entries and API calls MUST NEVER be used.
	// Return cached audio only for anonymized_cloud mode unless an explicit RF/local synthesizer is injected.
	const cacheEligible =
		input.privacyMode !== "rf_only" && isTtsCacheEligible(input.text, spokenText);
	const cacheKey = cacheEligible
		? buildTtsCacheKey({ voice, lang, speed, spokenText })
		: null;

	// Zero-PHI cache lookup (only short generic phrases without PII/PHI)
	if (cacheKey) {
		const hit = cache.get(cacheKey);
		if (hit && hit.byteLength > 44) {
			return {
				kind: "audio",
				audioBuffer: hit,
				mimeType: "audio/wav",
				spokenText,
				provider: "gemini_tts",
				model: "cache",
				voice,
				cached: true,
			};
		}
	}

	// Optional injected synthesizer (kept purely for DI / future RF server TTS adapter;
	// never advertised or promised in rf_only responses when absent)
	const localSynth = deps.localSynthesizer;
	if (localSynth && input.privacyMode === "rf_only") {
		const mutex = deps.localMutex ?? sharedLocalTtsMutex;
		try {
			const localAudio = await mutex.runExclusive(
				() =>
					localSynth({
						spokenText,
						voice,
						lang,
						speed,
						signal: input.signal,
					}),
				DEFAULT_LOCAL_TTS_MUTEX_TIMEOUT_MS,
			);
			if (localAudio && localAudio.byteLength > 44) {
				if (cacheKey) {
					cache.set(cacheKey, localAudio);
				}
				return {
					kind: "audio",
					audioBuffer: localAudio,
					mimeType: "audio/wav",
					spokenText,
					provider: "local_piper",
					model: "piper_local",
					voice,
					cached: false,
				};
			}
		} catch (err: unknown) {
			const safeErr = sanitizeProviderErrorMessage(
				err instanceof Error ? err.message : String(err ?? "local_tts_error"),
			);
			deps.logger?.warn(
				{ detail: safeErr },
				"[clinicalTtsRouter] Local offline TTS failed in rf_only mode; falling back to browser synthesis",
			);
		}
	}

	// 152-FZ Hard Gate: in `rf_only`, foreign Gemini TTS MUST NEVER be invoked
	if (input.privacyMode === "rf_only") {
		return {
			kind: "client_synthesis",
			spokenText,
			provider: "browser_speech_synthesis",
			reason: "rf_only_mode",
			cached: false,
		};
	}

	// Stage 0 (Cloud Primary): Google Gemini TTS with isolated cooldown pool
	const geminiRes = await synthesizeWithGeminiTts({
		spokenText,
		...(input.organizationId !== undefined ? { organizationId: input.organizationId } : {}),
		voice,
		signal: input.signal,
		keys: deps.keys,
		cooldownPool: deps.cooldownPool ?? defaultTtsKeyCooldownPool,
		fetchFn: deps.fetchFn,
		timeoutMs: deps.timeoutMs,
		logger: deps.logger,
		privacyMode: input.privacyMode,
		isByok: deps.isByok,
		allowDirectFallback: deps.allowDirectFallback,
	});

	if (geminiRes.ok) {
		if (cacheKey) {
			cache.set(cacheKey, geminiRes.audioBuffer);
		}
		return {
			kind: "audio",
			audioBuffer: geminiRes.audioBuffer,
			mimeType: "audio/wav",
			spokenText,
			provider: "gemini_tts",
			model: geminiRes.model,
			voice: geminiRes.voice,
			cached: false,
		};
	}

	// Optional local offline fallback if configured and cloud failed
	if (localSynth) {
		const mutex = deps.localMutex ?? sharedLocalTtsMutex;
		try {
			const localAudio = await mutex.runExclusive(
				() =>
					localSynth({
						spokenText,
						voice,
						lang,
						speed,
						signal: input.signal,
					}),
				DEFAULT_LOCAL_TTS_MUTEX_TIMEOUT_MS,
			);
			if (localAudio && localAudio.byteLength > 44) {
				if (cacheKey) {
					cache.set(cacheKey, localAudio);
				}
				return {
					kind: "audio",
					audioBuffer: localAudio,
					mimeType: "audio/wav",
					spokenText,
					provider: "local_piper",
					model: "piper_local",
					voice,
					cached: false,
				};
			}
		} catch (err: unknown) {
			const safeErr = sanitizeProviderErrorMessage(
				err instanceof Error ? err.message : String(err ?? "local_tts_error"),
			);
			deps.logger?.warn(
				{ detail: safeErr },
				"[clinicalTtsRouter] Local offline TTS fallback failed",
			);
		}
	}

	if (geminiRes.errorDetail) {
		deps.logger?.warn(
			{ reason: geminiRes.reason, detail: geminiRes.errorDetail },
			"[clinicalTtsRouter] Returning honest browser speechSynthesis fallback",
		);
	}

	return {
		kind: "client_synthesis",
		spokenText,
		provider: "browser_speech_synthesis",
		reason: geminiRes.reason,
		cached: false,
	};
}

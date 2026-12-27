/**
 * assistantTtsPlayer.ts — Lightweight chunked chairside TTS player (<= 4 MB RAM).
 *
 * Key guarantees (08S §5.4 & Mandate 8t/8wx):
 *   - Splits replies into up to 3 short spoken chunks (`<= 140` chars each), prefetchConcurrency = 1.
 *   - Immediately revokes `URL.createObjectURL` and drops `AudioBuffer` references in `finally`.
 *   - Coordinates `ambientAudioDuckingBus` (`"assistant_tts"`, factor `0.15`) with guaranteed `try/finally` release.
 *   - Coordinates `TtsPlaybackGate` (Mic-Lock + `250 ms` tail-guard on natural end; instant `< 30 ms` unlock on Barge-In `stopAll()`).
 *   - Falls back cleanly to `window.speechSynthesis` (Russian voice) when server returns `client_synthesis` or offline.
 */

import { hasClinicalAuthToken } from "../../lib/denteRequestHeaders";
import { clientLogger } from "../logging/clientLogger";
import { beginDucking } from "../audio/ambientAudioDuckingBus";
import { getSharedAudioContext } from "../audio/sharedAudioContext";
import {
	MAX_ASSISTANT_TTS_AUDIO_BYTES,
	requestAssistantTts,
	type AssistantTtsPrivacyMode,
	type AssistantTtsResponse,
	type AssistantTtsVoice,
} from "./assistantTtsApi";
import {
	isAssistantSpeaking,
	isTtsMicLocked,
	TtsPlaybackGate,
	TtsPlaybackGateController,
	ttsPlaybackGate,
} from "./ttsPlaybackGate";

export {
	isAssistantSpeaking,
	isTtsMicLocked,
	TtsPlaybackGate,
	TtsPlaybackGateController,
	ttsPlaybackGate,
};

export const ASSISTANT_TTS_DUCK_FACTOR = 0.15;
export const ASSISTANT_TTS_MAX_CHUNKS = 3;
export const ASSISTANT_TTS_CHUNK_MAX_CHARS = 140;

export interface AssistantTtsPlayerSnapshot {
	readonly isSpeaking: boolean;
	readonly isLoading: boolean;
	readonly activeMessageId: string | null;
	readonly error: string | null;
	readonly blockedByAutoplay: boolean;
	readonly lastBlockedMessage: { readonly id: string; readonly text: string } | null;
}

export interface AssistantTtsSpeakOptions {
	readonly voice?: AssistantTtsVoice | undefined;
	readonly lang?: "ru" | "ru-RU" | "en" | "en-US" | undefined;
	readonly speed?: number | undefined;
	readonly privacyMode?: AssistantTtsPrivacyMode | undefined;
	readonly maxChunks?: number | undefined;
}

export interface AssistantTtsAudioElementLike {
	src: string;
	preload: string;
	play(): Promise<void>;
	pause(): void;
	addEventListener(event: "ended" | "error", listener: () => void): void;
	removeEventListener(event: "ended" | "error", listener: () => void): void;
}

export interface AssistantTtsAudioContextLike {
	readonly state: string;
	resume(): Promise<void>;
}

export interface AssistantTtsPlayerPlatformAdapter {
	readonly requestTts?: typeof requestAssistantTts | undefined;
	readonly hasAuthToken?: (() => boolean) | undefined;
	readonly beginDuck?: typeof beginDucking | undefined;
	readonly gate?: TtsPlaybackGateController | undefined;
	readonly getAudioContext?: (() => AssistantTtsAudioContextLike | null) | undefined;
	readonly createAudioElement?: (() => AssistantTtsAudioElementLike) | undefined;
	readonly createObjectUrl?: ((blob: Blob) => string) | undefined;
	readonly revokeObjectUrl?: ((url: string) => void) | undefined;
	readonly speakWithBrowser?: ((text: string, lang: string, signal: AbortSignal) => Promise<void>) | undefined;
	readonly cancelBrowserSpeech?: (() => void) | undefined;
}

const PROTECTED_ABBREV_RE = /(?:^|[\s(])(?:т\.д|т\.е|т\.п|см|др|пр|ул|г|руб)\.$/i;

/**
 * Cleans markdown/UUID noise on the client side before chunking (for offline/browser fallback parity).
 */
export function sanitizeClientTtsPreviewText(raw: string): string {
	return raw
		.replace(/```[\s\S]*?```/g, " ")
		.replace(/`([^`]{1,80})`/g, "$1")
		.replace(/https?:\/\/\S+/gi, " ")
		.replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, " ")
		.replace(/[*_~>#|]/g, " ")
		.replace(/₽/g, " рублей")
		.replace(/№\s*(\d+)/g, "номер $1")
		.replace(/\s+/g, " ")
		.trim();
}

/**
 * Splits a clinical reply into at most `maxChunks` short sentence chunks (`<= maxChunkChars` each)
 * so chunk #1 starts playing quickly while only chunk #2 is prefetched (`prefetchConcurrency = 1`).
 */
export function splitTextIntoTtsChunks(
	rawText: string,
	maxChunkChars = ASSISTANT_TTS_CHUNK_MAX_CHARS,
	maxChunks = ASSISTANT_TTS_MAX_CHUNKS,
): string[] {
	const cleaned = sanitizeClientTtsPreviewText(rawText);
	if (!cleaned) return [];

	const tokens = cleaned.split(/\s+/).filter(Boolean);
	const sentences: string[] = [];
	let cur = "";
	for (const token of tokens) {
		cur = cur ? `${cur} ${token}` : token;
		if (/[.!?]$/.test(token) && !PROTECTED_ABBREV_RE.test(cur)) {
			sentences.push(cur.trim());
			cur = "";
		}
	}
	if (cur.trim()) sentences.push(cur.trim());

	const chunks: string[] = [];
	let currentChunk = "";
	for (const sentence of sentences) {
		if (chunks.length >= maxChunks) break;
		if (!currentChunk) {
			if (sentence.length <= maxChunkChars) {
				currentChunk = sentence;
			} else {
				const sliceLimit = Math.max(24, maxChunkChars - 1);
				let cut = sentence.slice(0, sliceLimit);
				const ws = cut.lastIndexOf(" ");
				if (ws >= Math.floor(sliceLimit * 0.45)) {
					cut = cut.slice(0, ws);
				}
				chunks.push(cut.replace(/[,;:\-—–\s]+$/, "").trim());
			}
		} else if (currentChunk.length + 1 + sentence.length <= maxChunkChars) {
			currentChunk = `${currentChunk} ${sentence}`;
		} else {
			chunks.push(currentChunk);
			if (chunks.length >= maxChunks) {
				currentChunk = "";
				break;
			}
			currentChunk =
				sentence.length <= maxChunkChars
					? sentence
					: sentence.slice(0, maxChunkChars).trim();
		}
	}
	if (currentChunk && chunks.length < maxChunks) {
		chunks.push(currentChunk);
	}
	return chunks.filter((c) => c.length >= 2);
}

function estimateSpokenDurationMs(text: string): number {
	const charCount = Math.max(12, text.length);
	return Math.min(30_000, Math.max(2500, Math.round(charCount * 75)));
}

function defaultCreateAudioElement(): AssistantTtsAudioElementLike {
	if (typeof Audio === "undefined") {
		throw new Error("Audio playback element is unavailable in this environment");
	}
	const audio = new Audio();
	audio.preload = "auto";
	return audio;
}

function defaultCreateObjectUrl(blob: Blob): string {
	if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
		throw new Error("URL.createObjectURL is unavailable");
	}
	return URL.createObjectURL(blob);
}

function defaultRevokeObjectUrl(url: string): void {
	if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
		URL.revokeObjectURL(url);
	}
}

function defaultCancelBrowserSpeech(): void {
	if (typeof window !== "undefined" && "speechSynthesis" in window && window.speechSynthesis) {
		try {
			window.speechSynthesis.cancel();
		} catch (err: unknown) {
			clientLogger.debug("[assistantTtsPlayer] speechSynthesis.cancel skipped:", err);
		}
	}
}

function defaultSpeakWithBrowser(
	text: string,
	lang: string,
	signal: AbortSignal,
): Promise<void> {
	return new Promise<void>((resolve, reject) => {
		if (signal.aborted) {
			resolve();
			return;
		}
		if (
			typeof window === "undefined" ||
			!("speechSynthesis" in window) ||
			!window.speechSynthesis ||
			typeof SpeechSynthesisUtterance === "undefined"
		) {
			reject(new Error("Озвучка на этом устройстве недоступна"));
			return;
		}

		const synth = window.speechSynthesis;
		const utterance = new SpeechSynthesisUtterance(text);
		utterance.lang = lang || "ru-RU";
		utterance.rate = 1.0;

		try {
			const voices = synth.getVoices();
			const targetPrefix = (lang || "ru").toLowerCase().slice(0, 2);
			const matchedVoice = voices.find((v) =>
				v.lang.toLowerCase().startsWith(targetPrefix),
			);
			if (matchedVoice) {
				utterance.voice = matchedVoice;
			}
		} catch (voiceErr: unknown) {
			clientLogger.debug("[assistantTtsPlayer] Failed listing browser speech voices:", voiceErr);
		}

		let settled = false;
		const finish = (err?: Error) => {
			if (settled) return;
			settled = true;
			signal.removeEventListener("abort", onAbort);
			if (err) reject(err);
			else resolve();
		};

		const onAbort = () => {
			try {
				synth.cancel();
			} catch (cancelErr: unknown) {
				clientLogger.debug("[assistantTtsPlayer] Browser speech cancel on abort failed:", cancelErr);
			}
			finish();
		};

		utterance.onend = () => finish();
		utterance.onerror = (ev) => {
			const code = typeof ev.error === "string" ? ev.error : "";
			if (code === "canceled" || code === "interrupted" || signal.aborted) {
				finish();
				return;
			}
			finish(new Error("Не удалось воспроизвести голос устройства"));
		};

		signal.addEventListener("abort", onAbort, { once: true });
		try {
			synth.cancel();
			synth.speak(utterance);
		} catch (speakErr: unknown) {
			finish(
				speakErr instanceof Error
					? speakErr
					: new Error("Не удалось запустить озвучку устройства"),
			);
		}
	});
}

function isNotAllowedPlaybackError(err: unknown): boolean {
	if (err instanceof Error) {
		return (
			err.name === "NotAllowedError" ||
			err.message.toLowerCase().includes("notallowederror")
		);
	}
	return false;
}

export class AssistantTtsPlayer {
	private readonly adapter: AssistantTtsPlayerPlatformAdapter;
	private readonly listeners = new Set<() => void>();
	private snapshot: AssistantTtsPlayerSnapshot = {
		isSpeaking: false,
		isLoading: false,
		activeMessageId: null,
		error: null,
		blockedByAutoplay: false,
		lastBlockedMessage: null,
	};
	private sessionSeq = 0;
	private activeAbortController: AbortController | null = null;
	private activeAudioElement: AssistantTtsAudioElementLike | null = null;
	private activeObjectUrl: string | null = null;
	private releaseActiveDuck: (() => void) | null = null;
	private releaseActiveGate: ((immediate?: boolean) => void) | null = null;

	constructor(adapter: AssistantTtsPlayerPlatformAdapter = {}) {
		this.adapter = adapter;
	}

	/**
	 * Unlocks shared Web Audio `AudioContext` strictly inside a user gesture handler
	 * (click on speak/auto-speak toggle or mic button) so browser autoplay policies do not block TTS.
	 */
	unlockAudioOnUserGesture(): void {
		const ctx = (this.adapter.getAudioContext ?? getSharedAudioContext)();
		if (!ctx || ctx.state !== "suspended") return;
		void ctx.resume().catch((err: unknown) => {
			clientLogger.warn("[assistantTtsPlayer] AudioContext.resume on gesture failed:", err);
		});
	}

	private updateSnapshot(patch: Partial<AssistantTtsPlayerSnapshot>): void {
		const next: AssistantTtsPlayerSnapshot = {
			isSpeaking: patch.isSpeaking ?? this.snapshot.isSpeaking,
			isLoading: patch.isLoading ?? this.snapshot.isLoading,
			activeMessageId:
				patch.activeMessageId !== undefined
					? patch.activeMessageId
					: this.snapshot.activeMessageId,
			error: patch.error !== undefined ? patch.error : this.snapshot.error,
			blockedByAutoplay:
				patch.blockedByAutoplay !== undefined
					? patch.blockedByAutoplay
					: this.snapshot.blockedByAutoplay,
			lastBlockedMessage:
				patch.lastBlockedMessage !== undefined
					? patch.lastBlockedMessage
					: this.snapshot.lastBlockedMessage,
		};
		if (
			next.isSpeaking === this.snapshot.isSpeaking &&
			next.isLoading === this.snapshot.isLoading &&
			next.activeMessageId === this.snapshot.activeMessageId &&
			next.error === this.snapshot.error &&
			next.blockedByAutoplay === this.snapshot.blockedByAutoplay &&
			next.lastBlockedMessage === this.snapshot.lastBlockedMessage
		) {
			return;
		}
		this.snapshot = next;
		for (const listener of this.listeners) {
			try {
				listener();
			} catch (err: unknown) {
				clientLogger.warn("[assistantTtsPlayer] Subscriber threw error:", err);
			}
		}
	}

	getSnapshot = (): AssistantTtsPlayerSnapshot => this.snapshot;

	subscribe = (listener: () => void): (() => void) => {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	};

	private cleanupActiveAudioElement(): void {
		if (this.activeAudioElement) {
			try {
				this.activeAudioElement.pause();
				this.activeAudioElement.src = "";
			} catch (err: unknown) {
				clientLogger.debug("[assistantTtsPlayer] Audio element cleanup skipped:", err);
			}
			this.activeAudioElement = null;
		}
		if (this.activeObjectUrl) {
			const revoke = this.adapter.revokeObjectUrl ?? defaultRevokeObjectUrl;
			try {
				revoke(this.activeObjectUrl);
			} catch (err: unknown) {
				clientLogger.debug("[assistantTtsPlayer] revokeObjectUrl skipped:", err);
			}
			this.activeObjectUrl = null;
		}
	}

	/**
	 * Immediately stops playback (Barge-In, < 30 ms), cancels pending fetches,
	 * revokes ObjectURLs, releases ambient music ducking, and unlocks Mic-Lock immediately.
	 */
	stopAll(): void {
		this.sessionSeq += 1;
		if (this.activeAbortController) {
			this.activeAbortController.abort();
			this.activeAbortController = null;
		}
		this.cleanupActiveAudioElement();
		(this.adapter.cancelBrowserSpeech ?? defaultCancelBrowserSpeech)();

		if (this.releaseActiveDuck) {
			const releaseDuck = this.releaseActiveDuck;
			this.releaseActiveDuck = null;
			releaseDuck();
		}
		if (this.releaseActiveGate) {
			const releaseGate = this.releaseActiveGate;
			this.releaseActiveGate = null;
			releaseGate(true);
		}
		this.updateSnapshot({
			isSpeaking: false,
			isLoading: false,
			activeMessageId: null,
		});
	}

	private async fetchChunkFromServerOrFallback(
		chunkText: string,
		options: AssistantTtsSpeakOptions,
		signal: AbortSignal,
	): Promise<AssistantTtsResponse> {
		const hasAuth = (this.adapter.hasAuthToken ?? hasClinicalAuthToken)();
		if (!hasAuth) {
			return {
				mode: "client_synthesis",
				spokenText: chunkText,
				reason: "unauthenticated_local",
				provider: "browser_speech_synthesis",
			};
		}
		const reqParams = {
			text: chunkText,
			voice: options.voice,
			lang: options.lang ?? ("ru-RU" as const),
			speed: options.speed,
			privacyMode: options.privacyMode,
			signal,
		};
		try {
			return this.adapter.requestTts
				? await this.adapter.requestTts(reqParams)
				: await requestAssistantTts(reqParams);
		} catch (err: unknown) {
			if (signal.aborted) {
				return {
					mode: "client_synthesis",
					spokenText: "",
					reason: "aborted",
					provider: "browser_speech_synthesis",
				};
			}
			clientLogger.warn(
				"[assistantTtsPlayer] Server TTS unavailable, falling back to browser synthesis:",
				err,
			);
			return {
				mode: "client_synthesis",
				spokenText: chunkText,
				reason: "network_fallback",
				provider: "browser_speech_synthesis",
			};
		}
	}

	private async playWavBuffer(
		audioBuffer: ArrayBuffer,
		mimeType: string,
		signal: AbortSignal,
	): Promise<void> {
		if (signal.aborted) return;
		if (audioBuffer.byteLength > MAX_ASSISTANT_TTS_AUDIO_BYTES) {
			throw new Error("Аудиофрагмент превышает допустимый лимит памяти");
		}
		const createEl = this.adapter.createAudioElement ?? defaultCreateAudioElement;
		const createUrl = this.adapter.createObjectUrl ?? defaultCreateObjectUrl;
		const revokeUrl = this.adapter.revokeObjectUrl ?? defaultRevokeObjectUrl;

		const blob = new Blob([audioBuffer], { type: mimeType || "audio/wav" });
		const objUrl = createUrl(blob);
		const audio = createEl();
		this.activeAudioElement = audio;
		this.activeObjectUrl = objUrl;

		try {
			await new Promise<void>((resolve, reject) => {
				if (signal.aborted) {
					resolve();
					return;
				}
				let settled = false;
				const cleanup = () => {
					audio.removeEventListener("ended", onEnded);
					audio.removeEventListener("error", onError);
					signal.removeEventListener("abort", onAbort);
				};
				const finish = (err?: Error) => {
					if (settled) return;
					settled = true;
					cleanup();
					if (err) reject(err);
					else resolve();
				};
				const onEnded = () => finish();
				const onError = () =>
					finish(new Error("Не удалось воспроизвести аудиофайл озвучки"));
				const onAbort = () => {
					try {
						audio.pause();
					} catch (pauseErr: unknown) {
						clientLogger.debug("[assistantTtsPlayer] Audio pause on abort skipped:", pauseErr);
					}
					finish();
				};

				audio.addEventListener("ended", onEnded);
				audio.addEventListener("error", onError);
				signal.addEventListener("abort", onAbort, { once: true });

				audio.src = objUrl;
				void audio.play().catch((playErr: unknown) => {
					finish(
						playErr instanceof Error
							? playErr
							: new Error("Не удалось запустить воспроизведение"),
					);
				});
			});
		} finally {
			if (this.activeAudioElement === audio) {
				this.activeAudioElement = null;
			}
			try {
				audio.pause();
				audio.src = "";
			} catch (err: unknown) {
				clientLogger.debug("[assistantTtsPlayer] Audio reset in finally skipped:", err);
			}
			if (this.activeObjectUrl === objUrl) {
				this.activeObjectUrl = null;
			}
			try {
				revokeUrl(objUrl);
			} catch (err: unknown) {
				clientLogger.debug("[assistantTtsPlayer] ObjectURL revoke in finally skipped:", err);
			}
		}
	}

	async speakMessage(
		messageId: string,
		rawText: string,
		options: AssistantTtsSpeakOptions = {},
	): Promise<void> {
		this.stopAll();
		const chunks = splitTextIntoTtsChunks(
			rawText,
			ASSISTANT_TTS_CHUNK_MAX_CHARS,
			options.maxChunks ?? ASSISTANT_TTS_MAX_CHUNKS,
		);
		if (chunks.length === 0) return;

		const mySeq = ++this.sessionSeq;
		const controller = new AbortController();
		this.activeAbortController = controller;

		const gate = this.adapter.gate ?? ttsPlaybackGate;
		const duckFn = this.adapter.beginDuck ?? beginDucking;
		const speakBrowser = this.adapter.speakWithBrowser ?? defaultSpeakWithBrowser;

		const totalDurationMs = estimateSpokenDurationMs(chunks.join(" "));
		const releaseGate = gate.engage();
		this.releaseActiveGate = releaseGate;
		let releaseDuck: (() => void) | null = null;

		let completedNaturally = false;
		try {
			releaseDuck = duckFn(
				"assistant_tts",
				ASSISTANT_TTS_DUCK_FACTOR,
				Math.min(35_000, totalDurationMs + 1500),
			);
			this.releaseActiveDuck = releaseDuck;

			this.updateSnapshot({
				isSpeaking: true,
				isLoading: true,
				activeMessageId: messageId,
				error: null,
				blockedByAutoplay: false,
				lastBlockedMessage: null,
			});

			// Prefetch concurrency strictly 1: fetch chunk #0 now; while playing chunk #i, prefetch only chunk #(i+1)
			let nextChunkPromise: Promise<AssistantTtsResponse> | null =
				this.fetchChunkFromServerOrFallback(chunks[0] ?? "", options, controller.signal);

			for (let i = 0; i < chunks.length; i += 1) {
				if (controller.signal.aborted || mySeq !== this.sessionSeq) {
					break;
				}
				const currentResult = await nextChunkPromise;
				if (controller.signal.aborted || mySeq !== this.sessionSeq) {
					break;
				}
				const nextChunkText = chunks[i + 1];
				nextChunkPromise = nextChunkText
					? this.fetchChunkFromServerOrFallback(nextChunkText, options, controller.signal)
					: null;

				this.updateSnapshot({ isLoading: false });

				if (currentResult && currentResult.mode === "audio") {
					try {
						await this.playWavBuffer(
							currentResult.audioBuffer,
							currentResult.mimeType,
							controller.signal,
						);
					} catch (playErr: unknown) {
						if (controller.signal.aborted || mySeq !== this.sessionSeq) break;
						if (isNotAllowedPlaybackError(playErr)) {
							const msg = "Браузер заблокировал звук — нажмите «Включить звук»";
							this.updateSnapshot({
								error: msg,
								blockedByAutoplay: true,
								lastBlockedMessage: { id: messageId, text: rawText },
							});
							clientLogger.warn("[assistantTtsPlayer] Audio autoplay blocked:", playErr);
							break;
						}
						clientLogger.warn(
							"[assistantTtsPlayer] WAV playback failed, trying browser synthesis:",
							playErr,
						);
						const fallbackChunk = chunks[i] ?? "";
						if (fallbackChunk) {
							await speakBrowser(fallbackChunk, options.lang ?? "ru-RU", controller.signal);
						}
					}
				} else if (currentResult && currentResult.spokenText.trim()) {
					await speakBrowser(
						currentResult.spokenText,
						options.lang ?? "ru-RU",
						controller.signal,
					);
				}
			}

			if (!controller.signal.aborted && mySeq === this.sessionSeq) {
				completedNaturally = true;
			}
		} catch (err: unknown) {
			if (!controller.signal.aborted && mySeq === this.sessionSeq) {
				const msg =
					err instanceof Error && err.message.trim()
						? err.message
						: "Не удалось озвучить ответ ассистента";
				clientLogger.warn("[assistantTtsPlayer] Speech playback error:", err);
				this.updateSnapshot({ error: msg });
			}
		} finally {
			if (releaseDuck) {
				if (this.releaseActiveDuck === releaseDuck) {
					this.releaseActiveDuck = null;
				}
				releaseDuck();
			}

			if (this.releaseActiveGate === releaseGate) {
				this.releaseActiveGate = null;
			}
			// Natural completion engages 250 ms tail-guard; interrupted/aborted releases immediately
			releaseGate(!completedNaturally);

			if (this.activeAbortController === controller) {
				this.activeAbortController = null;
			}
			if (mySeq === this.sessionSeq) {
				this.updateSnapshot({
					isSpeaking: false,
					isLoading: false,
					activeMessageId: null,
				});
			}
		}
	}

	async toggleMessageSpeech(
		messageId: string,
		rawText: string,
		options: AssistantTtsSpeakOptions = {},
	): Promise<void> {
		if (this.snapshot.isSpeaking && this.snapshot.activeMessageId === messageId) {
			this.stopAll();
			return;
		}
		await this.speakMessage(messageId, rawText, options);
	}
}

export const assistantTtsPlayer = new AssistantTtsPlayer();

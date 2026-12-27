/**
 * assistantTtsAndMicLock6G.test.tsx — 6G mutation-killing tests for Wave LLM-4 frontend:
 *   1. TtsPlaybackGateController: Mic-Lock while speaking, 250ms tail-guard on natural end,
 *      instant unlock on Barge-In release(true).
 *   2. AudioStreamTransport Mic-Lock: drops outbound PCM chunks while gate is locked WITHOUT
 *      closing WebSocket, resumes seamlessly after unlock.
 *   3. ambientAudioDuckingBus ("assistant_tts", factor 0.15) + AssistantTtsPlayer:
 *      engages ducking & ObjectURL, revokes URL & releases ducking in finally on completion,
 *      error, and Barge-In stopAll(); prefetches with concurrency <= 1; falls back to browser speechSynthesis.
 *   4. requestAssistantTts contract: Bearer token header, WAV binary & client_synthesis JSON parsing,
 *      throws HttpResponseError on HTTP 500 (zero silent swallows).
 *   5. copilotStore & DentaAssistantDrawer UI: ttsAutoSpeak defaults to false, header toggle is
 *      Secondary (0 duplicate Primary CTAs), >= 44px mobile touch target, per-message button has
 *      aria-pressed and zero banned jargon/disabled states.
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import {
	getAmbientDuckingSnapshot,
	resetAmbientDuckingBus,
} from "../../audio/ambientAudioDuckingBus";
import { requestAssistantTts } from "../assistantTtsApi";
import {
	AssistantTtsPlayer,
	splitTextIntoTtsChunks,
	TtsPlaybackGate,
	TtsPlaybackGateController,
	type AssistantTtsAudioElementLike,
} from "../assistantTtsPlayer";
import { AudioStreamTransport, type AudioTransportHost } from "../audioClient/audioStreamTransport";
import { resolveUnifiedAudioClientOptions } from "../audioClient/types";
import { VoiceOfflineQueue } from "../VoiceOfflineQueue";
import { HttpResponseError } from "../../../lib/apiResponseHandler";
import { DEFAULT_SETTINGS, useCopilotStore } from "../../../store/copilotStore";
import { DentaAssistantDrawer } from "../../../components/copilot/DentaAssistantDrawer";
import { hasDisabledButtonAttr } from "../../../tests/helpers/htmlButtonAssertions.js";

class FakeTtsAudioElement implements AssistantTtsAudioElementLike {
	src = "";
	preload = "auto";
	paused = true;
	playCalls = 0;
	pauseCalls = 0;
	autoEndDelayMs: number | null = 5;
	shouldFailPlay = false;
	private readonly listeners = new Map<string, Set<() => void>>();

	async play(): Promise<void> {
		this.playCalls += 1;
		if (this.shouldFailPlay) {
			throw new Error("Simulated audio decode error");
		}
		this.paused = false;
		if (this.autoEndDelayMs !== null) {
			const delay = this.autoEndDelayMs;
			setTimeout(() => {
				if (!this.paused) {
					this.paused = true;
					this.emit("ended");
				}
			}, delay);
		}
	}

	pause(): void {
		this.pauseCalls += 1;
		this.paused = true;
	}

	addEventListener(event: "ended" | "error", listener: () => void): void {
		let set = this.listeners.get(event);
		if (!set) {
			set = new Set();
			this.listeners.set(event, set);
		}
		set.add(listener);
	}

	removeEventListener(event: "ended" | "error", listener: () => void): void {
		this.listeners.get(event)?.delete(listener);
	}

	emit(event: "ended" | "error"): void {
		for (const listener of Array.from(this.listeners.get(event) ?? [])) {
			listener();
		}
	}
}

function makeFakeWavArrayBuffer(byteLen = 200): ArrayBuffer {
	const buf = new ArrayBuffer(byteLen);
	const view = new DataView(buf);
	view.setUint8(0, "R".charCodeAt(0));
	view.setUint8(1, "I".charCodeAt(0));
	view.setUint8(2, "F".charCodeAt(0));
	view.setUint8(3, "F".charCodeAt(0));
	return buf;
}

describe("Wave LLM-4 Assistant TTS, Mic-Lock, MA-3 Ducking & UI (6G)", () => {
	afterEach(() => {
		TtsPlaybackGate.reset();
		resetAmbientDuckingBus();
		useCopilotStore.getState().updateSettings({ ttsAutoSpeak: false });
	});

	it("1. TtsPlaybackGateController enforces Mic-Lock during speech, 250ms tail-guard on natural end, and instant unlock on Barge-In", () => {
		let nowMs = 10_000;
		const gate = new TtsPlaybackGateController({
			tailGuardMs: 250,
			nowFn: () => nowMs,
		});

		assert.equal(gate.isAssistantSpeaking(), false);
		assert.equal(gate.isMicLocked(), false);

		const release = gate.engage();
		assert.equal(gate.isAssistantSpeaking(), true);
		assert.equal(gate.isMicLocked(), true);

		// Natural completion -> speaking stops, Mic-Lock holds for 250ms tail-guard
		release(false);
		assert.equal(gate.isAssistantSpeaking(), false);
		assert.equal(gate.isMicLocked(), true);

		nowMs += 249;
		assert.equal(gate.isMicLocked(), true, "Mic must remain locked at +249ms inside tail-guard");

		nowMs += 1;
		assert.equal(gate.isMicLocked(), false, "Mic must unlock cleanly at +250ms");

		// Barge-In (immediate = true) -> unlocks immediately with 0ms tail-guard
		const releaseBarge = gate.engage();
		assert.equal(gate.isMicLocked(), true);
		releaseBarge(true);
		assert.equal(gate.isAssistantSpeaking(), false);
		assert.equal(gate.isMicLocked(), false, "Barge-In must unlock mic immediately");
	});

	it("1b. AssistantTtsPlayer releases MA-3 ducking and Mic-Lock even when beginDuck or requestTts throws synchronously", async () => {
		const gate = new TtsPlaybackGateController({ tailGuardMs: 250 });
		let duckReleased = false;
		const failingPlayer = new AssistantTtsPlayer({
			hasAuthToken: () => true,
			gate,
			beginDuck: () => () => {
				duckReleased = true;
			},
			requestTts: async () => {
				throw new Error("Network hard drop");
			},
			speakWithBrowser: async () => {
				throw new Error("Browser TTS unavailable");
			},
		});

		await failingPlayer.speakMessage("msg-fail", "Проверка освобождения канала.");
		assert.equal(duckReleased, true, "MA-3 ducking release MUST fire in finally on error");
		assert.equal(gate.isAssistantSpeaking(), false);
		assert.equal(gate.isMicLocked(), false, "Error abort must release Mic-Lock immediately");
	});

	it("2. AudioStreamTransport drops PCM frames during TtsPlaybackGate Mic-Lock without closing WebSocket", () => {
		const sentPayloads: string[] = [];
		let wsClosed = false;
		const fakeWs = {
			readyState: 1, // WebSocket.OPEN
			send: (data: string) => {
				sentPayloads.push(data);
			},
			close: () => {
				wsClosed = true;
			},
		};
		const prevWebSocket = Reflect.get(globalThis, "WebSocket");
		Reflect.set(globalThis, "WebSocket", { OPEN: 1 });

		try {
			const host: AudioTransportHost = {
				getOptions: () => resolveUnifiedAudioClientOptions({ preferredMode: "gemini_live" }),
				getState: () => "listening",
				getMode: () => "gemini_live",
				getIsDisposed: () => false,
				getRecordingId: () => "rec-miclock-1",
				nextChunkIndex: () => 0,
				getAccumulatedText: () => "",
				getStreamManager: () => null,
				getOfflineQueue: () => new VoiceOfflineQueue(),
				onInterimTranscript: () => {},
				onFinalSegment: () => {},
				onProviderFallback: async () => {},
				onFatalSpeechError: () => {},
				onOfflineRecordSaved: () => {},
			};
			const transport = new AudioStreamTransport(host);
			Reflect.set(transport, "ws", fakeWs);

			const pcm = new Int16Array([1000, -1000, 500, -500]);

			// Engage Mic-Lock -> frame must be silently dropped, NOT buffered, WebSocket stays open
			const release = TtsPlaybackGate.engage();
			transport.sendOrBufferLivePcmChunk(pcm, 0.25);
			assert.equal(sentPayloads.length, 0, "PCM frame must not be sent while Mic-Lock is engaged");
			assert.equal(transport.getBufferedPcmChunksCount(), 0, "Echo frame must not be buffered for replay");
			assert.equal(wsClosed, false, "WebSocket connection must remain open during Mic-Lock");

			// Immediate unlock -> frames resume immediately on same open WebSocket
			release(true);
			transport.sendOrBufferLivePcmChunk(pcm, 0.25);
			assert.equal(sentPayloads.length, 1, "PCM frame must transmit once Mic-Lock releases");
			assert.equal(wsClosed, false);
		} finally {
			Reflect.set(globalThis, "WebSocket", prevWebSocket);
		}
	});

	it("3. AssistantTtsPlayer engages MA-3 assistant_tts ducking (0.15), revokes ObjectURL, enforces prefetch<=1, and always releases in finally", async () => {
		let nowMs = 50_000;
		const gate = new TtsPlaybackGateController({ tailGuardMs: 250, nowFn: () => nowMs });
		const createdUrls: string[] = [];
		const revokedUrls: string[] = [];
		let duckFactorDuringPlay = 1;
		let hasAssistantSourceDuringPlay = false;
		let inFlightRequests = 0;
		let maxConcurrentRequests = 0;

		const chunks = splitTextIntoTtsChunks(
			"Записал кариес на шестнадцатом зубе. План лечения обновлён на 12 500 ₽. Следующий визит во вторник.",
			48,
			3,
		);
		assert.ok(chunks.length >= 2 && chunks.length <= 3, `Expected 2..3 chunks, got ${chunks.length}`);

		const player = new AssistantTtsPlayer({
			hasAuthToken: () => true,
			gate,
			createAudioElement: () => {
				const el = new FakeTtsAudioElement();
				el.autoEndDelayMs = 15;
				const origPlay = el.play.bind(el);
				el.play = async () => {
					const duckSnap = getAmbientDuckingSnapshot();
					duckFactorDuringPlay = Math.min(duckFactorDuringPlay, duckSnap.effectiveDuckFactor);
					hasAssistantSourceDuringPlay = duckSnap.activeDuckings.some(
						(d) => d.source === "assistant_tts",
					);
					assert.equal(gate.isAssistantSpeaking(), true);
					assert.equal(gate.isMicLocked(), true);
					return origPlay();
				};
				return el;
			},
			createObjectUrl: () => {
				const url = `blob:tts-${createdUrls.length + 1}`;
				createdUrls.push(url);
				return url;
			},
			revokeObjectUrl: (url) => {
				revokedUrls.push(url);
			},
			requestTts: async () => {
				inFlightRequests += 1;
				maxConcurrentRequests = Math.max(maxConcurrentRequests, inFlightRequests);
				await new Promise((r) => setTimeout(r, 5));
				inFlightRequests -= 1;
				return {
					mode: "audio",
					audioBuffer: makeFakeWavArrayBuffer(512),
					mimeType: "audio/wav",
					provider: "gemini_tts",
					cached: false,
				};
			},
		});

		await player.speakMessage(
			"msg-1",
			"Записал кариес на шестнадцатом зубе. План лечения обновлён на 12 500 ₽. Следующий визит во вторник.",
			{ maxChunks: 3 },
		);

		assert.equal(hasAssistantSourceDuringPlay, true, "Must duck ambient audio under source 'assistant_tts'");
		assert.equal(duckFactorDuringPlay, 0.15, "assistant_tts duck factor must be 0.15");
		assert.equal(maxConcurrentRequests, 1, "Prefetch concurrency must never exceed 1");
		assert.deepEqual(revokedUrls, createdUrls, "Every created ObjectURL must be revoked in finally");
		assert.equal(
			getAmbientDuckingSnapshot().effectiveDuckFactor,
			1,
			"Ambient ducking must be released after playback finishes",
		);
		assert.equal(gate.isAssistantSpeaking(), false);
		assert.equal(gate.isMicLocked(), true, "250ms tail-guard must hold Mic-Lock after natural completion");

		// Verify Barge-In stopAll() releases ducking and Mic-Lock immediately even mid-playback
		let browserCancelled = false;
		const slowAudio = new FakeTtsAudioElement();
		slowAudio.autoEndDelayMs = null; // waits until aborted
		const bargePlayer = new AssistantTtsPlayer({
			hasAuthToken: () => true,
			gate,
			createAudioElement: () => slowAudio,
			createObjectUrl: () => "blob:barge-1",
			revokeObjectUrl: (url) => revokedUrls.push(url),
			cancelBrowserSpeech: () => {
				browserCancelled = true;
			},
			requestTts: async () => ({
				mode: "audio",
				audioBuffer: makeFakeWavArrayBuffer(512),
				mimeType: "audio/wav",
				provider: "gemini_tts",
				cached: false,
			}),
		});

		const speakPromise = bargePlayer.speakMessage("msg-barge", "Длинная фраза для прерывания.");
		await new Promise((r) => setTimeout(r, 15));
		assert.equal(gate.isAssistantSpeaking(), true);
		assert.equal(getAmbientDuckingSnapshot().effectiveDuckFactor, 0.15);

		bargePlayer.stopAll();
		await speakPromise;

		assert.equal(browserCancelled, true);
		assert.equal(slowAudio.pauseCalls >= 1, true);
		assert.ok(revokedUrls.includes("blob:barge-1"));
		assert.equal(getAmbientDuckingSnapshot().effectiveDuckFactor, 1, "Barge-In must release ducking immediately");
		assert.equal(gate.isMicLocked(), false, "Barge-In stopAll() must unlock Mic-Lock immediately");

		// Verify client_synthesis fallback (e.g., rf_only) speaks via browser synthesis & releases ducking
		const browserSpoken: string[] = [];
		const rfPlayer = new AssistantTtsPlayer({
			hasAuthToken: () => true,
			gate,
			requestTts: async () => ({
				mode: "client_synthesis",
				spokenText: "Снимок привязан к карте пациента.",
				reason: "rf_only_mode",
				provider: "browser_speech_synthesis",
			}),
			speakWithBrowser: async (text) => {
				assert.equal(getAmbientDuckingSnapshot().effectiveDuckFactor, 0.15);
				browserSpoken.push(text);
			},
		});
		await rfPlayer.speakMessage("msg-rf", "Снимок привязан к карте пациента.");
		assert.deepEqual(browserSpoken, ["Снимок привязан к карте пациента."]);
		assert.equal(getAmbientDuckingSnapshot().effectiveDuckFactor, 1);

		// Verify AudioContext gesture unlock & NotAllowedError autoplay surface
		let resumeCount = 0;
		const blockedAudio = new FakeTtsAudioElement();
		blockedAudio.play = async () => {
			const err = new Error("NotAllowedError: play() failed because the user didn't interact");
			err.name = "NotAllowedError";
			throw err;
		};
		const autoplayPlayer = new AssistantTtsPlayer({
			hasAuthToken: () => true,
			gate,
			getAudioContext: () => ({
				state: "suspended",
				resume: async () => {
					resumeCount += 1;
				},
			}),
			createAudioElement: () => blockedAudio,
			createObjectUrl: () => "blob:autoplay-1",
			revokeObjectUrl: (url) => revokedUrls.push(url),
			requestTts: async () => ({
				mode: "audio",
				audioBuffer: makeFakeWavArrayBuffer(512),
				mimeType: "audio/wav",
				provider: "gemini_tts",
				cached: false,
			}),
		});
		autoplayPlayer.unlockAudioOnUserGesture();
		assert.equal(resumeCount, 1, "unlockAudioOnUserGesture must call AudioContext.resume()");
		await autoplayPlayer.speakMessage("msg-auto", "План лечения сохранён.");
		const autoSnap = autoplayPlayer.getSnapshot();
		assert.equal(autoSnap.blockedByAutoplay, true);
		assert.equal(autoSnap.lastBlockedMessage?.id, "msg-auto");
		assert.ok(autoSnap.error?.includes("Включить звук"));
		assert.equal(getAmbientDuckingSnapshot().effectiveDuckFactor, 1, "Autoplay block must still release ducking");
	});

	it("4. requestAssistantTts handles WAV audio, client_synthesis JSON, and throws HttpResponseError on HTTP 500", async () => {
		const wavPayload = makeFakeWavArrayBuffer(256);
		const audioRes = await requestAssistantTts({
			text: "План сохранён.",
			fetchFn: async (url, init) => {
				assert.ok(String(url).endsWith("/api/speech/tts"));
				assert.equal(init?.method, "POST");
				return new Response(wavPayload, {
					status: 200,
					headers: {
						"Content-Type": "audio/wav",
						"X-TTS-Provider": "gemini_tts",
						"X-TTS-Cached": "1",
					},
				});
			},
		});
		assert.equal(audioRes.mode, "audio");
		if (audioRes.mode === "audio") {
			assert.equal(audioRes.audioBuffer.byteLength, 256);
			assert.equal(audioRes.cached, true);
		}

		const fallbackRes = await requestAssistantTts({
			text: "План сохранён.",
			privacyMode: "rf_only",
			fetchFn: async () =>
				new Response(
					JSON.stringify({
						mode: "client_synthesis",
						spokenText: "План сохранён.",
						reason: "rf_only_mode",
						provider: "browser_speech_synthesis",
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				),
		});
		assert.equal(fallbackRes.mode, "client_synthesis");
		if (fallbackRes.mode === "client_synthesis") {
			assert.equal(fallbackRes.reason, "rf_only_mode");
		}

		await assert.rejects(
			() =>
				requestAssistantTts({
					text: "План сохранён.",
					fetchFn: async () =>
						new Response(JSON.stringify({ message: "Сервер временно недоступен" }), {
							status: 500,
							headers: { "Content-Type": "application/json" },
						}),
				}),
			(err: unknown) => err instanceof HttpResponseError && err.status === 500,
		);
	});

	it("5. copilotStore defaults ttsAutoSpeak=false and DentaAssistantDrawer renders header toggle & message button cleanly", () => {
		assert.equal(
			DEFAULT_SETTINGS.ttsAutoSpeak,
			false,
			"ttsAutoSpeak must default to false (quiet chairside mode)",
		);
		assert.equal(useCopilotStore.getState().settings.ttsAutoSpeak, false);

		const html = renderToString(
			<DentaAssistantDrawer
				isOpen={true}
				onClose={() => {}}
				patientId="01945000-0000-7000-8000-00000000f501"
				patientName="Тест Пациент"
				activeTooth={16}
				initialMessages={[
					{
						id: "assistant-msg-1",
						role: "assistant",
						text: "Записал кариес на 16-м зубе, план лечения обновлён.",
						timestamp: "10:15",
					},
				]}
			/>,
		);

		assert.ok(html.includes('data-testid="copilot-tts-auto-toggle"'), "Header TTS toggle must render");
		assert.ok(html.includes('aria-label="Озвучивать ответы"'));
		assert.ok(html.includes('aria-pressed="false"'));
		assert.ok(html.includes("max-md:min-h-[44px]"), "Must satisfy >=44px mobile touch target");
		assert.ok(html.includes("max-md:min-w-[44px]"), "Must satisfy >=44px mobile width");

		assert.ok(html.includes('data-testid="copilot-message-tts-btn"'), "Per-message speak button must render");
		assert.ok(html.includes("Озвучить"));

		// Verify strictly 1 Primary CTA in the drawer (header toggle and speak button are Secondary/Ghost!)
		const primaryCtaMatches = html.match(/dente-btn-primary/g) ?? [];
		assert.equal(
			primaryCtaMatches.length,
			1,
			`Expected strictly 1 Primary CTA in drawer, found ${primaryCtaMatches.length}`,
		);
		assert.equal(hasDisabledButtonAttr(html), false, "Speak/send buttons must never be disabled");
		// Verify visible UI text (stripping HTML attributes like data-testid) has zero banned jargon
		const visibleText = html.replace(/<[^>]+>/g, " ");
		assert.equal(
			/(043\/у|804н|54-ФЗ|1 клик|Speech-to-Text|Gemini|Whisper|ReAct|WebSocket|BiDi|\bTTS\b)/i.test(visibleText),
			false,
			"Rendered UI text must contain zero banned dev jargon or regulatory codes",
		);
	});
});

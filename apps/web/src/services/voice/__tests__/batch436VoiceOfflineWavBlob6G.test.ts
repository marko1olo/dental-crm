/**
 * batch436VoiceOfflineWavBlob6G.test.ts — Honest 6G Regression Suite for Batch436 (Web Voice):
 * 1. Reproduces prod outage: audioStreamTransport enqueues wavBlob (audioBase64: undefined) on Whisper failure;
 *    when network recovers, VoiceOfflineQueue encodes wavBlob into real RIFF/WAVE base64, posts it to
 *    /api/speech/transcribe-chunk, refuses to mark "synced" on empty transcript or status:"failed",
 *    and marks "synced" ONLY after 2xx with non-empty transcript.
 * 2. Encodes pcmChunks (Int16Array[] / number[][]) with real computed durationMs and wavBlob ArrayBuffer.
 * 3. Persists generated idempotencyKey into storage BEFORE network send and reuses the exact same key on retry.
 * 4. Uses resolveApiUrl for /api/speech/polish-transcript and /api/speech/chunks on custom origins (Electron/Capacitor).
 * 5. Enforces fail-closed organizationId on enqueue(), getPending(), and processQueue().
 * 6. audioStreamTransport serializes Whisper fallback (single onProviderFallback call), resolves BCP-47 locales,
 *    and caps SpeechRecognition.onend restarts to 3 per 10s with backoff + immediate stop on network/audio-capture errors.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	AudioStreamTransport,
	resolveSpeechRecognitionLocale,
	type AudioTransportHost,
} from "../audioClient/audioStreamTransport";
import { encodePcm16ToWavBlob } from "../audioClient/pcmAudioProcessor";
import { resolveUnifiedAudioClientOptions } from "../audioClient/types";
import {
	executeDefaultSyncHandler,
	fetchSpeechRecordingChunks,
} from "../offlineQueue/offlineQueueNetworkSync";
import { VoiceOfflineQueue } from "../offlineQueue/voiceOfflineQueueCore";
import type { PendingTranscriptionRecord } from "../offlineQueue/types";

describe("Batch436 Web Voice: Offline wavBlob recovery, idempotency persistence & transport guards", () => {
	it("1. Reproduces Whisper failure -> wavBlob queued (no audioBase64) -> sync sends decoded RIFF bytes -> rejects empty transcript -> succeeds on real text", async () => {
		const originalFetch = globalThis.fetch;
		const queue = new VoiceOfflineQueue({
			autoSyncIntervalMs: 0,
			autoProcessOnEnqueue: false,
			maxRetries: 5,
		});
		const orgId = "01945000-0000-7000-8000-000000000436";
		queue.setActiveOrganizationId(orgId);

		const savedRecords: PendingTranscriptionRecord[] = [];
		const fallbackReasons: string[] = [];

		try {
			// Step 1: Whisper returns 503 -> transport MUST await enqueue(wavBlob) without audioBase64
			globalThis.fetch = (async () =>
				new Response(JSON.stringify({ error: "ServiceUnavailable" }), {
					status: 503,
					headers: { "Content-Type": "application/json" },
				})) as typeof fetch;

			const host: AudioTransportHost = {
				getOptions: () =>
					resolveUnifiedAudioClientOptions({
						preferredMode: "server_whisper",
						specialty: "therapy",
						organizationId: orgId,
						autoFallback: true,
					}),
				getState: () => "listening",
				getMode: () => "server_whisper",
				getIsDisposed: () => false,
				getRecordingId: () => "01945000-0000-7000-8000-000000000101",
				nextChunkIndex: () => 0,
				getAccumulatedText: () => "",
				getStreamManager: () => null,
				getOfflineQueue: () => queue,
				onInterimTranscript: () => {},
				onFinalSegment: () => {},
				onProviderFallback: async (reason) => {
					fallbackReasons.push(reason);
				},
				onFatalSpeechError: () => {},
				onOfflineRecordSaved: (rec) => {
					savedRecords.push(rec);
				},
			};
			const transport = new AudioStreamTransport(host);
			const pcm = new Int16Array([0, 1200, -1200, 2400, -2400, 800]);
			await transport.transcribePcmViaServerWhisper(pcm);

			assert.equal(savedRecords.length, 1, "Failed Whisper chunk must be awaited and saved before returning");
			assert.equal(fallbackReasons.length, 1);
			const queued = savedRecords[0];
			assert.ok(queued, "Expected queued offline record");
			assert.equal(queued.audioBase64, undefined, "Reproduces prod record: wavBlob only, no audioBase64");
			assert.ok(queued.wavBlob instanceof Blob, "wavBlob must be preserved");
			const expectedBytes = Buffer.from(await (queued.wavBlob as Blob).arrayBuffer());

			// Step 2: Server returns 201 with EMPTY transcript -> MUST NOT mark synced!
			let uploadedBase64 = "";
			globalThis.fetch = (async (_input, init) => {
				const parsed = JSON.parse(String(init?.body ?? "{}")) as { audioBase64?: string };
				uploadedBase64 = parsed.audioBase64 ?? "";
				return new Response(
					JSON.stringify({ data: { chunk: { status: "transcribed", transcript: "" } } }),
					{ status: 201, headers: { "Content-Type": "application/json" } },
				);
			}) as typeof fetch;

			const emptyAttempt = await queue.processQueue(orgId);
			assert.equal(emptyAttempt.length, 0, "Empty transcript must NOT be marked synced");
			const decodedBytes = Buffer.from(uploadedBase64, "base64");
			assert.deepEqual(decodedBytes, expectedBytes, "Uploaded bytes must match original WAV bytes exactly");
			assert.equal(decodedBytes.toString("ascii", 0, 4), "RIFF");
			assert.equal(decodedBytes.toString("ascii", 8, 12), "WAVE");
			const afterEmpty = await queue.get(queued.id);
			assert.equal(afterEmpty?.status, "pending");
			assert.equal(afterEmpty?.retryCount, 1);

			// Step 3: Server returns 201 with non-empty transcript -> marked synced
			globalThis.fetch = (async () =>
				new Response(
					JSON.stringify({ data: { chunk: { status: "transcribed", transcript: "Зуб 36: глубокий кариес." } } }),
					{ status: 201, headers: { "Content-Type": "application/json" } },
				)) as typeof fetch;

			const synced = await queue.processQueue(orgId);
			assert.equal(synced.length, 1);
			assert.equal(synced[0]?.status, "synced");
			assert.equal(synced[0]?.rawText, "Зуб 36: глубокий кариес.");
			transport.cleanupBackend();
		} finally {
			globalThis.fetch = originalFetch;
			queue.dispose();
		}
	});

	it("2. Encodes pcmChunks (Int16Array[] / number[][]) with real durationMs and wavBlob ArrayBuffer", async () => {
		const originalFetch = globalThis.fetch;
		const capturedPayloads: Array<{ audioBase64: string; durationMs: number }> = [];
		globalThis.fetch = (async (_input, init) => {
			capturedPayloads.push(JSON.parse(String(init?.body ?? "{}")) as { audioBase64: string; durationMs: number });
			return new Response(
				JSON.stringify({ data: { chunk: { status: "transcribed", transcript: "Принято" } } }),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		try {
			const pcmRec: PendingTranscriptionRecord = {
				id: "01945000-0000-7000-8000-000000000201",
				timestamp: Date.now(),
				durationMs: 0,
				pcmChunks: [new Int16Array(1600), [0, 500, -500]],
				rawText: "",
				specialty: "therapy",
				context: { organizationId: "01945000-0000-7000-8000-000000000436" },
				status: "pending",
				retryCount: 0,
			};
			const res1 = await executeDefaultSyncHandler(pcmRec);
			assert.equal(res1.success, true);
			const payload0 = capturedPayloads[0];
			assert.ok(payload0, "Expected first captured payload");
			const buf1 = Buffer.from(payload0.audioBase64, "base64");
			assert.equal(buf1.toString("ascii", 0, 4), "RIFF");
			assert.equal(payload0.durationMs, 100, "1603 samples @ 16kHz -> ~100ms");

			const wavBuf = await encodePcm16ToWavBlob([new Int16Array(320)], 16000).arrayBuffer();
			const abRec: PendingTranscriptionRecord = {
				...pcmRec,
				id: "01945000-0000-7000-8000-000000000202",
				pcmChunks: undefined,
				wavBlob: wavBuf,
			};
			const res2 = await executeDefaultSyncHandler(abRec);
			assert.equal(res2.success, true);
			const payload1 = capturedPayloads[1];
			assert.ok(payload1, "Expected second captured payload");
			assert.equal(Buffer.from(payload1.audioBase64, "base64").byteLength, wavBuf.byteLength);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	it("3. Persists generated idempotencyKey before network send and reuses identical key on retry", async () => {
		const originalFetch = globalThis.fetch;
		const seenKeys: string[] = [];
		const orgId = "01945000-0000-7000-8000-000000000436";
		const queue = new VoiceOfflineQueue({ autoSyncIntervalMs: 0, autoProcessOnEnqueue: false });
		queue.setActiveOrganizationId(orgId);

		try {
			// Inject legacy record missing idempotencyKey directly into storage
			const rawStorage = Reflect.get(queue, "storage") as {
				put: (rec: PendingTranscriptionRecord) => Promise<void>;
			};
			await rawStorage.put({
				id: "01945000-0000-7000-8000-000000000301",
				timestamp: Date.now(),
				durationMs: 1000,
				audioBase64: Buffer.from("RIFFtestWAVE").toString("base64"),
				rawText: "",
				specialty: "therapy",
				context: { organizationId: orgId },
				status: "pending",
				retryCount: 0,
			});

			let callNum = 0;
			globalThis.fetch = (async (_input, init) => {
				callNum += 1;
				const headers = new Headers(init?.headers);
				const hdrKey = headers.get("Idempotency-Key") ?? "";
				seenKeys.push(hdrKey);
				const storedDuringFetch = await queue.get("01945000-0000-7000-8000-000000000301");
				assert.equal(
					storedDuringFetch?.idempotencyKey,
					hdrKey,
					"idempotencyKey must already be persisted in storage BEFORE fetch executes",
				);
				if (callNum === 1) {
					return new Response("busy", { status: 503 });
				}
				return new Response(
					JSON.stringify({ data: { chunk: { status: "transcribed", transcript: "Готово после повтора" } } }),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}) as typeof fetch;

			await queue.processQueue(orgId);
			await queue.processQueue(orgId);
			assert.equal(seenKeys.length, 2);
			const firstKey = seenKeys[0] ?? "";
			const secondKey = seenKeys[1] ?? "";
			assert.ok(firstKey.length > 10);
			assert.equal(secondKey, firstKey, "Retry MUST reuse persisted idempotencyKey");
			const finalRec = await queue.get("01945000-0000-7000-8000-000000000301");
			assert.equal(finalRec?.idempotencyKey, firstKey);
			assert.equal(finalRec?.status, "synced");

			// Custom syncHandler path: idempotencyKey must also be generated and persisted BEFORE syncHandler runs
			let customHandlerKey = "";
			const customQueue = new VoiceOfflineQueue({
				autoSyncIntervalMs: 0,
				autoProcessOnEnqueue: false,
				syncHandler: async (rec) => {
					customHandlerKey = rec.idempotencyKey ?? "";
					const stored = await customQueue.get(rec.id);
					assert.equal(stored?.idempotencyKey, customHandlerKey);
					return { success: true, text: "Ок" };
				},
			});
			customQueue.setActiveOrganizationId(orgId);
			try {
				const rawCustomStorage = Reflect.get(customQueue, "storage") as {
					put: (rec: PendingTranscriptionRecord) => Promise<void>;
				};
				await rawCustomStorage.put({
					id: "01945000-0000-7000-8000-000000000302",
					timestamp: Date.now(),
					durationMs: 300,
					rawText: "Запись",
					specialty: "therapy",
					context: { organizationId: orgId },
					status: "pending",
					retryCount: 0,
				});
				await customQueue.processQueue(orgId);
				assert.ok(customHandlerKey.length > 10, "Custom syncHandler must receive persisted idempotencyKey");
			} finally {
				customQueue.dispose();
			}

			// Direct executeDefaultSyncHandler call without pre-seeded key invokes onPersistIdempotencyKey BEFORE fetch
			let persistedViaCallback = "";
			globalThis.fetch = (async (_input, init) => {
				const hdrKey = new Headers(init?.headers).get("Idempotency-Key") ?? "";
				assert.equal(persistedViaCallback, hdrKey, "onPersistIdempotencyKey must run before fetch");
				return new Response(
					JSON.stringify({ data: { chunk: { status: "transcribed", transcript: "Ок" } } }),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}) as typeof fetch;
			await executeDefaultSyncHandler(
				{
					id: "01945000-0000-7000-8000-000000000303",
					timestamp: Date.now(),
					durationMs: 300,
					audioBase64: Buffer.from("RIFFtestWAVE").toString("base64"),
					rawText: "",
					specialty: "therapy",
					context: { organizationId: orgId },
					status: "pending",
					retryCount: 0,
				},
				undefined,
				{
					onPersistIdempotencyKey: (key) => {
						persistedViaCallback = key;
					},
				},
			);
			assert.ok(persistedViaCallback.length > 10);
		} finally {
			globalThis.fetch = originalFetch;
			queue.dispose();
		}
	});

	it("4. Uses resolveApiUrl for /api/speech/polish-transcript and /api/speech/chunks on custom runtime origin", async () => {
		const originalFetch = globalThis.fetch;
		const origWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
		const seenUrls: string[] = [];

		Object.defineProperty(globalThis, "window", {
			configurable: true,
			writable: true,
			value: {
				location: { origin: "http://127.0.0.1:4199", protocol: "http:", hostname: "127.0.0.1" },
			},
		});
		globalThis.fetch = (async (input) => {
			const url = String(input);
			seenUrls.push(url);
			if (url.includes("/polish-transcript")) {
				return new Response(JSON.stringify({ data: { normalizedTranscript: "Очищено." } }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			}
			return new Response(JSON.stringify([]), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		}) as typeof fetch;

		try {
			await executeDefaultSyncHandler({
				id: "01945000-0000-7000-8000-000000000401",
				timestamp: Date.now(),
				durationMs: 500,
				rawText: "зуб три шесть",
				context: { organizationId: "01945000-0000-7000-8000-000000000436" },
				status: "pending",
				retryCount: 0,
			});
			await fetchSpeechRecordingChunks({ recordingId: "rec-436" });

			assert.equal(seenUrls[0], "http://127.0.0.1:4199/api/speech/polish-transcript");
			assert.ok(seenUrls[1]?.startsWith("http://127.0.0.1:4199/api/speech/chunks?recordingId=rec-436"));
		} finally {
			globalThis.fetch = originalFetch;
			if (origWindow) {
				Object.defineProperty(globalThis, "window", origWindow);
			} else {
				Reflect.deleteProperty(globalThis, "window");
			}
		}
	});

	it("5. Enforces fail-closed organizationId on enqueue(), getPending(), and processQueue()", async () => {
		const queue = new VoiceOfflineQueue({ autoSyncIntervalMs: 0, autoProcessOnEnqueue: false });
		try {
			await assert.rejects(
				() => queue.enqueue({ rawText: "Без клиники", context: {} }),
				/идентификатор клиники/i,
			);
			const rawStorage = Reflect.get(queue, "storage") as {
				put: (rec: PendingTranscriptionRecord) => Promise<void>;
			};
			await rawStorage.put({
				id: "01945000-0000-7000-8000-000000000501",
				timestamp: Date.now(),
				durationMs: 500,
				rawText: "Чужая клиника",
				specialty: "therapy",
				context: { organizationId: "01945000-0000-7000-8000-000000000999" },
				status: "pending",
				retryCount: 0,
			});
			assert.deepEqual(await queue.getPending(), []);
			assert.deepEqual(await queue.processQueue(), []);
		} finally {
			queue.dispose();
		}
	});

	it("6. AudioStreamTransport serializes Whisper fallback, maps BCP-47 locales, and bounds SpeechRecognition restarts", async () => {
		assert.equal(resolveSpeechRecognitionLocale("ru"), "ru-RU");
		assert.equal(resolveSpeechRecognitionLocale("kk"), "kk-KZ");
		assert.equal(resolveSpeechRecognitionLocale("uz"), "uz-UZ");
		assert.equal(resolveSpeechRecognitionLocale("de"), "de-DE");
		assert.equal(resolveSpeechRecognitionLocale("es"), "es-ES");
		assert.equal(resolveSpeechRecognitionLocale("ar"), "ar-AE");
		assert.equal(resolveSpeechRecognitionLocale("en-gb"), "en-GB");

		// 6a. Serialized fallback: reconnect max attempts with buffered PCM + failing Whisper triggers onProviderFallback EXACTLY ONCE
		const origFetch = globalThis.fetch;
		const queue = new VoiceOfflineQueue({ autoSyncIntervalMs: 0, autoProcessOnEnqueue: false });
		const orgId = "01945000-0000-7000-8000-000000000436";
		queue.setActiveOrganizationId(orgId);
		const fallbackCalls: string[] = [];
		const savedOffline: PendingTranscriptionRecord[] = [];
		let whisperResolved = false;

		const host: AudioTransportHost = {
			getOptions: () =>
				resolveUnifiedAudioClientOptions({
					preferredMode: "gemini_live",
					organizationId: orgId,
					maxReconnectAttempts: 0,
					autoFallback: true,
				}),
			getState: () => "listening",
			getMode: () => "gemini_live",
			getIsDisposed: () => false,
			getRecordingId: () => "01945000-0000-7000-8000-000000000601",
			nextChunkIndex: () => 0,
			getAccumulatedText: () => "",
			getStreamManager: () => null,
			getOfflineQueue: () => queue,
			onInterimTranscript: () => {},
			onFinalSegment: () => {},
			onProviderFallback: async (reason) => {
				assert.equal(whisperResolved, true, "Fallback must wait for Whisper enqueue to finish first");
				fallbackCalls.push(reason);
			},
			onFatalSpeechError: () => {},
			onOfflineRecordSaved: (rec) => savedOffline.push(rec),
		};
		const transport = new AudioStreamTransport(host);
		try {
			globalThis.fetch = (async () => {
				await new Promise((resolve) => setTimeout(resolve, 25));
				whisperResolved = true;
				return new Response("fail", { status: 503 });
			}) as typeof fetch;
			transport.bufferPcmChunk(new Int16Array([100, -100, 200]), 0.3);
			await transport.reconnectGeminiLiveWs();
			assert.equal(fallbackCalls.length, 1, "onProviderFallback must fire strictly once");
			assert.equal(savedOffline.length, 1, "Buffered PCM must be saved to offline queue as wavBlob");

			// Direct call with suppressAutoFallback: true must NOT invoke onProviderFallback
			await transport.transcribePcmViaServerWhisper(new Int16Array([10, -10, 20]), {
				suppressAutoFallback: true,
			});
			assert.equal(fallbackCalls.length, 1, "suppressAutoFallback must prevent fallback call");

			// Concurrent fallback serialization: fallbackInFlight prevents double onProviderFallback
			const resolveSlowFallbacks: Array<() => void> = [];
			const slowHost: AudioTransportHost = {
				...host,
				onProviderFallback: async (reason) => {
					fallbackCalls.push(reason);
					await new Promise<void>((resolve) => {
						resolveSlowFallbacks.push(resolve);
					});
				},
			};
			const slowTransport = new AudioStreamTransport(slowHost);
			const callsBefore = fallbackCalls.length;
			const p1 = slowTransport.transcribePcmViaServerWhisper(new Int16Array([10, -10]));
			await new Promise((resolve) => setTimeout(resolve, 40));
			const p2 = slowTransport.transcribePcmViaServerWhisper(new Int16Array([20, -20]));
			await new Promise((resolve) => setTimeout(resolve, 40));
			for (const release of resolveSlowFallbacks) release();
			await Promise.all([p1, p2]);
			assert.equal(
				fallbackCalls.length - callsBefore,
				1,
				"fallbackInFlight must serialize concurrent fallback calls to exactly one",
			);
			slowTransport.cleanupBackend();
		} finally {
			globalThis.fetch = origFetch;
			transport.cleanupBackend();
		}

		// 6b. SpeechRecognition.onend capped at 3 restarts / 10s + fatal error on "network"
		const origWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
		let starts = 0;
		const fatalMessages: string[] = [];
		let activeRecInstance: {
			lang: string;
			onerror: ((ev: { error: string }) => void) | null;
			onend: (() => void) | null;
			start: () => void;
			stop: () => void;
			abort: () => void;
		} | null = null;

		class FakeRecognition {
			lang = "";
			continuous = false;
			interimResults = false;
			onresult: null = null;
			onerror: ((ev: { error: string }) => void) | null = null;
			onend: (() => void) | null = null;
			constructor() {
				activeRecInstance = this;
			}
			start() {
				starts += 1;
			}
			stop() {}
			abort() {}
		}

		Object.defineProperty(globalThis, "window", {
			configurable: true,
			writable: true,
			value: { SpeechRecognition: FakeRecognition },
		});

		const browserTransport = new AudioStreamTransport({
			...host,
			getOptions: () => resolveUnifiedAudioClientOptions({ preferredMode: "browser_speech", language: "kk" }),
			getMode: () => "browser_speech",
			onFatalSpeechError: (msg) => fatalMessages.push(msg),
		});

		try {
			browserTransport.startBrowserSpeechRecognition();
			assert.equal(activeRecInstance?.lang, "kk-KZ");
			assert.equal(starts, 1);

			// Simulate 4 rapid onend events; only 3 restarts are allowed before fatal stop
			for (let i = 0; i < 4; i += 1) {
				activeRecInstance?.onend?.();
				await new Promise((resolve) => setTimeout(resolve, i === 0 ? 300 : i === 1 ? 800 : 2100));
			}
			assert.equal(starts, 4, "1 initial start + max 3 restarts in 10s window");
			assert.equal(fatalMessages.length, 1);

			// Simulate network error -> stops immediately without scheduling restart
			browserTransport.startBrowserSpeechRecognition();
			const startsAfterFresh = starts;
			activeRecInstance?.onerror?.({ error: "network" });
			activeRecInstance?.onend?.();
			await new Promise((resolve) => setTimeout(resolve, 350));
			assert.equal(starts, startsAfterFresh, "Fatal network error must prevent onend restart loop");
		} finally {
			browserTransport.cleanupBackend();
			queue.dispose();
			if (origWindow) {
				Object.defineProperty(globalThis, "window", origWindow);
			} else {
				Reflect.deleteProperty(globalThis, "window");
			}
		}
	});
});

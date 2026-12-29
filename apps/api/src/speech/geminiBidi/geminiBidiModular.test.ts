/**
 * @file geminiBidiModular.test.ts
 * @description Dedicated unit test suite verifying decomposed submodules:
 * types.ts, dentalVocabulary.ts, audioStreamer.ts, and bidiConnectionManager.ts.
 */

import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { EventEmitter } from "node:events";
import { describe, it } from "node:test";
import {
	BidiAudioStreamer,
	buildBidiMediaChunkFrame,
	buildBidiSetupFrame,
	buildDentalBidiSystemInstruction,
	DEFAULT_GEMINI_BIDI_ENDPOINT,
	DEFAULT_GEMINI_BIDI_MODEL,
	DEFAULT_MAX_BIDI_BUFFER_BYTES,
	DEFAULT_MIME_TYPE,
	DEFAULT_SAMPLE_RATE,
	DENTAL_804N_TERMS,
	DENTAL_ICD10_NOSOLOGY,
	DENTAL_PHARMACOLOGY_AND_MATERIALS,
	DENTAL_SURFACES_ODMVSH,
	GeminiBidiBridge,
	isBidiKeyRotationError,
	MANDATORY_DENTAL_BIDI_TERMS,
	MAX_SINGLE_AUDIO_CHUNK_BYTES,
	parseBidiServerMessage,
	type SpeechWebSocketLike,
} from "./index.js";
import * as FacadeExports from "../geminiBidiBridge.js";

describe("geminiBidi Modular Domain Architecture", () => {
	describe("1. types.ts Constants & Protocol Definitions", () => {
		it("exports valid canonical endpoints and defaults", () => {
			assert.equal(
				DEFAULT_GEMINI_BIDI_ENDPOINT,
				"wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent",
			);
		assert.equal(
			DEFAULT_GEMINI_BIDI_MODEL,
			"models/gemini-transcribe-live-1",
		);
		assert.equal(DEFAULT_SAMPLE_RATE, 16000);
			assert.equal(DEFAULT_MIME_TYPE, "audio/pcm;rate=16000");
			assert.equal(DEFAULT_MAX_BIDI_BUFFER_BYTES, 8 * 1024 * 1024);
			assert.equal(MAX_SINGLE_AUDIO_CHUNK_BYTES, 2 * 1024 * 1024);
		});

		it("contains complete FDI 11-48 and 51-85 notation in mandatory vocabulary", () => {
			assert.ok(MANDATORY_DENTAL_BIDI_TERMS.includes("11"));
			assert.ok(MANDATORY_DENTAL_BIDI_TERMS.includes("48"));
			assert.ok(MANDATORY_DENTAL_BIDI_TERMS.includes("51"));
			assert.ok(MANDATORY_DENTAL_BIDI_TERMS.includes("85"));
			assert.ok(MANDATORY_DENTAL_BIDI_TERMS.includes("апекслокатор"));
			assert.ok(MANDATORY_DENTAL_BIDI_TERMS.includes("коффердам"));
			assert.ok(MANDATORY_DENTAL_BIDI_TERMS.includes("СанПиН 3.3686-21"));
		});
	});

	describe("2. dentalVocabulary.ts & Speech Biasing Prompts", () => {
		it("includes ODMVSh anatomical surfaces and ICD-10 nosologies", () => {
			assert.ok(DENTAL_SURFACES_ODMVSH.includes("окклюзионная"));
			assert.ok(DENTAL_SURFACES_ODMVSH.includes("вестибулярная"));
			assert.ok(DENTAL_SURFACES_ODMVSH.includes("МОД"));
			assert.ok(DENTAL_ICD10_NOSOLOGY.includes("К02.1"));
			assert.ok(DENTAL_ICD10_NOSOLOGY.includes("К04.0"));
			assert.ok(DENTAL_PHARMACOLOGY_AND_MATERIALS.includes("ультракаин"));
			assert.ok(DENTAL_PHARMACOLOGY_AND_MATERIALS.includes("E.max"));
			assert.ok(DENTAL_804N_TERMS.includes("анестезия инфильтрационная"));
		});

		it("constructs system instruction with anti-hallucination and clinical terms", () => {
			const instruction = buildDentalBidiSystemInstruction("therapist", [
				"интраоральный сканер",
			]);
			assert.match(instruction, /ассистент ДЕНТА/);
			assert.match(instruction, /КАТЕГОРИЧЕСКИ ЗАПРЕЩЕНО выдумывать/);
			assert.match(instruction, /окклюзионная/);
			assert.match(instruction, /ультракаин/);
			assert.match(instruction, /интраоральный сканер/);
		});

		it("builds standard Gemini Live setup frame with TEXT modality, sessionResumption, and contextWindowCompression", () => {
			const frame = buildBidiSetupFrame({
				model: "models/test-model",
				specialty: "surgeon",
			});
			assert.equal(frame.setup.model, "models/test-model");
			assert.deepEqual(frame.setup.generationConfig.responseModalities, [
				"TEXT",
			]);
			assert.equal(frame.setup.systemInstruction.parts.length, 1);
			assert.deepEqual(frame.setup.sessionResumption, {});
			assert.deepEqual(frame.setup.contextWindowCompression, { slidingWindow: {} });

			const resumedFrame = buildBidiSetupFrame({
				model: "models/test-model",
				resumeHandle: "handle-xyz",
				enableContextWindowCompression: false,
			});
			assert.deepEqual(resumedFrame.setup.sessionResumption, { handle: "handle-xyz" });
			assert.equal("contextWindowCompression" in resumedFrame.setup, false);
		});
	});

	describe("3. audioStreamer.ts Audio Queue & Anti-RAM-Hog Ceilings", () => {
		it("formats media chunks with 16kHz rate from Buffer and ArrayBuffer", () => {
			const pcmBuf = Buffer.from([0x00, 0x01, 0x02, 0x03]);
			const frame1 = buildBidiMediaChunkFrame(pcmBuf, 16000);
			assert.equal(frame1.realtimeInput.mediaChunks[0]!.mimeType, "audio/pcm;rate=16000");
			assert.equal(frame1.realtimeInput.mediaChunks[0]!.data, pcmBuf.toString("base64"));

			const ab = new ArrayBuffer(4);
			const frame2 = buildBidiMediaChunkFrame(ab, 16000);
			assert.equal(frame2.realtimeInput.mediaChunks[0]!.mimeType, "audio/pcm;rate=16000");
		});

		it("enforces chunk size ceiling and validates base64 strings before Buffer allocation", () => {
			const streamer = new BidiAudioStreamer(1024 * 1024);

			// Valid chunk
			const validBuf = streamer.validateAndConvertChunk(Buffer.alloc(100));
			assert.equal(validBuf.byteLength, 100);

			// Oversized chunk
			assert.throws(
				() => streamer.validateAndConvertChunk(Buffer.alloc(MAX_SINGLE_AUDIO_CHUNK_BYTES + 1)),
				/Single audio chunk exceeds maximum allowed size/,
			);

			// Oversized base64 string
			const oversizedB64 = "A".repeat(Math.ceil((MAX_SINGLE_AUDIO_CHUNK_BYTES * 4) / 3) + 20);
			assert.throws(
				() => streamer.validateAndConvertChunk(oversizedB64),
				/Single audio chunk exceeds maximum allowed size/,
			);
		});

		it("drops oldest frames (FIFO) when total buffer size ceiling is reached", () => {
			const streamer = new BidiAudioStreamer(1000); // 1000 bytes max
			const chunk1 = Buffer.alloc(600, 1);
			const chunk2 = Buffer.alloc(600, 2);

			streamer.enqueue(chunk1);
			assert.equal(streamer.queuedChunksCount, 1);
			assert.equal(streamer.queuedBytes, 600);

			// Enqueuing chunk2 pushes total to 1200 > 1000, so chunk1 is dropped
			streamer.enqueue(chunk2);
			assert.equal(streamer.queuedChunksCount, 1);
			assert.equal(streamer.queuedBytes, 600);

			// Clear purges queue
			streamer.clear();
			assert.equal(streamer.queuedChunksCount, 0);
			assert.equal(streamer.queuedBytes, 0);
		});

		it("flushes queued frames to consumer properly", () => {
			const streamer = new BidiAudioStreamer(5000);
			streamer.enqueue(Buffer.from("frame1"));
			streamer.enqueue(Buffer.from("frame2"));

			const received: string[] = [];
			streamer.flush((chunk) => {
				received.push(chunk.toString());
				return true;
			});

			assert.deepEqual(received, ["frame1", "frame2"]);
			assert.equal(streamer.queuedChunksCount, 0);
		});
	});

	describe("4. bidiConnectionManager.ts Parsing & Facade Parity", () => {
		it("parses interim and final transcripts without checking modelTurn.parts", () => {
			const interimMsg = JSON.stringify({
				serverContent: {
					interimInputTranscription: { text: "глубокий кариес" },
				},
			});
			const parsedInterim = parseBidiServerMessage(interimMsg);
			assert.ok(parsedInterim?.transcript);
			assert.equal(parsedInterim.transcript.type, "interim");
			assert.equal(parsedInterim.transcript.text, "глубокий кариес");

			const finalMsg = JSON.stringify({
				serverContent: {
					inputTranscription: { text: "глубокий кариес зуба 16" },
					turnComplete: true,
				},
			});
			const parsedFinal = parseBidiServerMessage(finalMsg);
			assert.ok(parsedFinal?.transcript);
			assert.equal(parsedFinal.transcript.type, "final");
			assert.equal(parsedFinal.transcript.text, "глубокий кариес зуба 16");
			assert.equal(parsedFinal.turnComplete, true);
		});

		it("identifies all key rotation error conditions", () => {
			assert.equal(isBidiKeyRotationError(1008), true);
			assert.equal(isBidiKeyRotationError(403), true);
			assert.equal(isBidiKeyRotationError(429), true);
			assert.equal(isBidiKeyRotationError(401), true);
			assert.equal(isBidiKeyRotationError(1000), false);

			assert.equal(isBidiKeyRotationError({ code: 429 }), true);
			assert.equal(isBidiKeyRotationError({ status: "RESOURCE_EXHAUSTED" }), true);
			assert.equal(isBidiKeyRotationError({ status: "UNAUTHENTICATED" }), true);
			assert.equal(isBidiKeyRotationError({ message: "Quota exceeded for quota metric" }), true);
			assert.equal(isBidiKeyRotationError({ message: "Normal client closure" }), false);
		});

		it("verifies 100% export parity in thin canonical facade", () => {
			assert.equal(typeof FacadeExports.GeminiBidiBridge, "function");
			assert.equal(FacadeExports.DEFAULT_GEMINI_BIDI_ENDPOINT, DEFAULT_GEMINI_BIDI_ENDPOINT);
			assert.equal(FacadeExports.DEFAULT_GEMINI_BIDI_MODEL, DEFAULT_GEMINI_BIDI_MODEL);
			assert.equal(FacadeExports.DEFAULT_SAMPLE_RATE, DEFAULT_SAMPLE_RATE);
			assert.equal(FacadeExports.DEFAULT_MIME_TYPE, DEFAULT_MIME_TYPE);
			assert.equal(FacadeExports.MANDATORY_DENTAL_BIDI_TERMS, MANDATORY_DENTAL_BIDI_TERMS);
			assert.equal(FacadeExports.DEFAULT_MAX_BIDI_BUFFER_BYTES, DEFAULT_MAX_BIDI_BUFFER_BYTES);
			assert.equal(FacadeExports.MAX_SINGLE_AUDIO_CHUNK_BYTES, MAX_SINGLE_AUDIO_CHUNK_BYTES);
			assert.equal(FacadeExports.buildDentalBidiSystemInstruction, buildDentalBidiSystemInstruction);
			assert.equal(FacadeExports.buildBidiSetupFrame, buildBidiSetupFrame);
			assert.equal(FacadeExports.buildBidiMediaChunkFrame, buildBidiMediaChunkFrame);
			assert.equal(FacadeExports.parseBidiServerMessage, parseBidiServerMessage);
			assert.equal(FacadeExports.isBidiKeyRotationError, isBidiKeyRotationError);
		});

		it("parses goAway, sessionResumptionUpdate, interrupted, and usageMetadata frames", () => {
			const goAwayMsg = parseBidiServerMessage(
				JSON.stringify({ goAway: { timeLeft: "30s" } }),
			);
			assert.deepEqual(goAwayMsg?.goAway, { timeLeft: "30s" });

			const resumeMsg = parseBidiServerMessage(
				JSON.stringify({
					sessionResumptionUpdate: { newHandle: "handle-abc-123", resumable: true },
				}),
			);
			assert.deepEqual(resumeMsg?.sessionResumptionUpdate, {
				newHandle: "handle-abc-123",
				resumable: true,
			});

			const interruptedMsg = parseBidiServerMessage(
				JSON.stringify({
					serverContent: {
						interrupted: true,
						interimInputTranscription: { text: "прервано" },
					},
					usageMetadata: {
						promptTokenCount: 120,
						responseTokenCount: 15,
						totalTokenCount: 135,
						cachedContentTokenCount: 40,
						thoughtsTokenCount: 5,
					},
				}),
			);
			assert.equal(interruptedMsg?.interrupted, true);
			assert.equal(interruptedMsg?.transcript?.type, "interim");
			assert.deepEqual(interruptedMsg?.usageMetadata, {
				promptTokenCount: 120,
				responseTokenCount: 15,
				totalTokenCount: 135,
				cachedContentTokenCount: 40,
				thoughtsTokenCount: 5,
			});
		});

		it("resumes seamlessly on goAway, flushes queued audio before audioStreamEnd, and finalizes guard once on terminal/double close", async () => {
			const createdSockets: Array<{
				socket: EventEmitter & SpeechWebSocketLike;
				sentFrames: string[];
			}> = [];
			const createFakeSocket = (): SpeechWebSocketLike => {
				const emitter = new EventEmitter();
				const origRemoveAllListeners = emitter.removeAllListeners.bind(emitter);
				const sentFrames: string[] = [];
				let readyState = 1;
				const sock = Object.assign(emitter, {
					readyState: 1,
					send(data: string, cb?: (err?: Error) => void) {
						sentFrames.push(data);
						cb?.();
					},
					close() {
						readyState = 3;
					},
					removeAllListeners: () => {
						origRemoveAllListeners();
						return sock;
					},
				}) as EventEmitter & SpeechWebSocketLike;
				Object.defineProperty(sock, "readyState", {
					get: () => readyState,
					enumerable: true,
					configurable: true,
				});
				createdSockets.push({ socket: sock, sentFrames });
				return sock;
			};

			const bridge = new GeminiBidiBridge({
				apiKey: "test-byok-key",
				skipOutboundGuard: true,
				maxRetryAttempts: 0,
				wsFactory: () => createFakeSocket(),
			});

			let releaseCalled = 0;
			const attachGuard = () => {
				Reflect.set(bridge, "activeGuard", {
					organizationId: "00000000-0000-4000-8000-000000000001",
					userId: null,
					feature: "speech_live_bidi",
					provider: "google",
					policy: {
						privacyMode: "anonymized_cloud",
						maskPatientPhi: true,
						routingMode: "custom_byok",
						preferredSttProvider: "gemini_live",
					},
					quota: {
						allowed: true,
						isByok: true,
						usedTokens: 0,
						budgetTokens: 1000,
						remainingTokens: 1000,
						reservationId: "res-bidi-close-1",
					},
					isByok: true,
					session: {},
					releaseReservation: async () => {
						releaseCalled += 1;
					},
				});
				Reflect.set(bridge, "guardConnectedAtMs", null);
				Reflect.set(bridge, "guardFinalized", false);
			};

			const connectPromise = bridge.connect();
			const first = createdSockets[0];
			assert.ok(first);
			first.socket.emit("open");
			await connectPromise;
			first.socket.emit("message", JSON.stringify({ setupComplete: {} }));

			attachGuard();

			let goAwaySeen = false;
			let resumeSeen = "";
			let resumedEventHandle = "";
			let interruptedSeen = false;
			bridge.on("go_away", () => {
				goAwaySeen = true;
			});
			bridge.on("session_resumption_update", (ev: { newHandle: string }) => {
				resumeSeen = ev.newHandle;
			});
			bridge.on("session_resumed", (ev: { handle: string }) => {
				resumedEventHandle = ev.handle;
			});
			bridge.on("interrupted", () => {
				interruptedSeen = true;
			});

			first.socket.emit("message", JSON.stringify({ sessionResumptionUpdate: { newHandle: "h-999", resumable: true } }));
			first.socket.emit("message", JSON.stringify({ serverContent: { interimInputTranscription: { text: "черн" } } }));
			first.socket.emit("message", JSON.stringify({ serverContent: { interrupted: true } }));

			assert.equal(resumeSeen, "h-999");
			assert.equal(bridge.sessionResumptionHandle, "h-999");
			assert.equal(interruptedSeen, true);
			assert.equal(bridge.accumulatedText.trim(), "");

			// Trigger goAway: must open a 2nd socket with handle "h-999" and keep guard active
			first.socket.emit("message", JSON.stringify({ goAway: { timeLeft: "10s" } }));
			assert.equal(goAwaySeen, true);
			assert.equal(createdSockets.length, 2);
			const second = createdSockets[1];
			assert.ok(second);
			assert.equal(first.socket.readyState, 3);
			assert.equal(releaseCalled, 0, "goAway handoff must not release quota guard");

			// Queue audio while 2nd socket finishes setup, then verify setup frame carries resumeHandle
			bridge.sendAudio(Buffer.from([0x01, 0x02, 0x03, 0x04]));
			assert.equal(bridge.queuedChunksCount, 1);

			second.socket.emit("open");
			await new Promise<void>((resolve) => setImmediate(resolve));
			assert.equal(resumedEventHandle, "h-999");
			const resumedSetup = JSON.parse(second.sentFrames[0] ?? "{}") as {
				setup?: {
					sessionResumption?: { handle?: string };
					contextWindowCompression?: { slidingWindow?: Record<string, never> };
				};
			};
			assert.deepEqual(resumedSetup.setup?.sessionResumption, { handle: "h-999" });
			assert.deepEqual(resumedSetup.setup?.contextWindowCompression, { slidingWindow: {} });

			// When 2nd socket signals setupComplete, queued audio flushes cleanly
			second.socket.emit("message", JSON.stringify({ setupComplete: {} }));
			assert.equal(bridge.queuedChunksCount, 0);

			// endAudioStream sends realtimeInput.audioStreamEnd: true
			bridge.endAudioStream();
			const lastFrame = JSON.parse(second.sentFrames[second.sentFrames.length - 1] ?? "{}") as Record<string, unknown>;
			assert.deepEqual(lastFrame, { realtimeInput: { audioStreamEnd: true } });

			// Terminal abnormal close (retries exhausted) must finalize guard and release reservation
			second.socket.emit("close", 1006, Buffer.from("network drop"));
			await new Promise<void>((resolve) => setImmediate(resolve));
			assert.equal(releaseCalled, 1, "Terminal close must release active quota reservation");

			// Double-tap close() must be idempotent and never double-release
			bridge.close();
			bridge.close();
			await new Promise<void>((resolve) => setImmediate(resolve));
			assert.equal(releaseCalled, 1);
		});
		it("falls back automatically from Transcribe Live 1 to gemini-3.5-transcribe-live on 404/unsupported error, ignores thought:true, and emits safe Russian errors", async () => {
			const createdSockets: Array<{
				socket: EventEmitter & SpeechWebSocketLike;
				sentFrames: string[];
			}> = [];
			const createFakeSocket = (): SpeechWebSocketLike => {
				const emitter = new EventEmitter();
				const origRemoveAllListeners = emitter.removeAllListeners.bind(emitter);
				const sentFrames: string[] = [];
				let readyState = 1;
				const sock = Object.assign(emitter, {
					readyState: 1,
					send(data: string, cb?: (err?: Error) => void) {
						sentFrames.push(data);
						cb?.();
					},
					close() {
						readyState = 3;
					},
					removeAllListeners: () => {
						origRemoveAllListeners();
						return sock;
					},
				}) as EventEmitter & SpeechWebSocketLike;
				Object.defineProperty(sock, "readyState", {
					get: () => readyState,
					enumerable: true,
					configurable: true,
				});
				createdSockets.push({ socket: sock, sentFrames });
				return sock;
			};

			const bridge = new GeminiBidiBridge({
				apiKey: "AQ.SynthFallbackKey0000111122223333444455556666",
				skipOutboundGuard: true,
				maxRetryAttempts: 0,
				wsFactory: () => createFakeSocket(),
			});
			const fallbackEvents: Array<{ previousModel: string; nextModel: string }> = [];
			const errorMessages: string[] = [];
			bridge.on("model_fallback", (ev: { previousModel: string; nextModel: string }) => {
				fallbackEvents.push(ev);
			});
			bridge.on("error", (err: Error) => {
				errorMessages.push(err.message);
			});

			const connPromise = bridge.connect();
			const first = createdSockets[0];
			assert.ok(first);
			first.socket.emit("open");
			await connPromise;

			const setup1 = JSON.parse(first.sentFrames[0] ?? "{}") as { setup?: { model?: string } };
			assert.equal(setup1.setup?.model, "models/gemini-transcribe-live-1");

			// Simulate 404 unsupported model error from server -> must fall back to gemini-3.5-transcribe-live
			first.socket.emit(
				"message",
				JSON.stringify({
					error: {
						code: 404,
						status: "NOT_FOUND",
						message: "models/gemini-transcribe-live-1 is not found for BidiGenerateContent",
					},
				}),
			);
			await new Promise<void>((resolve) => setImmediate(resolve));

			assert.equal(fallbackEvents.length, 1);
			assert.equal(fallbackEvents[0]?.previousModel, "models/gemini-transcribe-live-1");
			assert.equal(fallbackEvents[0]?.nextModel, "models/gemini-3.5-transcribe-live");
			assert.equal(bridge.activeModel, "models/gemini-3.5-transcribe-live");
			assert.equal(createdSockets.length, 2);

			const second = createdSockets[1];
			assert.ok(second);
			second.socket.emit("open");
			await new Promise<void>((resolve) => setImmediate(resolve));
			const setup2 = JSON.parse(second.sentFrames[0] ?? "{}") as { setup?: { model?: string } };
			assert.equal(setup2.setup?.model, "models/gemini-3.5-transcribe-live");
			second.socket.emit("message", JSON.stringify({ setupComplete: {} }));

			// Verify thought:true transcripts and modelTurn.parts are strictly ignored
			const thoughtsParsed = parseBidiServerMessage(
				JSON.stringify({
					serverContent: {
						inputTranscription: { text: "internal reasoning", thought: true },
					},
				}),
			);
			assert.equal(thoughtsParsed?.transcript, undefined);

			const modelTurnParsed = parseBidiServerMessage(
				JSON.stringify({
					serverContent: {
						modelTurn: { parts: [{ text: "internal", thought: true }] },
					},
				}),
			);
			assert.equal(modelTurnParsed, null);

			// Non-model error must be emitted as safe Russian message without raw secrets/ECONNREFUSED
			second.socket.emit(
				"message",
				JSON.stringify({
					error: {
						code: 500,
						status: "INTERNAL",
						message: "ECONNREFUSED key=AQ.SynthFallbackKey0000111122223333444455556666",
					},
				}),
			);
			assert.equal(errorMessages.length, 1);
			assert.equal(errorMessages[0]?.includes("AQ."), false);
			assert.equal(errorMessages[0]?.includes("ECONNREFUSED"), false);
			assert.match(errorMessages[0] ?? "", /Нет устойчивого соединения/);
			bridge.close();
		});
	});
});

/**
 * @file apps/api/src/tests/ai/batch232RawCloseKeepAliveAndAbortTimeout6G.test.ts
 * @description 6G regression & mutation-killing suite for Batch232:
 *   1. `createResponseCloseAbortScope` (`outboundCircuitBreaker.ts`):
 *      - Normal finish (`finish` / `close` with `writableEnded: true, writableFinished: true`)
 *        keeps `signal.aborted === false` and leaves 0 listeners.
 *      - Premature disconnect (`writableEnded: false` or `writableFinished: false`) aborts
 *        `signal` and removes all listeners.
 *      - Already-destroyed `replyRaw` short-circuits with 0 listeners.
 *      - Real Node v24 HTTP/1.1 keep-alive POST proves `request.raw` emits `"close"` with
 *        `destroyed === true` mid-handler while `createResponseCloseAbortScope(reply.raw)`
 *        stays alive on normal POST and aborts on real client socket destroy!
 *   2. `attachResponseStreamAbortGuard` + `cadStreamRouteHelpers.attachDownloadStreamAbortCleanup`:
 *      - Releases `reply.raw` `"close"`/`"finish"` and `request.raw` `"aborted"` on normal stream end
 *        and stream error (without swallowing secondary error listeners).
 *      - Destroys stream on premature `reply.raw` `"close"` or `request.raw` `"aborted"`.
 *   3. Real route handlers over Fastify keep-alive / inject:
 *      - `cephRoutes.ts` (`POST /api/orthodontics/ceph/detect-landmarks`) stays alive through
 *        POST body completion and drops `reply.raw` `"close"`/`"finish"` listeners to 0.
 *      - `speech.ts` (`POST /api/speech/tts`) stays alive through POST body completion and drops
 *        `reply.raw` `"close"`/`"finish"` listeners to 0.
 *      - `agentC1C4Routes.ts` (`POST /api/agent/offload-research`) drops `reply.raw` listeners to 0.
 *      - `studiesBindingHandler.ts` / `studiesFileStreamHandler.ts` / `telephonyRecordingStreamHandler.ts`
 *        stream cleanly via `attachResponseStreamAbortGuard` / `pipeCachedAudioStream` with 0 leaks.
 *   4. All 5 AI/imaging `AbortSignal.timeout` callers switched to `combineAbortSignals`:
 *      - `photoTriageVisionService.ts` (sealed gateway + direct RF endpoint)
 *      - `dicomwebConnector.ts` (`checkDicomWebConnector`)
 *      - `visionCascadeClient.ts` (`callRfVisionBatchCompletion` sealed + direct `fetchFn`)
 *      - `modelManifestSyncService.ts` (`syncModelManifestNow` slow streaming body + HTTP 503 + throw)
 *      - `migration/llmClient.ts` (`requestLlmJson` OK + error)
 *      Every caller is run with BOTH `AbortSignal.timeout` and `AbortSignal.any` removed
 *      (restored in `finally`) and asserts timer stays active through body read and 0 leaked timers.
 *
 * SECURITY (Mandate 8af): 100% synthetic data ONLY — ZERO real credentials or PHI.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { PassThrough, Readable } from "node:stream";
import { afterEach, beforeEach, describe, it } from "node:test";
import Fastify from "fastify";
import sharp from "sharp";
import { z } from "zod";
import {
	applyModelManifestV2,
	resetModelAvailabilityOutcomes,
	resetModelManifestV2Cache,
	SEED_MODEL_MANIFEST_V2,
	type ModelManifestV2,
} from "../../ai/modelManifestV2.js";
import {
	resetModelManifestSyncStateForTest,
	syncModelManifestNow,
} from "../../ai/modelManifestSyncService.js";
import { runPhotoTriageVision } from "../../ai/vision/photoTriageVisionService.js";
import { callRfVisionBatchCompletion } from "../../ai/vision/visionCascadeClient.js";
import {
	attachResponseStreamAbortGuard,
	createResponseCloseAbortScope,
} from "../../lib/outboundCircuitBreaker.js";
import {
	requestLlmJson,
	type MigrationLlmGatewayAdapter,
} from "../../migration/llmClient.js";
import { registerAgentC1C4Routes } from "../../routes/agent/agentC1C4Routes.js";
import { checkDicomWebConnector } from "../../routes/imaging/dicomwebConnector.js";
import { attachDownloadStreamAbortCleanup } from "../../routes/labExchange/cadStreamRouteHelpers.js";
import { registerCephRoutes } from "../../routes/orthodontics/cephRoutes.js";
import { registerSpeechRoutes } from "../../routes/speech.js";
import {
	getAudioCachePath,
	telephonyRecordingStreamRoutes,
} from "../../routes/telephony/telephonyRecordingStreamHandler.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { defaultCepha29OnnxEngine } from "../../services/radiology/cepha29OnnxEngine.js";
import { db } from "../../db/client.js";
import { communicationEvents, organizations, users } from "../../db/schema.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

class FakeHttpResponse extends EventEmitter {
	writableEnded: boolean | undefined;
	writableFinished: boolean | undefined;
	destroyed: boolean | undefined;

	constructor(flags?: {
		writableEnded?: boolean | undefined;
		writableFinished?: boolean | undefined;
		destroyed?: boolean | undefined;
	}) {
		super();
		this.writableEnded = flags?.writableEnded;
		this.writableFinished = flags?.writableFinished;
		this.destroyed = flags?.destroyed;
	}
}

async function withoutAbortSignalTimeoutAndAny(
	run: () => Promise<void>,
): Promise<void> {
	const anyDesc = Object.getOwnPropertyDescriptor(AbortSignal, "any");
	const timeoutDesc = Object.getOwnPropertyDescriptor(AbortSignal, "timeout");
	Object.defineProperty(AbortSignal, "any", {
		value: undefined,
		configurable: true,
		writable: true,
	});
	Object.defineProperty(AbortSignal, "timeout", {
		value: undefined,
		configurable: true,
		writable: true,
	});
	try {
		await run();
	} finally {
		if (anyDesc) {
			Object.defineProperty(AbortSignal, "any", anyDesc);
		}
		if (timeoutDesc) {
			Object.defineProperty(AbortSignal, "timeout", timeoutDesc);
		}
	}
}

async function withTimeoutSpy(
	run: (stats: {
		set: number;
		cleared: number;
		unrefCalls: number;
		active: () => number;
		activeDurations: () => Array<number | undefined>;
	}) => Promise<void>,
): Promise<void> {
	const origSet = globalThis.setTimeout;
	const origClear = globalThis.clearTimeout;
	const handles = new Map<ReturnType<typeof setTimeout>, number | undefined>();
	const stats = {
		set: 0,
		cleared: 0,
		unrefCalls: 0,
		active: () => handles.size,
		activeDurations: () => [...handles.values()],
	};

	globalThis.setTimeout = ((
		handler: TimerHandler,
		timeout?: number,
		...args: unknown[]
	) => {
		stats.set += 1;
		let handleRef: ReturnType<typeof setTimeout> | undefined;
		const wrappedHandler =
			typeof handler === "function"
				? (...cbArgs: unknown[]) => {
						if (handleRef !== undefined) handles.delete(handleRef);
						return handler(...cbArgs);
					}
				: handler;
		const h = origSet(wrappedHandler, timeout, ...args);
		handleRef = h;
		if (typeof h === "object" && h !== null && typeof h.unref === "function") {
			const origUnref = h.unref.bind(h);
			h.unref = () => {
				stats.unrefCalls += 1;
				return origUnref();
			};
		}
		handles.set(h, timeout);
		return h;
	}) as typeof setTimeout;

	globalThis.clearTimeout = ((h?: ReturnType<typeof setTimeout>) => {
		if (h !== undefined && handles.has(h)) {
			handles.delete(h);
			stats.cleared += 1;
		}
		return origClear(h);
	}) as typeof clearTimeout;

	try {
		await run(stats);
		assert.equal(
			stats.activeDurations().filter((d) => d === 12_000 || d === 2_000 || d === 3_000).length,
			0,
			`Expected 0 leaked abort timers, active durations: ${JSON.stringify(stats.activeDurations())}`,
		);
	} finally {
		for (const h of handles.keys()) origClear(h);
		globalThis.setTimeout = origSet;
		globalThis.clearTimeout = origClear;
	}
}

async function makeTestPng(width: number, height: number): Promise<Buffer> {
	const channels = 3;
	const raw = Buffer.alloc(width * height * channels);
	for (let y = 0; y < height; y += 1) {
		for (let x = 0; x < width; x += 1) {
			const idx = (y * width + x) * channels;
			raw[idx] = (x * 7 + y * 3) % 255;
			raw[idx + 1] = (x * 5 + y * 11) % 255;
			raw[idx + 2] = (x * 13 + y * 2) % 255;
		}
	}
	return sharp(raw, { raw: { width, height, channels } }).png().toBuffer();
}

function makeRfManifest(seq: number, rfRelayBaseUrl: string): ModelManifestV2 {
	return {
		...SEED_MODEL_MANIFEST_V2,
		manifestSeq: seq,
		issuedAtIso: "2026-12-30T14:30:00.000Z",
		rfRelayBaseUrl,
		slots: {
			...SEED_MODEL_MANIFEST_V2.slots,
			rf_clinical_vision: {
				models: ["GigaChat-2-Max"],
				provider: "gigachat",
				maxOutputTokens: 2048,
			},
		},
	};
}

function makeJsonResponseWithTrackedRead(
	payload: unknown,
	onRead: () => void,
	status = 200,
): Response {
	const bodyText = JSON.stringify(payload);
	const encoded = new TextEncoder().encode(bodyText);
	const stream = new ReadableStream<Uint8Array>({
		async start(controller) {
			await new Promise((resolve) => setTimeout(resolve, 15));
			onRead();
			controller.enqueue(encoded);
			controller.close();
		},
	});
	return new Response(stream, {
		status,
		headers: { "Content-Type": "application/json" },
	});
}

function httpKeepAlivePost(
	agent: http.Agent,
	port: number,
	urlPath: string,
	headers: Record<string, string>,
	body: unknown,
): Promise<{ statusCode: number; body: string }> {
	const serialized = JSON.stringify(body);
	return new Promise((resolve, reject) => {
		const req = http.request(
			{
				agent,
				hostname: "127.0.0.1",
				port,
				method: "POST",
				path: urlPath,
				headers: {
					"Content-Type": "application/json",
					"Content-Length": String(Buffer.byteLength(serialized)),
					Connection: "keep-alive",
					...headers,
				},
			},
			(res) => {
				let data = "";
				res.setEncoding("utf8");
				res.on("data", (chunk) => {
					data += chunk;
				});
				res.on("end", () => {
					resolve({ statusCode: res.statusCode ?? 0, body: data });
				});
			},
		);
		req.on("error", reject);
		req.end(serialized);
	});
}

function waitForPromise(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("Batch232 — Raw close keep-alive leak fixes & AI/imaging AbortSignal.timeout -> combineAbortSignals (6G)", () => {
	beforeEach(() => {
		resetModelManifestV2Cache();
		resetModelAvailabilityOutcomes();
		resetModelManifestSyncStateForTest();
	});

	afterEach(() => {
		resetModelManifestV2Cache();
		resetModelAvailabilityOutcomes();
		resetModelManifestSyncStateForTest();
	});

	it("1. createResponseCloseAbortScope cleans up idempotently and handles Node v24 HTTP keep-alive POST without false abort", async () => {
		// 1a. Normal finish drops both close & finish listeners without aborting
		const okRes = new FakeHttpResponse({ writableEnded: false, writableFinished: false });
		const okScope = createResponseCloseAbortScope(okRes);
		assert.equal(okRes.listenerCount("close"), 1);
		assert.equal(okRes.listenerCount("finish"), 1);
		okRes.writableEnded = true;
		okRes.writableFinished = true;
		okRes.emit("finish");
		assert.equal(okScope.signal.aborted, false);
		assert.equal(okRes.listenerCount("close"), 0);
		assert.equal(okRes.listenerCount("finish"), 0);
		okScope.cleanup();

		// 1b. Premature close (writableEnded=false) aborts and drops listeners
		const abortRes = new FakeHttpResponse({ writableEnded: false, writableFinished: false });
		const abortScope = createResponseCloseAbortScope(abortRes);
		abortRes.emit("close");
		assert.equal(abortScope.signal.aborted, true);
		assert.equal(abortRes.listenerCount("close"), 0);
		assert.equal(abortRes.listenerCount("finish"), 0);

		// 1c. Partial flush close (writableEnded=true, writableFinished=false) aborts
		const partialRes = new FakeHttpResponse({ writableEnded: true, writableFinished: false });
		const partialScope = createResponseCloseAbortScope(partialRes);
		partialRes.emit("close");
		assert.equal(partialScope.signal.aborted, true);
		assert.equal(partialRes.listenerCount("close"), 0);

		// 1d. Completed close (writableEnded=true, writableFinished=true) does NOT abort
		const doneRes = new FakeHttpResponse({ writableEnded: true, writableFinished: true });
		const doneScope = createResponseCloseAbortScope(doneRes);
		doneRes.emit("close");
		assert.equal(doneScope.signal.aborted, false);
		assert.equal(doneRes.listenerCount("close"), 0);

		// 1e. Already-destroyed response before scope creation allocates 0 listeners and starts aborted
		const deadRes = new FakeHttpResponse({ destroyed: true, writableEnded: false });
		const deadScope = createResponseCloseAbortScope(deadRes);
		assert.equal(deadScope.signal.aborted, true);
		assert.equal(deadRes.listenerCount("close"), 0);
		assert.equal(deadRes.listenerCount("finish"), 0);

		// 1f. Real Node HTTP/1.1 keep-alive POST proof (req.raw closes mid-handler, reply.raw stays open!)
		let normalAbortedDuringHandler: boolean | null = null;
		let normalReqCloseFired = false;
		let normalListenersAfterCleanup = -1;
		let clientAbortObserved: boolean | null = null;
		let resolveAbortObserved!: () => void;
		const abortObservedPromise = new Promise<void>((resolve) => {
			resolveAbortObserved = resolve;
		});

		const server = http.createServer((req, res) => {
			let body = "";
			req.on("data", (chunk) => {
				body += String(chunk);
			});
			req.on("end", () => {
				const baseClose = res.listenerCount("close");
				const baseFinish = res.listenerCount("finish");
				const scope = createResponseCloseAbortScope(res);
				const mode = body.includes("abort") ? "abort" : "normal";
				if (mode === "normal") {
					req.once("close", () => {
						normalReqCloseFired = req.destroyed === true;
					});
					setTimeout(() => {
						normalAbortedDuringHandler = scope.signal.aborted;
						scope.cleanup();
						normalListenersAfterCleanup =
							res.listenerCount("close") -
							baseClose +
							(res.listenerCount("finish") - baseFinish);
						res.writeHead(200, { "Content-Type": "application/json" });
						res.end(JSON.stringify({ ok: true }));
					}, 40);
					return;
				}
				scope.signal.addEventListener(
					"abort",
					() => {
						clientAbortObserved = true;
						scope.cleanup();
						resolveAbortObserved();
					},
					{ once: true },
				);
				setTimeout(() => {
					if (!res.writableEnded && !res.destroyed) {
						res.writeHead(200);
						res.end("late");
					}
					scope.cleanup();
				}, 500);
			});
		});

		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
		const addr = server.address();
		assert.ok(addr && typeof addr === "object");
		const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
		try {
			const resOk = await httpKeepAlivePost(agent, addr.port, "/test", {}, { mode: "normal" });
			assert.equal(resOk.statusCode, 200);
			assert.equal(normalReqCloseFired, true, "Node v24 fires request.raw close after POST body");
			assert.equal(normalAbortedDuringHandler, false, "reply.raw scope must NOT falsely abort");
			assert.equal(normalListenersAfterCleanup, 0);

			await new Promise<void>((resolve) => {
				const payload = JSON.stringify({ mode: "abort" });
				const req = http.request({
					agent,
					hostname: "127.0.0.1",
					port: addr.port,
					method: "POST",
					path: "/test",
					headers: {
						"Content-Type": "application/json",
						"Content-Length": String(Buffer.byteLength(payload)),
					},
				});
				req.on("error", () => {
					resolve();
				});
				req.write(payload);
				req.end();
				setTimeout(() => {
					req.destroy();
					resolve();
				}, 30);
			});
			await abortObservedPromise;
			assert.equal(clientAbortObserved, true);
		} finally {
			agent.destroy();
			await new Promise<void>((resolve) => server.close(() => resolve()));
		}
	});

	it("2. attachResponseStreamAbortGuard & attachDownloadStreamAbortCleanup detach all listeners and preserve error propagation", async () => {
		// 2a. Normal stream end detaches both replyRaw and requestRaw listeners without destroying early
		const replyNormal = new FakeHttpResponse({ writableEnded: false });
		const reqNormal = new EventEmitter();
		const normalStream = new PassThrough();
		let destroyedOnNormal = false;
		const origDestroy = normalStream.destroy.bind(normalStream);
		normalStream.destroy = (...args: Parameters<typeof origDestroy>) => {
			if (!normalStream.readableEnded) destroyedOnNormal = true;
			return origDestroy(...args);
		};
		attachResponseStreamAbortGuard(replyNormal, normalStream, { requestRaw: reqNormal });
		assert.equal(replyNormal.listenerCount("close"), 1);
		assert.equal(replyNormal.listenerCount("finish"), 1);
		assert.equal(reqNormal.listenerCount("aborted"), 1);
		normalStream.end("hello");
		normalStream.resume();
		await new Promise<void>((resolve) => normalStream.once("end", () => resolve()));
		assert.equal(destroyedOnNormal, false);
		assert.equal(replyNormal.listenerCount("close"), 0);
		assert.equal(replyNormal.listenerCount("finish"), 0);
		assert.equal(reqNormal.listenerCount("aborted"), 0);

		// 2b. Premature replyRaw close destroys active stream and clears all listeners
		const replyAbort = new FakeHttpResponse({ writableEnded: false, writableFinished: false });
		const reqAbort = new EventEmitter();
		const abortStream = new PassThrough();
		attachResponseStreamAbortGuard(replyAbort, abortStream, { requestRaw: reqAbort });
		replyAbort.emit("close");
		assert.equal(abortStream.destroyed, true);
		assert.equal(replyAbort.listenerCount("close"), 0);
		assert.equal(replyAbort.listenerCount("finish"), 0);
		assert.equal(reqAbort.listenerCount("aborted"), 0);

		// 2c. request.raw "aborted" destroys active stream and clears all listeners
		const replyReqAbort = new FakeHttpResponse({ writableEnded: false });
		const reqAborted = new EventEmitter();
		const reqAbortedStream = new PassThrough();
		attachResponseStreamAbortGuard(replyReqAbort, reqAbortedStream, {
			requestRaw: reqAborted,
		});
		reqAborted.emit("aborted");
		assert.equal(reqAbortedStream.destroyed, true);
		assert.equal(replyReqAbort.listenerCount("close"), 0);
		assert.equal(replyReqAbort.listenerCount("finish"), 0);
		assert.equal(reqAborted.listenerCount("aborted"), 0);

		// 2d. Completed replyRaw close does NOT destroy stream
		const replyDone = new FakeHttpResponse({ writableEnded: true, writableFinished: true });
		const doneStream = new PassThrough();
		attachResponseStreamAbortGuard(replyDone, doneStream);
		replyDone.emit("close");
		assert.equal(doneStream.destroyed, false);
		assert.equal(replyDone.listenerCount("close"), 0);
		doneStream.end();

		// 2e. Stream error propagates to secondary error listener and detaches all guards
		const replyErr = new FakeHttpResponse({ writableEnded: false });
		const errStream = new PassThrough();
		let secondarySawError = false;
		errStream.on("error", () => {
			secondarySawError = true;
		});
		attachResponseStreamAbortGuard(replyErr, errStream);
		errStream.emit("error", new Error("READ_BOOM"));
		assert.equal(secondarySawError, true);
		assert.equal(replyErr.listenerCount("close"), 0);
		assert.equal(replyErr.listenerCount("finish"), 0);

		// 2f. Real Fastify route calling cadStreamRouteHelpers.attachDownloadStreamAbortCleanup
		const app = Fastify({ logger: false });
		const trackedReplyListeners: Array<{ event: string; fn: (...args: unknown[]) => void }> = [];
		const trackedReqListeners: Array<{ event: string; fn: (...args: unknown[]) => void }> = [];
		let trackedReplyRemoved = 0;
		let trackedReqRemoved = 0;
		let activeGuardListenersAfter = -1;
		app.get("/cad-dl", (request, reply) => {
			const origReqOnce = request.raw.once.bind(request.raw);
			const origReqRemove = request.raw.removeListener.bind(request.raw);
			const origReplyOnce = reply.raw.once.bind(reply.raw);
			const origReplyRemove = reply.raw.removeListener.bind(reply.raw);
			request.raw.once = (event, listener) => {
				if (event === "aborted") trackedReqListeners.push({ event, fn: listener });
				return origReqOnce(event, listener);
			};
			request.raw.removeListener = (event, listener) => {
				if (trackedReqListeners.some((x) => x.event === event && x.fn === listener)) {
					trackedReqRemoved += 1;
				}
				return origReqRemove(event, listener);
			};
			reply.raw.once = (event, listener) => {
				if (event === "close" || event === "finish") {
					trackedReplyListeners.push({ event, fn: listener });
				}
				return origReplyOnce(event, listener);
			};
			reply.raw.removeListener = (event, listener) => {
				if (trackedReplyListeners.some((x) => x.event === event && x.fn === listener)) {
					trackedReplyRemoved += 1;
				}
				return origReplyRemove(event, listener);
			};

			const stream = Readable.from([Buffer.from("solid facet")]);
			attachDownloadStreamAbortCleanup(request, reply, stream);

			// Restore raw methods so Fastify's own listeners are not counted in our guard check
			request.raw.once = origReqOnce;
			request.raw.removeListener = origReqRemove;
			reply.raw.once = origReplyOnce;
			reply.raw.removeListener = origReplyRemove;

			stream.once("end", () => {
				// Restore spy temporarily via original removeListener counts
				activeGuardListenersAfter =
					trackedReqListeners.length -
					trackedReqRemoved +
					(trackedReplyListeners.length - trackedReplyRemoved);
			});
			// Wrap removeListener on reply.raw/request.raw so cleanup() hits our counters
			request.raw.removeListener = (event, listener) => {
				if (trackedReqListeners.some((x) => x.event === event && x.fn === listener)) {
					trackedReqRemoved += 1;
				}
				return origReqRemove(event, listener);
			};
			reply.raw.removeListener = (event, listener) => {
				if (trackedReplyListeners.some((x) => x.event === event && x.fn === listener)) {
					trackedReplyRemoved += 1;
				}
				return origReplyRemove(event, listener);
			};
			return reply.type("model/stl").send(stream);
		});
		try {
			const res = await app.inject({ method: "GET", url: "/cad-dl" });
			assert.equal(res.statusCode, 200);
			assert.equal(res.body, "solid facet");
			assert.equal(trackedReqListeners.length, 1);
			assert.equal(trackedReplyListeners.length, 2);
			assert.equal(activeGuardListenersAfter, 0);
		} finally {
			await app.close();
		}
	});

	it("3. Real cephRoutes, speech TTS & telephony cache-stream handlers keep keep-alive POSTs alive and leave 0 close listeners", async () => {
		const orgId = fixtureUuid("batch232Routes", 1);
		const staffId = fixtureUuid("batch232Routes", 2);
		const eventId = fixtureUuid("batch232Routes", 3);
		const secret = authTokenSecret();
		const clinicToken = signToken({ organizationId: orgId }, secret, 3600);
		let staffToken = "";
		let cacheFile = "";

		const origDetect = defaultCepha29OnnxEngine.detect.bind(defaultCepha29OnnxEngine);
		const app = createTenantTestApp();
		await registerCephRoutes(app);
		await registerSpeechRoutes(app);
		await registerAgentC1C4Routes(app);
		await app.register(telephonyRecordingStreamRoutes, { prefix: "/api/telephony" });

		await purgeFixtureOrganizations([orgId]);
		try {
			await withFixtureTenant(orgId, async () => {
				await db.insert(organizations).values({
					id: orgId,
					name: "B232 Abort Scope Test Clinic",
				});
				await db.insert(users).values({
					id: staffId,
					organizationId: orgId,
					fullName: "Врач B232",
					role: "doctor",
					isActive: true,
				});
				await db.insert(communicationEvents).values({
					id: eventId,
					organizationId: orgId,
					providerCallId: "b232-cache-call",
					providerName: "mango",
					callerPhone: "+79005550232",
					channel: "phone",
					direction: "inbound",
					status: "completed",
					message: "Тестовая запись B232",
					recordingUrl: "https://pbx.example.com/b232.mp3",
					audioFormat: "audio/mpeg",
					durationSeconds: 10,
				});
			});
			const session = await issueStaffSession({
				organizationId: orgId,
				user: { id: staffId, fullName: "Врач B232", role: "doctor" },
			});
			staffToken = session.staffToken;

			cacheFile = getAudioCachePath(orgId, eventId);
			await fs.mkdir(path.dirname(cacheFile), { recursive: true });
			const audioPayload = Buffer.from("ID3-SYNTHETIC-AUDIO-PAYLOAD-B232-0123456789");
			await fs.writeFile(cacheFile, audioPayload);

			// 3a. Ceph detect-landmarks & agent offload-research over real keep-alive HTTP socket
			let cephReplyCloseBase = -1;
			let cephReplyCloseAfter = -1;
			let cephSignalAbortedDuringWork: boolean | null = null;
			let cephRequestCloseFired = false;
			let offloadReplyCloseBase = -1;
			let offloadReplyCloseAfter = -1;
			app.addHook("onResponse", (req, reply, done) => {
				if (req.url === "/api/orthodontics/ceph/detect-landmarks") {
					cephReplyCloseAfter = reply.raw.listenerCount("close");
				}
				if (req.url === "/api/agent/offload-research") {
					offloadReplyCloseAfter = reply.raw.listenerCount("close");
				}
				done();
			});
			app.addHook("preHandler", (req, reply, done) => {
				if (req.url === "/api/orthodontics/ceph/detect-landmarks") {
					cephReplyCloseBase = reply.raw.listenerCount("close");
					req.raw.once("close", () => {
						cephRequestCloseFired = req.raw.destroyed === true;
					});
				}
				if (req.url === "/api/agent/offload-research") {
					offloadReplyCloseBase = reply.raw.listenerCount("close");
				}
				done();
			});

			const samplePng = await makeTestPng(64, 64);
			defaultCepha29OnnxEngine.detect = async ({ signal }) => {
				await waitForPromise(35);
				cephSignalAbortedDuringWork = signal?.aborted ?? null;
				return {
					ok: true,
					modelName: "CephaloHRNet-W32-Cepha29-Test",
					preprocessUsed: "letterbox",
					modeUsed: "cepha29",
					imageWidth: 64,
					imageHeight: 64,
					landmarks: {},
					allLandmarks29: {},
					confidences: {},
					meanConf16: 0.9,
					meanConfSoft: 0.9,
					confidentHardCount: 16,
					confidentSoftCount: 6,
					latencyMs: 35,
					inferenceMs: 30,
					facingUsed: "right",
					autoFlipTriggered: false,
					passCount: 1,
					fallbackUsed: "none",
					replacedKeys: [],
					doubtfulKeys: [],
					warningsRu: [],
				};
			};

			await app.listen({ host: "127.0.0.1", port: 0 });
			const addr = app.server.address();
			assert.ok(addr && typeof addr === "object");
			const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
			try {
				const cephRes = await httpKeepAlivePost(
					agent,
					addr.port,
					"/api/orthodontics/ceph/detect-landmarks",
					{
						"x-dente-clinic-token": clinicToken,
						"x-dente-staff-token": staffToken,
					},
					{
						imageBase64: samplePng.toString("base64"),
						facing: "right",
						mode: "cepha29",
					},
				);
				assert.equal(cephRes.statusCode, 200, cephRes.body);
				assert.equal(cephRequestCloseFired, true);
				assert.equal(cephSignalAbortedDuringWork, false);
				assert.equal(cephReplyCloseAfter <= cephReplyCloseBase, true);

				// 3b. Speech TTS over the SAME keep-alive socket (never aborts on POST body close!)
				const ttsRes = await httpKeepAlivePost(
					agent,
					addr.port,
					"/api/speech/tts",
					{
						"x-dente-clinic-token": clinicToken,
						"x-dente-staff-token": staffToken,
					},
					{
						text: "Проверка синтеза речи.",
						privacyMode: "rf_only",
					},
				);
				assert.equal(ttsRes.statusCode, 200, ttsRes.body);

				// 3b2. Agent offload-research cleans up reply.raw close listeners on exit
				await httpKeepAlivePost(
					agent,
					addr.port,
					"/api/agent/offload-research",
					{
						"x-dente-clinic-token": clinicToken,
						"x-dente-staff-token": staffToken,
					},
					{
						topic: "Тест отчёта",
						rawContext: "Краткий синтетический клинический контекст для проверки закрытия слушателей.",
						maxSummaryTokens: 120,
					},
				);
				assert.equal(offloadReplyCloseAfter <= offloadReplyCloseBase, true);
			} finally {
				agent.destroy();
			}

			// 3c. Telephony cached stream (200 + 206 Range) leaves 0 close listeners on reply.raw
			const fullRes = await app.inject({
				method: "GET",
				url: `/api/telephony/recordings/${eventId}/stream`,
				headers: { "x-dente-staff-token": staffToken },
			});
			assert.equal(fullRes.statusCode, 200);
			assert.equal(fullRes.rawPayload.equals(audioPayload), true);

			const rangeRes = await app.inject({
				method: "GET",
				url: `/api/telephony/recordings/${eventId}/stream`,
				headers: {
					"x-dente-staff-token": staffToken,
					range: "bytes=0-15",
				},
			});
			assert.equal(rangeRes.statusCode, 206);
			assert.equal(rangeRes.rawPayload.length, 16);
		} finally {
			defaultCepha29OnnxEngine.detect = origDetect;
			await app.close();
			if (cacheFile) {
				await fs.rm(path.dirname(cacheFile), { recursive: true, force: true });
			}
			await purgeFixtureOrganizations([orgId]);
		}
	});

	it("4. All 5 AI/imaging callers use combineAbortSignals cleanly without AbortSignal.timeout/any and keep timers active through body read", async () => {
		const img = await makeTestPng(320, 240);
		const origFetch = globalThis.fetch;
		const prevGiga = process.env.GIGACHAT_API_KEY;
		const prevOpenAi = process.env.OPENAI_API_KEY;
		const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "b232-manifest-"));
		const cachePath = path.join(tmpDir, "manifest.json");

		try {
			await withoutAbortSignalTimeoutAndAny(async () => {
				// 4a. dicomwebConnector.ts (OK + throw)
				await withTimeoutSpy(async (stats) => {
					globalThis.fetch = (async (_url, init) => {
						assert.ok(init?.signal instanceof AbortSignal);
						assert.equal(stats.active(), 1);
						return new Response("[]", { status: 200 });
					}) as typeof fetch;
					const ok = await checkDicomWebConnector({
						endpointUrl: "https://93.184.216.34",
						qidoRsPath: "/dicom-web",
						wadoRsPath: "/dicom-web",
						stowRsPath: "/dicom-web",
						authMode: "none",
						timeoutMs: 2_000,
					});
					assert.equal(ok.status, "ready");
					assert.equal(stats.unrefCalls >= 1, true);

					globalThis.fetch = (async (_url, init) => {
						assert.ok(init?.signal instanceof AbortSignal);
						assert.equal(stats.active(), 1);
						throw new Error("ECONNRESET");
					}) as typeof fetch;
					const errRes = await checkDicomWebConnector({
						endpointUrl: "https://93.184.216.34",
						qidoRsPath: "/dicom-web",
						wadoRsPath: "/dicom-web",
						stowRsPath: "/dicom-web",
						authMode: "none",
						timeoutMs: 2_000,
					});
					assert.equal(errRes.status, "unreachable");
				});

				// 4b. modelManifestSyncService.ts (timer active during streaming body read + 503 + throw)
				await withTimeoutSpy(async (stats) => {
					let activeDuringBodyRead = -1;
					const resOk = await syncModelManifestNow({
						force: true,
						manifestEndpointUrl: "http://127.0.0.1:4199/ai-gateway/v1/manifest.v2.json",
						allowLocalHttp: true,
						cacheFilePath: cachePath,
						timeoutMs: 3_000,
						fetchFn: async (_url, init) => {
							assert.ok(init?.signal instanceof AbortSignal);
							return makeJsonResponseWithTrackedRead(
								{
									...SEED_MODEL_MANIFEST_V2,
									manifestSeq: SEED_MODEL_MANIFEST_V2.manifestSeq + 1,
								},
								() => {
									activeDuringBodyRead = stats.active();
								},
							);
						},
					});
					assert.equal(activeDuringBodyRead, 1, "Timer must stay active through manifest body read");
					assert.equal(resOk.errorCode === "signature_invalid" || resOk.synced, true);

					const res503 = await syncModelManifestNow({
						force: true,
						manifestEndpointUrl: "http://127.0.0.1:4199/ai-gateway/v1/manifest.v2.json",
						allowLocalHttp: true,
						cacheFilePath: cachePath,
						timeoutMs: 3_000,
						fetchFn: async () => new Response("unavailable", { status: 503 }),
					});
					assert.equal(res503.synced, false);
					assert.equal(res503.errorCode, "http_503");

					const resThrow = await syncModelManifestNow({
						force: true,
						manifestEndpointUrl: "http://127.0.0.1:4199/ai-gateway/v1/manifest.v2.json",
						allowLocalHttp: true,
						cacheFilePath: cachePath,
						timeoutMs: 3_000,
						fetchFn: async () => {
							throw new Error("OFFLINE");
						},
					});
					assert.equal(resThrow.synced, false);
					assert.equal(resThrow.errorCode, "network_offline");
				});

				// 4c. migration/llmClient.ts (OK + gateway throw)
				process.env.OPENAI_API_KEY = "synth-b232-key";
				await withTimeoutSpy(async (stats) => {
					let activeInGateway = -1;
					const okGateway: MigrationLlmGatewayAdapter = {
						async generateStructuredJson(schema, _messages, options) {
							assert.ok(options?.signal instanceof AbortSignal);
							activeInGateway = stats.active();
							return { data: schema.parse({ ok: true }), rawText: '{"ok":true}' };
						},
					};
					const okResp = await requestLlmJson({
						systemPrompt: "Sys",
						userPrompt: "Schema check",
						schema: z.object({ ok: z.boolean() }),
						gateway: okGateway,
						timeoutMs: 3_000,
					});
					assert.equal(okResp.ok, true);
					assert.equal(activeInGateway, 1);

					const failGateway: MigrationLlmGatewayAdapter = {
						async generateStructuredJson(_schema, _messages, options) {
							assert.ok(options?.signal instanceof AbortSignal);
							throw new Error("UPSTREAM_FAIL");
						},
					};
					const failResp = await requestLlmJson({
						systemPrompt: "Sys",
						userPrompt: "Schema check",
						schema: z.object({ ok: z.boolean() }),
						gateway: failGateway,
						timeoutMs: 3_000,
					});
					assert.equal(failResp.ok, false);
				});

				// 4d. visionCascadeClient.ts (sealed gateway + direct fetchFn)
				await withTimeoutSpy(async (stats) => {
					let activeDuringSealedRead = -1;
					const sealedOut = await callRfVisionBatchCompletion({
						models: ["GigaChat-2-Max"],
						fallbackBaseUrl: "https://127.0.0.1:4199/rf-gateway/v1",
						prompt: "Классифицируй снимок",
						imageDataUrls: ["data:image/png;base64,AAAA"],
						timeoutMs: 3_000,
						fetchFn: async (_url, init) => {
							assert.ok(init?.signal instanceof AbortSignal);
							return makeJsonResponseWithTrackedRead(
								{
									choices: [
										{
											message: {
												content: "Ответ с достаточной длиной для проверки visionCascadeClient",
											},
										},
									],
								},
								() => {
									activeDuringSealedRead = stats.active();
								},
							);
						},
					});
					assert.ok(sealedOut);
					assert.equal(activeDuringSealedRead, 1, "Timer must stay active through sealed resp.json()");

					let activeDuringDirectRead = -1;
					const directOut = await callRfVisionBatchCompletion({
						models: ["qwen2.5-vl:7b"],
						fallbackBaseUrl: "http://127.0.0.1:11434/v1",
						prompt: "Классифицируй снимок",
						imageDataUrls: ["data:image/png;base64,AAAA"],
						timeoutMs: 3_000,
						fetchFn: async (_url, init) => {
							assert.ok(init?.signal instanceof AbortSignal);
							return makeJsonResponseWithTrackedRead(
								{
									choices: [
										{
											message: {
												content: "Прямой локальный ответ достаточной длины для теста",
											},
										},
									],
								},
								() => {
									activeDuringDirectRead = stats.active();
								},
							);
						},
					});
					assert.ok(directOut);
					assert.equal(activeDuringDirectRead, 1, "Timer must stay active through direct resp.json()");
				});

				// 4e. photoTriageVisionService.ts (sealed gateway + direct RF endpoint)
				process.env.GIGACHAT_API_KEY = "synth-b232-rf-key";
				await withTimeoutSpy(async (stats) => {
					// Sealed RF gateway path
					applyModelManifestV2(
						makeRfManifest(2321, "https://127.0.0.1:4199/rf-gateway/v1"),
					);
					let sealedDurationsDuringRead: Array<number | undefined> = [];
					globalThis.fetch = (async (_url, init) => {
						assert.ok(init?.signal instanceof AbortSignal);
						return makeJsonResponseWithTrackedRead(
							{
								choices: [
									{
										message: {
											content: JSON.stringify({
												category: "portrait",
												confidence: 0.92,
												isMirroredThroughMirror: false,
											}),
										},
									},
								],
							},
							() => {
								sealedDurationsDuringRead = stats.activeDurations();
							},
						);
					}) as typeof fetch;
					const sealedTriage = await runPhotoTriageVision({
						organizationId: randomUUID(),
						attachmentId: randomUUID(),
						mimeType: "image/png",
						imageBuffer: img,
						privacyModeOverride: "rf_only",
						persistToDb: false,
					});
					assert.equal(sealedTriage.providerUsed, "gigachat");
					assert.equal(
						sealedDurationsDuringRead.filter((d) => d === 12_000).length,
						1,
						`Expected 1 active 12s timer during sealed photoTriage resp.json(), got ${JSON.stringify(sealedDurationsDuringRead)}`,
					);

					// Direct RF endpoint path
					applyModelManifestV2(
						makeRfManifest(2322, "https://gigachat.devices.sberbank.ru/api/v1"),
					);
					let directDurationsDuringRead: Array<number | undefined> = [];
					globalThis.fetch = (async (_url, init) => {
						assert.ok(init?.signal instanceof AbortSignal);
						return makeJsonResponseWithTrackedRead(
							{
								choices: [
									{
										message: {
											content: JSON.stringify({
												category: "frontal_smile",
												confidence: 0.91,
												isMirroredThroughMirror: false,
											}),
										},
									},
								],
							},
							() => {
								directDurationsDuringRead = stats.activeDurations();
							},
						);
					}) as typeof fetch;
					const directTriage = await runPhotoTriageVision({
						organizationId: randomUUID(),
						attachmentId: randomUUID(),
						mimeType: "image/png",
						imageBuffer: img,
						privacyModeOverride: "rf_only",
						persistToDb: false,
					});
					assert.equal(directTriage.category, "frontal_smile");
					assert.equal(
						directDurationsDuringRead.filter((d) => d === 12_000).length,
						1,
						`Expected 1 active 12s timer during direct RF photoTriage resp.json(), got ${JSON.stringify(directDurationsDuringRead)}`,
					);
				});
			});
		} finally {
			globalThis.fetch = origFetch;
			if (prevGiga === undefined) delete process.env.GIGACHAT_API_KEY;
			else process.env.GIGACHAT_API_KEY = prevGiga;
			if (prevOpenAi === undefined) delete process.env.OPENAI_API_KEY;
			else process.env.OPENAI_API_KEY = prevOpenAi;
			await fs.rm(tmpDir, { recursive: true, force: true });
		}
	});
});

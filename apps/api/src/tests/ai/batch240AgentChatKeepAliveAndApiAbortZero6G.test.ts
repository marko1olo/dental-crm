/**
 * @file apps/api/src/tests/ai/batch240AgentChatKeepAliveAndApiAbortZero6G.test.ts
 * @description 6G regression & mutation-killing suite for Batch240:
 *   Group A — Node v24 keep-alive `POST`/`SSE` raw close & listener leak fixes:
 *     1. `agentChatRoutes.ts` (`POST /api/agent/chat`, JSON & SSE):
 *        - Never attaches `request.raw.on("close", ...)` (which self-aborts keep-alive POSTs in Node 24).
 *        - Uses `createResponseCloseAbortScope(reply.raw)` and cleans up `reply.raw` listeners
 *          to baseline on JSON completion, SSE completion, and premature client disconnect.
 *        - Real keep-alive `POST /api/agent/chat` returns 200 completed (not cancelled/stopped)
 *          even after `request.raw` has emitted `"close"` with `destroyed === true`.
 *     2. `imagingHelpers.ts` (`createImagingRequestAbortScope`, `createImagingRequestAbortSignal`,
 *        `runAbortableImagingScan`):
 *        - Binds to `reply.raw` when `reply` is supplied; stays alive on keep-alive POST after
 *          `request.raw` closes, aborts on premature `socket.destroy()`, leaves 0 listeners on `reply.raw`.
 *     3. `migrationBundleInteractiveRoutes.ts` (`GET /api/migration/bundles/:bundleId/events`):
 *        - Real PG18 SSE route stays alive if `request.raw` emits `"close"`, streams progress event,
 *          and detaches all `reply.raw`/`request.raw` listeners on `"completed"` or disconnect.
 *   Group B — All 11 API files migrated from `AbortSignal.timeout` to `combineAbortSignals`:
 *     - Executed with BOTH `AbortSignal.timeout` and `AbortSignal.any` removed (`undefined`).
 *     - Verifies timeout timer stays active across streaming body reads / downloads,
 *       calls `clearTimeout` in `finally` (0 leaked timers), and aborts hung requests cleanly.
 *     - Covers: `testerUtils.ts`, `VkApiClient.ts` (3 methods), `clinicPublicLookupService.ts`,
 *       `s3VaultAdapter.ts` (`download` stream, `list`, `delete`, `exists`), `jsonTunnelExecutor.ts`,
 *       `streamingRecordingDownloader.ts`, `telephonyOutboundClients.ts` (Mango/Zadarma/UIS),
 *       and `telephonyTransferClient.ts` (Mango/UIS).
 *
 * SECURITY (Mandate 8af): 100% synthetic fixtures only; ZERO real credentials or PHI.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import http from "node:http";
import { after, describe, it } from "node:test";
import Fastify from "fastify";
import { db } from "../../db/client.js";
import { migrationBundles, organizations, users } from "../../db/schema.js";
import { emitBundleProgress } from "../../migration/bundleProgressBus.js";
import { registerAgentChatRoutes } from "../../routes/agent/agentChatRoutes.js";
import {
	createImagingRequestAbortSignal,
	runAbortableImagingScan,
} from "../../routes/imaging/imagingHelpers.js";
import { registerMigrationBundleInteractiveRoutes } from "../../routes/migrationRoutes/migrationBundleInteractiveRoutes.js";
import { probeHttpEndpointWithTimeout } from "../../routes/settingsV2/testers/testerUtils.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { VkApiClient } from "../../services/bots/VkApiClient.js";
import { fetchDadataClinicSuggestions } from "../../services/clinicPublicLookupService.js";
import { NativeS3Adapter } from "../../services/cloudBackup/s3VaultAdapter.js";
import { processJsonTunnelRequest } from "../../services/cloudRelay/jsonTunnelExecutor.js";
import type { RelayOutboundMessage } from "../../services/cloudRelay/relayTypes.js";
import {
	dispatchMangoCallback,
	dispatchUisCallback,
	dispatchZadarmaCallback,
} from "../../services/telephony/gatewayModules/telephonyOutboundClients.js";
import { transferCall } from "../../services/telephony/gatewayModules/telephonyTransferClient.js";
import { withDownloadedRecordingFile } from "../../services/telephony/streamingRecordingDownloader.js";
import { outboundCircuitBreakerRegistry } from "../../lib/outboundCircuitBreaker.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { closeAllTenantTestApps, createTenantTestApp } from "../support/tenantTestApp.js";

const ORG_ID = fixtureUuid("batch240-agent-keepalive", 1);
const STAFF_ID = fixtureUuid("batch240-agent-keepalive", 2);
const BUNDLE_ID = fixtureUuid("batch240-agent-keepalive", 3);

async function withoutAbortSignalTimeoutAndAny<T>(
	run: () => Promise<T>,
): Promise<T> {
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
		return await run();
	} finally {
		if (anyDesc) {
			Object.defineProperty(AbortSignal, "any", anyDesc);
		}
		if (timeoutDesc) {
			Object.defineProperty(AbortSignal, "timeout", timeoutDesc);
		}
	}
}

interface TimeoutSpyStats {
	set: number;
	cleared: number;
	unrefCalls: number;
	active: () => number;
	activeDurations: () => Array<number | undefined>;
	triggerAllMatching: (durationMs: number) => number;
}

async function withTimeoutSpy<T>(
	run: (stats: TimeoutSpyStats) => Promise<T>,
): Promise<T> {
	const origSet = globalThis.setTimeout;
	const origClear = globalThis.clearTimeout;
	const entries = new Map<
		ReturnType<typeof setTimeout>,
		{ duration: number | undefined; cb: (() => void) | null }
	>();
	const stats: TimeoutSpyStats = {
		set: 0,
		cleared: 0,
		unrefCalls: 0,
		active: () => entries.size,
		activeDurations: () => [...entries.values()].map((e) => e.duration),
		triggerAllMatching: (durationMs: number) => {
			let fired = 0;
			for (const [handle, entry] of [...entries.entries()]) {
				if (entry.duration === durationMs && entry.cb) {
					entries.delete(handle);
					origClear(handle);
					fired += 1;
					entry.cb();
				}
			}
			return fired;
		},
	};

	globalThis.setTimeout = ((
		handler: TimerHandler,
		timeout?: number,
		...args: unknown[]
	) => {
		stats.set += 1;
		let handleRef: ReturnType<typeof setTimeout> | undefined;
		const cb =
			typeof handler === "function"
				? () => {
						handler(...args);
					}
				: null;
		const wrappedHandler =
			typeof handler === "function"
				? (...cbArgs: unknown[]) => {
						if (handleRef !== undefined) entries.delete(handleRef);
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
		entries.set(h, { duration: timeout, cb });
		return h;
	}) as typeof setTimeout;

	globalThis.clearTimeout = ((h?: ReturnType<typeof setTimeout>) => {
		if (h !== undefined && entries.has(h)) {
			entries.delete(h);
			stats.cleared += 1;
		}
		return origClear(h);
	}) as typeof clearTimeout;

	try {
		const result = await run(stats);
		assert.equal(
			entries.size,
			0,
			`Expected 0 leaked timers, active durations: ${JSON.stringify(stats.activeDurations())}`,
		);
		return result;
	} finally {
		for (const h of entries.keys()) origClear(h);
		globalThis.setTimeout = origSet;
		globalThis.clearTimeout = origClear;
	}
}

function makeDelayedBodyResponse(
	body: string | Uint8Array,
	contentType: string,
	onBeforeRead: () => void,
	status = 200,
): Response {
	const bytes = typeof body === "string" ? new TextEncoder().encode(body) : body;
	const stream = new ReadableStream<Uint8Array>({
		async start(controller) {
			await new Promise((resolve) => {
				const t = setTimeout(resolve, 10);
				t.unref?.();
			});
			onBeforeRead();
			controller.enqueue(bytes);
			controller.close();
		},
	});
	return new Response(stream, {
		status,
		headers: { "Content-Type": contentType },
	});
}

function makeDelayedBodyResponseNoOuterTimer(
	body: string | Uint8Array,
	contentType: string,
	onBeforeRead: () => void,
	status = 200,
): Response {
	const bytes = typeof body === "string" ? new TextEncoder().encode(body) : body;
	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			queueMicrotask(() => {
				onBeforeRead();
				controller.enqueue(bytes);
				controller.close();
			});
		},
	});
	return new Response(stream, {
		status,
		headers: { "Content-Type": contentType },
	});
}

function httpKeepAlivePost(
	agent: http.Agent,
	port: number,
	urlPath: string,
	headers: Record<string, string>,
	body: unknown,
): Promise<{ statusCode: number; headers: http.IncomingHttpHeaders; body: string }> {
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
					resolve({
						statusCode: res.statusCode ?? 0,
						headers: res.headers,
						body: data,
					});
				});
			},
		);
		req.on("error", reject);
		req.end(serialized);
	});
}

function makeHungFetch(
	capturedSignals: AbortSignal[],
	onStarted?: () => void,
): typeof fetch {
	return (_input: string | URL | Request, init?: RequestInit) =>
		new Promise<Response>((_resolve, reject) => {
			onStarted?.();
			const signal = init?.signal;
			if (signal) {
				capturedSignals.push(signal);
				if (signal.aborted) {
					reject(signal.reason ?? new Error("aborted"));
					return;
				}
				signal.addEventListener(
					"abort",
					() => {
						reject(signal.reason ?? new Error("aborted"));
					},
					{ once: true },
				);
			}
		});
}

describe("Batch240 — AgentChat keep-alive close, imaging/migration SSE, and API AbortSignal.timeout zero (6G)", () => {
	after(async () => {
		await closeAllTenantTestApps();
		await purgeFixtureOrganizations([ORG_ID]);
	});

	it("1. POST /api/agent/chat (JSON & SSE) stays alive on Node v24 keep-alive POST and leaves reply.raw listeners at baseline", async () => {
		const secret = authTokenSecret();
		const clinicToken = signToken({ organizationId: ORG_ID }, secret, 3600);
		await purgeFixtureOrganizations([ORG_ID]);
		await withFixtureTenant(ORG_ID, async () => {
			await db.insert(organizations).values({
				id: ORG_ID,
				name: "B240 Agent KeepAlive Clinic",
			});
			await db.insert(users).values({
				id: STAFF_ID,
				organizationId: ORG_ID,
				fullName: "Врач B240",
				role: "owner",
				isActive: true,
			});
		});
		const session = await issueStaffSession({
			organizationId: ORG_ID,
			user: { id: STAFF_ID, fullName: "Врач B240", role: "owner" },
		});

		const app = createTenantTestApp();
		let reqRawOnCloseCalls = 0;
		const replyListeners = new Map<
			string,
			{
				url: string;
				closeBefore: number;
				finishBefore: number;
				closeAfter: number;
				finishAfter: number;
				remainingClose: string[];
				remainingFinish: string[];
			}
		>();
		app.addHook("onRequest", (request, reply, done) => {
			if (request.url.startsWith("/api/agent/chat")) {
				const origOn = request.raw.on.bind(request.raw);
				request.raw.on = ((event: string | symbol, listener: (...args: unknown[]) => void) => {
					if (event === "close") reqRawOnCloseCalls += 1;
					return origOn(event, listener);
				}) as typeof request.raw.on;
				replyListeners.set(String(request.id), {
					url: request.url,
					closeBefore: reply.raw.listenerCount("close"),
					finishBefore: reply.raw.listenerCount("finish"),
					closeAfter: -1,
					finishAfter: -1,
					remainingClose: [],
					remainingFinish: [],
				});
			}
			done();
		});
		app.addHook("onResponse", (request, reply, done) => {
			const entry = replyListeners.get(String(request.id));
			if (entry) {
				entry.closeAfter = reply.raw.listenerCount("close");
				entry.finishAfter = reply.raw.listenerCount("finish");
				entry.remainingClose = reply.raw
					.listeners("close")
					.map((fn) => `${fn.name || "anon"}:${fn.toString().slice(0, 80)}`);
				entry.remainingFinish = reply.raw
					.listeners("finish")
					.map((fn) => `${fn.name || "anon"}:${fn.toString().slice(0, 80)}`);
			}
			done();
		});
		await app.register(registerAgentChatRoutes);
		await app.listen({ host: "127.0.0.1", port: 0 });
		const addr = app.server.address();
		assert.ok(addr && typeof addr === "object");
		const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
		const headers = {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: session.staffToken,
		};

		try {
			// 1a. Keep-alive JSON POST
			const jsonRes = await httpKeepAlivePost(agent, addr.port, "/api/agent/chat", headers, {
				messages: [{ role: "user", content: "Привет, проверь связь" }],
				sessionId: randomUUID(),
				stream: false,
				interactionMode: "chat",
				fallbackToDeterministicAgent: true,
			});
			assert.equal(jsonRes.statusCode, 200, `JSON body: ${jsonRes.body}`);
			const parsedJson: unknown = JSON.parse(jsonRes.body);
			assert.ok(parsedJson && typeof parsedJson === "object" && "runId" in parsedJson);

			// 1b. Keep-alive SSE POST on the SAME socket
			const sseRes = await httpKeepAlivePost(agent, addr.port, "/api/agent/chat", headers, {
				messages: [{ role: "user", content: "Потоковая проверка связи" }],
				sessionId: randomUUID(),
				stream: true,
				interactionMode: "chat",
				fallbackToDeterministicAgent: true,
			});
			assert.equal(sseRes.statusCode, 200, `SSE body: ${sseRes.body}`);
			assert.match(String(sseRes.headers["content-type"] ?? ""), /text\/event-stream/);
			assert.match(sseRes.body, /event:\s*run_started/);
			assert.match(sseRes.body, /event:\s*done/);

			assert.equal(
				reqRawOnCloseCalls,
				0,
				"agentChatRoutes must NEVER attach request.raw.on('close', ...)",
			);
			assert.equal(replyListeners.size, 2);
			for (const entry of replyListeners.values()) {
				assert.equal(
					entry.closeAfter,
					entry.closeBefore,
					`reply.raw 'close' listener leaked (url=${entry.url}, remaining=${JSON.stringify(entry.remainingClose)})`,
				);
				assert.ok(
					entry.finishAfter <= entry.finishBefore,
					`reply.raw 'finish' listener count grew (${entry.finishBefore} -> ${entry.finishAfter})`,
				);
				assert.equal(
					entry.remainingFinish.some((label) => label.startsWith("cleanup:")),
					false,
					`reply.raw 'finish' cleanup listener leaked (${JSON.stringify(entry.remainingFinish)})`,
				);
			}
		} finally {
			agent.destroy();
			await app.close();
		}
	});

	it("2. runAbortableImagingScan & createImagingRequestAbortSignal bind to reply.raw on keep-alive POST and abort on socket destroy", async () => {
		const app = Fastify({ logger: false });
		let reqDestroyedBeforeWork = false;
		let signalAbortedDuringWork = true;
		let compatSignalAbortedDuringWork = true;
		let reqCloseCalls = 0;
		let closeBefore = -1;
		let closeAfter = -1;
		let finishBefore = -1;
		let finishAfter = -1;
		let abortSignalObserved: AbortSignal | null = null;
		let markStarted: (() => void) | null = null;
		const startedPromise = new Promise<void>((resolve) => {
			markStarted = resolve;
		});

		app.post("/imaging-keepalive", async (request, reply) => {
			const origOn = request.raw.on.bind(request.raw);
			const origOnce = request.raw.once.bind(request.raw);
			request.raw.on = ((ev: string | symbol, fn: (...args: unknown[]) => void) => {
				if (ev === "close") reqCloseCalls += 1;
				return origOn(ev, fn);
			}) as typeof request.raw.on;
			request.raw.once = ((ev: string | symbol, fn: (...args: unknown[]) => void) => {
				if (ev === "close") reqCloseCalls += 1;
				return origOnce(ev, fn);
			}) as typeof request.raw.once;
			closeBefore = reply.raw.listenerCount("close");
			finishBefore = reply.raw.listenerCount("finish");
			const result = await runAbortableImagingScan(request, reply, async ({ signal }) => {
				await new Promise((resolve) => setImmediate(resolve));
				reqDestroyedBeforeWork = request.raw.destroyed;
				signalAbortedDuringWork = signal.aborted;
				return { ok: true };
			});
			closeAfter = reply.raw.listenerCount("close");
			finishAfter = reply.raw.listenerCount("finish");
			return result;
		});

		app.post("/imaging-compat-signal", async (request, reply) => {
			const compat = createImagingRequestAbortSignal(request, reply);
			await new Promise((resolve) => setImmediate(resolve));
			compatSignalAbortedDuringWork = compat.aborted;
			return { aborted: compat.aborted };
		});

		app.post("/imaging-disconnect", (request, reply) =>
			runAbortableImagingScan(request, reply, async ({ signal }) => {
				abortSignalObserved = signal;
				markStarted?.();
				await new Promise<void>((resolve) => {
					const timer = setTimeout(resolve, 2000);
					timer.unref?.();
					signal.addEventListener("abort", () => {
						clearTimeout(timer);
						resolve();
					});
				});
				return { aborted: signal.aborted };
			}),
		);

		await app.listen({ host: "127.0.0.1", port: 0 });
		const addr = app.server.address();
		assert.ok(addr && typeof addr === "object");
		const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
		try {
			const res = await httpKeepAlivePost(agent, addr.port, "/imaging-keepalive", {}, { scan: true });
			assert.equal(res.statusCode, 200);
			assert.equal(reqDestroyedBeforeWork, true, "Node 24 must have closed request.raw after POST body");
			assert.equal(signalAbortedDuringWork, false);
			assert.equal(reqCloseCalls, 0);
			assert.equal(closeAfter, closeBefore);
			assert.equal(finishAfter, finishBefore);

			const compatRes = await httpKeepAlivePost(agent, addr.port, "/imaging-compat-signal", {}, { scan: true });
			assert.equal(compatRes.statusCode, 200);
			assert.equal(compatSignalAbortedDuringWork, false);

			// Real client socket destroy must trigger abort()
			const disconnectReq = http.request({
				hostname: "127.0.0.1",
				port: addr.port,
				method: "POST",
				path: "/imaging-disconnect",
				headers: { "Content-Type": "application/json", "Content-Length": "2" },
			});
			disconnectReq.on("error", () => {
				// Expected when client destroys the socket intentionally.
			});
			disconnectReq.write("{}");
			disconnectReq.end();
			await startedPromise;
			disconnectReq.destroy();

			const deadline = Date.now() + 1000;
			const observed = abortSignalObserved as AbortSignal | null;
			while (observed && !observed.aborted && Date.now() < deadline) {
				await new Promise((resolve) => setTimeout(resolve, 10));
			}
			assert.ok(observed !== null);
			assert.equal(observed.aborted, true, "Client socket destroy must abort reply.raw scope");
		} finally {
			agent.destroy();
			await app.close();
		}
	});

	it("3. migrationBundleInteractiveRoutes SSE ignores request.raw 'close' and cleans up all listeners on completion", async () => {
		const secret = authTokenSecret();
		const clinicToken = signToken({ organizationId: ORG_ID }, secret, 3600);
		await purgeFixtureOrganizations([ORG_ID]);
		await withFixtureTenant(ORG_ID, async () => {
			await db.insert(organizations).values({
				id: ORG_ID,
				name: "B240 Migration SSE Clinic",
			});
			await db.insert(users).values({
				id: STAFF_ID,
				organizationId: ORG_ID,
				fullName: "Владелец B240",
				role: "owner",
				isActive: true,
			});
			await db.insert(migrationBundles).values({
				id: BUNDLE_ID,
				organizationId: ORG_ID,
				title: "B240 Bundle",
				connectorKind: "file_bundle",
				status: "running",
			});
		});
		const session = await issueStaffSession({
			organizationId: ORG_ID,
			user: { id: STAFF_ID, fullName: "Владелец B240", role: "owner" },
		});

		const app = createTenantTestApp();
		let reqRawCloseAttached = 0;
		let reqRawAbortedAfter = -1;
		let replyRawCloseAfter = -1;
		let replyRawFinishAfter = -1;
		let replyRawCloseAtEndCall = -1;
		let replyRawFinishAtEndCall = -1;
		let capturedReqRaw: http.IncomingMessage | null = null;
		let capturedReplyRaw: http.ServerResponse | null = null;
		let reqAbortedBefore = -1;
		let replyCloseBefore = -1;
		let replyFinishBefore = -1;

		app.addHook("onRequest", (request, reply, done) => {
			if (request.url.includes(`/api/migration/bundles/${BUNDLE_ID}/events`)) {
				capturedReqRaw = request.raw;
				capturedReplyRaw = reply.raw;
				reqAbortedBefore = request.raw.listenerCount("aborted");
				replyCloseBefore = reply.raw.listenerCount("close");
				replyFinishBefore = reply.raw.listenerCount("finish");
				const origEnd = reply.raw.end.bind(reply.raw);
				reply.raw.end = ((...args: unknown[]) => {
					replyRawCloseAtEndCall = reply.raw.listenerCount("close");
					replyRawFinishAtEndCall = reply.raw.listenerCount("finish");
					return (origEnd as (...a: unknown[]) => http.ServerResponse)(...args);
				}) as typeof reply.raw.end;
				const origOn = request.raw.on.bind(request.raw);
				const origOnce = request.raw.once.bind(request.raw);
				request.raw.on = ((ev: string | symbol, fn: (...args: unknown[]) => void) => {
					if (ev === "close") reqRawCloseAttached += 1;
					return origOn(ev, fn);
				}) as typeof request.raw.on;
				request.raw.once = ((ev: string | symbol, fn: (...args: unknown[]) => void) => {
					if (ev === "close") reqRawCloseAttached += 1;
					return origOnce(ev, fn);
				}) as typeof request.raw.once;
			}
			done();
		});
		await app.register(registerMigrationBundleInteractiveRoutes);
		await app.listen({ host: "127.0.0.1", port: 0 });
		const addr = app.server.address();
		assert.ok(addr && typeof addr === "object");

		try {
			const sseResult = await new Promise<string>((resolve, reject) => {
				let rawData = "";
				const req = http.request(
					{
						hostname: "127.0.0.1",
						port: addr.port,
						method: "GET",
						path: `/api/migration/bundles/${BUNDLE_ID}/events`,
						headers: {
							[CLINIC_TOKEN_HEADER]: clinicToken,
							[STAFF_TOKEN_HEADER]: session.staffToken,
							Accept: "text/event-stream",
						},
					},
					(res) => {
						res.setEncoding("utf8");
						let emitted = false;
						res.on("data", (chunk: string) => {
							rawData += chunk;
							if (!emitted && rawData.includes("event: snapshot")) {
								emitted = true;
								// Simulate Node v24 request.raw close right after headers/body consumption.
								capturedReqRaw?.emit("close");
								setImmediate(() => {
									emitBundleProgress({
										bundleId: BUNDLE_ID,
										type: "progress",
										status: "running",
										phaseTitle: "Импорт",
										completedTables: 1,
										totalTables: 2,
										processedRows: 10,
										totalRows: 20,
										currentSourceKey: "patients",
										percent: 50,
										balanced: null,
										errorMessage: null,
										emittedAtIso: new Date().toISOString(),
									});
									emitBundleProgress({
										bundleId: BUNDLE_ID,
										type: "completed",
										status: "completed",
										phaseTitle: "Готово",
										completedTables: 2,
										totalTables: 2,
										processedRows: 20,
										totalRows: 20,
										currentSourceKey: null,
										percent: 100,
										balanced: true,
										errorMessage: null,
										emittedAtIso: new Date().toISOString(),
									});
								});
							}
						});
						res.on("end", () => {
							reqRawAbortedAfter = capturedReqRaw?.listenerCount("aborted") ?? -1;
							replyRawCloseAfter = capturedReplyRaw?.listenerCount("close") ?? -1;
							replyRawFinishAfter = capturedReplyRaw?.listenerCount("finish") ?? -1;
							resolve(rawData);
						});
					},
				);
				req.on("error", reject);
				req.end();
			});

			assert.match(sseResult, /event: snapshot/);
			assert.match(sseResult, /event: progress/);
			assert.match(sseResult, /event: completed/);
			assert.equal(reqRawCloseAttached, 0, "migration SSE must not attach request.raw close listener");
			assert.equal(
				replyRawCloseAtEndCall,
				replyCloseBefore,
				"responseAbortScope.cleanup() must detach reply.raw 'close' BEFORE reply.raw.end()",
			);
			assert.equal(
				replyRawFinishAtEndCall,
				replyFinishBefore,
				"cleanup() must detach reply.raw 'finish' listeners BEFORE reply.raw.end()",
			);
			assert.equal(reqRawAbortedAfter, reqAbortedBefore);
			assert.equal(replyRawCloseAfter, replyCloseBefore);
			assert.equal(replyRawFinishAfter, replyFinishBefore);
		} finally {
			await app.close();
		}
	});

	it("4. Group B callers run cleanly without AbortSignal.timeout/any, clearTimeout after body read, and abort on timeout", async () => {
		const origFetch = globalThis.fetch;
		const origMangoKey = process.env.MANGO_API_KEY;
		const origMangoSalt = process.env.MANGO_API_SALT;
		const origMangoExt = process.env.MANGO_DEFAULT_EXTENSION;
		const origUisKey = process.env.UIS_API_KEY;
		const origAmiSecret = process.env.ASTERISK_AMI_SECRET;
		const origAmiHost = process.env.ASTERISK_AMI_HOST;
		const origAsteriskHost = process.env.ASTERISK_HOST;

		try {
			await withoutAbortSignalTimeoutAndAny(async () => {
				// 4a. testerUtils.probeHttpEndpointWithTimeout (slow body + timeout)
				outboundCircuitBreakerRegistry.reset("b240-tester");
				await withTimeoutSpy(async (stats) => {
					let activeDuringRead = 0;
					const res = await probeHttpEndpointWithTimeout({
						circuitKey: "b240-tester",
						url: new URL("https://tester.example.test/ping"),
						fetchFn: async () =>
							makeDelayedBodyResponseNoOuterTimer(
								"pong",
								"text/plain",
								() => {
									activeDuringRead = stats.active();
								},
							),
					});
					assert.equal(res.ok, true);
					if (res.ok) assert.equal(res.bodyText, "pong");
					assert.ok(activeDuringRead >= 1, "testerUtils timer must stay active during body read");
					assert.ok(stats.cleared >= 1);
				});

				await withTimeoutSpy(async (stats) => {
					const signals: AbortSignal[] = [];
					const res = await probeHttpEndpointWithTimeout({
						circuitKey: "b240-tester-to",
						url: new URL("https://tester.example.test/hang"),
						fetchFn: makeHungFetch(signals, () => {
							queueMicrotask(() => {
								stats.triggerAllMatching(5000);
							});
						}),
					});
					assert.equal(res.ok, false);
					if (!res.ok) assert.equal(res.code, "TIMEOUT_5S");
					assert.equal(signals[0]?.aborted, true);
				});

				// 4b. VkApiClient (getGroupById, getUserProfile, sendMessage)
				await withTimeoutSpy(async (stats) => {
					const activeReads: number[] = [];
					globalThis.fetch = (async (input: string | URL | Request) => {
						const url = String(input);
						if (url.includes("groups.getById")) {
							return makeDelayedBodyResponseNoOuterTimer(
								JSON.stringify({ response: { groups: [{ id: 101, name: "B240", screen_name: "b240" }] } }),
								"application/json",
								() => activeReads.push(stats.active()),
							);
						}
						if (url.includes("users.get")) {
							return makeDelayedBodyResponseNoOuterTimer(
								JSON.stringify({ response: [{ id: 7, first_name: "Иван", last_name: "Тестов" }] }),
								"application/json",
								() => activeReads.push(stats.active()),
							);
						}
						return makeDelayedBodyResponseNoOuterTimer(
							JSON.stringify({ response: 55 }),
							"application/json",
							() => activeReads.push(stats.active()),
						);
					}) as typeof fetch;

					const group = await VkApiClient.getGroupById("101", "synthetic-vk-token");
					const user = await VkApiClient.getUserProfile("synthetic-vk-token", "7");
					const sent = await VkApiClient.sendMessage("synthetic-vk-token", 7, "Тест");
					assert.equal(group.id, 101);
					assert.equal(user.id, 7);
					assert.equal(sent.messageId, 55);
					assert.deepEqual(
						activeReads.map((n) => n >= 1),
						[true, true, true],
					);
					assert.equal(stats.cleared, 3);
				});

				await withTimeoutSpy(async (stats) => {
					const signals: AbortSignal[] = [];
					globalThis.fetch = makeHungFetch(signals, () => {
						queueMicrotask(() => {
							stats.triggerAllMatching(8000);
						});
					});
					await assert.rejects(
						() => VkApiClient.sendMessage("synthetic-vk-token", 7, "Тест"),
						/TimeoutError/,
					);
					assert.equal(signals[0]?.aborted, true);
				});

				// 4c. clinicPublicLookupService.fetchDadataClinicSuggestions
				await withTimeoutSpy(async (stats) => {
					let activeDuringRead = 0;
					globalThis.fetch = (async () =>
						makeDelayedBodyResponseNoOuterTimer(
							JSON.stringify({
								suggestions: [
									{
										value: "ООО Тест",
										data: {
											inn: "7707083893",
											kpp: "773601001",
											name: { short_with_opf: "ООО Тест" },
										},
									},
								],
							}),
							"application/json",
							() => {
								activeDuringRead = stats.active();
							},
						)) as typeof fetch;

					const out = await fetchDadataClinicSuggestions(
						{ inn: "7707083893" },
						"7707083893",
						"synthetic-dadata-key",
					);
					assert.equal(out.status, "ready");
					assert.equal(out.suggestions.length, 1);
					assert.ok(activeDuringRead >= 1);
					assert.equal(stats.cleared, 1);
				});

				await withTimeoutSpy(async (stats) => {
					const signals: AbortSignal[] = [];
					globalThis.fetch = makeHungFetch(signals, () => {
						queueMicrotask(() => {
							stats.triggerAllMatching(4500);
						});
					});
					const out = await fetchDadataClinicSuggestions(
						{ inn: "7707083893" },
						"7707083893",
						"synthetic-dadata-key",
					);
					assert.equal(out.status, "error");
					assert.equal(signals[0]?.aborted, true);
				});

				// 4d. NativeS3Adapter (download stream, list, delete, exists, 404 cleanup)
				await withTimeoutSpy(async (stats) => {
					const adapter = new NativeS3Adapter({
						endpoint: "http://127.0.0.1:9000",
						bucket: "b240-bucket",
						accessKeyId: "ak",
						secretAccessKey: "sk",
						region: "ru-1",
						forcePathStyle: true,
						requestTimeoutMs: 5000,
					});
					let activeDuringStreamRead = 0;
					let activeDuringListRead = 0;
					globalThis.fetch = (async (_url, init) => {
						const method = init?.method ?? "GET";
						if (method === "GET" && String(_url).includes("list-type=2")) {
							return makeDelayedBodyResponseNoOuterTimer(
								"<ListBucketResult><Contents><Key>a.bak</Key><LastModified>2026-12-01T00:00:00Z</LastModified><Size>5</Size></Contents></ListBucketResult>",
								"application/xml",
								() => {
									activeDuringListRead = stats.active();
								},
							);
						}
						if (method === "GET" && String(_url).includes("missing.bak")) {
							return new Response("not found", { status: 404 });
						}
						if (method === "GET") {
							return makeDelayedBodyResponseNoOuterTimer(
								"hello-s3",
								"application/octet-stream",
								() => {
									activeDuringStreamRead = stats.active();
								},
							);
						}
						return new Response("", { status: 200 });
					}) as typeof fetch;

					const dlStream = await adapter.download("obj.bak");
					assert.ok(
						stats.active() >= 1,
						"S3 download timer must stay active while returned stream is still unread/open",
					);
					const chunks: Buffer[] = [];
					for await (const chunk of dlStream) {
						activeDuringStreamRead = stats.active();
						chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
					}
					const buf = Buffer.concat(chunks);
					assert.equal(buf.toString("utf8"), "hello-s3");
					assert.ok(activeDuringStreamRead >= 1, "S3 download timer must stay active during stream read");
					assert.equal(stats.active(), 0, "S3 download timer must clear once stream finishes");

					await assert.rejects(() => adapter.download("missing.bak"), /HTTP 404/);
					const items = await adapter.list("a");
					assert.equal(items.length, 1);
					assert.ok(activeDuringListRead >= 1);
					await adapter.delete("obj.bak");
					assert.equal(await adapter.exists("obj.bak"), true);
					assert.equal(stats.cleared, 5);
				});

				// 4e. jsonTunnelExecutor.processJsonTunnelRequest (text + binary + timeout 502)
				await withTimeoutSpy(async (stats) => {
					const sent: RelayOutboundMessage[] = [];
					const activeReads: number[] = [];
					globalThis.fetch = (async (input) => {
						if (String(input).includes("model.bin")) {
							return makeDelayedBodyResponseNoOuterTimer(
								new Uint8Array([1, 2, 3, 4]),
								"application/octet-stream",
								() => activeReads.push(stats.active()),
							);
						}
						return makeDelayedBodyResponseNoOuterTimer(
							'{"ok":true}',
							"application/json",
							() => activeReads.push(stats.active()),
						);
					}) as typeof fetch;

					const ctx = {
						config: {
							clinicId: "clinic-b240",
							relayUrl: "wss://relay.example.test",
							relaySecret: "synthetic-secret",
							localBaseUrl: "http://127.0.0.1:4199",
							requestTimeoutMs: 4200,
						},
						app: undefined,
						sendMessage: (msg: RelayOutboundMessage) => sent.push(msg),
					};
					await processJsonTunnelRequest(ctx, {
						type: "HTTP_REQUEST",
						id: "req-text",
						clinicId: "clinic-b240",
						method: "GET",
						url: "/api/lab/portal/test",
						headers: {},
					});
					await processJsonTunnelRequest(ctx, {
						type: "HTTP_REQUEST",
						id: "req-bin",
						clinicId: "clinic-b240",
						method: "GET",
						url: "/api/lab/portal/model.bin",
						headers: {},
					});
					assert.equal(sent.length, 2);
					assert.equal(sent[0]?.type, "HTTP_RESPONSE");
					if (sent[0]?.type === "HTTP_RESPONSE") assert.equal(sent[0].body, '{"ok":true}');
					if (sent[1]?.type === "HTTP_RESPONSE") assert.equal(sent[1].isBase64, true);
					assert.deepEqual(
						activeReads.map((n) => n >= 1),
						[true, true],
					);
					assert.equal(stats.cleared, 2);
				});

				await withTimeoutSpy(async (stats) => {
					const sent: RelayOutboundMessage[] = [];
					const signals: AbortSignal[] = [];
					globalThis.fetch = makeHungFetch(signals, () => {
						queueMicrotask(() => {
							stats.triggerAllMatching(4200);
						});
					});
					await processJsonTunnelRequest(
						{
							config: {
								clinicId: "clinic-b240",
								relayUrl: "wss://relay.example.test",
								relaySecret: "synthetic-secret",
								localBaseUrl: "http://127.0.0.1:4199",
								requestTimeoutMs: 4200,
							},
							app: undefined,
							sendMessage: (msg: RelayOutboundMessage) => sent.push(msg),
						},
						{
							type: "HTTP_REQUEST",
							id: "req-to",
							clinicId: "clinic-b240",
							method: "GET",
							url: "/api/lab/portal/hang",
							headers: {},
						},
					);
					assert.equal(sent[0]?.type === "HTTP_RESPONSE" ? sent[0].statusCode : 0, 502);
					assert.equal(signals[0]?.aborted, true);
				});

				// 4f. streamingRecordingDownloader.withDownloadedRecordingFile
				outboundCircuitBreakerRegistry.reset("telephony_recording:b240");
				await withTimeoutSpy(async (stats) => {
					let activeDuringRead = 0;
					const result = await withDownloadedRecordingFile(
						{
							recordingUrl: "https://pbx.example.test/call.mp3",
							provider: "b240",
							timeoutMs: 3200,
							skipSsrfValidation: true,
							fetchFn: async () =>
								makeDelayedBodyResponse(
									new Uint8Array([0x49, 0x44, 0x33, 0x04]),
									"audio/mpeg",
									() => {
										activeDuringRead = stats.active();
									},
								),
						},
						async (downloaded) => downloaded,
					);
					assert.equal(result.ok, true);
					if (result.ok) assert.equal(result.byteSize, 4);
					assert.ok(activeDuringRead >= 1);
				});

				// 4g. telephonyOutboundClients (Mango, Zadarma, UIS) & telephonyTransferClient (Mango, UIS)
				await withTimeoutSpy(async (stats) => {
					const activeReads: number[] = [];
					globalThis.fetch = (async () =>
						makeDelayedBodyResponseNoOuterTimer(
							JSON.stringify({ status: "success", result: "ok" }),
							"application/json",
							() => activeReads.push(stats.active()),
						)) as typeof fetch;

					const mango = await dispatchMangoCallback({
						callId: "c1",
						apiKey: "k",
						apiSalt: "s",
						phone: "+79005550101",
						extension: "101",
					});
					const zadarma = await dispatchZadarmaCallback({
						callId: "c2",
						apiKey: "k",
						apiSecret: "s",
						phone: "+79005550101",
						extension: "101",
					});
					const uis = await dispatchUisCallback({
						callId: "c3",
						apiKey: "k",
						phone: "+79005550101",
						extension: "101",
						employeeId: 42,
					});
					assert.equal(mango.success, true);
					assert.equal(zadarma.success, true);
					assert.equal(uis.success, true);

					delete process.env.ASTERISK_AMI_SECRET;
					delete process.env.ASTERISK_AMI_HOST;
					delete process.env.ASTERISK_HOST;
					process.env.MANGO_API_KEY = "mk";
					process.env.MANGO_API_SALT = "ms";
					process.env.MANGO_DEFAULT_EXTENSION = "101";
					const mangoTransfer = await transferCall({
						organizationId: ORG_ID,
						callId: "call-1",
						targetExtensionOrPhone: "102",
						transferType: "blind",
					});
					assert.equal(mangoTransfer.success, true);

					delete process.env.MANGO_API_KEY;
					delete process.env.MANGO_API_SALT;
					process.env.UIS_API_KEY = "uk";
					const uisTransfer = await transferCall({
						organizationId: ORG_ID,
						callId: "12345",
						targetExtensionOrPhone: "102",
						transferType: "blind",
					});
					assert.equal(uisTransfer.success, true);
					assert.ok(activeReads.length >= 6);
					assert.ok(activeReads.every((n) => n >= 1));
					assert.ok(stats.cleared >= 7);
				});
			});
		} finally {
			globalThis.fetch = origFetch;
			if (origMangoKey === undefined) delete process.env.MANGO_API_KEY;
			else process.env.MANGO_API_KEY = origMangoKey;
			if (origMangoSalt === undefined) delete process.env.MANGO_API_SALT;
			else process.env.MANGO_API_SALT = origMangoSalt;
			if (origMangoExt === undefined) delete process.env.MANGO_DEFAULT_EXTENSION;
			else process.env.MANGO_DEFAULT_EXTENSION = origMangoExt;
			if (origUisKey === undefined) delete process.env.UIS_API_KEY;
			else process.env.UIS_API_KEY = origUisKey;
			if (origAmiSecret === undefined) delete process.env.ASTERISK_AMI_SECRET;
			else process.env.ASTERISK_AMI_SECRET = origAmiSecret;
			if (origAmiHost === undefined) delete process.env.ASTERISK_AMI_HOST;
			else process.env.ASTERISK_AMI_HOST = origAmiHost;
			if (origAsteriskHost === undefined) delete process.env.ASTERISK_HOST;
			else process.env.ASTERISK_HOST = origAsteriskHost;
		}
	});
});

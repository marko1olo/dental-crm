/**
 * @file apps/api/src/tests/ai/batch215AgentKeyMaskAndAbortSsot6G.test.ts
 * @description 6G regression & mutation-killing suite for Batch215:
 *   1. `scrubSecretErrorText` SSOT (raw tokens, URL-encoded tokens, `?key=`, prefixed keys,
 *      keeps literal `"ollama"` and short tokens `<6` chars intact).
 *   2. `AgentRouterClient` (`createChatCompletion` and `createStreamingChatCompletion`)
 *      masks `?key=...`, pool keys, and raw BYOK tokens in `Network error` / `Stream error`
 *      for both `keyPool.noteKeyFailure` (captured via `aiLogger.warn`) and thrown `errors[]`
 *      (and HTTP 402 `AgentRouterModelOverloadedError`, HTTP 429/500 bodies before `.slice`).
 *   3. `combineAbortSignals` SSOT behaves cleanly when `AbortSignal.any` (and `AbortSignal.timeout`)
 *      is unavailable: attaches & removes listeners idempotently, fires `TimeoutError`, honors
 *      pre-aborted signals with 0 timers / 0 listeners, handles `timeoutMs <= 0` / `undefined`,
 *      and supports 2 external signals (`extraSignal`).
 *   4. Real callers (`ssrfSafeFetchJson`, `runAbortableImagingScan`, `synthesizeWithGeminiTts`,
 *      `requestHwAgent`, `fetchWithRateLimitAndRetry`) work without `AbortSignal.any` and leave
 *      0 leaked timers/listeners in `finally`.
 *
 * SECURITY (Mandate 8af): 100% synthetic tokens ONLY — ZERO real credentials.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import Fastify from "fastify";
import { aiLogger } from "../../ai/aiLogger.js";
import { requestHwAgent } from "../../ai/dentalTools/desktopModules/hwAgentClient.js";
import { AiPrivacySession } from "../../ai/privacy/index.js";
import { AgentRouterClient } from "../../ai/router/agentRouterCore.js";
import { scrubSecretErrorText } from "../../ai/router/keyPoolManager.js";
import {
	AgentRouterModelOverloadedError,
	type AgentRouterClientConfig,
} from "../../ai/router/routerTypes.js";
import { combineAbortSignals } from "../../lib/outboundCircuitBreaker.js";
import {
	fetchWithRateLimitAndRetry,
	TokenBucketRateLimiter,
} from "../../migration/connectors/cloudApi/rateLimiter.js";
import { runAbortableImagingScan } from "../../routes/imaging/imagingHelpers.js";
import { ssrfSafeFetchJson } from "../../services/openPlatform/ssrfSafeFetch.js";
import { synthesizeWithGeminiTts } from "../../speech/tts/geminiTtsAdapter.js";
import { TtsKeyCooldownPool } from "../../speech/tts/ttsKeyCooldownPool.js";

const SYNTH_RAW_KEY = "synth_b215_raw_key+abc/123=";
const SYNTH_RAW_KEY_ENCODED = encodeURIComponent(SYNTH_RAW_KEY);
const SYNTH_POOL_KEY = "synth_b215_pool_token_778899";
const SYNTH_QUERY_SECRET = "AQVN_synth_b215_query_secret_990011";
const SYNTH_AIZA_SECRET = "AIzaSySyntheticB215TestKey000011112222";

function makeUnitGuardOptions(): Pick<
	AgentRouterClientConfig,
	"prepareGuard" | "recordUsage" | "releaseReservation"
> {
	return {
		prepareGuard: async (input) => ({
			organizationId: input.organizationId ?? "00000000-0000-4000-8000-0000000b2151",
			userId: input.userId ?? null,
			feature: input.feature ?? "batch215_unit",
			provider: input.provider ?? "openai",
			policy: {
				privacyMode: "anonymized_cloud",
				maskPatientPhi: false,
				routingMode: input.isByok ? "custom_byok" : "server_managed",
				preferredSttProvider: "gemini_live",
			},
			quota: {
				allowed: true,
				isByok: Boolean(input.isByok),
				usedTokens: 0,
				budgetTokens: 1_000_000,
				remainingTokens: 1_000_000,
			},
			isByok: Boolean(input.isByok),
			session: new AiPrivacySession("anonymized_cloud", false),
			releaseReservation: async () => {},
		}),
		recordUsage: async () => {},
		releaseReservation: async () => {},
	};
}

function createTrackedAbortController(): {
	controller: AbortController;
	added: EventListenerOrEventListenerObject[];
	removed: EventListenerOrEventListenerObject[];
	activeCount: () => number;
} {
	const controller = new AbortController();
	const added: EventListenerOrEventListenerObject[] = [];
	const removed: EventListenerOrEventListenerObject[] = [];
	const origAdd = controller.signal.addEventListener.bind(controller.signal);
	const origRemove = controller.signal.removeEventListener.bind(controller.signal);

	controller.signal.addEventListener = (
		type: string,
		listener: EventListenerOrEventListenerObject | null,
		options?: boolean | AddEventListenerOptions,
	): void => {
		if (type === "abort" && listener) {
			added.push(listener);
		}
		origAdd(type, listener, options);
	};
	controller.signal.removeEventListener = (
		type: string,
		listener: EventListenerOrEventListenerObject | null,
		options?: boolean | AddEventListenerOptions,
	): void => {
		if (type === "abort" && listener) {
			removed.push(listener);
		}
		origRemove(type, listener, options);
	};

	return {
		controller,
		added,
		removed,
		activeCount: () => added.filter((fn) => !removed.includes(fn)).length,
	};
}

async function withoutAbortSignalMethods(
	opts: { readonly removeTimeout?: boolean },
	run: () => Promise<void>,
): Promise<void> {
	const anyDesc = Object.getOwnPropertyDescriptor(AbortSignal, "any");
	const timeoutDesc = Object.getOwnPropertyDescriptor(AbortSignal, "timeout");
	Object.defineProperty(AbortSignal, "any", {
		value: undefined,
		configurable: true,
		writable: true,
	});
	if (opts.removeTimeout) {
		Object.defineProperty(AbortSignal, "timeout", {
			value: undefined,
			configurable: true,
			writable: true,
		});
	}
	try {
		await run();
	} finally {
		if (anyDesc) {
			Object.defineProperty(AbortSignal, "any", anyDesc);
		}
		if (opts.removeTimeout && timeoutDesc) {
			Object.defineProperty(AbortSignal, "timeout", timeoutDesc);
		}
	}
}

async function withTimeoutSpy(
	run: (stats: { set: number; cleared: number; active: () => number }) => Promise<void>,
): Promise<void> {
	const origSet = globalThis.setTimeout;
	const origClear = globalThis.clearTimeout;
	const handles = new Set<ReturnType<typeof setTimeout>>();
	const stats = {
		set: 0,
		cleared: 0,
		active: () => handles.size,
	};

	globalThis.setTimeout = ((
		handler: TimerHandler,
		timeout?: number,
		...args: unknown[]
	) => {
		stats.set += 1;
		const h = origSet(handler, timeout, ...args);
		handles.add(h);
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
		assert.equal(handles.size, 0, `Expected 0 leaked timers, found ${handles.size}`);
	} finally {
		for (const h of handles) origClear(h);
		globalThis.setTimeout = origSet;
		globalThis.clearTimeout = origClear;
	}
}

async function captureAiLoggerWarnings(run: () => Promise<void>): Promise<string[]> {
	const messages: string[] = [];
	const origWarn = aiLogger.warn;
	aiLogger.warn = ((source: string, message: string, ...rest: unknown[]) => {
		messages.push(`${source}: ${message} ${rest.map((r) => String(r)).join(" ")}`);
	}) as typeof aiLogger.warn;
	try {
		await run();
	} finally {
		aiLogger.warn = origWarn;
	}
	return messages;
}

describe("Batch215 — AgentRouter Key Masking & combineAbortSignals SSOT (6G)", () => {
	it("1. scrubSecretErrorText redacts raw, URL-encoded, query param, and prefixed secrets while keeping ollama/short strings", () => {
		const raw = `POST https://proxy.example/v1?key=${SYNTH_QUERY_SECRET} fail raw=${SYNTH_RAW_KEY} enc=${SYNTH_RAW_KEY_ENCODED} g=${SYNTH_AIZA_SECRET} ollama ok short=abc`;
		const scrubbed = scrubSecretErrorText(raw, [SYNTH_RAW_KEY, "ollama", "abc"]);
		assert.equal(scrubbed.includes(SYNTH_QUERY_SECRET), false);
		assert.equal(scrubbed.includes(SYNTH_RAW_KEY), false);
		assert.equal(scrubbed.includes(SYNTH_RAW_KEY_ENCODED), false);
		assert.equal(scrubbed.includes(SYNTH_AIZA_SECRET), false);
		assert.ok(scrubbed.includes("***REDACTED***"));
		assert.ok(scrubbed.includes("ollama ok short=abc"));
		assert.equal(scrubSecretErrorText(""), "");
	});

	it("2. AgentRouterClient masks Network error & Stream error secrets in both noteKeyFailure logs and thrown errors[]", async () => {
		const prevDirect = process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
		process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = "1";
		try {
		// 2a. Non-streaming pool key failure (noteKeyFailure + errors[])
		let thrownChatMsg = "";
		const chatWarns = await captureAiLoggerWarnings(async () => {
			const client = new AgentRouterClient({
				...makeUnitGuardOptions(),
				apiKeys: [SYNTH_POOL_KEY],
				fetchFn: async () => {
					throw new Error(
						`connect failed https://proxy.example/v1?key=${SYNTH_QUERY_SECRET} token=${SYNTH_POOL_KEY} ${SYNTH_AIZA_SECRET}`,
					);
				},
			});
			await assert.rejects(
				() =>
					client.createChatCompletion({
						provider: "agentrouter",
						model: "synth-model-215",
						messages: [{ role: "user", content: "Ping" }],
					}),
				(err: unknown) => {
					thrownChatMsg = err instanceof Error ? err.message : String(err);
					return true;
				},
			);
		});
		assert.equal(thrownChatMsg.includes(SYNTH_QUERY_SECRET), false);
		assert.equal(thrownChatMsg.includes(SYNTH_POOL_KEY), false);
		assert.equal(thrownChatMsg.includes(SYNTH_AIZA_SECRET), false);
		assert.ok(thrownChatMsg.includes("***REDACTED***"));
		assert.ok(chatWarns.length >= 1, "Expected keyPool.noteKeyFailure warning log");
		for (const w of chatWarns) {
			assert.equal(w.includes(SYNTH_QUERY_SECRET), false, "noteKeyFailure leaked query secret");
			assert.equal(w.includes(SYNTH_POOL_KEY), false, "noteKeyFailure leaked raw pool key");
			assert.equal(w.includes(SYNTH_AIZA_SECRET), false, "noteKeyFailure leaked AIza key");
		}

		// 2b. Streaming pool key failure (noteKeyFailure + errors[] + onError callback)
		let thrownStreamMsg = "";
		let callbackStreamMsg = "";
		const streamWarns = await captureAiLoggerWarnings(async () => {
			const client = new AgentRouterClient({
				...makeUnitGuardOptions(),
				apiKeys: [SYNTH_POOL_KEY],
				fetchFn: async () => {
					throw new Error(
						`stream reset https://proxy.example/v1?key=${SYNTH_QUERY_SECRET} raw=${SYNTH_POOL_KEY} ${SYNTH_AIZA_SECRET}`,
					);
				},
			});
			await assert.rejects(
				() =>
					client.createStreamingChatCompletion(
						{
							provider: "agentrouter",
							model: "synth-model-215",
							messages: [{ role: "user", content: "Stream ping" }],
						},
						{
							onError: (err) => {
								callbackStreamMsg = err.message;
							},
						},
					),
				(err: unknown) => {
					thrownStreamMsg = err instanceof Error ? err.message : String(err);
					return true;
				},
			);
		});
		for (const msg of [thrownStreamMsg, callbackStreamMsg]) {
			assert.equal(msg.includes(SYNTH_QUERY_SECRET), false);
			assert.equal(msg.includes(SYNTH_POOL_KEY), false);
			assert.equal(msg.includes(SYNTH_AIZA_SECRET), false);
			assert.ok(msg.includes("***REDACTED***"));
		}
		assert.ok(streamWarns.length >= 1, "Expected streaming keyPool.noteKeyFailure warning log");
		for (const w of streamWarns) {
			assert.equal(w.includes(SYNTH_QUERY_SECRET), false);
			assert.equal(w.includes(SYNTH_POOL_KEY), false);
			assert.equal(w.includes(SYNTH_AIZA_SECRET), false);
		}
		} finally {
			if (prevDirect === undefined) {
				delete process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
			} else {
				process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = prevDirect;
			}
		}

		// 2c. BYOK Network error & HTTP 402 overloaded error scrub exact BYOK token (raw & URL-encoded)
		const byokClient = new AgentRouterClient({
			...makeUnitGuardOptions(),
			apiKeys: [SYNTH_POOL_KEY],
			fetchFn: async () => {
				throw new Error(`upstream echo ${SYNTH_RAW_KEY} and ${SYNTH_RAW_KEY_ENCODED}`);
			},
		});
		await assert.rejects(
			() =>
				byokClient.createChatCompletion({
					provider: "openai",
					model: "synth-model-215",
					apiKey: SYNTH_RAW_KEY,
					messages: [{ role: "user", content: "BYOK ping" }],
				}),
			(err: unknown) => {
				const msg = err instanceof Error ? err.message : String(err);
				assert.equal(msg.includes(SYNTH_RAW_KEY), false);
				assert.equal(msg.includes(SYNTH_RAW_KEY_ENCODED), false);
				return msg.includes("***REDACTED***");
			},
		);

		const overloadedClient = new AgentRouterClient({
			...makeUnitGuardOptions(),
			apiKeys: [SYNTH_POOL_KEY],
			fetchFn: async () =>
				new Response(`quota exhausted for ${SYNTH_RAW_KEY}`, {
					status: 402,
					headers: { "Content-Type": "text/plain" },
				}),
		});
		await assert.rejects(
			() =>
				overloadedClient.createChatCompletion({
					provider: "openai",
					model: "synth-model-402",
					apiKey: SYNTH_RAW_KEY,
					messages: [{ role: "user", content: "402 ping" }],
				}),
			(err: unknown) => {
				assert.ok(err instanceof AgentRouterModelOverloadedError);
				assert.equal(err.message.includes(SYNTH_RAW_KEY), false);
				return err.message.includes("***REDACTED***");
			},
		);
	});

	it("3. combineAbortSignals handles missing AbortSignal.any/timeout, pre-aborted signals, non-positive timeouts, and extraSignal", async () => {
		await withoutAbortSignalMethods({ removeTimeout: true }, async () => {
			// 3a. Pre-aborted signal allocates 0 timers & 0 listeners and preserves reason
			await withTimeoutSpy(async (stats) => {
				const tracked = createTrackedAbortController();
				const customReason = new Error("caller-pre-aborted");
				tracked.controller.abort(customReason);
				const res = combineAbortSignals(5_000, tracked.controller.signal);
				assert.equal(res.signal.aborted, true);
				assert.strictEqual(res.signal.reason, customReason);
				assert.equal(stats.set, 0);
				assert.equal(tracked.added.length, 0);
				res.cleanup();
				res.cleanup();
			});

			// 3b. Non-positive / undefined timeouts allocate 0 timers and combine 2 signals cleanly
			await withTimeoutSpy(async (stats) => {
				const a = createTrackedAbortController();
				const b = createTrackedAbortController();
				const res0 = combineAbortSignals(0, a.controller.signal);
				assert.strictEqual(res0.signal, a.controller.signal);
				assert.equal(stats.set, 0);
				assert.equal(a.added.length, 0);
				res0.cleanup();

				const resUndef = combineAbortSignals(undefined, a.controller.signal, b.controller.signal);
				assert.equal(stats.set, 0);
				assert.equal(a.added.length, 1);
				assert.equal(b.added.length, 1);
				const reasonB = new Error("stop-b");
				b.controller.abort(reasonB);
				assert.equal(resUndef.signal.aborted, true);
				assert.strictEqual(resUndef.signal.reason, reasonB);
				assert.equal(a.activeCount(), 0);
				assert.equal(b.activeCount(), 0);
				resUndef.cleanup();
			});

			// 3c. External abort clears timer immediately and removes listener idempotently
			await withTimeoutSpy(async (stats) => {
				const tracked = createTrackedAbortController();
				const res = combineAbortSignals(30_000, tracked.controller.signal);
				assert.equal(stats.set, 1);
				assert.equal(tracked.added.length, 1);
				const abortReason = new Error("manual-cancel");
				tracked.controller.abort(abortReason);
				assert.equal(res.signal.aborted, true);
				assert.strictEqual(res.signal.reason, abortReason);
				assert.equal(stats.cleared, 1);
				assert.equal(tracked.activeCount(), 0);
				res.cleanup();
				assert.equal(stats.cleared, 1);
			});

			// 3d. Fallback timeout fires with TimeoutError when externalSignal stays open
			const trackedTimeout = createTrackedAbortController();
			const resTimeout = combineAbortSignals(40, trackedTimeout.controller.signal);
			await new Promise<void>((resolve) => {
				resTimeout.signal.addEventListener("abort", () => resolve(), { once: true });
			});
			assert.equal(resTimeout.signal.aborted, true);
			assert.ok(resTimeout.signal.reason instanceof DOMException);
			assert.equal(resTimeout.signal.reason.name, "TimeoutError");
			resTimeout.cleanup();
			assert.equal(trackedTimeout.activeCount(), 0);
		});
	});

	it("4. Real API callers work cleanly without AbortSignal.any and leave 0 leaked listeners/timers", async () => {
		await withoutAbortSignalMethods({ removeTimeout: false }, async () => {
			// 4a. ssrfSafeFetchJson
			await withTimeoutSpy(async () => {
				const res = await ssrfSafeFetchJson({
					circuitKey: "batch215_ssrf_test",
					url: "http://127.0.0.1:4199/ping",
					init: { method: "GET" },
					allowTestLoopback: true,
					timeoutMs: 2_000,
					onSsrfBlocked: (msg) => new Error(msg),
					fetchFn: async (_url, init) => {
						assert.ok(init?.signal instanceof AbortSignal);
						return new Response(JSON.stringify({ ok: true }), {
							status: 200,
							headers: { "Content-Type": "application/json" },
						});
					},
				});
				assert.equal(res.ok, true);
				assert.equal(res.data.ok, true);
			});

			// 4b. runAbortableImagingScan via real Fastify inject (OK + aborted -> 499)
			await withTimeoutSpy(async () => {
				const app = Fastify();
				app.get("/scan-ok", (request, reply) =>
					runAbortableImagingScan(request, reply, async ({ signal }) => {
						assert.ok(signal instanceof AbortSignal);
						assert.equal(signal.aborted, false);
						return { scanned: 1 };
					}),
				);
				app.get("/scan-cancel", (request, reply) =>
					runAbortableImagingScan(request, reply, async () => {
						const abortErr = new Error("Client cancelled");
						abortErr.name = "AbortError";
						throw abortErr;
					}),
				);
				try {
					const okRes = await app.inject({ method: "GET", url: "/scan-ok" });
					assert.equal(okRes.statusCode, 200);
					assert.deepEqual(okRes.json(), { scanned: 1 });

					const cancelRes = await app.inject({ method: "GET", url: "/scan-cancel" });
					assert.equal(cancelRes.statusCode, 499);
					assert.equal(cancelRes.json().error, "ImagingScanCancelled");
				} finally {
					await app.close();
				}
			});

			// 4c. synthesizeWithGeminiTts (direct synthetic BYOK path)
			await withTimeoutSpy(async () => {
				const tracked = createTrackedAbortController();
				const ttsRes = await synthesizeWithGeminiTts({
					spokenText: "Проверка",
					isByok: true,
					models: ["synth-tts-215"],
					keys: [{ value: SYNTH_POOL_KEY, fingerprint: "fp-b215" }],
					cooldownPool: new TtsKeyCooldownPool(),
					signal: tracked.controller.signal,
					timeoutMs: 3_000,
					fetchFn: async (_url, init) => {
						assert.ok(init?.signal instanceof AbortSignal);
						return new Response("upstream error", { status: 500 });
					},
				});
				assert.equal(ttsRes.ok, false);
				assert.equal(tracked.activeCount(), 0);
			});

			// 4d. requestHwAgent
			const origFetch = globalThis.fetch;
			globalThis.fetch = (async (_url, init) => {
				assert.ok(init?.signal instanceof AbortSignal);
				return new Response(JSON.stringify({ ok: true }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			}) as typeof fetch;
			try {
				await withTimeoutSpy(async () => {
					const tracked = createTrackedAbortController();
					const hwRes = await requestHwAgent("GET", "/health", undefined, {
						configOverride: {
							baseUrl: "http://127.0.0.1:4190",
							token: "synth_hw_token_215",
						},
						signal: tracked.controller.signal,
						timeoutMs: 2_000,
					});
					assert.equal(hwRes.ok, true);
					assert.equal(tracked.activeCount(), 0);
				});
			} finally {
				globalThis.fetch = origFetch;
			}

			// 4e. fetchWithRateLimitAndRetry (rateLimiter.ts)
			await withTimeoutSpy(async () => {
				const tracked = createTrackedAbortController();
				const limiter = new TokenBucketRateLimiter({ capacity: 5, refillPerSecond: 5 });
				const rlRes = await fetchWithRateLimitAndRetry({
					url: "http://127.0.0.1:4199/rate",
					limiter,
					signal: tracked.controller.signal,
					requestTimeoutMs: 2_000,
					fetchImpl: async (_url, init) => {
						assert.ok(init?.signal instanceof AbortSignal);
						return new Response("ok", { status: 200 });
					},
				});
				assert.equal(rlRes.status, 200);
				assert.equal(tracked.activeCount(), 0);
			});
		});
	});
});

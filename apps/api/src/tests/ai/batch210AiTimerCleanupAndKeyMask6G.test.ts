/**
 * batch210AiTimerCleanupAndKeyMask6G.test.ts
 *
 * 6G regression & mutation-killing suite for Batch210:
 * 1. `validateGeminiApiKeyLive` clears its timeout handle in `finally` on OK, HTTP error, and fetch throw,
 *    and masks echoed secret tokens (both arbitrary synthetic tokens and prefixed keys) before slicing.
 * 2. `validateUniversalApiKeyLive` clears its timeout handle in `finally` across ALL providers
 *    (`yandexgpt`, `gigachat` [OAuth + completion], `ollama`, `anthropic`, `openai`, `openrouter`,
 *    `deepseek`, `groq`, generic custom) and masks `errBody` and caught `error.message` (plus GigaChat
 *    resolved OAuth bearer token) before slicing.
 * 3. `AgentRouterClient` (`createChatCompletion` and `createStreamingChatCompletion`) cleans up
 *    its fallback `onExternalAbort` listener via `removeEventListener("abort", ...)` when
 *    `AbortSignal.any` is unavailable, and honors pre-aborted signals cleanly.
 *
 * SECURITY (Mandate 8af): 100% synthetic tokens ONLY — ZERO real credentials.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AiPrivacySession } from "../../ai/privacy/index.js";
import { AgentRouterClient } from "../../ai/router/agentRouterCore.js";
import {
	validateGeminiApiKeyLive,
	validateUniversalApiKeyLive,
} from "../../ai/router/modelAdapters.js";
import { clearGigaChatTokenCache } from "../../ai/router/rfProviderAdapters.js";
import type { AgentRouterClientConfig } from "../../ai/router/routerTypes.js";

const SYNTH_SECRET = "synth_secret_token_batch210_998877";
const SYNTH_GC_ACCESS = "synth_secret_token_gc_oauth_445566";
const SYNTH_PREFIXED_KEY = "sk-synth-mask-only-000011112222";

async function withTimerSpy(
	run: (counts: { set: number; cleared: number }) => Promise<void>,
): Promise<void> {
	const origSetTimeout = globalThis.setTimeout;
	const origClearTimeout = globalThis.clearTimeout;
	const activeHandles = new Set<ReturnType<typeof setTimeout>>();
	const counts = { set: 0, cleared: 0 };

	const spySetTimeout: typeof setTimeout = ((
		handler: TimerHandler,
		timeout?: number,
		...args: unknown[]
	) => {
		if (timeout === 8000) {
			counts.set += 1;
			const handle = origSetTimeout(handler, timeout, ...args);
			activeHandles.add(handle);
			return handle;
		}
		return origSetTimeout(handler, timeout, ...args);
	}) as typeof setTimeout;

	const spyClearTimeout: typeof clearTimeout = ((handle?: ReturnType<typeof setTimeout>) => {
		if (handle !== undefined && activeHandles.has(handle)) {
			activeHandles.delete(handle);
			counts.cleared += 1;
		}
		return origClearTimeout(handle);
	}) as typeof clearTimeout;

	globalThis.setTimeout = spySetTimeout;
	globalThis.clearTimeout = spyClearTimeout;
	try {
		await run(counts);
		assert.equal(
			activeHandles.size,
			0,
			`Expected 0 leaked 8000ms timer handles, found ${activeHandles.size}`,
		);
	} finally {
		for (const handle of activeHandles) {
			origClearTimeout(handle);
		}
		globalThis.setTimeout = origSetTimeout;
		globalThis.clearTimeout = origClearTimeout;
	}
}

function makeUnitGuardOptions(): Pick<
	AgentRouterClientConfig,
	"prepareGuard" | "recordUsage" | "releaseReservation"
> {
	return {
		prepareGuard: async (input) => ({
			organizationId: input.organizationId ?? "00000000-0000-4000-8000-0000000b2101",
			userId: input.userId ?? null,
			feature: input.feature ?? "batch210_unit",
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
		options?: boolean | EventListenerOptions,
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

async function withoutAbortSignalAny(run: () => Promise<void>): Promise<void> {
	const descriptor = Object.getOwnPropertyDescriptor(AbortSignal, "any");
	Object.defineProperty(AbortSignal, "any", {
		value: undefined,
		configurable: true,
		writable: true,
	});
	try {
		await run();
	} finally {
		if (descriptor) {
			Object.defineProperty(AbortSignal, "any", descriptor);
		}
	}
}

describe("Batch210 — AI Validator Timer Cleanup, Secret Masking & AbortListener Cleanup (6G)", () => {
	it("1. validateGeminiApiKeyLive clears timeout on fetch throw and masks secret tokens in HTTP body & thrown error", async () => {
		await withTimerSpy(async (counts) => {
			const throwRes = await validateGeminiApiKeyLive(
				SYNTH_SECRET,
				async () => {
					throw new Error(`network fail with ${SYNTH_SECRET} and ${SYNTH_PREFIXED_KEY}`);
				},
				"synth-gemini-model",
			);
			assert.equal(throwRes.valid, false);
			assert.equal(counts.set, 1);
			assert.equal(counts.cleared, 1);
			assert.equal(throwRes.error?.includes(SYNTH_SECRET), false);
			assert.equal(throwRes.error?.includes("synth-mask-only"), false);

			// Secret straddling 150-char slice boundary MUST be scrubbed before .slice(0, 150)
			const boundaryBody = `${"x".repeat(130)}${SYNTH_SECRET}`;
			const httpRes = await validateGeminiApiKeyLive(
				SYNTH_SECRET,
				async () =>
					new Response(boundaryBody, {
						status: 401,
						headers: { "Content-Type": "text/plain" },
					}),
				"synth-gemini-model",
			);
			assert.equal(httpRes.valid, false);
			assert.equal(counts.set, 2);
			assert.equal(counts.cleared, 2);
			assert.equal(httpRes.error?.includes("synth_secret_token"), false);
			assert.ok(httpRes.error?.includes("***REDACTED***"));
		});
	});

	it("2. validateUniversalApiKeyLive clears timeout and masks secrets across all providers", async () => {
		const prevMode = process.env.DENTE_DEPLOYMENT_MODE;
		process.env.DENTE_DEPLOYMENT_MODE = "on_prem";
		try {
		clearGigaChatTokenCache();
		const providers: Array<{ provider: string; baseUrl?: string }> = [
			{ provider: "yandexgpt" },
			{ provider: "gigachat" },
			{ provider: "ollama", baseUrl: "http://127.0.0.1:11434/v1" },
			{ provider: "anthropic" },
			{ provider: "openai" },
			{ provider: "openrouter" },
			{ provider: "deepseek" },
			{ provider: "groq" },
			{ provider: "future_custom", baseUrl: "https://api.future-custom.example/v1" },
		];

		for (const { provider, baseUrl } of providers) {
			clearGigaChatTokenCache();
			await withTimerSpy(async (counts) => {
				// Case A: thrown fetch error echoing raw secret + prefixed key
				const throwRes = await validateUniversalApiKeyLive(
					provider,
					SYNTH_SECRET,
					"synth-model-210",
					baseUrl,
					async () => {
						throw new Error(`boom ${SYNTH_SECRET} ${SYNTH_PREFIXED_KEY}`);
					},
				);
				assert.equal(throwRes.valid, false, `${provider} throw must fail`);
				assert.equal(counts.set, 1, `${provider} throw must arm 1 timeout`);
				assert.equal(counts.cleared, 1, `${provider} throw must clear timeout in finally`);
				assert.equal(
					throwRes.error?.includes(SYNTH_SECRET),
					false,
					`${provider} thrown error leaked raw synthetic secret`,
				);
				assert.equal(
					throwRes.error?.includes("synth-mask-only"),
					false,
					`${provider} thrown error leaked prefixed key`,
				);

				// Case B: HTTP 401 error body echoing raw secret near slice boundary (+ bearer token for GigaChat)
				clearGigaChatTokenCache();
				const httpRes = await validateUniversalApiKeyLive(
					provider,
					SYNTH_SECRET,
					"synth-model-210",
					baseUrl,
					async (url) => {
						if (provider === "gigachat" && String(url).includes("/oauth")) {
							return new Response(
								JSON.stringify({
									access_token: SYNTH_GC_ACCESS,
									expires_at: Date.now() + 30 * 60_000,
								}),
								{ status: 200, headers: { "Content-Type": "application/json" } },
							);
						}
						const text =
							provider === "gigachat"
								? `auth denied: ${SYNTH_GC_ACCESS} and ${SYNTH_SECRET}`
								: `${"a".repeat(135)}${SYNTH_SECRET} ${SYNTH_PREFIXED_KEY}`;
						return new Response(text, {
							status: 401,
							headers: { "Content-Type": "text/plain" },
						});
					},
				);
				assert.equal(httpRes.valid, false, `${provider} 401 must fail`);
				assert.equal(counts.set, 2, `${provider} 401 must arm timeout`);
				assert.equal(counts.cleared, 2, `${provider} 401 must clear timeout in finally`);
				assert.equal(
					httpRes.error?.includes("synth_secret_token"),
					false,
					`${provider} 401 body leaked secret prefix`,
				);
				assert.equal(
					httpRes.error?.includes("synth-mask-only"),
					false,
					`${provider} 401 body leaked prefixed key`,
				);
				if (provider === "gigachat") {
					assert.equal(
						httpRes.error?.includes(SYNTH_GC_ACCESS),
						false,
						"GigaChat 401 body must scrub resolved OAuth bearer token",
					);
				}
			});
		}

		// Local Ollama without user key keeps the word "ollama" intact in error text
		const ollamaNoKeyRes = await validateUniversalApiKeyLive(
			"ollama",
			"",
			"llama3.1:8b",
			"http://127.0.0.1:11434/v1",
			async () =>
				new Response("ollama daemon unreachable", {
					status: 503,
					headers: { "Content-Type": "text/plain" },
				}),
		);
		assert.equal(ollamaNoKeyRes.valid, false);
		assert.ok(ollamaNoKeyRes.error?.includes("ollama daemon unreachable"));
		} finally {
			if (prevMode === undefined) {
				delete process.env.DENTE_DEPLOYMENT_MODE;
			} else {
				process.env.DENTE_DEPLOYMENT_MODE = prevMode;
			}
		}
	});

	it("3. AgentRouterClient removes fallback abort listeners on OK, error, and pre-aborted signals (chat & stream)", async () => {
		await withoutAbortSignalAny(async () => {
			// 3a. Non-streaming HTTP 200
			const okTrack = createTrackedAbortController();
			const okClient = new AgentRouterClient({
				...makeUnitGuardOptions(),
				apiKeys: ["sk-synth-pool-1"],
				fetchFn: async () =>
					new Response(
						JSON.stringify({
							id: "chatcmpl-b210",
							object: "chat.completion",
							created: 1798630000,
							model: "synth-model",
							choices: [
								{
									index: 0,
									message: { role: "assistant", content: "OK" },
									finish_reason: "stop",
								},
							],
						}),
						{ status: 200, headers: { "Content-Type": "application/json" } },
					),
			});
			const okRes = await okClient.createChatCompletion({
				provider: "openai",
				model: "synth-model",
				apiKey: SYNTH_SECRET,
				signal: okTrack.controller.signal,
				messages: [{ role: "user", content: "Hi" }],
			});
			assert.equal(okRes.choices[0]?.message.content, "OK");
			assert.equal(okTrack.added.length, 1, "Fallback must attach abort listener when AbortSignal.any is missing");
			assert.equal(okTrack.removed.length, 1, "Fallback must remove abort listener in finally");
			assert.strictEqual(okTrack.removed[0], okTrack.added[0]);
			assert.equal(okTrack.activeCount(), 0);

			// 3b. Non-streaming network throw
			const errTrack = createTrackedAbortController();
			const errClient = new AgentRouterClient({
				...makeUnitGuardOptions(),
				apiKeys: ["sk-synth-pool-2"],
				fetchFn: async () => {
					throw new Error("socket hang up");
				},
			});
			await assert.rejects(() =>
				errClient.createChatCompletion({
					provider: "openai",
					model: "synth-model",
					apiKey: SYNTH_SECRET,
					signal: errTrack.controller.signal,
					messages: [{ role: "user", content: "Fail" }],
				}),
			);
			assert.equal(errTrack.added.length, 1);
			assert.equal(errTrack.removed.length, 1);
			assert.strictEqual(errTrack.removed[0], errTrack.added[0]);
			assert.equal(errTrack.activeCount(), 0);

			// 3c. Streaming HTTP 200
			const streamOkTrack = createTrackedAbortController();
			const streamClient = new AgentRouterClient({
				...makeUnitGuardOptions(),
				apiKeys: ["sk-synth-pool-3"],
				fetchFn: async () =>
					new Response(
						'data: {"id":"s1","model":"synth-model","choices":[{"index":0,"delta":{"content":"OK"}}]}\n\ndata: [DONE]\n\n',
						{ status: 200, headers: { "Content-Type": "text/event-stream" } },
					),
			});
			const streamRes = await streamClient.createStreamingChatCompletion({
				provider: "openai",
				model: "synth-model",
				apiKey: SYNTH_SECRET,
				signal: streamOkTrack.controller.signal,
				messages: [{ role: "user", content: "Stream" }],
			});
			assert.equal(streamRes.choices[0]?.message.content, "OK");
			assert.equal(streamOkTrack.added.length, 1);
			assert.equal(streamOkTrack.removed.length, 1);
			assert.strictEqual(streamOkTrack.removed[0], streamOkTrack.added[0]);
			assert.equal(streamOkTrack.activeCount(), 0);

			// 3d. Streaming network throw
			const streamErrTrack = createTrackedAbortController();
			const streamErrClient = new AgentRouterClient({
				...makeUnitGuardOptions(),
				apiKeys: ["sk-synth-pool-4"],
				fetchFn: async () => {
					throw new Error("stream reset");
				},
			});
			await assert.rejects(() =>
				streamErrClient.createStreamingChatCompletion({
					provider: "openai",
					model: "synth-model",
					apiKey: SYNTH_SECRET,
					signal: streamErrTrack.controller.signal,
					messages: [{ role: "user", content: "Stream fail" }],
				}),
			);
			assert.equal(streamErrTrack.added.length, 1);
			assert.equal(streamErrTrack.removed.length, 1);
			assert.strictEqual(streamErrTrack.removed[0], streamErrTrack.added[0]);
			assert.equal(streamErrTrack.activeCount(), 0);

			// 3e. Pre-aborted signal passes aborted linked signal immediately without leaking listener
			const preAborted = createTrackedAbortController();
			preAborted.controller.abort();
			let sawAbortedSignal = false;
			const abortClient = new AgentRouterClient({
				...makeUnitGuardOptions(),
				apiKeys: ["sk-synth-pool-5"],
				fetchFn: async (_url, init) => {
					sawAbortedSignal = Boolean(init?.signal?.aborted);
					const err = new Error("Aborted");
					err.name = "AbortError";
					throw err;
				},
			});
			await assert.rejects(() =>
				abortClient.createChatCompletion({
					provider: "openai",
					model: "synth-model",
					apiKey: SYNTH_SECRET,
					signal: preAborted.controller.signal,
					messages: [{ role: "user", content: "Pre-aborted" }],
				}),
			);
			assert.equal(sawAbortedSignal, true);
			assert.equal(preAborted.added.length, 0);
			assert.equal(preAborted.activeCount(), 0);
		});
	});
});

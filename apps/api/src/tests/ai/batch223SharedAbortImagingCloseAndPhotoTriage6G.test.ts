/**
 * @file apps/api/src/tests/ai/batch223SharedAbortImagingCloseAndPhotoTriage6G.test.ts
 * @description 6G regression & mutation-killing suite for Batch223:
 *   1. `combineRequestAbortSignal` & `DenteApiClient.request` (`@dental/shared/api-client`):
 *      - Works when `AbortSignal.any` and/or `AbortSignal.timeout` are missing (older Electron/Chromium/Node).
 *      - Short-circuits pre-aborted `options.signal` with 0 timers & 0 listeners, preserving `reason`.
 *      - Skips timer allocation for non-positive / undefined / NaN timeouts and circular body errors.
 *      - Calls `unref()` on fallback timeout handles when available.
 *      - Keeps abort scope active through `res.text()` (both OK and error bodies) and releases
 *        timers/listeners idempotently in `finally` (0 leaks on OK, error body, 204, or fetch throw).
 *   2. `createImagingRequestAbortScope` & `runAbortableImagingScan`:
 *      - Removes the `request.raw` `"close"` listener cleanly in `finally` (0 keep-alive leaks)
 *        on normal completion, thrown non-abort error, and `AbortError` -> `499`.
 *      - Keeps `createImagingRequestAbortSignal` backwards-compatible and aborts on premature close.
 *   3. `photoTriageVisionService.runPhotoTriageVision` RF provider selection:
 *      - Explicit `manifest.modelProviders` and `slotDef.provider`/`decision.provider` take priority
 *        over ambiguous substrings (cloud Qwen on YandexGPT/GigaChat or `salutespeech` never drops
 *        to `127.0.0.1:11434` Ollama).
 *      - Preserves mixed-vendor slot fallback (`GigaChat-2-Max` -> `yandexgpt`) and seed local tag
 *        fallback (`GigaChat-2-Max` -> `qwen2.5-vl:7b` on Ollama).
 *      - Explicit `ollama/` prefix still routes to Ollama even inside a cloud slot.
 *
 * SECURITY (Mandate 8af): 100% synthetic test-only data; ZERO real credentials or PHI.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, it } from "node:test";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import sharp from "sharp";
import {
	combineRequestAbortSignal,
	DenteApiClient,
	DenteApiError,
} from "@dental/shared/api-client";
import {
	applyModelManifestV2,
	resetModelAvailabilityOutcomes,
	resetModelManifestV2Cache,
	SEED_MODEL_MANIFEST_V2,
	type ModelManifestV2,
} from "../../ai/modelManifestV2.js";
import { runPhotoTriageVision } from "../../ai/vision/photoTriageVisionService.js";
import {
	createImagingRequestAbortScope,
	createImagingRequestAbortSignal,
	runAbortableImagingScan,
} from "../../routes/imaging/imagingHelpers.js";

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
		if (type === "abort" && listener) added.push(listener);
		origAdd(type, listener, options);
	};
	controller.signal.removeEventListener = (
		type: string,
		listener: EventListenerOrEventListenerObject | null,
		options?: boolean | AddEventListenerOptions,
	): void => {
		if (type === "abort" && listener) removed.push(listener);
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
	opts: { readonly removeTimeout: boolean },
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
		if (anyDesc) Object.defineProperty(AbortSignal, "any", anyDesc);
		if (opts.removeTimeout && timeoutDesc) {
			Object.defineProperty(AbortSignal, "timeout", timeoutDesc);
		}
	}
}

async function withTimeoutSpy(
	run: (stats: { set: number; cleared: number; unrefCalls: number; active: () => number }) => Promise<void>,
): Promise<void> {
	const origSet = globalThis.setTimeout;
	const origClear = globalThis.clearTimeout;
	const handles = new Set<ReturnType<typeof setTimeout>>();
	const stats = {
		set: 0,
		cleared: 0,
		unrefCalls: 0,
		active: () => handles.size,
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

function makeFakeFastifyRequest(rawFlags?: {
	destroyed?: boolean;
	errored?: Error | null;
	readableEnded?: boolean;
}): {
	raw: EventEmitter & { destroyed: boolean; errored: Error | null; readableEnded: boolean };
	request: FastifyRequest;
} {
	const raw = Object.assign(new EventEmitter(), {
		destroyed: rawFlags?.destroyed ?? false,
		errored: rawFlags?.errored ?? null,
		readableEnded: rawFlags?.readableEnded ?? true,
	});
	// Minimal structural fixture containing only the `raw` EventEmitter read by the helper.
	return { raw, request: { raw } as FastifyRequest };
}

function makeFakeFastifyReply(rawFlags?: {
	writableEnded?: boolean;
	writableFinished?: boolean;
	destroyed?: boolean;
}): {
	raw: EventEmitter & {
		writableEnded: boolean;
		writableFinished: boolean;
		destroyed: boolean;
	};
	getStatus: () => number;
	getBody: () => unknown;
	reply: FastifyReply;
} {
	const raw = Object.assign(new EventEmitter(), {
		writableEnded: rawFlags?.writableEnded ?? false,
		writableFinished: rawFlags?.writableFinished ?? false,
		destroyed: rawFlags?.destroyed ?? false,
	});
	let status = 200;
	let body: unknown = undefined;
	const replyObj = {
		raw,
		code(next: number) {
			status = next;
			return replyObj;
		},
		send(payload: unknown) {
			body = payload;
			return replyObj;
		},
	};
	return {
		raw,
		getStatus: () => status,
		getBody: () => body,
		reply: replyObj as FastifyReply,
	};
}

async function makeTestPng(width: number, height: number): Promise<Buffer> {
	const channels = 3;
	const raw = Buffer.alloc(width * height * channels);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const idx = (y * width + x) * channels;
			raw[idx] = (x * 7 + y * 3) % 255;
			raw[idx + 1] = (x * 5 + y * 11) % 255;
			raw[idx + 2] = (x * 13 + y * 2) % 255;
		}
	}
	return sharp(raw, { raw: { width, height, channels } }).png().toBuffer();
}

function makeRfManifest(overrides: {
	seq: number;
	rfModels: readonly string[];
	rfProvider: string;
	modelProviders?: Readonly<Record<string, string>>;
	rfRelayBaseUrl?: string;
}): ModelManifestV2 {
	const baseProviders = { ...(SEED_MODEL_MANIFEST_V2.modelProviders ?? {}) };
	const modelProviders = overrides.modelProviders
		? { ...baseProviders, ...overrides.modelProviders }
		: baseProviders;
	return {
		...SEED_MODEL_MANIFEST_V2,
		manifestSeq: overrides.seq,
		issuedAtIso: "2026-12-30T14:30:00.000Z",
		rfRelayBaseUrl: overrides.rfRelayBaseUrl ?? "https://relay.example.ru/rf-gateway/v1",
		modelProviders,
		slots: {
			...SEED_MODEL_MANIFEST_V2.slots,
			rf_clinical_vision: {
				models: [...overrides.rfModels],
				provider: overrides.rfProvider,
				maxOutputTokens: 4096,
			},
		},
	};
}

describe("Batch223 — Shared httpClient AbortSignal, Imaging close leak & PhotoTriage RF provider (6G)", () => {
	beforeEach(() => {
		resetModelManifestV2Cache();
		resetModelAvailabilityOutcomes();
	});

	afterEach(() => {
		resetModelManifestV2Cache();
		resetModelAvailabilityOutcomes();
	});

	it("1. combineRequestAbortSignal works without AbortSignal.any/timeout, short-circuits pre-aborted signals, skips non-positive timeouts, and calls unref()", async () => {
		await withoutAbortSignalMethods({ removeTimeout: true }, async () => {
			// 1a. Pre-aborted signal -> 0 timers, 0 listeners, preserves exact reason
			await withTimeoutSpy(async (stats) => {
				const tracked = createTrackedAbortController();
				const reason = new Error("already-cancelled");
				tracked.controller.abort(reason);
				const combined = combineRequestAbortSignal(10_000, tracked.controller.signal);
				assert.equal(combined.signal.aborted, true);
				assert.strictEqual(combined.signal.reason, reason);
				assert.equal(stats.set, 0);
				assert.equal(tracked.added.length, 0);
				combined.cleanup();
				combined.cleanup();
			});

			// 1b. Non-positive / NaN / undefined timeouts -> 0 timers
			await withTimeoutSpy(async (stats) => {
				for (const badTimeout of [0, -50, Number.NaN, Number.POSITIVE_INFINITY, undefined]) {
					const tracked = createTrackedAbortController();
					const combined = combineRequestAbortSignal(badTimeout, tracked.controller.signal);
					assert.strictEqual(combined.signal, tracked.controller.signal);
					assert.equal(stats.set, 0);
					assert.equal(tracked.added.length, 0);
					combined.cleanup();
				}
			});

			// 1c. External abort cancels timer, calls unref(), removes listener idempotently
			await withTimeoutSpy(async (stats) => {
				const tracked = createTrackedAbortController();
				const combined = combineRequestAbortSignal(30_000, tracked.controller.signal);
				assert.equal(stats.set, 1);
				assert.equal(stats.unrefCalls, 1);
				assert.equal(tracked.added.length, 1);
				const stopReason = new Error("user-stop");
				tracked.controller.abort(stopReason);
				assert.equal(combined.signal.aborted, true);
				assert.strictEqual(combined.signal.reason, stopReason);
				assert.equal(stats.cleared, 1);
				assert.equal(tracked.activeCount(), 0);
				combined.cleanup();
				assert.equal(stats.cleared, 1);
			});

			// 1d. Timeout fires with TimeoutError and detaches external listener immediately
			await withTimeoutSpy(async (stats) => {
				const tracked = createTrackedAbortController();
				const combined = combineRequestAbortSignal(35, tracked.controller.signal);
				assert.equal(stats.unrefCalls, 1);
				await new Promise<void>((resolve) => {
					combined.signal.addEventListener("abort", () => resolve(), { once: true });
				});
				assert.equal(combined.signal.aborted, true);
				assert.ok(combined.signal.reason instanceof Error);
				assert.equal(combined.signal.reason.name, "TimeoutError");
				assert.equal(tracked.activeCount(), 0);
				combined.cleanup();
			});
		});
	});

	it("2. DenteApiClient.request keeps abort active through body read and cleans up in finally on OK, error body, 204, throw, and circular body", async () => {
		await withoutAbortSignalMethods({ removeTimeout: false }, async () => {
			// 2a. Slow OK body read keeps listener & timer active until res.text() finishes
			await withTimeoutSpy(async (stats) => {
				const tracked = createTrackedAbortController();
				let activeDuringTextRead = -1;
				let timersDuringTextRead = -1;
				const client = new DenteApiClient({
					baseUrl: "http://test.local",
					fetchFn: async (_url, init) => {
						assert.ok(init?.signal instanceof AbortSignal);
						return {
							ok: true,
							status: 200,
							text: async () => {
								activeDuringTextRead = tracked.activeCount();
								timersDuringTextRead = stats.active();
								return JSON.stringify({ data: { ok: true } });
							},
						} as Response;
					},
				});

				const result = await client.request({
					method: "GET",
					path: "/api/health",
					timeoutMs: 5_000,
					signal: tracked.controller.signal,
				});
				assert.deepEqual(result, { ok: true });
				assert.equal(activeDuringTextRead, 1, "Abort listener must stay attached during res.text()");
				assert.equal(timersDuringTextRead, 1, "Timeout timer must stay active during res.text()");
				assert.equal(tracked.activeCount(), 0);
			});

			// 2b. HTTP error body read, 204, and fetch rejection all release timers/listeners
			await withTimeoutSpy(async () => {
				const trackedErr = createTrackedAbortController();
				const clientErr = new DenteApiClient({
					baseUrl: "http://test.local",
					fetchFn: async () =>
						new Response(JSON.stringify({ error: "BadRequest", message: "Ошибка" }), {
							status: 400,
							headers: { "Content-Type": "application/json" },
						}),
				});
				await assert.rejects(
					() =>
						clientErr.request({
							method: "POST",
							path: "/api/fail",
							body: { a: 1 },
							timeoutMs: 5_000,
							signal: trackedErr.controller.signal,
						}),
					DenteApiError,
				);
				assert.equal(trackedErr.activeCount(), 0);

				const tracked204 = createTrackedAbortController();
				const client204 = new DenteApiClient({
					baseUrl: "http://test.local",
					fetchFn: async () => new Response(null, { status: 204 }),
				});
				const res204 = await client204.request({
					method: "DELETE",
					path: "/api/item",
					timeoutMs: 5_000,
					signal: tracked204.controller.signal,
				});
				assert.equal(res204, undefined);
				assert.equal(tracked204.activeCount(), 0);

				const trackedThrow = createTrackedAbortController();
				const clientThrow = new DenteApiClient({
					baseUrl: "http://test.local",
					fetchFn: async () => {
						throw new Error("ECONNRESET");
					},
				});
				await assert.rejects(
					() =>
						clientThrow.request({
							method: "GET",
							path: "/api/reset",
							timeoutMs: 5_000,
							signal: trackedThrow.controller.signal,
						}),
					/ECONNRESET/,
				);
				assert.equal(trackedThrow.activeCount(), 0);
			});

			// 2c. Circular body throws before allocating any timer or listener
			await withTimeoutSpy(async (stats) => {
				const tracked = createTrackedAbortController();
				const circular: Record<string, unknown> = {};
				circular.self = circular;
				const client = new DenteApiClient({
					baseUrl: "http://test.local",
					fetchFn: async () => {
						throw new Error("fetch must not be called for unserializable body");
					},
				});
				await assert.rejects(
					() =>
						client.request({
							method: "POST",
							path: "/api/circular",
							body: circular,
							timeoutMs: 5_000,
							signal: tracked.controller.signal,
						}),
					TypeError,
				);
				assert.equal(stats.set, 0);
				assert.equal(tracked.added.length, 0);
			});
		});
	});

	it("3. createImagingRequestAbortScope & runAbortableImagingScan release request.raw close listeners on keep-alive completion, error, and abort", async () => {
		// 3a. Direct scope lifecycle (idempotent cleanup + premature close abort)
		const { raw: rawKeepAlive, request: reqKeepAlive } = makeFakeFastifyRequest({
			destroyed: false,
			readableEnded: true,
		});
		const baseline = rawKeepAlive.listenerCount("close");
		const scope = createImagingRequestAbortScope(reqKeepAlive);
		assert.equal(rawKeepAlive.listenerCount("close"), baseline + 1);
		assert.equal(scope.signal.aborted, false);
		scope.cleanup();
		scope.cleanup();
		assert.equal(rawKeepAlive.listenerCount("close"), baseline);

		// Backwards-compatible createImagingRequestAbortSignal aborts when request closes prematurely
		const { raw: rawPremature, request: reqPremature } = makeFakeFastifyRequest({
			destroyed: false,
			readableEnded: false,
		});
		const compatSignal = createImagingRequestAbortSignal(reqPremature);
		assert.equal(compatSignal.aborted, false);
		rawPremature.emit("close");
		assert.equal(compatSignal.aborted, true);
		assert.equal(rawPremature.listenerCount("close"), 0);

		// 3b. runAbortableImagingScan binds to reply.raw (not request.raw) and leaves 0 listeners in all 3 exits
		const okCtx = makeFakeFastifyRequest({ destroyed: true, readableEnded: true });
		const okReply = makeFakeFastifyReply();
		const okRes = await runAbortableImagingScan(okCtx.request, okReply.reply, async ({ signal }) => {
			assert.equal(okCtx.raw.listenerCount("close"), 0);
			assert.equal(okReply.raw.listenerCount("close"), 1);
			assert.equal(okReply.raw.listenerCount("finish"), 1);
			assert.equal(signal.aborted, false);
			return { files: 3 };
		});
		assert.deepEqual(okRes, { files: 3 });
		assert.equal(okCtx.raw.listenerCount("close"), 0);
		assert.equal(okReply.raw.listenerCount("close"), 0);
		assert.equal(okReply.raw.listenerCount("finish"), 0);

		const boomCtx = makeFakeFastifyRequest({ destroyed: true, readableEnded: true });
		const boomReply = makeFakeFastifyReply();
		await assert.rejects(
			() =>
				runAbortableImagingScan(boomCtx.request, boomReply.reply, async () => {
					throw new Error("DISK_IO_FAIL");
				}),
			/DISK_IO_FAIL/,
		);
		assert.equal(boomCtx.raw.listenerCount("close"), 0);
		assert.equal(boomReply.raw.listenerCount("close"), 0);
		assert.equal(boomReply.raw.listenerCount("finish"), 0);

		const abortCtx = makeFakeFastifyRequest({ destroyed: true, readableEnded: true });
		const abortReply = makeFakeFastifyReply();
		await runAbortableImagingScan(abortCtx.request, abortReply.reply, async ({ signal }) => {
			abortReply.raw.emit("close");
			assert.equal(signal.aborted, true);
			const abortErr = new Error("Aborted");
			abortErr.name = "AbortError";
			throw abortErr;
		});
		assert.equal(abortReply.getStatus(), 499);
		assert.equal(abortCtx.raw.listenerCount("close"), 0);
		assert.equal(abortReply.raw.listenerCount("close"), 0);
		assert.equal(abortReply.raw.listenerCount("finish"), 0);

		// 3c. Real Fastify inject sanity check
		const app = Fastify();
		app.get("/imaging-ok", (request, reply) =>
			runAbortableImagingScan(request, reply, async ({ signal }) => {
				assert.equal(signal.aborted, false);
				return { ok: true };
			}),
		);
		try {
			const res = await app.inject({ method: "GET", url: "/imaging-ok" });
			assert.equal(res.statusCode, 200);
			assert.deepEqual(res.json(), { ok: true });
		} finally {
			await app.close();
		}
	});

	it("4. photoTriageVisionService prioritizes explicit manifest/slot RF provider over substring guessing while keeping mixed-vendor & seed Ollama fallbacks", async () => {
		const img = await makeTestPng(320, 240);
		const rfRelayUrl = "https://rf-relay.example.ru/rf-gateway/v1";

		// 4a. Cloud Qwen model in yandexgpt slot MUST stay on yandexgpt (never drop to 127.0.0.1 ollama)
		applyModelManifestV2(
			makeRfManifest({
				seq: 2230,
				rfModels: ["qwen3-vl-rf-cloud"],
				rfProvider: "yandexgpt",
				rfRelayBaseUrl: rfRelayUrl,
			}),
		);
		const seenA: Array<{ model: string; provider: string; baseUrl: string | undefined }> = [];
		const resA = await runPhotoTriageVision({
			organizationId: randomUUID(),
			attachmentId: randomUUID(),
			mimeType: "image/png",
			imageBuffer: img,
			privacyModeOverride: "rf_only",
			persistToDb: false,
			visionTextFn: async ({ model, provider, baseUrl }) => {
				seenA.push({ model, provider, baseUrl });
				return JSON.stringify({ category: "portrait", confidence: 0.9, isMirroredThroughMirror: false });
			},
		});
		assert.deepEqual(seenA, [{ model: "qwen3-vl-rf-cloud", provider: "yandexgpt", baseUrl: rfRelayUrl }]);
		assert.equal(resA.providerUsed, "yandexgpt");

		// 4b. salutespeech slot provider maps to gigachat cloud relay (never ollama)
		applyModelManifestV2(
			makeRfManifest({
				seq: 2231,
				rfModels: ["qwen-vision-salute"],
				rfProvider: "salutespeech",
				rfRelayBaseUrl: rfRelayUrl,
			}),
		);
		const seenB: Array<{ provider: string; baseUrl: string | undefined }> = [];
		await runPhotoTriageVision({
			organizationId: randomUUID(),
			attachmentId: randomUUID(),
			mimeType: "image/png",
			imageBuffer: img,
			privacyModeOverride: "rf_only",
			persistToDb: false,
			visionTextFn: async ({ provider, baseUrl }) => {
				seenB.push({ provider, baseUrl });
				return JSON.stringify({ category: "portrait", confidence: 0.9, isMirroredThroughMirror: false });
			},
		});
		assert.deepEqual(seenB, [{ provider: "gigachat", baseUrl: rfRelayUrl }]);

		// 4c. Per-model manifest.modelProviders overrides BOTH substring AND slot provider
		applyModelManifestV2(
			makeRfManifest({
				seq: 2232,
				rfModels: ["qwen2.5-vl:7b", "ollama/med-vl"],
				rfProvider: "gigachat",
				modelProviders: { "qwen2.5-vl:7b": "yandexgpt" },
				rfRelayBaseUrl: rfRelayUrl,
			}),
		);
		const seenC: Array<{ model: string; provider: string; baseUrl: string | undefined }> = [];
		await runPhotoTriageVision({
			organizationId: randomUUID(),
			attachmentId: randomUUID(),
			mimeType: "image/png",
			imageBuffer: img,
			privacyModeOverride: "rf_only",
			persistToDb: false,
			visionTextFn: async ({ model, provider, baseUrl }) => {
				seenC.push({ model, provider, baseUrl });
				if (model === "qwen2.5-vl:7b") {
					throw new Error("primary failed");
				}
				return JSON.stringify({ category: "portrait", confidence: 0.9, isMirroredThroughMirror: false });
			},
		});
		assert.equal(seenC.length, 2);
		assert.deepEqual(seenC[0], { model: "qwen2.5-vl:7b", provider: "yandexgpt", baseUrl: rfRelayUrl });
		assert.equal(seenC[1]?.model, "ollama/med-vl");
		assert.equal(seenC[1]?.provider, "ollama");
		assert.match(seenC[1]?.baseUrl ?? "", /11434/);

		// 4d. Mixed-vendor slot preserves yandexgpt and seed local tag qwen2.5-vl:7b fallback
		applyModelManifestV2(
			makeRfManifest({
				seq: 2233,
				rfModels: ["GigaChat-2-Max", "yandexgpt", "qwen2.5-vl:7b"],
				rfProvider: "gigachat",
				rfRelayBaseUrl: rfRelayUrl,
			}),
		);
		const seenD: Array<{ model: string; provider: string; baseUrl: string | undefined }> = [];
		const resD = await runPhotoTriageVision({
			organizationId: randomUUID(),
			attachmentId: randomUUID(),
			mimeType: "image/png",
			imageBuffer: img,
			privacyModeOverride: "rf_only",
			persistToDb: false,
			visionTextFn: async ({ model, provider, baseUrl }) => {
				seenD.push({ model, provider, baseUrl });
				if (model !== "qwen2.5-vl:7b") {
					throw new Error(`fail ${model}`);
				}
				return JSON.stringify({ category: "portrait", confidence: 0.92, isMirroredThroughMirror: false });
			},
		});
		assert.deepEqual(
			seenD.map((item) => ({ model: item.model, provider: item.provider })),
			[
				{ model: "GigaChat-2-Max", provider: "gigachat" },
				{ model: "yandexgpt", provider: "yandexgpt" },
				{ model: "qwen2.5-vl:7b", provider: "ollama" },
			],
		);
		assert.equal(seenD[1]?.baseUrl, rfRelayUrl);
		assert.match(seenD[2]?.baseUrl ?? "", /11434/);
		assert.equal(resD.providerUsed, "ollama");
	});
});

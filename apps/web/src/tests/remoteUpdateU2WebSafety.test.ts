import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { requestBootRefresh } from "../bootErrorBoundary";
import {
	CHUNK_RELOAD_DEFERRED_EVENT,
	ChunkReloadDeferredError,
	OTA_MAX_RELOADS_IN_WINDOW,
	OTA_RELOAD_GUARD_KEY,
	retryDynamicImport,
} from "../lib/lazyWithRetry";
import { consumeOtaReloadBudget } from "../lib/pwaUpdateReload";
import { clientLogger } from "../services/logging/clientLogger";
import {
	denteClientVersionHeaderName,
	getDenteAuthHeaders,
	resolveDenteClientVersion,
} from "../lib/denteRequestHeaders";

const origWindowDesc = Object.getOwnPropertyDescriptor(globalThis, "window");
const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, "navigator");

function createMemorySessionStorage(): Storage {
	const map = new Map<string, string>();
	return {
		get length() {
			return map.size;
		},
		key: (i: number) => Array.from(map.keys())[i] ?? null,
		getItem: (k: string) => map.get(k) ?? null,
		setItem: (k: string, v: string) => {
			map.set(k, v);
		},
		removeItem: (k: string) => {
			map.delete(k);
		},
		clear: () => map.clear(),
	};
}

afterEach(() => {
	if (origWindowDesc) Object.defineProperty(globalThis, "window", origWindowDesc);
	else Reflect.deleteProperty(globalThis, "window");
	if (origNavDesc) Object.defineProperty(globalThis, "navigator", origNavDesc);
	else Reflect.deleteProperty(globalThis, "navigator");
	Reflect.deleteProperty(globalThis, "__APP_VERSION__");
});

describe("RemoteUpdate U2 Web Safety (lazyWithRetry, bootErrorBoundary, X-Dente-Client-Version)", () => {
	it("lazyWithRetry refuses automatic reload and emits deferred event when isDirty=true on ChunkLoadError", async () => {
		const dispatched: string[] = [];
		let reloadCount = 0;
		Object.defineProperty(globalThis, "window", {
			value: {
				location: { pathname: "/visits/123", reload: () => { reloadCount += 1; } },
				sessionStorage: createMemorySessionStorage(),
				dispatchEvent: (ev: Event) => {
					dispatched.push(ev.type);
					return true;
				},
			},
			configurable: true,
			writable: true,
		});

		await assert.rejects(
			() =>
				retryDynamicImport(
					async () => {
						throw new Error("Failed to fetch dynamically imported module /assets/chunk.js");
					},
					{
						maxRetries: 1,
						intervalMs: 1,
						isDirtyCheck: () => true,
						reloadFn: () => {
							reloadCount += 1;
						},
					},
				),
			(err: unknown) => {
				assert.ok(err instanceof ChunkReloadDeferredError);
				assert.equal(err.code, "CHUNK_RELOAD_DEFERRED_DIRTY_DRAFT");
				return true;
			},
		);
		assert.equal(reloadCount, 0, "Must NEVER reload page while clinical draft is dirty");
		assert.deepEqual(dispatched, [CHUNK_RELOAD_DEFERRED_EVENT]);
	});

	it("lazyWithRetry enforces consumeOtaReloadBudget() when clean (allows up to budget, then throws instead of loop)", async () => {
		const sessionStorage = createMemorySessionStorage();
		let reloadCount = 0;
		Object.defineProperty(globalThis, "window", {
			value: {
				location: { pathname: "/schedule", reload: () => { reloadCount += 1; } },
				sessionStorage,
				dispatchEvent: () => true,
			},
			configurable: true,
			writable: true,
		});

		const baseTs = 1_700_000_000_000;
		// Pre-fill reload budget to OTA_MAX_RELOADS_IN_WINDOW
		sessionStorage.setItem(
			OTA_RELOAD_GUARD_KEY,
			JSON.stringify(Array.from({ length: OTA_MAX_RELOADS_IN_WINDOW }, (_, i) => baseTs + i * 1000)),
		);

		await assert.rejects(
			() =>
				retryDynamicImport(
					async () => {
						throw new Error("ChunkLoadError: Loading chunk 42 failed");
					},
					{
						maxRetries: 1,
						intervalMs: 1,
						isDirtyCheck: () => false,
						reloadFn: () => {
							reloadCount += 1;
						},
						nowMsFn: () => baseTs + 5_000,
					},
				),
			/ChunkLoadError/,
		);
		assert.equal(reloadCount, 0, "Budget-exhausted ChunkLoadError must not trigger reload loop");
	});

	it("requestBootRefresh waits for DENTE_SHELL_CACHE_CLEARED acknowledgment before reload and falls back on timeout", async () => {
		const messageListeners = new Set<(ev: Event) => void>();
		const posted: unknown[] = [];
		let reloads = 0;

		Object.defineProperty(globalThis, "navigator", {
			value: {
				serviceWorker: {
					controller: {
						postMessage: (msg: unknown) => {
							posted.push(msg);
							queueMicrotask(() => {
								for (const fn of messageListeners) {
									fn(new MessageEvent("message", { data: { type: "DENTE_SHELL_CACHE_CLEARED" } }));
								}
							});
						},
					},
					addEventListener: (_t: string, fn: (ev: Event) => void) => messageListeners.add(fn),
					removeEventListener: (_t: string, fn: (ev: Event) => void) => messageListeners.delete(fn),
				},
			},
			configurable: true,
			writable: true,
		});

		const outcomeCleared = await requestBootRefresh("clinic", {
			timeoutMs: 400,
			reloadFn: () => {
				reloads += 1;
			},
		});
		assert.equal(outcomeCleared, "cleared");
		assert.equal(reloads, 1);
		assert.equal(messageListeners.size, 0, "Listener must be cleaned up after ack");
		assert.deepEqual(posted, [{ type: "DENTE_CLEAR_SHELL_CACHE" }]);

		// Silent SW -> falls back cleanly at timeout without hanging forever
		Object.defineProperty(globalThis, "navigator", {
			value: {
				serviceWorker: {
					controller: { postMessage: () => {} },
					addEventListener: (_t: string, fn: (ev: Event) => void) => messageListeners.add(fn),
					removeEventListener: (_t: string, fn: (ev: Event) => void) => messageListeners.delete(fn),
				},
			},
			configurable: true,
			writable: true,
		});
		const outcomeTimeout = await requestBootRefresh("clinic", {
			timeoutMs: 40,
			reloadFn: () => {
				reloads += 1;
			},
		});
		assert.equal(outcomeTimeout, "timeout");
		assert.equal(reloads, 2);
		assert.equal(messageListeners.size, 0, "Listener must be cleaned up after timeout");
	});

	it("denteRequestHeaders attaches X-Dente-Client-Version from __APP_VERSION__ without leaking PII", () => {
		Reflect.set(globalThis, "__APP_VERSION__", "2.9.1-test");
		assert.equal(resolveDenteClientVersion(), "2.9.1-test");
		const headers = getDenteAuthHeaders();
		assert.equal(headers[denteClientVersionHeaderName], "2.9.1-test");
	});

	it("consumeOtaReloadBudget and lazyWithRetry log errors instead of silently swallowing storage/dirty-check failures", async () => {
		const warnings: unknown[][] = [];
		const origWarn = clientLogger.warn.bind(clientLogger);
		clientLogger.warn = (...args: unknown[]) => {
			warnings.push(args);
		};
		try {
			const brokenStorage: Storage = {
				get length() {
					return 0;
				},
				key: () => null,
				getItem: () => {
					throw new Error("QuotaReadDenied");
				},
				setItem: () => {
					throw new Error("QuotaWriteDenied");
				},
				removeItem: () => {},
				clear: () => {},
			};
			Object.defineProperty(globalThis, "window", {
				value: {
					location: { pathname: "/visits/1", reload: () => {} },
					sessionStorage: brokenStorage,
					dispatchEvent: () => true,
				},
				configurable: true,
				writable: true,
			});
			const readFailBudget = consumeOtaReloadBudget(1_700_000_000_000);
			assert.equal(readFailBudget.allowed, false);

			const corruptStorage = createMemorySessionStorage();
			corruptStorage.setItem(OTA_RELOAD_GUARD_KEY, "{broken-json");
			Object.defineProperty(globalThis, "window", {
				value: {
					location: { pathname: "/visits/1", reload: () => {} },
					sessionStorage: corruptStorage,
					dispatchEvent: () => true,
				},
				configurable: true,
				writable: true,
			});
			const corruptBudget = consumeOtaReloadBudget(1_700_000_000_000);
			assert.equal(corruptBudget.allowed, true);

			let reloadCount = 0;
			await assert.rejects(
				() =>
					retryDynamicImport(
						async () => {
							throw new Error("ChunkLoadError: Loading chunk 7 failed");
						},
						{
							maxRetries: 1,
							intervalMs: 1,
							isDirtyCheck: () => {
								throw new Error("StoreUnavailable");
							},
							reloadFn: () => {
								reloadCount += 1;
							},
						},
					),
				(err: unknown) => err instanceof ChunkReloadDeferredError,
			);
			assert.equal(reloadCount, 0);
			assert.ok(warnings.length >= 3, `Expected >=3 logged warnings, got ${warnings.length}`);
		} finally {
			clientLogger.warn = origWarn;
		}
	});
});

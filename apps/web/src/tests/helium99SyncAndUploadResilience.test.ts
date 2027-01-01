import assert from "node:assert/strict";
import * as nodeCrypto from "node:crypto";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	computeFileSha256Streaming,
	uploadImagingScanChunked,
} from "../components/imaging/upload/chunkedImagingUpload";
import {
	clearSyncedOfflineMutations,
	countPendingOfflineMutations,
	getPendingOfflineMutations,
	quarantineOfflineMutations,
} from "../services/offline/storage/syncQueue/idbMutationCrud";
import { resetOfflineDbConnection } from "../services/offline/storage/idbDatabase";
import { inMemoryMutationsMap } from "../services/offline/storage/idbMemory";
import { SyncNetworkWatcher } from "../services/offline/sync/syncNetworkWatcher";
import type { OfflineMutation } from "../services/offline/types";

function createIndexedDbWithStatusIndex(initialRows: readonly OfflineMutation[]) {
	const storeData = new Map<string, OfflineMutation>(initialRows.map((r) => [r.mutationId, { ...r }]));
	const stats = {
		storeGetAllCalls: 0,
		storeGetCalls: 0,
		indexCountCalls: 0,
		indexGetAllCalls: 0,
		indexCursorCalls: 0,
		cursorDeleteCalls: 0,
	};

	const makeReq = <T>(getValue: () => T, run?: () => void) => {
		const req: Record<string, unknown> = {
			result: undefined,
			error: null,
			onsuccess: null,
			onerror: null,
		};
		queueMicrotask(() => {
			if (run) run();
			req.result = getValue();
			if (typeof req.onsuccess === "function") req.onsuccess({ target: req });
		});
		return req;
	};

	const makeCursorReq = (getKeys: () => string[]) => {
		const req: Record<string, unknown> = {
			result: null,
			error: null,
			onsuccess: null,
			onerror: null,
		};
		const keys = getKeys();
		let idx = 0;
		const emitNext = () => {
			queueMicrotask(() => {
				if (idx >= keys.length) {
					req.result = null;
					if (typeof req.onsuccess === "function") req.onsuccess({ target: req });
					return;
				}
				const key = keys[idx++];
				const val = key ? storeData.get(key) : undefined;
				if (!key || !val) {
					emitNext();
					return;
				}
				req.result = {
					key,
					value: val,
					continue: () => emitNext(),
					update: (nextVal: OfflineMutation) => {
						storeData.set(key, nextVal);
					},
					delete: () => {
						stats.cursorDeleteCalls++;
						storeData.delete(key);
					},
				};
				if (typeof req.onsuccess === "function") req.onsuccess({ target: req });
			});
		};
		emitNext();
		return req;
	};

	const statusIndex = {
		count: (range: { onlyValue?: string }) => {
			stats.indexCountCalls++;
			const target = range?.onlyValue;
			return makeReq(() => Array.from(storeData.values()).filter((r) => r.status === target).length);
		},
		getAll: (range: { onlyValue?: string }) => {
			stats.indexGetAllCalls++;
			const target = range?.onlyValue;
			return makeReq(() => Array.from(storeData.values()).filter((r) => r.status === target));
		},
		openCursor: (range: { onlyValue?: string }) => {
			stats.indexCursorCalls++;
			const target = range?.onlyValue;
			return makeCursorReq(() =>
				Array.from(storeData.values())
					.filter((r) => r.status === target)
					.map((r) => r.mutationId),
			);
		},
	};

	const store = {
		indexNames: { contains: (name: string) => name === "status" },
		index: (name: string) => {
			if (name !== "status") throw new Error(`Missing index: ${name}`);
			return statusIndex;
		},
		get: (id: string) => {
			stats.storeGetCalls++;
			return makeReq(() => storeData.get(String(id)) ?? undefined);
		},
		put: (val: OfflineMutation) =>
			makeReq(() => val.mutationId, () => {
				storeData.set(val.mutationId, val);
			}),
		delete: (id: string) =>
			makeReq(() => undefined, () => {
				storeData.delete(String(id));
			}),
		getAll: () => {
			stats.storeGetAllCalls++;
			return makeReq(() => Array.from(storeData.values()));
		},
	};

	const db = {
		objectStoreNames: { contains: () => true },
		close: () => {},
		transaction: () => {
			const tx: Record<string, unknown> = {
				oncomplete: null,
				onerror: null,
				onabort: null,
				objectStore: () => store,
			};
			setTimeout(() => {
				if (typeof tx.oncomplete === "function") tx.oncomplete();
			}, 15);
			return tx;
		},
	};

	const idb = {
		open: () => {
			const req: Record<string, unknown> = {
				result: db,
				error: null,
				onsuccess: null,
				onerror: null,
				onupgradeneeded: null,
				onblocked: null,
			};
			queueMicrotask(() => {
				if (typeof req.onsuccess === "function") req.onsuccess({ target: req });
			});
			return req;
		},
	};

	return { idb, storeData, stats };
}

describe("Helium-99: Chunked Upload, SyncNetworkWatcher & IDB Cursor Resilience", () => {
	const origFetch = globalThis.fetch;
	const origIdb = globalThis.indexedDB;
	const origKeyRange = globalThis.IDBKeyRange;
	const origWindow = globalThis.window;
	const origDocument = globalThis.document;
	const origCryptoDesc = Object.getOwnPropertyDescriptor(globalThis, "crypto");

	beforeEach(() => {
		resetOfflineDbConnection(true);
		inMemoryMutationsMap.clear();
	});

	afterEach(() => {
		globalThis.fetch = origFetch;
		resetOfflineDbConnection(true);
		inMemoryMutationsMap.clear();
		Reflect.set(globalThis, "indexedDB", origIdb);
		Reflect.set(globalThis, "IDBKeyRange", origKeyRange);
		Reflect.set(globalThis, "window", origWindow);
		Reflect.set(globalThis, "document", origDocument);
		if (origCryptoDesc) {
			Object.defineProperty(globalThis, "crypto", origCryptoDesc);
		}
	});

	it("chunkedImagingUpload enforces AbortSignal timeout, caller cancel, resume on retry, and fast-fail 400", async () => {
		const bytes = new Uint8Array([10, 20, 30, 40, 50, 60, 70, 80]);
		const file = new File([bytes], "scan.dcm", { type: "application/dicom" });

		// 1. Caller abort returns aborted:true immediately without hitting fetch
		const cancelController = new AbortController();
		cancelController.abort();
		let fetchCalledOnAbort = false;
		globalThis.fetch = async () => {
			fetchCalledOnAbort = true;
			return new Response(null, { status: 200 });
		};
		const abortedRes = await uploadImagingScanChunked({
			file,
			patientId: "p-1",
			kind: "cbct",
			title: "Abort test",
			signal: cancelController.signal,
		});
		assert.equal(abortedRes.success, false);
		assert.equal(abortedRes.aborted, true);
		assert.equal(fetchCalledOnAbort, false);

		// 2. Resume after dropped ack: attempt 1 times out, status endpoint reports chunk 0 landed, skipped!
		let partAttempts = 0;
		let statusChecks = 0;
		globalThis.fetch = async (url, init) => {
			const u = String(url);
			if (u.endsWith("/init")) {
				return new Response(JSON.stringify({ uploadId: "u-resume", uploadedChunks: [] }), {
					status: 201,
					headers: { "Content-Type": "application/json" },
				});
			}
			if (u.includes("/part?")) {
				partAttempts++;
				return await new Promise<Response>((_res, rej) => {
					init?.signal?.addEventListener("abort", () => {
						rej(new DOMException("Timed out", "AbortError"));
					});
				});
			}
			if (u.endsWith("/api/imaging/chunks/u-resume")) {
				statusChecks++;
				return new Response(JSON.stringify({ uploadId: "u-resume", totalChunks: 1, uploadedChunks: [0] }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			}
			if (u.endsWith("/complete")) {
				return new Response(JSON.stringify({ study: { id: "s-1", kind: "cbct", title: "OK", capturedAt: "2026-12-21T00:00:00Z" } }), {
					status: 201,
					headers: { "Content-Type": "application/json" },
				});
			}
			return new Response(null, { status: 404 });
		};
		const resumedRes = await uploadImagingScanChunked({
			file,
			patientId: "p-1",
			kind: "cbct",
			title: "Resume test",
			chunkTimeoutMs: 40,
			retryBaseDelayMs: 10,
		});
		assert.equal(resumedRes.success, true);
		assert.equal(partAttempts, 1);
		assert.equal(statusChecks, 1);

		// 3. Non-retryable HTTP 400 fails fast (1 attempt, not 3)
		let badReqAttempts = 0;
		globalThis.fetch = async (url) => {
			const u = String(url);
			if (u.endsWith("/init")) {
				return new Response(JSON.stringify({ uploadId: "u-400", uploadedChunks: [] }), {
					status: 201,
					headers: { "Content-Type": "application/json" },
				});
			}
			if (u.includes("/part?")) {
				badReqAttempts++;
				return new Response(JSON.stringify({ message: "Invalid chunk hash" }), {
					status: 400,
					headers: { "Content-Type": "application/json" },
				});
			}
			return new Response(null, { status: 404 });
		};
		const badRes = await uploadImagingScanChunked({
			file,
			patientId: "p-1",
			kind: "cbct",
			title: "Bad chunk",
			retryBaseDelayMs: 5,
		});
		assert.equal(badRes.success, false);
		assert.equal(badReqAttempts, 1);
		assert.match(badRes.error ?? "", /Invalid chunk hash/);
	});

	it("computeFileSha256Streaming works in non-secure LAN HTTP context when crypto.subtle is undefined", async () => {
		const sample = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
		const expected = nodeCrypto.createHash("sha256").update(sample).digest("hex");
		const blob = new Blob([sample]);

		Object.defineProperty(globalThis, "crypto", {
			configurable: true,
			value: { randomUUID: () => "00000000-0000-4000-8000-000000000001" },
		});
		const actual = await computeFileSha256Streaming(blob, 4);
		assert.equal(actual, expected);
	});

	it("SyncNetworkWatcher coalesces reconnect storms with exponential backoff and cleans up all listeners", async () => {
		const winListeners = new Map<string, () => void>();
		const docListeners = new Map<string, () => void>();
		Reflect.set(globalThis, "window", {
			addEventListener: (ev: string, fn: () => void) => winListeners.set(ev, fn),
			removeEventListener: (ev: string) => winListeners.delete(ev),
		});
		Reflect.set(globalThis, "document", {
			visibilityState: "visible",
			addEventListener: (ev: string, fn: () => void) => docListeners.set(ev, fn),
			removeEventListener: (ev: string) => docListeners.delete(ev),
		});

		Reflect.set(globalThis, "localStorage", {
			getItem: (k: string) => (k === "dente_organization_id" ? "org-h99" : null),
			setItem: () => {},
			removeItem: () => {},
		});
		const { idb } = createIndexedDbWithStatusIndex([
			{
				mutationId: "m-storm-1",
				organizationId: "org-h99",
				entityType: "patient",
				entityId: "p-1",
				action: "update",
				payload: {},
				status: "pending",
				timestamp: "2026-12-21T00:00:00Z",
				timestampMs: 100,
				retryCount: 0,
			},
		]);
		Reflect.set(globalThis, "indexedDB", idb);
		Reflect.set(globalThis, "IDBKeyRange", { only: (v: string) => ({ onlyValue: v }) });

		let nowMs = 1000;
		const watcher = new SyncNetworkWatcher({
			debounceMs: 25,
			baseBackoffMs: 40,
			maxBackoffMs: 200,
			stormWindowMs: 5000,
			jitterRatio: 0,
			nowFn: () => nowMs,
		});

		let drainCalls = 0;
		watcher.initLifecycle(async () => {
			drainCalls++;
		}, () => false);

		assert.ok(winListeners.has("online"));
		assert.ok(winListeners.has("offline"));
		assert.ok(winListeners.has("focus"));
		assert.ok(docListeners.has("visibilitychange"));

		const onlineFn = winListeners.get("online");
		const offlineFn = winListeners.get("offline");
		assert.ok(onlineFn && offlineFn);

		// Simulate Wi-Fi flapping storm: 10 rapid online/offline transitions
		for (let i = 0; i < 10; i++) {
			onlineFn();
			nowMs += 5;
			if (i < 9) offlineFn();
			nowMs += 5;
		}
		// Final online stays connected; should trigger at most once after backoff
		await new Promise((r) => setTimeout(r, 260));
		assert.equal(drainCalls, 1);

		// Cleanup removes all listeners and stops heartbeat
		watcher.cleanup();
		assert.equal(winListeners.size, 0);
		assert.equal(docListeners.size, 0);
	});

	it("idbMutationCrud avoids full store.getAll() on 500+ records using status index, count, direct get, and cursor delete", async () => {
		const rows: OfflineMutation[] = [];
		for (let i = 0; i < 400; i++) {
			rows.push({
				mutationId: `synced-${i}`,
				organizationId: "org-h99",
				entityType: "patient",
				entityId: `p-${i}`,
				action: "update",
				payload: {},
				status: "synced",
				timestamp: "2026-12-21T00:00:00Z",
				timestampMs: i,
				retryCount: 0,
			});
		}
		for (let i = 0; i < 120; i++) {
			rows.push({
				mutationId: `pending-${i}`,
				organizationId: "org-h99",
				entityType: "patient",
				entityId: `p-${i}`,
				action: "update",
				payload: {},
				status: i % 5 === 0 ? "failed" : "pending",
				timestamp: "2026-12-21T00:00:00Z",
				timestampMs: 1000 + (120 - i),
				retryCount: i % 5 === 0 ? 1 : 0,
			});
		}
		for (let i = 0; i < 10; i++) {
			rows.push({
				mutationId: `quar-${i}`,
				organizationId: "org-h99",
				entityType: "patient",
				entityId: `q-${i}`,
				action: "update",
				payload: {},
				status: "quarantined",
				timestamp: "2026-12-21T00:00:00Z",
				timestampMs: 2000 + i,
				retryCount: 0,
			});
		}

		const { idb, storeData, stats } = createIndexedDbWithStatusIndex(rows);
		Reflect.set(globalThis, "indexedDB", idb);
		Reflect.set(globalThis, "IDBKeyRange", { only: (v: string) => ({ onlyValue: v }) });

		assert.equal(await countPendingOfflineMutations(), 0);
		const pendingCount = await countPendingOfflineMutations({ organizationId: "org-h99" });
		assert.equal(pendingCount, 120);
		assert.equal(stats.storeGetAllCalls, 0);

		const head = await getPendingOfflineMutations({ organizationId: "org-h99", limit: 5 });
		assert.equal(head.length, 5);
		assert.equal(stats.indexCursorCalls > 0, true);
		assert.equal(stats.storeGetAllCalls, 0);
		assert.ok(head.every((item, idx) => idx === 0 || item.timestampMs >= (head[idx - 1]?.timestampMs ?? 0)));

		await quarantineOfflineMutations([
			{ mutationId: "pending-1", reason: "Conflict" },
			{ mutationId: "pending-2", reason: "Conflict" },
		]);
		assert.equal(stats.storeGetCalls, 2);
		assert.equal(stats.storeGetAllCalls, 0);
		assert.equal(storeData.get("pending-1")?.status, "quarantined");

		const removedSynced = await clearSyncedOfflineMutations("org-h99");
		assert.equal(removedSynced, 400);
		assert.equal(stats.cursorDeleteCalls, 400);
		assert.equal(stats.storeGetAllCalls, 0);
		assert.equal(storeData.size, 130);
	});
});

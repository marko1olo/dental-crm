import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { ClientLogEntry } from "@dental/shared";
import {
	clearInMemoryStorageCache,
	safeLocalStorageSetItem,
} from "../../../lib/safeLocalStorage.js";
import { clientLogger } from "../../../services/logging/clientLogger.js";
import {
	sampleVoxelHU,
	voxelToWorldMm,
	worldMmToVoxel,
} from "../cbctCoordinateMath.js";
import type { CbctVoxelVolume } from "../cbctMprMath.js";
import {
	handleNerveWorkerMessage,
	type NerveWorkerOutboundMessage,
} from "../cbctNerveWorker.worker.js";
import {
	CBCT_SESSION_CACHE_PREFIX,
	CBCT_STORAGE_SYNC_KEY,
	closeCbctSyncChannel,
	loadCbctSessionState,
	subscribeCbctSyncEvents,
} from "../mpr/cbctStudioSyncChannel.js";

function createTestVolume(): CbctVoxelVolume {
	const data = new Int16Array(8 * 8 * 8).fill(-1000);
	data[2 * 64 + 3 * 8 + 4] = 850;
	return {
		id: "resilience-test-vol",
		dimensions: { width: 8, height: 8, depth: 8 },
		spacingMm: { x: 0.5, y: 0.5, z: 0.5 },
		originMm: { x: -2, y: -2, z: -2 },
		data,
		minHU: -1000,
		maxHU: 850,
		isDisposed: false,
	};
}

describe("Radiology Error Resilience & Type-Safe Math (Mandate 8be / 8zr)", () => {
	const originalWindowDesc = Object.getOwnPropertyDescriptor(globalThis, "window");
	const capturedLogs: ClientLogEntry[] = [];
	let unsubscribeLogs: (() => void) | null = null;

	beforeEach(() => {
		capturedLogs.length = 0;
		unsubscribeLogs = clientLogger.subscribeLogs((entry) => {
			capturedLogs.push(entry);
		});
		clearInMemoryStorageCache();
	});

	afterEach(() => {
		unsubscribeLogs?.();
		unsubscribeLogs = null;
		closeCbctSyncChannel();
		clearInMemoryStorageCache();
		if (originalWindowDesc) {
			Object.defineProperty(globalThis, "window", originalWindowDesc);
		} else {
			Reflect.deleteProperty(globalThis, "window");
		}
	});

	it("loadCbctSessionState logs warning and returns null when cached JSON is corrupted", () => {
		safeLocalStorageSetItem(`${CBCT_SESSION_CACHE_PREFIX}study-corrupt`, "{bad-json", true);

		const state = loadCbctSessionState("study-corrupt");

		assert.equal(state, null);
		assert.ok(
			capturedLogs.some(
				(e) => e.level === "WARN" && e.message.includes("[cbctStudioSyncChannel] loadCbctSessionState failed:"),
			),
		);
	});

	it("loadCbctSessionState returns null for valid JSON that is not a record object", () => {
		safeLocalStorageSetItem(`${CBCT_SESSION_CACHE_PREFIX}study-primitive`, JSON.stringify("scalar"), true);

		const state = loadCbctSessionState("study-primitive");

		assert.equal(state, null);
	});

	it("subscribeCbctSyncEvents logs warning and skips handler on malformed storage sync JSON", () => {
		let storageListener: ((ev: { key: string | null; newValue: string | null }) => void) | null = null;
		Object.defineProperty(globalThis, "window", {
			value: {
				addEventListener: (event: string, listener: (ev: { key: string | null; newValue: string | null }) => void) => {
					if (event === "storage") {
						storageListener = listener;
					}
				},
				removeEventListener: () => {},
			},
			configurable: true,
			writable: true,
		});

		let handlerCalls = 0;
		const unsub = subscribeCbctSyncEvents(() => {
			handlerCalls++;
		});

		assert.ok(storageListener !== null);
		if (storageListener) {
			const invokeListener: (ev: { key: string | null; newValue: string | null }) => void = storageListener;
			invokeListener({ key: CBCT_STORAGE_SYNC_KEY, newValue: "{corrupted-sync" });
		}
		unsub();

		assert.equal(handlerCalls, 0);
		assert.ok(
			capturedLogs.some(
				(e) =>
					e.level === "WARN" &&
					e.message.includes("[cbctStudioSyncChannel] Invalid sync payload in storage event:"),
			),
		);
	});

	it("handleNerveWorkerMessage responds to ping without relying on global DedicatedWorkerGlobalScope cast", () => {
		const outbound: NerveWorkerOutboundMessage[] = [];
		handleNerveWorkerMessage({ type: "ping", requestId: 42 }, (msg) => {
			outbound.push(msg);
		});

		assert.equal(outbound.length, 1);
		const reply = outbound[0];
		assert.ok(reply);
		assert.equal(reply.type, "pong");
		assert.equal(reply.success, true);
		assert.equal(reply.requestId, 42);
	});

	it("cbctCoordinateMath overloaded functions resolve both argument orders accurately without casts", () => {
		const vol = createTestVolume();
		const targetWorld = { x: 0, y: -0.5, z: -1 };

		const v1 = worldMmToVoxel(targetWorld, vol);
		const v2 = worldMmToVoxel(vol, targetWorld);
		assert.deepEqual(v1, { x: 4, y: 3, z: 2 });
		assert.deepEqual(v2, { x: 4, y: 3, z: 2 });

		const w1 = voxelToWorldMm(v1, vol);
		const w2 = voxelToWorldMm(vol, v1.x, v1.y, v1.z);
		assert.deepEqual(w1, targetWorld);
		assert.deepEqual(w2, targetWorld);

		assert.equal(sampleVoxelHU(vol, 4, 3, 2), 850);
		assert.equal(sampleVoxelHU(4, 3, 2, vol), 850);
		assert.equal(sampleVoxelHU(99, 3, 2, vol), -1000);
	});
});

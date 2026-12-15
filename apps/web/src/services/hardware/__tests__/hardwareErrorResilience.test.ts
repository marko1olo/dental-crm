import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { ClientLogEntry } from "@dental/shared";
import {
	clearInMemoryStorageCache,
	safeLocalStorageSetItem,
} from "../../../lib/safeLocalStorage.js";
import { launchExternalCtViewer } from "../../../native/desktop/ctViewerBridge.js";
import { clientLogger } from "../../logging/clientLogger.js";
import { FiscalReceiptQueueManager } from "../fiscalReceiptQueueManager.js";
import { SberbankTerminalService } from "../sberbankTerminal.js";

describe("Hardware & Desktop Error Resilience (Mandate 8be / 8zr)", () => {
	const originalWindowDesc = Object.getOwnPropertyDescriptor(globalThis, "window");
	const originalFetchDesc = Object.getOwnPropertyDescriptor(globalThis, "fetch");
	const capturedLogs: ClientLogEntry[] = [];
	let unsubscribeLogs: (() => void) | null = null;

	beforeEach(() => {
		capturedLogs.length = 0;
		unsubscribeLogs = clientLogger.subscribeLogs((entry) => {
			capturedLogs.push(entry);
		});
		clearInMemoryStorageCache();
		FiscalReceiptQueueManager.clearQueue();
	});

	afterEach(() => {
		unsubscribeLogs?.();
		unsubscribeLogs = null;
		FiscalReceiptQueueManager.clearQueue();
		clearInMemoryStorageCache();

		if (originalWindowDesc) {
			Object.defineProperty(globalThis, "window", originalWindowDesc);
		} else {
			Reflect.deleteProperty(globalThis, "window");
		}
		if (originalFetchDesc) {
			Object.defineProperty(globalThis, "fetch", originalFetchDesc);
		} else {
			Reflect.deleteProperty(globalThis, "fetch");
		}
	});

	it("FiscalReceiptQueueManager.loadFromStorage logs warning and stays empty on corrupted JSON", () => {
		safeLocalStorageSetItem(FiscalReceiptQueueManager.STORAGE_KEY, "{not-valid-json", true);

		FiscalReceiptQueueManager.loadFromStorage();

		assert.equal(FiscalReceiptQueueManager.getAllQueuedItems().length, 0);
		assert.ok(
			capturedLogs.some(
				(e) => e.level === "WARN" && e.message.includes("[FiscalReceiptQueueManager] Storage load error:"),
			),
		);
	});

	it("FiscalReceiptQueueManager.loadFromStorage logs warning and rejects schema-invalid queue payloads", () => {
		safeLocalStorageSetItem(
			FiscalReceiptQueueManager.STORAGE_KEY,
			JSON.stringify([{ id: "broken-item", status: "unknown_status" }]),
			true,
		);

		FiscalReceiptQueueManager.loadFromStorage();

		assert.equal(FiscalReceiptQueueManager.getAllQueuedItems().length, 0);
		assert.ok(
			capturedLogs.some(
				(e) =>
					e.level === "WARN" &&
					e.message.includes("[FiscalReceiptQueueManager] Invalid stored queue payload ignored"),
			),
		);
	});

	it("SberbankTerminalService.reconcileByRrn rejects malformed 200 OK JSON via Zod instead of blind cast", async () => {
		Object.defineProperty(globalThis, "fetch", {
			value: async () => new Response(JSON.stringify({ unexpected: "payload" }), { status: 200 }),
			configurable: true,
			writable: true,
		});

		const service = new SberbankTerminalService();
		const res = await service.reconcileByRrn("123456789012");

		assert.equal(res.success, false);
		assert.equal(res.status, "communication_error");
		assert.equal(res.rrn, "123456789012");
		assert.ok(res.responseMessageRu.includes("Некорректный формат ответа"));
	});

	it("SberbankTerminalService.reconcileByRrn surfaces HTTP error status safely", async () => {
		Object.defineProperty(globalThis, "fetch", {
			value: async () => new Response("Service Unavailable", { status: 503 }),
			configurable: true,
			writable: true,
		});

		const service = new SberbankTerminalService();
		const res = await service.reconcileByRrn("123456789012");

		assert.equal(res.success, false);
		assert.equal(res.status, "communication_error");
		assert.ok(res.responseMessageRu.includes("503"));
	});

	it("launchExternalCtViewer logs HTTP error and returns fallback when backend returns 500", async () => {
		Object.defineProperty(globalThis, "window", {
			value: { location: { origin: "http://127.0.0.1:5173" } },
			configurable: true,
			writable: true,
		});
		Object.defineProperty(globalThis, "fetch", {
			value: async () => new Response("Internal Server Error", { status: 500 }),
			configurable: true,
			writable: true,
		});

		const res = await launchExternalCtViewer({ viewerId: "ez3d-i" });

		assert.equal(res.success, false);
		assert.equal(res.canFallbackToInternalStudio, true);
		assert.ok(
			capturedLogs.some(
				(e) => e.level === "WARN" && e.message.includes("[ctViewerBridge] launch-external-viewer HTTP error:"),
			),
		);
	});

	it("launchExternalCtViewer logs network failure and offers internal studio fallback", async () => {
		Object.defineProperty(globalThis, "window", {
			value: { location: { origin: "http://127.0.0.1:5173" } },
			configurable: true,
			writable: true,
		});
		Object.defineProperty(globalThis, "fetch", {
			value: async () => {
				throw new Error("ECONNREFUSED");
			},
			configurable: true,
			writable: true,
		});

		const res = await launchExternalCtViewer({ viewerId: "romexis" });

		assert.equal(res.success, false);
		assert.equal(res.canFallbackToInternalStudio, true);
		assert.ok(
			capturedLogs.some(
				(e) =>
					e.level === "WARN" &&
					e.message.includes("[ctViewerBridge] Backend launch-external-viewer request failed"),
			),
		);
	});
});

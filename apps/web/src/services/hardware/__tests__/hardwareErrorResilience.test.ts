import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ClientLogEntry } from "@dental/shared";
import {
	clearInMemoryStorageCache,
	safeLocalStorageSetItem,
} from "../../../lib/safeLocalStorage.js";
import { launchExternalCtViewer } from "../../../native/desktop/ctViewerBridge.js";
import { clientLogger } from "../../logging/clientLogger.js";
import { FiscalReceiptQueueManager } from "../fiscalReceiptQueueManager.js";
import { printHtmlWithBrowserPopupFallback } from "../printerModules/webUsbAndNetworkTransport.js";
import { useFiscalOperations } from "../../../hooks/useFiscalOperations.js";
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

	it("printHtmlWithBrowserPopupFallback returns failed (not printed) on popup blocker + iframe error and popup write error", async () => {
		const originalDocumentDesc = Object.getOwnPropertyDescriptor(globalThis, "document");
		const fallbackEvents: string[] = [];
		let downloads = 0;

		try {
			Object.defineProperty(globalThis, "window", {
				value: { open: () => null },
				configurable: true,
				writable: true,
			});
			Object.defineProperty(globalThis, "document", {
				value: {
					createElement: () => {
						throw new Error("iframe blocked");
					},
				},
				configurable: true,
				writable: true,
			});

			const blockedRes = await printHtmlWithBrowserPopupFallback(
				"<html><body>receipt</body></html>",
				{ onFallbackExecuted: (t) => fallbackEvents.push(t) },
				() => {
					downloads++;
				},
			);
			assert.equal(blockedRes.success, false);
			assert.equal(blockedRes.status, "failed");
			assert.equal(downloads, 1);
			assert.ok(fallbackEvents.includes("download"));

			// Popup write failure
			Object.defineProperty(globalThis, "window", {
				value: {
					open: () => ({
						closed: false,
						document: {
							open: () => {},
							write: () => {
								throw new Error("SecurityError: cross-origin write");
							},
							close: () => {},
						},
						focus: () => {},
					}),
				},
				configurable: true,
				writable: true,
			});
			const writeErrRes = await printHtmlWithBrowserPopupFallback(
				"<html><body>receipt</body></html>",
				{},
				() => {
					downloads++;
				},
			);
			assert.equal(writeErrRes.success, false);
			assert.equal(writeErrRes.status, "failed");
			assert.equal(downloads, 2);

			// Download fallback itself throwing must not crash and must return failed + warn log
			Object.defineProperty(globalThis, "window", {
				value: { open: () => null },
				configurable: true,
				writable: true,
			});
			const downloadErrRes = await printHtmlWithBrowserPopupFallback(
				"<html><body>receipt</body></html>",
				{},
				() => {
					throw new Error("Blob download failed");
				},
			);
			assert.equal(downloadErrRes.success, false);
			assert.equal(downloadErrRes.status, "failed");
			assert.ok(downloadErrRes.error?.includes("Blob download failed"));
			assert.ok(
				capturedLogs.some(
					(e) => e.level === "WARN" && e.message.includes("[HardwarePrinter] Download fallback failed"),
				),
			);
		} finally {
			if (originalDocumentDesc) {
				Object.defineProperty(globalThis, "document", originalDocumentDesc);
			} else {
				Reflect.deleteProperty(globalThis, "document");
			}
		}
	});

	it("useFiscalOperations logs warning on online failure and returns success: false if enqueueReceipt throws", async () => {
		const originalOnLineDesc =
			typeof navigator !== "undefined" ? Object.getOwnPropertyDescriptor(navigator, "onLine") : undefined;
		if (typeof navigator !== "undefined") {
			Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
		}
		const originalEnqueue = FiscalReceiptQueueManager.enqueueReceipt;
		try {
			let hook!: ReturnType<typeof useFiscalOperations>;
			function Probe() {
				hook = useFiscalOperations();
				return createElement("span", null, "probe");
			}
			renderToStaticMarkup(createElement(Probe));

			const queuedRes = await hook.executeFiscalOperation(
				{ payload: { totalRub: 1500, items: [{ name: "Осмотр", priceRub: 1500, quantity: 1, amountRub: 1500 }] } },
				async () => {
					throw new Error("OFD timeout");
				},
			);
			assert.equal(queuedRes.success, true);
			assert.equal(queuedRes.isOfflineQueued, true);
			assert.ok(queuedRes.receiptId);
			assert.ok(
				capturedLogs.some(
					(e) => e.level === "WARN" && e.message.includes("[useFiscalOperations] Ошибка фискализации"),
				),
			);

			FiscalReceiptQueueManager.enqueueReceipt = () => {
				throw new Error("QuotaExceededError");
			};
			const failedRes = await hook.executeFiscalOperation(
				{ payload: { totalRub: 1500, items: [{ name: "Осмотр", priceRub: 1500, quantity: 1, amountRub: 1500 }] } },
				async () => {
					throw new Error("OFD timeout");
				},
			);
			assert.equal(failedRes.success, false);
			assert.equal(failedRes.isOfflineQueued, false);
			assert.ok(failedRes.error?.includes("QuotaExceededError"));

			FiscalReceiptQueueManager.enqueueReceipt = originalEnqueue;
			const okOnline = await hook.executeFiscalOperation(
				{ payload: { totalRub: 1500, items: [{ name: "Осмотр", priceRub: 1500, quantity: 1, amountRub: 1500 }] } },
				async () => {},
			);
			assert.equal(okOnline.success, true);
			assert.equal(okOnline.message, "Чек фискализирован");

			let capturedPayload: import("../hardwareTypes.js").FiscalReceiptPrintPayload | null = null;
			FiscalReceiptQueueManager.enqueueReceipt = (payload, reason, queueId) => {
				capturedPayload = payload;
				const item = originalEnqueue.call(FiscalReceiptQueueManager, payload, reason, queueId);
				return { ...item, persisted: false };
			};
			const memOnlyRes = await hook.executeFiscalOperation(
				{ payload: { totalRub: 1500, items: [{ name: "Осмотр", priceRub: 1500, quantity: 1, amountRub: 1500 }] } },
				async () => {
					throw new Error("OFD down");
				},
			);
			assert.equal(memOnlyRes.persisted, false);
			assert.ok(memOnlyRes.message.includes("памяти вкладки"));
			assert.equal(capturedPayload?.clinicName, "");
			assert.equal(capturedPayload?.cashierFullName, "");
			assert.equal(capturedPayload?.items[0]?.vatRate, undefined);

			const negTotalRes = await hook.executeFiscalOperation(
				{ payload: { totalRub: -100, items: [{ name: "Ошибка", priceRub: 100, quantity: 1, amountRub: 100 }] } },
				async () => {
					throw new Error("OFD down");
				},
			);
			assert.equal(negTotalRes.success, false);
			assert.equal(negTotalRes.isOfflineQueued, false);
		} finally {
			FiscalReceiptQueueManager.enqueueReceipt = originalEnqueue;
			if (typeof navigator !== "undefined") {
				if (originalOnLineDesc) {
					Object.defineProperty(navigator, "onLine", originalOnLineDesc);
				} else {
					Reflect.deleteProperty(navigator, "onLine");
				}
			}
		}
	});
});

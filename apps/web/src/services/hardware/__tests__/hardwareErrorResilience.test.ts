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

	it("printHtmlWithBrowserPopupFallback awaits iframe onload before reporting printed, and reports failed + cleans up on print error or timeout", async () => {
		const originalDocumentDesc = Object.getOwnPropertyDescriptor(globalThis, "document");
		try {
			// Case 1: Async onload — must stay pending until onload fires, then invoke print() and resolve printed
			let printCalls = 0;
			let focusCalls = 0;
			let removedCount = 0;
			let afterprintHandler: (() => void) | null = null;
			let capturedIframe: {
				style: Record<string, string>;
				onload: (() => void) | null;
				onerror: (() => void) | null;
				parentNode: { removeChild: () => void } | null;
				setAttribute: () => void;
				contentDocument: {
					readyState: string;
					open: () => void;
					write: () => void;
					close: () => void;
				};
				contentWindow: {
					focus: () => void;
					print: () => void;
					addEventListener: (event: string, cb: () => void) => void;
				};
			} | null = null;

			const mockBody = {
				appendChild: (node: typeof capturedIframe) => {
					if (node) {
						node.parentNode = mockBody;
					}
				},
				removeChild: () => {
					removedCount++;
					if (capturedIframe) capturedIframe.parentNode = null;
				},
			};

			Object.defineProperty(globalThis, "window", {
				value: { open: () => null },
				configurable: true,
				writable: true,
			});
			Object.defineProperty(globalThis, "document", {
				value: {
					body: mockBody,
					createElement: () => {
						capturedIframe = {
							style: {},
							onload: null,
							onerror: null,
							parentNode: null,
							setAttribute: () => {},
							contentDocument: {
								readyState: "loading",
								open: () => {},
								write: () => {},
								close: () => {},
							},
							contentWindow: {
								focus: () => {
									focusCalls++;
								},
								print: () => {
									printCalls++;
								},
								addEventListener: (event: string, cb: () => void) => {
									if (event === "afterprint") afterprintHandler = cb;
								},
							},
						};
						return capturedIframe;
					},
				},
				configurable: true,
				writable: true,
			});

			let resolvedEarly = false;
			const pendingPrint = printHtmlWithBrowserPopupFallback(
				"<html><body>receipt</body></html>",
				{ iframeLoadTimeoutMs: 500, iframeCleanupDelayMs: 500 },
				() => {},
			).then((res) => {
				resolvedEarly = true;
				return res;
			});

			await new Promise((r) => setTimeout(r, 15));
			assert.equal(resolvedEarly, false, "Must NOT resolve printed synchronously before iframe onload");
			assert.equal(printCalls, 0, "Must NOT call print() before iframe onload");

			capturedIframe?.onload?.();
			const okResult = await pendingPrint;
			assert.equal(okResult.success, true);
			assert.equal(okResult.status, "printed");
			assert.equal(focusCalls, 1);
			assert.equal(printCalls, 1);
			assert.equal(typeof afterprintHandler, "function");
			afterprintHandler?.();
			assert.equal(removedCount, 1, "Must clean up iframe on afterprint");

			// Case 2: contentWindow.print() throws inside onload -> must return failed, download fallback, and clean up iframe immediately
			let downloadCalls = 0;
			let errorRemovedCount = 0;
			const errorBody = {
				appendChild: (node: { parentNode: unknown }) => {
					node.parentNode = errorBody;
				},
				removeChild: () => {
					errorRemovedCount++;
				},
			};
			Object.defineProperty(globalThis, "document", {
				value: {
					body: errorBody,
					createElement: () => ({
						style: {},
						onload: null,
						onerror: null,
						parentNode: null,
						setAttribute: () => {},
						contentDocument: {
							readyState: "complete",
							open: () => {},
							write: () => {},
							close: () => {},
						},
						contentWindow: {
							focus: () => {},
							print: () => {
								throw new Error("Print dialog blocked");
							},
						},
					}),
				},
				configurable: true,
				writable: true,
			});

			const printThrowRes = await printHtmlWithBrowserPopupFallback(
				"<html><body>receipt</body></html>",
				{ iframeLoadTimeoutMs: 200 },
				() => {
					downloadCalls++;
				},
			);
			assert.equal(printThrowRes.success, false);
			assert.equal(printThrowRes.status, "failed");
			assert.equal(downloadCalls, 1);
			assert.equal(errorRemovedCount, 1, "Must immediately remove iframe in finally when print() throws");

			// Case 3: onload never fires and readyState stays loading -> timeout -> failed + cleanup
			let timeoutRemovedCount = 0;
			const timeoutBody = {
				appendChild: (node: { parentNode: unknown }) => {
					node.parentNode = timeoutBody;
				},
				removeChild: () => {
					timeoutRemovedCount++;
				},
			};
			Object.defineProperty(globalThis, "document", {
				value: {
					body: timeoutBody,
					createElement: () => ({
						style: {},
						onload: null,
						onerror: null,
						parentNode: null,
						setAttribute: () => {},
						contentDocument: {
							readyState: "loading",
							open: () => {},
							write: () => {},
							close: () => {},
						},
						contentWindow: {
							focus: () => {},
							print: () => {},
						},
					}),
				},
				configurable: true,
				writable: true,
			});

			const timeoutRes = await printHtmlWithBrowserPopupFallback(
				"<html><body>receipt</body></html>",
				{ iframeLoadTimeoutMs: 25 },
				() => {
					downloadCalls++;
				},
			);
			assert.equal(timeoutRes.success, false);
			assert.equal(timeoutRes.status, "failed");
			assert.equal(downloadCalls, 2);
			assert.equal(timeoutRemovedCount, 1, "Must immediately remove iframe in finally on onload timeout");

			// Case 4: XSS payloads (<img src=x onerror=alert(1)>, " onclick="x, <script>) must be stripped in popup, iframe, and download
			let popupWrittenHtml = "";
			let popupOpener: unknown = { ref: true };
			Object.defineProperty(globalThis, "window", {
				value: {
					open: () => ({
						closed: false,
						get opener() {
							return popupOpener;
						},
						set opener(v: unknown) {
							popupOpener = v;
						},
						document: {
							open: () => {},
							write: (html: string) => {
								popupWrittenHtml += html;
							},
							close: () => {},
						},
						focus: () => {},
					}),
				},
				configurable: true,
				writable: true,
			});
			const xssPayload =
				'<html><body>Чек<script>alert(1)</script><img src=x onerror=alert(1)><div title="ok" onclick="x">item</div></body></html>';
			const xssPopupRes = await printHtmlWithBrowserPopupFallback(xssPayload, {}, () => {});
			assert.equal(xssPopupRes.success, true);
			assert.equal(popupOpener, null, "Popup opener must be cleared");
			assert.equal(/<script\b/i.test(popupWrittenHtml), false);
			assert.equal(/\bonerror\s*=/i.test(popupWrittenHtml), false);
			assert.equal(/\bonclick\s*=/i.test(popupWrittenHtml), false);
			assert.ok(popupWrittenHtml.includes("Чек"));

			let downloadedXssHtml = "";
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
			await printHtmlWithBrowserPopupFallback(xssPayload, {}, (html) => {
				downloadedXssHtml = html;
			});
			assert.equal(/<script\b/i.test(downloadedXssHtml), false);
			assert.equal(/\bonerror\s*=/i.test(downloadedXssHtml), false);
			assert.equal(/\bonclick\s*=/i.test(downloadedXssHtml), false);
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

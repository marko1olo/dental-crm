/**
 * webUsbAndNetworkTransport.ts — Bluetooth LE / SPP, Web Bluetooth, Capacitor Native,
 * and resilient Browser Popup / Hidden Iframe / Download print transport layer.
 */

import { showToast } from "../../../components/GlobalToast.js";
import { stripExecutablePrintScripts } from "../../../native/desktop/fiscalPrintingBridge.js";
import {
	getMobileNativeApi,
	isMobileApp,
} from "../../../native/mobileBridge.js";
import type {
	BluetoothDispatchResult,
	BrowserPrintOptions,
	FiscalReceiptPrintPayload,
	HardwarePrintResult,
} from "./types.js";
import { logger } from "../../../utils/logger.js";
import { clientLogger } from "../../logging/clientLogger.js";

/**
 * Checks whether the current runtime environment is a Capacitor / native mobile shell.
 */
export function isCapacitorNativeEnvironment(): boolean {
	return isMobileApp();
}

/**
 * Dispatches raw binary buffer to Bluetooth LE / SPP thermal printer via native bridge
 * or Web Bluetooth API fallback in Chromium.
 */
interface MobileNativeThermalApi {
	printThermalBinary?(bytes: number[]): Promise<{ success?: boolean } | null | undefined>;
}

interface WebBluetoothCharacteristic {
	writeValue(value: BufferSource): Promise<void>;
}

interface WebBluetoothService {
	getCharacteristic(uuid: string): Promise<WebBluetoothCharacteristic>;
}

interface WebBluetoothRemoteGatt {
	connect(): Promise<{ getPrimaryService(uuid: string): Promise<WebBluetoothService> }>;
}

interface WebBluetoothDevice {
	gatt?: WebBluetoothRemoteGatt | undefined;
}

interface WebBluetoothApi {
	requestDevice(options: {
		filters: Array<{ services: string[] }>;
		optionalServices?: string[];
	}): Promise<WebBluetoothDevice>;
}

function isWebBluetoothApi(candidate: unknown): candidate is WebBluetoothApi {
	return (
		candidate !== null &&
		typeof candidate === "object" &&
		"requestDevice" in candidate &&
		typeof candidate.requestDevice === "function"
	);
}

function getWebBluetoothApi(): WebBluetoothApi | null {
	if (typeof navigator === "undefined" || !("bluetooth" in navigator)) return null;
	const candidate = navigator.bluetooth;
	return isWebBluetoothApi(candidate) ? candidate : null;
}

function getMobileNativeThermalApi(): MobileNativeThermalApi | null {
	const raw = getMobileNativeApi();
	if (!raw || typeof raw !== "object") return null;
	if ("printThermalBinary" in raw && typeof raw.printThermalBinary === "function") {
		const printThermalBinary = raw.printThermalBinary.bind(raw);
		return {
			printThermalBinary: (bytes: number[]) => printThermalBinary(bytes),
		};
	}
	return null;
}

export async function dispatchBluetoothPrintBuffer(
	buffer: Uint8Array,
): Promise<BluetoothDispatchResult> {
	// 1. Native Mobile Bridge if present
	const nativeApi = getMobileNativeThermalApi();
	if (nativeApi?.printThermalBinary) {
		try {
			const res = await nativeApi.printThermalBinary(Array.from(buffer));
			return { success: Boolean(res?.success) };
		} catch (e) {
			return { success: false, error: e instanceof Error ? e.message : String(e) };
		}
	}

	// 2. Web Bluetooth API fallback in modern Chromium
	const bluetooth = getWebBluetoothApi();
	if (bluetooth) {
		try {
			const device = await bluetooth.requestDevice({
				filters: [{ services: ["000018f0-0000-1000-8000-00805f9b34fb"] }], // Standard POS service
				optionalServices: ["0000ff00-0000-1000-8000-00805f9b34fb"],
			});

			const server = await device.gatt?.connect();
			const service = await server?.getPrimaryService("000018f0-0000-1000-8000-00805f9b34fb");
			const characteristic = await service?.getCharacteristic("00002af1-0000-1000-8000-00805f9b34fb");

			if (characteristic) {
				// Write in 128-byte chunks
				const chunkSize = 128;
				for (let offset = 0; offset < buffer.length; offset += chunkSize) {
					const chunk = buffer.slice(offset, offset + chunkSize);
					await characteristic.writeValue(chunk);
				}
				return { success: true };
			}
		} catch (btErr: unknown) {
			logger.warn("[HardwarePrinter] Bluetooth print failed:", btErr);
			return {
				success: false,
				error: btErr instanceof Error ? btErr.message : "Bluetooth disconnected",
			};
		}
	}

	return { success: false, error: "Bluetooth принтер не подключен" };
}

/**
 * Direct download trigger for printable thermal receipts and labels.
 */
export function downloadPrintableReceiptFile(
	htmlOrPayload: FiscalReceiptPrintPayload | string,
	filename = "thermal_receipt.html",
	renderReceiptHtml: (payload: FiscalReceiptPrintPayload) => string,
): void {
	if (typeof document === "undefined" || typeof URL === "undefined") return;

	const html =
		typeof htmlOrPayload === "string"
			? htmlOrPayload
			: renderReceiptHtml(htmlOrPayload);

	const blob = new Blob([html], { type: "text/html;charset=utf-8" });
	const url = URL.createObjectURL(blob);
	const a = document.createElement("a");
	a.href = url;
	a.download = filename;
	document.body.appendChild(a);
	a.click();
	document.body.removeChild(a);
	URL.revokeObjectURL(url);

	showToast(`Чек сохранен в файл: ${filename}`, "info", 3000);
}

const DEFAULT_IFRAME_LOAD_TIMEOUT_MS = 5000;
const DEFAULT_IFRAME_CLEANUP_DELAY_MS = 15000;

function unrefTimerIfSupported(timer: ReturnType<typeof setTimeout>): void {
	if (typeof timer === "object" && timer !== null && "unref" in timer && typeof timer.unref === "function") {
		timer.unref();
	}
}

function removeIframeSafely(iframe: HTMLIFrameElement): void {
	try {
		if (iframe.parentNode && typeof iframe.parentNode.removeChild === "function") {
			iframe.parentNode.removeChild(iframe);
		} else if (typeof iframe.remove === "function") {
			iframe.remove();
		} else if (typeof document !== "undefined" && document.body && typeof document.body.removeChild === "function") {
			document.body.removeChild(iframe);
		}
	} catch (removeErr: unknown) {
		logger.warn("[HardwarePrinter] Failed to clean up hidden print iframe:", removeErr);
	}
}

async function printHtmlViaHiddenIframe(
	htmlContent: string,
	options: BrowserPrintOptions,
): Promise<{ printed: true } | { printed: false; reason: string }> {
	let iframe: HTMLIFrameElement | null = null;
	let appended = false;
	let deferredCleanupScheduled = false;

	try {
		iframe = document.createElement("iframe");
		iframe.setAttribute("aria-hidden", "true");
		iframe.style.cssText =
			"position:fixed;right:100%;bottom:100%;width:0px;height:0px;border:0;opacity:0;pointer-events:none;";

		document.body.appendChild(iframe);
		appended = true;

		const createdIframe = iframe;
		const frameDoc = createdIframe.contentDocument || createdIframe.contentWindow?.document;
		if (!frameDoc) {
			return { printed: false, reason: "Окно печати заблокировано браузером" };
		}

		const loadTimeoutMs =
			typeof options.iframeLoadTimeoutMs === "number" && options.iframeLoadTimeoutMs > 0
				? options.iframeLoadTimeoutMs
				: DEFAULT_IFRAME_LOAD_TIMEOUT_MS;

		const readyResult = await new Promise<{ ok: true } | { ok: false; reason: string }>((resolve) => {
			let settled = false;
			let timeoutId: ReturnType<typeof setTimeout> | null = null;
			const signal = options.signal;

			const onAbort = () => {
				settle({ ok: false, reason: "Фоновая печать отменена" });
			};

			const settle = (result: { ok: true } | { ok: false; reason: string }) => {
				if (settled) return;
				settled = true;
				if (timeoutId !== null) {
					clearTimeout(timeoutId);
					timeoutId = null;
				}
				if (signal && typeof signal.removeEventListener === "function") {
					signal.removeEventListener("abort", onAbort);
				}
				createdIframe.onload = null;
				createdIframe.onerror = null;
				resolve(result);
			};

			if (signal?.aborted) {
				settle({ ok: false, reason: "Фоновая печать отменена" });
				return;
			}
			if (signal && typeof signal.addEventListener === "function") {
				signal.addEventListener("abort", onAbort, { once: true });
			}

			createdIframe.onload = () => {
				settle({ ok: true });
			};
			createdIframe.onerror = () => {
				settle({ ok: false, reason: "Не удалось загрузить документ для фоновой печати" });
			};

			timeoutId = setTimeout(() => {
				settle({ ok: false, reason: "Истекло время ожидания загрузки документа для печати" });
			}, loadTimeoutMs);
			unrefTimerIfSupported(timeoutId);

			try {
				frameDoc.open();
				frameDoc.write(htmlContent);
				frameDoc.close();
				if (!settled && frameDoc.readyState === "complete") {
					settle({ ok: true });
				}
			} catch (writeErr: unknown) {
				logger.warn("[HardwarePrinter] Hidden iframe write error:", writeErr);
				settle({ ok: false, reason: "Не удалось подготовить документ в фоновом окне печати" });
			}
		});

		if (!readyResult.ok) {
			return { printed: false, reason: readyResult.reason };
		}

		const frameWindow = createdIframe.contentWindow;
		if (!frameWindow || typeof frameWindow.print !== "function") {
			return { printed: false, reason: "Фоновое окно печати не поддерживает вывод на принтер" };
		}

		try {
			if (typeof frameWindow.focus === "function") {
				frameWindow.focus();
			}
			frameWindow.print();
		} catch (framePrintErr: unknown) {
			logger.warn("[HardwarePrinter] Iframe print failed, offering direct download:", framePrintErr);
			return { printed: false, reason: "Не удалось отправить документ на печать из фонового окна" };
		}

		const cleanupDelayMs =
			typeof options.iframeCleanupDelayMs === "number" && options.iframeCleanupDelayMs >= 0
				? options.iframeCleanupDelayMs
				: DEFAULT_IFRAME_CLEANUP_DELAY_MS;

		if (cleanupDelayMs === 0) {
			return { printed: true };
		}

		deferredCleanupScheduled = true;
		let cleaned = false;
		let cleanupTimer: ReturnType<typeof setTimeout> | null = null;
		const cleanupOnce = () => {
			if (cleaned) return;
			cleaned = true;
			if (cleanupTimer !== null) {
				clearTimeout(cleanupTimer);
				cleanupTimer = null;
			}
			removeIframeSafely(createdIframe);
		};

		if (typeof frameWindow.addEventListener === "function") {
			frameWindow.addEventListener("afterprint", cleanupOnce, { once: true });
		}
		cleanupTimer = setTimeout(cleanupOnce, cleanupDelayMs);
		unrefTimerIfSupported(cleanupTimer);

		return { printed: true };
	} catch (iframeErr: unknown) {
		logger.warn("[HardwarePrinter] Hidden iframe creation error:", iframeErr);
		return { printed: false, reason: "Окно печати заблокировано браузером" };
	} finally {
		if (iframe && appended && !deferredCleanupScheduled) {
			iframe.onload = null;
			iframe.onerror = null;
			removeIframeSafely(iframe);
		}
	}
}

/**
 * High-resilience browser printer with Popup-Blocker interception:
 * 1. Tries window.open() popup print dialog.
 * 2. If blocked by browser (Safari / Chrome -> returns null), alerts user and falls back
 *    to a hidden background <iframe> print, awaiting onload/readyState before reporting printed.
 * 3. If iframe print fails or times out, falls back to direct file download and reports failed.
 */
export async function printHtmlWithBrowserPopupFallback(
	htmlContent: string,
	options: BrowserPrintOptions = {},
	onDownloadFallback: (html: string, filename: string) => void,
): Promise<HardwarePrintResult> {
	const nowIso = new Date().toISOString();
	const filename = options.downloadFilename || `thermal_receipt_${Date.now()}.html`;

	if (typeof window === "undefined" || typeof document === "undefined") {
		return {
			success: false,
			status: "failed",
			interfaceUsed: "browser_dialog",
			printedAt: nowIso,
			error: "Окружение браузера недоступно для печати",
		};
	}

	const safeHtmlContent = stripExecutablePrintScripts(htmlContent);
	const tryDownloadFallback = (reason: string): HardwarePrintResult => {
		let downloaded = false;
		let downloadErrMsg: string | undefined;
		try {
			onDownloadFallback(safeHtmlContent, filename);
			downloaded = true;
			options.onFallbackExecuted?.("download");
		} catch (downloadErr: unknown) {
			downloadErrMsg = downloadErr instanceof Error ? downloadErr.message : String(downloadErr);
			clientLogger.warn("[HardwarePrinter] Download fallback failed", downloadErr, {
				module: "webUsbAndNetworkTransport",
			});
		}
		return {
			success: false,
			status: "failed",
			interfaceUsed: "browser_dialog",
			printedAt: nowIso,
			error: downloaded
				? `${reason}. Файл сохранён для ручной печати.`
				: `${reason}. Не удалось сохранить файл для ручной печати${downloadErrMsg ? `: ${downloadErrMsg}` : ""}.`,
		};
	};

	// 1. Attempt standard popup print window
	let printWindow: Window | null = null;
	try {
		printWindow = window.open(
			"",
			"_blank",
			"width=460,height=680,menubar=no,toolbar=no,location=no,status=no,resizable=yes,scrollbars=yes",
		);
	} catch (popupErr: unknown) {
		logger.warn("[HardwarePrinter] window.open failed due to popup restriction:", popupErr);
		printWindow = null;
	}

	// 2. Intercept Popup Blocker
	if (!printWindow || printWindow.closed || typeof printWindow.closed === "undefined") {
		logger.warn("[HardwarePrinter] Popup blocker intercepted on window.open. Triggering fallback channels.");
		options.onPopupBlocked?.();
		showToast(
			"Браузер заблокировал окно печати — запускаем фоновую печать.",
			"warning",
			5000,
		);

		// Fallback A: Hidden background iframe print (awaits onload / readyState === "complete")
		options.onFallbackExecuted?.("iframe");
		const iframeResult = await printHtmlViaHiddenIframe(safeHtmlContent, options);
		if (iframeResult.printed) {
			options.onSuccess?.();
			return {
				success: true,
				status: "printed",
				interfaceUsed: "browser_dialog",
				printedAt: nowIso,
			};
		}

		// Fallback B: Direct download of printable receipt (not printed yet)
		return tryDownloadFallback(iframeResult.reason);
	}

	// 3. Popup window opened normally: write and trigger print
	if (printWindow) {
		try {
			printWindow.document.open();
			printWindow.document.write(safeHtmlContent);
			printWindow.document.close();
			try {
				printWindow.opener = null;
			} catch (openerErr: unknown) {
				logger.warn("[HardwarePrinter] Failed to clear popup opener:", openerErr);
			}
			printWindow.focus();

			return {
				success: true,
				status: "printed",
				interfaceUsed: "browser_dialog",
				printedAt: nowIso,
			};
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : "Ошибка записи во всплывающее окно печати";
			clientLogger.warn("[HardwarePrinter] Popup write error, falling back to download", err, {
				module: "webUsbAndNetworkTransport",
			});
			return tryDownloadFallback(`Не удалось открыть печать: ${msg}`);
		}
	}

	// Fallback when printWindow is null
	return tryDownloadFallback("Окно печати недоступно");
}

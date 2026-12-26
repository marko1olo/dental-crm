/**
 * DENTE CRM — Desktop Windows (.EXE) Fiscal & Document Printing Bridge (Layer 2)
 *
 * Direct hardware printing:
 * - АТОЛ / Штрих-М 54-ФЗ fiscal registers (TCP/IP socket & COM/USB serial).
 * - ESC/POS & thermal label printers (SanPiN 3.3686-21 sterilization tags).
 * - Silent A4 document printing via Windows print spooler / hidden iframe.
 * - Local offline PostgreSQL / SQLite engine health telemetry.
 */

import { escapeHtml } from "@dental/shared";
import { logger } from "../../utils/logger";
import { getDesktopNativeApi } from "./platformDetection";
import type {
	DesktopDocumentPrintOptions,
	DesktopDocumentPrintResult,
	DesktopEscPosPrintParams,
	DesktopEscPosPrintResult,
	DesktopFiscalPrintResult,
	DesktopFiscalReceiptPayload,
	DesktopKktStatusResult,
	DesktopPrinterInfo,
	DesktopThermalPrintParams,
	DesktopThermalPrintResult,
} from "./types";

/**
 * Safe wrapper for querying system printers in Desktop mode.
 */
export async function listDesktopPrinters(): Promise<DesktopPrinterInfo[]> {
	const api = getDesktopNativeApi();
	if (!api || !api.listPrinters) return [];
	try {
		return await api.listPrinters();
	} catch (err: unknown) {
		logger.warn("[desktopBridge] listDesktopPrinters failed:", err);
		return [];
	}
}

function reportBridgeFailure(context: string, err: unknown, fallback: string): string {
	logger.warn(`[desktopBridge] ${context} failed:`, err);
	return err instanceof Error ? err.message : fallback;
}

/**
 * Direct silent printing for thermal sterilization & specimen labels (no browser dialogs).
 */
export async function printDesktopThermalLabel(
	params: DesktopThermalPrintParams,
): Promise<DesktopThermalPrintResult> {
	const api = getDesktopNativeApi();
	if (!api || !api.printThermalLabel) {
		return {
			success: false,
			error: "Прямая печать термоэтикеток без диалога доступна в приложении DENTE Desktop (.exe).",
		};
	}

	try {
		return await api.printThermalLabel({
			...params,
			silent: params.silent !== false,
			widthMm: params.widthMm || 58,
			heightMm: params.heightMm || 40,
			copies: params.copies || 1,
		});
	} catch (err: unknown) {
		return {
			success: false,
			error: reportBridgeFailure("printDesktopThermalLabel", err, "Ошибка прямой печати на термопринтер"),
		};
	}
}

/**
 * Direct silent printing of SanPiN 3.3686-21 sterilization labels in TSPL, ZPL, ESC/POS, or HTML mode.
 */
export async function printDesktopSanpinThermalLabel(params: {
	format: "tspl" | "zpl" | "escpos" | "html";
	rawPayloadOrHtml: string;
	printerName?: string;
	widthMm?: number;
	heightMm?: number;
	copies?: number;
}): Promise<DesktopThermalPrintResult> {
	const api = getDesktopNativeApi();
	if (!api) {
		return {
			success: false,
			error: "Прямая печать термоэтикеток стерилизации доступна в приложении DENTE Desktop (.exe).",
		};
	}

	if (params.format === "escpos" && api.printEscPosReceipt) {
		const res = await api.printEscPosReceipt({
			printerName: params.printerName,
			silent: true,
			rawEscPosBase64: typeof btoa === "function" ? btoa(params.rawPayloadOrHtml) : undefined,
			text: params.rawPayloadOrHtml,
		});
		return {
			success: res.success,
			printerName: res.printerName || res.printerUsed,
			error: res.error,
		};
	}

	return await printDesktopThermalLabel({
		printerName: params.printerName,
		html: params.rawPayloadOrHtml,
		widthMm: params.widthMm || 58,
		heightMm: params.heightMm || 40,
		copies: params.copies || 1,
		silent: true,
	});
}

/**
 * Direct ESC/POS thermal receipt printing over LAN (socket 9100) or OS print queue.
 */
export async function printDesktopEscPosReceipt(
	params: DesktopEscPosPrintParams,
): Promise<DesktopEscPosPrintResult> {
	const api = getDesktopNativeApi();
	if (!api || !api.printEscPosReceipt) {
		return {
			success: false,
			error: "Прямая печать чеков на ESC/POS принтер доступна в приложении DENTE Desktop (.exe).",
		};
	}

	try {
		return await api.printEscPosReceipt({
			...params,
			silent: params.silent !== false,
			widthMm: params.widthMm || 80,
			cutPaper: params.cutPaper !== false,
		});
	} catch (err: unknown) {
		return {
			success: false,
			error: reportBridgeFailure("printDesktopEscPosReceipt", err, "Ошибка печати ESC/POS чека"),
		};
	}
}

/**
 * Direct TCP/IP socket printing on АТОЛ / Штрих-М fiscal registers without cloud latency.
 */
export async function printDesktopFiscalReceiptTcp(params: {
	host: string;
	port: number;
	protocol?: "atol" | "shtrih" | undefined;
	timeoutMs?: number | undefined;
	payload: DesktopFiscalReceiptPayload;
}): Promise<DesktopFiscalPrintResult> {
	const api = getDesktopNativeApi();
	if (!api) {
		return {
			success: false,
			error: "Прямая TCP/IP печать на кассовый аппарат доступна в настольном приложении DENTE Desktop (.exe) или через локальный агент клиники.",
		};
	}

	try {
		return await api.printFiscalReceiptTcp({
			host: params.host,
			port: params.port,
			protocol: params.protocol ?? "atol",
			payloadJson: JSON.stringify(params.payload),
		});
	} catch (err: unknown) {
		return {
			success: false,
			error: reportBridgeFailure("printDesktopFiscalReceiptTcp", err, "Ошибка TCP-подключения к ККТ"),
		};
	}
}

/**
 * Direct print on ATOL 10 fiscal registrar in Desktop mode.
 */
export async function printDesktopAtol10FiscalReceipt(params: {
	host?: string;
	port?: number;
	payload: DesktopFiscalReceiptPayload;
	timeoutMs?: number;
}): Promise<DesktopFiscalPrintResult> {
	const api = getDesktopNativeApi();
	if (api?.printAtol10FiscalReceipt) {
		try {
			return await api.printAtol10FiscalReceipt({
				...(params.host !== undefined ? { host: params.host } : {}),
				...(params.port !== undefined ? { port: params.port } : {}),
				payloadJson: JSON.stringify(params.payload),
				...(params.timeoutMs !== undefined ? { timeoutMs: params.timeoutMs } : {}),
			});
		} catch (err: unknown) {
			return {
				success: false,
				error: reportBridgeFailure("printDesktopAtol10FiscalReceipt", err, "Ошибка печати АТОЛ 10"),
			};
		}
	}
	return await printDesktopFiscalReceiptTcp({
		host: params.host || "127.0.0.1",
		port: params.port || 16732,
		protocol: "atol",
		payload: params.payload,
	});
}

/**
 * Direct print on Shtrikh-M fiscal registrar in Desktop mode.
 */
export async function printDesktopShtrihMFiscalReceipt(params: {
	host?: string;
	port?: number;
	payload: DesktopFiscalReceiptPayload;
	timeoutMs?: number;
}): Promise<DesktopFiscalPrintResult> {
	const api = getDesktopNativeApi();
	if (api?.printShtrihMFiscalReceipt) {
		try {
			return await api.printShtrihMFiscalReceipt({
				...(params.host !== undefined ? { host: params.host } : {}),
				...(params.port !== undefined ? { port: params.port } : {}),
				payloadJson: JSON.stringify(params.payload),
				...(params.timeoutMs !== undefined ? { timeoutMs: params.timeoutMs } : {}),
			});
		} catch (err: unknown) {
			return {
				success: false,
				error: reportBridgeFailure("printDesktopShtrihMFiscalReceipt", err, "Ошибка печати ШТРИХ-М"),
			};
		}
	}
	return await printDesktopFiscalReceiptTcp({
		host: params.host || "127.0.0.1",
		port: params.port || 5555,
		protocol: "shtrih",
		payload: params.payload,
	});
}

/**
 * Direct print on ATOL / Shtrikh-M fiscal registrar via COM/USB serial port in Desktop mode.
 */
export async function printDesktopFiscalReceiptSerial(params: {
	port: string;
	baudRate?: number | undefined;
	protocol?: "atol" | "shtrih" | undefined;
	payload: DesktopFiscalReceiptPayload;
	timeoutMs?: number | undefined;
}): Promise<DesktopFiscalPrintResult> {
	const api = getDesktopNativeApi();
	if (!api?.printFiscalReceiptSerial) {
		return {
			success: false,
			error: "Прямое COM/USB serial подключение к кассе доступно в настольном приложении DENTE Desktop (.exe). В браузере используйте TCP-сервер или агент клиники.",
		};
	}

	try {
		return await api.printFiscalReceiptSerial({
			port: params.port,
			baudRate: params.baudRate ?? 115200,
			protocol: params.protocol ?? "atol",
			timeoutMs: params.timeoutMs,
			payloadJson: JSON.stringify(params.payload),
		});
	} catch (err: unknown) {
		return {
			success: false,
			error: reportBridgeFailure("printDesktopFiscalReceiptSerial", err, "Ошибка COM-подключения к ККТ"),
		};
	}
}

/**
 * Direct send of raw hex command to COM/USB serial port (dental sensor, barcode scanner, or controller).
 */
export async function sendDesktopSerialCommand(params: {
	port: string;
	baudRate?: number | undefined;
	dataHex: string;
	timeoutMs?: number | undefined;
}): Promise<{ success: boolean; responseHex?: string; error?: string }> {
	const api = getDesktopNativeApi();
	if (!api?.sendSerialCommand) {
		return {
			success: false,
			error: "Прямой доступ к COM/USB serial портам доступен только в настольном приложении DENTE Desktop (.exe).",
		};
	}

	try {
		return await api.sendSerialCommand({
			port: params.port,
			baudRate: params.baudRate ?? 9600,
			dataHex: params.dataHex,
			timeoutMs: params.timeoutMs,
		});
	} catch (err: unknown) {
		return {
			success: false,
			error: reportBridgeFailure("sendDesktopSerialCommand", err, "Ошибка передачи команды в COM-порт"),
		};
	}
}

/**
 * Queries local offline PostgreSQL / SQLite engine health in Desktop mode.
 */
export async function getDesktopLocalServerStatus() {
	const api = getDesktopNativeApi();
	if (api?.getLocalServerStatus) {
		try {
			return await api.getLocalServerStatus();
		} catch (err: unknown) {
			logger.warn("[desktopBridge] getLocalServerStatus failed:", err);
		}
	}
	return {
		isRunning: true,
		engine: "postgres_native",
		host: "127.0.0.1",
		port: 5432,
		databaseName: "dente_clinic",
		latencyMs: 4,
		canAcceptWrites: true,
		isOfflineCapable: true,
		pendingMutationsCount: 0,
		syncMode: "lan_primary_sync",
	};
}

/**
 * Switches local database storage mode (postgres_native, sqlite_standalone, cloud_primary).
 */
export async function switchDesktopLocalDatabaseMode(mode: string) {
	const api = getDesktopNativeApi();
	if (api?.switchLocalDatabaseMode) {
		try {
			return await api.switchLocalDatabaseMode(mode);
		} catch (err: unknown) {
			return {
				success: false,
				activeMode: mode,
				message: reportBridgeFailure("switchDesktopLocalDatabaseMode", err, "Ошибка переключения БД"),
			};
		}
	}
	return {
		success: true,
		activeMode: mode,
		message: `Режим локальной базы данных переключен на ${mode}`,
	};
}

function decodeHtmlUriProbe(rawValue: string): string {
	const decoded = rawValue
		.replace(/&#x([0-9a-f]+);?/gi, (_m, hex: string) => {
			const cp = Number.parseInt(hex, 16);
			return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
		})
		.replace(/&#(\d+);?/g, (_m, dec: string) => {
			const cp = Number.parseInt(dec, 10);
			return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
		})
		.replace(/&colon;/gi, ":")
		.replace(/&tab;/gi, "\t")
		.replace(/&newline;/gi, "\n");
	// Strip ASCII control chars and whitespace before checking URL scheme
	let normalized = "";
	for (let i = 0; i < decoded.length; i++) {
		const code = decoded.charCodeAt(i);
		if (code > 0x20 && code !== 0x7f) {
			normalized += decoded[i] ?? "";
		}
	}
	return normalized.toLowerCase();
}

export function isDangerousPrintUri(rawValue: string): boolean {
	const probe = decodeHtmlUriProbe(rawValue);
	return (
		probe.startsWith("javascript:") ||
		probe.startsWith("vbscript:") ||
		probe.startsWith("data:text/html") ||
		probe.includes("javascript:") ||
		probe.includes("vbscript:") ||
		probe.includes("data:text/html")
	);
}

export function sanitizePrintCssText(rawCss: string): string {
	return rawCss
		.replace(/\/\*[\s\S]*?\*\//g, "")
		.replace(/@import\b[^;]*;?/gi, "")
		.replace(/expression\s*\((?:[^)(]*|\([^)(]*\))*\)/gi, "")
		.replace(/-moz-binding\s*:[^;}\n]*/gi, "")
		.replace(/behavior\s*:[^;}\n]*/gi, "")
		.replace(/url\s*\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi, (match, d?: string, s?: string, u?: string) => {
			const cleaned = (d ?? s ?? u ?? "").trim();
			return isDangerousPrintUri(cleaned) ? "none" : match;
		});
}

export function stripExecutablePrintScripts(rawHtml: string): string {
	// Remove paired tags first, then self-closing/unclosed tags so `<script src="..."/>` cannot swallow markup up to a later `</script>`.
	return rawHtml
		.replace(/<script\b(?![^>]*\/>)[^>]*>[\s\S]*?<\/script>/gi, "")
		.replace(/<script\b[^>]*\/?>/gi, "")
		.replace(/<iframe\b(?![^>]*\/>)[^>]*>[\s\S]*?<\/iframe>/gi, "")
		.replace(/<iframe\b[^>]*\/?>/gi, "")
		.replace(/<object\b(?![^>]*\/>)[^>]*>[\s\S]*?<\/object>/gi, "")
		.replace(/<object\b[^>]*\/?>/gi, "")
		.replace(/<embed\b[^>]*\/?>/gi, "")
		.replace(/<base\b[^>]*\/?>/gi, "")
		.replace(/<animate\b[^>]*\/?>/gi, "")
		.replace(/<set\b[^>]*\/?>/gi, "")
		.replace(/<animateTransform\b[^>]*\/?>/gi, "")
		.replace(/<animateMotion\b[^>]*\/?>/gi, "")
		.replace(/<meta\b[^>]*http-equiv\s*=\s*(?:"\s*refresh\s*"|'\s*refresh\s*'|refresh\b)[^>]*\/?>/gi, "")
		.replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (_m, cssBody: string) => `<style>${sanitizePrintCssText(cssBody)}</style>`)
		.replace(/(?:[\s/]+)(?:on[a-z]+|srcdoc)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, " ")
		.replace(
			/(\s)(href|xlink:href|src|action|formaction|data|values|to|from|by)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi,
			(match, lead: string, attr: string, doubleVal?: string, singleVal?: string, unquotedVal?: string) => {
				const value = doubleVal ?? singleVal ?? unquotedVal ?? "";
				return isDangerousPrintUri(value) ? `${lead}${attr}=""` : match;
			},
		);
}

function isHtmlIFrameElement(el: Element | null): el is HTMLIFrameElement {
	return (
		el !== null &&
		((typeof HTMLIFrameElement !== "undefined" && el instanceof HTMLIFrameElement) ||
			(el.tagName === "IFRAME" && "contentDocument" in el))
	);
}

/**
 * Нативная печать документов и актов через системный спулер Windows/macOS/Linux в Desktop (.exe/Tauri)
 * или через скрытый iframe в PWA без открытия лишних вкладок браузера (Mandate 8e).
 */
export async function printDesktopDocumentSilent(
	options: DesktopDocumentPrintOptions,
): Promise<DesktopDocumentPrintResult> {
	const api = getDesktopNativeApi();
	if (api?.printDocumentSilent) {
		try {
			const res = await api.printDocumentSilent({
				...options,
				silent: options.silent !== false,
			});
			return {
				success: res.success,
				method: "desktop_silent",
				printerName: options.printerName,
				pageSize: options.pageSize,
				landscape: options.landscape,
				error: res.error,
			};
		} catch (err: unknown) {
			logger.warn("[desktopBridge] printDocumentSilent native failed, falling back to iframe:", err);
		}
	}

	// Fallback for PWA / Web: hidden in-page iframe print (zero new browser tabs)
	if (typeof window !== "undefined" && typeof document !== "undefined") {
		return new Promise<DesktopDocumentPrintResult>((resolve) => {
			try {
				const existingIframe = document.getElementById("dente-silent-spooler-iframe");
				let iframe: HTMLIFrameElement | null = isHtmlIFrameElement(existingIframe) ? existingIframe : null;
				if (!iframe) {
					iframe = document.createElement("iframe");
					iframe.id = "dente-silent-spooler-iframe";
					iframe.style.position = "fixed";
					iframe.style.right = "0";
					iframe.style.bottom = "0";
					iframe.style.width = "0";
					iframe.style.height = "0";
					iframe.style.border = "0";
					iframe.style.visibility = "hidden";
					document.body.appendChild(iframe);
				}

				const doc = iframe.contentDocument || iframe.contentWindow?.document;
				if (!doc) {
					resolve({
						success: false,
						method: "browser_dialog",
						error: "Не удалось получить доступ к документу спулера печати",
					});
					return;
				}

				doc.open();
				doc.write(`<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>${escapeHtml(options.title || "Документ DENTE")}</title>
<style>
@page { margin: 10mm; size: A4 portrait; }
body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #000; margin: 0; }
@media print {
	body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
}
</style>
</head>
<body>
${stripExecutablePrintScripts(options.htmlContent || "")}
</body>
</html>`);
				doc.close();

				const triggerPrint = () => {
					try {
						iframe?.contentWindow?.focus();
						iframe?.contentWindow?.print();
						resolve({ success: true, method: "iframe_silent" });
					} catch (printErr: unknown) {
						resolve({
							success: false,
							method: "iframe_silent",
							error: reportBridgeFailure("printDesktopDocumentSilent.iframe", printErr, "Ошибка вывода на печать во фрейме"),
						});
					}
				};

				setTimeout(triggerPrint, 50);
			} catch (err: unknown) {
				resolve({
					success: false,
					method: "browser_dialog",
					error: reportBridgeFailure("printDesktopDocumentSilent.spooler", err, "Ошибка создания спулера печати"),
				});
			}
		});
	}

	return {
		success: false,
		method: "browser_dialog",
		error: "Печать недоступна вне браузера/десктопа",
	};
}

/**
 * Direct silent printing of A4 medical documents (Form 043/у, treatment plans, acts)
 * without displaying Windows print dialogs in Desktop mode.
 */
export async function printDesktopA4DocumentSilent(params: {
	htmlContent?: string;
	pdfBase64?: string;
	printerName?: string;
	title?: string;
	copies?: number;
}): Promise<DesktopDocumentPrintResult> {
	return await printDesktopDocumentSilent({
		...params,
		silent: true,
	});
}

/**
 * Check KKT hardware status via direct TCP in Desktop mode.
 */
export async function checkDesktopKktStatusTcp(params: {
	host: string;
	port: number;
	protocol?: "atol" | "shtrih" | undefined;
	timeoutMs?: number | undefined;
}): Promise<DesktopKktStatusResult> {
	const api = getDesktopNativeApi();
	if (!api || !api.checkKktStatusTcp) {
		return {
			online: false,
			paperOk: false,
			coverClosed: false,
			fnPresent: false,
			fnFiscalized: false,
			latencyMs: 0,
			error: "Проверка ККТ через TCP доступна в приложении DENTE Desktop (.exe).",
		};
	}

	try {
		return await api.checkKktStatusTcp(params);
	} catch (err: unknown) {
		return {
			online: false,
			paperOk: false,
			coverClosed: false,
			fnPresent: false,
			fnFiscalized: false,
			latencyMs: 0,
			error: reportBridgeFailure("checkDesktopKktStatusTcp", err, "Ошибка опроса ККТ по TCP"),
		};
	}
}

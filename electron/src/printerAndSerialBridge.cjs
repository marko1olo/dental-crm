/**
 * DENTE Dental CRM — System Printers, Silent A4 Spooling, ESC/POS & COM Serial Ports
 */

const crypto = require("node:crypto");
const net = require("node:net");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { pathToFileURL } = require("node:url");
const { promisify } = require("node:util");
const { createDesktopLogger } = require("./desktopLogger.cjs");
const { isAllowedKktHost } = require("./lanBeaconDesktopBridge.cjs");
const { encodeCp866Buffer } = require("./posTerminalBridge.cjs");
const { writeBufferDurableSync } = require("./zeroBrickFleetGuard.cjs");

const execFileAsync = promisify(execFile);
const logger = createDesktopLogger("PrinterSerialBridge");

const MIN_THERMAL_MM = 10;
const MAX_THERMAL_MM = 300;
const ALLOWED_PRINT_PAGE_SIZES = new Set(["A4", "A5", "Letter", "Legal"]);
const STRICT_BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;
const MAX_RAW_ESCPOS_BASE64_CHARS = 1_400_000;
const MIN_PRINT_TIMEOUT_MS = 100;
const MAX_PRINT_TIMEOUT_MS = 60_000;
const PRINT_CSP_META =
	"<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src 'self' data: file:; style-src 'unsafe-inline'; font-src 'self' data:; object-src 'none'; base-uri 'none';\">";
const PRINT_CSP_META_PDF =
	"<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src 'self' data: file:; style-src 'unsafe-inline'; font-src 'self' data:; object-src 'self' file:; base-uri 'none';\">";
const PS_UTF8_PREFIX =
	"[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);$OutputEncoding=[Console]::OutputEncoding; ";

function validatePrintTimeoutMs(timeoutMs) {
	if (typeof timeoutMs !== "number" || !Number.isFinite(timeoutMs)) return false;
	return timeoutMs >= MIN_PRINT_TIMEOUT_MS && timeoutMs <= MAX_PRINT_TIMEOUT_MS;
}

function sanitizePrintHtml(rawHtml, options = {}) {
	let html = String(rawHtml || "");
	const allowInternalPdfUrl =
		typeof options.allowInternalPdfUrl === "string" && options.allowInternalPdfUrl.startsWith("file://")
			? options.allowInternalPdfUrl
			: null;
	// Remove executable scripts, meta CSP/refresh overrides, embeds, and nested browsing contexts.
	html = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
	html = html.replace(/<script\b[^>]*\/?>/gi, "");
	html = html.replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, "");
	html = html.replace(/<iframe\b[^>]*\/?>/gi, "");
	html = html.replace(/<object\b[^>]*>[\s\S]*?<\/object>/gi, "");
	html = html.replace(/<object\b[^>]*\/?>/gi, "");
	html = html.replace(/<foreignobject\b[^>]*>[\s\S]*?<\/foreignobject>/gi, "");
	html = html.replace(/<embed\b[^>]*>[\s\S]*?<\/embed>/gi, (match) => {
		if (allowInternalPdfUrl && match.includes(`src="${allowInternalPdfUrl}"`) && /type\s*=\s*"application\/pdf"/i.test(match)) {
			return match;
		}
		return "";
	});
	html = html.replace(/<embed\b[^>]*\/?>/gi, (match) => {
		if (allowInternalPdfUrl && match.includes(`src="${allowInternalPdfUrl}"`) && /type\s*=\s*"application\/pdf"/i.test(match)) {
			return match;
		}
		return "";
	});
	html = html.replace(/<meta\b[^>]*>/gi, (tag) => {
		if (/http-equiv\s*=\s*(?:"\s*(?:content-security-policy|refresh)\s*"|'\s*(?:content-security-policy|refresh)\s*'|\s*(?:content-security-policy|refresh)(?=[\s/>]))/i.test(tag)) {
			return "";
		}
		return tag;
	});
	html = html.replace(/(?<=[\s/])on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
	html = html.replace(/(?<=[\s/])(href|src|xlink:href|action|formaction|data)\s*=\s*(?:"\s*(?:javascript|vbscript|data:text\/html)[^"]*"|'\s*(?:javascript|vbscript|data:text\/html)[^']*'|\s*(?:javascript|vbscript|data:text\/html)[^\s>]*)/gi, "");
	const cspTag = allowInternalPdfUrl ? PRINT_CSP_META_PDF : PRINT_CSP_META;
	if (/<head\b[^>]*>/i.test(html)) {
		html = html.replace(/<head\b[^>]*>/i, (match) => `${match}${cspTag}`);
	} else {
		html = `<!DOCTYPE html><html><head>${cspTag}<meta charset="utf-8"></head><body>${html}</body></html>`;
	}
	return html;
}

function unlinkTempFileQuietly(filePath) {
	if (!filePath) return;
	try {
		fs.unlinkSync(filePath);
	} catch (unlinkErr) {
		const code = unlinkErr && typeof unlinkErr === "object" && "code" in unlinkErr ? String(unlinkErr.code) : "";
		if (code !== "ENOENT") {
			logger.debug("Failed to remove temporary print file", {
				filePath,
				error: unlinkErr instanceof Error ? unlinkErr.message : String(unlinkErr),
			});
		}
	}
}

function isValidThermalDimensionMm(value) {
	return typeof value === "number" && Number.isFinite(value) && value >= MIN_THERMAL_MM && value <= MAX_THERMAL_MM;
}

function normalizeAllowedPageSize(rawPageSize) {
	if (rawPageSize === undefined || rawPageSize === null || rawPageSize === "") return "A4";
	if (typeof rawPageSize !== "string") return null;
	const trimmed = rawPageSize.trim();
	return ALLOWED_PRINT_PAGE_SIZES.has(trimmed) ? trimmed : null;
}

const KNOWN_USB_SERIAL_VENDORS = {
	"2912": "АТОЛ (ATOL)",
	"0403": "FTDI",
	"1A86": "WCH CH340",
	"10C4": "Silicon Labs CP210x",
};

function parseUsbVidPid(pnpDeviceId) {
	const match = String(pnpDeviceId || "").match(/VID_([0-9A-Fa-f]{4}).*PID_([0-9A-Fa-f]{4})/);
	if (!match) return { vendorId: undefined, productId: undefined, chipVendor: undefined };
	const vidHex = match[1].toUpperCase();
	const pidHex = match[2].toUpperCase();
	return {
		vendorId: `0x${vidHex}`,
		productId: `0x${pidHex}`,
		chipVendor: KNOWN_USB_SERIAL_VENDORS[vidHex],
	};
}

const WIN32_RAW_WRITEPRINTER_PS = [
	"$ErrorActionPreference = 'Stop'",
	"$code = @'",
	"using System;",
	"using System.Runtime.InteropServices;",
	"public class DenteElectronRawPrinter {",
	"  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]",
	"  public class DOCINFOW { [MarshalAs(UnmanagedType.LPWStr)] public string pDocName; [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile; [MarshalAs(UnmanagedType.LPWStr)] public string pDataType; }",
	'  [DllImport("winspool.Drv", EntryPoint="OpenPrinterW", SetLastError=true, CharSet=CharSet.Unicode)]',
	"  public static extern bool OpenPrinter(string szPrinter, out IntPtr hPrinter, IntPtr pd);",
	'  [DllImport("winspool.Drv", SetLastError=true)] public static extern bool ClosePrinter(IntPtr hPrinter);',
	'  [DllImport("winspool.Drv", EntryPoint="StartDocPrinterW", SetLastError=true, CharSet=CharSet.Unicode)]',
	"  public static extern bool StartDocPrinter(IntPtr hPrinter, int level, [In] DOCINFOW di);",
	'  [DllImport("winspool.Drv", SetLastError=true)] public static extern bool EndDocPrinter(IntPtr hPrinter);',
	'  [DllImport("winspool.Drv", SetLastError=true)] public static extern bool StartPagePrinter(IntPtr hPrinter);',
	'  [DllImport("winspool.Drv", SetLastError=true)] public static extern bool EndPagePrinter(IntPtr hPrinter);',
	'  [DllImport("winspool.Drv", SetLastError=true)]',
	"  public static extern bool WritePrinter(IntPtr hPrinter, byte[] pBytes, int dwCount, out int dwWritten);",
	"  public static int SendFile(string printerName, byte[] data, string docName) {",
	"    IntPtr hPrinter;",
	"    if (!OpenPrinter(printerName, out hPrinter, IntPtr.Zero)) throw new Exception(\"OpenPrinter failed: \" + Marshal.GetLastWin32Error());",
	"    try {",
	"      var di = new DOCINFOW { pDocName = docName, pDataType = \"RAW\" };",
	"      if (!StartDocPrinter(hPrinter, 1, di)) throw new Exception(\"StartDocPrinter failed: \" + Marshal.GetLastWin32Error());",
	"      try {",
	"        if (!StartPagePrinter(hPrinter)) throw new Exception(\"StartPagePrinter failed: \" + Marshal.GetLastWin32Error());",
	"        int written = 0;",
	"        if (!WritePrinter(hPrinter, data, data.Length, out written)) throw new Exception(\"WritePrinter failed: \" + Marshal.GetLastWin32Error());",
	"        EndPagePrinter(hPrinter);",
	"        return written;",
	"      } finally { EndDocPrinter(hPrinter); }",
	"    } finally { ClosePrinter(hPrinter); }",
	"  }",
	"}",
	"'@",
	"Add-Type -TypeDefinition $code -Language CSharp",
	"$bytes = [System.IO.File]::ReadAllBytes($env:DENTE_SPOOL_FILE)",
	"[DenteElectronRawPrinter]::SendFile($env:DENTE_PRINTER_NAME, $bytes, $env:DENTE_DOC_NAME)",
].join("\n");

function getElectronBrowserWindow() {
	try {
		return require("electron")?.BrowserWindow || null;
	} catch (err) {
		logger.debug("Electron BrowserWindow unavailable (Node harness)", {
			error: err instanceof Error ? err.message : String(err),
		});
		return null;
	}
}

async function getWindowsSerialPorts(deps = {}) {
	const ports = [];
	const platform = deps.platform || process.platform;
	if (platform !== "win32") {
		return ports;
	}
	const runExecFile = typeof deps.execFileAsyncFn === "function" ? deps.execFileAsyncFn : execFileAsync;
	const pnpByCom = new Map();

	try {
		const { stdout: pnpStdout } = await runExecFile(
			"powershell.exe",
			[
				"-NoProfile",
				"-NonInteractive",
				"-Command",
				`${PS_UTF8_PREFIX}Get-CimInstance Win32_PnPEntity -Filter "Name LIKE '%(COM%'" | Select-Object Name,Manufacturer,DeviceID | ConvertTo-Json -Compress`,
			],
			{ encoding: "utf8", timeout: 8000, windowsHide: true },
		);
		const trimmedPnp = String(pnpStdout || "").trim();
		if (trimmedPnp) {
			const parsed = JSON.parse(trimmedPnp);
			const list = Array.isArray(parsed) ? parsed : [parsed];
			for (const row of list) {
				if (!row || typeof row.Name !== "string") continue;
				const comMatch = row.Name.match(/\((COM\d+)\)/i);
				if (!comMatch || !comMatch[1]) continue;
				const portName = comMatch[1].toUpperCase();
				const ids = parseUsbVidPid(row.DeviceID);
				pnpByCom.set(portName, {
					path: portName,
					manufacturer: row.Manufacturer || ids.chipVendor || row.Name,
					serialNumber: portName,
					vendorId: ids.vendorId,
					productId: ids.productId,
					chipVendor: ids.chipVendor,
					pnpDeviceId: row.DeviceID || undefined,
				});
			}
		}
	} catch (err) {
		logger.debug("Win32_PnPEntity COM query failed; falling back to SERIALCOMM registry", {
			error: err instanceof Error ? err.message : String(err),
		});
	}

	try {
		const { stdout } = await runExecFile(
			"reg.exe",
			["query", "HKLM\\HARDWARE\\DEVICEMAP\\SERIALCOMM"],
			{ encoding: "utf8", timeout: 3000, windowsHide: true },
		);
		for (const line of String(stdout || "").split(/\r?\n/)) {
			const match = line.trim().match(/\s+REG_SZ\s+(COM\d+)/i);
			if (match && match[1]) {
				const portName = match[1].toUpperCase();
				const existing = pnpByCom.get(portName);
				if (existing) {
					ports.push(existing);
					pnpByCom.delete(portName);
				} else {
					ports.push({
						path: portName,
						manufacturer: "Serial Communication Port",
						serialNumber: portName,
						vendorId: undefined,
						productId: undefined,
					});
				}
			}
		}
	} catch (err) {
		logger.debug("No Windows SERIALCOMM entries or registry query failed", {
			error: err instanceof Error ? err.message : String(err),
		});
	}

	for (const remaining of pnpByCom.values()) {
		ports.push(remaining);
	}
	return ports;
}

async function getPosixSerialPorts(deps = {}) {
	const platform = deps.platform || process.platform;
	if (platform === "win32") {
		return [];
	}
	const devDir = typeof deps.devDir === "string" && deps.devDir.trim() ? deps.devDir.trim() : "/dev";
	const readdirFn =
		typeof deps.readdirFn === "function"
			? deps.readdirFn
			: (target) => fs.promises.readdir(target);
	let entries;
	try {
		entries = await readdirFn(devDir);
	} catch (err) {
		logger.debug("POSIX serial port scan skipped (device directory unavailable)", {
			devDir,
			platform,
			error: err instanceof Error ? err.message : String(err),
		});
		return [];
	}

	const isDarwin = platform === "darwin";
	const matcher = isDarwin ? /^cu\./i : /^(ttyUSB|ttyACM|rfcomm)\d+$/;
	const excluded = isDarwin ? /^cu\.(debug-console|Bluetooth-Incoming-Port)$/i : null;
	const manufacturer = isDarwin ? "macOS Serial Device" : "Linux USB Serial Device";

	return (Array.isArray(entries) ? entries : [])
		.map((entry) => String(entry || ""))
		.filter((name) => name && matcher.test(name) && !(excluded && excluded.test(name)))
		.sort()
		.map((name) => ({
			path: path.posix.join(devDir, name),
			manufacturer,
			serialNumber: name,
			vendorId: undefined,
			productId: undefined,
		}));
}

async function getSystemPrinters(getMainWindow) {
	const mainWindow = typeof getMainWindow === "function" ? getMainWindow() : null;
	if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents?.getPrintersAsync) {
		try {
			const rawPrinters = await mainWindow.webContents.getPrintersAsync();
			return rawPrinters.map((p) => ({
				name: p.name,
				isDefault: Boolean(p.isDefault),
				status: p.status,
				isThermal: /thermal|label|zebra|xprinter|tsc|godex|pos-?58|pos-?80|bixolon|citizen|gprinter/i.test(p.name),
			}));
		} catch (err) {
			logger.warn("Error querying Electron webContents printers", err);
		}
	}

	if (process.platform === "win32") {
		try {
			const { stdout } = await execFileAsync(
				"powershell.exe",
				[
					"-NoProfile",
					"-NonInteractive",
					"-Command",
					`${PS_UTF8_PREFIX}Get-Printer | Select-Object Name,Default,PrinterStatus | ConvertTo-Json -Compress`,
				],
				{ encoding: "utf8", timeout: 10000, windowsHide: true },
			);
			const trimmed = stdout.trim();
			if (trimmed) {
				const parsed = JSON.parse(trimmed);
				const list = Array.isArray(parsed) ? parsed : [parsed];
				return list
					.filter((p) => p && typeof p.Name === "string")
					.map((p) => ({
						name: p.Name,
						isDefault: Boolean(p.Default),
						status: typeof p.PrinterStatus === "number" ? p.PrinterStatus : 0,
						isThermal: /thermal|label|zebra|xprinter|tsc|godex|pos-?58|pos-?80|bixolon|citizen|gprinter/i.test(p.Name),
					}));
			}
		} catch (err) {
			logger.warn("PowerShell Get-Printer unavailable (spooler stopped or restricted)", {
				error: err instanceof Error ? err.message : String(err),
			});
		}
	}

	return [];
}

async function printWithHiddenWindow({
	contentHtml,
	printerName,
	silent = true,
	widthPx,
	heightPx,
	printOptions,
	timeoutMs,
	errorPrefix,
	fallbackPrinterName,
	tempFilesToClean = [],
	allowInternalPdfUrl = null,
}) {
	const extraTempFiles = Array.isArray(tempFilesToClean) ? [...tempFilesToClean] : [];
	const BrowserWindow = getElectronBrowserWindow();
	if (!BrowserWindow) {
		for (const f of extraTempFiles) unlinkTempFileQuietly(f);
		return {
			success: false,
			error: `${errorPrefix}: системный спулер Electron BrowserWindow недоступен вне графической оболочки`,
			printerName: printerName || fallbackPrinterName,
			silent: true,
		};
	}

	const safeTimeoutMs = validatePrintTimeoutMs(timeoutMs) ? Math.round(timeoutMs) : 6000;
	const safeHtml = sanitizePrintHtml(contentHtml, { allowInternalPdfUrl });
	const tempHtmlPath = path.join(os.tmpdir(), `dente_print_${crypto.randomBytes(6).toString("hex")}.html`);
	try {
		writeBufferDurableSync(tempHtmlPath, safeHtml, { mode: 0o600, encoding: "utf8" });
	} catch (writeErr) {
		unlinkTempFileQuietly(tempHtmlPath);
		for (const f of extraTempFiles) unlinkTempFileQuietly(f);
		return {
			success: false,
			error: `${errorPrefix}: не удалось подготовить временный файл печати (${writeErr instanceof Error ? writeErr.message : String(writeErr)})`,
			printerName: printerName || fallbackPrinterName,
			silent: true,
		};
	}
	const allTempFiles = [tempHtmlPath, ...extraTempFiles];
	const printFileUrl = pathToFileURL(tempHtmlPath).href;

	return new Promise((resolve) => {
		let printWin = new BrowserWindow({
			show: false,
			width: widthPx,
			height: heightPx,
			webPreferences: {
				nodeIntegration: false,
				contextIsolation: true,
				sandbox: true,
			},
		});
		let settled = false;

		printWin.webContents?.on?.("will-navigate", (event, navUrl) => {
			if (navUrl !== printFileUrl) {
				event.preventDefault();
			}
		});
		printWin.webContents?.setWindowOpenHandler?.(() => ({ action: "deny" }));

		const cleanup = () => {
			if (printWin) {
				printWin.destroy();
				printWin = null;
			}
			for (const f of allTempFiles) unlinkTempFileQuietly(f);
		};

		const finish = (res) => {
			if (settled) return;
			settled = true;
			clearTimeout(timeout);
			cleanup();
			resolve(res);
		};

		const timeout = setTimeout(() => {
			finish({
				success: false,
				error: `${errorPrefix}: таймаут ожидания спулера печати (${safeTimeoutMs}мс)`,
				printerName: printerName || fallbackPrinterName,
			});
		}, safeTimeoutMs);
		if (typeof timeout.unref === "function") timeout.unref();

		printWin.webContents.on("did-fail-load", (_event, errorCode, errorDescription) => {
			finish({
				success: false,
				error: `${errorPrefix}: ошибка загрузки печатной формы (${errorCode}: ${errorDescription || "unknown"})`,
			});
		});

		printWin.webContents.on("did-finish-load", () => {
			printWin.webContents.print(
				{
					silent: silent !== false,
					printBackground: true,
					deviceName: printerName || "",
					...printOptions,
				},
				(success, failureReason) => {
					if (!success) {
						return finish({
							success: false,
							error: `${errorPrefix}: ${failureReason || "печать отменена спулером"}`,
						});
					}
					finish({
						success: true,
						printedAt: new Date().toISOString(),
						printerName: printerName || fallbackPrinterName,
						silent: true,
					});
				},
			);
		});

		printWin.loadURL(printFileUrl).catch((err) => {
			finish({
				success: false,
				error: `${errorPrefix}: ошибка загрузки печатной формы (${err instanceof Error ? err.message : String(err)})`,
			});
		});
	});
}

async function printThermalLabel({
	html,
	text,
	printerName,
	silent = true,
	widthMm = 58,
	heightMm = 40,
	copies = 1,
} = {}) {
	if (!isValidThermalDimensionMm(widthMm) || !isValidThermalDimensionMm(heightMm)) {
		return {
			success: false,
			code: "INVALID_THERMAL_DIMENSIONS",
			error: `Некорректный размер этикетки: допустимо от ${MIN_THERMAL_MM} до ${MAX_THERMAL_MM} мм.`,
		};
	}
	const safeCopies = Number.isInteger(copies) && copies >= 1 && copies <= 999 ? copies : 1;
	const contentHtml =
		html ||
		[
			"<!DOCTYPE html><html><head><meta charset=\"utf-8\">",
			`<style>@page{size:${widthMm}mm ${heightMm}mm;margin:0;}`,
			"body{margin:0;font-family:sans-serif;font-size:10px;padding:2mm;}</style>",
			`</head><body><pre>${escapeHtml(text || "")}</pre></body></html>`,
		].join("");

	const res = await printWithHiddenWindow({
		contentHtml,
		printerName,
		silent,
		widthPx: Math.round(widthMm * 3.7795),
		heightPx: Math.round(heightMm * 3.7795),
		timeoutMs: 4000,
		errorPrefix: "Ошибка печати термоэтикетки",
		fallbackPrinterName: "Default Thermal Printer",
		printOptions: {
			margins: { marginType: "none" },
			pageSize: {
				width: Math.round(widthMm * 1000),
				height: Math.round(heightMm * 1000),
			},
			copies: safeCopies,
		},
	});

	return { ...res, widthMm, heightMm, copies: safeCopies };
}

// why: printer form params come from the renderer; unescaped interpolation lets
// markup in a title/receipt text break or spoof the spooled document.
function escapeHtml(text) {
	return String(text)
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&#39;");
}

async function printDocumentSilent({
	htmlContent,
	pdfBase64,
	printerName,
	title,
	silent = true,
	copies = 1,
	pageSize = "A4",
	landscape = false,
	margins = { marginType: "printableArea" },
} = {}) {
	const safePageSize = normalizeAllowedPageSize(pageSize);
	if (!safePageSize) {
		return {
			success: false,
			code: "INVALID_PAGE_SIZE",
			error: "Недопустимый формат страницы. Разрешены A4, A5, Letter, Legal.",
		};
	}
	let cleanPdfBuffer = null;
	if (pdfBase64 !== undefined && pdfBase64 !== null && pdfBase64 !== "") {
		const compactPdf = typeof pdfBase64 === "string" ? pdfBase64.replace(/\s+/g, "") : "";
		if (!compactPdf || compactPdf.length % 4 !== 0 || !STRICT_BASE64_RE.test(compactPdf)) {
			return {
				success: false,
				code: "INVALID_PDF_BASE64",
				error: "Некорректные данные PDF для печати.",
			};
		}
		cleanPdfBuffer = Buffer.from(compactPdf, "base64");
		if (cleanPdfBuffer.length === 0) {
			return {
				success: false,
				code: "INVALID_PDF_BASE64",
				error: "Некорректные данные PDF для печати.",
			};
		}
	}
	const safeCopies = Number.isInteger(copies) && copies >= 1 && copies <= 999 ? copies : 1;
	const orientationStyle = landscape ? `size: ${safePageSize} landscape;` : `size: ${safePageSize} portrait;`;
	const titleText = escapeHtml(title || "Документ DENTE");
	const tempFilesToClean = [];
	let internalPdfUrl = null;
	let contentHtml = htmlContent;
	if (!contentHtml) {
		if (cleanPdfBuffer) {
			const tempPdfPath = path.join(os.tmpdir(), `dente_print_${crypto.randomBytes(6).toString("hex")}.pdf`);
			try {
				writeBufferDurableSync(tempPdfPath, cleanPdfBuffer, { mode: 0o600 });
			} catch (pdfErr) {
				unlinkTempFileQuietly(tempPdfPath);
				return {
					success: false,
					code: "PDF_TEMP_WRITE_FAILED",
					error: `Ошибка подготовки временного PDF-файла: ${pdfErr instanceof Error ? pdfErr.message : String(pdfErr)}`,
				};
			}
			tempFilesToClean.push(tempPdfPath);
			internalPdfUrl = pathToFileURL(tempPdfPath).href;
			contentHtml = [
				`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${titleText}</title>`,
				`<style>@page{${orientationStyle}margin:10mm;}body{margin:0;}</style></head>`,
				`<body><embed width="100%" height="100%" src="${internalPdfUrl}" type="application/pdf" /></body></html>`,
			].join("");
		} else {
			contentHtml = [
				`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${titleText}</title>`,
				`<style>@page{${orientationStyle}margin:10mm;}body{margin:0;font-family:sans-serif;}</style></head>`,
				"<body><div>Пустой документ</div></body></html>",
			].join("");
		}
	}

	const res = await printWithHiddenWindow({
		contentHtml,
		printerName,
		silent,
		widthPx: landscape ? 1123 : 794,
		heightPx: landscape ? 794 : 1123,
		timeoutMs: 6000,
		errorPrefix: "Ошибка печати документа",
		fallbackPrinterName: "Default System Printer",
		tempFilesToClean,
		allowInternalPdfUrl: internalPdfUrl,
		printOptions: {
			pageSize: safePageSize,
			landscape: Boolean(landscape),
			margins: margins || { marginType: "printableArea" },
			copies: safeCopies,
		},
	});

	return { ...res, pageSize: safePageSize, landscape, copies: safeCopies };
}

async function printRawSpoolerBytes(
	{ printerName, rawBuffer, docName = "DENTE ESC/POS Receipt" } = {},
	deps = {},
) {
	if (!printerName || typeof printerName !== "string") {
		return { success: false, error: "Не указано имя системного принтера для RAW-печати" };
	}
	const buf = Buffer.isBuffer(rawBuffer) ? rawBuffer : Buffer.from(rawBuffer || "");
	if (buf.length === 0) {
		return { success: false, error: "Пустой буфер RAW-печати" };
	}
	const platform = deps.platform || process.platform;
	if (platform !== "win32") {
		return { success: false, error: `RAW Winspool печать доступна только на win32 (текущая ОС: ${platform})` };
	}

	const runExecFile = typeof deps.execFileAsyncFn === "function" ? deps.execFileAsyncFn : execFileAsync;
	const tempFile = path.join(os.tmpdir(), `dente_raw_${crypto.randomBytes(6).toString("hex")}.bin`);
	try {
		writeBufferDurableSync(tempFile, buf, { mode: 0o600 });
		await runExecFile(
			"powershell.exe",
			["-NoProfile", "-NonInteractive", "-Command", WIN32_RAW_WRITEPRINTER_PS],
			{
				timeout: 15000,
				windowsHide: true,
				env: {
					...process.env,
					DENTE_PRINTER_NAME: printerName,
					DENTE_SPOOL_FILE: tempFile,
					DENTE_DOC_NAME: docName,
				},
			},
		);
		return {
			success: true,
			printedAt: new Date().toISOString(),
			target: `winspool-raw://${printerName}`,
			bytesSent: buf.length,
			silent: true,
		};
	} catch (err) {
		return {
			success: false,
			error: `Ошибка Win32 RAW-печати (${printerName}): ${err instanceof Error ? err.message : String(err)}`,
		};
	} finally {
		try {
			fs.unlinkSync(tempFile);
		} catch (unlinkErr) {
			const code = unlinkErr && typeof unlinkErr === "object" && "code" in unlinkErr ? String(unlinkErr.code) : "";
			if (code !== "ENOENT") {
				logger.debug("Failed to remove temporary RAW print spool file", {
					tempFile,
					error: unlinkErr instanceof Error ? unlinkErr.message : String(unlinkErr),
				});
			}
		}
	}
}

function sanitizeEscPosText(rawText) {
	// Strip ASCII control characters (incl. ESC 0x1B, GS 0x1D, NUL) except \t, \n, \r
	// so untrusted receipt text cannot inject raw ESC/POS commands (drawer kick, reset, cut).
	return String(rawText ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
}

async function printEscPosReceipt({
	host,
	port = 9100,
	printerName,
	rawEscPosBase64,
	text,
	html,
	silent = true,
	widthMm = 80,
	cutPaper = true,
	timeoutMs = 3000,
} = {}, deps = {}) {
	if (!validatePrintTimeoutMs(timeoutMs)) {
		return {
			success: false,
			code: "INVALID_PRINT_TIMEOUT",
			error: `Таймаут печати должен быть числом от ${MIN_PRINT_TIMEOUT_MS} до ${MAX_PRINT_TIMEOUT_MS} мс.`,
		};
	}
	const safeTimeoutMs = Math.round(timeoutMs);

	let rawBuffer = null;
	if (rawEscPosBase64 !== undefined && rawEscPosBase64 !== null && rawEscPosBase64 !== "") {
		if (typeof rawEscPosBase64 !== "string") {
			return {
				success: false,
				code: "INVALID_RAW_BASE64",
				error: "Данные ESC/POS должны быть строкой base64.",
			};
		}
		const compact = rawEscPosBase64.replace(/\s+/g, "");
		if (
			!compact ||
			compact.length > MAX_RAW_ESCPOS_BASE64_CHARS ||
			compact.length % 4 !== 0 ||
			!STRICT_BASE64_RE.test(compact)
		) {
			return {
				success: false,
				code: "INVALID_RAW_BASE64",
				error: "Некорректный формат или размер данных ESC/POS base64.",
			};
		}
		rawBuffer = Buffer.from(compact, "base64");
		if (rawBuffer.length === 0) {
			return {
				success: false,
				code: "INVALID_RAW_BASE64",
				error: "Пустые данные ESC/POS base64.",
			};
		}
	} else if (!html && text !== undefined) {
		const initCmd = Buffer.from([0x1b, 0x40]);
		// ESC t 17 selects DOS CP866 code page for Cyrillic receipt printers.
		const cp866Cmd = Buffer.from([0x1b, 0x74, 0x11]);
		const textBuf = encodeCp866Buffer(sanitizeEscPosText(text || ""));
		const cutCmd = cutPaper ? Buffer.from([0x1d, 0x56, 0x00]) : Buffer.alloc(0);
		rawBuffer = Buffer.concat([initCmd, cp866Cmd, textBuf, cutCmd]);
	}

	if (host !== undefined && host !== null && host !== "") {
		if (!isAllowedKktHost(String(host))) {
			return {
				success: false,
				code: "KKT_HOST_FORBIDDEN",
				error: "Адрес сетевого принтера должен быть локальным или из внутренней сети клиники.",
			};
		}
		if (!Number.isInteger(port) || port < 1 || port > 65535) {
			return {
				success: false,
				code: "INVALID_PRINTER_PORT",
				error: "Порт сетевого принтера должен быть целым числом от 1 до 65535.",
			};
		}
		return new Promise((resolve) => {
			const socket = new net.Socket();
			let resolved = false;

			const finish = (res) => {
				if (resolved) return;
				resolved = true;
				clearTimeout(timeout);
				resolve(res);
			};

			const timeout = setTimeout(() => {
				socket.destroy();
				finish({
					success: false,
					error: `Таймаут подключения к LAN принтеру ${host}:${port}`,
				});
			}, safeTimeoutMs);
			if (typeof timeout.unref === "function") timeout.unref();

			socket.connect(port, host, () => {
				const bufferToSend = rawBuffer || Buffer.from([0x1b, 0x40]);
				socket.write(bufferToSend, () => {
					socket.end();
					finish({
						success: true,
						printedAt: new Date().toISOString(),
						target: `tcp://${host}:${port}`,
						bytesSent: bufferToSend.length,
						silent: true,
					});
				});
			});

			socket.on("error", (err) => {
				socket.destroy();
				finish({
					success: false,
					error: `Ошибка TCP соединения с принтером чеков ${host}:${port}: ${err.message}`,
				});
			});
		});
	}

	if (!isValidThermalDimensionMm(widthMm)) {
		return {
			success: false,
			code: "INVALID_THERMAL_DIMENSIONS",
			error: `Некорректная ширина ленты: допустимо от ${MIN_THERMAL_MM} до ${MAX_THERMAL_MM} мм.`,
		};
	}

	if (printerName && rawBuffer) {
		const platform = deps.platform || process.platform;
		if (platform === "win32") {
			return await printRawSpoolerBytes({ printerName, rawBuffer }, deps);
		}
		if (!html && text === undefined) {
			return {
				success: false,
				code: "RAW_SPOOLER_UNSUPPORTED_PLATFORM",
				error: `Прямая RAW-печать на системный принтер не поддерживается на ${platform}; укажите сетевой адрес (host:9100) или передайте текст/HTML.`,
			};
		}
	}

	const fallbackHtml = text
		? [
				"<!DOCTYPE html><html><head><meta charset=\"utf-8\">",
				`<style>@page{size:${widthMm}mm auto;margin:0;}`,
				"body{font-family:monospace;font-size:11px;padding:3mm;white-space:pre-wrap;}</style>",
				`</head><body>${escapeHtml(text)}</body></html>`,
			].join("")
		: undefined;

	return await printThermalLabel({
		html: html || fallbackHtml,
		printerName,
		silent,
		widthMm,
		heightMm: 120,
		copies: 1,
	});
}

module.exports = {
	parseUsbVidPid,
	getWindowsSerialPorts,
	getPosixSerialPorts,
	getSystemPrinters,
	escapeHtml,
	sanitizeEscPosText,
	sanitizePrintHtml,
	printRawSpoolerBytes,
	printThermalLabel,
	printDocumentSilent,
	printEscPosReceipt,
};

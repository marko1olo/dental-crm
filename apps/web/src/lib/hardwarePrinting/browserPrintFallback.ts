/**
 * DENTE CRM — Web & Direct Socket Printing Fallbacks
 *
 * Provides WebUSB direct printer connection and raw TCP socket printing (ESC/POS).
 */

import { printDesktopEscPosReceipt } from "../../native/desktopBridge.js";
import { hardwarePrinter } from "../../services/hardware/HardwarePrinter.js";
import { logger } from "../../utils/logger.js";
import { isAndroidNativeApp, isDesktopExecutable, printMobileThermalBinary } from "../omniPlatformAdapter.js";
import type { UniversalPrintResult } from "./printingTypes.js";

function escapeHtml(text: string): string {
	return text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&#39;");
}

interface WebUsbEndpointLike {
	direction?: string;
	endpointNumber: number;
}

interface WebUsbAlternateInterfaceLike {
	endpoints?: WebUsbEndpointLike[];
}

interface WebUsbInterfaceLike {
	interfaceNumber?: number;
	alternate?: WebUsbAlternateInterfaceLike;
	alternates?: WebUsbAlternateInterfaceLike[];
}

interface WebUsbConfigurationLike {
	interfaces?: WebUsbInterfaceLike[];
}

interface WebUsbDeviceLike {
	configuration?: WebUsbConfigurationLike | null;
	open: () => Promise<void>;
	selectConfiguration?: (configurationValue: number) => Promise<void>;
	claimInterface: (interfaceNumber: number) => Promise<void>;
	transferOut: (endpointNumber: number, data: BufferSource | Uint8Array) => Promise<unknown>;
	close: () => Promise<void>;
}

interface WebUsbLike {
	requestDevice: (options: { filters: Array<{ classCode: number }> }) => Promise<WebUsbDeviceLike>;
}

function getNavigatorUsb(): WebUsbLike | undefined {
	if (typeof navigator === "undefined" || !("usb" in navigator)) return undefined;
	const candidate = Reflect.get(navigator, "usb");
	if (
		typeof candidate === "object" &&
		candidate !== null &&
		"requestDevice" in candidate &&
		typeof candidate.requestDevice === "function"
	) {
		return candidate as WebUsbLike;
	}
	return undefined;
}

export function isWebUsbSupported(): boolean {
	return getNavigatorUsb() !== undefined;
}

export async function printWebUsbEscPosReceipt(rawBytes: Uint8Array): Promise<{ success: boolean; error?: string }> {
	const usb = getNavigatorUsb();
	if (!usb) return { success: false, error: "WebUSB API недоступен в данном браузере" };
	try {
		const device = await usb.requestDevice({ filters: [{ classCode: 7 }] });
		await device.open();
		if (!device.configuration && typeof device.selectConfiguration === "function") {
			await device.selectConfiguration(1);
		}
		let ifaceNumber = 0;
		let outEndpoint = 1;
		const ifaces = device.configuration?.interfaces || [];
		for (const iface of ifaces) {
			const activeAlt = iface.alternate || iface.alternates?.[0];
			const outEp = activeAlt?.endpoints?.find((ep) => ep.direction === "out");
			if (outEp) {
				ifaceNumber = iface.interfaceNumber ?? 0;
				outEndpoint = outEp.endpointNumber;
				break;
			}
		}
		await device.claimInterface(ifaceNumber);
		await device.transferOut(outEndpoint, rawBytes);
		try {
			await device.close();
		} catch (closeErr) {
			logger.warn("[browserPrintFallback] WebUSB device close error", closeErr);
		}
		return { success: true };
	} catch (err) {
		logger.warn("[browserPrintFallback] WebUSB ESC/POS receipt print failed:", err);
		return { success: false, error: err instanceof Error ? err.message : "Ошибка WebUSB печати" };
	}
}

export async function printDirectEscPosSocket(
	textOrRawPayload: string,
	options: { host?: string; port?: number; printerName?: string; isBase64?: boolean; widthMm?: 58 | 80; cutPaper?: boolean; copies?: number; silent?: boolean } = {},
): Promise<UniversalPrintResult> {
	const widthMm = options.widthMm ?? 80;
	if (isDesktopExecutable()) {
		try {
			const res = await printDesktopEscPosReceipt({
				host: options.host || "127.0.0.1",
				port: options.port || 9100,
				printerName: options.printerName,
				rawEscPosBase64: options.isBase64 ? textOrRawPayload : typeof btoa === "function" ? btoa(textOrRawPayload) : undefined,
				text: options.isBase64 ? undefined : textOrRawPayload,
				silent: options.silent !== false,
				widthMm,
				cutPaper: options.cutPaper !== false,
				copies: options.copies ?? 1,
			});
			if (res.success) return { success: true, method: "desktop_silent" };
		} catch (desktopErr) {
			logger.warn("[browserPrintFallback] Desktop silent print failed, falling back to browser", desktopErr);
		}
	}

	if (isAndroidNativeApp()) {
		try {
			const bytes = options.isBase64 ? Uint8Array.from(atob(textOrRawPayload), (c) => c.charCodeAt(0)) : new TextEncoder().encode(textOrRawPayload);
			const mobileRes = await printMobileThermalBinary(bytes);
			if (mobileRes.success) return { success: true, method: "mobile_native" };
		} catch (mobileErr) {
			logger.warn("[browserPrintFallback] Mobile thermal print failed, falling back to browser", mobileErr);
		}
	}

	try {
		const html = `<pre style="font-family:monospace;font-size:12px;white-space:pre-wrap;margin:0;padding:12px;">${escapeHtml(textOrRawPayload)}</pre>`;
		const res = await hardwarePrinter.printHtmlWithPopupFallback(html, { downloadFilename: `receipt_${Date.now()}.html` });
		return { success: res.success, method: res.interfaceUsed === "browser_dialog" ? "browser_dialog" : "iframe_silent" };
	} catch (err) {
		logger.warn("[browserPrintFallback] HTML ESC/POS receipt fallback failed:", err);
		return { success: false, method: "browser_dialog", error: err instanceof Error ? err.message : "Ошибка печати чека" };
	}
}

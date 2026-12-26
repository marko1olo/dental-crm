/**
 * DENTE CRM — A4 Outpatient Document Printer
 *
 * Prints medical cards, treatment plans, consent forms, and acts.
 * Supports silent native desktop printing and isolated browser DOM print layers.
 */

import { isDesktopApp, printDesktopDocumentSilent } from "../../native/desktopBridge.js";
import {
	isDangerousPrintUri,
	sanitizePrintCssText,
	stripExecutablePrintScripts,
} from "../../native/desktop/fiscalPrintingBridge.js";
import { logger } from "../../utils/logger.js";
import { isDesktopExecutable } from "../omniPlatformAdapter.js";
import type { A4PrintOptions, UniversalPrintResult } from "./printingTypes.js";

const DANGEROUS_PRINT_TAGS =
	'script, iframe, object, embed, base, foreignObject, animate, set, animateTransform, animateMotion, link[rel~="import"], meta[http-equiv="refresh" i]';
const PRINT_URI_ATTRS = new Set([
	"href",
	"xlink:href",
	"src",
	"action",
	"formaction",
	"data",
	"values",
	"to",
	"from",
	"by",
]);

function scopePrintStyleText(rawCss: string): string {
	const sanitized = sanitizePrintCssText(rawCss);
	// Neutralize viewport-locking CSS rules so mounted print styles never hijack the main CRM origin UI
	return sanitized.replace(/\bposition\s*:\s*fixed\b/gi, "position: static");
}

function sanitizeParsedPrintSubtree(root: ParentNode): void {
	for (const dangerous of Array.from(root.querySelectorAll(DANGEROUS_PRINT_TAGS))) {
		dangerous.remove();
	}
	for (const styleEl of Array.from(root.querySelectorAll("style"))) {
		styleEl.textContent = scopePrintStyleText(styleEl.textContent ?? "");
	}
	for (const el of Array.from(root.querySelectorAll("*"))) {
		for (const attr of Array.from(el.attributes)) {
			const lowerName = attr.name.toLowerCase();
			if (lowerName.startsWith("on") || lowerName === "srcdoc") {
				el.removeAttribute(attr.name);
				continue;
			}
			if (lowerName === "style") {
				const safeInline = scopePrintStyleText(attr.value);
				if (safeInline !== attr.value) {
					el.setAttribute(attr.name, safeInline);
				}
				continue;
			}
			if (PRINT_URI_ATTRS.has(lowerName) && isDangerousPrintUri(attr.value)) {
				el.removeAttribute(attr.name);
			}
		}
	}
}

export interface PrintLayerTarget {
	textContent: string | null;
	replaceChildren?: ((...nodes: Node[]) => void) | undefined;
	appendChild(node: Node): Node;
}

export function sanitizeAndAppendA4PrintHtml(layer: PrintLayerTarget, html: string): void {
	if (typeof DOMParser === "undefined") {
		throw new Error("DOMParser недоступен для безопасной печати документа.");
	}
	const safeHtml = stripExecutablePrintScripts(html);
	const parser = new DOMParser();
	const parsed = parser.parseFromString(safeHtml, "text/html");
	sanitizeParsedPrintSubtree(parsed);
	const styles = parsed.head ? Array.from(parsed.head.querySelectorAll("style")) : [];
	for (const styleEl of styles) {
		styleEl.textContent = scopePrintStyleText(styleEl.textContent ?? "");
	}
	const bodyNodes = parsed.body ? Array.from(parsed.body.childNodes) : [];
	const nodesToAppend = [...styles, ...bodyNodes].map((node) =>
		typeof document.importNode === "function" ? document.importNode(node, true) : node.cloneNode(true),
	);
	if (typeof layer.replaceChildren === "function") {
		layer.replaceChildren(...nodesToAppend);
	} else {
		layer.textContent = "";
		for (const node of nodesToAppend) {
			layer.appendChild(node);
		}
	}
}

function mountPrintLayer(html: string): HTMLElement {
	const existingLayer = document.getElementById("dente-dynamic-print-layer");
	if (existingLayer) existingLayer.remove();

	const layer = document.createElement("div");
	layer.id = "dente-dynamic-print-layer";
	layer.className = "print-layer";
	sanitizeAndAppendA4PrintHtml(layer, html);
	document.body.appendChild(layer);
	return layer;
}

export async function printA4Document(
	content: HTMLElement | string,
	options: A4PrintOptions = {},
): Promise<UniversalPrintResult> {
	if (typeof window === "undefined" || (typeof document === "undefined" && !isDesktopApp() && typeof content !== "string")) {
		return { success: false, method: "browser_dialog", error: "Печать недоступна вне браузера" };
	}

	try {
		options.onBeforePrint?.();
		const htmlContent = typeof content === "string" ? content : content.outerHTML;

		if (isDesktopExecutable() || isDesktopApp() || options.silent) {
			const res = await printDesktopDocumentSilent({
				htmlContent,
				title: options.title,
				printerName: options.printerName,
				silent: options.silent !== false,
			});
			if (res.success) {
				options.onAfterPrint?.();
				return { success: true, method: res.method === "desktop_silent" ? "desktop_silent" : "iframe_silent" };
			}
		}

		if (typeof content === "string") {
			const layer = mountPrintLayer(content);
			window.focus();
			window.print();
			setTimeout(() => {
				layer.remove();
				options.onAfterPrint?.();
			}, options.cleanupDelayMs ?? 1000);
			return { success: true, method: "browser_dialog" };
		}

		const wasLayer = content.classList.contains("print-layer");
		if (!wasLayer) content.classList.add("print-layer");
		window.focus();
		window.print();

		if (!wasLayer) {
			setTimeout(() => {
				content.classList.remove("print-layer");
				options.onAfterPrint?.();
			}, options.cleanupDelayMs ?? 500);
		} else {
			options.onAfterPrint?.();
		}

		return { success: true, method: "browser_dialog" };
	} catch (err) {
		logger.warn("[a4DocumentPrinter] Print failed:", err);
		const message = err instanceof Error ? err.message : "Ошибка вывода на печать";
		return { success: false, method: "browser_dialog", error: message };
	}
}

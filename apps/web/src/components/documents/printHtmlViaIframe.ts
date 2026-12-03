/**
 * printHtmlViaIframe.ts
 *
 * Fast zero-latency printing helper strictly via hidden iframe (Mandate 8e).
 * Eliminates popup-blocker issues caused by window.open.
 */

import { DentePrintEngine } from "../print/DentePrintEngine";

export function printHtmlViaIframe(html: string, iframeId = "dente-print-iframe"): void {
	DentePrintEngine.printHtml(html, { iframeId });
}

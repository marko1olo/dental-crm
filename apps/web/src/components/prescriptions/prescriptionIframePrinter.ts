/**
 * prescriptionIframePrinter.ts — Pure helper to print HTML via detached invisible iframe
 */

import { DentePrintEngine } from "../print/DentePrintEngine";

export function printHtmlViaDetachedIframe(printHtml: string): void {
	DentePrintEngine.printHtml(printHtml, {
		iframeId: "dente-prescription-print-iframe",
		title: "Рецептурный бланк",
	});
}

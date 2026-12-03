import { DentePrintEngine } from "../../print/DentePrintEngine.js";

export function printHtmlInNewWindow(htmlContent: string) {
	DentePrintEngine.printHtml(htmlContent, {
		iframeId: "dente-mdlp-disposal-print-iframe",
		title: "Акт списания и утилизации",
	});
}

export function downloadHtmlFile(htmlContent: string, fileName: string) {
	if (typeof document === "undefined" || typeof window === "undefined") return;
	const blob = new Blob([htmlContent], { type: "text/html;charset=utf-8;" });
	const url = URL.createObjectURL(blob);
	const link = document.createElement("a");
	link.href = url;
	link.download = fileName;
	document.body.appendChild(link);
	link.click();
	document.body.removeChild(link);
	URL.revokeObjectURL(url);
}

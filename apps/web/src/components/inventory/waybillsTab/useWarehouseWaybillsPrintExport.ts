import { showToast } from "../../GlobalToast.js";
import { DentePrintEngine } from "../../print/DentePrintEngine.js";
import {
	type AcceptanceWaybillDocument,
	exportWaybillToCsv,
	generateAcceptanceWaybillHtml,
} from "../acceptanceWaybillsEngine.js";

export function printInboundWaybill(wb: AcceptanceWaybillDocument): void {
	const html = generateAcceptanceWaybillHtml(wb);
	DentePrintEngine.printHtml(html, {
		iframeId: "dente-waybill-print-iframe",
		title: `Приходная накладная ${wb.waybillNumber}`,
	});
}

export const printWaybill = printInboundWaybill;

export function exportWaybillCsv(wb: AcceptanceWaybillDocument): void {
	const csvContent = exportWaybillToCsv(wb);
	const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
	const url = URL.createObjectURL(blob);
	const link = document.createElement("a");
	try {
		link.href = url;
		link.setAttribute(
			"download",
			`nakladnaya_${wb.waybillNumber.replace(/\//g, "_")}.csv`,
		);
		document.body.appendChild(link);
		link.click();
	} finally {
		link.remove();
		URL.revokeObjectURL(url);
	}
	showToast("Накладная экспортирована в CSV", "info");
}

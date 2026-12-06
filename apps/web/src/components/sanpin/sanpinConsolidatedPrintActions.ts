import {
	exportSanpinConsolidatedArchiveToCsv,
	generateSanpinConsolidatedInspectionHtml,
} from "@dental/shared";
import { showToast } from "../GlobalToast";
import { clientLogger } from "../../services/logging/clientLogger.js";
import { DentePrintEngine } from "../print/DentePrintEngine.js";
import {
	fetchLiveConsolidatedSanpinData,
	type FetchSanpinContext,
} from "./sanpinConsolidatedFetcher.js";

export async function printConsolidatedBinderAction(ctx: FetchSanpinContext): Promise<void> {
	try {
		showToast("Формирование сводного протокола стерилизации...", "info");
		const consolidatedData = await fetchLiveConsolidatedSanpinData(ctx);
		const html = generateSanpinConsolidatedInspectionHtml(consolidatedData);

		DentePrintEngine.printHtml(html, {
			title: "Сводный протокол стерилизации",
			printDelayMs: 150,
		});
	} catch (err) {
		clientLogger.error("Failed to print consolidated binder", err);
		showToast("Ошибка при формировании сводного сшива", "error");
	}
}

export async function exportConsolidatedCsvAction(ctx: FetchSanpinContext): Promise<void> {
	try {
		showToast("Формирование сводного архива журналов (CSV)...", "info");
		const consolidatedData = await fetchLiveConsolidatedSanpinData(ctx);
		const csv = exportSanpinConsolidatedArchiveToCsv(consolidatedData);

		const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
		const url = URL.createObjectURL(blob);
		const link = document.createElement("a");
		link.setAttribute("href", url);
		link.setAttribute("download", "SanPiN_Consolidated_Production_Control_Archive.csv");
		document.body.appendChild(link);
		link.click();
		document.body.removeChild(link);
		URL.revokeObjectURL(url);
		showToast("Сводный архив журналов (CSV) успешно экспортирован", "success");
	} catch (err) {
		clientLogger.error("Failed to export consolidated CSV", err);
		showToast("Ошибка при экспорте сводного архива журналов", "error");
	}
}

import {
	exportSanpinConsolidatedArchiveToCsv,
	generateSanpinConsolidatedInspectionHtml,
} from "@dental/shared";
import { showToast } from "../GlobalToast";
import { clientLogger } from "../../services/logging/clientLogger.js";
import { DentePrintEngine } from "../print/DentePrintEngine.js";
import {
	fetchLiveConsolidatedSanpinDataWithReport,
	type ConsolidatedSanpinSectionError,
	type FetchSanpinContext,
} from "./sanpinConsolidatedFetcher.js";

function buildPartialSanpinLoadWarning(
	failedSections: readonly ConsolidatedSanpinSectionError[],
	mode: "print" | "csv",
): string {
	const uniqueTitles: string[] = [];
	for (const item of failedSections) {
		if (!uniqueTitles.includes(item.sectionTitleRu)) {
			uniqueTitles.push(item.sectionTitleRu);
		}
	}
	const list = uniqueTitles.join(", ");
	if (mode === "csv") {
		return `Не удалось загрузить: ${list}. В архив попадут только загруженные разделы — повторите выгрузку после восстановления связи.`;
	}
	return `Не удалось загрузить: ${list}. В печать попадут только загруженные разделы — повторите загрузку после восстановления связи.`;
}

export async function printConsolidatedBinderAction(ctx: FetchSanpinContext): Promise<void> {
	try {
		showToast("Готовим сводный протокол стерилизации", "info");
		const { data: consolidatedData, failedSections } =
			await fetchLiveConsolidatedSanpinDataWithReport(ctx);
		const html = generateSanpinConsolidatedInspectionHtml(consolidatedData);

		if (failedSections.length > 0) {
			showToast(buildPartialSanpinLoadWarning(failedSections, "print"), "warning", 7000);
		}

		DentePrintEngine.printHtml(html, {
			title: "Сводный протокол стерилизации",
			printDelayMs: 150,
		});
	} catch (err) {
		clientLogger.error("Failed to print consolidated binder", err);
		showToast("Не удалось подготовить сводную подшивку к печати. Повторите попытку.", "error");
	}
}

export async function exportConsolidatedCsvAction(ctx: FetchSanpinContext): Promise<void> {
	try {
		showToast("Готовим сводный архив журналов", "info");
		const { data: consolidatedData, failedSections } =
			await fetchLiveConsolidatedSanpinDataWithReport(ctx);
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
		if (failedSections.length > 0) {
			showToast(buildPartialSanpinLoadWarning(failedSections, "csv"), "warning", 7000);
		} else {
			showToast("Сводный архив журналов сохранён в файл", "success");
		}
	} catch (err) {
		clientLogger.error("Failed to export consolidated CSV", err);
		showToast("Не удалось выгрузить сводный архив журналов. Повторите попытку.", "error");
	}
}

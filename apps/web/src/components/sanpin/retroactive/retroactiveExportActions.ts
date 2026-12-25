import { useDocumentBrandingStore } from "../../../store/documentBrandingStore";
import { showToast } from "../../GlobalToast";
import { DentePrintEngine } from "../../print/DentePrintEngine";
import {
	exportRetroactiveBatchToCsv,
	generateRetroactiveDossierPrintHtml,
	type RetroactiveDayRecord,
} from "../retroactiveSanpinEngine";

export function printRetroactiveDossierAction({
	generatedDays,
	periodLabelRu,
	nurseFullName,
	clinicTimezone,
}: {
	generatedDays: RetroactiveDayRecord[];
	periodLabelRu: string;
	nurseFullName: string;
	clinicTimezone?: string | undefined;
}) {
	if (generatedDays.length === 0) {
		showToast("Сначала сформируйте журналы за период", "warning");
		return;
	}
	const branding = useDocumentBrandingStore.getState();
	const clinicName =
		branding.clinicLegalName.trim() ||
		branding.clinicName.trim();
	const html = generateRetroactiveDossierPrintHtml(generatedDays, {
		clinicName,
		periodLabelRu,
		headNurseName: nurseFullName,
		clinicTimezone,
	});
	DentePrintEngine.printHtml(html, {
		title: `Сводное досье санитарного контроля (${periodLabelRu})`,
		printDelayMs: 150,
	});
}

export function exportRetroactiveCsvAction({
	generatedDays,
	startDate,
	endDate,
}: {
	generatedDays: RetroactiveDayRecord[];
	startDate: string;
	endDate: string;
}) {
	if (generatedDays.length === 0) {
		showToast("Сначала сформируйте журналы за период", "warning");
		return;
	}
	const csv = exportRetroactiveBatchToCsv(generatedDays);
	const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
	const url = URL.createObjectURL(blob);
	const link = document.createElement("a");
	link.setAttribute("href", url);
	link.setAttribute("download", `SanPiN_Dossier_${startDate}_${endDate}.csv`);
	document.body.appendChild(link);
	link.click();
	document.body.removeChild(link);
	URL.revokeObjectURL(url);
	showToast("CSV-реестр СанПиН выгружен (RFC 4180 / UTF-8 BOM)", "success");
}

import {
	DEFAULT_CLINIC_TIMEZONE,
	getClinicTodayYmd,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { useDocumentBrandingStore } from "../../../store/documentBrandingStore.js";
import { DentePrintEngine } from "../../print/DentePrintEngine.js";
import {
	generateWasteThermalStickerHtml,
	generateWasteTransferActHtml,
	type MedicalWasteJournalRecord,
	type MedicalWasteTransferAct,
} from "./medicalWasteEngine.js";

export function printWasteThermalSticker(record: MedicalWasteJournalRecord, disposalContractNo?: string): void {
	const branding = useDocumentBrandingStore.getState();
	const clinicName =
		branding.clinicLegalName.trim() ||
		branding.clinicName.trim() ||
		"Стоматологическая клиника";
	const html = generateWasteThermalStickerHtml(record, {
		clinicName,
		...(disposalContractNo !== undefined ? { disposalContractNo } : {}),
	});
	DentePrintEngine.printHtml(html, {
		title: "Термоэтикетка медицинских отходов",
		printDelayMs: 100,
	});
}

export function printWasteTransferAct(act: MedicalWasteTransferAct): void {
	const html = generateWasteTransferActHtml(act);
	DentePrintEngine.printHtml(html, {
		title: "Акт приёма-передачи медицинских отходов",
		printDelayMs: 120,
	});
}

export async function exportWasteCsvBlob(
	records: readonly MedicalWasteJournalRecord[],
	clinicTimezone?: string | null,
	referenceDate?: Date | string | number,
): Promise<void> {
	const candidateTz = clinicTimezone?.trim();
	const resolvedTz =
		candidateTz && isValidIanaTimeZone(candidateTz) ? candidateTz : DEFAULT_CLINIC_TIMEZONE;
	const { exportWasteJournalToCsv } = await import("./medicalWasteEngine.js");
	const csv = exportWasteJournalToCsv(records);
	const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
	const url = URL.createObjectURL(blob);
	const link = document.createElement("a");
	link.href = url;
	link.download = `Журнал_медицинских_отходов_${getClinicTodayYmd(resolvedTz, referenceDate)}.csv`;
	document.body.appendChild(link);
	link.click();
	document.body.removeChild(link);
	URL.revokeObjectURL(url);
}

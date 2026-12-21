import { escapeCsvCell } from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	getClinicTodayYmd,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import {
	getDecontaminationMethod,
	getMedicalWasteClass,
	getMedicalWastePackaging,
	getWasteStorageLocation,
} from "./medicalWastePresets.js";
import type { MedicalWasteJournalRecord } from "./types";

const csvCell = (val: string | number | boolean | null | undefined): string =>
	escapeCsvCell(val, { delimiter: ";" });

export function exportWasteJournalToCsv(records: readonly MedicalWasteJournalRecord[]): string {
	const headers = [
		"№ п/п", "Дата и время накопления", "Класс отходов", "Подразделение",
		"Тип тары", "Кол-во упаковок", "Вес брутто, кг", "Вес тары, кг",
		"Вес нетто, кг", "Номер пломбы", "Штрихкод", "Метод обеззараживания",
		"Место накопления", "Ответственное лицо", "Статус", "№ Акта передачи",
	];

	const rows = records.map((r, index) => {
		const classDef = getMedicalWasteClass(r.wasteClass);
		const packDef = getMedicalWastePackaging(r.packageType);
		const decontamDef = getDecontaminationMethod(r.decontaminationMethod);
		const storageDef = getWasteStorageLocation(r.storageLocation);

		return [
			csvCell(index + 1),
			csvCell(r.timestamp),
			csvCell(classDef.nameRu),
			csvCell(r.departmentNameRu),
			csvCell(packDef.nameRu),
			csvCell(r.packageCount),
			csvCell(r.grossWeightKg.toFixed(2)),
			csvCell(r.tareWeightKg.toFixed(2)),
			csvCell(r.netWeightKg.toFixed(2)),
			csvCell(r.sealNumber || ""),
			csvCell(r.barcode),
			csvCell(`${decontamDef.nameRu}${r.decontamDisinfectantName ? ` (${r.decontamDisinfectantName})` : ""}`),
			csvCell(storageDef.nameRu),
			csvCell(`${r.operatorStaffFullName}, ${r.operatorStaffPosition}`),
			csvCell(r.status === "accumulating" ? "Накопление" : "Передано на вывоз"),
			csvCell(r.transferActNumber || ""),
		];
	});

	const totalNet = records.reduce((acc, r) => acc + r.netWeightKg, 0);
	const totalPackages = records.reduce((acc, r) => acc + r.packageCount, 0);

	const totalRow = [
		"ИТОГО ПО ЖУРНАЛУ", "", "", "", "", totalPackages.toString(),
		"", "", totalNet.toFixed(2), "", "", "", "", "", "", "",
	];

	const csvContent = [headers.join(";"), ...rows.map((r) => r.join(";")), totalRow.join(";")].join("\r\n");
	return `\uFEFF${csvContent}`;
}

export function exportWasteCsvFile(
	records: readonly MedicalWasteJournalRecord[],
	clinicTimezone?: string | null,
	referenceDate?: Date | string | number,
) {
	const candidateTz = clinicTimezone?.trim();
	const resolvedTz =
		candidateTz && isValidIanaTimeZone(candidateTz) ? candidateTz : DEFAULT_CLINIC_TIMEZONE;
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

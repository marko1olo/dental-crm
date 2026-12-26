/**
 * packages/shared/src/sanpin/engine/consolidatedDossierCsv.ts
 *
 * Экспорт журнала автоклавирования и оборудования стерилизации в CSV (UTF-8 BOM).
 */

import {
	DEFAULT_CLINIC_TIMEZONE,
	formatInClinicTz,
	resolveClinicTimeZone,
} from "../../time/clinicTime.js";
import {
	DEFAULT_CLINIC_LEGAL,
	escapeCsvField,
	formatRussianSheetsCount,
	resolveConsolidatedForm257Records,
} from "./sanpinNorms.js";
import type { ConsolidatedSanpinJournalData } from "./types.js";

export function exportSanpinConsolidatedArchiveToCsv(
	data: ConsolidatedSanpinJournalData & { readonly clinicTimezone?: string | null | undefined },
): string {
	const clinic = data.clinicInfo || data.clinicLegalInfo || DEFAULT_CLINIC_LEGAL;
	const tz = resolveClinicTimeZone(data.clinicTimezone ?? DEFAULT_CLINIC_TIMEZONE);
	const todayFormatted = formatInClinicTz(new Date(), tz, "DD.MM.YYYY");
	const volume = data.volumeNumber || clinic.volumeNumber || 1;
	const periodLabel = data.periodLabelRu
		? data.periodLabelRu
		: data.dateRange
			? `с ${data.dateRange.from} по ${data.dateRange.to}`
			: `за отчётный период (${todayFormatted})`;

	const form257Records = resolveConsolidatedForm257Records(data);
	const sterilizerEquipments = data.sterilizerEquipments || [];
	const totalSheets = data.totalPagesCount || (1 + Math.max(1, Math.ceil(form257Records.length / 12)) + 1);
	const sheetsFormatted = formatRussianSheetsCount(totalSheets);

	const lines: string[] = [];
	lines.push(`"Журнал автоклавирования и оборудования стерилизации (том № ${volume})"`);
	lines.push(`"Медицинская организация";${escapeCsvField(clinic.name)}`);
	lines.push(`"Лицензия";${escapeCsvField(clinic.licenseNumber || "")}`);
	lines.push(`"Реквизиты";${escapeCsvField([clinic.inn ? `ИНН ${clinic.inn}` : "", clinic.ogrn ? `ОГРН ${clinic.ogrn}` : "", clinic.address].filter(Boolean).join(" | "))}`);
	lines.push(`"Период";${escapeCsvField(periodLabel)}`);
	lines.push(`"Листов";${escapeCsvField(sheetsFormatted.formattedRu)}`);
	lines.push("");

	if (sterilizerEquipments.length > 0) {
		lines.push(`"Оборудование стерилизации"`);
		lines.push([
			"№",
			"ID",
			"Наименование",
			"Марка и модель",
			"Заводской номер",
			"Класс",
			"Тип",
			"Объём камеры (л)",
			"Помещение",
			"Срок поверки",
			"Статус",
		].join(";"));
		sterilizerEquipments.forEach((eq, i) => {
			lines.push([
				escapeCsvField(i + 1),
				escapeCsvField(eq.id),
				escapeCsvField(eq.name),
				escapeCsvField(eq.brandModel),
				escapeCsvField(eq.serialNumber),
				escapeCsvField(eq.deviceClass ?? ""),
				escapeCsvField(eq.deviceType),
				escapeCsvField(eq.chamberVolumeLiters ?? ""),
				escapeCsvField(eq.locationRoom ?? ""),
				escapeCsvField(eq.verificationExpiryDate ?? ""),
				escapeCsvField(eq.status === "decommissioned" ? "Списан" : "В работе"),
			].join(";"));
		});
		lines.push("");
	}

	lines.push(`"Циклы автоклавирования"`);
	lines.push([
		"№",
		"ID записи",
		"Дата",
		"Номер цикла",
		"Код аппарата",
		"Марка и модель",
		"Заводской номер",
		"Режим",
		"Температура (°C)",
		"Давление (бар)",
		"Выдержка (мин)",
		"Содержимое партии",
		"Количество упаковок",
		"Упаковка",
		"Индикатор",
		"Результат",
		"Причина брака",
		"Ответственный",
		"Примечания",
	].join(";"));
	if (form257Records.length === 0) {
		lines.push(`"Записи циклов стерилизации отсутствуют"`);
	} else {
		form257Records.forEach((rec, i) => {
			lines.push([
				escapeCsvField(i + 1),
				escapeCsvField(rec.id),
				escapeCsvField(rec.date),
				escapeCsvField(rec.cycleNumber),
				escapeCsvField(rec.sterilizerCode),
				escapeCsvField(rec.sterilizerBrandModel),
				escapeCsvField(rec.sterilizerSerialNumber),
				escapeCsvField(rec.regimeNameRu),
				escapeCsvField(rec.actualTemperatureCelsius),
				escapeCsvField(rec.actualPressureBar),
				escapeCsvField(rec.actualExposureMinutes),
				escapeCsvField(rec.itemsDescriptionRu),
				escapeCsvField(rec.packsCount),
				escapeCsvField(rec.packagingNameRu),
				escapeCsvField(rec.chemicalIndicatorNameRu),
				escapeCsvField(rec.isCyclePassed ? "Пройден" : rec.status === "quarantine" ? "Карантин" : "Брак"),
				escapeCsvField(rec.rejectionReason ?? ""),
				escapeCsvField(rec.operatorStaffFullName),
				escapeCsvField(rec.notes ?? ""),
			].join(";"));
		});
	}

	return `\uFEFF${lines.join("\r\n")}`;
}

import {
	DEFAULT_CLINIC_TIMEZONE,
	getClinicTodayYmd,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import {
	escapeCsvCell,
	type GeneralCleaningJournalRecord,
	type GeneralCleaningLog,
	generateGeneralCleaningJournalPrintHtml,
} from "@dental/shared";
import { showToast } from "../GlobalToast";
import { DentePrintEngine } from "../print/DentePrintEngine";
import type { SanpinAppLogicContext } from "./sanpinConsolidatedExportHelpers";

function normalizeCleaningStatus(
	val: string | null | undefined,
): "completed" | "verified_by_inspector" | "rescheduled" {
	if (val === "verified_by_inspector" || val === "rescheduled") {
		return val;
	}
	return "completed";
}

export function printGeneralCleaningJournal(
	logs: GeneralCleaningLog[],
	appLogic?: SanpinAppLogicContext | null,
): void {
	const mappedRecords: GeneralCleaningJournalRecord[] = logs.map((log) => ({
		id: log.id,
		roomType: "surgical",
		roomName: log.roomName,
		scheduledDate: log.scheduledDate,
		actualDateTime: log.actualDateTime,
		treatedAreaM2: Number(log.treatedAreaM2) || 30,
		disinfectantName: log.disinfectantName,
		activeIngredient: log.activeIngredient || "ЧАС + Альдегиды",
		solutionConcentrationPercent: Number(log.solutionConcentrationPercent) || 1.5,
		applicationMethodRu: log.applicationMethod === "spraying" ? "Орошение" : "Двукратное протирание",
		exposureTimeMinutes: Number(log.exposureTimeMinutes) || 60,
		uvIrradiationMinutes: Number(log.uvIrradiationMinutes) || 60,
		ventilationMinutes: Number(log.ventilationMinutes) || 15,
		operatorStaffFullName:
			log.operatorName ||
			appLogic?.activeDoctor?.fullName ||
			appLogic?.activeDoctor?.name ||
			"Ассистент стоматолога",
		inspectorStaffFullName: log.inspectorName || undefined,
		isInspectorVerified: Boolean(log.inspectorName || log.status === "verified_by_inspector"),
		status: normalizeCleaningStatus(log.status),
		notes: log.notes || undefined,
	}));

	const html = generateGeneralCleaningJournalPrintHtml({
		records: mappedRecords,
		clinicInfo: {
			name: appLogic?.clinicName || "Стоматологическая клиника",
			inn: appLogic?.clinic?.inn || "",
			ogrn: appLogic?.clinic?.ogrn || "",
			address: appLogic?.clinic?.address || "",
			licenseNumber: appLogic?.clinic?.licenseNumber || "",
			chiefDoctor: "Главный врач",
			headNurse: "Главная медсестра",
		},
	});

	DentePrintEngine.printHtml(html, {
		title: "Журнал генеральных уборок",
		printDelayMs: 120,
	});
}

export function exportGeneralCleaningLogsCsv(
	logs: GeneralCleaningLog[],
	clinicTimezone?: string | null,
	referenceDate?: Date | string | number,
): void {
	const candidateTz = clinicTimezone?.trim();
	const resolvedTz =
		candidateTz && isValidIanaTimeZone(candidateTz) ? candidateTz : DEFAULT_CLINIC_TIMEZONE;
	if (!logs || logs.length === 0) {
		showToast("Нет записей для экспорта", "error");
		return;
	}
	const headers = [
		"Дата плана",
		"Дата факта",
		"Кабинет",
		"Тип уборки",
		"Дезсредство",
		"Концентрация %",
		"Экспозиция мин",
		"Облучение мин",
		"Исполнитель",
	];
	const rows = logs.map((l) => [
		l.scheduledDate || "",
		l.actualDateTime || "",
		l.roomName || "",
		l.cleaningType === "general" ? "Генеральная" : "Текущая",
		l.disinfectantName || "",
		l.solutionConcentrationPercent ?? "",
		l.exposureTimeMinutes ?? "",
		l.uvIrradiationMinutes ?? "",
		l.operatorName || "",
	]);
	const csvContent = [
		headers.map((h) => escapeCsvCell(h, { delimiter: ";" })).join(";"),
		...rows.map((r) => r.map((c) => escapeCsvCell(c, { delimiter: ";" })).join(";")),
	].join("\r\n");
	const blob = new Blob(["\uFEFF" + csvContent], { type: "text/csv;charset=utf-8;" });
	const url = URL.createObjectURL(blob);
	const a = document.createElement("a");
	a.href = url;
	a.download = `General_Cleaning_Journal_${getClinicTodayYmd(resolvedTz, referenceDate)}.csv`;
	a.click();
	URL.revokeObjectURL(url);
	showToast("Журнал генеральных уборок выгружен в CSV", "success");
}

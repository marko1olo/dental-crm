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
import { parseStrictFiniteNumber } from "../../utils/strictNumberParsing.js";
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
	const mappedRecords: GeneralCleaningJournalRecord[] = logs.map((log) => {
		const inspector = log.inspectorName?.trim();
		const notes = log.notes?.trim();
		return {
			id: log.id,
			roomType: "surgical",
			roomName: log.roomName,
			scheduledDate: log.scheduledDate,
			actualDateTime: log.actualDateTime,
			treatedAreaM2: parseStrictFiniteNumber(log.treatedAreaM2) ?? 0,
			disinfectantName: log.disinfectantName,
			activeIngredient: log.activeIngredient?.trim() || "",
			solutionConcentrationPercent: parseStrictFiniteNumber(log.solutionConcentrationPercent) ?? 0,
			applicationMethodRu:
				log.applicationMethod === "spraying"
					? "Орошение"
					: log.applicationMethod === "double_wiping" || log.applicationMethod === "wiping"
						? "Двукратное протирание"
						: "",
			exposureTimeMinutes: parseStrictFiniteNumber(log.exposureTimeMinutes) ?? 0,
			uvIrradiationMinutes: parseStrictFiniteNumber(log.uvIrradiationMinutes) ?? 0,
			ventilationMinutes: parseStrictFiniteNumber(log.ventilationMinutes) ?? 0,
			operatorStaffFullName:
				log.operatorName?.trim() ||
				appLogic?.activeDoctor?.fullName?.trim() ||
				appLogic?.activeDoctor?.name?.trim() ||
				"",
			...(inspector ? { inspectorStaffFullName: inspector } : {}),
			isInspectorVerified: Boolean(inspector || log.status === "verified_by_inspector"),
			status: normalizeCleaningStatus(log.status),
			...(notes ? { notes } : {}),
		};
	});

	const html = generateGeneralCleaningJournalPrintHtml({
		records: mappedRecords,
		clinicInfo: {
			name: appLogic?.clinicName?.trim() || appLogic?.clinic?.clinicName?.trim() || appLogic?.clinicInfo?.name?.trim() || "",
			inn: appLogic?.clinic?.inn?.trim() || "",
			ogrn: appLogic?.clinic?.ogrn?.trim() || "",
			address: appLogic?.clinic?.address?.trim() || appLogic?.clinicInfo?.address?.trim() || "",
			licenseNumber: appLogic?.clinic?.licenseNumber?.trim() || "",
			chiefDoctor: appLogic?.clinic?.chiefDoctor?.trim() || "",
			headNurse: appLogic?.clinic?.headNurse?.trim() || "",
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

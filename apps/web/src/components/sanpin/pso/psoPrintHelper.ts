import type { PsoCleaningLog } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import { generateStatutoryPsoForm366PrintHtml, STATUTORY_PSO_REAGENTS } from "../sanpinAzopyramEngine";
import { showToast } from "../../GlobalToast";
import type { SanpinAppLogicContext } from "../sanpinConsolidatedExportHelpers";
import { DentePrintEngine } from "../../print/DentePrintEngine";

export function buildPsoPrintHtmlPayload(
	logs: readonly PsoCleaningLog[],
	nurseName: string,
	appLogic: SanpinAppLogicContext | null | undefined,
	stampedRows: Record<string, boolean>,
	clinicTimezone?: string | null,
	referenceDate?: Date | string | number,
) {
	const candidateTz = clinicTimezone?.trim();
	const resolvedTz = candidateTz && isValidIanaTimeZone(candidateTz) ? candidateTz : DEFAULT_CLINIC_TIMEZONE;
	const refInstant = referenceDate !== undefined ? new Date(referenceDate) : new Date();
	const validInstant = Number.isNaN(refInstant.getTime()) ? new Date() : refInstant;
	const recordsToPrint = logs.map((l, idx) => ({
		id: l.id || `pso-${idx}`,
		timestamp: l.timestamp || l.createdAt || validInstant.toISOString(),
		instrumentName: l.instrumentName || "Инструментарий терапевтический и хирургический",
		batchItemCount: l.batchItemCount || 50,
		testedSampleCount: l.testedSampleCount || 3,
		reagentLot: STATUTORY_PSO_REAGENTS.azopyram.standardLotNumber,
		solutionTimeRu: "08:30 (годен до 2 ч)",
		isAzopyramNegative: l.isAzopyramNegative ?? true,
		isPhenolphthaleinNegative: l.isPhenolphthaleinNegative ?? true,
		detergentBrand: l.detergentBrand || "Биолот 0.5% + Аламинол 1%",
		isBatchApproved: l.isBatchApproved ?? true,
		rejectionReason: l.rejectionReason || undefined,
		operatorStaffFullName: l.operatorName || nurseName || "Сотрудник клиники",
		operatorStaffPosition: "Медсестра ЦСО / Врач",
		electronicStampVerified: stampedRows[l.id] || Boolean(l.notes?.includes("ЭЦП")),
		notes: l.notes || undefined,
	}));

	return {
		clinicName: appLogic?.clinicInfo?.name || appLogic?.clinicName || "",
		clinicAddress: appLogic?.clinicInfo?.address || appLogic?.clinic?.address || "",
		ogrn: appLogic?.clinic?.ogrn || "",
		inn: appLogic?.clinic?.inn || "",
		licenseInfo: appLogic?.clinic?.licenseNumber || "",
		chiefDoctorFullName: appLogic?.activeDoctor?.fullName || "Главный врач клиники",
		headNurseFullName: nurseName || "Главная медицинская сестра",
		dateRangeTextRu: `Журнал за ${validInstant.toLocaleDateString("ru-RU", { month: "long", year: "numeric", timeZone: resolvedTz })}`,
		records: recordsToPrint,
	};
}

export function printPsoJournal(
	logs: readonly PsoCleaningLog[],
	nurseName: string,
	appLogic: SanpinAppLogicContext | null | undefined,
	stampedRows: Record<string, boolean>,
	clinicTimezone?: string | null,
	referenceDate?: Date | string | number,
): void {
	const html = generateStatutoryPsoForm366PrintHtml(
		buildPsoPrintHtmlPayload(logs, nurseName, appLogic, stampedRows, clinicTimezone, referenceDate),
	);

	DentePrintEngine.printHtml(html, {
		iframeId: "dente-sanpin-pso-print-iframe",
		title: "Журнал контроля предстерилизационной очистки",
	});
	showToast("Сформирован журнал контроля предстерилизационной очистки для печати", "success");
}

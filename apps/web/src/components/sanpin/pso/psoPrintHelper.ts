import type { PsoCleaningLog } from "@dental/shared";
import { resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { generateStatutoryPsoForm366PrintHtml } from "../sanpinAzopyramEngine";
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
	const resolvedTz = resolveClinicTimeZone(clinicTimezone);
	const refInstant = referenceDate !== undefined ? new Date(referenceDate) : new Date();
	const validInstant = Number.isNaN(refInstant.getTime()) ? new Date() : refInstant;
	const recordsToPrint = logs.map((l, idx) => ({
		id: l.id || `pso-${idx}`,
		timestamp: l.timestamp || l.createdAt || "",
		instrumentName: l.instrumentName || "",
		batchItemCount:
			typeof l.batchItemCount === "number" && Number.isFinite(l.batchItemCount) && l.batchItemCount > 0
				? l.batchItemCount
				: null,
		testedSampleCount:
			typeof l.testedSampleCount === "number" && Number.isFinite(l.testedSampleCount) && l.testedSampleCount > 0
				? l.testedSampleCount
				: null,
		reagentLot: "",
		solutionTimeRu: "",
		isAzopyramNegative: l.isAzopyramNegative,
		isPhenolphthaleinNegative: l.isPhenolphthaleinNegative,
		detergentBrand: l.detergentBrand || "",
		isBatchApproved: l.isBatchApproved,
		rejectionReason: l.rejectionReason || undefined,
		operatorStaffFullName: l.operatorName || nurseName || "",
		operatorStaffPosition: "",
		electronicStampVerified: Boolean(stampedRows[l.id] || l.notes?.includes("ЭЦП")),
		notes: l.notes || undefined,
	}));

	return {
		clinicName: appLogic?.clinicInfo?.name || appLogic?.clinicName || "",
		clinicAddress: appLogic?.clinicInfo?.address || appLogic?.clinic?.address || "",
		ogrn: appLogic?.clinic?.ogrn || "",
		inn: appLogic?.clinic?.inn || "",
		licenseInfo: appLogic?.clinic?.licenseNumber || "",
		chiefDoctorFullName: appLogic?.activeDoctor?.fullName || "",
		headNurseFullName: nurseName || "",
		dateRangeTextRu: `Журнал за ${validInstant.toLocaleDateString("ru-RU", { month: "long", year: "numeric", timeZone: resolvedTz })}`,
		clinicTimezone: resolvedTz,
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

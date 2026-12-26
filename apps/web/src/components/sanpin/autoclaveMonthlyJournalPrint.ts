import { showToast } from "../GlobalToast.js";
import {
	DEFAULT_CLINIC_TIMEZONE,
	getClinicWallClockParts,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { useAppStore } from "../../store/appStore.js";
import { useDocumentBrandingStore } from "../../store/documentBrandingStore.js";
import { DentePrintEngine } from "../print/DentePrintEngine.js";
import {
	generateForm257PrintHtml,
	type ClinicLegalInfo,
	type Form257Record,
} from "@dental/shared";

export interface ClinicAutoclaveDeviceLike {
	id: string;
	brandModelRu: string;
	inventoryNumber?: string;
	serialNumber?: string;
	isOperational?: boolean;
}

function getLiveClinicLegalInfo(): ClinicLegalInfo {
	const branding = useDocumentBrandingStore.getState();
	return {
		name: (branding.clinicLegalName || branding.clinicName || "").trim(),
		ogrn: (branding.clinicOgrn || "").trim(),
		inn: (branding.clinicInn || "").trim(),
		address: (branding.clinicAddress || "").trim(),
		chiefDoctor: "",
		headNurse: "",
		licenseNumber: (branding.licenseNumber || "").trim(),
		volumeNumber: 1,
	};
}

export function handleGenerateMonthlySterilizationLog(
	_sterilizerId?: string,
	_clinicDevices?: readonly ClinicAutoclaveDeviceLike[],
	realRecords: readonly Form257Record[] = [],
	explicitClinicInfo?: ClinicLegalInfo,
): void {
	const now = new Date();
	const rawClinicTz = useAppStore.getState().dashboard?.clinicSettings?.profile?.timezone;
	const clinicTz =
		rawClinicTz && isValidIanaTimeZone(rawClinicTz)
			? rawClinicTz
			: DEFAULT_CLINIC_TIMEZONE;
	const { year: currentYear, month: currentMonth1Based } = getClinicWallClockParts(now, clinicTz);
	const monthNameRu = now.toLocaleDateString("ru-RU", {
		month: "long",
		year: "numeric",
		timeZone: clinicTz,
	});
	const clinicInfo = explicitClinicInfo ?? getLiveClinicLegalInfo();
	const html = generateForm257PrintHtml(
		realRecords,
		clinicInfo,
		`за ${monthNameRu} (${currentYear}-${String(currentMonth1Based).padStart(2, "0")})`,
	);
	const result = DentePrintEngine.printHtml(html, {
		title: `Журнал автоклавирования за ${monthNameRu}`,
		printDelayMs: 120,
	});
	if (!result.printed) {
		return;
	}

	showToast(
		realRecords.length > 0
			? `Журнал автоклавирования за ${monthNameRu} готов к печати (${realRecords.length})`
			: `Пустой бланк журнала автоклавирования за ${monthNameRu} готов к печати`,
		"success",
		4000,
	);
}

export { handleGenerateMonthlySterilizationLog as handleGenerateMonthlyForm257 };

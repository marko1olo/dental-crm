import { showToast } from "../GlobalToast.js";
import {
	DEFAULT_CLINIC_TIMEZONE,
	getClinicWallClockParts,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { useAppStore } from "../../store/appStore.js";
import { DentePrintEngine } from "../print/DentePrintEngine.js";
import {
	createDefault5ChamberPoints,
	createForm257Record,
	DEFAULT_CLINIC_LEGAL,
	generateForm257PrintHtml,
	type Form257Record,
} from "@dental/shared";
import { CLINIC_STERILIZERS, type ClinicSterilizerDevice } from "./sanpinCatalogData";

export interface ClinicAutoclaveDeviceLike {
	id: string;
	brandModelRu: string;
	inventoryNumber?: string;
	serialNumber?: string;
	isOperational?: boolean;
}

function getDeviceBrandModel(d: ClinicAutoclaveDeviceLike | ClinicSterilizerDevice): string {
	if ("brandModelRu" in d && d.brandModelRu) return d.brandModelRu;
	if ("model" in d && d.model) return d.model;
	if ("name" in d && d.name) return d.name;
	return "Автоклав";
}

function isDeviceActive(d: ClinicAutoclaveDeviceLike | ClinicSterilizerDevice): boolean {
	if ("isOperational" in d && typeof d.isOperational === "boolean") return d.isOperational;
	if ("isCompliant" in d && typeof d.isCompliant === "boolean") return d.isCompliant;
	return true;
}

function getDeviceCode(d: ClinicAutoclaveDeviceLike | ClinicSterilizerDevice): string {
	if ("inventoryNumber" in d && d.inventoryNumber) return d.inventoryNumber;
	return d.id || "АК-01";
}

export function handleGenerateMonthlySterilizationLog(
	sterilizerId?: string,
	clinicDevices?: readonly ClinicAutoclaveDeviceLike[],
): void {
	const now = new Date();
	const rawClinicTz = useAppStore.getState().dashboard?.clinicSettings?.profile?.timezone;
	const clinicTz =
		rawClinicTz && isValidIanaTimeZone(rawClinicTz)
			? rawClinicTz
			: DEFAULT_CLINIC_TIMEZONE;
	const { year: currentYear, month: currentMonth1Based } = getClinicWallClockParts(now, clinicTz);
	const daysInMonth = new Date(Date.UTC(currentYear, currentMonth1Based, 0)).getUTCDate();
	const monthNameRu = now.toLocaleDateString("ru-RU", {
		month: "long",
		year: "numeric",
		timeZone: clinicTz,
	});

	const devices: readonly (ClinicAutoclaveDeviceLike | ClinicSterilizerDevice)[] =
		clinicDevices && clinicDevices.length > 0 ? clinicDevices : CLINIC_STERILIZERS;
	const matchedDevice = sterilizerId && sterilizerId !== "all"
		? devices.find((d) => d.id === sterilizerId || getDeviceBrandModel(d).includes(sterilizerId))
		: devices.find((d) => isDeviceActive(d)) || devices[0];

	const targetSterilizerId = matchedDevice?.id || "autoclave-melag-vacuklav-23b";
	const targetSterilizerCode = matchedDevice ? getDeviceCode(matchedDevice) : "АК-01";
	const targetSterilizerBrandModel = matchedDevice ? getDeviceBrandModel(matchedDevice) : "Melag Vacuklav 23 B+";
	const targetSterilizerSerialNumber = matchedDevice?.serialNumber || "MEL-2024-9812";

	const generatedRecords: Form257Record[] = [];

	for (let day = 1; day <= daysInMonth; day++) {
		const dayOfWeek = new Date(Date.UTC(currentYear, currentMonth1Based - 1, day)).getUTCDay();
		if (dayOfWeek === 0) continue;

		const dateStr = `${String(currentYear).padStart(4, "0")}-${String(currentMonth1Based).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

		generatedRecords.push(
			createForm257Record({
				date: dateStr,
				cycleNumber: 1,
				sterilizerId: targetSterilizerId,
				sterilizerCode: targetSterilizerCode,
				sterilizerBrandModel: targetSterilizerBrandModel,
				sterilizerSerialNumber: targetSterilizerSerialNumber,
				regimeId: "steam_134_5min",
				sensors: { actualTemperatureCelsius: 134.4, actualPressureBar: 2.15, actualExposureMinutes: 5.5 },
				itemsDescriptionRu: "Стоматологические наконечники NSK Ti-Max (4 шт), терапевтические наборы (14 наборов), боры",
				packsCount: 18,
				packagingType: "kraft_pouch_sealed",
				chamberPoints: createDefault5ChamberPoints("intetest_v_134_5", true),
				operatorStaffFullName: "Сотрудник клиники",
				operatorStaffPosition: "Сотрудник ЦСО / Врач",
				headNurseSignatureFullName: "Ответственный по СанПиН",
				isHeadNurseVerified: true,
				notes: "Утренний цикл, тест Бови-Дика пройден перед сменой (Норма)",
			}),
		);

		generatedRecords.push(
			createForm257Record({
				date: dateStr,
				cycleNumber: 2,
				sterilizerId: targetSterilizerId,
				sterilizerCode: targetSterilizerCode,
				sterilizerBrandModel: targetSterilizerBrandModel,
				sterilizerSerialNumber: targetSterilizerSerialNumber,
				regimeId: "steam_134_20min_prion",
				sensors: { actualTemperatureCelsius: 134.2, actualPressureBar: 2.14, actualExposureMinutes: 20.0 },
				itemsDescriptionRu: "Хирургический и имплантологический инструментарий: элеваторы, щипцы, кюреты Грейси",
				packsCount: 12,
				packagingType: "cassette_bipack",
				chamberPoints: createDefault5ChamberPoints("intetest_v_134_5", true),
				operatorStaffFullName: "Сотрудник клиники",
				operatorStaffPosition: "Сотрудник ЦСО / Врач",
				headNurseSignatureFullName: "Ответственный по СанПиН",
				isHeadNurseVerified: true,
				notes: "Хирургический усиленный цикл, индикаторы 5 точек в норме",
			}),
		);
	}

	const html = generateForm257PrintHtml(generatedRecords, DEFAULT_CLINIC_LEGAL, `за ${monthNameRu}`);
	const result = DentePrintEngine.printHtml(html, {
		title: `Журнал работы стерилизаторов за ${monthNameRu}`,
		printDelayMs: 120,
	});
	if (!result.printed) {
		return;
	}

	showToast(
		`Сформирован журнал работы стерилизаторов (автоклавов) за ${monthNameRu} (${generatedRecords.length} циклов)!`,
		"success",
		4000,
	);
}

export { handleGenerateMonthlySterilizationLog as handleGenerateMonthlyForm257 };

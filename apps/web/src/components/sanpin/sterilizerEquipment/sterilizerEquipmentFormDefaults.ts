import {
	POPULAR_STERILIZER_BRAND_PRESETS,
	type SterilizerEquipment,
} from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatDateIsoInTimeZone,
	getClinicTodayYmd,
	getClinicWallClockParts,
} from "@dental/shared/time/clinicTime";
import type { SterilizerFormData } from "./types.js";

export const INITIAL_STERILIZER_FORM_DATA: SterilizerFormData = {
	name: "",
	brandModel: "",
	serialNumber: "",
	inventoryNumber: "",
	deviceType: "autoclave_steam",
	deviceClass: "autoclave_class_b",
	chamberVolumeLiters: 22,
	locationRoom: "ЦСО (Стерилизационная)",
	verificationExpiryDate: "",
	lastMaintenanceDate: "",
	nextMaintenanceDate: "",
	commissioningDate: "",
	status: "active",
	notes: "",
};

export function buildInitialSterilizerFormData(
	editingEquipment: SterilizerEquipment | null | undefined,
): {
	formData: SterilizerFormData;
	presetId: string | null;
	decommissionReason: string;
} {
	if (editingEquipment) {
		return {
			decommissionReason: `Акт технической экспертизы и дефектации № ${editingEquipment.inventoryNumber || ""}`.trim(),
			presetId: null,
			formData: {
				name: editingEquipment.name,
				brandModel: editingEquipment.brandModel,
				serialNumber: editingEquipment.serialNumber,
				inventoryNumber: editingEquipment.inventoryNumber || "",
				deviceType: editingEquipment.deviceType,
				deviceClass: editingEquipment.deviceClass,
				chamberVolumeLiters: Number(editingEquipment.chamberVolumeLiters) || 22,
				locationRoom: editingEquipment.locationRoom || "ЦСО (Стерилизационная)",
				verificationExpiryDate: editingEquipment.verificationExpiryDate || "",
				lastMaintenanceDate: editingEquipment.lastMaintenanceDate || "",
				nextMaintenanceDate: editingEquipment.nextMaintenanceDate || "",
				commissioningDate: editingEquipment.commissioningDate || "",
				status: editingEquipment.status || "active",
				notes: editingEquipment.notes || "",
			},
		};
	}

	const today = new Date();
	const wall = getClinicWallClockParts(today, DEFAULT_CLINIC_TIMEZONE);
	const todayStr = getClinicTodayYmd(DEFAULT_CLINIC_TIMEZONE, today);
	const nextYearStr = formatDateIsoInTimeZone(
		new Date(Date.UTC(wall.year + 1, wall.month - 1, wall.day)),
		"UTC",
	);
	const next6MonthsStr = formatDateIsoInTimeZone(
		new Date(Date.UTC(wall.year, wall.month - 1 + 6, wall.day)),
		"UTC",
	);

	const defaultPreset = POPULAR_STERILIZER_BRAND_PRESETS[0];
	if (!defaultPreset) {
		throw new Error("POPULAR_STERILIZER_BRAND_PRESETS must not be empty");
	}
	return {
		decommissionReason: "Акт технической экспертизы и дефектации № ",
		presetId: defaultPreset.id,
		formData: {
			name: defaultPreset.recommendedNameRu,
			brandModel: defaultPreset.brandModel,
			serialNumber: "",
			inventoryNumber: "",
			deviceType: defaultPreset.deviceType,
			deviceClass: defaultPreset.deviceClass,
			chamberVolumeLiters: defaultPreset.chamberVolumeLiters,
			locationRoom: "ЦСО (Стерилизационная)",
			verificationExpiryDate: nextYearStr,
			lastMaintenanceDate: todayStr,
			nextMaintenanceDate: next6MonthsStr,
			commissioningDate: todayStr,
			status: "active",
			notes: "",
		},
	};
}

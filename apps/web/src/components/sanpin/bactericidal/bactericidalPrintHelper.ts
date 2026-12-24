import {
	DEFAULT_CLINIC_TIMEZONE,
	getClinicTodayYmd,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import type { BactericidalEquipment, BactericidalLogEntry } from "@dental/shared";
import { generateBactericidalJournalPrintHtml } from "@dental/shared";
import { clientLogger } from "../../../services/logging/clientLogger";
import { parseStrictFiniteNumber } from "../../../utils/strictNumberParsing";
import { isStringUnionValue } from "../../../utils/typeGuards";
import { showToast } from "../../GlobalToast";
import { DentePrintEngine } from "../../print/DentePrintEngine";

function parseBactericidalNumericField(
	raw: unknown,
	fallback: number,
	context: { readonly entityId: string; readonly field: string },
): number {
	if (raw === undefined || raw === null || (typeof raw === "string" && raw.trim() === "")) {
		return fallback;
	}
	const parsed = parseStrictFiniteNumber(raw);
	if (parsed === null || parsed < 0) {
		clientLogger.warn("[bactericidalPrintHelper] Invalid numeric field in bactericidal print payload", {
			...context,
			rawValue: raw,
		});
		return fallback;
	}
	return parsed;
}

const BACTERICIDAL_OPERATING_MODES = [
	"continuous_presence",
	"pre_op_preparation",
	"post_cleaning",
	"intermittent",
] as const;

const BACTERICIDAL_DEVICE_TYPES = [
	"recirculator_closed",
	"irradiator_open",
	"combined",
] as const;

const BACTERICIDAL_LAMP_STATUSES = [
	"normal",
	"warning_replace_soon",
	"expired_replace_now",
] as const;

export function handlePrintBactericidalJournal({
	equipments,
	selectedEquipId,
	logs,
	operatorStaffFullName,
	clinicTimezone,
	referenceDate,
}: {
	equipments: readonly BactericidalEquipment[];
	selectedEquipId: string;
	logs: readonly BactericidalLogEntry[];
	operatorStaffFullName: string;
	clinicTimezone?: string | null;
	referenceDate?: Date | string | number;
}): void {
	const candidateTz = clinicTimezone?.trim();
	const resolvedTz =
		candidateTz && isValidIanaTimeZone(candidateTz) ? candidateTz : DEFAULT_CLINIC_TIMEZONE;
	if (equipments.length === 0) {
		showToast("Нет активных облучателей для формирования журнала", "warning");
		return;
	}

	const targetEquips = selectedEquipId === "all" ? equipments : equipments.filter((e) => e.id === selectedEquipId);
	const targetEquip = targetEquips[0] ?? equipments[0];
	if (!targetEquip) {
		showToast("Нет активных облучателей для формирования журнала", "warning");
		return;
	}
	const equipSessions = logs
		.filter((l) => selectedEquipId === "all" || l.equipmentId === targetEquip.id)
		.map((l) => {
			const sStart = l.sessionStartTime ? new Date(l.sessionStartTime).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }) : "08:00";
			const sEnd = l.sessionEndTime ? new Date(l.sessionEndTime).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }) : "08:30";
			const dur = parseBactericidalNumericField(l.durationMinutes, 30, {
				entityId: l.id,
				field: "durationMinutes",
			});
			const cumulativeHoursAfterSession = parseBactericidalNumericField(
				l.cumulativeHoursAfterSession,
				0,
				{ entityId: l.id, field: "cumulativeHoursAfterSession" },
			);
			return {
				id: l.id,
				equipmentId: targetEquip.id,
				roomName: targetEquip.roomName,
				deviceBrand: targetEquip.deviceBrand,
				date: l.date || getClinicTodayYmd(resolvedTz, referenceDate),
				sessionStartTime: sStart,
				sessionEndTime: sEnd,
				durationMinutes: dur,
				durationHours: Number((dur / 60).toFixed(2)),
				operatingMode: isStringUnionValue(l.operatingMode, BACTERICIDAL_OPERATING_MODES)
					? l.operatingMode
					: "continuous_presence",
				cumulativeHoursAfterSession,
				operatorStaffFullName: l.operatorName || operatorStaffFullName,
				notes: l.notes || "",
			};
		});

	const totalOperatingHours = parseBactericidalNumericField(targetEquip.totalOperatingHours, 0, {
		entityId: targetEquip.id,
		field: "totalOperatingHours",
	});
	const maxLampHours = parseBactericidalNumericField(targetEquip.maxLampHours, 8000, {
		entityId: targetEquip.id,
		field: "maxLampHours",
	});
	const remainingLampHours = parseBactericidalNumericField(
		targetEquip.remainingLampHours,
		Math.max(0, maxLampHours - totalOperatingHours),
		{ entityId: targetEquip.id, field: "remainingLampHours" },
	);

	const html = generateBactericidalJournalPrintHtml({
		equipment: {
			id: targetEquip.id,
			roomName: targetEquip.roomName,
			roomVolumeM3: parseBactericidalNumericField(targetEquip.roomVolumeM3, 45, {
				entityId: targetEquip.id,
				field: "roomVolumeM3",
			}),
			deviceBrand: targetEquip.deviceBrand,
			serialNumber: targetEquip.serialNumber,
			deviceType: isStringUnionValue(targetEquip.deviceType, BACTERICIDAL_DEVICE_TYPES)
				? targetEquip.deviceType
				: "recirculator_closed",
			lampType: targetEquip.lampType || "TUV 30W",
			lampCount: parseBactericidalNumericField(targetEquip.lampCount, 2, {
				entityId: targetEquip.id,
				field: "lampCount",
			}),
			totalOperatingHours,
			maxLampHours,
			remainingLampHours,
			remainingLampPercent: parseBactericidalNumericField(targetEquip.remainingLampPercent, 100, {
				entityId: targetEquip.id,
				field: "remainingLampPercent",
			}),
			lampStatus: isStringUnionValue(targetEquip.lampStatus, BACTERICIDAL_LAMP_STATUSES)
				? targetEquip.lampStatus
				: "normal",
			isLampCritical: targetEquip.lampStatus === "expired_replace_now",
		},
		sessions: equipSessions,
	});

	DentePrintEngine.printHtml(html, {
		title: "Журнал учёта работы бактерицидных облучателей",
		printDelayMs: 120,
	});
}

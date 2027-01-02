import {
	resolveValidIanaTimeZone,
	STERILIZATION_PACKAGING_TYPES,
	type SterilizationPackagingType,
} from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, getClinicWallClockParts } from "@dental/shared/time/clinicTime";

export function normalizePackagingType(rawPackagingType?: string): SterilizationPackagingType | null {
	const pt = String(rawPackagingType || "").trim().toLowerCase();
	if (!pt) return null;
	if (Object.hasOwn(STERILIZATION_PACKAGING_TYPES, pt)) return pt as SterilizationPackagingType;
	if (pt === "kraft_self_seal") return "kraft_self_adhesive";
	if (pt.includes("kombin") || pt.includes("laminat")) return "laminated_heat_sealed";
	if (pt.includes("kasset") || pt.includes("cassette")) return "metal_cassette";
	if (pt === "kraft_pouch" || pt === "kraft_bag") return "kraft_heat_sealed";
	return null;
}

export function calculateMonthWorkingDates(
	year?: number,
	month?: number,
	timeZone?: string | null,
	now: Date = new Date(),
): {
	targetYear: number;
	targetMonth: number;
	workingDates: string[];
	monthLabelRu: string;
} {
	const resolvedTz = resolveValidIanaTimeZone(timeZone, DEFAULT_CLINIC_TIMEZONE);
	const wallNow = getClinicWallClockParts(now, resolvedTz);
	const targetYear = year ?? wallNow.year;
	const targetMonth = month ? month - 1 : wallNow.month - 1;
	const daysInMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();

	const monthNamesRu = [
		"Январь", "Февраль", "Март", "Апрель", "Май", "Июнь",
		"Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь",
	];
	const monthLabelRu = `${monthNamesRu[targetMonth]} ${targetYear}`;

	const workingDates: string[] = [];
	const mm = String(targetMonth + 1).padStart(2, "0");
	for (let d = 1; d <= daysInMonth; d++) {
		const dt = new Date(Date.UTC(targetYear, targetMonth, d));
		if (dt.getUTCDay() !== 0) {
			const dd = String(d).padStart(2, "0");
			workingDates.push(`${targetYear}-${mm}-${dd}`);
		}
	}

	return { targetYear, targetMonth, workingDates, monthLabelRu };
}

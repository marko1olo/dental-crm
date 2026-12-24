import { resolveValidIanaTimeZone } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, getClinicWallClockParts } from "@dental/shared/time/clinicTime";

export function normalizePackagingType(rawPackagingType?: string): string {
	const pt = String(rawPackagingType || "").toLowerCase();
	if (pt === "kraft_self_adhesive" || pt === "kraft_self_seal") return "kraft_self_adhesive";
	if (pt === "laminated_heat_sealed" || pt.includes("kombin") || pt.includes("laminat")) {
		return "laminated_heat_sealed";
	}
	if (pt === "metal_cassette" || pt.includes("kasset")) return "metal_cassette";
	if (pt === "other") return "other";
	return "kraft_heat_sealed";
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

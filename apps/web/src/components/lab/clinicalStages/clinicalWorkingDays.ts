import { DEFAULT_CLINIC_TIMEZONE, formatDateIsoInTimeZone, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import { MATERIALS } from "../labMath";

function resolveClinicTz(clinicTimezone?: string | null): string {
	const candidate = clinicTimezone?.trim();
	return candidate && isValidIanaTimeZone(candidate) ? candidate : DEFAULT_CLINIC_TIMEZONE;
}

function toUtcMidnightFromClinicDate(value: string | Date, tz: string): Date | null {
	if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value.trim())) {
		const [y = 0, m = 1, d = 1] = value.trim().split("-").map(Number);
		return new Date(Date.UTC(y, m - 1, d));
	}
	const parsed = value instanceof Date ? value : new Date(value);
	if (Number.isNaN(parsed.getTime())) return null;
	const [y = 0, m = 1, d = 1] = formatDateIsoInTimeZone(parsed, tz).split("-").map(Number);
	return new Date(Date.UTC(y, m - 1, d));
}

export interface WorkingDaysRemainingInfo {
	workingDays: number;
	calendarDays: number;
	isOverdue: boolean;
	isUrgent: boolean;
	badgeClass: string;
	labelRu: string;
}

export function calculateMaterialTotalCostKopecks(materialId: string, teethCount = 1): number {
	const count = Math.max(1, teethCount);
	const mat = MATERIALS.find((m) => m.id === materialId);
	const unitKopecks = mat?.baseCostKopecks ?? 650000;
	return unitKopecks * count;
}

export function addWorkingDays(startDate: Date, workingDays = 7): Date {
	const result = new Date(startDate);
	let added = 0;
	while (added < workingDays) {
		result.setDate(result.getDate() + 1);
		const day = result.getDay();
		if (day !== 0 && day !== 6) {
			added++;
		}
	}
	return result;
}

export function calculateWorkingDaysRemaining(
	targetDate?: string | Date | null,
	fromDate: string | Date = new Date(),
	clinicTimezone?: string | null,
): WorkingDaysRemainingInfo | null {
	if (!targetDate) return null;
	const tz = resolveClinicTz(clinicTimezone);
	const dueMidnight = toUtcMidnightFromClinicDate(targetDate, tz);
	if (!dueMidnight) return null;
	const fromMidnight = toUtcMidnightFromClinicDate(fromDate, tz) ?? toUtcMidnightFromClinicDate(new Date(), tz);
	if (!fromMidnight) return null;

	const diffTime = dueMidnight.getTime() - fromMidnight.getTime();
	const calendarDays = Math.round(diffTime / 86_400_000);

	let workingDays = 0;
	if (calendarDays > 0) {
		const cur = new Date(fromMidnight);
		while (cur < dueMidnight) {
			cur.setUTCDate(cur.getUTCDate() + 1);
			const day = cur.getUTCDay();
			if (day !== 0 && day !== 6) {
				workingDays++;
			}
		}
	} else if (calendarDays < 0) {
		const cur = new Date(dueMidnight);
		while (cur < fromMidnight) {
			cur.setUTCDate(cur.getUTCDate() + 1);
			const day = cur.getUTCDay();
			if (day !== 0 && day !== 6) {
				workingDays--;
			}
		}
	}

	const isOverdue = workingDays < 0;
	const isUrgent = workingDays >= 0 && workingDays <= 2;

	let badgeClass = "bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800";
	let labelRu = `В графике: ${workingDays} раб. дн.`;

	if (isOverdue) {
		badgeClass = "bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800";
		labelRu = `Дедлайн просрочен на ${Math.abs(workingDays)} раб. дн.`;
	} else if (workingDays === 0) {
		badgeClass = "bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800";
		labelRu = "Срок сдачи: сегодня";
	} else if (isUrgent) {
		badgeClass = "bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800";
		labelRu = `Срочно: ${workingDays} раб. дн.`;
	}

	return { workingDays, calendarDays, isOverdue, isUrgent, badgeClass, labelRu };
}

import { DEFAULT_CLINIC_TIMEZONE, formatDateIsoInTimeZone, getClinicTodayYmd, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";

export function parseDateOnly(
	val?: string | Date | null,
	clinicTimezone?: string | null,
): Date {
	const candidate = clinicTimezone?.trim();
	const tz = candidate && isValidIanaTimeZone(candidate) ? candidate : DEFAULT_CLINIC_TIMEZONE;
	if (!val) {
		const [y = 1970, m = 1, d = 1] = formatDateIsoInTimeZone(new Date(), tz).split("-").map(Number);
		return new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
	}
	if (typeof val === "string" && /^\d{4}-\d{2}-\d{2}$/.test(val.trim())) {
		const [y = 1970, m = 1, d = 1] = val.trim().split("-").map(Number);
		return new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
	}
	const parsed = typeof val === "string" ? new Date(val) : new Date(val.getTime());
	if (Number.isNaN(parsed.getTime())) {
		const [y = 1970, m = 1, d = 1] = formatDateIsoInTimeZone(new Date(), tz).split("-").map(Number);
		return new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
	}
	const [y = 1970, m = 1, d = 1] = formatDateIsoInTimeZone(parsed, tz).split("-").map(Number);
	return new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
}

export function toIsoDate(d: Date, clinicTimezone?: string | null): string {
	const candidate = clinicTimezone?.trim();
	const tz = candidate && isValidIanaTimeZone(candidate) ? candidate : DEFAULT_CLINIC_TIMEZONE;
	return formatDateIsoInTimeZone(d, tz);
}

import { addWorkingDaysRu, formatRuDate } from "../dentalLabCatalogData";
export { addWorkingDaysRu, formatRuDate };

export function calculateLabReadinessDate(
	startDate: Date | string = new Date(),
	turnaroundWorkingDays = 5,
): string {
	const d = addWorkingDaysRu(startDate, Math.max(1, turnaroundWorkingDays));
	return toIsoDate(d);
}

const LAB_COMPLETED_OR_READY_STATUSES = new Set<string>([
	"ready",
	"ready_in_clinic",
	"in_clinic",
	"received",
	"completed",
	"delivered_to_patient",
	"installed_completed",
]);

export function isLabOrderCompletedOrReadyStatus(status?: string | null): boolean {
	if (!status) return false;
	return LAB_COMPLETED_OR_READY_STATUSES.has(status.trim().toLowerCase());
}

export function isLabOrderOverdueByClinicDate(
	order: { readonly dueDate?: string | null | undefined; readonly status?: string | null | undefined },
	clinicTimezone?: string | null,
	referenceDate: Date | string | number = new Date(),
): boolean {
	if (
		!order.dueDate ||
		order.status === "cancelled" ||
		isLabOrderCompletedOrReadyStatus(order.status)
	) {
		return false;
	}
	const candidate = clinicTimezone?.trim();
	const tz = candidate && isValidIanaTimeZone(candidate) ? candidate : DEFAULT_CLINIC_TIMEZONE;
	const trimmed = order.dueDate.trim();
	let dueYmd: string;
	if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
		dueYmd = trimmed;
	} else {
		const parsed = new Date(trimmed);
		if (Number.isNaN(parsed.getTime())) return false;
		dueYmd = formatDateIsoInTimeZone(parsed, tz);
	}
	return dueYmd < getClinicTodayYmd(tz, referenceDate);
}

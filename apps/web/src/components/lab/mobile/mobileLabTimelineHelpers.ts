import {
	DEFAULT_CLINIC_TIMEZONE,
	formatDateIsoInTimeZone,
	getClinicTodayYmd,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import type { DentalLabOrderData } from "../labMath";
import { isLabOrderCompletedOrReadyStatus } from "../orderEngine/labDateUtils";

function ymdToUtcDayMs(ymd: string): number {
	const [y = 1970, m = 1, d = 1] = ymd.split("-").map(Number);
	return Date.UTC(y, m - 1, d);
}

export const MOBILE_LAB_STAGES = [
	{ id: "impression", label: "Слепок" },
	{ id: "framework", label: "Каркас" },
	{ id: "ceramic", label: "Керамика" },
	{ id: "delivery", label: "Сдача" },
] as const;

export function getOrderStageIndex(order: DentalLabOrderData): number {
	const status = (order.status || "").toLowerCase();
	const stage = (order.stage || order.currentStage || "").toLowerCase();

	if (status === "completed" || status === "delivered_to_patient" || status === "installed_completed" || stage === "patient_fixation") {
		return 3;
	}
	if (["ready", "ready_in_clinic", "in_clinic", "shipped", "delivered", "received"].includes(status) || stage === "ready_in_clinic") {
		return 2;
	}
	if (["fitting", "fitting_scheduled", "refitting", "try_in"].includes(status) ||
		["ceramic_layering", "fitting_in_mouth"].includes(stage)) {
		return 2;
	}
	if (status === "in_progress" || ["cad_modeling", "milling_casting", "framework_fitting", "milling_framework"].includes(stage)) {
		return 1;
	}
	return 0;
}

export function formatMobileDeadlineAndTimer(
	order: DentalLabOrderData,
	clinicTimezone?: string | null,
	referenceDate: Date | string | number = new Date(),
): {
	text: string;
	isUrgent: boolean;
	isReady: boolean;
} {
	const st = (order.status || "").trim().toLowerCase();
	if (st === "completed" || st === "delivered_to_patient" || st === "installed_completed" || st === "seated" || st === "installed" || st === "patient_fixation") {
		return { text: "Зафиксировано в полости рта", isUrgent: false, isReady: true };
	}
	if (isLabOrderCompletedOrReadyStatus(st)) {
		const candidateTz = clinicTimezone?.trim();
		const tz = candidateTz && isValidIanaTimeZone(candidateTz) ? candidateTz : DEFAULT_CLINIC_TIMEZONE;
		const dateRaw = order.scheduledVisitDate || order.fittingDate || order.dueDate;
		if (dateRaw) {
			const trimmed = dateRaw.trim();
			let d: Date;
			if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
				const [y = 1970, m = 1, day = 1] = trimmed.split("-").map(Number);
				d = new Date(Date.UTC(y, m - 1, day, 12, 0, 0));
			} else {
				d = new Date(trimmed);
			}
			if (!Number.isNaN(d.getTime())) {
				return {
					text: `Выдача: ${d.toLocaleDateString("ru-RU", { day: "numeric", month: "short", timeZone: tz })}`,
					isUrgent: false,
					isReady: true,
				};
			}
		}
		return { text: "Ожидает выдачи пациенту", isUrgent: false, isReady: true };
	}
	const dateStr = order.scheduledVisitDate || order.fittingDate || order.dueDate;
	if (!dateStr) return { text: "Срок уточняется лабораторией", isUrgent: false, isReady: false };

	const candidateTz = clinicTimezone?.trim();
	const tz = candidateTz && isValidIanaTimeZone(candidateTz) ? candidateTz : DEFAULT_CLINIC_TIMEZONE;
	const trimmed = dateStr.trim();
	let targetDate: Date;
	let targetYmd: string;
	if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
		targetYmd = trimmed;
		const [y = 1970, m = 1, d = 1] = trimmed.split("-").map(Number);
		targetDate = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
	} else {
		targetDate = new Date(dateStr);
		if (Number.isNaN(targetDate.getTime())) return { text: "Срок уточняется", isUrgent: false, isReady: false };
		targetYmd = formatDateIsoInTimeZone(targetDate, tz);
	}

	const todayYmd = getClinicTodayYmd(tz, referenceDate);
	const diffDays = Math.round((ymdToUtcDayMs(targetYmd) - ymdToUtcDayMs(todayYmd)) / 86_400_000);

	const isFitting = order.status === "fitting" || order.status === "ready_in_clinic" || order.status === "try_in";
	const prefix = isFitting ? "Примерка: " : "Сдача: ";

	if (diffDays < 0) return { text: `${prefix}Просрочено на ${Math.abs(diffDays)} дн.`, isUrgent: true, isReady: false };
	if (diffDays === 0) return { text: `${prefix}Сегодня`, isUrgent: false, isReady: true };
	if (diffDays === 1) return { text: `${prefix}Завтра`, isUrgent: false, isReady: true };
	if (diffDays <= 3) {
		return { text: `${prefix}через ${diffDays} дн. (${targetDate.toLocaleDateString("ru-RU", { day: "numeric", month: "short", timeZone: tz })})`, isUrgent: false, isReady: false };
	}
	return { text: `${prefix}${targetDate.toLocaleDateString("ru-RU", { day: "numeric", month: "short", timeZone: tz })}`, isUrgent: false, isReady: false };
}

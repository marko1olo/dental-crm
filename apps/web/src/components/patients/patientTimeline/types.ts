import type { ImagingStudy } from "@dental/shared";
import {
	formatInClinicTz,
	getClinicDayBoundsUtc,
	getClinicWallClockParts,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import {
	isValidDateParts,
	isValidTimeParts,
	wallClockToUtcInTimeZone,
} from "@dental/shared/datetime";
import { getEffectiveClinicTimezoneFromStore } from "../../../lib/effectiveClinicTimezone";
import { clientLogger } from "../../../services/logging/clientLogger";

export type TimelineDatePreset = "all" | "today" | "yesterday" | "3days" | "last_week" | "last_month";

export const TIMELINE_DATE_PRESETS: Array<{ id: TimelineDatePreset; label: string }> = [
	{ id: "all", label: "Все даты" },
	{ id: "today", label: "Сегодня" },
	{ id: "yesterday", label: "Вчера" },
	{ id: "3days", label: "3 дня" },
	{ id: "last_week", label: "Неделя" },
	{ id: "last_month", label: "Месяц" },
];

export const FDI_TEETH_LIST = [
	"18", "17", "16", "15", "14", "13", "12", "11",
	"21", "22", "23", "24", "25", "26", "27", "28",
	"48", "47", "46", "45", "44", "43", "42", "41",
	"31", "32", "33", "34", "35", "36", "37", "38",
];

export interface PatientTimelineProps {
	readonly studies: readonly ImagingStudy[];
	readonly activeStudyId?: string | null | undefined;
	readonly onSelectStudy?: ((study: ImagingStudy) => void) | undefined;
	readonly onOpenStudio?: ((study: ImagingStudy) => void) | undefined;
	readonly onOpenScan3d?: ((study: ImagingStudy) => void) | undefined;
	readonly onOpenViewer?: ((study: ImagingStudy) => void) | undefined;
	readonly onOpenControl?: ((study: ImagingStudy) => void) | undefined;
	readonly onOpenTactileSearch?: (() => void) | undefined;
	readonly defaultZoomPx?: number | undefined;
	readonly className?: string | undefined;
	readonly clinicTimezone?: string | null | undefined;
	readonly referenceDate?: Date | undefined;
}

export interface GroupedDateStudies {
	readonly dateKey: string;
	readonly formattedDate: string;
	readonly timestampMs: number;
	readonly items: readonly ImagingStudy[];
}

const RU_STUDY_DATE_RE =
	/^(\d{2})\.(\d{2})\.(\d{4})(?:[,\s]+(\d{2}):(\d{2})(?::(\d{2}))?)?$/;
const ISO_DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function resolveStudyTimezone(clinicTimezone?: string | null | undefined): string {
	return getEffectiveClinicTimezoneFromStore({ explicitTimezone: clinicTimezone });
}

function buildWallClockTimestampMs(
	year: number,
	month: number,
	day: number,
	hours: number,
	minutes: number,
	seconds: number,
	timeZone: string,
): number {
	const ymd = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
	const baseUtc =
		wallClockToUtcInTimeZone(ymd, hours, minutes, timeZone) ??
		getClinicDayBoundsUtc(ymd, timeZone).startUtc;
	return baseUtc.getTime() + seconds * 1000;
}

export function parseStudyTimestampMs(
	dateStr: string | null | undefined,
	clinicTimezone?: string | null | undefined,
): number {
	if (!dateStr) return 0;
	const trimmed = dateStr.trim();
	if (!trimmed) return 0;
	const timeZone = resolveStudyTimezone(clinicTimezone);

	const ruMatch = RU_STUDY_DATE_RE.exec(trimmed);
	if (ruMatch) {
		const [, dayStr = "", monthStr = "", yearStr = "", hourStr, minuteStr, secondStr] = ruMatch;
		const day = Number(dayStr);
		const month = Number(monthStr);
		const year = Number(yearStr);
		if (!isValidDateParts(year, month, day) || !isValidTimeParts(hourStr, minuteStr, secondStr)) {
			return 0;
		}
		return buildWallClockTimestampMs(
			year,
			month,
			day,
			hourStr !== undefined ? Number(hourStr) : 0,
			minuteStr !== undefined ? Number(minuteStr) : 0,
			secondStr !== undefined ? Number(secondStr) : 0,
			timeZone,
		);
	}

	const isoDateOnly = ISO_DATE_ONLY_RE.exec(trimmed);
	if (isoDateOnly) {
		const [, yearStr = "", monthStr = "", dayStr = ""] = isoDateOnly;
		const year = Number(yearStr);
		const month = Number(monthStr);
		const day = Number(dayStr);
		if (!isValidDateParts(year, month, day)) return 0;
		return buildWallClockTimestampMs(year, month, day, 0, 0, 0, timeZone);
	}

	const parsed = new Date(trimmed);
	return Number.isNaN(parsed.getTime()) ? 0 : parsed.getTime();
}

export function formatStudyDateKey(
	dateStr: string | null | undefined,
	clinicTimezone?: string | null | undefined,
): {
	dateKey: string;
	formattedDate: string;
	timeStr: string;
	timestampMs: number;
} {
	if (!dateStr) {
		return { dateKey: "undated", formattedDate: "Без даты", timeStr: "", timestampMs: 0 };
	}
	const trimmed = dateStr.trim();
	if (!trimmed) {
		return { dateKey: "undated", formattedDate: "Без даты", timeStr: "", timestampMs: 0 };
	}

	const timeZone = resolveStudyTimezone(clinicTimezone);
	if (!isValidIanaTimeZone(timeZone)) {
		clientLogger.warn("[patientTimeline/types] Invalid resolved timezone", { timeZone });
		return { dateKey: trimmed, formattedDate: trimmed, timeStr: "", timestampMs: 0 };
	}

	const ruMatch = RU_STUDY_DATE_RE.exec(trimmed);
	if (ruMatch) {
		const [, dayStr = "", monthStr = "", yearStr = "", hourStr, minuteStr, secondStr] = ruMatch;
		const day = Number(dayStr);
		const month = Number(monthStr);
		const year = Number(yearStr);
		if (!isValidDateParts(year, month, day) || !isValidTimeParts(hourStr, minuteStr, secondStr)) {
			return { dateKey: trimmed, formattedDate: trimmed, timeStr: "", timestampMs: 0 };
		}
		const timeStr =
			hourStr !== undefined && minuteStr !== undefined
				? `${hourStr}:${minuteStr}${secondStr !== undefined ? `:${secondStr}` : ""}`
				: "";
		return {
			dateKey: `${yearStr}-${monthStr}-${dayStr}`,
			formattedDate: `${dayStr}.${monthStr}.${yearStr}`,
			timeStr,
			timestampMs: buildWallClockTimestampMs(
				year,
				month,
				day,
				hourStr !== undefined ? Number(hourStr) : 0,
				minuteStr !== undefined ? Number(minuteStr) : 0,
				secondStr !== undefined ? Number(secondStr) : 0,
				timeZone,
			),
		};
	}

	const isoDateOnly = ISO_DATE_ONLY_RE.exec(trimmed);
	if (isoDateOnly) {
		const [, yearStr = "", monthStr = "", dayStr = ""] = isoDateOnly;
		const year = Number(yearStr);
		const month = Number(monthStr);
		const day = Number(dayStr);
		if (!isValidDateParts(year, month, day)) {
			return { dateKey: trimmed, formattedDate: trimmed, timeStr: "", timestampMs: 0 };
		}
		return {
			dateKey: `${yearStr}-${monthStr}-${dayStr}`,
			formattedDate: `${dayStr}.${monthStr}.${yearStr}`,
			timeStr: "",
			timestampMs: buildWallClockTimestampMs(year, month, day, 0, 0, 0, timeZone),
		};
	}

	try {
		const d = new Date(trimmed);
		if (!Number.isNaN(d.getTime())) {
			const wall = getClinicWallClockParts(d, timeZone);
			const day = String(wall.day).padStart(2, "0");
			const month = String(wall.month).padStart(2, "0");
			const year = String(wall.year).padStart(4, "0");
			return {
				dateKey: `${year}-${month}-${day}`,
				formattedDate: formatInClinicTz(d, timeZone, "DD.MM.YYYY"),
				timeStr: formatInClinicTz(d, timeZone, "HH:mm:ss"),
				timestampMs: d.getTime(),
			};
		}
	} catch (err) {
		clientLogger.warn("[patientTimeline/types] Failed to parse study date:", err);
	}

	return { dateKey: trimmed, formattedDate: trimmed, timeStr: "", timestampMs: 0 };
}

export function getModalityColor(modality: string | null | undefined): {
	label: string;
	bg: string;
	text: string;
	border: string;
} {
	const norm = (modality || "").toLowerCase();
	if (norm.includes("io") || norm.includes("rvg") || norm.includes("sensor") || norm.includes("сенсор") || norm.includes("periapical")) {
		return { label: "IO-СЕНСОР", bg: "rgba(16, 185, 129, 0.18)", text: "#10b981", border: "rgba(16, 185, 129, 0.4)" };
	}
	if (norm.includes("pano") || norm.includes("opg") || norm.includes("панорам")) {
		return { label: "ПАНОРАМА", bg: "rgba(6, 182, 212, 0.18)", text: "#06b6d4", border: "rgba(6, 182, 212, 0.4)" };
	}
	if (norm.includes("stl") || norm.includes("ply") || norm.includes("obj") || norm.includes("scan") || norm.includes("скан")) {
		return { label: "3D-СКАН", bg: "rgba(13, 148, 136, 0.18)", text: "var(--palette-teal-300)", border: "rgba(13, 148, 136, 0.4)" };
	}
	if (norm.includes("cbct") || norm.includes("3d") || norm.includes("кт")) {
		return { label: "КЛКТ 3D", bg: "rgba(99, 102, 241, 0.18)", text: "#818cf8", border: "rgba(99, 102, 241, 0.4)" };
	}
	if (norm.includes("ceph") || norm.includes("trg") || norm.includes("трг")) {
		return { label: "ТРГ", bg: "rgba(245, 158, 11, 0.18)", text: "#fbbf24", border: "rgba(245, 158, 11, 0.4)" };
	}
	if (norm.includes("camera") || norm.includes("камер") || norm.includes("video")) {
		return { label: "IO-КАМЕРА", bg: "rgba(236, 72, 153, 0.18)", text: "#f472b6", border: "rgba(236, 72, 153, 0.4)" };
	}
	if (norm.includes("photo") || norm.includes("фото") || norm.includes("twain")) {
		return { label: "ДРУГОЕ", bg: "rgba(168, 85, 247, 0.18)", text: "#c084fc", border: "rgba(168, 85, 247, 0.4)" };
	}
	return { label: "СНИМОК", bg: "rgba(148, 163, 184, 0.18)", text: "#cbd5e1", border: "rgba(148, 163, 184, 0.4)" };
}

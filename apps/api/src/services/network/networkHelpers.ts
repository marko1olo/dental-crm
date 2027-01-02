import { formatDateKeyInTimeZone, parseStrictInteger, shiftCalendarDay } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { TenantDb } from "../../db/rls.js";
import { clinicSettingsV2 } from "../../db/schema.js";
import { DEFAULT_CLINIC_TIME_ZONE } from "../reports/managerReports/timezone.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";

const logger = createApiLogger("networkHelpers");

const UUID_REGEX =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CALENDAR_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

export class NetworkDomainError extends Error {
	readonly statusCode: number;
	readonly code: string;

	constructor(statusCode: number, code: string, message: string) {
		super(message);
		this.name = "NetworkDomainError";
		this.statusCode = statusCode;
		this.code = code;
	}
}

export function resolveSafeTimeZone(
	rawTimeZone: string | null | undefined,
	fallback: string = DEFAULT_CLINIC_TIME_ZONE,
): string {
	const candidate = (rawTimeZone || "").trim() || fallback;
	try {
		new Intl.DateTimeFormat("en-US", { timeZone: candidate });
		return candidate;
	} catch (err: unknown) {
		logger.debug({ err: safeLogError(err), candidate, fallback }, "Invalid IANA timezone, falling back");
		return fallback;
	}
}

export function parseUuidCsv(raw: string | undefined): string[] {
	if (!raw || raw.trim().length === 0) return [];
	const parts = raw
		.split(",")
		.map((part) => part.trim())
		.filter((part) => part.length > 0);
	const uniqueIds: string[] = [];
	const seen = new Set<string>();
	for (const part of parts) {
		if (!UUID_REGEX.test(part)) {
			throw new NetworkDomainError(
				400,
				"InvalidClinicFilter",
				`Некорректный UUID филиала в фильтре: ${part}`,
			);
		}
		const normalized = part.toLowerCase();
		if (!seen.has(normalized)) {
			seen.add(normalized);
			uniqueIds.push(normalized);
		}
	}
	return uniqueIds;
}

export function formatCalendarDateInZone(date: Date, timeZone: string): string {
	return formatDateKeyInTimeZone(date, timeZone);
}

export function formatHhMmInZone(date: Date, timeZone: string): string {
	const parts = new Intl.DateTimeFormat("en-GB", {
		timeZone,
		hour: "2-digit",
		minute: "2-digit",
		hour12: false,
	}).formatToParts(date);
	const hour = parts.find((p) => p.type === "hour")?.value ?? "00";
	const minute = parts.find((p) => p.type === "minute")?.value ?? "00";
	return `${hour === "24" ? "00" : hour}:${minute}`;
}

export function zonedWallClockToUtc(
	year: number,
	month: number,
	day: number,
	hour: number,
	minute: number,
	timeZone: string,
): Date {
	const utcGuessMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
	const dtf = new Intl.DateTimeFormat("en-US", {
		timeZone,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
		hour12: false,
	});
	const getOffsetMs = (ms: number): number => {
		const parts = dtf.formatToParts(new Date(ms));
		const map: Record<string, number> = {};
		for (const part of parts) {
			if (part.type !== "literal") {
				map[part.type] = Number.parseInt(part.value, 10);
			}
		}
		const h = map.hour === 24 ? 0 : (map.hour ?? 0);
		const wallMs = Date.UTC(
			map.year ?? year,
			(map.month ?? month) - 1,
			map.day ?? day,
			h,
			map.minute ?? minute,
			map.second ?? 0,
		);
		return wallMs - ms;
	};
	const offset1 = getOffsetMs(utcGuessMs);
	const offset2 = getOffsetMs(utcGuessMs - offset1);
	return new Date(utcGuessMs - offset2);
}

export function parseCalendarDateParts(
	dateIso: string,
): { year: number; month: number; day: number } | null {
	const match = CALENDAR_DATE_REGEX.exec(dateIso.trim());
	if (!match) return null;
	const year = Number.parseInt(match[1] ?? "", 10);
	const month = Number.parseInt(match[2] ?? "", 10);
	const day = Number.parseInt(match[3] ?? "", 10);
	if (
		!Number.isInteger(year) ||
		!Number.isInteger(month) ||
		!Number.isInteger(day) ||
		month < 1 ||
		month > 12 ||
		day < 1
	) {
		return null;
	}
	const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
	if (day > daysInMonth) return null;
	return { year, month, day };
}

export function resolveBoundaryInZone(
	raw: string,
	edge: "from" | "to",
	timeZone: string,
): { date: Date; calendarDate: string } {
	const parts = parseCalendarDateParts(raw);
	if (!parts) {
		const instant = new Date(raw);
		if (Number.isNaN(instant.getTime())) {
			throw new NetworkDomainError(
				400,
				"InvalidPeriodBoundary",
				`Некорректная граница периода: ${raw}`,
			);
		}
		return {
			date: instant,
			calendarDate: formatCalendarDateInZone(instant, timeZone),
		};
	}

	if (edge === "from") {
		return {
			date: zonedWallClockToUtc(
				parts.year,
				parts.month,
				parts.day,
				0,
				0,
				timeZone,
			),
			calendarDate: `${String(parts.year).padStart(4, "0")}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`,
		};
	}

	const nextDayIso = shiftCalendarDay(
		`${String(parts.year).padStart(4, "0")}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`,
		1,
	);
	const nextParts = parseCalendarDateParts(nextDayIso);
	if (!nextParts) {
		throw new NetworkDomainError(
			400,
			"InvalidPeriodBoundary",
			`Некорректная дата окончания периода: ${raw}`,
		);
	}
	const endExclusive = zonedWallClockToUtc(
		nextParts.year,
		nextParts.month,
		nextParts.day,
		0,
		0,
		timeZone,
	);
	return {
		date: new Date(endExclusive.getTime() - 1),
		calendarDate: `${String(parts.year).padStart(4, "0")}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`,
	};
}

export function resolvePeriodWindowInZone(
	fromRaw: string | undefined,
	toRaw: string | undefined,
	timeZone: string,
): {
	fromDate: Date;
	toDate: Date;
	fromCalendarDate: string;
	toCalendarDate: string;
} {
	const now = new Date();
	const todayIso = formatCalendarDateInZone(now, timeZone);
	const monthStartIso = `${todayIso.slice(0, 7)}-01`;
	const effectiveFromRaw = fromRaw ?? monthStartIso;
	const effectiveToRaw = toRaw ?? todayIso;
	const fromResolved = resolveBoundaryInZone(effectiveFromRaw, "from", timeZone);
	const toResolved = resolveBoundaryInZone(effectiveToRaw, "to", timeZone);
	if (fromResolved.date.getTime() > toResolved.date.getTime()) {
		throw new NetworkDomainError(
			400,
			"InvalidPeriodRange",
			"Дата начала периода не может быть позже даты окончания.",
		);
	}
	return {
		fromDate: fromResolved.date,
		toDate: toResolved.date,
		fromCalendarDate: fromResolved.calendarDate,
		toCalendarDate: toResolved.calendarDate,
	};
}

export async function resolveClinicLegalInnInTx(
	tx: TenantDb,
	organizationId: string,
	clinicId: string,
	clinicLegalInn: string | null | undefined,
	orgInn: string | null | undefined,
): Promise<string | null> {
	const direct = (clinicLegalInn ?? "").trim();
	if (direct.length > 0) return direct;

	const [settingRow] = await tx
		.select({ valueJson: clinicSettingsV2.valueJson })
		.from(clinicSettingsV2)
		.where(
			and(
				eq(clinicSettingsV2.organizationId, organizationId),
				eq(clinicSettingsV2.scopeType, "branch"),
				eq(clinicSettingsV2.scopeId, clinicId),
				eq(clinicSettingsV2.settingKey, "clinic.legal.inn"),
			),
		)
		.limit(1);

	if (settingRow && typeof settingRow.valueJson === "string") {
		const trimmed = settingRow.valueJson.trim();
		if (trimmed.length > 0) return trimmed;
	}
	if (
		settingRow &&
		typeof settingRow.valueJson === "object" &&
		settingRow.valueJson !== null &&
		"inn" in settingRow.valueJson
	) {
		const candidate = Reflect.get(settingRow.valueJson, "inn");
		if (typeof candidate === "string" && candidate.trim().length > 0) {
			return candidate.trim();
		}
	}

	const fallback = (orgInn ?? "").trim();
	return fallback.length > 0 ? fallback : null;
}

export function computeShareBps(
	partKopecks: number,
	totalKopecks: number,
): number {
	if (!Number.isFinite(partKopecks) || !Number.isFinite(totalKopecks) || totalKopecks <= 0) {
		return 0;
	}
	const raw = Math.round((partKopecks * 10000) / totalKopecks);
	if (raw < 0) return 0;
	if (raw > 10000) return 10000;
	return raw;
}

export function toExactIntKopecks(value: unknown): number {
	if (value === null || value === undefined) {
		return 0;
	}
	if (typeof value === "number") {
		if (!Number.isFinite(value)) {
			throw new NetworkDomainError(
				400,
				"InvalidKopecksValue",
				`Некорректное денежное значение: ${String(value)}`,
			);
		}
		const truncated = Math.trunc(value);
		if (!Number.isSafeInteger(truncated)) {
			throw new NetworkDomainError(
				400,
				"InvalidKopecksValue",
				`Денежное значение выходит за безопасный целочисленный диапазон: ${String(value)}`,
			);
		}
		return truncated;
	}
	if (typeof value === "bigint") {
		if (
			value > BigInt(Number.MAX_SAFE_INTEGER) ||
			value < BigInt(Number.MIN_SAFE_INTEGER)
		) {
			throw new NetworkDomainError(
				400,
				"InvalidKopecksValue",
				`Денежное значение выходит за безопасный целочисленный диапазон: ${value.toString()}`,
			);
		}
		return Number(value);
	}
	if (typeof value === "string") {
		const trimmed = value.trim();
		if (trimmed.length === 0) return 0;
		const parsed = parseStrictInteger(trimmed, 10);
		if (parsed === null || !Number.isSafeInteger(parsed)) {
			throw new NetworkDomainError(
				400,
				"InvalidKopecksValue",
				`Некорректное денежное значение: ${trimmed}`,
			);
		}
		return parsed;
	}
	throw new NetworkDomainError(
		400,
		"InvalidKopecksValue",
		`Некорректный тип денежного значения: ${typeof value}`,
	);
}

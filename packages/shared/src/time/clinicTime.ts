/**
 * @dental/shared/time — Canonical IANA `clinicTimezone` SSOT (Wave W16 / MINE-03).
 *
 * Guarantees:
 * - Zero reliance on server OS timezone (UTC in Docker/Cloud) or browser local TZ.
 * - Strict IANA Time Zone identifiers only (rejects raw "+05:00", "MSK+2", etc.).
 * - True DST-aware day boundaries (23h spring-forward / 25h fall-back days, never hardcoded 86_400_000ms).
 * - Covers all 11 Russian timezones + Kazakhstan (Asia/Almaty), Uzbekistan (Asia/Tashkent),
 *   Belarus (Europe/Minsk), Armenia (Asia/Yerevan), Georgia (Asia/Tbilisi), and global IANA zones.
 * - Cached `Intl.DateTimeFormat` instances with bounded Map size (zero external deps, 4GB RAM safe).
 */

export const DEFAULT_CLINIC_TIMEZONE = "Europe/Moscow" as const;

export const CIS_CLINIC_TIMEZONES = [
	// 11 Russian Federation timezones (UTC+2 .. UTC+12)
	"Europe/Kaliningrad",
	"Europe/Moscow",
	"Europe/Samara",
	"Asia/Yekaterinburg",
	"Asia/Omsk",
	"Asia/Krasnoyarsk",
	"Asia/Irkutsk",
	"Asia/Yakutsk",
	"Asia/Vladivostok",
	"Asia/Magadan",
	"Asia/Kamchatka",
	// CIS / EAEU neighboring jurisdictions
	"Asia/Almaty",
	"Asia/Tashkent",
	"Europe/Minsk",
	"Asia/Yerevan",
	"Asia/Tbilisi",
] as const;

export type CisClinicTimeZone = (typeof CIS_CLINIC_TIMEZONES)[number];

export type ClinicDateFormatPattern =
	| "YYYY-MM-DD"
	| "DD.MM.YYYY"
	| "HH:mm"
	| "HH:mm:ss"
	| "DD.MM.YYYY HH:mm"
	| "YYYY-MM-DD HH:mm"
	| "ISO_LOCAL";

export interface ClinicDayBoundsUtc {
	readonly startUtc: Date;
	readonly endUtc: Date;
}

export interface ClinicWallClockParts {
	readonly year: number;
	readonly month: number;
	readonly day: number;
	readonly hour: number;
	readonly minute: number;
	readonly second: number;
	readonly weekday: number; // 0 = Sunday .. 6 = Saturday
}

const YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const RAW_OFFSET_RE = /^(?:UTC|GMT|MSK)?[+-]\d{1,2}(?::?\d{2})?$/i;
const MAX_CACHED_FORMATTERS = 128;

const partsFormatterCache = new Map<string, Intl.DateTimeFormat>();
const validTzCache = new Map<string, boolean>();

function putBounded<K, V>(cache: Map<K, V>, key: K, value: V): void {
	if (cache.size >= MAX_CACHED_FORMATTERS) {
		const firstKey = cache.keys().next().value;
		if (firstKey !== undefined) {
			cache.delete(firstKey);
		}
	}
	cache.set(key, value);
}

/**
 * Validates that `tz` is a canonical IANA timezone name (e.g. "Europe/Moscow", "Asia/Kamchatka",
 * "Asia/Almaty", "Asia/Tashkent", "UTC"), explicitly rejecting numeric offsets like "+05:00" or "MSK+2".
 */
export function isValidIanaTimeZone(tz: string): boolean {
	if (typeof tz !== "string") return false;
	const trimmed = tz.trim();
	if (trimmed.length === 0 || trimmed.length > 64) return false;
	if (RAW_OFFSET_RE.test(trimmed)) return false;
	if (trimmed !== "UTC" && !trimmed.includes("/")) return false;

	const cached = validTzCache.get(trimmed);
	if (cached !== undefined) return cached;

	try {
		const resolved = new Intl.DateTimeFormat("en-US", {
			timeZone: trimmed,
		}).resolvedOptions().timeZone;
		const ok = typeof resolved === "string" && resolved.length > 0;
		putBounded(validTzCache, trimmed, ok);
		return ok;
	} catch {
		putBounded(validTzCache, trimmed, false);
		return false;
	}
}

export function assertValidIanaTimeZone(tz: string): string {
	const trimmed = typeof tz === "string" ? tz.trim() : "";
	if (!isValidIanaTimeZone(trimmed)) {
		throw new RangeError(
			`Invalid IANA clinicTimezone: ${JSON.stringify(tz)}. Expected canonical IANA identifier (e.g. "Europe/Moscow", "Asia/Almaty").`,
		);
	}
	return trimmed;
}

/**
 * Safely normalizes an optional IANA timezone string to a valid canonical zone,
 * falling back to {@link DEFAULT_CLINIC_TIMEZONE} ("Europe/Moscow").
 */
export function resolveClinicTimeZone(ianaTz?: string | null): string {
	const trimmed = typeof ianaTz === "string" ? ianaTz.trim() : "";
	return trimmed && isValidIanaTimeZone(trimmed) ? trimmed : DEFAULT_CLINIC_TIMEZONE;
}

/**
 * Returns the 4-digit calendar year of `now` in `ianaTz` (defaults to {@link DEFAULT_CLINIC_TIMEZONE}).
 * SSOT replacement for `new Date().getFullYear()` across year-boundary timezones.
 */
export function getClinicYear(
	ianaTz?: string | null,
	now: Date | string | number = new Date(),
): number {
	return getClinicWallClockParts(now, resolveClinicTimeZone(ianaTz)).year;
}

function getPartsFormatter(ianaTz: string): Intl.DateTimeFormat {
	const tz = assertValidIanaTimeZone(ianaTz);
	const cached = partsFormatterCache.get(tz);
	if (cached) return cached;

	const formatter = new Intl.DateTimeFormat("en-US", {
		timeZone: tz,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
		weekday: "short",
		hourCycle: "h23",
	});
	putBounded(partsFormatterCache, tz, formatter);
	return formatter;
}

const WEEKDAY_MAP: Readonly<Record<string, number>> = {
	Sun: 0,
	Mon: 1,
	Tue: 2,
	Wed: 3,
	Thu: 4,
	Fri: 5,
	Sat: 6,
};

function toValidDate(instant: Date | string | number): Date {
	const d = instant instanceof Date ? instant : new Date(instant);
	if (Number.isNaN(d.getTime())) {
		throw new RangeError(`Invalid instant provided to clinicTime: ${String(instant)}`);
	}
	return d;
}

function parseCalendarYmd(dateYmd: string): { year: number; month: number; day: number } {
	const trimmed = dateYmd.trim();
	const match = YMD_RE.exec(trimmed);
	if (!match) {
		throw new RangeError(
			`Invalid calendar dateYmd: ${JSON.stringify(dateYmd)}. Expected YYYY-MM-DD.`,
		);
	}
	const year = Number.parseInt(match[1] ?? "", 10);
	const month = Number.parseInt(match[2] ?? "", 10);
	const day = Number.parseInt(match[3] ?? "", 10);
	const probe = new Date(Date.UTC(year, month - 1, day));
	if (
		probe.getUTCFullYear() !== year ||
		probe.getUTCMonth() !== month - 1 ||
		probe.getUTCDate() !== day
	) {
		throw new RangeError(
			`Non-existent calendar dateYmd: ${JSON.stringify(dateYmd)}.`,
		);
	}
	return { year, month, day };
}

function pad2(n: number): string {
	return String(n).padStart(2, "0");
}

function pad4(n: number): string {
	return String(n).padStart(4, "0");
}

/**
 * Extracts exact wall-clock components of `instant` in the given IANA timezone.
 */
export function getClinicWallClockParts(
	instant: Date | string | number,
	ianaTz: string,
): ClinicWallClockParts {
	const d = toValidDate(instant);
	const formatter = getPartsFormatter(ianaTz);
	const parts = formatter.formatToParts(d);

	let year = 0;
	let month = 0;
	let day = 0;
	let hour = 0;
	let minute = 0;
	let second = 0;
	let weekday = 0;

	for (const part of parts) {
		switch (part.type) {
			case "year":
				year = Number.parseInt(part.value, 10);
				break;
			case "month":
				month = Number.parseInt(part.value, 10);
				break;
			case "day":
				day = Number.parseInt(part.value, 10);
				break;
			case "hour": {
				const parsedHour = Number.parseInt(part.value, 10);
				// Guard against older ICU returning "24" for midnight despite hourCycle: "h23"
				hour = parsedHour === 24 ? 0 : parsedHour;
				break;
			}
			case "minute":
				minute = Number.parseInt(part.value, 10);
				break;
			case "second":
				second = Number.parseInt(part.value, 10);
				break;
			case "weekday":
				weekday = WEEKDAY_MAP[part.value] ?? 0;
				break;
			default:
				break;
		}
	}

	return { year, month, day, hour, minute, second, weekday };
}

/**
 * Resolves exact UTC instant for local midnight `YYYY-MM-DD 00:00:00.000` in `ianaTz`.
 * Handles both DST fall-back (ambiguous 00:00 picks earliest occurrence) and
 * DST spring-forward (non-existent 00:00 advances to first valid instant of that calendar date).
 */
function zonedLocalMidnightToUtc(
	year: number,
	month: number,
	day: number,
	ianaTz: string,
): Date {
	const targetUtcMs = Date.UTC(year, month - 1, day, 0, 0, 0, 0);
	let candidateMs = targetUtcMs;

	for (let iter = 0; iter < 4; iter += 1) {
		const wall = getClinicWallClockParts(new Date(candidateMs), ianaTz);
		const wallAsUtcMs = Date.UTC(
			wall.year,
			wall.month - 1,
			wall.day,
			wall.hour,
			wall.minute,
			wall.second,
			0,
		);
		const diffMs = wallAsUtcMs - targetUtcMs;
		if (diffMs === 0) {
			// Check if an earlier DST occurrence (fall-back at midnight, e.g. 1h earlier) also maps to 00:00
			const earlier = getClinicWallClockParts(
				new Date(candidateMs - 3_600_000),
				ianaTz,
			);
			if (
				earlier.year === year &&
				earlier.month === month &&
				earlier.day === day &&
				earlier.hour === 0 &&
				earlier.minute === 0 &&
				earlier.second === 0
			) {
				candidateMs -= 3_600_000;
			}
			return new Date(candidateMs);
		}
		candidateMs -= diffMs;
	}

	// Rare spring-forward gap at exactly 00:00 (e.g. America/Havana, America/Sao_Paulo):
	// step forward in 15-minute increments until local wall clock enters the target calendar date.
	const finalWall = getClinicWallClockParts(new Date(candidateMs), ianaTz);
	const targetDayKey = year * 10_000 + month * 100 + day;
	let probeMs = candidateMs;
	const wallDayKey = (w: ClinicWallClockParts) => w.year * 10_000 + w.month * 100 + w.day;
	if (wallDayKey(finalWall) < targetDayKey) {
		for (let step = 0; step < 12; step += 1) {
			probeMs += 15 * 60_000;
			if (wallDayKey(getClinicWallClockParts(new Date(probeMs), ianaTz)) >= targetDayKey) {
				break;
			}
		}
	}
	return new Date(probeMs);
}

/**
 * Returns exact half-open UTC interval `[startUtc, endUtc)` for a clinic calendar day `YYYY-MM-DD`.
 * On DST transition days, `endUtc - startUtc` is accurately 23h or 25h (never hardcoded 24h).
 */
export function getClinicDayBoundsUtc(
	dateYmd: string,
	ianaTz: string,
): ClinicDayBoundsUtc {
	const tz = assertValidIanaTimeZone(ianaTz);
	const { year, month, day } = parseCalendarYmd(dateYmd);
	const nextDayUtc = new Date(Date.UTC(year, month - 1, day + 1));

	const startUtc = zonedLocalMidnightToUtc(year, month, day, tz);
	const endUtc = zonedLocalMidnightToUtc(
		nextDayUtc.getUTCFullYear(),
		nextDayUtc.getUTCMonth() + 1,
		nextDayUtc.getUTCDate(),
		tz,
	);

	return { startUtc, endUtc };
}

/**
 * Returns today's calendar date `YYYY-MM-DD` in `ianaTz` (defaults to `new Date()`).
 */
export function getClinicTodayYmd(
	ianaTz: string,
	now: Date | string | number = new Date(),
): string {
	const parts = getClinicWallClockParts(now, ianaTz);
	return `${pad4(parts.year)}-${pad2(parts.month)}-${pad2(parts.day)}`;
}

/**
 * Formats a UTC instant in the clinic's IANA timezone according to `pattern`.
 */
export function formatInClinicTz(
	instant: Date | string | number,
	ianaTz: string,
	pattern: ClinicDateFormatPattern = "YYYY-MM-DD HH:mm",
): string {
	const p = getClinicWallClockParts(instant, ianaTz);
	const yyyy = pad4(p.year);
	const mm = pad2(p.month);
	const dd = pad2(p.day);
	const hh = pad2(p.hour);
	const mi = pad2(p.minute);
	const ss = pad2(p.second);

	switch (pattern) {
		case "YYYY-MM-DD":
			return `${yyyy}-${mm}-${dd}`;
		case "DD.MM.YYYY":
			return `${dd}.${mm}.${yyyy}`;
		case "HH:mm":
			return `${hh}:${mi}`;
		case "HH:mm:ss":
			return `${hh}:${mi}:${ss}`;
		case "DD.MM.YYYY HH:mm":
			return `${dd}.${mm}.${yyyy} ${hh}:${mi}`;
		case "YYYY-MM-DD HH:mm":
			return `${yyyy}-${mm}-${dd} ${hh}:${mi}`;
		case "ISO_LOCAL":
			return `${yyyy}-${mm}-${dd}T${hh}:${mi}:${ss}`;
	}
}

/**
 * Formats a UTC instant as a clinic-calendar date `YYYY-MM-DD` in `ianaTz`
 * (defaults to the SSOT {@link DEFAULT_CLINIC_TIMEZONE}).
 *
 * SSOT replacement for the legacy UTC slice of `toISOString()` (first 10 chars):
 * that slice reports the previous calendar day for night admissions after
 * 21:00 UTC (e.g. `2026-01-01T22:00:00Z` is `2026-01-02` in Moscow), while
 * this helper returns the clinic's wall-clock calendar day, DST-safe.
 */
export function formatDateIsoInTimeZone(
	instant: Date | string | number,
	ianaTz: string = DEFAULT_CLINIC_TIMEZONE,
): string {
	return formatInClinicTz(instant, ianaTz, "YYYY-MM-DD");
}

/**
 * Checks whether `now` falls inside clinic quiet hours `[startHour, endHour)` in `ianaTz`.
 * Default window: 21:00 .. 09:00 local clinic time (protects patients in Siberia/Far East
 * from receiving SMS/WhatsApp/Telegram notifications at 02:00 AM when Moscow server is daytime).
 */
export function isQuietHoursInClinicTz(
	now: Date | string | number,
	ianaTz: string,
	startHour = 21,
	endHour = 9,
): boolean {
	if (
		!Number.isInteger(startHour) ||
		!Number.isInteger(endHour) ||
		startHour < 0 ||
		startHour > 23 ||
		endHour < 0 ||
		endHour > 23
	) {
		throw new RangeError(
			`Quiet hours must be integers 0..23, received startHour=${String(startHour)}, endHour=${String(endHour)}`,
		);
	}
	if (startHour === endHour) {
		return false;
	}
	const { hour } = getClinicWallClockParts(now, ianaTz);
	if (startHour > endHour) {
		// Overnight quiet window (e.g. 21:00 -> 09:00)
		return hour >= startHour || hour < endHour;
	}
	// Same-day quiet window (e.g. 13:00 -> 15:00)
	return hour >= startHour && hour < endHour;
}

/**
 * Resolves the canonical expiration calendar date `YYYY-MM-DD` in `ianaTz`.
 * Exact UTC midnight (`00:00:00.000Z`, produced by date-only `new Date("YYYY-MM-DD")`)
 * preserves its UTC calendar date; all other timestamps convert to wall-clock date in `ianaTz`.
 */
export function resolveExpirationCalendarYmdInClinicTz(
	expiresAt: Date | string | number,
	ianaTz?: string | null,
): string {
	const tz = resolveClinicTimeZone(ianaTz);
	if (typeof expiresAt === "string") {
		const trimmed = expiresAt.trim();
		if (YMD_RE.test(trimmed)) {
			parseCalendarYmd(trimmed);
			return trimmed;
		}
	}
	const d = toValidDate(expiresAt);
	if (
		d.getUTCHours() === 0 &&
		d.getUTCMinutes() === 0 &&
		d.getUTCSeconds() === 0 &&
		d.getUTCMilliseconds() === 0
	) {
		return `${pad4(d.getUTCFullYear())}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
	}
	return formatDateIsoInTimeZone(d, tz);
}

/**
 * Checks whether an expiration date (`expiresAt`) has passed in the clinic's IANA timezone.
 * An item expiring on `YYYY-MM-DD` stays valid through `YYYY-MM-DD 23:59:59.999` in `ianaTz`
 * and expires strictly at `nextDay 00:00:00.000` in `ianaTz` (`now >= endUtc`).
 */
export function isExpiredInClinicTimeZone(
	expiresAt: Date | string | number,
	ianaTz?: string | null,
	now: Date | string | number = new Date(),
): boolean {
	const tz = resolveClinicTimeZone(ianaTz);
	const expiresYmd = resolveExpirationCalendarYmdInClinicTz(expiresAt, tz);
	const nowDate = toValidDate(now);
	const { endUtc } = getClinicDayBoundsUtc(expiresYmd, tz);
	return nowDate.getTime() >= endUtc.getTime();
}

/**
 * Shifts a calendar date `YYYY-MM-DD` by `monthsToAdd` calendar months with end-of-month clamping
 * (Civil Code Art. 192: `2026-01-31` + 1 -> `2026-02-28`, `2027-09-30` + 5 -> `2028-02-29`).
 * Pure calendar arithmetic — zero host OS or DST timezone drift.
 */
export function addCalendarMonthsYmd(dateYmd: string, monthsToAdd: number): string {
	if (!Number.isInteger(monthsToAdd)) {
		throw new RangeError(
			`monthsToAdd must be an integer, received ${String(monthsToAdd)}.`,
		);
	}
	const { year, month, day } = parseCalendarYmd(dateYmd);
	const totalMonths = year * 12 + (month - 1) + monthsToAdd;
	const targetYear = Math.floor(totalMonths / 12);
	const targetMonth = (((totalMonths % 12) + 12) % 12) + 1;
	const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
	const targetDay = Math.min(day, daysInTargetMonth);
	return `${pad4(targetYear)}-${pad2(targetMonth)}-${pad2(targetDay)}`;
}

/**
 * Adds `monthsToAdd` calendar months to an instant in `ianaTz` using {@link addCalendarMonthsYmd},
 * preserving the clinic wall-clock time-of-day clamped within `[startUtc, endUtc)` of the target day.
 * Optionally overrides the target day of month (clamped to the target month's length).
 */
export function addCalendarMonthsInClinicTz(
	instant: Date | string | number,
	monthsToAdd: number,
	ianaTz: string = DEFAULT_CLINIC_TIMEZONE,
	overrideDayOfMonth?: number | undefined,
): Date {
	const tz = assertValidIanaTimeZone(ianaTz);
	const d = toValidDate(instant);
	const wall = getClinicWallClockParts(d, tz);
	const baseYmd = `${pad4(wall.year)}-${pad2(wall.month)}-${pad2(wall.day)}`;
	let targetYmd = addCalendarMonthsYmd(baseYmd, monthsToAdd);
	if (overrideDayOfMonth !== undefined) {
		if (
			!Number.isInteger(overrideDayOfMonth) ||
			overrideDayOfMonth < 1 ||
			overrideDayOfMonth > 31
		) {
			throw new RangeError(
				`overrideDayOfMonth must be an integer 1..31, received ${String(overrideDayOfMonth)}.`,
			);
		}
		const { year: ty, month: tm } = parseCalendarYmd(targetYmd);
		const daysInTarget = new Date(Date.UTC(ty, tm, 0)).getUTCDate();
		targetYmd = `${pad4(ty)}-${pad2(tm)}-${pad2(Math.min(overrideDayOfMonth, daysInTarget))}`;
	}
	const { startUtc, endUtc } = getClinicDayBoundsUtc(targetYmd, tz);
	const wallOffsetMs =
		((wall.hour * 60 + wall.minute) * 60 + wall.second) * 1000 + d.getMilliseconds();
	return new Date(Math.min(startUtc.getTime() + wallOffsetMs, endUtc.getTime() - 1));
}

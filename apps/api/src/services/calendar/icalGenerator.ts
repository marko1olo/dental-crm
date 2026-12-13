/**
 * icalGenerator.ts — Zero-PHI RFC 5545 iCalendar & CalDAV Event Engine (W52 / H-26).
 *
 * Enforces:
 * - Zero-PHI mode by default (`zeroPhiMode: true`): strictly omits patient names,
 *   initials, phones, card numbers, and clinical diagnoses/ICD-10 codes.
 * - Explicit opt-in `"initials_only"` mode masks PII via `anonymizePatientName` &
 *   `sanitizeClinicalReasonForCalendar`.
 * - Full IANA `clinicTimezone` support with `VTIMEZONE` & `TZID` wall-clock timestamps
 *   (or UTC `Z`), CRLF line endings, 75-octet folding, and `BUSY` transparency.
 * - Bidirectional RFC 5545 VEVENT parser for CalDAV `REPORT` inbound busy blocks.
 */

import {
	anonymizePatientName,
	escapeIcalText,
	foldIcalLine,
	formatIcalDateTime,
	sanitizeClinicalReasonForCalendar,
} from "@dental/shared";
import {
	assertValidIanaTimeZone,
	DEFAULT_CLINIC_TIMEZONE,
	getClinicWallClockParts,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";

export type CalendarPhiDisclosureMode = "zero_phi" | "initials_only";

export interface ZeroPhiCalendarEventInput {
	readonly id: string;
	readonly startsAt: Date | string;
	readonly endsAt: Date | string;
	readonly status: string;
	readonly chairName?: string | null | undefined;
	readonly cabinetName?: string | null | undefined;
	readonly reason?: string | null | undefined;
	readonly patientFullName?: string | null | undefined;
	readonly sequence?: number | undefined;
	readonly updatedAt?: Date | string | null | undefined;
}

export interface ZeroPhiIcsFeedOptions {
	readonly doctorId: string;
	readonly doctorName: string;
	readonly clinicName?: string | undefined;
	readonly clinicTimezone?: string | undefined;
	readonly disclosureMode?: CalendarPhiDisclosureMode | undefined;
	readonly useUtcTimestamps?: boolean | undefined;
	readonly refreshIntervalMinutes?: number | undefined;
	readonly includeAlarms?: boolean | undefined;
	readonly alarmMinutesBefore?: number | undefined;
	readonly events: readonly ZeroPhiCalendarEventInput[];
	readonly now?: Date | undefined;
}

export interface ParsedInboundCaldavEvent {
	readonly uid: string;
	readonly etag?: string | undefined;
	readonly href?: string | undefined;
	readonly startsAtUtc: Date;
	readonly endsAtUtc: Date;
	readonly status: "confirmed" | "tentative" | "cancelled";
	readonly isBusy: boolean;
	readonly isAllDay: boolean;
	readonly lastModifiedUtc?: Date | undefined;
}

const RFC5545_STATUS_MAP: Readonly<Record<string, string>> = {
	planned: "TENTATIVE",
	scheduled: "TENTATIVE",
	confirmed: "CONFIRMED",
	arrived: "CONFIRMED",
	in_treatment: "CONFIRMED",
	completed: "CONFIRMED",
	cancelled: "CANCELLED",
	canceled: "CANCELLED",
	no_show: "CANCELLED",
};

const RU_STATUS_LABELS: Readonly<Record<string, string>> = {
	planned: "Запланирован",
	scheduled: "Запланирован",
	confirmed: "Подтверждён",
	arrived: "Пациент в клинике",
	in_treatment: "Идёт приём",
	completed: "Завершён",
	cancelled: "Отменён",
	canceled: "Отменён",
	no_show: "Неявка",
};

function pad2(n: number): string {
	return String(n).padStart(2, "0");
}

function pad4(n: number): string {
	return String(n).padStart(4, "0");
}

function formatIcalLocalInTz(instant: Date | string, ianaTz: string): string {
	const parts = getClinicWallClockParts(instant, ianaTz);
	return `${pad4(parts.year)}${pad2(parts.month)}${pad2(parts.day)}T${pad2(parts.hour)}${pad2(parts.minute)}${pad2(parts.second)}`;
}

/**
 * Computes RFC 5545 UTC offset string (e.g. "+0300", "+0500", "+1000") for `ianaTz`
 * at a given reference instant without relying on server OS timezone.
 */
export function resolveIcalTzOffsetString(ianaTz: string, at: Date): string {
	const tz = assertValidIanaTimeZone(ianaTz);
	const wall = getClinicWallClockParts(at, tz);
	const wallAsUtcMs = Date.UTC(
		wall.year,
		wall.month - 1,
		wall.day,
		wall.hour,
		wall.minute,
		wall.second,
		0,
	);
	const utcSecMs = Math.floor(at.getTime() / 1000) * 1000;
	const diffMinutes = Math.round((wallAsUtcMs - utcSecMs) / 60_000);
	const sign = diffMinutes >= 0 ? "+" : "-";
	const absMin = Math.abs(diffMinutes);
	const hours = Math.floor(absMin / 60);
	const minutes = absMin % 60;
	return `${sign}${pad2(hours)}${pad2(minutes)}`;
}

function buildVtimezoneBlock(ianaTz: string, refInstant: Date): string[] {
	const offsetStr = resolveIcalTzOffsetString(ianaTz, refInstant);
	return [
		"BEGIN:VTIMEZONE",
		`TZID:${ianaTz}`,
		`X-LIC-LOCATION:${ianaTz}`,
		"BEGIN:STANDARD",
		"DTSTART:19700101T000000",
		`TZOFFSETFROM:${offsetStr}`,
		`TZOFFSETTO:${offsetStr}`,
		`TZNAME:${ianaTz}`,
		"END:STANDARD",
		"END:VTIMEZONE",
	];
}

function buildEventSummaryAndDescription(
	evt: ZeroPhiCalendarEventInput,
	disclosureMode: CalendarPhiDisclosureMode,
	clinicName: string,
): { readonly summary: string; readonly description: string } {
	const roomLabel = (evt.cabinetName ?? evt.chairName ?? "").trim();
	const statusText =
		RU_STATUS_LABELS[evt.status.toLowerCase()] ?? "Занят слот";

	if (disclosureMode === "zero_phi") {
		const summary = roomLabel
			? `Приём (Занято) — ${roomLabel}`
			: "Приём (Занято)";
		const descParts = [
			`Статус: ${statusText}`,
			...(roomLabel ? [`Кабинет/кресло: ${roomLabel}`] : []),
			`Клиника: ${clinicName}`,
			"Режим конфиденциальности: персональные данные скрыты.",
		];
		return {
			summary,
			description: descParts.join("\n"),
		};
	}

	const maskedPatient = anonymizePatientName(evt.patientFullName, null);
	const safeReason = sanitizeClinicalReasonForCalendar(evt.reason);
	const summary = roomLabel
		? `Приём · ${roomLabel} · ${maskedPatient}`
		: `Приём · ${maskedPatient}`;
	const descParts = [
		`Пациент: ${maskedPatient}`,
		`Тип: ${safeReason}`,
		`Статус: ${statusText}`,
		...(roomLabel ? [`Кабинет/кресло: ${roomLabel}`] : []),
		`Клиника: ${clinicName}`,
	];
	return {
		summary,
		description: descParts.join("\n"),
	};
}

/**
 * Builds a single VEVENT VCALENDAR payload suitable for CalDAV `PUT /events/{uid}.ics`.
 */
export function buildCaldavEventIcs(params: {
	readonly event: ZeroPhiCalendarEventInput;
	readonly clinicName?: string | undefined;
	readonly clinicTimezone?: string | undefined;
	readonly disclosureMode?: CalendarPhiDisclosureMode | undefined;
	readonly useUtcTimestamps?: boolean | undefined;
	readonly now?: Date | undefined;
}): string {
	const clinicTz = isValidIanaTimeZone(params.clinicTimezone ?? "")
		? assertValidIanaTimeZone(params.clinicTimezone ?? DEFAULT_CLINIC_TIMEZONE)
		: DEFAULT_CLINIC_TIMEZONE;
	const disclosureMode: CalendarPhiDisclosureMode =
		params.disclosureMode ?? "zero_phi";
	const clinicName = params.clinicName?.trim() || "Клиника DENTE";
	const nowInstant = params.now ?? new Date();
	const nowUtc = formatIcalDateTime(nowInstant);
	const useUtc = params.useUtcTimestamps === true;

	const lines: string[] = [
		"BEGIN:VCALENDAR",
		"VERSION:2.0",
		"PRODID:-//Dente Dental CRM//CalDAV Sync 1.0//RU",
		"CALSCALE:GREGORIAN",
	];

	if (!useUtc) {
		lines.push(...buildVtimezoneBlock(clinicTz, nowInstant));
	}

	const { summary, description } = buildEventSummaryAndDescription(
		params.event,
		disclosureMode,
		clinicName,
	);
	const icalStatus =
		RFC5545_STATUS_MAP[params.event.status.toLowerCase()] ?? "CONFIRMED";
	const seq =
		typeof params.event.sequence === "number" && params.event.sequence >= 0
			? params.event.sequence
			: 0;
	const startFormatted = useUtc
		? `DTSTART:${formatIcalDateTime(params.event.startsAt)}`
		: `DTSTART;TZID=${clinicTz}:${formatIcalLocalInTz(params.event.startsAt, clinicTz)}`;
	const endFormatted = useUtc
		? `DTEND:${formatIcalDateTime(params.event.endsAt)}`
		: `DTEND;TZID=${clinicTz}:${formatIcalLocalInTz(params.event.endsAt, clinicTz)}`;

	lines.push("BEGIN:VEVENT");
	lines.push(`UID:dente-apt-${params.event.id}@dente-crm`);
	lines.push(`DTSTAMP:${nowUtc}`);
	lines.push(startFormatted);
	lines.push(endFormatted);
	lines.push(`SEQUENCE:${seq}`);
	lines.push(`SUMMARY:${escapeIcalText(summary)}`);
	lines.push(`DESCRIPTION:${escapeIcalText(description)}`);
	lines.push(`LOCATION:${escapeIcalText(clinicName)}`);
	lines.push(`STATUS:${icalStatus}`);
	lines.push("TRANSP:OPAQUE");
	lines.push("X-MICROSOFT-CDO-BUSYSTATUS:BUSY");
	lines.push("CLASS:CONFIDENTIAL");
	if (params.event.updatedAt) {
		lines.push(`LAST-MODIFIED:${formatIcalDateTime(params.event.updatedAt)}`);
	}
	lines.push("END:VEVENT");
	lines.push("END:VCALENDAR");

	return `${lines.map((line) => foldIcalLine(line)).join("\r\n")}\r\n`;
}

/**
 * Generates a full doctor calendar subscription feed (`.ics`) in Zero-PHI mode by default.
 */
export function generateZeroPhiDoctorIcsFeed(
	options: ZeroPhiIcsFeedOptions,
): string {
	const clinicTz = isValidIanaTimeZone(options.clinicTimezone ?? "")
		? assertValidIanaTimeZone(options.clinicTimezone ?? DEFAULT_CLINIC_TIMEZONE)
		: DEFAULT_CLINIC_TIMEZONE;
	const disclosureMode: CalendarPhiDisclosureMode =
		options.disclosureMode ?? "zero_phi";
	const clinicName = options.clinicName?.trim() || "Клиника DENTE";
	const nowInstant = options.now ?? new Date();
	const nowUtc = formatIcalDateTime(nowInstant);
	const useUtc = options.useUtcTimestamps === true;
	const refreshMin = Math.max(5, Math.min(1440, options.refreshIntervalMinutes ?? 15));
	const alarmMin = Math.max(0, Math.min(1440, options.alarmMinutesBefore ?? 15));

	const calName =
		disclosureMode === "zero_phi"
			? `Занятость врача — ${options.doctorName}`
			: `Расписание врача — ${options.doctorName}`;

	const lines: string[] = [
		"BEGIN:VCALENDAR",
		"VERSION:2.0",
		"PRODID:-//Dente Dental CRM//Zero-PHI CalDAV Feed//RU",
		"CALSCALE:GREGORIAN",
		"METHOD:PUBLISH",
		`X-WR-CALNAME:${escapeIcalText(calName)}`,
		`X-WR-TIMEZONE:${clinicTz}`,
		`REFRESH-INTERVAL;VALUE=DURATION:PT${refreshMin}M`,
		`X-PUBLISHED-TTL:PT${refreshMin}M`,
	];

	if (!useUtc) {
		lines.push(...buildVtimezoneBlock(clinicTz, nowInstant));
	}

	for (const evt of options.events) {
		const { summary, description } = buildEventSummaryAndDescription(
			evt,
			disclosureMode,
			clinicName,
		);
		const icalStatus =
			RFC5545_STATUS_MAP[evt.status.toLowerCase()] ?? "CONFIRMED";
		const seq =
			typeof evt.sequence === "number" && evt.sequence >= 0 ? evt.sequence : 0;
		const startFormatted = useUtc
			? `DTSTART:${formatIcalDateTime(evt.startsAt)}`
			: `DTSTART;TZID=${clinicTz}:${formatIcalLocalInTz(evt.startsAt, clinicTz)}`;
		const endFormatted = useUtc
			? `DTEND:${formatIcalDateTime(evt.endsAt)}`
			: `DTEND;TZID=${clinicTz}:${formatIcalLocalInTz(evt.endsAt, clinicTz)}`;

		lines.push("BEGIN:VEVENT");
		lines.push(`UID:dente-apt-${evt.id}@dente-crm`);
		lines.push(`DTSTAMP:${nowUtc}`);
		lines.push(startFormatted);
		lines.push(endFormatted);
		lines.push(`SEQUENCE:${seq}`);
		lines.push(`SUMMARY:${escapeIcalText(summary)}`);
		lines.push(`DESCRIPTION:${escapeIcalText(description)}`);
		lines.push(`LOCATION:${escapeIcalText(clinicName)}`);
		lines.push(`STATUS:${icalStatus}`);
		lines.push("TRANSP:OPAQUE");
		lines.push("X-MICROSOFT-CDO-BUSYSTATUS:BUSY");
		lines.push("CLASS:CONFIDENTIAL");
		if (evt.updatedAt) {
			lines.push(`LAST-MODIFIED:${formatIcalDateTime(evt.updatedAt)}`);
		}
		if (options.includeAlarms && alarmMin > 0 && icalStatus !== "CANCELLED") {
			lines.push("BEGIN:VALARM");
			lines.push(`TRIGGER:-PT${alarmMin}M`);
			lines.push("ACTION:DISPLAY");
			lines.push(
				`DESCRIPTION:${escapeIcalText(`Приём через ${alarmMin} мин`)}`,
			);
			lines.push("END:VALARM");
		}
		lines.push("END:VEVENT");
	}

	lines.push("END:VCALENDAR");
	return `${lines.map((line) => foldIcalLine(line)).join("\r\n")}\r\n`;
}

function unfoldIcalLines(rawIcs: string): string[] {
	const rawLines = rawIcs.split(/\r?\n/);
	const unfolded: string[] = [];
	for (const line of rawLines) {
		if ((line.startsWith(" ") || line.startsWith("\t")) && unfolded.length > 0) {
			const lastIdx = unfolded.length - 1;
			unfolded[lastIdx] = `${unfolded[lastIdx] ?? ""}${line.slice(1)}`;
		} else if (line.length > 0) {
			unfolded.push(line);
		}
	}
	return unfolded;
}

function zonedDateTimeToUtc(
	year: number,
	month: number,
	day: number,
	hour: number,
	minute: number,
	second: number,
	ianaTz: string,
): Date {
	const tz = isValidIanaTimeZone(ianaTz)
		? assertValidIanaTimeZone(ianaTz)
		: DEFAULT_CLINIC_TIMEZONE;
	const targetWallAsUtcMs = Date.UTC(year, month - 1, day, hour, minute, second, 0);
	let candidateMs = targetWallAsUtcMs;
	for (let i = 0; i < 4; i += 1) {
		const wall = getClinicWallClockParts(new Date(candidateMs), tz);
		const wallMs = Date.UTC(
			wall.year,
			wall.month - 1,
			wall.day,
			wall.hour,
			wall.minute,
			wall.second,
			0,
		);
		const diff = wallMs - targetWallAsUtcMs;
		if (diff === 0) {
			return new Date(candidateMs);
		}
		candidateMs -= diff;
	}
	return new Date(candidateMs);
}

function parseIcalDateValue(
	rawValue: string,
	paramsSegment: string,
	fallbackTimezone: string,
): { readonly date: Date; readonly isAllDay: boolean } | null {
	const trimmed = rawValue.trim();
	const tzMatch = /TZID=([^;:]+)/i.exec(paramsSegment);
	const tzidRaw = tzMatch?.[1]?.trim().replace(/^"|"$/g, "");
	const effectiveTz =
		tzidRaw && isValidIanaTimeZone(tzidRaw) ? tzidRaw : fallbackTimezone;

	const utcMatch = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/i.exec(trimmed);
	if (utcMatch) {
		const date = new Date(
			Date.UTC(
				Number(utcMatch[1]),
				Number(utcMatch[2]) - 1,
				Number(utcMatch[3]),
				Number(utcMatch[4]),
				Number(utcMatch[5]),
				Number(utcMatch[6]),
			),
		);
		return Number.isNaN(date.getTime()) ? null : { date, isAllDay: false };
	}

	const localMatch = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})$/.exec(trimmed);
	if (localMatch) {
		const date = zonedDateTimeToUtc(
			Number(localMatch[1]),
			Number(localMatch[2]),
			Number(localMatch[3]),
			Number(localMatch[4]),
			Number(localMatch[5]),
			Number(localMatch[6]),
			effectiveTz,
		);
		return Number.isNaN(date.getTime()) ? null : { date, isAllDay: false };
	}

	const dateOnlyMatch = /^(\d{4})(\d{2})(\d{2})$/.exec(trimmed);
	if (dateOnlyMatch) {
		const date = zonedDateTimeToUtc(
			Number(dateOnlyMatch[1]),
			Number(dateOnlyMatch[2]),
			Number(dateOnlyMatch[3]),
			0,
			0,
			0,
			effectiveTz,
		);
		return Number.isNaN(date.getTime()) ? null : { date, isAllDay: true };
	}

	return null;
}

function parseIsoDurationMs(rawDuration: string): number | null {
	const match =
		/^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i.exec(
			rawDuration.trim(),
		);
	if (!match) return null;
	const sign = match[1] === "-" ? -1 : 1;
	const weeks = Number(match[2] ?? 0);
	const days = Number(match[3] ?? 0);
	const hours = Number(match[4] ?? 0);
	const minutes = Number(match[5] ?? 0);
	const seconds = Number(match[6] ?? 0);
	const totalSec =
		weeks * 7 * 86_400 + days * 86_400 + hours * 3600 + minutes * 60 + seconds;
	return totalSec > 0 ? sign * totalSec * 1000 : null;
}

/**
 * Parses an external `.ics` payload into anonymized busy blocks.
 * Deliberately discards external event titles/descriptions/attendees so no third-party
 * personal details pollute clinic tables.
 */
export function parseInboundCaldavIcsEvents(
	rawIcs: string,
	defaultTimezone: string = DEFAULT_CLINIC_TIMEZONE,
	meta: { readonly etag?: string | undefined; readonly href?: string | undefined } = {},
): ParsedInboundCaldavEvent[] {
	const tz = isValidIanaTimeZone(defaultTimezone)
		? defaultTimezone
		: DEFAULT_CLINIC_TIMEZONE;
	const lines = unfoldIcalLines(rawIcs);
	const events: ParsedInboundCaldavEvent[] = [];

	let inEvent = false;
	let uid = "";
	let dtStart: { readonly date: Date; readonly isAllDay: boolean } | null = null;
	let dtEnd: { readonly date: Date; readonly isAllDay: boolean } | null = null;
	let durationMs: number | null = null;
	let status: "confirmed" | "tentative" | "cancelled" = "confirmed";
	let isTransparent = false;
	let lastModifiedUtc: Date | undefined;

	const flushEvent = (): void => {
		if (!uid || !dtStart) return;
		let resolvedEnd = dtEnd?.date ?? null;
		if (!resolvedEnd && durationMs !== null) {
			resolvedEnd = new Date(dtStart.date.getTime() + durationMs);
		}
		if (!resolvedEnd) {
			resolvedEnd = new Date(
				dtStart.date.getTime() + (dtStart.isAllDay ? 86_400_000 : 1_800_000),
			);
		}
		if (resolvedEnd.getTime() <= dtStart.date.getTime()) return;
		events.push({
			uid,
			...(meta.etag ? { etag: meta.etag } : {}),
			...(meta.href ? { href: meta.href } : {}),
			startsAtUtc: dtStart.date,
			endsAtUtc: resolvedEnd,
			status,
			isBusy: status !== "cancelled" && !isTransparent,
			isAllDay: dtStart.isAllDay,
			...(lastModifiedUtc ? { lastModifiedUtc } : {}),
		});
	};

	for (const line of lines) {
		const upper = line.trim().toUpperCase();
		if (upper === "BEGIN:VEVENT") {
			inEvent = true;
			uid = "";
			dtStart = null;
			dtEnd = null;
			durationMs = null;
			status = "confirmed";
			isTransparent = false;
			lastModifiedUtc = undefined;
			continue;
		}
		if (upper === "END:VEVENT") {
			if (inEvent) {
				flushEvent();
			}
			inEvent = false;
			continue;
		}
		if (!inEvent) continue;

		const colonIdx = line.indexOf(":");
		if (colonIdx === -1) continue;
		const left = line.slice(0, colonIdx);
		const value = line.slice(colonIdx + 1);
		const semiIdx = left.indexOf(";");
		const propName = (semiIdx === -1 ? left : left.slice(0, semiIdx))
			.trim()
			.toUpperCase();
		const paramsSegment = semiIdx === -1 ? "" : left.slice(semiIdx + 1);

		switch (propName) {
			case "UID":
				uid = value.trim();
				break;
			case "DTSTART":
				dtStart = parseIcalDateValue(value, paramsSegment, tz);
				break;
			case "DTEND":
				dtEnd = parseIcalDateValue(value, paramsSegment, tz);
				break;
			case "DURATION":
				durationMs = parseIsoDurationMs(value);
				break;
			case "STATUS": {
				const st = value.trim().toUpperCase();
				if (st === "CANCELLED") status = "cancelled";
				else if (st === "TENTATIVE") status = "tentative";
				else status = "confirmed";
				break;
			}
			case "TRANSP":
				isTransparent = value.trim().toUpperCase() === "TRANSPARENT";
				break;
			case "LAST-MODIFIED": {
				const parsed = parseIcalDateValue(value, paramsSegment, tz);
				if (parsed) lastModifiedUtc = parsed.date;
				break;
			}
			default:
				break;
		}
	}

	return events;
}

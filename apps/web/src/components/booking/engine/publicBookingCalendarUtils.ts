import { escapeIcalText, foldIcalLine } from "@dental/shared/schedule";
import { buildIcsEventUid } from "../../../utils/formatters";
import type { CalendarExportPayload } from "../contracts/publicBookingContracts";

export function generateGoogleCalendarUrl(payload: CalendarExportPayload): string {
	const fmtTime = (iso: string) =>
		new Date(iso).toISOString().replace(/-|:|\.\d\d\d/g, "");
	const cleanLocation = (payload.location ?? "").trim();

	const params = new URLSearchParams({
		action: "TEMPLATE",
		text: payload.title,
		details: payload.description,
		...(cleanLocation ? { location: cleanLocation } : {}),
		dates: `${fmtTime(payload.startsAt)}/${fmtTime(payload.endsAt)}`,
	});

	return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

export function generateYandexCalendarUrl(payload: CalendarExportPayload): string {
	const fmtTime = (iso: string) =>
		new Date(iso).toISOString().replace(/-|:|\.\d\d\d/g, "");
	const cleanLocation = (payload.location ?? "").trim();

	const params = new URLSearchParams({
		name: payload.title,
		description: payload.description,
		...(cleanLocation ? { location: cleanLocation } : {}),
		start: fmtTime(payload.startsAt),
		end: fmtTime(payload.endsAt),
	});

	return `https://calendar.yandex.ru/event?${params.toString()}`;
}

export function generateIcsCalendarContent(payload: CalendarExportPayload): string {
	const fmtTime = (iso: string) =>
		new Date(iso).toISOString().replace(/-|:|\.\d\d\d/g, "");
	const cleanLocation = (payload.location ?? "").trim();

	const uid = buildIcsEventUid({
		seed: `${payload.startsAt}|${payload.endsAt}|${payload.title}|${cleanLocation}`,
		stableId: payload.uid,
		domainOrOrigin: payload.domain,
	});

	return [
		"BEGIN:VCALENDAR",
		"VERSION:2.0",
		"PRODID:-//DENTE Dental CRM//Online Booking//RU",
		"CALSCALE:GREGORIAN",
		"METHOD:PUBLISH",
		"BEGIN:VEVENT",
		`UID:${uid}`,
		`DTSTAMP:${fmtTime(new Date().toISOString())}`,
		`DTSTART:${fmtTime(payload.startsAt)}`,
		`DTEND:${fmtTime(payload.endsAt)}`,
		`SUMMARY:${escapeIcalText(payload.title)}`,
		`DESCRIPTION:${escapeIcalText(payload.description)}`,
		...(cleanLocation ? [`LOCATION:${escapeIcalText(cleanLocation)}`] : []),
		"STATUS:CONFIRMED",
		"END:VEVENT",
		"END:VCALENDAR",
	].map((line) => foldIcalLine(line)).join("\r\n");
}

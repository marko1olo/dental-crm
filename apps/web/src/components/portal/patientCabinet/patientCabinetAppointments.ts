/**
 * patientCabinetAppointments.ts
 *
 * Утилиты приемов и клинические кейсы для личного кабинета пациента:
 * - Экспорт приемов в формате iCalendar (.ics, RFC 5545) для Apple/Google/Outlook календарей
 * - Навигация и построение маршрута в Яндекс.Картах
 * - Каталог клинических кейсов «До / После» (виниры, отбеливание, имплантация)
 */

import { escapeIcalText, foldIcalLine } from "@dental/shared/schedule";
import { getClinicDayBoundsUtc, getClinicWallClockParts } from "@dental/shared/time/clinicTime";
import { clientLogger } from "../../../services/logging/clientLogger";
import { buildIcsEventUid, formatIcsDate } from "../../../utils/formatters";
import type { PatientAppointment } from "./patientCabinetEngine.js";
import { getPortalClinicTodayYmd, resolvePortalClinicTimeZone } from "./patientCabinetEngine.js";

function parseStrictBoundedInt(raw: string | undefined, min: number, max: number): number | null {
	if (!raw) return null;
	const trimmed = raw.trim();
	if (!/^\d+$/.test(trimmed)) return null;
	const value = Number.parseInt(trimmed, 10);
	if (!Number.isSafeInteger(value) || value < min || value > max) return null;
	return value;
}

export function resolveAppointmentInstantRange(
	appointment: Pick<PatientAppointment, "dateIso" | "timeRu">,
	clinicTimezone?: string | null,
	durationMinutes = 60,
): { startsAtIso: string; endsAtIso: string; dateYmd: string; timeLabel: string } {
	const clinicTz = resolvePortalClinicTimeZone(clinicTimezone);
	const rawDate = (appointment.dateIso || "").trim();
	const rawTimeInput = (appointment.timeRu || "").trim();

	if (rawDate.includes("T")) {
		const parsedStart = new Date(rawDate);
		if (!Number.isNaN(parsedStart.getTime())) {
			const safeDuration = Number.isFinite(durationMinutes) && durationMinutes > 0 ? durationMinutes : 60;
			const parsedEnd = new Date(parsedStart.getTime() + safeDuration * 60_000);
			const wall = getClinicWallClockParts(parsedStart, clinicTz);
			const dateYmd = `${String(wall.year).padStart(4, "0")}-${String(wall.month).padStart(2, "0")}-${String(wall.day).padStart(2, "0")}`;
			const timeLabel = `${String(wall.hour).padStart(2, "0")}-${String(wall.minute).padStart(2, "0")}`;
			return { startsAtIso: parsedStart.toISOString(), endsAtIso: parsedEnd.toISOString(), dateYmd, timeLabel };
		}
	}

	const fallbackYmd = getPortalClinicTodayYmd(clinicTz);
	const isoDateMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(rawDate);
	let dateYmd = fallbackYmd;
	if (isoDateMatch) {
		const y = parseStrictBoundedInt(isoDateMatch[1], 1970, 2100);
		const m = parseStrictBoundedInt(isoDateMatch[2], 1, 12);
		const d = parseStrictBoundedInt(isoDateMatch[3], 1, 31);
		if (y !== null && m !== null && d !== null) {
			const probe = new Date(Date.UTC(y, m - 1, d));
			if (probe.getUTCFullYear() === y && probe.getUTCMonth() === m - 1 && probe.getUTCDate() === d) {
				dateYmd = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
			}
		}
	}

	let startTimeToken = rawTimeInput;
	let resolvedDuration = Number.isFinite(durationMinutes) && durationMinutes > 0 ? durationMinutes : 60;
	if (rawTimeInput.includes("-")) {
		const [startPart, endPart] = rawTimeInput.split("-");
		startTimeToken = (startPart ?? "").trim();
		if (endPart?.trim()) {
			const [sHStr, sMStr] = startTimeToken.split(":");
			const [eHStr, eMStr] = endPart.trim().split(":");
			const sH = parseStrictBoundedInt(sHStr, 0, 23);
			const sM = parseStrictBoundedInt(sMStr, 0, 59);
			const eH = parseStrictBoundedInt(eHStr, 0, 23);
			const eM = parseStrictBoundedInt(eMStr, 0, 59);
			if (sH !== null && sM !== null && eH !== null && eM !== null) {
				const diff = eH * 60 + eM - (sH * 60 + sM);
				if (diff > 0) resolvedDuration = diff;
			}
		}
	}

	const [hStr, mStr] = startTimeToken.split(":");
	const hour = parseStrictBoundedInt(hStr, 0, 23) ?? 9;
	const minute = parseStrictBoundedInt(mStr, 0, 59) ?? 0;

	const { startUtc } = getClinicDayBoundsUtc(dateYmd, clinicTz);
	const startsAt = new Date(startUtc.getTime() + (hour * 60 + minute) * 60_000);
	const endsAt = new Date(startsAt.getTime() + resolvedDuration * 60_000);
	const timeLabel = `${String(hour).padStart(2, "0")}-${String(minute).padStart(2, "0")}`;

	return {
		startsAtIso: startsAt.toISOString(),
		endsAtIso: endsAt.toISOString(),
		dateYmd,
		timeLabel,
	};
}

// ============================================================================
// MOBILE APPOINTMENT UTILITIES (iCALENDAR .ICS & YANDEX MAPS ROUTING)
// ============================================================================

/**
 * Генерирует файл формата iCalendar (.ics) по стандарту RFC 5545 для добавления записи в Apple/Google/Outlook календарь.
 */
export function generateIcsCalendarFile(
	appointment: PatientAppointment,
	clinicAddress = "",
	clinicPhone = "",
	clinicTimezone?: string | null,
	domainOrOrigin?: string | null,
): { fileName: string; icsContent: string } {
	const { startsAtIso, endsAtIso, dateYmd, timeLabel } = resolveAppointmentInstantRange(
		appointment,
		clinicTimezone,
		60,
	);
	const dtStart = formatIcsDate(startsAtIso);
	const dtEnd = formatIcsDate(endsAtIso);
	const dtStamp = formatIcsDate(new Date());

	const cleanTitle = (appointment.titleRu || "").trim();
	const cleanClinicName = (appointment.clinicName || "").trim();
	const cleanAddress = (appointment.clinicAddressRu || clinicAddress || "").trim();
	const cleanRoom = (appointment.roomNumber || "").trim();
	const cleanDoctorName = (appointment.doctorName || "").trim();
	const cleanDoctorSpec = (appointment.doctorSpecialtyRu || "").trim();

	const summary = cleanTitle ? `Приём у стоматолога: ${cleanTitle}` : "Приём у стоматолога";
	const location = [cleanClinicName, cleanAddress, cleanRoom].filter(Boolean).join(", ");
	const doctorLabel = [cleanDoctorName, cleanDoctorSpec ? `(${cleanDoctorSpec})` : ""]
		.filter(Boolean)
		.join(" ");
	const descParts = [
		cleanTitle ? `Процедура: ${cleanTitle}` : "",
		doctorLabel ? `Врач: ${doctorLabel}` : "",
		cleanRoom ? `Кабинет: ${cleanRoom}` : "",
		location ? `Адрес: ${location}` : "",
		clinicPhone.trim() ? `Телефон: ${clinicPhone.trim()}` : "",
	].filter(Boolean);
	const description = descParts.join("\n");
	const alarmDescription = cleanClinicName
		? `Напоминание о приёме в клинике ${cleanClinicName} через 2 часа`
		: "Напоминание о приёме у стоматолога через 2 часа";

	const uid = buildIcsEventUid({
		seed: `${appointment.id || ""}|${startsAtIso}|${endsAtIso}|${summary}|${location}`,
		stableId: appointment.id || undefined,
		domainOrOrigin,
	});

	const icsContent = [
		"BEGIN:VCALENDAR",
		"VERSION:2.0",
		"PRODID:-//Dental Clinic//Patient Portal//RU",
		"CALSCALE:GREGORIAN",
		"METHOD:PUBLISH",
		"BEGIN:VEVENT",
		`UID:${uid}`,
		`DTSTAMP:${dtStamp}`,
		`DTSTART:${dtStart}`,
		`DTEND:${dtEnd}`,
		`SUMMARY:${escapeIcalText(summary)}`,
		`DESCRIPTION:${escapeIcalText(description)}`,
		...(location ? [`LOCATION:${escapeIcalText(location)}`] : []),
		"STATUS:CONFIRMED",
		"BEGIN:VALARM",
		"TRIGGER:-PT2H",
		"ACTION:DISPLAY",
		`DESCRIPTION:${escapeIcalText(alarmDescription)}`,
		"END:VALARM",
		"END:VEVENT",
		"END:VCALENDAR",
	]
		.map((line) => foldIcalLine(line))
		.join("\r\n");

	const fileName = `appointment-${dateYmd}-${timeLabel}.ics`;
	return { fileName, icsContent };
}

/**
 * Скачивает .ics файл на мобильное устройство или компьютер пациента.
 */
export function downloadIcsCalendarFile(
	appointment: PatientAppointment,
	clinicAddress?: string,
	clinicPhone?: string,
	clinicTimezone?: string | null,
	domainOrOrigin?: string | null,
): void {
	if (typeof window === "undefined" || typeof document === "undefined") return;
	let url: string | null = null;
	let link: HTMLAnchorElement | null = null;
	try {
		const { fileName, icsContent } = generateIcsCalendarFile(
			appointment,
			clinicAddress,
			clinicPhone,
			clinicTimezone,
			domainOrOrigin,
		);
		const blob = new Blob([icsContent], { type: "text/calendar;charset=utf-8" });
		url = URL.createObjectURL(blob);
		link = document.createElement("a");
		link.href = url;
		link.download = fileName;
		document.body.appendChild(link);
		link.click();
	} catch (e) {
		clientLogger.error("Failed to download .ics calendar file:", e);
	} finally {
		link?.remove();
		if (url) {
			URL.revokeObjectURL(url);
		}
	}
}

/**
 * Формирует ссылку для построения маршрута к клинике.
 * Для не-RU клиник без явного mapsUrlBase возвращает null (без навязывания Яндекс.Карт).
 */
export function getYandexMapsRouteUrl(
	clinicAddress: string,
	options?: {
		readonly countryCode?: string | null | undefined;
		readonly mapsUrlBase?: string | null | undefined;
	},
): string | null {
	const cleanAddress = clinicAddress.trim();
	if (!cleanAddress) return null;
	const cleanBase = options?.mapsUrlBase?.trim() || "";
	if (cleanBase) {
		if (!URL.canParse(cleanBase)) return null;
		const parsed = new URL(cleanBase);
		if (parsed.protocol === "https:" || parsed.protocol === "http:") {
			return `${cleanBase}${encodeURIComponent(cleanAddress)}`;
		}
		return null;
	}
	if (options?.countryCode?.trim().toUpperCase() === "RU") {
		return `https://yandex.ru/maps/?rtext=~${encodeURIComponent(cleanAddress)}&rtt=auto`;
	}
	return null;
}

// ============================================================================
// BEFORE / AFTER CLINICAL PHOTO CASES & COMPARISON GALLERY
// ============================================================================

export interface PatientBeforeAfterCase {
	readonly id: string;
	readonly categoryRu: "Виниры и эстетика" | "Отбеливание зубов" | "Имплантация и коронки" | "Ортодонтия (элайнеры)";
	readonly titleRu: string;
	readonly descriptionRu: string;
	readonly toothFdi?: string | undefined;
	readonly doctorName: string;
	readonly durationRu: string;
	readonly beforeImageUrl: string;
	readonly afterImageUrl: string;
	readonly beforeLabelRu: string;
	readonly afterLabelRu: string;
	readonly clinicalDetailsRu: string;
}

export const PATIENT_PORTAL_BEFORE_AFTER_CASES: readonly PatientBeforeAfterCase[] = [];

/**
 * patientCabinetAppointments.ts
 *
 * Утилиты приемов и клинические кейсы для личного кабинета пациента:
 * - Экспорт приемов в формате iCalendar (.ics, RFC 5545) для Apple/Google/Outlook календарей
 * - Навигация и построение маршрута в Яндекс.Картах
 * - Каталог клинических кейсов «До / После» (виниры, отбеливание, имплантация)
 */

import { getClinicWallClockParts } from "@dental/shared/time/clinicTime";
import { clientLogger } from "../../../services/logging/clientLogger";
import type { PatientAppointment } from "./patientCabinetEngine.js";
import { getPortalClinicTodayYmd, resolvePortalClinicTimeZone } from "./patientCabinetEngine.js";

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
): { fileName: string; icsContent: string } {
	const clinicTz = resolvePortalClinicTimeZone();
	const fallbackTodayParts = getClinicWallClockParts(new Date(), clinicTz);
	const todayIso = getPortalClinicTodayYmd(clinicTz);
	const dateParts = (appointment.dateIso || todayIso).split("-");
	const timeParts = (appointment.timeRu || "14:30").split(":");
	const year = parseInt(dateParts[0] || String(fallbackTodayParts.year), 10);
	const month = parseInt(dateParts[1] || String(fallbackTodayParts.month).padStart(2, "0"), 10);
	const day = parseInt(dateParts[2] || String(fallbackTodayParts.day).padStart(2, "0"), 10);
	const hour = parseInt(timeParts[0] || "14", 10);
	const minute = parseInt(timeParts[1] || "30", 10);

	const pad = (n: number) => n.toString().padStart(2, "0");
	const dtStart = `${year}${pad(month)}${pad(day)}T${pad(hour)}${pad(minute)}00`;

	const endHour = hour + Math.floor((minute + 60) / 60);
	const endMinute = (minute + 60) % 60;
	const dtEnd = `${year}${pad(month)}${pad(day)}T${pad(endHour)}${pad(endMinute)}00`;
	const dtStamp = new Date().toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";
	const uid = `dente-appt-${appointment.id}-${year}${pad(month)}${pad(day)}@dente.ru`;

	const summary = `Прием в клинике: ${appointment.titleRu}`;
	const location = appointment.clinicAddressRu || clinicAddress || appointment.clinicName || "";
	const doctorLabel = [
		appointment.doctorName.trim(),
		appointment.doctorSpecialtyRu.trim() ? `(${appointment.doctorSpecialtyRu.trim()})` : "",
	]
		.filter(Boolean)
		.join(" ");
	const descParts = [
		doctorLabel ? `Врач: ${doctorLabel}` : "",
		appointment.roomNumber ? `Кабинет: ${appointment.roomNumber}` : "",
		location ? `Адрес: ${location}` : "",
		clinicPhone ? `Телефон: ${clinicPhone}` : "",
	].filter(Boolean);
	const description = descParts.join("\\n");

	const icsContent = [
		"BEGIN:VCALENDAR",
		"VERSION:2.0",
		"PRODID:-//DENTE Dental CRM//Patient Portal//RU",
		"CALSCALE:GREGORIAN",
		"METHOD:PUBLISH",
		"BEGIN:VEVENT",
		`UID:${uid}`,
		`DTSTAMP:${dtStamp}`,
		`DTSTART:${dtStart}`,
		`DTEND:${dtEnd}`,
		`SUMMARY:${summary}`,
		`DESCRIPTION:${description}`,
		`LOCATION:${location}`,
		"STATUS:CONFIRMED",
		"BEGIN:VALARM",
		"TRIGGER:-PT2H",
		"ACTION:DISPLAY",
		"DESCRIPTION:Напоминание о приеме в клинике DENTE через 2 часа",
		"END:VALARM",
		"END:VEVENT",
		"END:VCALENDAR",
	].join("\r\n");

	const fileName = `DENTE_Priyom_${appointment.dateIso}_${appointment.timeRu.replace(":", "-")}.ics`;
	return { fileName, icsContent };
}

/**
 * Скачивает .ics файл на мобильное устройство или компьютер пациента.
 */
export function downloadIcsCalendarFile(
	appointment: PatientAppointment,
	clinicAddress?: string,
): void {
	if (typeof window === "undefined" || typeof document === "undefined") return;
	try {
		const { fileName, icsContent } = generateIcsCalendarFile(appointment, clinicAddress);
		const blob = new Blob([icsContent], { type: "text/calendar;charset=utf-8" });
		const url = URL.createObjectURL(blob);
		const link = document.createElement("a");
		link.href = url;
		link.download = fileName;
		document.body.appendChild(link);
		link.click();
		document.body.removeChild(link);
		setTimeout(() => URL.revokeObjectURL(url), 5000);
	} catch (e) {
		clientLogger.error("Failed to download .ics calendar file:", e);
	}
}

/**
 * Формирует прямую ссылку для построения маршрута в приложении Яндекс.Карты / веб-навигаторе.
 */
export function getYandexMapsRouteUrl(clinicAddress: string): string {
	return `https://yandex.ru/maps/?rtext=~${encodeURIComponent(clinicAddress)}&rtt=auto`;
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

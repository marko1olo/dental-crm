import { formatDateKeyInTimeZone, type Chair, type Dashboard, type Patient, type StaffMember } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, getClinicDayBoundsUtc } from "@dental/shared/time/clinicTime";
import { resolveClinicLocaleCode } from "../appointmentReminderLocales";
import { checkQuietHoursPolicy } from "../generateAppointmentWhatsAppMessage";
import { getTomorrowDateIso } from "./dateHelpers";
import { buildTomorrowReminderItem } from "./itemBuilder";
import type { CompileRemindersOptions, TomorrowReminderItem, TomorrowRemindersSummary } from "./types";
import { readOptionalStringProp } from "../../../utils/typeGuards";

export function compileTomorrowReminders(
	dashboard: Dashboard,
	targetDateIso?: string,
	options?: CompileRemindersOptions,
): TomorrowRemindersSummary {
	const now = options?.now || new Date();
	const timezone =
		options?.timezone ||
		dashboard?.clinicSettings?.profile?.timezone ||
		DEFAULT_CLINIC_TIMEZONE;
	const dateIso = targetDateIso || getTomorrowDateIso(now, timezone);
	const baseUrl = options?.baseUrl || (typeof window !== "undefined" ? window.location.origin : "");

	const quietHoursStatus = checkQuietHoursPolicy(now, timezone);
	const clinicProfile = dashboard?.clinicSettings?.profile;
	const clinicInfo = {
		clinicName:
			readOptionalStringProp(clinicProfile, "name") ||
			clinicProfile?.clinicName?.trim() ||
			"",
		clinicAddress: clinicProfile?.address?.trim() || "",
		clinicPhone: clinicProfile?.phone?.trim() || "",
	};

	const allAppointments = dashboard?.appointments || [];
	const patientsMap = new Map<string, Patient>();
	for (const p of dashboard?.patients || []) {
		if (p.id) patientsMap.set(p.id, p);
	}
	const staffMap = new Map<string, StaffMember>();
	for (const s of dashboard?.clinicSettings?.staff || []) {
		if (s.id) staffMap.set(s.id, s);
	}
	const chairsMap = new Map<string, Chair>();
	for (const c of dashboard?.clinicSettings?.chairs || []) {
		if (c.id) chairsMap.set(c.id, c);
	}

	const tomorrowAppointments = allAppointments.filter((a) => {
		if (a.status === "cancelled" || a.status === "no_show") return false;
		if (!a.startsAt) return false;
		const parsedDate = new Date(a.startsAt);
		if (Number.isNaN(parsedDate.getTime())) return false;
		return formatDateKeyInTimeZone(parsedDate, timezone) === dateIso;
	});
	tomorrowAppointments.sort((a, b) => (a.startsAt || "").localeCompare(b.startsAt || ""));

	let telegramAvailableCount = 0;
	let whatsAppAvailableCount = 0;
	let smsAvailableCount = 0;

	const reminders: TomorrowReminderItem[] = tomorrowAppointments.map((appt) => {
		const { item, availableChannels } = buildTomorrowReminderItem(
			appt,
			patientsMap,
			staffMap,
			chairsMap,
			dateIso,
			baseUrl,
			clinicInfo,
			quietHoursStatus,
			{ ...options, timezone },
		);
		if (availableChannels.includes("telegram")) telegramAvailableCount++;
		if (availableChannels.includes("whatsapp")) whatsAppAvailableCount++;
		if (availableChannels.includes("sms")) smsAvailableCount++;
		return item;
	});

	const validPhoneCount = reminders.filter((r) => Boolean(r.patientPhone)).length;
	const missingPhoneCount = reminders.length - validPhoneCount;
	const targetDateObj = /^\d{4}-\d{2}-\d{2}$/.test(dateIso)
		? getClinicDayBoundsUtc(dateIso, timezone).startUtc
		: new Date(dateIso);
	const uniqueReminderLocales = Array.from(
		new Set(reminders.map((r) => r.preferredLocale).filter((loc): loc is NonNullable<typeof loc> => Boolean(loc))),
	);
	const targetDateLocale =
		uniqueReminderLocales.length === 1
			? (uniqueReminderLocales[0] ?? resolveClinicLocaleCode(readOptionalStringProp(clinicProfile, "locale")))
			: resolveClinicLocaleCode(readOptionalStringProp(clinicProfile, "locale"));
	const targetDateFormatted = Number.isNaN(targetDateObj.getTime())
		? dateIso
		: targetDateObj.toLocaleDateString(targetDateLocale, {
				weekday: "long",
				day: "numeric",
				month: "long",
				timeZone: timezone,
			});

	return {
		targetDateIso: dateIso,
		targetDateFormatted,
		targetDateLabel: targetDateFormatted,
		dispatchableCount: validPhoneCount,
		totalAppointmentsCount: reminders.length,
		validPhoneCount,
		missingPhoneCount,
		telegramAvailableCount,
		whatsAppAvailableCount,
		smsAvailableCount,
		isQuietHoursActive: quietHoursStatus.isQuietHours,
		quietHoursAlertText: quietHoursStatus.warningRu ?? null,
		reminders,
	};
}

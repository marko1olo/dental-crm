import { DEFAULT_CLINIC_TIMEZONE, getClinicWallClockParts, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import { isPlainRecord } from "../../lib/apiResponseHandler";
import {
	getCachedActiveStaffUser,
	getCachedClinicProfile,
} from "../../services/offline/offlineStorage";
import type { StaffUser } from "./staffPinPad/staffPinPadTypes";
import { DEMO_SHOWCASE_ORG_ID } from "../../lib/demoMode";

export type IdentityType = "email" | "phone" | "clinic_id";

/**
 * Интеллектуальное автоопределение формата идентификатора на лету:
 * - Если есть '@' -> Email
 * - Если начинается с '+' или состоит только из цифр/дефисов/скобок -> Телефон
 * - Иначе -> ID клиники, алиас организации или кодовый логин
 */
export function detectIdentityType(rawInput: string): IdentityType {
	const trimmed = rawInput.trim();
	if (!trimmed) return "email";

	if (trimmed.includes("@")) {
		return "email";
	}

	const digitsOnly = trimmed.replace(/[\s\-\(\)\+]/g, "");
	// Если после очистки знаков пунктуации остались только цифры (длиной от 6 до 15 знаков),
	// и в исходной строке нет букв
	if (
		/^\d{6,15}$/.test(digitsOnly) &&
		!/[a-zA-Zа-яА-ЯёЁ]/.test(trimmed)
	) {
		return "phone";
	}

	return "clinic_id";
}

/**
 * Живое динамическое приветствие по времени суток для клиники и доктора
 */
export function getLiveTimeOfDayGreeting(clinicTimezone?: string): {
	greeting: string;
	timeSlot: "morning" | "day" | "evening" | "night";
} {
	const tzCandidate = clinicTimezone?.trim();
	const tz = tzCandidate && isValidIanaTimeZone(tzCandidate) ? tzCandidate : DEFAULT_CLINIC_TIMEZONE;
	const { hour } = getClinicWallClockParts(new Date(), tz);

	if (hour >= 5 && hour < 12) {
		return { greeting: "Доброе утро, доктор", timeSlot: "morning" };
	}
	if (hour >= 12 && hour < 18) {
		return { greeting: "Добрый день, доктор", timeSlot: "day" };
	}
	if (hour >= 18 && hour < 23) {
		return { greeting: "Добрый вечер, доктор", timeSlot: "evening" };
	}
	return { greeting: "Доброй ночи, доктор", timeSlot: "night" };
}

export interface QuickResumeData {
	hasResume: boolean;
	fullName: string;
	roleLabel: string;
	rawUser?: StaffUser | null;
	clinicName?: string | undefined;
}

/**
 * Извлекает данные предыдущей сессии для фичи Quick Resume (Быстрый возврат в 1 клик)
 */
export function getQuickResumeData(): QuickResumeData {
	const rawCachedUser = getCachedActiveStaffUser();
	const cachedUser = isPlainRecord(rawCachedUser) ? rawCachedUser : null;

	const rawClinic = getCachedClinicProfile();
	const cachedClinic = isPlainRecord(rawClinic) ? rawClinic : null;
	const cachedClinicName =
		typeof cachedClinic?.name === "string"
			? cachedClinic.name
			: typeof cachedClinic?.clinicName === "string"
				? cachedClinic.clinicName
				: undefined;

	const rawFullName = typeof cachedUser?.fullName === "string" ? cachedUser.fullName : "";
	const rawName = typeof cachedUser?.name === "string" ? cachedUser.name : "";
	const rawId = typeof cachedUser?.id === "string" ? cachedUser.id : "";
	const rawRole = typeof cachedUser?.role === "string" ? cachedUser.role : "";
	const rawOrgId = typeof cachedUser?.organizationId === "string" ? cachedUser.organizationId : "";
	const rawEmail = typeof cachedUser?.email === "string" ? cachedUser.email : undefined;

	if (cachedUser && (rawFullName || rawName || rawId)) {
		const name = rawFullName || rawName || "Доктор";
		let roleLabel = "Врач клиники";
		if (rawRole === "owner") roleLabel = "Главный врач / Владелец";
		else if (rawRole === "admin") roleLabel = "Администратор";
		else if (rawRole === "doctor") roleLabel = "Врач-стоматолог";

		const normalizedUser: StaffUser = {
			id: rawId || "demo-doctor-chief",
			fullName: name,
			role: rawRole || "doctor",
			organizationId: rawOrgId || DEMO_SHOWCASE_ORG_ID,
			email: rawEmail,
		};

		return {
			hasResume: true,
			fullName: name,
			roleLabel,
			rawUser: normalizedUser,
			clinicName: cachedClinicName,
		};
	}

	return {
		hasResume: false,
		fullName: "",
		roleLabel: "",
		rawUser: null,
	};
}

/**
 * braveryDiplomaGenerator.ts
 *
 * Единый канонический генератор дипломов за храбрость для юных пациентов (МАНДАТ 8c, 8e, 8n, 8y).
 *
 * КЛИНИЧЕСКИЙ ИНВАРИАНТ:
 * 1. Боевой режим (Production):
 *    - Реквизиты клиники, ФИО врача и данные ребенка извлекаются из активной сессии
 *      (getCachedActiveStaffUser, getCachedClinicDashboard, getCachedClinicProfile)
 *      и базы данных.
 *    - Запрещены захардкоженные демо-врачи («Д-р Соколов А. В.») и демо-клиники («Клиника DENTE»).
 *    - Номер диплома генерируется уникальным (с годом и случайным суффиксом: ДИПЛОМ-ГЕРОЙ-YYYY-...).
 * 2. Демонстрационный режим (Showcase):
 *    - Разрешена подстановка эталонных демонстрационных данных только при отсутствии живой сессии.
 */

import {
	DEFAULT_CLINIC_TIMEZONE,
	getClinicTodayYmd,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import {
	getCachedActiveStaffUser,
	getCachedClinicDashboard,
	getCachedClinicProfile,
} from "../../services/offline/offlineStorage.js";
import { clientLogger } from "../../services/logging/clientLogger.js";
import { isDemoShowcaseMode } from "../demoModeEngine.js";

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readStringField(record: unknown, key: string): string | undefined {
	if (!isPlainRecord(record)) return undefined;
	const value = record[key];
	return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

export interface BraveryDiplomaData {
	diplomaNumber: string;
	patientName: string;
	patientAgeYears?: number | undefined;
	awardedDateIso: string;
	issueDateRu: string;
	awardReasonRu: string;
	doctorName: string;
	clinicName: string;
	isLiveSession?: boolean | undefined;
}

export interface ResolveBraveryDiplomaOptions {
	patientName?: string | undefined;
	patientAgeYears?: number | undefined;
	doctorName?: string | undefined;
	clinicName?: string | undefined;
	diplomaNumber?: string | undefined;
	awardReasonRu?: string | undefined;
	awardedDateIso?: string | undefined;
	isDemoOverride?: boolean | undefined;
	clinicTimezone?: string | undefined;
	referenceDate?: Date | string | number | undefined;
}

const DEMO_DOCTOR_NAME = "Д-р Соколов А. В.";
const DEMO_CLINIC_NAME = "Детское отделение DENTE";
const DEMO_DIPLOMA_NUMBER = "Диплом-2026-01";
const DEFAULT_AWARD_REASON =
	"За выдающееся мужество, безупречное спокойствие в кресле стоматолога и образцовую улыбку!";

function getStorage(): Storage | null {
	try {
		if (typeof window !== "undefined" && window.localStorage) {
			return window.localStorage;
		}
		if (typeof globalThis !== "undefined" && globalThis.localStorage) {
			return globalThis.localStorage;
		}
	} catch (err) {
		clientLogger.warn("[braveryDiplomaGenerator] localStorage unavailable", {
			error: String(err),
		});
	}
	return null;
}

/**
 * Очищает переданную строку и проверяет, не является ли она шаблонной заглушкой.
 */
function isGenericPlaceholder(value: string | undefined | null, isDemo = false): boolean {
	if (!value) return true;
	const trimmed = value.trim();
	if (!trimmed) return true;
	if (
		trimmed === "Врач-стоматолог детский" ||
		trimmed === "Врач-стоматолог" ||
		trimmed === "Лечащий врач" ||
		trimmed === "Стоматологическая клиника"
	) {
		return true;
	}
	if (!isDemo) {
		if (
			trimmed === "Д-р Соколов А. В." ||
			trimmed.includes("Соколов") ||
			trimmed.toLowerCase() === "стоматологическая клиника dente" ||
			trimmed === "Детское отделение DENTE"
		) {
			return true;
		}
	}
	return false;
}

/**
 * Резолвит реальные реквизиты врача, клиники и пациента для диплома за храбрость.
 */
export function resolveBraveryDiplomaRequisites(
	options: ResolveBraveryDiplomaOptions = {},
): BraveryDiplomaData {
	const isDemo =
		typeof options.isDemoOverride === "boolean"
			? options.isDemoOverride
			: isDemoShowcaseMode();

	// 1. Извлечение активного врача из сессии
	let resolvedDoctorName = options.doctorName?.trim() || "";
	let isDoctorFromLiveSession = false;

	if (!resolvedDoctorName || isGenericPlaceholder(resolvedDoctorName, isDemo)) {
		try {
			let cachedStaff: unknown = getCachedActiveStaffUser();

			if (!isPlainRecord(cachedStaff)) {
				const storage = getStorage();
				if (storage) {
					const raw =
						storage.getItem("dente_cached_active_staff_user") ||
						storage.getItem("dente_active_staff_user");
					if (raw) {
						cachedStaff = JSON.parse(raw);
					}
				}
			}

			const rawDoctorName =
				readStringField(cachedStaff, "fullName") ||
				readStringField(cachedStaff, "name");
			if (rawDoctorName) {
				resolvedDoctorName = rawDoctorName;
				isDoctorFromLiveSession = true;
			}
		} catch (err) {
			clientLogger.warn("[braveryDiplomaGenerator] Failed to read cached staff user", {
				error: String(err),
			});
		}
	}

	if (!resolvedDoctorName || isGenericPlaceholder(resolvedDoctorName, isDemo)) {
		if (isDemo) {
			resolvedDoctorName = DEMO_DOCTOR_NAME;
		} else {
			resolvedDoctorName = "Врач-стоматолог детский";
		}
	}

	// 2. Извлечение реальной клиники из сессии / БД
	let resolvedClinicName = options.clinicName?.trim() || "";
	let isClinicFromLiveSession = false;

	if (!resolvedClinicName || isGenericPlaceholder(resolvedClinicName, isDemo)) {
		try {
			const cachedDashboard = getCachedClinicDashboard();
			let cachedProfile: unknown = getCachedClinicProfile();

			if (!isPlainRecord(cachedProfile)) {
				const storage = getStorage();
				if (storage) {
					const raw =
						storage.getItem("dente_cached_clinic_profile") ||
						storage.getItem("dente_clinic_profile") ||
						storage.getItem("dente_clinic_dashboard_cache");
					if (raw) {
						cachedProfile = JSON.parse(raw);
					}
				}
			}

			const profileRecord = cachedDashboard?.clinicSettings?.profile;
			const dashboardObject: unknown = cachedDashboard;
			const orgRecord = isPlainRecord(dashboardObject) ? dashboardObject.organization : undefined;

			const liveClinicName =
				readStringField(profileRecord, "clinicName") ||
				readStringField(profileRecord, "name") ||
				readStringField(orgRecord, "name") ||
				readStringField(cachedProfile, "clinicName") ||
				readStringField(cachedProfile, "name");

			if (liveClinicName) {
				resolvedClinicName = liveClinicName;
				isClinicFromLiveSession = true;
			}
		} catch (err) {
			clientLogger.warn("[braveryDiplomaGenerator] Failed to read cached clinic profile", {
				error: String(err),
			});
		}
	}

	if (!resolvedClinicName || isGenericPlaceholder(resolvedClinicName, isDemo)) {
		if (isDemo) {
			resolvedClinicName = DEMO_CLINIC_NAME;
		} else {
			resolvedClinicName = "Стоматологическая клиника";
		}
	}

	// 3. Имя пациента
	const resolvedPatientName = options.patientName?.trim() || "Юный пациент";

	// 4. Номер диплома
	const candidateTz = options.clinicTimezone?.trim();
	const resolvedTz =
		candidateTz && isValidIanaTimeZone(candidateTz)
			? candidateTz
			: DEFAULT_CLINIC_TIMEZONE;
	const todayIso = getClinicTodayYmd(resolvedTz, options.referenceDate);

	let resolvedDiplomaNumber = options.diplomaNumber?.trim() || "";
	if (!resolvedDiplomaNumber) {
		if (isDemo) {
			resolvedDiplomaNumber = DEMO_DIPLOMA_NUMBER;
		} else {
			const currentYear = Number.parseInt(todayIso.slice(0, 4), 10);
			const entropyBuf = new Uint32Array(1);
			globalThis.crypto.getRandomValues(entropyBuf);
			const entropy = 1000 + ((entropyBuf[0] ?? 0) % 9000);
			resolvedDiplomaNumber = `Диплом-${currentYear}-${entropy}`;
		}
	}

	// 5. Дата
	const resolvedDateIso = options.awardedDateIso || todayIso;
	const parts = resolvedDateIso.split("-");
	const issueDateRu =
		parts.length === 3 ? `${parts[2]}.${parts[1]}.${parts[0]}` : resolvedDateIso;

	// 6. Формулировка
	const resolvedReason = options.awardReasonRu || DEFAULT_AWARD_REASON;

	return {
		diplomaNumber: resolvedDiplomaNumber,
		patientName: resolvedPatientName,
		patientAgeYears: options.patientAgeYears,
		awardedDateIso: resolvedDateIso,
		issueDateRu,
		awardReasonRu: resolvedReason,
		doctorName: resolvedDoctorName,
		clinicName: resolvedClinicName,
		isLiveSession: isDoctorFromLiveSession || isClinicFromLiveSession,
	};
}

/**
 * Каноническая функция генерации диплома за храбрость.
 */
export function generateBraveryDiploma(
	options: ResolveBraveryDiplomaOptions = {},
): BraveryDiplomaData {
	return resolveBraveryDiplomaRequisites(options);
}

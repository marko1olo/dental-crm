/**
 * Заголовки авторизации запроса (`staffToken || clinicToken`).
 *
 * ЗАЧЕМ ОТДЕЛЬНЫЙ ФАЙЛ. Предотвращает циклические импорты через `AppHelpers.tsx` (~6158 строк).
 *
 * Токены читаются через `safeLocalStorage` (`readDenteClinicToken` /
 * `readDenteStaffToken`) — try/catch внутри, без throw в private mode.
 */

import {
	readDenteClinicToken,
	readDenteStaffToken,
	safeLocalStorageGetItem,
} from "./safeLocalStorage";

/** Имя заголовка админского секрета (используется в очистке/тестах). */
export const denteAdminSecretHeaderName = "x-dente-admin-secret";

/**
 * Проверка активного демо-режима без импорта `demoModeEngine` (чтобы не замыкать цикл с `AppHelpers`).
 */
export function isDemoRuntimeContext(): boolean {
	if (safeLocalStorageGetItem("dente_demo_showcase") === "true") {
		return true;
	}
	if (typeof window !== "undefined" && typeof window.location === "object" && window.location !== null) {
		const search = window.location.search || "";
		const hash = window.location.hash || "";
		if (
			search.includes("demo=false") ||
			hash.includes("demo=false") ||
			search.includes("showcase=false")
		) {
			return false;
		}
		if (
			search.includes("demo=true") ||
			search.includes("demo=1") ||
			search.includes("showcase=true") ||
			hash.includes("demo=true") ||
			hash === "#demo"
		) {
			return true;
		}
	}
	return false;
}

export function getDenteAuthHeaders(
	extra: Record<string, string> = {},
): Record<string, string> {
	const headers: Record<string, string> = { ...extra };
	const rawClinicToken = readDenteClinicToken();
	const rawStaffToken = readDenteStaffToken();
	const inDemoContext = isDemoRuntimeContext();
	const useDemoFallback =
		inDemoContext ||
		Boolean(rawClinicToken?.startsWith("demo-")) ||
		Boolean(rawStaffToken?.startsWith("demo-"));
	const clinicToken = inDemoContext
		? (rawClinicToken?.startsWith("demo-") ? rawClinicToken : "demo-showcase-token-owner")
		: (rawClinicToken || (useDemoFallback ? "demo-showcase-token-owner" : null));
	const staffToken = inDemoContext
		? (rawStaffToken?.startsWith("demo-") ? rawStaffToken : "demo-showcase-staff-token-owner")
		: (rawStaffToken || (useDemoFallback ? "demo-showcase-staff-token-owner" : null));
	if (clinicToken) {
		headers["x-dente-clinic-token"] = clinicToken;
	}
	if (staffToken) {
		headers["x-dente-staff-token"] = staffToken;
	}
	const token = staffToken || clinicToken;
	if (token && !headers.Authorization) {
		headers.Authorization = `Bearer ${token}`;
	}
	return headers;
}

/** Проверка активной сессии сотрудника/клиники или демо-режима */
export function hasAuthenticatedSession(): boolean {
	return Boolean(
		readDenteStaffToken() || readDenteClinicToken() || isDemoRuntimeContext(),
	);
}

/** Проверка наличия реального токена сотрудника или клиники (`staffToken || clinicToken`) без демо-подстановки */
export function hasClinicalAuthToken(): boolean {
	return Boolean(readDenteStaffToken() || readDenteClinicToken());
}

/** Совместимость для клинических мутаций (студия визиографа, ЭМК, диагностика) */
export const denteClinicalMutationHeaders = getDenteAuthHeaders;

/** Совместимость для клинических запросов чтения */
export const denteClinicalReadHeaders = getDenteAuthHeaders;


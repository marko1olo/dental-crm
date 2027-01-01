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
} from "./safeLocalStorage";
import { isPlainRecord } from "../utils/typeGuards";
import { isDemoShowcaseMode } from "../utils/demoModeModules/predicates";

export type DenteRequestHeaderDebugLogger = (
	message: string,
	error: unknown,
	context: { readonly module: "Auth" },
) => void;

let requestHeaderDebugLogger: DenteRequestHeaderDebugLogger | undefined;

/**
 * Optional DI hook so upper layers (e.g. `clientLogger`) observe malformed token payloads
 * without introducing a circular import from `lib/denteRequestHeaders.ts` into `services/logging/`.
 */
export function setDenteRequestHeaderDebugLogger(
	handler: DenteRequestHeaderDebugLogger | undefined,
): void {
	requestHeaderDebugLogger = handler;
}

export interface StaffTokenClaims {
	readonly role: string | null;
	readonly userId: string | null;
	readonly clinicalRole: string | null;
	readonly canSignMedicalRecords: boolean;
	readonly isMedicalWorker: boolean | undefined;
	readonly specialtiesCount: number;
}

const BASE64URL_SEGMENT_RE = /^[A-Za-z0-9_-]+$/;

function parseBase64UrlTokenPayload(token: string): Record<string, unknown> | null {
	const parts = token.trim().split(".");
	if (parts.length < 2) return null;
	const rawSegment = parts.length === 3 ? parts[1] : parts[0];
	if (!rawSegment || !BASE64URL_SEGMENT_RE.test(rawSegment)) return null;
	try {
		const normalized = rawSegment.replace(/-/g, "+").replace(/_/g, "/");
		const padded = normalized.padEnd(
			normalized.length + ((4 - (normalized.length % 4)) % 4),
			"=",
		);
		const decoded =
			typeof atob === "function"
				? atob(padded)
				: Buffer.from(padded, "base64").toString("utf8");
		const parsed: unknown = JSON.parse(decoded);
		return isPlainRecord(parsed) ? parsed : null;
	} catch (err: unknown) {
		if (requestHeaderDebugLogger) {
			requestHeaderDebugLogger(
				"[denteRequestHeaders] Не удалось декодировать payload токена сотрудника",
				err,
				{ module: "Auth" },
			);
		}
		return null;
	}
}

/**
 * Извлекает серверную роль и userId из подписанного staffToken (2-сегментный HMAC или 3-сегментный JWT).
 * Не доверяет клиентскому переключателю selectedWorkspaceRole — используется для гейтинга RBAC-запросов.
 */
export function extractStaffTokenClaims(
	token: string | null | undefined,
): StaffTokenClaims {
	const empty: StaffTokenClaims = {
		role: null,
		userId: null,
		clinicalRole: null,
		canSignMedicalRecords: false,
		isMedicalWorker: undefined,
		specialtiesCount: 0,
	};
	if (!token) return empty;
	const trimmed = token.trim();
	if (!trimmed) return empty;
	if (
		trimmed.startsWith("demo-showcase-staff-token-") ||
		trimmed.startsWith("demo-token-")
	) {
		const hint = trimmed
			.replace("demo-showcase-staff-token-", "")
			.replace("demo-token-", "")
			.toLowerCase()
			.trim();
		const DEMO_ROLE_BY_HINT: Readonly<Record<string, string>> = {
			owner: "owner",
			admin: "administrator",
			administrator: "administrator",
			marketer: "marketer",
			marketing: "marketer",
			receptionist: "receptionist",
			registrar: "receptionist",
			accountant: "accountant",
			finance: "accountant",
			bookkeeper: "accountant",
			curator: "curator",
			call_center: "call_center",
			callcenter: "call_center",
			operator: "call_center",
			head_doctor: "head_doctor",
			chief_doctor: "head_doctor",
			chiefdoctor: "head_doctor",
			assistant: "assistant",
			nurse: "nurse",
			senior_nurse: "senior_nurse",
			head_nurse: "senior_nurse",
			dental_technician: "dental_technician",
			lab_technician: "dental_technician",
		};
		const DEMO_SIGNING_CLINICAL_ROLES = new Set(["owner", "doctor", "head_doctor"]);
		const DEMO_MEDICAL_ROLES = new Set([
			"owner",
			"doctor",
			"head_doctor",
			"assistant",
			"nurse",
			"senior_nurse",
			"dental_technician",
		]);
		const role = DEMO_ROLE_BY_HINT[hint] ?? "doctor";
		return {
			role,
			userId: null,
			clinicalRole: null,
			canSignMedicalRecords: DEMO_SIGNING_CLINICAL_ROLES.has(role),
			isMedicalWorker: DEMO_MEDICAL_ROLES.has(role),
			specialtiesCount: 0,
		};
	}
	const payload = parseBase64UrlTokenPayload(trimmed);
	const role =
		payload && typeof payload.role === "string" && payload.role.trim()
			? payload.role.trim().toLowerCase()
			: null;
	const userId =
		payload && typeof payload.userId === "string" && payload.userId.trim()
			? payload.userId.trim()
			: payload && typeof payload.sub === "string" && payload.sub.trim()
				? payload.sub.trim()
				: null;
	const clinicalRole =
		payload && typeof payload.clinicalRole === "string" && payload.clinicalRole.trim()
			? payload.clinicalRole.trim().toLowerCase()
			: null;
	const canSignMedicalRecords = Boolean(payload?.canSignMedicalRecords === true);
	const isMedicalWorker =
		payload && typeof payload.isMedicalWorker === "boolean"
			? payload.isMedicalWorker
			: undefined;
	const specialtiesCount =
		payload && Array.isArray(payload.specialties) ? payload.specialties.length : 0;
	return { role, userId, clinicalRole, canSignMedicalRecords, isMedicalWorker, specialtiesCount };
}

/** Имя заголовка админского секрета (используется в очистке/тестах). */
export const denteAdminSecretHeaderName = "x-dente-admin-secret";

const FORBIDDEN_HEADER_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/**
 * Converts any `HeadersInit` (`Headers`, tuple array, or plain object) into a new plain record
 * without mutating the caller's input.
 */
export function headersInitToRecord(init: HeadersInit | undefined): Record<string, string> {
	const out: Record<string, string> = {};
	if (!init) return out;
	if (typeof Headers !== "undefined" && init instanceof Headers) {
		init.forEach((value, key) => {
			if (!FORBIDDEN_HEADER_KEYS.has(key)) {
				out[key] = value;
			}
		});
		return out;
	}
	if (Array.isArray(init)) {
		for (const entry of init) {
			if (
				Array.isArray(entry) &&
				typeof entry[0] === "string" &&
				typeof entry[1] === "string" &&
				!FORBIDDEN_HEADER_KEYS.has(entry[0])
			) {
				out[entry[0]] = entry[1];
			}
		}
		return out;
	}
	for (const [key, value] of Object.entries(init)) {
		if (typeof value === "string" && !FORBIDDEN_HEADER_KEYS.has(key)) {
			out[key] = value;
		}
	}
	return out;
}

/**
 * Copies any `HeadersInit` into a new plain record while removing `x-dente-admin-secret`
 * case-insensitively. Never mutates the caller's input.
 */
export function stripForbiddenAdminSecret(
	headers: HeadersInit | undefined,
): Record<string, string> {
	const raw = headersInitToRecord(headers);
	const clean: Record<string, string> = {};
	for (const [key, value] of Object.entries(raw)) {
		if (key.toLowerCase() === denteAdminSecretHeaderName) continue;
		clean[key] = value;
	}
	return clean;
}

/** Имя заголовка версии клиентского приложения (без ПДн, `08V §7`). */
export const denteClientVersionHeaderName = "X-Dente-Client-Version";

/**
 * Разрешает версию веб-клиента из compile-time `__APP_VERSION__`, runtime `window.DENTE_BUILD_VERSION`
 * либо fallback `0.1.0` (matches `@dental/web` `package.json`). Никаких ПДн.
 */
export function resolveDenteClientVersion(): string {
	const globalVersion: unknown =
		typeof globalThis !== "undefined" ? Reflect.get(globalThis, "__APP_VERSION__") : undefined;
	if (typeof globalVersion === "string" && globalVersion.trim().length > 0) {
		return globalVersion.trim();
	}
	if (typeof window !== "undefined") {
		const winVersion: unknown = Reflect.get(window, "DENTE_BUILD_VERSION");
		if (typeof winVersion === "string" && winVersion.trim().length > 0) {
			return winVersion.trim();
		}
	}
	return "0.1.0";
}

/**
 * Единый предикат демо-контекста (SSOT из `demoModeModules/predicates`).
 */
export function isDemoRuntimeContext(): boolean {
	return isDemoShowcaseMode();
}

export function getDenteAuthHeaders(
	extra: Record<string, string> = {},
): Record<string, string> {
	const headers: Record<string, string> = { ...extra };
	if (!headers[denteClientVersionHeaderName] && !headers["x-dente-client-version"]) {
		headers[denteClientVersionHeaderName] = resolveDenteClientVersion();
	}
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

/**
 * Проверка наличия реального (не демо) токена сотрудника или клиники вне демо-режима.
 * Используется для фоновых мутаций настроек/паспорта станции, которые в витринном демо
 * отклоняются сервером с `403 DemoWriteForbidden`.
 */
export function hasRealClinicAuthSession(): boolean {
	if (isDemoRuntimeContext()) return false;
	const staff = readDenteStaffToken();
	const clinic = readDenteClinicToken();
	return Boolean(
		(staff && !staff.startsWith("demo-")) ||
			(clinic && !clinic.startsWith("demo-")),
	);
}

/** Совместимость для клинических мутаций (студия визиографа, ЭМК, диагностика) */
export const denteClinicalMutationHeaders = getDenteAuthHeaders;

/** Совместимость для клинических запросов чтения */
export const denteClinicalReadHeaders = getDenteAuthHeaders;


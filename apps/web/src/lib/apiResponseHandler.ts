/**
 * apiResponseHandler.ts — Canonical HTTP API Response & Error Parser (SSOT).
 * Ensures zero silent failures, safe envelope unwrapping, Structured ApiError localization (I18N-03),
 * and runtime contract guards.
 * Complies with Mandate 8s (SSOT), 8be (Zero Blind Casts), and 8bi (Fetch Response Integrity).
 */

import type { ApiFieldIssue, Dashboard } from "@dental/shared";
import {
	parseStructuredApiError,
	type ApiErrorRecoveryAction,
	type StructuredApiErrorParams,
} from "@dental/shared/errors";
import { formatIcuMessage, type IcuParamValue } from "@dental/shared/intl/icuMessageEngine";
import { activeStaffUiLocaleState } from "../i18n/activeLocaleState.js";
import { resolveSupportedUiLocale, type SupportedUiLocale } from "../i18n/types.js";
import { clientLogger } from "../services/logging/clientLogger.js";

const BUILTIN_API_ERROR_TEMPLATES: Readonly<
	Record<SupportedUiLocale, Readonly<Record<string, string>>>
> = Object.freeze({
	"ru-RU": Object.freeze({
		APPOINTMENT_CONFLICT: "Время {time} уже занято",
		UNAUTHORIZED: "Требуется авторизация. Войдите в систему повторно",
		FORBIDDEN: "Недостаточно прав для выполнения этого действия",
		INVALID_PIN: "Неверный PIN-код сотрудника",
		SESSION_REVOKED: "Сессия завершена. Войдите снова",
		NOT_FOUND: "Запрошенная запись не найдена",
		VALIDATION_ERROR: "Проверьте корректность заполненных полей",
		IDEMPOTENCY_CONFLICT: "Запрос с этим ключом уже был выполнен с другими данными",
		VERSION_CONFLICT: "Запись была изменена другим сотрудником. Обновите данные",
		KKT_SHIFT_EXPIRED: "Смена кассового аппарата истекла (24 часа). Закройте и откройте смену",
		RATE_LIMITED: "Слишком много запросов. Повторите попытку позже",
		INSUFFICIENT_STORAGE_DISK_GUARD: "На диске сервера осталось критически мало места",
		OUTBOX_SCHEMA_QUARANTINED: "Офлайн-запись требует проверки перед отправкой",
		INTERNAL_ERROR: "Внутренняя ошибка сервера. Повторите попытку",
	}),
	"en-US": Object.freeze({
		APPOINTMENT_CONFLICT: "Time slot {time} is already booked",
		UNAUTHORIZED: "Authentication required. Please sign in again",
		FORBIDDEN: "You do not have permission to perform this action",
		INVALID_PIN: "Invalid staff PIN code",
		SESSION_REVOKED: "Your session has ended. Please sign in again",
		NOT_FOUND: "Requested record was not found",
		VALIDATION_ERROR: "Please check the entered fields",
		IDEMPOTENCY_CONFLICT: "Request with this key was already submitted with different data",
		VERSION_CONFLICT: "Record was modified by another user. Refresh and try again",
		KKT_SHIFT_EXPIRED: "Fiscal shift has exceeded 24 hours. Close and reopen the shift",
		RATE_LIMITED: "Too many requests. Please try again later",
		INSUFFICIENT_STORAGE_DISK_GUARD: "Server disk space is critically low",
		OUTBOX_SCHEMA_QUARANTINED: "Offline change requires manual review before syncing",
		INTERNAL_ERROR: "Internal server error. Please try again",
	}),
	"kk-KZ": Object.freeze({
		APPOINTMENT_CONFLICT: "{time} уақыты бос емес",
		UNAUTHORIZED: "Авторизация қажет. Жүйеге қайта кіріңіз",
		FORBIDDEN: "Бұл әрекетті орындауға құқығыңыз жоқ",
		INVALID_PIN: "Қызметкердің PIN-коды қате",
		SESSION_REVOKED: "Сессия аяқталды. Қайта кіріңіз",
		NOT_FOUND: "Сұралған жазба табылмады",
		VALIDATION_ERROR: "Енгізілген өрістердің дұрыстығын тексеріңіз",
		IDEMPOTENCY_CONFLICT: "Бұл кілтпен сұраныс басқа деректермен орындалған",
		VERSION_CONFLICT: "Жазбаны басқа қызметкер өзгертті. Деректерді жаңартыңыз",
		KKT_SHIFT_EXPIRED: "Касса ауысымы 24 сағаттан асты. Ауысымды жауып, қайта ашыңыз",
		RATE_LIMITED: "Сұраныстар тым көп. Кейінірек қайталаңыз",
		INSUFFICIENT_STORAGE_DISK_GUARD: "Сервер дискісінде бос орын өте аз",
		OUTBOX_SCHEMA_QUARANTINED: "Офлайн жазба жіберу алдында тексеруді қажет етеді",
		INTERNAL_ERROR: "Сервердің ішкі қатесі. Қайталап көріңіз",
	}),
	"uz-Latn-UZ": Object.freeze({
		APPOINTMENT_CONFLICT: "{time} vaqti allaqachon band",
		UNAUTHORIZED: "Avtorizatsiya talab qilinadi. Qaytadan kiring",
		FORBIDDEN: "Ushbu amalni bajarish uchun ruxsat yetarli emas",
		INVALID_PIN: "Xodim PIN-kodi noto'g'ri",
		SESSION_REVOKED: "Sessiya yakunlandi. Qaytadan kiring",
		NOT_FOUND: "So'ralgan yozuv topilmadi",
		VALIDATION_ERROR: "Kiritilgan maydonlarni tekshiring",
		IDEMPOTENCY_CONFLICT: "Ushbu kalit bilan so'rov boshqa ma'lumotlar bilan yuborilgan",
		VERSION_CONFLICT: "Yozuv boshqa xodim tomonidan o'zgartirilgan. Ma'lumotlarni yangilang",
		KKT_SHIFT_EXPIRED: "Kassa smenasi 24 soatdan oshdi. Smenani yopib qaytadan oching",
		RATE_LIMITED: "Juda ko'p so'rovlar. Keyinroq urinib ko'ring",
		INSUFFICIENT_STORAGE_DISK_GUARD: "Server diskida bo'sh joy juda kam qoldi",
		OUTBOX_SCHEMA_QUARANTINED: "Oflayn yozuv yuborishdan oldin tekshirishni talab qiladi",
		INTERNAL_ERROR: "Server ichki xatosi. Qaytadan urinib ko'ring",
	}),
	"de-DE": Object.freeze({
		APPOINTMENT_CONFLICT: "Der Termin um {time} ist bereits belegt",
		UNAUTHORIZED: "Anmeldung erforderlich. Bitte melden Sie sich erneut an",
		FORBIDDEN: "Keine Berechtigung für diese Aktion",
		INVALID_PIN: "Ungültige Mitarbeiter-PIN",
		SESSION_REVOKED: "Sitzung abgelaufen. Bitte melden Sie sich erneut an",
		NOT_FOUND: "Der angeforderte Eintrag wurde nicht gefunden",
		VALIDATION_ERROR: "Bitte überprüfen Sie Ihre Eingaben",
		IDEMPOTENCY_CONFLICT: "Anfrage mit diesem Schlüssel wurde bereits mit anderen Daten gesendet",
		VERSION_CONFLICT: "Der Datensatz wurde von jemand anderem geändert. Bitte aktualisieren",
		KKT_SHIFT_EXPIRED: "Kassenschicht überschreitet 24 Stunden. Bitte Schicht neu öffnen",
		RATE_LIMITED: "Zu viele Anfragen. Bitte versuchen Sie es später erneut",
		INSUFFICIENT_STORAGE_DISK_GUARD: "Kritisch wenig Speicherplatz auf dem Server",
		OUTBOX_SCHEMA_QUARANTINED: "Offline-Änderung erfordert manuelle Prüfung",
		INTERNAL_ERROR: "Interner Serverfehler. Bitte versuchen Sie es erneut",
	}),
	"es-ES": Object.freeze({
		APPOINTMENT_CONFLICT: "La hora {time} ya está ocupada",
		UNAUTHORIZED: "Se requiere iniciar sesión. Vuelva a acceder",
		FORBIDDEN: "No tiene permisos para realizar esta acción",
		INVALID_PIN: "El PIN del equipo no es correcto",
		SESSION_REVOKED: "La sesión ha finalizado. Vuelva a iniciar sesión",
		NOT_FOUND: "No se encontró el registro solicitado",
		VALIDATION_ERROR: "Revise los campos introducidos",
		IDEMPOTENCY_CONFLICT: "Ya se envió una solicitud con esta clave y otros datos",
		VERSION_CONFLICT: "Otro miembro del equipo modificó el registro. Actualice la pantalla",
		KKT_SHIFT_EXPIRED: "El turno de caja supera las 24 horas. Cierre y vuelva a abrir el turno",
		RATE_LIMITED: "Demasiadas solicitudes. Inténtelo de nuevo más tarde",
		INSUFFICIENT_STORAGE_DISK_GUARD: "El espacio en disco del servidor es muy bajo",
		OUTBOX_SCHEMA_QUARANTINED: "El cambio sin conexión requiere revisión antes de sincronizar",
		INTERNAL_ERROR: "Error interno del servidor. Inténtelo de nuevo",
	}),
	"ar-AE": Object.freeze({
		APPOINTMENT_CONFLICT: "الموعد في الساعة {time} محجوز بالفعل",
		UNAUTHORIZED: "يلزم تسجيل الدخول. يرجى تسجيل الدخول مرة أخرى",
		FORBIDDEN: "ليست لديك صلاحية لتنفيذ هذا الإجراء",
		INVALID_PIN: "رمز PIN الخاص بالموظف غير صحيح",
		SESSION_REVOKED: "انتهت الجلسة. يرجى تسجيل الدخول مجدداً",
		NOT_FOUND: "لم يتم العثور على السجل المطلوب",
		VALIDATION_ERROR: "يرجى التحقق من صحة البيانات المدخلة",
		IDEMPOTENCY_CONFLICT: "تم إرسال طلب بهذا المفتاح مسبقاً ببيانات مختلفة",
		VERSION_CONFLICT: "تم تعديل السجل بواسطة مستخدم آخر. يرجى التحديث",
		KKT_SHIFT_EXPIRED: "تجاوزت وردية الصندوق 24 ساعة. يرجى إغلاقها وإعادة فتحها",
		RATE_LIMITED: "طلبات كثيرة جداً. يرجى المحاولة لاحقاً",
		INSUFFICIENT_STORAGE_DISK_GUARD: "مساحة القرص على الخادم منخفضة للغاية",
		OUTBOX_SCHEMA_QUARANTINED: "التعديل غير المتصل يتطلب مراجعة يدوية قبل المزامنة",
		INTERNAL_ERROR: "خطأ داخلي في الخادم. يرجى المحاولة مرة أخرى",
	}),
});

const customApiErrorRegistry = new Map<SupportedUiLocale, Record<string, string>>();

/**
 * Registers additional localized templates for structured API error codes (e.g. from dynamic i18n bundles).
 */
export function registerApiErrorTranslations(
	locale: SupportedUiLocale | string,
	entries: Readonly<Record<string, string>>,
): void {
	const resolved = resolveSupportedUiLocale(locale);
	const existing = customApiErrorRegistry.get(resolved) ?? {};
	customApiErrorRegistry.set(resolved, { ...existing, ...entries });
}

/**
 * Resolves a structured API error code (`error.code`) + interpolation `params` into a localized UI message.
 * Returns `null` when the code has no registered translation so callers cleanly fall back to `error.message`.
 */
export function resolveLocalizedApiErrorMessage(
	code: string,
	params?: StructuredApiErrorParams | undefined,
	overrideLocale?: SupportedUiLocale | string | undefined,
): string | null {
	const normalizedCode = code.trim().toUpperCase();
	if (!normalizedCode) return null;

	const activeLocale = resolveSupportedUiLocale(
		overrideLocale ?? activeStaffUiLocaleState.current,
	);
	const lookupChain: SupportedUiLocale[] = [activeLocale, "en-US", "ru-RU"];

	let template: string | undefined;
	for (const candidate of lookupChain) {
		const fromCustom = customApiErrorRegistry.get(candidate)?.[normalizedCode];
		if (typeof fromCustom === "string" && fromCustom.trim().length > 0) {
			template = fromCustom;
			break;
		}
		const fromBuiltin = BUILTIN_API_ERROR_TEMPLATES[candidate]?.[normalizedCode];
		if (typeof fromBuiltin === "string" && fromBuiltin.trim().length > 0) {
			template = fromBuiltin;
			break;
		}
	}

	if (!template) {
		return null;
	}

	const icuParams: Record<string, IcuParamValue> = {};
	if (params) {
		for (const [key, val] of Object.entries(params)) {
			icuParams[key] = typeof val === "boolean" ? String(val) : val;
		}
	}

	return formatIcuMessage(template, icuParams, activeLocale);
}

export interface HttpResponseErrorOptions {
	readonly fieldErrors?: Readonly<Record<string, string>> | undefined;
	readonly issues?: readonly ApiFieldIssue[] | undefined;
	readonly code?: string | undefined;
	readonly params?: StructuredApiErrorParams | undefined;
	readonly retryable?: boolean | undefined;
	readonly recoveryAction?: ApiErrorRecoveryAction | undefined;
}

export class HttpResponseError extends Error {
	public readonly status: number;
	public readonly fieldErrors?: Readonly<Record<string, string>> | undefined;
	public readonly issues?: readonly ApiFieldIssue[] | undefined;
	public readonly code?: string | undefined;
	public readonly params?: StructuredApiErrorParams | undefined;
	public readonly retryable?: boolean | undefined;
	public readonly recoveryAction?: ApiErrorRecoveryAction | undefined;

	constructor(message: string, status: number, options?: HttpResponseErrorOptions) {
		super(message);
		this.name = "HttpResponseError";
		this.status = status;
		if (options?.fieldErrors !== undefined) {
			this.fieldErrors = options.fieldErrors;
		}
		if (options?.issues !== undefined) {
			this.issues = options.issues;
		}
		if (options?.code !== undefined) {
			this.code = options.code;
		}
		if (options?.params !== undefined) {
			this.params = options.params;
		}
		if (options?.retryable !== undefined) {
			this.retryable = options.retryable;
		}
		if (options?.recoveryAction !== undefined) {
			this.recoveryAction = options.recoveryAction;
		}
	}
}

export type JsonValidator<T> =
	| { safeParse: (input: unknown) => { success: true; data: T } | { success: false; error: unknown } }
	| ((input: unknown) => input is T);

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function getErrorStatus(error: unknown): number | null {
	if (error instanceof HttpResponseError) {
		return error.status;
	}
	if (typeof error === "object" && error !== null && "status" in error) {
		const candidate = error.status;
		if (typeof candidate === "number" && Number.isFinite(candidate)) {
			return candidate;
		}
	}
	return null;
}

export function unwrapApiEnvelope(raw: unknown): unknown {
	if (isPlainRecord(raw) && "data" in raw && raw.data !== undefined) {
		return raw.data;
	}
	return raw;
}

export interface ExtractErrorMessageOptions {
	readonly locale?: SupportedUiLocale | string | undefined;
}

export function extractErrorMessageFromPayload(
	payload: unknown,
	fallbackMessage: string,
	status: number,
	options?: ExtractErrorMessageOptions,
): string {
	const structured = parseStructuredApiError(payload);
	if (structured) {
		const localized = resolveLocalizedApiErrorMessage(
			structured.code,
			structured.params,
			options?.locale,
		);
		if (localized) {
			return localized;
		}
		return structured.message;
	}

	if (isPlainRecord(payload)) {
		const msgCandidate =
			typeof payload.message === "string" && payload.message.trim() !== ""
				? payload.message.trim()
				: typeof payload.error === "string" && payload.error.trim() !== ""
					? payload.error.trim()
					: null;
		if (msgCandidate) {
			return msgCandidate;
		}
	}
	return `${fallbackMessage} (HTTP ${status})`;
}

const FORBIDDEN_FIELD_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function safeParseApiFieldIssues(payload: unknown): readonly ApiFieldIssue[] {
	const structured = parseStructuredApiError(payload);
	if (structured?.issues && structured.issues.length > 0) {
		return structured.issues.filter(
			(item) => item.path && item.message && !FORBIDDEN_FIELD_KEYS.has(item.path),
		);
	}

	const root = unwrapApiEnvelope(payload);
	const source = isPlainRecord(root) ? root : isPlainRecord(payload) ? payload : null;
	if (!source) return [];
	const rawIssues = source.issues;
	if (!Array.isArray(rawIssues)) return [];

	const parsed: ApiFieldIssue[] = [];
	for (const item of rawIssues) {
		if (!isPlainRecord(item)) continue;
		const path = typeof item.path === "string" ? item.path.trim() : "";
		const code = typeof item.code === "string" ? item.code.trim() : "custom";
		const message = typeof item.message === "string" ? item.message.trim() : "";
		if (!path || !message || FORBIDDEN_FIELD_KEYS.has(path)) continue;
		parsed.push({ path, code: code || "custom", message });
	}
	return parsed;
}

export function safeParseApiFieldErrors(payload: unknown): Readonly<Record<string, string>> {
	const structured = parseStructuredApiError(payload);
	if (structured?.fieldErrors && Object.keys(structured.fieldErrors).length > 0) {
		const structuredResult: Record<string, string> = {};
		for (const [key, val] of Object.entries(structured.fieldErrors)) {
			if (FORBIDDEN_FIELD_KEYS.has(key)) continue;
			if (typeof val === "string" && val.trim().length > 0) {
				structuredResult[key] = val.trim();
			}
		}
		if (Object.keys(structuredResult).length > 0) {
			return structuredResult;
		}
	}

	const root = unwrapApiEnvelope(payload);
	const source = isPlainRecord(root) ? root : isPlainRecord(payload) ? payload : null;
	if (!source) return {};

	const result: Record<string, string> = {};
	if (isPlainRecord(source.fieldErrors)) {
		for (const [key, val] of Object.entries(source.fieldErrors)) {
			if (FORBIDDEN_FIELD_KEYS.has(key)) continue;
			if (typeof val === "string" && val.trim().length > 0) {
				result[key] = val.trim();
			}
		}
	}

	if (Object.keys(result).length === 0) {
		for (const issue of safeParseApiFieldIssues(payload)) {
			if (!Object.prototype.hasOwnProperty.call(result, issue.path)) {
				result[issue.path] = issue.message;
			}
		}
	}

	return result;
}

export function extractApiFieldErrors(errorOrPayload: unknown): Readonly<Record<string, string>> {
	if (errorOrPayload instanceof HttpResponseError) {
		if (errorOrPayload.fieldErrors && Object.keys(errorOrPayload.fieldErrors).length > 0) {
			return errorOrPayload.fieldErrors;
		}
		if (errorOrPayload.issues && errorOrPayload.issues.length > 0) {
			return safeParseApiFieldErrors({ issues: errorOrPayload.issues });
		}
		return {};
	}
	return safeParseApiFieldErrors(errorOrPayload);
}

export function applyApiFieldErrors(
	errorOrPayload: unknown,
	setFieldErrors: (errors: Record<string, string>) => void,
): boolean {
	const extracted = extractApiFieldErrors(errorOrPayload);
	const keys = Object.keys(extracted);
	if (keys.length === 0) {
		return false;
	}
	setFieldErrors({ ...extracted });
	return true;
}

const RAW_TECH_LEAK_RE =
	/\b(?:HTTP\s*\d{3}|SQLSTATE|SQL|UUID|ECONNREFUSED|InternalServerError)\b/i;
const UUID_FRAGMENT_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const SNAKE_TECH_TOKEN_RE = /\b[a-z]+_[a-z0-9_]+\b/g;
const RAW_DEV_AND_STATUTORY_RE =
	/\b(?:API|UUID|LLM|RAG|ReAct|BiDi|WebSocket)\b|(?:\b\d{3}(?:-\d)?\/у|\b\d{3}н|\b\d{2}-ФЗ)(?=$|[\s,.;:!?()'"«»])/gi;

/**
 * Strips raw technical tokens, UUIDs, snake_case tool names, and statutory form numbers
 * from short assistant/system step summaries before rendering in the UI.
 */
export function stripTechnicalJargon(raw: string | null | undefined): string {
	if (!raw) return "";
	return raw
		.replace(UUID_FRAGMENT_RE, "")
		.replace(RAW_DEV_AND_STATUTORY_RE, "")
		.replace(SNAKE_TECH_TOKEN_RE, "")
		.replace(/\s{2,}/g, " ")
		.replace(/\(\s*\)/g, "")
		.trim();
}

/**
 * Strips raw technical error leaks from server messages before surfacing them in the UI.
 */
export function sanitizeServerErrorMessage(
	candidate: string | null | undefined,
	fallback: string,
): string {
	if (typeof candidate !== "string") return fallback;
	const trimmed = candidate.trim();
	if (trimmed.length === 0 || RAW_TECH_LEAK_RE.test(trimmed)) {
		return fallback;
	}
	return trimmed;
}

/**
 * Extracts a clean, user-facing server error message from a parsed error payload,
 * falling back when missing or containing raw technical tokens.
 */
export function extractCleanServerErrorMessage(
	payload: unknown,
	fallback: string,
): string {
	if (isPlainRecord(payload) && typeof payload.message === "string") {
		return sanitizeServerErrorMessage(payload.message, fallback);
	}
	return fallback;
}

export async function readApiErrorPayload(res: Response): Promise<unknown> {
	try {
		const text = await res.text();
		if (!text.trim()) {
			return null;
		}
		const parsed: unknown = JSON.parse(text);
		return parsed;
	} catch (err: unknown) {
		clientLogger.debug(
			"[apiResponseHandler] Failed to parse HTTP error response body",
			err,
			{ module: "Network" },
		);
		return null;
	}
}

/**
 * Converts an unknown value into a shallow plain record, returning `null` for
 * primitives, arrays, and null/undefined.
 */
export function toPlainRecordOrNull(value: unknown): Record<string, unknown> | null {
	if (!isPlainRecord(value)) return null;
	return Object.fromEntries(Object.entries(value));
}

/**
 * Softly parses a fetch `Response` body into a plain JSON object without silent catches:
 * returns `null` for empty bodies, non-object JSON, or malformed JSON (logged via `clientLogger.warn`).
 */
export async function safeReadJsonRecord(
	res: Response,
	logModule = "Network",
): Promise<Record<string, unknown> | null> {
	try {
		const text = await res.text();
		if (!text.trim()) return null;
		const parsed: unknown = JSON.parse(text);
		return toPlainRecordOrNull(parsed);
	} catch (err: unknown) {
		clientLogger.warn(`[${logModule}] Failed to parse JSON response`, err, {
			module: logModule,
			status: res.status,
		});
		return null;
	}
}

export async function readApiErrorMessage(
	res: Response,
	fallbackMessage = "Ошибка выполнения запроса",
	options?: ExtractErrorMessageOptions,
): Promise<string> {
	const payload = await readApiErrorPayload(res);
	return extractErrorMessageFromPayload(payload, fallbackMessage, res.status, options);
}

export interface ReadJsonPayloadStrictOptions {
	readonly logModule?: string | undefined;
}

/**
 * Strictly parses a fetch `Response` as JSON without silent fallbacks:
 * - Throws `HttpResponseError` on non-2xx responses (including HTML 502/503 gateways).
 * - Returns `null` only for genuinely empty 2xx bodies (e.g. HTTP 204).
 * - Throws `HttpResponseError` on malformed JSON or non-JSON 200 payloads.
 */
export async function readJsonPayloadStrict(
	res: Response,
	fallbackErrorMessage: string,
	options?: ReadJsonPayloadStrictOptions,
): Promise<unknown> {
	const logModule = options?.logModule ?? "Network";
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, fallbackErrorMessage);
		throw new HttpResponseError(msg, res.status);
	}
	if (typeof res.text === "function") {
		const text = await res.text();
		if (!text.trim()) {
			return null;
		}
		try {
			return JSON.parse(text);
		} catch (err: unknown) {
			clientLogger.warn(`[${logModule}] Некорректный JSON-ответ сервера`, err, {
				module: logModule,
				status: res.status,
			});
			throw new HttpResponseError(
				`${fallbackErrorMessage}: некорректный JSON-ответ сервера`,
				res.status,
			);
		}
	}
	if (typeof res.json === "function") {
		try {
			return await res.json();
		} catch (err: unknown) {
			clientLogger.warn(`[${logModule}] Некорректный JSON-ответ сервера`, err, {
				module: logModule,
				status: res.status,
			});
			throw new HttpResponseError(
				`${fallbackErrorMessage}: некорректный JSON-ответ сервера`,
				res.status,
			);
		}
	}
	return null;
}

export interface ScopedOperationErrorMessages {
	readonly unauthorized?: string | undefined;
	readonly forbidden?: string | undefined;
	readonly notFound?: string | undefined;
	readonly conflict?: string | undefined;
	readonly unprocessable?: string | undefined;
	readonly rateLimited?: string | undefined;
}

export interface FormatScopedOperationErrorOptions {
	readonly overrides?: Partial<Record<number, string>> | undefined;
	readonly defaults?: ScopedOperationErrorMessages | undefined;
	readonly leakPattern?: RegExp | undefined;
}

const DEFAULT_SCOPED_ERROR_LEAK_RE =
	/\b(?:HTTP\s*\d{3}|SQL|SQLSTATE|UUID|JSON|ECONNREFUSED|InternalServerError|staff token)\b/i;

/**
 * Formats a clean, user-facing Russian HTTP operation error without exposing raw technical tokens.
 */
export function formatScopedOperationError(
	status: number,
	payload: unknown,
	fallbackMessage: string,
	options?: FormatScopedOperationErrorOptions,
): string {
	const record = isPlainRecord(payload) ? payload : null;
	const serverMsg =
		typeof record?.message === "string" && record.message.trim().length > 0
			? record.message.trim()
			: null;
	const leakRe = options?.leakPattern ?? DEFAULT_SCOPED_ERROR_LEAK_RE;
	if (serverMsg && !leakRe.test(serverMsg)) {
		return serverMsg;
	}
	const overrideMsg = options?.overrides?.[status];
	if (overrideMsg) return overrideMsg;
	const defaults = options?.defaults;
	if (status === 401) {
		return defaults?.unauthorized ?? "Требуется вход сотрудника клиники.";
	}
	if (status === 403) {
		return defaults?.forbidden ?? "Недостаточно прав для выполнения этого действия.";
	}
	if (status === 404) {
		return defaults?.notFound ?? "Запись не найдена.";
	}
	if (status === 409) {
		return defaults?.conflict ?? "Данные уже изменились. Обновите экран и повторите попытку.";
	}
	if (status === 422) {
		return defaults?.unprocessable ?? "Проверьте заполненные поля и повторите попытку.";
	}
	if (status === 429 && defaults?.rateLimited !== undefined) {
		return defaults.rateLimited;
	}
	if (status >= 500) {
		return `${fallbackMessage}. Данные не изменились — повторите попытку позже.`;
	}
	return fallbackMessage;
}

const LEGACY_ERROR_CODE_RE = /^[A-Z][A-Z0-9_]{2,63}$/;

function extractErrorCodeFromPayload(
	payload: unknown,
	structured: ReturnType<typeof parseStructuredApiError>,
): string | undefined {
	if (structured?.code !== undefined) {
		return structured.code;
	}
	if (isPlainRecord(payload) && typeof payload.error === "string") {
		const trimmed = payload.error.trim();
		if (LEGACY_ERROR_CODE_RE.test(trimmed)) {
			return trimmed;
		}
	}
	return undefined;
}

async function buildHttpResponseError(res: Response, fallbackMessage: string): Promise<HttpResponseError> {
	const payload = await readApiErrorPayload(res);
	const structured = parseStructuredApiError(payload);
	const errorCode = extractErrorCodeFromPayload(payload, structured);
	const errorText = extractErrorMessageFromPayload(payload, fallbackMessage, res.status);
	const fieldErrors = safeParseApiFieldErrors(payload);
	const issues = safeParseApiFieldIssues(payload);
	return new HttpResponseError(errorText, res.status, {
		...(Object.keys(fieldErrors).length > 0 ? { fieldErrors } : {}),
		...(issues.length > 0 ? { issues } : {}),
		...(errorCode !== undefined ? { code: errorCode } : {}),
		...(structured?.params !== undefined ? { params: structured.params } : {}),
		...(structured?.retryable !== undefined ? { retryable: structured.retryable } : {}),
		...(structured?.recoveryAction !== undefined
			? { recoveryAction: structured.recoveryAction }
			: {}),
	});
}

export async function parseJsonResponse<T>(
	res: Response,
	validator: JsonValidator<T>,
	fallbackMessage = "Ошибка выполнения запроса",
	options: { unwrapEnvelope?: boolean } = {},
): Promise<T> {
	if (!res.ok) {
		throw await buildHttpResponseError(res, fallbackMessage);
	}

	let raw: unknown;
	try {
		raw = await res.json();
	} catch (parseErr: unknown) {
		clientLogger.warn(
			"[apiResponseHandler] Сервер вернул некорректный JSON",
			parseErr,
			{ module: "Network" },
		);
		throw new HttpResponseError(
			`${fallbackMessage}: некорректный JSON-ответ сервера`,
			res.status,
		);
	}

	const candidate = options.unwrapEnvelope === false ? raw : unwrapApiEnvelope(raw);
	if (typeof validator === "function") {
		if (validator(candidate)) {
			return candidate;
		}
		if (candidate !== raw && validator(raw)) {
			return raw;
		}
		clientLogger.warn(
			"[apiResponseHandler] Ответ сервера не прошёл проверку структуры",
			{ status: res.status },
			{ module: "Network" },
		);
		throw new HttpResponseError(
			`${fallbackMessage}: некорректная структура ответа сервера`,
			res.status,
		);
	}

	const parsed = validator.safeParse(candidate);
	if (parsed.success) {
		return parsed.data;
	}
	if (candidate !== raw) {
		const rawParsed = validator.safeParse(raw);
		if (rawParsed.success) {
			return rawParsed.data;
		}
	}

	clientLogger.warn(
		"[apiResponseHandler] Ответ сервера не прошёл валидацию контракта",
		{ status: res.status, error: parsed.error },
		{ module: "Network" },
	);
	throw new HttpResponseError(
		`${fallbackMessage}: ответ сервера не соответствует ожидаемому формату`,
		res.status,
	);
}

export async function parseJsonEnvelope<T>(
	res: Response,
	validator: JsonValidator<T>,
	fallbackMessage = "Ошибка выполнения запроса",
): Promise<T> {
	return parseJsonResponse(res, validator, fallbackMessage, {
		unwrapEnvelope: true,
	});
}

export function isDashboardPayload(value: unknown): value is Dashboard {
	if (!isPlainRecord(value)) return false;
	const hasCoreField =
		"patients" in value ||
		"appointments" in value ||
		"clinicSettings" in value ||
		"clinicProfile" in value ||
		"clinicName" in value;
	if (!hasCoreField) return false;
	if ("patients" in value && !Array.isArray(value.patients)) return false;
	if ("appointments" in value && !Array.isArray(value.appointments)) return false;
	return true;
}

/**
 * Validates and parses a successful JSON response against an explicit contract validator.
 * There is deliberately NO validator-less path: an unchecked `res.json() as Promise<T>`
 * blind cast on I/O is banned (8be/8bi) — every caller must supply a Zod schema or type guard.
 */
export async function handleApiResponse<T>(
	res: Response,
	fallbackMessage: string,
	validator: JsonValidator<T>,
): Promise<T> {
	return parseJsonResponse(res, validator, fallbackMessage, { unwrapEnvelope: false });
}

export interface ExportStreamResult {
	readonly stream: ReadableStream<Uint8Array> | null;
	readonly filename: string;
	readonly contentType: string;
	readonly dlpSha256?: string | undefined;
	readonly response: Response;
}

/**
 * Parses a download filename from a `Content-Disposition` header (supports RFC 5987 `filename*`).
 */
export function parseContentDispositionFilename(
	headerValue: string | null,
	fallbackFilename: string,
): string {
	if (!headerValue) return fallbackFilename;
	const utf8Match = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;\s]+)/i.exec(headerValue);
	if (utf8Match && utf8Match[1]) {
		try {
			const decoded = decodeURIComponent(utf8Match[1].replace(/^"|"$/g, "")).trim();
			if (decoded.length > 0) return decoded;
		} catch (err: unknown) {
			clientLogger.debug(
				"[apiResponseHandler] Не удалось декодировать UTF-8 имя файла из Content-Disposition",
				err,
				{ module: "Network" },
			);
		}
	}
	const quotedMatch = /filename\s*=\s*"([^"]+)"/i.exec(headerValue);
	if (quotedMatch && quotedMatch[1]?.trim()) {
		return quotedMatch[1].trim();
	}
	const bareMatch = /filename\s*=\s*([^;\s]+)/i.exec(headerValue);
	if (bareMatch && bareMatch[1]?.trim()) {
		return bareMatch[1].trim();
	}
	return fallbackFilename;
}

/**
 * Builds a human-readable Russian `HttpResponseError` for streaming export endpoints,
 * translating `413 ExportTooLarge`, `403`, and `5xx` without exposing raw status codes or SQL.
 */
export async function buildExportHttpError(
	res: Response,
	entityGenitiveRu: string,
	fallbackMessage: string,
): Promise<HttpResponseError> {
	const payload = await readApiErrorPayload(res);
	const structured = parseStructuredApiError(payload);
	const rawLegacyError =
		isPlainRecord(payload) && typeof payload.error === "string"
			? payload.error.trim()
			: undefined;
	const errorCode = extractErrorCodeFromPayload(payload, structured);
	if (res.status === 413 || rawLegacyError === "ExportTooLarge" || errorCode === "ExportTooLarge") {
		const maxRowsRaw =
			isPlainRecord(payload) ? Reflect.get(payload, "maxRows") : undefined;
		const maxRows =
			typeof maxRowsRaw === "number" && Number.isFinite(maxRowsRaw) && maxRowsRaw > 0
				? Math.floor(maxRowsRaw)
				: null;
		const msg =
			maxRows !== null
				? `Выгрузка слишком большая (больше ${maxRows} записей). Выберите формат CSV или JSON либо сузьте фильтр и повторите попытку.`
				: "Выгрузка слишком большая — сузьте период или фильтр и повторите попытку.";
		return new HttpResponseError(msg, res.status, {
			code: "ExportTooLarge",
			retryable: false,
		});
	}
	if (res.status === 403) {
		const serverMsg =
			isPlainRecord(payload) && typeof payload.message === "string" && payload.message.trim()
				? payload.message.trim()
				: `Недостаточно прав для выгрузки ${entityGenitiveRu}. Обратитесь к руководителю клиники.`;
		return new HttpResponseError(serverMsg, res.status, {
			...(errorCode !== undefined ? { code: errorCode } : {}),
		});
	}
	if (res.status >= 500) {
		return new HttpResponseError(
			`Не удалось выгрузить ${entityGenitiveRu}. Данные в базе не изменились — повторите попытку позже.`,
			res.status,
			{
				...(errorCode !== undefined ? { code: errorCode } : {}),
				retryable: true,
			},
		);
	}
	const message = extractErrorMessageFromPayload(payload, fallbackMessage, res.status);
	return new HttpResponseError(message, res.status, {
		...(errorCode !== undefined ? { code: errorCode } : {}),
	});
}

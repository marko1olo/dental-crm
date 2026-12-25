/**
 * integrationAuthHealth.ts — Единый SSOT классификации состояния токенов внешних интеграций
 * (08X Zone #16: протухшие OAuth/API токены, 401/403/invalid_grant, таймауты и маскировка секретов).
 *
 * Гарантии:
 * 1. Проверка срока действия токена строго по серверному UTC-времени (`Date.now()`)
 *    с форматированием даты для клиники в IANA `clinicTimezone`.
 * 2. Жёсткое разделение `expired` / `reauth_required` (кнопка «Переподключить»)
 *    и `network_error` / таймаут (кнопка «Повторить»).
 * 3. Ноль сырых `access_token` / `refresh_token` / `apiKey` / `clientSecret` в ответах и логах.
 * 4. Чистый русский клинический язык без дев-жаргона (`OAuth 401 invalid_grant`).
 */

import {
	DEFAULT_CLINIC_TIMEZONE,
	formatInClinicTz,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { createApiLogger, safeLogError } from "../../observability/logger.js";

const logger = createApiLogger("integrationAuthHealth");

export type IntegrationConnectionStatus =
	| "connected"
	| "reauth_required"
	| "expired"
	| "network_error"
	| "not_configured";

export interface EvaluatedIntegrationAuthHealth {
	readonly connectionStatus: IntegrationConnectionStatus;
	readonly needsReauth: boolean;
	readonly isExpired: boolean;
	readonly retryable: boolean;
	readonly tokenExpiresAt: string | null;
	readonly statusMessageRu: string;
}

const PROVIDER_AUTH_ERROR_PATTERN =
	/\b(invalid_grant|invalid_token|expired_token|token_expired|unauthorized_client|access_denied|token_revoked|revoked_token)\b/i;

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeIsoTimestamp(raw: unknown): string | null {
	if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
		// Поддерживаем как миллисекунды, так и Unix-секунды
		const ms = raw < 10_000_000_000 ? raw * 1000 : raw;
		const d = new Date(ms);
		return Number.isNaN(d.getTime()) ? null : d.toISOString();
	}
	if (typeof raw === "string") {
		const trimmed = raw.trim();
		if (!trimmed) return null;
		if (/^\d{10,13}$/.test(trimmed)) {
			const num = Number(trimmed);
			if (Number.isFinite(num)) {
				const ms = num < 10_000_000_000 ? num * 1000 : num;
				const d = new Date(ms);
				return Number.isNaN(d.getTime()) ? null : d.toISOString();
			}
		}
		const parsed = Date.parse(trimmed);
		if (!Number.isNaN(parsed)) {
			return new Date(parsed).toISOString();
		}
	}
	return null;
}

/**
 * Извлекает нормализованный ISO-срок действия токена из строки, числа, JSON-объекта
 * или JSON-сериализованного секрета.
 */
export function parseTokenExpiryIso(raw: unknown): string | null {
	if (raw === null || raw === undefined) return null;

	const direct = normalizeIsoTimestamp(raw);
	if (direct) return direct;

	if (typeof raw === "string") {
		const trimmed = raw.trim();
		if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
			try {
				const parsed: unknown = JSON.parse(trimmed);
				return parseTokenExpiryIso(parsed);
			} catch (err: unknown) {
				logger.warn(
					{ err: safeLogError(err) },
					"Failed to parse JSON metadata for integration token expiry",
				);
				return null;
			}
		}
		return null;
	}

	if (isPlainObject(raw)) {
		const candidateKeys = [
			"tokenExpiresAt",
			"token_expires_at",
			"expiresAt",
			"expires_at",
			"expiryDate",
			"expiry_date",
			"expiredAt",
			"expired_at",
		] as const;
		for (const key of candidateKeys) {
			if (key in raw) {
				const normalized = normalizeIsoTimestamp(raw[key]);
				if (normalized) return normalized;
			}
		}
	}

	return null;
}

/**
 * Проверяет, помечен ли сохранённый токен как отозванный или требующий переподключения.
 */
export function isStoredTokenMarkedRevoked(raw: unknown): boolean {
	if (!isPlainObject(raw)) return false;
	if (raw.revoked === true || raw.needsReauth === true || raw.needs_reauth === true) {
		return true;
	}
	const statusCandidates = [raw.authStatus, raw.auth_status, raw.status, raw.tokenStatus];
	for (const candidate of statusCandidates) {
		if (typeof candidate === "string") {
			const norm = candidate.trim().toLowerCase();
			if (
				norm === "reauth_required" ||
				norm === "expired" ||
				norm === "revoked" ||
				norm === "invalid_grant" ||
				norm === "auth_failed"
			) {
				return true;
			}
		}
	}
	return false;
}

/**
 * Проверяет истечение срока действия токена строго по серверному UTC-времени.
 */
export function isTokenExpiredAt(
	expiresAtIso: string | null | undefined,
	nowMs: number = Date.now(),
): boolean {
	if (!expiresAtIso) return false;
	const parsed = Date.parse(expiresAtIso);
	if (Number.isNaN(parsed)) return false;
	return parsed <= nowMs;
}

/**
 * Определяет, означает ли ответ внешнего сервиса отказ авторизации / протухший токен.
 */
export function isProviderAuthFailure(
	statusCode: number,
	bodyText?: string | null,
): boolean {
	if (statusCode === 401 || statusCode === 403) {
		return true;
	}
	if (typeof bodyText === "string" && bodyText.length > 0) {
		return PROVIDER_AUTH_ERROR_PATTERN.test(bodyText);
	}
	return false;
}

/**
 * Определяет, вызвана ли ошибка сетевым таймаутом или отменой запроса (`AbortSignal.timeout`).
 */
export function isTimeoutOrAbortError(err: unknown): boolean {
	if (!(err instanceof Error)) return false;
	if (err.name === "AbortError" || err.name === "TimeoutError") {
		return true;
	}
	return /\b(timeout|timed out|aborted)\b/i.test(err.message);
}

/**
 * Безопасная маскировка секрета: возвращает только последние 4 символа,
 * никогда не раскрывая сырой токен или ключ.
 */
export function maskIntegrationSecret(secret: string | null | undefined): string | null {
	if (typeof secret !== "string") return null;
	const trimmed = secret.trim();
	if (!trimmed) return null;
	if (trimmed.length < 8) {
		return "••••";
	}
	return `••••${trimmed.slice(-4)}`;
}

/**
 * Возвращает понятное русское сообщение о состоянии подключения без дев-жаргона.
 */
export function buildIntegrationAuthMessageRu(params: {
	readonly status: IntegrationConnectionStatus;
	readonly integrationName: string;
	readonly expiresAtIso?: string | null | undefined;
	readonly clinicTimezone?: string | null | undefined;
}): string {
	const name = params.integrationName.trim() || "внешний сервис";
	const tz =
		params.clinicTimezone && isValidIanaTimeZone(params.clinicTimezone)
			? params.clinicTimezone
			: DEFAULT_CLINIC_TIMEZONE;

	switch (params.status) {
		case "expired": {
			let expiredLabel = "";
			if (params.expiresAtIso) {
				const parsed = new Date(params.expiresAtIso);
				if (!Number.isNaN(parsed.getTime())) {
					expiredLabel = ` (${formatInClinicTz(parsed, tz, "DD.MM.YYYY HH:mm")})`;
				}
			}
			return `Срок доступа к сервису «${name}» истёк${expiredLabel}. Подключите сервис заново, чтобы обмен данными продолжился.`;
		}
		case "reauth_required":
			return `Сервис «${name}» отклонил ключ доступа. Подключите его заново, чтобы расписание и записи снова обновлялись.`;
		case "network_error":
			return `Не удалось связаться с сервисом «${name}». Проверьте подключение к интернету и повторите попытку.`;
		case "not_configured":
			return `Интеграция «${name}» ещё не настроена.`;
		case "connected":
			return `Подключение к сервису «${name}» активно.`;
	}
}

export function normalizeStoredConnectionStatus(
	raw: unknown,
): IntegrationConnectionStatus | null {
	if (typeof raw !== "string") return null;
	const norm = raw.trim().toLowerCase();
	if (norm === "connected" || norm === "synced" || norm === "ok" || norm === "active") {
		return "connected";
	}
	if (norm === "expired" || norm === "token_expired") {
		return "expired";
	}
	if (norm === "reauth_required" || norm === "auth_failed" || norm === "unauthorized" || norm === "revoked") {
		return "reauth_required";
	}
	if (norm === "network_error" || norm === "timeout") {
		return "network_error";
	}
	if (norm === "not_configured") {
		return "not_configured";
	}
	return null;
}

/**
 * Детерминированная оценка состояния токена/подключения интеграции.
 */
export function evaluateStoredIntegrationHealth(params: {
	readonly isConfigured: boolean;
	readonly hasCredential: boolean;
	readonly tokenExpiresAt?: string | null | undefined;
	readonly lastAuthStatus?: string | null | undefined;
	readonly revoked?: boolean | undefined;
	readonly integrationName: string;
	readonly clinicTimezone?: string | null | undefined;
	readonly nowMs?: number | undefined;
}): EvaluatedIntegrationAuthHealth {
	const expiresAt = parseTokenExpiryIso(params.tokenExpiresAt);
	const nowMs = params.nowMs ?? Date.now();

	if (!params.isConfigured || !params.hasCredential) {
		return {
			connectionStatus: "not_configured",
			needsReauth: false,
			isExpired: false,
			retryable: false,
			tokenExpiresAt: expiresAt,
			statusMessageRu: buildIntegrationAuthMessageRu({
				status: "not_configured",
				integrationName: params.integrationName,
				clinicTimezone: params.clinicTimezone,
			}),
		};
	}

	if (isTokenExpiredAt(expiresAt, nowMs)) {
		return {
			connectionStatus: "expired",
			needsReauth: true,
			isExpired: true,
			retryable: false,
			tokenExpiresAt: expiresAt,
			statusMessageRu: buildIntegrationAuthMessageRu({
				status: "expired",
				integrationName: params.integrationName,
				expiresAtIso: expiresAt,
				clinicTimezone: params.clinicTimezone,
			}),
		};
	}

	const normalizedLast = normalizeStoredConnectionStatus(params.lastAuthStatus);
	if (params.revoked || normalizedLast === "reauth_required") {
		return {
			connectionStatus: "reauth_required",
			needsReauth: true,
			isExpired: false,
			retryable: false,
			tokenExpiresAt: expiresAt,
			statusMessageRu: buildIntegrationAuthMessageRu({
				status: "reauth_required",
				integrationName: params.integrationName,
				clinicTimezone: params.clinicTimezone,
			}),
		};
	}

	if (normalizedLast === "expired") {
		return {
			connectionStatus: "expired",
			needsReauth: true,
			isExpired: true,
			retryable: false,
			tokenExpiresAt: expiresAt,
			statusMessageRu: buildIntegrationAuthMessageRu({
				status: "expired",
				integrationName: params.integrationName,
				expiresAtIso: expiresAt,
				clinicTimezone: params.clinicTimezone,
			}),
		};
	}

	if (normalizedLast === "network_error") {
		return {
			connectionStatus: "network_error",
			needsReauth: false,
			isExpired: false,
			retryable: true,
			tokenExpiresAt: expiresAt,
			statusMessageRu: buildIntegrationAuthMessageRu({
				status: "network_error",
				integrationName: params.integrationName,
				clinicTimezone: params.clinicTimezone,
			}),
		};
	}

	return {
		connectionStatus: "connected",
		needsReauth: false,
		isExpired: false,
		retryable: false,
		tokenExpiresAt: expiresAt,
		statusMessageRu: buildIntegrationAuthMessageRu({
			status: "connected",
			integrationName: params.integrationName,
			clinicTimezone: params.clinicTimezone,
		}),
	};
}

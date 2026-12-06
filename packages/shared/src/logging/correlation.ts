/**
 * DENTE CRM — Correlation ID Utilities
 *
 * Обеспечивает сквозное отслеживание цепочек запросов между фронтендом,
 * сетевыми шлюзами, воркерами и базой данных.
 */

import { isPlainRecord } from "../apiClient/httpClient.js";
import { generateUuidV7, isUuidV7 } from "../sync/hashing.js";

export const CORRELATION_ID_HEADER = "x-correlation-id";
export const REQUEST_ID_HEADER = "x-request-id";

/**
 * Генерирует уникальный Correlation ID с временной упорядоченностью UUIDv7.
 */
export function generateCorrelationId(prefix = "cor"): string {
	const uuid = generateUuidV7();
	return `${prefix}_${uuid}`;
}

/**
 * Проверяет валидность строки Correlation ID.
 */
export function isValidCorrelationId(value: unknown): boolean {
	if (typeof value !== "string" || !value.trim()) {
		return false;
	}

	const trimmed = value.trim();
	if (trimmed.length < 8 || trimmed.length > 128) {
		return false;
	}

	// Direct UUIDv7 or prefixed format (e.g. cor_019532... or req_...)
	if (isUuidV7(trimmed)) {
		return true;
	}

	const parts = trimmed.split("_");
	if (parts.length >= 2 && isUuidV7(parts.slice(1).join("_"))) {
		return true;
	}

	// Alphanumeric / hyphenated ID check
	return /^[a-zA-Z0-9_-]{8,128}$/.test(trimmed);
}

/**
 * Извлекает correlation ID из объекта заголовков (Node.js incoming headers или Fetch Headers).
 */
function hasHeaderGetter(value: object): value is { get(name: string): string | null } {
	return "get" in value && typeof value.get === "function";
}

export function extractCorrelationId(
	headers:
		| Record<string, string | string[] | undefined>
		| { get(name: string): string | null }
		| unknown,
): string | null {
	if (!headers || typeof headers !== "object") {
		return null;
	}

	// Standard Fetch Headers object
	if (hasHeaderGetter(headers)) {
		const candidate =
			headers.get(CORRELATION_ID_HEADER) ||
			headers.get(REQUEST_ID_HEADER);
		if (candidate && isValidCorrelationId(candidate)) {
			return candidate.trim();
		}
		return null;
	}

	if (!isPlainRecord(headers)) {
		return null;
	}

	const raw =
		headers[CORRELATION_ID_HEADER] ||
		headers[CORRELATION_ID_HEADER.toUpperCase()] ||
		headers[REQUEST_ID_HEADER] ||
		headers[REQUEST_ID_HEADER.toUpperCase()] ||
		headers["X-Correlation-Id"] ||
		headers["X-Request-Id"];

	if (Array.isArray(raw) && raw.length > 0) {
		const first = raw[0];
		if (typeof first === "string" && isValidCorrelationId(first)) {
			return first.trim();
		}
	} else if (typeof raw === "string" && isValidCorrelationId(raw)) {
		return raw.trim();
	}

	return null;
}

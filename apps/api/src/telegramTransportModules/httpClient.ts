/**
 * @file httpClient.ts
 * @description HTTP fetch wrapper and file helpers for Telegram Bot API.
 */

import { createApiLogger, safeLogError } from "../observability/logger.js";
import { isPlainRecord } from "../lib/safeHttpJson.js";
import { outboundCircuitBreakerRegistry } from "../lib/outboundCircuitBreaker.js";
import type {
	DownloadTelegramFileInput,
	DownloadTelegramFileResult,
	GetTelegramFileInput,
	TelegramFileInfoResult,
	TelegramTransportErrorClass,
} from "./types.js";

const logger = createApiLogger("telegramTransport");

export async function parseTelegramJsonResponse(
	response: Response,
	method: string,
): Promise<unknown> {
	try {
		return await response.json();
	} catch (err: unknown) {
		logger.warn(
			{ err: safeLogError(err), method, status: response.status },
			`[telegramTransport] Failed to parse ${method} JSON response`,
		);
		return null;
	}
}

export function classifyTelegramError(status: number): TelegramTransportErrorClass {
	if (status === 429) return "rate_limited";
	if (status === 401) return "auth";
	if (status === 403) return "chat_blocked";
	if (status >= 400 && status < 500) return "bad_request";
	if (status >= 500) return "server";
	return "unknown";
}

export function retryAfterSecondsFromPayload(payload: unknown): number | null {
	if (!isPlainRecord(payload) || !isPlainRecord(payload.parameters)) {
		return null;
	}
	const retryAfter = payload.parameters.retry_after;
	return typeof retryAfter === "number" &&
		Number.isFinite(retryAfter) &&
		retryAfter >= 0
		? retryAfter
		: null;
}

export function telegramMessageIdFromPayload(payload: unknown): number | null {
	if (!isPlainRecord(payload) || !isPlainRecord(payload.result)) {
		return null;
	}
	const messageId = payload.result.message_id;
	return typeof messageId === "number" &&
		Number.isInteger(messageId) &&
		messageId >= 0
		? messageId
		: null;
}

/**
 * Получение информации о файле в Telegram Bot API (getFile).
 */
export async function getTelegramFile(
	input: GetTelegramFileInput,
): Promise<TelegramFileInfoResult> {
	const timeoutMs = Math.max(1000, Math.min(60_000, input.timeoutMs ?? 10_000));
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), timeoutMs);

	try {
		const response = await outboundCircuitBreakerRegistry.fetchWithCircuit(
			"telegram",
			`https://api.telegram.org/bot${input.botToken}/getFile?file_id=${encodeURIComponent(input.fileId)}`,
			{
				method: "GET",
				signal: controller.signal,
			},
			{ requestTimeoutMs: timeoutMs },
		);
		const rawPayload = await parseTelegramJsonResponse(response, "getFile");
		const data = isPlainRecord(rawPayload) ? rawPayload : null;
		const result = data && isPlainRecord(data.result) ? data.result : null;
		const filePath =
			result && typeof result.file_path === "string" ? result.file_path : null;
		const description =
			data && typeof data.description === "string" ? data.description : "";

		if (!response.ok || data?.ok !== true || !result || !filePath) {
			return {
				ok: false,
				error: description || `Не удалось получить файл: HTTP ${response.status}`,
			};
		}

		return {
			ok: true,
			fileId: typeof result.file_id === "string" ? result.file_id : input.fileId,
			fileUniqueId:
				typeof result.file_unique_id === "string" ? result.file_unique_id : "",
			fileSize: typeof result.file_size === "number" ? result.file_size : undefined,
			filePath,
		};
	} catch (err: unknown) {
		logger.warn(
			{ err: safeLogError(err), fileId: input.fileId },
			"[telegramTransport] getTelegramFile request failed",
		);
		return {
			ok: false,
			error: err instanceof Error ? err.message : "Сетевая ошибка при получении файла",
		};
	} finally {
		clearTimeout(timeout);
	}
}

/**
 * Скачивание файла из Telegram Bot API по полученному file_path.
 */
export async function downloadTelegramFile(
	input: DownloadTelegramFileInput,
): Promise<DownloadTelegramFileResult> {
	const timeoutMs = Math.max(1000, Math.min(120_000, input.timeoutMs ?? 30_000));
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), timeoutMs);

	try {
		const response = await outboundCircuitBreakerRegistry.fetchWithCircuit(
			"telegram",
			`https://api.telegram.org/file/bot${input.botToken}/${input.filePath}`,
			{
				method: "GET",
				signal: controller.signal,
			},
			{ requestTimeoutMs: timeoutMs },
		);

		if (!response.ok) {
			return {
				ok: false,
				error: `Не удалось скачать файл: HTTP ${response.status} ${response.statusText}`,
			};
		}

		const arrayBuffer = await response.arrayBuffer();
		const buffer = Buffer.from(arrayBuffer);
		const contentType = response.headers.get("content-type") || undefined;

		return {
			ok: true,
			buffer,
			contentType,
		};
	} catch (err: unknown) {
		logger.warn(
			{ err: safeLogError(err), filePath: input.filePath },
			"[telegramTransport] downloadTelegramFile request failed",
		);
		return {
			ok: false,
			error: err instanceof Error ? err.message : "Сетевая ошибка при скачивании файла",
		};
	} finally {
		clearTimeout(timeout);
	}
}

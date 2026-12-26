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
// Public Telegram Bot API getFile download limit (20 MB): https://core.telegram.org/bots/api#getfile
export const MAX_TELEGRAM_FILE_BYTES = 20 * 1024 * 1024;

function sanitizeTelegramFilePath(rawFilePath: string): string | null {
	if (
		!rawFilePath ||
		rawFilePath.startsWith("/") ||
		rawFilePath.includes("\\") ||
		rawFilePath.includes("?") ||
		rawFilePath.includes("#") ||
		rawFilePath.includes("://") ||
		/[\u0000-\u001f\u007f]/.test(rawFilePath)
	) {
		return null;
	}
	let decoded: string;
	try {
		decoded = decodeURIComponent(rawFilePath);
	} catch (decodeErr: unknown) {
		logger.warn(
			{ err: safeLogError(decodeErr) },
			"[telegramTransport] Rejected malformed percent-encoded Telegram file_path",
		);
		return null;
	}
	if (
		decoded.startsWith("/") ||
		decoded.includes("\\") ||
		decoded.includes("?") ||
		decoded.includes("#") ||
		decoded.includes("://") ||
		/[\u0000-\u001f\u007f]/.test(decoded)
	) {
		return null;
	}
	const segments = decoded.split("/");
	if (segments.some((seg) => !seg || seg === "." || seg === "..")) {
		return null;
	}
	return segments.map((seg) => encodeURIComponent(seg)).join("/");
}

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
			`https://api.telegram.org/bot${encodeURIComponent(input.botToken)}/getFile?file_id=${encodeURIComponent(input.fileId)}`,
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
	const safeFilePath = sanitizeTelegramFilePath(input.filePath);
	if (!safeFilePath) {
		return {
			ok: false,
			error: "Недопустимый путь файла Telegram.",
		};
	}

	const timeoutMs = Math.max(1000, Math.min(120_000, input.timeoutMs ?? 30_000));
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), timeoutMs);

	try {
		const response = await outboundCircuitBreakerRegistry.fetchWithCircuit(
			"telegram",
			`https://api.telegram.org/file/bot${encodeURIComponent(input.botToken)}/${safeFilePath}`,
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

		const contentLengthHeader = response.headers.get("content-length")?.trim();
		if (contentLengthHeader && /^\d+$/.test(contentLengthHeader)) {
			const declaredSize = Number(contentLengthHeader);
			if (Number.isFinite(declaredSize) && declaredSize > MAX_TELEGRAM_FILE_BYTES) {
				if (response.body) {
					await response.body.cancel().catch((cancelErr: unknown) => {
						logger.debug({ err: safeLogError(cancelErr) }, "[telegramTransport] Failed to cancel oversized stream");
					});
				}
				return {
					ok: false,
					error: "Размер файла Telegram превышает лимит 20 МБ.",
				};
			}
		}

		let buffer: Buffer;
		if (response.body) {
			const reader = response.body.getReader();
			const chunks: Buffer[] = [];
			let totalBytes = 0;
			try {
				while (true) {
					const { done, value } = await reader.read();
					if (done) break;
					if (!value) continue;
					totalBytes += value.byteLength;
					if (totalBytes > MAX_TELEGRAM_FILE_BYTES) {
						await reader.cancel("file_size_limit_exceeded").catch((cancelErr: unknown) => {
							logger.debug({ err: safeLogError(cancelErr) }, "[telegramTransport] Failed to cancel stream at 20MB limit");
						});
						return {
							ok: false,
							error: "Размер файла Telegram превышает лимит 20 МБ.",
						};
					}
					chunks.push(Buffer.from(value));
				}
			} finally {
				reader.releaseLock();
			}
			buffer = Buffer.concat(chunks, totalBytes);
		} else {
			const arrayBuffer = await response.arrayBuffer();
			if (arrayBuffer.byteLength > MAX_TELEGRAM_FILE_BYTES) {
				return {
					ok: false,
					error: "Размер файла Telegram превышает лимит 20 МБ.",
				};
			}
			buffer = Buffer.from(arrayBuffer);
		}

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

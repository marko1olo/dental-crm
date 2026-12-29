import { generateUuidV7 } from "@dental/shared";
import { HttpResponseError } from "../../../lib/apiResponseHandler";
import { denteClinicalMutationHeaders } from "../../../lib/denteRequestHeaders";
import {
	deleteScheduleClipboardItem,
	fetchScheduleClipboardItems,
	pasteScheduleClipboardItem,
} from "../../../services/scheduleApi";
import { logger } from "../../../utils/logger";
import type { ClipboardItem } from "./clipboardTypes";

function clipboardWriteHeaders(): Record<string, string> {
	return denteClinicalMutationHeaders({
		"Content-Type": "application/json",
		"Idempotency-Key": generateUuidV7(),
	});
}

function loadFailureText(status: number, serverMessage: string | null): string {
	if (serverMessage && /[а-яё]/i.test(serverMessage)) return serverMessage;
	if (status === 401 || status === 403) {
		return "Нет прав смотреть буфер расписания: доступ закрыт или истёк вход в программу.";
	}
	if (status === 404) return "Раздел буфера расписания не отвечает.";
	if (status >= 500) return "Сбой на сервере клиники: список буфера не собран.";
	return `Программа не смогла получить буфер расписания (ответ ${status}).`;
}

export async function fetchClipboardItems(
	headers: Record<string, string>,
	signal?: AbortSignal,
): Promise<{ items?: ClipboardItem[]; error?: string; aborted?: boolean }> {
	try {
		const items = await fetchScheduleClipboardItems({
			headers,
			...(signal ? { signal } : {}),
		});
		return { items };
	} catch (err: unknown) {
		if (
			signal?.aborted ||
			(typeof err === "object" && err !== null && "name" in err && err.name === "AbortError")
		) {
			return { aborted: true };
		}
		logger.warn("[clipboardApi] Failed to fetch schedule clipboard items:", err);
		if (err instanceof HttpResponseError) {
			return { error: loadFailureText(err.status, err.message) };
		}
		return {
			error:
				"Сервер клиники не ответил. Проверьте, что программа клиники запущена и есть сеть.",
		};
	}
}

export async function deleteClipboardItem(
	id: string,
): Promise<{ ok: boolean; error?: string }> {
	try {
		await deleteScheduleClipboardItem(id, { headers: clipboardWriteHeaders() });
		return { ok: true };
	} catch (err: unknown) {
		logger.warn("[clipboardApi] Failed to delete schedule clipboard item:", err);
		if (err instanceof HttpResponseError) {
			return { ok: false, error: err.message };
		}
		return { ok: false, error: "Сервер клиники не ответил. Запись в буфере не убрана." };
	}
}

export async function pasteClipboardItem(
	id: string,
	startsAtIso: string,
): Promise<{ ok: boolean; error?: string; dashboard?: unknown }> {
	try {
		const dashboard = await pasteScheduleClipboardItem(id, startsAtIso, {
			headers: clipboardWriteHeaders(),
		});
		return { ok: true, dashboard };
	} catch (err: unknown) {
		logger.warn("[clipboardApi] Failed to paste schedule clipboard item:", err);
		if (err instanceof HttpResponseError) {
			return { ok: false, error: err.message };
		}
		return {
			ok: false,
			error: "Сервер клиники не ответил. Приём из буфера не вставлен.",
		};
	}
}

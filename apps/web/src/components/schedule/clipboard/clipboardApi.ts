import { HttpResponseError } from "../../../lib/apiResponseHandler";
import {
	deleteScheduleClipboardItem,
	fetchScheduleClipboardItems,
	pasteScheduleClipboardItem,
} from "../../../services/scheduleApi";
import { logger } from "../../../utils/logger";
import type { ClipboardItem } from "./clipboardTypes";
import { clipboardWriteHeaders, loadFailureText } from "./clipboardUtils";

export async function fetchClipboardItems(
	headers: Record<string, string>,
): Promise<{ items?: ClipboardItem[]; error?: string }> {
	try {
		const items = await fetchScheduleClipboardItems({ headers });
		return { items };
	} catch (err: unknown) {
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

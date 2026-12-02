import { z } from "zod";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import { actionFailureToast } from "../../../lib/panelStateText";
import { logger } from "../../../utils/logger";
import { showToast } from "../../GlobalToast";
import type { ClipboardItem } from "./clipboardTypes";
import {
	clipboardWriteHeaders,
	loadFailureText,
	writeFailureText,
} from "./clipboardUtils";

const clipboardItemSchema = z.object({
	id: z.string(),
	patientId: z.string().nullable(),
	patientName: z.string(),
	doctorId: z.string().nullable(),
	doctorName: z.string(),
	serviceTitle: z.string(),
	durationMinutes: z.number(),
	copiedAt: z.string(),
});

export async function fetchClipboardItems(
	headers: Record<string, string>,
): Promise<{ items?: ClipboardItem[]; error?: string }> {
	let response: Response;
	try {
		response = await fetch("/api/schedule/clipboard-items", { headers });
	} catch (err: unknown) {
		logger.warn("[clipboardApi] Failed to fetch schedule clipboard items:", err);
		return {
			error:
				"Сервер клиники не ответил. Проверьте, что программа клиники запущена и есть сеть.",
		};
	}
	let rawPayload: unknown = null;
	try {
		rawPayload = await response.json();
	} catch (err) {
		logger.error("[Dente]", err);
		showToast(
			actionFailureToast(
				"Ответ с буфером расписания не прочитан",
				null,
			),
			"error",
		);
	}

	if (!response.ok) {
		const msg =
			isPlainRecord(rawPayload) && typeof rawPayload.message === "string"
				? rawPayload.message
				: null;
		return { error: loadFailureText(response.status, msg) };
	}
	const parsed = z.array(clipboardItemSchema).safeParse(rawPayload);
	if (!parsed.success) {
		return { error: "Сервер ответил, но списка буфера в ответе нет." };
	}
	return { items: parsed.data };
}

export async function deleteClipboardItem(
	id: string,
): Promise<{ ok: boolean; error?: string }> {
	let response: Response;
	try {
		response = await fetch(`/api/schedule/clipboard-items/${id}`, {
			method: "DELETE",
			headers: clipboardWriteHeaders(),
		});
	} catch (err: unknown) {
		logger.warn("[clipboardApi] Failed to delete schedule clipboard item:", err);
		return { ok: false, error: "Сервер клиники не ответил. Запись в буфере не убрана." };
	}
	if (!response.ok) {
		return { ok: false, error: await writeFailureText(response, "убрать запись из буфера") };
	}
	return { ok: true };
}

export async function pasteClipboardItem(
	id: string,
	startsAtIso: string,
): Promise<{ ok: boolean; error?: string; dashboard?: unknown }> {
	let response: Response;
	try {
		response = await fetch(`/api/schedule/clipboard-items/${id}/paste`, {
			method: "POST",
			headers: clipboardWriteHeaders(),
			body: JSON.stringify({ startsAt: startsAtIso }),
		});
	} catch (err: unknown) {
		logger.warn("[clipboardApi] Failed to paste schedule clipboard item:", err);
		return {
			ok: false,
			error: "Сервер клиники не ответил. Приём из буфера не вставлен.",
		};
	}
	if (!response.ok) {
		return {
			ok: false,
			error: await writeFailureText(response, "вставить приём из буфера"),
		};
	}
	let dashboard: unknown = null;
	try {
		dashboard = await response.json();
	} catch (err) {
		logger.error("[Dente]", err);
		showToast(
			actionFailureToast(
				"Ответ после вставки приёма не прочитан",
				null,
			),
			"error",
		);
	}
	return { ok: true, dashboard };
}

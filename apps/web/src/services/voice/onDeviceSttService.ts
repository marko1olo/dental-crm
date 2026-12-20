/**
 * @file apps/web/src/services/voice/onDeviceSttService.ts
 * @description Client bridge for Telegram-style On-Demand On-Device STT models
 * (`app_data/models/stt/`, SHA-256 verified weights + 4 GB low-spec awareness).
 */

import {
	onDeviceSttModelRuntimeStateSchema,
	onDeviceSttStatusResponseSchema,
	type OnDeviceSttModelRuntimeState,
	type OnDeviceSttStatusResponse,
} from "@dental/shared";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
	hasClinicalAuthToken,
} from "../../lib/denteRequestHeaders";
import { resolveApiUrl } from "../../lib/resolveApiUrl";
import { clientLogger } from "../logging/clientLogger";

function unwrapEnvelope(json: unknown): unknown {
	if (json && typeof json === "object" && "data" in json) {
		const inner = Reflect.get(json, "data");
		if (inner !== undefined) return inner;
	}
	return json;
}

export async function fetchOnDeviceSttStatus(): Promise<{
	readonly ok: boolean;
	readonly status: OnDeviceSttStatusResponse | null;
	readonly errorMessage: string | null;
}> {
	if (!hasClinicalAuthToken()) {
		return {
			ok: false,
			status: null,
			errorMessage: "Требуется авторизация для проверки локального голосового модуля.",
		};
	}

	try {
		const res = await fetch(resolveApiUrl("/api/speech/on-device/status"), {
			method: "GET",
			credentials: "include",
			headers: denteClinicalReadHeaders({ Accept: "application/json" }),
		});
		if (!res.ok) {
			clientLogger.warn(`[onDeviceSttService] on-device STT status HTTP ${res.status}`);
			return {
				ok: false,
				status: null,
				errorMessage: `Ошибка проверки локального модуля (${res.status})`,
			};
		}
		const rawJson: unknown = await res.json();
		const unwrapped = unwrapEnvelope(rawJson);
		const candidate =
			unwrapped && typeof unwrapped === "object" && "status" in unwrapped
				? Reflect.get(unwrapped, "status")
				: unwrapped;
		const parsed = onDeviceSttStatusResponseSchema.safeParse(candidate);
		if (!parsed.success) {
			return {
				ok: false,
				status: null,
				errorMessage: "Некорректный ответ статуса локальной речи.",
			};
		}
		return {
			ok: true,
			status: parsed.data,
			errorMessage: null,
		};
	} catch (err: unknown) {
		clientLogger.warn("[onDeviceSttService] Failed to fetch on-device STT status:", err);
		return {
			ok: false,
			status: null,
			errorMessage: "Локальный сервер недоступен для проверки модуля речи.",
		};
	}
}

export async function downloadOnDeviceSttModelClient(
	modelId: string,
	forceRedownload = false,
): Promise<{
	readonly ok: boolean;
	readonly model: OnDeviceSttModelRuntimeState | null;
	readonly errorMessage: string | null;
}> {
	if (!hasClinicalAuthToken()) {
		return {
			ok: false,
			model: null,
			errorMessage: "Требуется авторизация.",
		};
	}

	try {
		const res = await fetch(resolveApiUrl("/api/speech/on-device/download"), {
			method: "POST",
			credentials: "include",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				Accept: "application/json",
			}),
			body: JSON.stringify({ modelId, forceRedownload }),
		});
		const rawJson: unknown = await res.json();
		if (!res.ok) {
			const msg =
				rawJson && typeof rawJson === "object" && typeof Reflect.get(rawJson, "message") === "string"
					? String(Reflect.get(rawJson, "message"))
					: `Не удалось загрузить модуль (${res.status})`;
			return { ok: false, model: null, errorMessage: msg };
		}
		const unwrapped = unwrapEnvelope(rawJson);
		const candidate =
			unwrapped && typeof unwrapped === "object" && "model" in unwrapped
				? Reflect.get(unwrapped, "model")
				: unwrapped;
		const parsed = onDeviceSttModelRuntimeStateSchema.safeParse(candidate);
		if (!parsed.success) {
			return {
				ok: false,
				model: null,
				errorMessage: "Некорректный формат ответа загрузки модели.",
			};
		}
		return { ok: true, model: parsed.data, errorMessage: null };
	} catch (err: unknown) {
		clientLogger.warn("[onDeviceSttService] Failed to download on-device STT model:", err);
		return {
			ok: false,
			model: null,
			errorMessage: "Ошибка сети при загрузке голосового модуля.",
		};
	}
}

export async function deleteOnDeviceSttModelClient(
	modelId: string,
): Promise<{ readonly ok: boolean; readonly removed: boolean }> {
	if (!hasClinicalAuthToken()) {
		return { ok: false, removed: false };
	}
	try {
		const res = await fetch(
			resolveApiUrl(`/api/speech/on-device/models/${encodeURIComponent(modelId)}`),
			{
				method: "DELETE",
				credentials: "include",
				headers: denteClinicalMutationHeaders({ Accept: "application/json" }),
			},
		);
		if (!res.ok) {
			return { ok: false, removed: false };
		}
		const rawJson: unknown = await res.json();
		const unwrapped = unwrapEnvelope(rawJson);
		const removed = Boolean(
			unwrapped &&
				typeof unwrapped === "object" &&
				Reflect.get(unwrapped, "removed") === true,
		);
		return { ok: true, removed };
	} catch (err: unknown) {
		clientLogger.warn("[onDeviceSttService] Failed to delete on-device STT model:", err);
		return { ok: false, removed: false };
	}
}

export function isOnDeviceSttRunnable(
	status: OnDeviceSttStatusResponse | null,
): boolean {
	if (!status) return false;
	return status.models.some(
		(m) => m.status === "ready" && m.binaryAvailable,
	);
}

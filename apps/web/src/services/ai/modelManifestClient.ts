/**
 * @file apps/web/src/services/ai/modelManifestClient.ts
 * @description Client bridge for live ModelManifestV2 sync, browser `online` recovery sync,
 * and honest per-model availability diagnostics (zero API keys exposed to renderer).
 */

import {
	modelAvailabilitySummarySchema,
	modelManifestSyncResultSchema,
	type ModelAvailabilitySummary,
	type ModelManifestSyncRequest,
	type ModelManifestSyncResult,
} from "@dental/shared/ai/modelManifestContracts";
import {
	photoTriageResultSchema,
	type PhotoTriageResult,
} from "@dental/shared/ai/photoTriageContracts";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
	hasAuthenticatedSession,
} from "../../lib/denteRequestHeaders";
import { resolveApiUrl } from "../../lib/resolveApiUrl";
import { logger } from "../../utils/logger";

function unwrapEnvelope(json: unknown): unknown {
	if (json && typeof json === "object" && "data" in json) {
		const inner = Reflect.get(json, "data");
		if (inner !== undefined) return inner;
	}
	return json;
}

export async function fetchModelAvailabilitySummary(): Promise<{
	readonly ok: boolean;
	readonly availability: ModelAvailabilitySummary | null;
	readonly errorMessage: string | null;
}> {
	if (!hasAuthenticatedSession()) {
		return {
			ok: false,
			availability: null,
			errorMessage: "Требуется авторизация клиники для проверки статуса моделей.",
		};
	}

	try {
		const res = await fetch(resolveApiUrl("/api/ai/models/availability"), {
			method: "GET",
			credentials: "include",
			headers: denteClinicalReadHeaders({ Accept: "application/json" }),
		});
		if (!res.ok) {
			return {
				ok: false,
				availability: null,
				errorMessage: `Сервер вернул статус ${res.status}`,
			};
		}
		const rawJson: unknown = await res.json();
		const unwrapped = unwrapEnvelope(rawJson);
		const candidate =
			unwrapped && typeof unwrapped === "object" && "availability" in unwrapped
				? Reflect.get(unwrapped, "availability")
				: unwrapped;
		const parsed = modelAvailabilitySummarySchema.safeParse(candidate);
		if (!parsed.success) {
			return {
				ok: false,
				availability: null,
				errorMessage: "Некорректный формат статуса моделей от сервера.",
			};
		}
		return {
			ok: true,
			availability: parsed.data,
			errorMessage: null,
		};
	} catch (err: unknown) {
		logger.warn("[modelManifestClient] Failed to fetch model availability:", err);
		return {
			ok: false,
			availability: null,
			errorMessage: "Не удалось получить статус моделей (офлайн или сервер недоступен).",
		};
	}
}

export async function triggerModelManifestSync(
	request: Partial<ModelManifestSyncRequest> = {},
): Promise<{
	readonly ok: boolean;
	readonly result: ModelManifestSyncResult | null;
	readonly errorMessage: string | null;
}> {
	if (!hasAuthenticatedSession()) {
		return {
			ok: false,
			result: null,
			errorMessage: "Требуется авторизация клиники.",
		};
	}

	const payload: ModelManifestSyncRequest = {
		force: request.force ?? false,
		trigger: request.trigger ?? "manual",
		...(request.manifestEndpointUrl
			? { manifestEndpointUrl: request.manifestEndpointUrl }
			: {}),
	};

	try {
		const res = await fetch(resolveApiUrl("/api/ai/models/sync"), {
			method: "POST",
			credentials: "include",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				Accept: "application/json",
			}),
			body: JSON.stringify(payload),
		});
		if (!res.ok) {
			return {
				ok: false,
				result: null,
				errorMessage: `Ошибка синхронизации конфигурации (${res.status})`,
			};
		}
		const rawJson: unknown = await res.json();
		const unwrapped = unwrapEnvelope(rawJson);
		const candidate =
			unwrapped && typeof unwrapped === "object" && "syncResult" in unwrapped
				? Reflect.get(unwrapped, "syncResult")
				: unwrapped;
		const parsed = modelManifestSyncResultSchema.safeParse(candidate);
		if (!parsed.success) {
			return {
				ok: false,
				result: null,
				errorMessage: "Некорректный ответ синхронизации моделей.",
			};
		}
		return {
			ok: parsed.data.synced,
			result: parsed.data,
			errorMessage: parsed.data.errorMessage,
		};
	} catch (err: unknown) {
		logger.warn("[modelManifestClient] Manifest sync failed:", err);
		return {
			ok: false,
			result: null,
			errorMessage: "Нет подключения к сети для обновления списка моделей.",
		};
	}
}

export async function notifyClientOnlineRecovered(): Promise<void> {
	if (!hasAuthenticatedSession()) return;
	try {
		const res = await fetch(resolveApiUrl("/api/ai/models/network-online"), {
			method: "POST",
			credentials: "include",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				Accept: "application/json",
			}),
			body: JSON.stringify({}),
		});
		if (!res.ok) {
			logger.info(`[modelManifestClient] Online recovery notify status ${res.status}`);
		}
	} catch (err: unknown) {
		logger.info("[modelManifestClient] Online recovery manifest notify skipped:", err);
	}
}

export async function fetchSanitizedModelManifest(): Promise<{
	readonly ok: boolean;
	readonly manifest: Record<string, unknown> | null;
	readonly availability: ModelAvailabilitySummary | null;
}> {
	if (!hasAuthenticatedSession()) {
		return { ok: false, manifest: null, availability: null };
	}
	try {
		const res = await fetch(resolveApiUrl("/api/ai/model-manifest"), {
			method: "GET",
			credentials: "include",
			headers: denteClinicalReadHeaders({ Accept: "application/json" }),
		});
		if (!res.ok) {
			return { ok: false, manifest: null, availability: null };
		}
		const rawJson: unknown = await res.json();
		const unwrapped = unwrapEnvelope(rawJson);
		const manifestObj =
			unwrapped && typeof unwrapped === "object" && "manifest" in unwrapped
				? Reflect.get(unwrapped, "manifest")
				: null;
		const availCandidate =
			unwrapped && typeof unwrapped === "object" && "availability" in unwrapped
				? Reflect.get(unwrapped, "availability")
				: null;
		const availParsed = modelAvailabilitySummarySchema.safeParse(availCandidate);
		return {
			ok: availParsed.success,
			manifest:
				manifestObj && typeof manifestObj === "object" && !Array.isArray(manifestObj)
					? { ...manifestObj }
					: null,
			availability: availParsed.success ? availParsed.data : null,
		};
	} catch (err: unknown) {
		logger.warn("[modelManifestClient] Failed to fetch model manifest:", err);
		return { ok: false, manifest: null, availability: null };
	}
}

export async function requestPhotoTriageClassification(input: {
	readonly attachmentId: string;
	readonly patientId?: string | null | undefined;
	readonly token?: string | null | undefined;
	readonly currentSlotId?: string | undefined;
	readonly mimeType: string;
	readonly imageBase64: string;
}): Promise<{
	readonly ok: boolean;
	readonly triage: PhotoTriageResult | null;
	readonly errorMessage: string | null;
}> {
	if (!hasAuthenticatedSession()) {
		return { ok: false, triage: null, errorMessage: "Требуется авторизация." };
	}
	try {
		const res = await fetch(resolveApiUrl("/api/ai/photo-triage/classify"), {
			method: "POST",
			credentials: "include",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				Accept: "application/json",
			}),
			body: JSON.stringify(input),
		});
		if (!res.ok) {
			return {
				ok: false,
				triage: null,
				errorMessage: `Ошибка классификации снимка (${res.status})`,
			};
		}
		const rawJson: unknown = await res.json();
		const unwrapped = unwrapEnvelope(rawJson);
		const candidate =
			unwrapped && typeof unwrapped === "object" && "triage" in unwrapped
				? Reflect.get(unwrapped, "triage")
				: unwrapped;
		const parsed = photoTriageResultSchema.safeParse(candidate);
		if (!parsed.success) {
			return {
				ok: false,
				triage: null,
				errorMessage: "Некорректный формат классификации снимка.",
			};
		}
		return { ok: true, triage: parsed.data, errorMessage: null };
	} catch (err: unknown) {
		logger.warn("[modelManifestClient] Photo triage request failed:", err);
		return {
			ok: false,
			triage: null,
			errorMessage: "Сервис классификации временно недоступен.",
		};
	}
}

let onlineListenerRegistered = false;
let desktopOnlineUnsubscribe: (() => void) | null = null;

export function ensureBrowserOnlineManifestSyncWatcher(): () => void {
	if (typeof window === "undefined") {
		return () => {};
	}
	const handler = () => {
		void notifyClientOnlineRecovered();
	};
	if (!onlineListenerRegistered) {
		window.addEventListener("online", handler);
		const desktopBridge = Reflect.get(window, "denteDesktopNative");
		if (desktopBridge && typeof desktopBridge === "object") {
			const subscribe = Reflect.get(desktopBridge, "onNetworkOnlineRecovered");
			if (typeof subscribe === "function") {
				const unsub: unknown = Reflect.apply(subscribe, desktopBridge, [handler]);
				if (typeof unsub === "function") {
					desktopOnlineUnsubscribe = () => {
						Reflect.apply(unsub, undefined, []);
					};
				}
			}
		}
		onlineListenerRegistered = true;
	}
	return () => {
		window.removeEventListener("online", handler);
		desktopOnlineUnsubscribe?.();
		desktopOnlineUnsubscribe = null;
		onlineListenerRegistered = false;
	};
}

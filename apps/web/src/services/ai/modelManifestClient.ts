/**
 * @file apps/web/src/services/ai/modelManifestClient.ts
 * @description Client bridge for live ModelManifestV2 sync, browser `online` recovery sync,
 * and honest per-model availability diagnostics (zero API keys exposed to renderer).
 */

import { z } from "zod";
import { getSettingDefinition } from "@dental/shared";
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
import { unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
	extractStaffTokenClaims,
	hasAuthenticatedSession,
	isDemoRuntimeContext,
} from "../../lib/denteRequestHeaders";
import { readDenteStaffToken } from "../../lib/safeLocalStorage";
import { resolveApiUrl } from "../../lib/resolveApiUrl";
import { logger } from "../../utils/logger";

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
		const unwrapped = unwrapApiEnvelope(rawJson);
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
		const unwrapped = unwrapApiEnvelope(rawJson);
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

// Matches server SSOT `ROLE_PERMISSIONS` + alias resolution for `system.secrets.write`
// (`apps/api/src/routes/aiModelsSyncRoutes.ts`, `permissionMatrix.ts`, `permissionChecks.ts`).
const MODEL_MANIFEST_SYNC_ROLES = new Set<string>(["owner", "director", "system_admin"]);

export function canNotifyOnlineManifestRecovery(): boolean {
	if (!hasAuthenticatedSession() || isDemoRuntimeContext()) return false;
	const staffToken = readDenteStaffToken();
	if (!staffToken || staffToken.startsWith("demo-")) return false;
	const staffRole = extractStaffTokenClaims(staffToken).role;
	if (!staffRole) return false;
	return MODEL_MANIFEST_SYNC_ROLES.has(staffRole);
}

export async function notifyClientOnlineRecovered(): Promise<void> {
	if (!canNotifyOnlineManifestRecovery()) return;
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

export interface LiveModelManifestOption {
	readonly id: string;
	readonly provider: string;
	readonly label: string;
	readonly note: string;
	readonly slot: string;
	readonly deprecated?: boolean | undefined;
}

const SLOT_HUMAN_NOTES: Readonly<Record<string, string>> = {
	chairside_fast: "Быстрый отклик у кресла",
	clinical_reasoning: "Клинический разбор и протоколы",
	clinical_vision: "Анализ снимков",
	flagship_vision_critic: "Углублённый разбор снимков",
	photo_triage_vision: "Классификация фото",
	rf_chairside_fast: "Локальный контур РФ",
	rf_clinical_vision: "Анализ снимков в контуре РФ",
	stt_cloud_live: "Потоковая диктовка",
	stt_local_on_device: "Диктовка на устройстве",
};

const liveModelSlotLooseSchema = z
	.object({
		models: z.array(z.string().min(1)).catch([]),
		provider: z.string().min(1).catch("custom"),
		deprecatedModels: z.array(z.string().min(1)).optional().catch(undefined),
	})
	.passthrough();

const liveModelManifestLooseSchema = z
	.object({
		manifestVersion: z.number().optional().catch(undefined),
		manifestSeq: z.number().optional().catch(undefined),
		slots: z.record(z.string(), liveModelSlotLooseSchema).optional().catch(undefined),
	})
	.passthrough();

const liveAvailabilityEntryLooseSchema = z
	.object({
		slot: z.string().min(1),
		modelId: z.string().min(1),
		provider: z.string().min(1).catch("custom"),
		status: z.string().min(1).catch("ready"),
		reason: z.string().optional().catch(undefined),
		userMessageRu: z.string().optional().catch(undefined),
	})
	.passthrough();

const liveAvailabilityLooseSchema = z
	.object({
		activeSlots: z.array(liveAvailabilityEntryLooseSchema).optional().catch(undefined),
		unavailableModels: z.array(liveAvailabilityEntryLooseSchema).optional().catch(undefined),
	})
	.passthrough();

function isVoiceOrSpeechSlot(slotKey: string): boolean {
	return slotKey.startsWith("stt_") || slotKey.startsWith("tts_");
}

function formatSlotNote(slotKey: string, existing?: string): string {
	const mapped = SLOT_HUMAN_NOTES[slotKey];
	if (mapped) return mapped;
	if (existing && existing.trim().length > 0) return existing;
	return "Профиль сервера";
}

/**
 * Forward-compatible extractor for `GET /api/ai/model-manifest`.
 * Never throws or drops valid models when the server adds new tiers, providers, or fields.
 */
export function extractManifestModelOptions(
	manifest: Record<string, unknown> | null | undefined,
	availability?: Record<string, unknown> | null | undefined,
): LiveModelManifestOption[] {
	const result: LiveModelManifestOption[] = [];
	const seen = new Set<string>();
	const deprecatedByModel = new Set<string>();
	const unavailableReasons = new Map<string, string>();

	if (availability) {
		const parsedAvail = liveAvailabilityLooseSchema.safeParse(availability);
		if (parsedAvail.success) {
			for (const entry of parsedAvail.data.unavailableModels ?? []) {
				if (entry.reason === "deprecated_404_410") {
					deprecatedByModel.add(`${entry.provider}::${entry.modelId}`);
				} else if (entry.userMessageRu) {
					unavailableReasons.set(`${entry.provider}::${entry.modelId}`, entry.userMessageRu);
				}
			}
			for (const entry of parsedAvail.data.activeSlots ?? []) {
				if (isVoiceOrSpeechSlot(entry.slot)) continue;
				const key = `${entry.provider}::${entry.modelId}`;
				if (seen.has(key) || deprecatedByModel.has(key)) continue;
				seen.add(key);
				result.push({
					id: entry.modelId,
					provider: entry.provider,
					label: entry.modelId,
					note: formatSlotNote(entry.slot, unavailableReasons.get(key)),
					slot: entry.slot,
				});
			}
		}
	}

	if (manifest) {
		const parsedManifest = liveModelManifestLooseSchema.safeParse(manifest);
		if (parsedManifest.success && parsedManifest.data.slots) {
			for (const [slotKey, slotDef] of Object.entries(parsedManifest.data.slots)) {
				if (isVoiceOrSpeechSlot(slotKey)) continue;
				const slotDeprecated = new Set(slotDef.deprecatedModels ?? []);
				for (const modelId of slotDef.models) {
					const key = `${slotDef.provider}::${modelId}`;
					if (slotDeprecated.has(modelId) || deprecatedByModel.has(key) || seen.has(key)) {
						continue;
					}
					seen.add(key);
					result.push({
						id: modelId,
						provider: slotDef.provider,
						label: modelId,
						note: formatSlotNote(slotKey, unavailableReasons.get(key)),
						slot: slotKey,
					});
				}
			}
		}
	}

	return result;
}

export interface LiveSttProviderOption {
	readonly id: string;
	readonly label: string;
}

const KNOWN_STT_PROVIDER_LABELS: Readonly<Record<string, string>> = {
	groq_whisper: "Облачное распознавание речи (Groq)",
	openai_transcribe: "Облачное распознавание речи (OpenAI)",
	deepgram_streaming: "Потоковое распознавание речи (Deepgram)",
	cloudflare_whisper: "Облачное распознавание речи (Cloudflare)",
};

const liveThirdPartySttLooseSchema = z
	.record(z.string().min(1), z.unknown())
	.optional();

const liveManifestSttLooseSchema = z
	.object({
		thirdPartyStt: liveThirdPartySttLooseSchema,
		slots: z.record(z.string(), liveModelSlotLooseSchema).optional().catch(undefined),
	})
	.passthrough();

/**
 * Forward-compatible extractor for server-supported STT providers from `GET /api/ai/model-manifest`.
 * Pulls keys from `thirdPartyStt` (and any non-default `slots.stt_cloud_live.provider`) without
 * leaking VAD detectors or Electron-only ONNX package IDs into the server provider selector.
 */
export function extractManifestSttProviderOptions(
	manifest: Record<string, unknown> | null | undefined,
): LiveSttProviderOption[] {
	if (!manifest) return [];
	const parsed = liveManifestSttLooseSchema.safeParse(manifest);
	if (!parsed.success) {
		logger.warn(
			"[modelManifestClient] Invalid manifest shape while extracting STT providers:",
			parsed.error.issues,
		);
		return [];
	}
	const idSchema = getSettingDefinition("ai.voice.stt_provider")?.schema;
	const result: LiveSttProviderOption[] = [];
	const seen = new Set<string>();
	const pushOption = (rawId: string) => {
		const id = rawId.trim().toLowerCase();
		if (!id || seen.has(id)) return;
		if (idSchema) {
			const idCheck = idSchema.safeParse(id);
			if (!idCheck.success) {
				logger.warn(
					`[modelManifestClient] Skipping invalid STT provider id "${id}":`,
					idCheck.error.issues,
				);
				return;
			}
		}
		seen.add(id);
		result.push({
			id,
			label: KNOWN_STT_PROVIDER_LABELS[id] ?? `Серверный профиль (${id})`,
		});
	};
	if (parsed.data.thirdPartyStt) {
		for (const key of Object.keys(parsed.data.thirdPartyStt)) {
			pushOption(key);
		}
	}
	const cloudSlotProvider = parsed.data.slots?.stt_cloud_live?.provider?.trim().toLowerCase();
	if (cloudSlotProvider && cloudSlotProvider !== "gemini" && cloudSlotProvider !== "custom") {
		pushOption(cloudSlotProvider);
	}
	return result;
}

export interface ParsedLiveModelManifest {
	readonly ok: boolean;
	readonly manifest: Record<string, unknown> | null;
	readonly availability: ModelAvailabilitySummary | null;
	readonly models: readonly LiveModelManifestOption[];
	readonly sttProviders: readonly LiveSttProviderOption[];
}

export function parseLiveModelManifestResponse(
	rawJson: unknown,
	options?: { readonly alreadyUnwrapped?: boolean | undefined },
): ParsedLiveModelManifest {
	const unwrapped = options?.alreadyUnwrapped ? rawJson : unwrapApiEnvelope(rawJson);
	const unwrappedRec =
		unwrapped && typeof unwrapped === "object" && !Array.isArray(unwrapped)
			? Object.fromEntries(Object.entries(unwrapped))
			: null;
	const manifestObj = unwrappedRec ? unwrappedRec.manifest : null;
	const manifest =
		manifestObj && typeof manifestObj === "object" && !Array.isArray(manifestObj)
			? Object.fromEntries(Object.entries(manifestObj))
			: null;
	const availCandidate = unwrappedRec ? unwrappedRec.availability : null;
	const availRecord =
		availCandidate && typeof availCandidate === "object" && !Array.isArray(availCandidate)
			? Object.fromEntries(Object.entries(availCandidate))
			: null;
	const strictAvail = modelAvailabilitySummarySchema.safeParse(availCandidate);
	let availability: ModelAvailabilitySummary | null = null;
	if (strictAvail.success) {
		availability = strictAvail.data;
	} else if (availCandidate !== null && availCandidate !== undefined) {
		logger.warn(
			"[modelManifestClient] Availability payload deviated from strict schema; continuing with forward-compatible loose model list:",
			strictAvail.error.issues,
		);
	}
	const models = extractManifestModelOptions(manifest, availRecord);
	const sttProviders = extractManifestSttProviderOptions(manifest);
	const hasAnyData = manifest !== null || availRecord !== null;
	return {
		ok: hasAnyData,
		manifest,
		availability,
		models,
		sttProviders,
	};
}

export async function fetchSanitizedModelManifest(options?: {
	readonly signal?: AbortSignal | undefined;
	readonly ifNoneMatch?: string | undefined;
}): Promise<{
	readonly ok: boolean;
	readonly notModified?: boolean | undefined;
	readonly etag?: string | null | undefined;
	readonly manifest: Record<string, unknown> | null;
	readonly availability: ModelAvailabilitySummary | null;
	readonly models: readonly LiveModelManifestOption[];
	readonly sttProviders: readonly LiveSttProviderOption[];
	readonly errorMessage?: string | null | undefined;
}> {
	if (!hasAuthenticatedSession()) {
		return {
			ok: false,
			manifest: null,
			availability: null,
			models: [],
			sttProviders: [],
			errorMessage: "Войдите в профиль клиники, чтобы загрузить актуальный список моделей.",
		};
	}
	try {
		const extraHeaders: Record<string, string> = { Accept: "application/json" };
		if (options?.ifNoneMatch) {
			extraHeaders["If-None-Match"] = options.ifNoneMatch;
		}
		const res = await fetch(resolveApiUrl("/api/ai/model-manifest"), {
			method: "GET",
			credentials: "include",
			headers: denteClinicalReadHeaders(extraHeaders),
			...(options?.signal ? { signal: options.signal } : {}),
		});
		const etag = res.headers?.get("etag") ?? null;
		if (res.status === 304) {
			return {
				ok: true,
				notModified: true,
				etag,
				manifest: null,
				availability: null,
				models: [],
				sttProviders: [],
				errorMessage: null,
			};
		}
		if (!res.ok) {
			return {
				ok: false,
				etag,
				manifest: null,
				availability: null,
				models: [],
				sttProviders: [],
				errorMessage:
					res.status === 429
						? "Слишком много запросов к серверу. Повторите попытку чуть позже."
						: `Не удалось получить список моделей (${res.status}). Можно указать идентификатор вручную.`,
			};
		}
		const rawJson: unknown = await res.json();
		const unwrapped = unwrapApiEnvelope(rawJson);
		const parsed = parseLiveModelManifestResponse(unwrapped, { alreadyUnwrapped: true });
		return {
			ok: parsed.ok,
			etag,
			manifest: parsed.manifest,
			availability: parsed.availability,
			models: parsed.models,
			sttProviders: parsed.sttProviders,
			errorMessage: parsed.ok
				? null
				: "Сервер вернул неожиданный формат списка моделей. Можно указать идентификатор вручную.",
		};
	} catch (err: unknown) {
		if (options?.signal?.aborted) {
			return {
				ok: false,
				manifest: null,
				availability: null,
				models: [],
				sttProviders: [],
				errorMessage: null,
			};
		}
		logger.warn("[modelManifestClient] Failed to fetch model manifest:", err);
		return {
			ok: false,
			manifest: null,
			availability: null,
			models: [],
			sttProviders: [],
			errorMessage: "Нет связи с сервером. Можно указать идентификатор модели вручную или повторить попытку.",
		};
	}
}

export async function requestPhotoTriageClassification(input: {
	readonly attachmentId: string;
	readonly patientId?: string | null | undefined;
	readonly token?: string | null | undefined;
	readonly currentSlotId?: string | undefined;
	readonly mimeType: string;
	readonly imageBase64: string;
	readonly signal?: AbortSignal | undefined;
}): Promise<{
	readonly ok: boolean;
	readonly triage: PhotoTriageResult | null;
	readonly errorMessage: string | null;
}> {
	if (!hasAuthenticatedSession()) {
		return { ok: false, triage: null, errorMessage: "Требуется авторизация." };
	}
	const { signal, ...payload } = input;
	try {
		const res = await fetch(resolveApiUrl("/api/ai/photo-triage/classify"), {
			method: "POST",
			credentials: "include",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				Accept: "application/json",
			}),
			body: JSON.stringify(payload),
			...(signal ? { signal } : {}),
		});
		if (!res.ok) {
			return {
				ok: false,
				triage: null,
				errorMessage: `Ошибка классификации снимка (${res.status})`,
			};
		}
		const rawJson: unknown = await res.json();
		const unwrapped = unwrapApiEnvelope(rawJson);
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

let onlineWatcherRefCount = 0;
let onlineWatcherHandler: (() => void) | null = null;
let desktopOnlineUnsubscribe: (() => void) | null = null;

export function ensureBrowserOnlineManifestSyncWatcher(): () => void {
	if (typeof window === "undefined") {
		return () => {};
	}
	if (onlineWatcherRefCount === 0) {
		const handler = () => {
			void notifyClientOnlineRecovered();
		};
		onlineWatcherHandler = handler;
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
	}
	onlineWatcherRefCount += 1;
	let disposed = false;
	return () => {
		if (disposed) return;
		disposed = true;
		onlineWatcherRefCount = Math.max(0, onlineWatcherRefCount - 1);
		if (onlineWatcherRefCount === 0) {
			if (onlineWatcherHandler) {
				window.removeEventListener("online", onlineWatcherHandler);
				onlineWatcherHandler = null;
			}
			desktopOnlineUnsubscribe?.();
			desktopOnlineUnsubscribe = null;
		}
	};
}

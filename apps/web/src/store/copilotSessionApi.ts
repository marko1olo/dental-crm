/**
 * @file copilotSessionApi.ts
 * @description REST API client for DENTE AI Copilot dialogue sessions, messages,
 * keyset event deltas, and remote run stop (08S-SYNC).
 */

import {
	deltaSyncResponseSchema,
	generateUuidV7,
	normalizeLegacyRuntimeMode,
	type DeltaSyncResponse,
	type RuntimeMode,
} from "@dental/shared";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
	hasClinicalAuthToken,
} from "../lib/denteRequestHeaders";
import { resolveApiOrigin, resolveApiUrl } from "../lib/resolveApiUrl";
import { showToast } from "../components/GlobalToast";
import { clientLogger, logger } from "../utils/logger";
import type { CopilotThread, AiMemoryFact } from "./copilotStore";

export interface CopilotSessionRequestMeta {
	readonly idempotencyKey?: string | undefined;
	readonly deviceId?: string | undefined;
	readonly runtimeMode?: RuntimeMode | undefined;
	readonly silentToast?: boolean | undefined;
	readonly signal?: AbortSignal | undefined;
}

function buildOptionalSyncHeaders(meta?: CopilotSessionRequestMeta): Record<string, string> {
	const headers: Record<string, string> = {};
	if (meta?.deviceId) headers["x-device-id"] = meta.deviceId;
	if (meta?.runtimeMode) headers["x-agent-runtime"] = meta.runtimeMode;
	return headers;
}

export function generateSessionUuid(): string {
	return generateUuidV7();
}

export function isSessionUuid(id: string): boolean {
	return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}

function getReadAuthHeaders(): Record<string, string> {
	return denteClinicalReadHeaders({
		Accept: "application/json",
	});
}

function getMutationAuthHeaders(): Record<string, string> {
	return denteClinicalMutationHeaders({
		"Content-Type": "application/json",
	});
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readProp(obj: unknown, key: string): unknown {
	if (!isRecord(obj)) return undefined;
	return Reflect.get(obj, key);
}

function unwrapEnvelope(json: unknown): unknown {
	if (isRecord(json) && "data" in json) {
		const inner = readProp(json, "data");
		if (inner !== undefined) return inner;
	}
	return json;
}

function normalizeMemoryCategory(rawCategory: unknown): AiMemoryFact["category"] {
	switch (rawCategory) {
		case "materials":
		case "anesthesia":
		case "protocols":
		case "equipment":
		case "diagnosis":
		case "custom":
			return rawCategory;
		default:
			return "custom";
	}
}

function parseMemoryFact(item: unknown): AiMemoryFact | null {
	if (!isRecord(item)) return null;
	const id = readProp(item, "id");
	const fact = readProp(item, "fact");
	if (typeof id !== "string" || typeof fact !== "string") return null;
	const category = normalizeMemoryCategory(readProp(item, "category"));
	const rawCreatedAt = readProp(item, "createdAt");
	const createdAt = typeof rawCreatedAt === "string" ? rawCreatedAt : "";
	return { id, category, fact, createdAt };
}

export async function fetchRemoteSessions(params?: { patientId?: string; q?: string }): Promise<CopilotThread[] | null> {
	if (!hasClinicalAuthToken()) return null;
	try {
		const url = new URL("/api/agent/sessions", resolveApiOrigin());
		if (params?.patientId) url.searchParams.set("patientId", params.patientId);
		if (params?.q) url.searchParams.set("q", params.q);

		const res = await fetch(url.toString(), {
			method: "GET",
			credentials: "include",
			headers: getReadAuthHeaders(),
		});

		if (!res.ok) {
			clientLogger.warn(`[copilotSessionApi] fetchRemoteSessions HTTP ${res.status}`);
			return null;
		}
		const rawJson: unknown = await res.json();
		const unwrapped = unwrapEnvelope(rawJson);
		const unwrappedSessions = readProp(unwrapped, "sessions");
		const rootSessions = readProp(rawJson, "sessions");
		const rawSessions = Array.isArray(unwrapped)
			? unwrapped
			: Array.isArray(unwrappedSessions)
				? unwrappedSessions
				: Array.isArray(rootSessions)
					? rootSessions
					: null;
		if (!rawSessions) {
			clientLogger.warn("[copilotSessionApi] fetchRemoteSessions returned unexpected payload shape");
			return null;
		}

		return rawSessions.map(mapRawSessionRecordToThread);
	} catch (err) {
		logger.error("[copilotSessionApi] fetchRemoteSessions failed:", err);
		return null;
	}
}

function mapRawSessionRecordToThread(s: unknown): CopilotThread {
	const rawId = readProp(s, "id");
	const rawTitle = readProp(s, "title");
	const rawSummary = readProp(s, "summary");
	const rawPinned = readProp(s, "pinned");
	const rawLastSeq = readProp(s, "lastSeq");
	const rawHlcTs = readProp(s, "hlcTs");
	const rawRunStatus = readProp(s, "runStatus");
	const rawActiveRunId = readProp(s, "activeRunId");
	const rawLastRuntimeMode = readProp(s, "lastRuntimeMode");
	const rawTaintedLabels = readProp(s, "taintedLabels");
	const rawUpdatedAt = readProp(s, "updatedAt");
	const rawCreatedAt = readProp(s, "createdAt");
	const rawPatientId = readProp(s, "patientId");
	const rawPatientName = readProp(s, "patientName");
	const rawMessageCount = readProp(s, "messageCount");

	const id = typeof rawId === "string" ? rawId : "";
	const title =
		(typeof rawTitle === "string" && rawTitle) ||
		(typeof rawSummary === "string" && rawSummary) ||
		"Клинический диалог";
	const updatedAtIso = typeof rawUpdatedAt === "string" ? rawUpdatedAt : undefined;
	const updatedAt = updatedAtIso
		? new Date(updatedAtIso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
		: "Только что";
	const createdAt = typeof rawCreatedAt === "string" ? rawCreatedAt : new Date().toISOString();
	const patientId = typeof rawPatientId === "string" ? rawPatientId : undefined;
	const patientName = typeof rawPatientName === "string" ? rawPatientName : (patientId ? "Пациент" : undefined);
	const messageCount = typeof rawMessageCount === "number" ? rawMessageCount : 0;
	const pinned = typeof rawPinned === "boolean" ? rawPinned : undefined;
	const lastSeq =
		typeof rawLastSeq === "number" && Number.isFinite(rawLastSeq) ? Math.max(0, Math.trunc(rawLastSeq)) : undefined;
	const hlcTs = typeof rawHlcTs === "string" && rawHlcTs ? rawHlcTs : undefined;
	const runStatus = typeof rawRunStatus === "string" && rawRunStatus ? rawRunStatus : undefined;
	const activeRunId =
		typeof rawActiveRunId === "string" ? rawActiveRunId : rawActiveRunId === null ? null : undefined;
	const lastRuntimeMode =
		typeof rawLastRuntimeMode === "string" && rawLastRuntimeMode.trim().length > 0
			? normalizeLegacyRuntimeMode(rawLastRuntimeMode)
			: undefined;
	const taintedLabels = Array.isArray(rawTaintedLabels)
		? rawTaintedLabels.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
		: undefined;
	return {
		id,
		title,
		updatedAt,
		...(updatedAtIso !== undefined ? { updatedAtIso } : {}),
		createdAt,
		messageCount,
		...(pinned !== undefined ? { pinned } : {}),
		...(lastSeq !== undefined ? { lastSeq } : {}),
		...(hlcTs !== undefined ? { hlcTs } : {}),
		...(runStatus !== undefined ? { runStatus } : {}),
		...(activeRunId !== undefined ? { activeRunId } : {}),
		...(lastRuntimeMode !== undefined ? { lastRuntimeMode } : {}),
		...(taintedLabels !== undefined ? { taintedLabels } : {}),
		...(patientId !== undefined ? { patientId } : {}),
		...(patientName !== undefined ? { patientName } : {}),
	};
}

export type CopilotSessionByIdFetchResult =
	| { readonly status: "ok"; readonly thread: CopilotThread }
	| { readonly status: "not_found"; readonly thread: null }
	| { readonly status: "error"; readonly thread: null };

export async function fetchRemoteSessionByIdWithStatus(
	id: string,
	meta?: CopilotSessionRequestMeta,
): Promise<CopilotSessionByIdFetchResult> {
	if (!isSessionUuid(id) || !hasClinicalAuthToken()) {
		return { status: "error", thread: null };
	}
	try {
		const res = await fetch(resolveApiUrl(`/api/agent/sessions/${encodeURIComponent(id)}`), {
			method: "GET",
			credentials: "include",
			signal: meta?.signal ?? null,
			headers: { ...getReadAuthHeaders(), ...buildOptionalSyncHeaders(meta) },
		});
		if (res.status === 404) {
			clientLogger.warn(`[copilotSessionApi] fetchRemoteSessionById HTTP 404 (session removed): ${id}`);
			return { status: "not_found", thread: null };
		}
		if (!res.ok) {
			clientLogger.warn(`[copilotSessionApi] fetchRemoteSessionById HTTP ${res.status}`);
			return { status: "error", thread: null };
		}
		const rawJson: unknown = await res.json();
		const unwrapped = unwrapEnvelope(rawJson);
		const candidate = unwrapped && typeof unwrapped === "object" ? unwrapped : rawJson;
		const parsed = mapRawSessionRecordToThread(candidate);
		if (!parsed.id) {
			return { status: "error", thread: null };
		}
		return { status: "ok", thread: parsed };
	} catch (err) {
		logger.error("[copilotSessionApi] fetchRemoteSessionById failed:", err);
		return { status: "error", thread: null };
	}
}

export async function fetchRemoteSessionById(
	id: string,
	meta?: CopilotSessionRequestMeta,
): Promise<CopilotThread | null> {
	const result = await fetchRemoteSessionByIdWithStatus(id, meta);
	return result.status === "ok" ? result.thread : null;
}

export async function createRemoteSession(payload: {
	id: string;
	patientId?: string | null;
	activeView?: string;
	summary?: string;
	title?: string;
	pinned?: boolean;
	hlcTs?: string;
	deviceId?: string;
	runtimeMode?: RuntimeMode;
}, meta?: CopilotSessionRequestMeta): Promise<boolean> {
	if (!isSessionUuid(payload.id) || !hasClinicalAuthToken()) return false;
	try {
		const res = await fetch(resolveApiUrl("/api/agent/sessions"), {
			method: "POST",
			credentials: "include",
			signal: meta?.signal ?? null,
			headers: {
				...getMutationAuthHeaders(),
				...buildOptionalSyncHeaders(meta),
				"Idempotency-Key": meta?.idempotencyKey ?? generateUuidV7(),
			},
			body: JSON.stringify(payload),
		});
		if (!res.ok) {
			logger.error(`[copilotSessionApi] createRemoteSession HTTP ${res.status}`);
			if (!meta?.silentToast) {
				showToast("Не удалось сохранить сессию ассистента на сервере", "error");
			}
			return false;
		}
		return true;
	} catch (err) {
		logger.error("[copilotSessionApi] createRemoteSession failed:", err);
		if (!meta?.silentToast) {
			showToast("Не удалось создать сессию ассистента на сервере", "error");
		}
		return false;
	}
}

export type CopilotSessionMutationStatus = "ok" | "not_found" | "error";

export async function updateRemoteSessionWithStatus(id: string, patch: {
	summary?: string;
	title?: string;
	pinned?: boolean;
	archivedAt?: string | null;
	pendingDraftJson?: Record<string, unknown> | null;
	hlcTs?: string;
	deviceId?: string;
	runtimeMode?: RuntimeMode;
	patientId?: string | null;
	activeView?: string;
}, meta?: CopilotSessionRequestMeta): Promise<CopilotSessionMutationStatus> {
	if (!isSessionUuid(id) || !hasClinicalAuthToken()) return "error";
	try {
		const res = await fetch(resolveApiUrl(`/api/agent/sessions/${encodeURIComponent(id)}`), {
			method: "PATCH",
			credentials: "include",
			signal: meta?.signal ?? null,
			headers: {
				...getMutationAuthHeaders(),
				...buildOptionalSyncHeaders(meta),
				"Idempotency-Key": meta?.idempotencyKey ?? generateUuidV7(),
			},
			body: JSON.stringify(patch),
		});
		if (res.status === 404) {
			clientLogger.warn(`[copilotSessionApi] updateRemoteSession HTTP 404 (session removed): ${id}`);
			return "not_found";
		}
		if (!res.ok) {
			logger.error(`[copilotSessionApi] updateRemoteSession HTTP ${res.status}`);
			if (!meta?.silentToast) {
				showToast("Не удалось обновить сессию ассистента на сервере", "error");
			}
			return "error";
		}
		return "ok";
	} catch (err) {
		logger.error("[copilotSessionApi] updateRemoteSession failed:", err);
		if (!meta?.silentToast) {
			showToast("Не удалось обновить сессию ассистента на сервере", "error");
		}
		return "error";
	}
}

export async function updateRemoteSession(id: string, patch: {
	summary?: string;
	title?: string;
	pinned?: boolean;
	archivedAt?: string | null;
	pendingDraftJson?: Record<string, unknown> | null;
	hlcTs?: string;
	deviceId?: string;
	runtimeMode?: RuntimeMode;
	patientId?: string | null;
	activeView?: string;
}, meta?: CopilotSessionRequestMeta): Promise<boolean> {
	return (await updateRemoteSessionWithStatus(id, patch, meta)) === "ok";
}

export async function deleteRemoteSession(
	id: string,
	meta?: CopilotSessionRequestMeta,
): Promise<boolean> {
	if (!isSessionUuid(id) || !hasClinicalAuthToken()) return false;
	try {
		const res = await fetch(resolveApiUrl(`/api/agent/sessions/${encodeURIComponent(id)}`), {
			method: "DELETE",
			credentials: "include",
			signal: meta?.signal ?? null,
			headers: {
				...getMutationAuthHeaders(),
				...buildOptionalSyncHeaders(meta),
				"Idempotency-Key": meta?.idempotencyKey ?? generateUuidV7(),
			},
		});
		if (!res.ok) {
			logger.error(`[copilotSessionApi] deleteRemoteSession HTTP ${res.status}`);
			if (!meta?.silentToast) {
				showToast("Не удалось удалить сессию ассистента на сервере", "error");
			}
			return false;
		}
		return true;
	} catch (err) {
		logger.error("[copilotSessionApi] deleteRemoteSession failed:", err);
		if (!meta?.silentToast) {
			showToast("Не удалось удалить сессию ассистента на сервере", "error");
		}
		return false;
	}
}

export type CopilotSessionEventsFetchResult =
	| { readonly status: "ok"; readonly data: DeltaSyncResponse }
	| { readonly status: "not_found" }
	| { readonly status: "error" };

export async function fetchCopilotSessionEventsWithStatus(
	sessionId: string,
	afterSeq = 0,
	options?: { readonly limit?: number | undefined; readonly signal?: AbortSignal | undefined },
): Promise<CopilotSessionEventsFetchResult> {
	if (!isSessionUuid(sessionId) || !hasClinicalAuthToken()) return { status: "error" };
	try {
		const query = new URLSearchParams();
		query.set("afterSeq", String(Math.max(0, Math.trunc(afterSeq))));
		if (options?.limit !== undefined) {
			query.set("limit", String(Math.min(500, Math.max(1, Math.trunc(options.limit)))));
		}
		const res = await fetch(
			resolveApiUrl(`/api/agent/sessions/${encodeURIComponent(sessionId)}/events?${query.toString()}`),
			{
				method: "GET",
				credentials: "include",
				signal: options?.signal ?? null,
				headers: getReadAuthHeaders(),
			},
		);
		if (res.status === 404) {
			return { status: "not_found" };
		}
		if (!res.ok) {
			clientLogger.warn(`[copilotSessionApi] fetchCopilotSessionEvents HTTP ${res.status}`);
			return { status: "error" };
		}
		const rawJson: unknown = await res.json();
		const unwrapped = unwrapEnvelope(rawJson);
		const candidate = deltaSyncResponseSchema.safeParse(unwrapped);
		if (candidate.success) {
			return { status: "ok", data: candidate.data };
		}
		const rootParsed = deltaSyncResponseSchema.safeParse({
			sessionId: readProp(rawJson, "sessionId"),
			events: readProp(rawJson, "events"),
			latestSeq: readProp(rawJson, "latestSeq"),
			hasMore: readProp(rawJson, "hasMore"),
			nextAfterSeq: readProp(rawJson, "nextAfterSeq"),
			tombstoned: readProp(rawJson, "tombstoned") ?? false,
			...(readProp(rawJson, "tombstoneHlcTs") !== undefined
				? { tombstoneHlcTs: readProp(rawJson, "tombstoneHlcTs") }
				: {}),
			serverTimeIso: readProp(rawJson, "serverTimeIso"),
		});
		if (rootParsed.success) {
			return { status: "ok", data: rootParsed.data };
		}
		clientLogger.warn("[copilotSessionApi] fetchCopilotSessionEvents returned invalid delta schema");
		return { status: "error" };
	} catch (err) {
		logger.warn("[copilotSessionApi] fetchCopilotSessionEvents failed:", err);
		return { status: "error" };
	}
}

export async function fetchCopilotSessionEvents(
	sessionId: string,
	afterSeq = 0,
	options?: { readonly limit?: number | undefined; readonly signal?: AbortSignal | undefined },
): Promise<DeltaSyncResponse | null> {
	const result = await fetchCopilotSessionEventsWithStatus(sessionId, afterSeq, options);
	return result.status === "ok" ? result.data : null;
}

export async function stopRemoteCopilotRun(
	sessionId: string,
	runId: string,
	options?: {
		readonly deviceId?: string | undefined;
		readonly runtimeMode?: RuntimeMode | undefined;
		readonly reason?: string | undefined;
		readonly hlcTs?: string | undefined;
		readonly idempotencyKey?: string | undefined;
		readonly signal?: AbortSignal | undefined;
	},
): Promise<boolean> {
	if (!isSessionUuid(sessionId) || !isSessionUuid(runId) || !hasClinicalAuthToken()) {
		return false;
	}
	try {
		const body: Record<string, unknown> = {
			...(options?.deviceId ? { deviceId: options.deviceId } : {}),
			...(options?.runtimeMode ? { runtimeMode: options.runtimeMode } : {}),
			...(options?.reason ? { reason: options.reason } : {}),
			...(options?.hlcTs ? { hlcTs: options.hlcTs } : {}),
		};
		const res = await fetch(
			resolveApiUrl(`/api/agent/sessions/${encodeURIComponent(sessionId)}/runs/${encodeURIComponent(runId)}/stop`),
			{
				method: "POST",
				credentials: "include",
				signal: options?.signal ?? null,
				headers: {
					...getMutationAuthHeaders(),
					...(options?.deviceId ? { "x-device-id": options.deviceId } : {}),
					...(options?.runtimeMode ? { "x-agent-runtime": options.runtimeMode } : {}),
					"Idempotency-Key": options?.idempotencyKey ?? generateUuidV7(),
				},
				body: JSON.stringify(body),
			},
		);
		if (!res.ok) {
			logger.error(`[copilotSessionApi] stopRemoteCopilotRun HTTP ${res.status}`);
			return false;
		}
		return true;
	} catch (err) {
		logger.error("[copilotSessionApi] stopRemoteCopilotRun failed:", err);
		return false;
	}
}

export type CopilotSessionMessagesFetchResult =
	| { readonly status: "ok"; readonly messages: unknown[] }
	| { readonly status: "not_found"; readonly messages: null }
	| { readonly status: "error"; readonly messages: null };

export async function fetchRemoteMessagesWithStatus(
	sessionId: string,
): Promise<CopilotSessionMessagesFetchResult> {
	if (!isSessionUuid(sessionId) || !hasClinicalAuthToken()) {
		return { status: "error", messages: null };
	}
	try {
		const res = await fetch(resolveApiUrl(`/api/agent/sessions/${encodeURIComponent(sessionId)}/messages`), {
			method: "GET",
			credentials: "include",
			headers: getReadAuthHeaders(),
		});
		if (res.status === 404) {
			clientLogger.warn(`[copilotSessionApi] fetchRemoteMessages HTTP 404 (session removed): ${sessionId}`);
			return { status: "not_found", messages: null };
		}
		if (!res.ok) {
			clientLogger.warn(`[copilotSessionApi] fetchRemoteMessages HTTP ${res.status}`);
			return { status: "error", messages: null };
		}
		const rawJson: unknown = await res.json();
		const unwrapped = unwrapEnvelope(rawJson);
		if (Array.isArray(unwrapped)) return { status: "ok", messages: unwrapped };
		const unwrappedMessages = readProp(unwrapped, "messages");
		if (Array.isArray(unwrappedMessages)) return { status: "ok", messages: unwrappedMessages };
		const rootMessages = readProp(rawJson, "messages");
		if (Array.isArray(rootMessages)) return { status: "ok", messages: rootMessages };
		clientLogger.warn("[copilotSessionApi] fetchRemoteMessages returned unexpected payload shape");
		return { status: "error", messages: null };
	} catch (err) {
		logger.error("[copilotSessionApi] fetchRemoteMessages failed:", err);
		return { status: "error", messages: null };
	}
}

export async function fetchRemoteMessages(sessionId: string): Promise<unknown[] | null> {
	const result = await fetchRemoteMessagesWithStatus(sessionId);
	return result.status === "ok" ? result.messages : null;
}

export async function fetchRemoteMemoryFacts(): Promise<AiMemoryFact[] | null> {
	if (!hasClinicalAuthToken()) return null;
	try {
		const res = await fetch(resolveApiUrl("/api/agent/memory"), {
			method: "GET",
			credentials: "include",
			headers: getReadAuthHeaders(),
		});
		if (!res.ok) {
			clientLogger.warn(`[copilotSessionApi] fetchRemoteMemoryFacts HTTP ${res.status}`);
			return null;
		}
		const rawJson: unknown = await res.json();
		const unwrapped = unwrapEnvelope(rawJson);
		const unwrappedFacts = readProp(unwrapped, "memoryFacts");
		const rootFacts = readProp(rawJson, "memoryFacts");
		const rawList = Array.isArray(unwrapped)
			? unwrapped
			: Array.isArray(unwrappedFacts)
				? unwrappedFacts
				: Array.isArray(rootFacts)
					? rootFacts
					: null;
		if (!rawList) return null;
		const parsed: AiMemoryFact[] = [];
		for (const entry of rawList) {
			const fact = parseMemoryFact(entry);
			if (fact) parsed.push(fact);
		}
		return parsed;
	} catch (err) {
		logger.error("[copilotSessionApi] fetchRemoteMemoryFacts failed:", err);
		return null;
	}
}

export async function saveRemoteMemoryFacts(
	memoryFacts: AiMemoryFact[],
	meta?: CopilotSessionRequestMeta,
): Promise<boolean> {
	if (!hasClinicalAuthToken()) return false;
	try {
		const res = await fetch(resolveApiUrl("/api/agent/memory"), {
			method: "PUT",
			credentials: "include",
			signal: meta?.signal ?? null,
			headers: {
				...getMutationAuthHeaders(),
				...buildOptionalSyncHeaders(meta),
				"Idempotency-Key": meta?.idempotencyKey ?? generateUuidV7(),
			},
			body: JSON.stringify({ memoryFacts }),
		});
		if (!res.ok) {
			logger.error(`[copilotSessionApi] saveRemoteMemoryFacts HTTP ${res.status}`);
			if (!meta?.silentToast) {
				showToast("Не удалось сохранить клиническую память на сервере", "error");
			}
			return false;
		}
		return true;
	} catch (err) {
		logger.error("[copilotSessionApi] saveRemoteMemoryFacts failed:", err);
		if (!meta?.silentToast) {
			showToast("Не удалось сохранить клиническую память на сервере", "error");
		}
		return false;
	}
}

export async function fetchRemoteSettings(): Promise<Record<string, unknown> | null> {
	if (!hasClinicalAuthToken()) return null;
	try {
		const res = await fetch(resolveApiUrl("/api/agent/settings"), {
			method: "GET",
			credentials: "include",
			headers: getReadAuthHeaders(),
		});
		if (!res.ok) {
			clientLogger.warn(`[copilotSessionApi] fetchRemoteSettings HTTP ${res.status}`);
			return null;
		}
		const rawJson: unknown = await res.json();
		const unwrapped = unwrapEnvelope(rawJson);
		const unwrappedSettings = readProp(unwrapped, "settings");
		if (isRecord(unwrappedSettings)) return unwrappedSettings;
		const rootSettings = readProp(rawJson, "settings");
		if (isRecord(rootSettings)) return rootSettings;
		if (isRecord(unwrapped) && !("ok" in unwrapped) && !("settings" in unwrapped)) {
			return unwrapped;
		}
		return null;
	} catch (err) {
		logger.error("[copilotSessionApi] fetchRemoteSettings failed:", err);
		return null;
	}
}

export async function saveRemoteSettings(
	settings: Record<string, unknown>,
	meta?: CopilotSessionRequestMeta,
): Promise<boolean> {
	if (!hasClinicalAuthToken()) return false;
	try {
		const res = await fetch(resolveApiUrl("/api/agent/settings"), {
			method: "PUT",
			credentials: "include",
			signal: meta?.signal ?? null,
			headers: {
				...getMutationAuthHeaders(),
				...buildOptionalSyncHeaders(meta),
				"Idempotency-Key": meta?.idempotencyKey ?? generateUuidV7(),
			},
			body: JSON.stringify({ settings }),
		});
		if (!res.ok) {
			logger.error(`[copilotSessionApi] saveRemoteSettings HTTP ${res.status}`);
			if (!meta?.silentToast) {
				showToast("Не удалось сохранить настройки ассистента на сервере", "error");
			}
			return false;
		}
		return true;
	} catch (err) {
		logger.error("[copilotSessionApi] saveRemoteSettings failed:", err);
		if (!meta?.silentToast) {
			showToast("Не удалось сохранить настройки ассистента на сервере", "error");
		}
		return false;
	}
}

export async function executeRemoteAgentAction(payload: {
	callId?: string;
	decision?: "confirm" | "reject";
	toolName: string;
	args: Record<string, unknown>;
	confirmed: boolean;
	sessionId?: string;
	patientId?: string;
	runtimeMode: "web_browser" | "desktop_native" | "android_capacitor";
}): Promise<{ ok: boolean; errorText?: string }> {
	const res = await fetch(resolveApiUrl("/api/agent/action"), {
		method: "POST",
		credentials: "include",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			"Idempotency-Key": generateUuidV7(),
			"x-agent-runtime": payload.runtimeMode,
		}),
		body: JSON.stringify(payload),
	});
	let raw: unknown = null;
	try {
		raw = await res.json();
	} catch (parseErr) {
		logger.warn("[copilotSessionApi] executeRemoteAgentAction invalid JSON:", parseErr);
	}
	const unwrapped = unwrapEnvelope(raw);
	const rawOk = readProp(raw, "ok");
	const unwrappedOk = readProp(unwrapped, "ok");
	const ok = res.ok && rawOk !== false && unwrappedOk !== false;
	const unwrappedMessage = readProp(unwrapped, "message");
	const rawMessage = readProp(raw, "message");
	const unwrappedError = readProp(unwrapped, "error");
	const rawError = readProp(raw, "error");
	const errorText =
		(typeof unwrappedMessage === "string" && unwrappedMessage) ||
		(typeof rawMessage === "string" && rawMessage) ||
		(typeof unwrappedError === "string" && unwrappedError) ||
		(typeof rawError === "string" && rawError) ||
		res.statusText ||
		`HTTP ${res.status}`;
	return ok ? { ok: true } : { ok: false, errorText };
}

export async function fetchSpeechGatewayHealth(): Promise<Record<string, unknown> | null> {
	if (!hasClinicalAuthToken()) return null;
	try {
		const res = await fetch(resolveApiUrl("/api/speech/gateway-health"), {
			method: "GET",
			credentials: "include",
			headers: denteClinicalReadHeaders({
				Accept: "application/json",
			}),
		});
		if (!res.ok) {
			clientLogger.warn(`[copilotSessionApi] fetchSpeechGatewayHealth HTTP ${res.status}`);
			return null;
		}
		const rawJson: unknown = await res.json();
		const unwrapped = unwrapEnvelope(rawJson);
		return isRecord(unwrapped) ? unwrapped : null;
	} catch (err) {
		clientLogger.warn("[copilotSessionApi] Speech gateway health check offline:", err);
		return null;
	}
}

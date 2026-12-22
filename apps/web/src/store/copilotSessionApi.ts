/**
 * @file copilotSessionApi.ts
 * @description REST API client for DENTE AI Copilot dialogue sessions and messages.
 * Integrates with Fastify backend /api/agent/sessions backed by PostgreSQL 18.
 * Supports graceful offline fallback and token-based multi-tenant authorization.
 * Mandate 8b <= 150 lines.
 */

import { generateUuidV7 } from "@dental/shared";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
	hasClinicalAuthToken,
} from "../lib/denteRequestHeaders";
import { resolveApiOrigin, resolveApiUrl } from "../lib/resolveApiUrl";
import { showToast } from "../components/GlobalToast";
import { clientLogger, logger } from "../utils/logger";
import type { CopilotThread, AiMemoryFact } from "./copilotStore";

export function generateSessionUuid(): string {
	return generateUuidV7();
}

export function isSessionUuid(id: string): boolean {
	return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);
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

		return rawSessions.map((s: unknown): CopilotThread => {
			const rawId = readProp(s, "id");
			const rawSummary = readProp(s, "summary");
			const rawUpdatedAt = readProp(s, "updatedAt");
			const rawCreatedAt = readProp(s, "createdAt");
			const rawPatientId = readProp(s, "patientId");
			const rawPatientName = readProp(s, "patientName");
			const rawMessageCount = readProp(s, "messageCount");

			const id = typeof rawId === "string" ? rawId : "";
			const title = typeof rawSummary === "string" && rawSummary ? rawSummary : "Клинический диалог";
			const updatedAtIso = typeof rawUpdatedAt === "string" ? rawUpdatedAt : undefined;
			const updatedAt = updatedAtIso ? new Date(updatedAtIso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "Только что";
			const createdAt = typeof rawCreatedAt === "string" ? rawCreatedAt : new Date().toISOString();
			const patientId = typeof rawPatientId === "string" ? rawPatientId : undefined;
			const patientName = typeof rawPatientName === "string" ? rawPatientName : (patientId ? "Пациент" : undefined);
			const messageCount = typeof rawMessageCount === "number" ? rawMessageCount : 0;
			const thread: CopilotThread = {
				id,
				title,
				updatedAt,
				...(updatedAtIso !== undefined ? { updatedAtIso } : {}),
				createdAt,
				messageCount,
				...(patientId !== undefined ? { patientId } : {}),
				...(patientName !== undefined ? { patientName } : {}),
			};
			return thread;
		});
	} catch (err) {
		logger.error("[copilotSessionApi] fetchRemoteSessions failed:", err);
		return null;
	}
}

export async function createRemoteSession(payload: {
	id: string;
	patientId?: string | null;
	activeView?: string;
	summary?: string;
	title?: string;
}): Promise<boolean> {
	if (!isSessionUuid(payload.id) || !hasClinicalAuthToken()) return false;
	try {
		const res = await fetch(resolveApiUrl("/api/agent/sessions"), {
			method: "POST",
			credentials: "include",
			headers: { ...getMutationAuthHeaders(), "Idempotency-Key": generateUuidV7() },
			body: JSON.stringify(payload),
		});
		if (!res.ok) {
			logger.error(`[copilotSessionApi] createRemoteSession HTTP ${res.status}`);
			showToast("Не удалось сохранить сессию ассистента на сервере", "error");
			return false;
		}
		return true;
	} catch (err) {
		logger.error("[copilotSessionApi] createRemoteSession failed:", err);
		showToast("Не удалось создать сессию ассистента на сервере", "error");
		return false;
	}
}

export async function updateRemoteSession(id: string, patch: {
	summary?: string;
	patientId?: string | null;
	activeView?: string;
}): Promise<boolean> {
	if (!isSessionUuid(id) || !hasClinicalAuthToken()) return false;
	try {
		const res = await fetch(resolveApiUrl(`/api/agent/sessions/${encodeURIComponent(id)}`), {
			method: "PATCH",
			credentials: "include",
			headers: { ...getMutationAuthHeaders(), "Idempotency-Key": generateUuidV7() },
			body: JSON.stringify(patch),
		});
		if (!res.ok) {
			logger.error(`[copilotSessionApi] updateRemoteSession HTTP ${res.status}`);
			showToast("Не удалось обновить сессию ассистента на сервере", "error");
			return false;
		}
		return true;
	} catch (err) {
		logger.error("[copilotSessionApi] updateRemoteSession failed:", err);
		showToast("Не удалось обновить сессию ассистента на сервере", "error");
		return false;
	}
}

export async function deleteRemoteSession(id: string): Promise<boolean> {
	if (!isSessionUuid(id) || !hasClinicalAuthToken()) return false;
	try {
		const res = await fetch(resolveApiUrl(`/api/agent/sessions/${encodeURIComponent(id)}`), {
			method: "DELETE",
			credentials: "include",
			headers: { ...getMutationAuthHeaders(), "Idempotency-Key": generateUuidV7() },
		});
		if (!res.ok) {
			logger.error(`[copilotSessionApi] deleteRemoteSession HTTP ${res.status}`);
			showToast("Не удалось удалить сессию ассистента на сервере", "error");
			return false;
		}
		return true;
	} catch (err) {
		logger.error("[copilotSessionApi] deleteRemoteSession failed:", err);
		showToast("Не удалось удалить сессию ассистента на сервере", "error");
		return false;
	}
}

export async function fetchRemoteMessages(sessionId: string): Promise<unknown[] | null> {
	if (!isSessionUuid(sessionId) || !hasClinicalAuthToken()) return null;
	try {
		const res = await fetch(resolveApiUrl(`/api/agent/sessions/${encodeURIComponent(sessionId)}/messages`), {
			method: "GET",
			credentials: "include",
			headers: getReadAuthHeaders(),
		});
		if (!res.ok) {
			clientLogger.warn(`[copilotSessionApi] fetchRemoteMessages HTTP ${res.status}`);
			return null;
		}
		const rawJson: unknown = await res.json();
		const unwrapped = unwrapEnvelope(rawJson);
		if (Array.isArray(unwrapped)) return unwrapped;
		const unwrappedMessages = readProp(unwrapped, "messages");
		if (Array.isArray(unwrappedMessages)) return unwrappedMessages;
		const rootMessages = readProp(rawJson, "messages");
		if (Array.isArray(rootMessages)) return rootMessages;
		clientLogger.warn("[copilotSessionApi] fetchRemoteMessages returned unexpected payload shape");
		return null;
	} catch (err) {
		logger.error("[copilotSessionApi] fetchRemoteMessages failed:", err);
		return null;
	}
}

export async function appendRemoteMessage(sessionId: string, message: {
	role: "user" | "assistant" | "system" | "tool";
	content: string;
	toolCalls?: unknown[] | null;
}): Promise<boolean> {
	if (!isSessionUuid(sessionId) || !hasClinicalAuthToken()) return false;
	try {
		const res = await fetch(resolveApiUrl(`/api/agent/sessions/${encodeURIComponent(sessionId)}/messages`), {
			method: "POST",
			credentials: "include",
			headers: { ...getMutationAuthHeaders(), "Idempotency-Key": generateUuidV7() },
			body: JSON.stringify(message),
		});
		if (!res.ok) {
			logger.error(`[copilotSessionApi] appendRemoteMessage HTTP ${res.status}`);
			showToast("Не удалось сохранить сообщение в историю сессии", "error");
			return false;
		}
		return true;
	} catch (err) {
		logger.error("[copilotSessionApi] appendRemoteMessage failed:", err);
		showToast("Не удалось сохранить сообщение в историю сессии", "error");
		return false;
	}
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

export async function saveRemoteMemoryFacts(memoryFacts: AiMemoryFact[]): Promise<boolean> {
	if (!hasClinicalAuthToken()) return false;
	try {
		const res = await fetch(resolveApiUrl("/api/agent/memory"), {
			method: "PUT",
			credentials: "include",
			headers: { ...getMutationAuthHeaders(), "Idempotency-Key": generateUuidV7() },
			body: JSON.stringify({ memoryFacts }),
		});
		if (!res.ok) {
			logger.error(`[copilotSessionApi] saveRemoteMemoryFacts HTTP ${res.status}`);
			showToast("Не удалось сохранить клиническую память на сервере", "error");
			return false;
		}
		return true;
	} catch (err) {
		logger.error("[copilotSessionApi] saveRemoteMemoryFacts failed:", err);
		showToast("Не удалось сохранить клиническую память на сервере", "error");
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

export async function saveRemoteSettings(settings: Record<string, unknown>): Promise<boolean> {
	if (!hasClinicalAuthToken()) return false;
	try {
		const res = await fetch(resolveApiUrl("/api/agent/settings"), {
			method: "PUT",
			credentials: "include",
			headers: { ...getMutationAuthHeaders(), "Idempotency-Key": generateUuidV7() },
			body: JSON.stringify({ settings }),
		});
		if (!res.ok) {
			logger.error(`[copilotSessionApi] saveRemoteSettings HTTP ${res.status}`);
			showToast("Не удалось сохранить настройки ассистента на сервере", "error");
			return false;
		}
		return true;
	} catch (err) {
		logger.error("[copilotSessionApi] saveRemoteSettings failed:", err);
		showToast("Не удалось сохранить настройки ассистента на сервере", "error");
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

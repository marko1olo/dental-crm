/**
 * @file apps/web/src/services/sync/copilotCrossDeviceSync.ts
 * @description Cross-device live synchronization engine for DENTE AI Copilot (08S-SYNC):
 * - WebSocket subscription (`COPILOT_SUBSCRIBE` / `COPILOT_UNSUBSCRIBE` / `COPILOT_EVENT`)
 *   over canonical `resolveClinicWsUrl("/api/ws/schedule")`
 * - Deterministic event-log projection via SSOT `reduceCopilotEventLog` / `applyCopilotSyncEvent`
 *   from `@dental/shared` (zero duplicate reducer logic)
 * - Catch-up `GET /api/agent/sessions/:id/events?afterSeq=` on reconnect & `visibilitychange`
 * - Offline mutation persistence in unified `dente_clinic_outbox_v1` local offline outbox
 *   (with UUIDv7 `Idempotency-Key` & HLC) and automatic flush on `online` / reconnect.
 */

import {
	HybridLogicalClock,
	applyCopilotSyncEvent,
	copilotSyncEventSchema,
	formatShortEntityCode,
	generateUuidV7,
	normalizeLegacyRuntimeMode,
	reduceCopilotEventLog,
	type CopilotSyncEvent,
	type RuntimeMode,
	type SessionProjection,
} from "@dental/shared";
import { buildOrgScopedStorageKey } from "../../lib/orgScope";
import { hasClinicalAuthToken } from "../../lib/denteRequestHeaders";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	safeLocalStorageGetItem,
	safeLocalStorageGetJson,
	safeLocalStorageSetItem,
	safeLocalStorageSetJson,
} from "../../lib/safeLocalStorage";
import { resolveClinicFallbackWsUrl, resolveClinicWsUrl } from "../../lib/wsUrlResolver";
import {
	deleteOfflineMutation,
	enqueueOfflineMutation,
	getPendingOfflineMutations,
	type OfflineMutation,
} from "../offline/offlineStorage";
import { resolveActiveOfflineOrgScope, UNSCOPED_OFFLINE_ORG_SCOPE } from "../offline/storage/constants";
import {
	createRemoteSession,
	deleteRemoteSession,
	fetchCopilotSessionEventsWithStatus,
	isSessionUuid,
	saveRemoteMemoryFacts,
	saveRemoteSettings,
	updateRemoteSessionWithStatus,
	type CopilotSessionMutationStatus,
} from "../../store/copilotSessionApi";
import type { AiMemoryFact } from "../../store/copilotStoreTypes";
import { logger } from "../../utils/logger";

const DEVICE_ID_STORAGE_KEY = "dente_copilot_device_id_v1";
const TOMBSTONED_SESSIONS_STORAGE_KEY = "dente_copilot_tombstoned_sessions_v1";
const COPILOT_THREADS_STORAGE_KEY = "dente_copilot_threads";
const COPILOT_THREAD_MESSAGES_STORAGE_KEY = "dente_copilot_thread_messages";
const MAX_TOMBSTONED_SESSIONS = 50;
const COPILOT_OUTBOX_ENTITY_TYPE = "GENERIC" as const;
const COPILOT_OUTBOX_PREFIX = "copilot_sync:";
const WS_RECONNECT_BASE_MS = 1_500;
const WS_RECONNECT_MAX_MS = 30_000;
const WS_MAX_RECONNECT_ATTEMPTS = 8;

function isViteWsProxyDisabled(): boolean {
	try {
		return import.meta.env?.VITE_DISABLE_WS_PROXY === "true";
	} catch (err: unknown) {
		logger.debug("[copilotCrossDeviceSync] import.meta.env unavailable", err);
		return false;
	}
}

export type CopilotQueuedMutation =
	| {
			readonly kind: "create_session";
			readonly sessionId: string;
			readonly payload: {
				readonly id: string;
				readonly patientId?: string | null;
				readonly activeView?: string;
				readonly summary?: string;
				readonly title?: string;
				readonly pinned?: boolean;
				readonly hlcTs?: string;
				readonly deviceId?: string;
				readonly runtimeMode?: RuntimeMode;
			};
	  }
	| {
			readonly kind: "update_session";
			readonly sessionId: string;
			readonly payload: {
				readonly summary?: string;
				readonly title?: string;
				readonly pinned?: boolean;
				readonly archivedAt?: string | null;
				readonly pendingDraftJson?: Record<string, unknown> | null;
				readonly hlcTs?: string;
				readonly deviceId?: string;
				readonly runtimeMode?: RuntimeMode;
				readonly patientId?: string | null;
				readonly activeView?: string;
			};
	  }
	| {
			readonly kind: "delete_session";
			readonly sessionId: string;
	  }
	| {
			readonly kind: "save_memory_facts";
			readonly memoryFacts: AiMemoryFact[];
	  }
	| {
			readonly kind: "save_settings";
			readonly settings: Record<string, unknown>;
	  };

interface CopilotOutboxRecordPayload {
	readonly __copilotSync08S: true;
	readonly mutation: CopilotQueuedMutation;
	readonly deviceId: string;
	readonly runtimeMode: RuntimeMode;
}

export interface CopilotSyncCallbacks {
	readonly onProjectionUpdated: (sessionId: string, projection: SessionProjection) => void;
	readonly onSessionTombstoned?: ((sessionId: string) => void) | undefined;
	readonly getRuntimeMode?: (() => RuntimeMode) | undefined;
}

let cachedDeviceId: string | null = null;
let sharedHlc: HybridLogicalClock | null = null;

export function getCopilotDeviceId(): string {
	if (cachedDeviceId) return cachedDeviceId;
	const existing = safeLocalStorageGetItem(DEVICE_ID_STORAGE_KEY)?.trim();
	if (existing && existing.length >= 6 && existing.length <= 128) {
		cachedDeviceId = existing;
		return existing;
	}
	const created = `dev_${formatShortEntityCode(generateUuidV7(), 12).toLowerCase()}`;
	safeLocalStorageSetItem(DEVICE_ID_STORAGE_KEY, created);
	cachedDeviceId = created;
	return created;
}

export function nextCopilotHlcTs(): string {
	if (!sharedHlc) {
		sharedHlc = new HybridLogicalClock(getCopilotDeviceId());
	}
	sharedHlc.tick();
	return sharedHlc.formatCurrent();
}

function readPersistedTombstonedSessionIds(): string[] {
	const raw = safeLocalStorageGetJson<unknown>(TOMBSTONED_SESSIONS_STORAGE_KEY, []);
	if (!Array.isArray(raw)) return [];
	return raw
		.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
		.map((id) => id.trim().toLowerCase())
		.slice(-MAX_TOMBSTONED_SESSIONS);
}

function persistTombstonedSessionIds(ids: Iterable<string>): void {
	const bounded = Array.from(ids).slice(-MAX_TOMBSTONED_SESSIONS);
	safeLocalStorageSetJson(TOMBSTONED_SESSIONS_STORAGE_KEY, bounded, true);
}

function purgeSessionFromLocalStorage(sessionId: string): void {
	const deadKey = sessionId.toLowerCase();
	const threadsKey = buildOrgScopedStorageKey(COPILOT_THREADS_STORAGE_KEY);
	const messagesKey = buildOrgScopedStorageKey(COPILOT_THREAD_MESSAGES_STORAGE_KEY);
	const storedThreads = safeLocalStorageGetJson<unknown>(threadsKey, null);
	if (Array.isArray(storedThreads)) {
		const filtered = storedThreads.filter((item) => {
			if (!isPlainRecord(item) || typeof item.id !== "string") return true;
			return item.id.toLowerCase() !== deadKey;
		});
		if (filtered.length !== storedThreads.length) {
			safeLocalStorageSetJson(threadsKey, filtered, true);
		}
	}
	const storedMessages = safeLocalStorageGetJson<unknown>(messagesKey, null);
	if (isPlainRecord(storedMessages)) {
		let changed = false;
		const nextMessages: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(storedMessages)) {
			if (k.toLowerCase() === deadKey) {
				changed = true;
			} else {
				nextMessages[k] = v;
			}
		}
		if (changed) {
			safeLocalStorageSetJson(messagesKey, nextMessages, true);
		}
	}
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCopilotOutboxPayload(value: unknown): value is CopilotOutboxRecordPayload {
	return (
		isPlainRecord(value) &&
		value.__copilotSync08S === true &&
		isPlainRecord(value.mutation) &&
		typeof value.mutation.kind === "string"
	);
}

function isBrowserOffline(): boolean {
	return typeof navigator !== "undefined" && navigator.onLine === false;
}

async function executeQueuedMutationOnce(
	mutation: CopilotQueuedMutation,
	meta: {
		readonly idempotencyKey: string;
		readonly deviceId: string;
		readonly runtimeMode: RuntimeMode;
		readonly silentToast?: boolean;
		readonly signal?: AbortSignal;
	},
): Promise<CopilotSessionMutationStatus> {
	switch (mutation.kind) {
		case "create_session":
			return (await createRemoteSession(mutation.payload, meta)) ? "ok" : "error";
		case "update_session":
			return updateRemoteSessionWithStatus(mutation.sessionId, mutation.payload, meta);
		case "delete_session":
			return (await deleteRemoteSession(mutation.sessionId, meta)) ? "ok" : "error";
		case "save_memory_facts":
			return (await saveRemoteMemoryFacts(mutation.memoryFacts, meta)) ? "ok" : "error";
		case "save_settings":
			return (await saveRemoteSettings(mutation.settings, meta)) ? "ok" : "error";
	}
}

function resolveOutboxEntityId(mutation: CopilotQueuedMutation): string {
	switch (mutation.kind) {
		case "create_session":
		case "update_session":
		case "delete_session":
			return `${COPILOT_OUTBOX_PREFIX}session:${mutation.sessionId}`;
		case "save_memory_facts":
			return `${COPILOT_OUTBOX_PREFIX}memory`;
		case "save_settings":
			return `${COPILOT_OUTBOX_PREFIX}settings`;
	}
}

function resolveOutboxAction(mutation: CopilotQueuedMutation): "create" | "update" | "delete" | "upsert" {
	switch (mutation.kind) {
		case "create_session":
			return "create";
		case "update_session":
			return "update";
		case "delete_session":
			return "delete";
		case "save_memory_facts":
		case "save_settings":
			return "upsert";
	}
}

/**
 * Sends a Copilot session/settings/memory mutation immediately when online,
 * or persists it into `dente_clinic_outbox_v1` with a monotonic UUIDv7
 * `Idempotency-Key` when offline or when the HTTP call fails.
 */
export async function dispatchOrQueueCopilotMutation(
	mutation: CopilotQueuedMutation,
	options?: {
		readonly runtimeMode?: string | undefined;
		readonly idempotencyKey?: string | undefined;
		readonly forceQueue?: boolean | undefined;
	},
): Promise<{ readonly sent: boolean; readonly queued: boolean; readonly idempotencyKey: string }> {
	const idempotencyKey = options?.idempotencyKey ?? generateUuidV7();
	const deviceId = getCopilotDeviceId();
	const runtimeMode = normalizeLegacyRuntimeMode(options?.runtimeMode ?? "web_browser");

	if (!options?.forceQueue && !isBrowserOffline() && hasClinicalAuthToken()) {
		const status = await executeQueuedMutationOnce(mutation, {
			idempotencyKey,
			deviceId,
			runtimeMode,
			silentToast: true,
		});
		if (status === "ok") {
			return { sent: true, queued: false, idempotencyKey };
		}
		if (status === "not_found" && mutation.kind === "update_session") {
			persistTombstonedSessionIdDirect(mutation.sessionId);
			return { sent: false, queued: false, idempotencyKey };
		}
	}

	const outboxPayload: CopilotOutboxRecordPayload = {
		__copilotSync08S: true,
		mutation,
		deviceId,
		runtimeMode,
	};

	try {
		await enqueueOfflineMutation<CopilotOutboxRecordPayload>({
			mutationId: idempotencyKey,
			idempotencyKey,
			entityType: COPILOT_OUTBOX_ENTITY_TYPE,
			entityId: resolveOutboxEntityId(mutation),
			action: resolveOutboxAction(mutation),
			endpoint: "/api/agent/sessions",
			payload: outboxPayload,
			organizationId: resolveActiveOfflineOrgScope(),
		});
		return { sent: false, queued: true, idempotencyKey };
	} catch (err) {
		logger.warn("[copilotCrossDeviceSync] Failed to enqueue offline Copilot mutation:", err);
		return { sent: false, queued: false, idempotencyKey };
	}
}

function persistTombstonedSessionIdDirect(sessionId: string): void {
	const existing = new Set(readPersistedTombstonedSessionIds());
	const key = sessionId.trim().toLowerCase();
	if (!key) return;
	existing.delete(key);
	existing.add(key);
	while (existing.size > MAX_TOMBSTONED_SESSIONS) {
		const oldest = existing.values().next().value;
		if (!oldest) break;
		existing.delete(oldest);
	}
	persistTombstonedSessionIds(existing);
	purgeSessionFromLocalStorage(sessionId);
}

/**
 * Replays pending Copilot mutations stored in `dente_clinic_outbox_v1` in FIFO order,
 * preserving each mutation's original UUIDv7 `Idempotency-Key`.
 */
export async function flushPendingCopilotOutbox(options?: {
	readonly signal?: AbortSignal | undefined;
	readonly organizationId?: string | null | undefined;
}): Promise<{ readonly flushed: number; readonly remaining: number }> {
	if (isBrowserOffline() || !hasClinicalAuthToken()) {
		return { flushed: 0, remaining: 0 };
	}

	const rawOrgId = options?.organizationId ?? resolveActiveOfflineOrgScope();
	const scopedOrgId = typeof rawOrgId === "string" ? rawOrgId.trim() : "";
	if (!scopedOrgId || scopedOrgId === UNSCOPED_OFFLINE_ORG_SCOPE) {
		return { flushed: 0, remaining: 0 };
	}

	let pending: OfflineMutation[];
	try {
		const allPending = await getPendingOfflineMutations({
			entityType: COPILOT_OUTBOX_ENTITY_TYPE,
			organizationId: scopedOrgId,
		});
		pending = allPending
			.filter(
				(item) =>
					typeof item.entityId === "string" &&
					item.entityId.startsWith(COPILOT_OUTBOX_PREFIX) &&
					isCopilotOutboxPayload(item.payload),
			)
			.sort((a, b) => a.timestampMs - b.timestampMs);
	} catch (err) {
		logger.warn("[copilotCrossDeviceSync] Failed reading pending Copilot outbox:", err);
		return { flushed: 0, remaining: 0 };
	}

	let flushed = 0;
	let remaining = pending.length;

	for (const entry of pending) {
		if (options?.signal?.aborted || isBrowserOffline() || !hasClinicalAuthToken()) {
			break;
		}
		if (!isCopilotOutboxPayload(entry.payload)) {
			continue;
		}
		const idempotencyKey = entry.idempotencyKey || entry.mutationId;
		const status = await executeQueuedMutationOnce(entry.payload.mutation, {
			idempotencyKey,
			deviceId: entry.payload.deviceId || getCopilotDeviceId(),
			runtimeMode: normalizeLegacyRuntimeMode(entry.payload.runtimeMode),
			silentToast: true,
			...(options?.signal ? { signal: options.signal } : {}),
		});
		if (status === "ok" || (status === "not_found" && entry.payload.mutation.kind === "update_session")) {
			if (status === "not_found" && entry.payload.mutation.kind === "update_session") {
				persistTombstonedSessionIdDirect(entry.payload.mutation.sessionId);
			}
			try {
				await deleteOfflineMutation(entry.mutationId);
			} catch (delErr) {
				logger.warn("[copilotCrossDeviceSync] Failed deleting flushed outbox item:", delErr);
			}
			if (status === "ok") {
				flushed += 1;
			}
			remaining = Math.max(0, remaining - 1);
		} else {
			// Stop draining on first network/server failure (401/403/5xx) to preserve mutation ordering
			break;
		}
	}

	return { flushed, remaining };
}

/**
 * Stateful coordinator for a single authenticated workspace:
 * - Maintains one WebSocket connection to `/api/ws/schedule` with `AUTH` + `COPILOT_SUBSCRIBE`
 * - Holds per-session `SessionProjection` + `lastSeq` cache
 * - Runs `GET /api/agent/sessions/:id/events?afterSeq=` catch-up on reconnect and `visibilitychange`
 * - Flushes queued offline Copilot mutations on `online`
 * - Cleans up all listeners, timers, sockets, and AbortControllers on `stop()` / session switch.
 */
export class CopilotCrossDeviceSyncEngine {
	private readonly callbacks: CopilotSyncCallbacks;
	private readonly projections = new Map<string, SessionProjection>();
	private readonly lastSeqBySession = new Map<string, number>();
	private readonly tombstonedSessionIds = new Set<string>();
	private activeSessionId: string | null = null;
	private activeFetchAbort: AbortController | null = null;
	private ws: WebSocket | null = null;
	private wsAuthorized = false;
	private wsReconnectTimer: ReturnType<typeof setTimeout> | null = null;
	private wsReconnectAttempts = 0;
	private useFallbackWs = false;
	private running = false;
	private flushingOutbox = false;

	private readonly handleOnlineBound = (): void => {
		this.wsReconnectAttempts = 0;
		void this.flushOutboxSafe();
		this.ensureWsConnected();
		if (this.activeSessionId) {
			void this.catchUpSession(this.activeSessionId);
		}
	};

	private readonly handleVisibilityBound = (): void => {
		if (typeof document !== "undefined" && document.hidden) return;
		this.wsReconnectAttempts = 0;
		this.ensureWsConnected();
		if (this.activeSessionId) {
			void this.catchUpSession(this.activeSessionId);
		}
	};

	constructor(callbacks: CopilotSyncCallbacks) {
		this.callbacks = callbacks;
		for (const deadId of readPersistedTombstonedSessionIds()) {
			this.tombstonedSessionIds.add(deadId);
		}
	}

	public start(): void {
		if (this.running) return;
		this.running = true;
		if (typeof window !== "undefined") {
			window.addEventListener("online", this.handleOnlineBound);
		}
		if (typeof document !== "undefined") {
			document.addEventListener("visibilitychange", this.handleVisibilityBound);
		}
		this.ensureWsConnected();
		void this.flushOutboxSafe();
	}

	public stop(): void {
		this.running = false;
		if (typeof window !== "undefined") {
			window.removeEventListener("online", this.handleOnlineBound);
		}
		if (typeof document !== "undefined") {
			document.removeEventListener("visibilitychange", this.handleVisibilityBound);
		}
		if (this.activeFetchAbort) {
			this.activeFetchAbort.abort();
			this.activeFetchAbort = null;
		}
		if (this.wsReconnectTimer) {
			clearTimeout(this.wsReconnectTimer);
			this.wsReconnectTimer = null;
		}
		this.closeWs();
		this.activeSessionId = null;
		this.projections.clear();
		this.lastSeqBySession.clear();
	}

	public markSessionTombstoned(sessionId: string): void {
		if (!sessionId.trim()) return;
		this.clearTombstonedSession(sessionId);
	}

	public isSessionTombstoned(sessionId: string): boolean {
		return this.tombstonedSessionIds.has(sessionId.trim().toLowerCase());
	}

	private clearTombstonedSession(sessionId: string): void {
		const key = sessionId.toLowerCase();
		this.tombstonedSessionIds.delete(key);
		this.tombstonedSessionIds.add(key);
		while (this.tombstonedSessionIds.size > MAX_TOMBSTONED_SESSIONS) {
			const oldest = this.tombstonedSessionIds.values().next().value;
			if (!oldest) break;
			this.tombstonedSessionIds.delete(oldest);
		}
		persistTombstonedSessionIds(this.tombstonedSessionIds);
		purgeSessionFromLocalStorage(sessionId);
		if (this.activeSessionId === key) {
			if (this.ws && this.wsAuthorized && this.ws.readyState === 1) {
				this.sendWsJson({
					type: "COPILOT_UNSUBSCRIBE",
					payload: { sessionId: key },
				});
			}
			this.activeSessionId = null;
		}
		this.projections.delete(key);
		this.lastSeqBySession.delete(key);
		this.callbacks.onSessionTombstoned?.(sessionId);
	}

	public setActiveSession(sessionId: string | null): void {
		const normalized =
			sessionId && isSessionUuid(sessionId) ? sessionId.toLowerCase() : null;
		if (normalized && this.tombstonedSessionIds.has(normalized)) {
			if (this.activeSessionId === normalized) {
				this.activeSessionId = null;
			}
			return;
		}
		if (this.activeSessionId === normalized) return;

		if (this.activeSessionId && this.ws && this.wsAuthorized && this.ws.readyState === 1) {
			this.sendWsJson({
				type: "COPILOT_UNSUBSCRIBE",
				payload: { sessionId: this.activeSessionId },
			});
		}

		if (this.activeFetchAbort) {
			this.activeFetchAbort.abort();
			this.activeFetchAbort = null;
		}

		this.activeSessionId = normalized;
		if (!normalized) return;

		if (this.ws && this.wsAuthorized && this.ws.readyState === 1) {
			this.sendWsJson({
				type: "COPILOT_SUBSCRIBE",
				payload: { sessionId: normalized },
			});
		}
		void this.catchUpSession(normalized);
	}

	public getProjection(sessionId: string): SessionProjection | undefined {
		return this.projections.get(sessionId.toLowerCase());
	}

	public getLastSyncedSeq(sessionId: string): number {
		return this.lastSeqBySession.get(sessionId.toLowerCase()) ?? 0;
	}

	public ingestEvent(rawEvent: unknown): SessionProjection | null {
		const parsed = copilotSyncEventSchema.safeParse(rawEvent);
		if (!parsed.success) {
			return null;
		}
		const ev: CopilotSyncEvent = parsed.data;
		const key = ev.sessionId.toLowerCase();
		const existing = this.projections.get(key);
		const nextProjection = existing
			? applyCopilotSyncEvent(existing, ev)
			: reduceCopilotEventLog(ev.sessionId, ev.organizationId, [ev]);

		this.projections.set(key, nextProjection);
		const prevSeq = this.lastSeqBySession.get(key) ?? 0;
		this.lastSeqBySession.set(key, Math.max(prevSeq, nextProjection.lastSeq));

		if (nextProjection.isDeleted) {
			this.callbacks.onSessionTombstoned?.(ev.sessionId);
		} else {
			this.callbacks.onProjectionUpdated(ev.sessionId, nextProjection);
		}
		return nextProjection;
	}

	public async catchUpSession(sessionId: string): Promise<number> {
		if (!isSessionUuid(sessionId) || !hasClinicalAuthToken() || isBrowserOffline()) {
			return 0;
		}
		const key = sessionId.toLowerCase();
		if (this.tombstonedSessionIds.has(key)) {
			return 0;
		}
		if (this.activeFetchAbort) {
			this.activeFetchAbort.abort();
		}
		const controller = new AbortController();
		this.activeFetchAbort = controller;

		let appliedCount = 0;
		let afterSeq = this.lastSeqBySession.get(key) ?? 0;
		let pages = 0;

		try {
			while (pages < 10 && !controller.signal.aborted) {
				pages += 1;
				const result = await fetchCopilotSessionEventsWithStatus(sessionId, afterSeq, {
					limit: 200,
					signal: controller.signal,
				});
				if (controller.signal.aborted) break;
				if (result.status === "not_found") {
					this.clearTombstonedSession(sessionId);
					return appliedCount;
				}
				if (result.status !== "ok") break;
				const delta = result.data;

				if (delta.tombstoned) {
					this.clearTombstonedSession(sessionId);
					return appliedCount;
				}

				if (delta.events.length > 0) {
					const firstOrgId = delta.events[0]?.organizationId;
					let projection = this.projections.get(key);
					if (!projection && firstOrgId) {
						projection = reduceCopilotEventLog(sessionId, firstOrgId, delta.events);
					} else if (projection) {
						for (const ev of delta.events) {
							projection = applyCopilotSyncEvent(projection, ev);
						}
					}
					if (projection) {
						this.projections.set(key, projection);
						this.lastSeqBySession.set(key, Math.max(afterSeq, projection.lastSeq, delta.latestSeq));
						appliedCount += delta.events.length;
						if (projection.isDeleted) {
							this.callbacks.onSessionTombstoned?.(sessionId);
							return appliedCount;
						}
						this.callbacks.onProjectionUpdated(sessionId, projection);
					}
				} else if (delta.latestSeq > afterSeq) {
					this.lastSeqBySession.set(key, delta.latestSeq);
				}

				afterSeq = delta.nextAfterSeq;
				if (!delta.hasMore) break;
			}
		} finally {
			if (this.activeFetchAbort === controller) {
				this.activeFetchAbort = null;
			}
		}

		return appliedCount;
	}

	public async flushOutboxSafe(): Promise<{ readonly flushed: number; readonly remaining: number }> {
		if (this.flushingOutbox) {
			return { flushed: 0, remaining: 0 };
		}
		this.flushingOutbox = true;
		try {
			return await flushPendingCopilotOutbox();
		} finally {
			this.flushingOutbox = false;
		}
	}

	private sendWsJson(frame: Record<string, unknown>): void {
		if (!this.ws || this.ws.readyState !== 1) return;
		try {
			this.ws.send(JSON.stringify(frame));
		} catch (err) {
			logger.warn("[copilotCrossDeviceSync] Failed sending WebSocket frame:", err);
		}
	}

	private closeWs(): void {
		this.wsAuthorized = false;
		if (!this.ws) return;
		const sock = this.ws;
		this.ws = null;
		sock.onopen = null;
		sock.onmessage = null;
		sock.onerror = null;
		sock.onclose = null;
		try {
			sock.close();
		} catch (err) {
			logger.debug("[copilotCrossDeviceSync] Socket close ignored:", err);
		}
	}

	private ensureWsConnected(): void {
		if (!this.running || !hasClinicalAuthToken() || isBrowserOffline()) return;
		if (typeof WebSocket === "undefined") return;
		if (this.ws && (this.ws.readyState === 0 || this.ws.readyState === 1)) {
			return;
		}

		const primaryUrl = resolveClinicWsUrl("/api/ws/schedule");
		const fallbackUrl = resolveClinicFallbackWsUrl("/api/ws/schedule", {
			allowDevPortFallback: isViteWsProxyDisabled(),
		});
		const targetUrl = this.useFallbackWs && fallbackUrl ? fallbackUrl : primaryUrl;
		if (!targetUrl) return;

		this.closeWs();
		let socket: WebSocket;
		try {
			socket = new WebSocket(targetUrl);
		} catch (err) {
			logger.warn("[copilotCrossDeviceSync] WebSocket construction failed:", err);
			return;
		}
		this.ws = socket;

		socket.onopen = () => {
			if (!this.running || this.ws !== socket) return;
			this.wsReconnectAttempts = 0;
			const clinicToken = safeLocalStorageGetItem(DENTE_CLINIC_TOKEN_KEY);
			const staffToken = safeLocalStorageGetItem(DENTE_STAFF_TOKEN_KEY);
			const token = staffToken || clinicToken;
			if (!token) {
				this.closeWs();
				return;
			}
			this.sendWsJson({
				type: "AUTH",
				payload: { token, clinicToken, staffToken },
			});
		};

		socket.onmessage = (event) => {
			if (!this.running || this.ws !== socket) return;
			if (typeof event.data !== "string" || event.data === "PONG") return;
			let parsed: unknown;
			try {
				parsed = JSON.parse(event.data);
			} catch (parseErr) {
				logger.debug("[copilotCrossDeviceSync] Non-JSON WS frame ignored:", parseErr);
				return;
			}
			if (!isPlainRecord(parsed) || typeof parsed.type !== "string") return;

			if (parsed.type === "AUTH_OK") {
				this.wsAuthorized = true;
				if (this.activeSessionId) {
					this.sendWsJson({
						type: "COPILOT_SUBSCRIBE",
						payload: { sessionId: this.activeSessionId },
					});
					void this.catchUpSession(this.activeSessionId);
				}
				return;
			}

			if (parsed.type === "COPILOT_EVENT" && isPlainRecord(parsed.payload)) {
				const rawEvent = parsed.payload.event;
				this.ingestEvent(rawEvent);
			}
		};

		socket.onerror = () => {
			if (!this.useFallbackWs && fallbackUrl && fallbackUrl !== primaryUrl) {
				this.useFallbackWs = true;
			}
		};

		socket.onclose = () => {
			this.wsAuthorized = false;
			if (this.ws === socket) {
				this.ws = null;
			}
			if (!this.running || !hasClinicalAuthToken()) return;
			if (typeof document !== "undefined" && document.hidden) return;
			this.wsReconnectAttempts += 1;
			if (this.wsReconnectAttempts > WS_MAX_RECONNECT_ATTEMPTS) return;
			const baseDelay = Math.min(
				WS_RECONNECT_BASE_MS * 2 ** (this.wsReconnectAttempts - 1),
				WS_RECONNECT_MAX_MS,
			);
			let randomFraction = 0.5;
			if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
				const buf = new Uint32Array(1);
				crypto.getRandomValues(buf);
				randomFraction = (buf[0] ?? 0) / 0xffffffff;
			}
			const delay = Math.max(
				WS_RECONNECT_BASE_MS,
				Math.round(baseDelay * (0.8 + randomFraction * 0.4)),
			);
			if (this.wsReconnectTimer) clearTimeout(this.wsReconnectTimer);
			this.wsReconnectTimer = setTimeout(() => {
				this.wsReconnectTimer = null;
				this.ensureWsConnected();
			}, delay);
			if (
				typeof this.wsReconnectTimer === "object" &&
				this.wsReconnectTimer !== null &&
				"unref" in this.wsReconnectTimer
			) {
				const unrefFn = Reflect.get(this.wsReconnectTimer, "unref");
				if (typeof unrefFn === "function") Reflect.apply(unrefFn, this.wsReconnectTimer, []);
			}
		};
	}
}

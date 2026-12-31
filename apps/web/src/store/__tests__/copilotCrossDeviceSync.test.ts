/**
 * @file apps/web/src/store/__tests__/copilotCrossDeviceSync.test.ts
 * @description Tests for 08S-SYNC client layer:
 * 1. `CopilotCrossDeviceSyncEngine` catch-up `GET /events?afterSeq=` + SSOT `reduceCopilotEventLog`
 * 2. Out-of-order WS `COPILOT_EVENT` ingestion + monotonic `taintedLabels` + tombstone removal
 * 3. Offline mutation queueing into `dente_clinic_outbox_v1` with UUIDv7 `Idempotency-Key`
 *    and automatic FIFO flush on `offline -> online` recovery
 * 4. `stopRemoteCopilotRun` + `copilotStore.stopActiveRun`
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { generateUuidV7, isUuidV7, type CopilotSyncEvent } from "@dental/shared";
import { setRuntimeDemoMode } from "../../lib/demoMode";
import {
	clearInMemoryStorageCache,
	DENTE_STAFF_TOKEN_KEY,
	flushPendingStorageWrites,
	resetInMemoryAuthTokens,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
} from "../../lib/safeLocalStorage";
import { resetOfflineDbConnection } from "../../services/offline/offlineStorage";
import {
	CopilotCrossDeviceSyncEngine,
	dispatchOrQueueCopilotMutation,
	flushPendingCopilotOutbox,
} from "../../services/sync/copilotCrossDeviceSync";
import {
	useCopilotStore,
	capCopilotThreads,
	markCopilotSessionTombstoned,
	pruneCopilotThreadMessagesByThreads,
	reloadCopilotStateForActiveOrg,
	replaceTombstonedCopilotThread,
	resolveCopilotMemoryStorageKey,
	resolveCopilotSettingsStorageKey,
	resolveCopilotThreadMessagesStorageKey,
	resolveCopilotThreadsStorageKey,
	saveCopilotThreadMessagesCapped,
	saveCopilotThreadsCapped,
} from "../copilotStore";
import { hydrateCopilotThreadMessages } from "../../components/copilot/studio/copilotStudioHelpers";
import {
	fetchRemoteMessagesWithStatus,
	fetchRemoteSessionByIdWithStatus,
	updateRemoteSessionWithStatus,
} from "../copilotSessionApi";
import { useCopilotStream } from "../../components/copilot/useCopilotModules/useCopilotStream";
import { renderToStaticMarkup } from "react-dom/server";
import React from "react";
import { onClinicEvent } from "../../lib/clinicEventBus";

describe("08S-SYNC Web Cross-Device Copilot Sync & Offline Outbox", () => {
	it("1. catchUpSession fetches incremental afterSeq deltas and projects state via SSOT reduceCopilotEventLog", async () => {
		const originalFetch = globalThis.fetch;
		const orgId = generateUuidV7();
		const sessionId = generateUuidV7();
		const seenUrls: string[] = [];

		const ev1: CopilotSyncEvent = {
			id: generateUuidV7(),
			organizationId: orgId,
			sessionId,
			seq: 1,
			deviceId: "desktop-pc",
			runtimeMode: "desktop_native",
			hlcTs: "H1760000000001:0@desktop-pc",
			createdAtIso: "2026-12-22T10:00:00.000Z",
			schemaVersion: 2,
			taintedLabels: [],
			eventType: "session_meta",
			payload: { title: "Разбор КТ 36", pinned: true },
		};
		const ev2: CopilotSyncEvent = {
			id: generateUuidV7(),
			organizationId: orgId,
			sessionId,
			seq: 2,
			deviceId: "android-phone",
			runtimeMode: "android_capacitor",
			hlcTs: "H1760000000002:0@android-phone",
			createdAtIso: "2026-12-22T10:01:00.000Z",
			schemaVersion: 2,
			taintedLabels: ["mcp:external_email"],
			eventType: "user_message",
			payload: { content: "Добавь имплант Osstem", source: "voice" },
		};
		const ev3: CopilotSyncEvent = {
			id: generateUuidV7(),
			organizationId: orgId,
			sessionId,
			seq: 3,
			deviceId: "web-chrome",
			runtimeMode: "web_browser",
			hlcTs: "H1760000000003:0@web-chrome",
			createdAtIso: "2026-12-22T10:02:00.000Z",
			schemaVersion: 2,
			taintedLabels: [],
			eventType: "assistant_message",
			payload: { content: "Добавил этап имплантации 36." },
		};

		try {
			setRuntimeDemoMode(false);
			safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "test-jwt-sync-delta");

			globalThis.fetch = (async (input: RequestInfo | URL) => {
				const rawUrl = String(input);
				seenUrls.push(rawUrl);
				const parsed = new URL(rawUrl, "http://127.0.0.1:4100");
				const afterSeq = Number(parsed.searchParams.get("afterSeq") ?? "0");
				const pageEvents = [ev1, ev2, ev3].filter((e) => e.seq > afterSeq);
				return new Response(
					JSON.stringify({
						data: {
							sessionId,
							events: pageEvents,
							latestSeq: 3,
							hasMore: false,
							nextAfterSeq: 3,
							tombstoned: false,
							serverTimeIso: "2026-12-22T10:02:05.000Z",
						},
					}),
					{ status: 200 },
				);
			}) as typeof fetch;

			let latestProjectionTitle: string | null = null;
			let latestProjectionCount = 0;
			let latestTainted: readonly string[] = [];

			const engine = new CopilotCrossDeviceSyncEngine({
				onProjectionUpdated: (_sid, projection) => {
					latestProjectionTitle = projection.title;
					latestProjectionCount = projection.messages.length;
					latestTainted = projection.taintedLabels;
				},
			});

			const appliedFirst = await engine.catchUpSession(sessionId);
			assert.equal(appliedFirst, 3);
			assert.equal(engine.getLastSyncedSeq(sessionId), 3);
			assert.equal(latestProjectionTitle, "Разбор КТ 36");
			assert.equal(latestProjectionCount, 2);
			assert.deepEqual(latestTainted, ["mcp:external_email"]);
			assert.ok(seenUrls[0]?.includes("afterSeq=0"));

			// Second catchUp requests afterSeq=3 and applies 0 new events
			const appliedSecond = await engine.catchUpSession(sessionId);
			assert.equal(appliedSecond, 0);
			assert.ok(seenUrls[1]?.includes("afterSeq=3"));

			// Tombstone event triggers onSessionTombstoned callback
			let tombstonedId: string | null = null;
			const engine2 = new CopilotCrossDeviceSyncEngine({
				onProjectionUpdated: () => {},
				onSessionTombstoned: (sid) => {
					tombstonedId = sid;
				},
			});
			engine2.ingestEvent({
				id: generateUuidV7(),
				organizationId: orgId,
				sessionId,
				seq: 4,
				deviceId: "desktop-pc",
				runtimeMode: "desktop_native",
				hlcTs: "H1760000000009:0@desktop-pc",
				createdAtIso: "2026-12-22T10:03:00.000Z",
				schemaVersion: 2,
				taintedLabels: [],
				eventType: "session_meta",
				payload: { tombstoned: true, deletedAtIso: "2026-12-22T10:03:00.000Z" },
			});
			assert.equal(tombstonedId, sessionId);
			engine.stop();
			engine2.stop();
		} finally {
			resetInMemoryAuthTokens();
			globalThis.fetch = originalFetch;
		}
	});

	it("2. Offline mutations queue into dente_clinic_outbox_v1 with UUIDv7 Idempotency-Key and flush on reconnect", async () => {
		const originalFetch = globalThis.fetch;
		const orgId = generateUuidV7();
		const sessionId = generateUuidV7();
		let isServerOnline = false;
		const receivedRequests: Array<{ url: string; method: string; idempotencyKey: string | null }> = [];

		try {
			resetOfflineDbConnection(true);
			setRuntimeDemoMode(false);
			safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "test-jwt-outbox");
			safeLocalStorageSetItem("dente_organization_id", orgId);

			globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
				const rawUrl = String(input);
				const method = init?.method ?? "GET";
				const headers = new Headers(init?.headers);
				const idempKey = headers.get("Idempotency-Key");
				if (!isServerOnline) {
					throw new TypeError("Failed to fetch: network offline");
				}
				receivedRequests.push({ url: rawUrl, method, idempotencyKey: idempKey });
				return new Response(JSON.stringify({ ok: true }), { status: 200 });
			}) as typeof fetch;

			// While offline, enqueue 2 Copilot mutations
			const q1 = await dispatchOrQueueCopilotMutation(
				{
					kind: "create_session",
					sessionId,
					payload: {
						id: sessionId,
						title: "Офлайн-сессия на планшете",
						summary: "Офлайн-сессия на планшете",
						runtimeMode: "android_capacitor",
					},
				},
				{ runtimeMode: "android_capacitor" },
			);
			const q2 = await dispatchOrQueueCopilotMutation(
				{
					kind: "update_session",
					sessionId,
					payload: {
						pinned: true,
						title: "Офлайн-сессия (закреплена)",
						runtimeMode: "android_capacitor",
					},
				},
				{ runtimeMode: "android_capacitor" },
			);

			assert.equal(q1.sent, false);
			assert.equal(q1.queued, true);
			assert.equal(isUuidV7(q1.idempotencyKey), true);
			assert.equal(q2.sent, false);
			assert.equal(q2.queued, true);
			assert.equal(isUuidV7(q2.idempotencyKey), true);
			assert.equal(receivedRequests.length, 0);

			// Network recovers -> flushPendingCopilotOutbox replays both in FIFO order with original UUIDv7 keys
			isServerOnline = true;
			const flushRes = await flushPendingCopilotOutbox();
			assert.equal(flushRes.flushed, 2);
			assert.equal(flushRes.remaining, 0);
			assert.equal(receivedRequests.length, 2);
			assert.equal(receivedRequests[0]?.method, "POST");
			assert.equal(receivedRequests[0]?.idempotencyKey, q1.idempotencyKey);
			assert.equal(receivedRequests[1]?.method, "PATCH");
			assert.equal(receivedRequests[1]?.idempotencyKey, q2.idempotencyKey);

			// Second flush is a no-op (queue drained)
			const flushAgain = await flushPendingCopilotOutbox();
			assert.equal(flushAgain.flushed, 0);
			assert.equal(flushAgain.remaining, 0);
		} finally {
			safeLocalStorageRemoveItem("dente_organization_id");
			resetOfflineDbConnection(true);
			resetInMemoryAuthTokens();
			globalThis.fetch = originalFetch;
		}
	});

	it("3. copilotStore.stopActiveRun calls POST /runs/:runId/stop with UUIDv7 Idempotency-Key and clears activeRunId", async () => {
		const originalFetch = globalThis.fetch;
		const sessionId = generateUuidV7();
		const runId = generateUuidV7();
		let stopUrl = "";
		let stopIdempKey = "";

		try {
			setRuntimeDemoMode(false);
			safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "test-jwt-stop-run");

			useCopilotStore.setState({
				threads: [
					{
						id: sessionId,
						title: "Активный запуск",
						updatedAt: "12:00",
						messageCount: 1,
						runStatus: "running",
						activeRunId: runId,
					},
				],
				activeThreadId: sessionId,
			});

			globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
				stopUrl = String(input);
				const headers = new Headers(init?.headers);
				stopIdempKey = headers.get("Idempotency-Key") ?? "";
				return new Response(JSON.stringify({ ok: true, stopped: true, runStatus: "stopped" }), {
					status: 200,
				});
			}) as typeof fetch;

			const stopped = await useCopilotStore.getState().stopActiveRun(sessionId);
			assert.equal(stopped, true);
			assert.ok(stopUrl.includes(`/api/agent/sessions/${sessionId}/runs/${runId}/stop`));
			assert.equal(isUuidV7(stopIdempKey), true);

			const thread = useCopilotStore.getState().threads.find((t) => t.id === sessionId);
			assert.equal(thread?.runStatus, "stopped");
			assert.equal(thread?.activeRunId, null);
		} finally {
			resetInMemoryAuthTokens();
			globalThis.fetch = originalFetch;
		}
	});

	it("4. HTTP 404 on GET /events tombstones stale sessionId persistently and purges localStorage across reloads (F5)", async () => {
		const originalFetch = globalThis.fetch;
		const originalLocalStorage = Reflect.get(globalThis, "localStorage");
		const storageMap = new Map<string, string>();
		const localStorageMock = {
			getItem: (key: string) => storageMap.get(key) ?? null,
			setItem: (key: string, value: string) => {
				storageMap.set(key, value);
			},
			removeItem: (key: string) => {
				storageMap.delete(key);
			},
		};
		const staleSessionId = generateUuidV7();
		let fetchCount = 0;
		const tombstoned: string[] = [];

		try {
			Reflect.set(globalThis, "localStorage", localStorageMock);
			storageMap.set(
				resolveCopilotThreadsStorageKey(),
				JSON.stringify([{ id: staleSessionId, title: "Мёртвый диалог", updatedAt: "10:00", messageCount: 1 }]),
			);
			storageMap.set(
				resolveCopilotThreadMessagesStorageKey(),
				JSON.stringify({ [staleSessionId]: [{ id: "m-1", role: "user", text: "Привет" }] }),
			);
			setRuntimeDemoMode(false);
			safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "test-jwt-stale-404");

			globalThis.fetch = (async () => {
				fetchCount += 1;
				return new Response(JSON.stringify({ error: "Session not found" }), {
					status: 404,
					headers: { "Content-Type": "application/json" },
				});
			}) as typeof fetch;

			const engine = new CopilotCrossDeviceSyncEngine({
				onProjectionUpdated: () => {},
				onSessionTombstoned: (sid) => {
					tombstoned.push(sid);
				},
			});

			const firstCount = await engine.catchUpSession(staleSessionId);
			assert.equal(firstCount, 0);
			assert.equal(fetchCount, 1);
			assert.deepEqual(tombstoned, [staleSessionId]);

			// Persisted threads and messages must have purged the dead 404 session immediately
			const remainingThreads = JSON.parse(storageMap.get(resolveCopilotThreadsStorageKey()) ?? "[]") as Array<{ id: string }>;
			assert.deepEqual(remainingThreads, [], "Dead 404 session must be purged from org-scoped dente_copilot_threads");
			const remainingMessages = JSON.parse(storageMap.get(resolveCopilotThreadMessagesStorageKey()) ?? "{}") as Record<string, unknown>;
			assert.equal(staleSessionId in remainingMessages, false, "Dead 404 session messages must be purged");

			// Subsequent catchUpSession and setActiveSession must NOT re-fetch the dead 404 session
			const secondCount = await engine.catchUpSession(staleSessionId);
			assert.equal(secondCount, 0);
			engine.setActiveSession(staleSessionId);
			await new Promise((r) => setTimeout(r, 20));
			assert.equal(fetchCount, 1, "Dead 404 session must never be polled again in the same tab");
			engine.stop();

			// Simulate full page reload (F5): new engine instance reads persisted tombstones -> 0 fetches for dead ID
			const reloadedEngine = new CopilotCrossDeviceSyncEngine({
				onProjectionUpdated: () => {},
			});
			const afterReloadCount = await reloadedEngine.catchUpSession(staleSessionId);
			assert.equal(afterReloadCount, 0);
			reloadedEngine.setActiveSession(staleSessionId);
			await new Promise((r) => setTimeout(r, 20));
			assert.equal(fetchCount, 1, "Reloaded engine (F5) must issue 0 requests to dead 404 sessionId");
			reloadedEngine.stop();
		} finally {
			resetInMemoryAuthTokens();
			Reflect.set(globalThis, "localStorage", originalLocalStorage);
			globalThis.fetch = originalFetch;
		}
	});

	it("5. capCopilotThreads, saveCopilotThreadsCapped, and saveCopilotThreadMessagesCapped keep pinned & activeThreadId, cap unpinned at 50, prune orphaned messages, and trim under QuotaExceededError", () => {
		const originalLocalStorage = Reflect.get(globalThis, "localStorage");
		const storageMap = new Map<string, string>();
		let maxBytes = Number.POSITIVE_INFINITY;
		const localStorageMock = {
			get length() {
				return storageMap.size;
			},
			key: (i: number) => Array.from(storageMap.keys())[i] ?? null,
			getItem: (key: string) => storageMap.get(key) ?? null,
			setItem: (key: string, value: string) => {
				if (value.length > maxBytes) {
					const err = new Error("QuotaExceededError");
					err.name = "QuotaExceededError";
					throw err;
				}
				storageMap.set(key, value);
			},
			removeItem: (key: string) => {
				storageMap.delete(key);
			},
		};

		try {
			Reflect.set(globalThis, "localStorage", localStorageMock);
			const pinnedThread = {
				id: "pinned-1",
				title: "Важный кейс 16 зуба",
				updatedAt: "09:00",
				messageCount: 12,
				pinned: true,
			};
			const unpinnedThreads = Array.from({ length: 65 }, (_, idx) => ({
				id: `thread-${idx}`,
				title: `Диалог #${idx} ${"x".repeat(40)}`,
				updatedAt: "10:00",
				messageCount: idx,
				pinned: false,
			}));
			const activeOldId = "thread-60";
			const allThreads = [...unpinnedThreads.slice(0, 10), pinnedThread, ...unpinnedThreads.slice(10)];

			const capped = capCopilotThreads(allThreads, 50, [activeOldId]);
			assert.equal(capped.length, 52, "Must keep 1 pinned + 1 preserved activeThreadId + 50 newest unpinned");
			assert.equal(capped.some((t) => t.id === "pinned-1"), true);
			assert.equal(capped.some((t) => t.id === activeOldId), true, "Active old unpinned thread must survive capping");
			assert.equal(capped.some((t) => t.id === "thread-0"), true);
			assert.equal(capped.some((t) => t.id === "thread-49"), true);
			assert.equal(capped.some((t) => t.id === "thread-50"), false);

			// Orphaned message pruning keeps only surviving thread IDs (pinned + active + kept unpinned)
			const allMessages: Record<string, Array<{ id: string; role: "user" | "assistant"; text: string }>> = {
				"pinned-1": [{ id: "m-pin", role: "user", text: "Закреплённое сообщение" }],
				[activeOldId]: [{ id: "m-act", role: "user", text: "Активный старый тред" }],
				"thread-0": [{ id: "m-0", role: "user", text: "Свежий диалог" }],
				"thread-64": [{ id: "m-64", role: "user", text: "Удаляемый сирота" }],
				"ghost-orphan": [{ id: "m-ghost", role: "assistant", text: "Мёртвый сирота" }],
			};
			const pruned = pruneCopilotThreadMessagesByThreads(allMessages, capped, [activeOldId]);
			assert.equal("pinned-1" in pruned, true);
			assert.equal(activeOldId in pruned, true);
			assert.equal("thread-0" in pruned, true);
			assert.equal("thread-64" in pruned, false, "Evicted unpinned thread messages must be pruned");
			assert.equal("ghost-orphan" in pruned, false, "Orphaned message key must be pruned");

			// Force quota error so saveCopilotThreadsCapped trims oldest unpinned while preserving pinned + active
			maxBytes = 1500;
			const savedUnderQuota = saveCopilotThreadsCapped(allThreads, {
				immediate: true,
				preserveThreadIds: [activeOldId],
			});
			assert.equal(savedUnderQuota.some((t) => t.id === "pinned-1"), true, "Pinned thread must survive quota trimming");
			assert.equal(savedUnderQuota.some((t) => t.id === activeOldId), true, "Active thread must survive quota trimming");
			assert.ok(savedUnderQuota.length < 52, "Oldest unpinned threads must be trimmed under quota pressure");
			const persisted = JSON.parse(storageMap.get(resolveCopilotThreadsStorageKey()) ?? "[]") as Array<{ id: string }>;
			assert.equal(persisted.some((t) => t.id === "pinned-1"), true);
			assert.equal(persisted.length, savedUnderQuota.length);

			// Force quota error on dente_copilot_thread_messages so oldest unpinned histories drop first while pinned & active stay
			maxBytes = 900;
			const heavyMessages: Record<string, Array<{ id: string; role: "user" | "assistant"; text: string }>> = {
				"pinned-1": [{ id: "m-p", role: "user", text: "ok" }],
				[activeOldId]: [{ id: "m-a", role: "user", text: "act" }],
				"thread-0": [{ id: "m-new", role: "user", text: "n".repeat(450) }],
				"thread-1": [{ id: "m-old", role: "user", text: "o".repeat(450) }],
				"ghost-orphan": [{ id: "m-g", role: "user", text: "g".repeat(300) }],
			};
			const savedMsgsUnderQuota = saveCopilotThreadMessagesCapped(heavyMessages, [pinnedThread, unpinnedThreads[0]!, unpinnedThreads[1]!, unpinnedThreads[60]!], {
				immediate: true,
				preserveThreadIds: [activeOldId],
			});
			assert.equal("pinned-1" in savedMsgsUnderQuota, true);
			assert.equal(activeOldId in savedMsgsUnderQuota, true);
			assert.equal("thread-1" in savedMsgsUnderQuota, false, "Oldest unpinned message history must be evicted first under quota");
			assert.equal("ghost-orphan" in savedMsgsUnderQuota, false);

			// Direct store action test: saveThreadMessages updates preview/count and prunes orphan keys
			maxBytes = Number.POSITIVE_INFINITY;
			useCopilotStore.setState({
				threads: [pinnedThread, unpinnedThreads[0]!],
				activeThreadId: "thread-0",
				threadMessages: {
					"pinned-1": [{ id: "m-pin", role: "user", text: "Pinned" }],
					"ghost-orphan": [{ id: "m-ghost", role: "assistant", text: "Stale" }],
				},
			});
			useCopilotStore.getState().saveThreadMessages("thread-0", [
				{ id: "m-save-1", role: "user", text: "Обнови смету на 16 зуб" },
			]);
			const afterSaveState = useCopilotStore.getState();
			assert.equal(afterSaveState.threads.find((t) => t.id === "thread-0")?.messageCount, 1);
			assert.equal(afterSaveState.threads.find((t) => t.id === "thread-0")?.previewText, "Обнови смету на 16 зуб");
			assert.equal("thread-0" in afterSaveState.threadMessages, true);
			assert.equal("ghost-orphan" in afterSaveState.threadMessages, false);
		} finally {
			Reflect.set(globalThis, "localStorage", originalLocalStorage);
		}
	});

	it("6. saveCopilotThreadsCapped and saveCopilotThreadMessagesCapped keep in-memory items when storage is unavailable or blocked", () => {
		const originalLocalStorage = Reflect.get(globalThis, "localStorage");
		const blockedStorage = {
			get length() { return 0; },
			key: () => null,
			getItem: () => null,
			setItem: () => {
				const err = new Error("SecurityError: storage blocked");
				err.name = "SecurityError";
				throw err;
			},
			removeItem: () => {},
		};
		try {
			Reflect.set(globalThis, "localStorage", undefined);
			const t1 = { id: "t-1", title: "Первый", updatedAt: "10:00", messageCount: 0, pinned: false };
			const t2 = { id: "t-2", title: "Второй", updatedAt: "10:01", messageCount: 0, pinned: false };
			const keptNoStorage = saveCopilotThreadsCapped([t2, t1], { immediate: true, preserveThreadIds: ["t-2"] });
			assert.equal(keptNoStorage.length, 2, "Unavailable storage must not drop unpinned threads from RAM");
			const msgsKeptNoStorage = saveCopilotThreadMessagesCapped(
				{ "t-1": [{ id: "m1", role: "user", text: "hi" }], "t-2": [{ id: "m2", role: "user", text: "yo" }] },
				[t2, t1],
				{ immediate: true, preserveThreadIds: ["t-2"] },
			);
			assert.equal(Object.keys(msgsKeptNoStorage).length, 2);

			Reflect.set(globalThis, "localStorage", blockedStorage);
			const keptBlocked = saveCopilotThreadsCapped([t2, t1], { immediate: true, preserveThreadIds: ["t-2"] });
			assert.equal(keptBlocked.length, 2, "Blocked storage (SecurityError) must not drop unpinned threads from RAM");
		} finally {
			Reflect.set(globalThis, "localStorage", originalLocalStorage);
		}
	});

	it("7. Hot-swap org-a <-> org-b strictly isolates Copilot threads, messages, memory, and settings (152-FZ)", () => {
		const originalLocalStorage = Reflect.get(globalThis, "localStorage");
		const storageMap = new Map<string, string>();
		const localStorageMock = {
			get length() {
				return storageMap.size;
			},
			key: (i: number) => Array.from(storageMap.keys())[i] ?? null,
			getItem: (key: string) => storageMap.get(key) ?? null,
			setItem: (key: string, value: string) => {
				storageMap.set(key, String(value));
			},
			removeItem: (key: string) => {
				storageMap.delete(key);
			},
		};
		try {
			Reflect.set(globalThis, "localStorage", localStorageMock);
			clearInMemoryStorageCache();
			setRuntimeDemoMode(false);

			// Switch to org-a and persist threads/messages/memory/settings
			safeLocalStorageSetItem("dente_organization_id", "org-a", true);
			reloadCopilotStateForActiveOrg("org-a");
			const threadA = useCopilotStore.getState().createThread("Пациент А", "КТ 16 Клиника А");
			useCopilotStore.getState().saveThreadMessages(threadA, [
				{ id: "ma-1", role: "user", text: "Диагноз клиники А" },
			]);
			useCopilotStore.getState().addMemoryFact("protocols", "Протокол клиники А");
			useCopilotStore.getState().updateSettings({ customDoctorInstructions: "Инструкция клиники А" });
			flushPendingStorageWrites();

			assert.equal(storageMap.get("dente_copilot_threads"), undefined);
			assert.equal(storageMap.get("dente_copilot_thread_messages"), undefined);
			assert.equal(storageMap.get("dente_copilot_memory"), undefined);
			assert.equal(storageMap.get("dente_copilot_settings"), undefined);
			assert.ok(storageMap.get(resolveCopilotThreadsStorageKey("org-a"))?.includes("КТ 16 Клиника А"));
			assert.ok(storageMap.get(resolveCopilotThreadMessagesStorageKey("org-a"))?.includes("Диагноз клиники А"));
			assert.ok(storageMap.get(resolveCopilotMemoryStorageKey("org-a"))?.includes("Протокол клиники А"));
			assert.ok(storageMap.get(resolveCopilotSettingsStorageKey("org-a"))?.includes("Инструкция клиники А"));

			// Hot-swap to org-b WITHOUT logout: Clinic A state MUST NOT leak into Clinic B
			safeLocalStorageSetItem("dente_organization_id", "org-b", true);
			reloadCopilotStateForActiveOrg("org-b");
			assert.equal(useCopilotStore.getState().threads.length, 0);
			assert.deepEqual(useCopilotStore.getState().threadMessages, {});
			assert.equal(useCopilotStore.getState().memoryFacts.length, 0);
			assert.equal(useCopilotStore.getState().settings.customDoctorInstructions, "");

			const threadB = useCopilotStore.getState().createThread("Пациент Б", "Смета Клиника Б");
			useCopilotStore.getState().addMemoryFact("materials", "Материал клиники Б");
			flushPendingStorageWrites();

			// Switch back to org-a: Clinic A threads, messages, memory, and settings MUST restore cleanly
			safeLocalStorageSetItem("dente_organization_id", "org-a", true);
			reloadCopilotStateForActiveOrg("org-a");
			assert.equal(useCopilotStore.getState().threads.some((t) => t.id === threadA), true);
			assert.equal(useCopilotStore.getState().threads.some((t) => t.id === threadB), false);
			assert.equal(useCopilotStore.getState().threadMessages[threadA]?.[0]?.text, "Диагноз клиники А");
			assert.equal(useCopilotStore.getState().memoryFacts[0]?.fact, "Протокол клиники А");
			assert.equal(useCopilotStore.getState().settings.customDoctorInstructions, "Инструкция клиники А");
		} finally {
			clearInMemoryStorageCache();
			Reflect.set(globalThis, "localStorage", originalLocalStorage);
		}
	});

	it("8. ROT-COPILOT-STALE-SESSION-404: API status helpers distinguish 404 from 401/500 and loadThreadMessages tombstones strictly on 404", async () => {
		const originalFetch = globalThis.fetch;
		const staleId = generateUuidV7();
		const protectedId = generateUuidV7();
		const requestedUrls: string[] = [];

		try {
			setRuntimeDemoMode(false);
			safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "test-jwt-404-vs-500");

			useCopilotStore.setState({
				threads: [
					{ id: protectedId, title: "Живой диалог", updatedAt: "10:00", messageCount: 1 },
				],
				activeThreadId: protectedId,
				threadMessages: {
					[protectedId]: [{ id: "m-keep", role: "user", text: "Не терять при 401/500" }],
				},
			});

			let statusToReturn = 401;
			globalThis.fetch = (async (input: RequestInfo | URL) => {
				requestedUrls.push(String(input));
				return new Response(JSON.stringify({ error: `HTTP ${statusToReturn}` }), {
					status: statusToReturn,
					headers: { "Content-Type": "application/json" },
				});
			}) as typeof fetch;

			// 401 & 500 must NOT tombstone or wipe cached messages
			for (const code of [401, 500]) {
				statusToReturn = code;
				assert.equal((await fetchRemoteSessionByIdWithStatus(protectedId)).status, "error");
				assert.equal((await fetchRemoteMessagesWithStatus(protectedId)).status, "error");
				assert.equal(await updateRemoteSessionWithStatus(protectedId, { title: "X" }, { silentToast: true }), "error");
				const cached = await useCopilotStore.getState().loadThreadMessages(protectedId);
				assert.equal(cached[0]?.text, "Не терять при 401/500", `HTTP ${code} must preserve cached messages`);
				assert.equal(useCopilotStore.getState().threads.some((t) => t.id === protectedId), true);
			}

			// 404 on /sessions/:id tombstones staleId immediately and NEVER fires /messages for it
			statusToReturn = 404;
			requestedUrls.length = 0;
			assert.equal((await fetchRemoteSessionByIdWithStatus(staleId)).status, "not_found");
			assert.equal((await fetchRemoteMessagesWithStatus(staleId)).status, "not_found");
			assert.equal(await updateRemoteSessionWithStatus(staleId, { title: "X" }, { silentToast: true }), "not_found");

			requestedUrls.length = 0;
			const emptyRes = await useCopilotStore.getState().loadThreadMessages(staleId);
			assert.deepEqual(emptyRes, []);
			assert.equal(requestedUrls.some((u) => u.includes("/messages")), false, "Must skip /messages after /sessions/:id 404");

			// Second loadThreadMessages for tombstoned ID fires 0 network requests
			requestedUrls.length = 0;
			await useCopilotStore.getState().loadThreadMessages(staleId);
			assert.equal(requestedUrls.length, 0, "Tombstoned sessionId must trigger 0 subsequent requests");

			// hydrateCopilotThreadMessages tombstones on 404 from /events
			const staleHydrateId = generateUuidV7();
			assert.equal(await hydrateCopilotThreadMessages(staleHydrateId), null);
			requestedUrls.length = 0;
			await useCopilotStore.getState().loadThreadMessages(staleHydrateId);
			assert.equal(requestedUrls.length, 0, "hydrateCopilotThreadMessages 404 must tombstone session");

			// Protected session stays alive in store
			assert.equal(useCopilotStore.getState().threads.some((t) => t.id === protectedId), true);
		} finally {
			resetInMemoryAuthTokens();
			globalThis.fetch = originalFetch;
		}
	});

	it("9. createThread does NOT fire GET /events before POST /api/agent/sessions commits (prevents self-404 race)", async () => {
		const originalFetch = globalThis.fetch;
		const callOrder: string[] = [];
		let resolveCreate: ((res: Response) => void) | null = null;

		try {
			setRuntimeDemoMode(false);
			safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "test-jwt-create-race");

			globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
				const url = String(input);
				const method = init?.method ?? "GET";
				callOrder.push(`${method} ${url}`);
				if (method === "POST" && url.includes("/api/agent/sessions")) {
					return new Promise<Response>((resolve) => {
						resolveCreate = resolve;
					});
				}
				return new Response(
					JSON.stringify({
						data: {
							sessionId: "01945000-0000-7000-8000-000000000111",
							events: [],
							latestSeq: 0,
							hasMore: false,
							nextAfterSeq: 0,
							tombstoned: false,
							serverTimeIso: new Date().toISOString(),
						},
					}),
					{ status: 200 },
				);
			}) as typeof fetch;

			const createdId = useCopilotStore.getState().createThread("Иванов", "Новый диалог без гонки");
			await new Promise((r) => setTimeout(r, 15));
			assert.equal(
				callOrder.some((c) => c.includes("/events")),
				false,
				"GET /events must NOT fire before POST /api/agent/sessions resolves",
			);

			resolveCreate?.(new Response(JSON.stringify({ ok: true, id: createdId }), { status: 201 }));
			await new Promise((r) => setTimeout(r, 25));
			assert.equal(
				callOrder.some((c) => c.includes(`/api/agent/sessions/${createdId}/events`)),
				true,
				"GET /events should subscribe after POST /api/agent/sessions commits",
			);
			assert.equal(
				useCopilotStore.getState().threads.some((t) => t.id === createdId),
				true,
				"New thread must remain active and never be self-tombstoned",
			);
		} finally {
			resetInMemoryAuthTokens();
			globalThis.fetch = originalFetch;
		}
	});

	it("10. flushPendingCopilotOutbox drops dead 404 update_session and unblocks subsequent queued mutations, while keeping 500 entries", async () => {
		const originalFetch = globalThis.fetch;
		const orgId = generateUuidV7();
		const deadSessionId = generateUuidV7();
		const requests: string[] = [];

		try {
			resetOfflineDbConnection(true);
			setRuntimeDemoMode(false);
			safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "test-jwt-outbox-404");
			safeLocalStorageSetItem("dente_organization_id", orgId);

			await dispatchOrQueueCopilotMutation(
				{
					kind: "update_session",
					sessionId: deadSessionId,
					payload: { title: "Устаревшее обновление" },
				},
				{ forceQueue: true },
			);
			await dispatchOrQueueCopilotMutation(
				{
					kind: "save_settings",
					settings: { trustLevel: "balanced" },
				},
				{ forceQueue: true },
			);

			// Simulate HTTP 500 on first attempt -> outbox must STOP and preserve both items
			globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
				requests.push(`${init?.method ?? "GET"} ${String(input)}`);
				return new Response(JSON.stringify({ error: "Server error" }), { status: 500 });
			}) as typeof fetch;

			const res500 = await flushPendingCopilotOutbox();
			assert.equal(res500.flushed, 0);
			assert.equal(res500.remaining, 2, "HTTP 500 must keep both mutations queued");
			assert.equal(requests.length, 1, "HTTP 500 must pause queue draining immediately");

			// Simulate HTTP 404 on dead update_session -> dead item dropped & tombstoned, save_settings FLUSHED!
			requests.length = 0;
			globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
				const url = String(input);
				requests.push(`${init?.method ?? "GET"} ${url}`);
				if (url.includes(deadSessionId)) {
					return new Response(JSON.stringify({ error: "NotFound" }), { status: 404 });
				}
				return new Response(JSON.stringify({ ok: true }), { status: 200 });
			}) as typeof fetch;

			const res404 = await flushPendingCopilotOutbox();
			assert.equal(res404.flushed, 1, "save_settings behind dead 404 update_session must flush cleanly");
			assert.equal(res404.remaining, 0);
			assert.ok(requests.some((r) => r.includes("/api/agent/settings")));

			markCopilotSessionTombstoned(deadSessionId);
		} finally {
			safeLocalStorageRemoveItem("dente_organization_id");
			resetOfflineDbConnection(true);
			resetInMemoryAuthTokens();
			globalThis.fetch = originalFetch;
		}
	});

	it("11. useCopilotStream recovers once from stale session 404 with a calm toast and fresh UUID, and never resets session on 401/500", async () => {
		const originalFetch = globalThis.fetch;
		const staleSessionId = generateUuidV7();
		const capturedSessionIds: string[] = [];
		const capturedToasts: Array<{ text: string; type: string }> = [];
		const unsubToast = onClinicEvent("toast:show", (detail) => {
			if (detail && typeof detail === "object" && "text" in detail && typeof detail.text === "string") {
				capturedToasts.push({
					text: detail.text,
					type: "type" in detail && typeof detail.type === "string" ? detail.type : "info",
				});
			}
		});

		try {
			setRuntimeDemoMode(false);
			safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "test-jwt-stream-404");

			useCopilotStore.setState({
				threads: [
					{ id: staleSessionId, title: "Удалённый на сервере", updatedAt: "10:00", messageCount: 1 },
				],
				activeThreadId: staleSessionId,
			});

			let capturedStreamFn: ((path: string, body: unknown) => Promise<void>) | null = null;
			const noop = () => {};
			const Harness: React.FC = () => {
				const stream = useCopilotStream({
					apiBaseUrl: "",
					isOpen: false,
					setPhase: noop,
					setMessages: noop,
					setPending: noop,
					setProactiveAlerts: noop,
					setWhatsappHitLCards: noop,
					cacheNames: noop,
				});
				capturedStreamFn = stream.streamRequest;
				return null;
			};
			renderToStaticMarkup(React.createElement(Harness));
			assert.ok(capturedStreamFn);
			const streamFn = capturedStreamFn as (path: string, body: unknown) => Promise<void>;

			// 404 on first attempt -> replaces dead session, retries once with fresh UUID -> 200 OK
			globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
				const parsed = JSON.parse(String(init?.body ?? "{}")) as { sessionId?: string };
				if (parsed.sessionId) capturedSessionIds.push(parsed.sessionId);
				if (capturedSessionIds.length === 1) {
					return new Response(JSON.stringify({ error: "NotFound" }), { status: 404 });
				}
				const encoder = new TextEncoder();
				const body = new ReadableStream({
					start(controller) {
						controller.enqueue(encoder.encode('event: done\ndata: {"type":"done","text":"Ок"}\n\n'));
						controller.close();
					},
				});
				return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
			}) as typeof fetch;

			await streamFn("/api/agent/chat", {
				sessionId: staleSessionId,
				conversationId: staleSessionId,
				messages: [{ role: "user", content: "Привет" }],
			});

			assert.equal(capturedSessionIds.length, 2);
			assert.equal(capturedSessionIds[0], staleSessionId);
			const freshId = capturedSessionIds[1];
			assert.ok(freshId && freshId !== staleSessionId && isUuidV7(freshId));
			assert.equal(useCopilotStore.getState().activeThreadId, freshId);
			assert.equal(useCopilotStore.getState().threads.some((t) => t.id === staleSessionId), false);
			assert.ok(
				capturedToasts.some((t) => t.type === "info" && t.text.includes("Предыдущий диалог завершён")),
				"Must show calm info toast instead of red error",
			);

			// 401/500 must NOT reset activeThreadId or emit stale-session retry
			const liveSessionId = freshId;
			capturedSessionIds.length = 0;
			globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
				const parsed = JSON.parse(String(init?.body ?? "{}")) as { sessionId?: string };
				if (parsed.sessionId) capturedSessionIds.push(parsed.sessionId);
				return new Response(JSON.stringify({ error: "Server error" }), { status: 500 });
			}) as typeof fetch;

			await streamFn("/api/agent/chat", {
				sessionId: liveSessionId,
				conversationId: liveSessionId,
				messages: [{ role: "user", content: "Ещё запрос" }],
			});
			assert.equal(capturedSessionIds.length, 1, "HTTP 500 must not silently restart session");
			assert.equal(useCopilotStore.getState().activeThreadId, liveSessionId);

			// Cleanup exported helper check
			replaceTombstonedCopilotThread(generateUuidV7(), liveSessionId);
		} finally {
			unsubToast();
			resetInMemoryAuthTokens();
			globalThis.fetch = originalFetch;
		}
	});
});

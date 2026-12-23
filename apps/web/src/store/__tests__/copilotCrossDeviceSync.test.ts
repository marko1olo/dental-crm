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
	DENTE_STAFF_TOKEN_KEY,
	resetInMemoryAuthTokens,
	safeLocalStorageSetItem,
} from "../../lib/safeLocalStorage";
import { resetOfflineDbConnection } from "../../services/offline/offlineStorage";
import {
	CopilotCrossDeviceSyncEngine,
	dispatchOrQueueCopilotMutation,
	flushPendingCopilotOutbox,
} from "../../services/sync/copilotCrossDeviceSync";
import { useCopilotStore } from "../copilotStore";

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
		const sessionId = generateUuidV7();
		let isServerOnline = false;
		const receivedRequests: Array<{ url: string; method: string; idempotencyKey: string | null }> = [];

		try {
			resetOfflineDbConnection(true);
			setRuntimeDemoMode(false);
			safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "test-jwt-outbox");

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
});

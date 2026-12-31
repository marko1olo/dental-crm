import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
	VoiceOfflineQueue,
	formatRestoredDictationsBadge,
	type PendingTranscriptionRecord,
} from "../VoiceOfflineQueue";
import {
	executeDefaultSyncHandler,
	fetchSpeechRecordingChunks,
} from "../offlineQueue/offlineQueueNetworkSync";
import { UnifiedAudioClient } from "../UnifiedAudioClient";

describe("VoiceOfflineQueue: IndexedDB / In-Memory Resilient Storage", () => {
	it("correctly formats Russian pluralization for restored dictation badges", () => {
		assert.strictEqual(
			formatRestoredDictationsBadge(1),
			"Восстановлено 1 надиктованное сообщение после обрыва сети",
		);
		assert.strictEqual(
			formatRestoredDictationsBadge(2),
			"Восстановлено 2 надиктованных сообщения после обрыва сети",
		);
		assert.strictEqual(
			formatRestoredDictationsBadge(3),
			"Восстановлено 3 надиктованных сообщения после обрыва сети",
		);
		assert.strictEqual(
			formatRestoredDictationsBadge(4),
			"Восстановлено 4 надиктованных сообщения после обрыва сети",
		);
		assert.strictEqual(
			formatRestoredDictationsBadge(5),
			"Восстановлено 5 надиктованных сообщений после обрыва сети",
		);
		assert.strictEqual(
			formatRestoredDictationsBadge(11),
			"Восстановлено 11 надиктованных сообщений после обрыва сети",
		);
		assert.strictEqual(
			formatRestoredDictationsBadge(12),
			"Восстановлено 12 надиктованных сообщений после обрыва сети",
		);
		assert.strictEqual(
			formatRestoredDictationsBadge(14),
			"Восстановлено 14 надиктованных сообщений после обрыва сети",
		);
		assert.strictEqual(
			formatRestoredDictationsBadge(21),
			"Восстановлено 21 надиктованное сообщение после обрыва сети",
		);
		assert.strictEqual(
			formatRestoredDictationsBadge(22),
			"Восстановлено 22 надиктованных сообщения после обрыва сети",
		);
		assert.strictEqual(
			formatRestoredDictationsBadge(25),
			"Восстановлено 25 надиктованных сообщений после обрыва сети",
		);
		assert.strictEqual(
			formatRestoredDictationsBadge(101),
			"Восстановлено 101 надиктованное сообщение после обрыва сети",
		);
		assert.strictEqual(
			formatRestoredDictationsBadge(102),
			"Восстановлено 102 надиктованных сообщения после обрыва сети",
		);
		assert.strictEqual(
			formatRestoredDictationsBadge(111),
			"Восстановлено 111 надиктованных сообщений после обрыва сети",
		);
	});

	it("enqueues dictation segments with clinical context and default pending status", async () => {
		const queue = new VoiceOfflineQueue({ autoSyncIntervalMs: 0 });

		const record = await queue.enqueue({
			durationMs: 3200,
			audioBase64: "UklGRi4AAABXQVZFZm10IBAAAAABAAEA",
			rawText: "Кариес зуба 46, глубокая полость",
			specialty: "therapy",
			context: {
				organizationId: "org-101",
				patientId: "pat-202",
				visitId: "vis-303",
			},
		});

		assert.ok(record.id.startsWith("voice_off_"));
		assert.strictEqual(record.durationMs, 3200);
		assert.strictEqual(record.status, "pending");
		assert.strictEqual(record.retryCount, 0);
		assert.strictEqual(record.specialty, "therapy");
		assert.strictEqual(record.context.patientId, "pat-202");
		assert.strictEqual(record.context.visitId, "vis-303");
		assert.strictEqual(record.context.organizationId, "org-101");

		const fetched = await queue.get(record.id);
		assert.ok(fetched);
		assert.strictEqual(fetched?.id, record.id);
		assert.strictEqual(fetched?.rawText, "Кариес зуба 46, глубокая полость");

		queue.dispose();
	});

	it("supports full CRUD, status transitions and pending filtering", async () => {
		const queue = new VoiceOfflineQueue({
			maxRetries: 3,
			autoSyncIntervalMs: 0,
		});
		queue.setActiveOrganizationId("org-crud-test");
		await queue.clearAll();

		const rec1 = await queue.enqueue({
			durationMs: 1500,
			rawText: "Фрагмент 1",
		});
		const rec2 = await queue.enqueue({
			durationMs: 2000,
			rawText: "Фрагмент 2",
		});

		let pending = await queue.getPending();
		assert.strictEqual(pending.length, 2);
		assert.strictEqual(await queue.countPending(), 2);

		// Переводим rec1 в synced
		await queue.updateStatus(rec1.id, "synced", {
			syncedAt: Date.now(),
		});

		pending = await queue.getPending();
		assert.strictEqual(pending.length, 1);
		assert.strictEqual(pending[0]?.id, rec2.id);

		// Переводим rec2 в failed с превышением maxRetries
		await queue.updateStatus(rec2.id, "failed", {
			retryCount: 3,
			lastError: "Connection timeout",
		});

		pending = await queue.getPending();
		assert.strictEqual(pending.length, 0);
		assert.strictEqual(await queue.countPending(), 0);

		// Очистка синхронизированных записей
		const deletedCount = await queue.clearSynced();
		assert.strictEqual(deletedCount, 1);

		const remaining = await queue.getAll();
		assert.strictEqual(remaining.length, 1);
		assert.strictEqual(remaining[0]?.id, rec2.id);

		// Удаление конкретной записи
		await queue.delete(rec2.id);
		assert.strictEqual((await queue.getAll()).length, 0);

		queue.dispose();
	});

	it("notifies listeners on queue mutations via onQueueChange", async () => {
		const queueChanges: PendingTranscriptionRecord[][] = [];

		const queue = new VoiceOfflineQueue({
			autoSyncIntervalMs: 0,
			onQueueChange: (records) => {
				queueChanges.push(records);
			},
		});
		queue.setActiveOrganizationId("org-events-test");

		await queue.clearAll();
		const rec = await queue.enqueue({
			durationMs: 1000,
			rawText: "Проверка событий",
		});

		await queue.updateStatus(rec.id, "syncing");
		await queue.delete(rec.id);

		assert.ok(queueChanges.length >= 3);
		queue.dispose();
	});

	it("processes queue, updates synced status and emits badge notification upon success", async () => {
		const badgeMessages: string[] = [];
		let syncSuccessCount = 0;
		const progressEvents: Array<{ current: number; total: number }> = [];

		const queue = new VoiceOfflineQueue({
			autoSyncIntervalMs: 0,
			syncHandler: async (rec) => {
				return {
					success: true,
					text: `${rec.rawText} [распознано сервером]`,
				};
			},
			onSyncSuccess: (count) => {
				syncSuccessCount = count;
			},
			onBadgeMessage: (msg) => {
				badgeMessages.push(msg);
			},
			onSyncProgress: (current, total) => {
				progressEvents.push({ current, total });
			},
		});
		queue.setActiveOrganizationId("org-sync-test");

		await queue.clearAll();

		await queue.enqueue({
			durationMs: 2500,
			rawText: "Препарирование зуба 11",
		});
		await queue.enqueue({
			durationMs: 3100,
			rawText: "Пломбирование зуба 21",
		});

		const synced = await queue.processQueue();
		assert.strictEqual(synced.length, 2);
		assert.strictEqual(syncSuccessCount, 2);
		assert.strictEqual(progressEvents.length, 2);

		assert.strictEqual(badgeMessages.length, 1);
		assert.strictEqual(
			badgeMessages[0],
			"Восстановлено 2 надиктованных сообщения после обрыва сети",
		);

		const pendingAfter = await queue.getPending();
		assert.strictEqual(pendingAfter.length, 0);

		const allAfter = await queue.getAll();
		assert.strictEqual(allAfter.length, 2);
		assert.strictEqual(allAfter[0]?.status, "synced");
		assert.ok(allAfter[0]?.rawText?.includes("[распознано сервером]"));

		queue.dispose();
	});

	it("handles sync errors gracefully with retry count increments", async () => {
		const errors: Array<{ id: string; error: string }> = [];

		const queue = new VoiceOfflineQueue({
			maxRetries: 2,
			autoSyncIntervalMs: 0,
			syncHandler: async () => {
				return {
					success: false,
					error: "503 Service Unavailable",
				};
			},
			onSyncError: (rec, err) => {
				errors.push({
					id: rec.id,
					error: typeof err === "string" ? err : err.message,
				});
			},
		});
		queue.setActiveOrganizationId("org-retry-test");

		await queue.clearAll();
		const rec = await queue.enqueue({
			durationMs: 1200,
			rawText: "Тест сбоя",
		});

		// Первая попытка: retryCount -> 1, status -> 'pending'
		await queue.processQueue();
		let fetched = await queue.get(rec.id);
		assert.strictEqual(fetched?.retryCount, 1);
		assert.strictEqual(fetched?.status, "pending");
		assert.strictEqual(fetched?.lastError, "503 Service Unavailable");
		assert.strictEqual(errors.length, 1);

		// Вторая попытка: retryCount -> 2 (достигнут maxRetries 2), status -> 'failed'
		await queue.processQueue();
		fetched = await queue.get(rec.id);
		assert.strictEqual(fetched?.retryCount, 2);
		assert.strictEqual(fetched?.status, "failed");
		assert.strictEqual(errors.length, 2);

		// Третья попытка: очередь пуста, т.к. retryCount >= maxRetries
		const synced = await queue.processQueue();
		assert.strictEqual(synced.length, 0);

		queue.dispose();
	});

	it("integrates seamlessly with UnifiedAudioClient", () => {
		const customQueue = new VoiceOfflineQueue({ autoSyncIntervalMs: 0 });

		const client = new UnifiedAudioClient({
			preferredMode: "server_whisper",
			specialty: "surgery",
			organizationId: "org-xyz",
			offlineQueue: customQueue,
		});

		assert.strictEqual(client.getOfflineQueue(), customQueue);

		let savedCount = 0;
		const unsub = client.subscribe({
			onOfflineRecordSaved: () => {
				savedCount++;
			},
		});

		assert.strictEqual(typeof unsub, "function");
		unsub();
		client.dispose();
		customQueue.dispose();
	});

	it("executeDefaultSyncHandler sends Idempotency-Key, valid source, zero admin secret and unwraps chunk transcript", async () => {
		const originalFetch = globalThis.fetch;
		const calls: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }> = [];
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			calls.push({
				url: String(input),
				headers: (init?.headers ?? {}) as Record<string, string>,
				body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
			});
			return new Response(
				JSON.stringify({ data: { chunk: { transcript: "Кариес дентина 36 зуба" } } }),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		try {
			const record: PendingTranscriptionRecord = {
				id: "01945000-0000-7000-8000-000000000001",
				createdAt: Date.now(),
				durationMs: 1200,
				audioBase64: "UklGRg==",
				rawText: "",
				specialty: "therapy",
				retryCount: 0,
				status: "pending",
				context: {
					organizationId: "non-uuid-org",
					patientId: "01945000-0000-7000-8000-000000000002",
					visitId: null,
				},
			};
			const res = await executeDefaultSyncHandler(record, "/api/speech/transcribe-chunk");
			assert.strictEqual(res.success, true);
			assert.strictEqual(res.text, "Кариес дентина 36 зуба");
			assert.strictEqual(calls.length, 1);
			const call = calls[0];
			assert.ok(call, "Expected fetch call to /api/speech/transcribe-chunk");
			assert.ok(Boolean(call.headers["Idempotency-Key"]), "Idempotency-Key must be present");
			assert.strictEqual(call.headers["x-dente-admin-secret"], undefined);
			assert.strictEqual(call.body.source, "document");
			assert.strictEqual(call.body.organizationId, undefined);
			assert.strictEqual(call.body.patientId, "01945000-0000-7000-8000-000000000002");

			const polishCalls: Array<Record<string, unknown>> = [];
			globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
				polishCalls.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
				return new Response(
					JSON.stringify({ data: { normalizedTranscript: "Зуб 36: кариес дентина." } }),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}) as typeof fetch;
			const polishRes = await executeDefaultSyncHandler(
				{ ...record, audioBase64: undefined, rawText: "зуб 36 кариес" },
				"/api/speech/transcribe-chunk",
			);
			assert.strictEqual(polishRes.success, true);
			assert.strictEqual(polishRes.text, "Зуб 36: кариес дентина.");
			assert.strictEqual(polishCalls[0]?.source, "recording_chunk");
			assert.strictEqual(polishCalls[0]?.organizationId, undefined);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	it("fetchSpeechRecordingChunks calls /api/speech/chunks with scope query and rejects non-ok responses", async () => {
		const originalFetch = globalThis.fetch;
		const seenUrls: string[] = [];
		try {
			globalThis.fetch = (async (input: RequestInfo | URL) => {
				seenUrls.push(String(input));
				return new Response(
					JSON.stringify([
						{
							id: "01945000-0000-7000-8000-000000000099",
							organizationId: "01945000-0000-7000-8000-000000000001",
							recordingId: "rec-1",
							chunkIndex: 0,
							source: "visit",
							patientId: "01945000-0000-7000-8000-000000000002",
							visitId: "01945000-0000-7000-8000-000000000010",
							providerId: "browser_speech",
							providerLabel: "Локальное распознавание",
							mimeType: "audio/wav",
							byteLength: 128,
							durationMs: 1200,
							language: "ru",
							transcript: "Жалобы на боль от холодного",
							confidence: 0.94,
							status: "transcribed",
							warnings: [],
							clientRecordedAt: "2026-12-22T09:59:58.000Z",
							createdAt: "2026-12-22T10:00:00.000Z",
						},
					]),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}) as typeof fetch;

			const chunks = await fetchSpeechRecordingChunks({
				recordingId: "rec-1",
				visitId: "01945000-0000-7000-8000-000000000010",
			});
			assert.strictEqual(chunks.length, 1);
			assert.strictEqual(chunks[0]?.transcript, "Жалобы на боль от холодного");
			assert.ok(seenUrls[0]?.includes("/api/speech/chunks?recordingId=rec-1&visitId=01945000-0000-7000-8000-000000000010"));

			globalThis.fetch = (async () =>
				new Response(JSON.stringify({ error: "SpeechClinicalScopeError" }), {
					status: 400,
					headers: { "Content-Type": "application/json" },
				})) as typeof fetch;
			await assert.rejects(() => fetchSpeechRecordingChunks({ recordingId: "rec-1" }));
		} finally {
			globalThis.fetch = originalFetch;
		}
	});
});

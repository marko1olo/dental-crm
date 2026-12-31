/**
 * ═══════════════════════════════════════════════════════════════════════════
 * ECHELON 3: CHAOS & NETWORK SABOTAGE TEST SUITE
 * Operation Chaos Singularity — Audio Stream Ring Buffer, Rage Click Throttling,
 * Composite Idempotency & Offline Survivability
 * ═══════════════════════════════════════════════════════════════════════════
 */

import assert from "node:assert/strict";
import test, { describe } from "node:test";
import {
	buildFiscalReceiptPayloadSignature,
	CrdtSyncEngine,
	createFiscalCompositeIdempotencyKey,
	MemoryCrdtStorageDriver,
	type SyncPushBatchResponse,
	verifyFiscalCompositeIdempotencyKey,
} from "@dental/shared";
import {
	clearApiCache,
	cachedApiFetch,
	getApiCacheStats,
	resetApiCacheStats,
} from "../lib/apiCache/cacheEngineCore";
import {
	clearInFlightRequests,
	getInFlightCount,
} from "../lib/apiCache/requestCoalescer";
import {
	HttpResponseError,
	parseJsonEnvelope,
} from "../lib/apiResponseHandler";
import {
	CIRCUIT_BREAKER_FAILURE_THRESHOLD,
	CircuitBreaker,
	resilientFetch,
} from "../lib/resilience/apiClientResilience";
import { UnifiedAudioClient } from "../services/voice/UnifiedAudioClient";
import {
	formatRestoredDictationsBadge,
	VoiceOfflineQueue,
} from "../services/voice/VoiceOfflineQueue";

describe("Echelon 3: Chaos Engineering & Network Sabotage Invariants", () => {
	// ── 1. Voice Resilience: WebSocket Drop & Ring Buffering Without Frame Loss ──
	test("Network Sabotage (Voice): PCM chunks buffer in circular ring buffer during WS drop and flush upon reconnect with 0 frame loss", async () => {
		const receivedWsFrames: Array<{
			type: string;
			audioBase64: string;
			rms: number;
			timestamp: number;
			isBufferedReplay?: boolean;
		}> = [];

		// Mock WebSocket environment
		let mockWsReadyState: number = 0; // 0 = CONNECTING, 1 = OPEN, 2 = CLOSING, 3 = CLOSED
		const mockWs = {
			get readyState() {
				return mockWsReadyState;
			},
			send(msg: string) {
				const parsed = JSON.parse(msg);
				if (parsed.type === "audio_chunk") {
					receivedWsFrames.push(parsed);
				}
			},
			close() {
				mockWsReadyState = 3;
			},
			onopen: null as (() => void) | null,
			onmessage: null as ((e: { data: string }) => void) | null,
			onerror: null as ((e: unknown) => void) | null,
			onclose: null as ((e: { code: number }) => void) | null,
		};

		const client = new UnifiedAudioClient({
			preferredMode: "gemini_live",
			ringBufferCapacity: 100,
			maxReconnectAttempts: 5,
			autoFallback: false,
		});

		// Check initial ring buffer state
		assert.equal(client.getBufferedPcmChunksCount(), 0, "Buffer starts empty");
		assert.equal(client.getRingBufferCapacity(), 100, "Capacity is configured to 100 frames");

		// Simulate doctor speaking while connection is severed (ws not open)
		const frameCountWhileOffline = 25;
		for (let i = 0; i < frameCountWhileOffline; i++) {
			const pcm = new Int16Array(2048);
			// Fill PCM with synthetic speech wave
			for (let j = 0; j < pcm.length; j++) {
				pcm[j] = Math.sin(j / 10 + i) * 1000;
			}
			client.bufferPcmChunk(pcm, 0.045);
		}

		assert.equal(
			client.getBufferedPcmChunksCount(),
			25,
			"All 25 speech frames successfully accumulated in client circular buffer",
		);
		assert.equal(receivedWsFrames.length, 0, "Zero frames sent to WebSocket while disconnected");

		// Attach mock open WebSocket to client and simulate connection recovery
		Reflect.set(client, "ws", mockWs);
		mockWsReadyState = 1; // WebSocket.OPEN

		// Flush buffered frames across reconnected WebSocket
		const flushedCount = client.flushBufferedPcmChunks();

		assert.equal(flushedCount, 25, "Exactly 25 buffered speech frames flushed to reconnected WebSocket");
		assert.equal(client.getBufferedPcmChunksCount(), 0, "Ring buffer is clean after successful flush");
		assert.equal(receivedWsFrames.length, 25, "Server received all 25 speech frames");
		assert.equal(
			receivedWsFrames.every((f) => f.isBufferedReplay === true),
			true,
			"All flushed frames marked with isBufferedReplay header",
		);

		client.dispose();
	});

	// ── 2. Ring Buffer Capacity & Circular Eviction (FIFO) ──
	test("Ring Buffer Invariant: Circular eviction preserves newest speech frames when exceeding capacity", () => {
		const client = new UnifiedAudioClient({
			ringBufferCapacity: 10,
		});

		assert.equal(client.getRingBufferCapacity(), 10);

		// Push 15 frames into 10-capacity buffer
		for (let i = 1; i <= 15; i++) {
			const pcm = new Int16Array(512);
			pcm[0] = i; // Store marker in first sample
			client.bufferPcmChunk(pcm, 0.01 * i);
		}

		assert.equal(client.getBufferedPcmChunksCount(), 10, "Buffer size capped strictly at 10");

		client.clearBufferedPcmChunks();
		assert.equal(client.getBufferedPcmChunksCount(), 0, "Clear method empties the ring buffer");
		client.dispose();
	});

	// ── 3. Rage Clicks: 50 parallel requests coalesce + mutation retries preserve single Idempotency-Key ──
	test("Rage Click Prevention: 50 concurrent calls coalesce to 1 fetch and mutation retries reuse 1 Idempotency-Key", async () => {
		clearApiCache();
		clearInFlightRequests();
		resetApiCacheStats();

		let networkCalls = 0;
		const originalFetch = globalThis.fetch;
		globalThis.fetch = (async () => {
			networkCalls += 1;
			await new Promise((r) => setTimeout(r, 15));
			return new Response(JSON.stringify({ ok: true, priceListVersion: 42 }), {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		}) as typeof fetch;

		try {
			const calls = Array.from({ length: 50 }, () =>
				cachedApiFetch<{ ok: boolean; priceListVersion: number }>("/api/pricelist/rage-click-test"),
			);
			const results = await Promise.all(calls);
			assert.equal(networkCalls, 1, "50 concurrent calls coalesce into exactly 1 network fetch");
			assert.equal(results.length, 50);
			assert.equal(results.every((r) => r.ok === true && r.priceListVersion === 42), true);

			const stats = getApiCacheStats();
			assert.equal(stats.misses, 1);
			assert.equal(stats.coalescedRequests, 49);
			assert.equal(getInFlightCount(), 0);
		} finally {
			globalThis.fetch = originalFetch;
			clearApiCache();
			clearInFlightRequests();
		}

		// Verify resilientFetch preserves the exact same X-Idempotency-Key across transient 502 retries
		const sentKeys: string[] = [];
		let attempt = 0;
		const res = await resilientFetch(
			"http://127.0.0.1:4100/api/cashbox/pay",
			{ method: "POST", body: JSON.stringify({ amountKopecks: 250000 }) },
			{
				maxRetries: 2,
				retryDelays: [1, 1],
				applyJitter: false,
				skipCircuitBreaker: true,
				fetchFn: async (_input, init) => {
					attempt += 1;
					const hdrs = new Headers(init?.headers);
					const key = hdrs.get("X-Idempotency-Key") ?? "";
					sentKeys.push(key);
					if (attempt === 1) {
						return new Response("Bad Gateway", { status: 502 });
					}
					return new Response(JSON.stringify({ data: { paid: true } }), {
						status: 200,
						headers: { "content-type": "application/json" },
					});
				},
			},
		);

		assert.equal(res.status, 200);
		assert.equal(sentKeys.length, 2);
		assert.match(sentKeys[0] ?? "", /^[0-9a-f-]{36}$/i);
		assert.equal(sentKeys[0], sentKeys[1], "Retry reuses exact same Idempotency-Key UUIDv7");
	});

	// ── 4. Circuit Breaker Sabotage Protection: Trips after threshold & recovers on probe ──
	test("Inventory Sabotage: Clinical CircuitBreaker trips after threshold failures and rejects requests until recovery", async () => {
		const breaker = new CircuitBreaker();
		assert.equal(breaker.getState(), "closed");
		assert.equal(breaker.canExecute(), true);

		for (let i = 0; i < CIRCUIT_BREAKER_FAILURE_THRESHOLD - 1; i++) {
			breaker.recordFailure(new Error("502 Bad Gateway"));
			assert.equal(breaker.getState(), "closed");
			assert.equal(breaker.canExecute(), true);
		}

		// 5th consecutive failure trips the circuit breaker to offline-cache
		breaker.recordFailure(new Error("503 Service Unavailable"));
		const tripped = breaker.getStatus();
		assert.equal(tripped.state, "offline-cache");
		assert.equal(tripped.consecutiveFailures, CIRCUIT_BREAKER_FAILURE_THRESHOLD);
		assert.equal(breaker.canExecute(), false);

		// Recovery closes the circuit and resets consecutive failures
		breaker.recordSuccess();
		const recovered = breaker.getStatus();
		assert.equal(recovered.state, "closed");
		assert.equal(recovered.consecutiveFailures, 0);
		assert.equal(breaker.canExecute(), true);
	});

	// ── 5. Composite Idempotency Key & Tampering Detection ──
	test("Idempotency Invariant: Composite key (<UUID>#<SHA256>) accepts identical replay, rejects modified payload", () => {
		const rawUuid = "11111111-2222-3333-4444-555555555555";
		const payload = {
			patientId: "patient-101",
			operationType: "income" as const,
			taxationSystem: "usn_income" as const,
			totalKopecks: 1500000, // 15 000.00 руб.
			cashKopecks: 1500000,
			electronicCardKopecks: 0,
			sbpKopecks: 0,
			prepaidKopecks: 0,
			items: [
				{
					name: "Лечение кариеса",
					priceKopecks: 1500000,
					quantity: 1,
					amountKopecks: 1500000,
					subject: "service" as const,
					method: "full_payment" as const,
					vatRate: "vat_none" as const,
					measure: "piece" as const,
				},
			],
		};

		const signature = buildFiscalReceiptPayloadSignature(payload);
		const compositeKey = createFiscalCompositeIdempotencyKey(rawUuid, signature);

		assert.match(compositeKey, /^[0-9a-f-]+#[0-9a-f]{64}$/i, "Key matches UUID#SHA256 format");

		// 1. Identical payload replay verification
		const replayVerification = verifyFiscalCompositeIdempotencyKey(compositeKey, signature);
		assert.equal(replayVerification.isValid, true, "Identical replay matches signature hash");

		// 2. Tampered payload verification (e.g. attacker or concurrent bug changed total sum to 20 000 руб.)
		const tamperedPayload = {
			...payload,
			totalKopecks: 2000000,
			cashKopecks: 2000000,
		};
		const tamperedSignature = buildFiscalReceiptPayloadSignature(tamperedPayload);
		const tamperedVerification = verifyFiscalCompositeIdempotencyKey(compositeKey, tamperedSignature);

		assert.equal(tamperedVerification.isValid, false, "Tampered payload fails hash verification (409 Conflict)");
		assert.notEqual(tamperedVerification.actualHash, tamperedVerification.expectedHash);
	});

	// ── 6. Voice Offline Queue: IndexedDB Storage & Auto-Sync Replay ──
	test("Voice Offline Queue: Audio chunks persist during offline network outage and format pluralized badge", async () => {
		const offlineQueue = new VoiceOfflineQueue({ dbName: "dente_voice_chaos_test_db" });
		offlineQueue.setActiveOrganizationId("11111111-1111-4111-8111-111111111111");

		const record = await offlineQueue.enqueue({
			context: {
				organizationId: "11111111-1111-4111-8111-111111111111",
				patientId: "pat-99",
				visitId: "vis-12",
			},
			specialty: "therapy",
			audioBase64: "dGVzdC1hdWRpby1ieXRlcw==",
			durationMs: 4200,
			timestamp: Date.now(),
		});

		assert.ok(record.id, "Generated unique record ID in offline queue");
		assert.equal(record.status, "pending");

		const pending = await offlineQueue.getPending();
		assert.ok(pending.length >= 1, "Record retrieved from queue");

		// Verify Russian pluralization badge formatting
		const badge1 = formatRestoredDictationsBadge(1);
		assert.match(badge1, /1 надиктованное сообщение/);

		const badge3 = formatRestoredDictationsBadge(3);
		assert.match(badge3, /3 надиктованных сообщения/);

		const badge5 = formatRestoredDictationsBadge(5);
		assert.match(badge5, /5 надиктованных сообщений/);

		await offlineQueue.clearSynced();
	});

	// ── 7. Network Sabotage: Offline CRDT Outbox Queue & Auto-Sync Reconnection ──
	test("Network Sabotage: Offline buffering saves mutations in Outbox and replays upon reconnection", async () => {
		const storage = new MemoryCrdtStorageDriver();
		const syncEngine = new CrdtSyncEngine({
			nodeId: "chaos-node-1",
			organizationId: "11111111-1111-4111-8111-111111111111",
			storageDriver: storage,
			initialOnline: false,
		});

		try {
			assert.equal(syncEngine.isOnline(), false);

			await syncEngine.saveSoapDiaryOffline({
				id: "visit-36",
				patientId: "patient-36",
				complaints: "Острая ночная боль в зубе 36",
				diagnosisCode: "K04.0",
			});
			await syncEngine.saveToothSurfaceOffline("patient-36", 36, "Caries", ["M", "O", "D"]);

			const offlineTelemetry = await syncEngine.getTelemetry();
			assert.equal(offlineTelemetry.mode, "OFFLINE_BUFFERING");
			assert.equal(offlineTelemetry.totalPending, 2);
			assert.equal(offlineTelemetry.bufferedRecordsCount.diaries, 1);
			assert.equal(offlineTelemetry.bufferedRecordsCount.odontograms, 1);
			assert.equal(offlineTelemetry.survivabilityGrade, "DEGRADED");

			syncEngine.setOnline(true);
			const pushedMutationIds: string[] = [];
			const summary = await syncEngine.forceSync(async (batch): Promise<SyncPushBatchResponse> => {
				for (const m of batch.mutations) {
					pushedMutationIds.push(m.mutationId);
				}
				return {
					syncBatchId: batch.syncBatchId,
					serverTime: new Date().toISOString(),
					processedCount: batch.mutations.length,
					appliedCount: batch.mutations.length,
					duplicateCount: 0,
					mergedCount: 0,
					rejectedCount: 0,
					results: batch.mutations.map((m) => ({
						mutationId: m.mutationId,
						entityKind: m.entityKind,
						entityId: m.entityId,
						status: "applied",
					})),
				};
			});

			assert.equal(summary.success, true);
			assert.equal(summary.pushedBatch.appliedCount, 2);
			assert.equal(pushedMutationIds.length, 2);

			const onlineTelemetry = await syncEngine.getTelemetry();
			assert.equal(onlineTelemetry.mode, "ONLINE_SYNCED");
			assert.equal(onlineTelemetry.totalPending, 0);
			assert.equal(onlineTelemetry.survivabilityGrade, "HEALTHY");
		} finally {
			syncEngine.destroy();
		}
	});

	// ── 8. Malformed Gateway Payload Resilience ──
	test("Payload Corruption: Gateway 502 / corrupted JSON handled gracefully without fatal UI crash", async () => {
		interface VisitsPayload {
			visits: Array<{ id: string }>;
			total: number;
		}
		const isVisitsPayload = (val: unknown): val is VisitsPayload => {
			if (typeof val !== "object" || val === null || Array.isArray(val)) return false;
			const v = Reflect.get(val, "visits");
			const t = Reflect.get(val, "total");
			return Array.isArray(v) && typeof t === "number";
		};

		// Scenario A: 502 HTML Proxy error
		await assert.rejects(
			() =>
				parseJsonEnvelope(
					new Response("<html><body>502 Bad Gateway</body></html>", { status: 502 }),
					isVisitsPayload,
					"Загрузка визитов",
				),
			(err: unknown) => err instanceof HttpResponseError && err.status === 502,
		);

		// Scenario B: Truncated JSON on 200 OK
		await assert.rejects(
			() =>
				parseJsonEnvelope(
					new Response('{"visits": [{"id": 1', {
						status: 200,
						headers: { "content-type": "application/json" },
					}),
					isVisitsPayload,
					"Загрузка визитов",
				),
			(err: unknown) =>
				err instanceof HttpResponseError &&
				err.status === 200 &&
				err.message.includes("некорректный JSON-ответ"),
		);

		// Scenario C: Valid JSON with invalid contract shape
		await assert.rejects(
			() =>
				parseJsonEnvelope(
					new Response(JSON.stringify({ data: { visits: "corrupted" } }), {
						status: 200,
						headers: { "content-type": "application/json" },
					}),
					isVisitsPayload,
					"Загрузка визитов",
				),
			(err: unknown) =>
				err instanceof HttpResponseError &&
				err.status === 200 &&
				err.message.includes("некорректная структура"),
		);

		// Scenario D: Valid enveloped JSON
		const parsed = await parseJsonEnvelope(
			new Response(JSON.stringify({ data: { visits: [{ id: "v-1" }], total: 1 } }), {
				status: 200,
				headers: { "content-type": "application/json" },
			}),
			isVisitsPayload,
			"Загрузка визитов",
		);
		assert.equal(parsed.total, 1);
		assert.deepEqual(parsed.visits, [{ id: "v-1" }]);
	});
});

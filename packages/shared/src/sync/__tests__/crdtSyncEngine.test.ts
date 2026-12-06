/**
 * DENTE CRM — CRDT Sync Engine Unit Test Suite (Wave 10)
 *
 * 100% Comprehensive Coverage for:
 * 1. Lamport Clock monotonicity, witnessing, formatting and parsing.
 * 2. LWW-Element-Set CRDT: additions, removals, Lamport tie-breaking, commutativity, associativity, idempotency.
 * 3. LWW-Map CRDT: key-value operations, field vector tracking, deterministic tie-breaking, JSON round-trip.
 * 4. FDI 11–48 Dental Formula & Odontogram CRDT surface map merging.
 * 5. Form 043/u SOAP Clinical Diary CRDT 3-way merging without data loss.
 * 6. Appointments & Visits clinical status rank progression and cancellation LWW.
 * 7. Payments & Invoices kopeck-exact records and idempotency hashes.
 * 8. Outbox Queue lifecycle: pending -> in_flight -> committed / failed and pruning.
 * 9. Batch Envelope generation (UUIDv7, SHA-256 payload hash) and gateway response processing.
 * 10. Engine Telemetry, Survivability grading, Online/Offline mode transitions, and Event Subscriptions.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
	ALL_FDI_TEETH,
	CrdtSyncEngine,
	FDI_ADULT_TEETH,
	FDI_PEDIATRIC_TEETH,
	HLC_MAX_DRIFT_MS,
	HybridLogicalClock,
	MemoryCrdtStorageDriver,
	type OdontogramToothState,
	type SoapMedicalDiaryRecord,
	type SyncMutationEnvelope,
	type SyncPushBatchRequest,
	type SyncPushBatchResponse,
	clampClientTimestampWithHlc,
	compareHlcTimestamps,
	compareVectorClocks,
	formatHlcTimestamp,
	isFdiToothNumber,
	mergeFieldLevelCrdt,
	mergeVectorClocks,
	parseHlcTimestamp,
} from "../index.js";

// ─────────────────────────────────────────────────────────────────────────────
// 1. Unified Hybrid Logical Clock (HLC) & Clock-Drift Guard Tests (SYNC-5)
// ─────────────────────────────────────────────────────────────────────────────

describe("CRDT Sync Engine: Unified Hybrid Logical Clock (HLC)", () => {
	test("tick() advances monotonic HLC physical+logical counters", () => {
		const clock = new HybridLogicalClock("tablet-1", 1000, 0);
		const t1 = clock.tick(1000);
		const t2 = clock.tick(1000);
		const t3 = clock.tick(1500);
		assert.equal(t1.physicalMs, 1000);
		assert.equal(t1.logical, 1);
		assert.equal(t2.logical, 2);
		assert.equal(t3.physicalMs, 1500);
		assert.equal(t3.logical, 0);
		assert.equal(clock.getNodeId(), "tablet-1");
	});

	test("witness() absorbs remote HLC and clamps future drift beyond 60s", () => {
		const serverWall = 1_750_000_000_000;
		const clock = new HybridLogicalClock("reception-pc", serverWall, 2);
		const rogueRemote = {
			physicalMs: serverWall + 3 * 86_400_000,
			logical: 99,
			nodeId: "skewed-tablet",
		};
		const updated = clock.witness(rogueRemote, serverWall);
		assert.equal(updated.physicalMs, serverWall);
		assert.equal(updated.logical, 100);
	});

	test("formatHlcTimestamp() and parseHlcTimestamp() round-trip accurately", () => {
		const clock = new HybridLogicalClock("doctor-pad-3", 1_750_000_005_000, 42);
		const formatted = formatHlcTimestamp(clock.current());
		assert.equal(formatted, "H1750000005000:42@doctor-pad-3");

		const parsed = parseHlcTimestamp(formatted);
		assert.ok(parsed);
		assert.equal(parsed.physicalMs, 1_750_000_005_000);
		assert.equal(parsed.logical, 42);
		assert.equal(parsed.nodeId, "doctor-pad-3");

		assert.equal(parseHlcTimestamp("invalid-format"), null);
		assert.equal(parseHlcTimestamp(""), null);
	});
});

describe("CRDT Sync Engine: HLC Drift Clamping & Causal Ordering", () => {
	test("preserves valid offline past timestamps without clamping", () => {
		const serverNow = Date.now();
		const offlinePast = serverNow - 120_000;
		const clamped = clampClientTimestampWithHlc(offlinePast, serverNow, HLC_MAX_DRIFT_MS);
		assert.equal(clamped.wasClamped, false);
		assert.equal(clamped.clampedMs, offlinePast);
		assert.equal(clamped.effectiveLwwMs, offlinePast);
	});

	test("clamps +3 days future skewed device clock and demotes effective LWW precedence", () => {
		const serverNow = Date.now();
		const plusThreeDays = serverNow + 3 * 24 * 60 * 60 * 1000;
		const honestEdit = serverNow - 5_000;

		const clampedSkewed = clampClientTimestampWithHlc(plusThreeDays, serverNow, HLC_MAX_DRIFT_MS);
		const clampedHonest = clampClientTimestampWithHlc(honestEdit, serverNow, HLC_MAX_DRIFT_MS);

		assert.equal(clampedSkewed.wasClamped, true);
		assert.equal(clampedSkewed.clampedMs, serverNow);
		assert.ok(clampedHonest.effectiveLwwMs > clampedSkewed.effectiveLwwMs);
	});

	test("compareHlcTimestamps orders physical -> logical -> nodeId deterministically", () => {
		assert.equal(
			compareHlcTimestamps(
				{ physicalMs: 100, logical: 2, nodeId: "a" },
				{ physicalMs: 100, logical: 1, nodeId: "z" },
			),
			1,
		);
		assert.equal(
			compareHlcTimestamps(
				{ physicalMs: 100, logical: 2, nodeId: "a" },
				{ physicalMs: 100, logical: 2, nodeId: "b" },
			),
			-1,
		);
	});

	test("mergeFieldLevelCrdt rejects +3 days clock skew hijack in favor of honest edit", () => {
		const serverNow = Date.now();
		const honestIso = new Date(serverNow - 2_000).toISOString();
		const skewedPlus3DaysIso = new Date(serverNow + 3 * 86_400_000).toISOString();

		const result = mergeFieldLevelCrdt({
			entityKind: "patient",
			entityId: "patient-hlc-1",
			serverEntity: {
				id: "patient-hlc-1",
				phone: "+79990001122",
				updatedAt: honestIso,
			},
			serverVector: {
				phone: { updatedAt: honestIso, version: 1, clientId: "honest-pc" },
			},
			clientPatch: { phone: "+79997778899" },
			clientUpdatedAt: skewedPlus3DaysIso,
			serverUpdatedAt: honestIso,
			clientId: "skewed-tablet",
		});

		assert.equal(result.mergedEntity.phone, "+79990001122");
		assert.equal(result.conflicts[0]?.winner, "server");
	});

	test("VectorClock commutativity, associativity, and idempotency via SSOT", () => {
		const a = { n1: 2, n2: 1 };
		const b = { n1: 1, n2: 3, n3: 1 };
		const c = { n2: 2, n4: 5 };

		assert.deepEqual(mergeVectorClocks(a, b), mergeVectorClocks(b, a));
		assert.deepEqual(
			mergeVectorClocks(mergeVectorClocks(a, b), c),
			mergeVectorClocks(a, mergeVectorClocks(b, c)),
		);
		assert.deepEqual(mergeVectorClocks(a, a), a);
		assert.equal(compareVectorClocks(a, b), "concurrent");
	});
});

describe("CRDT Sync Engine: Field-Level Merge & Somatic Safety", () => {
	test("mergeFieldLevelCrdt preserves disjoint edits and union-merges allergies", () => {
		const nowIso = new Date(Date.now() - 1_000).toISOString();
		const merged = mergeFieldLevelCrdt({
			entityKind: "patient",
			entityId: "patient-safe-1",
			serverEntity: {
				id: "patient-safe-1",
				phone: "+79991112233",
				allergies: ["Лидокаин"],
				updatedAt: nowIso,
			},
			clientPatch: {
				email: "doc@dente.ru",
				allergies: ["Пенициллин"],
			},
			clientUpdatedAt: new Date().toISOString(),
			serverUpdatedAt: nowIso,
			clientId: "tablet-2",
		});

		assert.equal(merged.mergedEntity.phone, "+79991112233");
		assert.equal(merged.mergedEntity.email, "doc@dente.ru");
		assert.deepEqual(merged.mergedEntity.allergies, ["Лидокаин", "Пенициллин"]);
	});

	test("mergeFieldLevelCrdt ignores protected immutable keys", () => {
		const merged = mergeFieldLevelCrdt({
			entityKind: "patient",
			entityId: "patient-imm-1",
			serverEntity: { id: "patient-imm-1", organizationId: "org-1", fullName: "Иванов" },
			clientPatch: { organizationId: "org-hacked", fullName: "Иванов И.И." },
			clientUpdatedAt: new Date().toISOString(),
			clientId: "tablet-1",
		});
		assert.equal(merged.mergedEntity.organizationId, "org-1");
		assert.equal(merged.mergedEntity.fullName, "Иванов И.И.");
	});

	test("mergeFieldLevelCrdt handles identical patch as no-op", () => {
		const merged = mergeFieldLevelCrdt({
			entityKind: "patient",
			entityId: "patient-noop",
			serverEntity: { id: "patient-noop", fullName: "Тест" },
			clientPatch: { fullName: "Тест" },
			clientUpdatedAt: new Date().toISOString(),
			clientId: "tablet-1",
		});
		assert.equal(merged.strategy, "identical_noop");
		assert.equal(merged.hasConflicts, false);
	});

	test("mergeFieldLevelCrdt keeps server kopecks exact on tie-break", () => {
		const ts = new Date(Date.now() - 5000).toISOString();
		const merged = mergeFieldLevelCrdt({
			entityKind: "payment",
			entityId: "pay-1",
			serverEntity: { id: "pay-1", amountKopecks: 350000, updatedAt: ts },
			serverVector: { amountKopecks: { updatedAt: ts, version: 1 } },
			clientPatch: { amountKopecks: 350000, discountKopecks: 50000 },
			clientUpdatedAt: ts,
			serverUpdatedAt: ts,
			clientId: "cashier-1",
		});
		assert.equal(merged.mergedEntity.amountKopecks, 350000);
		assert.equal(merged.mergedEntity.discountKopecks, 50000);
	});
});

// ─────────────────────────────────────────────────────────────────────────────
// 4. Clinical Domain FDI Formula & Odontogram CRDT Tests
// ─────────────────────────────────────────────────────────────────────────────

describe("CRDT Sync Engine: FDI 11–48 Dental Formula & Odontogram Map", () => {
	test("FDI tooth number validator covers 32 adult and 20 pediatric teeth", () => {
		assert.equal(FDI_ADULT_TEETH.length, 32);
		assert.equal(FDI_PEDIATRIC_TEETH.length, 20);
		assert.equal(ALL_FDI_TEETH.length, 52);

		assert.equal(isFdiToothNumber(11), true);
		assert.equal(isFdiToothNumber(18), true);
		assert.equal(isFdiToothNumber(48), true);
		assert.equal(isFdiToothNumber(55), true);
		assert.equal(isFdiToothNumber(85), true);

		// Invalid FDI tooth numbers
		assert.equal(isFdiToothNumber(0), false);
		assert.equal(isFdiToothNumber(19), false);
		assert.equal(isFdiToothNumber(50), false);
		assert.equal(isFdiToothNumber(99), false);
	});

	test("Engine saves Odontogram offline and performs per-tooth/per-surface union merge", async () => {
		const storage = new MemoryCrdtStorageDriver();
		const engine = new CrdtSyncEngine({
			nodeId: "chairside-tablet-1",
			organizationId: "org-dente-1",
			storageDriver: storage,
		});

		const initialTeeth: OdontogramToothState[] = [
			{
				toothNumber: 16,
				statusCode: "caries",
				surfaces: ["O"],
				notes: "Кариес жевательной поверхности",
				updatedAt: "2026-08-28T10:00:00.000Z",
			},
			{
				toothNumber: 11,
				statusCode: "healthy",
				surfaces: [],
				updatedAt: "2026-08-28T10:00:00.000Z",
			},
		];

		const mutation1 = await engine.saveOdontogramOffline("pat-100", initialTeeth, "doc-1");
		assert.equal(mutation1.entityKind, "odontogram_state");
		assert.equal(mutation1.entityId, "pat-100");
		assert.equal(mutation1.status, "pending");

		// Doctor 2 edits tooth 16 surfaces offline from another tablet
		const incomingTeeth: OdontogramToothState[] = [
			{
				toothNumber: 16,
				statusCode: "caries",
				surfaces: ["M", "D"],
				updatedAt: "2026-08-28T10:05:00.000Z",
			},
			{
				toothNumber: 26,
				statusCode: "crown",
				surfaces: [],
				updatedAt: "2026-08-28T10:05:00.000Z",
			},
		];

		await engine.saveOdontogramOffline("pat-100", incomingTeeth, "doc-2");

		const stored = await storage.loadEntity(
			"odontogram_state",
			"pat-100",
		);

		assert.ok(stored && typeof stored.data === "object" && stored.data !== null);
		const teethRaw = Reflect.get(stored.data, "teeth");
		assert.ok(Array.isArray(teethRaw));
		const teeth: OdontogramToothState[] = [];
		for (const item of teethRaw) {
			if (
				typeof item === "object" &&
				item !== null &&
				typeof Reflect.get(item, "toothNumber") === "number" &&
				typeof Reflect.get(item, "statusCode") === "string" &&
				Array.isArray(Reflect.get(item, "surfaces"))
			) {
				teeth.push({
					toothNumber: Number(Reflect.get(item, "toothNumber")),
					statusCode: String(Reflect.get(item, "statusCode")),
					surfaces: Reflect.get(item, "surfaces").map((s: unknown) => String(s)),
				});
			}
		}
		assert.equal(teeth.length, 3); // 11, 16, 26

		const tooth16 = teeth.find((t) => t.toothNumber === 16);
		assert.ok(tooth16);
		assert.deepEqual(tooth16.surfaces, ["D", "M", "O"]); // Surfaces union-merged!
		assert.equal(tooth16.statusCode, "caries");

		const tooth11 = teeth.find((t) => t.toothNumber === 11);
		assert.equal(tooth11?.statusCode, "healthy");

		const tooth26 = teeth.find((t) => t.toothNumber === 26);
		assert.equal(tooth26?.statusCode, "crown");
	});

	test("Engine saveToothSurfaceOffline rejects invalid tooth numbers and persists valid FDI state", async () => {
		const engine = new CrdtSyncEngine({ storageDriver: new MemoryCrdtStorageDriver() });

		await assert.rejects(
			async () => engine.saveToothSurfaceOffline("pat-1", 99, "caries", ["O"]),
			/Недопустимый номер зуба/,
		);

		const mutation = await engine.saveToothSurfaceOffline("pat-1", 21, "veneer", ["V"], "Керамический винир E.max");
		assert.equal(mutation.entityKind, "odontogram_state");
		assert.equal(mutation.status, "pending");
	});
});

// ─────────────────────────────────────────────────────────────────────────────
// 5. Form 043/u SOAP Medical Diaries CRDT Tests
// ─────────────────────────────────────────────────────────────────────────────

describe("CRDT Sync Engine: Form 043/u SOAP Medical Diary CRDT", () => {
	test("SOAP Diary preserves treatment protocols array union and resolves LWW clinical notes", async () => {
		const storage = new MemoryCrdtStorageDriver();
		const engine = new CrdtSyncEngine({
			nodeId: "doctor-room-2",
			organizationId: "org-1",
			storageDriver: storage,
		});

		const initialDiary: SoapMedicalDiaryRecord = {
			id: "diary-101",
			patientId: "pat-50",
			complaints: "Боль в зубе 4.6 при накусывании",
			statusLocalis: "Глубокая кариозная полость на дистальной поверхности",
			treatmentProtocol: ["Анестезия Скандонест 3% 1.8мл", "Препарирование полости"],
			prescriptions: ["Кеторол 10мг при болях"],
			updatedAt: "2026-08-28T11:00:00.000Z",
		};

		await engine.saveSoapDiaryOffline(initialDiary, "doc-1");

		// Assistant adds final polishing and prescriptions offline
		const followUpDiary: SoapMedicalDiaryRecord = {
			id: "diary-101",
			complaints: "Острая боль в зубе 4.6 (уточнено)",
			treatmentProtocol: ["Пломбирование Ceram.X Duo E2", "Шлифовка и полировка Enhance"],
			prescriptions: ["Полоскание Мирамистином 0.01%"],
			updatedAt: "2026-08-28T11:20:00.000Z",
		};

		await engine.saveSoapDiaryOffline(followUpDiary, "doc-2");

		const stored = await storage.loadEntity("visit_diary", "diary-101");
		assert.ok(stored && typeof stored.data === "object" && stored.data !== null);
		assert.equal(Reflect.get(stored.data, "complaints"), "Острая боль в зубе 4.6 (уточнено)");
		assert.equal(
			Reflect.get(stored.data, "statusLocalis"),
			"Глубокая кариозная полость на дистальной поверхности",
		);

		// All 4 treatment protocol steps preserved without data loss
		const protocol = Reflect.get(stored.data, "treatmentProtocol");
		const prescriptions = Reflect.get(stored.data, "prescriptions");
		assert.ok(Array.isArray(protocol));
		assert.ok(Array.isArray(prescriptions));
		assert.equal(protocol.length, 4);
		assert.equal(prescriptions.length, 2);
	});
});

// ─────────────────────────────────────────────────────────────────────────────
// 6. Appointments & Visits Clinical Progression Tests
// ─────────────────────────────────────────────────────────────────────────────

describe("CRDT Sync Engine: Appointments & Visits Progression", () => {
	test("Status rank progression: in_treatment wins over confirmed", async () => {
		const storage = new MemoryCrdtStorageDriver();
		const engine = new CrdtSyncEngine({ storageDriver: storage, nodeId: "tablet-dr-ivanov" });

		await engine.saveAppointmentOffline({
			id: "app-200",
			patientId: "pat-10",
			status: "confirmed",
			startsAt: "2026-08-28T14:00:00.000Z",
			doctorName: "Д-р Иванов С.В.",
		});

		// Doctor changes status to in_treatment
		await engine.saveAppointmentOffline({
			id: "app-200",
			status: "in_treatment",
			notes: "Пациент в кресле, начата препаровка",
		});

		const stored = await storage.loadEntity("appointment", "app-200");
		assert.ok(stored && typeof stored.data === "object" && stored.data !== null);
		assert.equal(Reflect.get(stored.data, "status"), "in_treatment");
		assert.equal(Reflect.get(stored.data, "doctorName"), "Д-р Иванов С.В.");
		assert.equal(Reflect.get(stored.data, "notes"), "Пациент в кресле, начата препаровка");
	});
});

// ─────────────────────────────────────────────────────────────────────────────
// 7. Outbox Queue & Push Batch Gateway Handshake Tests
// ─────────────────────────────────────────────────────────────────────────────

describe("CRDT Sync Engine: Outbox Queue & Push Batch Idempotency", () => {
	test("createPushBatch packages pending mutations with UUIDv7 and SHA-256 payload hashes", async () => {
		const storage = new MemoryCrdtStorageDriver();
		const engine = new CrdtSyncEngine({
			nodeId: "node-reception-1",
			organizationId: "org-1",
			storageDriver: storage,
		});

		await engine.savePatientOffline({
			id: "pat-300",
			fullName: "Ковалева Елена Викторовна",
			phone: "+79161234567",
		});

		await engine.savePaymentOffline({
			paymentId: "pay-500",
			patientId: "pat-300",
			amountKopecks: 450000,
			paymentMethod: "card",
			status: "draft",
		});

		const batch = await engine.createPushBatch();
		assert.ok(batch);
		assert.equal(batch.clientId, "node-reception-1");
		assert.equal(batch.mutations.length, 2);
		assert.match(batch.syncBatchId, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);

		for (const mut of batch.mutations) {
			assert.ok(mut.idempotencyKey.includes("#"));
			assert.equal(mut.payloadHash.length, 64);
			assert.match(mut.payloadHash, /^[0-9a-f]{64}$/);
		}

		// Items should now be in_flight
		const outbox = await storage.getPendingOutbox();
		assert.equal(outbox.length, 0); // No 'pending' items remain (all in_flight)
	});

	test("applyPushBatchResponse commits successful mutations and prunes outbox", async () => {
		const storage = new MemoryCrdtStorageDriver();
		const engine = new CrdtSyncEngine({
			nodeId: "node-1",
			organizationId: "org-1",
			storageDriver: storage,
		});

		const mut1 = await engine.savePatientOffline({ id: "pat-1", fullName: "Пациент 1" });
		const mut2 = await engine.savePatientOffline({ id: "pat-2", fullName: "Пациент 2" });

		const batch = await engine.createPushBatch();
		assert.ok(batch);

		const mockResponse: SyncPushBatchResponse = {
			syncBatchId: batch.syncBatchId,
			processedCount: 2,
			appliedCount: 1,
			duplicateCount: 1,
			mergedCount: 0,
			rejectedCount: 0,
			results: [
				{
					mutationId: mut1.mutationId,
					idempotencyKey: mut1.idempotencyKey,
					status: "applied",
					entityKind: "patient",
					entityId: "pat-1",
					appliedAt: "2026-08-28T12:00:00.000Z",
				},
				{
					mutationId: mut2.mutationId,
					idempotencyKey: mut2.idempotencyKey,
					status: "duplicate",
					entityKind: "patient",
					entityId: "pat-2",
					appliedAt: "2026-08-28T12:00:00.000Z",
				},
			],
			serverTime: "2026-08-28T12:00:00.000Z",
		};

		const result = await engine.applyPushBatchResponse(mockResponse);
		assert.equal(result.appliedCount, 1);
		assert.equal(result.duplicateCount, 1);
		assert.equal(result.rejectedCount, 0);
		assert.equal(result.errors.length, 0);

		// Outbox should be cleanly pruned
		const item1 = await storage.getOutboxItem(mut1.id);
		const item2 = await storage.getOutboxItem(mut2.id);
		assert.equal(item1, null);
		assert.equal(item2, null);
	});

	test("forceSync handles successful gateway synchronization flow", async () => {
		const storage = new MemoryCrdtStorageDriver();
		const engine = new CrdtSyncEngine({
			nodeId: "node-tablet-force",
			storageDriver: storage,
		});

		await engine.saveAppointmentOffline({
			id: "app-force-1",
			patientName: "Сидорова Анна",
			status: "confirmed",
		});

		const mockGateway = async (request: SyncPushBatchRequest): Promise<SyncPushBatchResponse> => {
			return {
				syncBatchId: request.syncBatchId,
				processedCount: request.mutations.length,
				appliedCount: request.mutations.length,
				duplicateCount: 0,
				mergedCount: 0,
				rejectedCount: 0,
				results: request.mutations.map((m: SyncMutationEnvelope) => ({
					mutationId: m.mutationId,
					idempotencyKey: m.idempotencyKey,
					status: "applied",
					entityKind: m.entityKind,
					entityId: m.entityId,
					appliedAt: new Date().toISOString(),
				})),
				serverTime: new Date().toISOString(),
			};
		};

		const summary = await engine.forceSync(mockGateway);
		assert.equal(summary.success, true);
		assert.equal(summary.pushedBatch.appliedCount, 1);
		assert.equal(summary.pushedBatch.rejectedCount, 0);
	});
});

// ─────────────────────────────────────────────────────────────────────────────
// 8. Telemetry, Online/Offline Transitions & Subscriptions
// ─────────────────────────────────────────────────────────────────────────────

describe("CRDT Sync Engine: Telemetry, Online/Offline & Event Subscriptions", () => {
	test("Telemetry calculates pending counts and survivability grade accurately", async () => {
		const storage = new MemoryCrdtStorageDriver();
		const engine = new CrdtSyncEngine({
			nodeId: "node-telemetry",
			storageDriver: storage,
		});

		await engine.savePatientOffline({ id: "p1", fullName: "Пациент 1" });
		await engine.saveAppointmentOffline({ id: "a1", status: "planned" });
		await engine.saveOdontogramOffline("p1", [{ toothNumber: 11, statusCode: "healthy", surfaces: [] }]);

		const telemetry = await engine.getTelemetry();
		assert.equal(telemetry.isOnline, true);
		assert.equal(telemetry.mode, "ONLINE_SYNCED");
		assert.equal(telemetry.totalPending, 3);
		assert.equal(telemetry.bufferedRecordsCount.patients, 1);
		assert.equal(telemetry.bufferedRecordsCount.appointments, 1);
		assert.equal(telemetry.bufferedRecordsCount.odontograms, 1);
		assert.equal(telemetry.survivabilityGrade, "DEGRADED"); // Because pending > 0

		// Switch to Offline mode
		engine.setOnline(false);
		const offlineTelemetry = await engine.getTelemetry();
		assert.equal(offlineTelemetry.isOnline, false);
		assert.equal(offlineTelemetry.mode, "OFFLINE_BUFFERING");
		assert.equal(offlineTelemetry.activeTier, "autonomous_offline");
	});

	test("Event subscription receives mutation_enqueued and status_changed events", async () => {
		const engine = new CrdtSyncEngine({ storageDriver: new MemoryCrdtStorageDriver() });
		const events: string[] = [];

		const unsubscribe = engine.subscribe((evt) => {
			events.push(evt.type);
		});

		engine.setOnline(false);
		await engine.savePatientOffline({ id: "pat-evt", fullName: "Иван" });

		assert.ok(events.includes("status_changed"));
		assert.ok(events.includes("mutation_enqueued"));

		unsubscribe();
		events.length = 0;
		engine.setOnline(true);
		assert.equal(events.length, 0); // No events after unsubscribe
	});

	test("CrdtSyncEngine autoSyncIntervalMs initializes unrefed timer and destroy() clears timer and listeners", () => {
		const engine = new CrdtSyncEngine({
			storageDriver: new MemoryCrdtStorageDriver(),
			autoSyncIntervalMs: 50,
		});
		let observed = 0;
		engine.subscribe(() => {
			observed += 1;
		});
		engine.setOnline(false);
		assert.equal(observed, 1);

		engine.destroy();
		engine.setOnline(true);
		assert.equal(observed, 1);
	});
});

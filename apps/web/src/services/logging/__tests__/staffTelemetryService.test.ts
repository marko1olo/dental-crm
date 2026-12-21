import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import {
	LOCAL_STORAGE_STAFF_EVENTS_KEY,
	MAX_OFFLINE_STAFF_EVENTS,
	registerTelemetryLoggerBridge,
	StaffTelemetryService,
} from "../staffTelemetryService.js";

// Mock localStorage for test environment
class MockLocalStorage {
	private store: Record<string, string> = {};

	getItem(key: string): string | null {
		return this.store[key] ?? null;
	}

	setItem(key: string, value: string): void {
		this.store[key] = value;
	}

	removeItem(key: string): void {
		delete this.store[key];
	}

	clear(): void {
		this.store = {};
	}
}

describe("StaffTelemetryService — Clinical & Staff Activity Forensic Audit", () => {
	let service: StaffTelemetryService;
	let mockStorage: MockLocalStorage;

	beforeEach(() => {
		mockStorage = new MockLocalStorage();
		Object.defineProperty(globalThis, "localStorage", {
			value: mockStorage,
			configurable: true,
			writable: true,
		});
		Object.defineProperty(globalThis, "navigator", {
			value: { userAgent: "NodeTestRunner", onLine: true },
			configurable: true,
			writable: true,
		});
		service = new StaffTelemetryService();
		service.setUserContext({
			organizationId: "11111111-1111-1111-1111-111111111111",
			userId: "22222222-2222-2222-2222-222222222222",
			role: "doctor",
			name: "Д-р Иванов И.И.",
		});
		service.clearQueue();
	});

	it("1. records clinical staff actions with sanitized payload into local queue", () => {
		const entry = service.recordAction({
			actionType: "emr_open",
			entityType: "emr",
			entityId: "visit-123",
			patientId: "patient-456",
			details: {
				notes: "Пациент с острой болью",
				secretToken: "Bearer should-be-redacted",
				icd10: "K02.1",
			},
		});

		assert.ok(entry.id);
		assert.equal(entry.actionType, "emr_open");
		assert.equal(entry.entityType, "emr");
		assert.equal(entry.entityId, "visit-123");
		assert.equal(entry.patientId, "patient-456");
		assert.equal(entry.actorRole, "doctor");
		assert.equal(entry.actorName, "Д-р Иванов И.И.");

		// Details should be sanitized: sensitive token redacted, clinical ICD-10 preserved
		const details = entry.details;
		assert.equal(details?.icd10, "K02.1");
		assert.equal(details?.secretToken, "Bearer [REDACTED_TOKEN]");

		// Check queue
		const queued = service.getQueuedEvents();
		assert.equal(queued.length, 1);
		assert.equal(queued[0]?.id, entry.id);

		// Check localStorage persistence
		const rawSaved = mockStorage.getItem(LOCAL_STORAGE_STAFF_EVENTS_KEY);
		assert.ok(rawSaved);
		assert.ok(rawSaved.includes("visit-123"));
	});

	it("2. enforces FIFO boundary (MAX_OFFLINE_STAFF_EVENTS) to prevent memory leak", () => {
		for (let i = 0; i < MAX_OFFLINE_STAFF_EVENTS + 25; i++) {
			service.recordAction({
				actionType: "custom_action",
				entityType: "test",
				entityId: `item-${i}`,
			});
		}

		const queued = service.getQueuedEvents();
		assert.equal(queued.length, MAX_OFFLINE_STAFF_EVENTS);
		// Oldest 25 items discarded, last item should be item-(MAX_OFFLINE_STAFF_EVENTS + 24)
		assert.equal(queued[queued.length - 1]?.entityId, `item-${MAX_OFFLINE_STAFF_EVENTS + 24}`);
	});

	it("3. correctly logs specialized clinical actions (diagnosis, service, discount, revision)", () => {
		// Diagnosis change
		const diagEntry = service.logDiagnosisChange(
			"pat-1",
			16,
			"K02.0 Кариес эмали",
			"K02.1 Кариес дентина",
			"Углубление кариозной полости",
		);
		assert.equal(diagEntry.actionType, "diagnosis_change");
		assert.equal(diagEntry.entityId, "tooth_16");
		assert.equal(diagEntry.reason, "Углубление кариозной полости");

		// Service add
		const srvEntry = service.logServiceAdd("pat-1", "A16.07.002", "Наложение пломбы", 450000, 1);
		assert.equal(srvEntry.actionType, "service_add");
		assert.equal(srvEntry.entityId, "A16.07.002");
		assert.equal(srvEntry.details?.amountKopecks, 450000);

		// 100% warranty discount (Мандат 8e)
		const discEntry = service.logDiscountApply("pat-1", 100, "Гарантийная замена реставрации", 450000, 0);
		assert.equal(discEntry.actionType, "discount_apply");
		assert.equal(discEntry.details?.discountPercent, 100);
		assert.equal(discEntry.details?.discountedAmountKopecks, 0);

		// Shift lifecycle
		const shiftOpenEntry = service.logShiftOpen("SHIFT-042");
		assert.equal(shiftOpenEntry.actionType, "shift_open");
		assert.equal(shiftOpenEntry.entityId, "SHIFT-042");

		const shiftCloseEntry = service.logShiftClose("SHIFT-042", undefined, undefined, { patientsSeen: 8 });
		assert.equal(shiftCloseEntry.actionType, "shift_close");
		const shiftStats = shiftCloseEntry.details?.stats;
		assert.equal(
			typeof shiftStats === "object" && shiftStats !== null && "patientsSeen" in shiftStats
				? shiftStats.patientsSeen
				: undefined,
			8,
		);

		// Revision protocol «Исправленному верить»
		const revEntry = service.logRevisionSaved("pat-1", "visit-99", "Уточнение описания рентгенограммы");
		assert.equal(revEntry.actionType, "custom_action");
		assert.equal(revEntry.entityType, "diary_revision");
		assert.equal(revEntry.details?.protocol, "Исправленному верить");
	});

	it("4. flushes queue to /api/audit/events/batch and clears sent events on 200 OK", async () => {
		service.recordAction({
			actionType: "emr_open",
			entityType: "emr",
			entityId: "vis-1",
		});
		service.recordAction({
			actionType: "document_print",
			entityType: "document",
			entityId: "doc-1",
		});

		assert.equal(service.getQueuedEvents().length, 2);

		let fetchCalled = false;
		let fetchUrl = "";
		let sentEventsCount = 0;

		const mockFetch: typeof fetch = async (input, init) => {
			fetchCalled = true;
			fetchUrl = String(input);
			const parsed: unknown = JSON.parse(String(init?.body ?? "{}"));
			if (typeof parsed === "object" && parsed !== null && "events" in parsed && Array.isArray(parsed.events)) {
				sentEventsCount = parsed.events.length;
			}
			return new Response(JSON.stringify({ success: true, count: 2 }), {
				status: 201,
				headers: { "Content-Type": "application/json" },
			});
		};
		const serviceWithFetch = new StaffTelemetryService({
			queue: service.getEventQueue(),
			fetchImpl: mockFetch,
			disableLanBroadcast: true,
		});

		const flushed = await serviceWithFetch.flushQueue();
		assert.equal(flushed, true);
		assert.equal(fetchCalled, true);
		assert.equal(fetchUrl, "/api/audit/events/batch");
		assert.equal(sentEventsCount, 2);

		// Queue must be empty after successful flush
		assert.equal(service.getQueuedEvents().length, 0);
	});

	it("5. preserves events in queue if network request fails", async () => {
		service.recordAction({
			actionType: "payment_receive",
			entityType: "payment",
			entityId: "inv-1",
		});

		const failingFetch: typeof fetch = async () => {
			throw new Error("Network timeout / Server offline");
		};
		const serviceWithFailingFetch = new StaffTelemetryService({
			queue: service.getEventQueue(),
			fetchImpl: failingFetch,
			disableLanBroadcast: true,
		});

		const flushed = await serviceWithFailingFetch.flushQueue();
		assert.equal(flushed, false);

		// Events must remain in queue for retry
		assert.equal(service.getQueuedEvents().length, 1);
		assert.equal(service.getQueuedEvents()[0]?.entityId, "inv-1");
	});

	it("6. dispatches LAN broadcast via explicit DI and logs failures without env sniffing", async () => {
		const warnings: string[] = [];
		registerTelemetryLoggerBridge({
			audit: () => {},
			warn: (msg) => {
				warnings.push(msg);
			},
		});

		const broadcasted: string[] = [];
		const serviceWithLan = new StaffTelemetryService({
			lanBroadcaster: async (entry) => {
				broadcasted.push(entry.entityId);
			},
		});
		serviceWithLan.recordAction({
			actionType: "emr_open",
			entityType: "emr",
			entityId: "visit-lan-1",
		});
		assert.deepEqual(broadcasted, ["visit-lan-1"]);

		const mutedService = new StaffTelemetryService({
			disableLanBroadcast: true,
			lanBroadcaster: async (entry) => {
				broadcasted.push(entry.entityId);
			},
		});
		mutedService.recordAction({
			actionType: "emr_open",
			entityType: "emr",
			entityId: "visit-lan-muted",
		});
		assert.deepEqual(broadcasted, ["visit-lan-1"]);

		const failingLanService = new StaffTelemetryService({
			lanBroadcaster: async () => {
				throw new Error("LAN mesh socket closed");
			},
		});
		failingLanService.recordAction({
			actionType: "emr_open",
			entityType: "emr",
			entityId: "visit-lan-err",
		});
		await new Promise((resolve) => setTimeout(resolve, 10));
		assert.ok(
			warnings.some((w) => w.includes("Custom LAN P2P broadcast failed")),
			"Rejected LAN broadcaster must be logged via telemetry bridge",
		);
		registerTelemetryLoggerBridge(null);
	});

	it("7. omits empty organizationId and normalizes non-UUID patientId/actorUserId before POST /api/audit/events/batch", async () => {
		const warnings: string[] = [];
		registerTelemetryLoggerBridge({
			audit: () => {},
			warn: (msg) => {
				warnings.push(msg);
			},
		});

		const bareService = new StaffTelemetryService({ disableLanBroadcast: true });
		bareService.clearQueue();
		bareService.recordAction({
			actionType: "emr_open",
			entityType: "emr",
			entityId: "visit-bare-1",
			patientId: "not-a-uuid",
			actorUserId: "",
		});

		let sentBody: { events?: Array<Record<string, unknown>> } = {};
		const capturingFetch: typeof fetch = async (_input, init) => {
			sentBody = JSON.parse(String(init?.body ?? "{}")) as typeof sentBody;
			return new Response(JSON.stringify({ success: true, count: 1 }), {
				status: 201,
				headers: { "Content-Type": "application/json" },
			});
		};
		const flushService = new StaffTelemetryService({
			queue: bareService.getEventQueue(),
			fetchImpl: capturingFetch,
			disableLanBroadcast: true,
		});

		const ok = await flushService.flushQueue();
		assert.equal(ok, true);
		const ev = sentBody.events?.[0];
		assert.ok(ev, "Expected serialized event in request body");
		assert.equal("organizationId" in ev, false, "Empty organizationId must be omitted so server Zod does not return 400");
		assert.equal(ev.patientId, null, "Non-UUID patientId must normalize to null");
		assert.equal(ev.actorUserId, null, "Empty actorUserId must normalize to null");
		assert.equal(ev.entityId, "visit-bare-1");

		// Verify 400 response body snippet is included in warning log
		bareService.recordAction({
			actionType: "emr_open",
			entityType: "emr",
			entityId: "visit-400-log",
		});
		const badFetch: typeof fetch = async () =>
			new Response(JSON.stringify({ error: "ValidationError", message: "bad uuid" }), {
				status: 400,
				headers: { "Content-Type": "application/json" },
			});
		const badFlushService = new StaffTelemetryService({
			queue: bareService.getEventQueue(),
			fetchImpl: badFetch,
			disableLanBroadcast: true,
		});
		assert.equal(await badFlushService.flushQueue(), false);
		assert.ok(
			warnings.some((w) => w.includes("400") && w.includes("ValidationError")),
			"400 error snippet must be surfaced in telemetry warning",
		);
		registerTelemetryLoggerBridge(null);
	});

	it("8. chunks >100 offline events into batches <=100 and accepts idempotent 200 OK replay", async () => {
		const chunkService = new StaffTelemetryService({ disableLanBroadcast: true });
		chunkService.clearQueue();
		for (let i = 0; i < 125; i += 1) {
			chunkService.recordAction({
				actionType: "custom_action",
				entityType: "batch_chunk_test",
				entityId: `chunk-item-${i}`,
			});
		}
		assert.equal(chunkService.getQueuedEvents().length, 125);

		const chunkSizes: number[] = [];
		const chunkFetch: typeof fetch = async (_input, init) => {
			const body = JSON.parse(String(init?.body ?? "{}")) as { events?: unknown[] };
			const len = Array.isArray(body.events) ? body.events.length : 0;
			chunkSizes.push(len);
			// Second chunk simulates idempotent 200 OK replay response
			const status = chunkSizes.length === 1 ? 201 : 200;
			return new Response(
				JSON.stringify({
					success: true,
					count: status === 201 ? len : 0,
					inserted: status === 201 ? len : 0,
					skipped: status === 201 ? 0 : len,
					insertedIds: [],
				}),
				{ status, headers: { "Content-Type": "application/json" } },
			);
		};
		const flushChunkService = new StaffTelemetryService({
			queue: chunkService.getEventQueue(),
			fetchImpl: chunkFetch,
			disableLanBroadcast: true,
		});

		const ok = await flushChunkService.flushQueue();
		assert.equal(ok, true);
		assert.deepEqual(chunkSizes, [100, 25]);
		assert.equal(chunkService.getQueuedEvents().length, 0);
	});
});

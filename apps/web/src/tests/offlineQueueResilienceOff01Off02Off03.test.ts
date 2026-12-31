import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
	enqueueOfflinePayment,
	getPendingOfflinePayments,
	flushOfflinePaymentsToServer,
	clearPaymentMemoryCache,
} from "../offline/offlinePaymentQueue";
import {
	enqueueOfflineAppointment,
	getPendingAppointmentMutations,
	generateOfflineAppointmentId,
	flushOfflineAppointmentsToServer,
	clearScheduleMemoryCache,
} from "../offline/offlineAppointmentQueue";
import {
	sendToothStatesBatch,
	flushPendingOdontogramMutations,
} from "../components/odontogram/syncModules/odontogramApiBatchSync";
import {
	getPendingOfflineMutations,
	removeOfflineMutation,
} from "../services/offline/offlineStorage";

function readProp(obj: unknown, key: string): unknown {
	return typeof obj === "object" && obj !== null ? Reflect.get(obj, key) : undefined;
}

describe("Red Team Offline Resilience Suite [OFF-01, OFF-02, OFF-03]", () => {
	const TEST_ORG_ID = "org-off-resilience";
	const originalFetch = globalThis.fetch;
	const originalNavigator = globalThis.navigator;
	const originalLocalStorage = globalThis.localStorage;
	const originalWindow = globalThis.window;

	beforeEach(async () => {
		const map = new Map<string, string>([["dente_organization_id", TEST_ORG_ID]]);
		const mockStorage: Storage = {
			get length() {
				return map.size;
			},
			clear() {
				map.clear();
			},
			getItem(key: string) {
				return map.get(key) ?? null;
			},
			key(index: number) {
				return Array.from(map.keys())[index] ?? null;
			},
			removeItem(key: string) {
				map.delete(key);
			},
			setItem(key: string, value: string) {
				map.set(key, String(value));
			},
		};
		Object.defineProperty(globalThis, "localStorage", {
			value: mockStorage,
			configurable: true,
			writable: true,
		});
		Object.defineProperty(globalThis, "window", {
			value: Object.assign(new EventTarget(), {
				localStorage: mockStorage,
				location: { hash: "#schedule", hostname: "localhost", origin: "" },
			}),
			configurable: true,
			writable: true,
		});
		clearPaymentMemoryCache();
	});

	afterEach(() => {
		globalThis.fetch = originalFetch;
		Object.defineProperty(globalThis, "localStorage", {
			value: originalLocalStorage,
			configurable: true,
			writable: true,
		});
		Object.defineProperty(globalThis, "window", {
			value: originalWindow,
			configurable: true,
			writable: true,
		});
		if (originalNavigator) {
			Object.defineProperty(globalThis, "navigator", {
				value: originalNavigator,
				configurable: true,
			});
		}
	});

	describe("1. [OFF-01] Offline Payment Queue Persistence & Sync", () => {
		it("enqueues payment with exact kopecks and idempotency key when offline", async () => {
			const payment = await enqueueOfflinePayment({
				patientId: "pat-uuid-001",
				patientName: "Смирнов Алексей",
				visitId: "vis-uuid-001",
				totalKopecks: 850000, // 8500.00 RUB
				paymentType: "card",
				items: [
					{
						name: "Лечение кариеса",
						priceKopecks: 850000,
						quantity: 1,
					},
				],
				cashierName: "Иванова М. В.",
				printFiscalReceipt: true,
			});

			assert.ok(payment.id.startsWith("off_pay_"));
			assert.equal(payment.totalKopecks, 850000);
			assert.equal(payment.totalRub, 8500);
			assert.equal(payment.status, "queued");

			const pending = await getPendingOfflinePayments();
			const found = pending.find((p) => p.id === payment.id);
			assert.ok(found, "Payment must be in pending offline payments list");
			assert.equal(found?.patientName, "Смирнов Алексей");
		});

		it("flushes offline payment queue to /api/cashbox/payments upon reconnection", async () => {
			const queued = await enqueueOfflinePayment({
				patientId: "pat-uuid-002",
				patientName: "Петрова Анна",
				totalKopecks: 300000, // 3000.00 RUB
				paymentType: "cash",
				items: [{ name: "Профгигиена", priceKopecks: 300000, quantity: 1 }],
			});

			const dispatchedPayloads: Array<Record<string, unknown>> = [];
			let idempotencyHeader: string | null = null;
			globalThis.fetch = async (url: RequestInfo | URL, init?: RequestInit) => {
				const urlStr = String(url);
				if (urlStr.includes("/api/sync/gateway")) {
					const reqBody: unknown = JSON.parse(String(init?.body));
					const headers = init?.headers;
					idempotencyHeader =
						headers && typeof headers === "object"
							? String(Reflect.get(headers, "Idempotency-Key") ?? "") || null
							: null;
					const rawMutations = readProp(reqBody, "mutations");
					const mutations = Array.isArray(rawMutations) ? rawMutations : [];
					for (const mut of mutations) {
						if (readProp(mut, "entityKind") === "payment") {
							const p = readProp(mut, "payload");
							if (p && typeof p === "object") {
								dispatchedPayloads.push(p as Record<string, unknown>);
							}
						}
					}
					return new Response(
						JSON.stringify({
							syncBatchId: readProp(reqBody, "syncBatchId"),
							processedCount: mutations.length,
							appliedCount: mutations.length,
							duplicateCount: 0,
							mergedCount: 0,
							rejectedCount: 0,
							results: mutations.map((m: unknown) => ({
								mutationId: readProp(m, "mutationId"),
								idempotencyKey: readProp(m, "idempotencyKey"),
								status: "applied",
								entityKind: readProp(m, "entityKind"),
								entityId: readProp(m, "entityId"),
								appliedAt: new Date("2026-12-15T10:00:00.000Z").toISOString(),
							})),
							serverTime: new Date("2026-12-15T10:00:00.000Z").toISOString(),
						}),
						{
							status: 200,
							headers: { "Content-Type": "application/json" },
						},
					);
				}
				return new Response(null, { status: 404 });
			};

			const result = await flushOfflinePaymentsToServer();
			assert.ok(result.syncedCount >= 1, "At least one queued payment should be synced");
			const dispatchedBody = dispatchedPayloads.find((p) => p?.patientId === "pat-uuid-002");
			assert.ok(dispatchedBody, "Payment payload must be sent through /api/sync/gateway");
			assert.ok(idempotencyHeader, "Idempotency-Key header must be sent");
			assert.equal(dispatchedBody.totalKopecks, 300000);
			assert.equal(dispatchedBody.patientId, "pat-uuid-002");
		});
	});

	describe("2. [OFF-02] Odontogram Outbox Persistence & Batch Flush", () => {
		it("enqueues tooth mutation into Outbox when server is offline or fails", async () => {
			globalThis.fetch = async () => {
				throw new TypeError("Failed to fetch (network down)");
			};

			const res = await sendToothStatesBatch(
				"pat-test-uuid-456",
				[16, 17],
				"Caries",
				["O", "M"],
			);

			assert.equal(res, false, "Should return false indicating offline queuing");

			const mutations = await getPendingOfflineMutations({
				entityType: "ODONTOGRAM_STATUS",
				organizationId: TEST_ORG_ID,
			});
			const found = mutations.find((m) => readProp(m.payload, "patientId") === "pat-test-uuid-456");
			assert.ok(found, "Tooth state mutation must be recorded in offline Outbox");
			assert.deepEqual(readProp(found.payload, "toothNumbers"), [16, 17]);
			assert.equal(readProp(found.payload, "state"), "Caries");
			assert.deepEqual(readProp(found.payload, "surfaces"), ["O", "M"]);
		});

		it("flushes Outbox mutations to /api/patients/:patientId/tooth-states/batch upon network recovery", async () => {
			let serverReceivedPayload: Record<string, unknown> | null = null;
			globalThis.fetch = async (url: RequestInfo | URL, init?: RequestInit) => {
				const urlStr = String(url);
				if (urlStr.includes("/tooth-states/batch") || urlStr.includes("/api/odontogram/tooth-state")) {
					const parsed: unknown = JSON.parse(String(init?.body));
					serverReceivedPayload =
						parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
					return new Response(JSON.stringify({ success: true }), {
						status: 200,
						headers: { "Content-Type": "application/json" },
					});
				}
				return new Response(null, { status: 404 });
			};

			const flushResult = await flushPendingOdontogramMutations("pat-test-uuid-456");
			assert.ok(flushResult.syncedCount >= 1, "Pending odontogram mutation must be flushed to server");
			assert.ok(serverReceivedPayload, "Server must receive tooth payload");
			assert.equal("patientId" in serverReceivedPayload, false, "Batch JSON body must not include redundant patientId");
			assert.equal("toothNumber" in serverReceivedPayload, false, "Batch JSON body must not include redundant toothNumber");
			assert.deepEqual(readProp(serverReceivedPayload, "toothNumbers"), [16, 17]);
		});

		it("rejects HTTP 4xx validation errors without offline outbox enqueue and omits patientId/toothNumber on live send", async () => {
			Object.defineProperty(globalThis, "navigator", {
				value: { onLine: true },
				configurable: true,
			});
			let sentBody: Record<string, unknown> | null = null;
			globalThis.fetch = async (_url: RequestInfo | URL, init?: RequestInit) => {
				sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
				return new Response(
					JSON.stringify({
						error: { message: "Unrecognized key(s) in object: 'toothNumber'" },
					}),
					{
						status: 400,
						headers: { "Content-Type": "application/json" },
					},
				);
			};

			const patientId = "pat-4xx-strict-check";
			const before = await getPendingOfflineMutations({
				entityType: "ODONTOGRAM_STATUS",
				organizationId: TEST_ORG_ID,
			});
			const beforeCount = before.filter((m) => readProp(m.payload, "patientId") === patientId).length;

			const ok = await sendToothStatesBatch(patientId, [11, 12], "Caries", ["O"]);
			assert.equal(ok, false, "HTTP 400 must return false");
			assert.ok(sentBody, "Request body must be dispatched");
			assert.equal("patientId" in sentBody, false, "Body must omit patientId");
			assert.equal("toothNumber" in sentBody, false, "Body must omit toothNumber");
			assert.deepEqual(readProp(sentBody, "toothNumbers"), [11, 12]);

			const after = await getPendingOfflineMutations({
				entityType: "ODONTOGRAM_STATUS",
				organizationId: TEST_ORG_ID,
			});
			const afterCount = after.filter((m) => readProp(m.payload, "patientId") === patientId).length;
			assert.equal(afterCount, beforeCount, "Deterministic HTTP 400 MUST NOT enqueue into offline outbox");
		});
	});

	describe("3. [OFF-03] Fiscal Operations DTO Harmonization", () => {
		it("normalizes nested fiscal payload into valid createFiscalReceiptPayloadSchema format", async () => {
			globalThis.fetch = async (url: RequestInfo | URL) => {
				if (String(url).includes("/api/cashbox/payments")) {
					return new Response(
						JSON.stringify({
							success: true,
							fiscalReceiptNumber: "FD-123456",
						}),
						{ status: 200, headers: { "Content-Type": "application/json" } },
					);
				}
				return new Response(null, { status: 404 });
			};

			const { FiscalReceiptQueueManager } = await import(
				"../services/hardware/fiscalReceiptQueueManager.js"
			);
			FiscalReceiptQueueManager.clearQueue();

			// Enqueue receipt with nested payload format via canonical FiscalReceiptQueueManager
			const enqueued = FiscalReceiptQueueManager.enqueueReceipt({
				clinicName: "ООО «ДЕНТЕ СТОМАТОЛОГИЯ»",
				cashierFullName: "Кассир-администратор",
				customerContact: "+79991234567",
				operationType: "income",
				visitId: "22222222-2222-4222-8222-222222222222",
				totalRub: 4500,
				electronicRub: 4500,
				cashRub: 0,
				items: [
					{
						name: "Установка фотополимерной пломбы",
						priceRub: 4500,
						quantity: 1,
						amountRub: 4500,
						vatRate: "vat_0",
					},
				],
			}, "Офлайн-режим");

			assert.ok(enqueued.id);
			assert.equal(enqueued.status, "hardware_offline");
			assert.equal(FiscalReceiptQueueManager.getPendingItems().length, 1);
			assert.equal(enqueued.payload.totalRub, 4500);
			assert.equal(enqueued.payload.customerContact, "+79991234567");
			assert.equal(enqueued.payload.items[0].name, "Установка фотополимерной пломбы");
			assert.equal(enqueued.payload.items[0].amountRub, 4500);
		});
	});

	describe("4. [OFF-05] Offline Appointment Queue & Auto-Flush Resilience", () => {
		beforeEach(() => {
			clearScheduleMemoryCache();
		});

		it("enqueues appointment into offline queue when network fails", async () => {
			const apptId = generateOfflineAppointmentId();
			const apptData = {
				id: apptId,
				clientReferenceId: `ref-${Date.now()}`,
				patientId: "pat-offline-001",
				patientName: "Сидоров Иван",
				doctorId: "doc-offline-001",
				doctorName: "Д-р Иванов А. С.",
				startTime: "2026-11-10T10:00:00.000Z",
				endTime: "2026-11-10T11:00:00.000Z",
				status: "scheduled" as const,
				notes: "Первичный осмотр и консультация",
				createdAt: new Date().toISOString(),
				isOfflineCreated: true,
			};

			const mutation = await enqueueOfflineAppointment("CREATE_APPOINTMENT", apptData);

			assert.ok(mutation.mutationId);
			assert.equal(readProp(mutation.payload, "patientName"), "Сидоров Иван");
			assert.equal(readProp(mutation.payload, "isOfflineCreated"), true);

			const pending = await getPendingAppointmentMutations();
			const found = pending.find((p) => p.appointment.id === apptId);
			assert.ok(found, "Enqueued appointment must be found in pending list");
			assert.equal(found?.action, "CREATE_APPOINTMENT");
		});

		it("flushes offline appointment queue to /api/appointments upon reconnect", async () => {
			const apptId = generateOfflineAppointmentId();
			await enqueueOfflineAppointment("CREATE_APPOINTMENT", {
				id: apptId,
				clientReferenceId: `ref-${Date.now()}`,
				patientId: "pat-offline-002",
				patientName: "Ковалева Ольга",
				doctorId: "doc-offline-002",
				startTime: "2026-11-10T14:00:00.000Z",
				endTime: "2026-11-10T15:00:00.000Z",
				status: "scheduled",
				notes: "Лечение пульпита",
				createdAt: new Date().toISOString(),
				isOfflineCreated: true,
			});

			let dispatchedUrl: string | null = null;
			const dispatchedAppts: Array<Record<string, unknown>> = [];
			let idempotencyHeader: string | null = null;

			globalThis.fetch = async (url: RequestInfo | URL, init?: RequestInit) => {
				const urlStr = String(url);
				if (urlStr.includes("/api/sync/gateway")) {
					dispatchedUrl = urlStr;
					const reqBody: unknown = JSON.parse(String(init?.body));
					const headers = init?.headers;
					idempotencyHeader =
						headers && typeof headers === "object"
							? String(Reflect.get(headers, "Idempotency-Key") ?? "") || null
							: null;
					const rawMutations = readProp(reqBody, "mutations");
					const mutations = Array.isArray(rawMutations) ? rawMutations : [];
					for (const mut of mutations) {
						if (readProp(mut, "entityKind") === "appointment") {
							const p = readProp(mut, "payload");
							if (p && typeof p === "object") {
								dispatchedAppts.push(p as Record<string, unknown>);
							}
						}
					}
					return new Response(
						JSON.stringify({
							syncBatchId: readProp(reqBody, "syncBatchId"),
							processedCount: mutations.length,
							appliedCount: mutations.length,
							duplicateCount: 0,
							mergedCount: 0,
							rejectedCount: 0,
							results: mutations.map((m: unknown) => ({
								mutationId: readProp(m, "mutationId"),
								idempotencyKey: readProp(m, "idempotencyKey"),
								status: "applied",
								entityKind: readProp(m, "entityKind"),
								entityId: readProp(m, "entityId"),
								appliedAt: new Date("2026-12-15T10:00:00.000Z").toISOString(),
							})),
							serverTime: new Date("2026-12-15T10:00:00.000Z").toISOString(),
						}),
						{
							status: 200,
							headers: { "Content-Type": "application/json" },
						},
					);
				}
				return new Response(null, { status: 404 });
			};

			const result = await flushOfflineAppointmentsToServer();
			assert.ok(result.syncedCount >= 1, "At least one queued appointment must be synced");
			assert.ok(dispatchedUrl);
			const dispatchedBody = dispatchedAppts.find((a) => a?.patientId === "pat-offline-002");
			assert.ok(dispatchedBody);
			assert.equal(dispatchedBody.patientId, "pat-offline-002");
			assert.equal(dispatchedBody.notes, "Лечение пульпита");
			assert.ok(idempotencyHeader, "Idempotency-Key header must be sent with offline flush");
		});
	});
});

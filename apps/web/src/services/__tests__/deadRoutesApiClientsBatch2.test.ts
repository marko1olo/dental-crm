/**
 * deadRoutesApiClientsBatch2.test.ts — Honest 6G contract tests for 12 newly wired *Api.ts clients:
 * 1.  fetchVisitByAppointmentApi      (GET  /api/appointments/:appointmentId/visit)
 * 2.  fetchVisitConsumablesApi        (GET  /api/visits/:visitId/consumables)
 * 3.  deductVisitConsumablesApi       (POST /api/visits/:visitId/consumables)
 * 4.  applyPlanItemsToVisitApi        (POST /api/visits/:visitId/apply-plan-items)
 * 5.  fetchPatientToothStateHistoryApi (GET /api/patients/:patientId/tooth-states/history)
 * 6.  fetchSingleToothStateHistoryApi (GET  /api/patients/:patientId/tooth-states/:toothNumber/history)
 * 7.  fetchVisitPhotoProtocolApi      (GET  /api/visits/:visitId/photo-protocol)
 * 8.  unarchivePatientApi             (POST /api/patients/:patientId/unarchive)
 * 9.  revealPatientPhoneApi           (POST /api/patients/:id/reveal-phone)
 * 10. fetchFamilyGroupsApi            (GET  /api/finance/family)
 * 11. fetchScheduleSlotsApi           (GET  /api/schedule/slots)
 * 12. fetchBackupListApi              (GET  /api/settings/backup/list)
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { isUuidV7 } from "@dental/shared";
import { HttpResponseError } from "../../lib/apiResponseHandler";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	clearInMemoryStorageCache,
	resetInMemoryAuthTokens,
} from "../../lib/safeLocalStorage";
import {
	fetchPatientToothStateHistoryApi,
	fetchSingleToothStateHistoryApi,
} from "../odontogramApiClient";
import {
	fetchFamilyGroupsApi,
	revealPatientPhoneApi,
	unarchivePatientApi,
} from "../patientsApi";
import { fetchVisitPhotoProtocolApi } from "../photographyApi";
import { fetchScheduleSlotsApi } from "../scheduleApi";
import { SettingsApiError, fetchBackupListApi } from "../settingsApi";
import {
	applyPlanItemsToVisitApi,
	deductVisitConsumablesApi,
	fetchVisitByAppointmentApi,
	fetchVisitConsumablesApi,
} from "../visitApi";

function createMemoryStorage(initial: Record<string, string> = {}) {
	const store = new Map<string, string>(Object.entries(initial));
	return {
		getItem: (key: string) => store.get(key) ?? null,
		setItem: (key: string, val: string) => {
			store.set(key, val);
		},
		removeItem: (key: string) => {
			store.delete(key);
		},
		clear: () => {
			store.clear();
		},
		key: (idx: number) => Array.from(store.keys())[idx] ?? null,
		get length() {
			return store.size;
		},
	};
}

interface CapturedRequest {
	readonly url: string;
	readonly method: string;
	readonly headers: Record<string, string>;
	readonly body: string | null;
}

function toLowerHeaders(input: RequestInit["headers"]): Record<string, string> {
	const result: Record<string, string> = {};
	if (!input) return result;
	if (input instanceof Headers) {
		input.forEach((value, key) => {
			result[key.toLowerCase()] = value;
		});
		return result;
	}
	if (Array.isArray(input)) {
		for (const [k, v] of input) {
			result[k.toLowerCase()] = v;
		}
		return result;
	}
	for (const [k, v] of Object.entries(input)) {
		if (typeof v === "string") {
			result[k.toLowerCase()] = v;
		}
	}
	return result;
}

function assertCleanClinicalMessage(err: unknown, expectedStatus: number): boolean {
	if (!(err instanceof HttpResponseError)) return false;
	if (err.status !== expectedStatus) return false;
	if (/\b(?:HTTP\s*\d{3}|SQL|UUID|ECONNREFUSED|InternalServerError)\b/i.test(err.message)) {
		return false;
	}
	return err.message.trim().length > 0;
}

describe("Wired dead-route *Api.ts clients (Batch 2)", () => {
	const originalFetch = globalThis.fetch;
	const originalWindow = globalThis.window;
	const originalLocalStorage = globalThis.localStorage;
	let calls: CapturedRequest[] = [];

	function installStorage(tokens: Record<string, string>) {
		clearInMemoryStorageCache();
		resetInMemoryAuthTokens();
		const ls = createMemoryStorage(tokens);
		Object.defineProperty(globalThis, "localStorage", {
			value: ls,
			configurable: true,
			writable: true,
		});
		Object.defineProperty(globalThis, "window", {
			value: {
				localStorage: ls,
				location: {
					origin: "http://127.0.0.1:5173",
					protocol: "http:",
					hostname: "127.0.0.1",
				},
			},
			configurable: true,
			writable: true,
		});
	}

	function mockFetch(
		status: number,
		bodyText: string,
		headers: Record<string, string> = { "Content-Type": "application/json" },
	) {
		globalThis.fetch = (async (input: URL | RequestInfo, init?: RequestInit) => {
			const url =
				typeof input === "string"
					? input
					: input instanceof URL
						? input.toString()
						: input.url;
			calls.push({
				url,
				method: init?.method ?? "GET",
				headers: toLowerHeaders(init?.headers),
				body: typeof init?.body === "string" ? init.body : null,
			});
			return new Response(bodyText, { status, headers });
		}) as typeof fetch;
	}

	beforeEach(() => {
		calls = [];
		installStorage({
			[DENTE_CLINIC_TOKEN_KEY]: "clinic-fallback-tok",
			[DENTE_STAFF_TOKEN_KEY]: "staff-primary-tok",
			dente_admin_secret: "forbidden-secret",
		});
	});

	afterEach(() => {
		clearInMemoryStorageCache();
		resetInMemoryAuthTokens();
		globalThis.fetch = originalFetch;
		if (originalWindow === undefined) {
			delete (globalThis as { window?: unknown }).window;
		} else {
			Object.defineProperty(globalThis, "window", {
				value: originalWindow,
				configurable: true,
				writable: true,
			});
		}
		if (originalLocalStorage === undefined) {
			delete (globalThis as { localStorage?: unknown }).localStorage;
		} else {
			Object.defineProperty(globalThis, "localStorage", {
				value: originalLocalStorage,
				configurable: true,
				writable: true,
			});
		}
	});

	it("1. fetchVisitByAppointmentApi: GET encoded id, visit & null, strips secret, handles errors", async () => {
		const rawId = "appt/1?x=2#3";
		mockFetch(
			200,
			JSON.stringify({
				success: true,
				visit: {
					id: "01945000-0000-7000-8000-000000000101",
					organizationId: "01945000-0000-7000-8000-000000000100",
					patientId: "01945000-0000-7000-8000-000000000102",
					appointmentId: "01945000-0000-7000-8000-000000000103",
					status: "draft",
					createdAt: "2026-12-20T10:00:00.000Z",
					updatedAt: "2026-12-20T10:05:00.000Z",
				},
			}),
		);
		const visit = await fetchVisitByAppointmentApi(rawId, {
			headers: { "x-dente-admin-secret": "must-strip" },
		});
		assert.equal(visit?.id, "01945000-0000-7000-8000-000000000101");
		assert.equal(
			calls[0]?.url,
			"http://127.0.0.1:5173/api/appointments/appt%2F1%3Fx%3D2%233/visit",
		);
		assert.equal(calls[0]?.method, "GET");
		assert.equal(calls[0]?.headers.authorization, "Bearer staff-primary-tok");
		assert.equal("x-dente-admin-secret" in (calls[0]?.headers ?? {}), false);

		mockFetch(200, JSON.stringify({ success: true, visit: null }));
		const emptyVisit = await fetchVisitByAppointmentApi("01945000-0000-7000-8000-000000000103");
		assert.equal(emptyVisit, null);

		mockFetch(403, JSON.stringify({ error: "Forbidden" }));
		await assert.rejects(() => fetchVisitByAppointmentApi("id-1"), (e) =>
			assertCleanClinicalMessage(e, 403),
		);
		mockFetch(404, "");
		await assert.rejects(() => fetchVisitByAppointmentApi("id-1"), (e) =>
			assertCleanClinicalMessage(e, 404),
		);
		mockFetch(409, "");
		await assert.rejects(() => fetchVisitByAppointmentApi("id-1"), (e) =>
			assertCleanClinicalMessage(e, 409),
		);
		mockFetch(422, "");
		await assert.rejects(() => fetchVisitByAppointmentApi("id-1"), (e) =>
			assertCleanClinicalMessage(e, 422),
		);
		mockFetch(500, "<html>500 SQL error</html>");
		await assert.rejects(() => fetchVisitByAppointmentApi("id-1"), (e) =>
			assertCleanClinicalMessage(e, 500),
		);
		mockFetch(200, "{broken-json");
		await assert.rejects(() => fetchVisitByAppointmentApi("id-1"), (e) =>
			assertCleanClinicalMessage(e, 200),
		);
		mockFetch(200, JSON.stringify({ wrong: true }));
		await assert.rejects(() => fetchVisitByAppointmentApi("id-1"), (e) =>
			assertCleanClinicalMessage(e, 200),
		);
	});

	it("2. fetchVisitConsumablesApi: GET consumables list, strips secret, handles encoding & errors", async () => {
		const visitId = "visit/a b#1";
		mockFetch(
			200,
			JSON.stringify({
				visitId,
				consumables: [
					{
						id: "tx-1",
						organizationId: "org-1",
						transactionType: "writeoff",
						qty: "1.000",
						unitCostKopecks: "25000",
						isOverdraft: false,
						createdAt: "2026-12-20T11:00:00.000Z",
					},
				],
				count: 1,
			}),
		);
		const result = await fetchVisitConsumablesApi(visitId, {
			headers: { "X-Dente-Admin-Secret": "leak" },
		});
		assert.equal(result.count, 1);
		assert.equal(result.consumables[0]?.id, "tx-1");
		assert.equal(
			calls[0]?.url,
			"http://127.0.0.1:5173/api/visits/visit%2Fa%20b%231/consumables",
		);
		assert.equal("x-dente-admin-secret" in (calls[0]?.headers ?? {}), false);

		mockFetch(403, JSON.stringify({ error: "PermissionDenied" }));
		await assert.rejects(() => fetchVisitConsumablesApi("v-1"), (e) =>
			assertCleanClinicalMessage(e, 403),
		);
		mockFetch(404, "");
		await assert.rejects(() => fetchVisitConsumablesApi("v-1"), (e) =>
			assertCleanClinicalMessage(e, 404),
		);
		mockFetch(500, "");
		await assert.rejects(() => fetchVisitConsumablesApi("v-1"), (e) =>
			assertCleanClinicalMessage(e, 500),
		);
		mockFetch(200, "{broken");
		await assert.rejects(() => fetchVisitConsumablesApi("v-1"), (e) =>
			assertCleanClinicalMessage(e, 200),
		);
		mockFetch(200, JSON.stringify({ visitId: "v-1", consumables: "bad" }));
		await assert.rejects(() => fetchVisitConsumablesApi("v-1"), (e) =>
			assertCleanClinicalMessage(e, 200),
		);
	});

	it("3. deductVisitConsumablesApi: POST with UUIDv7 Idempotency-Key, fallback clinic token, strips secret", async () => {
		const visitId = "01945000-0000-7000-8000-000000000201";
		mockFetch(
			200,
			JSON.stringify({
				success: true,
				visitId,
				count: 1,
				items: [{ itemId: "mat-1", isOverdraft: true }],
				hasOverdraft: true,
				isOverdraft: true,
				warning: "Зафиксирован мягкий овердрафт склада.",
			}),
		);
		const res = await deductVisitConsumablesApi(
			visitId,
			{ bundleType: "standard_kit", allowOverdraft: true },
			{ headers: { "x-dente-admin-secret": "leak" } },
		);
		assert.equal(res.success, true);
		assert.equal(res.isOverdraft, true);
		assert.equal(calls[0]?.method, "POST");
		assert.equal(calls[0]?.url, `http://127.0.0.1:5173/api/visits/${visitId}/consumables`);
		assert.equal(calls[0]?.headers.authorization, "Bearer staff-primary-tok");
		assert.equal(isUuidV7(calls[0]?.headers["idempotency-key"] ?? ""), true);
		assert.equal("x-dente-admin-secret" in (calls[0]?.headers ?? {}), false);

		// Explicit key + clinicToken fallback + UnifiedStockDeductionResult shape
		installStorage({ [DENTE_CLINIC_TOKEN_KEY]: "clinic-only-tok" });
		const explicitKey = "01945000-0000-7000-8000-000000000299";
		mockFetch(
			200,
			JSON.stringify({
				success: true,
				isOverdraft: false,
				deductedItems: [],
				warnings: [],
				message: "Списано",
			}),
		);
		const res2 = await deductVisitConsumablesApi(
			visitId,
			{ carpulesCount: 2 },
			{ idempotencyKey: explicitKey },
		);
		assert.equal(res2.success, true);
		assert.equal(calls[1]?.headers.authorization, "Bearer clinic-only-tok");
		assert.equal(calls[1]?.headers["idempotency-key"], explicitKey);

		mockFetch(403, "");
		await assert.rejects(() => deductVisitConsumablesApi(visitId, {}), (e) =>
			assertCleanClinicalMessage(e, 403),
		);
		mockFetch(404, "");
		await assert.rejects(() => deductVisitConsumablesApi(visitId, {}), (e) =>
			assertCleanClinicalMessage(e, 404),
		);
		mockFetch(409, "");
		await assert.rejects(() => deductVisitConsumablesApi(visitId, {}), (e) =>
			assertCleanClinicalMessage(e, 409),
		);
		mockFetch(422, "");
		await assert.rejects(() => deductVisitConsumablesApi(visitId, {}), (e) =>
			assertCleanClinicalMessage(e, 422),
		);
		mockFetch(500, JSON.stringify({ message: "SQL syntax error at line 1" }));
		await assert.rejects(() => deductVisitConsumablesApi(visitId, {}), (e) =>
			assertCleanClinicalMessage(e, 500),
		);
		mockFetch(200, "{broken");
		await assert.rejects(() => deductVisitConsumablesApi(visitId, {}), (e) =>
			assertCleanClinicalMessage(e, 200),
		);
		mockFetch(200, JSON.stringify({ wrong: true }));
		await assert.rejects(() => deductVisitConsumablesApi(visitId, {}), (e) =>
			assertCleanClinicalMessage(e, 200),
		);
	});

	it("4. applyPlanItemsToVisitApi: POST strict shared response schema & UUIDv7 Idempotency-Key", async () => {
		const visitId = "01945000-0000-7000-8000-000000000301";
		const planId = "01945000-0000-7000-8000-000000000302";
		const itemId = "01945000-0000-7000-8000-000000000303";
		mockFetch(
			200,
			JSON.stringify({
				visitId,
				planId,
				transferredItemsCount: 1,
				alreadyAppliedItemsCount: 0,
				items: [
					{
						id: "01945000-0000-7000-8000-000000000304",
						planItemId: itemId,
						serviceId: null,
						title: "Лечение кариеса",
						toothCode: "36",
						quantity: 1,
						unitPriceRub: 5000,
						discountRub: 0,
						priceRub: 5000,
						order804nCode: "A16.07.002",
						status: "in_progress",
						isAlreadyApplied: false,
					},
				],
				planProgress: {
					totalPlanItems: 2,
					completedOrInProgressItems: 1,
					completionPercentage: 50,
					planStatus: "Active",
				},
				totalAddedRub: 5000,
				totalAddedKopecks: 500000,
			}),
		);

		const applied = await applyPlanItemsToVisitApi(
			visitId,
			{ planId, itemIds: [itemId] },
			{ headers: { "x-dente-admin-secret": "must-strip" } },
		);
		assert.equal(applied.transferredItemsCount, 1);
		assert.equal(applied.totalAddedKopecks, 500000);
		assert.equal(calls[0]?.method, "POST");
		assert.equal(
			calls[0]?.url,
			`http://127.0.0.1:5173/api/visits/${visitId}/apply-plan-items`,
		);
		assert.equal(isUuidV7(calls[0]?.headers["idempotency-key"] ?? ""), true);
		assert.equal("x-dente-admin-secret" in (calls[0]?.headers ?? {}), false);
		assert.deepEqual(JSON.parse(calls[0]?.body ?? "{}"), { planId, itemIds: [itemId] });

		mockFetch(403, "");
		await assert.rejects(() => applyPlanItemsToVisitApi(visitId, { planId, itemIds: [itemId] }), (e) =>
			assertCleanClinicalMessage(e, 403),
		);
		mockFetch(404, "");
		await assert.rejects(() => applyPlanItemsToVisitApi(visitId, { planId, itemIds: [itemId] }), (e) =>
			assertCleanClinicalMessage(e, 404),
		);
		mockFetch(409, "");
		await assert.rejects(() => applyPlanItemsToVisitApi(visitId, { planId, itemIds: [itemId] }), (e) =>
			assertCleanClinicalMessage(e, 409),
		);
		mockFetch(422, "");
		await assert.rejects(() => applyPlanItemsToVisitApi(visitId, { planId, itemIds: [itemId] }), (e) =>
			assertCleanClinicalMessage(e, 422),
		);
		mockFetch(500, "");
		await assert.rejects(() => applyPlanItemsToVisitApi(visitId, { planId, itemIds: [itemId] }), (e) =>
			assertCleanClinicalMessage(e, 500),
		);
		mockFetch(200, "{broken");
		await assert.rejects(() => applyPlanItemsToVisitApi(visitId, { planId, itemIds: [itemId] }), (e) =>
			assertCleanClinicalMessage(e, 200),
		);
		mockFetch(200, JSON.stringify({ wrong: true }));
		await assert.rejects(() => applyPlanItemsToVisitApi(visitId, { planId, itemIds: [itemId] }), (e) =>
			assertCleanClinicalMessage(e, 200),
		);
	});

	it("5. fetchPatientToothStateHistoryApi: GET encoded patientId, strips secret, handles errors", async () => {
		const rawPatientId = "pat/1?a=b#c";
		mockFetch(
			200,
			JSON.stringify({
				success: true,
				patientId: rawPatientId,
				history: [
					{
						id: "h-1",
						visitId: null,
						toothNumber: 36,
						previousState: "healthy",
						newState: "caries",
						previousSurfaces: [],
						newSurfaces: ["O"],
						changedByUserId: "doc-1",
						reason: "Осмотр",
						changedAt: "2026-12-20T09:00:00.000Z",
					},
				],
			}),
		);
		const hist = await fetchPatientToothStateHistoryApi(rawPatientId, {
			headers: { "x-dente-admin-secret": "leak" },
		});
		assert.equal(hist.history.length, 1);
		assert.equal(hist.history[0]?.toothNumber, 36);
		assert.equal(
			calls[0]?.url,
			"http://127.0.0.1:5173/api/patients/pat%2F1%3Fa%3Db%23c/tooth-states/history",
		);
		assert.equal("x-dente-admin-secret" in (calls[0]?.headers ?? {}), false);

		mockFetch(403, JSON.stringify({ message: "Отказ в доступе (152-ФЗ)" }));
		await assert.rejects(() => fetchPatientToothStateHistoryApi("p-1"), (e) =>
			assertCleanClinicalMessage(e, 403),
		);
		mockFetch(404, "");
		await assert.rejects(() => fetchPatientToothStateHistoryApi("p-1"), (e) =>
			assertCleanClinicalMessage(e, 404),
		);
		mockFetch(500, "");
		await assert.rejects(() => fetchPatientToothStateHistoryApi("p-1"), (e) =>
			assertCleanClinicalMessage(e, 500),
		);
		mockFetch(200, "{broken");
		await assert.rejects(() => fetchPatientToothStateHistoryApi("p-1"), (e) =>
			assertCleanClinicalMessage(e, 200),
		);
		mockFetch(200, JSON.stringify({ wrong: true }));
		await assert.rejects(() => fetchPatientToothStateHistoryApi("p-1"), (e) =>
			assertCleanClinicalMessage(e, 200),
		);
	});

	it("6. fetchSingleToothStateHistoryApi: GET encoded patientId & toothNumber, strips secret, handles errors", async () => {
		mockFetch(
			200,
			JSON.stringify({
				success: true,
				toothNumber: 46,
				history: [
					{
						id: "h-2",
						visitId: "v-1",
						toothNumber: 46,
						previousState: null,
						newState: "filling",
						changedByUserId: "doc-1",
						reason: "Пломба",
						changedAt: null,
					},
				],
			}),
		);
		const hist = await fetchSingleToothStateHistoryApi("pat/x#y", 46, {
			headers: { "x-dente-admin-secret": "leak" },
		});
		assert.equal(hist.toothNumber, 46);
		assert.equal(hist.history[0]?.changedAt, null);
		assert.equal(
			calls[0]?.url,
			"http://127.0.0.1:5173/api/patients/pat%2Fx%23y/tooth-states/46/history",
		);
		assert.equal("x-dente-admin-secret" in (calls[0]?.headers ?? {}), false);

		mockFetch(403, "");
		await assert.rejects(() => fetchSingleToothStateHistoryApi("p-1", 46), (e) =>
			assertCleanClinicalMessage(e, 403),
		);
		mockFetch(404, "");
		await assert.rejects(() => fetchSingleToothStateHistoryApi("p-1", 46), (e) =>
			assertCleanClinicalMessage(e, 404),
		);
		mockFetch(500, "");
		await assert.rejects(() => fetchSingleToothStateHistoryApi("p-1", 46), (e) =>
			assertCleanClinicalMessage(e, 500),
		);
		mockFetch(200, "{broken");
		await assert.rejects(() => fetchSingleToothStateHistoryApi("p-1", 46), (e) =>
			assertCleanClinicalMessage(e, 200),
		);
		mockFetch(200, JSON.stringify({ success: true, toothNumber: "bad" }));
		await assert.rejects(() => fetchSingleToothStateHistoryApi("p-1", 46), (e) =>
			assertCleanClinicalMessage(e, 200),
		);
	});

	it("7. fetchVisitPhotoProtocolApi: GET encoded visitId, protocol & null, strips secret, handles errors", async () => {
		mockFetch(
			200,
			JSON.stringify({
				success: true,
				protocol: {
					id: "proto-1",
					patientId: "pat-1",
					visitId: "visit-1",
					presetId: "express_6_slots",
					slots: { front: "/api/attachments/1/download" },
					stage: "before",
					notes: "Исходный осмотр",
				},
			}),
		);
		const proto = await fetchVisitPhotoProtocolApi("vis/1?q=2", {
			headers: { "x-dente-admin-secret": "leak" },
		});
		assert.equal(proto?.id, "proto-1");
		assert.equal(calls[0]?.url, "/api/visits/vis%2F1%3Fq%3D2/photo-protocol");
		assert.equal("x-dente-admin-secret" in (calls[0]?.headers ?? {}), false);

		mockFetch(200, JSON.stringify({ success: true, protocol: null }));
		assert.equal(await fetchVisitPhotoProtocolApi("v-1"), null);

		mockFetch(403, "");
		await assert.rejects(() => fetchVisitPhotoProtocolApi("v-1"), (e) =>
			assertCleanClinicalMessage(e, 403),
		);
		mockFetch(404, "");
		await assert.rejects(() => fetchVisitPhotoProtocolApi("v-1"), (e) =>
			assertCleanClinicalMessage(e, 404),
		);
		mockFetch(500, "");
		await assert.rejects(() => fetchVisitPhotoProtocolApi("v-1"), (e) =>
			assertCleanClinicalMessage(e, 500),
		);
		mockFetch(200, "{broken");
		await assert.rejects(() => fetchVisitPhotoProtocolApi("v-1"), (e) =>
			assertCleanClinicalMessage(e, 200),
		);
		mockFetch(200, JSON.stringify({ success: true, protocol: "bad" }));
		await assert.rejects(() => fetchVisitPhotoProtocolApi("v-1"), (e) =>
			assertCleanClinicalMessage(e, 200),
		);
	});

	it("8. unarchivePatientApi: POST encoded id, UUIDv7 Idempotency-Key, no Content-Type, strips secret", async () => {
		mockFetch(200, JSON.stringify({ success: true }));
		const res = await unarchivePatientApi("pat/1#a", {
			headers: { "x-dente-admin-secret": "leak" },
		});
		assert.deepEqual(res, { success: true });
		assert.equal(calls[0]?.url, "/api/patients/pat%2F1%23a/unarchive");
		assert.equal(calls[0]?.method, "POST");
		assert.equal(isUuidV7(calls[0]?.headers["idempotency-key"] ?? ""), true);
		assert.equal("content-type" in (calls[0]?.headers ?? {}), false);
		assert.equal("x-dente-admin-secret" in (calls[0]?.headers ?? {}), false);

		mockFetch(403, "");
		await assert.rejects(() => unarchivePatientApi("p-1"), (e) =>
			assertCleanClinicalMessage(e, 403),
		);
		mockFetch(404, "");
		await assert.rejects(() => unarchivePatientApi("p-1"), (e) =>
			assertCleanClinicalMessage(e, 404),
		);
		mockFetch(500, "");
		await assert.rejects(() => unarchivePatientApi("p-1"), (e) =>
			assertCleanClinicalMessage(e, 500),
		);
		mockFetch(200, "{broken");
		await assert.rejects(() => unarchivePatientApi("p-1"), (e) =>
			assertCleanClinicalMessage(e, 200),
		);
		mockFetch(200, JSON.stringify({ success: false }));
		await assert.rejects(() => unarchivePatientApi("p-1"), (e) =>
			assertCleanClinicalMessage(e, 200),
		);
	});

	it("9. revealPatientPhoneApi: POST shared schema, UUIDv7 Idempotency-Key, handles 429/403/404/500", async () => {
		const patientId = "01945000-0000-7000-8000-000000000401";
		mockFetch(
			200,
			JSON.stringify({
				ok: true,
				patientId,
				phone: "+79991234567",
				phoneMasked: "+7 ••• •••-45-67",
				phoneRevealed: true,
				clickToCallInitiated: false,
				callId: null,
				wasInActorSchedule: true,
				reason: "callback",
			}),
		);
		const revealed = await revealPatientPhoneApi(
			patientId,
			{ reason: "callback", mode: "reveal" },
			{ headers: { "x-dente-admin-secret": "leak" } },
		);
		assert.equal(revealed.phoneRevealed, true);
		assert.equal(revealed.phone, "+79991234567");
		assert.equal(calls[0]?.url, `/api/patients/${patientId}/reveal-phone`);
		assert.equal(calls[0]?.method, "POST");
		assert.equal(isUuidV7(calls[0]?.headers["idempotency-key"] ?? ""), true);
		assert.equal("x-dente-admin-secret" in (calls[0]?.headers ?? {}), false);

		mockFetch(429, JSON.stringify({ error: "DlpForeignCardLimitReached" }));
		await assert.rejects(
			() => revealPatientPhoneApi(patientId, { reason: "callback", mode: "reveal" }),
			(e) => assertCleanClinicalMessage(e, 429),
		);
		mockFetch(403, "");
		await assert.rejects(
			() => revealPatientPhoneApi(patientId, { reason: "callback", mode: "reveal" }),
			(e) => assertCleanClinicalMessage(e, 403),
		);
		mockFetch(404, "");
		await assert.rejects(
			() => revealPatientPhoneApi(patientId, { reason: "callback", mode: "reveal" }),
			(e) => assertCleanClinicalMessage(e, 404),
		);
		mockFetch(500, "");
		await assert.rejects(
			() => revealPatientPhoneApi(patientId, { reason: "callback", mode: "reveal" }),
			(e) => assertCleanClinicalMessage(e, 500),
		);
		mockFetch(200, "{broken");
		await assert.rejects(
			() => revealPatientPhoneApi(patientId, { reason: "callback", mode: "reveal" }),
			(e) => assertCleanClinicalMessage(e, 200),
		);
		mockFetch(200, JSON.stringify({ wrong: true }));
		await assert.rejects(
			() => revealPatientPhoneApi(patientId, { reason: "callback", mode: "reveal" }),
			(e) => assertCleanClinicalMessage(e, 200),
		);
	});

	it("10. fetchFamilyGroupsApi: GET with encoded search, unwraps { data }, strips secret", async () => {
		mockFetch(
			200,
			JSON.stringify({
				success: true,
				data: [
					{
						id: "fam-1",
						name: "Семья Петровых",
						balance: "5000.00",
						balanceKopecks: "500000",
						headPatientId: "pat-1",
						headPatientName: "Петров Иван",
						headPatientPhone: "+79990001122",
					},
				],
			}),
		);
		const groups = await fetchFamilyGroupsApi("Петров & Co", {
			headers: { "x-dente-admin-secret": "leak" },
		});
		assert.equal(groups.length, 1);
		assert.equal(groups[0]?.name, "Семья Петровых");
		assert.equal(calls[0]?.url, "/api/finance/family?search=%D0%9F%D0%B5%D1%82%D1%80%D0%BE%D0%B2%20%26%20Co");
		assert.equal(calls[0]?.method, "GET");
		assert.equal("x-dente-admin-secret" in (calls[0]?.headers ?? {}), false);

		mockFetch(403, "");
		await assert.rejects(() => fetchFamilyGroupsApi(), (e) =>
			assertCleanClinicalMessage(e, 403),
		);
		mockFetch(500, "");
		await assert.rejects(() => fetchFamilyGroupsApi(), (e) =>
			assertCleanClinicalMessage(e, 500),
		);
		mockFetch(200, "{broken");
		await assert.rejects(() => fetchFamilyGroupsApi(), (e) =>
			assertCleanClinicalMessage(e, 200),
		);
		mockFetch(200, JSON.stringify({ success: true, data: "not-array" }));
		await assert.rejects(() => fetchFamilyGroupsApi(), (e) =>
			assertCleanClinicalMessage(e, 200),
		);
	});

	it("11. fetchScheduleSlotsApi: GET with query params, strips secret, handles errors", async () => {
		mockFetch(
			200,
			JSON.stringify({
				ok: true,
				date: "2026-12-21",
				isSoloPractice: true,
				workplacesCount: 1,
				effectiveChairId: "chair-1",
				slotsCount: 1,
				slots: [
					{
						id: "appt-1",
						patientId: "pat-1",
						doctorUserId: "doc-1",
						assistantUserId: null,
						chairId: "chair-1",
						status: "scheduled",
						startsAt: "2026-12-21T07:00:00.000Z",
						endsAt: "2026-12-21T08:00:00.000Z",
						reason: "Консультация",
						comment: null,
						isOverbooking: false,
					},
				],
			}),
		);
		const schedule = await fetchScheduleSlotsApi(
			{ date: "2026-12-21", chairId: "chair-1", doctorId: "doc-1" },
			{ headers: { "x-dente-admin-secret": "leak" } },
		);
		assert.equal(schedule.isSoloPractice, true);
		assert.equal(schedule.slots.length, 1);
		assert.equal(
			calls[0]?.url,
			"/api/schedule/slots?date=2026-12-21&chairId=chair-1&doctorId=doc-1",
		);
		assert.equal(calls[0]?.method, "GET");
		assert.equal("x-dente-admin-secret" in (calls[0]?.headers ?? {}), false);

		mockFetch(400, "");
		await assert.rejects(() => fetchScheduleSlotsApi({ date: "bad" }), (e) =>
			assertCleanClinicalMessage(e, 400),
		);
		mockFetch(403, "");
		await assert.rejects(() => fetchScheduleSlotsApi(), (e) =>
			assertCleanClinicalMessage(e, 403),
		);
		mockFetch(500, "");
		await assert.rejects(() => fetchScheduleSlotsApi(), (e) =>
			assertCleanClinicalMessage(e, 500),
		);
		mockFetch(200, "{broken");
		await assert.rejects(() => fetchScheduleSlotsApi(), (e) =>
			assertCleanClinicalMessage(e, 200),
		);
		mockFetch(200, JSON.stringify({ wrong: true }));
		await assert.rejects(() => fetchScheduleSlotsApi(), (e) =>
			assertCleanClinicalMessage(e, 200),
		);
	});

	it("12. fetchBackupListApi: GET backups list, strips secret, handles SettingsApiError cleanly", async () => {
		mockFetch(
			200,
			JSON.stringify({
				backups: [
					{
						id: "org_1_2026.dentalbackup",
						filename: "org_1_2026.dentalbackup",
						filePath: "/var/backups/org_1_2026.dentalbackup",
						format: "DENTETB2",
						sizeBytes: 4096,
						createdAt: "2026-12-20T22:00:00.000Z",
						sha256: "deadbeef",
					},
				],
			}),
		);
		const backups = await fetchBackupListApi({
			headers: { "x-dente-admin-secret": "leak" },
		});
		assert.equal(backups.length, 1);
		assert.equal(backups[0]?.format, "DENTETB2");
		assert.equal(calls[0]?.url, "/api/settings/backup/list");
		assert.equal(calls[0]?.method, "GET");
		assert.equal("x-dente-admin-secret" in (calls[0]?.headers ?? {}), false);

		mockFetch(403, "");
		await assert.rejects(() => fetchBackupListApi(), (e) =>
			e instanceof SettingsApiError && assertCleanClinicalMessage(e, 403),
		);
		mockFetch(500, "");
		await assert.rejects(() => fetchBackupListApi(), (e) =>
			e instanceof SettingsApiError && assertCleanClinicalMessage(e, 500),
		);
		mockFetch(200, "{broken");
		await assert.rejects(() => fetchBackupListApi(), (e) =>
			e instanceof SettingsApiError && assertCleanClinicalMessage(e, 200),
		);
		mockFetch(200, JSON.stringify({ backups: "not-array" }));
		await assert.rejects(() => fetchBackupListApi(), (e) =>
			e instanceof SettingsApiError && assertCleanClinicalMessage(e, 200),
		);
	});
});

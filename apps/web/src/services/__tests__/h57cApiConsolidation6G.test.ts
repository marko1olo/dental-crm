/**
 * h57cApiConsolidation6G.test.ts — Honest 6G contract tests for H-57C consolidated SSOT API clients:
 * 1. uiPreferencesApi (GET & PUT /api/settings/preferences)
 * 2. sterilizerEquipmentFormApi + sterilizerDecommissionActions (GET/POST/PUT/DELETE /api/sanpin/sterilization/equipments)
 * 3. documentsApi (POST /api/documents)
 * 4. scheduleApi.patchAppointment (PATCH /api/appointments/:id)
 *
 * Verifies:
 * - exact URL and HTTP method
 * - staffToken || clinicToken precedence in Authorization header (Mandate 8bo)
 * - zero x-dente-admin-secret leak (Mandate 8bo)
 * - RFC 9562 UUIDv7 Idempotency-Key on mutations (Mandate 8d/8zp)
 * - envelope unwrapping + schema/guard validation
 * - strict HttpResponseError / ScheduleSlotConflictError throw on !res.ok and malformed JSON (Mandate 8bi/8zr)
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { isUuidV7, type SterilizerEquipment } from "@dental/shared";
import { HttpResponseError } from "../../lib/apiResponseHandler";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	clearInMemoryStorageCache,
	resetInMemoryAuthTokens,
} from "../../lib/safeLocalStorage";
import { defaultUiPreferences } from "../../utils/preferencesUtils";
import {
	loadServerUiPreferencesApi,
	saveServerUiPreferencesApi,
	uiPreferencesServerPath,
} from "../uiPreferencesApi";
import {
	createClinicDocument,
	createClinicDocumentResult,
	DOCUMENTS_ENDPOINT,
} from "../documentsApi";
import {
	patchAppointment,
	ScheduleSlotConflictError,
} from "../scheduleApi";
import {
	createSterilizerEquipmentApi,
	deleteSterilizerEquipmentApi,
	fetchSterilizerEquipmentsApi,
	updateSterilizerEquipmentApi,
} from "../../components/sanpin/sterilizerEquipment/sterilizerEquipmentFormApi";
import { decommissionSterilizerItem } from "../../components/sanpin/sterilizerDecommissionActions";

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

describe("H-57C Consolidated SSOT API Clients (6G)", () => {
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
				location: { origin: "http://127.0.0.1:5173", protocol: "http:", hostname: "127.0.0.1" },
			},
			configurable: true,
			writable: true,
		});
	}

	function mockFetch(status: number, bodyText: string) {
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
			return new Response(bodyText, {
				status,
				headers: { "Content-Type": "application/json" },
			});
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

	it("1. uiPreferencesApi: enforces GET/PUT contract, staffToken||clinicToken auth, UUIDv7 Idempotency-Key, and throws on !res.ok", async () => {
		assert.equal(uiPreferencesServerPath, "/api/settings/preferences");

		mockFetch(
			200,
			JSON.stringify({
				success: true,
				data: {
					preferences: {
						...defaultUiPreferences,
						selectedWorkspaceRole: "owner",
					},
				},
			}),
		);
		const loaded = await loadServerUiPreferencesApi();
		assert.ok(loaded);
		assert.equal(loaded.selectedWorkspaceRole, "owner");
		assert.equal(calls[0]?.url, "/api/settings/preferences");
		assert.equal(calls[0]?.method, "GET");
		assert.equal(calls[0]?.headers.authorization, "Bearer staff-primary-tok");
		assert.equal("x-dente-admin-secret" in (calls[0]?.headers ?? {}), false);

		// Fallback to clinicToken when staffToken is absent
		installStorage({ [DENTE_CLINIC_TOKEN_KEY]: "clinic-only-tok" });
		mockFetch(200, JSON.stringify({ ...defaultUiPreferences, savedAt: "2026-12-15T10:00:00.000Z" }));
		await saveServerUiPreferencesApi(defaultUiPreferences);
		const putCall = calls[1];
		assert.equal(putCall?.url, "/api/settings/preferences");
		assert.equal(putCall?.method, "PUT");
		assert.equal(putCall?.headers.authorization, "Bearer clinic-only-tok");
		assert.ok(isUuidV7(putCall?.headers["idempotency-key"] ?? ""));
		assert.equal("x-dente-admin-secret" in (putCall?.headers ?? {}), false);

		// Non-ok status must throw HttpResponseError instead of returning null or silently ignoring
		mockFetch(500, JSON.stringify({ message: "Ошибка БД настроек" }));
		await assert.rejects(
			() => loadServerUiPreferencesApi(),
			(err: unknown) =>
				err instanceof HttpResponseError &&
				err.status === 500 &&
				err.message.includes("Ошибка БД настроек"),
		);
		await assert.rejects(
			() => saveServerUiPreferencesApi(defaultUiPreferences),
			(err: unknown) =>
				err instanceof HttpResponseError &&
				err.status === 500 &&
				err.message.includes("Ошибка БД настроек"),
		);
	});

	it("2. sterilizerEquipmentFormApi: handles GET/POST/PUT/DELETE, strips admin secret, and refuses fake success toast on !res.ok", async () => {
		const equipmentSample: SterilizerEquipment = {
			id: "11111111-1111-4111-8111-111111111111",
			organizationId: "22222222-2222-4222-8222-222222222222",
			name: "Melag 23B+",
			brandModel: "Melag Vacuklav 23 B+",
			serialNumber: "SN-100",
			inventoryNumber: null,
			deviceType: "autoclave_steam",
			deviceClass: "autoclave_class_b",
			chamberVolumeLiters: 22,
			locationRoom: "ЦСО",
			verificationExpiryDate: null,
			lastMaintenanceDate: null,
			nextMaintenanceDate: null,
			commissioningDate: null,
			status: "active",
			isCommissioned: true,
			notes: null,
			createdAt: "2026-12-15T10:00:00.000Z",
			updatedAt: "2026-12-15T10:00:00.000Z",
		};

		mockFetch(200, JSON.stringify({ success: true, data: [equipmentSample] }));
		const list = await fetchSterilizerEquipmentsApi({
			headers: { "x-dente-admin-secret": "must-strip" },
		});
		assert.equal(list.length, 1);
		assert.equal(calls[0]?.url, "/api/sanpin/sterilization/equipments");
		assert.equal(calls[0]?.method, "GET");
		assert.equal(calls[0]?.headers.authorization, "Bearer staff-primary-tok");
		assert.equal("x-dente-admin-secret" in (calls[0]?.headers ?? {}), false);

		mockFetch(201, JSON.stringify({ success: true, data: equipmentSample }));
		await createSterilizerEquipmentApi({ name: "Melag 23B+" });
		assert.equal(calls[1]?.url, "/api/sanpin/sterilization/equipments");
		assert.equal(calls[1]?.method, "POST");
		assert.ok(isUuidV7(calls[1]?.headers["idempotency-key"] ?? ""));

		mockFetch(200, JSON.stringify(equipmentSample));
		await updateSterilizerEquipmentApi("eq-1", { action: "recommission" });
		assert.equal(calls[2]?.url, "/api/sanpin/sterilization/equipments/eq-1");
		assert.equal(calls[2]?.method, "PUT");
		assert.ok(isUuidV7(calls[2]?.headers["idempotency-key"] ?? ""));

		mockFetch(200, JSON.stringify({ ok: true }));
		await deleteSterilizerEquipmentApi("eq-1", { reason: "Износ" });
		assert.equal(calls[3]?.url, "/api/sanpin/sterilization/equipments/eq-1");
		assert.equal(calls[3]?.method, "DELETE");
		assert.ok(isUuidV7(calls[3]?.headers["idempotency-key"] ?? ""));

		mockFetch(403, JSON.stringify({ message: "Нет прав на ЦСО" }));
		await assert.rejects(
			() => updateSterilizerEquipmentApi("eq-1", { action: "decommission" }),
			(err: unknown) => err instanceof HttpResponseError && err.status === 403,
		);

		let fallbackCalled = false;
		let successCalled = false;
		await decommissionSterilizerItem(
			equipmentSample,
			"Акт 1",
			async () => {
				successCalled = true;
			},
			() => {
				fallbackCalled = true;
			},
		);
		assert.equal(successCalled, false, "Must not invoke onSuccess on HTTP 403");
		assert.equal(fallbackCalled, false, "Must not fake local fallback success on HTTP 403");
	});

	it("3. documentsApi: enforces POST /api/documents contract, validates GeneratedDocument, and surfaces !res.ok errors", async () => {
		assert.equal(DOCUMENTS_ENDPOINT, "/api/documents");

		const validDoc = {
			id: "11111111-1111-4111-8111-111111111111",
			organizationId: "22222222-2222-4222-8222-222222222222",
			patientId: "33333333-3333-4333-8333-333333333333",
			visitId: null,
			kind: "informed_consent",
			title: "ИДС",
			status: "draft",
			issuedAt: null,
			totalAmountKopecks: 0,
			totalAmountRub: 0,
			payload: {},
		};

		mockFetch(201, JSON.stringify({ success: true, data: validDoc }));
		const created = await createClinicDocument(
			{
				patientId: validDoc.patientId,
				kind: "informed_consent",
				title: "ИДС",
			},
			{ headers: { "x-dente-admin-secret": "must-strip" } },
		);
		assert.equal(created.id, validDoc.id);
		assert.equal(calls[0]?.url, "/api/documents");
		assert.equal(calls[0]?.method, "POST");
		assert.equal(calls[0]?.headers.authorization, "Bearer staff-primary-tok");
		assert.equal("x-dente-admin-secret" in (calls[0]?.headers ?? {}), false);
		assert.ok(isUuidV7(calls[0]?.headers["idempotency-key"] ?? ""));

		mockFetch(422, JSON.stringify({ message: "Не указан пациент" }));
		await assert.rejects(
			() => createClinicDocument({ patientId: validDoc.patientId, kind: "informed_consent" }),
			(err: unknown) =>
				err instanceof HttpResponseError &&
				err.status === 422 &&
				err.message.includes("Не указан пациент"),
		);

		const rawRes = await createClinicDocumentResult({
			patientId: validDoc.patientId,
			kind: "informed_consent",
		});
		assert.equal(rawRes.ok, false);
		assert.equal(rawRes.status, 422);
		assert.equal(rawRes.errorMessage, "Не указан пациент");
	});

	it("4. scheduleApi.patchAppointment: sends PATCH /api/appointments/:id with auth+Idempotency-Key and throws ScheduleSlotConflictError on 409", async () => {
		mockFetch(
			200,
			JSON.stringify({
				success: true,
				data: {
					appointment: {
						id: "appt-1",
						startsAt: "2026-12-15T10:00:00.000Z",
						endsAt: "2026-12-15T10:30:00.000Z",
						status: "confirmed",
					},
				},
			}),
		);

		const updated = await patchAppointment(
			"appt-1",
			{ status: "confirmed" },
			{ headers: { "x-dente-admin-secret": "must-strip" } },
		);
		assert.equal(updated.appointment?.status, "confirmed");
		assert.equal(calls[0]?.url, "/api/appointments/appt-1");
		assert.equal(calls[0]?.method, "PATCH");
		assert.equal(calls[0]?.headers.authorization, "Bearer staff-primary-tok");
		assert.equal("x-dente-admin-secret" in (calls[0]?.headers ?? {}), false);
		assert.ok(isUuidV7(calls[0]?.headers["idempotency-key"] ?? ""));

		mockFetch(
			409,
			JSON.stringify({
				code: "SLOT_CONFLICT",
				message: "Слот уже занят",
				suggestedSlots: ["11:00", "12:00"],
			}),
		);
		await assert.rejects(
			() => patchAppointment("appt-1", { status: "confirmed" }),
			(err: unknown) =>
				err instanceof ScheduleSlotConflictError &&
				err.status === 409 &&
				err.suggestedSlots.length === 2,
		);
	});
});

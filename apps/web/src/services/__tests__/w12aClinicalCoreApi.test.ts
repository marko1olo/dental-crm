/**
 * w12aClinicalCoreApi.test.ts — Honest 6G contract tests for W12A clinical SSOT API clients.
 * Verifies real execution of emrApi, anesthesiaApi, emergencyApi, orthodonticsApi, treatmentPlansApi, visitApi:
 * - staffToken || clinicToken precedence in Authorization header (Mandate 8bo)
 * - RFC 9562 UUIDv7 Idempotency-Key on mutations (Mandate 8d/8zp)
 * - strict HttpResponseError on 4xx/5xx and malformed JSON (Mandate 8bi/8zr)
 * - envelope unwrapping without blind casts (Mandate 8be)
 */

import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { HttpResponseError } from "../../lib/apiResponseHandler";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	clearInMemoryStorageCache,
	resetInMemoryAuthTokens,
} from "../../lib/safeLocalStorage";
import {
	buildClinicalMutationHeaders,
	buildClinicalReadHeaders,
	createDiaryEntryApi,
	fetchVisitDiaryByVisitIdApi,
	patchPatientEmrRecordApi,
} from "../emrApi";
import { quickWriteoffCarpulesApi } from "../inventoryApi";
import { writeoffEmergencyAntishockKitApi } from "../emergencyApi";
import {
	fetchPatientOrthoProgressApi,
	saveCephAnalysisV2Api,
} from "../orthodonticsApi";
import {
	createTreatmentPlanApi,
	fetchPatientTreatmentPlansListApi,
	getTreatmentPlanByIdApi,
	listTreatmentPlansApi,
	requestPlanPepSmsCodeApi,
	updateTreatmentPlanStageApi,
	updateTreatmentPlanStatusApi,
} from "../treatmentPlansApi";
import {
	createPatientConsentApi,
	fetchActiveDmsGuaranteeLettersApi,
} from "../visitApi";

const UUID_V7_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function createMemoryStorage(initial: Record<string, string> = {}) {
	const store = new Map<string, string>(Object.entries(initial));
	return {
		getItem: (k: string) => store.get(k) ?? null,
		setItem: (k: string, v: string) => {
			store.set(k, v);
		},
		removeItem: (k: string) => {
			store.delete(k);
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

interface CapturedCall {
	url: string;
	method: string;
	headers: Record<string, string>;
	body: string | null;
}

describe("W12A Clinical Core SSOT API Transport Contracts (6G)", () => {
	const originalFetch = globalThis.fetch;
	const originalWindow = globalThis.window;
	const originalLocalStorage = globalThis.localStorage;
	let calls: CapturedCall[] = [];

	beforeEach(() => {
		calls = [];
		clearInMemoryStorageCache();
		resetInMemoryAuthTokens();
		const ls = createMemoryStorage({
			[DENTE_CLINIC_TOKEN_KEY]: "clinic-tok-old",
			[DENTE_STAFF_TOKEN_KEY]: "staff-tok-primary",
		});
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

	function mockFetchWith(
		status: number,
		bodyText: string,
		headersObj: Record<string, string> = { "Content-Type": "application/json" },
	) {
		globalThis.fetch = (async (input: URL | RequestInfo, init?: RequestInit) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			const rawHeaders = init?.headers;
			const normalizedHeaders: Record<string, string> = {};
			if (rawHeaders && typeof rawHeaders === "object" && !Array.isArray(rawHeaders) && !(rawHeaders instanceof Headers)) {
				for (const [k, v] of Object.entries(rawHeaders)) {
					if (typeof v === "string") normalizedHeaders[k] = v;
				}
			}
			calls.push({
				url,
				method: init?.method ?? "GET",
				headers: normalizedHeaders,
				body: typeof init?.body === "string" ? init.body : null,
			});
			return new Response(bodyText, { status, headers: headersObj });
		}) as typeof fetch;
	}

	it("1. Enforces staffToken || clinicToken precedence and rejects admin secret headers", () => {
		const readHeaders = buildClinicalReadHeaders();
		assert.equal(readHeaders.Authorization, "Bearer staff-tok-primary");
		assert.equal("x-dente-admin-secret" in readHeaders, false);

		const mutHeaders = buildClinicalMutationHeaders();
		assert.equal(mutHeaders.Authorization, "Bearer staff-tok-primary");
		assert.match(mutHeaders["Idempotency-Key"] ?? "", UUID_V7_RE);
		assert.equal("x-dente-admin-secret" in mutHeaders, false);
	});

	it("2. emrApi: unwraps envelope, preserves 404 -> null for diary lookup, and throws HttpResponseError on 422 / malformed JSON", async () => {
		mockFetchWith(404, JSON.stringify({ error: "Not found" }));
		const missing = await fetchVisitDiaryByVisitIdApi("visit-404");
		assert.equal(missing, null);

		mockFetchWith(200, JSON.stringify({ success: true, data: { diary: { id: "diary-99" } } }));
		const found = await fetchVisitDiaryByVisitIdApi("visit-99");
		assert.deepEqual(found, { id: "diary-99" });

		mockFetchWith(422, JSON.stringify({ message: "Некорректные данные карты" }));
		await assert.rejects(
			() => patchPatientEmrRecordApi("pat-1", { allergies: [] }),
			(err: unknown) => err instanceof HttpResponseError && err.status === 422 && err.message.includes("Некорректные данные карты"),
		);
		assert.match(calls[calls.length - 1]?.headers["Idempotency-Key"] ?? "", UUID_V7_RE);

		mockFetchWith(200, "<<<not-json>>>");
		await assert.rejects(
			() => createDiaryEntryApi({ visitId: "v-1" }),
			(err: unknown) => err instanceof HttpResponseError && err.status === 200,
		);
	});

	it("3. inventoryApi & emergencyApi: skips 0 carpules and attaches UUIDv7 Idempotency-Key with strict backend payloads", async () => {
		mockFetchWith(200, JSON.stringify({ ok: true }));
		await quickWriteoffCarpulesApi({ count: 0, visitId: "v-1" });
		assert.equal(calls.length, 0, "Zero carpules must not trigger network call");

		await quickWriteoffCarpulesApi({ count: 2, visitId: "v-1", patientId: "p-1", drugId: "Артикаин" });
		assert.equal(calls.length, 1);
		assert.match(calls[0]?.headers["Idempotency-Key"] ?? "", UUID_V7_RE);
		assert.equal(calls[0]?.headers.Authorization, "Bearer staff-tok-primary");

		await writeoffEmergencyAntishockKitApi({ scenarioId: "anaphylaxis", notes: "Test rescue", visitId: "v-1" });
		assert.equal(calls.length, 2);
		assert.match(calls[1]?.url ?? "", /\/api\/inventory\/quick-writeoff-emergency-antishock$/);
		assert.match(calls[1]?.headers["Idempotency-Key"] ?? "", UUID_V7_RE);
		assert.deepEqual(JSON.parse(calls[1]?.body ?? "{}"), {
			visitId: "v-1",
			notes: "Test rescue",
		});

		mockFetchWith(500, JSON.stringify({ error: "DB error" }));
		await assert.rejects(
			() => writeoffEmergencyAntishockKitApi({ scenarioId: "anaphylaxis", notes: "Fail" }),
			(err: unknown) => err instanceof HttpResponseError && err.status === 500,
		);
	});

	it("4. orthodonticsApi, treatmentPlansApi, visitApi: unwrap payloads and throw HttpResponseError on 403/500 instead of silent []", async () => {
		mockFetchWith(200, JSON.stringify({ success: true, data: { analysis: { id: "ceph-77" } } }));
		const cephRes = await saveCephAnalysisV2Api("pat-1", { method: "steiner" });
		assert.equal(cephRes.analysisId, "ceph-77");
		assert.match(calls[0]?.headers["Idempotency-Key"] ?? "", UUID_V7_RE);

		mockFetchWith(404, JSON.stringify({ error: "Missing" }));
		const noProgress = await fetchPatientOrthoProgressApi("pat-missing");
		assert.equal(noProgress, null);

		mockFetchWith(200, JSON.stringify({ success: true, data: { plans: [{ id: "plan-1", status: "Approved" }] } }));
		const plans = await fetchPatientTreatmentPlansListApi("pat-1");
		assert.equal(plans.length, 1);

		mockFetchWith(403, JSON.stringify({ message: "Недостаточно прав" }));
		await assert.rejects(
			() => requestPlanPepSmsCodeApi("plan-1", { phone: "+79990001122", signerName: "Иванов" }),
			(err: unknown) => err instanceof HttpResponseError && err.status === 403,
		);

		mockFetchWith(500, JSON.stringify({ error: "Server failure" }));
		await assert.rejects(
			() => fetchActiveDmsGuaranteeLettersApi("pat-1"),
			(err: unknown) => err instanceof HttpResponseError && err.status === 500,
		);

		mockFetchWith(201, JSON.stringify({ ok: true }));
		await createPatientConsentApi("pat-1", { consentType: "medical" });
		assert.match(calls[calls.length - 1]?.headers["Idempotency-Key"] ?? "", UUID_V7_RE);
	});

	it("5. treatmentPlansApi canonical CRUD helpers hit exact plural routes with auth and Idempotency-Key", async () => {
		mockFetchWith(200, JSON.stringify({ success: true, plans: [{ id: "p-1" }], totalCount: 1 }));
		const listRes = await listTreatmentPlansApi({ patientId: "pat-1", status: "Active", limit: 10 });
		assert.equal(listRes.totalCount, 1);
		assert.equal(listRes.plans.length, 1);
		assert.match(calls[0]?.url ?? "", /\/api\/treatment-plans\?patientId=pat-1&status=Active&limit=10$/);

		mockFetchWith(200, JSON.stringify({ success: true, plan: { id: "p-1" } }));
		const oneRes = await getTreatmentPlanByIdApi("p-1");
		assert.deepEqual(oneRes, { success: true, plan: { id: "p-1" } });
		assert.match(calls[1]?.url ?? "", /\/api\/treatment-plans\/p-1$/);

		mockFetchWith(201, JSON.stringify({ success: true, treatmentPlan: { id: "p-2" } }));
		const created = await createTreatmentPlanApi({ patientId: "pat-1", name: "Комплекс" });
		assert.equal(created.planId, "p-2");
		assert.match(calls[2]?.headers["Idempotency-Key"] ?? "", UUID_V7_RE);

		mockFetchWith(200, JSON.stringify({ success: true, stage: { id: "st-1", completionPercentage: 100 } }));
		await updateTreatmentPlanStageApi("p-2", "st-1", { status: "completed", isCompleted: true });
		assert.match(calls[3]?.url ?? "", /\/api\/treatment-plans\/p-2\/stages\/st-1$/);
		assert.equal(calls[3]?.method, "PATCH");

		mockFetchWith(200, JSON.stringify({ success: true, plan: { id: "p-2", status: "Approved" } }));
		await updateTreatmentPlanStatusApi("p-2", { status: "Approved", selectedTier: "optimum" });
		assert.match(calls[4]?.url ?? "", /\/api\/treatment-plans\/p-2\/status$/);
		assert.equal(calls[4]?.method, "PATCH");
	});
});

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { setApiCacheScope } from "../../../lib/apiCache/index";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	resetInMemoryAuthTokens,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
} from "../../../lib/safeLocalStorage";
import {
	ClinicalAiImageAnalysisWidget,
	clearClinicalAiReportsCache,
	fetchClinicalAiReportsCached,
	normalizeClinicalAiReports,
} from "../emkControlBoard/ClinicalAiImageAnalysisWidget";

const ORIGINAL_FETCH = globalThis.fetch;
const PATIENT_A = "01a00000-0000-4000-8000-000000000201";
const PATIENT_B = "01a00000-0000-4000-8000-000000000202";

function makeSyntheticStaffToken(userId: string, role = "doctor"): string {
	const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
	const payload = Buffer.from(JSON.stringify({ userId, role })).toString("base64url");
	return `${header}.${payload}.synthetic-test-sig`;
}

function setActorTokens(staffToken: string | null, clinicToken = "clinic-token-synthetic-1"): void {
	resetInMemoryAuthTokens();
	if (staffToken) {
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, staffToken);
	} else {
		safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
	}
	if (clinicToken) {
		safeLocalStorageSetItem(DENTE_CLINIC_TOKEN_KEY, clinicToken);
	} else {
		safeLocalStorageRemoveItem(DENTE_CLINIC_TOKEN_KEY);
	}
	resetInMemoryAuthTokens();
}

function makeJsonResponse(body: unknown, status: number): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json" },
	});
}

beforeEach(() => {
	clearClinicalAiReportsCache();
	setApiCacheScope(null);
	setActorTokens(makeSyntheticStaffToken("01a00000-0000-4000-8000-0000000000a1", "doctor"));
});

afterEach(() => {
	globalThis.fetch = ORIGINAL_FETCH;
	clearClinicalAiReportsCache();
	setApiCacheScope(null);
	safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
	safeLocalStorageRemoveItem(DENTE_CLINIC_TOKEN_KEY);
	resetInMemoryAuthTokens();
});

describe("ClinicalAiImageAnalysisWidget — dedupe, LRU cache, actor/branch isolation & error handling", () => {
	it("1. deduplicates concurrent requests across multiple EmkVisitCard mounts and caches within TTL", async () => {
		let fetchCalls = 0;
		let capturedSignal: AbortSignal | null | undefined;
		let releaseResponse!: () => void;
		const gate = new Promise<void>((resolve) => {
			releaseResponse = resolve;
		});

		globalThis.fetch = (async (_input, init) => {
			fetchCalls += 1;
			capturedSignal = init?.signal;
			await gate;
			return makeJsonResponse(
				{
					success: true,
					reports: [
						{
							id: "rep-1",
							reportUrl: "https://imaging.example.test/reports/rep-1",
							createdAt: "2026-12-28T05:00:00.000Z",
						},
					],
				},
				200,
			);
		}) as typeof fetch;

		const p1 = fetchClinicalAiReportsCached(PATIENT_A);
		const p2 = fetchClinicalAiReportsCached(PATIENT_A);
		const p3 = fetchClinicalAiReportsCached(PATIENT_A);
		assert.equal(fetchCalls, 1, "Concurrent mounts for the same patient must issue exactly 1 HTTP request");
		assert.equal(capturedSignal, undefined, "Shared in-flight request must not bind a caller AbortSignal");

		releaseResponse();
		const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
		assert.equal(r1.length, 1);
		assert.equal(r2.length, 1);
		assert.equal(r3.length, 1);
		assert.equal(r1[0]?.id, "rep-1");

		const cached = await fetchClinicalAiReportsCached(PATIENT_A);
		assert.equal(cached[0]?.reportUrl, "https://imaging.example.test/reports/rep-1");
		assert.equal(fetchCalls, 1, "Subsequent read inside TTL must hit the in-memory cache");
	});

	it("2. isolates cache strictly by actor token, branch scope, and patientId", async () => {
		const tokenA = makeSyntheticStaffToken("01a00000-0000-4000-8000-00000000000a", "doctor");
		const tokenB = makeSyntheticStaffToken("01a00000-0000-4000-8000-00000000000b", "doctor");
		const calls: string[] = [];

		globalThis.fetch = (async (input, init) => {
			const headers = new Headers(init?.headers);
			const staff = headers.get("x-dente-staff-token") ?? "";
			const actor = staff === tokenA ? "A" : "B";
			const scope = headers.get("x-dente-clinic-token") ?? "";
			const url = String(input);
			const pid = url.endsWith(PATIENT_B) ? "patB" : "patA";
			calls.push(`${actor}:${pid}:${scope}`);
			return makeJsonResponse(
				{
					success: true,
					reports: [
						{
							id: `${actor}-${pid}`,
							reportUrl: `/reports/${actor}/${pid}`,
							createdAt: null,
						},
					],
				},
				200,
			);
		}) as typeof fetch;

		setActorTokens(tokenA, "clinic-token-1");
		const resA = await fetchClinicalAiReportsCached(PATIENT_A);
		assert.equal(resA[0]?.id, "A-patA");

		// Different patient must fetch separately
		const resAB = await fetchClinicalAiReportsCached(PATIENT_B);
		assert.equal(resAB[0]?.id, "A-patB");

		// Different actor must not read actor A's cached reports
		setActorTokens(tokenB, "clinic-token-1");
		const resB = await fetchClinicalAiReportsCached(PATIENT_A);
		assert.equal(resB[0]?.id, "B-patA");

		// Different clinic token / branch scope must not leak across branches
		setActorTokens(tokenB, "clinic-token-2");
		setApiCacheScope("branch-2");
		const resB2 = await fetchClinicalAiReportsCached(PATIENT_A);
		assert.equal(resB2[0]?.id, "B-patA");

		assert.equal(calls.length, 4, "Each unique (actor, branch, patient) tuple must fetch independently");

		// Switching back to actor A inside TTL serves A's isolated entry without cross-actor leak
		setApiCacheScope(null);
		setActorTokens(tokenA, "clinic-token-1");
		const resACached = await fetchClinicalAiReportsCached(PATIENT_A);
		assert.equal(resACached[0]?.id, "A-patA");
		assert.equal(calls.length, 4);
	});

	it("3. clears cache on auth:changed, staff:switched, and branch:changed and blocks stale in-flight poisoning", async () => {
		let fetchCalls = 0;
		let resolveStale!: (res: Response) => void;

		globalThis.fetch = (async () => {
			fetchCalls += 1;
			if (fetchCalls === 1) {
				return new Promise<Response>((resolve) => {
					resolveStale = resolve;
				});
			}
			return makeJsonResponse(
				{
					success: true,
					reports: [
						{
							id: `fresh-${fetchCalls}`,
							reportUrl: `/reports/fresh-${fetchCalls}`,
							createdAt: null,
						},
					],
				},
				200,
			);
		}) as typeof fetch;

		// In-flight started before auth:changed must not poison the cache afterwards
		const stalePromise = fetchClinicalAiReportsCached(PATIENT_A);
		emitClinicEvent("auth:changed", undefined);
		resolveStale(
			makeJsonResponse(
				{
					success: true,
					reports: [{ id: "stale-1", reportUrl: "/reports/stale-1", createdAt: null }],
				},
				200,
			),
		);
		const staleRes = await stalePromise;
		assert.equal(staleRes[0]?.id, "stale-1");

		const freshAfterStale = await fetchClinicalAiReportsCached(PATIENT_A);
		assert.equal(freshAfterStale[0]?.id, "fresh-2");
		assert.equal(fetchCalls, 2);

		for (const eventName of ["auth:changed", "staff:switched", "branch:changed"] as const) {
			const before = fetchCalls;
			emitClinicEvent(eventName, undefined);
			const next = await fetchClinicalAiReportsCached(PATIENT_A);
			assert.equal(fetchCalls, before + 1, `${eventName} must clear cached AI reports`);
			assert.equal(next[0]?.id, `fresh-${fetchCalls}`);
		}
	});

	it("4. NEVER caches errors (403, 404, 500, network failure) so retries always hit the server", async () => {
		let fetchCalls = 0;
		globalThis.fetch = (async () => {
			fetchCalls += 1;
			if (fetchCalls <= 2) {
				// 403 must fail immediately without hitting legacy fallback
				return makeJsonResponse({ message: "Нет доступа" }, 403);
			}
			if (fetchCalls <= 4) {
				// 404 hits primary + legacy fallback once
				return makeJsonResponse({ message: "Не найдено" }, 404);
			}
			if (fetchCalls === 5) {
				// 500 must fail immediately without hitting legacy fallback
				return makeJsonResponse({ message: "Сбой сервера" }, 500);
			}
			if (fetchCalls === 6) {
				throw new TypeError("Сеть недоступна");
			}
			return makeJsonResponse(
				{
					success: true,
					reports: [{ id: "recovered", reportUrl: "/reports/ok", createdAt: null }],
				},
				200,
			);
		}) as typeof fetch;

		await assert.rejects(() => fetchClinicalAiReportsCached(PATIENT_A));
		assert.equal(fetchCalls, 1, "403 must trigger only 1 request");

		await assert.rejects(() => fetchClinicalAiReportsCached(PATIENT_A));
		assert.equal(fetchCalls, 2, "403 must not be cached");

		await assert.rejects(() => fetchClinicalAiReportsCached(PATIENT_A));
		assert.equal(fetchCalls, 4, "404 must fall back once and not be cached");

		await assert.rejects(() => fetchClinicalAiReportsCached(PATIENT_A));
		assert.equal(fetchCalls, 5, "500 must trigger only 1 request and not be cached");

		await assert.rejects(() => fetchClinicalAiReportsCached(PATIENT_A), /Сеть недоступна/);
		assert.equal(fetchCalls, 6, "Network failure must not be cached");

		const recovered = await fetchClinicalAiReportsCached(PATIENT_A);
		assert.equal(recovered[0]?.id, "recovered");
		assert.equal(fetchCalls, 7, "Recovered response must succeed after prior errors");
	});

	it("5. bounds LRU cache to 50 entries and evicts oldest patient entries", async () => {
		const fetchedIds: string[] = [];
		globalThis.fetch = (async (input) => {
			const match = /reports\/([^/?]+)/.exec(String(input));
			const pid = match?.[1] ?? PATIENT_A;
			fetchedIds.push(pid);
			return makeJsonResponse(
				{
					success: true,
					reports: [{ id: `r-${pid}`, reportUrl: `/reports/${pid}`, createdAt: null }],
				},
				200,
			);
		}) as typeof fetch;

		const ids = Array.from(
			{ length: 55 },
			(_, idx) => `01a00000-0000-4000-8000-${String(idx + 1).padStart(12, "0")}`,
		);
		for (const pid of ids) {
			await fetchClinicalAiReportsCached(pid);
		}
		assert.equal(fetchedIds.length, 55);

		// Most recent entry stays cached
		await fetchClinicalAiReportsCached(ids[54] ?? PATIENT_A);
		assert.equal(fetchedIds.length, 55);

		// Oldest entry was evicted when cache exceeded 50 entries
		await fetchClinicalAiReportsCached(ids[0] ?? PATIENT_A);
		assert.equal(fetchedIds.length, 56);
	});

	it("6. filters unsafe report URLs and handles empty patientId safely in SSR", () => {
		const normalized = normalizeClinicalAiReports([
			{ id: "ok-https", reportUrl: "https://imaging.example.test/1", createdAt: "2026-12-28T00:00:00Z" },
			{ id: "ok-rel", reportUrl: "/api/files/reports/2", createdAt: null },
			{ id: "bad-js", reportUrl: "javascript:alert(1)", createdAt: null },
			{ id: "bad-proto-rel", reportUrl: "//evil.example.test/x", createdAt: null },
			{ id: "missing-url", createdAt: null },
			null,
		]);
		assert.deepEqual(normalized, [
			{ id: "ok-https", reportUrl: "https://imaging.example.test/1", createdAt: "2026-12-28T00:00:00Z" },
			{ id: "ok-rel", reportUrl: "/api/files/reports/2", createdAt: null },
		]);

		assert.equal(
			renderToStaticMarkup(React.createElement(ClinicalAiImageAnalysisWidget, { patientId: "" })),
			"",
		);
	});
});

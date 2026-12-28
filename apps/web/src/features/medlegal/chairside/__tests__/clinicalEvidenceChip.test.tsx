import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { setApiCacheScope } from "../../../../lib/apiCache/index";
import { emitClinicEvent } from "../../../../lib/clinicEventBus";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	resetInMemoryAuthTokens,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
} from "../../../../lib/safeLocalStorage";
import {
	fetchVisitEvidenceScore,
	fetchVisitEvidenceScoreCached,
	recordVisitRefusalOverride,
	VisitEvidenceAccessDeniedError,
	VisitNotReadyError,
} from "../../medlegalApi";
import type { ClinicalEvidenceEvaluation } from "../../medlegalSchemas";
import {
	classifyEvidenceScoreError,
	ClinicalEvidenceChip,
	shouldRenderClinicalEvidenceChip,
} from "../ClinicalEvidenceChip";

const ORIGINAL_FETCH = globalThis.fetch;
const VISIT_ID = "01a00000-0000-4000-8000-000000000137";
const PATIENT_ID = "01a00000-0000-4000-8000-000000000201";

function makeSyntheticStaffToken(userId: string, role = "doctor"): string {
	const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
	const payload = Buffer.from(JSON.stringify({ userId, role })).toString("base64url");
	return `${header}.${payload}.synthetic-test-sig`;
}

function makeEvaluation(
	overrides: Partial<ClinicalEvidenceEvaluation> = {},
): ClinicalEvidenceEvaluation {
	return {
		visitId: VISIT_ID,
		patientId: PATIENT_ID,
		profile: "general_dentistry",
		ageRegime: "adult_18_plus",
		ageYears: 34,
		isMinor: false,
		requiresRepresentativeSigner: false,
		representativeSignAvailable: false,
		isDmsVisit: false,
		refusalOverrideApplied: false,
		scorePercent: 75,
		ctaDisabled: false,
		items: [
			{
				code: "pdn_consent",
				titleRu: "Согласие на обработку персональных данных",
				weightPercent: 25,
				severity: "mandatory",
				satisfied: false,
				statutoryBasis: "base",
			},
		],
		missingRequiredCodes: ["pdn_consent"],
		missingRequiredTitlesRu: ["Согласие на обработку персональных данных"],
		evaluatedAt: "2026-12-28T05:30:00.000Z",
		...overrides,
	};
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
	emitClinicEvent("auth:changed", undefined);
	setApiCacheScope(null);
	setActorTokens(makeSyntheticStaffToken("01a00000-0000-4000-8000-000000000001", "doctor"));
});

afterEach(() => {
	globalThis.fetch = ORIGINAL_FETCH;
	emitClinicEvent("auth:changed", undefined);
	setApiCacheScope(null);
	safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
	safeLocalStorageRemoveItem(DENTE_CLINIC_TOKEN_KEY);
	resetInMemoryAuthTokens();
});

describe("ClinicalEvidenceChip & evidence-score 403/dedupe/isolation", () => {
	it("1. 403 throws VisitEvidenceAccessDeniedError, suppresses chip (null), deduplicates 2 concurrent calls & caches 403", async () => {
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
					error: "PermissionDenied",
					message: "Доступ к оценке полноты чужого приёма ограничен.",
				},
				403,
			);
		}) as typeof fetch;

		const p1 = fetchVisitEvidenceScoreCached(VISIT_ID);
		const p2 = fetchVisitEvidenceScoreCached(VISIT_ID);
		assert.equal(fetchCalls, 1, "Two concurrent mounts must share a single in-flight request");
		assert.equal(capturedSignal, undefined, "Shared in-flight request must not bind caller AbortSignal");

		releaseResponse();
		const [r1, r2] = await Promise.allSettled([p1, p2]);
		assert.equal(r1.status, "rejected");
		assert.equal(r2.status, "rejected");
		assert.ok(r1.reason instanceof VisitEvidenceAccessDeniedError);
		assert.ok(r2.reason instanceof VisitEvidenceAccessDeniedError);

		// 3rd call inside 30s TTL hits the cached 403 without hitting the network again.
		await assert.rejects(
			() => fetchVisitEvidenceScoreCached(VISIT_ID),
			VisitEvidenceAccessDeniedError,
		);
		assert.equal(fetchCalls, 1, "Cached 403 must suppress repeated fetches within TTL");

		const classified = classifyEvidenceScoreError(r1.reason);
		assert.deepEqual(classified, { kind: "access_denied" });
		assert.equal(
			shouldRenderClinicalEvidenceChip({
				visitId: VISIT_ID,
				open: false,
				error: null,
				evaluation: null,
			}),
			false,
		);

		const markup = renderToStaticMarkup(
			React.createElement(ClinicalEvidenceChip, {
				visitId: VISIT_ID,
				patientId: PATIENT_ID,
				patientName: "Тестовый пациент",
			}),
		);
		assert.equal(markup, "", "Chip must render null (0px) with no warning or 0% flash");
		assert.equal(markup.includes("Проверка карты"), false);
	});

	it("2. 404 throws VisitNotReadyError and is cached; direct fetchVisitEvidenceScore distinguishes 403 vs 404 vs 500", async () => {
		let fetchCalls = 0;
		globalThis.fetch = (async () => {
			fetchCalls += 1;
			return makeJsonResponse({ error: "VisitNotFound", message: "Визит не найден." }, 404);
		}) as typeof fetch;

		await assert.rejects(
			() => fetchVisitEvidenceScoreCached(VISIT_ID),
			VisitNotReadyError,
		);
		await assert.rejects(
			() => fetchVisitEvidenceScoreCached(VISIT_ID),
			VisitNotReadyError,
		);
		assert.equal(fetchCalls, 1);
		assert.deepEqual(classifyEvidenceScoreError(new VisitNotReadyError("missing")), {
			kind: "not_ready",
		});

		globalThis.fetch = (async () =>
			makeJsonResponse({ error: "PermissionDenied", message: "Чужой приём." }, 403)) as typeof fetch;
		await assert.rejects(
			() => fetchVisitEvidenceScore(VISIT_ID),
			VisitEvidenceAccessDeniedError,
		);

		globalThis.fetch = (async () =>
			makeJsonResponse({ error: "ServerError", message: "Сбой сервера." }, 500)) as typeof fetch;
		await assert.rejects(
			() => fetchVisitEvidenceScore(VISIT_ID),
			(err: unknown) =>
				err instanceof Error &&
				!(err instanceof VisitEvidenceAccessDeniedError) &&
				!(err instanceof VisitNotReadyError) &&
				err.message.includes("Сбой сервера"),
		);
	});

	it("3. 500 and network errors are NEVER cached and produce visible error state for Retry", async () => {
		let fetchCalls = 0;
		globalThis.fetch = (async () => {
			fetchCalls += 1;
			if (fetchCalls === 1) {
				return makeJsonResponse({ message: "Временный сбой сервера." }, 500);
			}
			if (fetchCalls === 2) {
				throw new TypeError("Сеть недоступна");
			}
			return makeJsonResponse(makeEvaluation({ scorePercent: 60 }), 200);
		}) as typeof fetch;

		let firstErr: unknown;
		try {
			await fetchVisitEvidenceScoreCached(VISIT_ID);
		} catch (err) {
			firstErr = err;
		}
		const classified500 = classifyEvidenceScoreError(firstErr);
		assert.equal(classified500.kind, "error");
		if (classified500.kind === "error") {
			assert.ok(classified500.message.includes("Временный сбой сервера"));
			assert.equal(
				shouldRenderClinicalEvidenceChip({
					visitId: VISIT_ID,
					open: false,
					error: classified500.message,
					evaluation: null,
				}),
				true,
			);
		}

		await assert.rejects(() => fetchVisitEvidenceScoreCached(VISIT_ID), /Сеть недоступна/);
		const recovered = await fetchVisitEvidenceScoreCached(VISIT_ID);
		assert.equal(recovered.scorePercent, 60);
		assert.equal(fetchCalls, 3, "500 and network errors must not be cached");
	});

	it("4. Isolates cached 403/200 strictly by actor token and clears cache on auth/staff/branch events", async () => {
		const tokenA = makeSyntheticStaffToken("01a00000-0000-4000-8000-00000000000a", "doctor");
		const tokenB = makeSyntheticStaffToken("01a00000-0000-4000-8000-00000000000b", "doctor");
		const callsByUser: string[] = [];

		globalThis.fetch = (async (_input, init) => {
			const headers = new Headers(init?.headers);
			const staff = headers.get("x-dente-staff-token") ?? "";
			if (staff === tokenA) {
				callsByUser.push("A");
				return makeJsonResponse({ error: "PermissionDenied", message: "Чужой приём." }, 403);
			}
			callsByUser.push("B");
			return makeJsonResponse(makeEvaluation({ scorePercent: 80 }), 200);
		}) as typeof fetch;

		setActorTokens(tokenA);
		await assert.rejects(
			() => fetchVisitEvidenceScoreCached(VISIT_ID),
			VisitEvidenceAccessDeniedError,
		);

		setActorTokens(tokenB);
		const evalB = await fetchVisitEvidenceScoreCached(VISIT_ID);
		assert.equal(evalB.scorePercent, 80);
		assert.deepEqual(callsByUser, ["A", "B"], "Doctor A's cached 403 must never leak to Doctor B");

		// Switching back to A without emitting event still serves A's isolated 403 (not B's 200).
		setActorTokens(tokenA);
		await assert.rejects(
			() => fetchVisitEvidenceScoreCached(VISIT_ID),
			VisitEvidenceAccessDeniedError,
		);
		assert.deepEqual(callsByUser, ["A", "B"]);

		// Emitting auth:changed / staff:switched / branch:changed wipes cached entries.
		for (const eventName of ["auth:changed", "staff:switched", "branch:changed"] as const) {
			const before = callsByUser.length;
			setActorTokens(tokenB);
			await fetchVisitEvidenceScoreCached(VISIT_ID);
			emitClinicEvent(eventName, undefined);
			await fetchVisitEvidenceScoreCached(VISIT_ID);
			assert.equal(
				callsByUser.length,
				before + 1,
				`${eventName} must clear cache so next call refetches`,
			);
		}
	});

	it("5. In-flight response started before auth:changed does not poison cache afterwards", async () => {
		let fetchCalls = 0;
		let resolveFirst!: (res: Response) => void;
		globalThis.fetch = (async () => {
			fetchCalls += 1;
			if (fetchCalls === 1) {
				return new Promise<Response>((resolve) => {
					resolveFirst = resolve;
				});
			}
			return makeJsonResponse(makeEvaluation({ scorePercent: 90 }), 200);
		}) as typeof fetch;

		const staleRequest = fetchVisitEvidenceScoreCached(VISIT_ID);
		emitClinicEvent("auth:changed", undefined);
		resolveFirst(makeJsonResponse(makeEvaluation({ scorePercent: 20 }), 200));
		const staleResult = await staleRequest;
		assert.equal(staleResult.scorePercent, 20);

		const freshResult = await fetchVisitEvidenceScoreCached(VISIT_ID);
		assert.equal(freshResult.scorePercent, 90);
		assert.equal(fetchCalls, 2);
	});

	it("6. recordVisitRefusalOverride and forceRefresh invalidate cached score", async () => {
		let fetchCalls = 0;
		globalThis.fetch = (async (input, init) => {
			const url = String(input);
			if (url.includes("/evidence-score")) {
				fetchCalls += 1;
				return makeJsonResponse(
					makeEvaluation({
						scorePercent: fetchCalls === 1 ? 50 : 85,
						refusalOverrideApplied: fetchCalls > 1,
					}),
					200,
				);
			}
			if ((init?.method ?? "GET").toUpperCase() === "POST") {
				return makeJsonResponse(
					{
						document: {
							id: "01a00000-0000-4000-8000-000000000999",
							organizationId: "01a00000-0000-4000-8000-000000000100",
							patientId: PATIENT_ID,
							visitId: VISIT_ID,
							kind: "medical_intervention_refusal",
							title: "Отказ от лечения",
							status: "draft",
							issuedAt: null,
							totalAmountRub: null,
						},
					},
					201,
				);
			}
			return makeJsonResponse({}, 200);
		}) as typeof fetch;

		const initial = await fetchVisitEvidenceScoreCached(VISIT_ID);
		assert.equal(initial.scorePercent, 50);
		assert.equal(fetchCalls, 1);

		// forceRefresh bypasses cache
		const refreshed = await fetchVisitEvidenceScoreCached(VISIT_ID, { forceRefresh: true });
		assert.equal(refreshed.scorePercent, 85);
		assert.equal(fetchCalls, 2);

		// Subsequent cached read reuses 85 without extra fetch
		const cached = await fetchVisitEvidenceScoreCached(VISIT_ID);
		assert.equal(cached.scorePercent, 85);
		assert.equal(fetchCalls, 2);

		await recordVisitRefusalOverride({
			patientId: PATIENT_ID,
			visitId: VISIT_ID,
			title: "Отказ от предложенного лечения",
			summary: "Пациент информирован о рисках.",
		});

		const afterRefusal = await fetchVisitEvidenceScoreCached(VISIT_ID);
		assert.equal(afterRefusal.scorePercent, 85);
		assert.equal(afterRefusal.refusalOverrideApplied, true);
		assert.equal(fetchCalls, 3, "recordVisitRefusalOverride must invalidate cached score");
	});

	it("7. Bounds LRU cache to <= 100 entries and hides 100% score without refusal override", async () => {
		const fetchedIds: string[] = [];
		globalThis.fetch = (async (input) => {
			const match = /visits\/([^/]+)\/evidence-score/.exec(String(input));
			const id = match?.[1] ?? VISIT_ID;
			fetchedIds.push(id);
			return makeJsonResponse(makeEvaluation({ visitId: id, scorePercent: 100 }), 200);
		}) as typeof fetch;

		const ids = Array.from(
			{ length: 105 },
			(_, idx) => `01a00000-0000-4000-8000-${String(idx + 1).padStart(12, "0")}`,
		);
		for (const id of ids) {
			await fetchVisitEvidenceScoreCached(id);
		}
		assert.equal(fetchedIds.length, 105);

		// Latest entry stays cached
		await fetchVisitEvidenceScoreCached(ids[104] ?? VISIT_ID);
		assert.equal(fetchedIds.length, 105);

		// Oldest entry was evicted when exceeding 100 entries
		await fetchVisitEvidenceScoreCached(ids[0] ?? VISIT_ID);
		assert.equal(fetchedIds.length, 106);

		assert.equal(
			shouldRenderClinicalEvidenceChip({
				visitId: VISIT_ID,
				open: false,
				error: null,
				evaluation: makeEvaluation({ scorePercent: 100, refusalOverrideApplied: false }),
			}),
			false,
		);
		assert.equal(
			shouldRenderClinicalEvidenceChip({
				visitId: VISIT_ID,
				open: false,
				error: null,
				evaluation: makeEvaluation({ scorePercent: 100, refusalOverrideApplied: true }),
			}),
			true,
		);
		assert.equal(
			shouldRenderClinicalEvidenceChip({
				visitId: VISIT_ID,
				open: true,
				error: null,
				evaluation: null,
			}),
			true,
		);
	});
});

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	loadRecentPatientsRequest,
	resolveRecentPatientsAuthHeaders,
} from "../useRecentPatients";
import { clientLogger } from "../../../../services/logging/clientLogger";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	resetInMemoryAuthTokens,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
} from "../../../../lib/safeLocalStorage";

describe("useRecentPatients auth guard and abort handling", () => {
	beforeEach(() => {
		resetInMemoryAuthTokens();
		safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
		safeLocalStorageRemoveItem(DENTE_CLINIC_TOKEN_KEY);
	});

	afterEach(() => {
		resetInMemoryAuthTokens();
		safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
		safeLocalStorageRemoveItem(DENTE_CLINIC_TOKEN_KEY);
	});

	it("returns null headers and performs 0 fetch calls when unauthenticated", async () => {
		assert.equal(resolveRecentPatientsAuthHeaders(undefined), null);
		assert.equal(
			resolveRecentPatientsAuthHeaders({ denteClinicalReadHeaders: () => ({}) }),
			null,
		);

		let fetchCalls = 0;
		const result = await loadRecentPatientsRequest({
			headers: resolveRecentPatientsAuthHeaders(undefined),
			fetchImpl: (async () => {
				fetchCalls += 1;
				return new Response(JSON.stringify([]), { status: 200 });
			}) as typeof fetch,
		});

		assert.equal(result.status, "skipped_unauth");
		assert.deepEqual(result.patients, []);
		assert.equal(fetchCalls, 0);
	});

	it("sends Authorization header when token appears and maps valid items", async () => {
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "staff-token-recent-1");
		const headers = resolveRecentPatientsAuthHeaders(undefined);
		assert.ok(headers);
		assert.equal(headers.Authorization, "Bearer staff-token-recent-1");

		let receivedAuth: string | undefined;
		const result = await loadRecentPatientsRequest({
			headers,
			fetchImpl: (async (_input: RequestInfo | URL, init?: RequestInit) => {
				if (init?.headers && !Array.isArray(init.headers) && !(init.headers instanceof Headers)) {
					receivedAuth = init.headers.Authorization;
				}
				return new Response(
					JSON.stringify({
						data: [
							{
								id: "rec-1",
								organizationId: "org-1",
								userId: "user-1",
								patientId: "pat-1",
								patientName: "Смирнова Анна",
								phone: "+79991112233",
								lastViewedAt: "2026-12-20T10:00:00.000Z",
							},
							{ broken: true },
						],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}) as typeof fetch,
		});

		assert.equal(receivedAuth, "Bearer staff-token-recent-1");
		assert.equal(result.status, "ok");
		assert.equal(result.patients.length, 1);
		assert.equal(result.patients[0]?.patientId, "pat-1");
	});

	it("does not log warning on AbortError when signal is aborted", async (t) => {
		const warnMock = t.mock.method(clientLogger, "warn", () => ({}) as ReturnType<typeof clientLogger.warn>);
		const controller = new AbortController();

		const result = await loadRecentPatientsRequest({
			headers: { Authorization: "Bearer staff-token-abort" },
			signal: controller.signal,
			fetchImpl: (async () => {
				controller.abort();
				const err = new Error("Aborted");
				err.name = "AbortError";
				throw err;
			}) as typeof fetch,
		});

		assert.equal(result.status, "aborted");
		assert.equal(warnMock.mock.callCount(), 0);
	});

	it("returns error and logs warning on HTTP 500 response", async (t) => {
		const warnMock = t.mock.method(clientLogger, "warn", () => ({}) as ReturnType<typeof clientLogger.warn>);

		const result = await loadRecentPatientsRequest({
			headers: { Authorization: "Bearer staff-token-500" },
			fetchImpl: (async () =>
				new Response(JSON.stringify({ error: "InternalServerError" }), {
					status: 500,
					headers: { "Content-Type": "application/json" },
				})) as typeof fetch,
		});

		assert.equal(result.status, "error");
		assert.equal(result.httpStatus, 500);
		assert.equal(warnMock.mock.callCount(), 1);
	});
});

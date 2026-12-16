import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildPathWithParams, DenteApiClient, DenteApiError } from "../httpClient.js";
describe("buildPathWithParams — honest path parameter contract (S56-05)", () => {
	it("substitutes provided path parameters with URL encoding", () => {
		assert.equal(
			buildPathWithParams("/api/patients/{patientId}/visits/{visitId}", {
				patientId: "p 1",
				visitId: "v/2",
			}),
			"/api/patients/p%201/visits/v%2F2",
		);
	});

	it("throws ContractValidationError instead of sending a literal ':key' when a required parameter is missing", () => {
		assert.throws(
			() => buildPathWithParams("/api/patients/{patientId}", { id: "oops-typo" }),
			(err: unknown) => {
				assert.ok(err instanceof DenteApiError);
				assert.equal((err as DenteApiError).code, "ContractValidationError");
				assert.match((err as DenteApiError).message, /patientId/);
				return true;
			},
		);
	});

	it("throws when params are omitted entirely for a templated path", () => {
		assert.throws(() => buildPathWithParams("/api/patients/{patientId}"), DenteApiError);
	});

	it("passes paths without parameters through unchanged", () => {
		assert.equal(buildPathWithParams("/api/expenses"), "/api/expenses");
		assert.equal(buildPathWithParams("/api/expenses", undefined), "/api/expenses");
	});
});

describe("extractErrorDetails via DenteApiClient — structured error envelope (S56-06)", () => {
	it("preserves canonical code/retryable/recoveryAction from a structuredApiError envelope", async () => {
		const envelope = {
			ok: false,
			error: {
				code: "KKT_SHIFT_CLOSED",
				message: "Смена ККТ закрыта",
				retryable: true,
				recoveryAction: "reopen_kkt_shift",
				params: { shiftId: "42" },
			},
		};
		const failStub = (async (): Promise<Response> =>
			new Response(JSON.stringify(envelope), {
				status: 409,
				headers: { "Content-Type": "application/json" },
			})) as unknown as typeof fetch;

		const clientWithStub = new DenteApiClient({ baseUrl: "http://test.local", fetchFn: failStub });
		let caught: unknown = null;
		try {
			await clientWithStub.request({ method: "POST", path: "/api/cashbox/x" });
		} catch (err: unknown) {
			caught = err;
		}
		assert.ok(caught instanceof DenteApiError);
		const apiErr = caught as DenteApiError;
		assert.equal(apiErr.status, 409);
		assert.equal(apiErr.code, "KKT_SHIFT_CLOSED");
		assert.equal(apiErr.message, "Смена ККТ закрыта");
		const details = apiErr.details as { error?: { retryable?: boolean; recoveryAction?: string } };
		assert.equal(details.error?.retryable, true);
		assert.equal(details.error?.recoveryAction, "reopen_kkt_shift");
	});

	it("still degrades to HttpStatus-code fallback for non-canonical error payloads", async () => {
		const failStub = (async (): Promise<Response> =>
			new Response(JSON.stringify({ error: "ValidationError", message: "Плохой запрос" }), {
				status: 400,
				headers: { "Content-Type": "application/json" },
			})) as unknown as typeof fetch;
		const client = new DenteApiClient({ baseUrl: "http://test.local", fetchFn: failStub });
		let caught: unknown = null;
		try {
			await client.request({ method: "GET", path: "/api/x" });
		} catch (err: unknown) {
			caught = err;
		}
		assert.ok(caught instanceof DenteApiError);
		assert.equal((caught as DenteApiError).code, "ValidationError");
	});
});

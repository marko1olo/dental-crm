import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { fetchClinicalAiImagingReportsApi } from "../services/visitApi";
import { fetchPatientTreatmentPlansRawApi } from "../services/patientsApi";
import { fetchDoctorMyEarnings } from "../services/doctorWorkbenchApi";
import { HttpResponseError } from "../lib/apiResponseHandler";
import { OrthodonticsStudioModal } from "../components/orthodontics/OrthodonticsStudioModal";

const ORIGINAL_FETCH = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = ORIGINAL_FETCH;
});

function makeJsonResponse(body: unknown, status: number): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json" },
	});
}

describe("API legacy fallback & retry storm guards", () => {
	it("fetchClinicalAiImagingReportsApi does NOT hit legacy diagnocat endpoint on 401/403/429/500", async () => {
		for (const status of [401, 403, 429, 500]) {
			const urls: string[] = [];
			globalThis.fetch = (async (input) => {
				urls.push(String(input));
				return makeJsonResponse({ error: "Denied" }, status);
			}) as typeof fetch;

			await assert.rejects(
				() => fetchClinicalAiImagingReportsApi("01a00000-0000-4000-8000-000000000101"),
				(err: unknown) => err instanceof HttpResponseError && err.status === status,
			);
			assert.equal(urls.length, 1, `status ${status} must trigger only 1 request`);
			assert.equal(urls[0]?.includes("/api/clinical-ai/reports/"), true);
		}
	});

	it("fetchClinicalAiImagingReportsApi falls back to legacy diagnocat endpoint only on 404/405/501", async () => {
		for (const status of [404, 405, 501]) {
			const urls: string[] = [];
			globalThis.fetch = (async (input) => {
				const url = String(input);
				urls.push(url);
				if (url.includes("/api/clinical-ai/reports/")) {
					return makeJsonResponse({ error: "NotFound" }, status);
				}
				return makeJsonResponse({ success: true, reports: [{ id: "legacy-1" }] }, 200);
			}) as typeof fetch;

			const reports = await fetchClinicalAiImagingReportsApi("01a00000-0000-4000-8000-000000000101");
			assert.equal(urls.length, 2, `status ${status} must fall back to legacy endpoint`);
			assert.equal(urls[1]?.includes("/api/integrations/diagnocat/reports/"), true);
			assert.deepEqual(reports, [{ id: "legacy-1" }]);
		}
	});

	it("fetchPatientTreatmentPlansRawApi does NOT hit alt route on 401/403/429/500", async () => {
		for (const status of [401, 403, 429, 500]) {
			const urls: string[] = [];
			globalThis.fetch = (async (input) => {
				urls.push(String(input));
				return makeJsonResponse({ error: "Error", message: `HTTP ${status}` }, status);
			}) as typeof fetch;

			await assert.rejects(
				() => fetchPatientTreatmentPlansRawApi("01a00000-0000-4000-8000-000000000102"),
				(err: unknown) => err instanceof HttpResponseError && err.status === status,
			);
			assert.equal(urls.length, 1, `status ${status} must trigger only 1 request`);
			assert.equal(urls[0]?.includes("/api/patients/"), true);
		}
	});

	it("fetchPatientTreatmentPlansRawApi falls back to /api/treatment-plans/patient/:id on 404/405/501 and propagates alt status", async () => {
		const urls: string[] = [];
		globalThis.fetch = (async (input) => {
			const url = String(input);
			urls.push(url);
			if (url.includes("/api/patients/")) {
				return makeJsonResponse({ error: "NotFound" }, 404);
			}
			return makeJsonResponse({ plans: [{ id: "p-1" }] }, 200);
		}) as typeof fetch;

		const data = await fetchPatientTreatmentPlansRawApi("01a00000-0000-4000-8000-000000000102");
		assert.equal(urls.length, 2);
		assert.equal(urls[1]?.includes("/api/treatment-plans/patient/"), true);
		assert.deepEqual(data, { plans: [{ id: "p-1" }] });

		globalThis.fetch = (async (input) => {
			if (String(input).includes("/api/patients/")) {
				return makeJsonResponse({ error: "NotFound" }, 404);
			}
			return makeJsonResponse({ error: "Forbidden" }, 403);
		}) as typeof fetch;

		await assert.rejects(
			() => fetchPatientTreatmentPlansRawApi("01a00000-0000-4000-8000-000000000102"),
			(err: unknown) => err instanceof HttpResponseError && err.status === 403,
		);
	});

	it("fetchDoctorMyEarnings stops immediately on 400/422/429 without retry storm", async () => {
		for (const status of [400, 422, 429]) {
			let calls = 0;
			globalThis.fetch = (async () => {
				calls += 1;
				return makeJsonResponse({ error: "ClientError", message: `HTTP ${status}` }, status);
			}) as typeof fetch;

			await assert.rejects(
				() =>
					fetchDoctorMyEarnings({
						doctorId: "01a00000-0000-4000-8000-000000000010",
						date: "2026-12-28",
						identSalaryModel: "model_a",
						cashAdvancePolicy: "deduct_full",
					}),
				(err: unknown) => err instanceof HttpResponseError && err.status === status,
			);
			assert.equal(calls, 1, `status ${status} must not retry`);
		}
	});
});

describe("OrthodonticsStudioModal header subtitle", () => {
	it("renders patientName once without duplicating responsive spans", () => {
		const html = renderToStaticMarkup(
			createElement(OrthodonticsStudioModal, {
				isOpen: true,
				onClose: () => {},
				patientName: "Тестовый Пациент",
				doctorName: "Д-р Петров",
				visitId: "V-42",
			}),
		);
		const matches = html.match(/Тестовый Пациент/g) ?? [];
		assert.equal(matches.length, 1, "patientName must appear once in header subtitle");
		assert.equal(html.includes('hidden sm:inline"> · Д-р Петров · #V-42'), true);
	});
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	buildBookingDoctorsCandidateUrls,
	fetchBookingDoctorsWithFallback,
} from "../hooks/useBookingDoctorsQuery";

const ORG_ID = "11111111-1111-4111-8111-111111111111";

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json" },
	});
}

describe("useBookingDoctorsQuery — strict 404/405/501 fallback & honest errors", () => {
	it("builds canonical + legacy candidate URLs for public/booking base", () => {
		const urls = buildBookingDoctorsCandidateUrls(ORG_ID, "/api/public/booking");
		assert.deepEqual(urls, [
			`/api/public/booking/${ORG_ID}/doctors`,
			"/api/public/booking/doctors",
			`/api/public-booking/${ORG_ID}/doctors`,
			"/api/public-booking/doctors",
		]);
	});

	for (const status of [401, 403, 429, 500] as const) {
		it(`does NOT hit secondary URLs on HTTP ${status} and surfaces error outcome`, async () => {
			const calls: string[] = [];
			const outcome = await fetchBookingDoctorsWithFallback({
				effectiveOrgId: ORG_ID,
				apiBaseUrl: "/api/public/booking",
				fetchImpl: async (url) => {
					calls.push(String(url));
					return new Response("error", { status });
				},
			});

			assert.equal(calls.length, 1, `HTTP ${status} must stop immediately after 1st URL`);
			assert.equal(outcome.kind, "error");
			if (outcome.kind === "error") {
				assert.equal(outcome.status, status);
				assert.ok(outcome.message.length > 0);
				assert.equal(outcome.message.includes(String(status)), false, "UI error must not leak raw HTTP status code");
				if (status === 429) {
					assert.ok(outcome.message.includes("Слишком много запросов"));
				}
			}
		});
	}

	it("falls back ONLY on 404/405/501 and stops immediately if a fallback URL returns 403", async () => {
		const callsOk: string[] = [];
		const okOutcome = await fetchBookingDoctorsWithFallback({
			effectiveOrgId: ORG_ID,
			apiBaseUrl: "/api/public/booking",
			fetchImpl: async (url) => {
				callsOk.push(String(url));
				if (callsOk.length === 1) return new Response("not found", { status: 404 });
				if (callsOk.length === 2) return new Response("method not allowed", { status: 405 });
				if (callsOk.length === 3) return new Response("not implemented", { status: 501 });
				return jsonResponse({
					success: true,
					data: [
						{
							id: "doc-1",
							fullName: "Др. Орлова Е.Н.",
							specialties: ["Ортопед"],
							experienceYears: 12,
							rating: 4.9,
							reviewsCount: 18,
						},
					],
				});
			},
		});

		assert.equal(callsOk.length, 4);
		assert.equal(okOutcome.kind, "ok");
		if (okOutcome.kind === "ok") {
			assert.equal(okOutcome.doctors.length, 1);
			assert.equal(okOutcome.doctors[0]?.fullName, "Др. Орлова Е.Н.");
		}

		const callsStop: string[] = [];
		const stopOutcome = await fetchBookingDoctorsWithFallback({
			effectiveOrgId: ORG_ID,
			apiBaseUrl: "/api/public/booking",
			fetchImpl: async (url) => {
				callsStop.push(String(url));
				if (callsStop.length === 1) return new Response("not found", { status: 404 });
				return new Response("forbidden", { status: 403 });
			},
		});
		assert.equal(callsStop.length, 2, "Must stop immediately on 403 from fallback URL");
		assert.equal(stopOutcome.kind, "error");
		if (stopOutcome.kind === "error") {
			assert.equal(stopOutcome.status, 403);
		}
	});

	it("returns aborted outcome quietly on pre-aborted signal or AbortError without retrying", async () => {
		const preAborted = new AbortController();
		preAborted.abort();
		let preCalls = 0;
		const preOutcome = await fetchBookingDoctorsWithFallback({
			effectiveOrgId: ORG_ID,
			apiBaseUrl: "/api/public/booking",
			signal: preAborted.signal,
			fetchImpl: async () => {
				preCalls += 1;
				return jsonResponse([]);
			},
		});
		assert.equal(preCalls, 0);
		assert.equal(preOutcome.kind, "aborted");

		let thrownCalls = 0;
		const thrownOutcome = await fetchBookingDoctorsWithFallback({
			effectiveOrgId: ORG_ID,
			apiBaseUrl: "/api/public/booking",
			fetchImpl: async () => {
				thrownCalls += 1;
				const err = new Error("Aborted");
				err.name = "AbortError";
				throw err;
			},
		});
		assert.equal(thrownCalls, 1);
		assert.equal(thrownOutcome.kind, "aborted");
	});

	it("treats malformed JSON or non-array 200 payload as error instead of silently returning []", async () => {
		const badJsonOutcome = await fetchBookingDoctorsWithFallback({
			effectiveOrgId: ORG_ID,
			apiBaseUrl: "/api/public/booking",
			fetchImpl: async () => new Response("{broken", { status: 200 }),
		});
		assert.equal(badJsonOutcome.kind, "error");

		const nonArrayOutcome = await fetchBookingDoctorsWithFallback({
			effectiveOrgId: ORG_ID,
			apiBaseUrl: "/api/public/booking",
			fetchImpl: async () => jsonResponse({ success: true, data: { oops: true } }, 200),
		});
		assert.equal(nonArrayOutcome.kind, "error");
	});
});

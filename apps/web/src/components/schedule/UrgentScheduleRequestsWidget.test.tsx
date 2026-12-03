import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { UrgentScheduleRequest } from "@dental/shared";
import {
	fetchUrgentScheduleRequests,
	removeResolvedUrgentRequest,
	resolveUrgentScheduleRequest,
	UrgentScheduleRequestsWidget,
} from "./UrgentScheduleRequestsWidget";

describe("UrgentScheduleRequestsWidget", () => {
	it("renders zero noise (null) during quiet loading state per Mandate 8ba", () => {
		const html = renderToStaticMarkup(
			React.createElement(UrgentScheduleRequestsWidget, {}),
		);
		assert.equal(
			html,
			"",
			"тихая загрузка возвращает 0px визуального шума (null)",
		);
	});

	it("loads urgent requests, renders actions cleanly, and resolves via PATCH with Idempotency-Key", async () => {
		const mockRequest: UrgentScheduleRequest = {
			id: "11111111-1111-1111-1111-111111111111",
			organizationId: "22222222-2222-2222-2222-222222222222",
			patientName: "Ковалев Андрей Михайлович",
			requestType: "Острая боль (CITO)",
			urgencyLevel: "Высокий",
			doctorName: "Д-р Айболит",
			preferredSlotTime: "15:00",
			isResolved: false,
			createdAt: "2026-08-20T12:00:00.000Z",
		};

		const originalFetch = globalThis.fetch;
		const fetchCalls: Array<{ url: string; method: string; headers: Headers }> = [];
		globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
			const url = typeof input === "string" ? input : input.toString();
			const method = init?.method ?? "GET";
			fetchCalls.push({ url, method, headers: new Headers(init?.headers) });
			if (method === "GET") {
				return new Response(JSON.stringify([mockRequest]), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			}
			return new Response(JSON.stringify({ ok: true }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		}) as typeof fetch;

		try {
			const loaded = await fetchUrgentScheduleRequests();
			assert.equal(loaded.length, 1);

			const loadedHtml = renderToStaticMarkup(
				React.createElement(UrgentScheduleRequestsWidget, {
					initialRequests: loaded,
					onBookUrgentRequest: () => {},
				}),
			);
			assert.ok(loadedHtml.includes('data-testid="urgent-schedule-requests-widget"'));
			assert.ok(loadedHtml.includes("Ковалев Андрей Михайлович"));
			assert.ok(loadedHtml.includes(`data-testid="urgent-request-book-btn-${mockRequest.id}"`));
			assert.ok(loadedHtml.includes(`data-testid="urgent-request-resolve-btn-${mockRequest.id}"`));

			const res = await resolveUrgentScheduleRequest(mockRequest.id);
			assert.equal(res.ok, true);

			const patchCall = fetchCalls.find((c) => c.method === "PATCH");
			assert.ok(patchCall, "При нажатии 'Решено' отправляется PATCH запрос");
			assert.ok(
				patchCall.url.includes(`/api/schedule/urgent-schedule-requests/${mockRequest.id}/resolve`),
			);
			assert.ok(Boolean(patchCall.headers.get("Idempotency-Key")), "PATCH содержит Idempotency-Key");

			const remaining = removeResolvedUrgentRequest(loaded, mockRequest.id);
			assert.equal(remaining.length, 0);
			const emptyHtml = renderToStaticMarkup(
				React.createElement(UrgentScheduleRequestsWidget, {
					initialRequests: remaining,
				}),
			);
			assert.equal(emptyHtml, "", "После решения последнего обращения виджет скрывается без шума");
		} finally {
			globalThis.fetch = originalFetch;
		}
	});
});

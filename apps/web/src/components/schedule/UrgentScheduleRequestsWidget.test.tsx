import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import type { UrgentScheduleRequest } from "@dental/shared";
import {
	clickNode,
	collectAllText,
	findNodeByTestId,
	setupMockDom,
} from "./__tests__/scheduleMockDomHarness";
import { UrgentScheduleRequestsWidget } from "./UrgentScheduleRequestsWidget";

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

	it("loads urgent requests, invokes onBookUrgentRequest on book click, and resolves via PATCH with Idempotency-Key", async () => {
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

		const { doc } = setupMockDom();
		const originalFetch = globalThis.fetch;
		const fetchCalls: Array<{ url: string; method: string; headers: unknown }> = [];
		globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
			const url = typeof input === "string" ? input : input.toString();
			const method = init?.method ?? "GET";
			fetchCalls.push({ url, method, headers: init?.headers });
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

		const container = doc.createElement("div");
		doc.body.appendChild(container);
		const root = createRoot(container);
		const bookedRequests: UrgentScheduleRequest[] = [];

		try {
			await act(async () => {
				root.render(
					React.createElement(UrgentScheduleRequestsWidget, {
						onBookUrgentRequest: (req) => bookedRequests.push(req),
					}),
				);
			});
			// Дождаться завершения fetch/json microtask цепочки
			await act(async () => {
				await Promise.resolve();
			});

			const widget = findNodeByTestId(container, "urgent-schedule-requests-widget");
			assert.ok(widget, "После загрузки карточка срочных запросов должна появиться");
			assert.ok(collectAllText(widget).includes("Ковалев Андрей Михайлович"));

			const bookBtn = findNodeByTestId(
				container,
				`urgent-request-book-btn-${mockRequest.id}`,
			);
			assert.ok(bookBtn, "Кнопка срочной записи должна рендериться");
			await clickNode(bookBtn);
			assert.equal(bookedRequests.length, 1);
			assert.equal(bookedRequests[0]?.id, mockRequest.id);

			const resolveBtn = findNodeByTestId(
				container,
				`urgent-request-resolve-btn-${mockRequest.id}`,
			);
			assert.ok(resolveBtn, "Кнопка 'Решено' должна рендериться");
			await clickNode(resolveBtn);
			await act(async () => {
				await Promise.resolve();
			});

			const patchCall = fetchCalls.find((c) => c.method === "PATCH");
			assert.ok(patchCall, "При нажатии 'Решено' отправляется PATCH запрос");
			assert.ok(
				patchCall.url.includes(`/api/schedule/urgent-schedule-requests/${mockRequest.id}/resolve`),
			);
			const headersObj = patchCall.headers as Record<string, string> | undefined;
			assert.ok(headersObj && Boolean(headersObj["Idempotency-Key"]), "PATCH содержит Idempotency-Key");
			assert.equal(
				findNodeByTestId(container, "urgent-schedule-requests-widget"),
				null,
				"После решения последнего обращения виджет скрывается без шума",
			);
		} finally {
			await act(async () => {
				root.unmount();
			});
			globalThis.fetch = originalFetch;
		}
	});
});

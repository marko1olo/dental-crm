/**
 * S23-05 · usePatientHistory must not swallow load errors.
 *
 * Invariants (E6 error-state, pattern: ExecutiveReceivablesPanel.tsx):
 * 1. Network failure → hook exposes a recordsError, NOT a silent empty set.
 * 2. Error state is distinct from the empty state (empty only after a successful load).
 * 3. Retry (Повторить) re-issues the request and clears the error on success.
 * 4. Successful-but-empty response still yields no error (empty state preserved).
 */

import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { fetchPatientHistoryState } from "../usePatientHistory";
import { HistoryErrorState } from "../HistoryErrorState";
import { PatientHistoryTab } from "../../PatientHistoryTab";

const realFetch = globalThis.fetch;

function okJsonResponse(payload: unknown): Response {
	return new Response(JSON.stringify(payload), {
		status: 200,
		headers: { "content-type": "application/json" },
	});
}

function makeVisitRow(id: string): Record<string, unknown> {
	return {
		id,
		patientId: "p-1",
		status: "completed",
		createdAt: "2026-12-01T10:00:00.000Z",
		diagnosis: "K02.1",
	};
}

describe("S23-05 · usePatientHistory error state", () => {
	afterEach(() => {
		globalThis.fetch = realFetch;
	});

	test("fetchPatientHistoryState exposes recordsError (not a silent empty set) when records fetch fails", async () => {
		globalThis.fetch = async (): Promise<Response> => {
			throw new TypeError("Failed to fetch");
		};
		const state = await fetchPatientHistoryState("p-1");
		assert.ok(state.recordsError, "recordsError must be set on fetch failure");
		assert.match(state.recordsError, /Не удалось загрузить/i);
		assert.equal(state.visits.length, 0, "no fake visits on failure");
	});

	test("Повторить re-issues the request via fetchPatientHistoryState and clears the error on success", async () => {
		let fail = true;
		globalThis.fetch = async (): Promise<Response> => {
			if (fail) throw new TypeError("Failed to fetch");
			return okJsonResponse({
				success: true,
				data: { visits: [makeVisitRow("v-1")], diaries: [] },
			});
		};
		const failed = await fetchPatientHistoryState("p-1");
		assert.ok(failed.recordsError, "error present before retry");
		assert.equal(failed.visits.length, 0, "no visits while failed");

		fail = false;
		const recovered = await fetchPatientHistoryState("p-1");
		assert.equal(recovered.recordsError, null, "error cleared after successful retry");
		assert.equal(recovered.visits.length, 1, "visits loaded after retry");
	});

	test("successful empty response yields no error (empty state preserved)", async () => {
		globalThis.fetch = async (): Promise<Response> =>
			okJsonResponse({ success: true, data: { visits: [], diaries: [] } });
		const state = await fetchPatientHistoryState("p-1");
		assert.equal(state.recordsError, null, "no error on successful empty load");
		assert.equal(state.visits.length, 0);
	});

	test("HistoryErrorState & PatientHistoryTab render role=alert error banner with Повторить, not empty state", () => {
		let retried = 0;
		const html = renderToStaticMarkup(
			React.createElement(HistoryErrorState, {
				message: "Не удалось загрузить историю визитов",
				onRetry: () => {
					retried += 1;
				},
			}),
		);
		assert.ok(html.includes('role="alert"'), "error banner with role=alert must be rendered");
		assert.match(html, /Не удалось загрузить историю/i);
		assert.ok(html.includes("Повторить"), "Повторить button must be rendered in the error banner");
		assert.equal(html.includes("Приёмы не найдены"), false);

		const el = React.createElement(HistoryErrorState, {
			message: "Не удалось загрузить историю визитов",
			onRetry: () => {
				retried += 1;
			},
		});
		assert.ok(React.isValidElement(el));
		assert.equal(retried, 0);

		const tabHtml = renderToStaticMarkup(React.createElement(PatientHistoryTab, { patientId: "p-1" }));
		assert.ok(tabHtml.includes('data-testid="patient-history-timeline-tab"'));
	});
});

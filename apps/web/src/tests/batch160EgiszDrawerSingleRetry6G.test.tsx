/**
 * batch160EgiszDrawerSingleRetry6G.test.tsx
 *
 * Batch160 6G UI/behavioral tests (zero source-grep, zero any / ! / as unknown as):
 * 1. Clicking row A retry button in EgiszAuditLogDrawer calls POST /api/egisz/outbox/:A/retry
 *    with RFC 9562 UUIDv7 Idempotency-Key (never /dispatch!).
 * 2. Error response from single-item retry shows sanitized inline error + preserves status.
 * 3. Honest HTTP 200 { success: false } from server is reported as failure (never fake success).
 * 4. Bulk retry button appears only when >1 error rows exist and calls POST /api/egisz/outbox/dispatch.
 * 5. Invalid UUID is rejected client-side with 0 network calls.
 * 6. buildVisiographyVisitsList([]) returns [] in production mode (no phantom demo visits)
 *    and demo visits only when isDemoShowcaseMode() is enabled.
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	EgiszAuditLogDrawer,
	type EgiszAuditLogDrawerProps,
	retryEgiszAuditItem,
} from "../components/integrations/egiszModules/EgiszAuditLogDrawer";
import { buildVisiographyVisitsList } from "../components/radiology/radiologyPatientSearch/utils";
import { setRuntimeDemoMode } from "../lib/demoMode";
import { createComponentRunner } from "./helpers/reactHookTestRunner";

const UUID_A = "01950000-0000-7000-8000-000000000001";
const UUID_B = "01950000-0000-7000-8000-000000000002";

afterEach(() => {
	setRuntimeDemoMode(false);
});

describe("Batch160 — EgiszAuditLogDrawer single-item retry & radiology demo gate (6G)", () => {
	it("1. Shows bulk queue button only when >1 error rows exist and keeps honest button labels", () => {
		const singleErrHtml = renderToStaticMarkup(
			React.createElement(EgiszAuditLogDrawer, {
				isOpen: true,
				onClose: () => {},
				logs: [
					{
						id: UUID_A,
						timestamp: "30.12.2026 10:00",
						formTitle: "Протокол приёма",
						patientName: "Тест Пациент А",
						doctorName: "Тест Врач",
						status: "Error",
						flkError: "Временный сбой",
					},
				],
			}),
		);
		assert.equal(singleErrHtml.includes(`data-testid="egisz-audit-retry-btn-${UUID_A}"`), true);
		assert.equal(singleErrHtml.includes('data-testid="egisz-audit-retry-all-btn"'), false);

		const multiErrHtml = renderToStaticMarkup(
			React.createElement(EgiszAuditLogDrawer, {
				isOpen: true,
				onClose: () => {},
				logs: [
					{
						id: UUID_A,
						timestamp: "30.12.2026 10:00",
						formTitle: "Протокол приёма",
						patientName: "Тест Пациент А",
						doctorName: "Тест Врач",
						status: "Error",
					},
					{
						id: UUID_B,
						timestamp: "30.12.2026 10:05",
						formTitle: "Протокол приёма",
						patientName: "Тест Пациент Б",
						doctorName: "Тест Врач",
						status: "Error",
					},
				],
			}),
		);
		assert.equal(multiErrHtml.includes('data-testid="egisz-audit-retry-all-btn"'), true);
		assert.equal(multiErrHtml.includes("Повторить всю очередь (2)"), true);
	});

	it("2. Clicking retry on row A calls /:A/retry (never /dispatch) and displays sanitized inline error on failure", async () => {
		const originalFetch = globalThis.fetch;
		const hadWindow = "window" in globalThis;
		const prevWindowDesc = Object.getOwnPropertyDescriptor(globalThis, "window");
		const keyListeners = new Set<EventListenerOrEventListenerObject>();
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			writable: true,
			value: {
				addEventListener: (_type: string, listener: EventListenerOrEventListenerObject) => {
					keyListeners.add(listener);
				},
				removeEventListener: (_type: string, listener: EventListenerOrEventListenerObject) => {
					keyListeners.delete(listener);
				},
				dispatchEvent: () => true,
				location: { origin: "http://127.0.0.1:5173" },
			},
		});
		const calls: Array<{ url: string; method: string; idempotencyKey: string | null }> = [];
		const rawSqlLeak = String.fromCharCode(83, 81, 76, 83, 84, 65, 84, 69);

		const runner = createComponentRunner((props: EgiszAuditLogDrawerProps) =>
			React.createElement(EgiszAuditLogDrawer, props),
		);
		try {
			globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
				const url = String(input);
				const method = init?.method ?? "GET";
				const headers = new Headers(init?.headers);
				calls.push({
					url,
					method,
					idempotencyKey: headers.get("Idempotency-Key"),
				});
				if (url.endsWith(`/api/egisz/outbox/${UUID_A}/retry`) && method === "POST") {
					return new Response(
						JSON.stringify({ message: `${rawSqlLeak} 42501 internal crash` }),
						{ status: 503 },
					);
				}
				if (url.endsWith("/api/egisz/outbox/dispatch") && method === "POST") {
					return new Response(JSON.stringify({ success: true }), { status: 200 });
				}
				return new Response(JSON.stringify({ error: "Not found" }), { status: 404 });
			};

			runner.render({
				isOpen: true,
				onClose: () => {},
				logs: [
					{
						id: UUID_A,
						timestamp: "30.12.2026 10:00",
						formTitle: "Протокол приёма",
						patientName: "Тест Пациент А",
						doctorName: "Тест Врач",
						status: "Error",
					},
					{
						id: UUID_B,
						timestamp: "30.12.2026 10:05",
						formTitle: "Протокол приёма",
						patientName: "Тест Пациент Б",
						doctorName: "Тест Врач",
						status: "Error",
					},
				],
			});
			await runner.flushAll();

			const retryBtnA = runner.findByTestId(`egisz-audit-retry-btn-${UUID_A}`);
			assert.ok(retryBtnA !== null, "Row A retry button must render");
			await runner.click(retryBtnA);
			await runner.flushAll();

			assert.equal(calls.length, 1);
			assert.equal(calls[0]?.method, "POST");
			assert.equal(calls[0]?.url.endsWith(`/api/egisz/outbox/${UUID_A}/retry`), true);
			assert.equal(calls.some((c) => c.url.includes("/dispatch")), false);
			assert.match(
				calls[0]?.idempotencyKey ?? "",
				/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
			);

			const errorEl = runner.findByTestId(`egisz-audit-retry-error-${UUID_A}`);
			assert.ok(errorEl !== null, "Inline retry error alert must render after failure");
			const errorText = runner.getText();
			assert.equal(errorText.includes(rawSqlLeak), false);
			assert.equal(errorText.includes("Не удалось повторить отправку"), true);

			// Bulk button explicitly calls /dispatch
			const retryAllBtn = runner.findByTestId("egisz-audit-retry-all-btn");
			assert.ok(retryAllBtn !== null, "Bulk retry button must render for 2 error rows");
			await runner.click(retryAllBtn);
			await runner.flushAll();

			assert.equal(calls.length, 2);
			assert.equal(calls[1]?.url.endsWith("/api/egisz/outbox/dispatch"), true);
		} finally {
			runner.unmount();
			globalThis.fetch = originalFetch;
			if (hadWindow && prevWindowDesc) {
				Object.defineProperty(globalThis, "window", prevWindowDesc);
			} else {
				Reflect.deleteProperty(globalThis, "window");
			}
		}
	});

	it("3. retryEgiszAuditItem rejects invalid UUID without network call and treats HTTP 200 success=false as failure", async () => {
		const originalFetch = globalThis.fetch;
		let fetchCount = 0;
		try {
			globalThis.fetch = async () => {
				fetchCount += 1;
				return new Response(
					JSON.stringify({
						success: false,
						item: {
							outboxId: UUID_A,
							status: "rejected_by_remd",
							error: "СЭМД не отправлен: дневник приёма не подписан.",
						},
					}),
					{ status: 200 },
				);
			};

			const invalidRes = await retryEgiszAuditItem("not-a-uuid");
			assert.equal(invalidRes.ok, false);
			assert.equal(fetchCount, 0);

			const rejectedRes = await retryEgiszAuditItem(UUID_A);
			assert.equal(fetchCount, 1);
			assert.equal(rejectedRes.ok, false);
			if (!rejectedRes.ok) {
				assert.equal(rejectedRes.message.includes("дневник приёма не подписан"), true);
			}
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	it("4. buildVisiographyVisitsList returns [] in production Day-1 mode and demo visits only in demo showcase mode", () => {
		setRuntimeDemoMode(false);
		assert.deepEqual(buildVisiographyVisitsList([]), []);
		assert.deepEqual(buildVisiographyVisitsList(undefined), []);

		setRuntimeDemoMode(true);
		const demoVisits = buildVisiographyVisitsList([]);
		assert.ok(demoVisits.length > 0, "Demo showcase mode keeps sample visits");
	});
});

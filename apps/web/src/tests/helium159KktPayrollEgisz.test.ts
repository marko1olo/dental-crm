import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { EgiszRemdRegistrationReceipt } from "@dental/shared";
import {
	KktActionToolbar,
	getKktConnectionStatusView,
} from "../components/settings/hardware/kkt/KktActionToolbar";
import { getQuickPeriodDates } from "../components/payroll/payrollCatalogData";
import {
	fetchEgiszOutboxReceipt,
	fetchEgiszOutboxStatus,
	syncEgiszOutboxStatus,
} from "../services/egiszApi";
import { EgiszJournalTab } from "../components/egisz/tabs/EgiszJournalTab";
import { JournalReceiptCard } from "../components/egisz/tabs/journal/JournalReceiptCard";
import { createFixtureRemdRecord } from "../components/egisz/__tests__/egiszTestFixtures";
import { fetchOutboxRecordsFromBackend } from "../components/egisz/packageSender/remdApiSubmissions";
import { HttpResponseError } from "../lib/apiResponseHandler";
import {
	resetInMemoryAuthTokens,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
} from "../lib/safeLocalStorage";

const VALID_OUTBOX_ID = "01948a20-0000-7000-8000-000000000001";
const VALID_ORG_ID = "01948a20-0000-7000-8000-000000000002";
const VALID_PATIENT_ID = "01948a20-0000-7000-8000-000000000003";
const VALID_VISIT_ID = "01948a20-0000-7000-8000-000000000004";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function makeSampleReceipt(
	overrides: Partial<EgiszRemdRegistrationReceipt> = {},
): EgiszRemdRegistrationReceipt {
	return {
		receiptId: "RCP-REMD-2026-0042",
		remdDocumentId: "REMD-DOC-770042",
		remdTransactionId: "TX-770042",
		docTypeNsiCode: "108",
		docTypeTitle: "Стоматологический протокол приёма",
		clinicOid: "1.2.643.5.1.13.13.12.2.77.1234",
		organizationId: VALID_ORG_ID,
		patientId: VALID_PATIENT_ID,
		patientSnils: "112-233-445 95",
		visitId: VALID_VISIT_ID,
		documentId: VALID_OUTBOX_ID,
		registeredAt: "2026-12-20T22:30:00.000Z",
		payloadHashSha256: "abcdef0123456789",
		doctorCertSerial: "01D8A9F3000200004567",
		doctorCertSubject: "Волков Алексей Сергеевич",
		moCertSerial: "01D8A9F3000200009999",
		operatorSignature: {
			operatorName: "ЕГИСЗ РЭМД Минздрава России",
			serviceEndpoint: "https://api.n3health.ru/egisz/v1/remd",
			tspTimestamp: "2026-12-20T22:30:00.000Z",
			verificationStatus: "VERIFIED_VALID",
		},
		receiptVersion: "1.0",
		issuedAt: "2026-12-20T22:30:05.000Z",
		...overrides,
	};
}

describe("Helium-159 — KKT copy, payroll clinicTimezone & EGISZ outbox receipt/sync UI", () => {
	const originalFetch = globalThis.fetch;

	afterEach(() => {
		globalThis.fetch = originalFetch;
		safeLocalStorageRemoveItem("dente_clinic_token");
		safeLocalStorageRemoveItem("dente_staff_token");
		resetInMemoryAuthTokens();
	});

	it("1. KktActionToolbar replaces Circuit Breaker jargon with clinical Russian for CLOSED/HALF_OPEN/OPEN", () => {
		assert.equal(getKktConnectionStatusView("CLOSED").label, "Подключение активно");
		assert.equal(getKktConnectionStatusView("HALF_OPEN").label, "Проверка связи");
		assert.equal(getKktConnectionStatusView("OPEN").label, "Подключение приостановлено");

		const closedHtml = renderToStaticMarkup(
			React.createElement(KktActionToolbar, {
				isChecking: false,
				isPrinting: false,
				circuitTelemetry: {
					state: "CLOSED",
					consecutiveFailures: 0,
					lastFailureTime: null,
					nextAllowedAttemptTime: null,
				},
				onCheckHealth: () => {},
				onPrintTestReceipt: () => {},
				onSaveConfig: () => {},
				onResetCircuitBreaker: () => {},
			}),
		);
		assert.ok(closedHtml.includes("Состояние связи:"));
		assert.ok(closedHtml.includes("Подключение активно"));
		assert.ok(!closedHtml.includes("kkt-btn-reset-connection"));
		assert.ok(!/Circuit Breaker/i.test(closedHtml));
		assert.ok(!/\bCLOSED\b/.test(closedHtml));

		const openHtml = renderToStaticMarkup(
			React.createElement(KktActionToolbar, {
				isChecking: false,
				isPrinting: false,
				circuitTelemetry: {
					state: "OPEN",
					consecutiveFailures: 3,
					lastFailureTime: Date.now(),
					nextAllowedAttemptTime: Date.now() + 30_000,
				},
				onCheckHealth: () => {},
				onPrintTestReceipt: () => {},
				onSaveConfig: () => {},
				onResetCircuitBreaker: () => {},
			}),
		);
		assert.ok(openHtml.includes("Подключение приостановлено"));
		assert.ok(openHtml.includes("kkt-btn-reset-connection"));
		assert.ok(openHtml.includes("Сбросить подключение"));
		assert.ok(!/Circuit Breaker/i.test(openHtml));
		assert.ok(!/\bOPEN\b/.test(openHtml));

		const halfOpenHtml = renderToStaticMarkup(
			React.createElement(KktActionToolbar, {
				isChecking: false,
				isPrinting: false,
				circuitTelemetry: {
					state: "HALF_OPEN",
					consecutiveFailures: 1,
					lastFailureTime: Date.now(),
					nextAllowedAttemptTime: null,
				},
				onCheckHealth: () => {},
				onPrintTestReceipt: () => {},
				onSaveConfig: () => {},
				onResetCircuitBreaker: () => {},
			}),
		);
		assert.ok(halfOpenHtml.includes("Проверка связи"));
		assert.ok(!halfOpenHtml.includes("kkt-btn-reset-connection"));
		assert.ok(!/\bHALF_OPEN\b/.test(halfOpenHtml));
	});

	it("2. getQuickPeriodDates uses clinicTimezone across midnight, year boundary and leap February", () => {
		// 2026-12-20T22:30:00Z = 2026-12-21 02:30 (Mon) in Europe/Samara (+4), 2026-12-20 17:30 (Sun) in America/New_York (-5)
		const midnightBoundary = new Date("2026-12-20T22:30:00.000Z");

		assert.deepEqual(getQuickPeriodDates("today", "Europe/Samara", midnightBoundary), {
			startIso: "2026-12-21",
			endIso: "2026-12-21",
			labelRu: "Сегодня",
		});
		assert.deepEqual(getQuickPeriodDates("today", "America/New_York", midnightBoundary), {
			startIso: "2026-12-20",
			endIso: "2026-12-20",
			labelRu: "Сегодня",
		});
		assert.deepEqual(getQuickPeriodDates("yesterday", "Europe/Samara", midnightBoundary), {
			startIso: "2026-12-20",
			endIso: "2026-12-20",
			labelRu: "Вчера",
		});
		assert.deepEqual(getQuickPeriodDates("current_week", "Europe/Samara", midnightBoundary), {
			startIso: "2026-12-21",
			endIso: "2026-12-27",
			labelRu: "Текущая неделя",
		});
		assert.deepEqual(getQuickPeriodDates("current_week", "America/New_York", midnightBoundary), {
			startIso: "2026-12-14",
			endIso: "2026-12-20",
			labelRu: "Текущая неделя",
		});

		// 2026-12-31T21:30:00Z = 2027-01-01 07:30 in Asia/Vladivostok (+10), 2026-12-31 16:30 in America/New_York (-5)
		const yearBoundary = new Date("2026-12-31T21:30:00.000Z");
		assert.deepEqual(getQuickPeriodDates("current_month", "Asia/Vladivostok", yearBoundary), {
			startIso: "2027-01-01",
			endIso: "2027-01-31",
			labelRu: "Текущий месяц",
		});
		assert.deepEqual(getQuickPeriodDates("previous_month", "Asia/Vladivostok", yearBoundary), {
			startIso: "2026-12-01",
			endIso: "2026-12-31",
			labelRu: "Прошлый месяц",
		});
		assert.deepEqual(getQuickPeriodDates("current_month", "America/New_York", yearBoundary), {
			startIso: "2026-12-01",
			endIso: "2026-12-31",
			labelRu: "Текущий месяц",
		});
		assert.deepEqual(getQuickPeriodDates("previous_month", "America/New_York", yearBoundary), {
			startIso: "2026-11-01",
			endIso: "2026-11-30",
			labelRu: "Прошлый месяц",
		});

		// Leap-year February 2028
		assert.deepEqual(
			getQuickPeriodDates("previous_month", "Europe/Moscow", new Date("2028-03-01T12:00:00.000Z")),
			{
				startIso: "2028-02-01",
				endIso: "2028-02-29",
				labelRu: "Прошлый месяц",
			},
		);

		// Invalid timezone safely falls back to Europe/Moscow
		assert.equal(
			getQuickPeriodDates("today", "Invalid/Zone", new Date("2026-12-20T22:30:00.000Z")).startIso,
			"2026-12-21",
		);
		// Backward compatibility (no optional args)
		const compat = getQuickPeriodDates("today");
		assert.equal(compat.startIso, compat.endIso);
		assert.match(compat.startIso, /^\d{4}-\d{2}-\d{2}$/);
	});

	it("3. fetchEgiszOutboxReceipt validates UUID, unwraps envelope, handles 404 and sanitizes 500 leaks", async () => {
		safeLocalStorageSetItem("dente_staff_token", "staff-tok-egisz");
		let fetchCalls = 0;

		globalThis.fetch = async (input, init) => {
			fetchCalls++;
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			assert.ok(url.endsWith(`/api/egisz/outbox/${VALID_OUTBOX_ID}/receipt`));
			const headers = new Headers(init?.headers);
			assert.equal(headers.get("Authorization"), "Bearer staff-tok-egisz");
			return new Response(
				JSON.stringify({ data: { ok: true, receipt: makeSampleReceipt() } }),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		};

		// Non-UUID is rejected client-side without hitting fetch
		await assert.rejects(
			() => fetchEgiszOutboxReceipt("not-a-uuid"),
			(err: unknown) => err instanceof HttpResponseError && err.status === 400,
		);
		assert.equal(fetchCalls, 0);

		const receipt = await fetchEgiszOutboxReceipt(VALID_OUTBOX_ID);
		assert.equal(fetchCalls, 1);
		assert.equal(receipt.receiptId, "RCP-REMD-2026-0042");
		assert.equal(receipt.remdDocumentId, "REMD-DOC-770042");

		// 404 returns calm Russian message
		globalThis.fetch = async () =>
			new Response(JSON.stringify({ error: "ReceiptNotFound" }), {
				status: 404,
				headers: { "Content-Type": "application/json" },
			});
		await assert.rejects(
			() => fetchEgiszOutboxReceipt(VALID_OUTBOX_ID),
			(err: unknown) =>
				err instanceof HttpResponseError &&
				err.status === 404 &&
				err.message.includes("Квитанция ещё не сформирована"),
		);

		// 500 with raw SQL/connection leak is sanitized
		globalThis.fetch = async () =>
			new Response(
				JSON.stringify({ message: "SQLSTATE 23505 ECONNREFUSED internal stack" }),
				{ status: 500, headers: { "Content-Type": "application/json" } },
			);
		await assert.rejects(
			() => fetchEgiszOutboxReceipt(VALID_OUTBOX_ID),
			(err: unknown) =>
				err instanceof HttpResponseError &&
				err.status === 500 &&
				!err.message.includes("SQLSTATE") &&
				!err.message.includes("ECONNREFUSED") &&
				!err.message.includes("500"),
		);

		// Malformed payload rejected by Zod schema
		globalThis.fetch = async () =>
			new Response(JSON.stringify({ ok: true, receipt: { receiptId: "broken" } }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		await assert.rejects(
			() => fetchEgiszOutboxReceipt(VALID_OUTBOX_ID),
			(err: unknown) => err instanceof HttpResponseError,
		);
	});

	it("4. syncEgiszOutboxStatus sends UUID Idempotency-Key and validates updatedCount via Zod", async () => {
		safeLocalStorageSetItem("dente_staff_token", "staff-tok-sync");
		let capturedMethod = "";
		let capturedUrl = "";
		let capturedIdemKey = "";
		let capturedAuth = "";

		globalThis.fetch = async (input, init) => {
			capturedUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			capturedMethod = init?.method ?? "";
			const headers = new Headers(init?.headers);
			capturedIdemKey = headers.get("Idempotency-Key") ?? "";
			capturedAuth = headers.get("Authorization") ?? "";
			return new Response(JSON.stringify({ success: true, updatedCount: 3 }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		};

		const synced = await syncEgiszOutboxStatus();
		assert.equal(capturedMethod, "POST");
		assert.ok(capturedUrl.endsWith("/api/egisz/outbox/sync-status"));
		assert.equal(capturedAuth, "Bearer staff-tok-sync");
		assert.match(capturedIdemKey, UUID_RE);
		assert.equal(synced.updatedCount, 3);

		// Negative count fails Zod validation
		globalThis.fetch = async () =>
			new Response(JSON.stringify({ success: true, updatedCount: -1 }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		await assert.rejects(
			() => syncEgiszOutboxStatus(),
			(err: unknown) => err instanceof HttpResponseError,
		);

		// Custom idempotency key is preserved
		const customKey = "01948a20-0000-7000-8000-00000000abcd";
		globalThis.fetch = async (_input, init) => {
			const headers = new Headers(init?.headers);
			assert.equal(headers.get("Idempotency-Key"), customKey);
			return new Response(JSON.stringify({ success: true, updatedCount: 0 }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		};
		const zeroRes = await syncEgiszOutboxStatus({ idempotencyKey: customKey });
		assert.equal(zeroRes.updatedCount, 0);
	});

	it("5. fetchEgiszOutboxStatus parses queue summary and rejects broken payloads", async () => {
		globalThis.fetch = async (input) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			assert.ok(url.endsWith("/api/egisz/outbox/status"));
			return new Response(
				JSON.stringify({
					success: true,
					status: {
						organizationId: VALID_ORG_ID,
						queuedCount: 1,
						readyCount: 2,
						sendingCount: 3,
						registeredCount: 10,
						failedCount: 1,
						rejectedCount: 0,
						nextAttemptAt: null,
						checkedAt: "2026-12-20T22:30:00.000Z",
					},
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		};

		const status = await fetchEgiszOutboxStatus();
		assert.equal(status.readyCount, 2);
		assert.equal(status.sendingCount, 3);
		assert.equal(status.registeredCount, 10);

		globalThis.fetch = async () =>
			new Response(JSON.stringify({ success: true, status: { organizationId: VALID_ORG_ID } }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		await assert.rejects(
			() => fetchEgiszOutboxStatus(),
			(err: unknown) => err instanceof HttpResponseError,
		);
	});

	it("6. EgiszJournalTab and JournalReceiptCard render sync button, receipt action, timezone date and quiet zero state", () => {
		const registeredRec = createFixtureRemdRecord({ id: VALID_OUTBOX_ID, status: "registered" });
		const draftRec = createFixtureRemdRecord({ id: "01948a20-0000-7000-8000-000000000099", status: "draft" });

		const html = renderToStaticMarkup(
			React.createElement(EgiszJournalTab, {
				records: [registeredRec, draftRec],
				journalFilter: "all",
				onJournalFilterChange: () => {},
				selectedJournalId: VALID_OUTBOX_ID,
				onSelectJournalId: () => {},
				onBatchZipExport: () => {},
				onSingleZipExport: () => {},
				onSwitchToSignatureTab: () => {},
				onSyncStatuses: () => {},
				onViewReceipt: () => {},
				onCloseReceipt: () => {},
				queueStatus: {
					organizationId: VALID_ORG_ID,
					queuedCount: 0,
					readyCount: 2,
					sendingCount: 1,
					registeredCount: 4,
					failedCount: 0,
					rejectedCount: 0,
					nextAttemptAt: null,
					checkedAt: "2026-12-20T22:30:00.000Z",
				},
				activeReceipt: makeSampleReceipt(),
			}),
		);

		assert.ok(html.includes('data-testid="journal-sync-status-btn"'));
		assert.ok(html.includes("Проверить статусы"));
		assert.ok(html.includes("Статусы"));
		assert.ok(html.includes("dente-ui-btn--icon-only"));
		assert.ok(html.includes('data-testid="journal-queue-summary-line"'));
		assert.ok(html.includes("Готово: 2"));
		assert.ok(html.includes("В отправке: 1"));
		assert.ok(html.includes(`data-testid="journal-receipt-btn-${VALID_OUTBOX_ID}"`));
		assert.ok(!html.includes('data-testid="journal-receipt-btn-01948a20-0000-7000-8000-000000000099"'));
		assert.ok(html.includes('data-testid="journal-receipt-card"'));
		assert.ok(html.includes("RCP-REMD-2026-0042"));
		assert.ok(html.includes("Подтверждена"));
		assert.equal(/<button[^>]*\sdisabled(?==|[\s>])/i.test(html), false);

		// Quiet zero-count state hides summary line
		const quietHtml = renderToStaticMarkup(
			React.createElement(EgiszJournalTab, {
				records: [],
				journalFilter: "all",
				onJournalFilterChange: () => {},
				selectedJournalId: "",
				onSelectJournalId: () => {},
				onBatchZipExport: () => {},
				onSingleZipExport: () => {},
				onSwitchToSignatureTab: () => {},
				onSyncStatuses: () => {},
				queueStatus: {
					organizationId: VALID_ORG_ID,
					queuedCount: 0,
					readyCount: 0,
					sendingCount: 0,
					registeredCount: 0,
					failedCount: 0,
					rejectedCount: 0,
					nextAttemptAt: null,
					checkedAt: "2026-12-20T22:30:00.000Z",
				},
			}),
		);
		assert.ok(!quietHtml.includes('data-testid="journal-queue-summary-line"'));

		// Receipt card honors clinicTimezone and renders pending + error retry states
		const vladivostokHtml = renderToStaticMarkup(
			React.createElement(JournalReceiptCard, {
				receipt: makeSampleReceipt({
					operatorSignature: {
						operatorName: "ЕГИСЗ РЭМД Минздрава России",
						serviceEndpoint: "https://api.n3health.ru/egisz/v1/remd",
						tspTimestamp: "2026-12-20T22:30:00.000Z",
						verificationStatus: "pending_gateway",
					},
				}),
				clinicTimezone: "Asia/Vladivostok",
				onClose: () => {},
			}),
		);
		assert.ok(vladivostokHtml.includes("21.12.2026"));
		assert.ok(vladivostokHtml.includes("Ожидает подтверждения"));

		const errorHtml = renderToStaticMarkup(
			React.createElement(JournalReceiptCard, {
				receipt: null,
				error: "Квитанция ещё не сформирована — документ пока не зарегистрирован в Минздраве.",
				onRetry: () => {},
				onClose: () => {},
			}),
		);
		assert.ok(errorHtml.includes('data-testid="journal-receipt-retry-btn"'));
		assert.ok(errorHtml.includes("Повторить"));

		const emptyCardHtml = renderToStaticMarkup(
			React.createElement(JournalReceiptCard, { receipt: null, onClose: () => {} }),
		);
		assert.equal(emptyCardHtml, "");
	});

	it("7. fetchOutboxRecordsFromBackend propagates errors instead of silently returning []", async () => {
		globalThis.fetch = async () =>
			new Response(JSON.stringify({ message: "Сервер временно недоступен" }), {
				status: 500,
				headers: { "Content-Type": "application/json" },
			});
		await assert.rejects(
			() =>
				fetchOutboxRecordsFromBackend({
					clinicName: "Клиника Тест",
					clinicOid: "1.2.643.5.1.13.13.12.2.77.1234",
					clinicOgrn: "1027700132195",
					clinicInn: "7707083893",
					clinicAddress: "Москва",
					clinicPhone: "+74951234567",
				}),
			(err: unknown) => err instanceof HttpResponseError && err.status === 500,
		);
	});
});

/**
 * routeWave3bFinanceLeasesTelephony6G.test.tsx
 *
 * 6G Behavioral SUT Tests for Route Wave 3B (13 wired routes):
 * - Block A: Accounting Periods (GET/close/reopen + RBAC 8n), Bank Statements 1C (upload/list/detail + integer kopecks),
 *            Fiscal Tax Profiles 2025-2026 (GET/POST + 422 INVALID_TAX_PROFILE_WINDOW).
 * - Block B: Schedule Slot Leases (acquire/heartbeat/release, solo_doctor skip, 409 SLOT_LEASED non-blocking CTA, cleanup).
 * - Block C: RF VPBX Telephony (click-to-call routing, probe + Error/Retry, SIP status & failover).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { formatKopecksToRub, generateUuidV7 } from "@dental/shared";
import { HttpResponseError } from "../lib/apiResponseHandler.js";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	clearInMemoryStorageCache,
	resetInMemoryAuthTokens,
} from "../lib/safeLocalStorage.js";
import {
	closeAccountingPeriodApi,
	fetchAccountingPeriodsApi,
	fetchBankStatementDetailApi,
	fetchBankStatementsApi,
	reopenAccountingPeriodApi,
	uploadBankStatementApi,
} from "../services/financeAccountingApi.js";
import {
	fetchFiscalTaxProfilesApi,
	saveFiscalTaxProfileApi,
} from "../components/cashbox/v3F1F2CashboxApi.js";
import {
	ScheduleSlotLeasedError,
	acquireScheduleSlotLeaseApi,
	heartbeatScheduleSlotLeaseApi,
	releaseScheduleSlotLeaseApi,
} from "../services/scheduleApi.js";
import {
	dispatchRfVpbxClickToCallApi,
	fetchTelephonySipStatusApi,
	probeRfVpbxProviderApi,
	setTelephonySipFailoverApi,
} from "../services/communicationsApi.js";
import {
	ACCOUNTING_MONTH_OPTIONS,
	AccountingPeriodsModal,
	formatPeriodMonthLabel,
	stepAccountingPeriodMonth,
} from "../components/finance/toolbar/AccountingPeriodsModal.js";
import { TaxSystemSelector } from "../components/settings/clinic/taxationModules/TaxSystemSelector.js";
import { QuickDurationPresetsRow } from "../components/schedule/quickBookingService/QuickDurationPresetsRow.js";
import { QuickPresetChipsBar } from "../components/schedule/quickBookingService/QuickPresetChipsBar.js";
import { BookingHeader } from "../components/booking/BookingHeader.js";
import { BankStatementsModalContent } from "../components/finance/toolbar/BankStatementsModalContent.js";
import { FinanceToolbarMenuItems } from "../components/finance/toolbar/FinanceToolbarMenuItems.js";
import { FiscalTaxProfilesSection } from "../components/settings/clinic/taxationModules/FiscalTaxProfilesSection.js";
import { TaxationAndFiscalizationCard } from "../components/settings/clinic/TaxationAndFiscalizationCard.js";
import {
	SLOT_LEASED_BY_OTHER_NOTICE,
	startScheduleSlotLeaseSession,
} from "../components/schedule/useScheduleSlotLease.js";
import { QuickBookingDrawerFooter } from "../components/schedule/QuickBookingDrawer.js";
import { buildQuickBookingPayload } from "../components/schedule/quickBookingSubmitPayload.js";
import { initiateOutboundCall } from "../components/telephony/initiateOutboundCall.js";
import {
	TelephonyAndDadataPanel,
	formatGatewayModeLabel,
} from "../features/settings-onboarding/sections/integrations/TelephonyAndDadataPanel.js";
import { IntegrationsOverviewGrid } from "../features/settings-onboarding/sections/integrations/IntegrationsOverviewGrid.js";
import { resolveSettingsRouteFromHash } from "../utils/routeUtils.js";
import { useTelephonyStore } from "../store/telephonyStore.js";

const UUID_V7_RE =
	/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const FORBIDDEN_UI_JARGON = ["ФФД 1.2", "54-ФЗ", "1 клик", "в 1 клик"];

function installStorageAndAuth(initialEntries: ReadonlyArray<readonly [string, string]> = []) {
	const prevStorage = globalThis.localStorage;
	clearInMemoryStorageCache();
	resetInMemoryAuthTokens();
	const store = new Map<string, string>([
		[DENTE_STAFF_TOKEN_KEY, "staff-jwt-wave3b"],
		[DENTE_CLINIC_TOKEN_KEY, "clinic-jwt-wave3b"],
		...initialEntries,
	]);
	Object.defineProperty(globalThis, "localStorage", {
		configurable: true,
		value: {
			getItem: (key: string) => store.get(key) ?? null,
			setItem: (key: string, val: string) => {
				store.set(key, val);
			},
			removeItem: (key: string) => {
				store.delete(key);
			},
		},
	});
	return {
		store,
		restore: () => {
			clearInMemoryStorageCache();
			resetInMemoryAuthTokens();
			Object.defineProperty(globalThis, "localStorage", {
				configurable: true,
				value: prevStorage,
			});
		},
	};
}

function mockGlobalFetch(
	handler: (url: string, init: RequestInit | undefined) => Promise<Response>,
): () => void {
	const prevFetch = globalThis.fetch;
	globalThis.fetch = (input: string | URL | Request, init?: RequestInit) => {
		const url =
			typeof input === "string"
				? input
				: input instanceof URL
					? input.toString()
					: input.url;
		return handler(url, init);
	};
	return () => {
		globalThis.fetch = prevFetch;
	};
}

function readHeader(headers: HeadersInit | undefined, name: string): string | null {
	if (!headers) return null;
	if (headers instanceof Headers) return headers.get(name);
	if (Array.isArray(headers)) {
		const found = headers.find(([k]) => k.toLowerCase() === name.toLowerCase());
		return found ? found[1] : null;
	}
	for (const [k, v] of Object.entries(headers)) {
		if (k.toLowerCase() === name.toLowerCase()) return String(v);
	}
	return null;
}

describe("Route Wave 3B — Block A: Accounting Periods, Bank Statements 1C & Fiscal Tax Profiles", () => {
	it("1. Accounting periods API sends UUIDv7 Idempotency-Key, validates YYYY-MM, and surfaces 403 without swallowing", async () => {
		const auth = installStorageAndAuth();
		const captured: Array<{ url: string; method: string; idempotencyKey: string | null }> = [];
		const orgId = generateUuidV7();
		const periodId = generateUuidV7();

		const restoreFetch = mockGlobalFetch(async (url, init) => {
			const method = init?.method ?? "GET";
			captured.push({
				url,
				method,
				idempotencyKey: readHeader(init?.headers, "Idempotency-Key"),
			});
			if (url === "/api/finance/accounting-periods" && method === "GET") {
				return new Response(
					JSON.stringify({
						success: true,
						data: [
							{
								id: periodId,
								organizationId: orgId,
								periodMonth: "2026-08",
								startDate: "2026-08-01",
								endDate: "2026-08-31",
								status: "closed",
								notes: "Сверка закрыта",
							},
						],
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			if (url === "/api/finance/accounting-periods/close" && method === "POST") {
				return new Response(
					JSON.stringify({
						success: true,
						data: {
							id: periodId,
							organizationId: orgId,
							periodMonth: "2026-09",
							startDate: "2026-09-01",
							endDate: "2026-09-30",
							status: "closed",
							notes: "Сверка",
						},
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			if (url === "/api/finance/accounting-periods/reopen" && method === "POST") {
				return new Response(
					JSON.stringify({
						error: "PermissionDenied",
						message: "Переоткрытие отчётного периода доступно только руководителю или администратору.",
					}),
					{ status: 403, headers: { "content-type": "application/json" } },
				);
			}
			throw new Error(`Unexpected URL: ${method} ${url}`);
		});

		try {
			const list = await fetchAccountingPeriodsApi();
			assert.equal(list.length, 1);
			assert.equal(list[0]?.periodMonth, "2026-08");
			assert.equal(list[0]?.status, "closed");

			const closed = await closeAccountingPeriodApi({ periodMonth: "2026-09", notes: "Сверка" });
			assert.equal(closed.status, "closed");
			assert.match(captured[1]?.idempotencyKey ?? "", UUID_V7_RE);

			await assert.rejects(
				() => closeAccountingPeriodApi({ periodMonth: "2026-13" }),
				(err: unknown) => err instanceof HttpResponseError && err.status === 400,
			);

			await assert.rejects(
				() => reopenAccountingPeriodApi({ periodMonth: "2026-09" }),
				(err: unknown) => err instanceof HttpResponseError && err.status === 403,
			);
			assert.match(captured[2]?.idempotencyKey ?? "", UUID_V7_RE);
		} finally {
			restoreFetch();
			auth.restore();
		}
	});

	it("2. RBAC (8n): FinanceToolbarMenuItems shows 'Отчётные периоды' to owner/accountant and hides it (0px) from non-solo doctor & registrar", () => {
		const baseProps = {
			isFinanceOptionsOpen: true,
			onToggleFinanceOptions: () => {},
			onCloseFinanceOptions: () => {},
			onOpenPnl: () => {},
			onGoToDocuments: () => {},
			onOpenCashbox: () => {},
			isCashShiftOpen: false,
			onToggleCashShift: () => {},
			onOpenAccountingPeriods: () => {},
			onTriggerBankStatementUpload: () => {},
		};

		const ownerHtml = renderToStaticMarkup(
			React.createElement(FinanceToolbarMenuItems, { ...baseProps, userRole: "owner" }),
		);
		const accountantHtml = renderToStaticMarkup(
			React.createElement(FinanceToolbarMenuItems, { ...baseProps, userRole: "accountant" }),
		);
		const doctorHtml = renderToStaticMarkup(
			React.createElement(FinanceToolbarMenuItems, { ...baseProps, userRole: "doctor" }),
		);
		const registrarHtml = renderToStaticMarkup(
			React.createElement(FinanceToolbarMenuItems, { ...baseProps, userRole: "registrar" }),
		);

		assert.equal(ownerHtml.includes('data-testid="menuitem-accounting-periods"'), true);
		assert.equal(accountantHtml.includes('data-testid="menuitem-accounting-periods"'), true);
		assert.equal(doctorHtml.includes('data-testid="menuitem-accounting-periods"'), false);
		assert.equal(registrarHtml.includes('data-testid="menuitem-accounting-periods"'), false);
		assert.equal(doctorHtml.includes("Отчётные периоды"), false);
		assert.equal(registrarHtml.includes("Отчётные периоды"), false);

		const modalHtml = renderToStaticMarkup(
			React.createElement(AccountingPeriodsModal, {
				open: true,
				onClose: () => {},
			}),
		);
		assert.equal(modalHtml.includes("Отчётные периоды"), true);
		for (const banned of FORBIDDEN_UI_JARGON) {
			assert.equal(modalHtml.includes(banned), false, `Forbidden UI term found: ${banned}`);
		}
	});

	it("3. Bank statements 1C API lists headers, fetches detail transactions in integer kopecks, and formats via SSOT money.ts", async () => {
		const auth = installStorageAndAuth();
		const stmtId = generateUuidV7();
		const txId = generateUuidV7();
		const restoreFetch = mockGlobalFetch(async (url, init) => {
			if (url === "/api/finance/bank-statements/upload" && init?.method === "POST") {
				assert.match(readHeader(init.headers, "Idempotency-Key") ?? "", UUID_V7_RE);
				return new Response(
					JSON.stringify({
						success: true,
						statementId: stmtId,
						count: 2,
						totalReceivedKopecks: 150050,
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			if (url === "/api/finance/bank-statements" && (init?.method ?? "GET") === "GET") {
				return new Response(
					JSON.stringify({
						success: true,
						statements: [
							{
								id: stmtId,
								sourceFilename: "vyipiska_aug.txt",
								bankAccountNumber: "40702810000000012345",
								periodStart: "2026-08-01",
								periodEnd: "2026-08-31",
								openingBalanceKopecks: 500000,
								closingBalanceKopecks: 650050,
								totalIncomingKopecks: 250050,
								totalOutgoingKopecks: 100000,
								transactionCount: 2,
								matchedCount: 1,
								unmatchedCount: 1,
								createdAt: "2026-08-31T10:00:00.000Z",
							},
						],
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			if (url === `/api/finance/bank-statements/${stmtId}`) {
				return new Response(
					JSON.stringify({
						success: true,
						statement: {
							id: stmtId,
							sourceFilename: "vyipiska_aug.txt",
							bankAccountNumber: "40702810000000012345",
							periodStart: "2026-08-01",
							periodEnd: "2026-08-31",
							openingBalanceKopecks: 500000,
							closingBalanceKopecks: 650050,
							totalIncomingKopecks: 250050,
							totalOutgoingKopecks: 100000,
							transactionCount: 2,
							matchedCount: 1,
							unmatchedCount: 1,
							createdAt: "2026-08-31T10:00:00.000Z",
						},
						transactions: [
							{
								id: txId,
								statementId: stmtId,
								documentNumber: "145",
								documentDate: "2026-08-15",
								direction: "expense",
								amountKopecks: 100050,
								payerName: "ООО Клиника",
								receiverName: "ООО ДентСнаб",
								paymentPurpose: "Оплата пломбировочных материалов",
								matchStatus: "matched",
							},
						],
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			if (url.startsWith("/api/finance/bank-statements/missing-id")) {
				return new Response(
					JSON.stringify({ error: "StatementNotFound", message: "Банковская выписка не найдена." }),
					{ status: 404, headers: { "content-type": "application/json" } },
				);
			}
			throw new Error(`Unexpected URL: ${url}`);
		});

		try {
			const uploaded = await uploadBankStatementApi({ content: "1CClientBankExchange", filename: "vyipiska_aug.txt" });
			assert.equal(uploaded.totalReceivedKopecks, 150050);
			assert.equal(formatKopecksToRub(uploaded.totalReceivedKopecks), "1\u00A0500,50\u00A0₽");

			const list = await fetchBankStatementsApi();
			assert.equal(list.length, 1);
			assert.equal(list[0]?.matchedCount, 1);
			assert.equal(list[0]?.unmatchedCount, 1);

			const detail = await fetchBankStatementDetailApi(stmtId);
			assert.equal(detail.transactions.length, 1);
			assert.equal(detail.transactions[0]?.amountKopecks, 100050);
			assert.equal(formatKopecksToRub(detail.transactions[0]?.amountKopecks), "1\u00A0000,50\u00A0₽");

			await assert.rejects(
				() => fetchBankStatementDetailApi("missing-id"),
				(err: unknown) => err instanceof HttpResponseError && err.status === 404,
			);

			const html = renderToStaticMarkup(
				React.createElement(BankStatementsModalContent, { open: true }),
			);
			assert.equal(html.includes("Загруженные выписки"), true);
		} finally {
			restoreFetch();
			auth.restore();
		}
	});

	it("4. Fiscal tax profiles API handles Drizzle timestamps and surfaces 422 INVALID_TAX_PROFILE_WINDOW cleanly", async () => {
		const auth = installStorageAndAuth();
		const profileId = generateUuidV7();
		const orgId = generateUuidV7();

		const restoreFetch = mockGlobalFetch(async (url, init) => {
			if (url === "/api/fiscal/tax-profiles" && (init?.method ?? "GET") === "GET") {
				return new Response(
					JSON.stringify({
						ok: true,
						profiles: [
							{
								id: profileId,
								organizationId: orgId,
								clinicId: null,
								taxSystem: "usn_income",
								usnVatRegime: "usn_5",
								medicalVatExempt: true,
								retailDefaultVatRate: "vat_5",
								roundingPolicy: "half_up",
								effectiveFrom: "2026-01-01",
								effectiveTo: null,
								createdAt: "2026-01-01T00:00:00.000Z",
								updatedAt: "2026-01-01T00:00:00.000Z",
							},
						],
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			if (url === "/api/fiscal/tax-profiles" && init?.method === "POST") {
				assert.match(readHeader(init.headers, "Idempotency-Key") ?? "", UUID_V7_RE);
				const body = JSON.parse(String(init.body)) as { effectiveFrom: string; effectiveTo?: string | null };
				if (body.effectiveTo && body.effectiveTo < body.effectiveFrom) {
					return new Response(
						JSON.stringify({
							ok: false,
							error: "INVALID_TAX_PROFILE_WINDOW",
							message: "Дата окончания периода НДС не может быть раньше даты начала.",
						}),
						{ status: 422, headers: { "content-type": "application/json" } },
					);
				}
				return new Response(
					JSON.stringify({
						ok: true,
						profile: {
							id: profileId,
							organizationId: orgId,
							clinicId: null,
							taxSystem: "usn_income",
							usnVatRegime: "usn_7",
							medicalVatExempt: true,
							retailDefaultVatRate: "vat_7",
							roundingPolicy: "half_up",
							effectiveFrom: body.effectiveFrom,
							effectiveTo: body.effectiveTo ?? null,
						},
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			throw new Error(`Unexpected URL: ${url}`);
		});

		try {
			const profiles = await fetchFiscalTaxProfilesApi();
			assert.equal(profiles.length, 1);
			assert.equal(profiles[0]?.usnVatRegime, "usn_5");

			const saved = await saveFiscalTaxProfileApi({
				taxSystem: "usn_income",
				usnVatRegime: "usn_7",
				medicalVatExempt: true,
				retailDefaultVatRate: "vat_7",
				effectiveFrom: "2026-01-01",
				effectiveTo: null,
			});
			assert.equal(saved.usnVatRegime, "usn_7");

			await assert.rejects(
				() =>
					saveFiscalTaxProfileApi({
						taxSystem: "usn_income",
						usnVatRegime: "usn_7",
						medicalVatExempt: true,
						retailDefaultVatRate: "vat_7",
						effectiveFrom: "2026-06-01",
						effectiveTo: "2026-01-01",
					}),
				(err: unknown) =>
					err instanceof HttpResponseError &&
					err.status === 422 &&
					err.code === "INVALID_TAX_PROFILE_WINDOW",
			);

			const sectionHtml = renderToStaticMarkup(React.createElement(FiscalTaxProfilesSection));
			assert.equal(sectionHtml.includes('data-testid="fiscal-tax-profiles-section"'), true);
			assert.equal(sectionHtml.includes("Профиль НДС для чеков (медуслуги и розница)"), true);
			assert.equal(sectionHtml.includes('data-testid="btn-save-tax-profile"'), true);
			for (const banned of FORBIDDEN_UI_JARGON) {
				assert.equal(sectionHtml.includes(banned), false, `Forbidden UI term found: ${banned}`);
			}

			const cardHtml = renderToStaticMarkup(React.createElement(TaxationAndFiscalizationCard));
			assert.equal(cardHtml.includes('data-testid="fiscal-tax-profiles-section"'), true);
		} finally {
			restoreFetch();
			auth.restore();
		}
	});
});

describe("Route Wave 3B — Block B: Schedule Slot Leases (Solo skip, Heartbeat, Cleanup, 409 non-blocking CTA)", () => {
	it("5. solo_doctor mode skips slot lease requests completely (0 fetch calls, 0px noise)", async () => {
		const auth = installStorageAndAuth();
		let fetchCount = 0;
		const restoreFetch = mockGlobalFetch(async () => {
			fetchCount += 1;
			return new Response("{}", { status: 200 });
		});

		try {
			let cleared = false;
			const session = startScheduleSlotLeaseSession(
				{
					isOpen: true,
					isSoloClinic: true,
					startsAtLocal: "2026-08-20T10:00",
					durationMinutes: 30,
					chairId: generateUuidV7(),
					doctorUserId: generateUuidV7(),
					patientId: null,
					fromLocal: (local) => `${local}:00.000Z`,
					holderSessionId: generateUuidV7(),
				},
				{
					onAcquired: () => {
						assert.fail("Solo mode must not acquire lease");
					},
					onLeasedByOther: () => {
						assert.fail("Solo mode must not show leased notice");
					},
					onCleared: () => {
						cleared = true;
					},
				},
			);
			await session.ready;
			session.cleanup();
			assert.equal(fetchCount, 0);
			assert.equal(cleared, true);
		} finally {
			restoreFetch();
			auth.restore();
		}
	});

	it("6. Team mode acquires lease, sends heartbeat, includes leaseToken in booking payload, and releases on cleanup", async () => {
		const auth = installStorageAndAuth();
		const events: string[] = [];
		const issuedLeaseToken = generateUuidV7();
		const chairId = generateUuidV7();
		const doctorId = generateUuidV7();

		const restoreFetch = mockGlobalFetch(async (url, init) => {
			events.push(`${init?.method ?? "GET"} ${url}`);
			if (url === "/api/schedule/leases/acquire") {
				return new Response(
					JSON.stringify({
						success: true,
						leaseToken: issuedLeaseToken,
						expiresAt: "2026-08-20T10:01:30.000Z",
						remainingSeconds: 90,
					}),
					{ status: 201, headers: { "content-type": "application/json" } },
				);
			}
			if (url === "/api/schedule/leases/heartbeat") {
				return new Response(
					JSON.stringify({
						success: true,
						expiresAt: "2026-08-20T10:02:30.000Z",
						remainingSeconds: 60,
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			if (url === "/api/schedule/leases/release") {
				return new Response(JSON.stringify({ success: true, released: true }), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			}
			throw new Error(`Unexpected URL: ${url}`);
		});

		try {
			let acquiredToken: string | null = null;
			const session = startScheduleSlotLeaseSession(
				{
					isOpen: true,
					isSoloClinic: false,
					startsAtLocal: "2026-08-20T10:00",
					durationMinutes: 30,
					chairId,
					doctorUserId: doctorId,
					patientId: null,
					fromLocal: (local) => `${local}:00.000Z`,
					heartbeatIntervalMs: 30,
					holderSessionId: generateUuidV7(),
				},
				{
					onAcquired: (token) => {
						acquiredToken = token;
					},
					onLeasedByOther: () => {
						assert.fail("Must not trigger leasedByOther on 201");
					},
					onCleared: () => {},
				},
			);

			await session.ready;
			try {
				assert.equal(acquiredToken, issuedLeaseToken);

				// Verify booking payload propagates leaseToken
				const payload = buildQuickBookingPayload({
					params: {
						doctorUserId: doctorId,
						dutyDoctorId: null,
						doctors: [],
						chairId,
						chairs: [],
						assistantUserId: null,
						isSoloClinic: false,
						reason: "Осмотр",
						comment: "",
						status: "planned",
						initialSlot: null,
						leaseToken: acquiredToken,
					},
					activePatientId: null,
					startsAtIso: "2026-08-20T10:00:00.000Z",
					endsAtIso: "2026-08-20T10:30:00.000Z",
					isEmergency: false,
				});
				assert.equal(payload.leaseToken, issuedLeaseToken);

				// Wait for at least 1 heartbeat tick, then cleanup and verify release + no further ticks
				await new Promise((resolve) => setTimeout(resolve, 65));
			} finally {
				session.cleanup();
			}
			await new Promise((resolve) => setTimeout(resolve, 50));

			assert.equal(events[0], "POST /api/schedule/leases/acquire");
			assert.equal(events.includes("POST /api/schedule/leases/heartbeat"), true);
			assert.equal(events.includes("POST /api/schedule/leases/release"), true);

			const countAfterCleanup = events.length;
			await new Promise((resolve) => setTimeout(resolve, 60));
			assert.equal(events.length, countAfterCleanup, "Heartbeat timer must stop after cleanup");
		} finally {
			restoreFetch();
			auth.restore();
		}
	});

	it("7. 409 SLOT_LEASED raises ScheduleSlotLeasedError, sets calm notice, and never disables Primary CTA (8e)", async () => {
		const auth = installStorageAndAuth();
		const restoreFetch = mockGlobalFetch(async (url) => {
			if (url === "/api/schedule/leases/acquire") {
				return new Response(
					JSON.stringify({
						error: "SLOT_LEASED",
						message: "Слот временно удерживается другим пользователем",
						expiresAt: "2026-08-20T10:01:30.000Z",
						remainingSeconds: 74,
					}),
					{ status: 409, headers: { "content-type": "application/json" } },
				);
			}
			throw new Error(`Unexpected URL: ${url}`);
		});

		try {
			await assert.rejects(
				() =>
					acquireScheduleSlotLeaseApi({
						chairId: generateUuidV7(),
						startsAt: "2026-08-20T10:00:00.000Z",
						endsAt: "2026-08-20T10:30:00.000Z",
						holderSessionId: generateUuidV7(),
					}),
				(err: unknown) =>
					err instanceof ScheduleSlotLeasedError &&
					err.status === 409 &&
					err.remainingSeconds === 74,
			);

			let capturedNotice: string | null = null;
			const session = startScheduleSlotLeaseSession(
				{
					isOpen: true,
					isSoloClinic: false,
					startsAtLocal: "2026-08-20T10:00",
					durationMinutes: 30,
					chairId: generateUuidV7(),
					doctorUserId: "",
					patientId: null,
					fromLocal: (local) => `${local}:00.000Z`,
					holderSessionId: generateUuidV7(),
				},
				{
					onAcquired: () => {
						assert.fail("Must not acquire on 409 SLOT_LEASED");
					},
					onLeasedByOther: (notice) => {
						capturedNotice = notice;
					},
					onCleared: () => {},
				},
			);
			await session.ready;
			assert.equal(capturedNotice, SLOT_LEASED_BY_OTHER_NOTICE);
			session.cleanup();

			// Mandate 8e: Primary CTA must NOT be disabled
			const footerHtml = renderToStaticMarkup(
				React.createElement(QuickBookingDrawerFooter, {
					isSubmitting: false,
					hasCollision: false,
					isDirty: false,
					onSubmit: () => {},
					onRequestClose: () => {},
					onDiscardDraft: () => {},
					onCopyConfirmation: () => {},
				}),
			);
			assert.equal(footerHtml.includes('data-testid="quick-drawer-save-btn"'), true);
			const saveBtnTag = footerHtml.match(/<button[^>]*data-testid="quick-drawer-save-btn"[^>]*>/)?.[0] ?? "";
			assert.ok(saveBtnTag.length > 0, "Primary CTA button tag must exist");
			assert.equal(/\sdisabled(?:=|[\s>])/.test(saveBtnTag), false, "Primary CTA must never be disabled");
		} finally {
			restoreFetch();
			auth.restore();
		}
	});

	it("8. Heartbeat and release APIs propagate server errors instead of swallowing", async () => {
		const auth = installStorageAndAuth();
		const restoreFetch = mockGlobalFetch(async (url) => {
			if (url === "/api/schedule/leases/heartbeat") {
				return new Response(
					JSON.stringify({ error: "LEASE_EXPIRED", message: "Срок действия резервирования слота истек" }),
					{ status: 409, headers: { "content-type": "application/json" } },
				);
			}
			if (url === "/api/schedule/leases/release") {
				return new Response(
					JSON.stringify({ error: "PermissionDenied", message: "Нельзя освободить чужое бронирование слота" }),
					{ status: 403, headers: { "content-type": "application/json" } },
				);
			}
			throw new Error(`Unexpected URL: ${url}`);
		});

		try {
			await assert.rejects(
				() => heartbeatScheduleSlotLeaseApi({ leaseToken: "tok-expired" }),
				(err: unknown) => err instanceof HttpResponseError && err.status === 409,
			);
			await assert.rejects(
				() => releaseScheduleSlotLeaseApi({ leaseToken: "tok-foreign" }),
				(err: unknown) => err instanceof HttpResponseError && err.status === 403,
			);
		} finally {
			restoreFetch();
			auth.restore();
		}
	});

	it("8b. Heartbeat stops immediately on fatal HTTP 401/404/409/410 or unparseable URL, and cancel before acquire releases late token without starting timer", async () => {
		const auth = installStorageAndAuth();
		try {
			// A. Fatal HTTP statuses (401, 404, 409, 410) clear lease and stop polling after the first failure
			for (const fatalStatus of [401, 404, 409, 410] as const) {
				let heartbeatHits = 0;
				let clearedCalls = 0;
				const restoreFetch = mockGlobalFetch(async (url) => {
					if (url === "/api/schedule/leases/acquire") {
						return new Response(
							JSON.stringify({
								success: true,
								leaseToken: generateUuidV7(),
								expiresAt: "2026-08-20T10:01:30.000Z",
								remainingSeconds: 90,
							}),
							{ status: 201, headers: { "content-type": "application/json" } },
						);
					}
					if (url === "/api/schedule/leases/heartbeat") {
						heartbeatHits += 1;
						return new Response(JSON.stringify({ error: "FATAL", message: `HTTP ${fatalStatus}` }), {
							status: fatalStatus,
							headers: { "content-type": "application/json" },
						});
					}
					return new Response(JSON.stringify({ success: true, released: true }), {
						status: 200,
						headers: { "content-type": "application/json" },
					});
				});
				const session = startScheduleSlotLeaseSession(
					{
						isOpen: true,
						isSoloClinic: false,
						startsAtLocal: "2026-08-20T10:00",
						durationMinutes: 30,
						chairId: generateUuidV7(),
						doctorUserId: generateUuidV7(),
						patientId: null,
						fromLocal: (local) => `${local}:00.000Z`,
						heartbeatIntervalMs: 20,
						holderSessionId: generateUuidV7(),
					},
					{
						onAcquired: () => {},
						onLeasedByOther: () => {},
						onCleared: () => {
							clearedCalls += 1;
						},
					},
				);
				try {
					await session.ready;
					await new Promise((r) => setTimeout(r, 95));
					assert.equal(heartbeatHits, 1, `HTTP ${fatalStatus} must stop heartbeat after 1 failure`);
					assert.ok(clearedCalls >= 1, `HTTP ${fatalStatus} must clear held lease state`);
				} finally {
					session.cleanup();
					restoreFetch();
				}
			}

			// B. Unparseable relative URL TypeError stops heartbeat on first failure (no infinite spam)
			let urlErrorHits = 0;
			const restoreUrlFail = mockGlobalFetch(async (url) => {
				if (url === "/api/schedule/leases/acquire") {
					return new Response(
						JSON.stringify({
							success: true,
							leaseToken: generateUuidV7(),
							expiresAt: "2026-08-20T10:01:30.000Z",
							remainingSeconds: 90,
						}),
						{ status: 201, headers: { "content-type": "application/json" } },
					);
				}
				if (url === "/api/schedule/leases/heartbeat") {
					urlErrorHits += 1;
					throw new TypeError("Failed to parse URL from /api/schedule/leases/heartbeat");
				}
				return new Response(JSON.stringify({ success: true, released: true }), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			});
			const urlSession = startScheduleSlotLeaseSession(
				{
					isOpen: true,
					isSoloClinic: false,
					startsAtLocal: "2026-08-20T10:00",
					durationMinutes: 30,
					chairId: generateUuidV7(),
					doctorUserId: generateUuidV7(),
					patientId: null,
					fromLocal: (local) => `${local}:00.000Z`,
					heartbeatIntervalMs: 20,
					holderSessionId: generateUuidV7(),
				},
				{ onAcquired: () => {}, onLeasedByOther: () => {}, onCleared: () => {} },
			);
			try {
				await urlSession.ready;
				await new Promise((r) => setTimeout(r, 95));
				assert.equal(urlErrorHits, 1, "Unparseable relative URL must stop heartbeat immediately");
			} finally {
				urlSession.cleanup();
				restoreUrlFail();
			}

			// C. Cleanup before acquire resolves releases late token and never starts heartbeat
			let resolveAcquire!: (res: Response) => void;
			const lateEvents: string[] = [];
			const restoreLate = mockGlobalFetch(async (url) => {
				lateEvents.push(url);
				if (url === "/api/schedule/leases/acquire") {
					return await new Promise<Response>((resolve) => {
						resolveAcquire = resolve;
					});
				}
				return new Response(JSON.stringify({ success: true, released: true }), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			});
			const lateSession = startScheduleSlotLeaseSession(
				{
					isOpen: true,
					isSoloClinic: false,
					startsAtLocal: "2026-08-20T10:00",
					durationMinutes: 30,
					chairId: generateUuidV7(),
					doctorUserId: generateUuidV7(),
					patientId: null,
					fromLocal: (local) => `${local}:00.000Z`,
					heartbeatIntervalMs: 20,
					holderSessionId: generateUuidV7(),
				},
				{
					onAcquired: () => assert.fail("Cancelled session must not call onAcquired"),
					onLeasedByOther: () => {},
					onCleared: () => {},
				},
			);
			try {
				lateSession.cleanup();
				resolveAcquire(
					new Response(
						JSON.stringify({
							success: true,
							leaseToken: generateUuidV7(),
							expiresAt: "2026-08-20T10:01:30.000Z",
							remainingSeconds: 90,
						}),
						{ status: 201, headers: { "content-type": "application/json" } },
					),
				);
				await lateSession.ready;
				await new Promise((r) => setTimeout(r, 60));
				assert.equal(lateEvents.includes("/api/schedule/leases/release"), true);
				assert.equal(lateEvents.includes("/api/schedule/leases/heartbeat"), false);
			} finally {
				lateSession.cleanup();
				restoreLate();
			}
		} finally {
			auth.restore();
		}
	});
});

describe("Route Wave 3B — Block C: RF VPBX Click-to-Call, Probe & SIP Failover", () => {
	it("9. initiateOutboundCall routes to RF VPBX click-to-call when RF provider is passed or configured in clinic settings, and falls back to outbound-call otherwise", async () => {
		const auth = installStorageAndAuth();
		const calls: Array<{ url: string; idempotencyKey: string | null }> = [];

		const restoreFetch = mockGlobalFetch(async (url, init) => {
			calls.push({ url, idempotencyKey: readHeader(init?.headers, "Idempotency-Key") });
			if (url === "/api/telephony/providers/megafon/click-to-call") {
				return new Response(
					JSON.stringify({ ok: true, dispatched: true, providerCode: "megafon", providerCallId: "mf-101" }),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			if (url === "/api/telephony/providers/beeline/click-to-call") {
				return new Response(
					JSON.stringify({ ok: false, error: "VPBX_CONFIG_ERROR", message: "Ключ Билайн ОАТС не настроен" }),
					{ status: 501, headers: { "content-type": "application/json" } },
				);
			}
			if (url === "/api/telephony/calls/end") {
				return new Response(JSON.stringify({ success: true }), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			}
			if (url === "/api/telephony/outbound-call") {
				return new Response(JSON.stringify({ success: true, status: "dialing" }), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			}
			throw new Error(`Unexpected URL: ${url}`);
		});

		try {
			const okMegafon = await initiateOutboundCall({
				phone: "+7 (999) 111-22-33",
				patientName: "Смирнова Анна",
				provider: "megafon",
			});
			assert.equal(okMegafon, true);
			assert.equal(calls[0]?.url, "/api/telephony/providers/megafon/click-to-call");
			assert.match(calls[0]?.idempotencyKey ?? "", UUID_V7_RE);

			// Error path on VPBX provider must end call and return false
			const failBeeline = await initiateOutboundCall({
				phone: "+7 (999) 111-22-33",
				provider: "beeline",
			});
			assert.equal(failBeeline, false);
			assert.equal(useTelephonyStore.getState().activeCall, null);

			// Without RF VPBX provider -> falls back to canonical /api/telephony/outbound-call
			const okCanonical = await initiateOutboundCall({ phone: "+7 (999) 222-33-44" });
			assert.equal(okCanonical, true);
			assert.equal(
				calls.some((entry) => entry.url === "/api/telephony/outbound-call"),
				true,
			);
		} finally {
			restoreFetch();
			auth.restore();
		}
	});

	it("10. RF VPBX probe & SIP failover APIs validate DTOs, propagate errors, and TelephonyAndDadataPanel renders cleanly", async () => {
		const auth = installStorageAndAuth();
		let failoverPayload: unknown = null;

		const restoreFetch = mockGlobalFetch(async (url, init) => {
			if (url === "/api/telephony/providers/sipuni/probe" && init?.method === "POST") {
				return new Response(
					JSON.stringify({
						ok: true,
						providerCode: "sipuni",
						latencyMs: 142,
						humanMessageRu: "Sipuni ВАТС отвечает штатно",
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			if (url === "/api/telephony/providers/rostelecom/probe" && init?.method === "POST") {
				return new Response(
					JSON.stringify({ ok: false, humanMessageRu: "Ключ Ростелеком не задан", errorCode: "VPBX_CONFIG_ERROR" }),
					{ status: 501, headers: { "content-type": "application/json" } },
				);
			}
			if (url === "/api/telephony/sip/status") {
				return new Response(
					JSON.stringify({
						success: true,
						status: {
							activeMode: "local_webrtc_sip",
							fallbackProvider: null,
							localPbxOnline: true,
							localPbxLatencyMs: 12,
							cloudWebhookActive: false,
						},
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			if (url === "/api/telephony/sip/failover" && init?.method === "POST") {
				assert.match(readHeader(init.headers, "Idempotency-Key") ?? "", UUID_V7_RE);
				failoverPayload = JSON.parse(String(init.body));
				return new Response(
					JSON.stringify({
						success: true,
						failoverActive: true,
						status: {
							activeMode: "cloud_webhooks",
							localPbxOnline: false,
							localPbxLatencyMs: 0,
							cloudWebhookActive: true,
						},
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			if (url === "/api/telephony/providers/mts_exolve/click-to-call" && init?.method === "POST") {
				return new Response(JSON.stringify({ ok: true, dispatched: true }), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			}
			throw new Error(`Unexpected URL: ${url}`);
		});

		try {
			const probeOk = await probeRfVpbxProviderApi("sipuni");
			assert.equal(probeOk.ok, true);
			assert.equal(probeOk.latencyMs, 142);

			await assert.rejects(
				() => probeRfVpbxProviderApi("rostelecom"),
				(err: unknown) => err instanceof HttpResponseError && err.status === 501,
			);

			const c2c = await dispatchRfVpbxClickToCallApi("mts_exolve", { phone: "+79990001122" });
			assert.equal(c2c.ok, true);

			const status = await fetchTelephonySipStatusApi();
			assert.equal(status.activeMode, "local_webrtc_sip");
			assert.equal(status.fallbackProvider, null);
			assert.equal(
				formatGatewayModeLabel({
					activeMode: "cloud_webhooks",
					fallbackProvider: null,
					localPbxOnline: false,
					localPbxLatencyMs: 0,
					cloudWebhookActive: false,
				}),
				"АТС не подключена",
			);
			assert.equal(
				formatGatewayModeLabel({
					activeMode: "cloud_webhooks",
					fallbackProvider: "megafon",
					localPbxOnline: false,
					localPbxLatencyMs: 0,
					cloudWebhookActive: true,
				}),
				"Облачный резерв активен",
			);

			const failover = await setTelephonySipFailoverApi(true);
			assert.equal(failover.failoverActive, true);
			assert.equal(failover.status.activeMode, "cloud_webhooks");
			assert.deepEqual(failoverPayload, { forceCloudFallback: true });

			const queryClient = new QueryClient({
				defaultOptions: { queries: { retry: false } },
			});
			const panelHtml = renderToStaticMarkup(
				React.createElement(
					QueryClientProvider,
					{ client: queryClient },
					React.createElement(TelephonyAndDadataPanel, {
						telephonyProvider: "megafon",
						onChangeTelephonyProvider: () => {},
					}),
				),
			);
			assert.equal(panelHtml.includes("МегаФон ВАТС"), true, "Controlled telephonyProvider must sync selected VPBX label");
			assert.equal(panelHtml.includes('data-testid="mobile-phone-comms-card"'), true);
			assert.equal(panelHtml.includes("Связь с мобильного телефона"), true);
			assert.equal(panelHtml.includes('data-testid="mobile-companion-empty-state"'), true);
			assert.equal(panelHtml.includes('data-testid="virtual-pbx-details"'), true);
			assert.equal(panelHtml.includes("Виртуальная АТС — для клиник от 4 кресел, где она уже подключена"), true);
			assert.equal(panelHtml.includes("Без АТС · бесплатно"), true);
			assert.equal(panelHtml.includes("Приложение клиники для Android"), true);
			assert.equal(panelHtml.includes("За последние сутки звонков с Android ещё не было."), true);
			assert.equal(panelHtml.includes("Введите номер пациента или свой, чтобы позвонить, показать QR-код или открыть чат."), true);
			assert.equal(panelHtml.includes("Наведите камеру смартфона"), false);
			assert.equal(panelHtml.includes('data-testid="link-mobile-tel-placeholder"'), true);
			// R3 regression: overview grid hides outer bordered strip completely on mobile when collapsed & no error
			const overviewHtml = renderToStaticMarkup(
				React.createElement(
					QueryClientProvider,
					{ client: queryClient },
					React.createElement(IntegrationsOverviewGrid, {
						activeChannel: "sms",
						onSelectChannel: () => {},
						hideHeaderBarOnMobile: true,
					}),
				),
			);
			assert.equal(overviewHtml.includes('hidden sm:block space-y-2'), true);
			assert.equal(panelHtml.includes('data-testid="select-rf-vpbx-provider"'), true);
			assert.equal(panelHtml.includes('data-testid="btn-probe-rf-vpbx"'), true);
			assert.equal(panelHtml.includes('data-testid="switch-telephony-sip-failover"'), true);
			assert.equal(panelHtml.includes("Проверить связь с ВАТС"), true);
			assert.equal(panelHtml.includes("Резервный облачный режим АТС"), true);
			assert.equal(panelHtml.includes("SIP"), false, "No SIP jargon in UI");
			assert.equal(panelHtml.includes("WebRTC"), false, "No WebRTC jargon in UI");
			assert.equal(panelHtml.includes("Webhook"), false, "No Webhook jargon in UI");
			// R2 route codec regression: 3-segment #settings/integrations/telephony must preserve channelTab
			const resolvedTel = resolveSettingsRouteFromHash("#settings/integrations/telephony");
			assert.equal(resolvedTel.section, "integrations");
			assert.equal(resolvedTel.subTab, "messengers");
			assert.equal(resolvedTel.channelTab, "telephony");
			const resolvedUnknown = resolveSettingsRouteFromHash("#settings/integrations/medflex");
			assert.equal(resolvedUnknown.section, "integrations");
			assert.equal(resolvedUnknown.subTab, "medflex");
			assert.equal(resolvedUnknown.channelTab, null);
			assert.equal(
				panelHtml.includes("Стандартный шлюз АТС (UIS"),
				false,
				"Select option label must be concise without ellipsis overflow",
			);
			assert.equal(
				panelHtml.includes("Для UIS, Mango, Zadarma и Asterisk оставьте"),
				true,
				"Provider list must appear as calm helper text below select",
			);
			for (const banned of FORBIDDEN_UI_JARGON) {
				assert.equal(panelHtml.includes(banned), false, `Forbidden UI term found: ${banned}`);
			}
		} finally {
			restoreFetch();
			auth.restore();
		}
	});

	it("11. UX/Race fixes: release keepalive on pagehide, colleague holderName on 409, Russian AccountingPeriodsModal selects, TaxSystemSelector multiline, QuickDurationPresetsRow & BookingHeader SSOT", async () => {
		const auth = installStorageAndAuth();
		const releaseCalls: Array<{ keepalive: boolean | undefined; body: unknown }> = [];
		const leaseTok = generateUuidV7();

		const restoreFetch = mockGlobalFetch(async (url, init) => {
			if (url === "/api/schedule/leases/acquire") {
				return new Response(
					JSON.stringify({
						success: true,
						leaseToken: leaseTok,
						expiresAt: "2026-08-20T10:01:30.000Z",
						remainingSeconds: 90,
					}),
					{ status: 201, headers: { "content-type": "application/json" } },
				);
			}
			if (url === "/api/schedule/leases/release") {
				releaseCalls.push({
					keepalive: init?.keepalive,
					body: init?.body ? JSON.parse(String(init.body)) : null,
				});
				return new Response(JSON.stringify({ success: true, released: true }), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			}
			throw new Error(`Unexpected URL: ${url}`);
		});

		const prevWindow = globalThis.window;
		const listeners = new Map<string, Set<() => void>>();
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			value: {
				addEventListener: (ev: string, fn: () => void) => {
					const set = listeners.get(ev) ?? new Set();
					set.add(fn);
					listeners.set(ev, set);
				},
				removeEventListener: (ev: string, fn: () => void) => {
					listeners.get(ev)?.delete(fn);
				},
			},
		});

		try {
			// A. pagehide triggers keepalive release once and subsequent cleanup does not double-release
			const session = startScheduleSlotLeaseSession(
				{
					isOpen: true,
					isSoloClinic: false,
					startsAtLocal: "2026-08-20T10:00",
					durationMinutes: 30,
					chairId: generateUuidV7(),
					doctorUserId: generateUuidV7(),
					patientId: null,
					fromLocal: (local) => `${local}:00.000Z`,
					holderSessionId: generateUuidV7(),
				},
				{ onAcquired: () => {}, onLeasedByOther: () => {}, onCleared: () => {} },
			);
			try {
				await session.ready;
				for (const fn of listeners.get("pagehide") ?? []) fn();
				await new Promise((r) => setTimeout(r, 15));
			} finally {
				session.cleanup();
			}
			await new Promise((r) => setTimeout(r, 15));

			assert.equal(releaseCalls.length, 1, "pagehide release must fire once without duplicate on cleanup");
			assert.equal(releaseCalls[0]?.keepalive, true, "pagehide release must pass keepalive: true");

			// B. 409 SLOT_LEASED propagates colleague holderName into calm UI notice
			const restore409 = mockGlobalFetch(async () =>
				new Response(
					JSON.stringify({
						error: "SLOT_LEASED",
						holderName: "Иванова Мария",
						message: "Слот сейчас оформляет Иванова Мария",
						remainingSeconds: 65,
					}),
					{ status: 409, headers: { "content-type": "application/json" } },
				),
			);
			let colleagueNotice: string | null = null;
			try {
				const s2 = startScheduleSlotLeaseSession(
					{
						isOpen: true,
						isSoloClinic: false,
						startsAtLocal: "2026-08-20T11:00",
						durationMinutes: 30,
						chairId: generateUuidV7(),
						doctorUserId: "",
						patientId: null,
						fromLocal: (local) => `${local}:00.000Z`,
						holderSessionId: generateUuidV7(),
					},
					{
						onAcquired: () => assert.fail("Must not acquire on 409"),
						onLeasedByOther: (notice) => {
							colleagueNotice = notice;
						},
						onCleared: () => {},
					},
				);
				try {
					await s2.ready;
				} finally {
					s2.cleanup();
				}
			} finally {
				restore409();
			}
			assert.ok(
				colleagueNotice && String(colleagueNotice).includes("Иванова Мария"),
				`Expected colleague name in notice, got: ${colleagueNotice}`,
			);

			// C. AccountingPeriodsModal uses Russian DenteSelect (no native type="month", no English month names)
			assert.equal(ACCOUNTING_MONTH_OPTIONS.length, 12);
			assert.equal(ACCOUNTING_MONTH_OPTIONS[0]?.label, "Январь");
			assert.equal(ACCOUNTING_MONTH_OPTIONS[11]?.label, "Декабрь");
			assert.equal(stepAccountingPeriodMonth("2026-12", 1), "2027-01");
			assert.equal(stepAccountingPeriodMonth("2027-01", -1), "2026-12");
			assert.equal(formatPeriodMonthLabel("2026-12"), "Декабрь 2026");

			const periodsHtml = renderToStaticMarkup(
				React.createElement(AccountingPeriodsModal, { open: true, onClose: () => {} }),
			);
			assert.equal(periodsHtml.includes('type="month"'), false, "Native input type=month must be removed");
			assert.equal(periodsHtml.includes('data-testid="accounting-period-month-select"'), true);
			assert.equal(periodsHtml.includes('data-testid="accounting-period-year-select"'), true);
			assert.equal(periodsHtml.includes("December"), false);

			// D. TaxSystemSelector: no Tag 1055 jargon, multiline wrapping cards (no truncate span)
			const taxHtml = renderToStaticMarkup(
				React.createElement(TaxSystemSelector, {
					activeTaxation: "usn_income",
					onSelectTaxation: () => {},
				}),
			);
			assert.equal(taxHtml.includes("Тег 1055"), false);
			assert.equal(taxHtml.includes("xl:grid-cols-4"), true);
			assert.equal(taxHtml.includes("whitespace-normal"), true);

			// E. QuickDurationPresetsRow (all 6 chips without truncation) & QuickPresetChipsBar (no FDI jargon)
			const presetsHtml = renderToStaticMarkup(
				React.createElement(QuickDurationPresetsRow, {
					durationMinutes: 30,
					handleSelectDuration: () => {},
				}),
			);
			for (const mins of [15, 30, 45, 60, 90, 120]) {
				assert.equal(presetsHtml.includes(`${mins} мин`), true);
			}
			assert.equal(presetsHtml.includes("sm:col-span-7"), false);

			const chipsHtml = renderToStaticMarkup(
				React.createElement(QuickPresetChipsBar, {
					reason: "",
					setReason: () => {},
					teethInput: "",
					setTeethInput: () => {},
					comment: "",
					setComment: () => {},
				}),
			);
			assert.equal(chipsHtml.includes("Зубы (FDI)"), false);
			assert.equal(chipsHtml.includes(">Зубы<"), true);

			// F. BookingHeader renders dynamic clinicName from clinic profile instead of mismatched hardcoded brand
			const headerHtml = renderToStaticMarkup(
				React.createElement(BookingHeader, {
					clinicName: "Клиника Доктора Смирнова",
					title: "Онлайн-запись на приём",
					subtitle: "Выберите врача",
					isTelegramContext: false,
				}),
			);
			assert.equal(headerHtml.includes("Клиника Доктора Смирнова"), true);
			assert.equal(headerHtml.includes("Стоматологический центр DENTE"), false);
		} finally {
			Object.defineProperty(globalThis, "window", {
				configurable: true,
				value: prevWindow,
			});
			restoreFetch();
			auth.restore();
		}
	});
});

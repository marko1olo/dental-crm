/**
 * batch498InstallmentsNoFakeSbp6G.test.tsx — Web 6G Regression Suite for Audit32-RO #16 & #17.
 *
 * Covers:
 * 1. pickCashBoxIdForMethod never falls back to boxes[0] ("main") and skips dms/account/expenses/locked.
 * 2. mapServerContractToInstallmentPlan computes monthlyPaymentKopecks from trancheNumber >= 1
 *    (even when tranche 0 down payment exists or tranches are unsorted), preserves partial paidAmountRub,
 *    and fails closed (throws / parseContractMoneyKopecks returns null) on corrupted money values.
 * 3. usePatientInstallmentsState:
 *    - emits NO fake "https://qr.nspk.ru/pay-installment-0pct" URL in reminderData
 *    - starts newTotalRubles empty ("") instead of hardcoded 360000
 *    - blocks card/sbp payment with 0 network calls when only "main" cashbox is loaded
 *    - on FISCAL_RECEIPT_NOT_ISSUED: reloads contract from server, closes quick_pay, clears selection/input,
 *      and emits a "warning" toast (never "success")
 *    - sends explicit paymentMethod + matching cashBoxId via cashboxApi helper
 *    - blocks handleCreateNewPlan with empty totalAmount ("")
 * 4. InstallmentsPresetCreatorSubView & InstallmentsQuickPaySubView SSR:
 *    - zero hardcoded prices (360 000 / 450 000 / 240 000 / 600 000) in preset labels
 *    - dynamic currency symbol from getCurrencyInputMeta() (RUB "₽" vs KZT "₸")
 *    - text + decimal inputMode for spaced Russian money inputs
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTestDashboard } from "../components/schedule/__tests__/scheduleTestFixtures.js";
import { AppLogicProvider } from "../contexts/AppLogicContext.js";
import type { AuthContextType } from "../contexts/AuthContext.js";
import { onClinicEvent } from "../lib/clinicEventBus.js";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	resetInMemoryAuthTokens,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
} from "../lib/safeLocalStorage.js";
import { activeStaffUiLocaleState } from "../i18n/activeLocaleState.js";
import type { ToastEventDetail } from "../components/GlobalToast.js";
import {
	mapServerContractToInstallmentPlan,
	parseContractMoneyKopecks,
	usePatientInstallmentsApi,
} from "../components/billing/usePatientInstallmentsApi.js";
import {
	pickCashBoxIdForMethod,
	usePatientInstallmentsState,
} from "../components/billing/installments/usePatientInstallmentsState.js";
import { InstallmentsPresetCreatorSubView } from "../components/billing/installments/InstallmentsPresetCreatorSubView.js";
import { InstallmentsQuickPaySubView } from "../components/billing/installments/InstallmentsQuickPaySubView.js";
import type { InstallmentPlan } from "../components/billing/installmentsEngine.js";
import { createComponentRunner, type ComponentRunnerHandle } from "./helpers/reactHookTestRunner.js";

function createTestAuth(): AuthContextType {
	return {
		rememberAdminSecret: () => {},
		forgetAdminSecret: () => {},
		currentAdminSecretUnlockDomain: () => "clinical",
		resolvedAdminSecretUnlockDomain: () => "clinical",
		adminSecretDraftForDomain: () => "",
		clearAdminSecretDraft: () => {},
		settingsAccessHeaders: () => ({ Authorization: "Bearer tok-b498" }),
		scheduleMutationHeaders: () => ({ Authorization: "Bearer tok-b498" }),
		denteClinicalMutationHeaders: () => ({ Authorization: "Bearer tok-b498" }),
		denteClinicalReadHeaders: () => ({ Authorization: "Bearer tok-b498" }),
		unlockTelegramAdminSession: () => {},
		lockTelegramAdminSession: () => {},
		revokeObjectUrlIfNeeded: () => {},
		revokeObjectUrlMap: () => {},
	};
}

function makePlan(patientId: string, contractId: string, trancheId: string): InstallmentPlan {
	return {
		id: contractId,
		contractNumber: "РАСС-2026-0001",
		patientId,
		patientName: "Тестовый пациент",
		patientPhone: "+79990001122",
		doctorName: "",
		treatmentTitle: "Лечение по рассрочке клиники (0%)",
		totalAmountKopecks: 36_000_000,
		downPaymentKopecks: 10_800_000,
		monthsCount: 10,
		monthlyPaymentKopecks: 2_520_000,
		startDateIso: "2026-10-01T00:00:00.000Z",
		schedule: [
			{
				id: trancheId,
				paymentNumber: 1,
				title: "Платёж №1",
				dueDateIso: "2026-11-01T00:00:00.000Z",
				amountKopecks: 2_520_000,
				paidKopecks: 0,
				status: "on_schedule",
			},
		],
		paidAmountKopecks: 10_800_000,
		remainingDebtKopecks: 25_200_000,
		overdueDebtKopecks: 0,
		status: "on_schedule",
		nextPaymentDueItem: null,
		daysUntilNextPayment: 10,
		createdAtIso: "2026-10-01T00:00:00.000Z",
	};
}

describe("Batch498 — Installments no fake SBP, cashbox strictness, monthly KPI & currency", () => {
	let origFetch: typeof globalThis.fetch;
	let origLocale: typeof activeStaffUiLocaleState.current;
	let origCurrency: typeof activeStaffUiLocaleState.currencyCode;
	let activeRunners: Array<{ unmount(): void }>;
	let toasts: ToastEventDetail[];
	let unsubscribeToast: (() => void) | null;

	const track = <P,>(runner: ComponentRunnerHandle<P>): ComponentRunnerHandle<P> => {
		activeRunners.push(runner);
		return runner;
	};

	beforeEach(() => {
		origFetch = globalThis.fetch;
		origLocale = activeStaffUiLocaleState.current;
		origCurrency = activeStaffUiLocaleState.currencyCode;
		activeRunners = [];
		toasts = [];
		unsubscribeToast = onClinicEvent("toast:show", (detail) => {
			toasts.push(detail);
		});
		resetInMemoryAuthTokens();
		safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
		safeLocalStorageRemoveItem(DENTE_CLINIC_TOKEN_KEY);
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "tok-b498");
	});

	afterEach(() => {
		while (activeRunners.length > 0) {
			activeRunners.pop()?.unmount();
		}
		unsubscribeToast?.();
		unsubscribeToast = null;
		globalThis.fetch = origFetch;
		activeStaffUiLocaleState.current = origLocale;
		activeStaffUiLocaleState.currencyCode = origCurrency;
		resetInMemoryAuthTokens();
		safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
		safeLocalStorageRemoveItem(DENTE_CLINIC_TOKEN_KEY);
	});

	it("1. pickCashBoxIdForMethod refuses boxes[0] fallback and excludes dms/account/expenses/locked", () => {
		const mainOnly = [{ id: "main-1", type: "main", isMain: true, isCashless: false }];
		assert.equal(pickCashBoxIdForMethod(mainOnly, "cash"), "main-1");
		assert.equal(pickCashBoxIdForMethod(mainOnly, "card"), undefined, "Must NOT fall back to main for card");
		assert.equal(pickCashBoxIdForMethod(mainOnly, "sbp"), undefined, "Must NOT fall back to main for sbp");

		const nonPayableCashless = [
			{ id: "dms-1", type: "dms", isCashless: true },
			{ id: "acc-1", type: "account", isCashless: true },
			{ id: "exp-1", type: "expenses", isCashless: false },
		];
		assert.equal(pickCashBoxIdForMethod(nonPayableCashless, "card"), undefined);
		assert.equal(pickCashBoxIdForMethod(nonPayableCashless, "sbp"), undefined);
		assert.equal(pickCashBoxIdForMethod(nonPayableCashless, "cash"), undefined);

		const lockedCashless = [
			{ id: "main-1", type: "main", isMain: true, isCashless: false },
			{ id: "cl-1", type: "cashless", isCashless: true, isLocked: true },
		];
		assert.equal(pickCashBoxIdForMethod(lockedCashless, "card"), undefined);
		assert.equal(pickCashBoxIdForMethod(lockedCashless, "sbp"), undefined);

		const fullSet = [
			{ id: "main-1", type: "main", isMain: true, isCashless: false },
			{ id: "cl-1", type: "cashless", isCashless: true },
			{ id: "sbp-1", type: "sbp", isCashless: false },
		];
		assert.equal(pickCashBoxIdForMethod(fullSet, "sbp"), "sbp-1");
		assert.equal(pickCashBoxIdForMethod(fullSet, "card"), "cl-1");
		assert.equal(pickCashBoxIdForMethod(fullSet, "cash"), "main-1");
	});

	it("2. mapServerContractToInstallmentPlan uses trancheNumber >= 1 for monthly KPI, preserves partial paidAmountRub, and fails closed", () => {
		const plan = mapServerContractToInstallmentPlan({
			contract: {
				id: "c-1",
				contractNumber: "РАСС-2026-100",
				patientId: "p-1",
				totalAmountRub: 360000,
				downPaymentRub: 108000,
				monthsCount: 10,
				paidAmountRub: 118000,
				remainingAmountRub: 242000,
				status: "active",
				signedAt: "2026-10-01T00:00:00.000Z",
				createdAt: "2026-10-01T00:00:00.000Z",
			},
			tranches: [
				{
					id: "tr-2",
					contractId: "c-1",
					trancheNumber: 2,
					amountRub: 25200,
					dueDate: "2026-12-01T00:00:00.000Z",
					isPaid: false,
					status: "pending",
				},
				{
					id: "tr-0",
					contractId: "c-1",
					trancheNumber: 0,
					amountRub: 108000,
					paidAmountRub: 108000,
					dueDate: "2026-10-01T00:00:00.000Z",
					isPaid: true,
					status: "paid",
				},
				{
					id: "tr-1",
					contractId: "c-1",
					trancheNumber: 1,
					amountRub: 25200,
					paidAmountRub: 10000,
					dueDate: "2026-11-01T00:00:00.000Z",
					isPaid: false,
					status: "partially_paid",
				},
			],
		});

		assert.equal(plan.monthlyPaymentKopecks, 2_520_000, "Must use trancheNumber=1 (25 200 ₽), NOT trancheNumber=0 (108 000 ₽)");
		const tr1 = plan.schedule.find((s) => s.paymentNumber === 1);
		assert.equal(tr1?.paidKopecks, 1_000_000, "Partial paidAmountRub must be preserved");

		const downPaymentOnly = mapServerContractToInstallmentPlan({
			contract: {
				id: "c-2",
				contractNumber: "РАСС-2026-101",
				patientId: "p-1",
				totalAmountRub: 100000,
				downPaymentRub: 100000,
				monthsCount: 3,
				paidAmountRub: 100000,
				remainingAmountRub: 0,
				status: "completed",
				signedAt: "2026-10-01T00:00:00.000Z",
				createdAt: "2026-10-01T00:00:00.000Z",
			},
			tranches: [
				{
					id: "tr-only-0",
					contractId: "c-2",
					trancheNumber: 0,
					amountRub: 100000,
					dueDate: "2026-10-01T00:00:00.000Z",
					isPaid: true,
					status: "paid",
				},
			],
		});
		assert.equal(downPaymentOnly.monthlyPaymentKopecks, 0, "Must not show down payment as monthly payment");

		assert.equal(parseContractMoneyKopecks("abc", "test.field"), null);
		assert.equal(parseContractMoneyKopecks(Number.NaN, "test.field"), null);
		assert.throws(() => {
			mapServerContractToInstallmentPlan({
				contract: {
					id: "c-bad",
					contractNumber: "РАСС-BAD",
					patientId: "p-1",
					totalAmountRub: "not-money",
					downPaymentRub: 0,
					monthsCount: 3,
					paidAmountRub: 0,
					remainingAmountRub: 0,
					status: "active",
					signedAt: "2026-10-01T00:00:00.000Z",
					createdAt: "2026-10-01T00:00:00.000Z",
				},
				tranches: [],
			});
		}, /Не удалось прочитать сумму/);
	});

	it("3. usePatientInstallmentsState removes fake SBP link, starts empty total, blocks incompatible box, and handles FISCAL_RECEIPT_NOT_ISSUED with warning + reload + close", async () => {
		const patientUuid = "11111111-1111-4111-8111-111111111111";
		const contractUuid = "33333333-3333-4333-8333-333333333333";
		const trancheUuid = "22222222-2222-4222-8222-222222222222";
		const cashlessUuid = "44444444-4444-4444-8444-444444444444";
		const mainUuid = "55555555-5555-4555-8555-555555555555";

		let boxPayload: Array<Record<string, unknown>> = [
			{ id: mainUuid, type: "main", isMain: true, isCashless: false },
		];
		const payCalls: Array<Record<string, unknown>> = [];
		const listReloadCalls: number[] = [];
		const detailReloadCalls: number[] = [];
		const createCalls: number[] = [];
		const planUpdates: InstallmentPlan[] = [];

		globalThis.fetch = async (input, init) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			if (url.includes("/api/cash/cash-box")) {
				return new Response(JSON.stringify({ data: boxPayload }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			}
			if (url.includes(`/api/installments/tranches/${trancheUuid}/pay`)) {
				const parsed: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : {};
				payCalls.push(typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {});
				return new Response(JSON.stringify({ success: true }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			}
			if (url === `/api/installments?patientId=${patientUuid}`) {
				listReloadCalls.push(1);
				return new Response(
					JSON.stringify({
						data: [
							{
								contract: {
									id: contractUuid,
									contractNumber: "РАСС-2026-0001",
									patientId: patientUuid,
									totalAmountRub: 360000,
									downPaymentRub: 108000,
									monthsCount: 10,
									paidAmountRub: 133200,
									remainingAmountRub: 226800,
									status: "active",
									signedAt: "2026-10-01T00:00:00.000Z",
									createdAt: "2026-10-01T00:00:00.000Z",
								},
							},
						],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url === `/api/installments/${contractUuid}`) {
				detailReloadCalls.push(1);
				return new Response(
					JSON.stringify({
						data: {
							contract: {
								id: contractUuid,
								contractNumber: "РАСС-2026-0001",
								patientId: patientUuid,
								totalAmountRub: 360000,
								downPaymentRub: 108000,
								monthsCount: 10,
								paidAmountRub: 133200,
								remainingAmountRub: 226800,
								status: "active",
								signedAt: "2026-10-01T00:00:00.000Z",
								createdAt: "2026-10-01T00:00:00.000Z",
							},
							tranches: [
								{
									id: "00000000-0000-4000-8000-000000000000",
									contractId: contractUuid,
									trancheNumber: 0,
									amountRub: 108000,
									paidAmountRub: 108000,
									dueDate: "2026-10-01T00:00:00.000Z",
									isPaid: true,
									status: "paid",
								},
								{
									id: trancheUuid,
									contractId: contractUuid,
									trancheNumber: 1,
									amountRub: 25200,
									paidAmountRub: 25200,
									dueDate: "2026-11-01T00:00:00.000Z",
									isPaid: true,
									status: "paid",
								},
							],
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url === "/api/installments" && init?.method === "POST") {
				createCalls.push(1);
				return new Response(JSON.stringify({ error: "unexpected" }), { status: 500 });
			}
			return new Response(JSON.stringify({ data: [] }), { status: 200 });
		};

		const initialPlan = makePlan(patientUuid, contractUuid, trancheUuid);
		const stateBox: { current: ReturnType<typeof usePatientInstallmentsState> | null } = { current: null };

		function Probe({ open }: { open: boolean }) {
			stateBox.current = usePatientInstallmentsState({
				isOpen: open,
				onClose: () => {},
				patientId: patientUuid,
				patientName: "Анна",
				clinicName: "Клиника",
				initialPlan,
				onPlanUpdate: (next) => {
					planUpdates.push(next);
				},
			});
			return null;
		}

		const runner = track(
			createComponentRunner(({ open }: { open: boolean }) => (
				<AppLogicProvider
					value={{
						auth: createTestAuth(),
						dashboard: createTestDashboard({ clinicSettings: { profile: { organizationId: "org-1" } } }),
					}}
				>
					<Probe open={open} />
				</AppLogicProvider>
			)),
		);

		runner.render({ open: true });
		await runner.flushAll();

		assert.equal(stateBox.current?.newTotalRubles, "", "newTotalRubles must start empty, not 360000");
		const reminder = stateBox.current?.reminderData;
		assert.ok(reminder);
		assert.equal(reminder.messageText.includes("qr.nspk.ru/pay-installment-0pct"), false);
		assert.equal(reminder.whatsappUrl.includes("pay-installment-0pct"), false);

		// Empty contract total -> blocked before network call
		await stateBox.current?.handleCreateNewPlan();
		assert.equal(createCalls.length, 0);

		// Only main box loaded + paymentMethod="card" -> blocked (0 pay requests, error toast)
		toasts = [];
		stateBox.current?.handleInitiateQuickPay(trancheUuid);
		runner.rerender();
		await stateBox.current?.handleExecutePayment();
		assert.equal(payCalls.length, 0, "Card payment must be blocked when only main cashbox exists");
		assert.ok(toasts.some((t) => t.type === "error" && t.text.includes("кассового счёта")));

		// Now reopen with both main & cashless boxes -> valid payment sends paymentMethod="card" + cashlessUuid
		// and handles FISCAL_RECEIPT_NOT_ISSUED by reloading plan, closing quick_pay, and warning toast
		boxPayload = [
			{ id: mainUuid, type: "main", isMain: true, isCashless: false },
			{ id: cashlessUuid, type: "cashless", isMain: false, isCashless: true },
		];
		runner.render({ open: false });
		await runner.flushAll();
		runner.render({ open: true });
		await runner.flushAll();

		toasts = [];
		stateBox.current?.handleInitiateQuickPay(trancheUuid);
		runner.rerender();
		assert.equal(stateBox.current?.activeSubView, "quick_pay");

		await stateBox.current?.handleExecutePayment();
		await runner.flushAll();

		assert.equal(payCalls.length, 1);
		assert.equal(payCalls[0]?.paymentMethod, "card");
		assert.equal(payCalls[0]?.cashBoxId, cashlessUuid);
		assert.equal(listReloadCalls.length, 1, "Must reload contract list after FISCAL_RECEIPT_NOT_ISSUED");
		assert.equal(detailReloadCalls.length, 1, "Must reload contract details after FISCAL_RECEIPT_NOT_ISSUED");
		assert.equal(stateBox.current?.activeSubView, "schedule", "Must close quick_pay after payment recorded");
		assert.equal(stateBox.current?.selectedPaymentItemId, null);
		assert.equal(stateBox.current?.customPayAmountRub, "");
		assert.equal(planUpdates.length, 1, "Must propagate reloaded plan to parent");
		assert.equal(planUpdates[0]?.paidAmountKopecks, 13_320_000);
		assert.equal(
			toasts.some((t) => t.type === "warning" && t.text.includes("чек не напечатался")),
			true,
			`Expected warning toast on FISCAL_RECEIPT_NOT_ISSUED, got: ${JSON.stringify(toasts)}`,
		);
		assert.equal(toasts.some((t) => t.type === "success"), false, "Must NOT emit success toast when receipt failed");
	});

	it("4. SubViews omit hardcoded preset prices and use active currency symbol with text+decimal input", () => {
		const plan = makePlan("p-1", "c-1", "t-1");

		activeStaffUiLocaleState.current = "ru-RU";
		activeStaffUiLocaleState.currencyCode = "RUB";
		const presetRubHtml = renderToStaticMarkup(
			React.createElement(InstallmentsPresetCreatorSubView, {
				selectedPreset: "aligners",
				setSelectedPreset: () => {},
				newTotalRubles: "",
				setNewTotalRubles: () => {},
				newDownPaymentPercent: 30,
				setNewDownPaymentPercent: () => {},
				newMonthsCount: 10,
				setNewMonthsCount: () => {},
				onCancel: () => {},
				onCreatePlan: () => {},
			}),
		);
		for (const forbidden of ["360 000", "450 000", "240 000", "600 000"]) {
			assert.equal(presetRubHtml.includes(forbidden), false, `Hardcoded price "${forbidden}" must be removed`);
		}
		assert.equal(presetRubHtml.includes("Сумма договора (₽)"), true);
		assert.equal(presetRubHtml.includes('inputMode="decimal"') || presetRubHtml.includes('inputmode="decimal"'), true);

		activeStaffUiLocaleState.current = "kk-KZ";
		activeStaffUiLocaleState.currencyCode = "KZT";
		const presetKztHtml = renderToStaticMarkup(
			React.createElement(InstallmentsPresetCreatorSubView, {
				selectedPreset: "aligners",
				setSelectedPreset: () => {},
				newTotalRubles: "",
				setNewTotalRubles: () => {},
				newDownPaymentPercent: 30,
				setNewDownPaymentPercent: () => {},
				newMonthsCount: 10,
				setNewMonthsCount: () => {},
				onCancel: () => {},
				onCreatePlan: () => {},
			}),
		);
		assert.equal(presetKztHtml.includes("Сумма договора (₸)"), true);
		assert.equal(presetKztHtml.includes("₽"), false);

		const quickPayKztHtml = renderToStaticMarkup(
			React.createElement(InstallmentsQuickPaySubView, {
				plan,
				selectedPaymentItemId: "t-1",
				setSelectedPaymentItemId: () => {},
				customPayAmountRub: "25200",
				setCustomPayAmountRub: () => {},
				selectedPaymentMethod: "card",
				setSelectedPaymentMethod: () => {},
				onCancel: () => {},
				onExecutePayment: () => {},
			}),
		);
		assert.equal(quickPayKztHtml.includes("Сумма к оплате (₸)"), true);
		assert.equal(quickPayKztHtml.includes("₽"), false);
		assert.equal(quickPayKztHtml.includes('type="number"'), false);
	});

	it("5. Audit33-RO #13: active contract filter, clinicTimezone overdue, case-insensitive Idempotency-Key dedupe, and typed payTranche DTO", async () => {
		const patientUuid = "11111111-1111-4111-8111-111111111111";
		const completedId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
		const activeId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
		const trancheId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
		const capturedPayHeaders: Array<Headers> = [];
		const fetchedDetailUrls: string[] = [];

		globalThis.fetch = async (input, init) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			if (url === `/api/installments?patientId=${patientUuid}`) {
				return new Response(
					JSON.stringify({
						data: [
							{
								contract: {
									id: completedId,
									contractNumber: "РАСС-DONE",
									patientId: patientUuid,
									totalAmountRub: 50000,
									downPaymentRub: 0,
									monthsCount: 3,
									paidAmountRub: 50000,
									remainingAmountRub: 0,
									status: "completed",
									signedAt: "2026-08-01T00:00:00.000Z",
									createdAt: "2026-08-01T00:00:00.000Z",
								},
							},
							{
								contract: {
									id: activeId,
									contractNumber: "РАСС-ACTIVE",
									patientId: patientUuid,
									totalAmountRub: 90000,
									downPaymentRub: 0,
									monthsCount: 3,
									paidAmountRub: 10000,
									remainingAmountRub: 80000,
									status: "active",
									signedAt: "2026-09-01T00:00:00.000Z",
									createdAt: "2026-09-01T00:00:00.000Z",
								},
							},
						],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url.startsWith("/api/installments/") && !url.includes("/pay")) {
				fetchedDetailUrls.push(url);
				return new Response(
					JSON.stringify({
						data: {
							contract: {
								id: activeId,
								contractNumber: "РАСС-ACTIVE",
								patientId: patientUuid,
								totalAmountRub: 90000,
								downPaymentRub: 0,
								monthsCount: 3,
								paidAmountRub: 10000,
								remainingAmountRub: 80000,
								status: "active",
								signedAt: "2026-09-01T00:00:00.000Z",
								createdAt: "2026-09-01T00:00:00.000Z",
							},
							tranches: [
								{
									id: trancheId,
									contractId: activeId,
									trancheNumber: 1,
									amountRub: 30000,
									paidAmountKopecks: "1000000",
									dueDate: "2026-10-01T00:00:00.000Z",
									isPaid: false,
									status: "partially_paid",
								},
							],
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url.includes(`/api/installments/tranches/${trancheId}/pay`)) {
				capturedPayHeaders.push(new Headers(init?.headers));
				return new Response(
					JSON.stringify({
						success: true,
						isDuplicate: true,
						isFullyPaid: false,
						paymentKopecks: 500000,
						message: "Повтор",
						contract: {
							id: activeId,
							contractNumber: "РАСС-ACTIVE",
							patientId: patientUuid,
							totalAmountRub: 90000,
							downPaymentRub: 0,
							monthsCount: 3,
							paidAmountRub: 15000,
							remainingAmountRub: 75000,
							status: "active",
							signedAt: "2026-09-01T00:00:00.000Z",
							createdAt: "2026-09-01T00:00:00.000Z",
						},
						tranches: [
							{
								id: trancheId,
								contractId: activeId,
								trancheNumber: 1,
								amountRub: 30000,
								paidAmountKopecks: 1500000,
								dueDate: "2026-10-01T00:00:00.000Z",
								isPaid: false,
								status: "partially_paid",
							},
						],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(JSON.stringify({ data: [] }), { status: 200 });
		};

		const apiBox: { current: ReturnType<typeof usePatientInstallmentsApi> | null } = { current: null };
		function ApiProbe() {
			apiBox.current = usePatientInstallmentsApi({
				patientId: patientUuid,
				clinicTimezone: "Asia/Vladivostok",
				getMutationHeaders: () => ({ "idempotency-key": "12345678-1234-4123-8123-1234567890ab" }),
				getReadHeaders: () => ({ Authorization: "Bearer tok-b498" }),
			});
			return null;
		}
		const runner = track(createComponentRunner(() => <ApiProbe />));
		runner.render(undefined);
		await runner.flushAll();

		const activePlan = await apiBox.current?.fetchActiveContract();
		assert.equal(fetchedDetailUrls[0], `/api/installments/${activeId}`, "Must select active contract over earlier completed");
		assert.equal(activePlan?.id, activeId);
		assert.equal(activePlan?.schedule[0]?.paidKopecks, 1_000_000, "paidAmountKopecks string must be preserved");

		const payResult = await apiBox.current?.payTranche(trancheId, {
			paymentMethod: "card",
			amountPaidKopecks: 500_000,
		});
		assert.ok(payResult);
		assert.equal(payResult.isDuplicate, true);
		assert.equal(payResult.paymentKopecks, 500_000);
		assert.equal(payResult.updatedPlan?.paidAmountKopecks, 1_500_000);
		assert.equal(
			capturedPayHeaders[0]?.get("Idempotency-Key"),
			"12345678-1234-4123-8123-1234567890ab",
			"Must preserve caller Idempotency-Key without duplicate lowercase header",
		);
	});
});

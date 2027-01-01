import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { onClinicEvent, type ToastPayload } from "../lib/clinicEventBus";
import {
	extractLeadRevenueRub,
	calculateFunnelAnalysis,
} from "../components/leads/funnelEngineModules/funnelConversionCalculator";
import {
	formatHistoryTaxDeductionToast,
	HistoryFinancialSummary,
} from "../components/patients/patientHistory/HistoryFinancialSummary";
import {
	useFamilyTopupMutation,
	validatePositiveFamilyAmountDraft,
} from "../components/patients/family/familyWalletModal/useFamilyTopupMutation";
import { useFamilySpendMutation } from "../components/patients/family/familyWalletModal/useFamilySpendMutation";
import { createComponentRunner, createHookRunner } from "./helpers/reactHookTestRunner";

const originalFetch = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = originalFetch;
});

function captureToasts(fn: () => Promise<void> | void): Promise<ToastPayload[]> {
	const received: ToastPayload[] = [];
	const unsub = onClinicEvent("toast:show", (detail) => {
		received.push(detail);
	});
	return Promise.resolve()
		.then(fn)
		.then(() => {
			unsub();
			return received;
		})
		.catch((err) => {
			unsub();
			throw err;
		});
}

function makeJsonResponse(body: Record<string, unknown>, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json" },
	});
}

describe("Batch501 — Money Tails (funnelRoiMath, HistoryFinancialSummary, FamilyWallet mutations)", () => {
	it("1. extractLeadRevenueRub & calculateFunnelAnalysis preserve KWD 3-dec, RUB kopecks, JPY whole, and reject non-finite/negative", () => {
		assert.equal(
			extractLeadRevenueRub({
				id: "kwd-1",
				name: "KWD Lead",
				status: "consult_booked",
				actualRevenueRub: 12.345,
			}),
			12.345,
		);
		assert.equal(
			extractLeadRevenueRub({
				id: "rub-1",
				name: "RUB Lead",
				status: "consult_booked",
				paidAmountRub: 1250.55,
			}),
			1250.55,
		);
		assert.equal(
			extractLeadRevenueRub({
				id: "kop-1",
				name: "Kopecks Lead",
				status: "consult_booked",
				paidAmountKopecks: 125075,
			}),
			1250.75,
		);
		assert.equal(
			extractLeadRevenueRub({
				id: "jpy-1",
				name: "JPY Lead",
				status: "consult_booked",
				actualRevenueRub: 1500,
			}),
			1500,
		);
		assert.equal(
			extractLeadRevenueRub({
				id: "bad-1",
				name: "Invalid Lead",
				status: "consult_booked",
				actualRevenueRub: Number.NaN,
				paidAmountRub: -10,
				paidAmountKopecks: Number.POSITIVE_INFINITY,
			}),
			0,
		);

		const funnel = calculateFunnelAnalysis(
			[
				{
					id: "l-kwd",
					name: "KWD",
					source: "Яндекс.Директ",
					status: "consult_booked",
					isPaid: true,
					actualRevenueRub: 12.345,
				},
			],
			"all",
		);
		assert.equal(funnel.summary.totalRevenueRub, 12.345);
	});

	it("2. HistoryFinancialSummary formats tax deduction toast & metrics across RUB/KWD/JPY/UZS without ₽ leak", async () => {
		const kwdNamed = formatHistoryTaxDeductionToast(12.345, "Ахмед", {
			currencyCode: "KWD",
			locale: "en-KW",
			trimWholeFraction: true,
		});
		assert.ok(kwdNamed.includes("Ахмед"));
		assert.ok(kwdNamed.includes("12.345"));
		assert.equal(kwdNamed.includes("₽"), false);

		const jpyAnon = formatHistoryTaxDeductionToast(1500, "   ", {
			currencyCode: "JPY",
			locale: "ja-JP",
			trimWholeFraction: true,
		});
		assert.ok(jpyAnon.includes("1,500"));
		assert.equal(jpyAnon.includes(".00"), false);
		assert.equal(jpyAnon.includes("₽"), false);

		const rubNamed = formatHistoryTaxDeductionToast(2500.5, "Иванова", {
			currencyCode: "RUB",
			locale: "ru-RU",
			trimWholeFraction: true,
		}).replace(/\u00a0/g, " ");
		assert.ok(rubNamed.includes("2 500,50 ₽"));

		const ssrKwd = renderToStaticMarkup(
			React.createElement(HistoryFinancialSummary, {
				summary: {
					totalBilledRub: 12.345,
					totalPaidRub: 12.345,
					totalPendingRub: 0,
					visitsCount: 1,
					warrantiesCount: 0,
				},
				patientName: "Ахмед",
				currencyCode: "KWD",
				locale: "en-KW",
			}),
		);
		assert.ok(ssrKwd.includes("12.345"));
		assert.equal(ssrKwd.includes("₽"), false);

		const prevWindow = globalThis.window;
		try {
			Object.defineProperty(globalThis, "window", {
				value: globalThis,
				configurable: true,
				writable: true,
			});
			const runner = createComponentRunner(() =>
				React.createElement(HistoryFinancialSummary, {
					summary: {
						totalBilledRub: 15000.5,
						totalPaidRub: 15000.5,
						totalPendingRub: 0,
						visitsCount: 2,
						warrantiesCount: 0,
					},
					patientName: "Алишер",
					currencyCode: "UZS",
					locale: "uz-Latn-UZ",
				}),
			);
			runner.render({});
			const btn = runner.findByTestId("btn-tax-deduction-summary");
			assert.ok(btn);
			const toasts = await captureToasts(() => runner.click(btn));
			assert.equal(toasts.length, 1);
			assert.equal(toasts[0]?.type, "success");
			assert.ok(toasts[0]?.text.includes("Алишер"));
			assert.equal(toasts[0]?.text.includes("₽"), false);
			runner.unmount();
		} finally {
			Object.defineProperty(globalThis, "window", {
				value: prevWindow,
				configurable: true,
				writable: true,
			});
		}
	});

	it("3. validatePositiveFamilyAmountDraft enforces RUB/EUR=2, KWD=3, JPY=0, UZS=2 storage / 0 display", () => {
		const kwdOk = validatePositiveFamilyAmountDraft("12.345", "KWD", "en-KW");
		assert.equal(kwdOk.ok, true);
		if (kwdOk.ok) {
			assert.equal(kwdOk.minorUnits, 12345n);
			assert.equal(kwdOk.majorAmount, 12.345);
		}
		const kwdTooMany = validatePositiveFamilyAmountDraft("12.3456", "KWD", "en-KW");
		assert.equal(kwdTooMany.ok, false);
		if (!kwdTooMany.ok) assert.ok(kwdTooMany.errorMessage.includes("12.345"));

		const kwdZero = validatePositiveFamilyAmountDraft("0", "KWD", "en-KW");
		assert.equal(kwdZero.ok, false);
		if (!kwdZero.ok) {
			assert.ok(kwdZero.errorMessage.includes("KWD"));
			assert.equal(kwdZero.errorMessage.includes("₽"), false);
		}

		const jpyFrac = validatePositiveFamilyAmountDraft("1500.5", "JPY", "ja-JP");
		assert.equal(jpyFrac.ok, false);
		const jpyOk = validatePositiveFamilyAmountDraft("1500", "JPY", "ja-JP");
		assert.equal(jpyOk.ok, true);
		if (jpyOk.ok) assert.equal(jpyOk.minorUnits, 1500n);

		const uzsFrac = validatePositiveFamilyAmountDraft("15000.50", "UZS", "uz-Latn-UZ");
		assert.equal(uzsFrac.ok, true);
		if (uzsFrac.ok) {
			assert.equal(uzsFrac.minorUnits, 1500050n);
			assert.equal(uzsFrac.majorAmount, 15000.5);
		}
		assert.equal(validatePositiveFamilyAmountDraft("15000.555", "UZS", "uz-Latn-UZ").ok, false);

		const rubEmpty = validatePositiveFamilyAmountDraft("   ", "RUB", "ru-RU");
		assert.equal(rubEmpty.ok, false);
		if (!rubEmpty.ok) assert.ok(rubEmpty.errorMessage.replace(/\u00a0/g, " ").includes("0 ₽"));

		assert.equal(validatePositiveFamilyAmountDraft("12.345", "RUB", "ru-RU").ok, false);
		const rubComma = validatePositiveFamilyAmountDraft("1 250,50", "RUB", "ru-RU");
		assert.equal(rubComma.ok, true);
		if (rubComma.ok) assert.equal(rubComma.minorUnits, 125050n);
	});

	it("4. useFamilyTopupMutation sends exact minorUnits and formats toasts for KWD/JPY/UZS/RUB", async () => {
		const capturedPayloads: Array<Record<string, unknown>> = [];
		globalThis.fetch = async (_input, init) => {
			capturedPayloads.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
			return makeJsonResponse({ success: true, data: { newBalance: "100.00" } });
		};

		const kwdRunner = createHookRunner(() =>
			useFamilyTopupMutation({
				patientId: "pat-1",
				familyData: { id: "fam-1", name: "Семья", balance: 0, headPatientId: "pat-1" },
				notifyChanged: async () => {},
				currencyCode: "KWD",
				locale: "en-KW",
			}),
		);
		kwdRunner.render({});
		kwdRunner.getResult().setTopupAmount("12.345");
		kwdRunner.rerender();
		const kwdToasts = await captureToasts(() => kwdRunner.getResult().handleExecuteTopup());
		assert.equal(capturedPayloads.length, 1);
		assert.equal(capturedPayloads[0]?.amountRub, 12.345);
		assert.equal(capturedPayloads[0]?.amountKopecks, 12345);
		assert.equal(kwdToasts[0]?.type, "success");
		assert.ok(kwdToasts[0]?.text.includes("12.345"));
		assert.equal(kwdToasts[0]?.text.includes("₽"), false);
		kwdRunner.unmount();

		const jpyRunner = createHookRunner(() =>
			useFamilyTopupMutation({
				patientId: "pat-1",
				familyData: { id: "fam-1", name: "Семья", balance: 0, headPatientId: "pat-1" },
				notifyChanged: async () => {},
				currencyCode: "JPY",
				locale: "ja-JP",
			}),
		);
		jpyRunner.render({});
		jpyRunner.getResult().setTopupAmount("1500.5");
		jpyRunner.rerender();
		const jpyToasts = await captureToasts(() => jpyRunner.getResult().handleExecuteTopup());
		assert.equal(capturedPayloads.length, 1, "Invalid JPY fractional topup must not call fetch");
		assert.equal(jpyToasts[0]?.type, "error");
		jpyRunner.unmount();

		const uzsRunner = createHookRunner(() =>
			useFamilyTopupMutation({
				patientId: "pat-1",
				familyData: { id: "fam-1", name: "Семья", balance: 0, headPatientId: "pat-1" },
				notifyChanged: async () => {},
				currencyCode: "UZS",
				locale: "uz-Latn-UZ",
			}),
		);
		uzsRunner.render({});
		uzsRunner.getResult().setTopupAmount("15000.50");
		uzsRunner.rerender();
		const uzsToasts = await captureToasts(() => uzsRunner.getResult().handleExecuteTopup());
		assert.equal(capturedPayloads.length, 2);
		assert.equal(capturedPayloads[1]?.amountRub, 15000.5);
		assert.equal(capturedPayloads[1]?.amountKopecks, 1500050);
		assert.equal(uzsToasts[0]?.type, "success");
		assert.equal(uzsToasts[0]?.text.includes("₽"), false);
		uzsRunner.unmount();
	});

	it("5. useFamilySpendMutation compares exact currency minorUnits (KWD 12.345 balance allows 12.345, rejects 12.346)", async () => {
		const capturedPayloads: Array<Record<string, unknown>> = [];
		globalThis.fetch = async (_input, init) => {
			capturedPayloads.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
			return makeJsonResponse({ success: true, data: { newBalance: "0.00" } });
		};

		const kwdRunner = createHookRunner(() =>
			useFamilySpendMutation({
				patientId: "pat-1",
				familyData: { id: "fam-1", name: "Семья", balance: 12.345, headPatientId: "pat-1" },
				familyBalanceNumeric: 12.345,
				spendingPermissions: { "pat-1": true },
				notifyChanged: async () => {},
				currencyCode: "KWD",
				locale: "en-KW",
			}),
		);
		kwdRunner.render({});
		kwdRunner.getResult().setSpendAmount("12.346");
		kwdRunner.rerender();
		const overToasts = await captureToasts(() => kwdRunner.getResult().handleExecuteSpend());
		assert.equal(capturedPayloads.length, 0, "Spending 12.346 from 12.345 KWD must fail locally");
		assert.equal(overToasts[0]?.type, "error");
		assert.ok(overToasts[0]?.text.includes("12.345"));
		assert.equal(overToasts[0]?.text.includes("₽"), false);

		kwdRunner.getResult().setSpendAmount("12.345");
		kwdRunner.rerender();
		const exactToasts = await captureToasts(() => kwdRunner.getResult().handleExecuteSpend());
		assert.equal(capturedPayloads.length, 1);
		assert.equal(capturedPayloads[0]?.amountRub, 12.345);
		assert.equal(capturedPayloads[0]?.amountKopecks, 12345);
		assert.equal(exactToasts[0]?.type, "success");
		assert.ok(exactToasts[0]?.text.includes("12.345"));
		assert.equal(exactToasts[0]?.text.includes("₽"), false);
		kwdRunner.unmount();

		const jpyRunner = createHookRunner(() =>
			useFamilySpendMutation({
				patientId: "pat-1",
				familyData: { id: "fam-1", name: "Семья", balance: 5000, headPatientId: "pat-1" },
				familyBalanceNumeric: 5000,
				spendingPermissions: { "pat-1": true },
				notifyChanged: async () => {},
				currencyCode: "JPY",
				locale: "ja-JP",
			}),
		);
		jpyRunner.render({});
		jpyRunner.getResult().setSpendAmount("1500.5");
		jpyRunner.rerender();
		const jpyToasts = await captureToasts(() => jpyRunner.getResult().handleExecuteSpend());
		assert.equal(capturedPayloads.length, 1, "Invalid JPY fractional spend must not call fetch");
		assert.equal(jpyToasts[0]?.type, "error");
		jpyRunner.unmount();

		const uzsRunner = createHookRunner(() =>
			useFamilySpendMutation({
				patientId: "pat-1",
				familyData: { id: "fam-1", name: "Семья", balance: 20000, headPatientId: "pat-1" },
				familyBalanceNumeric: 20000,
				spendingPermissions: { "pat-1": true },
				notifyChanged: async () => {},
				currencyCode: "UZS",
				locale: "uz-Latn-UZ",
			}),
		);
		uzsRunner.render({});
		uzsRunner.getResult().setSpendAmount("15000.50");
		uzsRunner.rerender();
		const uzsToasts = await captureToasts(() => uzsRunner.getResult().handleExecuteSpend());
		assert.equal(capturedPayloads.length, 2);
		assert.equal(capturedPayloads[1]?.amountRub, 15000.5);
		assert.equal(capturedPayloads[1]?.amountKopecks, 1500050);
		assert.equal(uzsToasts[0]?.type, "success");
		assert.equal(uzsToasts[0]?.text.includes("₽"), false);
		uzsRunner.unmount();
	});
});

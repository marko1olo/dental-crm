/**
 * silentZeroFinalZero34To06G.test.ts — 6Г мутационный тест финального обнуления
 * `silent-number-zero-fallback` (34 → 0) по всему монорепозиторию.
 *
 * Все проверки вызывают реальные боевые функции (0 source-grep, 0 phantom-no-sut).
 * Тест обязан упасть при возврате `Number(x) || 0`, `parseInt(x, 10) || 0`,
 * тихого `0` на битой SVG-геометрии, поломке полночи `"00:30"` или Soft Negative Stock (`-3`).
 */

import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { PatientInsight, TelephonyPatientLike, TreatmentPlanItem } from "@dental/shared";
import { clientLogger } from "../services/logging/clientLogger";
import {
	useShiftFinancialSummary,
	type ShiftFinancialSummary,
	type ShiftPaymentItem,
} from "../components/shift/useShiftFinancialSummary";
import {
	useShiftRealtimeTelemetry,
	type ShiftRealtimeTelemetry,
} from "../components/shift/useShiftRealtimeTelemetry";
import { CashShiftRevenueAndCashPanel } from "../components/shift/cashShiftClosing/CashShiftRevenueAndCashPanel";
import { DoctorShiftCloseReconciliationCard } from "../components/shift/doctorShiftClose/DoctorShiftCloseReconciliationCard";
import { DoctorShiftCompensationInputs } from "../components/shift/doctorShiftClose/DoctorShiftCompensationInputs";
import { MobileShiftCashInSheet } from "../components/shift/mobileCockpit/MobileShiftCashInSheet";
import { ShiftDrawerActions } from "../components/shift/studio/ShiftDrawerActions";
import { ChairsidePriceEditor } from "../components/visit/ChairsidePriceEditor";
import {
	parseBillingServicesList,
	parseSingleBillingItem,
} from "../components/visit/billing/billingEventItemParser";
import { renderBarValueLabel } from "../components/ui/charts/rechartsShared";
import { ClinicalAutonomySection } from "../features/settings-onboarding/sections/clinical/ClinicalAutonomySection";
import {
	getSafeAreaInsets,
	parseCssInsetPx,
} from "../native/mobile/deviceAndNetworkBridge";
import {
	resolvePipelineCardDiscountKopecks,
	resolvePipelineCardNetKopecks,
} from "../pages/coordinator/pipeline/types";
import { mapMarketingAttributionToLiveSpends } from "../pages/marketingDashboardModules/useMarketingLiveSpends";
import { normalizePublicBudgetPayload } from "../pages/public/budgetSign/publicBudgetClient";
import {
	enqueueOfflinePatientBooking,
	flushOfflinePatientBookings,
	parseOfflineBookingTime,
	removeQueuedOfflinePatientBooking,
} from "../pwa/patientOfflineStorage";
import {
	calculatePatientFinancialStatus,
	resolvePatientActiveTreatmentPlan,
} from "../store/telephonyModules/telephonyCallSessionEngine";
import { countInventoryDeficitItems } from "../workspaceShellModules/WorkspaceSidebar";

function captureHook<T>(hookFn: () => T): T {
	let captured: T | undefined;
	const Harness: React.FC = () => {
		captured = hookFn();
		return null;
	};
	renderToStaticMarkup(React.createElement(Harness));
	if (captured === undefined) {
		throw new Error("Hook did not execute during SSR harness render");
	}
	return captured;
}

function fromJson<T>(obj: Record<string, unknown>): T {
	return JSON.parse(JSON.stringify(obj));
}

const originalFetch = globalThis.fetch;

describe("6G Final Zero: silent-number-zero-fallback (34 → 0)", () => {
	beforeEach(() => {
		clientLogger.clearLogs();
	});

	afterEach(() => {
		globalThis.fetch = originalFetch;
		clientLogger.clearLogs();
	});

	it("1. useShiftFinancialSummary: парсит пробелы, NBSP и запятые в копейках и логирует битые поля", () => {
		const payments: ShiftPaymentItem[] = [
			{ id: "p-1", status: "paid", paidAt: "2026-12-24T10:00:00Z", amountRub: "15 000,50", paymentMethod: "cash" },
			{ id: "p-2", status: "completed", paidAt: "2026-12-24T11:00:00Z", amountRub: "1\u00A0250,25", paymentMethod: "sbp" },
			{ id: "p-3", status: "paid", paidAt: "2026-12-24T12:00:00Z", amountRub: "abc", paymentMethod: "card" },
		];
		const summary: ShiftFinancialSummary = captureHook(() =>
			useShiftFinancialSummary({
				todayAppointments: [
					{ id: "a-1", status: "completed", priceRub: "2\u202F500,50", patientFullName: "Иванов И.И." },
					{ id: "a-2", status: "planned", costRub: "4 000,25", patientFullName: "Петров П.П." },
					{ id: "a-3", status: "completed", priceRub: "bad-price" },
				],
				payments,
				staffById: new Map(),
				patientsById: new Map(),
				todayIso: "2026-12-24",
				doctorCommissionPct: 30,
			}),
		);

		assert.equal(summary.directPaymentsRub, 16250.75);
		assert.equal(summary.cashBreakdown.cashRub, 15000.5);
		assert.equal(summary.cashBreakdown.sbpRub, 1250.25);
		assert.equal(summary.cashBreakdown.cardRub, 0);
		assert.equal(summary.appointmentBilledRub, 2500.5);
		assert.equal(summary.plannedRevenueRub, 6500.75);
		assert.ok(clientLogger.getLogs().some((l) => l.level === "WARN" && l.message.includes("useShiftFinancialSummary")));
	});

	it("2. useShiftRealtimeTelemetry: строго парсит цену, логирует мусор и не подставляет фантомного 'Пациент'", () => {
		const telemetry: ShiftRealtimeTelemetry = captureHook(() =>
			useShiftRealtimeTelemetry({
				todayAppointments: [
					{ id: "t-1", status: "completed", priceRub: "4 500,50", patientFullName: "Соколова А.А." },
					{ id: "t-2", status: "waiting", priceRub: "broken" },
				],
				patientsById: new Map(),
				todayIso: "2026-12-24",
			}),
		);

		assert.equal(telemetry.mobileAppointments[0]?.priceRub, 4500.5);
		assert.equal(telemetry.mobileAppointments[0]?.patientName, "Соколова А.А.");
		assert.equal(telemetry.mobileAppointments[1]?.priceRub, 0);
		assert.equal(telemetry.mobileAppointments[1]?.patientName, "");
		assert.ok(clientLogger.getLogs().some((l) => l.level === "WARN" && l.message.includes("useShiftRealtimeTelemetry")));
	});

	it("3. billingEventItemParser: парсит пробелы/NBSP/запятую для цены, скидки и ЗТЛ", () => {
		const list = parseBillingServicesList([
			{
				id: "b-1",
				title: "Коронка ZrO2",
				unitPriceRub: "15 000,50",
				discountPercent: "12,5",
				discountRub: "1\u00A0500,25",
				labCostRub: "7\u202F500",
				quantity: "2",
			},
			{
				id: "b-bad",
				title: "Осмотр",
				unitPriceRub: "abc",
				discountPercent: "oops",
				discountRub: "bad",
				quantity: "0",
			},
		]);

		assert.equal(list[0]?.unitPriceRub, 15000.5);
		assert.equal(list[0]?.discountPercent, 12.5);
		assert.equal(list[0]?.discountRub, 1500.25);
		assert.equal(list[0]?.labCostRub, 7500);
		assert.equal(list[0]?.quantity, 2);
		assert.equal(list[1]?.unitPriceRub, 0);
		assert.equal(list[1]?.discountPercent, 0);
		assert.equal(list[1]?.discountRub, 0);
		assert.equal(list[1]?.quantity, 1);

		const single = parseSingleBillingItem({
			id: "b-s1",
			title: "Гигиена",
			priceRub: "6\u00A0500,50",
			discountRub: "650,05",
		});
		assert.equal(single.unitPriceRub, 6500.5);
		assert.equal(single.discountRub, 650.05);
		assert.equal(single.discountPercent, 10);
		assert.ok(clientLogger.getLogs().some((l) => l.level === "WARN" && l.message.includes("billingEventItemParser")));
	});

	it("4. pipeline/types: resolvePipelineCardNetKopecks и discount учитывают пробелы/NBSP и приоритет копеек", () => {
		const cardFormatted = fromJson<{ netTotalRub: number; discountRub: number }>({
			netTotalRub: "15 000,50",
			discountRub: "1\u00A0250,25",
		});
		assert.equal(resolvePipelineCardNetKopecks(cardFormatted), 1500050);
		assert.equal(resolvePipelineCardDiscountKopecks(cardFormatted), 125025);

		assert.equal(
			resolvePipelineCardNetKopecks({ netTotalKopecks: 99000, netTotalRub: 1234 }),
			99000,
		);

		const cardBroken = fromJson<{ netTotalRub: number; discountRub: number }>({
			netTotalRub: "abc",
			discountRub: "NaN",
		});
		assert.equal(resolvePipelineCardNetKopecks(cardBroken), 0);
		assert.equal(resolvePipelineCardDiscountKopecks(cardBroken), 0);
		assert.ok(clientLogger.getLogs().some((l) => l.level === "WARN" && l.message.includes("pipeline/types")));
	});

	it("5. useMarketingLiveSpends: строгий разбор spentKopecks без тихого обнуления повреждённого канала", () => {
		const spends = mapMarketingAttributionToLiveSpends({
			selfBookingChannels: [
				{ key: "yandex_direct", spentKopecks: "1 500 000" },
				{ key: "gis_2", spentKopecks: "2\u00A0500\u00A0000" },
				{ key: "prodoctorov", spentKopecks: "abc" },
				{ key: "sberhealth", spentKopecks: "999999999999999999999" },
			],
			telephonyAdminFunnel: { spentKopecks: "300 000" },
		});

		assert.equal(spends.yandex_direct, 15000);
		assert.equal(spends.gis_2, 25000);
		assert.equal(spends.gis2, 25000);
		assert.equal(spends.other, 3000);
		assert.equal("prodoctorov" in spends, false);
		assert.equal("sberhealth" in spends, false);
		assert.ok(clientLogger.getLogs().some((l) => l.level === "WARN" && l.message.includes("MarketingLiveSpends")));
	});

	it("6. publicBudgetClient: normalizePublicBudgetPayload парсит price с пробелами/запятой и отсекает отрицательное/мусор", () => {
		const payload = normalizePublicBudgetPayload({
			token: "tok-1",
			clinicName: "ДЕНТЕ",
			items: [
				{ id: "i-1", title: "Лечение кариеса", price: "15 000,50", quantity: 1 },
				{ id: "i-2", title: "Скидка", price: "-500", quantity: 1 },
				{ id: "i-3", title: "Повреждено", price: "abc", quantity: 1 },
			],
		});

		assert.ok(payload !== null);
		assert.equal(payload.items[0]?.priceKopecks, 1500050);
		assert.equal(payload.items[1]?.priceKopecks, 0);
		assert.equal(payload.items[2]?.priceKopecks, 0);
		assert.ok(clientLogger.getLogs().some((l) => l.level === "WARN" && l.message.includes("publicBudgetClient")));
	});

	it("7. telephonyCallSessionEngine: строгий баланс и смета плана при пробелах/NBSP/запятых", () => {
		const patient = fromJson<TelephonyPatientLike>({
			id: "pat-tel-1",
			fullName: "Орлова М.В.",
			phone: "+79001112233",
			balanceRub: "-4 500,50",
		});
		const insight = fromJson<PatientInsight>({
			balanceDueRub: "1\u00A0200,50",
		});
		const fin = calculatePatientFinancialStatus(patient, insight);
		assert.equal(fin.balanceRub, -4500.5);
		assert.equal(fin.hasDebt, true);
		assert.equal(fin.debtRub, 4500.5);

		const planItems = [
			fromJson<TreatmentPlanItem>({
				id: "tp-1",
				patientId: "pat-tel-1",
				snapshotServiceName: "Имплант",
				unitPriceRub: "15 000,50",
				discountRub: "1\u00A0500,25",
				quantity: "2",
				status: "planned",
			}),
			fromJson<TreatmentPlanItem>({
				id: "tp-bad",
				patientId: "pat-tel-1",
				snapshotServiceName: "Битая позиция",
				unitPriceRub: "abc",
				discountRub: "bad",
				quantity: "bad",
				status: "planned",
			}),
		];
		const plan = resolvePatientActiveTreatmentPlan("pat-tel-1", planItems, []);
		assert.equal(plan.totalCostRub, 27000.5);
		assert.ok(clientLogger.getLogs().some((l) => l.level === "WARN" && l.message.includes("telephonyCallSessionEngine")));
	});

	it("8. WorkspaceSidebar: countInventoryDeficitItems сохраняет Soft Negative Stock (-3) и игнорирует битые значения", () => {
		const deficit = countInventoryDeficitItems([
			{ id: "inv-neg", stockQuantity: -3, criticalThreshold: "broken" },
			{ id: "inv-str-low", stockQuantity: "10,5", criticalThreshold: "12" },
			{ id: "inv-zero", stockQuantity: 0, criticalThreshold: 0 },
			{ id: "inv-ok", stockQuantity: "25", criticalThreshold: "10" },
			{ id: "inv-bad-stock", stockQuantity: "abc", criticalThreshold: 5 },
			{ id: "inv-bad-thr", stockQuantity: 5, criticalThreshold: "oops" },
		]);

		assert.equal(deficit, 3);
		assert.ok(clientLogger.getLogs().some((l) => l.level === "WARN" && l.message.includes("WorkspaceSidebar")));
	});

	it("9. patientOfflineStorage: сохраняет полночь '00:30' и отклоняет битое время вместо подмены '10:00'", async () => {
		assert.deepEqual(parseOfflineBookingTime("00:30"), { hours: 0, minutes: 30 });
		assert.deepEqual(parseOfflineBookingTime("23:59"), { hours: 23, minutes: 59 });
		assert.equal(parseOfflineBookingTime("24:00"), null);
		assert.equal(parseOfflineBookingTime("15:60"), null);
		assert.equal(parseOfflineBookingTime("15:xx"), null);
		assert.equal(parseOfflineBookingTime(""), null);

		const store = new Map<string, string>();
		const prevLs = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			writable: true,
			value: {
				getItem: (k: string) => store.get(k) ?? null,
				setItem: (k: string, v: string) => { store.set(k, v); },
				removeItem: (k: string) => { store.delete(k); },
				clear: () => { store.clear(); },
			},
		});

		let fetchCalls = 0;
		globalThis.fetch = (async () => {
			fetchCalls += 1;
			return new Response("{}", { status: 200 });
		}) as typeof fetch;

		const badId = "offline-bad-time-6g";
		try {
			await enqueueOfflinePatientBooking({
				id: badId,
				patientFullName: "Тест Пациент",
				patientPhone: "+79001112233",
				branchId: "org-1",
				doctorId: "doc-1",
				doctorName: "Врач",
				serviceId: "srv-1",
				serviceTitle: "Осмотр",
				dateIso: "2026-12-25",
				slotId: "slot-bad",
				timeRu: "15:99",
				consentPersonalData152Fz: true,
			});
			const res = await flushOfflinePatientBookings();
			assert.equal(res.successCount, 0);
			assert.equal(res.failedCount, 1);
			assert.equal(fetchCalls, 0);
		} finally {
			await removeQueuedOfflinePatientBooking(badId);
			if (prevLs) {
				Object.defineProperty(globalThis, "localStorage", prevLs);
			} else {
				Reflect.deleteProperty(globalThis, "localStorage");
			}
		}
	});

	it("10. deviceAndNetworkBridge: строго парсит CSS-пиксели safe-area insets", () => {
		assert.equal(parseCssInsetPx("44px"), 44);
		assert.equal(parseCssInsetPx(" 34.6px "), 35);
		assert.equal(parseCssInsetPx("0"), 0);
		assert.equal(parseCssInsetPx("-10px"), null);
		assert.equal(parseCssInsetPx("12em"), null);
		assert.equal(parseCssInsetPx("abc"), null);
		assert.equal(parseCssInsetPx(""), null);

		const prevWin = Object.getOwnPropertyDescriptor(globalThis, "window");
		const prevDoc = Object.getOwnPropertyDescriptor(globalThis, "document");
		const prevGcs = Object.getOwnPropertyDescriptor(globalThis, "getComputedStyle");
		const cssVars: Record<string, string> = {
			"--sat": "47px",
			"--sab": "34px",
			"--sal": "abc",
			"--sar": "0px",
		};
		Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value: {} });
		Object.defineProperty(globalThis, "document", { configurable: true, writable: true, value: { documentElement: {} } });
		Object.defineProperty(globalThis, "getComputedStyle", {
			configurable: true,
			writable: true,
			value: () => ({ getPropertyValue: (prop: string) => cssVars[prop] ?? "" }),
		});
		try {
			const insets = getSafeAreaInsets();
			assert.deepEqual(insets, { top: 47, bottom: 34, left: 0, right: 0 });
		} finally {
			if (prevWin) Object.defineProperty(globalThis, "window", prevWin);
			else Reflect.deleteProperty(globalThis, "window");
			if (prevDoc) Object.defineProperty(globalThis, "document", prevDoc);
			else Reflect.deleteProperty(globalThis, "document");
			if (prevGcs) Object.defineProperty(globalThis, "getComputedStyle", prevGcs);
			else Reflect.deleteProperty(globalThis, "getComputedStyle");
		}
	});

	it("11. rechartsShared: renderBarValueLabel возвращает null при NaN/Infinity/<=0 ширине или высоте", () => {
		assert.equal(
			renderBarValueLabel({ x: 10, y: 20, width: Number.NaN, height: 50, value: 150000 }, false, "kopecks", 11),
			null,
		);
		assert.equal(
			renderBarValueLabel({ x: 10, y: 20, width: 40, height: Number.POSITIVE_INFINITY, value: 150000 }, false, "kopecks", 11),
			null,
		);
		assert.equal(
			renderBarValueLabel({ x: 10, y: 20, width: 0, height: 50, value: 150000 }, false, "kopecks", 11),
			null,
		);
		assert.equal(
			renderBarValueLabel({ x: 10, y: 20, width: 40, height: 0, value: 150000 }, false, "kopecks", 11),
			null,
		);
		const validEl = renderBarValueLabel(
			{ x: 10, y: 20, width: 48, height: 60, value: 150000 },
			false,
			"kopecks",
			11,
		);
		assert.ok(validEl !== null);
		const markup = renderToStaticMarkup(React.createElement("svg", null, validEl));
		assert.ok(markup.includes("<text"));
	});

	it("12. Формы ввода смены, цены и настроек используют type='text' inputMode='decimal'/'numeric' без type='number'", () => {
		const qc = new QueryClient();
		const noop = () => {};
		const fragments = [
			renderToStaticMarkup(
				React.createElement(CashShiftRevenueAndCashPanel, {
					hasOpenShift: true,
					netRevenueRub: 10000,
					initialChangeFundRub: 2000,
					totalReturnRub: 0,
					totalInsuranceRub: 0,
					totalCashRevenue: 10000,
					totalCardRevenue: 0,
					totalSbpRevenue: 0,
					totalAdvanceOffset: 0,
					expectedCashInDrawer: 12000,
					countedCashRub: 12000,
					onCountedCashChange: noop,
					isCashMatched: true,
					discrepancyRub: 0,
					isTerminalReconciled: true,
					onToggleTerminalReconciled: noop,
					hasRealAcquiringData: false,
					acquiringReport: {
						totalTerminalRub: 0,
						totalFiscalRub: 0,
						totalDiffRub: 0,
						isExactMatch: true,
						hasDiscrepancies: false,
						rows: [],
					},
					encashmentOption: "retain_change",
					onEncashmentOptionChange: noop,
					changeFundRetainRub: 2000,
					onChangeFundRetainChange: noop,
					printZReport: true,
					onPrintZReportChange: noop,
				}),
			),
			renderToStaticMarkup(
				React.createElement(DoctorShiftCloseReconciliationCard, {
					cashRub: 5000,
					countedCashRub: 5000,
					onSetCountedCashRub: noop,
					cashboxName: "Касса 1",
					printZReport: true,
					onSetPrintZReport: noop,
					printShiftSummary: true,
					onSetPrintShiftSummary: noop,
				}),
			),
			renderToStaticMarkup(
				React.createElement(DoctorShiftCompensationInputs, {
					compensationModel: "piece_rate",
					commissionPct: 30,
					onSetCommissionPct: noop,
					labDeductionsRub: 1000,
					onSetLabDeductionsRub: noop,
					fixedRentRub: 5000,
					onSetFixedRentRub: noop,
					baseSalaryRub: 2000,
					onSetBaseSalaryRub: noop,
				}),
			),
			renderToStaticMarkup(
				React.createElement(MobileShiftCashInSheet, {
					isOpen: true,
					onClose: noop,
					cashInAmount: 3000,
					setCashInAmount: noop,
					cashInReason: "Разменная монета на начало смены",
					setCashInReason: noop,
					isSubmittingCashIn: false,
					handleConfirmCashIn: noop,
				}),
			),
			renderToStaticMarkup(
				React.createElement(ShiftDrawerActions, {
					expectedCashInDrawerKop: 500000,
					countedCashRub: 5000,
					setCountedCashRub: noop,
					cashDiscrepancyKop: 0,
					isCashMatched: true,
					cardRevenueKop: 0,
					isTerminalReconciled: true,
					setIsTerminalReconciled: noop,
					encashmentOption: "retain_change",
					setEncashmentOption: noop,
					retainedChangeRub: 2000,
					setRetainedChangeRub: noop,
					printZReport: true,
					setPrintZReport: noop,
				}),
			),
			renderToStaticMarkup(
				React.createElement(ChairsidePriceEditor, {
					item: {
						id: "svc-1",
						code804n: "A16.07.001",
						title: "Осмотр",
						quantity: 1,
						unitPriceRub: 3500,
					},
					onQuantityChange: noop,
					onStepPrice: noop,
					onPriceChange: noop,
				}),
			),
		];

		for (const html of fragments) {
			assert.equal(html.includes('type="number"'), false, "Monetary draft input must not use type='number'");
			assert.equal(html.includes('inputMode="decimal"') || html.includes('inputmode="decimal"'), true);
		}

		const clinicalHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(ClinicalAutonomySection),
			),
		);
		assert.equal(clinicalHtml.includes('inputMode="numeric"') || clinicalHtml.includes('inputmode="numeric"'), true);
	});
});

/**
 * batch471DoctorWalletParity6G.test.tsx
 *
 * 6G SSR + transport contract tests for Doctor Piece-Rate Wallet B460/B471 fields:
 * 1. Empty refunds / normal 13% NDFL / unpaidOrdersCount === 0 => 0px noise.
 * 2. Non-empty stornoItems + deduplicated refundDeductions + unmatched extra refund
 *    render exact formatKopecksToRub values with zero duplicates and zero dev jargon.
 * 3. Progressive 5-tier NDFL (> 2.4M YTD) renders only active non-zero tiers via formatKopecksToRub.
 * 4. unpaidOrdersCount > 0 shows calm Russian hint with pluralization and exact unpaidAmountKop.
 * 5. solo_doctor hides refunds/NDFL payroll blocks; self_employed hides progressive NDFL.
 * 6. fetchDoctorMyEarnings preserves valid B460/B471 fields, tolerates legacy payloads,
 *    and rejects malformed stornoItems / ndflBreakdownByRateKop shapes.
 * 7. ReconciliationModal reflects refund clawback and progressive NDFL only when non-zero.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { formatKopecksToRub } from "@dental/shared";
import {
	ReconciliationModal,
	WalletAdjustmentsSection,
	WalletKpiLedger,
	type EarningsDataState,
} from "../components/doctor/pieceRateWallet/index.js";
import { fetchDoctorMyEarnings } from "../services/doctorWorkbenchApi.js";

const originalFetch = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = originalFetch;
});

function cleanText(html: string): string {
	return html.replace(/<!--.*?-->/g, "").replace(/\u00a0/g, " ").replace(/\s+/g, " ");
}

function normRub(kopecks: number): string {
	return formatKopecksToRub(kopecks)
		.replace(/\u00a0/g, " ")
		.replace(/,00(?= ₽)/, "");
}

function makeEarningsFixture(
	overrides?: Partial<EarningsDataState> & {
		summary?: Partial<EarningsDataState["summary"]>;
	},
): EarningsDataState {
	const baseSummary: EarningsDataState["summary"] = {
		totalGrossRevenueRub: 10000,
		totalGrossRevenueKop: 1_000_000,
		totalLabDeductionsRub: 0,
		totalLabDeductionsKop: 0,
		totalMaterialDeductionsRub: 0,
		totalMaterialDeductionsKop: 0,
		netBaseRevenueRub: 10000,
		netBaseRevenueKop: 1_000_000,
		totalDoctorEarnedRub: 3000,
		totalDoctorEarnedKop: 300_000,
		averageCommissionPercent: 30,
		completedAppointmentsCount: 1,
		inChairAppointmentsCount: 0,
		totalAppointmentsCount: 1,
		totalServicesCount: 1,
		paidAmountRub: 10000,
		paidAmountKop: 1_000_000,
		unpaidAmountRub: 0,
		unpaidAmountKop: 0,
		unpaidOrdersCount: 0,
		paymentReconciliationStatus: "fully_reconciled",
		taxRegime: "employee",
		payoutModel: "percentage",
		totalRefundDeductionsKop: 0,
		totalRefundClawbackKop: 0,
		refundDeductionsCount: 0,
		cumulativeYtdGrossKop: 50_000_000,
		ndflTaxKop: 39_000,
		isProgressiveTaxApplied: false,
		ndflBreakdownByRateKop: {
			rate13Kop: 39_000,
			rate15Kop: 0,
			rate18Kop: 0,
			rate20Kop: 0,
			rate22Kop: 0,
		},
	};
	return {
		doctorId: "01945000-0000-7000-8000-000000000001",
		doctorName: "Соколов Андрей Викторович",
		doctorSpecialty: "Терапевт",
		period: { from: "2026-10-10", to: "2026-10-10", date: "2026-10-10" },
		specialtyBreakdown: [],
		appointments: [],
		stornoItems: [],
		refundDeductions: [],
		formulaExplanationRu: "Начислено = (Выручка − ЗТЛ − Материалы) × Ставка врача",
		...overrides,
		summary: {
			...baseSummary,
			...overrides?.summary,
		},
	};
}

describe("Batch471 — Doctor Piece-Rate Wallet B460/B471 UI Parity (6G)", () => {
	it("1. Day-1 / clean shift with empty refunds, standard 13% NDFL, and 0 unpaid renders 0px noise", () => {
		const clean = makeEarningsFixture();
		const adjHtml = renderToStaticMarkup(
			React.createElement(WalletAdjustmentsSection, { data: clean, isSoloDoctor: false }),
		);
		assert.equal(adjHtml, "", "WalletAdjustmentsSection must render empty markup when clean");

		const kpiHtml = cleanText(
			renderToStaticMarkup(
				React.createElement(WalletKpiLedger, {
					data: clean,
					isReconciledConfirmed: false,
					isSoloDoctor: false,
				}),
			),
		);
		assert.equal(kpiHtml.includes("dpr-refunds-storno-section"), false);
		assert.equal(kpiHtml.includes("dpr-ndfl-breakdown"), false);
		assert.equal(kpiHtml.includes("kpi-unpaid-orders-hint"), false);
		assert.equal(kpiHtml.includes("Возвратов: 0"), false);
		assert.equal(kpiHtml.includes("Не оплачено в кассе"), false);
	});

	it("2. Non-empty stornoItems + deduplicated refundDeductions + unmatched refund render via formatKopecksToRub without duplicates", () => {
		const data = makeEarningsFixture({
			summary: {
				totalRefundDeductionsKop: 650_000,
				totalRefundClawbackKop: 140_000,
				refundDeductionsCount: 2,
			},
			stornoItems: [
				{
					id: "storno-1",
					serviceId: "srv-ortho-1",
					dateIso: "2026-10-15",
					serviceNameRu: "Коронка керамическая (частично)",
					receiptNumber: "FD-B471-1",
					reasonRu: "Частичный возврат пациенту",
					refundedGrossKop: 400_000,
					stornoCommissionKop: 140_000,
					labelRu: "Сторно комиссии: Возврат по чеку №FD-B471-1 (-1 400 ₽)",
				},
			],
			refundDeductions: [
				{
					// Duplicate of storno-1 by serviceId/receiptNumber -> must NOT render twice!
					serviceId: "srv-ortho-1",
					receiptNumber: "FD-B471-1",
					serviceNameRu: "Дубль возврата",
					refundedGrossKop: 400_000,
					dateIso: "2026-10-15",
				},
				{
					// Distinct unmatched refund -> must render once!
					serviceId: "pay-unmatched-2",
					receiptNumber: "б/н",
					serviceNameRu: "Возврат по ранее оплаченному счёту",
					reasonRu: "Отказ от услуги",
					refundedGrossKop: 250_000,
					dateIso: "2026-10-16",
				},
			],
		});

		const html = cleanText(
			renderToStaticMarkup(
				React.createElement(WalletAdjustmentsSection, { data, isSoloDoctor: false }),
			),
		);
		assert.ok(html.includes('data-testid="dpr-refunds-storno-section"'));
		assert.equal((html.match(/data-testid="dpr-storno-item-row"/g) ?? []).length, 1);
		assert.equal((html.match(/data-testid="dpr-refund-deduction-row"/g) ?? []).length, 1);
		assert.equal(html.includes("Дубль возврата"), false, "Must deduplicate refund already present in stornoItems");
		assert.ok(html.includes("Коронка керамическая (частично)"));
		assert.ok(html.includes("15.10.2026"));
		assert.ok(html.includes("Чек №FD-B471-1"));
		assert.ok(html.includes(normRub(650_000)));
		assert.ok(html.includes(normRub(400_000)));
		assert.ok(html.includes(normRub(250_000)));
		assert.ok(html.includes(normRub(140_000)));
		assert.equal(html.includes("Чек №б/н"), false, "Must suppress noisy б/н receipt label");
		assert.equal(/\bAPI\b|\bUUID\b|54-ФЗ|176-ФЗ|ст\.\s*224|\.\.\./i.test(html), false);
	});

	it("3. Progressive 5-tier NDFL (> 2.4M YTD) renders active non-zero tiers via formatKopecksToRub and hides zero tiers", () => {
		const data = makeEarningsFixture({
			summary: {
				cumulativeYtdGrossKop: 550_000_000,
				ndflTaxKop: 98_500,
				isProgressiveTaxApplied: true,
				ndflBreakdownByRateKop: {
					rate13Kop: 0,
					rate15Kop: 30_000,
					rate18Kop: 25_000,
					rate20Kop: 21_500,
					rate22Kop: 22_000,
				},
			},
		});

		const html = cleanText(
			renderToStaticMarkup(
				React.createElement(WalletAdjustmentsSection, { data, isSoloDoctor: false }),
			),
		);
		assert.ok(html.includes('data-testid="dpr-ndfl-breakdown"'));
		assert.equal(html.includes('data-testid="dpr-ndfl-tier-13"'), false, "Zero-value 13% tier must be hidden");
		assert.ok(html.includes('data-testid="dpr-ndfl-tier-15"'));
		assert.ok(html.includes('data-testid="dpr-ndfl-tier-18"'));
		assert.ok(html.includes('data-testid="dpr-ndfl-tier-20"'));
		assert.ok(html.includes('data-testid="dpr-ndfl-tier-22"'));
		assert.ok(html.includes(normRub(550_000_000)));
		assert.ok(html.includes(normRub(98_500)));
		assert.ok(html.includes(normRub(30_000)));
		assert.ok(html.includes(normRub(25_000)));
		assert.ok(html.includes(normRub(21_500)));
		assert.ok(html.includes(normRub(22_000)));
		assert.equal(/\bAPI\b|\bUUID\b|176-ФЗ|ст\.\s*224|\.\.\./i.test(html), false);
	});

	it("4. unpaidOrdersCount renders calm hint with exact pluralization and formatKopecksToRub", () => {
		for (const [count, word, amountKop] of [
			[1, "услуга", 250_000],
			[2, "услуги", 500_000],
			[5, "услуг", 1_250_000],
		] as const) {
			const html = cleanText(
				renderToStaticMarkup(
					React.createElement(WalletKpiLedger, {
						data: makeEarningsFixture({
							summary: {
								unpaidOrdersCount: count,
								unpaidAmountKop: amountKop,
								paymentReconciliationStatus: "pending_cashier",
							},
						}),
						isReconciledConfirmed: false,
						isSoloDoctor: false,
					}),
				),
			);
			assert.ok(html.includes('data-testid="kpi-unpaid-orders-hint"'));
			assert.ok(html.includes(`Не оплачено в кассе: ${count} ${word}</span><span aria-hidden="true">·</span>`));
			assert.ok(html.includes(normRub(amountKop)));
		}
	});

	it("5. solo_doctor hides refunds & NDFL tiers; self_employed hides progressive NDFL", () => {
		const richData = makeEarningsFixture({
			stornoItems: [
				{
					id: "storno-s1",
					dateIso: "2026-10-15",
					serviceNameRu: "Пломба",
					receiptNumber: "R-1",
					reasonRu: "Возврат",
					refundedGrossKop: 100_000,
					stornoCommissionKop: 30_000,
					labelRu: "Сторно",
				},
			],
			summary: {
				totalRefundDeductionsKop: 100_000,
				totalRefundClawbackKop: 30_000,
				isProgressiveTaxApplied: true,
				ndflTaxKop: 45_000,
				ndflBreakdownByRateKop: {
					rate13Kop: 0,
					rate15Kop: 45_000,
					rate18Kop: 0,
					rate20Kop: 0,
					rate22Kop: 0,
				},
				unpaidOrdersCount: 1,
				unpaidAmountKop: 200_000,
			},
		});

		const soloAdj = renderToStaticMarkup(
			React.createElement(WalletAdjustmentsSection, { data: richData, isSoloDoctor: true }),
		);
		assert.equal(soloAdj, "", "solo_doctor must see 0px payroll refunds/NDFL breakdown");

		const soloKpi = cleanText(
			renderToStaticMarkup(
				React.createElement(WalletKpiLedger, {
					data: richData,
					isReconciledConfirmed: false,
					isSoloDoctor: true,
				}),
			),
		);
		assert.ok(soloKpi.includes(`Не оплачено в кассе: 1 услуга</span><span aria-hidden="true">·</span>`));
		assert.ok(soloKpi.includes(normRub(200_000)));
		assert.equal(soloKpi.includes("kpi-chair-rental-hint"), false);
		assert.equal(soloKpi.includes("kpi-net-payout-hint"), false);

		const selfEmpHtml = renderToStaticMarkup(
			React.createElement(WalletAdjustmentsSection, {
				data: {
					...richData,
					summary: { ...richData.summary, taxRegime: "self_employed" },
				},
				isSoloDoctor: false,
			}),
		);
		assert.ok(selfEmpHtml.includes('data-testid="dpr-refunds-storno-section"'));
		assert.equal(selfEmpHtml.includes('data-testid="dpr-ndfl-breakdown"'), false);
	});

	it("6. ReconciliationModal displays refund clawback and progressive NDFL only when non-zero", () => {
		const cleanModal = cleanText(
			renderToStaticMarkup(
				React.createElement(ReconciliationModal, {
					isOpen: true,
					selectedDate: "2026-10-15",
					data: makeEarningsFixture(),
					onClose: () => {},
					onConfirm: () => {},
				}),
			),
		);
		assert.equal(cleanModal.includes("Удержано по возвратам"), false);
		assert.equal(cleanModal.includes("НДФЛ (прогрессивная шкала)"), false);

		const dirtyModal = cleanText(
			renderToStaticMarkup(
				React.createElement(ReconciliationModal, {
					isOpen: true,
					selectedDate: "2026-10-15",
					data: makeEarningsFixture({
						summary: {
							totalRefundClawbackKop: 140_000,
							isProgressiveTaxApplied: true,
							ndflTaxKop: 37_500,
						},
					}),
					onClose: () => {},
					onConfirm: () => {},
				}),
			),
		);
		assert.ok(dirtyModal.includes("Удержано по возвратам:"));
		assert.ok(dirtyModal.includes(normRub(140_000)));
		assert.ok(dirtyModal.includes("НДФЛ (прогрессивная шкала):"));
		assert.ok(dirtyModal.includes(normRub(37_500)));
	});

	it("6b. WalletKpiLedger and ReconciliationModal show chairRentalKop, priorDebtDeductedKop, and netPayoutToDoctorKop only when present", () => {
		const rentalData = makeEarningsFixture({
			summary: {
				payoutModel: "chair_rental",
				chairRentalKop: 250_000,
				priorDebtDeductedKop: 50_000,
				netPayoutToDoctorKop: 200_000,
			},
		});
		const kpiHtml = cleanText(
			renderToStaticMarkup(
				React.createElement(WalletKpiLedger, {
					data: rentalData,
					isReconciledConfirmed: false,
					isSoloDoctor: false,
				}),
			),
		);
		assert.ok(kpiHtml.includes('data-testid="kpi-chair-rental-hint"'));
		assert.ok(kpiHtml.includes(normRub(250_000)));
		assert.ok(kpiHtml.includes("Удержан долг прошлых смен:"));
		assert.ok(kpiHtml.includes(normRub(50_000)));
		assert.ok(kpiHtml.includes('data-testid="kpi-net-payout-hint"'));
		assert.ok(kpiHtml.includes("На руки:"));
		assert.ok(kpiHtml.includes(normRub(200_000)));

		const modalHtml = cleanText(
			renderToStaticMarkup(
				React.createElement(ReconciliationModal, {
					isOpen: true,
					selectedDate: "2026-10-15",
					data: rentalData,
					onClose: () => {},
					onConfirm: () => {},
				}),
			),
		);
		assert.ok(modalHtml.includes("Аренда кресла:"));
		assert.ok(modalHtml.includes("Удержан долг прошлых смен:"));
		assert.ok(modalHtml.includes("К выплате на руки:"));
		assert.ok(modalHtml.includes(normRub(200_000)));
	});

	it("7. fetchDoctorMyEarnings preserves B460/B471 fields and rejects malformed arrays/objects", async () => {
		const validPayload = makeEarningsFixture({
			summary: {
				unpaidOrdersCount: 2,
				isProgressiveTaxApplied: true,
				ndflBreakdownByRateKop: {
					rate13Kop: 0,
					rate15Kop: 30_000,
					rate18Kop: 0,
					rate20Kop: 0,
					rate22Kop: 0,
				},
			},
			stornoItems: [
				{
					id: "storno-api-1",
					dateIso: "2026-10-15",
					serviceNameRu: "Пломба",
					receiptNumber: "R-10",
					reasonRu: "Возврат",
					refundedGrossKop: 100_000,
					stornoCommissionKop: 30_000,
					labelRu: "Сторно",
				},
			],
		});
		globalThis.fetch = async () =>
			new Response(JSON.stringify(validPayload), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		const parsed = await fetchDoctorMyEarnings({
			doctorId: "01945000-0000-7000-8000-000000000001",
			date: "2026-10-15",
			identSalaryModel: "net_proportional_discount",
			cashAdvancePolicy: "proportional",
		});
		assert.equal(parsed.summary.unpaidOrdersCount, 2);
		assert.equal(parsed.summary.isProgressiveTaxApplied, true);
		assert.equal(parsed.stornoItems?.length, 1);

		globalThis.fetch = async () =>
			new Response(
				JSON.stringify({ ...validPayload, stornoItems: "not-an-array" }),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		await assert.rejects(() =>
			fetchDoctorMyEarnings({
				doctorId: "01945000-0000-7000-8000-000000000001",
				date: "2026-10-15",
				identSalaryModel: "net_proportional_discount",
				cashAdvancePolicy: "proportional",
			}),
		);

		globalThis.fetch = async () =>
			new Response(
				JSON.stringify({ ...validPayload, ndflBreakdownByRateKop: { rate13Kop: "bad" } }),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		await assert.rejects(() =>
			fetchDoctorMyEarnings({
				doctorId: "01945000-0000-7000-8000-000000000001",
				date: "2026-10-15",
				identSalaryModel: "net_proportional_discount",
				cashAdvancePolicy: "proportional",
			}),
		);
	});
});

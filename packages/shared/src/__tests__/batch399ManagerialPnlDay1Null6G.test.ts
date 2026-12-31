/**
 * batch399ManagerialPnlDay1Null6G.test.ts
 *
 * 6G unit & boundary suite for honest Day 1 Managerial P&L (`null` instead of fake `0%` / `0 ₽`).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	calculateManagerialPnl,
	type CalculateManagerialPnlInput,
} from "../finance/managerialPnlEngine.js";

function assertNoNaNDeep(value: unknown, path = "report"): void {
	if (typeof value === "number") {
		assert.equal(Number.isFinite(value), true, `Expected finite number at ${path}, got ${String(value)}`);
		return;
	}
	if (Array.isArray(value)) {
		value.forEach((item, idx) => assertNoNaNDeep(item, `${path}[${idx}]`));
		return;
	}
	if (value !== null && typeof value === "object") {
		for (const [k, v] of Object.entries(value)) {
			assertNoNaNDeep(v, `${path}.${k}`);
		}
	}
}

describe("Batch399 — Managerial P&L Day 1 honest nullability (6G)", () => {
	it("1. Empty period (payments: [], expenses: []) returns null for undefined ratios/break-even/occupied-hour cost", () => {
		const report = calculateManagerialPnl({
			period: { from: "2026-12-01", to: "2026-12-31" },
			payments: [],
			expenses: [],
		});

		assertNoNaNDeep(report);
		assert.equal(report.grossRevenueRub, 0);
		assert.equal(report.totalExpensesRub, 0);
		assert.equal(report.netProfitRub, 0);

		assert.equal(report.grossMarginPct, null);
		assert.equal(report.ebitdaMarginPct, null);
		assert.equal(report.netMarginPct, null);

		for (const dept of report.departmentRevenue) {
			assert.equal(dept.sharePct, null, `${dept.department}.sharePct must be null`);
			assert.equal(dept.marginPct, null, `${dept.department}.marginPct must be null`);
		}
		for (const exp of report.statutoryExpenses) {
			assert.equal(exp.shareOfExpensesPct, null, `reason ${exp.reasonId} shareOfExpensesPct must be null`);
		}

		assert.equal(report.breakEven.contributionMarginRatio, null);
		assert.equal(report.breakEven.breakEvenRevenueRub, null);
		assert.equal(report.breakEven.breakEvenVisitsCount, null);
		assert.equal(report.breakEven.marginOfSafetyPct, null);
		assert.equal(report.breakEven.isBreakEvenReached, false);

		assert.equal(report.chairEconomics.totalOccupiedHours, 0);
		assert.equal(report.chairEconomics.costPerOccupiedChairHourRub, null);
	});

	it("2. Day 1 with rent 100 000 RUB and 0 payments returns netProfit=-100000, margins=null, breakEven=null", () => {
		const report = calculateManagerialPnl({
			period: { from: "2026-12-01", to: "2026-12-31" },
			payments: [],
			expenses: [{ reasonId: 12, amountRub: 100000 }],
		});

		assertNoNaNDeep(report);
		assert.equal(report.grossRevenueRub, 0);
		assert.equal(report.totalOpexRub, 100000);
		assert.equal(report.totalExpensesRub, 100000);
		assert.equal(report.netProfitRub, -100000);
		assert.equal(report.isProfitable, false);

		assert.equal(report.grossMarginPct, null);
		assert.equal(report.ebitdaMarginPct, null);
		assert.equal(report.netMarginPct, null);

		const rent = report.statutoryExpenses.find((e) => e.reasonId === 12);
		assert.equal(rent?.shareOfExpensesPct, 100);
		const lab = report.statutoryExpenses.find((e) => e.reasonId === 11);
		assert.equal(lab?.shareOfExpensesPct, 0);

		for (const dept of report.departmentRevenue) {
			assert.equal(dept.sharePct, null);
			assert.equal(dept.marginPct, null);
		}

		assert.equal(report.breakEven.fixedCostsRub, 100000);
		assert.equal(report.breakEven.contributionMarginRatio, null);
		assert.equal(report.breakEven.breakEvenRevenueRub, null);
		assert.equal(report.breakEven.breakEvenVisitsCount, null);
		assert.equal(report.breakEven.marginOfSafetyPct, null);
		assert.equal(report.breakEven.isBreakEvenReached, false);
		assert.equal(report.chairEconomics.costPerOccupiedChairHourRub, null);
	});

	it("3. Loss period with positive revenue (rev=50k, COGS=60k, OPEX=40k) returns negative margin and null break-even", () => {
		const report = calculateManagerialPnl({
			period: { from: "2026-12-01", to: "2026-12-31" },
			payments: [{ amountRub: 50000, department: "therapy", cashBoxType: "cashless" }],
			expenses: [
				{ reasonId: 4, amountRub: 60000 },
				{ reasonId: 12, amountRub: 40000 },
			],
		});

		assertNoNaNDeep(report);
		assert.equal(report.grossRevenueRub, 50000);
		assert.equal(report.totalCogsRub, 60000);
		assert.equal(report.grossProfitRub, -10000);
		assert.equal(report.grossMarginPct, -20);
		assert.equal(report.ebitdaRub, -50000);
		assert.equal(report.ebitdaMarginPct, -100);
		assert.equal(report.netProfitRub, -50000);
		assert.equal(report.netMarginPct, -100);
		assert.equal(report.isProfitable, false);

		assert.equal(report.breakEven.contributionMarginRub, -10000);
		assert.equal(report.breakEven.contributionMarginRatio, -0.2);
		assert.equal(report.breakEven.breakEvenRevenueRub, null);
		assert.equal(report.breakEven.breakEvenVisitsCount, null);
		assert.equal(report.breakEven.marginOfSafetyRub, 0);
		assert.equal(report.breakEven.marginOfSafetyPct, null);
		assert.equal(report.breakEven.isBreakEvenReached, false);
	});

	it("4. Zero-margin & tiny rounded-to-zero margin return breakEven=null (no divide-by-zero or spike)", () => {
		const zeroMargin = calculateManagerialPnl({
			period: { from: "2026-12-01", to: "2026-12-31" },
			payments: [{ amountRub: 50000, department: "therapy" }],
			expenses: [
				{ reasonId: 4, amountRub: 50000 },
				{ reasonId: 12, amountRub: 10000 },
			],
		});
		assert.equal(zeroMargin.breakEven.contributionMarginRatio, 0);
		assert.equal(zeroMargin.breakEven.breakEvenRevenueRub, null);
		assert.equal(zeroMargin.breakEven.breakEvenVisitsCount, null);
		assert.equal(zeroMargin.breakEven.marginOfSafetyPct, null);
		assert.equal(zeroMargin.breakEven.isBreakEvenReached, false);

		const tinyMargin = calculateManagerialPnl({
			period: { from: "2026-12-01", to: "2026-12-31" },
			payments: [{ amountRub: 1000000, department: "therapy" }],
			expenses: [
				{ reasonId: 4, amountRub: 999800 },
				{ reasonId: 12, amountRub: 10000 },
			],
		});
		assert.equal(tinyMargin.breakEven.contributionMarginRatio, 0);
		assert.equal(tinyMargin.breakEven.breakEvenRevenueRub, null);
		assert.equal(tinyMargin.breakEven.breakEvenVisitsCount, null);
		assert.equal(tinyMargin.breakEven.isBreakEvenReached, false);
	});

	it("5. Profitable period & zero-revenue cashBox/department boundaries preserve exact numbers", () => {
		const input: CalculateManagerialPnlInput = {
			period: { from: "2026-09-01", to: "2026-09-30" },
			payments: [
				{ amountRub: 500000, department: "therapy", cashBoxType: "cashless" },
				{ amountRub: 500000, department: "surgery", cashBoxType: "main" },
			],
			expenses: [
				{ reasonId: 1, amountRub: 300000 },
				{ reasonId: 4, amountRub: 100000 },
				{ reasonId: 12, amountRub: 200000 },
				{ reasonId: 6, amountRub: 100000 },
				{ reasonId: 2, amountRub: 60000 },
			],
		};
		const pnl = calculateManagerialPnl(input);
		assertNoNaNDeep(pnl);
		assert.equal(pnl.grossMarginPct, 60);
		assert.equal(pnl.ebitdaMarginPct, 30);
		assert.equal(pnl.netMarginPct, 24);
		assert.equal(pnl.breakEven.contributionMarginRatio, 0.6);
		assert.equal(pnl.breakEven.breakEvenRevenueRub, 600000);
		assert.equal(pnl.breakEven.breakEvenVisitsCount, 2);
		assert.equal(pnl.breakEven.marginOfSafetyPct, 40);
		assert.equal(pnl.breakEven.isBreakEvenReached, true);
		assert.equal(pnl.chairEconomics.costPerOccupiedChairHourRub, 380000);

		const therapy = pnl.departmentRevenue.find((d) => d.department === "therapy");
		const ortho = pnl.departmentRevenue.find((d) => d.department === "orthopedics");
		assert.equal(therapy?.sharePct, 50);
		assert.equal(therapy?.marginPct, 60);
		assert.equal(ortho?.sharePct, 0);
		assert.equal(ortho?.marginPct, null);

		const zeroAmtPayment = calculateManagerialPnl({
			period: { from: "2026-09-01", to: "2026-09-30" },
			payments: [{ amountRub: 0, department: "therapy", cashBoxType: "main" }],
			expenses: [],
		});
		assert.equal(zeroAmtPayment.cashBoxRevenue[0]?.sharePct, null);
		assert.equal(zeroAmtPayment.departmentRevenue.find((d) => d.department === "therapy")?.sharePct, null);
		assert.equal(zeroAmtPayment.departmentRevenue.find((d) => d.department === "therapy")?.marginPct, null);
		assert.equal(zeroAmtPayment.chairEconomics.costPerOccupiedChairHourRub, 0);

		const noFixedCosts = calculateManagerialPnl({
			period: { from: "2026-09-01", to: "2026-09-30" },
			payments: [{ amountRub: 100000, department: "therapy" }],
			expenses: [{ reasonId: 4, amountRub: 20000 }],
		});
		assert.equal(noFixedCosts.breakEven.breakEvenRevenueRub, 0);
		assert.equal(noFixedCosts.breakEven.breakEvenVisitsCount, 0);
		assert.equal(noFixedCosts.breakEven.marginOfSafetyPct, 100);
		assert.equal(noFixedCosts.breakEven.isBreakEvenReached, false);
	});

	it("6. Negative payment buckets are preserved without clamping to 0", () => {
		const negReport = calculateManagerialPnl({
			period: { from: "2026-12-01", to: "2026-12-31" },
			payments: [
				{ amountRub: 1000, department: "therapy", cashBoxType: "cashless" },
				{ amountRub: -1500, department: "therapy", cashBoxType: "main" },
			],
			expenses: [{ reasonId: 12, amountRub: 500 }],
		});
		assert.equal(negReport.grossRevenueRub, -500);
		assert.equal(negReport.ebitdaRub, -1000);
		assert.equal(negReport.netProfitRub, -1000);
		assert.equal(negReport.grossMarginPct, null);
		assert.equal(negReport.ebitdaMarginPct, null);
		assert.equal(negReport.netMarginPct, null);
		assert.equal(negReport.breakEven.contributionMarginRatio, null);
		assert.equal(negReport.breakEven.breakEvenRevenueRub, null);
		assert.equal(negReport.breakEven.isBreakEvenReached, false);
		assert.equal(negReport.isProfitable, false);
	});
});

/**
 * batch460PnlDegradedAndDay1Ui6G.test.tsx
 *
 * 6G SSR + Zod regression suite for Audit17 §1.13:
 * 1. `fetchManagerialPnl` Zod validator preserves `payrollDegraded: true | false`.
 * 2. `PnlPayrollDegradedBanner` renders calm Russian text (0 "API"/jargon) + "Повторить" action.
 * 3. `PnlMobileCards` on Day 1 (all 8 directions = 0 RUB & 0 services):
 *    - renders ZERO empty department cards (`pnl-mobile-card` not emitted for departments)
 *    - renders ONE clean `pnl-mobile-departments-empty` Empty State with Schedule / Pricelist / Cashbox links.
 * 4. `PnlMobileCards` with non-zero revenue renders normal department cards (no false empty state).
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { calculateManagerialPnl } from "@dental/shared";
import {
	PnlMobileCards,
	PnlPayrollDegradedBanner,
} from "../components/finance/pnl/dashboardModules/index.js";
import { fetchManagerialPnl } from "../lib/managerialPnlApi.js";

function cleanHtml(html: string): string {
	return html.replace(/<!--.*?-->/g, "").replace(/\u00a0/g, " ").replace(/\s+/g, " ");
}

describe("Batch460 — P&L payrollDegraded Banner & Day-1 PnlMobileCards (6G)", () => {
	it("1. PnlPayrollDegradedBanner renders calm Russian warning with retry CTA and zero dev jargon", () => {
		const html = cleanHtml(
			renderToStaticMarkup(
				React.createElement(PnlPayrollDegradedBanner, { onRetry: () => {} }),
			),
		);
		assert.ok(html.includes('data-testid="pnl-payroll-degraded-banner"'));
		assert.ok(
			html.includes("Не удалось загрузить расходы на оплату труда — прибыль показана без них"),
		);
		assert.ok(
			html.includes("Остальные доходы и расходы актуальны. Нажмите «Повторить», чтобы пересчитать."),
		);
		assert.ok(html.includes("Повторить"));
		assert.equal(/\bAPI\b|500|Exception|undefined|null/i.test(html), false);
		assert.equal(html.includes("..."), false);
	});

	it("2. fetchManagerialPnl Zod parser preserves payrollDegraded boolean", async () => {
		const report = calculateManagerialPnl({
			period: { from: "2026-10-01", to: "2026-10-31" },
			payments: [],
			expenses: [],
		});
		const origFetch = globalThis.fetch;
		globalThis.fetch = async () =>
			new Response(JSON.stringify({ data: { ...report, payrollDegraded: true } }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		try {
			const res = await fetchManagerialPnl({}, { from: "2026-10-01", to: "2026-10-31" });
			const dataWithFlag = res.data as typeof report & { payrollDegraded?: boolean };
			assert.equal(dataWithFlag.payrollDegraded, true);
		} finally {
			globalThis.fetch = origFetch;
		}
	});

	it("3. Day-1 PnlMobileCards collapses 8 zero-value departments into one Empty State with navigation links", () => {
		const day1Report = calculateManagerialPnl({
			period: { from: "2026-10-01", to: "2026-10-31" },
			payments: [],
			expenses: [],
		});
		assert.equal(day1Report.departmentRevenue.length, 8);
		assert.ok(day1Report.departmentRevenue.every((d) => d.revenueRub === 0 && d.servicesCount === 0));

		const html = cleanHtml(
			renderToStaticMarkup(React.createElement(PnlMobileCards, { report: day1Report })),
		);
		assert.ok(html.includes('data-testid="pnl-mobile-departments-empty"'));
		assert.ok(html.includes("Операций по отделениям пока нет"));
		assert.ok(html.includes("Открыть расписание"));
		assert.ok(html.includes("Заполнить прайс"));
		assert.ok(html.includes("Открыть кассу"));
		assert.equal(html.includes("Выручка по отделениям (8)"), false, "Must NOT render 8-count header on Day 1");
		const deptSectionStart = html.indexOf("Выручка по отделениям");
		const cashSectionStart = html.indexOf("Поступления по кассам");
		const deptSection = html.slice(deptSectionStart, cashSectionStart);
		assert.equal(deptSection.includes("pnl-mobile-card\""), false, "Must NOT render 8 empty department cards on Day 1");
		assert.equal(deptSection.includes("pnl-mobile-cards-list"), false);
		assert.equal(html.includes("..."), false);
	});

	it("4. PnlMobileCards renders department cards normally when there is real revenue", () => {
		const activeReport = calculateManagerialPnl({
			period: { from: "2026-10-01", to: "2026-10-31" },
			payments: [{ amountRub: 15000, department: "therapy" }],
			expenses: [{ reasonId: 12, amountRub: 5000 }],
		});
		const html = cleanHtml(
			renderToStaticMarkup(React.createElement(PnlMobileCards, { report: activeReport })),
		);
		assert.equal(html.includes('data-testid="pnl-mobile-departments-empty"'), false);
		assert.ok(html.includes("pnl-mobile-cards-list"));
		assert.ok(html.includes("15 000 ₽"));
	});
});

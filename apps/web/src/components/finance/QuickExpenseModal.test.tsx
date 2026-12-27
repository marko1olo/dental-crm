import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppLogicProvider } from "../../contexts/AppLogicContext";
import { fetchCashExpenseReasonsApi } from "../../lib/expensesApi";
import {
	QuickExpenseModal,
	resolveReasonDescriptionDraft,
	validateQuickExpenseDraft,
} from "./QuickExpenseModal";

const ORIGINAL_FETCH = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = ORIGINAL_FETCH;
});

describe("QuickExpenseModal — SSR, Validation & Reason API Contracts", () => {
	it("returns empty markup when closed", () => {
		const html = renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{ value: {} },
				React.createElement(QuickExpenseModal, {
					isOpen: false,
					onClose: () => {},
				}),
			),
		);
		assert.equal(html, "");
	});

	it("renders unlocked Primary CTA, DenteDateInput with clinicTimezone, and zero ГГГГ-ММ-ДД / P&L / Сохранение... jargon", () => {
		const html = renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{
					value: {
						dashboard: {
							clinicSettings: {
								profile: { timezone: "Asia/Vladivostok" },
							},
						},
					},
				},
				React.createElement(QuickExpenseModal, {
					isOpen: true,
					onClose: () => {},
				}),
			),
		);
		assert.ok(html.includes("Внесение расхода клиники"));
		assert.ok(html.includes("Провести расход"));
		assert.ok(html.includes('id="quick-expense-date"'));
		assert.ok(html.includes('data-testid="dente-date-ru-display"'));
		assert.equal(html.includes("ГГГГ-ММ-ДД"), false);
		assert.equal(html.includes("P&amp;L"), false);
		assert.equal(html.includes("Сохранение..."), false);
		assert.equal(html.includes('disabled=""'), false);
		assert.equal(html.includes("Справочник статей клиники"), false);
	});

	it("validateQuickExpenseDraft rejects bad amounts, empty/impossible dates, and normalizes ISO & DD.MM.YYYY", () => {
		assert.deepEqual(validateQuickExpenseDraft("", "2026-12-27"), {
			ok: false,
			message: "Укажите корректную сумму расхода в рублях.",
		});
		assert.deepEqual(validateQuickExpenseDraft("abc", "2026-12-27"), {
			ok: false,
			message: "Укажите корректную сумму расхода в рублях.",
		});
		assert.deepEqual(validateQuickExpenseDraft("0", "2026-12-27"), {
			ok: false,
			message: "Укажите корректную сумму расхода в рублях.",
		});
		assert.deepEqual(validateQuickExpenseDraft("-100", "2026-12-27"), {
			ok: false,
			message: "Укажите корректную сумму расхода в рублях.",
		});
		assert.deepEqual(validateQuickExpenseDraft("1 500,50", ""), {
			ok: false,
			message: "Укажите корректную дату расхода в формате ДД.ММ.ГГГГ.",
		});
		assert.deepEqual(validateQuickExpenseDraft("1 500,50", "2026-02-30"), {
			ok: false,
			message: "Укажите корректную дату расхода в формате ДД.ММ.ГГГГ.",
		});
		assert.deepEqual(validateQuickExpenseDraft("1 500,50", "27.12.2026"), {
			ok: true,
			amountKopecks: 150050,
			expenseDate: "2026-12-27",
		});
		assert.deepEqual(validateQuickExpenseDraft("2500", "2026-12-27"), {
			ok: true,
			amountKopecks: 250000,
			expenseDate: "2026-12-27",
		});
	});

	it("resolveReasonDescriptionDraft fills description only when empty and preserves manual text", () => {
		const reasons = [
			{
				id: "r-1",
				organizationId: "org-1",
				code: 101,
				name: "Закупка перчаток и масок",
				isLocked: false,
				type: "expense",
			},
		];
		assert.equal(resolveReasonDescriptionDraft(reasons, "r-1", "   "), "Закупка перчаток и масок");
		assert.equal(
			resolveReasonDescriptionDraft(reasons, "r-1", "Ручное примечание"),
			"Ручное примечание",
		);
		assert.equal(resolveReasonDescriptionDraft(reasons, "missing", ""), "");
	});

	it("fetchCashExpenseReasonsApi surfaces honest 500 error and rejects malformed payload", async () => {
		globalThis.fetch = async () =>
			new Response(JSON.stringify({ message: "Сервер временно недоступен" }), {
				status: 500,
				headers: { "Content-Type": "application/json" },
			});
		await assert.rejects(
			() => fetchCashExpenseReasonsApi(),
			/Сервер временно недоступен/,
		);

		globalThis.fetch = async () =>
			new Response(JSON.stringify({ data: "broken", total: -1 }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		await assert.rejects(
			() => fetchCashExpenseReasonsApi(),
			/неожиданный формат ответа сервера/,
		);
	});
});

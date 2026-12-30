/**
 * batch321ServiceBomExactKopecks6G.test.tsx
 *
 * 6G behavioral tests for ServiceBomEditorSection exact BigInt kopecks display:
 * - Renders exact row costKopecks & totalMaterialsCostKopecks via formatKopecksToRub
 *   even beyond Number.MAX_SAFE_INTEGER (9_007_199_254_740_993n -> 90 071 992 547 409,93 ₽).
 * - Displays explicit warning & "Точная сумма" badge when isSafeExactRub === false.
 * - Never fabricates "0,00 ₽" when server omits costKopecks / totalMaterialsCostKopecks.
 * - Flags malformed cost strings explicitly without silent fallback.
 * - Re-hydrates exact costs returned by updateServiceBomApi after save.
 * - Marks totals as pending update when draft rows are modified locally.
 * - Keeps clinical Russian copy clean (zero dev jargon, zero 804n, zero "1 клик").
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { RU_MONEY_NBSP } from "@dental/shared";
import {
	ServiceBomEditorSection,
	formatBomExactKopecksDisplay,
} from "../components/settings/pricesTab/ServiceBomEditorSection";
import { createComponentRunner } from "./helpers/reactHookTestRunner";

const originalFetch = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = originalFetch;
});

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json" },
	});
}

describe("Batch321 — ServiceBomEditorSection exact BigInt kopecks & isSafeExactRub UI (6G)", () => {
	it("1. formatBomExactKopecksDisplay preserves exact BigInt strings and never fakes zero for missing/invalid input", () => {
		const exactUnsafe = formatBomExactKopecksDisplay("9007199254740993", false);
		assert.equal(exactUnsafe.status, "unsafe_exact_rub");
		assert.equal(
			exactUnsafe.text,
			`90${RU_MONEY_NBSP}071${RU_MONEY_NBSP}992${RU_MONEY_NBSP}547${RU_MONEY_NBSP}409,93${RU_MONEY_NBSP}₽`,
		);

		const exactNormal = formatBomExactKopecksDisplay("125050", true);
		assert.equal(exactNormal.status, "exact");
		assert.equal(exactNormal.text, `1${RU_MONEY_NBSP}250,50${RU_MONEY_NBSP}₽`);

		assert.deepEqual(formatBomExactKopecksDisplay(undefined), { status: "missing", text: null });
		assert.deepEqual(formatBomExactKopecksDisplay(null), { status: "missing", text: null });
		assert.deepEqual(formatBomExactKopecksDisplay("   "), { status: "missing", text: null });
		assert.deepEqual(formatBomExactKopecksDisplay("123.45"), { status: "invalid", text: null });
		assert.deepEqual(formatBomExactKopecksDisplay("abc"), { status: "invalid", text: null });
	});

	it("2. displays exact BigInt row/total costs and warning badge when isSafeExactRub is false", async () => {
		globalThis.fetch = async () =>
			jsonResponse({
				success: true,
				bom: {
					serviceId: "svc-big",
					title: "Техкарта",
					status: "active",
					items: [
						{
							id: "row-1",
							inventoryItemId: "inv-big",
							materialName: "Циркониевый диск",
							quantity: 1,
							unit: "шт",
							costRub: 90071992547409.92,
							costKopecks: "9007199254740993",
							isSafeExactRub: false,
						},
					],
					totalMaterialsCostRub: 90071992547409.92,
					totalMaterialsCostKopecks: "9007199254740993",
					isSafeExactRub: false,
				},
			});

		const runner = createComponentRunner(() =>
			React.createElement(ServiceBomEditorSection, {
				serviceId: "svc-big",
				defaultExpanded: true,
			}),
		);
		runner.render({});
		await runner.flushAll();

		const expectedFormatted = `90${RU_MONEY_NBSP}071${RU_MONEY_NBSP}992${RU_MONEY_NBSP}547${RU_MONEY_NBSP}409,93${RU_MONEY_NBSP}₽`;
		const text = runner.getText();
		assert.ok(runner.findByTestId("bom-row-cost-inv-big"));
		assert.ok(runner.findByTestId("bom-row-exact-badge-inv-big"));
		assert.ok(runner.findByTestId("bom-total-cost"));
		assert.ok(runner.findByTestId("bom-exact-rub-warning"));
		assert.ok(text.includes(expectedFormatted), `Expected exact formatted cost in: ${text}`);
		assert.equal(text.includes("90 071 992 547 409,92"), false);
		assert.ok(text.includes("Точная сумма"));
		assert.ok(text.includes("превышает обычный предел расчёта в рублях"));
		assert.equal(/BigInt|MAX_SAFE|IEEE|float|804н|1 клик/i.test(text), false);
		runner.unmount();
	});

	it("3. omits fake 0 ₽ when server does not provide costKopecks or returns malformed costKopecks", async () => {
		globalThis.fetch = async () =>
			jsonResponse({
				success: true,
				bom: {
					serviceId: "svc-legacy",
					title: "Техкарта старая",
					status: "active",
					items: [
						{
							id: "row-missing",
							inventoryItemId: "inv-missing",
							materialName: "Композит без цены",
							quantity: 2,
							unit: "г",
							costRub: 999,
						},
						{
							id: "row-invalid",
							inventoryItemId: "inv-invalid",
							materialName: "Бонд повреждённый",
							quantity: 1,
							unit: "мл",
							costKopecks: "12.50",
						},
					],
					totalMaterialsCostRub: 999,
				},
			});

		const runner = createComponentRunner(() =>
			React.createElement(ServiceBomEditorSection, {
				serviceId: "svc-legacy",
				defaultExpanded: true,
			}),
		);
		runner.render({});
		await runner.flushAll();

		assert.ok(runner.findByTestId("bom-row-cost-missing-inv-missing"));
		assert.ok(runner.findByTestId("bom-row-cost-invalid-inv-invalid"));
		assert.ok(runner.findByTestId("bom-total-cost-missing"));
		assert.equal(runner.findByTestId("bom-total-cost"), null);
		assert.equal(runner.findByTestId("bom-exact-rub-warning"), null);
		const text = runner.getText();
		assert.ok(text.includes("Некорректная сумма"));
		assert.ok(text.includes("Не указана"));
		assert.equal(text.includes(`0,00${RU_MONEY_NBSP}₽`), false);
		assert.equal(text.includes("999"), false);
		runner.unmount();
	});

	it("4. marks total as pending after adding a row and refreshes exact costs from save response", async () => {
		let callCount = 0;
		globalThis.fetch = async (_input, init) => {
			callCount += 1;
			if (init?.method === "PUT") {
				return jsonResponse({
					success: true,
					bom: {
						serviceId: "svc-save",
						title: "Техкарта",
						status: "active",
						items: [
							{
								id: "row-saved-1",
								inventoryItemId: "inv-1",
								materialName: "Анестетик",
								quantity: 1,
								unit: "карп",
								costRub: 250.5,
								costKopecks: "25050",
								isSafeExactRub: true,
							},
							{
								id: "row-saved-2",
								inventoryItemId: "MAT-2",
								materialName: "Игла одноразовая",
								quantity: 1.5,
								unit: "шт",
								costRub: 100.25,
								costKopecks: "10025",
								isSafeExactRub: true,
							},
						],
						totalMaterialsCostRub: 350.75,
						totalMaterialsCostKopecks: "35075",
						isSafeExactRub: true,
					},
				});
			}
			return jsonResponse({
				success: true,
				bom: {
					serviceId: "svc-save",
					title: "Техкарта",
					status: "active",
					items: [
						{
							id: "row-1",
							inventoryItemId: "inv-1",
							materialName: "Анестетик",
							quantity: 1,
							unit: "карп",
							costRub: 250.5,
							costKopecks: "25050",
							isSafeExactRub: true,
						},
					],
					totalMaterialsCostRub: 250.5,
					totalMaterialsCostKopecks: "25050",
					isSafeExactRub: true,
				},
			});
		};

		const runner = createComponentRunner(() =>
			React.createElement(ServiceBomEditorSection, {
				serviceId: "svc-save",
				defaultExpanded: true,
			}),
		);
		runner.render({});
		await runner.flushAll();

		assert.ok(runner.getText().includes(`250,50${RU_MONEY_NBSP}₽`));

		const idInput = runner.findByTestId("input-bom-item-id");
		assert.ok(idInput);
		await runner.change(idInput, "MAT-2");

		const qtyInput = runner.findByTestId("input-bom-quantity");
		assert.ok(qtyInput);
		await runner.change(qtyInput, "1,5");

		const addBtn = runner.findByTestId("btn-add-bom-row");
		assert.ok(addBtn);
		await runner.click(addBtn);

		assert.ok(runner.findByTestId("bom-total-cost-pending"));
		assert.equal(runner.findByTestId("bom-total-cost"), null);
		assert.ok(runner.getText().includes("Обновится после сохранения"));

		const saveBtn = runner.findByTestId("btn-save-service-bom");
		assert.ok(saveBtn);
		await runner.click(saveBtn);

		assert.equal(callCount, 2);
		assert.equal(runner.findByTestId("bom-total-cost-pending"), null);
		assert.ok(runner.findByTestId("bom-total-cost"));
		assert.ok(runner.getText().includes(`350,75${RU_MONEY_NBSP}₽`));
		assert.ok(runner.getText().includes("Игла одноразовая"));
		runner.unmount();
	});
});

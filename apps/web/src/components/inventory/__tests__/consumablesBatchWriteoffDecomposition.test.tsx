/**
 * apps/web/src/components/inventory/__tests__/consumablesBatchWriteoffDecomposition.test.tsx
 *
 * Тесты декомпозированных модулей пакетного списания расходников:
 * - useConsumablesBatchWriteoff
 * - BatchWriteoffShiftStats
 * - BatchWriteoffConsumablesTable
 * - BatchWriteoffFooterActions
 * Соответствует Мандатам 8e, 8n, 8am, 8ze.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import {
	DEFAULT_SHIFT_DATA,
	syncShiftWriteoffLocalStock,
	type ShiftConsumableItem,
} from "../writeoff/useConsumablesBatchWriteoff.js";
import { UNSCOPED_OFFLINE_ORG_SCOPE } from "../../../lib/orgScope.js";
import { clearInMemoryStorageCache } from "../../../lib/safeLocalStorage.js";
import { BatchWriteoffShiftStats } from "../writeoff/BatchWriteoffShiftStats.js";
import { BatchWriteoffConsumablesTable } from "../writeoff/BatchWriteoffConsumablesTable.js";
import { BatchWriteoffFooterActions } from "../writeoff/BatchWriteoffFooterActions.js";

describe("Consumables Batch Writeoff Decomposed Modules Suite (Mandates 8e, 8n, 8am, 8ze)", () => {
	it("1. BatchWriteoffShiftStats: рендерит показатели смены, процедуры и плашку мягкого овердрафта", () => {
		const shiftWithData = {
			completedVisitsCount: 12,
			totalProceduresCount: 22,
			breakdown: [{ name: "Лечение кариеса", count: 7, code: "A16.07.002" }],
		};
		const html = renderToString(
			<BatchWriteoffShiftStats
				date={DEFAULT_SHIFT_DATA.date}
				shiftStats={shiftWithData}
				hasOverdraft={true}
			/>,
		);

		assert.ok(html.includes("Дата смены"), "Отображается поле 'Дата смены'");
		assert.ok(html.includes(DEFAULT_SHIFT_DATA.date), "Отображается текущая дата смены");
		assert.ok(html.includes("пациентов") && html.includes("12"), "Отображается количество завершенных приёмов");
		assert.ok(html.includes("Лечение кариеса"), "Отображается процедура из breakdown");
		assert.ok(html.includes("Списание прошло в минус"), "Пассивное предупреждение о списании в минус наличествует");
		assert.ok(html.includes("приём не останавливается"), "Пояснение о неблокирующем списании наличествует");
		assert.equal(/овердрафт/i.test(html), false, "Не должно быть жаргона 'овердрафт'");
		assert.ok(html.includes("btn-generate-supplier-order"), "Присутствует кнопка формирования заказа поставщику");
	});

	it("2. BatchWriteoffShiftStats: при hasOverdraft = false не показывает плашку дефицита", () => {
		const html = renderToString(
			<BatchWriteoffShiftStats
				date={DEFAULT_SHIFT_DATA.date}
				shiftStats={DEFAULT_SHIFT_DATA.shiftStats}
				hasOverdraft={false}
			/>,
		);

		assert.ok(!html.includes("Списание прошло в минус"), "Плашка дефицита скрыта при отсутствии дефицита");
		assert.ok(!html.includes("btn-generate-supplier-order"), "Кнопка заказа поставщику скрыта");
	});

	it("3. BatchWriteoffConsumablesTable: корректно отображает список материалов с овердрафтом", () => {
		const mockConsumables = [
			{ itemId: "1", itemName: "Перчатки смотровые нитриловые", category: "Расходные материалы", unit: "пар", qtyToDeduct: 12, currentStock: 35, projectedStock: 23, isOverdraft: false, deficit: 0 },
			{ itemId: "4", itemName: "Иглы инъекционные стоматологические", category: "Расходные материалы", unit: "шт.", qtyToDeduct: 12, currentStock: 2, projectedStock: -10, isOverdraft: true, deficit: 10 },
		];
		const html = renderToString(
			<BatchWriteoffConsumablesTable
				consumables={mockConsumables}
			/>,
		);

		assert.ok(html.includes("Перчатки смотровые нитриловые"), "Отображается материал нормы");
		assert.ok(html.includes("Иглы инъекционные стоматологические"), "Отображается материал с дефицитом");
		assert.ok(html.includes("дефицит") && html.includes("-10"), "Отрицательный остаток четко помечен дефицитом");
		assert.ok(html.includes("Материалы по техкартам") && html.includes("2"), "Шапка содержит точное число материалов");
	});

	it("4. BatchWriteoffFooterActions: кнопка списания активна (ноль блокировок, Мандат 8e) и имеет цвет var(--teal)", () => {
		const html = renderToString(
			<BatchWriteoffFooterActions
				isSubmitting={false}
				onPrintAct={() => {}}
				onCancel={() => {}}
				onConfirm={() => {}}
			/>,
		);

		assert.ok(html.includes("btn-confirm-shift-batch-deduction"), "Primary CTA кнопка наличествует");
		assert.ok(html.includes("Списать расходники смены"), "Текст кнопки списания");
		assert.ok(!/\sdisabled(?:=""|\s|>)/.test(html), "Кнопка НЕ заблокирована (Мандат 8e)");
		assert.ok(html.includes("bg-[var(--primary)]"), "Цвет кнопки var(--primary)");
		assert.ok(html.includes("Печать: Акт списания материалов"), "Кнопка печати акта наличествует");
		assert.ok(html.includes("Отмена"), "Кнопка отмены наличествует");
	});

	it("5. BatchWriteoffFooterActions: при isSubmitting = true кнопка показывает спиннер и aria-busy (Мандат 8e: ноль disabled)", () => {
		const html = renderToString(
			<BatchWriteoffFooterActions
				isSubmitting={true}
				onPrintAct={() => {}}
				onCancel={() => {}}
				onConfirm={() => {}}
			/>,
		);

		assert.ok(!/\sdisabled(?:=""|\s|>)/.test(html), "Кнопка НЕ должна иметь атрибут disabled даже при отправке (Мандат 8e)");
		assert.ok(html.includes("aria-busy=\"true\""), "При отправке кнопка имеет статус aria-busy");
		assert.ok(html.includes("Списание расходников..."), "Текст состояния отправки");
	});

	it("6. DEFAULT_SHIFT_DATA: является честным пустым состоянием (DEF-WARE-01, ноль потемкинских визитов)", () => {
		assert.equal(DEFAULT_SHIFT_DATA.shiftStats.completedVisitsCount, 0);
		assert.equal(DEFAULT_SHIFT_DATA.shiftStats.totalProceduresCount, 0);
		assert.deepEqual(DEFAULT_SHIFT_DATA.shiftStats.breakdown, []);
		assert.deepEqual(DEFAULT_SHIFT_DATA.consumablesSummary, []);
		assert.equal(DEFAULT_SHIFT_DATA.totalItemsCount, 0);
		assert.equal(DEFAULT_SHIFT_DATA.overdraftItemsCount, 0);
	});

	it("7. syncShiftWriteoffLocalStock: изолирует org-a != org-b и не утекает в default", async () => {
		const prevStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
		const storageMap = new Map<string, string>();
		const mockStorage = {
			getItem: (k: string) => storageMap.get(k) ?? null,
			setItem: (k: string, v: string) => { storageMap.set(k, v); },
			removeItem: (k: string) => { storageMap.delete(k); },
			clear: () => { storageMap.clear(); },
			key: (i: number) => [...storageMap.keys()][i] ?? null,
			get length() { return storageMap.size; },
		};
		Object.defineProperty(globalThis, "localStorage", { value: mockStorage, configurable: true });

		const recordedOrgs: string[] = [];
		const activeItems: readonly ShiftConsumableItem[] = [
			{
				itemId: "mat-gloves-1",
				itemName: "Перчатки смотровые",
				unit: "пар",
				qtyToDeduct: 2,
				currentStock: 10,
				projectedStock: 8,
				isOverdraft: false,
				deficit: 0,
			},
		];
		const mockDeduct = async (
			orgId: string,
			deductions: readonly { inventoryItemId: string; itemName: string; quantity: number }[],
			options?: { skipNetworkSync?: boolean },
		) => {
			recordedOrgs.push(orgId);
			assert.equal(options?.skipNetworkSync, true);
			assert.equal(deductions.length, 1);
			assert.equal(deductions[0]?.inventoryItemId, "mat-gloves-1");
			assert.equal(deductions[0]?.quantity, 2);
		};

		try {
			clearInMemoryStorageCache();
			storageMap.set("dente_organization_id", "org-b");
			const explicitScope = await syncShiftWriteoffLocalStock("org-a", activeItems, mockDeduct);
			assert.equal(explicitScope, "org-a");

			clearInMemoryStorageCache();
			storageMap.set("dente_organization_id", "org-b");
			const storedScope = await syncShiftWriteoffLocalStock("", activeItems, mockDeduct);
			assert.equal(storedScope, "org-b");
			assert.notEqual(explicitScope, storedScope);

			clearInMemoryStorageCache();
			storageMap.clear();
			const emptyScope = await syncShiftWriteoffLocalStock("", activeItems, mockDeduct);
			assert.equal(emptyScope, UNSCOPED_OFFLINE_ORG_SCOPE);
			assert.deepEqual(recordedOrgs, ["org-a", "org-b", UNSCOPED_OFFLINE_ORG_SCOPE]);
			assert.equal(recordedOrgs.includes("default"), false);
		} finally {
			clearInMemoryStorageCache();
			if (prevStorage) {
				Object.defineProperty(globalThis, "localStorage", prevStorage);
			} else {
				Reflect.deleteProperty(globalThis, "localStorage");
			}
		}
	});
});

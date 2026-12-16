/**
 * materialBomsRuleForm.requiredGuard.test.tsx
 *
 * Мутационный guard-тест формы нормы списания BOM: сабмит при пустом выборе
 * услуги/материала НЕ вызывает onSave (эквивалент снятого миграцией
 * нативного required у селектов), при заполненном выборе — вызывает.
 * Рендер настоящего SUT на MockDom (прецедент emergency mockDomForRescue),
 * сабмит — настоящим onSubmit-обработчиком формы из __reactProps$.
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { setupMockDom, type MockDomNode } from "../../emergency/__tests__/mockDomForRescue.js";
import { MaterialBomsRuleForm } from "../bomModules/MaterialBomsRuleForm.js";
import type { ProcedureRuleModalState } from "../MaterialBomsRuleModal.js";
import type { InventoryItem } from "../useInventoryLogic.js";

const AVAILABLE_SERVICES = [{ id: "svc-1", code: "A16.07.002", title: "Лечение кариеса" }];
const WAREHOUSE_ITEMS = [
	{ id: "item-1", name: "Анестетик", stockQuantity: 5, unit: "шт.", unitCostRub: 100 },
] as unknown as InventoryItem[];

function findByTag(node: MockDomNode | null, tag: string): MockDomNode | null {
	if (!node) return null;
	if (node.tagName === tag) return node;
	for (const child of node.children || []) {
		const res = findByTag(child, tag);
		if (res) return res;
	}
	return null;
}

function findByAttr(node: MockDomNode | null, name: string, value: string): MockDomNode | null {
	if (!node) return null;
	if (node.getAttribute?.(name) === value) return node;
	for (const child of node.children || []) {
		const res = findByAttr(child, name, value);
		if (res) return res;
	}
	return null;
}

describe("MaterialBomsRuleForm required-guard (пустой выбор блокирует сабмит)", () => {
	let mockDom: ReturnType<typeof setupMockDom>;
	let container: MockDomNode;
	let root: Root | null = null;
	let saveCalls = 0;

	const renderForm = async (modalState: ProcedureRuleModalState) => {
		saveCalls = 0;
		await act(async () => {
			root?.render(
				<MaterialBomsRuleForm
					modalState={modalState}
					availableServices={AVAILABLE_SERVICES}
					warehouseItems={WAREHOUSE_ITEMS}
					isSaving={false}
					onSave={() => {
						saveCalls += 1;
					}}
					onClose={() => {}}
					onChangeModalState={() => {}}
					onOpenCatalog={() => {}}
				/>,
			);
		});
	};

	const submitForm = async (): Promise<boolean> => {
		const form = findByTag(container, "FORM");
		assert.ok(form, "форма нормы списания должна быть в DOM");
		const propsKey = Object.keys(form).find((key) => key.startsWith("__reactProps$"));
		assert.ok(propsKey, "у формы должны быть React-props");
		const props = (form as unknown as Record<string, { onSubmit?: (e: unknown) => void }>)[propsKey];
		assert.equal(typeof props?.onSubmit, "function", "форма обязана иметь onSubmit");
		let prevented = false;
		await act(async () => {
			props?.onSubmit?.({
				preventDefault: () => {
					prevented = true;
				},
			});
		});
		return prevented;
	};

	beforeEach(() => {
		mockDom = setupMockDom();
		container = mockDom.doc.createElement("div");
		mockDom.doc.body.appendChild(container);
		root = createRoot(container as unknown as HTMLElement);
		mockDom.reset();
	});

	afterEach(async () => {
		await act(async () => {
			root?.unmount();
		});
		root = null;
		mockDom.cleanup();
	});

	it("пустые услуга и материал: сабмит заблокирован, onSave не вызван, тост и error-подсветка показаны", async () => {
		await renderForm({ isOpen: true, serviceId: "", inventoryItemId: "", quantityToDeduct: "1" });

		const prevented = await submitForm();

		assert.equal(prevented, true, "гард обязан вызвать preventDefault");
		assert.equal(saveCalls, 0, "onSave НЕ должен вызываться при пустом выборе");
		const toast = mockDom.getLastToast() as unknown as { detail?: { text?: string; type?: string } } | null;
		assert.equal(toast?.detail?.text, "Выберите услугу прейскуранта и складской материал");
		assert.equal(toast?.detail?.type, "error");
		assert.ok(findByAttr(container, "aria-invalid", "true"), "пустое обязательное поле должно подсветиться error");
	});

	it("выбрана только услуга: сабмит заблокирован, onSave не вызван", async () => {
		await renderForm({ isOpen: true, serviceId: "svc-1", inventoryItemId: "", quantityToDeduct: "1" });

		const prevented = await submitForm();

		assert.equal(prevented, true);
		assert.equal(saveCalls, 0, "onSave НЕ должен вызываться без материала");
		const toast = mockDom.getLastToast() as unknown as { detail?: { text?: string; type?: string } } | null;
		assert.equal(toast?.detail?.text, "Выберите складской материал на складе");
	});

	it("выбраны услуга и материал: сабмит проходит в onSave", async () => {
		await renderForm({ isOpen: true, serviceId: "svc-1", inventoryItemId: "item-1", quantityToDeduct: "1" });

		const prevented = await submitForm();

		assert.equal(prevented, false, "гард не должен вмешиваться при заполненном выборе");
		assert.equal(saveCalls, 1, "onSave должен вызваться ровно один раз");
	});
});

/**
 * materialBomsRuleForm.requiredGuard.test.tsx
 *
 * Мутационный guard-тест формы нормы списания BOM: сабмит при пустом выборе
 * услуги/материала НЕ вызывает onSave (эквивалент снятого миграцией
 * нативного required у селектов), при заполненном выборе — вызывает.
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { onClinicEvent } from "../../../lib/clinicEventBus.js";
import type { ToastEventDetail } from "../../GlobalToast.js";
import {
	MaterialBomsRuleForm,
	submitMaterialBomsRuleSelection,
} from "../bomModules/MaterialBomsRuleForm.js";
import type { ProcedureRuleModalState } from "../MaterialBomsRuleModal.js";
import type { InventoryItem } from "../useInventoryLogic.js";

const AVAILABLE_SERVICES = [{ id: "svc-1", code: "A16.07.002", title: "Лечение кариеса" }];
const WAREHOUSE_ITEMS: readonly InventoryItem[] = [
	{
		id: "item-1",
		name: "Анестетик",
		stockQuantity: 5,
		criticalThreshold: 1,
		unitCostRub: "100",
		updatedAt: "2026-01-01T00:00:00.000Z",
		unit: "шт.",
	},
];

describe("MaterialBomsRuleForm required-guard (пустой выбор блокирует сабмит)", () => {
	let saveCalls = 0;
	let toasts: ToastEventDetail[] = [];
	let unsubToast: (() => void) | null = null;

	const renderFormHtml = (
		modalState: ProcedureRuleModalState,
		initialShowRequiredErrors = false,
	): string =>
		renderToStaticMarkup(
			<MaterialBomsRuleForm
				modalState={modalState}
				availableServices={AVAILABLE_SERVICES}
				warehouseItems={WAREHOUSE_ITEMS}
				isSaving={false}
				initialShowRequiredErrors={initialShowRequiredErrors}
				onSave={() => {
					saveCalls += 1;
				}}
				onClose={() => {}}
				onChangeModalState={() => {}}
				onOpenCatalog={() => {}}
			/>,
		);

	const runGuardSubmit = (modalState: ProcedureRuleModalState) => {
		saveCalls = 0;
		let prevented = false;
		let showErrors = false;
		const focused: string[] = [];
		const ok = submitMaterialBomsRuleSelection({
			modalState,
			preventDefault: () => {
				prevented = true;
			},
			setShowRequiredErrors: (next) => {
				showErrors = next;
			},
			onSave: () => {
				saveCalls += 1;
			},
			focusTarget: (testId) => {
				focused.push(testId);
			},
		});
		return { ok, prevented, showErrors, focused };
	};

	beforeEach(() => {
		saveCalls = 0;
		toasts = [];
		unsubToast = onClinicEvent("toast:show", (detail) => {
			toasts.push(detail);
		});
	});

	afterEach(() => {
		unsubToast?.();
		unsubToast = null;
	});

	it("пустые услуга и материал: сабмит заблокирован, onSave не вызван, тост и error-подсветка показаны", () => {
		const modalState: ProcedureRuleModalState = {
			isOpen: true,
			serviceId: "",
			inventoryItemId: "",
			quantityToDeduct: "1",
		};
		const { ok, prevented, showErrors, focused } = runGuardSubmit(modalState);

		assert.equal(ok, false);
		assert.equal(prevented, true, "гард обязан вызвать preventDefault");
		assert.equal(showErrors, true, "гард обязан включить отображение ошибок");
		assert.equal(saveCalls, 0, "onSave НЕ должен вызываться при пустом выборе");
		assert.deepEqual(focused, ["material-bom-service-select"]);
		assert.equal(toasts.at(-1)?.text, "Выберите услугу прейскуранта и складской материал");
		assert.equal(toasts.at(-1)?.type, "error");

		const htmlWithErrors = renderFormHtml(modalState, showErrors);
		assert.ok(htmlWithErrors.includes('aria-invalid="true"'), "пустое обязательное поле должно подсветиться error");
		assert.ok(htmlWithErrors.includes("Выберите услугу из прейскуранта"));
		assert.ok(htmlWithErrors.includes("Выберите материал на складе"));
	});

	it("выбрана только услуга: сабмит заблокирован, onSave не вызван", () => {
		const modalState: ProcedureRuleModalState = {
			isOpen: true,
			serviceId: "svc-1",
			inventoryItemId: "",
			quantityToDeduct: "1",
		};
		const { ok, prevented, showErrors, focused } = runGuardSubmit(modalState);

		assert.equal(ok, false);
		assert.equal(prevented, true);
		assert.equal(showErrors, true);
		assert.equal(saveCalls, 0, "onSave НЕ должен вызываться без материала");
		assert.deepEqual(focused, ["material-bom-item-select"]);
		assert.equal(toasts.at(-1)?.text, "Выберите складской материал на складе");
		assert.equal(toasts.at(-1)?.type, "error");

		const htmlWithErrors = renderFormHtml(modalState, showErrors);
		assert.ok(htmlWithErrors.includes('aria-invalid="true"'));
	});

	it("выбраны услуга и материал: сабмит проходит в onSave", () => {
		const modalState: ProcedureRuleModalState = {
			isOpen: true,
			serviceId: "svc-1",
			inventoryItemId: "item-1",
			quantityToDeduct: "1",
		};
		const initialHtml = renderFormHtml(modalState, false);
		assert.equal(initialHtml.includes('aria-invalid="true"'), false);

		const { ok, prevented, showErrors, focused } = runGuardSubmit(modalState);

		assert.equal(ok, true);
		assert.equal(prevented, false, "гард не должен вмешиваться при заполненном выборе");
		assert.equal(showErrors, false);
		assert.deepEqual(focused, []);
		assert.equal(saveCalls, 1, "onSave должен вызваться ровно один раз");
	});
});

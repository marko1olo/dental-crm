/**
 * BranchSelector.test.tsx — Тестирование переключателя филиалов клиники в шапке CRM.
 */

import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it } from "node:test";
import {
	BranchContextSwitcher,
	BranchSelector,
	type BranchItem,
} from "../topBarModules/BranchSelector";

const MULTI_BRANCHES: readonly BranchItem[] = [
	{
		id: "11111111-1111-4111-8111-111111111111",
		name: "ДЕНТЕ Центральный",
		address: "ул. Ленина, 10",
		chairCount: 4,
	},
	{
		id: "22222222-2222-4222-8222-222222222222",
		name: "ДЕНТЕ Север",
		address: "пр. Мира, 45",
		chairCount: 3,
	},
];

describe("BranchContextSwitcher: Селектор филиала клиники в шапке", () => {
	it("В режиме solo_doctor рендерит строго 0px (пустую разметку)", () => {
		const html = renderToStaticMarkup(
			<BranchContextSwitcher
				defaultClinicName="Частный кабинет"
				clinicModeOverride="solo_doctor"
				branchesOverride={MULTI_BRANCHES}
			/>,
		);

		assert.equal(html, "", "solo_doctor не должен видеть переключатель филиалов (0px)");
	});

	it("При одном филиале рендерит строго 0px (пустую разметку)", () => {
		const firstBranch = MULTI_BRANCHES[0];
		assert.ok(firstBranch);
		const html = renderToStaticMarkup(
			<BranchSelector
				defaultClinicName="ДЕНТЕ Центральный"
				clinicModeOverride="small_clinic"
				branchesOverride={[firstBranch]}
			/>,
		);

		assert.equal(html, "", "При <= 1 филиале переключатель скрыт (0px)");
	});

	it("При >= 2 филиалах рендерит компактный переключатель h-8 и режим Все филиалы (HQ) для руководителя", () => {
		const html = renderToStaticMarkup(
			<BranchContextSwitcher
				clinicModeOverride="network_clinic"
				roleOverride="owner"
				activeClinicIdOverride={null}
				branchesOverride={MULTI_BRANCHES}
			/>,
		);

		assert.ok(html.includes("branch-selector-button"), "Есть кнопка переключателя");
		assert.ok(html.includes("h-8"), "Кнопка имеет стандартную высоту h-8");
		assert.ok(html.includes("Все филиалы (HQ)"), "Отображает активный сводный режим HQ");
	});

	it("Для врача без HQ-прав при activeClinicId показывает название выбранного филиала", () => {
		const secondBranch = MULTI_BRANCHES[1];
		assert.ok(secondBranch);
		const html = renderToStaticMarkup(
			<BranchContextSwitcher
				clinicModeOverride="network_clinic"
				roleOverride="doctor"
				activeClinicIdOverride={secondBranch.id}
				branchesOverride={MULTI_BRANCHES}
			/>,
		);

		assert.ok(html.includes("branch-selector-button"), "Есть кнопка переключателя");
		assert.ok(html.includes("ДЕНТЕ Север"), "Показывает выбранный филиал врача");
		assert.ok(!html.includes("Все филиалы (HQ)"), "Врач не получает режим Все филиалы (HQ)");
		assert.ok(!html.includes("max-w-[84px]"), "Кнопка филиала не обрезает название до 84px на мобильной ширине");
		assert.ok(html.includes("max-[769px]:min-h-[44px]"), "Тач-цель кнопки >=44px строго на <=768px");
	});
});

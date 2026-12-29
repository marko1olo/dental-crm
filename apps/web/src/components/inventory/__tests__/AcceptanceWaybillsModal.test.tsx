/**
 * ============================================================================
 * AcceptanceWaybillsModal.test.tsx
 * DENTE Dental CRM — Unit tests for AcceptanceWaybillsModal (React Layer)
 * 
 * Инварианты:
 * 1. Десктопная эргономика 32-36px, быстрый ввод и 1-клик шаблоны стоматологических ТМЦ.
 * 2. FEFO-индикаторы партий со сроками годности и копеечно-точный расчет сумм и НДС.
 * 3. Мандат 8n: мягкий овердрафт без блокировок, автоматическое погашение дефицита.
 * 4. Регламентная форма ТОРГ-12 и экспорт в CSV без больничного мусора.
 * ============================================================================
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { enableDemoShowcaseMode, setRuntimeDemoMode } from "../../../utils/demoModeEngine.js";
import { AcceptanceWaybillsModal } from "../InboundWaybillModal.js";
import { createSampleDentalWaybill } from "../acceptanceWaybillsEngine.js";

describe("AcceptanceWaybillsModal — React Presentation & Ergonomics", () => {
	it("1. Не рендерит ничего в DOM, когда isOpen === false", () => {
		const html = renderToString(
			<AcceptanceWaybillsModal
				isOpen={false}
				onClose={() => {}}
			/>,
		);
		assert.equal(html, "");
	});

	it("2. Рендерит модальное окно оприходования накладной со стоматологическими поставщиками и материалами в демо-режиме", () => {
		enableDemoShowcaseMode();
		let html = "";
		try {
			const sampleWaybill = createSampleDentalWaybill();
			html = renderToString(
				<AcceptanceWaybillsModal
					isOpen={true}
					onClose={() => {}}
					initialWaybill={sampleWaybill}
					inventoryItems={[
						{
							id: "item_anesthetic_1",
							name: "Артикаин 4% с эпинефрином 1:100 000 (50 карпул/уп)",
							stockQuantity: -4, // Мягкий овердрафт после списания у кресла
							unitCostRub: "5400",
							unit: "упак",
						},
					]}
				/>,
			);
		} finally {
			setRuntimeDemoMode(null);
		}

		// Заголовок модального окна и бейдж FEFO
		assert.ok(html.includes("Приходная накладная поставщика"), "Заголовок модального окна должен присутствовать");
		assert.ok(html.includes("Контроль сроков годности"), "Бейдж контроля сроков должен присутствовать");

		// Поставщики
		assert.ok(html.includes("Стомторг"), "Стомторг должен быть в списке");
		assert.ok(html.includes("ВладМиВа"), "ВладМиВа должна быть в списке");

		// Шаблоны стоматологических материалов без торговых марок
		assert.ok(html.includes("Артикаин"), "Шаблон артикаина должен присутствовать в пресетах");
		assert.ok(html.includes("Композит универсальный"), "Шаблон композита должен присутствовать в пресетах");
		assert.ok(html.includes("Адгезивная система"), "Шаблон адгезивной системы должен присутствовать в пресетах");
		assert.ok(html.includes("NiTi-файлы"), "Шаблон NiTi-файлов должен присутствовать в пресетах");

		// Контроль сроков и партии
		assert.ok(html.includes("контроль сроков"), "Индикация контроля сроков должна отображаться");
		assert.ok(html.includes("COMP-") || html.includes("ART-"), "Номер партии должен отображаться");

		// Мандат 8n: индикация мягкого овердрафта (дефицит -4)
		assert.ok(html.includes("Дефицит у кресла") || html.includes("овердрафт") || html.includes("-4"), "Индикатор овердрафта должен отображаться");

		// Управляющие кнопки
		assert.ok(html.includes("data-testid=\"btn-post-acceptance-waybill\""), "Кнопка проведения накладной должна присутствовать");
		assert.ok(html.includes("Печать накладной") || html.includes("print-waybill"), "Кнопка печати накладной должна присутствовать");
		assert.ok(html.includes("CSV"), "Кнопка экспорта в CSV должна присутствовать");

		// Запрет больничного мусора
		assert.ok(!html.includes("начмед"), "Не должно быть начмеда");
		assert.ok(!html.includes("комиссия из 3 человек"), "Не должно быть больничных комиссий");
		assert.ok(!html.includes("наркотическ"), "Не должно быть наркотических форм");
	});

	it("3. Не подставляет синтетических демо-поставщиков в datalist вне демо-режима", () => {
		setRuntimeDemoMode(false);
		try {
			const html = renderToString(
				<AcceptanceWaybillsModal
					isOpen={true}
					onClose={() => {}}
				/>,
			);
			assert.equal(html.includes("Стомторг"), false);
			assert.equal(html.includes("ВладМиВа"), false);
			assert.equal(html.includes("LOT-"), false, "Не должен подделывать номер партии LOT- в пустой форме");
			assert.equal(html.includes("2028-12-31"), false, "Не должен подделывать дату 2028-12-31 в пустой форме");
			assert.ok(html.includes("Не указана"), "Пустая партия должна честно отображаться как «Не указана»");
			assert.ok(html.includes("Не указан"), "Пустой срок должен честно отображаться как «Не указан»");
		} finally {
			setRuntimeDemoMode(null);
		}
	});
});

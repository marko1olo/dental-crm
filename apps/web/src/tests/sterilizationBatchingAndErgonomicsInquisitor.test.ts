/**
 * apps/web/src/tests/sterilizationBatchingAndErgonomicsInquisitor.test.ts
 *
 * SUPREME RED TEAM INQUISITOR SUITE:
 * Стерилизация, пакетное автоклавирование и автономия врача (Мандаты 8e, 8n, 8x, 8ap, 8b, 8am).
 *
 * 1. Отсечение микро-трекинга из приёма врача:
 *    - Хук useVisitDiaryTrayHandlers не блокирует подписание карты при отсутствии лотка.
 *    - Тихое фоновое связывание без назойливых предупреждений и всплывающего спама.
 * 2. Пакетное автоклавирование в 1 клик:
 *    - Выбор программ: 134°C 5 мин, 121°C 20 мин, Прион 134°C 18 мин.
 *    - Автоматическое списание индикаторов и пакетов со склада (Soft Negative Stock).
 *    - Печать журнала контроля стерилизации в 1 клик.
 *    - Ровно 1 Primary CTA кнопка «Запустить цикл стерилизации».
 * 3. Чистота от советского канцелярита и номеров приказов (Мандат 8x & 8ap).
 * 4. Архитектурная чистота и Sweet Spot (Мандат 8b/8zi).
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { findDisabledButtonTags } from "./helpers/htmlButtonAssertions.js";
import { renderToStaticMarkup } from "react-dom/server";

import {
	AUTOCLAVE_PROGRAMS,
	validateSterilizationCycleParameters,
	createOneClickShiftBatch,
	generateSanpinPrintHtml,
} from "../components/sanpin/sanpinCatalogData";
import {
	CLINICAL_BATCH_TEMPLATES,
	SterilizationBatchCycleModal,
} from "../components/sanpin/SterilizationBatchCycleModal";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "../../../../");

describe("Red Team Inquisitor: Стерилизация и пакетное автоклавирование (Мандаты 8e, 8n, 8x, 8ap)", () => {
	describe("1. Отсечение микро-трекинга из приёма врача (Мандаты 8e, 8n)", () => {
		it("проверяет физическую ликвидацию сиротского микро-трекинг хука useVisitDiaryTrayHandlers.ts", () => {
			const filePath = path.resolve(
				REPO_ROOT,
				"apps/web/src/components/visit/hooks/useVisitDiaryTrayHandlers.ts",
			);
			assert.ok(!fs.existsSync(filePath), "Сиротский хук useVisitDiaryTrayHandlers.ts ликвидирован по Мандатам 8e/8n");
		});

		it("проверяет пакетный цикл и отсутствие ложных отказов при соблюдении нормы (и отказ при недогреве)", () => {
			const ok = validateSterilizationCycleParameters("standard_134", 134, 2.1, 5);
			assert.equal(ok.valid, true);
			assert.equal(ok.reason, undefined);

			const badTemp = validateSterilizationCycleParameters("standard_134", 129, 2.1, 5);
			assert.equal(badTemp.valid, false);
			assert.ok(badTemp.reason?.includes("134°C"));

			const batch = createOneClickShiftBatch({ packagesCount: 6 });
			assert.equal(batch.sterilizationCycle.status, "completed");
			assert.equal(batch.psoRecord.totalProcessedItems, 24);
		});
	});

	describe("2. Пакетное автоклавирование в 1 клик (Batch Cycles & Soft Negative Stock)", () => {
		it("проверяет наличие программ 134°C 5 мин, 121°C 20 мин и Прион 134°C 18 мин", () => {
			const prog134 = AUTOCLAVE_PROGRAMS.find((p) => p.id === "standard_134");
			const prog121 = AUTOCLAVE_PROGRAMS.find((p) => p.id === "delicate_121");
			const progPrion = AUTOCLAVE_PROGRAMS.find((p) => p.id === "prion_134");

			assert.ok(prog134, "Программа 134°C 5 мин обязана присутствовать");
			assert.equal(prog134.temperatureCelsius, 134);
			assert.equal(prog134.exposureMinutes, 5);
			assert.equal(prog134.pressureBar, 2.1);

			assert.ok(prog121, "Программа 121°C 20 мин обязана присутствовать");
			assert.equal(prog121.temperatureCelsius, 121);
			assert.equal(prog121.exposureMinutes, 20);
			assert.equal(prog121.pressureBar, 1.15);

			assert.ok(progPrion, "Антиприонная программа 134°C 18 мин обязана присутствовать");
			assert.equal(progPrion.temperatureCelsius, 134);
			assert.equal(progPrion.exposureMinutes, 18);
			assert.equal(progPrion.pressureBar, 2.1);
		});

		it("валидирует физические параметры антиприонного цикла 134°C 18 мин", () => {
			const validPrion = validateSterilizationCycleParameters("prion_134", 134.0, 2.1, 18.0);
			assert.equal(validPrion.valid, true);

			const lowTempPrion = validateSterilizationCycleParameters("prion_134", 130.0, 2.1, 18.0);
			assert.equal(lowTempPrion.valid, false);

			const shortTimePrion = validateSterilizationCycleParameters("prion_134", 134.0, 2.1, 15.0);
			assert.equal(shortTimePrion.valid, false);
		});

		it("проверяет автоматическое фоновое списание индикаторов и пакетов (Soft Negative Stock, Мандат 8n)", () => {
			const batch = createOneClickShiftBatch({ packagesCount: 16 });
			assert.ok(batch.deductedStock.length >= 2, "Должно списываться не менее 2 позиций расходников");

			const packItems = batch.deductedStock.find(
				(s) => s.sku === "KRAFT-100X200" || s.title.includes("Пакеты для стерилизации"),
			);
			const indicator = batch.deductedStock.find(
				(s) => s.sku === "IND-CLASS5" || s.title.includes("индикатор"),
			);

			assert.ok(packItems, "Пакеты для стерилизации должны быть в списке списания");
			assert.equal(packItems.sku, "KRAFT-100X200");
			assert.equal(packItems.quantity, 16);
			assert.equal(packItems.unit, "шт");

			assert.ok(indicator, "Химический индикатор 5 класса должен быть в списке списания");
			assert.equal(indicator.sku, "IND-CLASS5");
			assert.ok(indicator.quantity >= 1, "Количество индикаторов должно быть >= 1");
		});

		it("генерирует печатную форму журнала контроля стерилизации в 1 клик", () => {
			const batch = createOneClickShiftBatch({ packagesCount: 12 });
			const html = generateSanpinPrintHtml([batch.sterilizationCycle]);

			assert.ok(html.includes("Журнал контроля стерилизации"));
			assert.ok(html.includes("№1"));
			assert.ok(html.includes("12 шт"));
			assert.ok(html.includes("ПРОЙДЕН"));
		});

		it("рендерит SterilizationBatchCycleModal с живыми кнопками без disabled", () => {
			const html = renderToStaticMarkup(
				React.createElement(SterilizationBatchCycleModal, {
					isOpen: true,
					onClose: () => {},
				}),
			);

			assert.ok(
				html.includes("Сохранить цикл"),
				"Основная кнопка должна содержать актуальную подпись «Сохранить цикл»",
			);
			assert.ok(html.includes('data-testid="confirm-sterilization-cycle-btn"'));
			assert.equal(
				html.match(/sanpin-primary-cta/g)?.length,
				1,
				"В модалке должна быть ровно 1 Primary CTA",
			);
			assert.ok(html.includes('data-testid="tab-sterilization-cycle"'));
			assert.ok(html.includes('data-testid="tab-sterilization-autoclave-import"'));
			assert.ok(html.includes("drawer-preset-btn-prion_134_18"), "Кнопка выбора прионного режима");
			assert.ok(html.includes("drawer-preset-btn-standard_134_5"), "Кнопка выбора стандартного режима");
			assert.ok(html.includes("drawer-preset-btn-delicate_121_20"), "Кнопка выбора бережного режима");
			assert.ok(html.includes("drawer-preset-btn-quick_134_3"), "Кнопка выбора экспресс режима");

			const disabledBtns = findDisabledButtonTags(html);
			assert.equal(disabledBtns.length, 0, "Никаких заблокированных кнопок (Мандат 8e)");
		});

		it("закрытая модалка SterilizationBatchCycleModal не рендерит разметку и ликвидирована дублирующая папка", () => {
			const closedHtml = renderToStaticMarkup(
				React.createElement(SterilizationBatchCycleModal, {
					isOpen: false,
					onClose: () => {},
				}),
			);
			assert.equal(closedHtml, "");
			const ghostDirPath = path.resolve(
				REPO_ROOT,
				"apps/web/src/components/sterilization",
			);
			assert.ok(!fs.existsSync(ghostDirPath), "Папка-призрак components/sterilization обязана быть ликвидирована (Анти-матрёшка)");
		});
	});

	describe("3. Ликвидация советского канцелярита и номеров приказов в UI (Мандаты 8x & 8ap)", () => {
		it("проверяет отсутствие номеров приказов в рендере SterilizationBatchCycleModal", () => {
			const html = renderToStaticMarkup(
				React.createElement(SterilizationBatchCycleModal, {
					isOpen: true,
					onClose: () => {},
				}),
			);

			const forbiddenStrings = [
				"СанПиН 3.3686-21",
				"МУ 287-113",
				"Форма 257/у",
				"Форма 366/у",
				"крафт-пакет",
				"100% норма",
			];
			for (const forbidden of forbiddenStrings) {
				assert.equal(
					html.includes(forbidden),
					false,
					`Интерфейс не должен содержать канцелярит: ${forbidden}`,
				);
			}

			assert.ok(html.includes("Запуск цикла стерилизации"));
			assert.ok(html.includes("Сохранить цикл"));
			assert.ok(html.includes("журналов автоклава"));
			assert.ok(html.includes("наборов"));
			assert.ok(html.includes("Химический индикатор"));
			assert.ok(html.includes("5 кл."));
			assert.ok(html.includes("4 кл."));
		});
	});

	describe("4. Клинические шаблоны партий и программы автоклавирования (Мандаты 8e & 8n)", () => {
		it("предоставляет 4 готовых шаблона партий с валидными режимами", () => {
			assert.equal(CLINICAL_BATCH_TEMPLATES.length, 4);
			for (const tpl of CLINICAL_BATCH_TEMPLATES) {
				assert.ok(tpl.count >= 3);
				assert.ok(tpl.label.length > 0);
				assert.ok(AUTOCLAVE_PROGRAMS.some((p) => p.id === tpl.regime));
			}
		});
	});
});

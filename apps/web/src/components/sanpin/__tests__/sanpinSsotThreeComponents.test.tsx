/**
 * apps/web/src/components/sanpin/__tests__/sanpinSsotThreeComponents.test.tsx
 *
 * RED TEAM ИНКВИЗИТОРСКИЙ ТЕСТ-СЮИТ ДЛЯ 3 SSOT ЭКРАНОВ САНПИН И СТЕРИЛИЗАЦИИ
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { SterilizationBatchCycleModal } from "../SterilizationBatchCycleModal";
import { SanPinSterilizationJournal } from "../SanPinSterilizationJournal";

const REAL_HTML_DISABLED_BTN_REGEX = /<button[^>]*\sdisabled(?:=["'][^"']*["'])?(?=[\s>])/i;

describe("ДОМЕН 2: САНПИН, СТЕРИЛИЗАЦИЯ И ЖУРНАЛЫ АВТОКЛАВИРОВАНИЯ (3 SSOT ЭКРАНА)", () => {
	describe("1. SterilizationBatchCycleModal (Запуск цикла стерилизации)", () => {
		it("рендерит заголовок, выбор программ (134°C и 121°C), авто-списание, z-[100] и Primary CTA", () => {
			const html = renderToStaticMarkup(
				<SterilizationBatchCycleModal isOpen={true} onClose={() => {}} />,
			);

			assert.ok(html.includes("Запуск цикла стерилизации"));
			assert.ok(html.includes("Сохранить цикл"));
			assert.equal(html.includes("Запустить цикл стерилизации смены"), false, "Нельзя дублировать кнопку запуска цикла");
			assert.ok(html.includes("Основной автоклав клиники"));
			assert.ok(html.includes("134°C • Стандартная"));
			assert.ok(html.includes("121°C • Бережная"));
			assert.ok(html.includes("Норма"));
			assert.ok(html.includes("Брак"));
			assert.ok(html.includes("5 кл."));
			assert.ok(html.includes("4 кл."));
			assert.equal(html.includes("подтвердится при сохранении"), false, "Must not pre-assume chemical indicator pass");
			assert.equal(html.includes("Будет списано со склада"), false, "Stock deduction copy removed per Mandate 8v/8aa");
			assert.equal(html.includes("крафт-пакет"), false, "Must use unified наборов unit");
			assert.ok(html.includes('data-testid="confirm-sterilization-cycle-btn"'));
			assert.ok(html.includes("z-50"), "Must use canonical backdrop z-50");
			assert.equal(html.includes("z-[1100]"), false, "Must not use out-of-scale z-[1100]");
			assert.equal(REAL_HTML_DISABLED_BTN_REGEX.test(html), false, "Никаких disabled на кнопках (Мандат 8e)");
		});
	});

	describe("2. SanPinSterilizationJournal (Электронный журнал циклов)", () => {
		it("рендерит десктопную таблицу с колонками и мобильный адаптивный слой", () => {
			const html = renderToStaticMarkup(<SanPinSterilizationJournal />);

			assert.ok(html.includes("autoclave-journal-tab"));
			assert.ok(html.includes("autoclave-desktop-view"));
			assert.ok(html.includes("autoclave-mobile-view"));
			assert.ok(html.includes('data-testid="start-cycle-primary-btn"'));
			assert.ok(html.includes("sanpin-mobile-start-cycle-cta"));
			assert.ok(html.includes("overflow-x-clip"));
			assert.equal(html.includes("Форма 257/у"), false);
		});
	});
});

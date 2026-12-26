/**
 * apps/web/src/components/sanpin/__tests__/consolidatedSanpinArchitecture.test.tsx
 *
 * RED TEAM ИНКВИЗИТОРСКИЙ СЮИТ КОНСОЛИДИРОВАННОЙ АРХИТЕКТУРЫ СТЕРИЛИЗАЦИИ
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { SanPinSterilizationJournal } from "../SanPinSterilizationJournal";
import { SterilizerFleetManager } from "../SterilizerFleetManager";
import { SanpinRegisters } from "../SanpinRegisters";
import { SANPIN_CANONICAL_TABS } from "../sanpinNavigationConfig";

const REAL_HTML_DISABLED_BTN_REGEX = /<button[^>]*\sdisabled(?:=["'][^"']*["'])?(?=[\s>])/i;

describe("КОНСОЛИДИРОВАННАЯ АРХИТЕКТУРА СТЕРИЛИЗАЦИИ (2 ВКЛАДКИ)", () => {
	describe("1. Ликвидация птичьего языка советских приказов (Мандат 8x)", () => {
		it("канонические вкладки названы живым русским языком (ровно 2 вкладки)", () => {
			assert.equal(SANPIN_CANONICAL_TABS.length, 2);
			const expected = [
				{ id: "autoclave", label: "Журнал автоклавирования" },
				{ id: "sterilizers", label: "Оборудование" },
			];

			for (const exp of expected) {
				const tab = SANPIN_CANONICAL_TABS.find((t) => t.id === exp.id);
				assert.ok(tab);
				assert.equal(tab.label, exp.label);
				assert.ok(!tab.label.includes("257/у"));
				assert.ok(!tab.label.includes("366/у"));
			}
		});

		it("рендер обеих вкладок свободен от бюрократического мусора и мультяшных эмодзи", () => {
			const emojiRegex = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
			const screens = [
				renderToStaticMarkup(<SanPinSterilizationJournal />),
				renderToStaticMarkup(<SterilizerFleetManager />),
				renderToStaticMarkup(<SanpinRegisters />),
			];

			for (const html of screens) {
				assert.equal(html.includes("Форма № 257/у"), false);
				assert.equal(html.includes("Форма № 366/у"), false);
				assert.equal(emojiRegex.test(html.replace(/[✓✕•→]/g, "")), false);
			}
		});
	});

	describe("2. Единый дизайн-код: ровно 1 Primary CTA (Мандат 8am)", () => {
		it("SanPinSterilizationJournal рендерит Primary CTA кнопку «Новый цикл»", () => {
			const html = renderToStaticMarkup(<SanPinSterilizationJournal />);
			assert.ok(html.includes("Новый цикл"));
			assert.ok(html.includes('data-testid="start-cycle-primary-btn"'));
			assert.ok(html.includes("var(--primary)") || html.includes("bg-[var(--primary)]"));
		});
	});

	describe("3. Мобильная эргономика и автономия (Apple HIG & Мандат 8e)", () => {
		it("SanPinSterilizationJournal содержит мобильное представление с 0px overflow", () => {
			const html = renderToStaticMarkup(<SanPinSterilizationJournal />);
			assert.ok(html.includes("autoclave-mobile-view"));
			assert.ok(html.includes("overflow-x-clip"));
			assert.ok(html.includes("sanpin-mobile-start-cycle-cta"));
		});

		it("SanpinRegisters монтирует все вкладки без disabled-кнопок", () => {
			const html = renderToStaticMarkup(<SanpinRegisters />);
			assert.ok(html.includes("sanpin-container"));
			assert.equal(REAL_HTML_DISABLED_BTN_REGEX.test(html), false);
		});
	});
});

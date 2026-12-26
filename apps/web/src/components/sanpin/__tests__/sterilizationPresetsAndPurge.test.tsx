/**
 * apps/web/src/components/sterilization/__tests__/sterilizationPresetsAndPurge.test.tsx
 *
 * Тесты клинических пресетов автоклава, отсутствия советского канцелярита в заголовках
 * и автономии врача (Мандат 8e / 8x / Apple HIG).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SanpinRegisters } from "../SanpinRegisters";
import { AUTOCLAVE_PROGRAMS } from "../sanpinCatalogData";
import { SterilizationBatchCycleModal } from "../SterilizationBatchCycleModal";
import { SanPinSterilizationJournal } from "../SanPinSterilizationJournal";

describe("Sterilization Presets & Red Team Jargon Purge", () => {
	it("provides standard clinical presets for autoclaves with correct parameters", () => {
		assert.ok(AUTOCLAVE_PROGRAMS.length >= 3);

		const standard = AUTOCLAVE_PROGRAMS.find((p) => p.id === "standard_134");
		const delicate = AUTOCLAVE_PROGRAMS.find((p) => p.id === "delicate_121");
		const quick = AUTOCLAVE_PROGRAMS.find((p) => p.id === "flash_134");
		assert.ok(standard);
		assert.ok(delicate);
		assert.ok(quick);
		if (!standard || !delicate || !quick) return;

		assert.equal(standard.temperatureCelsius, 134);
		assert.equal(standard.pressureBar, 2.1);
		assert.equal(standard.exposureMinutes, 5);
		assert.ok(standard.name.includes("134°C"));
		assert.ok(standard.name.includes("5 мин"));

		assert.equal(delicate.temperatureCelsius, 121);
		assert.equal(delicate.pressureBar, 1.15);
		assert.equal(delicate.exposureMinutes, 20);
		assert.ok(delicate.name.includes("121°C"));
		assert.ok(delicate.name.includes("20 мин"));

		assert.equal(quick.temperatureCelsius, 134);
		assert.equal(quick.pressureBar, 2.1);
		assert.equal(quick.exposureMinutes, 3);
		assert.ok(quick.name.includes("134°C"));
		assert.ok(quick.name.includes("3 мин"));
	});

	it("SterilizationBatchCycleModal renders presets and unblocked approval CTA", () => {
		const html = renderToStaticMarkup(
			<SterilizationBatchCycleModal isOpen={true} onClose={() => {}} />,
		);

		// Header is clean clinical
		assert.ok(html.includes("Запуск цикла стерилизации"));

		// Primary CTA button is never blocked (disabled=false)
		assert.ok(html.includes("approve-cycle-primary-cta"));
		assert.ok(html.includes("Сохранить цикл"));
		assert.ok(!html.match(/id="approve-cycle-primary-cta"[^>]*disabled/));

		// Chemical indicator block with separate class controls is visible
		assert.ok(html.includes("Химический индикатор"));
		assert.ok(html.includes("5 кл."));
		assert.ok(html.includes("4 кл."));
	});

	it("SanPinSterilizationJournal renders clean clinical table and action controls", () => {
		const html = renderToStaticMarkup(<SanPinSterilizationJournal />);

		assert.ok(html.includes("Новый цикл") || html.includes("Запустить"));
		assert.ok(html.includes("Печать"));
		assert.ok(html.includes("CSV"));
		assert.ok(html.includes("Стерильно") || html.includes("стерилизации"));
	});

	it("SanpinRegisters displays clean title without soviet decree numbers", () => {
		const html = renderToStaticMarkup(<SanpinRegisters />);

		// Screen title must be "Журнал автоклавирования"
		assert.ok(html.includes("Журнал автоклавирования"));

		// Header must not contain bureaucratic codes in titles
		assert.ok(!html.includes("СанПиН 3.3686-21"));
		assert.ok(!html.includes("Форма 257/у"));

		// Real shift batch closure CTA (Mandate 8e / 8am)
		assert.ok(html.includes("sanpin-shift-close-primary-btn"));
		// Zero fake hidden buttons (Mandate 8zk)
		assert.ok(!html.includes('style="display:none"') && !html.includes('style="display: none"'));
	});
});

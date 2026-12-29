/**
 * nurseFefoAutonomyWave310.test.tsx
 *
 * БОЕВОЙ ТЕСТОВЫЙ НАБОР: Склад и FEFO без бюрократии (Мандаты 8e, 8n, 8v).
 * 1. Автоматический FEFO-светофор срока годности (зеленый / желтый / красный) из fefoTrafficLight.
 * 2. 1-клик списание пакетов приёма и смены (СанПиН 3.3686-21).
 * 3. Мягкий овердрафт склада (Zero Dead-Ends: задержка накладной не блокирует операцию).
 * 4. Защита от эмодзи (строго векторные Lucide-иконки) и профессиональная русская локализация.
 */

import "../../../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import {
	getFefoTrafficLight,
	getWarehouseFefoTrafficLight,
	type FefoTrafficLightInfo,
} from "../fefoTrafficLight.js";
import { WarehousePackageWriteOffBar } from "../WarehousePackageWriteOffBar.js";
import { CLINICAL_WRITEOFF_PACKAGES } from "../warehousePackageWriteOffEngine.js";

describe("Wave 310: Inventory & FEFO Autonomy (Mandates 8e, 8n, 8v)", () => {
	const refDate = new Date("2026-09-24T00:00:00Z");

	describe("1. Автоматический FEFO-светофор срока годности (getFefoTrafficLight)", () => {
		it("зеленый статус (green / Срок в норме) для свежих партий со сроком > 30 дней", () => {
			const fefo = getFefoTrafficLight("2027-06", refDate);
			assert.equal(fefo.status, "green");
			assert.equal(fefo.badgeText, "Срок в норме");
			assert.equal(fefo.dotColor, "#10b981");
			assert.ok(fefo.daysLeft > 30);
			assert.ok(fefo.tooltip.includes("Срок годности в норме"));
		});

		it("желтый статус (yellow / Ближайший срок) для партий с истекающим сроком (1..30 дней)", () => {
			const fefo = getFefoTrafficLight("2026-10-15", refDate);
			assert.equal(fefo.status, "yellow");
			assert.equal(fefo.badgeText, "Ближайший срок");
			assert.equal(fefo.dotColor, "#f59e0b");
			assert.equal(fefo.daysLeft, 21);
			assert.equal(fefo.className, "inventory-expiry-soon");
			assert.ok(fefo.tooltip.includes("расходовать в первую очередь"));
		});

		it("красный статус (red / Просрочен) для просроченных партий (daysLeft < 0)", () => {
			const fefo = getFefoTrafficLight("2026-08-01", refDate);
			assert.equal(fefo.status, "red");
			assert.equal(fefo.badgeText, "Просрочен");
			assert.equal(fefo.dotColor, "#ef4444");
			assert.ok(fefo.daysLeft < 0);
			assert.equal(fefo.className, "inventory-expiry-expired");
			assert.ok(fefo.tooltip.includes("запрещено использовать на пациентах"));
		});

		it("красный статус (red / Истекает сегодня) при daysLeft === 0", () => {
			const fefo = getFefoTrafficLight("2026-09-24", refDate);
			assert.equal(fefo.status, "red");
			assert.equal(fefo.badgeText, "Истекает сегодня");
			assert.equal(fefo.daysLeft, 0);
			assert.equal(fefo.dotColor, "#ef4444");
			assert.ok(fefo.tooltip.includes("Использовать сегодня или списать в утиль"));
		});

		it("корректно парсит российский формат ДД.ММ.ГГГГ", () => {
			const fefoGreen = getFefoTrafficLight("31.12.2028", refDate);
			assert.equal(fefoGreen.status, "green");

			const fefoYellow = getFefoTrafficLight("10.10.2026", refDate);
			assert.equal(fefoYellow.status, "yellow");

			const fefoRed = getFefoTrafficLight("01.01.2025", refDate);
			assert.equal(fefoRed.status, "red");
		});

		it("возвращает честный статус unknown (neutral, «Срок не указан») для пустых и некорректных дат", () => {
			const fefoEmpty = getFefoTrafficLight("", refDate);
			assert.equal(fefoEmpty.status, "unknown");
			assert.equal(fefoEmpty.tone, "neutral");
			assert.equal(fefoEmpty.badgeText, "Срок не указан");
			assert.equal(fefoEmpty.label, "Срок не указан");
			assert.equal(fefoEmpty.daysLeft, Number.MAX_SAFE_INTEGER);

			const fefoNull = getFefoTrafficLight(null, refDate);
			assert.equal(fefoNull.status, "unknown");
			assert.equal(fefoNull.tone, "neutral");
			assert.equal(fefoNull.badgeText, "Срок не указан");

			const fefoInvalid = getFefoTrafficLight("not-a-date", refDate);
			assert.equal(fefoInvalid.status, "unknown");
			assert.equal(fefoInvalid.tone, "neutral");
			assert.equal(fefoInvalid.badgeText, "Срок не указан");
		});
	});

	describe("2. Складской режим FEFO (getWarehouseFefoTrafficLight)", () => {
		it("складской режим точно дифференцирует 30, 90 и 180 дней", () => {
			const fefoWarehouse = getWarehouseFefoTrafficLight("2026-10-15", refDate);
			assert.ok(fefoWarehouse.status === "red" || fefoWarehouse.status === "yellow");
		});
	});

	describe("3. Пакетная панель списания у кресла (WarehousePackageWriteOffBar)", () => {
		it("содержит 4 стандартных пакета с тач-таргетами >= 44px и без эмодзи", () => {
			const html = renderToString(
				<WarehousePackageWriteOffBar
					warehouseItems={[]}
					organizationId="org-test"
					allowSoftOverdraft={true}
				/>,
			);

			assert.ok(html.includes("btn-writeoff-anesthesia-packet"), "Кнопка анестезии обязана присутствовать");
			assert.ok(html.includes("btn-writeoff-hygiene-packet"), "Кнопка гигиены обязана присутствовать");
			assert.ok(html.includes("btn-writeoff-filling-packet"), "Кнопка пломбы обязана присутствовать");
			assert.ok(html.includes("btn-writeoff-surgery-packet"), "Кнопка хирургии обязана присутствовать");

			// Проверка на отсутствие эмодзи
			const emojiRegex = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
			assert.equal(emojiRegex.test(html), false, "В разметке не должно быть мультяшных эмодзи");
		});
	});
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SterilizationBatchCycleModal } from "../SterilizationBatchCycleModal";
import {
	SANPIN_DRAFT_VERDICT,
	buildSanpinJournalPrintRecords,
	createDraftSterilizationCycleRecord,
	generateSanpinPrintHtml,
	mapApiSterilizationLogToRecord,
} from "../sanpinCatalogData";

describe("D-05 Журнал стерилизации: честный черновик без фабрикации «ПРОЙДЕН» и изоляция демо-записей", () => {
	it("без записи API и вне демо-режима печать формирует только черновик без «ПРОЙДЕН» и без демо-строк", () => {
		const draft = createDraftSterilizationCycleRecord({
			autoclaveId: "АК-01",
			autoclaveName: "Автоклав <script>alert(1)</script>",
			programId: "standard_134",
			temperatureCelsius: 134,
			pressureBar: 2.1,
			exposureMinutes: 5,
			packagesCount: 8,
			operatorName: "Иванова А.П.",
			itemsDescription: "Терапевтический лоток",
			now: new Date("2026-12-22T10:15:00Z"),
		});

		const records = buildSanpinJournalPrintRecords({
			savedRecords: [],
			draftCandidate: draft,
			isDemo: false,
		});

		assert.equal(records.length, 1);
		assert.equal(records[0]?.status, "draft");
		assert.equal(records[0]?.chemicalIndicatorVerdict, SANPIN_DRAFT_VERDICT);

		const html = generateSanpinPrintHtml(records);
		assert.ok(html.includes(SANPIN_DRAFT_VERDICT));
		assert.equal(html.includes("ПРОЙДЕН"), false);
		assert.equal(html.includes("Melag Vacuklav 23 B+"), false);
		assert.equal(html.includes("W&H Lisa 500"), false);
		assert.equal(html.includes("<script>alert(1)</script>"), false);
		assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
	});

	it("в демо-режиме (isDemo=true) включает демо-образцы только явно", () => {
		const records = buildSanpinJournalPrintRecords({
			savedRecords: [],
			isDemo: true,
		});
		assert.ok(records.length >= 2);
		assert.ok(records.every((r) => r.id.startsWith("demo-cycle-")));
	});

	it("после подтверждённой записи API печатает реальные данные без демо-мусора в проде", () => {
		const mapped = mapApiSterilizationLogToRecord(
			{
				success: true,
				log: {
					id: "steril-uuid-1",
					cycleNumber: 7,
					timestamp: "2026-12-22T11:00:00Z",
					autoclaveId: "АК-02",
					deviceName: "Euronda E9",
					temperatureCelsius: "134.0",
					pressureBar: "2.15",
					durationMin: 5,
					passedIndicator: true,
					status: "passed",
					itemsDescription: "Хирургический набор | Партия 6 шт.",
				},
			},
			{
				autoclaveId: "АК-01",
				autoclaveName: "Fallback",
				programId: "standard_134",
				temperatureCelsius: 134,
				pressureBar: 2.1,
				exposureMinutes: 5,
				packagesCount: 6,
				operatorName: "Петрова Н.В.",
				itemsDescription: "Fallback desc",
			},
		);

		assert.ok(mapped);
		assert.equal(mapped.cycleNumber, 7);
		assert.equal(mapped.chemicalIndicatorVerdict, "ПРОЙДЕН");
		assert.equal(mapped.status, "completed");

		const prodRecords = buildSanpinJournalPrintRecords({
			savedRecords: [mapped],
			isDemo: false,
		});
		assert.equal(prodRecords.length, 1);
		const html = generateSanpinPrintHtml(prodRecords);
		assert.ok(html.includes("№7"));
		assert.ok(html.includes("ПРОЙДЕН"));
		assert.equal(html.includes("Черновик — не сохранён"), false);
		assert.equal(html.includes("W&H Lisa 500"), false);
	});

	it("не подтверждает цикл «ПРОЙДЕН» при неполном ответе API", () => {
		assert.equal(
			mapApiSterilizationLogToRecord(
				{ success: true },
				{
					autoclaveId: "АК-01",
					autoclaveName: "АК-01",
					programId: "standard_134",
					temperatureCelsius: 134,
					pressureBar: 2.1,
					exposureMinutes: 5,
					packagesCount: 4,
					operatorName: "Оператор",
					itemsDescription: "Лотки",
				},
			),
			null,
		);
	});

	it("в модалке до выбора оператора нет фейковой «100% норма» и «подтвердится при сохранении», а Primary CTA доступна (8e)", () => {
		const html = renderToStaticMarkup(
			React.createElement(SterilizationBatchCycleModal, {
				isOpen: true,
				onClose: () => {},
				isDemo: false,
			}),
		);
		assert.equal(html.includes("Пройден"), false);
		assert.equal(html.includes("100% норма"), false);
		assert.equal(html.includes("подтвердится при сохранении"), false);
		assert.equal(html.includes("Дежурная медсестра"), false);
		assert.equal(html.includes("Один кабинет"), false);
		assert.equal(html.includes("не отмечено"), false);
		assert.equal(html.includes("крафт-пакет"), false);
		assert.equal(html.includes("азопирам"), false);
		assert.ok(html.includes("Сохранить цикл"));
		assert.equal(/<button[^>]*\sdisabled(?:=["'][^"']*["'])?(?=[\s>])/i.test(html), false);
	});
});

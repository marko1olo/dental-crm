/**
 * apps/web/src/components/sanpin/__tests__/sanPinSterilizationJournalSuite.test.tsx
 *
 * Red Team Runtime Behavioral Test Suite (СанПиН 3.3686-21):
 * 1. Kraft barcode parsing & statutory pouch snippet.
 * 2. SanPinSterilizationJournal DOM rendering, zero emojis, zero forbidden dev jargon.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { SanPinSterilizationJournal } from "../SanPinSterilizationJournal";
import {
	formatCycleBatchLabel,
	formatCycleNumberLabel,
	formatCycleTelemetryValue,
	formatPackagesCountRu,
	formatShiftBatchButtonLabel,
	resolveCycleBatchCount,
	resolveCyclePsoPresentation,
	resolveCycleStatusPresentation,
	resolveSanPinCycleStatus,
	summarizeCycleStatuses,
	type SanPinCycleEntry,
} from "../journalModules";
import { buildShiftAutofillRequestBody } from "../journalModules/useSanPinBatchActions";
import {
	mapRawSanPinCycleRow,
	resolveEmptySanPinCycles,
	resolveInitialSanPinCycles,
} from "../journalModules/useSanPinCyclesFetch";

describe("SANPIN STERILIZATION JOURNAL SUITE", () => {
	describe("1. Журнал стерилизации СанПиН (SanPinSterilizationJournal)", () => {
		it("рендерит журнал с циклами, автоклавами, индикатором и без эмодзи/дев-жаргона", () => {
			const html = renderToStaticMarkup(<SanPinSterilizationJournal />);

			assert.ok(html.includes("Журнал автоклавирования") || html.includes("Журнал стерилизации"));
			assert.ok(html.includes("Новый цикл"));
			assert.ok(html.includes("Нет записей стерилизации за выбранный период"));
			assert.ok(html.includes("Создать черновик цикла (134°C)"));
			assert.equal(html.includes("12 наборов"), false);
			assert.equal(html.includes("Смена стерилизации (12 пакетов)"), false);
			assert.ok(html.includes("Все автоклавы"));
			assert.equal(html.includes("Melag Vacuklav 23B+"), false);
			assert.equal(html.includes("Петрова Е. В."), false);
			assert.equal(html.includes("27 наборов"), false);
			const htmlText = html.replace(/<[^>]+>/g, " ");
			assert.equal(htmlText.includes("100%"), false);
			assert.equal(htmlText.includes("Все индикаторы 5 класса в норме (100%)"), false);
			assert.equal(htmlText.includes("Дежурная медсестра ЦСО"), false);
			assert.equal(htmlText.includes("Паровой Класс B"), false);
			assert.equal(html.includes("border-black/15"), false);
			assert.equal(html.includes("border-black/25"), false);

			assert.equal(/\p{Extended_Pictographic}/u.test(html.replace(/[✓✕•→]/g, "")), false);
			assert.equal(html.includes("1-клик") || html.includes("1-Click"), false);
			assert.equal(html.includes("овербукинг") || html.includes("overbooking"), false);
		});

		it("не подменяет 0 и пустой размер партии на фантомные 25 в хелперах и DOM-таблице/карточках", () => {
			assert.equal(resolveCycleBatchCount({ batchSize: 0, kraftPouchesCount: 15 }), 0);
			assert.equal(resolveCycleBatchCount({ batchSize: undefined, kraftPouchesCount: undefined }), null);
			assert.equal(resolveCycleBatchCount({ batchSize: undefined, kraftPouchesCount: 7 }), 7);
			assert.equal(resolveCycleBatchCount({ batchSize: -5, kraftPouchesCount: Number.NaN }), null);
			assert.equal(resolveCycleBatchCount({ batchSize: 12.9, kraftPouchesCount: undefined }), 12);

			assert.equal(formatCycleBatchLabel({ batchSize: 0, kraftPouchesCount: 0 }, "наборов"), "0 наборов");
			assert.equal(formatCycleBatchLabel({ batchSize: undefined, kraftPouchesCount: undefined }, "наборов"), "—");
			assert.equal(formatCycleBatchLabel({ batchSize: 0, kraftPouchesCount: 0 }, "лотков"), "0 лотков");

			const baseCycle: SanPinCycleEntry = {
				id: "cyc-zero-test",
				date: "2026-12-25",
				time: "10:00",
				cycleNumber: 9,
				autoclaveCode: "АК-09",
				autoclaveModel: "Test Autoclave",
				temperatureC: 134,
				pressureBar: 2.15,
				durationMin: 5,
				regimeName: "Режим B",
				indicatorClass: "5",
				colorBefore: "Бежевый",
				colorBeforeHex: "#d4b896",
				colorAfter: "Темно-коричневый",
				colorAfterHex: "#3e2723",
				isIndicatorNorm: true,
				pouchCodes: [],
				itemsSummary: "Проверка нулевой партии",
				operatorName: "Тестовый оператор",
				status: "passed",
				batchSize: 0,
				kraftPouchesCount: 0,
			};
			const missingCycle: SanPinCycleEntry = {
				...baseCycle,
				id: "cyc-missing-test",
				batchSize: undefined,
				kraftPouchesCount: undefined,
			};
			const total = [baseCycle, missingCycle].reduce((acc, c) => acc + (resolveCycleBatchCount(c) ?? 0), 0);
			assert.equal(total, 0);
		});

		it("честно отображает failed/quarantine/untested циклы и реальную сводку в футере без ложных «Стерильно»/«Норма»/«100%»", () => {
			assert.equal(resolveSanPinCycleStatus("failed", true), "failed");
			assert.equal(resolveSanPinCycleStatus("passed", false), "failed");
			assert.equal(resolveSanPinCycleStatus("quarantined", true), "quarantine");
			assert.equal(resolveSanPinCycleStatus("untested", undefined), "quarantine");
			assert.equal(resolveSanPinCycleStatus(undefined, undefined), "quarantine");
			assert.equal(resolveSanPinCycleStatus("passed", true), "passed");

			const baseCycle: SanPinCycleEntry = {
				id: "cyc-status-base",
				date: "2026-12-25",
				time: "11:00",
				cycleNumber: 10,
				autoclaveCode: "АК-01",
				autoclaveModel: "Melag Vacuklav 23B+",
				temperatureC: 134,
				pressureBar: 2.1,
				durationMin: 5,
				regimeName: "Режим B",
				indicatorClass: "5",
				colorBefore: "Бежевый",
				colorBeforeHex: "#d4b896",
				colorAfter: "Светло-желтый",
				colorAfterHex: "#fff9c4",
				isIndicatorNorm: false,
				pouchCodes: [],
				itemsSummary: "Неудачный цикл",
				operatorName: "Оператор теста",
				status: "failed",
				batchSize: 12,
				psoStatus: "defect",
				kraftPouchesCount: 12,
			};
			const quarantineCycle: SanPinCycleEntry = {
				...baseCycle,
				id: "cyc-status-quarantine",
				cycleNumber: 11,
				isIndicatorNorm: true,
				status: "quarantined",
				psoStatus: "none",
				itemsSummary: "Цикл на карантине",
			};
			const passedCycle: SanPinCycleEntry = {
				...baseCycle,
				id: "cyc-status-passed",
				cycleNumber: 12,
				isIndicatorNorm: true,
				status: "passed",
				psoStatus: "norm",
				itemsSummary: "Пройденный цикл",
			};

			const failedPresentation = resolveCycleStatusPresentation(baseCycle);
			assert.equal(failedPresentation.resultLabel, "Брак");
			assert.equal(failedPresentation.indicatorStatusLabel, "Не пройдено");
			assert.equal(failedPresentation.isPassed, false);

			const quarantinePresentation = resolveCycleStatusPresentation(quarantineCycle);
			assert.equal(quarantinePresentation.resultLabel, "Карантин");
			assert.equal(quarantinePresentation.indicatorStatusLabel, "Не подтверждено");
			assert.equal(quarantinePresentation.isPassed, false);

			assert.equal(resolveCyclePsoPresentation("defect").compactLabel, "Очистка: брак");
			assert.equal(resolveCyclePsoPresentation("none").compactLabel, "Очистка: нет данных");
			assert.equal(resolveCyclePsoPresentation("norm").compactLabel, "Очистка: норма");

			const mixedSummary = summarizeCycleStatuses([passedCycle, baseCycle, quarantineCycle]);
			assert.equal(mixedSummary.text, "Пройдено: 1 из 3, брак: 1, карантин: 1");
			assert.equal(mixedSummary.badgeLabel, "Брак: 1");
			assert.equal(mixedSummary.text.includes("100%"), false);

			const emptySummary = summarizeCycleStatuses([]);
			assert.equal(emptySummary.text, "Циклов за период нет");
			assert.equal(emptySummary.badgeLabel, "Нет данных");
			assert.equal(emptySummary.text.includes("100%"), false);

			const journalHtml = renderToStaticMarkup(<SanPinSterilizationJournal />);
			assert.equal(journalHtml.includes("Все индикаторы 5 класса в норме (100%)"), false);
			assert.ok(journalHtml.includes("Циклов за период нет"));
			assert.equal(journalHtml.includes("27 наборов"), false);
		});

		it("маппит часовой пояс клиники, null-телеметрию, пустой бренд индикатора и forceOverwrite=false", () => {
			const midnightSamara = mapRawSanPinCycleRow(
				{
					id: "cyc-samara-1",
					timestamp: "2026-12-25T20:30:00Z", // 2026-12-26 00:30 Europe/Samara (+4), still 2026-12-25 MSK (+3)
					status: "quarantined",
					passedIndicator: null,
					cycleNumber: null,
					temperatureCelsius: null,
					pressureBar: undefined,
					durationMin: "",
					regimeName: null,
					indicatorType: "class5_integrating",
					indicatorBrand: null,
					deviceName: null,
					autoclaveId: null,
				},
				0,
				"Europe/Samara",
			);
			const midnightMsk = mapRawSanPinCycleRow(
				{
					id: "cyc-msk-1",
					timestamp: "2026-12-25T20:30:00Z",
					status: "quarantined",
				},
				0,
				"Europe/Moscow",
			);
			assert.equal(midnightSamara.date, "2026-12-26");
			assert.equal(midnightSamara.time, "00:30");
			assert.equal(midnightMsk.date, "2026-12-25");
			assert.equal(midnightMsk.time, "23:30");
			assert.equal(midnightSamara.cycleNumber, null);
			assert.equal(midnightSamara.temperatureC, null);
			assert.equal(midnightSamara.pressureBar, null);
			assert.equal(midnightSamara.durationMin, null);
			assert.equal(midnightSamara.regimeName, "—");
			assert.equal(midnightSamara.autoclaveCode, "—");
			assert.equal(midnightSamara.autoclaveModel, "—");
			assert.equal(midnightSamara.indicatorBrand, undefined);
			assert.equal(midnightSamara.colorAfter, "Не проверено");
			assert.equal(midnightSamara.colorAfterHex, "var(--line)");
			assert.equal(midnightSamara.isIndicatorNorm, null);
			assert.equal(midnightSamara.psoStatus, "none");
			assert.equal(formatCycleNumberLabel(midnightSamara.cycleNumber), "—");
			assert.equal(formatCycleTelemetryValue(midnightSamara.temperatureC, "°C"), "—");
			assert.equal(formatCycleTelemetryValue(midnightSamara.pressureBar, " бар"), "—");
			assert.equal(formatCycleTelemetryValue(midnightSamara.durationMin, " мин"), "—");

			const assertPending = mapRawSanPinCycleRow(
				{
					id: "cyc-pending-1",
					timestamp: "2026-12-25T20:30:00Z",
					status: "pending",
					passedIndicator: null,
				},
				0,
				"Europe/Samara",
			);
			assert.equal(assertPending.status, "quarantine");
			assert.equal(assertPending.isIndicatorNorm, null);
			assert.equal(assertPending.colorAfter, "Не проверено");
			assert.equal(assertPending.colorAfterHex, "var(--line)");
			const pendingSummary = summarizeCycleStatuses([assertPending]);
			assert.equal(pendingSummary.quarantine, 1);
			assert.equal(pendingSummary.passed, 0);
			assert.equal(pendingSummary.text.includes("100%"), false);

			const shiftBodyNoDevice = buildShiftAutofillRequestBody({
				targetPeriod: "shift",
				todayStr: "2026-12-26",
				year: 2026,
				month: 12,
				shiftAutoclave: undefined,
			});
			assert.equal("forceOverwrite" in shiftBodyNoDevice && shiftBodyNoDevice.forceOverwrite, false);
			assert.equal("autoclaveId" in shiftBodyNoDevice, false);
			assert.equal(JSON.stringify(shiftBodyNoDevice).includes("Euronda"), false);
			assert.equal(JSON.stringify(shiftBodyNoDevice).includes("АК-01"), false);
		});

		it("упавший fetch не подсовывает DEFAULT_CYCLES и показывает честную ошибку с повтором", async () => {
			assert.deepEqual(resolveInitialSanPinCycles(false), []);
			assert.deepEqual(resolveEmptySanPinCycles(false), []);
			assert.ok(resolveInitialSanPinCycles(true).length > 0);
			assert.ok(resolveEmptySanPinCycles(true).length > 0);

			const originalFetch = globalThis.fetch;
			globalThis.fetch = (async () => new Response("Service Unavailable", { status: 503 })) as typeof fetch;
			try {
				const { fetchSterilizationCyclesApi } = await import("../../../services/sanpinApi");
				await assert.rejects(() => fetchSterilizationCyclesApi({ period: "day" }));
			} finally {
				globalThis.fetch = originalFetch;
			}
			assert.equal(formatPackagesCountRu(1), "1 набор");
			assert.equal(formatPackagesCountRu(2), "2 набора");
			assert.equal(formatPackagesCountRu(5), "5 наборов");
			assert.equal(formatPackagesCountRu(11), "11 наборов");
			assert.equal(formatPackagesCountRu(21), "21 набор");
			assert.equal(formatPackagesCountRu(22), "22 набора");
		});

		it("синхронизирует число наборов на кнопках пакетной стерилизации с реально отправляемым значением", () => {
			assert.equal(formatPackagesCountRu(1), "1 набор");
			assert.equal(formatPackagesCountRu(2), "2 набора");
			assert.equal(formatPackagesCountRu(12), "12 наборов");
			assert.equal(formatShiftBatchButtonLabel(12, 134), "Пакетная стерилизация смены (12 наборов, 134°C)");
			assert.equal(formatShiftBatchButtonLabel(8, 121), "Пакетная стерилизация смены (8 наборов, 121°C)");
		});
	});
});

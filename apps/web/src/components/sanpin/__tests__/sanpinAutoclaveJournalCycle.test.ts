/**
 * ============================================================================
 * ЖУРНАЛ АВТОКЛАВИРОВАНИЯ И СТЕРИЛИЗАЦИИ (Мандаты 8b, 8e, 8n, 8x)
 * Модульные тесты пакетной обработки смены, контроля цикла (134°C, 2.1 бар),
 * списания расходников со склада (Soft Negative Stock) и автономии врача.
 * ============================================================================
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
	evaluateCycleParameters,
	evaluate5ChamberPoints,
	createDefault5ChamberPoints,
	checkNextBioControlDeadline,
	createForm257Record as createSterilizationLogRecord,
	createForm257Record,
	exportForm257ToCsv,
	generateForm257PrintHtml,
	processConsumablesStockDeduction,
	createChairsidePouchRecord,
	formatSterilizationDiarySnippet,
	DEFAULT_CHAIRSIDE_STERILITY_SNIPPET,
} from "@dental/shared";
import { detectMissingSterilizationDays } from "../sanpinCatalogData";

describe("Журнал автоклавирования — 1-клик пакетная обработка смены", () => {
	it("1-клик пакетная норма: пустые контрольные точки автоматически принимаются как 100% норма", () => {
		const res = evaluate5ChamberPoints([]);
		assert.equal(res.areAllPointsPassed, true);
		assert.equal(res.passedPointsCount, 5);
		assert.equal(res.failedPointsCount, 0);
		assert.ok(res.summaryRu.includes("СТЕРИЛЬНО"));
	});

	it("создает дефолтные индикаторы смены 134°C со статусом passed без ручного ввода", () => {
		const points = createDefault5ChamberPoints("class_5_steam_134", true);
		assert.equal(points.length, 5);
		assert.ok(points.every((p) => p.status === "passed"));
		assert.equal(evaluate5ChamberPoints(points).areAllPointsPassed, true);
	});

	it("валидирует стандартный режим автоклава 134°C, 2.1 бар, 5 мин как СТЕРИЛЬНО", () => {
		const res = evaluateCycleParameters("steam_134_5min", {
			actualTemperatureCelsius: 134.5, actualPressureBar: 2.15, actualExposureMinutes: 5.0,
		});
		assert.equal(res.isCompliant, true);
		assert.equal(res.failureReasons.length, 0);
	});

	it("отсекает физически невозможные параметры цикла (время <= 0 или температура < 134°C)", () => {
		assert.equal(evaluateCycleParameters("steam_134_5min", {
			actualTemperatureCelsius: 134.5, actualPressureBar: 2.15, actualExposureMinutes: 0,
		}).isCompliant, false);
		assert.equal(evaluateCycleParameters("steam_134_5min", {
			actualTemperatureCelsius: 130.0, actualPressureBar: 2.15, actualExposureMinutes: 5.0,
		}).isCompliant, false);
	});

	it("формирует запись журнала автоклавирования с цифровым штампом целостности", () => {
		const record = createSterilizationLogRecord({
			date: "2026-10-25", cycleNumber: 1, sterilizerId: "autoclave-melag-vacuklav-23b",
			regimeId: "steam_134_5min",
			sensors: { actualTemperatureCelsius: 134.5, actualPressureBar: 2.15, actualExposureMinutes: 5.0 },
			itemsDescriptionRu: "Стоматологический инструментарий смены (смотровые, терапия)",
			packsCount: 27, packagingType: "kraft_pouch_sealed",
			chamberPoints: createDefault5ChamberPoints("class_5_steam_134", true),
			operatorStaffFullName: "Медсестра ЦСО", isHeadNurseVerified: true,
		});
		assert.equal(record.status, "sterile_passed");
		assert.ok(record.digitalStampHash.length > 10);
	});

	it("экспортирует журнал в CSV и генерирует чистую печатную HTML форму без советского канцелярита", () => {
		const record = createForm257Record({
			date: "2026-10-25", cycleNumber: 1, sterilizerId: "autoclave-melag-vacuklav-23b",
			regimeId: "steam_134_5min",
			sensors: { actualTemperatureCelsius: 134.0, actualPressureBar: 2.1, actualExposureMinutes: 5.0 },
			itemsDescriptionRu: "Наборы инструментов смены", packsCount: 20,
			packagingType: "kraft_pouch_sealed",
			chamberPoints: createDefault5ChamberPoints("class_5_steam_134", true),
			operatorStaffFullName: "Медсестра ЦСО",
		});
		assert.ok(exportForm257ToCsv([record]).includes("MELAG"));
		const html = generateForm257PrintHtml([record]);
		assert.ok(html.includes("ЖУРНАЛ АВТОКЛАВИРОВАНИЯ И СТЕРИЛИЗАЦИИ") || html.includes("ЖУРНАЛ"));
		assert.ok(html.includes("table-layout: fixed"));
	});

	it("контролирует регулярность биоконтроля автоклава (1 раз в 6 месяцев)", () => {
		const now = new Date("2026-10-25T10:00:00Z");
		assert.equal(checkNextBioControlDeadline("2026-08-01", now).isOverdue, false);
		assert.equal(checkNextBioControlDeadline("2025-10-01", now).isOverdue, true);
	});

	it("детектирует пропущенные дни автоклавирования при наличии приемов пациентов", () => {
		const audit = detectMissingSterilizationDays([{ date: "2026-10-24" }], ["2026-10-24", "2026-10-25"]);
		assert.equal(audit.isMissingAutoclaveLog, true);
		assert.deepEqual(audit.missingDates, ["2026-10-25"]);
	});

	it("гарантирует списание крафт-пакетов пакетом на смену по Soft Negative Stock (Мандат 8n)", () => {
		const deduction = processConsumablesStockDeduction(
			[
				{
					serviceCode: "SANPIN-KRAFT",
					serviceTitle: "Крафт-пакеты стерилизационные смены",
					inventoryItemId: "kraft-pouch-100x200",
					itemName: "Крафт-пакет самоклеящийся 100х200 мм",
					category: "ppe",
					unit: "шт.",
					requiredQuantity: 27,
					unitCostPriceKopecks: 500,
					totalCostPriceKopecks: 13500,
					isMandatory: true,
				},
			],
			{ "kraft-pouch-100x200": 10 },
			{ allowOverdraft: true },
		);
		assert.equal(deduction.hasOverdraft, true);
		assert.equal(deduction.runningStocks["kraft-pouch-100x200"], -17);
	});

	it("гарантирует автономию врача у кресла: лоток подается стерильным без поштучного пикания (Мандат 8e)", () => {
		const pouch = createChairsidePouchRecord({
			trayKind: "therapy_basic",
		});
		const snippet = formatSterilizationDiarySnippet({
			pouchCode: pouch.pouchCode,
			indicatorClass: pouch.indicator.indicatorClass,
		});
		assert.equal(pouch.isExpired, false);
		assert.equal(pouch.indicator.isPassed, true);
		assert.equal(pouch.form257Link.isLinked, true);
		assert.equal(pouch.form257Link.recordId.startsWith("F257-"), true);
		assert.equal(snippet.includes("сработал"), true);
		assert.equal(formatSterilizationDiarySnippet(), DEFAULT_CHAIRSIDE_STERILITY_SNIPPET);
	});
});
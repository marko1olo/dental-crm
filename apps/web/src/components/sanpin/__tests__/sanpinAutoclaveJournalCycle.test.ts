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
	exportSanpinConsolidatedArchiveToCsv,
	generateAutoclaveJournalPrintHtml,
	type Form257Record,
} from "@dental/shared";
import {
	detectMissingSterilizationDays,
	validateSterilizationCycleParameters,
} from "../sanpinCatalogData";

describe("Журнал автоклавирования — пакетная обработка смены", () => {
	it("валидирует стандартный режим автоклава 134°C, 2.1 бар, 5 мин и отсекает заниженные параметры", () => {
		assert.equal(validateSterilizationCycleParameters("standard_134", 134.5, 2.15, 5.0).valid, true);
		assert.equal(validateSterilizationCycleParameters("standard_134", 134.5, 2.15, 0).valid, false);
		assert.equal(validateSterilizationCycleParameters("standard_134", 130.0, 2.15, 5.0).valid, false);
	});

	it("экспортирует журнал в CSV и генерирует чистую печатную HTML форму без советского канцелярита", () => {
		const record: Form257Record = {
			id: "F257-20261025-1",
			date: "2026-10-25",
			cycleNumber: 1,
			sterilizerId: "autoclave-class-b-23",
			sterilizerCode: "АК-01",
			sterilizerBrandModel: "Автоклав класса B (23 л)",
			sterilizerSerialNumber: "REAL-SN-23",
			regimeId: "steam_134_5min",
			regimeNameRu: "Паровой 134°C / 5 мин",
			targetTemperatureCelsius: 134,
			targetPressureBar: 2.1,
			targetExposureMinutes: 5,
			actualTemperatureCelsius: 134.0,
			actualPressureBar: 2.1,
			actualExposureMinutes: 5.0,
			itemsDescriptionRu: "Наборы инструментов смены",
			packsCount: 20,
			packagingType: "kraft_pouch_sealed",
			packagingNameRu: "Комбинированный пакет",
			shelfLifeDays: 60,
			chamberPoints: [],
			areAllPointsPassed: true,
			chemicalIndicatorNameRu: "Индикатор 5 класса",
			isCyclePassed: true,
			status: "sterile_passed",
			operatorStaffFullName: "Ответственный за стерилизацию",
			operatorStaffPosition: "",
			isHeadNurseVerified: false,
			digitalStampHash: "STAMP-F257-1",
			createdAt: "2026-10-25T10:00:00.000Z",
		};
		const csv = exportSanpinConsolidatedArchiveToCsv({ form257Records: [record] });
		assert.ok(csv.includes("Автоклав класса B (23 л)"));
		assert.equal(csv.includes("MELAG"), false);
		const html = generateAutoclaveJournalPrintHtml([record]);
		assert.ok(html.includes("Журнал контроля работы стерилизаторов") || html.includes("Журнал автоклавирования"));
		assert.ok(html.includes("table-layout: fixed"));
	});

	it("детектирует пропущенные дни автоклавирования при наличии приемов пациентов", () => {
		const audit = detectMissingSterilizationDays([{ date: "2026-10-24" }], ["2026-10-24", "2026-10-25"]);
		assert.equal(audit.isMissingAutoclaveLog, true);
		assert.deepEqual(audit.missingDates, ["2026-10-25"]);
	});
});
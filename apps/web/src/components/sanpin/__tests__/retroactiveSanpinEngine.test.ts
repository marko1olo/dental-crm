import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
	AUTOCLAVE_REGIME_PRESETS,
	STATUTORY_CLINIC_CABINETS,
	calculatePeriodDateRange,
	calculateRetroactiveBatchStats,
	exportRetroactiveBatchToCsv,
	generateRetroactiveDossierPrintHtml,
	generateRetroactiveSanpinDays,
	type RetroactiveGenerationOptions,
} from "../retroactiveSanpinEngine.js";
import {
	calculateAutoclaveCycles,
	calculateEstimatedTrays,
} from "../retroactiveSanpin/retroactiveCycleGenerator.js";
import { resolveAutoclaveRegime } from "../retroactiveSanpin/retroactiveAutoclaveMatcher.js";

describe("Retroactive Autoclave Batch Engine (Wave 2 clean)", () => {
	it("provides clean cabinets and autoclave presets without fake doctors or foreign brands", () => {
		assert.equal(STATUTORY_CLINIC_CABINETS.length, 4);
		assert.equal(STATUTORY_CLINIC_CABINETS.some((c) => c.defaultDoctor.includes("ЦСО")), false);
		assert.equal(STATUTORY_CLINIC_CABINETS.some((c) => c.defaultDoctor.includes("Врач-стоматолог")), false);
		assert.equal(calculateRetroactiveBatchStats([]).compliancePercentage, 0);
		const standardB = resolveAutoclaveRegime("steam_134_5min");
		assert.equal(standardB.temperatureCelsius, 134);
		assert.equal(standardB.durationMinutes, 5);
		assert.equal(standardB.pressureBar, 2.15);
		assert.equal(AUTOCLAVE_REGIME_PRESETS.some((p) => /Melag|Euronda|Винар/i.test(p.indicatorNameRu)), false);
	});

	it("calculates period ranges and autoclave cycles cleanly", () => {
		const ref = "2026-10-15";
		const lastWeek = calculatePeriodDateRange("last_week", undefined, undefined, ref);
		assert.equal(lastWeek.startDate, "2026-10-09");
		assert.equal(lastWeek.endDate, "2026-10-15");
		assert.equal(calculateEstimatedTrays(10), 40);
		assert.equal(calculateAutoclaveCycles(40), 4);
		assert.equal(calculateAutoclaveCycles(5), 2);
	});

	it("generates honest draft autoclave rows without fake fridge/UV/waste/PSO/100%-norm claims", () => {
		const options: RetroactiveGenerationOptions = {
			preset: "custom",
			startDate: "2026-10-05",
			endDate: "2026-10-11",
			selectedCabinets: ["cabinet_1", "cabinet_2"],
			dutyNurseFullName: "Петрова Елена Сергеевна",
			dutyNursePosition: "Старшая медсестра",
			autoclaveRegimeId: "steam_134_5min",
			sterilizerModelName: "Автоклав класса B",
			excludeSundays: true,
			averageVisitsPerCabinetDay: 5,
		};

		const days = generateRetroactiveSanpinDays(options);
		assert.equal(days.length, 7);
		const working = days.filter((d) => d.isWorkingDay);
		const nonWorking = days.filter((d) => !d.isWorkingDay);
		assert.equal(working.length, 6);
		assert.equal(nonWorking.length, 1);

		const monday = working[0]!;
		assert.equal(monday.recirculatorOperatingHours, 0);
		assert.equal(monday.wasteClassBWeightKg, 0);
		assert.equal(monday.wasteClassAWeightKg, 0);
		assert.equal(monday.refrigeratorTempMorning, 0);
		assert.equal(monday.cleaningDisinfectant, "");
		assert.equal(monday.sanpinCompliance100, false);
		assert.equal(monday.points5Passed, false);
		assert.equal(monday.electronicStampHash, "");

		const stats = calculateRetroactiveBatchStats(days);
		assert.equal(stats.workingDaysCount, 6);
		assert.ok(stats.totalAutoclaveCycles > 0);
	});

	it("prints pure autoclave A4 HTML and CSV without fake waste/UV/PSO/ЦСО/100% НОРМА", () => {
		const options: RetroactiveGenerationOptions = {
			preset: "custom",
			startDate: "2026-10-01",
			endDate: "2026-10-03",
			selectedCabinets: ["cabinet_1"],
			dutyNurseFullName: "Петрова Елена Сергеевна",
			dutyNursePosition: "Старшая медсестра",
			autoclaveRegimeId: "steam_134_5min",
			sterilizerModelName: "Автоклав класса B",
		};
		const days = generateRetroactiveSanpinDays(options);
		const html = generateRetroactiveDossierPrintHtml(days, {
			clinicName: "ООО «Тест»",
			periodLabelRu: "Октябрь 2026",
			clinicTimezone: "Europe/Moscow",
			referenceDate: "2026-12-31T21:30:00Z",
		});
		assert.ok(html.includes("Журнал автоклавирования за период"));
		assert.ok(html.includes("01.01.2027"));
		for (const banned of ["ЦСО", "Пробы очистки", "Медотходы А/Б", "100% ОК", "100% НОРМА", "УФ-лампы", "Дезар"]) {
			assert.equal(html.includes(banned), false, `Must not contain "${banned}"`);
		}

		const csv = exportRetroactiveBatchToCsv(days);
		assert.ok(csv.startsWith("\uFEFF"));
		assert.ok(csv.includes("Циклов автоклава"));
		assert.equal(csv.includes("Отходы Класс Б"), false);
		assert.equal(csv.includes("Наработка рециркуляторов"), false);
	});
});

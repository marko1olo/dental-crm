import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	ANESTHETIC_CATALOG,
	ANESTHETIC_METHODS,
	findAnestheticCatalogItem,
	formatAnesthesiaDiaryLine,
} from "./anestheticCatalog.js";

describe("anestheticCatalog (lightweight chairside SSOT without MRD/weight/brands)", () => {
	it("exposes 5 INN entries and 3 methods without commercial brand names or MRD terminology", () => {
		assert.equal(ANESTHETIC_CATALOG.length, 5);
		assert.equal(ANESTHETIC_METHODS.length, 3);
		const joined = ANESTHETIC_CATALOG.map((i) => `${i.id} ${i.label} ${i.shortLabel}`).join(" ");
		for (const forbidden of ["Ubistesin", "Ultracain", "Ультракаин", "Убистезин", "Септанест", "Скандонест", "МРД", "MRD", "ПКУ"]) {
			assert.equal(joined.includes(forbidden), false, `Forbidden commercial/calculator term leaked: ${forbidden}`);
		}
		assert.equal(findAnestheticCatalogItem("mepivacaine_plain").id, "mepivacaine_plain");
	});

	it("formats 1-line clinical diary entries accurately for carpules, topical gel, and none", () => {
		assert.equal(formatAnesthesiaDiaryLine("none"), "Анестезия не проводилась.");
		assert.equal(formatAnesthesiaDiaryLine("articaine_1_200k", 0), "Анестезия не проводилась.");
		assert.equal(
			formatAnesthesiaDiaryLine("articaine_1_200k", 1, "infiltration", 16),
			"Инфильтрационная анестезия в области зуба 16: Артикаин 4% с эпинефрином 1:200 000, 1.7 мл (1 карп.).",
		);
		assert.equal(
			formatAnesthesiaDiaryLine("articaine_1_100k", 2, "conduction", 36),
			"Проводниковая анестезия в области зуба 36: Артикаин 4% с эпинефрином 1:100 000, 3.4 мл (2 карп.).",
		);
		assert.equal(
			formatAnesthesiaDiaryLine("mepivacaine_plain", 0.5, "infiltration", 54),
			"Инфильтрационная анестезия в области зуба 54: Мепивакаин 3% без вазоконстриктора, 0.9 мл (0.5 карп.).",
		);
		assert.equal(
			formatAnesthesiaDiaryLine("lidocaine_topical", 1, "application", 55),
			"Аппликационная анестезия в области зуба 55: Лидокаин гель 20%.",
		);
		// Negative or NaN carpules fall back cleanly to 1 carpule instead of NaN ml
		const fallbackLine = formatAnesthesiaDiaryLine("articaine_1_200k", Number.NaN, "infiltration");
		assert.equal(fallbackLine.includes("NaN"), false);
		assert.ok(fallbackLine.includes("1.7 мл (1 карп.)"));
	});
});

/**
 * packages/shared/src/tests/clinicalPricelist.test.ts
 *
 * Unit test suite for Canonical DENTE Clinical Pricelist & Order 804n Harmonized Catalog.
 *
 * Verifies:
 * - Parity of all 10 canonical dental specialties (categories)
 * - Exact kopeck calculation and math (Mandate 8b / ACID)
 * - Order 804n Nomenclature mapping and normalization
 * - Doctor autonomy (Mandate 8e): free discounts 0..100%, 1-click plan & estimate generation
 * - Fast lookup and multi-criteria search
 */

import assert from "node:assert/strict";
import test, { describe } from "node:test";
import {
	createEstimateItemFromClinicalProcedure,
	createTreatmentPlanItemFromClinicalProcedure,
	findClinicalProcedureByCode,
	getProceduresByCategory,
	getClinicalCategoryTitle,
	isClinicalPricelistCategory,
	mapProcedureTo804nCode,
	searchClinicalProcedures,
	CLINICAL_CORE_PROCEDURES,
	CLINICAL_ORTHOPEDICS_PROCEDURES,
	CLINICAL_SPECIALTY_CATEGORIES,
	CLINICAL_SURGERY_PROCEDURES,
	CLINICAL_THERAPY_PROCEDURES,
	type ClinicalPricelistCategory,
} from "../clinical/clinicalPricelistCatalog.js";
import { resolveOrder804nCodeCategory } from "../pricelist/order804n/order804nCodeValidation.js";

describe("Canonical DENTE Pricelist & 804n Harmonizer Catalog", () => {
	describe("1. Category Structure & Specialty Parity", () => {
		test("contains exactly 10 canonical dental specialties", () => {
			assert.equal(CLINICAL_SPECIALTY_CATEGORIES.length, 10);
			const expectedCategories: ClinicalPricelistCategory[] = [
				"therapy",
				"orthopedics",
				"surgery",
				"implantology",
				"orthodontics",
				"periodontics",
				"hygiene",
				"radiology",
				"anesthesiology",
				"ztl",
			];

			for (const cat of expectedCategories) {
				const found = CLINICAL_SPECIALTY_CATEGORIES.find((c) => c.id === cat);
				assert.ok(found, `Категория ${cat} обязана присутствовать в каталоге`);
				assert.ok(found.titleRu.length > 0, `Название категории ${cat} не может быть пустым`);
				assert.ok(found.descriptionRu.length > 0, `Описание категории ${cat} не может быть пустым`);
				assert.ok(found.defaultDurationMinutes >= 0, `Длительность категории ${cat} >= 0`);
			}
		});

		test("type guards and title resolvers work correctly", () => {
			assert.equal(isClinicalPricelistCategory("therapy"), true);
			assert.equal(isClinicalPricelistCategory("ztl"), true);
			assert.equal(isClinicalPricelistCategory("invalid_category"), false);

			assert.equal(getClinicalCategoryTitle("therapy"), "Терапия");
			assert.equal(getClinicalCategoryTitle("surgery"), "Хирургия");
			assert.equal(getClinicalCategoryTitle("ztl"), "ЗТЛ");
			assert.equal(getClinicalCategoryTitle("orthodontics"), "Ортодонтия");
		});
	});

	describe("2. Procedure Dataset Integrity & Completeness", () => {
		test("contains all 176 harmonized procedures across modules", () => {
			assert.equal(CLINICAL_CORE_PROCEDURES.length, 176);
			assert.equal(
				CLINICAL_CORE_PROCEDURES.length,
				CLINICAL_THERAPY_PROCEDURES.length +
					CLINICAL_SURGERY_PROCEDURES.length +
					CLINICAL_ORTHOPEDICS_PROCEDURES.length,
			);
		});

		test("all procedures have non-empty name, code, valid price and 804n code", () => {
			for (const p of CLINICAL_CORE_PROCEDURES) {
				assert.ok(p.id !== undefined && p.id !== null, "ID процедуры должен быть задан");
				assert.ok(p.name.trim().length > 0, `Процедура ${p.id} имеет пустое название`);
				assert.ok(p.code.trim().length > 0, `Процедура ${p.id} (${p.name}) имеет пустой код`);
				assert.ok(p.price >= 0, `Процедура ${p.id} имеет отрицательную цену: ${p.price}`);
				assert.equal(
					p.priceKopecks,
					Math.round(p.price * 100),
					`Процедура ${p.id} имеет несовпадение копеек: ${p.priceKopecks} vs ${p.price}`,
				);
				assert.ok(Number.isInteger(p.priceKopecks), `Копейки для ${p.id} должны быть целым числом`);
				assert.ok(p.durationMinutes >= 0, `Длительность ${p.id} должна быть >= 0`);
				assert.equal(typeof p.requireTooth, "boolean", `requireTooth для ${p.id} должен быть boolean`);
				assert.ok(p.warrantyMonths >= 0, `Гарантия ${p.id} >= 0`);
				assert.ok(p.lifetimeMonths >= 0, `Срок службы ${p.id} >= 0`);
				assert.ok(p.code804n.trim().length > 0, `804н код для ${p.id} (${p.name}) не должен быть пустым`);
				assert.equal(p.canDiscount, true, "Mandate 8e: врач имеет свободу скидок на все процедуры");
			}
		});
	});

	describe("3. Lookup & Search Engine", () => {
		test("finds procedures by internal code and 804n code", () => {
			const p1 = findClinicalProcedureByCode(506);
			assert.ok(p1);
			assert.equal(p1.category, "therapy");

			const p804n = findClinicalProcedureByCode("A16.07.054");
			assert.ok(p804n);
			assert.equal(p804n.category, "implantology");
		});

		test("maps hemisection (A16.07.059) and jaw splint removal (A15.07.004) to statutory Order 804n codes", () => {
			const splintRemoval = findClinicalProcedureByCode(565);
			assert.ok(splintRemoval);
			assert.equal(splintRemoval.name, "Снятие шины с одной челюсти");
			assert.equal(splintRemoval.code, "A15.07.004");
			assert.equal(splintRemoval.code804n, "A15.07.004");

			const hemisection = findClinicalProcedureByCode(568);
			assert.ok(hemisection);
			assert.equal(hemisection.name, "Гемисекция");
			assert.equal(hemisection.code, "A16.07.059");
			assert.equal(hemisection.code804n, "A16.07.059");

			assert.equal(findClinicalProcedureByCode("A15.07.004")?.id, 565);
			assert.equal(findClinicalProcedureByCode("A16.07.059")?.id, 568);
			assert.equal(findClinicalProcedureByCode("A16.07.017"), undefined);
			assert.equal(mapProcedureTo804nCode("Гемисекция"), "A16.07.059");
			assert.equal(mapProcedureTo804nCode("Снятие шины с одной челюсти"), "A15.07.004");
			assert.equal(resolveOrder804nCodeCategory("A16.07.059"), "surgery");
			assert.equal(resolveOrder804nCodeCategory("A15.07.004"), "surgery");
		});

		test("aligns surgery procedures with statutory Order 804n codes, fixes OCR typos, and removes Class B implant brands", () => {
			const expectedCodes: ReadonlyArray<readonly [number, string]> = [
				[479, "A16.07.041"],
				[546, "A16.07.017.002"],
				[547, "A16.07.017.002"],
				[559, "A16.30.033"],
				[562, "A16.07.027"],
				[564, "A16.30.069"],
				[566, "A16.30.026"],
				[567, "A16.30.026"],
				[579, "A16.07.026"],
			];
			for (const [id, statutoryCode] of expectedCodes) {
				const proc = findClinicalProcedureByCode(id);
				assert.ok(proc, `Procedure ${id} must exist`);
				assert.equal(proc.code, statutoryCode, `Procedure ${id} code must be ${statutoryCode}`);
				assert.equal(proc.code804n, statutoryCode, `Procedure ${id} code804n must be ${statutoryCode}`);
			}
			assert.equal(findClinicalProcedureByCode(479)?.name, "Остеопластика");

			const forbiddenPatterns = [
				/Dsentium/i,
				/Shtrauman/i,
				/Neo-?Dent/i,
				/Straumann/i,
				/Dentium/i,
				/Осеопластика/i,
				/внутрнканалыюго/i,
				/хнрурга/i,
				/разьединением/i,
				/Вестибулонластика/i,
				/Улаление/i,
			];
			for (const proc of CLINICAL_SURGERY_PROCEDURES) {
				assert.match(proc.code, /^[AB]\d{2}\.\d{2,3}\.\d{3}/, `Surgery procedure ${proc.id} code must be normalized Latin without spaces: ${proc.code}`);
				assert.equal(/[А-Яа-яЁё]/.test(proc.code), false, `Surgery procedure ${proc.id} code must not contain Cyrillic letters: ${proc.code}`);
				assert.equal(/\.$/.test(proc.code), false, `Surgery procedure ${proc.id} code must not have trailing dot: ${proc.code}`);
				assert.equal(/\s/.test(proc.code), false, `Surgery procedure ${proc.id} code must not contain whitespace: ${proc.code}`);
				assert.equal(/\.000$/.test(proc.code), false, `Surgery procedure ${proc.id} code must not have .000 padding: ${proc.code}`);
				assert.equal(/^[а-яё]/.test(proc.name), false, `Surgery procedure ${proc.id} name must start with uppercase: ${proc.name}`);
				assert.equal(/\(\s+|\s+\)/.test(proc.name), false, `Surgery procedure ${proc.id} name must not have spaces inside parens: ${proc.name}`);
				for (const re of forbiddenPatterns) {
					assert.equal(re.test(proc.name), false, `Procedure ${proc.id} name contains forbidden token ${re}: ${proc.name}`);
				}
			}
			assert.equal(findClinicalProcedureByCode(480)?.code, "A11.07.011");
			assert.equal(findClinicalProcedureByCode(480)?.code804n, "A11.07.011");
			assert.equal(findClinicalProcedureByCode(570)?.code, "A16.07.042");
			assert.equal(findClinicalProcedureByCode(571)?.code, "A16.07.043");
			assert.equal(findClinicalProcedureByCode(572)?.code, "A16.07.044");
			assert.equal(findClinicalProcedureByCode(535)?.name.startsWith("Приём"), true);
			assert.equal(findClinicalProcedureByCode(536)?.name.includes("первичный. Диагностика"), true);
		});

		test("aligns therapy procedures with statutory Order 804n (A16.30.032 vs salivary fistula A16.07.088), Latin code prefixes, and fixed OCR typos", () => {
			const benignTumor = findClinicalProcedureByCode(574);
			assert.ok(benignTumor);
			assert.equal(benignTumor.code, "A16.30.032");
			assert.equal(benignTumor.code804n, "A16.30.032");
			assert.equal(findClinicalProcedureByCode("A16.07.088.001"), undefined);

			const manualScaling = findClinicalProcedureByCode(494);
			assert.ok(manualScaling);
			assert.equal(manualScaling.code, "A16.07.020.001");
			assert.equal(manualScaling.code804n, "A16.07.020.001");

			for (const proc of CLINICAL_THERAPY_PROCEDURES) {
				assert.match(proc.code, /^[AB]\d{2}\.\d{2,3}\.\d{3}/, `Therapy procedure ${proc.id} code must be normalized Latin without spaces: ${proc.code}`);
				assert.equal(/[А-Яа-яЁё]/.test(proc.code), false, `Therapy procedure ${proc.id} code must not contain Cyrillic letters: ${proc.code}`);
			}
			for (const typo of [/слизисгой/i, /фнесуры/i, /контакгного/i, /стеклонономерных/i, /ГУ класс/i, /фотополнмеров/i, /внниров/i, /резорцнн/i, /Апликация/i]) {
				for (const proc of CLINICAL_THERAPY_PROCEDURES) {
					assert.equal(typo.test(proc.name), false, `Therapy procedure ${proc.id} contains typo ${typo}: ${proc.name}`);
				}
			}
		});

		test("aligns orthopedics procedures with normalized Latin 804n codes and cleaned clinical names", () => {
			const lingualCrown = findClinicalProcedureByCode(581);
			assert.ok(lingualCrown);
			assert.equal(lingualCrown.code, "A16.07.004.001");
			assert.equal(lingualCrown.code804n, "A16.07.004.001");
			assert.equal(findClinicalProcedureByCode("2026ЮЛ-14-032"), undefined);

			const orthopedistConsult = findClinicalProcedureByCode(656);
			assert.ok(orthopedistConsult);
			assert.equal(orthopedistConsult.code, "B01.066.001");
			assert.equal(orthopedistConsult.name, "Приём (осмотр, консультация) врача-стоматолога-ортопеда первичный");

			for (const proc of CLINICAL_ORTHOPEDICS_PROCEDURES) {
				assert.match(proc.code, /^[AB]\d{2}\.\d{2,3}\.\d{3}/, `Orthopedics procedure ${proc.id} code must be normalized Latin without spaces: ${proc.code}`);
				assert.equal(/[А-Яа-яЁё]/.test(proc.code), false, `Orthopedics procedure ${proc.id} code must not contain Cyrillic letters: ${proc.code}`);
				assert.equal(/\.$/.test(proc.code), false, `Orthopedics procedure ${proc.id} code must not have trailing dot: ${proc.code}`);
				assert.equal(/\s/.test(proc.code), false, `Orthopedics procedure ${proc.id} code must not contain whitespace: ${proc.code}`);
			}
			for (const typo of [/d\s*si[cn]\s*n/i, /IPS\s*e\.max/i, /e\s*max/i, /Акри\s*фри/i, /имплантанте/i, /огнеуп\.мод\.с/i, /эластического материала/i, /1-13 зубами/i, /1-4 зубом/i, / ,|\s+\)/]) {
				for (const proc of CLINICAL_ORTHOPEDICS_PROCEDURES) {
					assert.equal(typo.test(proc.name), false, `Orthopedics procedure ${proc.id} contains typo/brand ${typo}: ${proc.name}`);
				}
			}
		});

		test("searches procedures by free-text with filter support", () => {
			const cariesList = searchClinicalProcedures("кариес");
			assert.ok(cariesList.length > 0);
			for (const item of cariesList) {
				const match =
					item.name.toLowerCase().includes("кариес") ||
					item.code.toLowerCase().includes("кариес") ||
					item.code804n.toLowerCase().includes("кариес");
				assert.ok(match);
			}

			const surgeryOnly = searchClinicalProcedures("удаление", { category: "surgery" });
			assert.ok(surgeryOnly.length > 0);
			for (const item of surgeryOnly) {
				assert.equal(item.category, "surgery");
			}
		});
	});

	describe("4. Doctor Autonomy, Estimates & Treatment Plans (Mandate 8e, 8b)", () => {
		test("creates estimate item with strict kopeck calculation", () => {
			const proc = CLINICAL_CORE_PROCEDURES[0]!;
			const estimate = createEstimateItemFromClinicalProcedure(proc, {
				quantity: 2,
				discountPercent: 15,
				toothNumber: 16,
			});

			assert.equal(estimate.procedureId, proc.id);
			assert.equal(estimate.quantity, 2);
			assert.equal(estimate.discountPercent, 15);
			assert.equal(estimate.toothNumber, 16);

			const expectedRawKopecks = proc.priceKopecks * 2;
			const expectedDiscountKopecks = Math.round(expectedRawKopecks * 0.15);
			const expectedTotalKopecks = expectedRawKopecks - expectedDiscountKopecks;

			assert.equal(estimate.totalKopecks, expectedTotalKopecks);
			assert.equal(estimate.totalRub, expectedTotalKopecks / 100);
		});

		test("creates treatment plan item without false blockers", () => {
			const proc = CLINICAL_CORE_PROCEDURES[1]!;
			const planItem = createTreatmentPlanItemFromClinicalProcedure(proc, {
				phaseNumber: 2,
				status: "planned",
				toothNumber: 26,
			});

			assert.equal(planItem.procedureId, proc.id);
			assert.equal(planItem.phaseNumber, 2);
			assert.equal(planItem.status, "planned");
			assert.equal(planItem.toothNumber, 26);
		});
	});
});

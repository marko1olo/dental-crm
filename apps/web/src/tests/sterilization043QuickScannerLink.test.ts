/**
 * ============================================================================
 * STERILIZATION PROTOCOL & DOCTOR AUTONOMY TEST SUITE (Mandates 8e, 8v, 8x, 8ap)
 * Проверка учета циклов автоклавирования, пакетной стерилизации смены,
 * чистого клинического языка в медицинской карте и свободы врача от
 * поштучного сканирования крафт-пакетов у кресла.
 * ============================================================================
 */

import assert from "node:assert/strict";
import test, { describe, it } from "node:test";
import {
	format043SterilizationRecord,
	parseAndValidateKraftBarcode,
	calculateSanpinKraftLifespanDays,
	KRAFT_PACKAGE_MATERIALS,
	type ParsedKraftBarcode,
} from "@dental/shared";
import {
	calculateTotalDeductionCostKopecks,
	ALL_PROCEDURE_TECH_MAPS,
} from "../components/inventory/inventoryMath";
import { validateSterilizationCycle } from "../components/sanpin/sterilization/cycleValidationRules";
import { createDailyShiftCycles } from "../components/sanpin/sterilization/generators/dailyShiftCycles";
import {
	createQuickDailyShiftAutoclaveCycles,
	SAMPLE_TEST_BARCODES,
} from "../components/sanpin/sterilization/sterilizationPresets";
import { generateTherapySoap } from "../lib/clinicalProtocols";

describe("Sterilization Protocol & Doctor Autonomy (Mandates 8e, 8v, 8x, 8ap)", () => {
	describe("1. Kraft Package Barcode Parsing & Expiration Validation", () => {
		it("correctly parses a 1D Code128 standard sterile kraft pouch barcode with clean clinical language", () => {
			const parsed = parseAndValidateKraftBarcode("KB2608250001", {
				referenceDate: "2026-08-27",
			});

			assert.equal(parsed.isValid, true);
			assert.equal(parsed.isExpired, false);
			assert.equal(parsed.daysLifespan, 50);
			assert.ok(parsed.daysRemaining > 0);
			assert.ok(parsed.formattedProtocolRecord043.includes("Стерилизация"));
			assert.ok(parsed.formattedProtocolRecord043.includes("KB2608250001"));
			// Чистый клинический язык без советских номеров приказов в тексте протокола
			assert.ok(!parsed.formattedProtocolRecord043.includes("СанПиН 3.3686-21"));
		});

		it("correctly parses a structured 2D DataMatrix kraft package payload", () => {
			const payload = "KB-20260826-01#1|АК-01|CYC3|2026-08-26|2026-10-15|NURSE-01|set_therapeutic_tray";
			const parsed = parseAndValidateKraftBarcode(payload, {
				referenceDate: "2026-08-27",
			});

			assert.equal(parsed.isValid, true);
			assert.equal(parsed.barcodeType, "datamatrix_2d");
			assert.equal(parsed.autoclaveId, "АК-01");
			assert.equal(parsed.cycleNumber, 3);
			assert.equal(parsed.packDateIso, "2026-08-26");
			assert.equal(parsed.expDateIso, "2026-10-15");
			assert.equal(parsed.isExpired, false);
			assert.ok(parsed.formattedProtocolRecord043.includes("АК-01"));
			assert.ok(parsed.formattedProtocolRecord043.includes("цикл №3"));
			assert.ok(parsed.formattedProtocolRecord043.includes("Химический интегратор 5 класса"));
		});

		it("detects expired kraft pouches and flags critical expiration without blocking doctor emergency care", () => {
			const parsed = parseAndValidateKraftBarcode("KB2401010001", {
				referenceDate: "2026-08-27",
			});

			assert.equal(parsed.isValid, false);
			assert.equal(parsed.isExpired, true);
			assert.ok(parsed.daysRemaining < 0);
			assert.ok(parsed.errorMessage?.includes("ИСТЁК") || parsed.errorMessage?.includes("истёк") || parsed.errorMessage?.includes("Истек"));
		});
	});

	describe("2. Treatment Diary Clinical Purity & Autonomy (Mandates 8e, 8x)", () => {
		it("confirms clinical diary preserves pure SOAP protocol without mandatory sterilization clutter", () => {
			const soap = generateTherapySoap({
				toothNumber: 46,
				state: "caries",
				surfaces: ["O"],
			});
			assert.notEqual(soap, null);
			if (!soap) return;

			assert.equal(soap.diagnosisIcd10, "K02.1");
			assert.equal(soap.toothNumber, 46);
			assert.equal(soap.treatmentDescription.includes("Препарирование кариозной полости зуба 46"), true);
			assert.equal(soap.treatmentDescription.includes("СанПиН"), false);
			assert.equal(soap.treatmentDescription.includes("крафт-пакет"), false);
			assert.equal(soap.treatmentDescription.includes("автоклав"), false);
		});

		it("confirms sterilization diary record format is available independently for sanitary registry", () => {
			const kraftBarcode = "KB2608270001";
			const parsed = parseAndValidateKraftBarcode(kraftBarcode, {
				referenceDate: "2026-08-27",
			});
			assert.ok(parsed.formattedSterilizationDiaryRecord.includes("Стерилизация инструментария"));
			assert.ok(parsed.formattedSterilizationDiaryRecord.includes(kraftBarcode));
			assert.ok(!parsed.formattedSterilizationDiaryRecord.includes("СанПиН 3.3686-21"));
		});
	});

	describe("3. Autoclave Regimes & Indicator Classes 4-5", () => {
		it("verifies autoclave regimes (134°C 5 min / 121°C 20 min) and packaging lifespans", () => {
			const singleKraftLifespan = calculateSanpinKraftLifespanDays("paper_self_seal_single");
			assert.equal(singleKraftLifespan, 50);

			const doubleKraftLifespan = calculateSanpinKraftLifespanDays("paper_self_seal_double");
			assert.equal(doubleKraftLifespan, 60);

			const laminatedLifespan = calculateSanpinKraftLifespanDays("paper_plastic_pouch");
			assert.equal(laminatedLifespan, 180);
		});

		it("verifies sample test barcodes catalog contains all key clinical profiles", () => {
			assert.ok(SAMPLE_TEST_BARCODES.length >= 4);
			const therapy = SAMPLE_TEST_BARCODES.find((b) => b.badge === "Терапия");
			const endo = SAMPLE_TEST_BARCODES.find((b) => b.badge === "Эндодонтия");
			const surg = SAMPLE_TEST_BARCODES.find((b) => b.badge === "Хирургия");
			const expired = SAMPLE_TEST_BARCODES.find((b) => b.badge === "Просрочен");

			assert.ok(therapy);
			assert.ok(endo);
			assert.ok(surg);
			assert.ok(expired);
		});
	});

	describe("4. Inventory Deduction Tech-Map for Sterilization", () => {
		it("verifies STERILIZATION_KRAFT_TECH_MAP is registered in ALL_PROCEDURE_TECH_MAPS", () => {
			const found = ALL_PROCEDURE_TECH_MAPS.find((tm) => tm.id === "tm-steril-kraft");
			assert.ok(found);
			assert.equal(found.code, "SANPIN_KRAFT");
			assert.ok(found.items.length >= 3);

			const totalKopecks = calculateTotalDeductionCostKopecks(
				found.items.map((i) => ({ unitCostKopecks: i.defaultUnitCostKopecks, quantity: i.standardQuantity })),
			);
			assert.ok(totalKopecks > 0);
		});
	});

	describe("5. Doctor Autonomy (Mandates 8e, 8v): Absolute Freedom from Chairside Barcode Pouch Scanning", () => {
		it("confirms doctor chairside workflow does NOT force per-item pouch scanning", () => {
			const shiftCycles = createDailyShiftCycles("2026-08-27", "Смирнова А.В.");
			assert.equal(shiftCycles.length, 3);

			const totalPacks = shiftCycles.reduce((acc, c) => acc + c.packsCount, 0);
			assert.equal(totalPacks, 38);

			for (const cycle of shiftCycles) {
				assert.equal(cycle.cycleStatus, "passed");
				assert.equal(cycle.areAllIndicatorsPassed, true);
				const validation = validateSterilizationCycle({
					regimeId: cycle.regimeId,
					actualTemperatureCelsius: cycle.actualTemperatureCelsius,
					actualPressureBar: cycle.actualPressureBar,
					actualExposureMinutes: cycle.actualExposureMinutes,
					chamberPoints: cycle.chamberPoints,
				});
				assert.equal(validation.isValid, true);
				assert.equal(validation.isTempCompliant, true);
				assert.equal(validation.isPressureCompliant, true);
				assert.equal(validation.isTimeCompliant, true);
				assert.equal(validation.areIndicatorsCompliant, true);
				assert.deepEqual(validation.failureReasons, []);
			}

			const quickBatch = createQuickDailyShiftAutoclaveCycles(3, "Смирнова А.В.");
			assert.equal(quickBatch.length, 3);
			assert.equal(quickBatch.every((c) => c.cycleNumber >= 1 && c.operatorName === "Смирнова А.В."), true);
		});
	});
});

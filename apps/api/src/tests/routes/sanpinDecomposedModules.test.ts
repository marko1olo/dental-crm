import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	evaluateAutoclaveCycle,
	generateSterilizationBarcode,
	computeSterilizationExpiration,
	normalizeSterilizationBody,
	sanpinCycleCreateSchema,
} from "../../routes/sanpin/sterilizationRoutes.js";

describe("SanPiN 3.3686-21 & Class B Sterilization Decomposed Engine", () => {
	it("evaluates Class B autoclave cycles against strict physical and indicator parameters", () => {
		// Valid Class B standard cycle: 134°C, 2.15 bar, 5 min, indicators OK
		const validCycle = evaluateAutoclaveCycle({
			temperatureCelsius: 134.2,
			pressureBar: 2.15,
			durationMin: 5,
			passedIndicator: true,
		});
		assert.equal(validCycle.isCompliant, true);
		assert.equal(validCycle.status, "passed");
		assert.equal(validCycle.deviationNotes.length, 0);

		// Valid Class B delicate cycle: 121°C, 1.15 bar, 20 min, indicators OK
		const delicateCycle = evaluateAutoclaveCycle({
			temperatureCelsius: 121.5,
			pressureBar: 1.15,
			durationMin: 20,
			passedIndicator: true,
		});
		assert.equal(delicateCycle.isCompliant, true);
		assert.equal(delicateCycle.status, "passed");

		// Sub-temperature failure (< 120°C)
		const lowTempCycle = evaluateAutoclaveCycle({
			temperatureCelsius: 115,
			pressureBar: 2.15,
			durationMin: 5,
			passedIndicator: true,
		});
		assert.equal(lowTempCycle.isCompliant, false);
		assert.equal(lowTempCycle.status, "failed");
		assert.ok(lowTempCycle.deviationNotes.some((n) => n.includes("низкая температура")));

		// Sub-pressure failure (< 2.0 bar for 134°C)
		const lowPressureCycle = evaluateAutoclaveCycle({
			temperatureCelsius: 134.5,
			pressureBar: 1.8,
			durationMin: 5,
			passedIndicator: true,
		});
		assert.equal(lowPressureCycle.isCompliant, false);
		assert.equal(lowPressureCycle.status, "failed");
		assert.ok(lowPressureCycle.deviationNotes.some((n) => n.includes("Давление")));

		// Indicator color failure (chemical indicator did not change color)
		const failedIndicator = evaluateAutoclaveCycle({
			temperatureCelsius: 134.5,
			pressureBar: 2.15,
			durationMin: 5,
			passedIndicator: false,
		});
		assert.equal(failedIndicator.isCompliant, false);
		assert.equal(failedIndicator.status, "failed");
		assert.ok(failedIndicator.deviationNotes.some((n) => n.includes("индикатор")));
	});

	it("generates deterministic kraft barcode per SanPiN traceability format", () => {
		const barcode = generateSterilizationBarcode(105);
		assert.match(barcode, /^DNT-STER-C105-\d{8}-[A-F0-9]{4}$/);
	});

	it("computes package sterility shelf-life expiration correctly", () => {
		const baseDate = new Date("2026-05-01T10:00:00.000Z");

		// Heat-sealed kraft pouch: returns a Date instance
		const kraftExp = computeSterilizationExpiration("kraft_heat_sealed", baseDate, "passed");
		assert.ok(kraftExp instanceof Date);
		assert.ok(kraftExp.getTime() > baseDate.getTime());

		// Failed cycle returns null
		const failedExp = computeSterilizationExpiration("kraft_heat_sealed", baseDate, "failed");
		assert.equal(failedExp, null);
	});

	it("validates sterilization and shift batch payloads with Zod schemas", () => {
		const validCycle = sanpinCycleCreateSchema.safeParse({
			cycleNumber: 12,
			autoclaveId: "auto-melag-1",
			temperatureCelsius: 134,
			pressureBar: 2.1,
			durationMinutes: 5,
			cycleType: "134_universal",
			packagingType: "kraft_heat_sealed",
			operatorName: "Сидорова В. В.",
		});
		assert.equal(validCycle.success, true);

		const normalizedLegacy = normalizeSterilizationBody({
			cycleNumber: 14,
			autoclaveId: "auto-euronda-2",
			actualTemperature: 134,
			actualPressure: 2.1,
			packagingType: "kraft_pouch",
		});
		assert.equal(normalizedLegacy.cycleNumber, 14);
		assert.equal(normalizedLegacy.autoclaveId, "auto-euronda-2");
		assert.equal(normalizedLegacy.temperatureCelsius, 134);
		assert.equal(normalizedLegacy.pressureBar, 2.1);
		assert.equal(normalizedLegacy.packagingType, "kraft_pouch");

		const normalizedCanonical = normalizeSterilizationBody({
			cycleNumber: 15,
			packagingType: "kraft_heat_sealed",
		});
		assert.equal(normalizedCanonical.packagingType, "kraft_heat_sealed");

		// Negative guard checks: non-plain-object payloads (array/string/null) must return empty {}
		assert.deepEqual(normalizeSterilizationBody(null), {});
		assert.deepEqual(normalizeSterilizationBody(["not", "an", "object"]), {});
		assert.deepEqual(normalizeSterilizationBody("raw-string"), {});
	});
});

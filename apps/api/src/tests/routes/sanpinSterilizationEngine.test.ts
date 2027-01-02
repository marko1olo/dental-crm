import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SanPiNSterilizationEngine } from "@dental/shared";
import {
	parseStrictBatchSize,
} from "../../routes/sanpin/sterilizationModules/handlers/createAutoclaveBatchCycleHandler.js";
import {
	resolveConsumablesToDeduct,
	resolveSterilizationConsumableItems,
} from "../../routes/sanpin/sterilizationModules/sterilizationStockDeduction.js";

describe("SanPiN 3.3686-21 Central Sterilization & PSO Quality Engine", () => {
	it("computes minimum sample size for PSO cleaning per SanPiN norms (>= 1% and min 3)", () => {
		assert.equal(SanPiNSterilizationEngine.computeMinimumPsoSampleSize(50), 3);
		assert.equal(SanPiNSterilizationEngine.computeMinimumPsoSampleSize(200), 3);
		assert.equal(SanPiNSterilizationEngine.computeMinimumPsoSampleSize(450), 5);
		assert.equal(
			SanPiNSterilizationEngine.computeMinimumPsoSampleSize(1000),
			10,
		);
	});

	it("rejects PSO batches with insufficient sample size or positive chemical reactions", () => {
		const evalSample = SanPiNSterilizationEngine.evaluatePsoCleaningBatch(
			200,
			2,
			true,
			true,
		);
		assert.equal(evalSample.isBatchApproved, false);
		assert.match(
			evalSample.rejectionReason ?? "",
			/Недостаточный объем выборки/,
		);

		const evalAzopyram = SanPiNSterilizationEngine.evaluatePsoCleaningBatch(
			200,
			5,
			false,
			true,
		);
		assert.equal(evalAzopyram.isBatchApproved, false);
		assert.match(evalAzopyram.rejectionReason ?? "", /азопирамовая проба/);

		const evalPhenol = SanPiNSterilizationEngine.evaluatePsoCleaningBatch(
			200,
			5,
			true,
			false,
		);
		assert.equal(evalPhenol.isBatchApproved, false);
		assert.match(evalPhenol.rejectionReason ?? "", /фенолфталеиновая проба/);

		const evalValid = SanPiNSterilizationEngine.evaluatePsoCleaningBatch(
			200,
			5,
			true,
			true,
		);
		assert.equal(evalValid.isBatchApproved, true);
		assert.equal(evalValid.rejectionReason, null);
	});

	it("validates steam and dry heat autoclave cycles against physical critical parameters", () => {
		const steam134 = SanPiNSterilizationEngine.validateAutoclaveCycle({
			cycleMode: "B",
			temperatureCelsius: 134.5,
			pressureBar: 2.15,
			durationMin: 5,
			passedIndicator: true,
		});
		assert.equal(steam134.isValid, true);
		assert.equal(steam134.status, "passed");

		const steamLowPressure = SanPiNSterilizationEngine.validateAutoclaveCycle({
			cycleMode: "B",
			temperatureCelsius: 134,
			pressureBar: 1.6,
			durationMin: 5,
			passedIndicator: true,
		});
		assert.equal(steamLowPressure.isValid, false);
		assert.match(
			steamLowPressure.reasons[0] ?? "",
			/Недостаточное давление пара/,
		);

		const dryHeat180 = SanPiNSterilizationEngine.validateAutoclaveCycle({
			cycleMode: "dry_heat_180",
			temperatureCelsius: 180,
			durationMin: 60,
			passedIndicator: true,
		});
		assert.equal(dryHeat180.isValid, true);
		assert.equal(dryHeat180.status, "passed");
	});

	it("generates deterministic traceability barcodes with sanitized tray code and ISO expiration date", () => {
		const barcode = SanPiNSterilizationEngine.generateSterilizationBarcode({
			cycleId: "CYC-204",
			trayCode: "TRAY/SURGERY 01",
			expiryDate: new Date("2026-11-15T12:00:00Z"),
		});
		assert.equal(barcode, "DNT-STER-CYC-204-TRAYSURGERY01-20261115");
	});

	it("deducts exactly 1 indicator per autoclave chamber cycle when specified and never invents pouches for null/metal_cassette", () => {
		// Explicit disposable pouches + Class 5 indicator
		const items12 = resolveConsumablesToDeduct(12, "kraft_self_adhesive", "class5_integrating");
		assert.equal(items12.length, 2);
		const pouch12 = items12.find((i) => i.name.includes("Пакеты"));
		const indicator12 = items12.find((i) => /индикатор/i.test(i.name));
		assert.ok(pouch12, "Pouch item must be present");
		assert.ok(indicator12, "Indicator item must be present");
		assert.match(indicator12.name, /5 класс/i);
		assert.equal(pouch12?.qty, 12, "Must deduct exactly 12 pouches");
		assert.equal(indicator12?.qty, 1, "Must deduct strictly 1 indicator per chamber cycle (no over-deduction)!");

		// Explicit disposable helper with explicit indicator
		const items27 = resolveSterilizationConsumableItems(27, "Стерильные пакеты (стерилизация)", "Индикаторы стерилизации 5 класса");
		assert.equal(items27.length, 2);
		const pouch27 = items27[0];
		const indicator27 = items27[1];
		assert.equal(pouch27?.qty, 27, "Must deduct 27 pouches for the shift");
		assert.equal(indicator27?.qty, 1, "Must deduct strictly 1 indicator on chamber load (MANDATE 8v / Soft Stock)");

		// Without explicit packaging/indicator -> 0 invented items
		assert.deepEqual(resolveConsumablesToDeduct(12), []);
		assert.deepEqual(resolveConsumablesToDeduct(12, "metal_cassette", "class5_integrating"), [
			{ name: "Индикаторы стерилизации 5 класса", qty: 1, category: "consumable", unit: "шт" },
		]);
		assert.deepEqual(resolveConsumablesToDeduct(12, "metal_cassette", null), []);

		// Heat-sealed and Class 6 indicator
		const itemsHeatSealedClass6 = resolveConsumablesToDeduct(50, "kraft_heat_sealed", "class6_emulator");
		assert.equal(itemsHeatSealedClass6[0]?.qty, 50);
		assert.equal(itemsHeatSealedClass6[1]?.qty, 1);
		assert.ok(itemsHeatSealedClass6[1]?.name.includes("6 класс"));
	});

	it("validates batchSize strictly without turning 0, empty, negative or garbage into 25", () => {
		assert.deepEqual(parseStrictBatchSize(undefined), { ok: true, value: 0 });
		assert.deepEqual(parseStrictBatchSize(0), { ok: true, value: 0 });
		assert.deepEqual(parseStrictBatchSize("0"), { ok: true, value: 0 });
		assert.deepEqual(parseStrictBatchSize(12), { ok: true, value: 12 });
		assert.deepEqual(parseStrictBatchSize(" 18 "), { ok: true, value: 18 });
		assert.deepEqual(parseStrictBatchSize(100), { ok: true, value: 100 });

		const invalidInputs: unknown[] = [
			-1,
			"-5",
			"",
			"   ",
			"abc",
			"12 шт",
			1.5,
			"1.5",
			101,
			"101",
			Number.NaN,
			Number.POSITIVE_INFINITY,
			null,
			{},
			true,
		];
		for (const bad of invalidInputs) {
			assert.deepEqual(parseStrictBatchSize(bad), { ok: false }, `Expected invalid for ${String(bad)}`);
		}
	});
});

/**
 * sanpinSterilizationEngineTz6G.test.ts — Регресс-тесты границ времени и невалидных входов
 * `SanPiNSterilizationEngine` (без использования локальной TZ хоста и без тихого NaN).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SanPiNSterilizationEngine } from "../index.js";
import { SanPiNSterilizationEngine as SubpathEngine } from "../sanpin/index.js";

describe("SanPiNSterilizationEngine TZ & strict input boundaries (6G)", () => {
	it("rejects NaN, Infinity, -Infinity and negative batch counts instead of silently approving PSO batch", () => {
		for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1, -50]) {
			assert.throws(
				() => SanPiNSterilizationEngine.computeMinimumPsoSampleSize(bad),
				RangeError,
				`Expected RangeError for batchItemCount=${String(bad)}`,
			);
			assert.throws(
				() => SanPiNSterilizationEngine.evaluatePsoCleaningBatch(bad, 0, true, true),
				RangeError,
				`PSO batch must not silently pass for batchItemCount=${String(bad)}`,
			);
		}
		assert.equal(SanPiNSterilizationEngine.computeMinimumPsoSampleSize(0), 3);
		assert.equal(SanPiNSterilizationEngine.computeMinimumPsoSampleSize(1), 3);
		assert.equal(SanPiNSterilizationEngine.computeMinimumPsoSampleSize(300), 3);
		assert.equal(SanPiNSterilizationEngine.computeMinimumPsoSampleSize(301), 4);
		assert.equal(SanPiNSterilizationEngine.computeMinimumPsoSampleSize(1000), 10);
	});

	it("formats sterilization barcode date across New Year boundary in explicit clinicTimezone", () => {
		assert.equal(SubpathEngine, SanPiNSterilizationEngine);

		const newYearEveLateUtc = new Date("2026-12-31T23:30:00.000Z");
		assert.equal(
			SanPiNSterilizationEngine.generateSterilizationBarcode({
				cycleId: "CYC-NY1",
				trayCode: "tray-1",
				expiryDate: newYearEveLateUtc,
				clinicTimezone: "Asia/Vladivostok",
			}),
			"DNT-STER-CYC-NY1-TRAY-1-20270101",
		);
		assert.equal(
			SanPiNSterilizationEngine.generateSterilizationBarcode({
				cycleId: "CYC-NY1",
				trayCode: "tray-1",
				expiryDate: newYearEveLateUtc,
				clinicTimezone: "Europe/Samara",
			}),
			"DNT-STER-CYC-NY1-TRAY-1-20270101",
		);
		assert.equal(
			SanPiNSterilizationEngine.generateSterilizationBarcode({
				cycleId: "CYC-NY1",
				trayCode: "tray-1",
				expiryDate: newYearEveLateUtc,
				clinicTimezone: "Europe/Moscow",
			}),
			"DNT-STER-CYC-NY1-TRAY-1-20270101",
		);
		assert.equal(
			SanPiNSterilizationEngine.generateSterilizationBarcode({
				cycleId: "CYC-NY1",
				trayCode: "tray-1",
				expiryDate: newYearEveLateUtc,
				clinicTimezone: "UTC",
			}),
			"DNT-STER-CYC-NY1-TRAY-1-20261231",
		);

		const newYearSplitUtc = new Date("2026-12-31T19:30:00.000Z");
		assert.equal(
			SanPiNSterilizationEngine.generateSterilizationBarcode({
				cycleId: "CYC-NY2",
				trayCode: "tray-2",
				expiryDate: newYearSplitUtc,
				clinicTimezone: "Asia/Vladivostok",
			}),
			"DNT-STER-CYC-NY2-TRAY-2-20270101",
		);
		assert.equal(
			SanPiNSterilizationEngine.generateSterilizationBarcode({
				cycleId: "CYC-NY2",
				trayCode: "tray-2",
				expiryDate: newYearSplitUtc,
				clinicTimezone: "Europe/Moscow",
			}),
			"DNT-STER-CYC-NY2-TRAY-2-20261231",
		);

		// Invalid Date fails loudly instead of emitting NaNNaNNaN
		assert.throws(
			() =>
				SanPiNSterilizationEngine.generateSterilizationBarcode({
					cycleId: "CYC-BAD",
					trayCode: "tray-x",
					expiryDate: new Date("not-a-date"),
					clinicTimezone: "Europe/Moscow",
				}),
			RangeError,
		);
	});
});

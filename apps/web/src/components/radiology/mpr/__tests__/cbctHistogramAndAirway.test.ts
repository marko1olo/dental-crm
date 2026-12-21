import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	computeAdaptiveTissueLevels,
	computeAutoCameraWindowLevel,
	computeHistogramOtsuThreshold,
	computeSmoothedHistogramMode,
} from "../cbctHistogramLevels";
import { analyzeAirwayVolume } from "../../cbctAirwayAnalysisMath";
import type { CbctVoxelVolume } from "../../cbctMprMath";

function makeVolume(
	w: number,
	h: number,
	d: number,
	spacing: number,
	data: Int16Array,
	minHU: number,
	maxHU: number,
): CbctVoxelVolume {
	return {
		id: "test-vol",
		dimensions: { width: w, height: h, depth: d },
		spacingMm: { x: spacing, y: spacing, z: spacing },
		originMm: { x: 0, y: 0, z: 0 },
		physicalSizeMm: { x: w * spacing, y: h * spacing, z: d * spacing },
		data,
		minHU,
		maxHU,
		isDisposed: false,
	};
}

describe("CBCT Histogram Auto Camera W/L (levels.pyd parity)", () => {
	it("1. Calibrated CBCT [-1000..+3000 HU] detects air/soft peaks and sensible bone/enamel thresholds", () => {
		const len = 3000;
		const data = new Int16Array(len);
		for (let i = 0; i < len; i++) {
			const frac = i / len;
			if (frac < 0.4) data[i] = -980 + (i % 40);
			else if (frac < 0.72) data[i] = 35 + (i % 30);
			else if (frac < 0.92) data[i] = 720 + (i % 120);
			else data[i] = 1950 + (i % 180);
		}
		const vol = makeVolume(30, 10, 10, 0.3, data, -980, 2130);
		const res = computeAutoCameraWindowLevel(vol);
		assert.ok(res !== null);
		assert.equal(res.isUncalibratedGreyscale, false);
		assert.ok(res.airPeakHu >= -1050 && res.airPeakHu <= -850, `airPeakHu=${res.airPeakHu}`);
		assert.ok(res.softTissuePeakHu >= -20 && res.softTissuePeakHu <= 120, `softTissuePeakHu=${res.softTissuePeakHu}`);
		assert.ok(res.boneThresholdHu > res.softTissuePeakHu);
		assert.ok(res.enamelThresholdHu > res.boneThresholdHu);
		assert.ok(res.recommendedWindowWidth >= 1200 && res.recommendedWindowWidth <= 6000);
	});

	it("2. Uncalibrated unsigned Carestream-like [0..4095] flags isUncalibratedGreyscale and separates air/soft/bone", () => {
		const len = 3000;
		const data = new Int16Array(len);
		for (let i = 0; i < len; i++) {
			const frac = i / len;
			if (frac < 0.45) data[i] = 120 + (i % 60); // air near 150
			else if (frac < 0.75) data[i] = 1050 + (i % 80); // soft tissue near 1090
			else if (frac < 0.93) data[i] = 1900 + (i % 200); // bone
			else data[i] = 3200 + (i % 250); // enamel
		}
		const vol = makeVolume(30, 10, 10, 0.15, data, 120, 3450);
		const res = computeAutoCameraWindowLevel(vol);
		assert.ok(res !== null);
		assert.equal(res.isUncalibratedGreyscale, true);
		assert.ok(res.airPeakHu < 400, `expected uncalibrated air peak < 400, got ${res.airPeakHu}`);
		assert.ok(res.softTissuePeakHu > 800 && res.softTissuePeakHu < 1400, `soft=${res.softTissuePeakHu}`);
		assert.ok(res.boneThresholdHu > res.softTissuePeakHu);
		assert.ok(res.enamelThresholdHu > res.boneThresholdHu);
		assert.ok(res.recommendedWindowWidth > 400);
	});

	it("3. Returns null safely for disposed or empty volumes", () => {
		assert.equal(computeAutoCameraWindowLevel(null), null);
		assert.equal(computeAutoCameraWindowLevel({ data: new Int16Array(0), isDisposed: false }), null);
		assert.equal(computeAutoCameraWindowLevel({ data: new Int16Array([1, 2, 3, 4, 5, 6, 7, 8]), isDisposed: true }), null);
	});
});

describe("CBCT Airway Cross-Section & Volume Analysis (airway.pyd parity)", () => {
	it("4. Cylindrical airway with narrowing measures minAreaMm2 and minAreaLevelMm within 15% of pi*r^2 and excludes exterior air", () => {
		const w = 50;
		const h = 50;
		const d = 20;
		const spacing = 1.0; // 1 mm isotropic for exact geometry check
		const cx = 25;
		const cy = 25;
		const narrowZ = 10;
		const data = new Int16Array(w * h * d).fill(50); // soft tissue head interior

		for (let z = 0; z < d; z++) {
			const radius = z === narrowZ ? 4.0 : 7.0; // narrow area = 50.3 mm2, normal = 153.9 mm2
			for (let y = 0; y < h; y++) {
				for (let x = 0; x < w; x++) {
					const dist = Math.hypot(x - cx, y - cy);
					const idx = z * w * h + y * w + x;
					// Exterior background air around head (outside r = 20) must be EXCLUDED!
					if (dist > 20) {
						data[idx] = -1000;
					} else if (dist <= radius) {
						data[idx] = -950;
					}
				}
			}
		}

		const vol = makeVolume(w, h, d, spacing, data, -1000, 50);
		const res = analyzeAirwayVolume(vol);

		const expectedMinArea = Math.PI * 4.0 * 4.0; // ~50.27 mm2
		const expectedFullArea = Math.PI * 7.0 * 7.0; // ~153.94 mm2
		const expectedTotalCm3 = ((expectedFullArea * 19 + expectedMinArea) * spacing) / 1000;

		const relMinErr = Math.abs(res.minAreaMm2 - expectedMinArea) / expectedMinArea;
		const relVolErr = Math.abs(res.totalVolumeCm3 - expectedTotalCm3) / expectedTotalCm3;

		assert.ok(relMinErr <= 0.15, `minAreaMm2=${res.minAreaMm2}, expected=${expectedMinArea.toFixed(1)}, err=${(relMinErr * 100).toFixed(1)}%`);
		assert.equal(res.minAreaSliceZ, narrowZ);
		assert.equal(res.minAreaLevelMm, narrowZ * spacing);
		assert.ok(relVolErr <= 0.15, `totalVolumeCm3=${res.totalVolumeCm3}, expected=${expectedTotalCm3.toFixed(2)}, err=${(relVolErr * 100).toFixed(1)}%`);
		assert.equal(res.profileMm2.length, d);
		assert.equal(res.touchesBoundary, false);
		assert.equal(/СОАС|апноэ/i.test(res.clinicalSummary), false, "must never fabricate OSA diagnosis");
	});

	it("5. Pure bone volume yields honest zeros (no NaN) and clear Russian message", () => {
		const data = new Int16Array(12 * 12 * 6).fill(800);
		const vol = makeVolume(12, 12, 6, 0.3, data, 800, 800);
		const res = analyzeAirwayVolume(vol);
		assert.equal(res.totalVolumeCm3, 0);
		assert.equal(res.minAreaMm2, 0);
		assert.equal(res.minAreaSliceZ, null);
		assert.equal(res.minAreaLevelMm, null);
		assert.equal(res.meanAreaMm2, 0);
		assert.equal(Number.isNaN(res.totalVolumeCm3), false);
		assert.ok(res.clinicalSummary.includes("нет воздуха"));
	});

	it("6. All-air volume flags touchesBoundary=true and reports border leak honestly", () => {
		const data = new Int16Array(10 * 10 * 4).fill(-950);
		const vol = makeVolume(10, 10, 4, 0.5, data, -950, -950);
		const res = analyzeAirwayVolume(vol);
		assert.equal(res.totalVolumeCm3, 0);
		assert.equal(res.minAreaMm2, 0);
		assert.equal(res.touchesBoundary, true);
		assert.ok(res.clinicalSummary.includes("границы области"));
	});
});

describe("Adaptive tissue levels (Oraxis levels.pyd parity, no airway)", () => {
	function assertAllFiniteLevels(res: ReturnType<typeof computeAdaptiveTissueLevels>): void {
		const scalars = [
			res.min,
			res.max,
			res.airSoft,
			res.air,
			res.soft,
			res.bone,
			res.teeth,
			res.metal,
			res.percentiles.p05,
			res.percentiles.p1,
			res.percentiles.p50,
			res.percentiles.p99,
			res.percentiles.p995,
			res.percentiles.p999,
			res.percentiles.p9999,
		];
		for (const val of scalars) {
			assert.equal(Number.isFinite(val), true, `Expected finite number, got ${val}`);
		}
		assert.equal("airway" in res, false, "airway branch must stay excluded");
	}

	it("7. Orders air < airSoft < soft < bone < teeth < metal on multimodal CBCT volume", () => {
		const len = 10_000;
		const data = new Int16Array(len);
		for (let i = 0; i < len; i++) {
			const frac = i / len;
			if (frac < 0.5) data[i] = -980 + (i % 60); // air peak ~ -950
			else if (frac < 0.8) data[i] = 10 + (i % 60); // soft tissue peak ~ +40
			else if (frac < 0.94) data[i] = 650 + (i % 140); // bone ~ 720
			else if (frac < 0.99) data[i] = 1750 + (i % 200); // teeth ~ 1850
			else data[i] = 2950 + (i % 150); // metal ~ 3025
		}

		const res = computeAdaptiveTissueLevels(data);
		assertAllFiniteLevels(res);
		assert.equal(res.sampleCount, len);
		assert.ok(res.air < res.airSoft, `air=${res.air} < airSoft=${res.airSoft}`);
		assert.ok(res.airSoft < res.soft, `airSoft=${res.airSoft} < soft=${res.soft}`);
		assert.ok(res.soft < res.bone, `soft=${res.soft} < bone=${res.bone}`);
		assert.ok(res.bone < res.teeth, `bone=${res.bone} < teeth=${res.teeth}`);
		assert.ok(res.teeth < res.metal, `teeth=${res.teeth} < metal=${res.metal}`);

		// Percentile monotonicity
		const p = res.percentiles;
		assert.ok(p.p05 <= p.p1 && p.p1 <= p.p50 && p.p50 <= p.p99 && p.p99 <= p.p995 && p.p995 <= p.p999 && p.p999 <= p.p9999);
	});

	it("8. Supports 3D stride subsampling and Float32Array non-Int16 path", () => {
		const w = 20;
		const h = 20;
		const d = 20;
		const data = new Float32Array(w * h * d);
		for (let i = 0; i < data.length; i++) {
			const frac = i / data.length;
			if (frac < 0.5) data[i] = -950 + (i % 30);
			else if (frac < 0.8) data[i] = 40 + (i % 30);
			else if (frac < 0.95) data[i] = 700 + (i % 100);
			else data[i] = 1900 + (i % 150);
		}
		const res = computeAdaptiveTissueLevels(data, {
			dimensions: { width: w, height: h, depth: d },
			maxSamples: 1000,
		});
		assertAllFiniteLevels(res);
		assert.ok(res.sampleCount > 0 && res.sampleCount < data.length, `expected stride subsampling, got ${res.sampleCount}`);
		assert.ok(res.air < res.airSoft && res.airSoft < res.soft && res.soft < res.bone && res.bone < res.teeth && res.teeth <= res.metal);
	});

	it("9. Handles empty, NaN-only, flat, and short buffers with zero NaN/Infinity", () => {
		const empty = computeAdaptiveTissueLevels(new Int16Array(0));
		assertAllFiniteLevels(empty);
		assert.equal(empty.sampleCount, 0);

		const nanOnly = computeAdaptiveTissueLevels(new Float32Array([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]));
		assertAllFiniteLevels(nanOnly);
		assert.equal(nanOnly.sampleCount, 0);

		const flat = computeAdaptiveTissueLevels(new Int16Array(500).fill(-900));
		assertAllFiniteLevels(flat);
		assert.equal(flat.air, -900);
		assert.equal(flat.bone, -900);
		assert.equal(flat.metal, -900);

		const shortBuf = computeAdaptiveTissueLevels(new Int16Array([-1000, -100, 50, 700, 2200]));
		assertAllFiniteLevels(shortBuf);
		assert.equal(shortBuf.sampleCount, 5);
		assert.ok(shortBuf.metal >= shortBuf.teeth);
	});

	it("10. Exposes direct Otsu and Gaussian-smoothed mode helpers with boundary guards", () => {
		const bimodal = new Float32Array(200);
		for (let i = 0; i < 100; i++) bimodal[i] = -900 + (i % 20);
		for (let i = 100; i < 200; i++) bimodal[i] = 100 + (i % 20);
		const otsu = computeHistogramOtsuThreshold(bimodal, 256);
		assert.ok(otsu > -800 && otsu < 0, `expected bimodal threshold between clusters, got ${otsu}`);
		assert.equal(computeHistogramOtsuThreshold(new Float32Array(0)), 0);
		assert.equal(computeHistogramOtsuThreshold(new Float32Array([42, 42, 42])), 42);

		const modeSamples = new Float32Array(300);
		for (let i = 0; i < 220; i++) modeSamples[i] = 35 + (i % 5);
		for (let i = 220; i < 300; i++) modeSamples[i] = 10 + (i % 90);
		const mode = computeSmoothedHistogramMode(modeSamples, 0, 120, 200);
		assert.ok(mode >= 30 && mode <= 45, `expected mode near 37, got ${mode}`);

		// Fewer than 100 samples inside [lo, hi] falls back to midpoint (lo + hi) / 2
		assert.equal(computeSmoothedHistogramMode(new Float32Array([10, 20, 30]), 0, 100), 50);
		assert.equal(computeSmoothedHistogramMode(new Float32Array([10, 20]), 80, 20), 80);
	});
});

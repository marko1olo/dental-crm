import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	DEFAULT_UI_ADAPTIVE_LEVELS_MAX_SAMPLES,
	computeAdaptiveTissueLevels,
	computeAutoCameraWindowLevel,
	computeHistogramOtsuThreshold,
	computeSmoothedHistogramMode,
	getCachedAdaptiveTissueLevels,
} from "../cbctHistogramLevels";
import { getAdaptiveLevelsReadonly } from "../panoramic/cbctPanoramicCurvePanelMath";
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

	it("4. Returns null without phantom bone/enamel thresholds on flat, NaN, Infinity, or overflow-span volumes", () => {
		const flatZero = new Int16Array(500).fill(0);
		const flatAir = new Int16Array(500).fill(-1000);
		const flatUnsigned = new Int16Array(500).fill(1000);
		const allNonFinite = new Float32Array([
			Number.NaN,
			Number.POSITIVE_INFINITY,
			Number.NEGATIVE_INFINITY,
			Number.NaN,
			Number.NaN,
			Number.NaN,
			Number.NaN,
			Number.NaN,
			Number.NaN,
		]);
		const flatWithNan = new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, Number.NaN]);
		const tooFewFinite = new Float32Array([-900, -900, 0, 50, 700, 1200, 2000, Number.NaN, Number.POSITIVE_INFINITY]);
		const overflowSpan = new Float32Array([
			-1e308, -1e308, -1e308, -1e308, 1e308, 1e308, 1e308, 1e308,
		]);
		const float64Overflow = new Float64Array([
			-1e308, -1e308, -1e308, -1e308, 1e308, 1e308, 1e308, 1e308,
		]);

		for (const buf of [flatZero, flatAir, flatUnsigned, allNonFinite, flatWithNan, tooFewFinite]) {
			assert.equal(computeAutoCameraWindowLevel({ data: buf, isDisposed: false }), null);
		}
		// Float32 +/-1e308 stores +/-Infinity -> filtered out (<8 finite samples) -> null
		assert.equal(computeAutoCameraWindowLevel({ data: overflowSpan, isDisposed: false }), null);
		// Float64 +/-1e308 overflows (maxValue - minValue) to +Infinity -> must return null instead of Infinity/NaN
		assert.equal(computeAutoCameraWindowLevel({ data: float64Overflow, isDisposed: false }), null);
	});

	it("5. Keeps finite metrics on valid low-span Float32Array volumes without collapsing histogram bins", () => {
		const data = new Float32Array(200);
		for (let i = 0; i < data.length; i++) {
			data[i] = (i % 100) / 200; // [0 .. 0.495]
		}
		const res = computeAutoCameraWindowLevel({ data, isDisposed: false });
		assert.ok(res !== null);
		assert.equal(Number.isFinite(res.recommendedWindowWidth), true);
		assert.equal(Number.isFinite(res.recommendedWindowLevel), true);
		assert.equal(Number.isFinite(res.boneThresholdHu), true);
		assert.equal(Number.isFinite(res.enamelThresholdHu), true);
		assert.ok(res.recommendedWindowWidth >= 400);
	});
});

describe("getCachedAdaptiveTissueLevels SSOT WeakMap cache", () => {
	function makeData(len: number, offset = 0): Int16Array {
		const data = new Int16Array(len);
		for (let i = 0; i < len; i++) {
			const f = i / len;
			if (f < 0.45) data[i] = offset - 950 + (i % 30);
			else if (f < 0.75) data[i] = offset + 35 + (i % 25);
			else if (f < 0.92) data[i] = offset + 700 + (i % 90);
			else data[i] = offset + 1850 + (i % 120);
		}
		return data;
	}

	it("returns null on null, undefined, disposed, or empty volume", () => {
		assert.equal(getCachedAdaptiveTissueLevels(null), null);
		assert.equal(getCachedAdaptiveTissueLevels(undefined), null);
		assert.equal(getCachedAdaptiveTissueLevels({ data: new Int16Array(0), isDisposed: false }), null);
		assert.equal(getCachedAdaptiveTissueLevels({ data: makeData(100), isDisposed: true }), null);
	});

	it("reuses cached entry on identical buffer & dims, misses on new buffer, dims change, or maxSamples change", () => {
		const bufA = makeData(600);
		const volA = makeVolume(10, 10, 6, 0.25, bufA, -950, 1970);
		const first = getCachedAdaptiveTissueLevels(volA);
		const second = getCachedAdaptiveTissueLevels(volA, { maxSamples: DEFAULT_UI_ADAPTIVE_LEVELS_MAX_SAMPLES });
		assert.ok(first !== null);
		assert.strictEqual(second, first);

		// Replacing with a new buffer instance must miss and recompute
		const bufB = makeData(600);
		const volB = makeVolume(10, 10, 6, 0.25, bufB, -950, 1970);
		const third = getCachedAdaptiveTissueLevels(volB);
		assert.ok(third !== null);
		assert.notStrictEqual(third, first);
		assert.deepEqual(third, first);

		// Different maxSamples on the exact same buffer and dims must miss (checked BEFORE diffDims!)
		const diffMaxSamples = getCachedAdaptiveTissueLevels(volA, { maxSamples: 60 });
		assert.ok(diffMaxSamples !== null);
		assert.notStrictEqual(diffMaxSamples, first);
		// k = max(1, floor(cbrt(600/60))) = 2 -> ceil(10/2)*ceil(10/2)*ceil(6/2) = 75 samples
		assert.ok(diffMaxSamples.sampleCount < first.sampleCount, `expected fewer samples, got ${diffMaxSamples.sampleCount}`);
		assert.equal(diffMaxSamples.sampleCount, 75);

		// Invalid maxSamples (0, -5, NaN) must safely fall back to DEFAULT_UI_ADAPTIVE_LEVELS_MAX_SAMPLES without poisoning cache
		const freshDefault = getCachedAdaptiveTissueLevels(volA);
		assert.ok(freshDefault !== null);
		assert.notStrictEqual(freshDefault, diffMaxSamples);
		assert.equal(freshDefault.sampleCount, 600);
		for (const badMaxSamples of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
			const fallbackRes = getCachedAdaptiveTissueLevels(volA, { maxSamples: badMaxSamples });
			assert.strictEqual(fallbackRes, freshDefault);
			assert.equal(fallbackRes?.sampleCount, 600);
		}
		assert.strictEqual(getCachedAdaptiveTissueLevels(volA), freshDefault);

		// Different dimensions on the same buffer and default maxSamples must miss
		const diffDims = getCachedAdaptiveTissueLevels({
			data: bufA,
			isDisposed: false,
			dimensions: { width: 20, height: 5, depth: 6 },
		});
		assert.ok(diffDims !== null);
		assert.notStrictEqual(diffDims, freshDefault);
	});

	it("invalidates on endpoint, collision (d[0]+1, d[last]-31), and interior in-place mutations", () => {
		const data = makeData(1000);
		const vol = makeVolume(10, 10, 10, 0.25, data, -950, 1970);
		const baseline = getCachedAdaptiveTissueLevels(vol);
		assert.ok(baseline !== null);

		// Classic collision against legacy `first * 31 + mid * 17 + last`
		data[0] = (data[0] ?? 0) + 1;
		data[data.length - 1] = (data[data.length - 1] ?? 0) - 31;
		const afterCollision = getCachedAdaptiveTissueLevels(vol);
		assert.ok(afterCollision !== null);
		assert.notStrictEqual(afterCollision, baseline);

		// Interior mutation leaving first/mid/last unchanged
		data[10] = 3100;
		const afterInterior = getCachedAdaptiveTissueLevels(vol);
		assert.ok(afterInterior !== null);
		assert.notStrictEqual(afterInterior, afterCollision);
		assert.equal(afterInterior.max, 3100);

		// Endpoint / midpoint mutations
		const len = data.length;
		data[len >> 1] = 2900;
		const afterMid = getCachedAdaptiveTissueLevels(vol);
		assert.ok(afterMid !== null);
		assert.notStrictEqual(afterMid, afterInterior);
	});

	it("handles NaN stably without cache thrash, invalidates large (>4096) volumes, and shares SSOT with panoramic panel", () => {
		const nanBuf = new Float32Array(200);
		for (let i = 0; i < nanBuf.length; i++) {
			nanBuf[i] = i % 2 === 0 ? -900 : 800;
		}
		nanBuf[15] = Number.NaN;
		const nanVol = { data: nanBuf, isDisposed: false, dimensions: { width: 10, height: 10, depth: 2 } };
		const n1 = getCachedAdaptiveTissueLevels(nanVol);
		const n2 = getCachedAdaptiveTissueLevels(nanVol);
		assert.ok(n1 !== null);
		assert.strictEqual(n2, n1);

		nanBuf[15] = Number.POSITIVE_INFINITY;
		const n3 = getCachedAdaptiveTissueLevels(nanVol);
		assert.ok(n3 !== null);
		assert.notStrictEqual(n3, n1);

		// Large buffer (> 4096 voxels): hits cache on unchanged buffer, invalidates on probed voxel change
		const bigData = makeData(5000);
		const bigVol = makeVolume(25, 20, 10, 0.25, bigData, -950, 1970);
		const b1 = getCachedAdaptiveTissueLevels(bigVol);
		const b2 = getCachedAdaptiveTissueLevels(bigVol);
		assert.ok(b1 !== null);
		assert.strictEqual(b2, b1);

		const probeIdx = Math.floor((10 * (bigData.length - 1)) / 63);
		bigData[probeIdx] = 4095;
		const b3 = getCachedAdaptiveTissueLevels(bigVol);
		assert.ok(b3 !== null);
		assert.notStrictEqual(b3, b1);

		// Panoramic readonly helper delegates to the exact same SSOT cache and guards progressive previews
		assert.equal(
			getAdaptiveLevelsReadonly({ ...bigVol, isProgressivePreview: true }),
			null,
		);
		assert.strictEqual(getAdaptiveLevelsReadonly(bigVol), b3);

		// Returned cached result and nested percentiles must be frozen (no silent cross-caller poisoning)
		assert.equal(Object.isFrozen(b3), true);
		assert.equal(Object.isFrozen(b3.percentiles), true);
		assert.throws(() => {
			(b3 as { bone: number }).bone = 999999;
		}, TypeError);
		assert.throws(() => {
			(b3.percentiles as { p50: number }).p50 = 999999;
		}, TypeError);

		// Single-slice & flat -1000 / zero volumes stay safe (no NaN, no division by zero)
		assert.equal(computeAutoCameraWindowLevel({ data: new Int16Array([0]), isDisposed: false }), null);
		assert.equal(computeAutoCameraWindowLevel({ data: new Int16Array(64).fill(-1000), isDisposed: false }), null);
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

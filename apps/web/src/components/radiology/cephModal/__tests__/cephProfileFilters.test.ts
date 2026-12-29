import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	buildGaussianKernel1D,
	buildGaussianKernel1DFloat32,
	normalizedGaussianFilter1D,
} from "../cephProfileFilters";

function sumOf(arr: ArrayLike<number>): number {
	let s = 0;
	for (let i = 0; i < arr.length; i++) s += arr[i] ?? 0;
	return s;
}

describe("buildGaussianKernel1D SSOT (Batch35)", () => {
	it("returns unit impulse [1] for 0, -1, NaN, Infinity, -Infinity across Float64 and Float32", () => {
		for (const badSigma of [0, -0, -1, -100, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
			const k64 = buildGaussianKernel1D(badSigma);
			assert.ok(k64 instanceof Float64Array);
			assert.deepEqual(Array.from(k64), [1]);
			assert.equal(sumOf(k64), 1);

			const k64Unnorm = buildGaussianKernel1D(badSigma, { minSigma: 0, normalized: false });
			assert.deepEqual(Array.from(k64Unnorm), [1]);

			const k32 = buildGaussianKernel1DFloat32(badSigma, { truncate: 2.2, minSigma: 0.5, maxRadius: 8 });
			assert.ok(k32 instanceof Float32Array);
			assert.deepEqual(Array.from(k32), [1]);
		}
	});

	it("preserves exact caller profiles (ceph, histogram unnormalized, nerve, TMJ, mandible, panoramic strip)", () => {
		// 1. Default / cephProfileFilters: truncate=4, minSigma=0.25, normalized=true, Float64
		const ceph = buildGaussianKernel1D(0.1);
		assert.equal(ceph.length, 3); // ceil(0.25 * 4) = 1 -> size 3
		assert.ok(Math.abs(sumOf(ceph) - 1) <= 1e-12);
		assert.ok(ceph[1] !== undefined && ceph[0] !== undefined && ceph[1] > ceph[0]);

		// 2. cbctHistogramLevels: sigma=2, truncate=4, minSigma=0, normalized=false, Float64
		const hist = buildGaussianKernel1D(2, { truncate: 4, minSigma: 0, normalized: false });
		assert.ok(hist instanceof Float64Array);
		assert.equal(hist.length, 17); // ceil(2 * 4) = 8 -> size 17
		assert.equal(hist[8], 1); // peak exp(0) === 1
		assert.ok(Math.abs(sumOf(hist) - Math.sqrt(2 * Math.PI * 4)) <= 0.01, `sum=${sumOf(hist)}`);

		// 3. cbctNerveAutoPath: truncate=2.2, minSigma=0.5, maxRadius=8, normalized=true, Float32
		const nerveLow = buildGaussianKernel1DFloat32(0.1, { truncate: 2.2, minSigma: 0.5, maxRadius: 8 });
		assert.ok(nerveLow instanceof Float32Array);
		assert.equal(nerveLow.length, 5); // max(1, min(8, ceil(0.5 * 2.2))) = 2 -> size 5
		assert.ok(Math.abs(sumOf(nerveLow) - 1) <= 1e-6);

		const nerveHuge = buildGaussianKernel1DFloat32(20, { truncate: 2.2, minSigma: 0.5, maxRadius: 8 });
		assert.equal(nerveHuge.length, 17); // capped at maxRadius=8 -> size 17
		assert.ok(Math.abs(sumOf(nerveHuge) - 1) <= 1e-6);

		// 4. cbctTmjCondyleMath: truncate=2.5, minSigma=0, maxRadius=4, normalized=true, Float32
		const tmj = buildGaussianKernel1DFloat32(2.0, { truncate: 2.5, minSigma: 0, maxRadius: 4 });
		assert.ok(tmj instanceof Float32Array);
		assert.equal(tmj.length, 9); // capped at maxRadius=4 -> size 9
		assert.ok(Math.abs(sumOf(tmj) - 1) <= 1e-6);

		const tmjTiny = buildGaussianKernel1DFloat32(0.25, { truncate: 2.5, minSigma: 0, maxRadius: 4 });
		assert.equal(tmjTiny.length, 3); // ceil(0.25 * 2.5) = 1 -> size 3
		assert.ok(Math.abs(sumOf(tmjTiny) - 1) <= 1e-6);

		// 5. archPanoramicStrip: truncate=3.0, minSigma=0, minDeltaSigma=0.05, maxRadius=16, normalized=true, Float32
		const stripDelta = buildGaussianKernel1DFloat32(0.04, {
			truncate: 3.0,
			minSigma: 0,
			minDeltaSigma: 0.05,
			maxRadius: 16,
		});
		assert.deepEqual(Array.from(stripDelta), [1]);

		const stripAtThreshold = buildGaussianKernel1DFloat32(0.05, {
			truncate: 3.0,
			minSigma: 0,
			minDeltaSigma: 0.05,
			maxRadius: 16,
		});
		assert.equal(stripAtThreshold.length, 3);
		assert.ok(Math.abs(sumOf(stripAtThreshold) - 1) <= 1e-6);

		const stripHuge = buildGaussianKernel1DFloat32(10, {
			truncate: 3.0,
			minSigma: 0,
			minDeltaSigma: 0.05,
			maxRadius: 16,
		});
		assert.equal(stripHuge.length, 33); // capped at maxRadius=16
		assert.ok(Math.abs(sumOf(stripHuge) - 1) <= 1e-6);

		// 6. cbctMandibleSegmentation: truncate=2.5, minSigma=0.25, maxRadius=12, normalized=true, Float32
		const mandHuge = buildGaussianKernel1DFloat32(10, { truncate: 2.5, minSigma: 0.25, maxRadius: 12 });
		assert.equal(mandHuge.length, 25); // capped at maxRadius=12
		assert.ok(Math.abs(sumOf(mandHuge) - 1) <= 1e-6);
	});

	it("keeps normalized symmetry, handles malformed options safely, and preserves NaN gaps in normalizedGaussianFilter1D", () => {
		const k = buildGaussianKernel1D(2.0, {
			truncate: Number.NaN,
			minSigma: -5,
			minDeltaSigma: Number.NEGATIVE_INFINITY,
			minRadius: Number.NaN,
			maxRadius: Number.NaN,
			normalized: true,
		});
		assert.equal(k.length, 17); // falls back cleanly to truncate=4 -> radius=8
		assert.ok(Math.abs(sumOf(k) - 1) <= 1e-12);
		for (let i = 0; i < 8; i++) {
			assert.ok(Math.abs((k[i] ?? 0) - (k[16 - i] ?? 0)) <= 1e-15);
		}

		// normalizedGaussianFilter1D with NaN sigma stays finite on valid entries and keeps NaN untouched
		const signal = Float64Array.from([10, 20, Number.NaN, 30, 40, 50, 60]);
		const filtered = normalizedGaussianFilter1D(signal, Number.NaN);
		assert.equal(filtered[0], 10);
		assert.equal(filtered[1], 20);
		assert.equal(Number.isNaN(filtered[2]), true);
		assert.equal(filtered[6], 60);
	});

	it("enforces minRadius and maxRadius order cleanly without negative or empty kernels", () => {
		const k = buildGaussianKernel1D(0.5, { minRadius: 2, maxRadius: 1 }); // maxRadius < minRadius ignored
		assert.equal(k.length, 5); // max(2, ceil(0.5*4)) = 2
		assert.ok(Math.abs(sumOf(k) - 1) <= 1e-12);

		const delta = buildGaussianKernel1D(0.01, { minSigma: 0, minDeltaSigma: 0.05 });
		assert.equal(delta.length, 1);
		assert.equal(delta[0], 1);

		// When minSigma > 0, minDeltaSigma must NOT collapse small positive sigma to delta
		const clamped = buildGaussianKernel1D(0.01, { minSigma: 0.25, minDeltaSigma: 0.05 });
		assert.equal(clamped.length, 3);
		assert.ok(Math.abs(sumOf(clamped) - 1) <= 1e-12);
	});
});

/**
 * SPDX-License-Identifier: MIT | Copyright (c) 2026 Vladislav Fisenko, Yuri Ponyk | Source: Oraxis CT 0.4.9, license SHA-256 af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CbctVoxelVolume } from "../../cbctMprMath";
import {
	MANDIBLE_MASK_FORMAT,
	binaryClosing6,
	binaryOpening6,
	decodeBinaryMaskFromBase64,
	encodeBinaryMaskToBase64,
	keepLargestConnectedComponent3D,
	packBinaryMaskBits,
	separateMandibleDraftMask,
	unpackBinaryMaskBits,
} from "../cbctMandibleMaskCodec";
import {
	BRACKET_FACTOR,
	DRAW_FACTOR,
	GLARE_FACTOR,
	GLARE_SAMPLE_SCALE,
	HALO_FACTOR,
	METAL_FACTOR,
	computeMetalGlarePenaltyMap,
	detectMetalCoreMask,
} from "../cbctMetalGlareMath";
import {
	segmentAdjacentTeethWatershed,
	segmentToothAndAxis,
} from "../cbctToothAxisSegmentation";

function idx3D(x: number, y: number, z: number, width: number, height: number): number {
	return z * width * height + y * width + x;
}

function fillBox(
	arr: Int16Array | Uint8Array,
	width: number,
	height: number,
	x0: number,
	x1: number,
	y0: number,
	y1: number,
	z0: number,
	z1: number,
	value: number,
): number {
	let count = 0;
	for (let z = z0; z <= z1; z++) {
		for (let y = y0; y <= y1; y++) {
			for (let x = x0; x <= x1; x++) {
				arr[idx3D(x, y, z, width, height)] = value;
				count++;
			}
		}
	}
	return count;
}

describe("cbctMetalGlareMath & cbctMandibleMaskCodec (Oraxis MIT port)", () => {
	it("exports exact MIT Oraxis metal/glare constants", () => {
		assert.equal(METAL_FACTOR, 2.2);
		assert.equal(GLARE_FACTOR, 0.76);
		assert.equal(BRACKET_FACTOR, 0.6);
		assert.equal(HALO_FACTOR, 1.8);
		assert.equal(DRAW_FACTOR, 1.5);
		assert.equal(GLARE_SAMPLE_SCALE, 0.375);
	});

	it("detects metal core and builds monotonically decaying 3D glare penalty map on 32×32×24 volume", () => {
		const dim = { width: 32, height: 32, depth: 24 };
		const total = dim.width * dim.height * dim.depth;
		const data = new Int16Array(total);
		data.fill(-800);

		// Neighboring tooth at 1800 HU (must NOT be flagged as metal)
		fillBox(data, dim.width, dim.height, 14, 18, 14, 18, 8, 15, 1800);
		// Dense metal core at 3500 HU (3×3×3 = 27 voxels)
		const expectedMetal = fillBox(data, dim.width, dim.height, 5, 7, 14, 16, 11, 13, 3500);

		const maskAuto = detectMetalCoreMask(data, dim);
		assert.ok(maskAuto !== null);
		assert.equal(maskAuto.length, total);

		let foundAuto = 0;
		for (let i = 0; i < total; i++) {
			if (maskAuto[i] !== 0) foundAuto++;
		}
		assert.equal(foundAuto, expectedMetal, "Auto threshold must isolate exact 3500 HU metal core");
		assert.equal(maskAuto[idx3D(16, 16, 12, dim.width, dim.height)], 0, "Tooth 1800 HU must not be metal");
		assert.equal(maskAuto[idx3D(0, 0, 0, dim.width, dim.height)], 0, "Background -800 HU must not be metal");

		// Explicit threshold path must also match
		const maskExplicit = detectMetalCoreMask(data, dim, {
			boneThreshold: 400,
			teethThreshold: 1600,
		});
		assert.ok(maskExplicit !== null);
		assert.deepEqual(maskExplicit, maskAuto);

		const glare = computeMetalGlarePenaltyMap(data, dim, maskAuto);
		assert.ok(glare !== null);
		assert.equal(glare.hasMetal, true);
		assert.ok(glare.peakRawValue > 0 && Number.isFinite(glare.peakRawValue));
		assert.equal(glare.glareFactor, GLARE_FACTOR);
		assert.equal(glare.sampleScale, GLARE_SAMPLE_SCALE);

		// Sample along +X away from metal core center (x=6, y=15, z=12)
		const samples: number[] = [];
		for (const x of [6, 9, 13, 18, 24, 30]) {
			const val = glare.sampleAt(x, 15, 12);
			assert.ok(Number.isFinite(val) && val >= 0, `Glare at x=${x} must be finite & >= 0, got ${val}`);
			samples.push(val);
		}
		for (let i = 1; i < samples.length; i++) {
			const prev = samples[i - 1] ?? 0;
			const cur = samples[i] ?? 0;
			assert.ok(cur < prev, `Glare must strictly decay with distance: sample[${i - 1}]=${prev} vs sample[${i}]=${cur}`);
		}
		// Exact scaling check at core center vs grid raw value
		const rawCenter = glare.grid[idx3D(6, 15, 12, glare.width, glare.height)] ?? 0;
		assert.ok(Math.abs((samples[0] ?? 0) - rawCenter * GLARE_SAMPLE_SCALE * GLARE_FACTOR) < 1e-6);
		// Out-of-bounds returns 0 (mode="constant")
		assert.equal(glare.sampleAt(-1, 15, 12), 0);
		assert.equal(glare.sampleAt(32, 15, 12), 0);
		assert.equal(glare.sampleAt(6, 15, 99), 0);

		// Verify downsampled k=4 path also produces valid finite decaying map
		const glareCoarse = computeMetalGlarePenaltyMap(data, dim, maskAuto, { downsampleFactor: 4 });
		assert.ok(glareCoarse !== null);
		assert.equal(glareCoarse.hasMetal, true);
		assert.equal(glareCoarse.width, 8);
		assert.equal(glareCoarse.height, 8);
		assert.equal(glareCoarse.depth, 6);
		const nearCoarse = glareCoarse.sampleAt(6, 15, 12);
		const farCoarse = glareCoarse.sampleAt(29, 15, 12);
		assert.ok(Number.isFinite(nearCoarse) && Number.isFinite(farCoarse));
		assert.ok(nearCoarse > farCoarse);
	});

	it("returns zero metal and zero glare on uniform empty volume, and null on overflow/abort", () => {
		const dim = { width: 32, height: 32, depth: 24 };
		const empty = new Int16Array(dim.width * dim.height * dim.depth);
		empty.fill(-800);

		const mask = detectMetalCoreMask(empty, dim);
		assert.ok(mask !== null);
		assert.equal(mask.reduce((acc, v) => acc + v, 0), 0);

		const glare = computeMetalGlarePenaltyMap(empty, dim, mask);
		assert.ok(glare !== null);
		assert.equal(glare.hasMetal, false);
		assert.equal(glare.peakRawValue, 0);
		assert.equal(glare.sampleAt(10, 10, 10), 0);

		// Memory guard returns null honestly instead of allocating past maxVoxels
		assert.equal(detectMetalCoreMask(empty, dim, { maxVoxels: 100 }), null);
		assert.equal(computeMetalGlarePenaltyMap(empty, dim, mask, { maxVoxels: 100 }), null);

		const ac = new AbortController();
		ac.abort();
		assert.equal(detectMetalCoreMask(empty, dim, { signal: ac.signal }), null);
		assert.equal(computeMetalGlarePenaltyMap(empty, dim, mask, { signal: ac.signal }), null);
	});

	it("prunes faint metal-glare streak bridge in segmentToothAndAxis when excludeMetalGlare is enabled", () => {
		const width = 44;
		const height = 28;
		const depth = 24;
		const data = new Int16Array(width * height * depth);
		data.fill(-400);

		// Tooth A (dense dentin 1600 HU)
		const toothAVoxels = fillBox(data, width, height, 8, 12, 11, 15, 6, 17, 1600);
		// Tooth B (dense dentin 1600 HU)
		fillBox(data, width, height, 19, 23, 11, 15, 6, 17, 1600);
		// Metal crown sitting right above/adjacent to the bridge (4000 HU)
		fillBox(data, width, height, 13, 18, 11, 15, 11, 15, 4000);
		// Faint streak bridge (780 HU, below minToothHu + 400 = 1000) connecting Tooth A & B right beneath the metal
		fillBox(data, width, height, 13, 18, 13, 14, 9, 10, 780);

		const volume: CbctVoxelVolume = {
			id: "glare-bridge-test",
			dimensions: { width, height, depth },
			spacingMm: { x: 0.5, y: 0.5, z: 0.5 },
			originMm: { x: 0, y: 0, z: 0 },
			physicalSizeMm: { x: width * 0.5, y: height * 0.5, z: depth * 0.5 },
			data,
			minHU: -400,
			maxHU: 4000,
			isDisposed: false,
		};

		const seedA = { x: 10 * 0.5, y: 13 * 0.5, z: 12 * 0.5 };
		const seedB = { x: 21 * 0.5, y: 13 * 0.5, z: 12 * 0.5 };

		const legacy = segmentToothAndAxis(volume, seedA, {
			minToothHu: 600,
			metalThresholdHu: 3000,
			roiHalfExtentMm: { x: 12, y: 8, z: 10 },
		});
		assert.equal(legacy.ok, true);
		if (!legacy.ok) return;
		assert.ok(legacy.voxelCount > toothAVoxels * 1.5, "Without glare exclusion, BFS should bleed across faint bridge");

		const glarePruned = segmentToothAndAxis(volume, seedA, {
			minToothHu: 600,
			metalThresholdHu: 3000,
			roiHalfExtentMm: { x: 12, y: 8, z: 10 },
			excludeMetalGlare: true,
			metalGlareThreshold: 0.005,
		});
		assert.equal(glarePruned.ok, true);
		if (!glarePruned.ok) return;
		assert.equal(glarePruned.hasMetalArtifact, true);
		assert.equal(glarePruned.voxelCount, toothAVoxels, "With excludeMetalGlare, Tooth A must stay isolated");

		// Multi-seed watershed with excludeMetalGlare stays strictly disjoint
		const ws = segmentAdjacentTeethWatershed(volume, [seedA, seedB], {
			minToothHu: 600,
			metalThresholdHu: 3000,
			roiHalfExtentMm: { x: 12, y: 8, z: 10 },
			excludeMetalGlare: true,
			metalGlarePenaltyWeight: 12,
		});
		assert.equal(ws.ok, true);
		if (!ws.ok) return;
		assert.equal(ws.hasAnyOverlap, false);
		assert.equal(ws.clusters.length, 2);
		assert.equal(ws.hasMetalArtifact, true);
		const set0 = new Set<number>(ws.clusters[0]?.voxelIndices ?? []);
		for (const vIdx of ws.clusters[1]?.voxelIndices ?? []) {
			assert.equal(set0.has(vIdx), false);
		}
	});

	it("round-trips bit-packed masks byte-for-byte including non-multiple-of-8 length (1003)", () => {
		const len = 1003;
		const src = new Uint8Array(len);
		for (let i = 0; i < len; i++) {
			src[i] = (i * 37 + (i >> 3)) % 5 === 0 ? 1 : 0;
		}
		// Explicitly test tail bits in the last partial byte (indices 1000..1002)
		src[1000] = 1;
		src[1001] = 0;
		src[1002] = 1;

		const packed = packBinaryMaskBits(src);
		assert.equal(packed.length, Math.ceil(len / 8));
		assert.equal(packed.length, 126);

		// MSB-first check on first byte matching np.packbits
		const expectedFirstByte =
			((src[0] ?? 0) << 7) |
			((src[1] ?? 0) << 6) |
			((src[2] ?? 0) << 5) |
			((src[3] ?? 0) << 4) |
			((src[4] ?? 0) << 3) |
			((src[5] ?? 0) << 2) |
			((src[6] ?? 0) << 1) |
			(src[7] ?? 0);
		assert.equal(packed[0], expectedFirstByte);

		const unpacked = unpackBinaryMaskBits(packed, len);
		assert.equal(unpacked.length, len);
		assert.deepEqual(unpacked, src);

		// Base64 payload round-trip
		const encoded = encodeBinaryMaskToBase64(src);
		assert.equal(encoded.format, MANDIBLE_MASK_FORMAT);
		assert.equal(encoded.length, len);
		assert.equal(encoded.packedBytes, 126);
		const decoded = decodeBinaryMaskFromBase64(encoded);
		assert.deepEqual(decoded, src);

		// Empty mask edge case
		const emptyPacked = packBinaryMaskBits(new Uint8Array(0));
		assert.equal(emptyPacked.length, 0);
		assert.equal(unpackBinaryMaskBits(emptyPacked, 0).length, 0);

		// Truncated buffer must throw RangeError (never silently pad zeros)
		assert.throws(() => unpackBinaryMaskBits(packed.subarray(0, 10), len), RangeError);
		assert.throws(() => unpackBinaryMaskBits(packed, -1), RangeError);
	});

	it("keeps only the largest 6-connected 3D component (350 voxels) and discards 25-voxel noise", () => {
		const dim = { width: 24, height: 24, depth: 20 };
		const mask = new Uint8Array(dim.width * dim.height * dim.depth);

		// Main component: 7 × 5 × 10 = 350 voxels
		const mainCount = fillBox(mask, dim.width, dim.height, 4, 10, 4, 8, 5, 14, 1);
		assert.equal(mainCount, 350);

		// Noise component: 5 × 5 × 1 = 25 voxels (strictly disconnected)
		const noiseCount = fillBox(mask, dim.width, dim.height, 16, 20, 16, 20, 2, 2, 1);
		assert.equal(noiseCount, 25);

		const kept = keepLargestConnectedComponent3D(mask, dim, 200);
		let keptCount = 0;
		for (let i = 0; i < kept.length; i++) {
			if (kept[i] !== 0) keptCount++;
		}
		assert.equal(keptCount, 350);
		assert.equal(kept[idx3D(6, 6, 9, dim.width, dim.height)], 1);
		assert.equal(kept[idx3D(18, 18, 2, dim.width, dim.height)], 0);

		// If minVoxels exceeds largest component size, returns all zeros
		const none = keepLargestConnectedComponent3D(mask, dim, 500);
		assert.equal(none.reduce((acc, v) => acc + v, 0), 0);
	});

	it("separates lower mandible from upper jaw with occlusal gap and handles small/overflow guards", () => {
		const dim = { width: 32, height: 28, depth: 26 };
		const total = dim.width * dim.height * dim.depth;
		const data = new Int16Array(total);
		data.fill(-700);

		// Lower jaw (mandible): z in [4..9] (thickness 6 -> survives opening=1), 16×14×6 = 1344 voxels
		fillBox(data, dim.width, dim.height, 8, 23, 7, 20, 4, 9, 900);
		// Small pinhole inside mandible (1 voxel) to confirm closing=1 seals it
		data[idx3D(15, 13, 6, dim.width, dim.height)] = -200;
		// Occlusal gap: z in [10..13] (4 empty voxels)
		// Upper jaw (maxilla): z in [14..20], 16×14×7 = 1568 voxels (larger than mandible, higher Z)
		fillBox(data, dim.width, dim.height, 8, 23, 7, 20, 14, 20, 950);
		// Stray metal restoration inside mandible (must be excluded when metal threshold provided)
		fillBox(data, dim.width, dim.height, 14, 15, 13, 14, 8, 9, 3600);
		// Small bone speck below chin (must be discarded by >= 200 filter)
		fillBox(data, dim.width, dim.height, 2, 4, 2, 4, 1, 2, 850);

		// Sanity check 6-connected closing/opening primitives directly:
		// Opening strips isolated single voxel; closing seals a 1-voxel interior pinhole inside a 3×3×3 cube
		// while NOT falsely bridging two isolated dots in empty space.
		const bin = new Uint8Array(total);
		bin[idx3D(10, 10, 10, dim.width, dim.height)] = 1;
		assert.equal(binaryOpening6(bin, dim, 1).reduce((a, b) => a + b, 0), 0);
		const pinhole = new Uint8Array(total);
		fillBox(pinhole, dim.width, dim.height, 9, 11, 9, 11, 9, 11, 1);
		pinhole[idx3D(10, 10, 10, dim.width, dim.height)] = 0;
		assert.equal(binaryClosing6(pinhole, dim, 1)[idx3D(10, 10, 10, dim.width, dim.height)], 1);
		const dots = new Uint8Array(total);
		dots[idx3D(10, 10, 10, dim.width, dim.height)] = 1;
		dots[idx3D(12, 10, 10, dim.width, dim.height)] = 1;
		assert.equal(binaryClosing6(dots, dim, 1)[idx3D(11, 10, 10, dim.width, dim.height)], 0);

		const res = separateMandibleDraftMask(data, dim, {
			bone: 400,
			teeth: 1600,
			metal: 3000,
		});
		assert.ok(res !== null);
		assert.equal(res.ok, true);
		assert.equal(res.format, MANDIBLE_MASK_FORMAT);
		assert.equal(res.truncatedOrTooSmall, false);
		assert.equal(res.componentCount, 2);
		assert.ok(res.voxelCount >= 900 && res.voxelCount <= 1400, `Unexpected mandible voxelCount: ${res.voxelCount}`);
		assert.ok(res.selectedCentroidZ > 3 && res.selectedCentroidZ < 10, `Expected lower jaw Z, got ${res.selectedCentroidZ}`);
		assert.equal(res.mask[idx3D(15, 13, 6, dim.width, dim.height)], 1, "Single interior pinhole should be closed");
		assert.equal(res.mask[idx3D(15, 13, 17, dim.width, dim.height)], 0, "Upper maxilla must be excluded");
		assert.equal(res.mask[idx3D(3, 3, 1, dim.width, dim.height)], 0, "Small stray speck must be excluded");
		assert.equal(res.packedBits.length, Math.ceil(total / 8));
		assert.deepEqual(unpackBinaryMaskBits(res.packedBits, total), res.mask);

		// Empty volume returns truncatedOrTooSmall honestly
		const emptyData = new Int16Array(total);
		emptyData.fill(-900);
		const emptyRes = separateMandibleDraftMask(emptyData, dim, { bone: 400 });
		assert.ok(emptyRes !== null);
		assert.equal(emptyRes.truncatedOrTooSmall, true);
		assert.equal(emptyRes.voxelCount, 0);
		assert.ok(emptyRes.warningsRu.length > 0);

		// Memory cap guard returns null early
		assert.equal(separateMandibleDraftMask(data, dim, { bone: 400 }, { maxVoxels: 512 }), null);
	});
});

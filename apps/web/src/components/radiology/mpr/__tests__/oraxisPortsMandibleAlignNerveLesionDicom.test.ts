/**
 * SPDX-License-Identifier: MIT | Copyright (c) 2026 Vladislav Fisenko, Yuri Ponyk
 * Source: Oraxis CT 0.4.9 (installed copy, SHA-256 license af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5)
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CbctVoxelVolume, Point3D } from "../../cbctMprMath";
import {
	convertDecodedJpegSamplesToUint16,
	decodeJpegLosslessSliceDetailed,
} from "../../dicomLoader/realDicomJpegDecoder";
import {
	evaluateCbctFov,
	evaluateCbctVoxelSpacing,
	formatSmallFovSummaryBanner,
} from "../cbctFovAwareness";
import { segmentLesionVolume3D } from "../cbctLesionVolume3D";
import {
	MANDIBLE_MASK_FORMAT,
	decodeBinaryMaskFromBase64,
	unpackBinaryMaskBits,
} from "../cbctMandibleMaskCodec";
import {
	closeCondyleHeads3D,
	fillNarrowCavities3D,
	segmentMandible3D,
} from "../mandible/cbctMandibleSegmentation";
import { runMandibleDraftIsolation } from "../cbctTools3DActions";
import {
	alignCbctHeadMidline,
	alignCbctHeadMidline3D,
	computeFrankfurtPlaneFrame,
} from "../cbctHeadMidlineAlign";
import {
	smoothCatmullRom3D,
	traceMandibularCanalViterbi8Ray,
} from "../cbctNerveAutoPath";

function buildJpegLosslessFrame(params: {
	readonly precision: number;
	readonly width: number;
	readonly height: number;
	readonly numComp?: number;
	readonly sofMarker?: number;
	readonly headerRestartMarker?: number;
	readonly ecsRestartMarker?: number;
	readonly trailingPaddingBytes?: number;
}): ArrayBuffer {
	const numComp = params.numComp ?? 1;
	const sofMarker = params.sofMarker ?? 0xc3;
	const sofLength = 8 + 3 * numComp;
	const bytes: number[] = [0xff, 0xd8];
	if (params.headerRestartMarker !== undefined) {
		bytes.push(0xff, params.headerRestartMarker);
	}
	bytes.push(
		0xff, sofMarker,
		(sofLength >> 8) & 0xff, sofLength & 0xff,
		params.precision & 0xff,
		(params.height >> 8) & 0xff, params.height & 0xff,
		(params.width >> 8) & 0xff, params.width & 0xff,
		numComp & 0xff,
	);
	for (let c = 1; c <= numComp; c++) {
		bytes.push(c, 0x11, 0x00);
	}
	bytes.push(
		0xff, 0xc4, 0x00, 0x14, 0x00,
		0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
		0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
		0x00,
	);
	const sosLength = 6 + 2 * numComp;
	bytes.push(0xff, 0xda, (sosLength >> 8) & 0xff, sosLength & 0xff, numComp & 0xff);
	for (let c = 1; c <= numComp; c++) {
		bytes.push(c, 0x00);
	}
	bytes.push(0x01, 0x00, 0x00);
	const ecsBytes = Math.ceil((params.width * params.height * numComp) / 8);
	for (let i = 0; i < ecsBytes; i++) {
		bytes.push(0x00);
		if (i === 0 && params.ecsRestartMarker !== undefined) {
			bytes.push(0xff, params.ecsRestartMarker);
		}
	}
	bytes.push(0xff, 0xd9);
	const out = new Uint8Array(bytes.length + (params.trailingPaddingBytes ?? 0));
	out.set(bytes);
	return out.buffer;
}

function fillBox(
	arr: Int16Array | Uint8Array,
	width: number,
	height: number,
	x0: number, x1: number,
	y0: number, y1: number,
	z0: number, z1: number,
	value: number,
): number {
	let n = 0;
	for (let z = z0; z <= z1; z++) {
		for (let y = y0; y <= y1; y++) {
			for (let x = x0; x <= x1; x++) {
				arr[z * width * height + y * width + x] = value;
				n++;
			}
		}
	}
	return n;
}

function makeVolume3D(
	width: number,
	height: number,
	depth: number,
	spacingMm: { x: number; y: number; z: number },
	fillHu: number,
	originMm = { x: 0, y: 0, z: 0 },
): { readonly volume: CbctVoxelVolume; readonly data: Int16Array } {
	const data = new Int16Array(width * height * depth).fill(fillHu);
	return {
		volume: {
			id: "oraxis-port-test",
			dimensions: { width, height, depth },
			spacingMm,
			originMm,
			physicalSizeMm: {
				x: width * spacingMm.x,
				y: height * spacingMm.y,
				z: depth * spacingMm.z,
			},
			data,
			minHU: fillHu,
			maxHU: fillHu,
			isCalibrated: true,
			isDisposed: false,
		},
		data,
	};
}

describe("1. realDicomJpegDecoder — subarray byteOffset, 8-bit, RST0..RST7, SOF3/nc", () => {
	it("handles non-zero byteOffset (even & odd), 8-bit width, valid SOF3, and rejects RST0/SOF0/nc=3", () => {
		const evenSlab = new Uint8Array([0xaa, 0xbb, 0x34, 0x12, 0x78, 0x56, 0xcc]);
		const evenPixels = convertDecodedJpegSamplesToUint16(evenSlab.subarray(2, 6), 2);
		assert.deepEqual(Array.from(evenPixels), [0x1234, 0x5678]);

		const oddSlab = new Uint8Array([0xee, 0x01, 0x02, 0xff, 0x00, 0xdd]);
		const oddPixels = convertDecodedJpegSamplesToUint16(oddSlab.subarray(1, 5), 2);
		assert.deepEqual(Array.from(oddPixels), [0x0201, 0x00ff]);

		const eightBit = convertDecodedJpegSamplesToUint16(new Uint8Array([9, 12, 200, 255]).subarray(1, 4), 1);
		assert.deepEqual(Array.from(eightBit), [12, 200, 255]);

		const okFrame = buildJpegLosslessFrame({ precision: 12, width: 2, height: 2, trailingPaddingBytes: 12000 });
		const okRes = decodeJpegLosslessSliceDetailed(okFrame, 0, { bitsAllocated: 16 });
		assert.equal(okRes.ok, true);
		if (okRes.ok) assert.deepEqual(Array.from(okRes.pixels), [2048, 2048, 2048, 2048]);

		const ok8 = buildJpegLosslessFrame({ precision: 8, width: 2, height: 2 });
		const ok8Res = decodeJpegLosslessSliceDetailed(ok8, 0, { bitsAllocated: 8 });
		assert.equal(ok8Res.ok, true);
		if (ok8Res.ok) assert.deepEqual(Array.from(ok8Res.pixels), [128, 128, 128, 128]);

		const rstHeader = buildJpegLosslessFrame({ precision: 8, width: 2, height: 2, headerRestartMarker: 0xd0 });
		const rstHeaderRes = decodeJpegLosslessSliceDetailed(rstHeader);
		assert.equal(rstHeaderRes.ok, false);
		if (!rstHeaderRes.ok) assert.ok(rstHeaderRes.errorRu.includes("перезапуска"));

		const rstEcs = buildJpegLosslessFrame({ precision: 8, width: 4, height: 4, ecsRestartMarker: 0xd7 });
		const rstEcsRes = decodeJpegLosslessSliceDetailed(rstEcs);
		assert.equal(rstEcsRes.ok, false);
		if (!rstEcsRes.ok) assert.ok(rstEcsRes.errorRu.includes("перезапуска"));

		const lossy = buildJpegLosslessFrame({ precision: 8, width: 2, height: 2, sofMarker: 0xc0 });
		const lossyRes = decodeJpegLosslessSliceDetailed(lossy);
		assert.equal(lossyRes.ok, false);
		if (!lossyRes.ok) assert.ok(lossyRes.errorRu.includes("с потерями"));

		const color = buildJpegLosslessFrame({ precision: 8, width: 2, height: 2, numComp: 3 });
		const colorRes = decodeJpegLosslessSliceDetailed(color);
		assert.equal(colorRes.ok, false);
		if (!colorRes.ok) assert.ok(colorRes.errorRu.includes("Цветной"));
	});
});

describe("2. cbctFovAwareness — anisotropy, MR modality, and 2D OPG aspect ratio", () => {
	it("flags 0.2×0.2×0.6 anisotropy while keeping 0.2×0.2×0.4 clean, warns on MR and w/h=2.0 vs 1.2", () => {
		const aniso = evaluateCbctVoxelSpacing({ x: 0.2, y: 0.2, z: 0.6 });
		assert.equal(aniso.isAnisotropic, true);
		assert.ok(aniso.anisotropyWarningRu?.includes("ступенчатыми"));

		const isoClean = evaluateCbctVoxelSpacing({ x: 0.2, y: 0.2, z: 0.4 });
		assert.equal(isoClean.isAnisotropic, false);
		assert.equal(isoClean.anisotropyWarningRu, null);

		const mr = evaluateCbctFov({
			physicalSizeMm: { x: 150, y: 150, z: 120 },
			spacingMm: { x: 0.25, y: 0.25, z: 0.25 },
			modality: "MR",
		});
		assert.equal(mr.isUnsupportedModality, true);
		assert.ok(mr.modalityWarningRu?.includes("МРТ"));
		assert.ok(formatSmallFovSummaryBanner(mr)?.includes("МРТ"));

		const wide = evaluateCbctFov({
			dimensions: { width: 2000, height: 1000, depth: 1 },
			physicalSizeMm: { x: 200, y: 100, z: 120 },
		});
		assert.equal(wide.isWide2dImage, true);
		assert.ok(wide.aspectWarningRu?.includes("ортопантомограмма"));

		const lateral = evaluateCbctFov({
			dimensions: { width: 1200, height: 1000, depth: 1 },
			physicalSizeMm: { x: 120, y: 100, z: 120 },
		});
		assert.equal(lateral.isWide2dImage, false);
		assert.equal(lateral.aspectWarningRu, null);
	});
});

describe("3. cbctLesionVolume3D — 3×3×3 seed mean, >3% leak threshold, 45° PCA", () => {
	it("ignores noisy single bright seed voxel, detects >3% vs <=3% leak, and recovers 12×6×4 ellipsoid", () => {
		const size = 60;
		const spacing = 0.3;
		const { volume: vol, data: volData } = makeVolume3D(size, size, size, { x: spacing, y: spacing, z: spacing }, 700);
		const c = 30;
		const invSqrt2 = Math.SQRT1_2;
		for (let z = 0; z < size; z++) {
			const dz = (z - c) * spacing;
			for (let y = 0; y < size; y++) {
				const dy = (y - c) * spacing;
				for (let x = 0; x < size; x++) {
					const dx = (x - c) * spacing;
					const u = (dx + dy) * invSqrt2;
					const v = (-dx + dy) * invSqrt2;
					if ((u * u) / 36 + (v * v) / 9 + (dz * dz) / 4 <= 1.0) {
						volData[z * size * size + y * size + x] = 20;
					}
				}
			}
		}
		volData[c * size * size + c * size + c] = 950; // single noisy spike

		const ellipRes = segmentLesionVolume3D(vol, { x: c, y: c, z: c });
		assert.equal(ellipRes.ok, true);
		if (!ellipRes.ok) return;
		assert.ok(ellipRes.seedMeanHU !== undefined && ellipRes.seedMeanHU < 100);
		assert.equal(ellipRes.isUnenclosedLesion, false);
		assert.ok(ellipRes.orientedSizesMm);
		if (!ellipRes.orientedSizesMm) return;
		const [d0, d1, d2] = ellipRes.orientedSizesMm;
		assert.ok(Math.abs(d0 - 12) <= 1.0 && Math.abs(d1 - 6) <= 1.0 && Math.abs(d2 - 4) <= 1.0);

		// Verify degenerate spherical lesion (equal eigenvalues) stays orthonormal with >= 0 sizes
		const { volume: sphere, data: sphereData } = makeVolume3D(30, 30, 30, { x: 0.4, y: 0.4, z: 0.4 }, 700);
		for (let z = 0; z < 30; z++) {
			for (let y = 0; y < 30; y++) {
				for (let x = 0; x < 30; x++) {
					if ((x - 15) ** 2 + (y - 15) ** 2 + (z - 15) ** 2 <= 25) {
						sphereData[z * 900 + y * 30 + x] = 20;
					}
				}
			}
		}
		const sphRes = segmentLesionVolume3D(sphere, { x: 15, y: 15, z: 15 });
		assert.equal(sphRes.ok, true);
		if (!sphRes.ok) return;
		assert.ok(sphRes.orientedSizesMm && sphRes.orientedSizesMm.every((v) => Number.isFinite(v) && v >= 0));
		assert.ok(sphRes.principalAxes);
		if (!sphRes.principalAxes) return;
		const [s0, s1, s2] = sphRes.principalAxes;
		assert.ok(Math.abs(Math.hypot(s0[0], s0[1], s0[2]) - 1) < 1e-6);
		assert.ok(Math.abs(Math.hypot(s1[0], s1[1], s1[2]) - 1) < 1e-6);
		assert.ok(Math.abs(Math.hypot(s2[0], s2[1], s2[2]) - 1) < 1e-6);
		assert.ok(Math.abs(s0[0] * s1[0] + s0[1] * s1[1] + s0[2] * s1[2]) < 1e-6);

		// Verify 0xFF 0x00 byte-stuffing inside ECS never triggers a false restart-marker error
		const stuffedFrame = new Uint8Array([
			0xff, 0xd8,
			0xff, 0xc3, 0x00, 0x0b, 0x08, 0x00, 0x02, 0x00, 0x02, 0x01, 0x01, 0x11, 0x00,
			0xff, 0xc4, 0x00, 0x14, 0x00,
			0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
			0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
			0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x01, 0x00, 0x00,
			0x00, 0xff, 0x00, 0xd0, // stuffed FF 00 followed by literal 0xD0 data byte — MUST NOT be treated as RST0!
			0xff, 0xd9,
		]);
		const stuffedRes = decodeJpegLosslessSliceDetailed(stuffedFrame.buffer);
		assert.equal(stuffedRes.ok, true);

		// Leak test: >3% on ±15 mm window faces vs enclosed <=3%
		const { volume: leakVol, data: leakData } = makeVolume3D(60, 60, 60, { x: 0.6, y: 0.6, z: 0.6 }, 700);
		fillBox(leakData, 60, 60, 26, 59, 26, 33, 26, 33, 20);
		const leakRes = segmentLesionVolume3D(leakVol, { x: 30, y: 30, z: 30 });
		assert.equal(leakRes.ok, true);
		if (!leakRes.ok) return;
		assert.equal(leakRes.isUnenclosedLesion, true);
		assert.ok((leakRes.boundaryLeakRatio ?? 0) > 0.03);
		assert.ok(leakRes.warningRu?.includes("не замкнут"));

		// Small enclosed cavity with tiny 1-voxel stem touching face stays <= 3%
		const { volume: mildVol, data: mildData } = makeVolume3D(60, 60, 60, { x: 0.6, y: 0.6, z: 0.6 }, 700);
		fillBox(mildData, 60, 60, 24, 36, 24, 36, 24, 36, 20); // 13^3 = 2197 voxels
		fillBox(mildData, 60, 60, 37, 56, 30, 30, 30, 30, 20); // 1 voxel on x=55 face => < 0.1%
		const mildRes = segmentLesionVolume3D(mildVol, { x: 30, y: 30, z: 30 });
		assert.equal(mildRes.ok, true);
		if (!mildRes.ok) return;
		assert.equal(mildRes.isUnenclosedLesion, false);
		assert.ok((mildRes.boundaryLeakRatio ?? 1) <= 0.03);
	});
});

describe("4. cbctMandibleSegmentation — skull/maxilla/mandible separation, _fillNarrow, _heads, codec, abort", () => {
	it("separates mandible from maxilla+skull across occlusal gap, fills narrow cavities, closes condyles, and packs oraxis-ct-mandible-1", () => {
		const w = 36;
		const h = 32;
		const d = 30;
		const { volume: vol, data: volData } = makeVolume3D(w, h, d, { x: 1, y: 1, z: 1 }, -800);

		// Lower mandible body: z in [4..11]
		fillBox(volData, w, h, 8, 27, 7, 24, 4, 11, 900);
		// Narrow internal cavity (2×2×2) inside mandible — must be filled by _fillNarrow(r=10)
		fillBox(volData, w, h, 17, 18, 15, 16, 7, 8, -200);
		// Posterior condylar heads rising laterally past the occlusal plane (z=12..21, x=8..11 and 24..27, y=20..23)
		fillBox(volData, w, h, 8, 11, 20, 23, 12, 21, 880);
		fillBox(volData, w, h, 24, 27, 20, 23, 12, 21, 880);
		// Occlusal gap: z in [12..15] anterior/mid arch (empty -800 HU)
		// Upper maxilla/skull: z in [16..24], separated from posterior condyles
		fillBox(volData, w, h, 8, 27, 6, 17, 16, 24, 950);

		const res = segmentMandible3D(
			{ data: volData, dimensions: vol.dimensions, spacingMm: vol.spacingMm, originMm: vol.originMm },
			{ thresholds: { bone: 400, teeth: 1600, metal: 3000 } },
		);
		assert.equal(res.ok, true);
		if (!res.ok) return;
		assert.equal(res.format, MANDIBLE_MASK_FORMAT);
		assert.ok(res.voxelCount > 1000);
		assert.ok(res.narrowFilledVoxels >= 8, `Expected narrow cavity filled >= 8, got ${res.narrowFilledVoxels}`);
		assert.ok(res.condyleHeadsClosed >= 2, `Expected both condyle heads closed >= 2, got ${res.condyleHeadsClosed}`);
		// Narrow cavity center must be filled
		assert.equal(res.mask[7 * w * h + 15 * w + 17], 1);
		// Maxilla anterior voxel must stay excluded
		assert.equal(res.mask[20 * w * h + 10 * w + 17], 0);
		// Round-trip through SSOT codec
		assert.deepEqual(unpackBinaryMaskBits(res.packedBits, res.mask.length), res.mask);
		assert.deepEqual(decodeBinaryMaskFromBase64(res.encodedPayload), res.mask);

		// Production caller wiring via cbctTools3DActions.runMandibleDraftIsolation(..., { mode: "occlusal_3d" })
		const wired = runMandibleDraftIsolation(vol, { mode: "occlusal_3d", boneThresholdHu: 400, metalThresholdHu: 3000 });
		assert.equal(wired.ok, true);
		if (wired.ok) {
			assert.equal(wired.format, MANDIBLE_MASK_FORMAT);
			assert.ok(wired.voxelCount > 1000);
		}

		// Direct _fillNarrow check: small hole (r=1) filled vs wide hole (r=3 with limit r=2) kept open
		const testDim = { width: 16, height: 16, depth: 16 };
		const shell = new Uint8Array(16 * 16 * 16).fill(1);
		fillBox(shell, 16, 16, 4, 11, 4, 11, 4, 11, 0); // wide cavity (EDT max = 4)
		const keptOpen = fillNarrowCavities3D(shell, testDim, 2);
		assert.ok(keptOpen !== null);
		if (keptOpen === null) return;
		assert.equal(keptOpen.filledVoxels, 0);
		const filledWide = fillNarrowCavities3D(shell, testDim, 10);
		assert.ok(filledWide !== null);
		if (filledWide === null) return;
		assert.equal(filledWide.filledVoxels, 8 * 8 * 8);

		// Direct _heads check: component > 25 voxels gets closed
		const headDim = { width: 20, height: 20, depth: 20 };
		const headMask = new Uint8Array(20 * 20 * 20);
		fillBox(headMask, 20, 20, 5, 9, 5, 9, 12, 16, 1); // 125 voxels > 25
		headMask[14 * 400 + 7 * 20 + 7] = 0; // pore inside condyle head
		const headClosed = closeCondyleHeads3D(headMask, headDim, 10);
		assert.ok(headClosed !== null);
		if (headClosed === null) return;
		assert.equal(headClosed.headsClosed, 1);
		assert.equal(headClosed.mask[14 * 400 + 7 * 20 + 7], 1);
	});

	it("honestly refuses fused clenched jaws, < 200 bone voxels, and AbortSignal", () => {
		const w = 24;
		const h = 24;
		const d = 24;
		const fused = new Int16Array(w * h * d).fill(-800);
		fillBox(fused, w, h, 4, 19, 4, 19, 3, 20, 950); // solid fused block with zero occlusal gap
		const fusedRes = segmentMandible3D(
			{ data: fused, dimensions: { width: w, height: h, depth: d }, spacingMm: { x: 1, y: 1, z: 1 } },
			{ thresholds: { bone: 400 } },
		);
		assert.equal(fusedRes.ok, false);
		if (!fusedRes.ok) {
			assert.equal(fusedRes.code, "JAWS_FUSED");
			assert.ok(fusedRes.reasonRu.includes("не отделилась"));
		}

		const tiny = new Int16Array(w * h * d).fill(-800);
		fillBox(tiny, w, h, 10, 12, 10, 12, 10, 12, 950); // 27 voxels < 200
		const tinyRes = segmentMandible3D(
			{ data: tiny, dimensions: { width: w, height: h, depth: d }, spacingMm: { x: 1, y: 1, z: 1 } },
			{ thresholds: { bone: 400 } },
		);
		assert.equal(tinyRes.ok, false);
		if (!tinyRes.ok) {
			assert.equal(tinyRes.code, "MANDIBLE_TOO_SMALL");
			assert.ok(tinyRes.reasonRu.includes("обрезана"));
		}

		const ac = new AbortController();
		ac.abort();
		const abortedRes = segmentMandible3D(
			{ data: fused, dimensions: { width: w, height: h, depth: d }, spacingMm: { x: 1, y: 1, z: 1 } },
			{ thresholds: { bone: 400 }, signal: ac.signal },
		);
		assert.equal(abortedRes.ok, false);
		if (!abortedRes.ok) assert.equal(abortedRes.code, "ABORTED");
	});
});

describe("5. cbctHeadMidlineAlign — 3D binary dilation (step=2mm, size>=500, ±3°) + Frankfurt plane", () => {
	it("recovers 10° yaw rotation via 3D binary dilation deterministically and computes FH plane & turnDeg", () => {
		const w = 60;
		const h = 60;
		const d = 32;
		const spacing = { x: 1.5, y: 1.5, z: 1.5 };
		const origin = { x: -((w - 1) * spacing.x) / 2, y: -((h - 1) * spacing.y) / 2, z: -((d - 1) * spacing.z) / 2 };
		const { volume: vol, data: volData } = makeVolume3D(w, h, d, spacing, -1000, origin);
		const yawRad = (10 * Math.PI) / 180;
		const cosY = Math.cos(yawRad);
		const sinY = Math.sin(yawRad);
		for (let z = 0; z < d; z++) {
			const wz = origin.z + z * spacing.z;
			for (let y = 0; y < h; y++) {
				const wy = origin.y + y * spacing.y;
				for (let x = 0; x < w; x++) {
					const wx = origin.x + x * spacing.x;
					const u = wx * cosY + wy * sinY;
					const v = -wx * sinY + wy * cosY;
					const vArch = -20 + (u * u) / 16;
					if (Math.abs(u) <= 28 && v >= -24 && v <= 26 && Math.abs(v - vArch) <= 5.5 && Math.abs(wz) <= 16) {
						volData[z * w * h + y * w + x] = 950;
					}
				}
			}
		}

		const landmarks = {
			PoL: { x: 45, y: -15, z: 0 },
			PoR: { x: -45, y: -15, z: 0 },
			OrL: { x: 30, y: 55, z: 12 }, // ~9.7° upward pitch => turnDeg > 0
			OrR: { x: -30, y: 55, z: 12 },
		};

		const r1 = alignCbctHeadMidline3D({ volume: vol, frankfurtLandmarks: landmarks });
		const r2 = alignCbctHeadMidline3D({ volume: vol, frankfurtLandmarks: landmarks });
		assert.equal(r1.ok, true);
		assert.equal(r2.ok, true);
		if (!r1.ok || !r2.ok) return;
		// Determinism check (zero Math.random())
		assert.equal(r1.yawDeg, r2.yawDeg);
		assert.equal(r1.rollDeg, r2.rollDeg);
		assert.equal(r1.symmetryScore, r2.symmetryScore);
		assert.ok(r1.boneVoxelsCount >= 500);
		assert.ok(Math.abs(r1.yawDeg - 10) <= 2.5, `Expected yaw ~10°, got ${r1.yawDeg}°`);
		assert.ok(r1.frankfurtFrame !== undefined);
		assert.ok(r1.turnDeg > 5 && r1.turnDeg < 15, `Expected FH turnDeg ~9.7°, got ${r1.turnDeg}`);

		// Wrapper mode="binary3d" preserves backward compatibility
		const wrapped = alignCbctHeadMidline({ volume: vol, mode: "binary3d", frankfurtLandmarks: landmarks });
		assert.equal(wrapped.ok, true);
		if (wrapped.ok) {
			assert.equal(wrapped.method, "binary3d");
			assert.equal(wrapped.yawDeg, r1.yawDeg);
		}

		// Degenerate FH projection <= 10 mm must fail honestly
		const shortFh = computeFrankfurtPlaneFrame({
			PoL: { x: 40, y: 0, z: 0 },
			PoR: { x: -40, y: 0, z: 0 },
			OrL: { x: 20, y: 5, z: 2 },
			OrR: { x: -20, y: 5, z: 2 },
		});
		assert.equal(shortFh.ok, false);

		// Insufficient bone (< 500 voxels) must fail honestly
		const { volume: sparse, data: sparseData } = makeVolume3D(40, 40, 20, { x: 2, y: 2, z: 2 }, -1000);
		fillBox(sparseData, 40, 40, 18, 21, 18, 21, 8, 11, 950); // 64 voxels < 500
		const sparseRes = alignCbctHeadMidline3D({ volume: sparse });
		assert.equal(sparseRes.ok, false);
		if (!sparseRes.ok) {
			assert.equal(sparseRes.code, "INSUFFICIENT_BONE_FOR_MIDLINE");
			assert.ok(sparseRes.reasonRu.includes("Мало кости"));
		}
	});
});

describe("6. cbctNerveAutoPath — traceMandibularCanalViterbi8Ray (8-ray, dilation=4, minLen=20, sigma=2/3)", () => {
	it("traces curved dark canal with cortical ring (< 1.5 mm error) bypassing superior dark decoy band", () => {
		const w = 48;
		const h = 28;
		const d = 30;
		const { volume: vol, data: volData } = makeVolume3D(w, h, d, { x: 1, y: 1, z: 1 }, 700);
		const trueCanalZ = (x: number): number => {
			const t = Math.max(0, Math.min(1, (x - 6) / 36));
			return 12 - Math.sin(t * Math.PI) * 5.0;
		};
		for (let z = 0; z < d; z++) {
			for (let y = 0; y < h; y++) {
				for (let x = 0; x < w; x++) {
					if (y <= 1 || y >= h - 2 || z <= 1 || z >= d - 2) {
						volData[z * w * h + y * w + x] = 1100;
					}
					const cz = trueCanalZ(x);
					const dist = Math.hypot(y - 14, z - cz);
					if (x >= 4 && x <= 44) {
						if (dist <= 1.6) volData[z * w * h + y * w + x] = -100;
						else if (dist <= 2.6) volData[z * w * h + y * w + x] = 1050;
					}
				}
			}
		}
		// Superior dark decoy stripe right below dense roots (+1650 HU)
		for (let z = 0; z < d; z++) {
			for (let y = 0; y < h; y++) {
				for (let x = 10; x <= 38; x++) {
					if (Math.hypot(y - 14, z - 15.5) <= 1.9) volData[z * w * h + y * w + x] = 1650;
					if (Math.hypot(y - 14, z - 12.2) <= 1.8) volData[z * w * h + y * w + x] = -180;
				}
			}
		}

		const res = traceMandibularCanalViterbi8Ray({
			volume: { ...vol, minHU: -180, maxHU: 1650 },
			startMm: { x: 6, y: 14, z: 12 },
			endMm: { x: 42, y: 14, z: 12 },
			paddingMm: 9,
			maxControlPoints: 11,
		});
		assert.equal(res.ok, true);
		if (!res.ok) return;
		assert.equal(res.method, "corridor_dp_8ray");
		assert.equal(res.lowConfidence, false);
		assert.ok((res.suppressedRootHits ?? 0) > 0);
		const dense = smoothCatmullRom3D(res.pointsMm, 3);
		let maxErr = 0;
		for (const pt of dense) {
			maxErr = Math.max(maxErr, Math.hypot(pt.y - 14, pt.z - trueCanalZ(pt.x)));
		}
		assert.ok(maxErr < 1.5, `Expected max deviation < 1.5 mm, got ${maxErr.toFixed(2)} mm`);

		// Short canal (< 20 mm) flags lowConfidence honestly
		const shortRes = traceMandibularCanalViterbi8Ray({
			volume: { ...vol, minHU: -180, maxHU: 1650 },
			startMm: { x: 6, y: 14, z: 12 },
			endMm: { x: 18, y: 14, z: 12 },
			paddingMm: 6,
		});
		assert.equal(shortRes.ok, true);
		if (shortRes.ok) {
			assert.equal(shortRes.lowConfidence, true);
			assert.ok(shortRes.warningRu?.includes("20"));
		}

		// Empty solid bone -> median(score) <= 0 -> honest chord + lowConfidence
		const { volume: solid } = makeVolume3D(40, 24, 24, { x: 1, y: 1, z: 1 }, 700);
		const noCanal: Point3D[] = [];
		const emptyRes = traceMandibularCanalViterbi8Ray({
			volume: solid,
			startMm: { x: 6, y: 12, z: 12 },
			endMm: { x: 34, y: 12, z: 12 },
			paddingMm: 6,
		});
		assert.equal(emptyRes.ok, true);
		if (emptyRes.ok) {
			assert.equal(emptyRes.lowConfidence, true);
			assert.equal(emptyRes.pointsMm.length, 2);
			noCanal.push(...emptyRes.pointsMm);
		}
		assert.equal(noCanal.length, 2);

		// Shifted uncalibrated HU (+1024) scan must also trace accurately
		const { volume: shifted, data: shiftedData } = makeVolume3D(w, h, d, { x: 1, y: 1, z: 1 }, 700 + 1024);
		for (let i = 0; i < shiftedData.length; i++) {
			shiftedData[i] = (volData[i] ?? 700) + 1024;
		}
		for (let z = 0; z < 2; z++) {
			for (let y = 0; y < h; y++) {
				for (let x = 0; x < w; x++) shiftedData[z * w * h + y * w + x] = 0;
			}
		}
		const shiftedRes = traceMandibularCanalViterbi8Ray({
			volume: { ...shifted, minHU: 0, maxHU: 1650 + 1024, isCalibrated: false },
			startMm: { x: 6, y: 14, z: 12 },
			endMm: { x: 42, y: 14, z: 12 },
			paddingMm: 9,
			maxControlPoints: 11,
			calibration: {
				airPeakHu: -1000,
				softTissuePeakHu: 40,
				cancellousBoneThresholdHu: 320,
				corticalBoneThresholdHu: 650,
				enamelThresholdHu: 1650,
				metalArtifactThresholdHu: 2800,
				isShiftedRawScale: true,
				shiftOffsetHu: -1024,
				confidence: 1,
			},
		});
		assert.equal(shiftedRes.ok, true);
		if (shiftedRes.ok) {
			assert.equal(shiftedRes.lowConfidence, false);
			const mid = shiftedRes.pointsMm.filter((p) => p.x >= 20 && p.x <= 28);
			assert.ok(mid.length >= 2);
			for (const pt of mid) {
				assert.ok(Math.abs(pt.z - trueCanalZ(pt.x)) < 1.5, `Shifted HU trace drifted at x=${pt.x}: z=${pt.z}`);
			}
		}
	});
});

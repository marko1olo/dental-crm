import "../../../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	archToothLandmarkSchema,
	buildPanoArchSampleField,
	computeSafeIsotropicResamplePlan,
	computeUniversalXyArchCropWindow,
	computeUniversalZCropWindow,
	enforceContinuousNormalSign,
	filterConsistentDicomSeries,
	isCompressedDicomTransferSyntax,
	isValidFdiToothNumber,
	measureUniversalAnchorsFromSamples,
	panoramicReformationParamsSchema,
	valueToU,
} from "@dental/shared/radiology";
import { organizeAndFilterDicomSlices } from "../dicomLoader/realDicomSliceOrganizer";
import type { DicomSliceEntry } from "../dicomSliceHeaderParser";
import { resolveContinuousColumnNormal } from "../cbctPanoramicGeometry";
import { autoDetectDentalArch } from "../cbctAutoArchEngine";
import { CLINICAL_RADIOLOGY_PRESETS } from "../cbctLutMath";
import { createEmptyCbctVolume, worldMmToVoxel } from "../cbctMprMath";
import {
	float16BitsToFloat32,
	packDCenterMapToR16f,
	packDCenterMapToR8,
	packDCenterMapToRg16f,
} from "../mpr/webgl/cbctR16fSupport";
import { CbctContrastPopover } from "../mpr/CbctContrastPopover";
import { CbctVolume3DViewport } from "../mpr/CbctVolume3DViewport";
import { DEFAULT_MANDIBULAR_ARCH_ANCHORS } from "../cbctArchSplineMath";

function makeBimodalSampleSet(seedCount = 4000): number[] {
	const samples: number[] = [];
	// Air mode ~ -1000
	for (let i = 0; i < seedCount * 0.35; i++) {
		samples.push(-1000 + Math.sin(i * 1.7) * 18);
	}
	// Soft tissue mode ~ 40
	for (let i = 0; i < seedCount * 0.42; i++) {
		samples.push(40 + Math.sin(i * 2.3) * 45);
	}
	// Trabecular bone ~ 350..650
	for (let i = 0; i < seedCount * 0.1; i++) {
		samples.push(350 + ((i * 29) % 300));
	}
	// Dentin ~ 900..1300
	for (let i = 0; i < seedCount * 0.08; i++) {
		samples.push(900 + ((i * 37) % 400));
	}
	// Enamel ~ 1700..2100
	for (let i = 0; i < seedCount * 0.04; i++) {
		samples.push(1700 + ((i * 19) % 400));
	}
	// Metal crown spikes ~ 3200..4200
	for (let i = 0; i < seedCount * 0.01; i++) {
		samples.push(3200 + ((i * 43) % 1000));
	}
	return samples;
}

function makeSliceEntry(opts: {
	fileName: string;
	rows: number;
	cols: number;
	bitsAllocated: number;
	transferSyntaxUid?: string;
	zMm: number;
	instanceNumber: number;
	pixelDataByteOffset?: number;
	bufferBytes?: number;
}): DicomSliceEntry {
	const bytesPerPx = opts.bitsAllocated >= 16 ? 2 : 1;
	const required = opts.rows * opts.cols * bytesPerPx;
	const pixelOffset = opts.pixelDataByteOffset ?? 128;
	const totalBytes = opts.bufferBytes ?? pixelOffset + required;
	return {
		fileName: opts.fileName,
		buffer: new ArrayBuffer(totalBytes),
		header: {
			rows: opts.rows,
			cols: opts.cols,
			bitsAllocated: opts.bitsAllocated,
			bitsStored: opts.bitsAllocated === 16 ? 12 : 8,
			highBit: opts.bitsAllocated === 16 ? 11 : 7,
			pixelRepresentation: 0,
			rescaleSlope: 1,
			rescaleIntercept: -1000,
			pixelSpacing: [0.3, 0.3],
			sliceThickness: 0.3,
			sliceLocationZ: opts.zMm,
			imagePositionPatient: [0, 0, opts.zMm],
			imageOrientationPatient: [1, 0, 0, 0, 1, 0],
			instanceNumber: opts.instanceNumber,
			transferSyntaxUid: opts.transferSyntaxUid ?? "1.2.840.10008.1.2.1",
			pixelDataByteOffset: pixelOffset,
			pixelDataByteLength: Math.max(0, totalBytes - pixelOffset),
			isBigEndian: false,
			samplesPerPixel: 1,
			photometricInterpretation: "MONOCHROME2",
			modality: "CT",
			sopClassUid: "1.2.840.10008.5.1.4.1.1.2",
			imageType: "ORIGINAL\\PRIMARY\\AXIAL",
			seriesDescription: "CBCT",
			studyDescription: "CBCT",
			patientName: "Test",
			patientId: "1",
			studyDate: "20261229",
			manufacturer: "Generic",
			kvp: 90,
			tubeCurrentMa: 8,
			numberOfFrames: 1,
		} as DicomSliceEntry["header"],
	};
}

function makeDualArchVolume() {
	const width = 180;
	const height = 180;
	const depth = 60;
	const spacingMm = 0.5;
	const volume = createEmptyCbctVolume(width, height, depth, spacingMm, -1000);
	volume.originMm.x = -45;
	volume.originMm.y = -75;
	volume.originMm.z = -15;
	const data = volume.data;
	if (!data) throw new Error("expected volume data");
	const sliceVox = width * height;
	for (const anchor of DEFAULT_MANDIBULAR_ARCH_ANCHORS) {
		const vox = worldMmToVoxel({ x: anchor.positionMm.x, y: anchor.positionMm.y, z: -6 }, volume);
		for (let dz = -2; dz <= 2; dz++) {
			for (let dy = -2; dy <= 2; dy++) {
				for (let dx = -2; dx <= 2; dx++) {
					const x = vox.x + dx;
					const y = vox.y + dy;
					const z = vox.z + dz;
					if (x >= 0 && x < width && y >= 0 && y < height && z >= 0 && z < depth) {
						data[z * sliceVox + y * width + x] = 2200;
					}
				}
			}
		}
	}
	return volume;
}

describe("Universal OPG V11.2-Ready Foundation & CBCT Presets UI", () => {
	it("1. valueToU + measureUniversalAnchorsFromSamples are affine-invariant (v' = 3.7*v + 5000 and 0.25*v - 700)", () => {
		const baseSamples = makeBimodalSampleSet(5000);
		const aBase = measureUniversalAnchorsFromSamples(baseSamples);

		const transforms = [
			{ gain: 3.7, offset: 5000 },
			{ gain: 0.25, offset: -700 },
		];

		for (const tr of transforms) {
			const shifted = baseSamples.map((v) => v * tr.gain + tr.offset);
			const aShifted = measureUniversalAnchorsFromSamples(shifted);
			let maxAbsDiff = 0;
			for (let i = 0; i < baseSamples.length; i += 7) {
				const v = baseSamples[i] ?? 0;
				const u0 = valueToU(v, aBase);
				const u1 = valueToU(v * tr.gain + tr.offset, aShifted);
				const diff = Math.abs(u0 - u1);
				if (diff > maxAbsDiff) maxAbsDiff = diff;
			}
			assert.ok(
				maxAbsDiff <= 1 / 255,
				`Expected affine maxAbsDiff <= 1/255 for gain=${tr.gain}, offset=${tr.offset}, got ${maxAbsDiff}`,
			);
			assert.ok(
				maxAbsDiff <= 1e-3,
				`Expected near-exact affine invariance <= 1e-3, got ${maxAbsDiff}`,
			);
		}
	});

	it("2. filterConsistentDicomSeries and organizeAndFilterDicomSlices drop CT1-like JPEG scout I0000313.dcm, compressed same-dim, and truncated slices", () => {
		assert.equal(isCompressedDicomTransferSyntax("1.2.840.10008.1.2.4.50"), true);
		assert.equal(isCompressedDicomTransferSyntax("1.2.840.10008.1.2.4.90"), true);
		assert.equal(isCompressedDicomTransferSyntax("1.2.840.10008.1.2.5"), true);
		assert.equal(isCompressedDicomTransferSyntax("1.2.840.10008.1.2.1"), false);

		const rawEntries: DicomSliceEntry[] = [];
		for (let i = 0; i < 24; i++) {
			rawEntries.push(
				makeSliceEntry({
					fileName: `I0000${String(i).padStart(3, "0")}.dcm`,
					rows: 128,
					cols: 128,
					bitsAllocated: 16,
					zMm: i * 0.4,
					instanceNumber: i + 1,
				}),
			);
		}
		// Embedded 256x256 8-bit JPEG Baseline scout @ z=0 (CT1 I0000313.dcm pattern)
		rawEntries.push(
			makeSliceEntry({
				fileName: "I0000313.dcm",
				rows: 256,
				cols: 256,
				bitsAllocated: 8,
				transferSyntaxUid: "1.2.840.10008.1.2.4.50",
				zMm: 0,
				instanceNumber: 313,
			}),
		);
		// Same-dimension compressed slice
		rawEntries.push(
			makeSliceEntry({
				fileName: "I0000314.dcm",
				rows: 128,
				cols: 128,
				bitsAllocated: 16,
				transferSyntaxUid: "1.2.840.10008.1.2.4.90",
				zMm: 99,
				instanceNumber: 314,
			}),
		);
		// Truncated slice (insufficient pixel bytes)
		rawEntries.push(
			makeSliceEntry({
				fileName: "I0000315.dcm",
				rows: 128,
				cols: 128,
				bitsAllocated: 16,
				zMm: 100,
				instanceNumber: 315,
				bufferBytes: 128 + 1024,
			}),
		);

		const direct = filterConsistentDicomSeries(
			rawEntries.map((e) => ({
				fileName: e.fileName,
				cols: e.header.cols,
				rows: e.header.rows,
				bitsAllocated: e.header.bitsAllocated,
				transferSyntaxUid: e.header.transferSyntaxUid,
				pixelDataByteOffset: e.header.pixelDataByteOffset,
				totalByteLength: e.buffer?.byteLength,
			})),
			16,
		);
		assert.equal(direct.dominantKey, "128x128x16");
		assert.equal(direct.droppedCount, 3);
		assert.equal(direct.slices.length, 24);
		assert.equal(direct.slices.some((s) => s.fileName === "I0000313.dcm"), false);

		const organized = organizeAndFilterDicomSlices(rawEntries);
		assert.equal(organized.validSlices.length, 24);
		assert.equal(organized.validSlices.some((s) => s.fileName === "I0000313.dcm"), false);
		assert.equal(organized.validSlices.some((s) => s.fileName === "I0000314.dcm"), false);
		assert.equal(organized.validSlices.some((s) => s.fileName === "I0000315.dcm"), false);
	});

	it("3. normal continuity prevents 180° flips across hemi_right and S-curved splines", () => {
		const flipped = enforceContinuousNormalSign(-0.98, -0.2, 0.99, 0.14);
		assert.ok(flipped.nx * 0.99 + flipped.ny * 0.14 >= 0);

		const colNorm = resolveContinuousColumnNormal(0, -5, 0, 1);
		assert.ok(Math.abs(Math.hypot(colNorm.nx, colNorm.ny) - 1) < 1e-6);
		assert.ok(colNorm.ny >= 0);

		// Shallow curved right hemi-arch + mild inflection (CT9 pattern)
		const hemiPts = Array.from({ length: 28 }, (_, i) => {
			const t = i / 27;
			return {
				x: 10 + t * 34,
				y: -25 + Math.sin(t * Math.PI * 1.15) * 4.5 + t * 28,
			};
		});
		const field = buildPanoArchSampleField(hemiPts);
		assert.ok(field.nodes.length >= 20);
		for (let i = 1; i < field.nodes.length; i++) {
			const prev = field.nodes[i - 1];
			const cur = field.nodes[i];
			assert.ok(prev && cur);
			const dot = prev.buccalNx * cur.buccalNx + prev.buccalNy * cur.buccalNy;
			assert.ok(dot >= 0, `Detected 180° normal flip at node ${i}: dot=${dot}`);
		}
	});

	it("4. Z-crop preserves 90 mm (not 80 mm) and 104 mm on tall scans, XY >= 108×102 mm, soft isotropic resample", () => {
		const dist100 = Array.from({ length: 400 }, (_, i) => i * 0.25); // 99.75 mm
		const zPlan90 = computeUniversalZCropWindow(dist100, 700, 700);
		assert.equal(zPlan90.targetWindowMm, 90);
		assert.equal(zPlan90.shouldCrop, true);
		assert.ok(zPlan90.zHiMm - zPlan90.zLoMm >= 89.5 && zPlan90.zHiMm - zPlan90.zLoMm <= 90.5);

		const dist130 = Array.from({ length: 260 }, (_, i) => i * 0.5); // 129.5 mm
		const zPlan104 = computeUniversalZCropWindow(dist130, 512, 512);
		assert.equal(zPlan104.targetWindowMm, 104);
		assert.ok(zPlan104.zHiMm - zPlan104.zLoMm >= 103.5);

		const xyPlan = computeUniversalXyArchCropWindow({
			srcW: 800,
			srcH: 800,
			depth: 450,
			spacingXMm: 0.2,
			spacingYMm: 0.2,
			boneMinX: 300,
			boneMaxX: 460,
			boneMinY: 320,
			boneMaxY: 460,
		});
		assert.equal(xyPlan.cropApplied, true);
		assert.ok((xyPlan.x1 - xyPlan.x0 + 1) * 0.2 >= 107.5);
		assert.ok((xyPlan.y1 - xyPlan.y0 + 1) * 0.2 >= 101.5);

		const resPlan = computeSafeIsotropicResamplePlan({
			cropW: 600,
			cropH: 600,
			cropD: 500,
			spacingXMm: 0.15,
			spacingYMm: 0.15,
			spacingZMm: 0.15,
		});
		assert.equal(resPlan.resampled, true);
		assert.ok(resPlan.dstW * resPlan.dstH * resPlan.dstD <= 135_000_000);
		assert.ok(Math.abs(resPlan.dstW * resPlan.effSpacingX - 600 * 0.15) < 1e-6);
	});

	it("5. autoDetectDentalArch applies optimalTroughThicknessMm when omitted and honors explicit override", () => {
		const vol = makeDualArchVolume();
		const autoCurve = autoDetectDentalArch(vol, "mandible");
		assert.ok(autoCurve.optimalTroughThicknessMm !== undefined);
		assert.equal(autoCurve.focalTroughThicknessMm, autoCurve.optimalTroughThicknessMm);

		const overrideCurve = autoDetectDentalArch(vol, "mandible", 17.5);
		assert.equal(overrideCurve.focalTroughThicknessMm, 17.5);
	});

	it("6. cprPanoramicEngine accepts deciduous FDI 51–85, rejects invalid codes, and defaults projection to Average", () => {
		for (const fdi of [11, 18, 21, 28, 31, 38, 41, 48, 51, 55, 61, 65, 71, 75, 81, 85]) {
			assert.equal(isValidFdiToothNumber(fdi), true, `Expected ${fdi} valid`);
			assert.doesNotThrow(() =>
				archToothLandmarkSchema.parse({
					fdiToothNumber: fdi,
					nameRu: `Зуб ${fdi}`,
					positionNormalized: 0.5,
					point: [10, 20],
				}),
			);
		}
		for (const bad of [0, 10, 19, 20, 49, 50, 56, 60, 66, 76, 86, 99]) {
			assert.equal(isValidFdiToothNumber(bad), false, `Expected ${bad} invalid`);
			assert.throws(() =>
				archToothLandmarkSchema.parse({
					fdiToothNumber: bad,
					nameRu: `Invalid ${bad}`,
					positionNormalized: 0.5,
					point: [10, 20],
				}),
			);
		}
		const parsed = panoramicReformationParamsSchema.parse({
			controlPoints: [[0, 0], [30, 30]],
		});
		assert.equal(parsed.projection, "Average");
	});

	it("7. packDCenterMapToRg16f / R16f / R8 preserve dCenter and width3D within half-float/8-bit precision", () => {
		const dCenter = new Float32Array([-12.5, -2.25, 0, 3.75, 14.0]);
		const width3D = new Float32Array([4.5, 6.0, 9.25, 12.0, 15.5]);
		const rg = packDCenterMapToRg16f(dCenter, width3D);
		const r16 = packDCenterMapToR16f(dCenter);
		const r8 = packDCenterMapToR8(dCenter);
		assert.equal(rg.length, dCenter.length * 2);
		assert.equal(r16.length, dCenter.length);
		assert.equal(r8.length, dCenter.length);
		for (let i = 0; i < dCenter.length; i++) {
			assert.ok(Math.abs(float16BitsToFloat32(rg[i * 2] ?? 0) - (dCenter[i] ?? 0)) <= 0.01);
			assert.ok(Math.abs(float16BitsToFloat32(rg[i * 2 + 1] ?? 0) - (width3D[i] ?? 0)) <= 0.01);
			assert.ok(Math.abs(float16BitsToFloat32(r16[i] ?? 0) - (dCenter[i] ?? 0)) <= 0.01);
			const decR8 = ((r8[i] ?? 0) / 255) * 32 - 16;
			assert.ok(Math.abs(decR8 - (dCenter[i] ?? 0)) <= 0.15);
		}
	});

	it("8. Live LUT presets and darkroom popover/3D banner contain zero DENTE brand leaks and updated copy", () => {
		for (const p of CLINICAL_RADIOLOGY_PRESETS) {
			assert.equal(p.label.includes("DENTE"), false, `Unexpected DENTE in label ${p.label}`);
			assert.equal(p.shortLabel.includes("DENTE"), false, `Unexpected DENTE in shortLabel ${p.shortLabel}`);
		}
		const fullRange = CLINICAL_RADIOLOGY_PRESETS.find((p) => p.id === "full_range");
		assert.equal(fullRange?.shortLabel, "Полный");
		const ezBone = CLINICAL_RADIOLOGY_PRESETS.find((p) => p.id === "ez3d_bone");
		assert.equal(ezBone?.label, "Плотная кость");

		const popoverHtml = renderToStaticMarkup(
			React.createElement(CbctContrastPopover, {
				isOpen: true,
				windowWidth: 2600,
				windowLevel: 720,
				slabThicknessMm: 1.0,
				slabMode: "single",
				onChangeSlabMode: () => {},
				onChangeSlabThicknessMm: () => {},
			}),
		);
		assert.equal(popoverHtml.includes("DENTE"), false);
		assert.equal(popoverHtml.includes('data-radiology-darkroom="true"'), true);
		assert.equal(popoverHtml.includes("max-md:min-h-[44px]"), true);
		assert.equal(popoverHtml.includes("text-white"), false);

		const empty3dHtml = renderToStaticMarkup(
			React.createElement(CbctVolume3DViewport, { volume: null, forceHibernated: true }),
		);
		assert.ok(empty3dHtml.includes("Готовим 3D-объём"));
		assert.equal(empty3dHtml.includes("Ожидаем 3D-объём"), false);
	});

	it("9. computeUniversalXyArchCropWindow preserves wide arches (+20 mm air margin, zero maxArchW/maxArchH guillotine)", () => {
		const fullSpanPlan = computeUniversalXyArchCropWindow({
			srcW: 800,
			srcH: 800,
			depth: 450,
			spacingXMm: 0.2,
			spacingYMm: 0.2,
			boneMinX: 80,
			boneMaxX: 720, // 128 mm bone + 20 mm each side >= 160 mm volume
			boneMinY: 80,
			boneMaxY: 720,
		});
		assert.equal(fullSpanPlan.cropApplied, false);
		assert.equal(fullSpanPlan.x0, 0);
		assert.equal(fullSpanPlan.x1, 799);
		assert.equal(fullSpanPlan.y0, 0);
		assert.equal(fullSpanPlan.y1, 799);

		const trimmedAirPlan = computeUniversalXyArchCropWindow({
			srcW: 800,
			srcH: 800,
			depth: 450,
			spacingXMm: 0.2,
			spacingYMm: 0.2,
			boneMinX: 100,
			boneMaxX: 650, // 110 mm bone span + 20 mm right margin = 750 px (trims 49 px air, NOT clipped to 124x116 mm!)
			boneMinY: 100,
			boneMaxY: 650,
		});
		assert.equal(trimmedAirPlan.cropApplied, true);
		assert.equal(trimmedAirPlan.x0, 0);
		assert.equal(trimmedAirPlan.x1, 750);
		assert.equal(trimmedAirPlan.y0, 0);
		assert.equal(trimmedAirPlan.y1, 750);
		assert.ok((trimmedAirPlan.x1 - trimmedAirPlan.x0 + 1) * 0.2 >= 150.0);

		const marginPlan = computeUniversalXyArchCropWindow({
			srcW: 900,
			srcH: 900,
			depth: 450,
			spacingXMm: 0.2,
			spacingYMm: 0.2,
			boneMinX: 160,
			boneMaxX: 730, // 114 mm bone span + 20 mm each side = 154 mm
			boneMinY: 170,
			boneMaxY: 720, // 110 mm bone span + 20 mm each side = 150 mm
		});
		assert.equal(marginPlan.cropApplied, true);
		const widthMm = (marginPlan.x1 - marginPlan.x0 + 1) * 0.2;
		const heightMm = (marginPlan.y1 - marginPlan.y0 + 1) * 0.2;
		assert.ok(widthMm >= 153.5, `Expected un-guillotined width >= 153.5 mm, got ${widthMm}`);
		assert.ok(heightMm >= 149.5, `Expected un-guillotined height >= 149.5 mm, got ${heightMm}`);
	});

	it("10. measureUniversalAnchorsFromSamples handles sparse-air and airless mandible_only with affine invariance, without breaking bimodal or trimode scans", () => {
		const gaussian = (count: number, mean: number, sigma: number): number[] => {
			const out: number[] = [];
			for (let i = 0; i < count; i++) {
				const u1 = ((i % 997) + 1) / 998;
				const u2 = (((i * 37) % 997) + 1) / 998;
				out.push(mean + Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2) * sigma);
			}
			return out;
		};
		const sparseAirMandible: number[] = [
			...gaussian(2200, 40, 22),
		];
		for (let i = 0; i < 1000; i++) sparseAirMandible.push(420 + (i % 280));
		for (let i = 0; i < 900; i++) sparseAirMandible.push(950 + (i % 350));
		for (let i = 0; i < 400; i++) sparseAirMandible.push(1750 + (i % 300));
		for (let i = 0; i < 20; i++) sparseAirMandible.push(-950 + (i % 30)); // 0.44% air

		const aSparse = measureUniversalAnchorsFromSamples(sparseAirMandible);
		assert.equal(aSparse.method, "mandible_soft_sparse_air");
		assert.ok(aSparse.vAir <= -900, `Expected air anchor <= -900, got ${aSparse.vAir}`);
		assert.ok(valueToU(40, aSparse) >= 0.18 && valueToU(40, aSparse) <= 0.26);
		assert.ok(valueToU(1100, aSparse) >= 0.52 && valueToU(1100, aSparse) <= 0.78);
		assert.ok(valueToU(1850, aSparse) >= 0.85 && valueToU(1850, aSparse) <= 1.15);

		const aSparseScaled = measureUniversalAnchorsFromSamples(sparseAirMandible.map((v) => v * 3.7 + 5000));
		for (const sampleV of [-940, 40, 500, 1100, 1850]) {
			assert.ok(
				Math.abs(valueToU(sampleV, aSparse) - valueToU(sampleV * 3.7 + 5000, aSparseScaled)) <= 1e-3,
			);
		}

		const zeroAirMandible = sparseAirMandible.filter((v) => v > -100);
		const aZero = measureUniversalAnchorsFromSamples(zeroAirMandible);
		assert.equal(aZero.method, "single_soft_airless_fallback");
		assert.ok(valueToU(40, aZero) >= 0.18 && valueToU(40, aZero) <= 0.26);
		assert.ok(valueToU(500, aZero) >= 0.35 && valueToU(500, aZero) <= 0.55);
		assert.ok(valueToU(1850, aZero) >= 0.85 && valueToU(1850, aZero) <= 1.15);

		const aZeroScaled = measureUniversalAnchorsFromSamples(zeroAirMandible.map((v) => v * 0.25 - 700));
		for (const sampleV of [40, 500, 1100, 1850]) {
			assert.ok(
				Math.abs(valueToU(sampleV, aZero) - valueToU(sampleV * 0.25 - 700, aZeroScaled)) <= 1e-3,
			);
		}

		// Negative control 1: heavy-air bimodal (60% air, 20% soft) must stay bimodal_2anchor
		const heavyAirBimodal: number[] = [];
		for (let i = 0; i < 3000; i++) heavyAirBimodal.push(-1000 + Math.sin(i * 1.3) * 18);
		for (let i = 0; i < 1000; i++) heavyAirBimodal.push(40 + Math.sin(i * 2.1) * 40);
		for (let i = 0; i < 600; i++) heavyAirBimodal.push(500 + (i % 400));
		for (let i = 0; i < 400; i++) heavyAirBimodal.push(1700 + (i % 350));
		const aBimodal = measureUniversalAnchorsFromSamples(heavyAirBimodal);
		assert.equal(aBimodal.method, "bimodal_2anchor");
		assert.ok(aBimodal.vAir <= -940);
		assert.ok(aBimodal.vSoft >= -10 && aBimodal.vSoft <= 100);

		// Negative control 2: CT10-style trimode [pad -> air -> soft] must strip padding
		const trimode: number[] = [];
		for (let i = 0; i < 400; i++) trimode.push(-1720);
		for (let i = 0; i < 1400; i++) trimode.push(-1050 + Math.sin(i * 1.9) * 20);
		for (let i = 0; i < 2000; i++) trimode.push(80 + Math.sin(i * 2.3) * 45);
		for (let i = 0; i < 800; i++) trimode.push(650 + (i % 600));
		for (let i = 0; i < 400; i++) trimode.push(1800 + (i % 350));
		const aTrimode = measureUniversalAnchorsFromSamples(trimode);
		assert.equal(aTrimode.method, "trimode_pad_stripped");
		assert.ok(aTrimode.vAir >= -1150 && aTrimode.vAir <= -950);
	});
});

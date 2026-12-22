import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	applyHuCalibration,
	calibrateCbctVolumeHistogram,
	classifyCbctFovTaxonomy,
	collapseToAdaptiveMagneticHandles,
	estimateEffectiveFovDimensionsMm,
	expandMagneticControlPointsTo16,
	toLegacyJawGeometryClass,
} from "@dental/shared/radiology";
import {
	autoDetectDentalArch,
	extractAxialMIPSlab,
	sampleMipHUContinuous,
} from "../cbctAutoArchEngine";
import { detectDentalArchCentroids } from "../autoArch/fdiAnchorHarmonizer";
import {
	createArchHeadFrame,
	worldToHeadFrame,
} from "../autoArch/archHeadFrame";
import {
	createEmptyCbctVolume,
	worldMmToVoxel,
	type CbctVoxelVolume,
} from "../cbctMprMath";
import {
	DEFAULT_MANDIBULAR_ARCH_ANCHORS,
	projectPointOntoArchSpline,
	updateDentalArchAnchorPosition,
	updateMagneticArchControlPoint,
} from "../dentalCurveEngine";
import {
	clearSnapMipCache,
	handleDentalArchDragMouseMove,
} from "../mpr/interactionHandlers/dentalArchInteractionHandlers";
import {
	buildFusedBoneSlab,
	projectFullArchToConvexEnvelope,
	refineArchWithViterbiAndAssess,
} from "../autoArch/ridgeViterbiArchSolver";
import {
	DEFAULT_OPG_EXTEND_RETROMOLAR_MM,
	buildExtendedOpgArchCurve,
	reconstructPanoramicView,
} from "../cbctPanoramicReconstructionMath";
import { buildDentalArchCurve } from "../dentalCurveEngine";
import { traceAdaptiveBoneRidgeTails } from "../autoArch/adaptiveBoneTails";

function paintSphere(
	vol: CbctVoxelVolume,
	cx: number,
	cy: number,
	cz: number,
	rx: number,
	ry: number,
	rz: number,
	hu: number,
): void {
	const data = vol.data;
	if (!data) return;
	const { width, height, depth } = vol.dimensions;
	const sx = vol.spacingMm.x;
	const sy = vol.spacingMm.y;
	const sz = Math.abs(vol.spacingMm.z);
	const c = worldMmToVoxel({ x: cx, y: cy, z: cz }, vol);
	const rvx = Math.max(1, Math.ceil(rx / sx));
	const rvy = Math.max(1, Math.ceil(ry / sy));
	const rvz = Math.max(1, Math.ceil(rz / sz));
	const sVox = width * height;
	for (let dz = -rvz; dz <= rvz; dz++) {
		const z = c.z + dz;
		if (z < 0 || z >= depth) continue;
		for (let dy = -rvy; dy <= rvy; dy++) {
			const y = c.y + dy;
			if (y < 0 || y >= height) continue;
			for (let dx = -rvx; dx <= rvx; dx++) {
				const x = c.x + dx;
				if (x < 0 || x >= width) continue;
				if ((dx * sx / rx) ** 2 + (dy * sy / ry) ** 2 + (dz * sz / rz) ** 2 <= 1) {
					const idx = z * sVox + y * width + x;
					if (hu > (data[idx] ?? -10000)) data[idx] = hu;
				}
			}
		}
	}
}

function makeArchVolume(opts: {
	wMm: number;
	apMm: number;
	zMm: number;
	voxelMm: number;
	scale?: number;
	yawDeg?: number;
	pitchDeg?: number;
	rollDeg?: number;
	edentulous?: boolean;
	onlyFront4?: boolean;
	brackets?: boolean;
	huShift?: number;
	huGain?: number;
	padding?: number;
}): { vol: CbctVoxelVolume; pts: Array<{ x: number; y: number }> } {
	const w = Math.max(24, Math.round(opts.wMm / opts.voxelMm));
	const h = Math.max(24, Math.round(opts.apMm / opts.voxelMm));
	const d = Math.max(20, Math.round(opts.zMm / opts.voxelMm));
	const vol = createEmptyCbctVolume(w, h, d, opts.voxelMm, -1000);
	const scale = opts.scale ?? 1.0;
	const yawRad = ((opts.yawDeg ?? 0) * Math.PI) / 180;
	const cosY = Math.cos(yawRad);
	const sinY = Math.sin(yawRad);
	const tanP = Math.tan(((opts.pitchDeg ?? 0) * Math.PI) / 180);
	const tanR = Math.tan(((opts.rollDeg ?? 0) * Math.PI) / 180);

	paintSphere(vol, 0, 0, 0, opts.wMm * 0.42, opts.apMm * 0.42, opts.zMm * 0.44, 45);
	const crownHu = opts.edentulous ? 470 : 2100;
	const pts: Array<{ x: number; y: number }> = [];

	for (const a of DEFAULT_MANDIBULAR_ARCH_ANCHORS) {
		if (opts.onlyFront4 && !["42", "41", "31", "32"].includes(a.toothFdi)) continue;
		const lx = a.positionMm.x * scale;
		const ly = (a.positionMm.y + 27) * scale;
		const rx = lx * cosY - ly * sinY;
		const ry = lx * sinY + ly * cosY;
		const dz = rx * tanR + ry * tanP;
		paintSphere(vol, rx, ry, -6 + dz, 2.8, 2.8, 3.0, crownHu);
		if (!opts.onlyFront4 && opts.zMm >= 50) {
			paintSphere(vol, rx, ry, 6 + dz, 2.8, 2.8, 2.8, crownHu - 40);
		}
		if (opts.brackets) {
			paintSphere(vol, rx, ry + 2.2, -5.5 + dz, 0.85, 0.85, 0.85, 6200);
		}
		pts.push({ x: rx, y: ry });
	}

	const gain = opts.huGain ?? 1.0;
	const shift = opts.huShift ?? 0;
	const data = vol.data;
	if (data && (gain !== 1 || shift !== 0 || opts.padding !== undefined)) {
		const cx = w * 0.5;
		const cy = h * 0.5;
		const rLim = Math.min(w, h) * 0.46;
		const pad = opts.padding ?? -1000;
		let minHU = Infinity;
		let maxHU = -Infinity;
		for (let z = 0; z < d; z++) {
			const zOff = z * w * h;
			for (let y = 0; y < h; y++) {
				for (let x = 0; x < w; x++) {
					const idx = zOff + y * w + x;
					if (opts.padding !== undefined && Math.hypot(x - cx, y - cy) > rLim) {
						data[idx] = pad;
						if (pad < minHU) minHU = pad;
						if (pad > maxHU) maxHU = pad;
					} else {
						const v = Math.max(-32768, Math.min(32767, Math.round((data[idx] ?? -1000) * gain + shift)));
						data[idx] = v;
						if (v < minHU) minHU = v;
						if (v > maxHU) maxHU = v;
					}
				}
			}
		}
		vol.minHU = minHU;
		vol.maxHU = maxHU;
	}
	return { vol, pts };
}

describe("Universal CBCT Auto-Arch V3 Physics & Taxonomy Suite", () => {
	it("trims circular corner padding generically and classifies all 6 FOV tiers with strict pediatric guard", () => {
		const w = 100;
		const h = 100;
		const d = 12;
		const data = new Int16Array(w * h * d).fill(-2047);
		for (let z = 0; z < d; z++) {
			for (let y = 18; y < 82; y++) {
				for (let x = 18; x < 82; x++) {
					if (Math.hypot(x - 50, y - 50) <= 30) {
						data[z * w * h + y * w + x] = 40;
					}
				}
			}
		}
		const trimmed = estimateEffectiveFovDimensionsMm({
			rawWidthMm: 100,
			rawApMm: 100,
			rawHeightZMm: 60,
			data,
			dims: { width: w, height: h, depth: d },
			spacingMm: { x: 1, y: 1, z: 5 },
		});
		assert.equal(trimmed.isCircularPaddingTrimmed, true);
		assert.ok(trimmed.effWidthMm < 72 && trimmed.effWidthMm > 54);

		const micro = classifyCbctFovTaxonomy({ effWidthMm: 36, effApMm: 40, effHeightZMm: 36, boneCentroidXMm: 10, referenceCenterXMm: 0 });
		const quad = classifyCbctFovTaxonomy({ effWidthMm: 52, effApMm: 54, effHeightZMm: 45, boneCentroidXMm: 8, referenceCenterXMm: 0 });
		const hemi = classifyCbctFovTaxonomy({ effWidthMm: 65, effApMm: 78, effHeightZMm: 65, boneCentroidXMm: 12, referenceCenterXMm: 0, detectedArchWidthMm: 34 });
		const single = classifyCbctFovTaxonomy({ effWidthMm: 95, effApMm: 90, effHeightZMm: 50, boneCentroidXMm: 0, referenceCenterXMm: 0, detectedArchWidthMm: 56 });
		const dual = classifyCbctFovTaxonomy({ effWidthMm: 110, effApMm: 100, effHeightZMm: 75, boneCentroidXMm: 0, referenceCenterXMm: 0, hasUpperJawSignal: true, hasLowerJawSignal: true, detectedArchWidthMm: 56 });
		const large = classifyCbctFovTaxonomy({ effWidthMm: 160, effApMm: 155, effHeightZMm: 120, boneCentroidXMm: 0, referenceCenterXMm: 0, hasUpperJawSignal: true, hasLowerJawSignal: true, detectedArchWidthMm: 58 });

		assert.equal(micro.fovSizeTier, "micro_segment_endo");
		assert.equal(quad.fovSizeTier, "quadrant_segment");
		assert.equal(hemi.fovSizeTier, "hemi_jaw");
		assert.equal(single.fovSizeTier, "single_arch");
		assert.equal(dual.fovSizeTier, "standard_dual_arch");
		assert.equal(large.fovSizeTier, "large_craniofacial");
		assert.equal(toLegacyJawGeometryClass(dual), "full_both_jaws");

		// Narrow adult FOV and edentulous arch MUST NOT trigger pediatric flag
		assert.equal(quad.isPediatricSuspected, false);
		assert.equal(hemi.isPediatricSuspected, false);
		const edent = classifyCbctFovTaxonomy({
			effWidthMm: 110,
			effApMm: 100,
			effHeightZMm: 70,
			boneCentroidXMm: 0,
			referenceCenterXMm: 0,
			detectedArchWidthMm: 42,
			isEdentulous: true,
		});
		assert.equal(edent.isPediatricSuspected, false);
		const realPed = classifyCbctFovTaxonomy({
			effWidthMm: 100,
			effApMm: 95,
			effHeightZMm: 60,
			boneCentroidXMm: 0,
			referenceCenterXMm: 0,
			detectedArchWidthMm: 38,
			detectedArchDepthMm: 32,
			isEdentulous: false,
		});
		assert.equal(realPed.isPediatricSuspected, true);

		// jawPresence MUST stay decoupled from UI jawType
		assert.equal(single.jawPresence, "unknown");
		assert.equal(dual.jawPresence, "both_jaws");
	});

	it("calibrates negative shifted scales with isolated padding AND stretched affine gain purely from histogram", () => {
		const negShiftSamples = new Float32Array(2000);
		for (let i = 0; i < 200; i++) negShiftSamples[i] = -2500; // isolated circular padding
		for (let i = 200; i < 900; i++) negShiftSamples[i] = -1700 + (i % 15); // shifted air (-1000 - 700)
		for (let i = 900; i < 1850; i++) negShiftSamples[i] = -660 + (i % 20); // shifted soft (+40 - 700)
		for (let i = 1850; i < 2000; i++) negShiftSamples[i] = 100 + (i % 40); // bone
		const calNeg = calibrateCbctVolumeHistogram(negShiftSamples);
		assert.equal(calNeg.isShiftedRawScale, true);
		const airNorm = applyHuCalibration(-1700, calNeg);
		const softNorm = applyHuCalibration(-655, calNeg);
		assert.ok(Math.abs(airNorm - (-1000)) < 120, `expected air ~-1000, got ${airNorm}`);
		assert.ok(Math.abs(softNorm - 40) < 120, `expected soft ~40, got ${softNorm}`);

		const stretchedSamples = new Float32Array(2000);
		for (let i = 0; i < 800; i++) stretchedSamples[i] = -1000 + (i % 15); // air
		for (let i = 800; i < 1750; i++) stretchedSamples[i] = 1280 + (i % 30); // soft scaled by 2.2x (+1200)
		for (let i = 1750; i < 2000; i++) stretchedSamples[i] = 3100 + (i % 50); // bone
		const calGain = calibrateCbctVolumeHistogram(stretchedSamples);
		assert.ok(calGain.affineGain !== undefined && calGain.affineGain < 0.65, `expected affineGain < 0.65, got ${calGain.affineGain}`);
		assert.ok(Math.abs(applyHuCalibration(1290, calGain) - 40) < 160);

		// Sparse bone-in-air phantom (98% air, 2% teeth, 0% soft tissue) MUST NOT trigger stretched affine gain
		const sparsePhantom = new Float32Array(2000);
		for (let i = 0; i < 1960; i++) sparsePhantom[i] = -1000;
		for (let i = 1960; i < 2000; i++) sparsePhantom[i] = 2050 + (i % 80);
		const calSparse = calibrateCbctVolumeHistogram(sparsePhantom);
		assert.equal(calSparse.affineGain, undefined);

		// Tight canonical ROI crop (dominant soft mode near -20 HU, almost zero air) MUST NOT trigger compressed gain
		const tightCrop = new Float32Array(2000);
		for (let i = 0; i < 20; i++) tightCrop[i] = -950 + (i % 20);
		for (let i = 20; i < 1600; i++) tightCrop[i] = -25 + (i % 45);
		for (let i = 1600; i < 2000; i++) tightCrop[i] = 520 + (i % 500);
		const calTight = calibrateCbctVolumeHistogram(tightCrop);
		assert.equal(calTight.affineGain, undefined);
		assert.equal(calTight.isShiftedRawScale, false);
	});

	it("fuses metal-free root bone and flags heavy metal occlusion honestly in Viterbi abstain contract", () => {
		const w = 80;
		const h = 80;
		const dataD = new Float32Array(w * h).fill(-1000);
		const dataR = new Float32Array(w * h).fill(-1000);
		const rawMetal = new Uint8Array(w * h);
		for (let y = 20; y < 60; y++) {
			for (let x = 20; x < 60; x++) {
				const idx = y * w + x;
				dataD[idx] = 6500;
				dataR[idx] = 700;
				rawMetal[idx] = 1;
			}
		}
		const dentalSlab = {
			data: dataD,
			width: w,
			height: h,
			originMm: { x: -40, y: -40 },
			spacingMm: { x: 1, y: 1 },
			centerZMm: 0,
			thicknessMm: 4,
			mode: "mip" as const,
			rawMetalMask2D: rawMetal,
			hasMetalCores: true,
		};
		const rootSlab = {
			data: dataR,
			width: w,
			height: h,
			originMm: { x: -40, y: -40 },
			spacingMm: { x: 1, y: 1 },
			centerZMm: -5,
			thicknessMm: 4.5,
			mode: "p75" as const,
		};
		const fused = buildFusedBoneSlab(dentalSlab, rootSlab);
		// Under metal pixels, fused slab MUST fall back strictly to metal-free root bone (700 HU, zero metal boost!)
		assert.equal(fused.data[40 * w + 40], 700);
		const taxonomy = classifyCbctFovTaxonomy({
			effWidthMm: 80,
			effApMm: 80,
			effHeightZMm: 60,
			boneCentroidXMm: 0,
			referenceCenterXMm: 0,
		});
		const vit = refineArchWithViterbiAndAssess({
			anchors: DEFAULT_MANDIBULAR_ARCH_ANCHORS.slice(0, 8).map((a, i) => ({
				...a,
				positionMm: { x: -16 + i * 4.5, y: 0 },
			})),
			dentalSlab,
			rootSlab,
			taxonomy,
			isEdentulous: false,
			isPartialFrontOnly: false,
		});
		assert.equal(vit.archFitStatus, "needs_manual_click");
		assert.ok(vit.metrics.metalOccludedFraction > 0.45);
		assert.ok(vit.archAbstainReasonsRu.length >= 1);
	});

	it("avoids double rotation in buildPartialFrontContinuationAnchors under yawed headFrame", () => {
		const { vol } = makeArchVolume({ wMm: 100, apMm: 96, zMm: 56, voxelMm: 0.6, yawDeg: 18, onlyFront4: true });
		const mip = extractAxialMIPSlab(vol, -6, 8, "mip", { suppressMetalArtifacts: true, maxGridDim: 200 });
		const frame = createArchHeadFrame(0, 0, 18, true);
		const anchors = detectDentalArchCentroids(mip, "mandible", { headFrame: frame });
		const incisor = anchors.find((a) => a.toothFdi === "41");
		assert.ok(incisor);
		// Verify central incisor remains near the rotated anterior bone region (not double-rotated by 36°!)
		const incHead = worldToHeadFrame(frame, incisor.positionMm.x, incisor.positionMm.y);
		const huHere = sampleMipHUContinuous(mip, incisor.positionMm.x, incisor.positionMm.y);
		assert.ok(Math.abs(incHead.x) < 12, `expected midline near 0 in head frame, got ${incHead.x}`);
		assert.ok(huHere >= -600, `expected tissue/bone at incisor, got ${huHere}`);
	});

	it("keeps pinpoint orthodontic bracket arches aligned with minimal drift and detects tilted planes", () => {
		const clean = makeArchVolume({ wMm: 106, apMm: 98, zMm: 60, voxelMm: 0.6, brackets: false });
		const bracketed = makeArchVolume({ wMm: 106, apMm: 98, zMm: 60, voxelMm: 0.6, brackets: true });
		const refArch = autoDetectDentalArch(clean.vol, "mandible", 12, 2);
		const brkArch = autoDetectDentalArch(bracketed.vol, "mandible", 12, 2);
		const meanDrift =
			refArch.anchors.reduce((s, a) => s + projectPointOntoArchSpline(a.positionMm, brkArch.splinePointsMm).lateralOffsetMm, 0) /
			refArch.anchors.length;
		assert.ok(meanDrift < 1.5, `expected bracket drift < 1.5 mm, got ${meanDrift}`);

		const tilted = makeArchVolume({ wMm: 112, apMm: 102, zMm: 72, voxelMm: 0.75, pitchDeg: 14, rollDeg: -10 });
		const tiltArch = autoDetectDentalArch(tilted.vol, "mandible", 12, 2);
		assert.equal(tiltArch.isEdentulous, false);
		assert.ok(tiltArch.occlusalPlaneTilt !== undefined);
		assert.ok(Math.abs((tiltArch.occlusalPlaneTilt?.pitchDeg ?? 0) - 14) < 6, `pitch=${tiltArch.occlusalPlaneTilt?.pitchDeg}`);
		assert.ok(Math.abs((tiltArch.occlusalPlaneTilt?.rollDeg ?? 0) - (-10)) < 6, `roll=${tiltArch.occlusalPlaneTilt?.rollDeg}`);
	});

	it("handles adaptive 2/3/5 magnetic handles, preserves metadata on drag, and caches drag snap MIP", () => {
		const pts16 = DEFAULT_MANDIBULAR_ARCH_ANCHORS.map((a) => ({ xMm: a.positionMm.x, yMm: a.positionMm.y }));
		const h2 = collapseToAdaptiveMagneticHandles(pts16, { fovSizeTier: "micro_segment_endo", anatomicalSpan: "single_tooth" });
		const h3 = collapseToAdaptiveMagneticHandles(pts16, { fovSizeTier: "hemi_jaw", anatomicalSpan: "hemi_left", jawType: "maxilla" });
		const h5 = collapseToAdaptiveMagneticHandles(pts16, { fovSizeTier: "standard_dual_arch", anatomicalSpan: "full_arch", jawType: "maxilla" });
		assert.equal(h2.length, 2);
		assert.equal(h3.length, 3);
		assert.equal(h5.length, 5);
		assert.ok(h5[0]?.label.includes("(17)"));
		assert.equal(expandMagneticControlPointsTo16(h2).length, 16);
		assert.equal(expandMagneticControlPointsTo16(h3).length, 16);

		const { vol } = makeArchVolume({ wMm: 100, apMm: 94, zMm: 56, voxelMm: 0.75 });
		const arch = autoDetectDentalArch(vol, "mandible", 12, 2);
		const draggedAnchor = updateDentalArchAnchorPosition(arch, 4, { x: -18, y: -22 });
		assert.equal(draggedAnchor.fovSizeTier, arch.fovSizeTier);
		assert.equal(draggedAnchor.anatomicalSpan, arch.anatomicalSpan);
		assert.equal(draggedAnchor.isEdentulous, arch.isEdentulous);
		assert.equal(draggedAnchor.isPartialFrontOnly, arch.isPartialFrontOnly);
		assert.deepEqual(draggedAnchor.dualJawTrough, arch.dualJawTrough);

		const draggedHandle = updateMagneticArchControlPoint(arch, 2, { x: 0, y: -38 });
		assert.equal(draggedHandle.magneticControlPoints?.length, arch.magneticControlPoints?.length);
		assert.equal(draggedHandle.fovSizeTier, arch.fovSizeTier);
		assert.deepEqual(draggedHandle.huCalibration, arch.huCalibration);

		// Verify snap MIP caching triggers cleanly without throwing and respects clearSnapMipCache()
		clearSnapMipCache();
		let nextCurve = arch;
		const origRaf = globalThis.requestAnimationFrame;
		globalThis.requestAnimationFrame = (cb) => {
			cb(0);
			return 1;
		};
		try {
			const pendingRef = { current: null as { index: number; positionMm: { x: number; y: number } } | null };
			const rafRef = { current: null as number | null };
			const canvas: Pick<HTMLCanvasElement, "width" | "height"> = { width: 256, height: 256 };
			const setArch = (upd: ((prev: typeof arch) => typeof arch) | typeof arch) => {
				nextCurve = typeof upd === "function" ? upd(nextCurve) : upd;
			};
			handleDentalArchDragMouseMove(
				2,
				canvas,
				{ x: 128, y: 96 },
				{ x: 0, y: 0, z: arch.planeZMm ?? 0 },
				{ axialYawDeg: 0, axialPitchDeg: 0, sagittalRollDeg: 0 },
				{ zoom: 1, panX: 0, panY: 0 },
				vol,
				pendingRef,
				rafRef,
				setArch,
				"magnetic_5",
				false,
				arch.huCalibration,
			);
			assert.equal(nextCurve.fovSizeTier, arch.fovSizeTier);
		} finally {
			globalThis.requestAnimationFrame = origRaf;
			clearSnapMipCache();
		}
	});

	it("extends full-arch OPG spline smoothly by 14 mm per wing inside FOV without touching anchors or micro-crops, caps abstain confidence, and suppresses wide starburst fans", () => {
		const largeVol = createEmptyCbctVolume(160, 160, 80, 1.0, -1000);
		const archFull = buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible", 12.0, 0);
		const ext = buildExtendedOpgArchCurve(largeVol, archFull, DEFAULT_OPG_EXTEND_RETROMOLAR_MM);
		assert.ok(ext.extendAppliedMm >= 12.5 && ext.extendAppliedMm <= 15.0, `expected ~14 mm smooth extension, got ${ext.extendAppliedMm}`);
		assert.ok(ext.curve.totalArcLengthMm > archFull.totalArcLengthMm + 24);
		assert.deepEqual(ext.curve.anchors, archFull.anchors);

		const panoDefault = reconstructPanoramicView(largeVol, archFull, { widthPx: 240, heightPx: 100 });
		const panoZero = reconstructPanoramicView(largeVol, archFull, { widthPx: 240, heightPx: 100, opgExtendRetromolarMm: 0 });
		assert.ok((panoDefault.opgExtendAppliedMm ?? 0) >= 12.5);
		assert.equal(panoZero.opgExtendAppliedMm, 0);
		assert.equal(panoDefault.toothMarkersOnPano.length, 16);

		// Micro-segment crop MUST NOT extend!
		const smallVol = createEmptyCbctVolume(40, 40, 40, 1.0, -1000);
		const extMicro = buildExtendedOpgArchCurve(smallVol, { ...archFull, recommendedStrategy: "local_pca_chord" }, 18.0);
		assert.equal(extMicro.extendAppliedMm, 0);

		// `needs_manual_click` MUST strictly cap confidence <= 0.49 (no contradictory 91% confidence!)
		const metalOnly = new Uint8Array(64 * 64).fill(1);
		const dataH = new Float32Array(64 * 64).fill(500);
		const slabM = { data: dataH, width: 64, height: 64, originMm: { x: -32, y: -32 }, spacingMm: { x: 1, y: 1 }, centerZMm: 0, thicknessMm: 4, mode: "mip" as const, rawMetalMask2D: metalOnly, hasMetalCores: true };
		const taxHemi = classifyCbctFovTaxonomy({ effWidthMm: 60, effApMm: 60, effHeightZMm: 50, boneCentroidXMm: 0, referenceCenterXMm: 0, isUnilateralByGeometry: true });
		const vitHemi = refineArchWithViterbiAndAssess({
			anchors: DEFAULT_MANDIBULAR_ARCH_ANCHORS.slice(0, 8),
			dentalSlab: slabM,
			rootSlab: { ...slabM, mode: "p75" as const },
			taxonomy: taxHemi,
			isEdentulous: false,
			isPartialFrontOnly: false,
		});
		assert.equal(vitHemi.archFitStatus, "needs_manual_click");
		assert.ok(vitHemi.archConfidence <= 0.49, `expected conf <= 0.49 on needs_manual_click, got ${vitHemi.archConfidence}`);

		// Wide multi-pixel starburst fan crossing soft tissue MUST be suppressed by 3D glare + 3.5 mm wide ring
		const sbVol = createEmptyCbctVolume(80, 80, 16, 1.0, 40);
		const sd = sbVol.data;
		assert.ok(sd);
		paintSphere(sbVol, 0, 0, 0, 3.0, 3.0, 4.0, 6200);
		// Inject a 3-pixel-wide horizontal 2200 HU starburst ray over 40 HU soft tissue
		for (let z = 6; z <= 10; z++) {
			for (let y = 39; y <= 41; y++) {
				for (let x = 44; x <= 68; x++) {
					sd[z * 80 * 80 + y * 80 + x] = 2200;
				}
			}
		}
		const sbMip = extractAxialMIPSlab(sbVol, 0, 6.0, "mip", { suppressMetalArtifacts: true });
		const rayAfter = sampleMipHUContinuous(sbMip, 16, 0);
		assert.ok(rayAfter < 900, `expected wide starburst ray attenuated < 900 HU, got ${rayAfter}`);
	});

	it("anchors wide metal crowns/bridges onto alveolar bone without collapsing to a chord, rejects air-floating metal, clamps tail flare, and isolates disconnected 35mm crop islands", () => {
		// 1. Wide 10 mm bone-anchored metal crown/bridge must NOT hollow out center or collapse arch into palate
		const { vol: metalVol, pts: metalPts } = makeArchVolume({ wMm: 108, apMm: 98, zMm: 62, voxelMm: 0.75 });
		// Replace anterior + premolar crowns with heavy 5500 HU metallic bridge over intact alveolar roots
		for (let i = 3; i <= 12; i++) {
			const p = metalPts[i];
			if (!p) continue;
			paintSphere(metalVol, p.x, p.y, -10.5, 3.2, 3.2, 4.0, 950);
			paintSphere(metalVol, p.x, p.y, -5.5, 4.2, 4.2, 3.0, 5500);
		}
		// Inject an air-floating 5800 HU metallic artifact deep in the tongue (NO root bone underneath!)
		paintSphere(metalVol, 0, 8, -5.5, 4.0, 4.0, 2.5, 5800);
		const metalArch = autoDetectDentalArch(metalVol, "mandible", 12.0, 2.0);
		const midMetal = metalArch.anchors[Math.floor(metalArch.anchors.length * 0.5)];
		assert.ok(midMetal);
		// Must stay near true anterior arch (metalPts[7].y ~ -27.8), NOT collapsed onto tongue artifact (y ~ +8)
		const refMidY = metalPts[7]?.y ?? -27.8;
		assert.ok(
			Math.abs(midMetal.positionMm.y - refMidY) < 4.0,
			`metal bridge arch collapsed away from incisors: got y=${midMetal.positionMm.y}, expected near ${refMidY}`,
		);

		// 2. Adaptive bone ridge tails MUST clamp posterior flare <= 18 deg and never hook 45 deg into ramus
		const tailW = 120;
		const tailH = 120;
		const tailData = new Float32Array(tailW * tailH).fill(-1000);
		// Paint cortical ramus bone sharply flaring laterally (+45 deg) behind right molar endpoint (-24, 10)
		for (let step = 0; step <= 20; step++) {
			const bx = Math.round(60 - 24 - step * 1.0);
			const by = Math.round(60 + 10 + step * 1.0);
			for (let dy = -3; dy <= 3; dy++) {
				for (let dx = -3; dx <= 3; dx++) {
					const x = bx + dx;
					const y = by + dy;
					if (x >= 0 && x < tailW && y >= 0 && y < tailH) tailData[y * tailW + x] = 950;
				}
			}
		}
		const tailMip = {
			data: tailData,
			width: tailW,
			height: tailH,
			originMm: { x: -60, y: -60 },
			spacingMm: { x: 1, y: 1 },
			centerZMm: 0,
			thicknessMm: 4,
			mode: "mip" as const,
		};
		const tails = traceAdaptiveBoneRidgeTails(tailMip, DEFAULT_MANDIBULAR_ARCH_ANCHORS, 8.0, -1);
		for (const pt of tails.rightExt) {
			const endX = DEFAULT_MANDIBULAR_ARCH_ANCHORS[0]?.positionMm.x ?? -24;
			const endY = DEFAULT_MANDIBULAR_ARCH_ANCHORS[0]?.positionMm.y ?? 10;
			const latShift = Math.abs(pt.x - endX);
			const postShift = Math.max(1.0, Math.abs(pt.y - endY));
			assert.ok(latShift / postShift <= 0.42, `tail hooked laterally into ramus: dx=${latShift}, dy=${postShift}`);
		}

		// 3. Small 35x35x35 FOV with two disconnected bilateral dental islands separated by 20 mm empty air
		// MUST isolate the dominant island (zero air bridge!) and NEVER falsely report auto_confident!
		const isoVol = createEmptyCbctVolume(70, 70, 70, 0.5, -1000);
		// Dominant right island at x = -12 mm, y = -8..+8 mm
		for (let y = -8; y <= 8; y += 2.5) {
			paintSphere(isoVol, -12, y, 0, 3.2, 3.2, 6.0, 2100);
			paintSphere(isoVol, -12, y, -6, 3.0, 3.0, 4.0, 750);
		}
		// Smaller disconnected left island at x = +12 mm, y = -4..+4 mm (separated by 18 mm of -1000 HU air!)
		for (let y = -4; y <= 4; y += 2.5) {
			paintSphere(isoVol, 12, y, 0, 2.8, 2.8, 5.5, 2050);
			paintSphere(isoVol, 12, y, -6, 2.6, 2.6, 3.5, 720);
		}
		const isoArch = autoDetectDentalArch(isoVol, "mandible", 12.0, 2.0);
		assert.notEqual(isoArch.archFitStatus, "auto_confident", "disconnected 35mm crop must NOT claim auto_confident");
		// Every spline point must stay on the dominant right island (x < 0), NEVER crossing x=0 empty air!
		const crossesAirMidline = isoArch.splinePointsMm.some((p) => Math.abs(p.x) < 4.0);
		assert.equal(crossesAirMidline, false, "35mm disconnected crop must not bridge across empty air midline");
	});

	it("prevents white-washout overexposure on wide-range uncalibrated shifted CBCT volumes (min=-1024, max=15000)", () => {
		// Synthetic scanner with negative air (-1024) but shifted/scaled tissue (soft=1850, bone=4600, enamel=9200)
		const wideVol = createEmptyCbctVolume(80, 80, 40, 1.0, -1024);
		paintSphere(wideVol, 0, 0, 0, 34, 34, 16, 1850);
		const widePts = DEFAULT_MANDIBULAR_ARCH_ANCHORS.map((a) => ({
			x: a.positionMm.x * 0.85,
			y: (a.positionMm.y + 24) * 0.85,
		}));
		for (const p of widePts) {
			paintSphere(wideVol, p.x, p.y, -2, 3.8, 3.8, 8, 4600);
			paintSphere(wideVol, p.x, p.y, 1, 2.8, 2.8, 5, 9200);
		}
		const arch = buildDentalArchCurve(
			DEFAULT_MANDIBULAR_ARCH_ANCHORS.map((a, i) => ({
				...a,
				positionMm: widePts[i] ?? a.positionMm,
			})),
			"mandible",
			12.0,
			0,
		);
		const opg = reconstructPanoramicView(wideVol, arch, {
			widthPx: 200,
			heightPx: 80,
			projectionMode: "film_opg",
			opgExtendRetromolarMm: 0,
		});
		const y0 = Math.floor(opg.heightPx * 0.22);
		const y1 = Math.floor(opg.heightPx * 0.78);
		let sum = 0;
		let w224 = 0;
		let cnt = 0;
		for (let y = y0; y <= y1; y++) {
			for (let x = 20; x < opg.widthPx - 20; x++) {
				const l = opg.pixelData[(y * opg.widthPx + x) * 4] ?? 0;
				sum += l;
				if (l >= 224) w224++;
				cnt++;
			}
		}
		const meanLum = sum / Math.max(1, cnt);
		const whiteClipRatio = w224 / Math.max(1, cnt);
		assert.ok(whiteClipRatio < 0.08, `wide-range shifted CBCT must not white-washout OPG: whiteClipRatio=${whiteClipRatio.toFixed(3)}`);
		assert.ok(meanLum < 165, `wide-range shifted CBCT mean luminance too bright: meanLum=${meanLum.toFixed(1)}`);
	});

	it("enforces anatomical arch convexity (no inward circle closure or edentulous palatal hook under metal glare)", () => {
		// 1. Direct projection law test: curve with 6 mm inward palatal hook & 5 mm posterior circle-curl MUST project convexly
		const hookedPts = [
			{ x: -19, y: 34 }, // curling inward from -24!
			{ x: -24, y: 26 },
			{ x: -23, y: 18 },
			{ x: -15, y: 10 }, // 6 mm inward concave hook into edentulous air!
			{ x: -16, y: 2 },
			{ x: -10, y: -6 },
			{ x: 0, y: -10 }, // anterior apex
			{ x: 10, y: -6 },
			{ x: 16, y: 2 },
			{ x: 21, y: 10 },
			{ x: 24, y: 18 },
			{ x: 25, y: 26 },
			{ x: 19, y: 34 }, // curling inward from +25!
		];
		const proj = projectFullArchToConvexEnvelope({
			pts: hookedPts,
			headFrame: createArchHeadFrame(0, 0, 0, false),
			anteriorSignY: -1,
			fovMinX: -60,
			fovMaxX: 60,
			fovMinY: -60,
			fovMaxY: 60,
		});
		const apex = proj[6]!;
		let maxInwardDropMm = 0;
		let maxTangentDeg = 0;
		for (const indices of [
			[6, 5, 4, 3, 2, 1, 0],
			[6, 7, 8, 9, 10, 11, 12],
		] as const) {
			let peakU = 0;
			for (let k = 1; k < indices.length; k++) {
				const prev = proj[indices[k - 1]!]!;
				const cur = proj[indices[k]!]!;
				const u = Math.abs(cur.x - apex.x);
				if (u < peakU) maxInwardDropMm = Math.max(maxInwardDropMm, peakU - u);
				peakU = Math.max(peakU, u);
				const du = Math.abs(cur.x - apex.x) - Math.abs(prev.x - apex.x);
				const dy = cur.y - prev.y;
				if (dy > 0.5) {
					const tanDeg = (Math.atan2(dy, du) * 180) / Math.PI;
					if (tanDeg > maxTangentDeg) maxTangentDeg = tanDeg;
				}
			}
		}
		assert.ok(maxInwardDropMm <= 1.0, `Posterior wings must NOT curl inward into a circle (maxInwardDropMm=${maxInwardDropMm.toFixed(2)})`);
		assert.ok(maxTangentDeg <= 100.0, `Wing tangent must stay <= 100 deg from anterior horizontal (got ${maxTangentDeg.toFixed(1)} deg)`);
		// Concave palatal hook at index 3 (x=-15) must be lifted outward onto convex envelope (x <= -18.5)
		assert.ok(proj[3]!.x <= -18.5, `Inward concave hook at premolar must be lifted convexly (got x=${proj[3]!.x.toFixed(2)})`);

		// 2. End-to-end synthetic volume with unilateral edentulous gap + strong palatal metal glare blob:
		//    arch MUST stay convex (maxInwardDrop <= 1.0 mm, maxTangent <= 100 deg) and NOT dive into palate!
		const { vol } = makeArchVolume({ wMm: 120, apMm: 120, zMm: 60, voxelMm: 0.8 });
		// Carve unilateral right premolar edentulous gap (x > 10, y in [-22, -6]) and inject palatal metal blob at (8, -6)
		const vd = vol.data!;
		const { width, height, depth } = vol.dimensions;
		for (let z = 0; z < depth; z++) {
			for (let y = 0; y < height; y++) {
				const wy = vol.originMm.y + y * vol.spacingMm.y;
				for (let x = 0; x < width; x++) {
					const wx = vol.originMm.x + x * vol.spacingMm.x;
					if (wx >= 12 && wx <= 30 && wy >= -18 && wy <= -4) {
						vd[z * width * height + y * width + x] = -800;
					}
				}
			}
		}
		paintSphere(vol, 6, -4, 0, 5.0, 5.0, 5.0, 6800);
		const det = autoDetectDentalArch(vol, "mandible", 12.0, 2.0);
		const dPts = det.anchors.map((a) => a.positionMm);
		const midIdx = Math.floor(dPts.length / 2);
		const midPt = dPts[midIdx]!;
		let endInwardDrop = 0;
		for (const side of [
			Array.from({ length: midIdx + 1 }, (_, k) => midIdx - k),
			Array.from({ length: dPts.length - midIdx }, (_, k) => midIdx + k),
		]) {
			let peakU = 0;
			for (let k = 1; k < side.length; k++) {
				const p = dPts[side[k]!]!;
				const u = Math.abs(p.x - midPt.x);
				if (u < peakU) endInwardDrop = Math.max(endInwardDrop, peakU - u);
				peakU = Math.max(peakU, u);
			}
		}
		assert.ok(endInwardDrop <= 1.2, `End-to-end arch under unilateral edentulism + palatal metal must stay convex (drop=${endInwardDrop.toFixed(2)}mm)`);
	});
});

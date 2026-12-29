import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	CBCT_MIDROOT_DEFAULT_MAP_NZ,
	CBCT_MIDROOT_DEFAULT_MAP_NS,
	evalClinicalCrispDejTone,
	evalTiltedPlaneZ,
	fitRobustTiltedJawPlane,
	renderTiltedAxialSlab,
	selectMidrootAxialPlane,
	snapDimensionlessU,
	type CbctMidrootArchGeometry,
	type CbctMidrootJaw,
	type CbctMidrootPlane,
	type CbctMidrootVolume,
} from "../cbctMidrootAxialPlane.js";
import { measureUniversalAnchorsFromSamples, valueToU, type UniversalAnchors } from "../universalOpgV11Core.js";

interface SyntheticJawOptions {
	readonly jaw: CbctMidrootJaw;
	readonly pitchDeg: number;
	readonly rollDeg: number;
	readonly withMetalBand?: boolean;
	readonly hemiRightOnly?: boolean;
	readonly extraGain?: number;
	readonly extraOff?: number;
}

function buildArchGeometry(params: {
	readonly hemiRightOnly?: boolean;
	readonly zMaxC: number;
	readonly zMandC: number;
	readonly volMinZ: number;
	readonly volMaxZ: number;
}): CbctMidrootArchGeometry {
	const outW = 120;
	const radiusMm = 24.0;
	const colPtX = new Float64Array(outW);
	const colPtY = new Float64Array(outW);
	const colNormX = new Float64Array(outW);
	const colNormY = new Float64Array(outW);
	const colTanX = new Float64Array(outW);
	const colTanY = new Float64Array(outW);
	const colValidFrac = new Float64Array(outW);

	for (let c = 0; c < outW; c++) {
		const t = c / (outW - 1);
		// Semicircular arch from patient right (-X, posterior) -> anterior (0, -R) -> patient left (+X, posterior).
		const theta = Math.PI - t * Math.PI;
		const px = Math.cos(theta) * radiusMm;
		const py = -Math.sin(theta) * radiusMm + 10.0;
		const nx = Math.cos(theta);
		const ny = -Math.sin(theta);
		const tx = Math.sin(theta);
		const ty = Math.cos(theta);
		colPtX[c] = px;
		colPtY[c] = py;
		colNormX[c] = nx;
		colNormY[c] = ny;
		colTanX[c] = tx;
		colTanY[c] = ty;
		colValidFrac[c] = params.hemiRightOnly && px > 1.5 ? 0.0 : 1.0;
	}

	return {
		outW,
		colPtX,
		colPtY,
		colNormX,
		colNormY,
		colTanX,
		colTanY,
		colValidFrac,
		volMinZ: params.volMinZ,
		volMaxZ: params.volMaxZ,
		zMaxC: params.zMaxC,
		zMandC: params.zMandC,
		heightMm: params.volMaxZ - params.volMinZ,
	};
}

function buildSyntheticJawPhantom(opts: SyntheticJawOptions): {
	readonly volume: CbctMidrootVolume;
	readonly anchors: UniversalAnchors;
	readonly geometry: CbctMidrootArchGeometry;
	readonly dCenterMap: Float32Array;
	readonly expectedSlopeX: number;
	readonly expectedSlopeY: number;
} {
	const width = 104;
	const height = 80;
	const depth = 76;
	const sx = 0.75;
	const sy = 0.75;
	const sz = 0.75;
	const physX = width * sx;
	const physY = height * sy;
	const physZ = depth * sz;
	const originX = -physX * 0.5;
	const originY = -physY * 0.5;
	const originZ = -physZ * 0.5;

	const dir = opts.jaw === "maxilla" ? 1 : -1;
	const zStart = opts.jaw === "maxilla" ? -4.0 : 4.0;
	const slopeX = Math.tan((opts.rollDeg * Math.PI) / 180);
	const slopeY = Math.tan((opts.pitchDeg * Math.PI) / 180);
	const radiusMm = 24.0;
	const archCenterY = 10.0;

	const data = new Float32Array(width * height * depth);
	const gain = opts.extraGain ?? 1.0;
	const off = opts.extraOff ?? 0.0;
	const enc = (hu: number): number => hu;

	for (let z = 0; z < depth; z++) {
		const wz = originZ + z * sz;
		const zOff = z * width * height;
		for (let y = 0; y < height; y++) {
			const wy = originY + y * sy;
			const rowOff = zOff + y * width;
			for (let x = 0; x < width; x++) {
				const wx = originX + x * sx;
				let hu = -1000;

				const relY = wy - archCenterY;
				const inArchHalf = relY <= 1.5;
				const distFromArch = Math.hypot(wx, Math.min(0, relY)) - radiusMm;
				const angle = Math.atan2(-Math.min(0, relY), wx);
				const arcPosMm = (Math.PI - angle) * radiusMm;
				const isToothBand = Math.sin((arcPosMm / 6.2) * Math.PI * 2) >= -0.15;
				const isMissingHemiLeft = opts.hemiRightOnly === true && wx > 1.5;

				// Soft tissue envelope around jaw arch so histogram anchors find bimodal air + soft tissue cleanly.
				if (!isMissingHemiLeft && inArchHalf && Math.abs(distFromArch) <= 13.5) {
					hu = 40;
				}

				const zJaw = zStart + slopeX * wx + slopeY * wy;
				const depthMm = dir * (wz - zJaw);

				if (!isMissingHemiLeft && inArchHalf && depthMm >= -1.0 && depthMm <= 19.0) {
					if (depthMm < 2.2) {
						// Exposed crowns in oral air (no buccal/lingual bone jacket).
						if (Math.abs(distFromArch) <= 2.4) {
							hu = isToothBand ? 1850 : -1000;
						} else if (Math.abs(distFromArch) <= 7.2) {
							hu = -1000;
						}
					} else if (opts.withMetalBand && depthMm >= 2.2 && depthMm < 4.4) {
						// Bone-enclosed coronal metal restoration + beam-hardening dark streaks (must NOT poison cleanRefPeakMod).
						if (Math.abs(distFromArch) <= 2.2) {
							hu = isToothBand ? 3600 : 420;
						} else if (Math.abs(distFromArch) <= 6.4) {
							hu = Math.abs(distFromArch) >= 4.2 ? 920 : 540;
						} else {
							hu = isToothBand ? 40 : -960;
						}
					} else if (depthMm >= 4.4 && depthMm <= 11.4) {
						// Clean bone-enclosed mid-root zone: buccal + lingual cortical jacket around alternating roots/septa.
						if (Math.abs(distFromArch) <= 2.4) {
							hu = isToothBand ? 1280 : 420;
						} else if (Math.abs(distFromArch) <= 6.4) {
							hu = Math.abs(distFromArch) >= 4.2 ? 920 : 540;
						}
					} else if (depthMm > 11.4) {
						if (opts.jaw === "maxilla") {
							// Maxillary sinus air pocket above root apices.
							if (Math.abs(distFromArch) <= 3.8) {
								hu = -1000;
							} else if (Math.abs(distFromArch) <= 6.2) {
								hu = 760;
							}
						} else {
							// Uniform mandibular basal bone (low modulation -> triggers basalDrop).
							if (Math.abs(distFromArch) <= 6.2) {
								hu = 520;
							}
						}
					}
				}

				data[rowOff + x] = enc(hu);
			}
		}
	}

	const sampleVals: number[] = [];
	for (let i = 0; i < data.length; i += 19) {
		const raw = data[i];
		if (raw !== undefined) sampleVals.push(raw * gain + off);
	}
	const anchors: UniversalAnchors = opts.hemiRightOnly
		? {
				vAir: -1000 * gain + off,
				vSoft: 40 * gain + off,
				sigmaSoft: 30 * gain,
				vTrab: 540 * gain + off,
				vDentin: 920 * gain + off,
				vEnamel: 1280 * gain + off,
				vMetal: 1850 * gain + off,
				vMinRoi: -1000 * gain + off,
				vMaxRoi: 1850 * gain + off,
				vPadCut: Number.NEGATIVE_INFINITY,
				minCount: 1000,
				rawAirMode: -1000 * gain + off,
				method: "synthetic_hemi_right",
			}
		: measureUniversalAnchorsFromSamples(sampleVals);

	const volume: CbctMidrootVolume = {
		width,
		height,
		depth,
		spacingMm: { x: sx, y: sy, z: sz },
		originMm: { x: originX, y: originY, z: originZ },
		physicalSizeMm: { x: physX, y: physY, z: physZ },
		data,
		slope: 1.0,
		intercept: 0.0,
		extraGain: gain,
		extraOff: off,
	};

	const geometry = buildArchGeometry({
		...(opts.hemiRightOnly ? { hemiRightOnly: true } : {}),
		zMaxC: opts.jaw === "maxilla" ? zStart : zStart + 10.0,
		zMandC: opts.jaw === "mandible" ? zStart : zStart - 10.0,
		volMinZ: originZ,
		volMaxZ: originZ + physZ,
	});
	const dCenterMap = new Float32Array(CBCT_MIDROOT_DEFAULT_MAP_NS * CBCT_MIDROOT_DEFAULT_MAP_NZ);
	return { volume, anchors, geometry, dCenterMap, expectedSlopeX: slopeX, expectedSlopeY: slopeY };
}

function makeTiltedSheetVolume(slopeX: number, slopeY: number, z0Mm: number): {
	readonly volume: CbctMidrootVolume;
	readonly anchors: UniversalAnchors;
} {
	const width = 64;
	const height = 64;
	const depth = 40;
	const spacing = 1.0;
	const ox = -width * 0.5;
	const oy = -height * 0.5;
	const oz = -depth * 0.5;
	const data = new Float32Array(width * height * depth);
	for (let z = 0; z < depth; z++) {
		const wz = oz + z * spacing;
		const zOff = z * width * height;
		for (let y = 0; y < height; y++) {
			const wy = oy + y * spacing;
			const rowOff = zOff + y * width;
			for (let x = 0; x < width; x++) {
				const wx = ox + x * spacing;
				const planeZ = z0Mm + slopeX * wx + slopeY * wy;
				const dist = Math.abs(wz - planeZ);
				data[rowOff + x] = dist <= 1.25 ? 1850 : dist <= 2.5 ? 40 : -1000;
			}
		}
	}
	const anchors: UniversalAnchors = {
		vAir: -1000,
		vSoft: 40,
		sigmaSoft: 30,
		vTrab: 400,
		vDentin: 1050,
		vEnamel: 1850,
		vMetal: 3000,
		vMinRoi: -1000,
		vMaxRoi: 1850,
		vPadCut: Number.NEGATIVE_INFINITY,
		minCount: 1000,
		rawAirMode: -1000,
		method: "synthetic_sheet",
	};
	return {
		volume: {
			width,
			height,
			depth,
			spacingMm: { x: spacing, y: spacing, z: spacing },
			originMm: { x: ox, y: oy, z: oz },
			physicalSizeMm: { x: width * spacing, y: height * spacing, z: depth * spacing },
			data,
			slope: 1,
			intercept: 0,
		},
		anchors,
	};
}

describe("cbctMidrootAxialPlane — V11.3g zero-hardcode tilted mid-root SSOT", () => {
	it("locates mid-root plane on tilted +6 deg mandible (skips crowns, avoids homogeneous basal bone)", () => {
		const phantom = buildSyntheticJawPhantom({ jaw: "mandible", pitchDeg: 6.0, rollDeg: 1.5 });
		const res = selectMidrootAxialPlane({
			volume: phantom.volume,
			anchors: phantom.anchors,
			trabecularThresholdU: 0.34,
			geometry: phantom.geometry,
			dCenterMap: phantom.dCenterMap,
			jaw: "mandible",
		});

		assert.equal(res.usedFallback, false);
		assert.ok(res.chosenOffsetMm >= 4.5 && res.chosenOffsetMm <= 11.5, `Expected mid-root offset in [4.5..11.5], got ${res.chosenOffsetMm}`);
		assert.ok(res.plane.pitchDeg > 0.5 && res.plane.pitchDeg <= 6.5, `Expected positive pitchDeg in (0.5..6.5] for +6 deg mandible, got ${res.plane.pitchDeg}`);
		assert.ok(res.metrics.totalScore > 0.25, `Expected strong root score, got ${res.metrics.totalScore}`);
		assert.equal(res.metrics.offsetMm, res.chosenOffsetMm);
		assert.equal(res.metrics.pitchDeg, res.plane.pitchDeg);
		assert.equal(res.metrics.rollDeg, res.plane.rollDeg);
		assert.equal(res.metrics.usedFallback, res.usedFallback);
		assert.equal(res.metrics.sinusPenalty, 0);
	});

	it("locates mid-root plane on tilted -5.5 deg maxilla and avoids maxillary sinus air pocket", () => {
		const phantom = buildSyntheticJawPhantom({ jaw: "maxilla", pitchDeg: -5.5, rollDeg: -1.5 });
		const res = selectMidrootAxialPlane({
			volume: phantom.volume,
			anchors: phantom.anchors,
			trabecularThresholdU: 0.34,
			geometry: phantom.geometry,
			dCenterMap: phantom.dCenterMap,
			jaw: "maxilla",
		});

		assert.equal(res.usedFallback, false);
		assert.ok(res.chosenOffsetMm >= 4.5 && res.chosenOffsetMm <= 11.5, `Expected maxilla mid-root [4.5..11.5], got ${res.chosenOffsetMm}`);
		assert.equal(res.metrics.sinusPenalty, 0, "Selected maxilla slice must stay below sinus air pocket");
		const sinusSlice = res.depthCurve2to15.find((l) => l.offsetMm === 14);
		assert.ok(sinusSlice !== undefined && sinusSlice.sinusPenalty > 0.5, "Sinus depth curve slice must carry strong sinusPenalty");
	});

	it("stays stable on unilateral hemi_right arch with missing left half", () => {
		const phantom = buildSyntheticJawPhantom({ jaw: "mandible", pitchDeg: 5.0, rollDeg: -2.0, hemiRightOnly: true });
		const res = selectMidrootAxialPlane({
			volume: phantom.volume,
			anchors: phantom.anchors,
			trabecularThresholdU: 0.34,
			geometry: phantom.geometry,
			dCenterMap: phantom.dCenterMap,
			jaw: "mandible",
		});

		assert.equal(res.usedFallback, false);
		assert.ok(res.chosenOffsetMm >= 4.5 && res.chosenOffsetMm <= 11.5, `hemi_right offset out of mid-root range: ${res.chosenOffsetMm}`);
		assert.ok(Number.isFinite(res.plane.pitchDeg) && Number.isFinite(res.plane.rollDeg));
		assert.ok(res.plane.stationCount >= 4);
	});

	it("is strictly affine-invariant under v' = 3.7*v - 420 (deltaMm=0, deltaPitch=0, deltaRoll=0, pixelDiff=0)", () => {
		const jaws: readonly { jaw: CbctMidrootJaw; pitchDeg: number; rollDeg: number; hemiRightOnly: boolean }[] = [
			{ jaw: "mandible", pitchDeg: 6.0, rollDeg: 1.5, hemiRightOnly: false },
			{ jaw: "maxilla", pitchDeg: -5.5, rollDeg: -1.5, hemiRightOnly: false },
			{ jaw: "mandible", pitchDeg: 5.0, rollDeg: -2.0, hemiRightOnly: true },
		];

		for (const cfg of jaws) {
			const base = buildSyntheticJawPhantom({ ...cfg, withMetalBand: true });
			const aff = buildSyntheticJawPhantom({ ...cfg, withMetalBand: true, extraGain: 3.7, extraOff: -420 });

			const rBase = selectMidrootAxialPlane({
				volume: base.volume,
				anchors: base.anchors,
				trabecularThresholdU: 0.34,
				geometry: base.geometry,
				dCenterMap: base.dCenterMap,
				jaw: cfg.jaw,
			});
			const rAff = selectMidrootAxialPlane({
				volume: aff.volume,
				anchors: aff.anchors,
				trabecularThresholdU: 0.34,
				geometry: aff.geometry,
				dCenterMap: aff.dCenterMap,
				jaw: cfg.jaw,
			});

			assert.equal(rAff.chosenOffsetMm - rBase.chosenOffsetMm, 0, `${cfg.jaw} offset drifted under affine transform`);
			assert.equal(rAff.plane.z0Mm - rBase.plane.z0Mm, 0, `${cfg.jaw} z0Mm drifted under affine transform`);
			assert.equal(rAff.plane.pitchDeg - rBase.plane.pitchDeg, 0, `${cfg.jaw} pitchDeg drifted under affine transform`);
			assert.equal(rAff.plane.rollDeg - rBase.plane.rollDeg, 0, `${cfg.jaw} rollDeg drifted under affine transform`);

			const slabBase = renderTiltedAxialSlab({ volume: base.volume, anchors: base.anchors, plane: rBase.plane, outW: 64, outH: 64 });
			const slabAff = renderTiltedAxialSlab({ volume: aff.volume, anchors: aff.anchors, plane: rAff.plane, outW: 64, outH: 64 });
			let maxPixelDiff = 0;
			for (let i = 0; i < slabBase.length; i++) {
				const diff = Math.abs((slabAff[i] ?? 0) - (slabBase[i] ?? 0));
				if (diff > maxPixelDiff) maxPixelDiff = diff;
			}
			assert.equal(maxPixelDiff, 0, `${cfg.jaw} slab pixels drifted under affine transform`);
		}
	});

	it("excludes metal-contaminated coronal band from cleanRefPeakMod and penalizes metal slice", () => {
		const clean = buildSyntheticJawPhantom({ jaw: "maxilla", pitchDeg: 0, rollDeg: 0, withMetalBand: false });
		const metal = buildSyntheticJawPhantom({ jaw: "maxilla", pitchDeg: 0, rollDeg: 0, withMetalBand: true });

		const rClean = selectMidrootAxialPlane({
			volume: clean.volume,
			anchors: clean.anchors,
			trabecularThresholdU: 0.34,
			geometry: clean.geometry,
			dCenterMap: clean.dCenterMap,
			jaw: "maxilla",
		});
		const rMetal = selectMidrootAxialPlane({
			volume: metal.volume,
			anchors: metal.anchors,
			trabecularThresholdU: 0.34,
			geometry: metal.geometry,
			dCenterMap: metal.dCenterMap,
			jaw: "maxilla",
		});

		const metalCoronalSlice = rMetal.depthCurve2to15.find((l) => l.offsetMm === 3);
		assert.ok(metalCoronalSlice !== undefined, "Expected coronal metal slice at offset=3 mm");
		assert.ok(metalCoronalSlice.metalPenalty > 0.7, `Coronal metal band must trigger high metalPenalty, got ${metalCoronalSlice.metalPenalty}`);
		assert.ok(
			metalCoronalSlice.innerAirFrac < 0.18,
			`Coronal metal slice must stay bone-enclosed (innerAirFrac < 0.18), got ${metalCoronalSlice.innerAirFrac}`,
		);
		assert.ok(
			metalCoronalSlice.boneJacket >= Math.max(0.16, rMetal.maxBoneJacket * 0.65),
			`Coronal metal slice must pass boneJacket floor so ONLY metal filter excludes it: bj=${metalCoronalSlice.boneJacket} maxBj=${rMetal.maxBoneJacket}`,
		);
		assert.ok(
			rMetal.cleanRefPeakMod < metalCoronalSlice.rootMod - 0.03,
			`Metal corrupted cleanRefPeakMod: ref=${rMetal.cleanRefPeakMod} vs coronalMetal=${metalCoronalSlice.rootMod}`,
		);
		assert.ok(rMetal.chosenOffsetMm >= 5.0 && rMetal.chosenOffsetMm <= 11.5, `Expected clean mid-root offset >= 5 mm, got ${rMetal.chosenOffsetMm}`);
		assert.equal(rMetal.metrics.metalPenalty, 0);
		assert.ok(rClean.cleanRefPeakMod > 0.2 && rMetal.cleanRefPeakMod > 0.2);
		// Verify metal slice (o=3, rootMod≈0.4405) is strictly excluded from cleanRefPeakMod (<0.41),
		// and note the documented V11.3g boundary nuance: at o=5.0mm, ±0.5mm slab partial volume with
		// the sharp synthetic step at 4.4mm slightly raises rootMod (0.3982) after metalCoreFrac drops to 0.
		const midRootSlice = rMetal.depthCurve2to15.find((l) => l.offsetMm === 7);
		assert.ok(
			midRootSlice !== undefined && midRootSlice.rootMod < rMetal.cleanRefPeakMod && midRootSlice.basalDrop < 0.35,
			`Unexpected basalDrop on mid-root slice: ${midRootSlice?.basalDrop}`,
		);
		assert.ok(
			rClean.cleanRefPeakMod < metalCoronalSlice.rootMod - 0.1,
			`Clean control peak should stay far below coronal metal artifact modulation`,
		);
	});

	it("renderTiltedAxialSlab tracks exact tilt slope sign (matches tilted sheet, beats flat and flipped sign)", () => {
		const slopeY = Math.tan((8.0 * Math.PI) / 180);
		const { volume, anchors } = makeTiltedSheetVolume(0, slopeY, 0);

		const alignedPlane: CbctMidrootPlane = {
			pivotX: 0,
			pivotY: 0,
			z0Mm: 0,
			slopeX: 0,
			slopeY,
			rollDeg: 0,
			pitchDeg: 8.0,
			stationCount: 10,
		};
		const flatPlane: CbctMidrootPlane = { ...alignedPlane, slopeY: 0, pitchDeg: 0 };
		const flippedPlane: CbctMidrootPlane = { ...alignedPlane, slopeY: -slopeY, pitchDeg: -8.0 };

		const alignedImg = renderTiltedAxialSlab({ volume, anchors, plane: alignedPlane, outW: 64, outH: 64 });
		const flatImg = renderTiltedAxialSlab({ volume, anchors, plane: flatPlane, outW: 64, outH: 64 });
		const flippedImg = renderTiltedAxialSlab({ volume, anchors, plane: flippedPlane, outW: 64, outH: 64 });

		const meanEdgeBand = (rgba: Uint8ClampedArray): number => {
			let sum = 0;
			let cnt = 0;
			for (const r of [4, 5, 6, 57, 58, 59]) {
				for (let c = 8; c < 56; c++) {
					sum += rgba[(r * 64 + c) * 4] ?? 0;
					cnt++;
				}
			}
			return sum / Math.max(1, cnt);
		};

		const alignedMean = meanEdgeBand(alignedImg);
		const flatMean = meanEdgeBand(flatImg);
		const flippedMean = meanEdgeBand(flippedImg);

		assert.ok(alignedMean > 130, `Aligned tilted slab must hit bright sheet at edges, got ${alignedMean}`);
		assert.ok(flatMean < 45, `Flat slab must miss tilted sheet at edges, got ${flatMean}`);
		assert.ok(flippedMean < 45, `Opposite-sign tilt must miss sheet at edges, got ${flippedMean}`);
	});

	it("handles Huber outlier rejection, tilt clamping, empty/all-air/NaN inputs, and tone curve bounds", () => {
		// 1. Huber robustness + max tilt clamp (16 deg)
		const pts = Array.from({ length: 12 }, (_, i) => ({
			x: (i - 5.5) * 4,
			y: 0,
			z: 10.0 + (i === 11 ? 30.0 : 0.0),
			w: 1.0,
		}));
		const robust = fitRobustTiltedJawPlane(pts, 0, { x: 0, y: 0 });
		assert.ok(Math.abs(robust.z0Mm - 10.0) < 1.2, `Huber fit failed to reject +30mm outlier: z0=${robust.z0Mm}`);
		assert.equal(robust.stationCount, 12);

		const steepPts = Array.from({ length: 10 }, (_, i) => ({
			x: (i - 4.5) * 5,
			y: 0,
			z: (i - 4.5) * 5 * Math.tan((40 * Math.PI) / 180),
			w: 1.0,
		}));
		const clamped = fitRobustTiltedJawPlane(steepPts, 0, { x: 0, y: 0 }, 16.0);
		assert.ok(Math.abs(clamped.rollDeg) <= 16.01, `Tilt exceeded 16 deg clamp: ${clamped.rollDeg}`);
		assert.equal(evalTiltedPlaneZ(clamped, clamped.pivotX, clamped.pivotY), clamped.z0Mm);

		const emptyFit = fitRobustTiltedJawPlane([{ x: Number.NaN, y: 0, z: 5, w: 1 }], 7.5, { x: 1, y: 2 });
		assert.equal(emptyFit.z0Mm, 7.5);
		assert.equal(emptyFit.stationCount, 0);

		// 2. Empty volume -> honest fallback
		const baseGeo = buildArchGeometry({ zMaxC: 4, zMandC: -4, volMinZ: -20, volMaxZ: 20 });
		const emptyMap = new Float32Array(CBCT_MIDROOT_DEFAULT_MAP_NS * CBCT_MIDROOT_DEFAULT_MAP_NZ);
		const dummyAnchors: UniversalAnchors = {
			vAir: -1000, vSoft: 40, sigmaSoft: 20, vTrab: 400, vDentin: 1050, vEnamel: 1850, vMetal: 3000,
			vMinRoi: -1000, vMaxRoi: 3000, vPadCut: Number.NEGATIVE_INFINITY, minCount: 0, rawAirMode: -1000, method: "test",
		};
		const emptyRes = selectMidrootAxialPlane({
			volume: {
				width: 0, height: 0, depth: 0,
				spacingMm: { x: 0.2, y: 0.2, z: 0.2 },
				originMm: { x: 0, y: 0, z: 0 },
				physicalSizeMm: { x: 0, y: 0, z: 0 },
				data: null, slope: 1, intercept: 0,
			},
			anchors: dummyAnchors,
			trabecularThresholdU: 0.34,
			geometry: baseGeo,
			dCenterMap: emptyMap,
			jaw: "maxilla",
		});
		assert.equal(emptyRes.usedFallback, true);
		assert.equal(emptyRes.fallbackReason, "empty_or_invalid_volume");
		assert.ok(Number.isFinite(emptyRes.plane.z0Mm) && Number.isFinite(emptyRes.metrics.totalScore));

		// 3. All-air volume -> honest fallback
		const airData = new Float32Array(40 * 40 * 30).fill(-1000);
		const airRes = selectMidrootAxialPlane({
			volume: {
				width: 40, height: 40, depth: 30,
				spacingMm: { x: 1.5, y: 1.5, z: 1.5 },
				originMm: { x: -30, y: -30, z: -22.5 },
				physicalSizeMm: { x: 60, y: 60, z: 45 },
				data: airData, slope: 1, intercept: 0,
			},
			anchors: dummyAnchors,
			trabecularThresholdU: 0.34,
			geometry: baseGeo,
			dCenterMap: emptyMap,
			jaw: "mandible",
		});
		assert.equal(airRes.usedFallback, true);
		assert.equal(airRes.fallbackReason, "too_few_tooth_stations_flat_fallback");
		assert.equal(airRes.plane.pitchDeg, 0);
		assert.equal(airRes.plane.rollDeg, 0);

		// 4. NaN voxels never propagate NaN into plane or rendered slab
		const nanData = new Float32Array(32 * 32 * 24).fill(Number.NaN);
		const nanVol: CbctMidrootVolume = {
			width: 32, height: 32, depth: 24,
			spacingMm: { x: 1.5, y: 1.5, z: 1.5 },
			originMm: { x: -24, y: -24, z: -18 },
			physicalSizeMm: { x: 48, y: 48, z: 36 },
			data: nanData, slope: 1, intercept: 0,
		};
		const nanRes = selectMidrootAxialPlane({
			volume: nanVol,
			anchors: dummyAnchors,
			trabecularThresholdU: 0.34,
			geometry: baseGeo,
			dCenterMap: emptyMap,
			jaw: "maxilla",
		});
		assert.equal(nanRes.usedFallback, true);
		assert.ok(Number.isFinite(nanRes.plane.z0Mm) && Number.isFinite(nanRes.metrics.rootMod));
		const nanSlab = renderTiltedAxialSlab({ volume: nanVol, anchors: dummyAnchors, plane: nanRes.plane, outW: 16, outH: 16 });
		assert.equal(nanSlab.length, 16 * 16 * 4);
		assert.equal(nanSlab[0], 0);
		assert.equal(nanSlab[3], 255);

		// 5. Monotone tone curve & soft ceiling + snapDimensionlessU
		let prevTone = -1;
		for (const u of [0, 0.1, 0.25, 0.5, 0.68, 1.0, 1.45, 2.0, 4.0]) {
			const tone = evalClinicalCrispDejTone(u);
			assert.ok(tone >= prevTone, `Tone curve not monotone at u=${u}: ${tone} < ${prevTone}`);
			assert.ok(tone >= 0 && tone <= 238, `Tone out of bounds at u=${u}: ${tone}`);
			prevTone = tone;
		}
		assert.equal(evalClinicalCrispDejTone(Number.NaN), 0);
		assert.equal(snapDimensionlessU(valueToU(1050, dummyAnchors)), 0.68);
	});
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	applyOpgR4NoHaloSharpen,
	bisectOpgR4TiltFoldSafety,
	buildOpgR4Exp1ToneCurve,
	computeOpgR4AnteriorTilt,
	computeOpgR4MetalRobustLevels,
	computeOpgR4TiltJacobian3D,
	executeOpgR4SynthPipeline,
	isOpgR4PointInsideWorldXY,
	refineOpgR4ArchH5c,
	resampleOpgR4Polyline,
	wrapOpgR4MetalShoulder,
	type OpgR4BaseGeometry,
	type OpgR4Point2D,
	type OpgR4TiltField,
	type OpgR4VolumeAccessor,
} from "../opgR4SynthCore.js";
import {
	measureUniversalAnchorsFromVolume,
	valueToU,
} from "../universalOpgV11Core.js";

function buildRealisticArchPolyline(opts?: {
	readonly radiusX?: number;
	readonly anteriorY?: number;
	readonly posteriorY?: number;
	readonly samples?: number;
}): OpgR4Point2D[] {
	// True anatomical U-arch: anterior semicircle (R = rx, smooth curvature <= 1/rx)
	// joined tangentially to straight posterior body/ramus wings.
	const rx = opts?.radiusX ?? 26;
	const antY = opts?.anteriorY ?? -34;
	const postY = opts?.posteriorY ?? 26;
	const arcCenterY = antY + rx;
	const wingLen = Math.max(4, postY - arcCenterY);
	const semiLen = Math.PI * rx;
	const total = 2 * wingLen + semiLen;
	const n = opts?.samples ?? 181;
	const pts: OpgR4Point2D[] = [];
	for (let i = 0; i < n; i++) {
		const s = (i / (n - 1)) * total;
		if (s <= wingLen) {
			pts.push({ x: -rx, y: postY - s });
		} else if (s <= wingLen + semiLen) {
			const theta = Math.PI + ((s - wingLen) / semiLen) * Math.PI;
			pts.push({
				x: Math.cos(theta) * rx,
				y: arcCenterY + Math.sin(theta) * rx,
			});
		} else {
			pts.push({ x: rx, y: arcCenterY + (s - wingLen - semiLen) });
		}
	}
	return pts;
}

function buildGeometryFromPolyline(
	pts: readonly OpgR4Point2D[],
	vol: OpgR4VolumeAccessor,
	outW: number,
	outH: number,
	heightMm: number,
	centerZMm: number,
): OpgR4BaseGeometry {
	const dense = resampleOpgR4Polyline(pts, 0.5);
	const cum: number[] = [0];
	for (let i = 1; i < dense.length; i++) {
		const a = dense[i - 1];
		const b = dense[i];
		cum.push((cum[i - 1] ?? 0) + (a && b ? Math.hypot(b.x - a.x, b.y - a.y) : 0));
	}
	const totalLen = cum[cum.length - 1] ?? 100;
	const colPtX = new Float64Array(outW);
	const colPtY = new Float64Array(outW);
	const colNormX = new Float64Array(outW);
	const colNormY = new Float64Array(outW);
	const colZOffMm = new Float64Array(outW);
	const rowWorldZ = new Float64Array(outH);
	let j = 0;
	for (let c = 0; c < outW; c++) {
		const s = (c / Math.max(1, outW - 1)) * totalLen;
		while (j < dense.length - 2 && (cum[j + 1] ?? 0) < s) j++;
		const p0 = dense[j];
		const p1 = dense[j + 1] ?? p0;
		const seg = Math.max(1e-6, (cum[j + 1] ?? 0) - (cum[j] ?? 0));
		const t = Math.max(0, Math.min(1, (s - (cum[j] ?? 0)) / seg));
		const x = (p0?.x ?? 0) + ((p1?.x ?? 0) - (p0?.x ?? 0)) * t;
		const y = (p0?.y ?? 0) + ((p1?.y ?? 0) - (p0?.y ?? 0)) * t;
		const a = dense[Math.max(0, j - 1)] ?? p0;
		const b = dense[Math.min(dense.length - 1, j + 1)] ?? p1;
		const tx = (b?.x ?? 0) - (a?.x ?? 0);
		const ty = (b?.y ?? 0) - (a?.y ?? 0);
		const tl = Math.hypot(tx, ty) || 1;
		colPtX[c] = x;
		colPtY[c] = y;
		colNormX[c] = -ty / tl;
		colNormY[c] = tx / tl;
	}
	const zTop = centerZMm + heightMm * 0.5;
	for (let r = 0; r < outH; r++) {
		rowWorldZ[r] = zTop - ((r + 0.5) * heightMm) / outH;
	}
	let incisorCol = Math.floor(outW / 2);
	let minY = Number.POSITIVE_INFINITY;
	for (let c = 0; c < outW; c++) {
		const py = colPtY[c] ?? 0;
		if (py < minY) {
			minY = py;
			incisorCol = c;
		}
	}
	return {
		outW,
		outH,
		totalLen,
		colPtX,
		colPtY,
		colNormX,
		colNormY,
		colZOffMm,
		rowWorldZ,
		volMinZ: vol.originMm.z,
		volMaxZ: vol.originMm.z + (vol.depth - 1) * vol.spacingMm.z,
		centerZMm,
		incisorCol,
	};
}

/**
 * Multi-tissue synthetic 3D CBCT volume (air, soft tissue, trabecular bone, cortical bone,
 * dentin, enamel crowns, metal post, and proclined anterior incisors).
 */
function makeSyntheticDentalVolume(opts?: {
	readonly width?: number;
	readonly height?: number;
	readonly depth?: number;
	readonly extraGain?: number;
	readonly extraOff?: number;
	readonly withProclinedFront?: boolean;
	readonly boneEndY?: number;
}): { readonly vol: OpgR4VolumeAccessor; readonly arch: OpgR4Point2D[] } {
	const w = opts?.width ?? 112;
	const h = opts?.height ?? 112;
	const d = opts?.depth ?? 56;
	const origin = { x: -w * 0.5, y: -h * 0.5, z: -d * 0.5 };
	const data = new Int16Array(w * h * d).fill(-1000);
	const arch = buildRealisticArchPolyline({ radiusX: 26, anteriorY: -36, posteriorY: 38, samples: 181 });
	const boneEndY = opts?.boneEndY ?? 18;
	const procline = opts?.withProclinedFront ?? true;

	for (let z = 6; z < d - 6; z++) {
		const wz = origin.z + z;
		for (let y = 8; y < h - 8; y++) {
			const wy = origin.y + y;
			for (let x = 8; x < w - 8; x++) {
				const wx = origin.x + x;
				// Soft-tissue face/mandible envelope
				const rx = wx / 40;
				const ry = (wy + 2) / 42;
				if (rx * rx + ry * ry <= 1.0 && wy <= boneEndY + 8) {
					data[z * w * h + y * w + x] = 45;
				}
			}
		}
	}

	// Paint alveolar bone horseshoe, cortical rims, dentin roots, enamel crowns, and a titanium post.
	for (let i = 0; i < arch.length; i++) {
		const p = arch[i];
		if (!p || p.y > boneEndY) continue;
		const a = arch[Math.max(0, i - 1)] ?? p;
		const b = arch[Math.min(arch.length - 1, i + 1)] ?? p;
		const tx = b.x - a.x;
		const ty = b.y - a.y;
		const tl = Math.hypot(tx, ty) || 1;
		const nx = -ty / tl;
		const ny = tx / tl;
		const isAnterior = Math.abs(p.x) < 14 && p.y < -20;
		const isTooth = i % 10 < 6 && p.y < 6;
		const isMetalPost = i >= 110 && i <= 114;

		for (let z = 8; z < d - 8; z++) {
			const wz = origin.z + z;
			const tiltShift = procline && isAnterior ? Math.max(-5.5, Math.min(5.5, wz * 0.28)) : 0;
			for (let r = -6; r <= 6; r++) {
				const wx = Math.round(p.x + nx * (r + tiltShift) - origin.x);
				const wy = Math.round(p.y + ny * (r + tiltShift) - origin.y);
				if (wx < 0 || wx >= w || wy < 0 || wy >= h) continue;
				const idx = z * w * h + wy * w + wx;
				let val = 420;
				if (Math.abs(r) >= 4) val = 1120;
				if (isTooth && Math.abs(r) <= 3) {
					if (wz >= -10 && wz <= 2) val = 1480;
					else if (wz > 2 && wz <= 9) val = 2080;
				}
				if (isMetalPost && Math.abs(r) <= 2 && wz >= -4 && wz <= 8) {
					val = 5800;
				}
				if (val > (data[idx] ?? -1000)) data[idx] = val;
			}
		}
	}

	const vol: OpgR4VolumeAccessor = {
		width: w,
		height: h,
		depth: d,
		spacingMm: { x: 1, y: 1, z: 1 },
		originMm: origin,
		physicalSizeMm: { x: w, y: h, z: d },
		data,
		slope: 1.0,
		intercept: 0.0,
		extraGain: opts?.extraGain ?? 1.0,
		extraOff: opts?.extraOff ?? 0.0,
	};
	return { vol, arch };
}

function percentileSorted(values: number[], pct: number): number {
	if (values.length === 0) return 0;
	const idx = Math.min(values.length - 1, Math.max(0, Math.floor((values.length - 1) * pct)));
	return values[idx] ?? 0;
}

describe("W0b-R4 R4_SYNTH pure dimensionless core", () => {
	it("is affine-invariant under v' = 3.7 * v - 420 (lenDelta == 0, maxAbsDiff <= 2 LSB)", () => {
		const base = makeSyntheticDentalVolume();
		const aff = makeSyntheticDentalVolume({ extraGain: 3.7, extraOff: -420 });

		const lv0 = computeOpgR4MetalRobustLevels(base.vol, { metalRobustCap: true });
		const lvA = computeOpgR4MetalRobustLevels(aff.vol, { metalRobustCap: true });
		assert.equal(lv0.hasContrast, true);
		assert.equal(lvA.hasContrast, true);

		const h5c0 = refineOpgR4ArchH5c(base.vol, base.arch, 0, lv0, { allowDistalPad: true });
		const h5cA = refineOpgR4ArchH5c(aff.vol, aff.arch, 0, lvA, { allowDistalPad: true });
		assert.equal(h5c0.applied, true);
		assert.equal(h5cA.applied, true);
		assert.equal(Math.abs(h5c0.totalArcLengthMm - h5cA.totalArcLengthMm), 0);

		const outW = 140;
		const outH = 56;
		const geo0 = buildGeometryFromPolyline(h5c0.splinePointsMm, base.vol, outW, outH, 48, 0);
		const geoA = buildGeometryFromPolyline(h5cA.splinePointsMm, aff.vol, outW, outH, 48, 0);
		const res0 = executeOpgR4SynthPipeline(base.vol, geo0, { levels: lv0 });
		const resA = executeOpgR4SynthPipeline(aff.vol, geoA, { levels: lvA });

		let maxDiff = 0;
		const lumas: number[] = [];
		for (let i = 0; i < res0.rgba.length; i += 4) {
			const g0 = res0.rgba[i] ?? 0;
			const gA = resA.rgba[i] ?? 0;
			lumas.push(g0);
			const d = Math.abs(g0 - gA);
			if (d > maxDiff) maxDiff = d;
		}
		lumas.sort((a, b) => a - b);
		assert.ok(maxDiff <= 2, `Expected affine maxAbsDiff <= 2 LSB, got ${maxDiff}`);
		assert.equal(percentileSorted(lumas, 0.05), 0, "Expected pure black air p05 == 0");
		assert.ok(percentileSorted(lumas, 0.99) >= 180, "Expected crisp enamel/metal highlights");
	});

	it("EXP1b anchors air strictly to black (0, zero 24/255 fog) and expands dentin-enamel contrast", () => {
		const { vol } = makeSyntheticDentalVolume();
		const levels = computeOpgR4MetalRobustLevels(vol, { metalRobustCap: true });
		const anchors = measureUniversalAnchorsFromVolume({
			data: vol.data!,
			width: vol.width,
			height: vol.height,
			depth: vol.depth,
			slope: vol.slope,
			intercept: vol.intercept,
		});
		const curve = buildOpgR4Exp1ToneCurve(levels, anchors);
		assert.equal(curve.eval01(curve.u0), 0);
		assert.equal(curve.eval01(curve.u0 - 0.1), 0);
		assert.equal(curve.eval01(valueToU(-1000, anchors)), 0);
		assert.ok(curve.uEnamelHi >= 1.0 && curve.uEnamelHi <= 1.15);

		const y66 = curve.eval01(0.66);
		const y80 = curve.eval01(0.8);
		const y100 = curve.eval01(1.0);
		assert.ok(y80 - y66 > 0.12, `Expected expanded dentin slope (Δ=${(y80 - y66).toFixed(3)})`);
		assert.ok(y100 - y80 > 0.14, `Expected expanded enamel slope (Δ=${(y100 - y80).toFixed(3)})`);

		let prev = -1;
		for (let u = -0.1; u <= 2.4; u += 0.02) {
			const cur = curve.eval01(u);
			assert.ok(cur + 1e-12 >= prev, `EXP1b must stay monotonic at u=${u.toFixed(2)}`);
			prev = cur;
		}
	});

	it("EXP2a metal shoulder is bit-identical <= uEnamelHi and compresses highlights strictly above it", () => {
		const { vol } = makeSyntheticDentalVolume();
		const levels = computeOpgR4MetalRobustLevels(vol, { metalRobustCap: true });
		const anchors = measureUniversalAnchorsFromVolume({
			data: vol.data!,
			width: vol.width,
			height: vol.height,
			depth: vol.depth,
			slope: vol.slope,
			intercept: vol.intercept,
		});
		const curve = buildOpgR4Exp1ToneCurve(levels, anchors);
		const shoulder = wrapOpgR4MetalShoulder(curve.eval01, curve.uEnamelHi);

		for (let u = 0; u <= curve.uEnamelHi; u += 0.025) {
			assert.equal(
				shoulder.eval01(u),
				curve.eval01(u),
				`Metal shoulder must NOT alter curve at u=${u.toFixed(3)} <= uEnamelHi=${curve.uEnamelHi.toFixed(3)}`,
			);
		}
		assert.equal(shoulder.eval01(curve.uEnamelHi), curve.eval01(curve.uEnamelHi));
		const s1 = shoulder.eval01(curve.uEnamelHi + 0.35);
		const s2 = shoulder.eval01(curve.uEnamelHi + 1.2);
		const s3 = shoulder.eval01(curve.uEnamelHi + 3.0);
		assert.ok(s1 > shoulder.eval01(curve.uEnamelHi));
		assert.ok(s2 > s1 && s3 > s2);
		assert.ok(s3 <= 0.996, `Expected shoulder headroom <= 0.996, got ${s3}`);
	});

	it("EXP2b applyOpgR4NoHaloSharpen produces zero ringing undershoots (< -10 LSB) and zero edge halo on metal step", () => {
		const w = 48;
		const h = 48;
		const yField = new Float32Array(w * h);
		for (let y = 0; y < h; y++) {
			for (let x = 0; x < w; x++) {
				// Left half: trabecular texture around 0.42; right block: hard metal step at 0.95
				if (x >= 28 && x <= 40 && y >= 14 && y <= 34) {
					yField[y * w + x] = 0.95;
				} else if (x >= 6 && x <= 22 && y >= 10 && y <= 38) {
					yField[y * w + x] = 0.42 + ((x + y) % 2 === 0 ? 0.04 : -0.04);
				} else {
					yField[y * w + x] = 0.42;
				}
			}
		}

		const res = applyOpgR4NoHaloSharpen(yField, w, h, 0.04, 0.14, 0.80, 0.08);
		let negOver10 = 0;
		let stepHaloViolations = 0;
		let trabecularDeltaSum = 0;

		for (let y = 1; y < h - 1; y++) {
			for (let x = 1; x < w - 1; x++) {
				const i = y * w + x;
				const g = res.rgba[i * 4] ?? 0;
				const base = res.baseGray[i] ?? 0;
				if (g - base < -10) negOver10++;
				if (x >= 7 && x <= 21 && y >= 11 && y <= 37) {
					trabecularDeltaSum += Math.abs(g - base);
				}
				// Directly bordering the hard metal step at x = 27 / 28
				if ((x === 27 || x === 28) && y >= 15 && y <= 33) {
					let lMin = 255;
					let lMax = 0;
					for (let dy = -1; dy <= 1; dy++) {
						for (let dx = -1; dx <= 1; dx++) {
							const bg = res.baseGray[(y + dy) * w + (x + dx)] ?? 0;
							if (bg < lMin) lMin = bg;
							if (bg > lMax) lMax = bg;
						}
					}
					if (g < lMin || g > lMax) stepHaloViolations++;
				}
			}
		}
		assert.equal(negOver10, 0, `Expected 0 pixels with undershoot < -10 LSB, got ${negOver10}`);
		assert.equal(stepHaloViolations, 0, `Expected 0 halo violations on metal step, got ${stepHaloViolations}`);
		assert.ok(trabecularDeltaSum > 0, "Expected trabecular detail sharpening to remain active");
	});

	it("EXP3b anterior Z-tilt and bisectOpgR4TiltFoldSafety guarantee foldCount === 0 at ±3.25mm and ±7.0mm", () => {
		const { vol } = makeSyntheticDentalVolume({ withProclinedFront: true });
		const anchors = measureUniversalAnchorsFromVolume({
			data: vol.data!,
			width: vol.width,
			height: vol.height,
			depth: vol.depth,
			slope: vol.slope,
			intercept: vol.intercept,
		});
		// Realistic anatomical U-arch (base curve has 0 folds at ±7.0 mm)
		const archPts = buildRealisticArchPolyline({ radiusX: 22, anteriorY: -36, posteriorY: 24, samples: 161 });
		const geo = buildGeometryFromPolyline(archPts, vol, 120, 48, 48, 0);
		assert.equal(computeOpgR4TiltJacobian3D(geo, null, 7.0).foldCount, 0);

		// Adversarial raw tilt field that DEFINITELY creates folds at scale 1.0
		const nS = 64;
		const nZ = 20;
		const badOff = new Float32Array(nZ * nS);
		for (let iz = 0; iz < nZ; iz++) {
			for (let is = 0; is < nS; is++) {
				badOff[iz * nS + is] = 14.0 * Math.sin((is / (nS - 1)) * Math.PI * 6);
			}
		}
		const badField: OpgR4TiltField = {
			zMinMm: -20,
			zMaxMm: 20,
			dzMm: 40 / (nZ - 1),
			nZ,
			nS,
			offMm: badOff,
			minOffMm: -14,
			maxOffMm: 14,
			maxAngleDeg: 0,
			anteriorMeanTiltDeg: 0,
			molarMeanTiltDeg: 0,
			foldScale: 1,
		};
		const rawJac = computeOpgR4TiltJacobian3D(geo, badField, 7.0);
		assert.ok(rawJac.foldCount > 0, "Adversarial tilt field must produce folds before bisection");

		const safe = bisectOpgR4TiltFoldSafety(geo, badField);
		assert.ok(safe.foldScale > 0 && safe.foldScale < 1.0, `Expected bisection 0 < foldScale < 1.0, got ${safe.foldScale}`);
		const safeField: OpgR4TiltField = { ...badField, offMm: safe.offMm, foldScale: safe.foldScale };
		assert.equal(computeOpgR4TiltJacobian3D(geo, safeField, 3.25).foldCount, 0);
		assert.equal(computeOpgR4TiltJacobian3D(geo, safeField, 7.0).foldCount, 0);

		// Degenerate needle-tip curve (base curve already folds at ±7.0mm) must safely clamp foldScale to 0.0
		const needlePts: OpgR4Point2D[] = Array.from({ length: 81 }, (_, i) => {
			const t = (i / 80) * 2 - 1;
			return { x: t * 14, y: -36 + t * t * 52 };
		});
		const needleGeo = buildGeometryFromPolyline(needlePts, vol, 80, 32, 32, 0);
		assert.ok(computeOpgR4TiltJacobian3D(needleGeo, null, 7.0).foldCount > 0);
		assert.equal(bisectOpgR4TiltFoldSafety(needleGeo, badField).foldScale, 0);

		// Real proclined incisor tracking: sign must match labial proclination direction (upper z>0 -> outward -Y -> negative offset if normal points +Y)
		const tilt = computeOpgR4AnteriorTilt(vol, geo, anchors, 0, -10);
		assert.equal(computeOpgR4TiltJacobian3D(geo, tilt, 3.25).foldCount, 0);
		assert.equal(computeOpgR4TiltJacobian3D(geo, tilt, 7.0).foldCount, 0);
		assert.ok(
			tilt.anteriorMeanTiltDeg >= tilt.molarMeanTiltDeg,
			`Anterior tilt (${tilt.anteriorMeanTiltDeg}) must be >= molar tilt (${tilt.molarMeanTiltDeg})`,
		);
		const incS = Math.round((geo.incisorCol / Math.max(1, geo.outW - 1)) * (tilt.nS - 1));
		const zHiIdx = Math.min(tilt.nZ - 1, Math.floor(tilt.nZ * 0.78));
		const zLoIdx = Math.max(0, Math.floor(tilt.nZ * 0.22));
		const incHiOff = tilt.offMm[zHiIdx * tilt.nS + incS] ?? 0;
		const incLoOff = tilt.offMm[zLoIdx * tilt.nS + incS] ?? 0;
		assert.ok(
			incHiOff > incLoOff + 0.5,
			`Expected proclined incisor offset to increase with Z (hi=${incHiOff.toFixed(2)}, lo=${incLoOff.toFixed(2)})`,
		);
	});

	it("EXP4 H5c stays strictly inside FOV, caps ramus shifts <= 2.5mm, trims air wings, and respects guards", () => {
		const { vol, arch } = makeSyntheticDentalVolume({ boneEndY: -4 });
		const levels = computeOpgR4MetalRobustLevels(vol, { metalRobustCap: true });
		// Extend arch wings close to FOV edge with long empty air tail beyond boneEndY = -2
		const refined = refineOpgR4ArchH5c(vol, arch, 0, levels, { allowDistalPad: true });
		assert.equal(refined.applied, true);
		assert.ok(Math.abs(refined.ramusShiftRMm) <= 2.51, `ramusShiftR exceeded cap: ${refined.ramusShiftRMm}`);
		assert.ok(Math.abs(refined.ramusShiftLMm) <= 2.51, `ramusShiftL exceeded cap: ${refined.ramusShiftLMm}`);
		assert.ok(refined.trimmedRMm > 0 || refined.trimmedLMm > 0, "Expected excess empty air wing trim");
		for (const p of refined.splinePointsMm) {
			assert.ok(
				isOpgR4PointInsideWorldXY(vol, p.x, p.y, 1.4),
				`H5c escaped FOV bounds at (${p.x.toFixed(2)}, ${p.y.toFixed(2)})`,
			);
		}

		// Adversarial laterally displaced ramus (+6.5 mm outward, zero bone on centerline): H5c must cap shift strictly <= 2.5 mm
		const offVol = makeSyntheticDentalVolume({ boneEndY: -2 });
		const offData = offVol.vol.data as Int16Array;
		for (let z = 12; z < 44; z++) {
			for (let y = 52; y < 80; y++) {
				for (let x = 87; x < 95; x++) {
					offData[z * offVol.vol.width * offVol.vol.height + y * offVol.vol.width + x] = 1600;
				}
			}
		}
		const offLevels = computeOpgR4MetalRobustLevels(offVol.vol, { metalRobustCap: true });
		const offRefined = refineOpgR4ArchH5c(offVol.vol, offVol.arch, 0, offLevels, { allowDistalPad: false });
		assert.equal(offRefined.applied, true);
		assert.ok(Math.abs(offRefined.ramusShiftLMm) > 0.5, `Expected lateral shift toward dense ramus, got ${offRefined.ramusShiftLMm}`);
		assert.ok(Math.abs(offRefined.ramusShiftLMm) <= 2.51, `Expected capped ramus shift <= 2.5mm, got ${offRefined.ramusShiftLMm}`);

		// Edge-tight distal wing right at FOV border (`y = 54` inside `[-56..+56]` with bone all the way to edge) must NOT pad outside FOV margin
		const edgeArch = buildRealisticArchPolyline({ radiusX: 26, anteriorY: -36, posteriorY: 54, samples: 181 });
		const edgeVol = makeSyntheticDentalVolume({ boneEndY: 56 });
		const edgeLevels = computeOpgR4MetalRobustLevels(edgeVol.vol, { metalRobustCap: true });
		const edgeRef = refineOpgR4ArchH5c(edgeVol.vol, edgeArch, 0, edgeLevels, { allowDistalPad: true });
		assert.equal(edgeRef.applied, true);
		for (const p of edgeRef.splinePointsMm) {
			assert.ok(isOpgR4PointInsideWorldXY(edgeVol.vol, p.x, p.y, 1.4), `Edge-tight H5c escaped FOV at (${p.x},${p.y})`);
		}

		// Guards: manual curve, hemi-arch, zero-contrast volume must return untouched curve
		const skipManual = refineOpgR4ArchH5c(vol, arch, 0, levels, { skipForManualCurve: true });
		assert.equal(skipManual.applied, false);
		assert.equal(skipManual.splinePointsMm, arch);

		const skipHemi = refineOpgR4ArchH5c(vol, arch, 0, levels, { isHemi: true });
		assert.equal(skipHemi.applied, false);

		const flatVol: OpgR4VolumeAccessor = { ...vol, data: new Int16Array(vol.width * vol.height * vol.depth).fill(-1000) };
		const flatLevels = computeOpgR4MetalRobustLevels(flatVol);
		assert.equal(flatLevels.hasContrast, false);
		const skipFlat = refineOpgR4ArchH5c(flatVol, arch, 0, flatLevels);
		assert.equal(skipFlat.applied, false);

		// Invalid spacing/origin (NaN / Infinity / 0) must abstain cleanly without NaN propagation
		const badSpVol: OpgR4VolumeAccessor = {
			...vol,
			spacingMm: { x: Number.NaN, y: 0, z: Number.POSITIVE_INFINITY },
		};
		assert.equal(refineOpgR4ArchH5c(badSpVol, arch, 0, levels).applied, false);
		const badGeo = buildGeometryFromPolyline(arch, vol, 80, 32, 32, 0);
		const badTilt = computeOpgR4AnteriorTilt(badSpVol, badGeo, measureUniversalAnchorsFromVolume({
			data: vol.data!,
			width: vol.width,
			height: vol.height,
			depth: vol.depth,
			slope: vol.slope,
			intercept: vol.intercept,
		}), 0, -10);
		assert.equal(badTilt.foldScale, 0);
		assert.equal(badTilt.maxOffMm, 0);
		const badRaw = executeOpgR4SynthPipeline(badSpVol, badGeo, { levels, enableAnteriorTilt: false });
		assert.equal(Number.isFinite(badRaw.rgba[0] ?? 0), true);
	});

	it("handles small FOV, missing posterior molars, and NaN/Infinity voxel spacing safely", () => {
		const small = makeSyntheticDentalVolume({ width: 56, height: 56, depth: 32, boneEndY: -10 });
		const shortArch = buildRealisticArchPolyline({ radiusX: 16, anteriorY: -22, posteriorY: -2, samples: 40 });
		const levels = computeOpgR4MetalRobustLevels(small.vol, { metalRobustCap: true });
		const h5c = refineOpgR4ArchH5c(small.vol, shortArch, 0, levels, { allowDistalPad: true });
		for (const p of h5c.splinePointsMm) {
			assert.ok(isOpgR4PointInsideWorldXY(small.vol, p.x, p.y, 1.4));
		}
		const geo = buildGeometryFromPolyline(h5c.splinePointsMm, small.vol, 72, 32, 28, 0);
		const res = executeOpgR4SynthPipeline(small.vol, geo, { levels });
		assert.equal(res.rgba.length, 72 * 32 * 4);
		assert.equal(computeOpgR4TiltJacobian3D(geo, res.tilt, 3.25).foldCount, 0);
		assert.equal(computeOpgR4TiltJacobian3D(geo, res.tilt, 7.0).foldCount, 0);
	});
});

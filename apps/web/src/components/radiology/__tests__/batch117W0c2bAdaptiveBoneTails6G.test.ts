import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	classifyCbctFovTaxonomy,
	computeOpgR4MetalRobustLevels,
	isOpgR4PointInsideWorldXY,
	refineOpgR4ArchH5c,
	type OpgR4Point2D,
	type OpgR4VolumeAccessor,
} from "@dental/shared/radiology";
import type { AxialMIPSlab, CbctHuCalibrationResult } from "../cbctAutoArchTypes";
import type { DentalArchAnchor } from "../dentalCurveEngine";
import { createArchHeadFrame } from "../autoArch/archHeadFrame";
import { traceAdaptiveBoneRidgeTails } from "../autoArch/adaptiveBoneTails";
import { refineArchWithViterbiAndAssess } from "../autoArch/ridgeViterbiArchSolver";

const STD_CAL: CbctHuCalibrationResult = {
	airPeakHu: -1000,
	softTissuePeakHu: 40,
	cancellousBoneThresholdHu: 380,
	corticalBoneThresholdHu: 650,
	enamelThresholdHu: 1650,
	metalArtifactThresholdHu: 2800,
	isShiftedRawScale: false,
	shiftOffsetHu: 0,
	confidence: 1.0,
};

function makeAnchorsFromHalfWidth(halfW: number, postY = 12, antY = -44): DentalArchAnchor[] {
	const fdis = ["48", "47", "46", "45", "44", "43", "42", "41", "31", "32", "33", "34", "35", "36", "37", "38"];
	const out: DentalArchAnchor[] = [];
	for (let i = 0; i < 16; i++) {
		const fdi = fdis[i] ?? "48";
		const t = i / 15; // 0 (right 48) -> 1 (left 38)
		const angle = t * Math.PI; // 0 -> PI
		const x = -Math.cos(angle) * halfW;
		// Smooth U-shape with straight posterior ends near x = +-halfW, y = postY
		const sinA = Math.sin(angle);
		const y = postY - (postY - antY) * Math.pow(sinA, 0.8);
		out.push({
			id: `a-${fdi}`,
			toothFdi: fdi,
			labelRu: fdi,
			positionMm: { x: Number(x.toFixed(2)), y: Number(y.toFixed(2)) },
			isQuadrantRight: i < 8,
		});
	}
	return out;
}

function makeMipSlab(width: number, height: number, spacing = 1.0, fillHu = -1000): AxialMIPSlab {
	return {
		data: new Float32Array(width * height).fill(fillHu),
		width,
		height,
		originMm: { x: -(width * spacing) * 0.5, y: -(height * spacing) * 0.5 },
		spacingMm: { x: spacing, y: spacing },
		centerZMm: 0,
		thicknessMm: 4,
		mode: "mip",
	};
}

function paintDisk(mip: AxialMIPSlab, wx: number, wy: number, radiusMm: number, hu: number): void {
	const sx = mip.spacingMm.x;
	const sy = mip.spacingMm.y;
	const cx = (wx - mip.originMm.x) / sx;
	const cy = (wy - mip.originMm.y) / sy;
	const rx = Math.ceil(radiusMm / sx);
	const ry = Math.ceil(radiusMm / sy);
	for (let dy = -ry; dy <= ry; dy++) {
		const y = Math.round(cy + dy);
		if (y < 0 || y >= mip.height) continue;
		for (let dx = -rx; dx <= rx; dx++) {
			const x = Math.round(cx + dx);
			if (x < 0 || x >= mip.width) continue;
			if (Math.hypot(dx * sx, dy * sy) <= radiusMm) {
				const idx = y * mip.width + x;
				if (hu > (mip.data[idx] ?? -10000)) mip.data[idx] = hu;
			}
		}
	}
}

function buildRealisticUArch(rx: number, antY: number, postY: number, samples = 181): OpgR4Point2D[] {
	const arcCenterY = antY + rx;
	const wingLen = Math.max(4, postY - arcCenterY);
	const semiLen = Math.PI * rx;
	const total = 2 * wingLen + semiLen;
	const pts: OpgR4Point2D[] = [];
	for (let i = 0; i < samples; i++) {
		const s = (i / (samples - 1)) * total;
		if (s <= wingLen) pts.push({ x: -rx, y: postY - s });
		else if (s <= wingLen + semiLen) {
			const th = Math.PI + ((s - wingLen) / semiLen) * Math.PI;
			pts.push({ x: Math.cos(th) * rx, y: arcCenterY + Math.sin(th) * rx });
		} else pts.push({ x: rx, y: arcCenterY + (s - wingLen - semiLen) });
	}
	return pts;
}

function makeRamusVolume(opts: {
	sizeXY: number;
	depth?: number;
	boneEndY: number;
	ramusEndY: number;
	ramusFlarePerMm?: number;
	circularFovRadiusMm?: number;
	spineIsland?: boolean;
	extraGain?: number;
	extraOff?: number;
}): { vol: OpgR4VolumeAccessor; arch: OpgR4Point2D[] } {
	const w = opts.sizeXY;
	const h = opts.sizeXY;
	const d = opts.depth ?? 44;
	const origin = { x: -w * 0.5, y: -h * 0.5, z: -d * 0.5 };
	const data = new Int16Array(w * h * d).fill(-1000);
	const rx = 28;
	const arch = buildRealisticUArch(rx, -36, opts.boneEndY, 181);
	const flare = opts.ramusFlarePerMm ?? 0;

	for (let z = 4; z < d - 4; z++) {
		for (let y = 2; y < h - 2; y++) {
			const wy = origin.y + y;
			for (let x = 2; x < w - 2; x++) {
				const wx = origin.x + x;
				if (opts.circularFovRadiusMm !== undefined && Math.hypot(wx, wy) > opts.circularFovRadiusMm) {
					continue;
				}
				// Soft-tissue head envelope
				if ((wx / (w * 0.43)) ** 2 + (wy / (h * 0.43)) ** 2 <= 1.0) {
					data[z * w * h + y * w + x] = 45;
				}
			}
		}
	}

	// Paint alveolar arch body and continuing ramus plates past `boneEndY` up to `ramusEndY`
	for (let z = 6; z < d - 6; z++) {
		const wz = origin.z + z;
		for (let i = 0; i < arch.length; i++) {
			const p = arch[i];
			if (!p) continue;
			for (let dy = -3; dy <= 3; dy++) {
				for (let dx = -3; dx <= 3; dx++) {
					const ix = Math.round(p.x + dx - origin.x);
					const iy = Math.round(p.y + dy - origin.y);
					if (ix < 0 || ix >= w || iy < 0 || iy >= h) continue;
					if (opts.circularFovRadiusMm !== undefined && Math.hypot(p.x + dx, p.y + dy) > opts.circularFovRadiusMm) continue;
					const idx = z * w * h + iy * w + ix;
					const hu = wz >= -4 && wz <= 6 ? 1900 : 950;
					if (hu > (data[idx] ?? -1000)) data[idx] = hu;
				}
			}
		}
		for (const side of [-1, 1] as const) {
			for (let y = opts.boneEndY; y <= opts.ramusEndY; y += 1.0) {
				const cx = side * (rx + Math.max(0, y - opts.boneEndY) * flare);
				for (let off = -3; off <= 3; off++) {
					const ix = Math.round(cx + off - origin.x);
					const iy = Math.round(y - origin.y);
					if (ix < 0 || ix >= w || iy < 0 || iy >= h) continue;
					if (opts.circularFovRadiusMm !== undefined && Math.hypot(cx + off, y) > opts.circularFovRadiusMm) continue;
					const idx = z * w * h + iy * w + ix;
					if (1050 > (data[idx] ?? -1000)) data[idx] = 1050;
				}
			}
		}
		// Optional C1/C2 cervical spine decoy at midline behind arch (separated by soft tissue/air)
		if (opts.spineIsland) {
			for (let y = opts.boneEndY + 8; y <= opts.boneEndY + 24; y++) {
				for (let x = -8; x <= 8; x++) {
					const ix = Math.round(x - origin.x);
					const iy = Math.round(y - origin.y);
					if (ix < 0 || ix >= w || iy < 0 || iy >= h) continue;
					const idx = z * w * h + iy * w + ix;
					if (1350 > (data[idx] ?? -1000)) data[idx] = 1350;
				}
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
		slope: 1,
		intercept: 0,
		extraGain: opts.extraGain ?? 1,
		extraOff: opts.extraOff ?? 0,
	};
	return { vol, arch };
}

describe("Batch117 W0c-2b: FOV-adaptive bone tails, Viterbi wide-arch limits & connected ramus H5c", () => {
	it("traces wide adult arches beyond the legacy 32.8 mm ceiling inside large FOV without dropping bone", () => {
		const mip = makeMipSlab(150, 150, 1.0, -1000);
		const anchors = makeAnchorsFromHalfWidth(36.0, 10, -42);
		// Paint connected retromolar cortical ridges flaring mildly (14°) outward from ±36 mm out to ±41.5 mm
		for (const side of [-1, 1] as const) {
			for (let s = 0; s <= 18; s += 1) {
				paintDisk(mip, side * (36.0 + s * 0.25), 10 + s, 3.5, 950);
			}
		}
		const tails = traceAdaptiveBoneRidgeTails(mip, anchors, 14.0, -1, createArchHeadFrame(0, 0, 0, false), STD_CAL);
		assert.ok(tails.rightExt.length >= 3, `Wide right tail must NOT be clipped at 32.8 mm, got ${tails.rightExt.length}`);
		assert.ok(tails.leftExt.length >= 3, `Wide left tail must NOT be clipped at 32.8 mm, got ${tails.leftExt.length}`);
		const rTail0 = tails.rightExt[0];
		const lTailLast = tails.leftExt[tails.leftExt.length - 1];
		assert.ok(rTail0 && Math.abs(rTail0.x) > 36.5, `Expected right tail past 36.5 mm, got ${rTail0?.x}`);
		assert.ok(lTailLast && lTailLast.x > 36.5, `Expected left tail past 36.5 mm, got ${lTailLast?.x}`);
	});

	it("clamps +45° cheek/ramus hooks strictly <= 0.42 lat/post ratio and blocks medial dive toward C1/C2 spine", () => {
		const mip = makeMipSlab(140, 140, 1.0, -1000);
		const anchors = makeAnchorsFromHalfWidth(28.0, 10, -42);
		// Force sharp +45° incoming lateral angle on R (anchors[0] vs anchors[2]) and -30° medial incoming on L
		const r0 = anchors[0];
		const r2 = anchors[2];
		const lN = anchors[15];
		const lN2 = anchors[13];
		assert.ok(r0 && r2 && lN && lN2);
		anchors[0] = { ...r0, positionMm: { x: -34.0, y: 10.0 } };
		anchors[2] = { ...r2, positionMm: { x: -28.0, y: 4.0 } };
		anchors[15] = { ...lN, positionMm: { x: 24.0, y: 10.0 } };
		anchors[13] = { ...lN2, positionMm: { x: 29.0, y: 1.0 } };
		// Paint sharp +45° lateral cheek spur on R and sharp -35° medial spine spur on L
		for (let s = 0; s <= 24; s += 1) {
			paintDisk(mip, -34.0 - s, 10 + s, 4.0, 980);
			paintDisk(mip, 24.0 - s * 0.7, 10 + s, 4.0, 980);
		}
		const tails = traceAdaptiveBoneRidgeTails(mip, anchors, 14.0, -1, createArchHeadFrame(0, 0, 0, false), STD_CAL);
		assert.ok(tails.rightExt.length >= 2, "Expected clamped right tail continuation");
		for (const pt of tails.rightExt) {
			const latShift = Math.abs(pt.x - -34.0);
			const postShift = Math.max(1.0, Math.abs(pt.y - 10.0));
			assert.ok(latShift / postShift <= 0.42, `Right tail hooked laterally: dx=${latShift}, dy=${postShift}`);
		}
		assert.ok(tails.leftExt.length >= 1, "Expected left tail clamped vertically instead of diving medially");
		for (const pt of tails.leftExt) {
			const medialShift = Math.max(0, 24.0 - pt.x);
			const postShift = Math.max(1.0, pt.y - 10.0);
			assert.ok(
				medialShift / postShift <= 0.26,
				`Left tail dove medially toward airway/spine: medial=${medialShift.toFixed(2)}, post=${postShift.toFixed(2)}, x=${pt.x}`,
			);
		}
	});

	it("handles metal artifacts (HU > 3000) and edentulous bone tails without jumping or dropping", () => {
		const mip = makeMipSlab(140, 140, 1.0, -1000);
		const anchors = makeAnchorsFromHalfWidth(30.0, 8, -42);
		// Continuous edentulous cancellous/cortical ridge (650 HU, zero enamel) plus 6000 HU lateral metal artifact
		for (const side of [-1, 1] as const) {
			for (let s = 0; s <= 18; s += 1) {
				paintDisk(mip, side * 30.0, 8 + s, 3.2, 650);
			}
			paintDisk(mip, side * 37.5, 16, 2.5, 6200);
		}
		const tails = traceAdaptiveBoneRidgeTails(mip, anchors, 12.0, -1, createArchHeadFrame(0, 0, 0, false), STD_CAL);
		assert.ok(tails.rightExt.length >= 3 && tails.leftExt.length >= 3, "Edentulous tail must trace pure bone");
		for (const pt of tails.rightExt) {
			assert.ok(Math.abs(pt.x + 30.0) <= 3.0, `Metal > 3000 HU pulled right tail laterally: x=${pt.x}`);
		}
		for (const pt of tails.leftExt) {
			assert.ok(Math.abs(pt.x - 30.0) <= 3.0, `Metal > 3000 HU pulled left tail laterally: x=${pt.x}`);
		}
	});

	it("guards adaptiveBoneTails against NaN, Infinity, zero extend, short anchors, truncated buffers, and soft-tissue voids", () => {
		const mip = makeMipSlab(80, 80, 1.0, -1000);
		const anchors = makeAnchorsFromHalfWidth(28.0, 10, -42);
		assert.deepEqual(traceAdaptiveBoneRidgeTails(mip, anchors, 0, -1), { rightExt: [], leftExt: [] });
		assert.deepEqual(traceAdaptiveBoneRidgeTails(mip, anchors, Number.NaN, -1), { rightExt: [], leftExt: [] });
		assert.deepEqual(traceAdaptiveBoneRidgeTails(mip, anchors, Number.POSITIVE_INFINITY, -1), { rightExt: [], leftExt: [] });
		assert.deepEqual(traceAdaptiveBoneRidgeTails(mip, anchors.slice(0, 2), 10, -1), { rightExt: [], leftExt: [] });
		assert.deepEqual(
			traceAdaptiveBoneRidgeTails({ ...mip, data: new Float32Array(10) }, anchors, 10, -1),
			{ rightExt: [], leftExt: [] },
		);
		assert.deepEqual(
			traceAdaptiveBoneRidgeTails({ ...mip, originMm: { x: Number.NaN, y: -40 } }, anchors, 10, -1),
			{ rightExt: [], leftExt: [] },
		);
		// Soft-tissue/air void behind anchors: must stop immediately without inventing phantom tails
		assert.deepEqual(traceAdaptiveBoneRidgeTails(mip, anchors, 12, -1, undefined, STD_CAL), { rightExt: [], leftExt: [] });
	});

	it("keeps Viterbi full-arch distal wings tracking genuine wide molars past 37 mm while rejecting distant cheek bone", () => {
		const w = 150;
		const h = 150;
		const dentalSlab = makeMipSlab(w, h, 1.0, -1000);
		const rootSlab = makeMipSlab(w, h, 1.0, -1000);
		const anchors = makeAnchorsFromHalfWidth(36.0, 8, -42);
		// Paint wide genuine arch + thick 8 mm molars extending out to ±40.5 mm posteriorly
		for (const a of anchors) {
			paintDisk(dentalSlab, a.positionMm.x, a.positionMm.y, 4.0, 2100);
			paintDisk(rootSlab, a.positionMm.x, a.positionMm.y, 4.5, 950);
		}
		for (const side of [-1, 1] as const) {
			for (let s = 0; s <= 12; s += 1.5) {
				paintDisk(dentalSlab, side * (36.5 + s * 0.25), 8 + s, 4.2, 2150);
				paintDisk(rootSlab, side * (36.5 + s * 0.25), 8 + s, 4.6, 980);
			}
			// Inject distant floating zygoma/cheek decoy at ±58 mm (must be rejected!)
			paintDisk(dentalSlab, side * 58, 12, 5.0, 2300);
			paintDisk(rootSlab, side * 58, 12, 5.0, 1200);
		}
		const tax = classifyCbctFovTaxonomy({
			effWidthMm: 150,
			effApMm: 150,
			effHeightZMm: 80,
			boneCentroidXMm: 0,
			referenceCenterXMm: 0,
			detectedArchWidthMm: 72,
			hasUpperJawSignal: true,
			hasLowerJawSignal: true,
		});
		const vit = refineArchWithViterbiAndAssess({
			anchors,
			dentalSlab,
			rootSlab,
			calibration: STD_CAL,
			taxonomy: tax,
			isEdentulous: false,
			isPartialFrontOnly: false,
			anteriorSignY: -1,
		});
		const rightEnd = vit.anchors[0]?.positionMm;
		const leftEnd = vit.anchors[vit.anchors.length - 1]?.positionMm;
		assert.ok(rightEnd && leftEnd, "Expected valid distal anchors");
		assert.ok(Math.abs(rightEnd.x) > 37.5, `Expected wide right molar tracked > 37.5 mm (legacy cap 37.0), got ${rightEnd.x}`);
		assert.ok(leftEnd.x > 37.5, `Expected wide left molar tracked > 37.5 mm (legacy cap 37.0), got ${leftEnd.x}`);
		assert.ok(Math.abs(rightEnd.x) < 46.0 && leftEnd.x < 46.0, `Must reject distant cheek decoy at ±58 mm (got ${rightEnd.x}, ${leftEnd.x})`);
		assert.equal(vit.metrics.hasSelfIntersection, false);
	});

	it("traces connected ramus past 6 mm to posterior border while blocking C1/C2 spine jump and exterior cylinder vacuum", () => {
		// 1. Connected ramus flaring gently (0.28 mm/mm) for 22 mm past arch end: must extend > 12 mm (beats legacy 6 mm cap)
		const ramus = makeRamusVolume({ sizeXY: 140, boneEndY: 10, ramusEndY: 32, ramusFlarePerMm: 0.28, spineIsland: true });
		const lvRam = computeOpgR4MetalRobustLevels(ramus.vol, { metalRobustCap: true });
		const refRam = refineOpgR4ArchH5c(ramus.vol, ramus.arch, 0, lvRam, { allowDistalPad: true });
		assert.equal(refRam.applied, true);
		assert.ok(refRam.paddedRMm >= 12 && refRam.paddedLMm >= 12, `Expected connected ramus trace >= 12 mm, got ${refRam.paddedRMm}/${refRam.paddedLMm}`);
		// Posterior endpoints must stay laterally on ramus (|x| >= 26) and NEVER jump medially onto C1/C2 spine (|x| <= 8)
		const rEnd = refRam.splinePointsMm[0];
		const lEnd = refRam.splinePointsMm[refRam.splinePointsMm.length - 1];
		assert.ok(rEnd && lEnd, "Expected ramus endpoints");
		assert.ok(rEnd.x <= -26 && lEnd.x >= 26, `Ramus continuation jumped medially toward C1/C2 spine: r=${rEnd.x.toFixed(1)}, l=${lEnd.x.toFixed(1)}`);
		// Must stop cleanly within posterior margin behind ramusEndY=32 (no runaway overshoot to FOV edge y=68)
		assert.ok(rEnd.y <= 39 && lEnd.y <= 39, `Ramus continuation overshot behind ramus border: rY=${rEnd.y.toFixed(1)}, lY=${lEnd.y.toFixed(1)}`);

		// 2. Circular FOV cylinder (mimics C01): curve tail entering -1000 HU vacuum MUST be trimmed back inside cylinder
		const circ = makeRamusVolume({ sizeXY: 96, boneEndY: 34, ramusEndY: 30, circularFovRadiusMm: 38 });
		const lvCirc = computeOpgR4MetalRobustLevels(circ.vol, { metalRobustCap: true });
		const refCirc = refineOpgR4ArchH5c(circ.vol, circ.arch, 0, lvCirc, { allowDistalPad: true });
		assert.equal(refCirc.applied, true);
		for (const p of refCirc.splinePointsMm) {
			assert.ok(isOpgR4PointInsideWorldXY(circ.vol, p.x, p.y, 1.5), `Escaped FOV at (${p.x},${p.y})`);
		}
		const cEndR = refCirc.splinePointsMm[0];
		const cEndL = refCirc.splinePointsMm[refCirc.splinePointsMm.length - 1];
		assert.ok(cEndR && cEndL, "Expected circular FOV endpoints");
		assert.ok(Math.hypot(cEndR.x, cEndR.y) <= 41.5, `Right tail escaped circular cylinder into vacuum: r=${Math.hypot(cEndR.x, cEndR.y).toFixed(1)}`);
		assert.ok(Math.hypot(cEndL.x, cEndL.y) <= 41.5, `Left tail escaped circular cylinder into vacuum: r=${Math.hypot(cEndL.x, cEndL.y).toFixed(1)}`);
	});

	it("preserves exact affine invariance (v' = 3.7 * v - 420) across ramus continuation and honors bypass guards", () => {
		const base = makeRamusVolume({ sizeXY: 132, boneEndY: 8, ramusEndY: 26, ramusFlarePerMm: 0.22 });
		const aff = makeRamusVolume({ sizeXY: 132, boneEndY: 8, ramusEndY: 26, ramusFlarePerMm: 0.22, extraGain: 3.7, extraOff: -420 });
		const lvB = computeOpgR4MetalRobustLevels(base.vol, { metalRobustCap: true });
		const lvA = computeOpgR4MetalRobustLevels(aff.vol, { metalRobustCap: true });
		const rB = refineOpgR4ArchH5c(base.vol, base.arch, 0, lvB, { allowDistalPad: true });
		const rA = refineOpgR4ArchH5c(aff.vol, aff.arch, 0, lvA, { allowDistalPad: true });
		assert.equal(rB.applied, true);
		assert.equal(rA.applied, true);
		assert.equal(Math.abs(rB.totalArcLengthMm - rA.totalArcLengthMm), 0);
		assert.equal(rB.paddedRMm, rA.paddedRMm);
		assert.equal(rB.paddedLMm, rA.paddedLMm);

		// Guards: manual, hemi, zero-contrast, NaN spacing
		assert.equal(refineOpgR4ArchH5c(base.vol, base.arch, 0, lvB, { skipForManualCurve: true }).applied, false);
		assert.equal(refineOpgR4ArchH5c(base.vol, base.arch, 0, lvB, { isHemi: true }).applied, false);
		assert.equal(
			refineOpgR4ArchH5c({ ...base.vol, spacingMm: { x: Number.NaN, y: 1, z: 1 } }, base.arch, 0, lvB).applied,
			false,
		);
	});
});

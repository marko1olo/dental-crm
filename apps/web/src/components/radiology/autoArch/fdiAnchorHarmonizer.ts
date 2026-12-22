/**
 * DENTE CRM — CBCT FDI Dental Arch Anchor Fitting & Harmonization
 * Head-frame aware (`headFrame`), robust IRLS parabola & regularized polar-harmonic
 * fitting (zero lingual shrinkage, zero double-rotation on yawed scans, zero forced
 * bilateral symmetry on hemi-jaws or small FOVs).
 *
 * Uses Oraxis CT 0.4.9 (`core/arch.pyd`: `_smooth`, `_front_fade`) masked Gaussian smoothing
 * and raised-cosine anterior attenuation:
 * SPDX-License-Identifier: MIT
 * Copyright (c) 2026 Владислав Фисенко, Юрий Понык (Vladislav Fisenko, Yuri Ponyk)
 * License SHA-256: af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5
 */

import {
	type DentalArchAnchor,
	DEFAULT_MANDIBULAR_ARCH_ANCHORS,
	DEFAULT_MAXILLARY_ARCH_ANCHORS,
} from "../dentalCurveEngine";
import { applyFrontArchFade, smoothMasked1D } from "../archSpline/cbctArchCatmullRomSpline";
import type { CbctHuCalibrationResult } from "../cbctAutoArchTypes";
import type { MipSlabRef, JawCenterEstimate } from "./polarRayTracer";
import { computeJawCenter, rayTraceRidgeRadiusDetailed } from "./polarRayTracer";
import { traceSingleArcPointsMm } from "./singleArcPcaTracer";
import {
	clampVal,
	evalPolarHarmonicRadius,
	fitRobustParabolaArch,
	fitRobustPolarHarmonicArch,
	getMipBoundsMm,
	headToWorldFrame,
	IDENTITY_ARCH_HEAD_FRAME,
	sampleHeadFrameBoneHu,
	worldToHeadFrame,
	type ArchHeadFrame,
} from "./archOrientationAndFit";
import type { CbctArchStrategy, CbctJawGeometryClass } from "@dental/shared/radiology";

const ANGLE_DEGS = [-26, -6, 12, 28, 44, 60, 74, 87, 93, 106, 120, 136, 152, 168, 186, 206];
const MAND_FDI = ["48", "47", "46", "45", "44", "43", "42", "41", "31", "32", "33", "34", "35", "36", "37", "38"];
const MAX_FDI = ["18", "17", "16", "15", "14", "13", "12", "11", "21", "22", "23", "24", "25", "26", "27", "28"];

export interface DetectArchCentroidsOptions {
	calibration?: CbctHuCalibrationResult | undefined;
	jawClass?: CbctJawGeometryClass | undefined;
	isSmallFov?: boolean | undefined;
	headFrame?: ArchHeadFrame | undefined;
	jawCenter?: JawCenterEstimate | undefined;
	recommendedStrategy?: CbctArchStrategy | undefined;
}

export interface ArchAngleSpec {
	readonly fdi: string;
	readonly angleRad: number;
	readonly isRight: boolean;
}

export function buildArchAngleSpecs(
	angleDegs: readonly number[],
	fdiList: readonly string[],
): ArchAngleSpec[] {
	const count = Math.min(angleDegs.length, fdiList.length);
	const half = Math.floor(count / 2);
	const specs: ArchAngleSpec[] = [];
	for (let i = 0; i < count; i++) {
		const deg = angleDegs[i];
		const fdi = fdiList[i]?.trim();
		if (deg === undefined || !fdi) continue;
		specs.push({
			fdi,
			angleRad: (deg * Math.PI) / 180,
			isRight: i < half,
		});
	}
	return specs;
}

function buildPartialFrontContinuationAnchors(
	specs: readonly ArchAngleSpec[],
	defaultAnchors: readonly DentalArchAnchor[],
	fallbackAnchor: DentalArchAnchor | undefined,
	jawCenter: JawCenterEstimate,
	headFrame: ArchHeadFrame,
	mip: MipSlabRef,
	boneFloorHu: number,
	metalCap: number,
): DentalArchAnchor[] {
	const anteriorSign: -1 | 1 = jawCenter.anteriorSignY ?? -1;
	const bounds = getMipBoundsMm(mip);
	const marginMm = 1.5;
	const clampWorldX = (x: number) => clampVal(x, bounds.fovMinX + marginMm, bounds.fovMaxX - marginMm);
	const clampWorldY = (y: number) => clampVal(y, bounds.fovMinY + marginMm, bounds.fovMaxY - marginMm);

	// Collect strong bone/enamel samples in yaw-aligned head frame `(u, v)`
	const sx = mip.spacingMm.x || 0.25;
	const sy = mip.spacingMm.y || 0.25;
	const stride = Math.max(1, Math.floor(Math.max(mip.width, mip.height) / 100));
	const samples: Array<{ u: number; v: number; w: number }> = [];
	for (let y = 0; y < mip.height; y += stride) {
		const wy = mip.originMm.y + y * sy;
		for (let x = 0; x < mip.width; x += stride) {
			const wx = mip.originMm.x + x * sx;
			const hPt = worldToHeadFrame(headFrame, wx, wy);
			const hu = sampleHeadFrameBoneHu(mip, headFrame, hPt.x, hPt.y, metalCap, boneFloorHu);
			if (hu >= boneFloorHu + 120) {
				samples.push({ u: hPt.x, v: hPt.y, w: Math.min(1800, hu - boneFloorHu) });
			}
		}
	}

	const model = fitRobustParabolaArch(samples, anteriorSign, jawCenter.centerX);
	const vApex = model.valid
		? model.v0
		: jawCenter.centerY + anteriorSign * 26.0;
	const aSign = anteriorSign > 0 ? -1 : 1;
	const aCoeff = model.valid ? model.a : aSign * 0.045;
	const uMid = model.valid ? model.u0 : jawCenter.centerX;

	return specs.map((spec, i) => {
		const def = defaultAnchors[i] ?? fallbackAnchor;
		const frac = (i / Math.max(1, specs.length - 1)) * 2 - 1;
		const u = uMid + frac * 22.0;
		const v = vApex + aCoeff * (u - uMid) * (u - uMid);
		const worldPt = headToWorldFrame(headFrame, u, v);
		return {
			id: `a-${spec.fdi}`,
			toothFdi: spec.fdi,
			labelRu: def?.labelRu ?? spec.fdi,
			positionMm: {
				x: Number(clampWorldX(worldPt.x).toFixed(2)),
				y: Number(clampWorldY(worldPt.y).toFixed(2)),
			},
			isQuadrantRight: spec.isRight,
		};
	});
}

/**
 * Detects anatomical dental arch centroids in yaw-aligned head frame `(u, v)`
 * via polar ray casting + robust harmonic/parabola fitting and transforms cleanly
 * back to world coordinates `(x, y)` (zero double rotation).
 */
export function detectDentalArchCentroids(
	mip: MipSlabRef,
	jawType: "mandible" | "maxilla" = "mandible",
	options?: DetectArchCentroidsOptions,
): DentalArchAnchor[] {
	const defaultAnchors = jawType === "mandible" ? DEFAULT_MANDIBULAR_ARCH_ANCHORS : DEFAULT_MAXILLARY_ARCH_ANCHORS;
	const headFrame = options?.headFrame ?? options?.jawCenter?.headFrame ?? IDENTITY_ARCH_HEAD_FRAME;
	const rawCenter = options?.jawCenter ?? computeJawCenter(mip, options?.calibration, headFrame);
	const jawCenter: JawCenterEstimate = rawCenter.headFrame?.applied
		? rawCenter
		: headFrame.applied
			? { ...rawCenter, headFrame }
			: rawCenter;
	const anteriorSign: -1 | 1 = jawCenter.anteriorSignY ?? -1;
	const fdiList = jawType === "mandible" ? MAND_FDI : MAX_FDI;

	const boneFloorHu = Math.max(240, options?.calibration?.cancellousBoneThresholdHu ?? 300);
	const metalCap = Math.min(3500, Math.max(2800, options?.calibration?.metalArtifactThresholdHu ?? 2800));
	const bounds = getMipBoundsMm(mip);
	const marginMm = 1.5;
	const clampWorldX = (x: number) => clampVal(x, bounds.fovMinX + marginMm, bounds.fovMaxX - marginMm);
	const clampWorldY = (y: number) => clampVal(y, bounds.fovMinY + marginMm, bounds.fovMaxY - marginMm);

	const fallbackAnchor = defaultAnchors[0];
	const specs = buildArchAngleSpecs(ANGLE_DEGS, fdiList);
	const lastSpecIdx = Math.max(0, specs.length - 1);
	const halfSpecCount = Math.floor(specs.length / 2);

	const forceSingleArc =
		options?.recommendedStrategy === "local_pca_chord" ||
		options?.recommendedStrategy === "hemi_spline";

	const isFullArchStrategy = options?.recommendedStrategy === "full_arch_u_fit";
	// Unilateral / hemi-jaw / narrow segmental FOV: trace connected PCA arc (never steal full U-arches)
	if (!isFullArchStrategy && (jawCenter.pcaAxis || (forceSingleArc && jawCenter.hasSignal && !jawCenter.isPartialFrontOnly))) {
		const singleArcPts = traceSingleArcPointsMm(mip, jawCenter, specs.length, options?.calibration);
		if (singleArcPts && singleArcPts.length === specs.length) {
			return specs.map((spec, i) => {
				const def = defaultAnchors[i] ?? fallbackAnchor;
				const pt = singleArcPts[i] ?? headToWorldFrame(headFrame, jawCenter.centerX, jawCenter.centerY);
				return {
					id: `a-${spec.fdi}`,
					toothFdi: spec.fdi,
					labelRu: def?.labelRu ?? spec.fdi,
					positionMm: {
						x: Number(clampWorldX(pt.x).toFixed(2)),
						y: Number(clampWorldY(pt.y).toFixed(2)),
					},
					isQuadrantRight: spec.isRight,
				};
			});
		}
	}

	if (jawCenter.isPartialFrontOnly && jawCenter.hasSignal) {
		return buildPartialFrontContinuationAnchors(
			specs,
			defaultAnchors,
			fallbackAnchor,
			jawCenter,
			headFrame,
			mip,
			boneFloorHu,
			metalCap,
		);
	}

	// Adaptive pediatric/small-arch default scale when bone span is notably narrower than adult 55mm
	const archScale =
		jawCenter.hasSignal && !jawCenter.isHemiJaw && jawCenter.archSpanXMm > 20 && jawCenter.archSpanXMm < 48
			? Math.max(0.65, jawCenter.archSpanXMm / 54.0)
			: 1.0;

	const detailedRays = specs.map((spec, i) => {
		const def = defaultAnchors[i] ?? fallbackAnchor;
		const px = def?.positionMm.x ?? 0;
		const py = def?.positionMm.y ?? 0;
		const baseR = Math.hypot(
			px * archScale - jawCenter.centerX,
			py * archScale - jawCenter.centerY,
		);
		return rayTraceRidgeRadiusDetailed(
			mip,
			spec.angleRad,
			Math.min(72, Math.max(14, baseR)),
			jawCenter,
			options?.calibration,
		);
	});

	const rawRadii = detailedRays.map((r) => r.radius);
	const hitIndices = detailedRays
		.map((r, i) => (r.hasBoneSignal ? i : -1))
		.filter((idx) => idx >= 0);

	const chordRadiusAtRay = (idxA: number, rA: number, idxB: number, rB: number, idxTarget: number): number => {
		const specA = specs[idxA];
		const specB = specs[idxB];
		const specT = specs[idxTarget];
		if (!specA || !specB || !specT) return 0.5 * (rA + rB);
		const t = idxB > idxA ? (idxTarget - idxA) / (idxB - idxA) : 0.5;
		const ax = -rA * Math.cos(specA.angleRad);
		const ay = rA * Math.sin(specA.angleRad);
		const bx = -rB * Math.cos(specB.angleRad);
		const by = rB * Math.sin(specB.angleRad);
		return Math.hypot(ax * (1 - t) + bx * t, ay * (1 - t) + by * t);
	};

	if (hitIndices.length >= 2) {
		const firstHit = hitIndices[0] ?? 0;
		const lastHit = hitIndices[hitIndices.length - 1] ?? rawRadii.length - 1;
		for (let i = 0; i < rawRadii.length; i++) {
			if (detailedRays[i]?.hasBoneSignal) continue;
			if (i < firstHit) {
				rawRadii[i] = detailedRays[firstHit]?.radius ?? rawRadii[i] ?? 40;
			} else if (i > lastHit) {
				rawRadii[i] = detailedRays[lastHit]?.radius ?? rawRadii[i] ?? 40;
			} else {
				let prevIdx = firstHit;
				let nextIdx = lastHit;
				for (const h of hitIndices) {
					if (h < i) prevIdx = h;
					if (h > i) {
						nextIdx = h;
						break;
					}
				}
				const rPrev = detailedRays[prevIdx]?.radius ?? 40;
				const rNext = detailedRays[nextIdx]?.radius ?? 40;
				rawRadii[i] = chordRadiusAtRay(prevIdx, rPrev, nextIdx, rNext, i);
			}
		}
	}

	const isSectorOrHemi =
		forceSingleArc ||
		jawCenter.isHemiJaw ||
		options?.jawClass === "hemi_jaw_left" ||
		options?.jawClass === "hemi_jaw_right" ||
		(Boolean(options?.isSmallFov) && jawCenter.archSpanXMm < 46);

	const allowSymmetry =
		!jawCenter.isHemiJaw &&
		!isSectorOrHemi &&
		options?.jawClass !== "hemi_jaw_left" &&
		options?.jawClass !== "hemi_jaw_right";

	// Mirror unilateral metal/dropout shadows from contralateral bone radius on bilateral arches
	if (allowSymmetry && jawCenter.archSpanXMm >= 44) {
		for (let i = 0; i < rawRadii.length; i++) {
			if (detailedRays[i]?.hasBoneSignal) continue;
			const oppIdx = lastSpecIdx - i;
			if (detailedRays[oppIdx]?.hasBoneSignal) {
				const oppR = detailedRays[oppIdx]?.radius ?? rawRadii[i] ?? 40;
				const curR = rawRadii[i] ?? oppR;
				rawRadii[i] = 0.85 * oppR + 0.15 * curR;
			}
		}
	}

	// Robust polar-harmonic model fit on bilateral arches rejects starburst/metal chord collapse!
	if (allowSymmetry && jawCenter.archSpanXMm >= 44 && hitIndices.length >= 6) {
		const hitPts = hitIndices.map((idx) => {
			const sp = specs[idx];
			const r = rawRadii[idx] ?? 40;
			const u = jawCenter.centerX - r * Math.cos(sp?.angleRad ?? 0);
			const v = jawCenter.centerY + anteriorSign * r * Math.sin(sp?.angleRad ?? 0);
			return { u, v, w: idx >= 4 && idx <= 11 ? 1.35 : 1.0 };
		});
		const harmonic = fitRobustPolarHarmonicArch(
			hitPts,
			jawCenter.centerX,
			jawCenter.centerY,
			anteriorSign,
			true,
		);
		if (harmonic.valid) {
			for (let i = 0; i < specs.length; i++) {
				const sp = specs[i];
				if (!sp) continue;
				const modelR = evalPolarHarmonicRadius(harmonic, sp.angleRad);
				const curR = rawRadii[i] ?? modelR;
				if (!detailedRays[i]?.hasBoneSignal) {
					rawRadii[i] = modelR;
				} else if (curR < modelR - 5.5 || curR > modelR + 7.0) {
					// Pull extreme lingual metal dropouts or lateral ramus flares back toward harmonic U-arch
					rawRadii[i] = modelR;
				} else {
					rawRadii[i] = 0.72 * curR + 0.28 * modelR;
				}
			}
		}
	}

	// Convex U-arch spike guard
	if (allowSymmetry && jawCenter.archSpanXMm >= 44) {
		for (let pass = 0; pass < 3; pass++) {
			for (let i = 1; i < rawRadii.length - 1; i++) {
				const rPrev = rawRadii[i - 1] ?? 40;
				const rCur = rawRadii[i] ?? 40;
				const rNext = rawRadii[i + 1] ?? 40;
				const chordR = chordRadiusAtRay(i - 1, rPrev, i + 1, rNext, i);
				if (rCur < chordR - 3.0 || rCur > chordR + 5.0) {
					rawRadii[i] = chordR;
				}
			}
		}
	}

	// 1D Median filter
	const medRadii = rawRadii.map((cur, i) => {
		const prev = rawRadii[Math.max(0, i - 1)] ?? cur;
		const next = rawRadii[Math.min(rawRadii.length - 1, i + 1)] ?? cur;
		return [prev, cur, next].sort((a, b) => a - b)[1] ?? cur;
	});

	// Step Clamping (<= 5.0 mm delta on bilateral arches, <= 8.0 mm on small FOV)
	const maxStepDeltaMm = allowSymmetry && jawCenter.archSpanXMm >= 44 ? 5.0 : 8.0;
	for (let i = 1; i < medRadii.length; i++) {
		const curVal = medRadii[i] ?? 40;
		const prevVal = medRadii[i - 1] ?? curVal;
		const diff = curVal - prevVal;
		if (Math.abs(diff) > maxStepDeltaMm) medRadii[i] = prevVal + Math.sign(diff) * maxStepDeltaMm;
	}
	for (let i = medRadii.length - 2; i >= 0; i--) {
		const curVal = medRadii[i] ?? 40;
		const nextVal = medRadii[i + 1] ?? curVal;
		const diff = curVal - nextVal;
		if (Math.abs(diff) > maxStepDeltaMm) medRadii[i] = nextVal + Math.sign(diff) * maxStepDeltaMm;
	}

	const symRadii = [...medRadii];
	if (allowSymmetry) {
		for (let i = 0; i < halfSpecCount; i++) {
			const hitR = detailedRays[i]?.hasBoneSignal;
			const hitL = detailedRays[lastSpecIdx - i]?.hasBoneSignal;
			if (!hitR || !hitL) continue;
			const rR = medRadii[i] ?? 40;
			const rL = medRadii[lastSpecIdx - i] ?? 40;
			if (Math.abs(rR - rL) <= 10.0) {
				const rMean = 0.5 * (rR + rL);
				symRadii[i] = 0.9 * rR + 0.1 * rMean;
				symRadii[lastSpecIdx - i] = 0.9 * rL + 0.1 * rMean;
			}
		}
	}

	const rawSignalMask = detailedRays.map((dr, i) => {
		if (dr.hasBoneSignal) return true;
		if (allowSymmetry && jawCenter.archSpanXMm >= 44) {
			return Boolean(detailedRays[lastSpecIdx - i]?.hasBoneSignal);
		}
		return false;
	});
	const smoothMask = rawSignalMask.some(Boolean) ? rawSignalMask : symRadii.map(() => true);
	const maskedBase = smoothMasked1D(symRadii, smoothMask, 0.72);
	const maskedFront = allowSymmetry && jawCenter.archSpanXMm >= 44
		? smoothMasked1D(symRadii, smoothMask, 1.45)
		: maskedBase;
	const smoothedRadii = symRadii.map((cur, i) => {
		const baseVal = Number.isFinite(maskedBase[i]) ? (maskedBase[i] ?? cur) : cur;
		if (!allowSymmetry || jawCenter.archSpanXMm < 44) return baseVal;
		const spec = specs[i];
		const distFromMidlineMm = spec ? Math.abs(baseVal * Math.cos(spec.angleRad)) : 30;
		const fade = applyFrontArchFade(distFromMidlineMm, 10, 30);
		if (fade <= 0) return baseVal;
		const frontVal = Number.isFinite(maskedFront[i]) ? (maskedFront[i] ?? baseVal) : baseVal;
		const blend = 0.55 * fade;
		return baseVal * (1 - blend) + frontVal * blend;
	});

	return specs.map((spec, i) => {
		const def = defaultAnchors[i] ?? fallbackAnchor;
		const r = smoothedRadii[i] ?? 40.0;
		let u = jawCenter.centerX - r * Math.cos(spec.angleRad);
		let v = jawCenter.centerY + anteriorSign * r * Math.sin(spec.angleRad);

		if (isSectorOrHemi) {
			const inBoundsIdx = hitIndices.length >= 2
				? hitIndices
				: detailedRays.map((dr, idx) => (dr.inFov ? idx : -1)).filter((idx) => idx >= 0);
			const firstHit = inBoundsIdx[0];
			const lastHit = inBoundsIdx[inBoundsIdx.length - 1];
			if (firstHit !== undefined && lastHit !== undefined && inBoundsIdx.length >= 2) {
				const mappedIdx = lastSpecIdx > 0 ? firstHit + (i / lastSpecIdx) * (lastHit - firstHit) : firstHit;
				const lo = Math.floor(mappedIdx);
				const hi = Math.min(lastSpecIdx, lo + 1);
				const frac = mappedIdx - lo;
				const effR = (smoothedRadii[lo] ?? r) * (1 - frac) + (smoothedRadii[hi] ?? r) * frac;
				const effA = (specs[lo]?.angleRad ?? spec.angleRad) * (1 - frac) + (specs[hi]?.angleRad ?? spec.angleRad) * frac;
				u = jawCenter.centerX - effR * Math.cos(effA);
				v = jawCenter.centerY + anteriorSign * effR * Math.sin(effA);
			}
		}

		// Local ridge snap in head frame (glare/metal safe, skips anterior center to prevent lingual drift)
		const curHu = sampleHeadFrameBoneHu(mip, headFrame, u, v, metalCap, boneFloorHu);
		const isAnteriorBilateral = allowSymmetry && jawCenter.archSpanXMm >= 44 && i >= 6 && i <= 9;
		if (jawCenter.hasSignal && curHu < boneFloorHu && !isAnteriorBilateral) {
			let bestScore = -1e9;
			let bestU = u;
			let bestV = v;
			const spanMm = (i <= 1 || i >= 14) ? 5.0 : 2.5;
			for (let dr = -spanMm; dr <= spanMm; dr += 0.625) {
				const cu = u - dr * Math.cos(spec.angleRad);
				const cv = v + anteriorSign * dr * Math.sin(spec.angleRad);
				const hu = sampleHeadFrameBoneHu(mip, headFrame, cu, cv, metalCap, boneFloorHu);
				if (hu >= boneFloorHu) {
					const score = hu - Math.abs(dr) * 65;
					if (score > bestScore) {
						bestScore = score;
						bestU = cu;
						bestV = cv;
					}
				}
			}
			u = bestU;
			v = bestV;
		}

		const wPt = headToWorldFrame(headFrame, u, v);
		return {
			id: `a-${spec.fdi}`,
			toothFdi: spec.fdi,
			labelRu: def?.labelRu ?? spec.fdi,
			positionMm: {
				x: Number(clampWorldX(wPt.x).toFixed(2)),
				y: Number(clampWorldY(wPt.y).toFixed(2)),
			},
			isQuadrantRight: spec.isRight,
		};
	});
}

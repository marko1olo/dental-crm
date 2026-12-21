/**
 * DENTE CRM — CBCT FDI Dental Arch Anchor Fitting & Harmonization
 * Standards: DICOM Part 3, FDI Two-Digit Notation (11..48), Mandate 8b (<= 120 lines).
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
import { sampleMipHUContinuous } from "../cbctAutoArchTypes";
import type { MipSlabRef } from "./polarRayTracer";
import { computeJawCenter, rayTraceRidgeRadiusDetailed } from "./polarRayTracer";
import { traceSingleArcPointsMm } from "./singleArcPcaTracer";
import type { CbctJawGeometryClass } from "@dental/shared/radiology";

const ANGLE_DEGS = [-26, -6, 12, 28, 44, 60, 74, 87, 93, 106, 120, 136, 152, 168, 186, 206];
const MAND_FDI = ["48", "47", "46", "45", "44", "43", "42", "41", "31", "32", "33", "34", "35", "36", "37", "38"];
const MAX_FDI = ["18", "17", "16", "15", "14", "13", "12", "11", "21", "22", "23", "24", "25", "26", "27", "28"];

export interface DetectArchCentroidsOptions {
	calibration?: CbctHuCalibrationResult;
	jawClass?: CbctJawGeometryClass;
	isSmallFov?: boolean;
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

/**
 * Detects anatomical dental arch centroids via polar ray casting and fits FDI anchors.
 * Avoids forced bilateral symmetry for hemi-jaws, small FOVs, and true asymmetric dentitions.
 */
export function detectDentalArchCentroids(
	mip: MipSlabRef,
	jawType: "mandible" | "maxilla" = "mandible",
	options?: DetectArchCentroidsOptions,
): DentalArchAnchor[] {
	const defaultAnchors = jawType === "mandible" ? DEFAULT_MANDIBULAR_ARCH_ANCHORS : DEFAULT_MAXILLARY_ARCH_ANCHORS;
	const jawCenter = computeJawCenter(mip, options?.calibration);
	const fdiList = jawType === "mandible" ? MAND_FDI : MAX_FDI;

	// Adaptive pediatric/small-arch default scale when bone span is notably narrower than adult 55mm
	const archScale =
		jawCenter.hasSignal && !jawCenter.isHemiJaw && jawCenter.archSpanXMm > 20 && jawCenter.archSpanXMm < 48
			? Math.max(0.65, jawCenter.archSpanXMm / 54.0)
			: 1.0;

	const fallbackAnchor = defaultAnchors[0];
	const specs = buildArchAngleSpecs(ANGLE_DEGS, fdiList);
	const lastSpecIdx = Math.max(0, specs.length - 1);
	const halfSpecCount = Math.floor(specs.length / 2);

	if (jawCenter.pcaAxis) {
		const singleArcPts = traceSingleArcPointsMm(mip, jawCenter, specs.length, options?.calibration);
		if (singleArcPts && singleArcPts.length === specs.length) {
			return specs.map((spec, i) => {
				const def = defaultAnchors[i] ?? fallbackAnchor;
				const pt = singleArcPts[i] ?? { x: jawCenter.centerX, y: jawCenter.centerY };
				return {
					id: `a-${spec.fdi}`,
					toothFdi: spec.fdi,
					labelRu: def?.labelRu ?? spec.fdi,
					positionMm: pt,
					isQuadrantRight: spec.isRight,
				};
			});
		}
	}

	const detailedRays = specs.map((spec, i) => {
		const def = defaultAnchors[i] ?? fallbackAnchor;
		const px = def?.positionMm.x ?? 0;
		const py = def?.positionMm.y ?? 0;
		const baseR = Math.hypot(
			px * archScale - jawCenter.centerX,
			py * archScale - jawCenter.centerY,
		);
		return rayTraceRidgeRadiusDetailed(mip, spec.angleRad, Math.min(72, Math.max(14, baseR)), jawCenter, options?.calibration);
	});

	// Fill missing/out-of-FOV rays via Cartesian chord intersection (never polar-radius bulge into air)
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

	// Gentle Bilateral Symmetry ONLY on full-arch / bilateral volumes
	const isSectorOrHemi =
		jawCenter.isHemiJaw ||
		options?.jawClass === "hemi_jaw_left" ||
		options?.jawClass === "hemi_jaw_right" ||
		(Boolean(options?.isSmallFov) && jawCenter.archSpanXMm < 46);

	const allowSymmetry =
		!jawCenter.isHemiJaw &&
		!isSectorOrHemi &&
		options?.jawClass !== "hemi_jaw_left" &&
		options?.jawClass !== "hemi_jaw_right";

	// Fill unilateral shadow/metal blackout rays from contralateral real bone radius on bilateral arches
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

	// Convex U-arch & metal-streak spike guard on bilateral arches:
	// bridge 1-ray and 2-ray dark gaps (stitched FOV midline dips) and suppress sudden S-bend outward streaks
	if (!jawCenter.isHemiJaw && !isSectorOrHemi && jawCenter.archSpanXMm >= 44) {
		for (let pass = 0; pass < 4; pass++) {
			for (let i = 1; i < rawRadii.length - 1; i++) {
				const rPrev = rawRadii[i - 1] ?? 40;
				const rCur = rawRadii[i] ?? 40;
				const rNext = rawRadii[i + 1] ?? 40;
				const chordR = chordRadiusAtRay(i - 1, rPrev, i + 1, rNext, i);
				if (rCur < chordR - 3.0 || rCur > chordR + 5.0) {
					rawRadii[i] = chordR;
				}
			}
			for (let i = 2; i < rawRadii.length - 2; i++) {
				const rPrev2 = rawRadii[i - 2] ?? 40;
				const rCur = rawRadii[i] ?? 40;
				const rNext2 = rawRadii[i + 2] ?? 40;
				const wideChordR = chordRadiusAtRay(i - 2, rPrev2, i + 2, rNext2, i);
				if (rCur < wideChordR - 4.0 || rCur > wideChordR + 6.0) {
					rawRadii[i] = wideChordR;
				}
			}
		}
	}

	// 1D Median Filter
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
			const asym = Math.abs(rR - rL);
			// Preserve genuine skeletal/crossbite asymmetry (> 10mm) without warping the real arch
			if (asym <= 10.0) {
				const rMean = 0.5 * (rR + rL);
				symRadii[i] = 0.9 * rR + 0.1 * rMean;
				symRadii[lastSpecIdx - i] = 0.9 * rL + 0.1 * rMean;
			}
		}
	}

	// Masked 1D Gaussian Smoothing (Oraxis `_smooth`) + raised-cosine front-arch fade (`_front_fade`):
	// prevents missing distal 7-8 molar rays from pulling arch ends inward, while damping incisor jitter.
	const rawSignalMask = detailedRays.map((dr, i) => {
		if (dr.hasBoneSignal) return true;
		if (allowSymmetry && jawCenter.archSpanXMm >= 44) {
			const oppIdx = lastSpecIdx - i;
			if (detailedRays[oppIdx]?.hasBoneSignal) return true;
		}
		return false;
	});
	const hasAnyValidMask = rawSignalMask.some(Boolean);
	const smoothMask = hasAnyValidMask ? rawSignalMask : symRadii.map(() => true);
	const maskedBase = smoothMasked1D(symRadii, smoothMask, 0.72);
	const maskedFront = allowSymmetry && jawCenter.archSpanXMm >= 44
		? smoothMasked1D(symRadii, smoothMask, 1.8)
		: maskedBase;
	const smoothedRadii = symRadii.map((cur, i) => {
		const baseVal = Number.isFinite(maskedBase[i]) ? (maskedBase[i] ?? cur) : cur;
		if (!allowSymmetry || jawCenter.archSpanXMm < 44) {
			return baseVal;
		}
		const spec = specs[i];
		const distFromMidlineMm = spec ? Math.abs(baseVal * Math.cos(spec.angleRad)) : 30;
		const fade = applyFrontArchFade(distFromMidlineMm, 10, 30);
		if (fade <= 0) return baseVal;
		const frontVal = Number.isFinite(maskedFront[i]) ? (maskedFront[i] ?? baseVal) : baseVal;
		const blend = 0.65 * fade;
		return baseVal * (1 - blend) + frontVal * blend;
	});

	const marginMm = 1.5;
	const clampX = (x: number) =>
		Math.max(jawCenter.fovMinX + marginMm, Math.min(jawCenter.fovMaxX - marginMm, x));
	const clampY = (y: number) =>
		Math.max(jawCenter.fovMinY + marginMm, Math.min(jawCenter.fovMaxY - marginMm, y));

	const boneFloorHu = Math.max(240, options?.calibration?.cancellousBoneThresholdHu ?? 300);
	const metalCap = Math.min(3500, Math.max(2800, options?.calibration?.metalArtifactThresholdHu ?? 2800));

	// Build raw physical anchors with local cortical/trabecular ridge snap guard so anchors never fall into air (-1000..150 HU)
	const anchors = specs.map((spec, i) => {
		const def = defaultAnchors[i] ?? fallbackAnchor;
		const r = smoothedRadii[i] ?? 40.0;
		let posX = jawCenter.centerX - r * Math.cos(spec.angleRad);
		let posY = jawCenter.centerY + jawCenter.anteriorSignY * r * Math.sin(spec.angleRad);

		// For small FOV / hemi-jaw, clamp strictly inside the active bone FOV segment
		if (isSectorOrHemi) {
			const inBoundsIdx = hitIndices.length >= 2
				? hitIndices
				: detailedRays.map((dr, idx) => (dr.inFov ? idx : -1)).filter((idx) => idx >= 0);
			const firstHit = inBoundsIdx[0];
			const lastHit = inBoundsIdx[inBoundsIdx.length - 1];
			if (firstHit !== undefined && lastHit !== undefined && inBoundsIdx.length >= 2) {
				const minHit = firstHit;
				const maxHit = lastHit;
				const mappedIdx = lastSpecIdx > 0 ? minHit + (i / lastSpecIdx) * (maxHit - minHit) : minHit;
				const lo = Math.floor(mappedIdx);
				const hi = Math.min(lastSpecIdx, lo + 1);
				const frac = mappedIdx - lo;
				const rLo = smoothedRadii[lo] ?? r;
				const rHi = smoothedRadii[hi] ?? rLo;
				const aLo = specs[lo]?.angleRad ?? spec.angleRad;
				const aHi = specs[hi]?.angleRad ?? spec.angleRad;
				const effR = rLo * (1 - frac) + rHi * frac;
				const effA = aLo * (1 - frac) + aHi * frac;
				posX = jawCenter.centerX - effR * Math.cos(effA);
				posY = jawCenter.centerY + jawCenter.anteriorSignY * effR * Math.sin(effA);
			}
			posX = clampX(posX);
			posY = clampY(posY);
		}

		// Local Ridge Snap Guard: if smoothed point fell slightly off the thin cortical plate,
		// search within +/-2.5 mm along the ray for non-metal bone/crown crest;
		// skip anterior midline gap (i=6..9) on bilateral arches UNLESS the anchor fell into ambient exterior air outside stitched FOV cylinders (<= -650 HU).
		const rawAtCurrent = sampleMipHUContinuous(mip, posX, posY);
		const isOutsideStitchedFovVoid = rawAtCurrent <= -650;
		const skipAnteriorMidlineSnap = allowSymmetry && jawCenter.archSpanXMm >= 44 && i >= 6 && i <= 9 && !isOutsideStitchedFovVoid;
		if (jawCenter.hasSignal && !skipAnteriorMidlineSnap) {
			const curHu = Math.min(rawAtCurrent, metalCap);
			const titaniumGuardHu = Math.max(3650, (options?.calibration?.metalArtifactThresholdHu ?? 3200) + 600);
			if (isOutsideStitchedFovVoid) {
				let bestDist = Number.POSITIVE_INFINITY;
				let bestInFovScore = -1e9;
				let bestX = posX;
				let bestY = posY;
				const rayAngle = spec.angleRad;
				const isAnteriorBilateral = allowSymmetry && jawCenter.archSpanXMm >= 44 && i >= 6 && i <= 9;
				const maxVoidSearchMm = isAnteriorBilateral ? 3.5 : 10.0;
				for (let dr = -maxVoidSearchMm; dr <= maxVoidSearchMm; dr += 0.5) {
					const cx = posX - dr * Math.cos(rayAngle);
					const cy = posY + jawCenter.anteriorSignY * dr * Math.sin(rayAngle);
					if (cx < jawCenter.fovMinX + 1 || cx > jawCenter.fovMaxX - 1 || cy < jawCenter.fovMinY + 1 || cy > jawCenter.fovMaxY - 1) continue;
					const rawSample = sampleMipHUContinuous(mip, cx, cy);
					if (rawSample <= -450 || rawSample >= titaniumGuardHu) continue;
					const capped = Math.min(rawSample, metalCap);
					const score = (capped >= 150 ? 600 : 100) + Math.min(400, capped) - Math.abs(dr) * 35;
					if (score > bestInFovScore || (score === bestInFovScore && Math.abs(dr) < bestDist)) {
						bestInFovScore = score;
						bestDist = Math.abs(dr);
						bestX = cx;
						bestY = cy;
					}
				}
				posX = bestX;
				posY = bestY;
			} else if (curHu < boneFloorHu) {
				let bestHu = curHu;
				let bestX = posX;
				let bestY = posY;
				let bestScore = -1e9;
				const rayAngle = spec.angleRad;
				const snapSpanMm = (i <= 1 || i >= 14) ? 5.5 : 2.5;
				for (let dr = -snapSpanMm; dr <= snapSpanMm; dr += 0.625) {
					const cx = posX - dr * Math.cos(rayAngle);
					const cy = posY + jawCenter.anteriorSignY * dr * Math.sin(rayAngle);
					if (cx < jawCenter.fovMinX + 1 || cx > jawCenter.fovMaxX - 1 || cy < jawCenter.fovMinY + 1 || cy > jawCenter.fovMaxY - 1) continue;
					const rawSample = sampleMipHUContinuous(mip, cx, cy);
					if (rawSample >= titaniumGuardHu) continue;
					const hu = Math.min(rawSample, metalCap);
					if (hu >= boneFloorHu) {
						const score = hu - Math.abs(dr) * 60;
						if (score > bestScore) {
							bestScore = score;
							bestHu = hu;
							bestX = cx;
							bestY = cy;
						}
					}
				}
				if (bestHu < boneFloorHu) {
					for (let dy = -2.0; dy <= 2.0; dy += 1.0) {
						for (let dx = -2.0; dx <= 2.0; dx += 1.0) {
							const cx = posX + dx;
							const cy = posY + dy;
							if (cx < jawCenter.fovMinX + 1 || cx > jawCenter.fovMaxX - 1 || cy < jawCenter.fovMinY + 1 || cy > jawCenter.fovMaxY - 1) continue;
							const rawSample = sampleMipHUContinuous(mip, cx, cy);
							if (rawSample >= titaniumGuardHu) continue;
							const hu = Math.min(rawSample, metalCap);
							if (hu >= boneFloorHu) {
								const score = hu - Math.hypot(dx, dy) * 80;
								if (score > bestScore) {
									bestScore = score;
									bestHu = hu;
									bestX = cx;
									bestY = cy;
								}
							}
						}
					}
				}
				posX = bestX;
				posY = bestY;
			}
		}

		posX = clampX(posX);
		posY = clampY(posY);

		return {
			id: `a-${spec.fdi}`,
			toothFdi: spec.fdi,
			labelRu: def?.labelRu ?? spec.fdi,
			positionMm: { x: Number(posX.toFixed(2)), y: Number(posY.toFixed(2)) },
			isQuadrantRight: spec.isRight,
		};
	});

	return anchors;
}

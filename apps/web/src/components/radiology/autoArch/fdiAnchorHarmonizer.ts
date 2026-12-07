/**
 * DENTE CRM — CBCT FDI Dental Arch Anchor Fitting & Harmonization
 * Standards: DICOM Part 3, FDI Two-Digit Notation (11..48), Mandate 8b (<= 120 lines).
 */

import {
	type DentalArchAnchor,
	DEFAULT_MANDIBULAR_ARCH_ANCHORS,
	DEFAULT_MAXILLARY_ARCH_ANCHORS,
} from "../dentalCurveEngine";
import type { CbctHuCalibrationResult } from "../cbctAutoArchTypes";
import type { MipSlabRef } from "./polarRayTracer";
import { computeJawCenter, rayTraceRidgeRadiusDetailed } from "./polarRayTracer";
import type { CbctJawGeometryClass } from "@dental/shared/radiology";

const ANGLE_DEGS = [-14, 0, 16, 30, 45, 60, 74, 87, 93, 106, 120, 135, 150, 164, 180, 194];
const MAND_FDI = ["48", "47", "46", "45", "44", "43", "42", "41", "31", "32", "33", "34", "35", "36", "37", "38"];
const MAX_FDI = ["18", "17", "16", "15", "14", "13", "12", "11", "21", "22", "23", "24", "25", "26", "27", "28"];

export interface DetectArchCentroidsOptions {
	calibration?: CbctHuCalibrationResult;
	jawClass?: CbctJawGeometryClass;
	isSmallFov?: boolean;
}

/**
 * Detects anatomical dental arch centroids via polar ray casting and fits 16 FDI anchors.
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
	const specs = ANGLE_DEGS.map((deg, i) => ({
		fdi: fdiList[i] ?? "46",
		angleRad: (deg * Math.PI) / 180,
		isRight: i < 8,
	}));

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

	// Convex U-arch guard on full bilateral arches: prevent sharp inward tongue-collapse dips (> 7mm below neighbor chord)
	if (!jawCenter.isHemiJaw && !options?.isSmallFov && jawCenter.archSpanXMm >= 60) {
		for (let pass = 0; pass < 2; pass++) {
			for (let i = 1; i < rawRadii.length - 1; i++) {
				const rPrev = rawRadii[i - 1] ?? 40;
				const rCur = rawRadii[i] ?? 40;
				const rNext = rawRadii[i + 1] ?? 40;
				const chordR = chordRadiusAtRay(i - 1, rPrev, i + 1, rNext, i);
				if (rCur < chordR - 7.0) {
					rawRadii[i] = chordR;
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

	// Step Clamping (<= 8 mm delta)
	for (let i = 1; i < medRadii.length; i++) {
		const curVal = medRadii[i] ?? 40;
		const prevVal = medRadii[i - 1] ?? curVal;
		const diff = curVal - prevVal;
		if (Math.abs(diff) > 8.0) medRadii[i] = prevVal + Math.sign(diff) * 8.0;
	}
	for (let i = medRadii.length - 2; i >= 0; i--) {
		const curVal = medRadii[i] ?? 40;
		const nextVal = medRadii[i + 1] ?? curVal;
		const diff = curVal - nextVal;
		if (Math.abs(diff) > 8.0) medRadii[i] = nextVal + Math.sign(diff) * 8.0;
	}

	// Gentle Bilateral Symmetry ONLY on full-arch bilateral volumes with genuine bone signal on both sides and low natural asymmetry
	const allowSymmetry =
		!jawCenter.isHemiJaw &&
		!options?.isSmallFov &&
		options?.jawClass !== "hemi_jaw_left" &&
		options?.jawClass !== "hemi_jaw_right";

	const symRadii = [...medRadii];
	if (allowSymmetry) {
		for (let i = 0; i < 8; i++) {
			const hitR = detailedRays[i]?.hasBoneSignal;
			const hitL = detailedRays[15 - i]?.hasBoneSignal;
			if (!hitR || !hitL) continue;
			const rR = medRadii[i] ?? 40;
			const rL = medRadii[15 - i] ?? 40;
			const asym = Math.abs(rR - rL);
			// Preserve genuine skeletal/crossbite asymmetry (> 10mm) without warping the real arch
			if (asym <= 10.0) {
				const rMean = 0.5 * (rR + rL);
				symRadii[i] = 0.9 * rR + 0.1 * rMean;
				symRadii[15 - i] = 0.9 * rL + 0.1 * rMean;
			}
		}
	}

	// 1D Gaussian Smoothing
	const smoothedRadii = symRadii.map((cur, i) => {
		const prev = symRadii[Math.max(0, i - 1)] ?? cur;
		const next = symRadii[Math.min(symRadii.length - 1, i + 1)] ?? cur;
		return 0.2 * prev + 0.6 * cur + 0.2 * next;
	});

	return specs.map((spec, i) => {
		const def = defaultAnchors[i] ?? fallbackAnchor;
		const r = smoothedRadii[i] ?? 40.0;
		const posX = Number((jawCenter.centerX - r * Math.cos(spec.angleRad)).toFixed(2));
		const posY = Number((jawCenter.centerY + jawCenter.anteriorSignY * r * Math.sin(spec.angleRad)).toFixed(2));
		return {
			id: `a-${spec.fdi}`,
			toothFdi: spec.fdi,
			labelRu: def?.labelRu ?? spec.fdi,
			positionMm: { x: posX, y: posY },
			isQuadrantRight: spec.isRight,
		};
	});
}

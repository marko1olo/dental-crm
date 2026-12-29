/**
 * cephQualityAndWhatIf.ts — Pure cephalometric QA, What-If shift simulator,
 * Jarabak ratio, Slavicek lower facial height ratio, Eastman & Kim indicators
 * (CBCT-W5 / Oraxis CT parity).
 *
 * SPDX-License-Identifier: MIT
 * Copyright (c) 2026 Vladislav Fisenko, Yuri Ponyk (Oraxis developers).
 * Source: Oraxis CT 0.4.9 (installed copy, license SHA-256 af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5).
 * Full license text: research/oraxis_ct_reference/ORAXIS_MIT_LICENSE.txt
 * Extracted spec: research/oraxis_ct_reference/extracted_specs/ceph_formulas_spec.md
 *
 * Zero DOM dependencies, zero silent fallbacks, zero NaN outputs.
 */

import {
	calculateCephalometrics,
	distance,
	type CephalometricAnalysisResult,
	type LandmarkKey,
	type LandmarkMap,
	type Point2D,
} from "../../orthodontics/cephalometricMath";
import {
	CEPH_DOUBT_PARAMS,
	CEPH_NOTE_DOUBT_REASONS_RU,
	CEPH_TYPICAL_2D_SD_MM,
	KIM_EXTRACTION_INDEX_NORM,
	computeCephDoubtThresholdMm,
	computeKimExtractionIndex,
	getCephFollowCascadeForLandmark,
	isValidCephScale,
	signedDistanceToLinePx,
	type CephFollowLandmarkKey,
	type KimExtractionZone,
} from "./cephOraxisNorms";

export * from "./cephOraxisNorms";

export type CephDoubtCode =
	| "out_of_frame"
	| "invalid_coordinate"
	| "invalid_scale"
	| "anatomical_outlier"
	| "bilateral_asymmetry"
	| "degenerate_cranial_base"
	| "sella_uncertain"
	| "sella_fov_edge"
	| "metal_near_lower_incisor"
	| "frankfurt_unreliable"
	| "insufficient_contour_points";

export type CephDoubtSeverity = "warning" | "error";

export interface CephLandmarkDoubt {
	readonly key: LandmarkKey | "Co";
	readonly code: CephDoubtCode;
	readonly severity: CephDoubtSeverity;
	readonly messageRu: string;
	readonly distanceMm?: number | undefined;
	readonly thresholdMm?: number | undefined;
	readonly affectedFollowPoints?: readonly CephFollowLandmarkKey[] | undefined;
	readonly affectedMetricsRu?: readonly string[] | undefined;
}

export interface BilateralLandmarkPair {
	readonly left?: Point2D | undefined;
	readonly right?: Point2D | undefined;
}

export interface BilateralCephPairs {
	readonly Go?: BilateralLandmarkPair | undefined;
	readonly Ar?: BilateralLandmarkPair | undefined;
	readonly Or?: BilateralLandmarkPair | undefined;
	readonly Co?: BilateralLandmarkPair | undefined;
}

export interface EvaluateCephDoubtsOptions {
	readonly scaleMmPerPixel?: number | undefined;
	readonly bilateralPairs?: BilateralCephPairs | undefined;
	readonly asymmetryThresholdMm?: number | undefined;
	readonly kDoubt?: number | undefined;
	readonly floorMm?: number | undefined;
	/** Explicit Oraxis `NOTE_DOUBT` flags and contour density context. */
	readonly sellaUncertain?: boolean | undefined;
	readonly sellaAtFovEdge?: boolean | undefined;
	readonly metalNearLowerIncisor?: boolean | undefined;
	readonly frankfurtUnreliable?: boolean | undefined;
	readonly contourPointCount?: number | undefined;
}

interface NormalizedBounds {
	readonly sMin: number;
	readonly sMax: number;
	readonly tMin: number;
	readonly tMax: number;
}

/**
 * Permissive anatomical envelopes expressed in cranial-base units (S -> N = 1.0,
 * perpendicular inferior axis downward toward face = +t).
 * Covers normal Class I, severe Class II/III, hyper- and hypodivergent growth patterns
 * without false positives on valid cephalometric tracings.
 */
const ANATOMICAL_ENVELOPES_SN: Readonly<Record<LandmarkKey, NormalizedBounds>> = {
	S: { sMin: -0.25, sMax: 0.25, tMin: -0.25, tMax: 0.25 },
	N: { sMin: 0.75, sMax: 1.25, tMin: -0.25, tMax: 0.25 },
	Or: { sMin: 0.15, sMax: 1.45, tMin: -0.05, tMax: 1.05 },
	Po: { sMin: -0.95, sMax: 0.35, tMin: -0.15, tMax: 0.95 },
	ANS: { sMin: 0.35, sMax: 1.75, tMin: 0.35, tMax: 1.75 },
	PNS: { sMin: -0.65, sMax: 0.65, tMin: 0.25, tMax: 1.55 },
	A: { sMin: 0.25, sMax: 1.65, tMin: 0.50, tMax: 1.95 },
	B: { sMin: -0.10, sMax: 1.60, tMin: 0.95, tMax: 2.65 },
	Pog: { sMin: -0.15, sMax: 1.65, tMin: 1.20, tMax: 3.05 },
	Gn: { sMin: -0.25, sMax: 1.55, tMin: 1.35, tMax: 3.25 },
	Me: { sMin: -0.45, sMax: 1.40, tMin: 1.45, tMax: 3.40 },
	Go: { sMin: -1.30, sMax: 0.25, tMin: 0.65, tMax: 2.35 },
	Ba: { sMin: -1.20, sMax: 0.15, tMin: 0.05, tMax: 1.25 },
	Ar: { sMin: -1.10, sMax: 0.20, tMin: 0.10, tMax: 1.45 },
	Pt: { sMin: -0.55, sMax: 0.70, tMin: 0.00, tMax: 1.20 },
	Prn: { sMin: 0.70, sMax: 2.20, tMin: 0.25, tMax: 1.75 },
	Ls: { sMin: 0.45, sMax: 1.95, tMin: 0.70, tMax: 2.25 },
	Li: { sMin: 0.30, sMax: 1.90, tMin: 0.95, tMax: 2.60 },
	Pog_prime: { sMin: 0.00, sMax: 1.85, tMin: 1.20, tMax: 3.10 },
	U1t: { sMin: 0.30, sMax: 1.80, tMin: 0.75, tMax: 2.35 },
	U1a: { sMin: 0.15, sMax: 1.60, tMin: 0.40, tMax: 1.85 },
	L1t: { sMin: 0.15, sMax: 1.70, tMin: 0.80, tMax: 2.40 },
	L1a: { sMin: -0.25, sMax: 1.35, tMin: 1.20, tMax: 3.00 },
	Mo: { sMin: -0.35, sMax: 1.15, tMin: 0.65, tMax: 2.10 },
};

const LANDMARK_LABELS_RU: Readonly<Record<LandmarkKey | "Co", string>> = {
	S: "S (Турецкое седло)",
	N: "N (Назион)",
	Or: "Or (Орбитале)",
	Po: "Po (Порион)",
	ANS: "ANS (Передняя носовая ость)",
	PNS: "PNS (Задняя носовая ость)",
	A: "A (Субспинале)",
	B: "B (Супраментале)",
	Pog: "Pog (Погонион)",
	Gn: "Gn (Гнатион)",
	Me: "Me (Ментон)",
	Go: "Go (Гонион)",
	Ba: "Ba (Базион)",
	Ar: "Ar (Артикуляре)",
	Pt: "Pt (Птеригоид)",
	Prn: "Prn (Проназале)",
	Ls: "Ls (Верхняя губа)",
	Li: "Li (Нижняя губа)",
	Pog_prime: "Pog' (Кожный погонион)",
	U1t: "U1t (Край верхнего резца)",
	U1a: "U1a (Апекс верхнего резца)",
	L1t: "L1t (Край нижнего резца)",
	L1a: "L1a (Апекс нижнего резца)",
	Mo: "Mo (Смыкание моляров)",
	Co: "Co (Кондилион)",
};

const BILATERAL_KEYS: readonly ("Go" | "Ar" | "Or" | "Co")[] = ["Go", "Ar", "Or", "Co"];
const ALL_LANDMARK_KEYS: readonly LandmarkKey[] = [
	"S",
	"N",
	"Or",
	"Po",
	"ANS",
	"PNS",
	"A",
	"B",
	"Pog",
	"Gn",
	"Me",
	"Go",
	"Ba",
	"Ar",
	"Pt",
	"Prn",
	"Ls",
	"Li",
	"Pog_prime",
	"U1t",
	"U1a",
	"L1t",
	"L1a",
	"Mo",
];

function formatRuOneDecimal(value: number): string {
	const safe = Object.is(value, -0) ? 0 : value;
	return safe.toFixed(1).replace(".", ",");
}

function buildDoubtWithCascade(
	doubt: Omit<CephLandmarkDoubt, "affectedFollowPoints" | "affectedMetricsRu">,
): CephLandmarkDoubt {
	const cascade = getCephFollowCascadeForLandmark(doubt.key);
	if (cascade.followKeys.length === 0) return doubt;
	const otherFollowKeys = cascade.followKeys.filter((k) => k !== doubt.key);
	const followSuffix =
		otherFollowKeys.length > 0
			? ` Затронет зависимые ориентиры: ${otherFollowKeys.join(", ")}.`
			: "";
	const metricsSuffix =
		cascade.affectedMetricsRu.length > 0
			? ` Пересчитаются: ${cascade.affectedMetricsRu.join(", ")}.`
			: "";
	return {
		...doubt,
		messageRu: `${doubt.messageRu}${followSuffix}${metricsSuffix}`,
		affectedFollowPoints: cascade.followKeys,
		affectedMetricsRu: cascade.affectedMetricsRu,
	};
}

function isFinitePoint(pt: Point2D | undefined): pt is Point2D {
	return Boolean(pt && Number.isFinite(pt.x) && Number.isFinite(pt.y));
}

function buildCranialFrame(landmarks: LandmarkMap): {
	readonly origin: Point2D;
	readonly anteriorUnit: Point2D;
	readonly inferiorUnit: Point2D;
	readonly snLengthPx: number;
} | null {
	const S = landmarks.S;
	const N = landmarks.N;
	if (!isFinitePoint(S) || !isFinitePoint(N)) return null;
	const dx = N.x - S.x;
	const dy = N.y - S.y;
	const snLengthPx = Math.hypot(dx, dy);
	if (!Number.isFinite(snLengthPx) || snLengthPx < 10) return null;

	const anteriorUnit: Point2D = { x: dx / snLengthPx, y: dy / snLengthPx };
	// Candidate perpendicular vector pointing downward in standard screen coordinates (+y down)
	let infX = -anteriorUnit.y;
	let infY = anteriorUnit.x;

	const refCandidates: readonly (Point2D | undefined)[] = [
		landmarks.Me,
		landmarks.Gn,
		landmarks.Pog,
		landmarks.B,
		landmarks.A,
		landmarks.Go,
		landmarks.Ls,
		landmarks.Li,
	];
	let positiveVotes = 0;
	let negativeVotes = 0;
	for (const refPoint of refCandidates) {
		if (!isFinitePoint(refPoint)) continue;
		const refDot = (refPoint.x - S.x) * infX + (refPoint.y - S.y) * infY;
		if (refDot > 0) positiveVotes += 1;
		else if (refDot < 0) negativeVotes += 1;
	}
	if (negativeVotes > positiveVotes) {
		infX = -infX;
		infY = -infY;
	} else if (positiveVotes === 0 && negativeVotes === 0 && infY < 0) {
		infX = -infX;
		infY = -infY;
	}

	return {
		origin: S,
		anteriorUnit,
		inferiorUnit: { x: infX, y: infY },
		snLengthPx,
	};
}

/**
 * Evaluates placed cephalometric landmarks for placement errors, anatomical outliers,
 * and bilateral left/right divergence (Oraxis CT `cephdoubt.pyd` parity).
 */
export function evaluateCephLandmarkDoubts(
	landmarks: LandmarkMap,
	imageWidth: number,
	imageHeight: number,
	options?: EvaluateCephDoubtsOptions,
): readonly CephLandmarkDoubt[] {
	const doubts: CephLandmarkDoubt[] = [];
	const hasValidFrameSize =
		Number.isFinite(imageWidth) &&
		Number.isFinite(imageHeight) &&
		imageWidth > 0 &&
		imageHeight > 0;
	const hasExplicitScale = options?.scaleMmPerPixel !== undefined;
	const hasValidScale =
		hasExplicitScale &&
		Number.isFinite(options.scaleMmPerPixel) &&
		(options.scaleMmPerPixel ?? 0) > 0;
	if (hasExplicitScale && !hasValidScale) {
		doubts.push({
			key: "N",
			code: "invalid_scale",
			severity: "warning",
			messageRu: "Некорректный масштаб снимка — проверьте калибровку в мм/пикс.",
		});
	}
	const scaleMmPerPixel =
		hasValidScale && options?.scaleMmPerPixel !== undefined
			? options.scaleMmPerPixel
			: 0.15;
	const asymmetryThresholdMm =
		options?.asymmetryThresholdMm !== undefined &&
		Number.isFinite(options.asymmetryThresholdMm) &&
		options.asymmetryThresholdMm > 0
			? options.asymmetryThresholdMm
			: CEPH_DOUBT_PARAMS.bilateralDivergenceMm;

	const kDoubt =
		options?.kDoubt !== undefined && Number.isFinite(options.kDoubt) && options.kDoubt > 0
			? options.kDoubt
			: CEPH_DOUBT_PARAMS.kDoubt;
	const floorMm =
		options?.floorMm !== undefined && Number.isFinite(options.floorMm) && options.floorMm >= 0
			? options.floorMm
			: CEPH_DOUBT_PARAMS.floorMm;

	const inFrameKeys = new Set<LandmarkKey>();

	for (const key of ALL_LANDMARK_KEYS) {
		const pt = landmarks[key];
		if (!pt) continue;
		const label = LANDMARK_LABELS_RU[key];
		if (!isFinitePoint(pt)) {
			doubts.push(
				buildDoubtWithCascade({
					key,
					code: "invalid_coordinate",
					severity: "error",
					messageRu: `${label}: некорректные координаты точки.`,
				}),
			);
			continue;
		}
		if (
			hasValidFrameSize &&
			(pt.x < 0 || pt.y < 0 || pt.x > imageWidth || pt.y > imageHeight)
		) {
			doubts.push(
				buildDoubtWithCascade({
					key,
					code: "out_of_frame",
					severity: "error",
					messageRu: `${label}: Вне поля снимка.`,
				}),
			);
			continue;
		}
		inFrameKeys.add(key);
	}

	if (inFrameKeys.has("S") && inFrameKeys.has("N")) {
		const S = landmarks.S;
		const N = landmarks.N;
		if (S && N) {
			const snDist = distance(S, N);
			if (snDist < 10) {
				doubts.push({
					key: "N",
					code: "degenerate_cranial_base",
					severity: "warning",
					messageRu: "Точки S и N слишком близко — проверьте основание черепа.",
				});
			} else {
				const frame = buildCranialFrame(landmarks);
				if (frame) {
					for (const key of ALL_LANDMARK_KEYS) {
						if (key === "S" || key === "N" || !inFrameKeys.has(key)) continue;
						const pt = landmarks[key];
						if (!pt) continue;
						const vx = pt.x - frame.origin.x;
						const vy = pt.y - frame.origin.y;
						const sNorm =
							(vx * frame.anteriorUnit.x + vy * frame.anteriorUnit.y) / frame.snLengthPx;
						const tNorm =
							(vx * frame.inferiorUnit.x + vy * frame.inferiorUnit.y) / frame.snLengthPx;
						const env = ANATOMICAL_ENVELOPES_SN[key];
						if (sNorm < env.sMin || sNorm > env.sMax || tNorm < env.tMin || tNorm > env.tMax) {
							const dxOut =
								sNorm < env.sMin ? env.sMin - sNorm : sNorm > env.sMax ? sNorm - env.sMax : 0;
							const dyOut =
								tNorm < env.tMin ? env.tMin - tNorm : tNorm > env.tMax ? tNorm - env.tMax : 0;
							const deviationMm = Math.hypot(dxOut, dyOut) * frame.snLengthPx * scaleMmPerPixel;
							const typicalSdMm = CEPH_TYPICAL_2D_SD_MM[key] ?? 0;
							const thresholdMm = computeCephDoubtThresholdMm(typicalSdMm, {
								kDoubt,
								floorMm,
							});
							doubts.push(
								buildDoubtWithCascade({
									key,
									code: "anatomical_outlier",
									severity: "warning",
									distanceMm: Number(deviationMm.toFixed(1)),
									thresholdMm,
									messageRu: `Далеко от типичного места: ${LANDMARK_LABELS_RU[key]} (отклонение ~${formatRuOneDecimal(deviationMm)} мм от зоны нормы, порог ${formatRuOneDecimal(thresholdMm)} мм).`,
								}),
							);
						}
					}
				}
			}
		}
	}

	const pairs = options?.bilateralPairs;
	if (pairs) {
		for (const pairKey of BILATERAL_KEYS) {
			const pair = pairs[pairKey];
			if (!pair || !isFinitePoint(pair.left) || !isFinitePoint(pair.right)) continue;
			const distMm = distance(pair.left, pair.right) * scaleMmPerPixel;
			const dyMm = Math.abs(pair.left.y - pair.right.y) * scaleMmPerPixel;
			if (distMm > asymmetryThresholdMm) {
				doubts.push(
					buildDoubtWithCascade({
						key: pairKey,
						code: "bilateral_asymmetry",
						severity: "warning",
						distanceMm: Number(distMm.toFixed(1)),
						thresholdMm: Number(asymmetryThresholdMm.toFixed(1)),
						messageRu: `${LANDMARK_LABELS_RU[pairKey]}: Левая и правая стороны разошлись на ${formatRuOneDecimal(distMm)} мм (по высоте ${formatRuOneDecimal(dyMm)} мм).`,
					}),
				);
			}
		}
	}

	if (options?.sellaUncertain) {
		doubts.push(
			buildDoubtWithCascade({
				key: "S",
				code: "sella_uncertain",
				severity: "warning",
				messageRu: CEPH_NOTE_DOUBT_REASONS_RU.sellaUncertain,
			}),
		);
	}
	if (options?.sellaAtFovEdge) {
		doubts.push(
			buildDoubtWithCascade({
				key: "S",
				code: "sella_fov_edge",
				severity: "warning",
				messageRu: CEPH_NOTE_DOUBT_REASONS_RU.sellaAtFovEdge,
			}),
		);
	}
	if (options?.metalNearLowerIncisor) {
		for (const incisorKey of ["L1t", "L1a"] as const) {
			doubts.push(
				buildDoubtWithCascade({
					key: incisorKey,
					code: "metal_near_lower_incisor",
					severity: "warning",
					messageRu: `${LANDMARK_LABELS_RU[incisorKey]}: ${CEPH_NOTE_DOUBT_REASONS_RU.metalNearLowerIncisor}`,
				}),
			);
		}
	}
	if (options?.frankfurtUnreliable) {
		doubts.push(
			buildDoubtWithCascade({
				key: "Po",
				code: "frankfurt_unreliable",
				severity: "warning",
				messageRu: CEPH_NOTE_DOUBT_REASONS_RU.frankfurtUnreliable,
			}),
		);
	}
	if (
		options?.contourPointCount !== undefined &&
		Number.isFinite(options.contourPointCount) &&
		options.contourPointCount < 3
	) {
		doubts.push({
			key: "N",
			code: "insufficient_contour_points",
			severity: "warning",
			messageRu: CEPH_NOTE_DOUBT_REASONS_RU.insufficientContourPoints,
		});
	}

	return doubts;
}

export interface JarabakRatioResult {
	readonly posteriorHeightPx: number;
	readonly anteriorHeightPx: number;
	readonly ratioPercent: number;
	readonly growthType: "clockwise" | "neutral" | "counterclockwise";
	readonly labelRu: string;
}

/**
 * Exact Jarabak posterior-to-anterior facial height ratio (S-Go / N-Me × 100%).
 * Norm: 62–65%. Returns null when landmarks are missing or N-Me is degenerate.
 */
export function computeJarabakRatio(landmarks: LandmarkMap): JarabakRatioResult | null {
	const S = landmarks.S;
	const Go = landmarks.Go;
	const N = landmarks.N;
	const Me = landmarks.Me;
	if (!isFinitePoint(S) || !isFinitePoint(Go) || !isFinitePoint(N) || !isFinitePoint(Me)) {
		return null;
	}
	const posteriorHeightPx = distance(S, Go);
	const anteriorHeightPx = distance(N, Me);
	if (!Number.isFinite(posteriorHeightPx) || !Number.isFinite(anteriorHeightPx) || anteriorHeightPx <= 1e-6) {
		return null;
	}
	const ratioPercent = Number(((posteriorHeightPx / anteriorHeightPx) * 100).toFixed(1));
	if (!Number.isFinite(ratioPercent)) return null;

	if (ratioPercent < 62) {
		return {
			posteriorHeightPx,
			anteriorHeightPx,
			ratioPercent,
			growthType: "clockwise",
			labelRu: "Вертикальный рост (по часовой стрелке, < 62%)",
		};
	}
	if (ratioPercent > 65) {
		return {
			posteriorHeightPx,
			anteriorHeightPx,
			ratioPercent,
			growthType: "counterclockwise",
			labelRu: "Горизонтальный рост (против часовой стрелки, > 65%)",
		};
	}
	return {
		posteriorHeightPx,
		anteriorHeightPx,
		ratioPercent,
		growthType: "neutral",
		labelRu: "Нейтральный гармоничный рост (62–65%)",
	};
}

export interface SlavicekLowerFaceRatioResult {
	readonly lowerFaceHeightPx: number;
	readonly totalFaceHeightPx: number;
	readonly ratioPercent: number;
	readonly verticalBalance: "reduced" | "normal" | "increased";
	readonly labelRu: string;
}

/**
 * Lower anterior facial height proportion (ANS-Me / N-Me × 100%, Slavicek reference 53–57%).
 * Returns null when landmarks are missing or N-Me is degenerate.
 */
export function computeSlavicekLowerFaceRatio(
	landmarks: LandmarkMap,
): SlavicekLowerFaceRatioResult | null {
	const ANS = landmarks.ANS;
	const Me = landmarks.Me;
	const N = landmarks.N;
	if (!isFinitePoint(ANS) || !isFinitePoint(Me) || !isFinitePoint(N)) {
		return null;
	}
	const lowerFaceHeightPx = distance(ANS, Me);
	const totalFaceHeightPx = distance(N, Me);
	if (!Number.isFinite(lowerFaceHeightPx) || !Number.isFinite(totalFaceHeightPx) || totalFaceHeightPx <= 1e-6) {
		return null;
	}
	const ratioPercent = Number(((lowerFaceHeightPx / totalFaceHeightPx) * 100).toFixed(1));
	if (!Number.isFinite(ratioPercent)) return null;

	if (ratioPercent < 53) {
		return {
			lowerFaceHeightPx,
			totalFaceHeightPx,
			ratioPercent,
			verticalBalance: "reduced",
			labelRu: "Сниженная высота нижнего отдела лица (< 53%)",
		};
	}
	if (ratioPercent > 57) {
		return {
			lowerFaceHeightPx,
			totalFaceHeightPx,
			ratioPercent,
			verticalBalance: "increased",
			labelRu: "Увеличенная высота нижнего отдела лица (> 57%)",
		};
	}
	return {
		lowerFaceHeightPx,
		totalFaceHeightPx,
		ratioPercent,
		verticalBalance: "normal",
		labelRu: "Гармоничная высота нижнего отдела лица (53–57%)",
	};
}

export interface CephWhatIfDelta {
	/** Shift in millimeters along anterior (+) / posterior (-) axis (oriented by S-N when present). */
	readonly dxMm?: number | undefined;
	/** Shift in millimeters along inferior (+) / superior (-) axis. */
	readonly dyMm?: number | undefined;
	/** Optional direct image-space shift in pixels (used instead of dxMm when provided). */
	readonly dxPx?: number | undefined;
	/** Optional direct image-space shift in pixels (used instead of dyMm when provided). */
	readonly dyPx?: number | undefined;
}

export type CephWhatIfShiftInput = Partial<Record<LandmarkKey, CephWhatIfDelta>>;

export interface CephMetricDelta {
	readonly before: number | null;
	readonly after: number | null;
	readonly delta: number | null;
}

export interface CephWhatIfPrediction {
	readonly shiftedLandmarks: LandmarkMap;
	readonly baseline: CephalometricAnalysisResult;
	readonly predicted: CephalometricAnalysisResult;
	readonly sna: CephMetricDelta;
	readonly snb: CephMetricDelta;
	readonly anb: CephMetricDelta;
	readonly interincisalAngle: CephMetricDelta;
	readonly upperIncisorSn: CephMetricDelta;
	readonly impa: CephMetricDelta;
	readonly jarabakPercent: CephMetricDelta;
	readonly slavicekPercent: CephMetricDelta;
	readonly skeletalClassBefore: CephalometricAnalysisResult["diagnosis"]["skeletalClass"];
	readonly skeletalClassAfter: CephalometricAnalysisResult["diagnosis"]["skeletalClass"];
}

function getMeasurementValue(result: CephalometricAnalysisResult, id: string): number | null {
	const found = result.measurements.find((m) => m.id === id);
	if (!found || found.value === null || !Number.isFinite(found.value)) return null;
	return found.value;
}

function buildMetricDelta(before: number | null, after: number | null): CephMetricDelta {
	if (before === null || after === null || !Number.isFinite(before) || !Number.isFinite(after)) {
		return { before, after, delta: null };
	}
	const diff = Number((after - before).toFixed(1));
	return { before, after, delta: Object.is(diff, -0) ? 0 : diff };
}

/**
 * Simulates orthodontic/surgical shifts of incisors or jaw landmarks (Oraxis CT `what_if` parity)
 * without mutating the source landmark map. Reuses SSOT `calculateCephalometrics`.
 */
export function computeCephWhatIfShift(
	landmarks: LandmarkMap,
	delta: CephWhatIfShiftInput,
	scaleMmPerPixel = 0.15,
): CephWhatIfPrediction {
	const safeScale =
		Number.isFinite(scaleMmPerPixel) && scaleMmPerPixel > 0 ? scaleMmPerPixel : 0.15;
	const frame = buildCranialFrame(landmarks);
	const anteriorUnit: Point2D = frame?.anteriorUnit ?? { x: 1, y: 0 };
	const inferiorUnit: Point2D = frame?.inferiorUnit ?? { x: 0, y: 1 };

	const shiftedLandmarks: LandmarkMap = {};
	for (const key of ALL_LANDMARK_KEYS) {
		const original = landmarks[key];
		if (!original || !isFinitePoint(original)) continue;
		const shift = delta[key];
		if (!shift) {
			shiftedLandmarks[key] = { x: original.x, y: original.y };
			continue;
		}
		if (
			(shift.dxPx !== undefined && Number.isFinite(shift.dxPx)) ||
			(shift.dyPx !== undefined && Number.isFinite(shift.dyPx))
		) {
			const dxPx = shift.dxPx !== undefined && Number.isFinite(shift.dxPx) ? shift.dxPx : 0;
			const dyPx = shift.dyPx !== undefined && Number.isFinite(shift.dyPx) ? shift.dyPx : 0;
			shiftedLandmarks[key] = { x: original.x + dxPx, y: original.y + dyPx };
		} else {
			const dxMm = shift.dxMm !== undefined && Number.isFinite(shift.dxMm) ? shift.dxMm : 0;
			const dyMm = shift.dyMm !== undefined && Number.isFinite(shift.dyMm) ? shift.dyMm : 0;
			const antPx = dxMm / safeScale;
			const infPx = dyMm / safeScale;
			shiftedLandmarks[key] = {
				x: original.x + antPx * anteriorUnit.x + infPx * inferiorUnit.x,
				y: original.y + antPx * anteriorUnit.y + infPx * inferiorUnit.y,
			};
		}
	}

	const baseline = calculateCephalometrics(landmarks, safeScale);
	const predicted = calculateCephalometrics(shiftedLandmarks, safeScale);
	const jarabakBefore = computeJarabakRatio(landmarks)?.ratioPercent ?? null;
	const jarabakAfter = computeJarabakRatio(shiftedLandmarks)?.ratioPercent ?? null;
	const slavicekBefore = computeSlavicekLowerFaceRatio(landmarks)?.ratioPercent ?? null;
	const slavicekAfter = computeSlavicekLowerFaceRatio(shiftedLandmarks)?.ratioPercent ?? null;

	return {
		shiftedLandmarks,
		baseline,
		predicted,
		sna: buildMetricDelta(getMeasurementValue(baseline, "SNA"), getMeasurementValue(predicted, "SNA")),
		snb: buildMetricDelta(getMeasurementValue(baseline, "SNB"), getMeasurementValue(predicted, "SNB")),
		anb: buildMetricDelta(getMeasurementValue(baseline, "ANB"), getMeasurementValue(predicted, "ANB")),
		interincisalAngle: buildMetricDelta(
			getMeasurementValue(baseline, "U1-L1"),
			getMeasurementValue(predicted, "U1-L1"),
		),
		upperIncisorSn: buildMetricDelta(
			getMeasurementValue(baseline, "U1-SN"),
			getMeasurementValue(predicted, "U1-SN"),
		),
		impa: buildMetricDelta(
			getMeasurementValue(baseline, "L1-MP"),
			getMeasurementValue(predicted, "L1-MP"),
		),
		jarabakPercent: buildMetricDelta(jarabakBefore, jarabakAfter),
		slavicekPercent: buildMetricDelta(slavicekBefore, slavicekAfter),
		skeletalClassBefore: baseline.diagnosis.skeletalClass,
		skeletalClassAfter: predicted.diagnosis.skeletalClass,
	};
}

function normalizeDeg180(angleDeg: number): number {
	let a = angleDeg % 360;
	if (a > 180) a -= 360;
	if (a <= -180) a += 360;
	return a;
}

function planePitchDeg(
	from: Point2D,
	to: Point2D,
	anteriorUnit: Point2D,
	inferiorUnit: Point2D,
): number | null {
	const dx = to.x - from.x;
	const dy = to.y - from.y;
	let projAnt = dx * anteriorUnit.x + dy * anteriorUnit.y;
	let projInf = dx * inferiorUnit.x + dy * inferiorUnit.y;
	if (!Number.isFinite(projAnt) || !Number.isFinite(projInf)) return null;
	if (Math.hypot(projAnt, projInf) < 1e-6) return null;
	if (projAnt < 0) {
		projAnt = -projAnt;
		projInf = -projInf;
	}
	return (Math.atan2(projInf, projAnt) * 180) / Math.PI;
}

function roundOneDecimal(value: number): number {
	const rounded = Number(value.toFixed(1));
	return Object.is(rounded, -0) ? 0 : rounded;
}

function interiorPosteriorAngleDeg(
	planeFrom: Point2D,
	planeTo: Point2D,
	axisApex: Point2D,
	axisTip: Point2D,
	anteriorUnit: Point2D,
	inferiorUnit: Point2D,
	toothIsUpper: boolean,
): number | null {
	const planePitch = planePitchDeg(planeFrom, planeTo, anteriorUnit, inferiorUnit);
	if (planePitch === null) return null;
	const axDx = axisTip.x - axisApex.x;
	const axDy = axisTip.y - axisApex.y;
	const axAnt = axDx * anteriorUnit.x + axDy * anteriorUnit.y;
	const axInf = axDx * inferiorUnit.x + axDy * inferiorUnit.y;
	if (!Number.isFinite(axAnt) || !Number.isFinite(axInf) || Math.hypot(axAnt, axInf) < 1e-6) {
		return null;
	}
	const axisPitch = (Math.atan2(axInf, axAnt) * 180) / Math.PI;
	const diff = toothIsUpper
		? 180 - Math.abs(normalizeDeg180(axisPitch - planePitch))
		: Math.abs(normalizeDeg180(planePitch - axisPitch));
	if (!Number.isFinite(diff)) return null;
	return roundOneDecimal(Math.max(0, Math.min(180, diff)));
}

export interface EastmanAnalysisResult {
	readonly snaDeg: number | null;
	readonly snbDeg: number | null;
	readonly anbDeg: number | null;
	readonly mmpaDeg: number | null;
	readonly upperIncisorToMaxPlaneDeg: number | null;
	readonly lowerIncisorToMandPlaneDeg: number | null;
	readonly interincisalDeg: number | null;
	readonly lowerFaceHeightPercent: number | null;
}

/**
 * British Eastman cephalometric analysis using only verified landmarks present in `LandmarkMap`.
 * Norms: SNA 81°±3°, SNB 78°±3°, ANB 3°±2°, MMPA 27°±4°, U1-Max 109°±6°, L1-Mand 93°±6°,
 * Interincisal 135°±10°, LAFH% 55%±2%.
 */
export function computeEastmanAnalysis(landmarks: LandmarkMap): EastmanAnalysisResult {
	const base = calculateCephalometrics(landmarks, 0.15);
	const frame = buildCranialFrame(landmarks);
	const anteriorUnit: Point2D = frame?.anteriorUnit ?? { x: 1, y: 0 };
	const inferiorUnit: Point2D = frame?.inferiorUnit ?? { x: 0, y: 1 };

	const PNS = landmarks.PNS;
	const ANS = landmarks.ANS;
	const Go = landmarks.Go;
	const Me = landmarks.Me;
	const U1a = landmarks.U1a;
	const U1t = landmarks.U1t;
	const L1a = landmarks.L1a;
	const L1t = landmarks.L1t;

	const upperIncisorToMaxPlaneDeg =
		isFinitePoint(PNS) && isFinitePoint(ANS) && isFinitePoint(U1a) && isFinitePoint(U1t)
			? interiorPosteriorAngleDeg(PNS, ANS, U1a, U1t, anteriorUnit, inferiorUnit, true)
			: null;
	const lowerIncisorToMandPlaneDeg =
		isFinitePoint(Go) && isFinitePoint(Me) && isFinitePoint(L1a) && isFinitePoint(L1t)
			? interiorPosteriorAngleDeg(Go, Me, L1a, L1t, anteriorUnit, inferiorUnit, false)
			: null;

	return {
		snaDeg: getMeasurementValue(base, "SNA"),
		snbDeg: getMeasurementValue(base, "SNB"),
		anbDeg: getMeasurementValue(base, "ANB"),
		mmpaDeg: getMeasurementValue(base, "NL-ML"),
		upperIncisorToMaxPlaneDeg,
		lowerIncisorToMandPlaneDeg,
		interincisalDeg: getMeasurementValue(base, "U1-L1"),
		lowerFaceHeightPercent: computeSlavicekLowerFaceRatio(landmarks)?.ratioPercent ?? null,
	};
}

export interface KimIndicatorsResult {
	readonly odiDeg: number | null;
	readonly apdiDeg: number | null;
	readonly combinationFactorDeg: number | null;
	readonly interincisalDeg: number | null;
	readonly upperLipELineMm: number | null;
	readonly lowerLipELineMm: number | null;
	readonly extractionIndexDeg: number | null;
	readonly extractionIndexZone: KimExtractionZone | null;
	readonly extractionIndexNorm: { readonly mean: 155.9; readonly sd: 6.9 };
	readonly extractionIndexAvailable: boolean;
	readonly noteRu: string;
}

/**
 * Kim ODI, APDI, Combination Factor (CF = ODI + APDI), and Extraction Index (EI):
 * `EI = (ODI + APDI) + (II - 130) / 5 - (Ls + Li)` (Oraxis CT `cephclassic` parity).
 * Returns `extractionIndexAvailable: false` and `null` whenever required landmarks or
 * calibrated scale are missing — never fabricates lip distances or falls back silently to bony `Pog`.
 */
export function computeKimIndicators(
	landmarks: LandmarkMap,
	scaleMmPerPixel = 0.15,
): KimIndicatorsResult {
	const frame = buildCranialFrame(landmarks);
	const anteriorUnit: Point2D = frame?.anteriorUnit ?? { x: 1, y: 0 };
	const inferiorUnit: Point2D = frame?.inferiorUnit ?? { x: 0, y: 1 };

	const A = landmarks.A;
	const B = landmarks.B;
	const Go = landmarks.Go;
	const Me = landmarks.Me;
	const ANS = landmarks.ANS;
	const PNS = landmarks.PNS;
	const Po = landmarks.Po;
	const Or = landmarks.Or;
	const N = landmarks.N;
	const Pog = landmarks.Pog;
	const Prn = landmarks.Prn;
	const PogPrime = landmarks.Pog_prime;
	const Ls = landmarks.Ls;
	const Li = landmarks.Li;

	const fhPitch =
		isFinitePoint(Po) && isFinitePoint(Or)
			? planePitchDeg(Po, Or, anteriorUnit, inferiorUnit)
			: null;
	const palatalPitch =
		isFinitePoint(PNS) && isFinitePoint(ANS)
			? planePitchDeg(PNS, ANS, anteriorUnit, inferiorUnit)
			: null;
	const mpPitch =
		isFinitePoint(Go) && isFinitePoint(Me)
			? planePitchDeg(Go, Me, anteriorUnit, inferiorUnit)
			: null;
	const ppToFhSigned =
		palatalPitch !== null && fhPitch !== null ? normalizeDeg180(palatalPitch - fhPitch) : null;

	let odiDeg: number | null = null;
	if (isFinitePoint(A) && isFinitePoint(B) && mpPitch !== null && ppToFhSigned !== null) {
		const abDx = B.x - A.x;
		const abDy = B.y - A.y;
		const abAnt = abDx * anteriorUnit.x + abDy * anteriorUnit.y;
		const abInf = abDx * inferiorUnit.x + abDy * inferiorUnit.y;
		if (Math.hypot(abAnt, abInf) >= 1e-6) {
			const abPitch = (Math.atan2(abInf, abAnt) * 180) / Math.PI;
			const abToMp = Math.abs(normalizeDeg180(abPitch - mpPitch));
			const candidate = roundOneDecimal(abToMp + ppToFhSigned);
			if (Number.isFinite(candidate)) odiDeg = candidate;
		}
	}

	let apdiDeg: number | null = null;
	if (
		isFinitePoint(N) &&
		isFinitePoint(Pog) &&
		isFinitePoint(A) &&
		isFinitePoint(B) &&
		fhPitch !== null &&
		ppToFhSigned !== null
	) {
		const npDx = Pog.x - N.x;
		const npDy = Pog.y - N.y;
		const npAnt = npDx * anteriorUnit.x + npDy * anteriorUnit.y;
		const npInf = npDx * inferiorUnit.x + npDy * inferiorUnit.y;
		const abDx = B.x - A.x;
		const abDy = B.y - A.y;
		const abAnt = abDx * anteriorUnit.x + abDy * anteriorUnit.y;
		const abInf = abDx * inferiorUnit.x + abDy * inferiorUnit.y;
		if (Math.hypot(npAnt, npInf) >= 1e-6 && Math.hypot(abAnt, abInf) >= 1e-6) {
			const npPitch = (Math.atan2(npInf, npAnt) * 180) / Math.PI;
			const abPitch = (Math.atan2(abInf, abAnt) * 180) / Math.PI;
			const facialAngle = Math.abs(normalizeDeg180(npPitch - fhPitch));
			// Signed AB relative to N-Pog: positive when B is anterior to A (Class III tendency).
			const abRelSigned = normalizeDeg180(abPitch - npPitch);
			const candidate = roundOneDecimal(facialAngle - abRelSigned + ppToFhSigned);
			if (Number.isFinite(candidate)) apdiDeg = candidate;
		}
	}

	const combinationFactorDeg =
		odiDeg !== null && apdiDeg !== null ? roundOneDecimal(odiDeg + apdiDeg) : null;

	const hasValidScale = isValidCephScale(scaleMmPerPixel);
	const safeBase = hasValidScale ? calculateCephalometrics(landmarks, scaleMmPerPixel) : null;
	const interincisalDeg = safeBase
		? getMeasurementValue(safeBase, "U1-L1")
		: getMeasurementValue(calculateCephalometrics(landmarks, 0.15), "U1-L1");

	const upperLipPx =
		isFinitePoint(Ls) && isFinitePoint(Prn) && isFinitePoint(PogPrime)
			? signedDistanceToLinePx(Ls, Prn, PogPrime, anteriorUnit)
			: null;
	const lowerLipPx =
		isFinitePoint(Li) && isFinitePoint(Prn) && isFinitePoint(PogPrime)
			? signedDistanceToLinePx(Li, Prn, PogPrime, anteriorUnit)
			: null;

	const upperLipELineMm =
		hasValidScale && upperLipPx !== null ? roundOneDecimal(upperLipPx * scaleMmPerPixel) : null;
	const lowerLipELineMm =
		hasValidScale && lowerLipPx !== null ? roundOneDecimal(lowerLipPx * scaleMmPerPixel) : null;

	const eiResult =
		odiDeg !== null &&
		apdiDeg !== null &&
		interincisalDeg !== null &&
		upperLipELineMm !== null &&
		lowerLipELineMm !== null
			? computeKimExtractionIndex({
					odiDeg,
					apdiDeg,
					interincisalDeg,
					upperLipELineMm,
					lowerLipELineMm,
				})
			: null;

	const extractionIndexNorm = {
		mean: KIM_EXTRACTION_INDEX_NORM.mean,
		sd: KIM_EXTRACTION_INDEX_NORM.sd,
	} as const;

	if (eiResult) {
		return {
			odiDeg,
			apdiDeg,
			combinationFactorDeg,
			interincisalDeg,
			upperLipELineMm,
			lowerLipELineMm,
			extractionIndexDeg: eiResult.value,
			extractionIndexZone: eiResult.zone,
			extractionIndexNorm,
			extractionIndexAvailable: true,
			noteRu: eiResult.labelRu,
		};
	}

	const missing: string[] = [];
	if (odiDeg === null) missing.push("ODI");
	if (apdiDeg === null) missing.push("APDI");
	if (interincisalDeg === null) missing.push("II (резцы U1/L1)");
	if (!hasValidScale) missing.push("масштаб (мм/пикс.)");
	if (!isFinitePoint(Prn)) missing.push("Prn");
	if (!isFinitePoint(PogPrime)) missing.push("Pog'");
	if (!isFinitePoint(Ls)) missing.push("Ls");
	if (!isFinitePoint(Li)) missing.push("Li");

	return {
		odiDeg,
		apdiDeg,
		combinationFactorDeg,
		interincisalDeg,
		upperLipELineMm,
		lowerLipELineMm,
		extractionIndexDeg: null,
		extractionIndexZone: null,
		extractionIndexNorm,
		extractionIndexAvailable: false,
		noteRu: `Индекс удаления Кима (EI) не вычислен — не хватает данных: ${missing.join(", ")}. Доступны ODI, APDI и сумма CF.`,
	};
}

export interface CraniovertebralAvailability {
	readonly available: false;
	readonly missingLandmarks: readonly string[];
	readonly messageRu: string;
}

/**
 * Explicit capability notice: basic lateral TRG landmark schema has no C2 (dens/cv2ip) points.
 */
export function evaluateCraniovertebralAvailability(): CraniovertebralAvailability {
	return {
		available: false,
		missingLandmarks: ["C2-dens", "C2-inferior"],
		messageRu:
			"Для расчёта краниовертебрального угла нужны ориентиры второго шейного позвонка (C2), не входящие в базовую разметку ТРГ.",
	};
}

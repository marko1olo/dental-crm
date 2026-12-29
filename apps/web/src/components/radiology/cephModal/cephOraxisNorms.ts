/**
 * cephOraxisNorms.ts — Pure cephalometric norms, formulas, Ricketts age adjustments,
 * Slavicek IVP / LFH 2010, Kim Extraction Index (EI), Holdaway H-angle,
 * Merrifield PFH/AFH, Legan–Burstone soft-tissue metrics, Jarabak extended norms,
 * and Oraxis `cephdoubt` constants + FOLLOW dependency map.
 *
 * SPDX-License-Identifier: MIT
 * Copyright (c) 2026 Vladislav Fisenko, Yuri Ponyk (Oraxis developers).
 * Source: Oraxis CT 0.4.9 (installed copy, license SHA-256 af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5).
 * Full license text: research/oraxis_ct_reference/ORAXIS_MIT_LICENSE.txt
 * Extracted spec: research/oraxis_ct_reference/extracted_specs/ceph_formulas_spec.md
 *
 * Zero DOM dependencies, zero silent fallbacks, zero NaN/Infinity outputs.
 */

import {
	angle3Points,
	angleBetweenLines,
	distance,
	projectPointOntoLine,
	type LandmarkKey,
	type LandmarkMap,
	type Point2D,
} from "../../orthodontics/cephalometricMath";

export interface NormRange {
	readonly mean: number;
	readonly sd: number;
	readonly min: number;
	readonly max: number;
	readonly unit: "deg" | "mm" | "percent";
}

function makeNorm(mean: number, sd: number, unit: NormRange["unit"]): NormRange {
	return {
		mean,
		sd,
		min: Number((mean - sd).toFixed(2)),
		max: Number((mean + sd).toFixed(2)),
		unit,
	};
}

export function isFiniteCephPoint(pt: Point2D | undefined): pt is Point2D {
	return Boolean(pt && Number.isFinite(pt.x) && Number.isFinite(pt.y));
}

export function roundCephOneDecimal(value: number): number {
	const rounded = Number(value.toFixed(1));
	return Object.is(rounded, -0) ? 0 : rounded;
}

export function roundCephTwoDecimals(value: number): number {
	const rounded = Number(value.toFixed(2));
	return Object.is(rounded, -0) ? 0 : rounded;
}

export function isValidCephScale(scaleMmPerPixel: number | undefined): scaleMmPerPixel is number {
	return scaleMmPerPixel !== undefined && Number.isFinite(scaleMmPerPixel) && scaleMmPerPixel > 0;
}

/**
 * Computes signed perpendicular distance from `point` to directed line (`lineA` -> `lineB`)
 * in pixels, oriented so positive values lie on the side of `anteriorUnit`.
 * Works identically for right-facing and mirrored left-facing profiles.
 */
export function signedDistanceToLinePx(
	point: Point2D,
	lineA: Point2D,
	lineB: Point2D,
	anteriorUnit: Point2D,
): number | null {
	if (
		!isFiniteCephPoint(point) ||
		!isFiniteCephPoint(lineA) ||
		!isFiniteCephPoint(lineB) ||
		!isFiniteCephPoint(anteriorUnit)
	) {
		return null;
	}
	const dx = lineB.x - lineA.x;
	const dy = lineB.y - lineA.y;
	const len = Math.hypot(dx, dy);
	if (!Number.isFinite(len) || len < 1e-6) return null;
	let nx = -dy / len;
	let ny = dx / len;
	if (nx * anteriorUnit.x + ny * anteriorUnit.y < 0) {
		nx = -nx;
		ny = -ny;
	}
	const dist = (point.x - lineA.x) * nx + (point.y - lineA.y) * ny;
	return Number.isFinite(dist) ? dist : null;
}

function intersectLines2D(
	p1: Point2D,
	p2: Point2D,
	p3: Point2D,
	p4: Point2D,
): Point2D | null {
	const x1 = p1.x;
	const y1 = p1.y;
	const x2 = p2.x;
	const y2 = p2.y;
	const x3 = p3.x;
	const y3 = p3.y;
	const x4 = p4.x;
	const y4 = p4.y;
	const det = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4);
	if (!Number.isFinite(det) || Math.abs(det) < 1e-9) return null;
	const t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / det;
	const ix = x1 + t * (x2 - x1);
	const iy = y1 + t * (y2 - y1);
	if (!Number.isFinite(ix) || !Number.isFinite(iy)) return null;
	return { x: ix, y: iy };
}

function acuteAngleBetweenLinesDeg(p1: Point2D, p2: Point2D, p3: Point2D, p4: Point2D): number | null {
	if (distance(p1, p2) < 1e-6 || distance(p3, p4) < 1e-6) return null;
	const raw = angleBetweenLines(p1, p2, p3, p4);
	if (!Number.isFinite(raw)) return null;
	return raw > 90 ? 180 - raw : raw;
}

// ============================================================================
// 1. Oraxis `cephdoubt` constants, typical 2D SD table & 7 FOLLOW dependencies
// ============================================================================

export const CEPH_DOUBT_PARAMS = {
	kDoubt: 2.0,
	floorMm: 2.5,
	bilateralDivergenceMm: 4.5,
} as const;

/**
 * Typical 2D landmark dispersion (SD, mm) from Oraxis CT `cephdoubt.TYPICAL` (all 28 points).
 * Used with `max(k_doubt * sd, floor)` for doubt threshold reporting.
 */
export type CephTypical2DKey = LandmarkKey | "Co" | "U6" | "L6" | "R1" | "R3" | "Sn";

export const CEPH_TYPICAL_2D_SD_MM: Readonly<Partial<Record<CephTypical2DKey, number>>> = {
	S: 2.6,
	N: 1.6,
	A: 2.9,
	B: 1.6,
	ANS: 2.6,
	PNS: 2.6,
	Pog: 1.7,
	Me: 1.9,
	Go: 4.0,
	Co: 6.4,
	Po: 6.1,
	Or: 2.0,
	Ar: 4.7,
	Ba: 6.0,
	Pt: 4.0,
	U1t: 1.9,
	U1a: 2.8,
	L1t: 2.9,
	L1a: 1.8,
	U6: 3.3,
	L6: 2.6,
	R1: 5.3,
	R3: 5.0,
	Prn: 2.7,
	Sn: 2.7,
	Ls: 4.2,
	Li: 4.3,
	Pog_prime: 2.3,
};

export interface CephTypical3DSpec {
	readonly x: number;
	readonly y: number;
	readonly z: number;
	readonly sdMm: number;
}

/**
 * Typical 3D landmark coordinates and dispersion (`(x, y, z, SD)` in mm)
 * transcribed from Oraxis CT `cephdoubt.TYPICAL_3D` (`ceph_formulas_spec.md §4.3`, 90 entries).
 */
export const CEPH_TYPICAL_3D_SD_MM: Readonly<Record<string, CephTypical3DSpec>> = {
	A: { x: 0, y: 69, z: -44, sdMm: 2.3 },
	A1L: { x: 50, y: -3, z: -19, sdMm: 6.2 },
	A1R: { x: -50, y: -3, z: -19, sdMm: 4.7 },
	A2L: { x: 50, y: -9, z: -15, sdMm: 5.5 },
	A2R: { x: -50, y: -6, z: -15, sdMm: 3.7 },
	ANS: { x: 0, y: 73, z: -38, sdMm: 2.1 },
	Ar: { x: 0, y: -12, z: -31, sdMm: 3.5 },
	As: { x: 0, y: 83, z: -49, sdMm: 2.6 },
	B: { x: 0, y: 65, z: -77, sdMm: 2.1 },
	Ba: { x: 0, y: -22, z: -39, sdMm: 3.9 },
	C1: { x: 0, y: -48, z: -56, sdMm: 6.0 },
	C1i: { x: 0, y: -46, z: -63, sdMm: 4.7 },
	C2: { x: 0, y: -14, z: -80, sdMm: 6.4 },
	C2s: { x: 0, y: -44, z: -70, sdMm: 6.7 },
	C3: { x: 0, y: -15, z: -96, sdMm: 3.3 },
	CG: { x: 0, y: 46, z: 15, sdMm: 6.3 },
	Cl: { x: 0, y: 8, z: 7, sdMm: 5.0 },
	CoL: { x: 50, y: -8, z: -18, sdMm: 5.5 },
	CoR: { x: -50, y: -7, z: -18, sdMm: 4.4 },
	FoL: { x: 32, y: 48, z: -17, sdMm: 4.5 },
	FoR: { x: -30, y: 49, z: -18, sdMm: 5.3 },
	Gn: { x: 0, y: 65, z: -97, sdMm: 3.1 },
	GoL: { x: 44, y: -4, z: -75, sdMm: 4.6 },
	GoR: { x: -44, y: -3, z: -74, sdMm: 4.0 },
	Gp: { x: 0, y: 76, z: -103, sdMm: 3.3 },
	Gs: { x: 0, y: 72, z: 21, sdMm: 3.8 },
	H: { x: 0, y: 17, z: -99, sdMm: 7.9 },
	HmL: { x: 17, y: 17, z: -48, sdMm: 3.0 },
	HmR: { x: -18, y: 17, z: -48, sdMm: 3.3 },
	Ip: { x: 0, y: 59, z: -67, sdMm: 2.9 },
	JnL: { x: 37, y: 25, z: -54, sdMm: 5.7 },
	JnR: { x: -34, y: 23, z: -58, sdMm: 4.5 },
	L3L: { x: 18, y: 59, z: -61, sdMm: 3.7 },
	L3R: { x: -15, y: 58, z: -62, sdMm: 3.7 },
	L6: { x: -25, y: 47, z: -63, sdMm: 4.5 },
	LIA: { x: 0, y: 61, z: -79, sdMm: 2.5 },
	LIT: { x: 0, y: 71, z: -63, sdMm: 2.1 },
	Li: { x: 0, y: 84, z: -69, sdMm: 2.5 },
	Ls: { x: 0, y: 86, z: -56, sdMm: 2.7 },
	MdL: { x: 25, y: 41, z: -58, sdMm: 6.3 },
	MdR: { x: -25, y: 41, z: -58, sdMm: 6.3 },
	Me: { x: 0, y: 63, z: -98, sdMm: 3.1 },
	MxL: { x: 29, y: 48, z: -49, sdMm: 4.2 },
	MxR: { x: -29, y: 48, z: -51, sdMm: 3.5 },
	N: { x: 0, y: 65, z: 10, sdMm: 4.2 },
	Ns: { x: 0, y: 74, z: 3, sdMm: 4.7 },
	Oc: { x: 0, y: -58, z: -43, sdMm: 5.2 },
	Od: { x: 0, y: -21, z: -41, sdMm: 7.1 },
	OrL: { x: 37, y: 56, z: -15, sdMm: 3.7 },
	OrR: { x: -35, y: 57, z: -16, sdMm: 3.7 },
	PNS: { x: 0, y: 22, z: -39, sdMm: 2.4 },
	Pm: { x: 0, y: 66, z: -85, sdMm: 3.1 },
	PoL: { x: 47, y: -19, z: -17, sdMm: 6.9 },
	PoR: { x: -47, y: -20, z: -16, sdMm: 5.7 },
	Pog: { x: 0, y: 67, z: -93, sdMm: 3.2 },
	Pos: { x: 0, y: 79, z: -90, sdMm: 4.6 },
	Prn: { x: 0, y: 97, z: -29, sdMm: 3.1 },
	PtL: { x: 17, y: 17, z: -16, sdMm: 3.3 },
	PtR: { x: -19, y: 17, z: -16, sdMm: 5.8 },
	R1L: { x: 39, y: 22, z: -51, sdMm: 4.9 },
	R1R: { x: -39, y: 22, z: -50, sdMm: 4.7 },
	R2L: { x: 46, y: -6, z: -51, sdMm: 6.1 },
	R2R: { x: -46, y: -7, z: -50, sdMm: 4.9 },
	R3L: { x: 46, y: 7, z: -36, sdMm: 4.4 },
	R3R: { x: -46, y: 8, z: -35, sdMm: 4.0 },
	R4L: { x: 41, y: 9, z: -80, sdMm: 6.1 },
	R4R: { x: -41, y: 7, z: -78, sdMm: 4.6 },
	RGn: { x: 0, y: 57, z: -97, sdMm: 5.2 },
	RoL: { x: 31, y: 47, z: 22, sdMm: 5.4 },
	RoR: { x: -33, y: 47, z: 22, sdMm: 6.2 },
	S: { x: 0, y: 0, z: 0, sdMm: 4.2 },
	Si: { x: 0, y: 0, z: -6, sdMm: 4.5 },
	Sl: { x: 0, y: 82, z: -63, sdMm: 3.6 },
	Sm: { x: 0, y: 76, z: -78, sdMm: 2.9 },
	Sn: { x: 0, y: 83, z: -42, sdMm: 3.8 },
	Sp: { x: 0, y: -6, z: -3, sdMm: 6.5 },
	Su: { x: 0, y: 82, z: -63, sdMm: 3.6 },
	U5L: { x: 23, y: 55, z: -63, sdMm: 3.5 },
	U5R: { x: -23, y: 55, z: -62, sdMm: 3.8 },
	U6: { x: -24, y: 48, z: -59, sdMm: 2.7 },
	U7L: { x: 27, y: 35, z: -58, sdMm: 5.3 },
	U7R: { x: -27, y: 37, z: -58, sdMm: 3.7 },
	UIA: { x: 0, y: 66, z: -44, sdMm: 2.4 },
	UIT: { x: 0, y: 74, z: -64, sdMm: 2.2 },
	WaL: { x: 28, y: 47, z: -76, sdMm: 11.0 },
	WaR: { x: -26, y: 47, z: -74, sdMm: 8.1 },
	XiL: { x: 42, y: 8, z: -58, sdMm: 2.2 },
	XiR: { x: -43, y: 8, z: -56, sdMm: 3.2 },
	ZyL: { x: 64, y: 5, z: -18, sdMm: 4.0 },
	ZyR: { x: -63, y: 5, z: -18, sdMm: 4.8 },
};

/**
 * Exact 4 clinical Russian reasons from Oraxis CT `ceph.NOTE_DOUBT`
 * plus the `>= 3` contour point check (`ceph_outline_classic_spec.md §2.3`).
 */
export const CEPH_NOTE_DOUBT_REASONS_RU = {
	sellaUncertain: "Ямка седла найдена неуверенно.",
	sellaAtFovEdge:
		"Ямка седла не видна целиком (край поля КТ), поставлена по форме черепа.",
	metalNearLowerIncisor: "Рядом металл (ретейнер?), ось резца неуверенная.",
	frankfurtUnreliable: "Франкфуртская горизонталь найдена ненадёжно.",
	insufficientContourPoints: "На контуре меньше 3 точек — уточните ориентиры вручную.",
} as const;

export function computeCephTypical3dDoubtThresholdMm(
	landmarkKey: string,
	options?: { readonly kDoubt?: number | undefined; readonly floorMm?: number | undefined },
): number {
	const spec = CEPH_TYPICAL_3D_SD_MM[landmarkKey];
	return computeCephDoubtThresholdMm(spec?.sdMm ?? 0, options);
}

export type CephFollowLandmarkKey = "Gn" | "XiL" | "XiR" | "R2L" | "R2R" | "R4L" | "R4R";

export interface CephFollowDependency {
	readonly followKey: CephFollowLandmarkKey;
	readonly dependsOn: readonly (LandmarkKey | "R1" | "R3")[];
	readonly affectedMetricsRu: readonly string[];
	readonly labelRu: string;
}

/**
 * Exact 7 dependent `FOLLOW` landmarks from Oraxis CT `cephdoubt.FOLLOW`:
 * Gn, XiL, XiR, R2L, R2R, R4L, R4R mapped to their primary geometric anchors.
 */
export const CEPH_DOUBT_FOLLOW_MAP: Readonly<Record<CephFollowLandmarkKey, CephFollowDependency>> = {
	Gn: {
		followKey: "Gn",
		dependsOn: ["Pog", "Me"],
		affectedMetricsRu: ["SN-GoGn", "Ось роста Y", "Лицевая ось Ba–N к Pt–Gn"],
		labelRu: "Гнатион (Gn)",
	},
	XiL: {
		followKey: "XiL",
		dependsOn: ["Po", "Or", "R1", "R3"],
		affectedMetricsRu: ["ANS–Xi–Pm", "Дуга нижней челюсти DC–Xi–Pm"],
		labelRu: "Центр ветви слева (XiL)",
	},
	XiR: {
		followKey: "XiR",
		dependsOn: ["Po", "Or", "R1", "R3"],
		affectedMetricsRu: ["ANS–Xi–Pm", "Дуга нижней челюсти DC–Xi–Pm"],
		labelRu: "Центр ветви справа (XiR)",
	},
	R2L: {
		followKey: "R2L",
		dependsOn: ["Po", "Or", "R1"],
		affectedMetricsRu: ["XiL", "Задняя высота лица PFH (Merrifield)"],
		labelRu: "Задний край ветви слева (R2L)",
	},
	R2R: {
		followKey: "R2R",
		dependsOn: ["Po", "Or", "R1"],
		affectedMetricsRu: ["XiR", "Задняя высота лица PFH (Merrifield)"],
		labelRu: "Задний край ветви справа (R2R)",
	},
	R4L: {
		followKey: "R4L",
		dependsOn: ["Po", "Or", "R3"],
		affectedMetricsRu: ["XiL"],
		labelRu: "Нижний край ветви слева (R4L)",
	},
	R4R: {
		followKey: "R4R",
		dependsOn: ["Po", "Or", "R3"],
		affectedMetricsRu: ["XiR"],
		labelRu: "Нижний край ветви справа (R4R)",
	},
};

export const CEPH_FOLLOW_LANDMARK_KEYS: readonly CephFollowLandmarkKey[] = [
	"Gn",
	"XiL",
	"XiR",
	"R2L",
	"R2R",
	"R4L",
	"R4R",
];

export function computeCephDoubtThresholdMm(
	sdMm: number,
	options?: { readonly kDoubt?: number | undefined; readonly floorMm?: number | undefined },
): number {
	const kDoubt =
		options?.kDoubt !== undefined && Number.isFinite(options.kDoubt) && options.kDoubt > 0
			? options.kDoubt
			: CEPH_DOUBT_PARAMS.kDoubt;
	const floorMm =
		options?.floorMm !== undefined && Number.isFinite(options.floorMm) && options.floorMm >= 0
			? options.floorMm
			: CEPH_DOUBT_PARAMS.floorMm;
	const safeSd = Number.isFinite(sdMm) && sdMm > 0 ? sdMm : 0;
	return Number(Math.max(kDoubt * safeSd, floorMm).toFixed(2));
}

export interface CephFollowCascadeResult {
	readonly followKeys: readonly CephFollowLandmarkKey[];
	readonly affectedMetricsRu: readonly string[];
}

/**
 * Returns every `FOLLOW` landmark and derived metric affected when `landmarkKey` is doubtful.
 */
export function getCephFollowCascadeForLandmark(
	landmarkKey: LandmarkKey | "Co",
): CephFollowCascadeResult {
	const followKeys: CephFollowLandmarkKey[] = [];
	const metricSet = new Set<string>();

	for (const followKey of CEPH_FOLLOW_LANDMARK_KEYS) {
		const entry = CEPH_DOUBT_FOLLOW_MAP[followKey];
		const matchesSelf = followKey === landmarkKey;
		const matchesDep = entry.dependsOn.some((dep) => dep === landmarkKey);
		if (!matchesSelf && !matchesDep) continue;
		followKeys.push(followKey);
		for (const metric of entry.affectedMetricsRu) {
			metricSet.add(metric);
		}
	}

	return {
		followKeys,
		affectedMetricsRu: Array.from(metricSet),
	};
}

// ============================================================================
// 2. Kim Extraction Index (EI)
// ============================================================================

export type KimExtractionZone = "extraction" | "borderline" | "non_extraction";

export const KIM_EXTRACTION_INDEX_NORM = {
	mean: 155.9,
	sd: 6.9,
	extractionMaxExclusive: 149,
	nonExtractionMinExclusive: 155.9,
} as const;

export interface KimExtractionIndexInput {
	readonly odiDeg: number;
	readonly apdiDeg: number;
	readonly interincisalDeg: number;
	readonly upperLipELineMm: number;
	readonly lowerLipELineMm: number;
}

export interface KimExtractionIndexResult {
	readonly value: number;
	readonly zone: KimExtractionZone;
	readonly normMean: 155.9;
	readonly normSd: 6.9;
	readonly labelRu: string;
}

/**
 * Exact Oraxis CT `cephclassic` Kim Extraction Index:
 * `EI = (ODI + APDI) + (II - 130) / 5 - (Ls + Li)`
 * Thresholds: `< 149` extraction range, `149..155.9` borderline, `> 155.9` non-extraction range.
 * Norm: `155.9 ± 6.9°`.
 */
export function computeKimExtractionIndex(
	input: KimExtractionIndexInput,
): KimExtractionIndexResult | null {
	const { odiDeg, apdiDeg, interincisalDeg, upperLipELineMm, lowerLipELineMm } = input;
	if (
		!Number.isFinite(odiDeg) ||
		!Number.isFinite(apdiDeg) ||
		!Number.isFinite(interincisalDeg) ||
		!Number.isFinite(upperLipELineMm) ||
		!Number.isFinite(lowerLipELineMm)
	) {
		return null;
	}
	const raw =
		odiDeg + apdiDeg + (interincisalDeg - 130) / 5 - (upperLipELineMm + lowerLipELineMm);
	if (!Number.isFinite(raw)) return null;
	const value = roundCephOneDecimal(raw);
	if (value < KIM_EXTRACTION_INDEX_NORM.extractionMaxExclusive) {
		return {
			value,
			zone: "extraction",
			normMean: KIM_EXTRACTION_INDEX_NORM.mean,
			normSd: KIM_EXTRACTION_INDEX_NORM.sd,
			labelRu: "Индекс удаления Кима ниже 149° — ориентир в пользу удаления (норма 155,9 ± 6,9°).",
		};
	}
	if (value <= KIM_EXTRACTION_INDEX_NORM.nonExtractionMinExclusive) {
		return {
			value,
			zone: "borderline",
			normMean: KIM_EXTRACTION_INDEX_NORM.mean,
			normSd: KIM_EXTRACTION_INDEX_NORM.sd,
			labelRu: "Индекс удаления Кима 149–155,9° — пограничный диапазон (норма 155,9 ± 6,9°).",
		};
	}
	return {
		value,
		zone: "non_extraction",
		normMean: KIM_EXTRACTION_INDEX_NORM.mean,
		normSd: KIM_EXTRACTION_INDEX_NORM.sd,
		labelRu: "Индекс удаления Кима выше 155,9° — ориентир без удаления (норма 155,9 ± 6,9°).",
	};
}

// ============================================================================
// 3. Slavicek IVP, LFH 2010 & incisor norms
// ============================================================================

export const SLAVICEK_INCISOR_NORMS = {
	u1ToNsl: makeNorm(102, 2, "deg"),
	l1ToMl: makeNorm(90, 3, "deg"),
	interincisal: makeNorm(132.5, 2.5, "deg"),
} as const;

export const SLAVICEK_IVP_TOLERANCE_DEG = 1;
export const SLAVICEK_LFH2010_SAMPLE_SD_DEG = 5.7;

export type SlavicekIvpRelation = "below" | "match" | "above";

export interface SlavicekIvpResult {
	readonly angleADeg: number;
	readonly angleBDeg: number;
	readonly ivpDeg: number;
	readonly ansXiPmDeg: number | null;
	readonly diffDeg: number | null;
	readonly relation: SlavicekIvpRelation | null;
	readonly labelRu: string;
}

/**
 * Exact Oraxis CT `cephsdi` Slavicek IVP formula:
 * `IVP = 58 + 0.2 * A - 0.2 * B` where `A = angle(Me–Go, Or–Po)` and `B = angle(Gn–Pt, Ba–N)`.
 * Tolerance `±1°` when comparing against `ANS–Xi–Pm`.
 */
export function computeSlavicekIvpFromAngles(
	angleADeg: number,
	angleBDeg: number,
	ansXiPmDeg?: number | null | undefined,
): SlavicekIvpResult | null {
	if (!Number.isFinite(angleADeg) || !Number.isFinite(angleBDeg)) return null;
	const ivpDeg = roundCephTwoDecimals(58 + 0.2 * angleADeg - 0.2 * angleBDeg);
	if (!Number.isFinite(ivpDeg)) return null;

	const hasAnsXiPm = ansXiPmDeg !== undefined && ansXiPmDeg !== null && Number.isFinite(ansXiPmDeg);
	if (!hasAnsXiPm) {
		return {
			angleADeg: roundCephOneDecimal(angleADeg),
			angleBDeg: roundCephOneDecimal(angleBDeg),
			ivpDeg,
			ansXiPmDeg: null,
			diffDeg: null,
			relation: null,
			labelRu: "Расчётное значение IVP вычислено; для сравнения укажите угол ANS–Xi–Pm.",
		};
	}

	const diffDeg = roundCephTwoDecimals(ansXiPmDeg - ivpDeg);
	if (diffDeg < -SLAVICEK_IVP_TOLERANCE_DEG) {
		return {
			angleADeg: roundCephOneDecimal(angleADeg),
			angleBDeg: roundCephOneDecimal(angleBDeg),
			ivpDeg,
			ansXiPmDeg: roundCephOneDecimal(ansXiPmDeg),
			diffDeg,
			relation: "below",
			labelRu: "Угол ANS–Xi–Pm ниже расчётного IVP Slavicek (отклонение более 1°).",
		};
	}
	if (diffDeg > SLAVICEK_IVP_TOLERANCE_DEG) {
		return {
			angleADeg: roundCephOneDecimal(angleADeg),
			angleBDeg: roundCephOneDecimal(angleBDeg),
			ivpDeg,
			ansXiPmDeg: roundCephOneDecimal(ansXiPmDeg),
			diffDeg,
			relation: "above",
			labelRu: "Угол ANS–Xi–Pm выше расчётного IVP Slavicek (отклонение более 1°).",
		};
	}
	return {
		angleADeg: roundCephOneDecimal(angleADeg),
		angleBDeg: roundCephOneDecimal(angleBDeg),
		ivpDeg,
		ansXiPmDeg: roundCephOneDecimal(ansXiPmDeg),
		diffDeg,
		relation: "match",
		labelRu: "Угол ANS–Xi–Pm совпадает с расчётным IVP Slavicek (±1°).",
	};
}

export function computeSlavicekIvp(
	landmarks: LandmarkMap,
	options?: {
		readonly ansXiPmDeg?: number | null | undefined;
		readonly xiPoint?: Point2D | undefined;
		readonly pmPoint?: Point2D | undefined;
	},
): SlavicekIvpResult | null {
	const { Me, Go, Or, Po, Gn, Pt, Ba, N, ANS } = landmarks;
	if (
		!isFiniteCephPoint(Me) ||
		!isFiniteCephPoint(Go) ||
		!isFiniteCephPoint(Or) ||
		!isFiniteCephPoint(Po) ||
		!isFiniteCephPoint(Gn) ||
		!isFiniteCephPoint(Pt) ||
		!isFiniteCephPoint(Ba) ||
		!isFiniteCephPoint(N)
	) {
		return null;
	}
	const angleADeg = acuteAngleBetweenLinesDeg(Me, Go, Or, Po);
	if (angleADeg === null || distance(Gn, Pt) < 1e-6 || distance(Ba, N) < 1e-6) return null;
	const angleBDeg = angleBetweenLines(Gn, Pt, Ba, N);
	if (!Number.isFinite(angleBDeg)) return null;

	let ansXiPmDeg: number | null =
		options?.ansXiPmDeg !== undefined && options.ansXiPmDeg !== null && Number.isFinite(options.ansXiPmDeg)
			? options.ansXiPmDeg
			: null;
	if (ansXiPmDeg === null && isFiniteCephPoint(ANS) && isFiniteCephPoint(options?.xiPoint) && isFiniteCephPoint(options?.pmPoint)) {
		ansXiPmDeg = computeAnsXiPmFromPoints(ANS, options.xiPoint, options.pmPoint);
	}
	return computeSlavicekIvpFromAngles(angleADeg, angleBDeg, ansXiPmDeg);
}

export interface SlavicekLfh2010Result {
	readonly mpDeg: number;
	readonly snaDeg: number;
	readonly mdDeg: number;
	readonly zScore: number;
	readonly lfh2010Deg: number;
	readonly referenceSdDeg: 5.7;
}

/**
 * Exact Oraxis CT `cephsdi.lfh2010(mp, sna, md)` formula:
 * `z = 0.5*(mp - 64)/2.5 + 0.3*(sna - 80)/2.5 + 0.2*(md - 90)/3`
 * `LFH_2010 = 43.97 - 0.671 * z`
 * Adult cohort reference SD = `5.7°`.
 */
export function computeSlavicekLfh2010FromAngles(
	mpDeg: number,
	snaDeg: number,
	mdDeg: number,
): SlavicekLfh2010Result | null {
	if (!Number.isFinite(mpDeg) || !Number.isFinite(snaDeg) || !Number.isFinite(mdDeg)) return null;
	const zScore = 0.5 * (mpDeg - 64) / 2.5 + 0.3 * (snaDeg - 80) / 2.5 + 0.2 * (mdDeg - 90) / 3;
	const lfh2010Deg = 43.97 - 0.671 * zScore;
	if (!Number.isFinite(zScore) || !Number.isFinite(lfh2010Deg)) return null;
	return {
		mpDeg: roundCephOneDecimal(mpDeg),
		snaDeg: roundCephOneDecimal(snaDeg),
		mdDeg: roundCephOneDecimal(mdDeg),
		zScore: roundCephTwoDecimals(zScore),
		lfh2010Deg: roundCephTwoDecimals(lfh2010Deg),
		referenceSdDeg: SLAVICEK_LFH2010_SAMPLE_SD_DEG,
	};
}

export function computeSlavicekLfh2010(landmarks: LandmarkMap): SlavicekLfh2010Result | null {
	const { Pt, N, A, S, Po, Or } = landmarks;
	if (
		!isFiniteCephPoint(Pt) ||
		!isFiniteCephPoint(N) ||
		!isFiniteCephPoint(A) ||
		!isFiniteCephPoint(S) ||
		!isFiniteCephPoint(Po) ||
		!isFiniteCephPoint(Or)
	) {
		return null;
	}
	if (
		distance(Pt, N) < 1e-6 ||
		distance(N, A) < 1e-6 ||
		distance(S, N) < 1e-6 ||
		distance(Po, Or) < 1e-6
	) {
		return null;
	}
	const mpDeg = angle3Points(Pt, N, A);
	const snaDeg = angle3Points(S, N, A);
	const mdDeg = angleBetweenLines(Po, Or, N, A);
	return computeSlavicekLfh2010FromAngles(mpDeg, snaDeg, mdDeg);
}

export type NormStatus = "low" | "normal" | "high";

export function classifyNormStatus(value: number, norm: NormRange): NormStatus {
	if (value < norm.min) return "low";
	if (value > norm.max) return "high";
	return "normal";
}

export interface SlavicekIncisorEvaluation {
	readonly u1ToNslDeg: number | null;
	readonly u1ToNslStatus: NormStatus | null;
	readonly l1ToMlDeg: number | null;
	readonly l1ToMlStatus: NormStatus | null;
	readonly interincisalDeg: number | null;
	readonly interincisalStatus: NormStatus | null;
}

export function evaluateSlavicekIncisorNorms(landmarks: LandmarkMap): SlavicekIncisorEvaluation {
	const { S, N, U1t, U1a, Go, Me, L1t, L1a } = landmarks;
	const u1ToNslDeg =
		isFiniteCephPoint(S) && isFiniteCephPoint(N) && isFiniteCephPoint(U1t) && isFiniteCephPoint(U1a) &&
		distance(S, N) >= 1e-6 && distance(U1t, U1a) >= 1e-6
			? roundCephOneDecimal(angleBetweenLines(S, N, U1t, U1a))
			: null;
	const l1ToMlDeg =
		isFiniteCephPoint(Go) && isFiniteCephPoint(Me) && isFiniteCephPoint(L1t) && isFiniteCephPoint(L1a) &&
		distance(Go, Me) >= 1e-6 && distance(L1t, L1a) >= 1e-6
			? roundCephOneDecimal(angleBetweenLines(Go, Me, L1t, L1a))
			: null;
	const interincisalDeg =
		isFiniteCephPoint(U1t) && isFiniteCephPoint(U1a) && isFiniteCephPoint(L1t) && isFiniteCephPoint(L1a) &&
		distance(U1t, U1a) >= 1e-6 && distance(L1t, L1a) >= 1e-6
			? roundCephOneDecimal(angleBetweenLines(U1t, U1a, L1t, L1a))
			: null;

	return {
		u1ToNslDeg,
		u1ToNslStatus: u1ToNslDeg !== null ? classifyNormStatus(u1ToNslDeg, SLAVICEK_INCISOR_NORMS.u1ToNsl) : null,
		l1ToMlDeg,
		l1ToMlStatus: l1ToMlDeg !== null ? classifyNormStatus(l1ToMlDeg, SLAVICEK_INCISOR_NORMS.l1ToMl) : null,
		interincisalDeg,
		interincisalStatus:
			interincisalDeg !== null ? classifyNormStatus(interincisalDeg, SLAVICEK_INCISOR_NORMS.interincisal) : null,
	};
}

// ============================================================================
// 4. Holdaway H-angle, Merrifield PFH/AFH, Legan–Burstone & Jarabak extended
// ============================================================================

export const HOLDAWAY_H_ANGLE_NORM = makeNorm(11, 4, "deg");

export type HoldawayHAngleZone = "retruded" | "normal" | "protruded";

export interface HoldawayHAngleResult {
	readonly angleDeg: number;
	readonly zone: HoldawayHAngleZone;
	readonly norm: NormRange;
	readonly labelRu: string;
}

/**
 * Exact Oraxis CT `cephclassic` Holdaway H-angle: angle between `Ls–Pog'` and `N'–Pog'`.
 * Thresholds: `< 7°` retruded, `7..15°` normal, `> 15°` protruded (norm `11 ± 4°`).
 */
export function computeHoldawayHAngleFromPoints(
	ls: Point2D,
	pogPrime: Point2D,
	nPrime: Point2D,
): HoldawayHAngleResult | null {
	if (!isFiniteCephPoint(ls) || !isFiniteCephPoint(pogPrime) || !isFiniteCephPoint(nPrime)) {
		return null;
	}
	if (distance(ls, pogPrime) < 1e-6 || distance(nPrime, pogPrime) < 1e-6) return null;
	const raw = angle3Points(ls, pogPrime, nPrime);
	if (!Number.isFinite(raw)) return null;
	const angleDeg = roundCephOneDecimal(raw);
	if (angleDeg < HOLDAWAY_H_ANGLE_NORM.min) {
		return {
			angleDeg,
			zone: "retruded",
			norm: HOLDAWAY_H_ANGLE_NORM,
			labelRu: "H-угол меньше 7° — мягкие ткани губ кзади от нормы (11 ± 4°).",
		};
	}
	if (angleDeg > HOLDAWAY_H_ANGLE_NORM.max) {
		return {
			angleDeg,
			zone: "protruded",
			norm: HOLDAWAY_H_ANGLE_NORM,
			labelRu: "H-угол больше 15° — мягкие ткани губ кпереди от нормы (11 ± 4°).",
		};
	}
	return {
		angleDeg,
		zone: "normal",
		norm: HOLDAWAY_H_ANGLE_NORM,
		labelRu: "H-угол в пределах нормы 7–15° (ориентир 11 ± 4°).",
	};
}

/**
 * Returns null honestly when soft-tissue `N'` is not provided (never substitutes bony `N`).
 */
export function computeHoldawayHAngle(
	landmarks: LandmarkMap,
	options?: { readonly nPrime?: Point2D | undefined },
): HoldawayHAngleResult | null {
	const { Ls, Pog_prime } = landmarks;
	const nPrime = options?.nPrime;
	if (!isFiniteCephPoint(Ls) || !isFiniteCephPoint(Pog_prime) || !isFiniteCephPoint(nPrime)) {
		return null;
	}
	return computeHoldawayHAngleFromPoints(Ls, Pog_prime, nPrime);
}

export const MERRIFIELD_NORMS = {
	pfhMmApprox: 45,
	afhMmApprox: 65,
	pfhToAfhPercent: makeNorm(70, 5, "percent"),
} as const;

export interface MerrifieldHeightsResult {
	readonly pfhPx: number;
	readonly afhPx: number;
	readonly pfhMm: number | null;
	readonly afhMm: number | null;
	readonly ratioPercent: number;
	readonly status: NormStatus;
	readonly labelRu: string;
	readonly usedR2Tangent: boolean;
}

/**
 * Exact Oraxis CT `cephclassic` Merrifield / Tweed heights:
 * - `PFH`: `Ar` along `Ar–R2` line to `Go–Me` (when `R2` is provided and non-parallel), else perpendicular to `Go–Me`.
 * - `AFH`: perpendicular from `Me` to `ANS–PNS`.
 * - `PFH / AFH * 100%`, norm `70 ± 5%` (`65..75%`).
 */
export function computeMerrifieldHeights(
	landmarks: LandmarkMap,
	scaleMmPerPixel?: number | undefined,
	options?: { readonly r2Point?: Point2D | undefined },
): MerrifieldHeightsResult | null {
	const { Ar, Go, Me, ANS, PNS } = landmarks;
	if (
		!isFiniteCephPoint(Ar) ||
		!isFiniteCephPoint(Go) ||
		!isFiniteCephPoint(Me) ||
		!isFiniteCephPoint(ANS) ||
		!isFiniteCephPoint(PNS)
	) {
		return null;
	}
	if (distance(Go, Me) < 1e-6 || distance(ANS, PNS) < 1e-6) return null;

	let pfhPx: number;
	let usedR2Tangent = false;
	const r2 = options?.r2Point;
	if (isFiniteCephPoint(r2) && distance(Ar, r2) >= 1e-6) {
		const hit = intersectLines2D(Ar, r2, Go, Me);
		if (hit) {
			pfhPx = distance(Ar, hit);
			usedR2Tangent = true;
		} else {
			pfhPx = distance(Ar, projectPointOntoLine(Ar, Go, Me));
		}
	} else {
		pfhPx = distance(Ar, projectPointOntoLine(Ar, Go, Me));
	}

	const afhPx = distance(Me, projectPointOntoLine(Me, ANS, PNS));
	if (!Number.isFinite(pfhPx) || !Number.isFinite(afhPx) || afhPx <= 1e-6) return null;

	const ratioPercent = roundCephOneDecimal((pfhPx / afhPx) * 100);
	if (!Number.isFinite(ratioPercent)) return null;

	const hasScale = isValidCephScale(scaleMmPerPixel);
	const status = classifyNormStatus(ratioPercent, MERRIFIELD_NORMS.pfhToAfhPercent);
	const labelRu =
		status === "low"
			? "Отношение PFH/AFH ниже 65% (ориентир 70 ± 5%)."
			: status === "high"
				? "Отношение PFH/AFH выше 75% (ориентир 70 ± 5%)."
				: "Отношение PFH/AFH в пределах 65–75% (ориентир 70 ± 5%).";

	return {
		pfhPx: roundCephTwoDecimals(pfhPx),
		afhPx: roundCephTwoDecimals(afhPx),
		pfhMm: hasScale ? roundCephOneDecimal(pfhPx * scaleMmPerPixel) : null,
		afhMm: hasScale ? roundCephOneDecimal(afhPx * scaleMmPerPixel) : null,
		ratioPercent,
		status,
		labelRu,
		usedR2Tangent,
	};
}

export const LEGAN_BURSTONE_NORMS = {
	facialConvexityDeg: makeNorm(12, 4, "deg"),
	maxillaGPrimeSnMm: makeNorm(6, 3, "mm"),
	mandibleGPrimePogPrimeMm: makeNorm(0, 4, "mm"),
} as const;

export interface LeganBurstoneSoftTissueInput {
	readonly gPrime?: Point2D | undefined;
	readonly sn?: Point2D | undefined;
	readonly pogPrime?: Point2D | undefined;
	readonly anteriorUnit?: Point2D | undefined;
	readonly scaleMmPerPixel?: number | undefined;
}

export interface LeganBurstoneSoftTissueResult {
	readonly facialConvexityDeg: number | null;
	readonly facialConvexityStatus: NormStatus | null;
	readonly maxillaGPrimeSnMm: number | null;
	readonly maxillaStatus: NormStatus | null;
	readonly mandibleGPrimePogPrimeMm: number | null;
	readonly mandibleStatus: NormStatus | null;
}

/**
 * Exact Oraxis CT `cephclassic` Legan–Burstone soft-tissue norms:
 * - `G'–Sn–Pog'`: `12 ± 4°` (positive when convex, negative when concave)
 * - `G'–Sn`: `6 ± 3 мм`
 * - `G'–Pog'`: `0 ± 4 мм`
 * Returns `null` for any metric lacking required points or valid scale.
 */
export function computeLeganBurstoneSoftTissue(
	input: LeganBurstoneSoftTissueInput,
): LeganBurstoneSoftTissueResult {
	const { gPrime, sn, pogPrime, scaleMmPerPixel } = input;
	const rawAnt = input.anteriorUnit;
	const antLen = isFiniteCephPoint(rawAnt) ? Math.hypot(rawAnt.x, rawAnt.y) : 0;
	const anteriorUnit: Point2D =
		isFiniteCephPoint(rawAnt) && antLen >= 1e-6
			? { x: rawAnt.x / antLen, y: rawAnt.y / antLen }
			: { x: 1, y: 0 };

	let facialConvexityDeg: number | null = null;
	if (
		isFiniteCephPoint(gPrime) &&
		isFiniteCephPoint(sn) &&
		isFiniteCephPoint(pogPrime) &&
		distance(gPrime, sn) >= 1e-6 &&
		distance(sn, pogPrime) >= 1e-6 &&
		distance(gPrime, pogPrime) >= 1e-6
	) {
		const rawAngle = angle3Points(gPrime, sn, pogPrime);
		const magnitude = Math.abs(180 - rawAngle);
		const signedDist = signedDistanceToLinePx(sn, gPrime, pogPrime, anteriorUnit);
		if (Number.isFinite(magnitude) && signedDist !== null) {
			const sign = Math.abs(signedDist) < 1e-6 ? 0 : signedDist > 0 ? 1 : -1;
			facialConvexityDeg = roundCephOneDecimal(sign * magnitude);
		}
	}

	const hasScale = isValidCephScale(scaleMmPerPixel);
	const maxillaGPrimeSnMm =
		hasScale && isFiniteCephPoint(gPrime) && isFiniteCephPoint(sn)
			? roundCephOneDecimal(((sn.x - gPrime.x) * anteriorUnit.x + (sn.y - gPrime.y) * anteriorUnit.y) * scaleMmPerPixel)
			: null;
	const mandibleGPrimePogPrimeMm =
		hasScale && isFiniteCephPoint(gPrime) && isFiniteCephPoint(pogPrime)
			? roundCephOneDecimal(
					((pogPrime.x - gPrime.x) * anteriorUnit.x + (pogPrime.y - gPrime.y) * anteriorUnit.y) *
						scaleMmPerPixel,
				)
			: null;

	return {
		facialConvexityDeg,
		facialConvexityStatus:
			facialConvexityDeg !== null
				? classifyNormStatus(facialConvexityDeg, LEGAN_BURSTONE_NORMS.facialConvexityDeg)
				: null,
		maxillaGPrimeSnMm,
		maxillaStatus:
			maxillaGPrimeSnMm !== null
				? classifyNormStatus(maxillaGPrimeSnMm, LEGAN_BURSTONE_NORMS.maxillaGPrimeSnMm)
				: null,
		mandibleGPrimePogPrimeMm,
		mandibleStatus:
			mandibleGPrimePogPrimeMm !== null
				? classifyNormStatus(mandibleGPrimePogPrimeMm, LEGAN_BURSTONE_NORMS.mandibleGPrimePogPrimeMm)
				: null,
	};
}

export const JARABAK_NORMS = {
	snMm: makeNorm(71, 3, "mm"),
	sArMm: makeNorm(32, 3, "mm"),
	arGoMm: makeNorm(44, 5, "mm"),
	goMeMm: makeNorm(71, 5, "mm"),
	sArToArGoPercent: makeNorm(75, 5, "percent"),
	goMeToSnPercent: makeNorm(100, 5, "percent"),
	yAxisToSnDeg: makeNorm(65.7, 3.8, "deg"),
	u1ToNPogMm: makeNorm(5, 2.5, "mm"),
	sGoMaleMm: makeNorm(79, 5, "mm"),
	nMeMaleMm: makeNorm(119, 5, "mm"),
} as const;

export interface JarabakExtendedAnalysisResult {
	readonly snMm: number | null;
	readonly sArMm: number | null;
	readonly arGoMm: number | null;
	readonly goMeMm: number | null;
	readonly sArToArGoPercent: number | null;
	readonly goMeToSnPercent: number | null;
	readonly yAxisToSnDeg: number | null;
	readonly u1ToNPogMm: number | null;
	readonly sGoMm: number | null;
	readonly nMeMm: number | null;
}

/**
 * Full Jarabak linear & proportional metrics matching Oraxis CT `cephclassic.NORMS`.
 * Missing landmarks or invalid scale return `null` per field without fabricating values.
 */
export function computeJarabakExtendedAnalysis(
	landmarks: LandmarkMap,
	scaleMmPerPixel?: number | undefined,
): JarabakExtendedAnalysisResult {
	const { S, N, Ar, Go, Me, Gn, Pog, U1t } = landmarks;
	const hasScale = isValidCephScale(scaleMmPerPixel);

	const snPx = isFiniteCephPoint(S) && isFiniteCephPoint(N) ? distance(S, N) : null;
	const sArPx = isFiniteCephPoint(S) && isFiniteCephPoint(Ar) ? distance(S, Ar) : null;
	const arGoPx = isFiniteCephPoint(Ar) && isFiniteCephPoint(Go) ? distance(Ar, Go) : null;
	const goMePx = isFiniteCephPoint(Go) && isFiniteCephPoint(Me) ? distance(Go, Me) : null;
	const sGoPx = isFiniteCephPoint(S) && isFiniteCephPoint(Go) ? distance(S, Go) : null;
	const nMePx = isFiniteCephPoint(N) && isFiniteCephPoint(Me) ? distance(N, Me) : null;

	const sArToArGoPercent =
		sArPx !== null && arGoPx !== null && arGoPx > 1e-6
			? roundCephOneDecimal((sArPx / arGoPx) * 100)
			: null;
	const goMeToSnPercent =
		goMePx !== null && snPx !== null && snPx > 1e-6
			? roundCephOneDecimal((goMePx / snPx) * 100)
			: null;
	const yAxisToSnDeg =
		isFiniteCephPoint(N) &&
		isFiniteCephPoint(S) &&
		isFiniteCephPoint(Gn) &&
		distance(S, N) >= 1e-6 &&
		distance(S, Gn) >= 1e-6
			? roundCephOneDecimal(angle3Points(N, S, Gn))
			: null;

	let u1ToNPogMm: number | null = null;
	if (hasScale && isFiniteCephPoint(U1t) && isFiniteCephPoint(N) && isFiniteCephPoint(Pog) && isFiniteCephPoint(S)) {
		const dx = N.x - S.x;
		const dy = N.y - S.y;
		const len = Math.hypot(dx, dy);
		if (len >= 1e-6) {
			const signedPx = signedDistanceToLinePx(U1t, N, Pog, { x: dx / len, y: dy / len });
			if (signedPx !== null) {
				u1ToNPogMm = roundCephOneDecimal(signedPx * scaleMmPerPixel);
			}
		}
	}

	return {
		snMm: hasScale && snPx !== null ? roundCephOneDecimal(snPx * scaleMmPerPixel) : null,
		sArMm: hasScale && sArPx !== null ? roundCephOneDecimal(sArPx * scaleMmPerPixel) : null,
		arGoMm: hasScale && arGoPx !== null ? roundCephOneDecimal(arGoPx * scaleMmPerPixel) : null,
		goMeMm: hasScale && goMePx !== null ? roundCephOneDecimal(goMePx * scaleMmPerPixel) : null,
		sArToArGoPercent,
		goMeToSnPercent,
		yAxisToSnDeg,
		u1ToNPogMm,
		sGoMm: hasScale && sGoPx !== null ? roundCephOneDecimal(sGoPx * scaleMmPerPixel) : null,
		nMeMm: hasScale && nMePx !== null ? roundCephOneDecimal(nMePx * scaleMmPerPixel) : null,
	};
}

// ============================================================================
// 5. Ricketts age-adjusted norms (`AGES`) & `ANS–Xi–Pm = 47 ± 4°`
// ============================================================================

export type RickettsAgeMetricId =
	| "facial_depth"
	| "mandibular_plane"
	| "mandibular_arc"
	| "convexity_a_npog"
	| "u6_to_ptv"
	| "anterior_cranial_base";

export interface RickettsAgeNormRule {
	readonly metricId: RickettsAgeMetricId;
	readonly labelRu: string;
	readonly baseMean: number;
	readonly sd: number;
	readonly baseAge: number;
	readonly deltaPerYear: number;
	readonly maxAge: 18;
	readonly unit: "deg" | "mm";
}

export const RICKETTS_AGE_ADJUSTMENTS: Readonly<Record<RickettsAgeMetricId, RickettsAgeNormRule>> = {
	facial_depth: {
		metricId: "facial_depth",
		labelRu: "Глубина лица FH к N–Pog",
		baseMean: 87,
		sd: 3,
		baseAge: 9,
		deltaPerYear: 1 / 3,
		maxAge: 18,
		unit: "deg",
	},
	mandibular_plane: {
		metricId: "mandibular_plane",
		labelRu: "Наклон нижнечелюстной плоскости FH–MP",
		baseMean: 26,
		sd: 4.5,
		baseAge: 9,
		deltaPerYear: -1 / 3,
		maxAge: 18,
		unit: "deg",
	},
	mandibular_arc: {
		metricId: "mandibular_arc",
		labelRu: "Дуга нижней челюсти DC–Xi к Xi–Pm",
		baseMean: 26,
		sd: 4,
		baseAge: 8.5,
		deltaPerYear: 0.5,
		maxAge: 18,
		unit: "deg",
	},
	convexity_a_npog: {
		metricId: "convexity_a_npog",
		labelRu: "Выпуклость A к N–Pog",
		baseMean: 2,
		sd: 2,
		baseAge: 9,
		deltaPerYear: -0.2,
		maxAge: 18,
		unit: "mm",
	},
	u6_to_ptv: {
		metricId: "u6_to_ptv",
		labelRu: "U6 к PTV",
		baseMean: 12,
		sd: 3,
		baseAge: 9,
		deltaPerYear: 1.0,
		maxAge: 18,
		unit: "mm",
	},
	anterior_cranial_base: {
		metricId: "anterior_cranial_base",
		labelRu: "Переднее основание черепа CC–N",
		baseMean: 55,
		sd: 2.5,
		baseAge: 8.5,
		deltaPerYear: 0.8,
		maxAge: 18,
		unit: "mm",
	},
};

export interface RickettsAgeAdjustedNorm {
	readonly metricId: RickettsAgeMetricId;
	readonly mean: number;
	readonly sd: number;
	readonly min: number;
	readonly max: number;
	readonly unit: "deg" | "mm";
	readonly baseAge: number;
	readonly maxAge: 18;
	readonly effectiveAgeYears: number | null;
	readonly isAgeAdjusted: boolean;
}

/**
 * Computes age-adjusted Ricketts norm matching Oraxis CT `cephclassic.AGES`.
 * `age = 12` yields `U6 к PTV = 15 ± 3 мм`; `age > 18` clamps to adult `18` (`21 ± 3 мм`).
 * For omitted/null/invalid ages, returns base norm (`baseMean`) without fabricating an age
 * (note: Oraxis `age_norm()` spec notes "без даты — взрослая"; existing `cephOraxisFormulas.test.ts`
 * explicitly locks `facial_depth(undefined).mean === 87`, so baseMean is kept for backward compatibility).
 */
export function getRickettsAgeAdjustedNorm(
	metricId: RickettsAgeMetricId,
	patientAgeYears?: number | null | undefined,
): RickettsAgeAdjustedNorm {
	const rule = RICKETTS_AGE_ADJUSTMENTS[metricId];
	const hasValidAge =
		patientAgeYears !== undefined &&
		patientAgeYears !== null &&
		Number.isFinite(patientAgeYears) &&
		patientAgeYears >= 0;

	if (!hasValidAge) {
		return {
			metricId,
			mean: rule.baseMean,
			sd: rule.sd,
			min: roundCephTwoDecimals(rule.baseMean - rule.sd),
			max: roundCephTwoDecimals(rule.baseMean + rule.sd),
			unit: rule.unit,
			baseAge: rule.baseAge,
			maxAge: rule.maxAge,
			effectiveAgeYears: null,
			isAgeAdjusted: false,
		};
	}

	const effectiveAgeYears = Math.min(patientAgeYears, rule.maxAge);
	const mean = roundCephTwoDecimals(
		rule.baseMean + (effectiveAgeYears - rule.baseAge) * rule.deltaPerYear,
	);
	return {
		metricId,
		mean,
		sd: rule.sd,
		min: roundCephTwoDecimals(mean - rule.sd),
		max: roundCephTwoDecimals(mean + rule.sd),
		unit: rule.unit,
		baseAge: rule.baseAge,
		maxAge: rule.maxAge,
		effectiveAgeYears,
		isAgeAdjusted: true,
	};
}

export const RICKETTS_LOWER_FACIAL_HEIGHT_NORM = makeNorm(47, 4, "deg");

export interface RickettsAnsXiPmEvaluation {
	readonly angleDeg: number;
	readonly norm: NormRange;
	readonly status: NormStatus;
	readonly labelRu: string;
}

export function computeAnsXiPmFromPoints(
	ans: Point2D,
	xi: Point2D,
	pm: Point2D,
): number | null {
	if (!isFiniteCephPoint(ans) || !isFiniteCephPoint(xi) || !isFiniteCephPoint(pm)) return null;
	if (distance(ans, xi) < 1e-6 || distance(pm, xi) < 1e-6) return null;
	const deg = angle3Points(ans, xi, pm);
	return Number.isFinite(deg) ? roundCephOneDecimal(deg) : null;
}

export function evaluateRickettsAnsXiPm(angleDeg: number): RickettsAnsXiPmEvaluation | null {
	if (!Number.isFinite(angleDeg)) return null;
	const rounded = roundCephOneDecimal(angleDeg);
	const status = classifyNormStatus(rounded, RICKETTS_LOWER_FACIAL_HEIGHT_NORM);
	const labelRu =
		status === "low"
			? "Угол ANS–Xi–Pm ниже 43° (норма 47 ± 4°)."
			: status === "high"
				? "Угол ANS–Xi–Pm выше 51° (норма 47 ± 4°)."
				: "Угол ANS–Xi–Pm в пределах нормы 43–51° (ориентир 47 ± 4°).";
	return {
		angleDeg: rounded,
		norm: RICKETTS_LOWER_FACIAL_HEIGHT_NORM,
		status,
		labelRu,
	};
}

// ============================================================================
// 6. Oraxis CT `cephclassic.auto()` distal upper molar landmark `Md`
//    Spec: research/oraxis_ct_reference/extracted_specs/ceph_outline_classic_spec.md
//    MIT | Copyright (c) 2026 Vladislav Fisenko, Yuri Ponyk
// ============================================================================

export const ORAXIS_MD_DISTAL_OFFSET_MM = 7.0;
export const ORAXIS_MD_LANDMARK_NOTE_RU =
	"Поставлена по бугру моляра, на 7 мм дистальнее. Проверьте по коронке.";

export interface OraxisMdLandmarkResult {
	readonly point: Point2D;
	readonly offsetMm: typeof ORAXIS_MD_DISTAL_OFFSET_MM;
	readonly offsetPx: number;
	readonly unitDirection: Point2D;
	readonly noteRu: string;
}

/**
 * Estimates distal upper-molar landmark `Md` along the occlusal vector from `UIT` through `U6`:
 * `Md = U6 + 7.0 * (U6 - UIT) / norm`, converted to pixels using `mmPerPx`.
 * Returns `null` for non-finite coordinates, degenerate `U6 == UIT` (`norm < 1e-6`), or invalid scale.
 */
export function computeOraxisMdLandmarkFromU6AndUit(
	u6: Point2D,
	uit: Point2D,
	mmPerPx: number | undefined,
): OraxisMdLandmarkResult | null {
	if (!isFiniteCephPoint(u6) || !isFiniteCephPoint(uit) || !isValidCephScale(mmPerPx)) {
		return null;
	}
	const dx = u6.x - uit.x;
	const dy = u6.y - uit.y;
	const norm = Math.hypot(dx, dy);
	if (!Number.isFinite(norm) || norm < 1e-6) {
		return null;
	}
	const ux = dx / norm;
	const uy = dy / norm;
	const offsetPx = ORAXIS_MD_DISTAL_OFFSET_MM / mmPerPx;
	const point: Point2D = {
		x: u6.x + offsetPx * ux,
		y: u6.y + offsetPx * uy,
	};
	if (!Number.isFinite(offsetPx) || !isFiniteCephPoint(point)) {
		return null;
	}
	return {
		point,
		offsetMm: ORAXIS_MD_DISTAL_OFFSET_MM,
		offsetPx,
		unitDirection: { x: ux, y: uy },
		noteRu: ORAXIS_MD_LANDMARK_NOTE_RU,
	};
}

// ============================================================================
// 7. Rocabado craniocervical analysis (Oraxis CT `cephplus.pyd` parity)
//    Spec: research/oraxis_ct_reference/extracted_specs/ceph_formulas_spec.md §2
//    MIT | Copyright (c) 2026 Vladislav Fisenko, Yuri Ponyk
// ============================================================================

export const ROCABADO_NORMS = {
	craniocervicalAngleDeg: makeNorm(101, 5, "deg"),
	c0C1MinMm: 4,
	c0C1MaxMm: 9,
	c1C2MinMm: 4,
	c1C2MaxMm: 9,
	hyoidHBelowC3RGnMm: makeNorm(5, 2, "mm"),
} as const;

export interface RocabadoInput {
	/** Posterior nasal spine (`PNS`) for McGregor plane (`PNS–Oc`). */
	readonly pns?: Point2D | undefined;
	/** Occipital plane point (`Oc`, basion/opisthion plane landmark). */
	readonly oc?: Point2D | undefined;
	/** Atlas posterior arch point (`C1`). */
	readonly c1?: Point2D | undefined;
	/** Atlas inferior point (`C1i`) for `C1–C2` gap. */
	readonly c1i?: Point2D | undefined;
	/** Second cervical vertebra posterior-inferior point (`C2`). */
	readonly c2?: Point2D | undefined;
	/** Second cervical vertebra superior/arch point (`C2s`) for `C1–C2` gap. */
	readonly c2s?: Point2D | undefined;
	/** Odontoid apex (`Od`) for odontoid plane (`C2–Od`). */
	readonly od?: Point2D | undefined;
	/** Anteroinferior third cervical vertebra (`C3`). */
	readonly c3?: Point2D | undefined;
	/** Retrognathion (`RGn`). */
	readonly rgn?: Point2D | undefined;
	/** Hyoid bone point (`H`). */
	readonly h?: Point2D | undefined;
	/** Calibrated scale in mm/px (required for linear `C0–C1`, `C1–C2`, and `H` distances). */
	readonly scaleMmPerPixel?: number | undefined;
	/** Optional downward inferior unit vector in screen coordinates (default `{ x: 0, y: 1 }`). */
	readonly inferiorUnit?: Point2D | undefined;
}

export interface RocabadoAnalysisResult {
	readonly craniocervicalAngleDeg: number | null;
	readonly craniocervicalStatus: NormStatus | null;
	readonly c0C1Mm: number | null;
	readonly c0C1Status: NormStatus | null;
	readonly c1C2Mm: number | null;
	readonly c1C2Status: NormStatus | null;
	readonly hyoidHBelowC3RGnMm: number | null;
	readonly hyoidStatus: NormStatus | null;
	readonly hyoidTriangleNegative: boolean;
	readonly availableCount: number;
	readonly labelRu: string;
}

function classifyIntervalStatus(value: number, min: number, max: number): NormStatus {
	if (value < min) return "low";
	if (value > max) return "high";
	return "normal";
}

/**
 * Computes Rocabado craniocervical metrics from explicit cervical landmarks:
 * - Craniocervical angle (`McGregor PNS–Oc` to `C2–Od`): `101 ± 5°` (`96..106°`)
 * - `C0–C1` (`Oc–C1`): `4..9 мм`
 * - `C1–C2` (`C1i–C2s`): `4..9 мм`
 * - Hyoid triangle `H` below `C3–RGn`: `5 ± 2 мм` (`< 0` => negative triangle, hyoid above line)
 * Returns `null` honestly for any metric missing required landmarks or calibrated scale.
 */
export function computeRocabadoAnalysis(input: RocabadoInput): RocabadoAnalysisResult {
	const hasScale = isValidCephScale(input.scaleMmPerPixel);
	const rawInf = input.inferiorUnit;
	const infLen = isFiniteCephPoint(rawInf) ? Math.hypot(rawInf.x, rawInf.y) : 0;
	const inferiorUnit: Point2D =
		isFiniteCephPoint(rawInf) && infLen >= 1e-6
			? { x: rawInf.x / infLen, y: rawInf.y / infLen }
			: { x: 0, y: 1 };

	let craniocervicalAngleDeg: number | null = null;
	if (
		isFiniteCephPoint(input.pns) &&
		isFiniteCephPoint(input.oc) &&
		isFiniteCephPoint(input.c2) &&
		isFiniteCephPoint(input.od) &&
		distance(input.pns, input.oc) >= 1e-6 &&
		distance(input.c2, input.od) >= 1e-6
	) {
		const rawAngle = angleBetweenLines(input.pns, input.oc, input.c2, input.od);
		if (Number.isFinite(rawAngle)) {
			// Rocabado craniocervical angle is the posterior-inferior obtuse angle (norm 101 ± 5°).
			craniocervicalAngleDeg = roundCephOneDecimal(rawAngle < 90 ? 180 - rawAngle : rawAngle);
		}
	}

	const c0C1Mm =
		hasScale && isFiniteCephPoint(input.oc) && isFiniteCephPoint(input.c1)
			? roundCephOneDecimal(distance(input.oc, input.c1) * input.scaleMmPerPixel)
			: null;

	const c1C2Mm =
		hasScale && isFiniteCephPoint(input.c1i) && isFiniteCephPoint(input.c2s)
			? roundCephOneDecimal(distance(input.c1i, input.c2s) * input.scaleMmPerPixel)
			: null;

	let hyoidHBelowC3RGnMm: number | null = null;
	if (
		hasScale &&
		isFiniteCephPoint(input.h) &&
		isFiniteCephPoint(input.c3) &&
		isFiniteCephPoint(input.rgn) &&
		distance(input.c3, input.rgn) >= 1e-6
	) {
		const signedPx = signedDistanceToLinePx(input.h, input.c3, input.rgn, inferiorUnit);
		if (signedPx !== null) {
			hyoidHBelowC3RGnMm = roundCephOneDecimal(signedPx * input.scaleMmPerPixel);
		}
	}

	const hyoidTriangleNegative = hyoidHBelowC3RGnMm !== null && hyoidHBelowC3RGnMm < 0;
	const availableCount = [
		craniocervicalAngleDeg,
		c0C1Mm,
		c1C2Mm,
		hyoidHBelowC3RGnMm,
	].filter((v) => v !== null).length;

	const labelRu =
		availableCount === 0
			? "Для расчёта по Рокабадо отметьте ориентиры шейного отдела (C1, C2, C3, Od, Oc, RGn, H)."
			: hyoidTriangleNegative
				? "Подъязычный треугольник отрицательный — кость H расположена выше линии C3–RGn."
				: "Расчёт по Рокабадо выполнен по доступным шейным ориентирам.";

	return {
		craniocervicalAngleDeg,
		craniocervicalStatus:
			craniocervicalAngleDeg !== null
				? classifyNormStatus(craniocervicalAngleDeg, ROCABADO_NORMS.craniocervicalAngleDeg)
				: null,
		c0C1Mm,
		c0C1Status:
			c0C1Mm !== null
				? classifyIntervalStatus(c0C1Mm, ROCABADO_NORMS.c0C1MinMm, ROCABADO_NORMS.c0C1MaxMm)
				: null,
		c1C2Mm,
		c1C2Status:
			c1C2Mm !== null
				? classifyIntervalStatus(c1C2Mm, ROCABADO_NORMS.c1C2MinMm, ROCABADO_NORMS.c1C2MaxMm)
				: null,
		hyoidHBelowC3RGnMm,
		hyoidStatus:
			hyoidHBelowC3RGnMm !== null
				? classifyNormStatus(hyoidHBelowC3RGnMm, ROCABADO_NORMS.hyoidHBelowC3RGnMm)
				: null,
		hyoidTriangleNegative,
		availableCount,
		labelRu,
	};
}

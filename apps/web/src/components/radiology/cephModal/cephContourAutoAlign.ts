/**
 * cephContourAutoAlign.ts — Офлайн-расстановка черновых точек ТРГ по контуру
 * в нормализованном базисе основания черепа `S -> N`.
 *
 * Особенности:
 * - Переиспользует `CANONICAL_3D_CEPH_LANDMARKS`, `projectToSellaNasionBasis`
 *   и `normalizeSagittalContourToSellaNasion` из `research/oraxis_ct_reference/oraxisCleanRoomContracts.ts`.
 * - Переиспользует `evaluateCephLandmarkDoubts` из `./cephQualityAndWhatIf`
 *   и `CLASS_I_NORMAL_LANDMARKS_PRESET` из `../../orthodontics/cephalometricMath`.
 * - Выделение профиля кожи и мягкотканных ориентиров (`extractSoftTissueProfileCurve`,
 *   `detectSoftTissueProfileLandmarks`) адаптировано из Oraxis CT `core/cephoutline.pyd`:
 *   SPDX-License-Identifier: MIT | Copyright (c) 2026 Владислав Фисенко, Юрий Понык (Oraxis).
 *   Source: Oraxis CT 0.4.9 (license SHA-256 af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5).
 *   Full license: research/oraxis_ct_reference/ORAXIS_MIT_LICENSE.txt
 *   Spec: research/oraxis_ct_reference/extracted_specs/ceph_outline_classic_spec.md
 * - Чистая математика (Собель + пространственное прореживание <= 400 точек под 4 ГБ ОЗУ):
 *   без внешних весов, без `setTimeout`, без `any`, без `!`, без тихих `catch`.
 * - Не затирает точки, уже поставленные или сдвинутые врачом вручную.
 */

import {
	CANONICAL_3D_CEPH_LANDMARKS,
	normalizeSagittalContourToSellaNasion,
	projectToSellaNasionBasis,
	type Canonical3DCephLandmarkKey,
	type Vec2,
} from "../../../../../../research/oraxis_ct_reference/oraxisCleanRoomContracts";
import {
	CLASS_I_NORMAL_LANDMARKS_PRESET,
	distance,
	type LandmarkKey,
	type LandmarkMap,
	type Point2D,
} from "../../orthodontics/cephalometricMath";
import {
	evaluateCephLandmarkDoubts,
	type CephLandmarkDoubt,
} from "./cephQualityAndWhatIf";
import {
	computeOraxisMdLandmarkFromU6AndUit,
	type OraxisMdLandmarkResult,
} from "./cephOraxisNorms";
import {
	detectSecondarySoftTissueLandmarks,
	extractSoftTissueProfile3D,
	type SecondarySoftTissueLandmarks,
	type SoftTissueProfile3DInput,
	type SoftTissueProfile3DResult,
} from "./cephSoftTissueProfile";
import {
	ORAXIS_CEPH_TEMPLATE_EDGES_MM,
	ORAXIS_CEPH_TEMPLATE_LANDMARKS_MM,
	type OraxisCephPointMm,
} from "./oraxisCephTemplateData";
import { clientLogger } from "../../../services/logging/clientLogger";

export const DEFAULT_MAX_CONTOUR_POINTS = 400;
export const DEFAULT_MAX_WORKING_DIM = 240;
export const DEFAULT_MIN_GRADIENT_THRESHOLD = 0.12;
export const DEFAULT_RELATIVE_GRADIENT_THRESHOLD = 0.28;
export const DEFAULT_LOW_CONTRAST_DOUBT_THRESHOLD = 0.18;
export const MIN_CRANIAL_BASE_LENGTH_PX = 10;

export const DRAFT_PLACEMENT_NOTICE_RU =
	"Черновая расстановка по контуру — проверьте точки";

export interface CephPixelImageInput {
	readonly width: number;
	readonly height: number;
	/** Grayscale (1), RGB (3) or RGBA (4, compatible with browser ImageData.data). */
	readonly data: ArrayLike<number>;
	readonly channels?: 1 | 3 | 4 | undefined;
}

export interface SagittalContourPoint {
	readonly x: number;
	readonly y: number;
	/** Normalized Sobel edge strength in [0..1]. */
	readonly gradient: number;
}

export interface ExtractContourOptions {
	readonly maxPoints?: number | undefined;
	readonly maxWorkingDim?: number | undefined;
	readonly minGradient?: number | undefined;
	readonly relativeThreshold?: number | undefined;
}

export type CephDraftLandmarkSource = "manual" | "contour_draft";

export type CephContourDoubtCode =
	| "low_contour_contrast"
	| "clamped_to_frame"
	| CephLandmarkDoubt["code"];

export interface CephContourLandmarkAssessment {
	readonly key: LandmarkKey;
	readonly point: Point2D;
	readonly source: CephDraftLandmarkSource;
	/** Local Sobel gradient strength around this point in [0..1] (null if no pixel buffer). */
	readonly edgeStrength01: number | null;
	readonly wasClamped: boolean;
	readonly doubt: boolean;
	readonly doubtCodes: readonly CephContourDoubtCode[];
	readonly doubtReasonsRu: readonly string[];
}

export interface CephContourAutoAlignOptions {
	readonly image?: CephPixelImageInput | undefined;
	readonly frameWidth?: number | undefined;
	readonly frameHeight?: number | undefined;
	readonly existingLandmarks?: LandmarkMap | undefined;
	readonly lockedKeys?: ReadonlySet<LandmarkKey> | undefined;
	readonly overwriteExisting?: boolean | undefined;
	readonly sellaAnchor?: Point2D | undefined;
	readonly nasionAnchor?: Point2D | undefined;
	readonly facing?: "right" | "left" | undefined;
	/** Automatically verify lateral facing direction from the pixel buffer (default true unless explicit S->N anchors dictate it). */
	readonly autoDetectFacing?: boolean | undefined;
	readonly scaleMmPerPixel?: number | undefined;
	readonly lowContrastThreshold?: number | undefined;
	readonly maxContourPoints?: number | undefined;
	readonly maxWorkingDim?: number | undefined;
	readonly snapToContour?: boolean | undefined;
	/** Target pixel dimensions for returned coordinates (e.g. natural image size when buffer is downsampled). */
	readonly outputWidth?: number | undefined;
	readonly outputHeight?: number | undefined;
	/** Proportional template source in S->N basis (default: MIT Oraxis anatomical template + preset fallback for non-Oraxis keys). */
	readonly templateSource?: "oraxis" | "class_i_preset" | undefined;
	/** Optional projected 2D mandible mask points (in mm) to extract closed mandibular contour per MIT Oraxis `cephoutline.mandible`. */
	readonly mandibleMaskPointsMm?: readonly CephMandibleMaskPoint2D[] | undefined;
	/** Optional upper first molar cusp (`U6`) point in pixels to derive distal landmark `Md` (`U6 + 7 mm` along `UIT -> U6`). */
	readonly u6Anchor?: Point2D | undefined;
	/** Optional 3D CBCT volume descriptor to build the 21-slice sagittal soft-tissue silhouette slab. */
	readonly softTissueVolume3D?: SoftTissueProfile3DInput | undefined;
	/** Optional cancellation signal checked across soft-tissue slab and landmark extraction. */
	readonly signal?: AbortSignal | undefined;
}

export type CephContourAutoAlignErrorCode =
	| "invalid_frame"
	| "degenerate_cranial_base"
	| "empty_contour"
	| "no_cranial_base";

export type CephContourAutoAlignResult =
	| {
			readonly ok: true;
			readonly landmarks: LandmarkMap;
			readonly canonicalLandmarks: Readonly<Partial<Record<Canonical3DCephLandmarkKey, Point2D>>>;
			readonly assessments: Readonly<Partial<Record<LandmarkKey, CephContourLandmarkAssessment>>>;
			readonly contourPoints: readonly SagittalContourPoint[];
			readonly normalizedContour: readonly Vec2[];
			readonly cranialBaseSource: "manual" | "contour_estimate";
			readonly sella: Point2D;
			readonly nasion: Point2D;
			readonly placedCount: number;
			readonly draftPlacedCount: number;
			readonly preservedManualCount: number;
			readonly doubtfulKeys: readonly LandmarkKey[];
			readonly qaDoubts: readonly CephLandmarkDoubt[];
			readonly noticeRu: string;
			readonly softTissueProfile?: SoftTissueProfileCurveResult | undefined;
			readonly softTissueLandmarks?: SoftTissueProfileLandmarks | undefined;
			readonly secondarySoftTissueLandmarks?: SecondarySoftTissueLandmarks | undefined;
			readonly softTissueProfile3D?: SoftTissueProfile3DResult | undefined;
			readonly softTissueAppliedKeys?: readonly SoftTissueLandmarkMapKey[] | undefined;
			readonly mandibleOutline?: CephMandibleOutlineResult | undefined;
			readonly distalMolarMd?: OraxisMdLandmarkResult | undefined;
	  }
	| {
			readonly ok: false;
			readonly code: CephContourAutoAlignErrorCode;
			readonly messageRu: string;
	  };

/** Soft-tissue landmark keys present in canonical SSOT `LandmarkKey`. */
export type SoftTissueLandmarkMapKey = "Prn" | "Ls" | "Li" | "Pog_prime";

/** All 7 primary soft-tissue profile landmarks extracted per MIT Oraxis `cephoutline.soft_points`. */
export type SoftTissueProfileLandmarkKey =
	| "Prn"
	| "Sn"
	| "Ls"
	| "Li"
	| "Pog_prime"
	| "Ns"
	| "Sm";

export interface SoftTissueProfileSegment {
	readonly startY: number;
	readonly endY: number;
	readonly points: readonly Point2D[];
}

export interface SoftTissueProfileOptions {
	/** Optional explicit background air level (in the same unit scale as `grayscale`). */
	readonly airSoftLevel?: number | undefined;
	/** Optional explicit soft-tissue level (in the same unit scale as `grayscale`). */
	readonly softLevel?: number | undefined;
	/** Optional direct threshold override (bypasses `bg + 0.15 * (tissue - bg)`). */
	readonly threshold?: number | undefined;
	/** Median filter window width along Y (odd integer, default 7 per Oraxis spec). */
	readonly medianWindow?: number | undefined;
	/** Gaussian smoothing sigma along Y (default 3.0 per Oraxis spec). */
	readonly gaussianSigma?: number | undefined;
	/** Break threshold `|Δx| > gapThresholdPx` for continuous segments (default 4 per Oraxis spec). */
	readonly segmentGapPx?: number | undefined;
	/** Apply 1-iteration 4-connected morphological opening before extracting the edge (default true). */
	readonly binaryOpening?: boolean | undefined;
}

export interface SoftTissueProfileCurveResult {
	readonly width: number;
	readonly height: number;
	readonly facing: "right" | "left";
	/** Smoothed anterior skin X coordinate per row `y` (`NaN` where no silhouette exists). */
	readonly xByRow: Float64Array;
	/** Raw binary-opening edge X coordinate before median/Gaussian filtering (`NaN` where absent). */
	readonly rawXByRow: Float64Array;
	readonly segments: readonly SoftTissueProfileSegment[];
	readonly validCount: number;
	readonly minValidY: number | null;
	readonly maxValidY: number | null;
	readonly backgroundLevel: number;
	readonly tissueLevel: number;
	readonly threshold: number;
	readonly anteriorBorderClipRatio: number;
	readonly isAnteriorCropped: boolean;
	readonly isUsable: boolean;
	readonly doubtReasonRu: string | null;
}

export interface SoftTissueBoneAnchors {
	readonly S?: Point2D | undefined;
	readonly N?: Point2D | undefined;
	readonly ANS?: Point2D | undefined;
	readonly A?: Point2D | undefined;
	readonly U1t?: Point2D | undefined;
	readonly B?: Point2D | undefined;
	readonly Pog?: Point2D | undefined;
	readonly Me?: Point2D | undefined;
	readonly scaleMmPerPixel?: number | undefined;
}

export interface SoftTissueProfileLandmarks {
	readonly Prn: Point2D | null;
	readonly Sn: Point2D | null;
	readonly Ls: Point2D | null;
	readonly Li: Point2D | null;
	readonly Pog_prime: Point2D | null;
	readonly Ns: Point2D | null;
	readonly Sm: Point2D | null;
	readonly detectedCount: number;
	readonly isUsable: boolean;
	readonly doubt: boolean;
	readonly doubtReasonsRu: readonly string[];
}

interface WorkingGrayscaleGrid {
	readonly width: number;
	readonly height: number;
	readonly sourceWidth: number;
	readonly sourceHeight: number;
	readonly lum01: Float32Array;
	readonly gradMag: Float32Array;
	readonly maxGradMag: number;
}

const ALL_PROPOSED_LANDMARK_KEYS: readonly LandmarkKey[] = [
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

/**
 * Maps every canonical 3D/bilateral ceph key from `oraxisCleanRoomContracts.ts`
 * onto its lateral 2D template key (with `Co` derived strictly from cranial base ratios).
 */
const CANONICAL_TO_LATERAL_KEY: Readonly<Record<Canonical3DCephLandmarkKey, LandmarkKey | "Co">> = {
	S: "S",
	N: "N",
	ANS: "ANS",
	PNS: "PNS",
	A: "A",
	B: "B",
	Pog: "Pog",
	Gn: "Gn",
	Me: "Me",
	UIT: "U1t",
	UIA: "U1a",
	LIT: "L1t",
	LIA: "L1a",
	PoL: "Po",
	PoR: "Po",
	OrL: "Or",
	OrR: "Or",
	GoL: "Go",
	GoR: "Go",
	CoL: "Co",
	CoR: "Co",
};

/**
 * Reference proportional coordinates in the normalized `S -> N` basis,
 * computed once directly from SSOT `CLASS_I_NORMAL_LANDMARKS_PRESET` via `projectToSellaNasionBasis`.
 */
const NORMALIZED_CLASS_I_SN_PROPORTIONS: Readonly<Partial<Record<LandmarkKey | "Co", Vec2>>> = (() => {
	const map: Partial<Record<LandmarkKey | "Co", Vec2>> = {};
	const presetS = CLASS_I_NORMAL_LANDMARKS_PRESET.S;
	const presetN = CLASS_I_NORMAL_LANDMARKS_PRESET.N;
	if (!presetS || !presetN) return map;

	const sVec: Vec2 = [presetS.x, presetS.y];
	const nVec: Vec2 = [presetN.x, presetN.y];

	for (const key of ALL_PROPOSED_LANDMARK_KEYS) {
		const pt = CLASS_I_NORMAL_LANDMARKS_PRESET[key];
		if (!pt) continue;
		const projected = projectToSellaNasionBasis([pt.x, pt.y], sVec, nVec);
		if (projected) {
			map[key] = projected;
		}
	}

	// Condylion (Co) sits slightly superior-posterior to Articulare (Ar) on standard lateral TRG.
	const ar = CLASS_I_NORMAL_LANDMARKS_PRESET.Ar;
	if (ar) {
		const coProjected = projectToSellaNasionBasis([ar.x - 5, ar.y - 10], sVec, nVec);
		if (coProjected) {
			map.Co = coProjected;
		}
	}
	return map;
})();

/**
 * Converts an Oraxis template point in mm (`+X` anterior, `+Y` superior)
 * into Y-down screen orientation (`+Y` inferior) expected by `projectToSellaNasionBasis`.
 */
export function toYDownScreenMmPoint(pt: OraxisCephPointMm): Vec2 {
	return [pt[0], -pt[1]];
}

function midpointMm(a: OraxisCephPointMm, b: OraxisCephPointMm): OraxisCephPointMm {
	return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
}

/**
 * MIT Oraxis anatomical template proportions normalized into the Y-down `S -> N` basis.
 * Bilateral pairs (`PoL/PoR`, `OrL/OrR`, `GoL/GoR`, `CoL/CoR`) are averaged at their exact midpoints
 * before Y-inversion and projection.
 */
export const ORAXIS_CEPH_TEMPLATE_SN_PROPORTIONS: Readonly<Partial<Record<LandmarkKey | "Co", Vec2>>> = (() => {
	const lm = ORAXIS_CEPH_TEMPLATE_LANDMARKS_MM;
	const sVec = toYDownScreenMmPoint(lm.S);
	const nVec = toYDownScreenMmPoint(lm.N);

	const lateralMmEntries: ReadonlyArray<readonly [LandmarkKey | "Co", OraxisCephPointMm]> = [
		["S", lm.S],
		["N", lm.N],
		["ANS", lm.ANS],
		["PNS", lm.PNS],
		["A", lm.A],
		["B", lm.B],
		["Pog", lm.Pog],
		["Gn", lm.Gn],
		["Me", lm.Me],
		["U1t", lm.UIT],
		["U1a", lm.UIA],
		["L1t", lm.LIT],
		["L1a", lm.LIA],
		["Po", midpointMm(lm.PoL, lm.PoR)],
		["Or", midpointMm(lm.OrL, lm.OrR)],
		["Go", midpointMm(lm.GoL, lm.GoR)],
		["Co", midpointMm(lm.CoL, lm.CoR)],
	];

	const map: Partial<Record<LandmarkKey | "Co", Vec2>> = {};
	for (const [key, mmPt] of lateralMmEntries) {
		const projected = projectToSellaNasionBasis(toYDownScreenMmPoint(mmPt), sVec, nVec);
		if (projected) {
			map[key] = projected;
		}
	}
	return map;
})();

/**
 * Hybrid `S -> N` proportions: uses MIT Oraxis anatomical template for all 17 covered
 * landmarks (13 midline + 4 averaged bilateral pairs) and keeps SSOT Class I preset
 * ratios for the remaining soft-tissue/cranial keys (`Ba`, `Ar`, `Pt`, `Prn`, `Ls`, `Li`, `Pog_prime`, `Mo`).
 */
const HYBRID_ORAXIS_SN_PROPORTIONS: Readonly<Partial<Record<LandmarkKey | "Co", Vec2>>> = {
	...NORMALIZED_CLASS_I_SN_PROPORTIONS,
	...ORAXIS_CEPH_TEMPLATE_SN_PROPORTIONS,
};

/**
 * Normalized 2D sagittal skull contour from MIT Oraxis `ceph_template.npz` (1128 edge points)
 * transformed into the Y-down `S -> N` basis (`S = [0, 0]`, `N = [1, 0]`, `+t` inferior).
 */
export const ORAXIS_NORMALIZED_SKULL_CONTOUR_SN: readonly Vec2[] =
	normalizeSagittalContourToSellaNasion(
		ORAXIS_CEPH_TEMPLATE_EDGES_MM.map(toYDownScreenMmPoint),
		toYDownScreenMmPoint(ORAXIS_CEPH_TEMPLATE_LANDMARKS_MM.S),
		toYDownScreenMmPoint(ORAXIS_CEPH_TEMPLATE_LANDMARKS_MM.N),
	);

function clamp(value: number, min: number, max: number): number {
	if (value < min) return min;
	if (value > max) return max;
	return value;
}

function isFinitePoint(pt: Point2D | undefined): pt is Point2D {
	return Boolean(pt && Number.isFinite(pt.x) && Number.isFinite(pt.y));
}

function resolveChannels(image: CephPixelImageInput): 1 | 3 | 4 | null {
	if (image.channels === 1 || image.channels === 3 || image.channels === 4) {
		return image.channels;
	}
	const pixelCount = image.width * image.height;
	if (pixelCount <= 0) return null;
	if (image.data.length >= pixelCount * 4) return 4;
	if (image.data.length >= pixelCount * 3) return 3;
	if (image.data.length >= pixelCount) return 1;
	return null;
}

export function resolveCephFacing(
	side: "right" | "left" | "ap" | undefined,
): "right" | "left" {
	return side === "left" ? "left" : "right";
}

/**
 * Inverse of `projectToSellaNasionBasis`: maps a normalized `(s, t)` point in the
 * cranial-base frame (`S` at `(0, 0)`, `N` at `(1, 0)`, `+t` inferior) back to 2D image coordinates.
 * Preserves Y-down orientation (`vy >= 0`) for both `facing="right"` and `facing="left"` (`ux < 0`).
 * Returns `null` for degenerate `S == N` or non-finite inputs (never produces `NaN`/`Infinity`).
 */
export function unprojectFromSellaNasionBasis(
	basisPoint: Vec2,
	sella: Vec2,
	nasion: Vec2,
): Vec2 | null {
	if (
		!Number.isFinite(basisPoint[0]) ||
		!Number.isFinite(basisPoint[1]) ||
		!Number.isFinite(sella[0]) ||
		!Number.isFinite(sella[1]) ||
		!Number.isFinite(nasion[0]) ||
		!Number.isFinite(nasion[1])
	) {
		return null;
	}
	const snX = nasion[0] - sella[0];
	const snY = nasion[1] - sella[1];
	const snLen = Math.hypot(snX, snY);
	if (!Number.isFinite(snLen) || snLen < 1e-3) {
		return null;
	}
	const ux = snX / snLen;
	const uy = snY / snLen;
	const sign = ux < 0 ? -1 : 1;
	const vx = -uy * sign;
	const vy = ux * sign;
	const x = sella[0] + (basisPoint[0] * ux + basisPoint[1] * vx) * snLen;
	const y = sella[1] + (basisPoint[0] * uy + basisPoint[1] * vy) * snLen;
	if (!Number.isFinite(x) || !Number.isFinite(y)) {
		return null;
	}
	return [x, y];
}

function buildWorkingGrayscaleAndSobel(
	image: CephPixelImageInput,
	maxWorkingDim = DEFAULT_MAX_WORKING_DIM,
): WorkingGrayscaleGrid | null {
	const { width, height, data } = image;
	if (
		!Number.isInteger(width) ||
		!Number.isInteger(height) ||
		width < 3 ||
		height < 3
	) {
		return null;
	}
	const channels = resolveChannels(image);
	if (channels === null) return null;
	const expectedMinLen = width * height * channels;
	if (data.length < expectedMinLen) return null;

	const safeMaxDim = clamp(Math.floor(maxWorkingDim), 16, 480);
	const downScale = Math.min(1, safeMaxDim / Math.max(width, height));
	const gw = Math.max(3, Math.round(width * downScale));
	const gh = Math.max(3, Math.round(height * downScale));
	const count = gw * gh;
	const rawLum = new Float32Array(count);

	let minLum = Number.POSITIVE_INFINITY;
	let maxLum = Number.NEGATIVE_INFINITY;

	for (let gy = 0; gy < gh; gy++) {
		const sy = Math.min(height - 1, Math.floor((gy * height) / gh));
		for (let gx = 0; gx < gw; gx++) {
			const sx = Math.min(width - 1, Math.floor((gx * width) / gw));
			const baseIdx = (sy * width + sx) * channels;
			let lum = 0;
			if (channels === 1) {
				lum = data[baseIdx] ?? 0;
			} else {
				const r = data[baseIdx] ?? 0;
				const g = data[baseIdx + 1] ?? 0;
				const b = data[baseIdx + 2] ?? 0;
				lum = 0.299 * r + 0.587 * g + 0.114 * b;
			}
			if (!Number.isFinite(lum)) lum = 0;
			rawLum[gy * gw + gx] = lum;
			if (lum < minLum) minLum = lum;
			if (lum > maxLum) maxLum = lum;
		}
	}

	const range = maxLum - minLum;
	if (!Number.isFinite(range) || range < 1e-3) {
		return {
			width: gw,
			height: gh,
			sourceWidth: width,
			sourceHeight: height,
			lum01: new Float32Array(count),
			gradMag: new Float32Array(count),
			maxGradMag: 0,
		};
	}

	const lum01 = new Float32Array(count);
	for (let i = 0; i < count; i++) {
		const v = rawLum[i] ?? minLum;
		lum01[i] = (v - minLum) / range;
	}

	const gradMag = new Float32Array(count);
	let maxGradMag = 0;

	for (let y = 1; y < gh - 1; y++) {
		const rowPrev = (y - 1) * gw;
		const rowCurr = y * gw;
		const rowNext = (y + 1) * gw;
		for (let x = 1; x < gw - 1; x++) {
			const p00 = lum01[rowPrev + x - 1] ?? 0;
			const p01 = lum01[rowPrev + x] ?? 0;
			const p02 = lum01[rowPrev + x + 1] ?? 0;
			const p10 = lum01[rowCurr + x - 1] ?? 0;
			const p12 = lum01[rowCurr + x + 1] ?? 0;
			const p20 = lum01[rowNext + x - 1] ?? 0;
			const p21 = lum01[rowNext + x] ?? 0;
			const p22 = lum01[rowNext + x + 1] ?? 0;

			const gx = -p00 + p02 - 2 * p10 + 2 * p12 - p20 + p22;
			const gy = -p00 - 2 * p01 - p02 + p20 + 2 * p21 + p22;
			const mag = Math.hypot(gx, gy);
			gradMag[rowCurr + x] = mag;
			if (mag > maxGradMag) maxGradMag = mag;
		}
	}

	return {
		width: gw,
		height: gh,
		sourceWidth: width,
		sourceHeight: height,
		lum01,
		gradMag,
		maxGradMag,
	};
}

function extractContourPointsFromGrid(
	grid: WorkingGrayscaleGrid,
	options?: ExtractContourOptions,
): SagittalContourPoint[] {
	const maxPoints = clamp(
		Math.floor(options?.maxPoints ?? DEFAULT_MAX_CONTOUR_POINTS),
		1,
		DEFAULT_MAX_CONTOUR_POINTS,
	);
	const minGradient =
		options?.minGradient !== undefined && Number.isFinite(options.minGradient)
			? Math.max(0, options.minGradient)
			: DEFAULT_MIN_GRADIENT_THRESHOLD;
	const relativeThreshold =
		options?.relativeThreshold !== undefined && Number.isFinite(options.relativeThreshold)
			? clamp(options.relativeThreshold, 0.05, 0.99)
			: DEFAULT_RELATIVE_GRADIENT_THRESHOLD;

	if (!Number.isFinite(grid.maxGradMag) || grid.maxGradMag <= 1e-4) {
		return [];
	}

	const absThreshold = Math.max(minGradient, grid.maxGradMag * relativeThreshold);
	const candidates: Array<{ x: number; y: number; mag: number }> = [];

	// Spatial cell bucketing keeps contour coverage across the entire profile within 400 points.
	const cellSize = Math.max(2, Math.round(Math.max(grid.width, grid.height) / 28));
	const cellBest = new Map<number, { x: number; y: number; mag: number }>();

	for (let y = 1; y < grid.height - 1; y++) {
		const rowOffset = y * grid.width;
		const cy = Math.floor(y / cellSize);
		for (let x = 1; x < grid.width - 1; x++) {
			const mag = grid.gradMag[rowOffset + x] ?? 0;
			if (mag < absThreshold) continue;

			const cx = Math.floor(x / cellSize);
			const cellKey = cy * 10000 + cx;
			const prev = cellBest.get(cellKey);
			if (!prev || mag > prev.mag) {
				cellBest.set(cellKey, { x, y, mag });
			}
		}
	}

	for (const pt of cellBest.values()) {
		candidates.push(pt);
	}

	if (candidates.length === 0) return [];

	candidates.sort((a, b) => {
		if (b.mag !== a.mag) return b.mag - a.mag;
		if (a.y !== b.y) return a.y - b.y;
		return a.x - b.x;
	});

	const selected = candidates.slice(0, maxPoints);
	const scaleX = grid.sourceWidth / grid.width;
	const scaleY = grid.sourceHeight / grid.height;

	return selected.map((pt) => ({
		x: clamp(Math.round((pt.x + 0.5) * scaleX - 0.5), 0, grid.sourceWidth - 1),
		y: clamp(Math.round((pt.y + 0.5) * scaleY - 0.5), 0, grid.sourceHeight - 1),
		gradient: Number(clamp(pt.mag / grid.maxGradMag, 0, 1).toFixed(3)),
	}));
}

/**
 * Extracts up to `maxPoints` (hard cap 400) sagittal bone/profile edge points from raw pixels
 * using a normalized Sobel operator with spatial decimation. Returns `[]` on blank/flat frames.
 */
export function extractSagittalBoneContourPoints(
	image: CephPixelImageInput,
	options?: ExtractContourOptions,
): SagittalContourPoint[] {
	const grid = buildWorkingGrayscaleAndSobel(image, options?.maxWorkingDim);
	if (!grid) return [];
	return extractContourPointsFromGrid(grid, options);
}

function percentile(sorted: readonly number[], p: number): number {
	if (sorted.length === 0) return 0;
	const idx = clamp(Math.floor(sorted.length * p), 0, sorted.length - 1);
	return sorted[idx] ?? 0;
}

/**
 * Estimates initial `(S, N)` cranial-base points from the robust bounding box of the extracted
 * sagittal contour when the doctor has not placed `S` and `N` yet.
 */
export function estimateCranialBaseFromContour(
	contourPoints: readonly SagittalContourPoint[],
	frameWidth: number,
	frameHeight: number,
	facing: "right" | "left" = "right",
): { readonly sella: Point2D; readonly nasion: Point2D } | null {
	if (contourPoints.length < 8) return null;
	if (!Number.isFinite(frameWidth) || !Number.isFinite(frameHeight) || frameWidth < 20 || frameHeight < 20) {
		return null;
	}

	const xs = contourPoints.map((p) => p.x).sort((a, b) => a - b);
	const ys = contourPoints.map((p) => p.y).sort((a, b) => a - b);
	const minX = percentile(xs, 0.05);
	const maxX = percentile(xs, 0.95);
	const minY = percentile(ys, 0.05);
	const maxY = percentile(ys, 0.95);

	const spanX = maxX - minX;
	const spanY = maxY - minY;
	if (!Number.isFinite(spanX) || !Number.isFinite(spanY) || spanX < 16 || spanY < 16) {
		return null;
	}

	const sella: Point2D =
		facing === "left"
			? {
					x: clamp(Math.round(maxX - spanX * 0.36), 0, frameWidth - 1),
					y: clamp(Math.round(minY + spanY * 0.32), 0, frameHeight - 1),
			  }
			: {
					x: clamp(Math.round(minX + spanX * 0.36), 0, frameWidth - 1),
					y: clamp(Math.round(minY + spanY * 0.32), 0, frameHeight - 1),
			  };

	const nasion: Point2D =
		facing === "left"
			? {
					x: clamp(Math.round(minX + spanX * 0.16), 0, frameWidth - 1),
					y: clamp(Math.round(minY + spanY * 0.25), 0, frameHeight - 1),
			  }
			: {
					x: clamp(Math.round(maxX - spanX * 0.16), 0, frameWidth - 1),
					y: clamp(Math.round(minY + spanY * 0.25), 0, frameHeight - 1),
			  };

	if (distance(sella, nasion) < MIN_CRANIAL_BASE_LENGTH_PX) {
		return null;
	}
	return { sella, nasion };
}

function sampleLocalEdgePeak(
	grid: WorkingGrayscaleGrid,
	point: Point2D,
	searchRadiusSourcePx: number,
): { readonly strength01: number; readonly bestPoint: Point2D } {
	if (!Number.isFinite(grid.maxGradMag) || grid.maxGradMag <= 1e-4) {
		return { strength01: 0, bestPoint: point };
	}

	const gxCenter = clamp(
		Math.round(((point.x + 0.5) * grid.width) / grid.sourceWidth - 0.5),
		0,
		grid.width - 1,
	);
	const gyCenter = clamp(
		Math.round(((point.y + 0.5) * grid.height) / grid.sourceHeight - 0.5),
		0,
		grid.height - 1,
	);

	const radiusGrid = clamp(
		Math.round((searchRadiusSourcePx * grid.width) / grid.sourceWidth),
		1,
		8,
	);

	let bestMag = 0;
	let bestX = gxCenter;
	let bestY = gyCenter;

	const xMin = Math.max(0, gxCenter - radiusGrid);
	const xMax = Math.min(grid.width - 1, gxCenter + radiusGrid);
	const yMin = Math.max(0, gyCenter - radiusGrid);
	const yMax = Math.min(grid.height - 1, gyCenter + radiusGrid);

	for (let y = yMin; y <= yMax; y++) {
		const rowOffset = y * grid.width;
		for (let x = xMin; x <= xMax; x++) {
			const mag = grid.gradMag[rowOffset + x] ?? 0;
			if (mag > bestMag) {
				bestMag = mag;
				bestX = x;
				bestY = y;
			}
		}
	}

	const strength01 = Number(clamp(bestMag / (grid.maxGradMag * 0.65), 0, 1).toFixed(3));
	const bestSourceX = clamp(
		Math.round(((bestX + 0.5) * grid.sourceWidth) / grid.width - 0.5),
		0,
		grid.sourceWidth - 1,
	);
	const bestSourceY = clamp(
		Math.round(((bestY + 0.5) * grid.sourceHeight) / grid.height - 0.5),
		0,
		grid.sourceHeight - 1,
	);
	return {
		strength01,
		bestPoint: { x: bestSourceX, y: bestSourceY },
	};
}

function scalePoint(pt: Point2D, sx: number, sy: number, maxW: number, maxH: number): Point2D {
	return {
		x: clamp(Math.round(pt.x * sx), 0, maxW),
		y: clamp(Math.round(pt.y * sy), 0, maxH),
	};
}

// ============================================================================
// MIT Oraxis `core/cephoutline.pyd` — Soft-tissue skin profile & 7 landmarks
// SPDX-License-Identifier: MIT | Copyright (c) 2026 Vladislav Fisenko, Yuri Ponyk
// Source: Oraxis CT 0.4.9 (SHA-256 af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5)
// ============================================================================

const SOFT_PROFILE_THRESHOLD_FACTOR = 0.15;
const SOFT_PROFILE_DEFAULT_MEDIAN_WINDOW = 7;
const SOFT_PROFILE_DEFAULT_GAUSS_SIGMA = 3.0;
const SOFT_PROFILE_SN_GAUSS_SIGMA = 1.5;
const SOFT_PROFILE_SN_SLOPE_RATIO = 0.6;
const SOFT_PROFILE_MIN_VALID_ROWS_FOR_GAUSS = 5;
const SOFT_PROFILE_MIN_WINDOW_POINTS = 3;
const SOFT_PROFILE_DEFAULT_SEGMENT_GAP_PX = 4;
const SOFT_PROFILE_NAN_SENTINEL = -999;
const SOFT_PROFILE_SENTINEL_CUTOFF = -900;
const SOFT_PROFILE_BORDER_CLIP_LIMIT = 0.35;
const SOFT_PROFILE_TAIL_FLARE_JUMP_FACTOR = 0.06;
const SOFT_PROFILE_TAIL_FLARE_MIN_JUMP_PX = 8;
const SOFT_PROFILE_TAIL_FLARE_ZONE_RATIO = 0.12;
const SOFT_PROFILE_KEYS_IN_LANDMARK_MAP: readonly SoftTissueLandmarkMapKey[] = [
	"Prn",
	"Ls",
	"Li",
	"Pog_prime",
];

function computeMedianFromSorted(values: number[]): number {
	const n = values.length;
	if (n === 0) return 0;
	values.sort((a, b) => a - b);
	const mid = Math.floor(n / 2);
	if (n % 2 === 1) return values[mid] ?? 0;
	return ((values[mid - 1] ?? 0) + (values[mid] ?? 0)) * 0.5;
}

function computeHistogramQuantile(
	bins: Uint32Array,
	total: number,
	minVal: number,
	maxVal: number,
	q: number,
): number {
	if (total <= 0) return minVal;
	const target = clamp(Math.floor(total * q), 0, total - 1);
	let cumulative = 0;
	const binCount = bins.length;
	const span = maxVal - minVal;
	for (let i = 0; i < binCount; i++) {
		cumulative += bins[i] ?? 0;
		if (cumulative > target) {
			return minVal + ((i + 0.5) / binCount) * span;
		}
	}
	return maxVal;
}

function buildGaussianKernel1D(sigma: number): Float64Array {
	const safeSigma = Math.max(0.25, sigma);
	const radius = Math.max(1, Math.ceil(safeSigma * 4));
	const size = radius * 2 + 1;
	const kernel = new Float64Array(size);
	const invTwoSigmaSq = 1 / (2 * safeSigma * safeSigma);
	let sum = 0;
	for (let i = -radius; i <= radius; i++) {
		const w = Math.exp(-(i * i) * invTwoSigmaSq);
		kernel[i + radius] = w;
		sum += w;
	}
	const norm = sum > 0 ? 1 / sum : 1;
	for (let i = 0; i < size; i++) {
		kernel[i] = (kernel[i] ?? 0) * norm;
	}
	return kernel;
}

function applyCrossBinaryOpening1(
	sil: Uint8Array,
	width: number,
	height: number,
): Uint8Array {
	const size = width * height;
	const eroded = new Uint8Array(size);
	for (let y = 1; y < height - 1; y++) {
		const row = y * width;
		const rowUp = row - width;
		const rowDn = row + width;
		for (let x = 1; x < width - 1; x++) {
			const idx = row + x;
			if (
				(sil[idx] ?? 0) === 1 &&
				(sil[idx - 1] ?? 0) === 1 &&
				(sil[idx + 1] ?? 0) === 1 &&
				(sil[rowUp + x] ?? 0) === 1 &&
				(sil[rowDn + x] ?? 0) === 1
			) {
				eroded[idx] = 1;
			}
		}
	}

	const opened = new Uint8Array(size);
	for (let y = 0; y < height; y++) {
		const row = y * width;
		for (let x = 0; x < width; x++) {
			const idx = row + x;
			if (
				(eroded[idx] ?? 0) === 1 ||
				(x > 0 && (eroded[idx - 1] ?? 0) === 1) ||
				(x < width - 1 && (eroded[idx + 1] ?? 0) === 1) ||
				(y > 0 && (eroded[idx - width] ?? 0) === 1) ||
				(y < height - 1 && (eroded[idx + width] ?? 0) === 1)
			) {
				opened[idx] = 1;
			}
		}
	}
	return opened;
}

/**
 * Retains only the largest 4-connected foreground component in-place using
 * two-pass horizontal-run Union-Find (O(N), ~64 KB even at 1200x896).
 * Eliminates disconnected film-edge glare strips, X-ray text markers (L / ID),
 * metal positioning rods, and isolated dust spikes without hardcoded margins.
 */
function keepLargestConnectedComponentInPlace(
	sil: Uint8Array,
	width: number,
	height: number,
): Uint8Array {
	const count = width * height;
	if (count === 0) return sil;

	const runRow: number[] = [];
	const runX0: number[] = [];
	const runX1: number[] = [];
	const parent: number[] = [];
	const compSize: number[] = [];

	const findRoot = (idx: number): number => {
		let r = idx;
		while ((parent[r] ?? r) !== r) {
			r = parent[r] ?? r;
		}
		let cur = idx;
		while ((parent[cur] ?? cur) !== r) {
			const nxt = parent[cur] ?? cur;
			parent[cur] = r;
			cur = nxt;
		}
		return r;
	};

	const unionRuns = (a: number, b: number): void => {
		const ra = findRoot(a);
		const rb = findRoot(b);
		if (ra === rb) return;
		const sa = compSize[ra] ?? 0;
		const sb = compSize[rb] ?? 0;
		if (sa >= sb) {
			parent[rb] = ra;
			compSize[ra] = sa + sb;
		} else {
			parent[ra] = rb;
			compSize[rb] = sa + sb;
		}
	};

	let prevStart = 0;
	let prevEnd = 0;

	for (let y = 0; y < height; y++) {
		const rowOffset = y * width;
		const curStart = runRow.length;
		let x = 0;
		while (x < width) {
			while (x < width && (sil[rowOffset + x] ?? 0) === 0) x += 1;
			if (x >= width) break;
			const x0 = x;
			while (x < width && (sil[rowOffset + x] ?? 0) === 1) x += 1;
			const x1 = x - 1;
			const id = runRow.length;
			runRow.push(y);
			runX0.push(x0);
			runX1.push(x1);
			parent.push(id);
			compSize.push(x1 - x0 + 1);
		}
		const curEnd = runRow.length;

		// Two-pointer 4-connected interval overlap sweep against previous row.
		let pIdx = prevStart;
		for (let cIdx = curStart; cIdx < curEnd; cIdx++) {
			const cx0 = runX0[cIdx] ?? 0;
			const cx1 = runX1[cIdx] ?? 0;
			while (pIdx < prevEnd && (runX1[pIdx] ?? 0) < cx0) {
				pIdx += 1;
			}
			let scan = pIdx;
			while (scan < prevEnd) {
				const px0 = runX0[scan] ?? 0;
				const px1 = runX1[scan] ?? 0;
				if (px0 > cx1) break;
				unionRuns(scan, cIdx);
				if (px1 < cx1) {
					scan += 1;
					pIdx = scan;
				} else {
					if (px1 === cx1) {
						pIdx = scan + 1;
					}
					break;
				}
			}
		}

		prevStart = curStart;
		prevEnd = curEnd;
	}

	const totalRuns = runRow.length;
	if (totalRuns === 0) return sil;

	let bestRoot = -1;
	let bestArea = -1;
	for (let i = 0; i < totalRuns; i++) {
		if ((parent[i] ?? i) !== i) continue;
		const area = compSize[i] ?? 0;
		if (area > bestArea) {
			bestArea = area;
			bestRoot = i;
		}
	}

	// Fast path: single component already covers the entire mask.
	if (totalRuns === 1) return sil;
	let rootsCount = 0;
	for (let i = 0; i < totalRuns; i++) {
		if ((parent[i] ?? i) === i) rootsCount += 1;
		if (rootsCount > 1) break;
	}
	if (rootsCount <= 1) return sil;

	sil.fill(0);
	for (let i = 0; i < totalRuns; i++) {
		if (findRoot(i) !== bestRoot) continue;
		const rowOffset = (runRow[i] ?? 0) * width;
		const x0 = runX0[i] ?? 0;
		const x1 = runX1[i] ?? 0;
		sil.fill(1, rowOffset + x0, rowOffset + x1 + 1);
	}
	return sil;
}

/**
 * Infers actual lateral facing direction (`"right"` | `"left"`) from a compact working grid
 * using the largest connected head silhouette so film-edge glare and text markers cannot skew it.
 * Falls back to `fallbackFacing` when the silhouette is symmetric or ambiguous (e.g. flat-back fixtures).
 */
export function detectCephFacingFromWorkingLum01(
	lum01: ArrayLike<number>,
	width: number,
	height: number,
	fallbackFacing: "right" | "left" = "right",
): "right" | "left" {
	const count = width * height;
	if (width < 6 || height < 6 || lum01.length < count) return fallbackFacing;

	const mask = new Uint8Array(count);
	let fgCount = 0;
	for (let i = 0; i < count; i++) {
		if ((lum01[i] ?? 0) > 0.12) {
			mask[i] = 1;
			fgCount += 1;
		}
	}
	if (fgCount < Math.max(24, count * 0.05)) return fallbackFacing;

	keepLargestConnectedComponentInPlace(mask, width, height);

	let leftTouch = 0;
	let rightTouch = 0;
	let leftRows = 0;
	let rightRows = 0;
	let upMass = 0;
	let upX = 0;
	let loMass = 0;
	let loX = 0;
	const invW = width > 1 ? 1 / (width - 1) : 1;
	const splitY = height * 0.45;

	for (let y = 0; y < height; y++) {
		const row = y * width;
		let hl = -1;
		let hr = -1;
		for (let x = 0; x < width; x++) {
			if ((mask[row + x] ?? 0) === 1) {
				hl = x;
				break;
			}
		}
		if (hl < 0) continue;
		for (let x = width - 1; x >= 0; x--) {
			if ((mask[row + x] ?? 0) === 1) {
				hr = x;
				break;
			}
		}
		leftRows += 1;
		rightRows += 1;
		if (hl <= 2) leftTouch += 1;
		if (width - 1 - hr <= 2) rightTouch += 1;

		const isUpper = y < splitY;
		for (let x = hl; x <= hr; x++) {
			const idx = row + x;
			if ((mask[idx] ?? 0) === 0) continue;
			const v = lum01[idx] ?? 0;
			const nx = x * invW - 0.5;
			if (isUpper) {
				upMass += v;
				upX += v * nx;
			} else {
				loMass += v;
				loX += v * nx;
			}
		}
	}

	if (leftRows >= 6 && rightRows >= 6) {
		const lTouchRatio = leftTouch / leftRows;
		const rTouchRatio = rightTouch / rightRows;
		// Tight/cropped FOV (e.g. CBCT-derived TRG): posterior cranium/neck hits frame border, anterior face looks into open air.
		if (lTouchRatio - rTouchRatio >= 0.4) return "right";
		if (rTouchRatio - lTouchRatio >= 0.4) return "left";
	}

	if (upMass > 1e-3 && loMass > 1e-3) {
		// Full-head lateral radiograph: jaws/face (lower half) shift anteriorly relative to posterior occiput/cranium (upper half).
		const loMinusUp = loX / loMass - upX / upMass;
		if (loMinusUp >= 0.035) return "right";
		if (loMinusUp <= -0.035) return "left";
	}

	return fallbackFacing;
}

function medianFilter1DWithSentinel(src: Float64Array, windowSize: number): Float64Array {
	const n = src.length;
	const out = new Float64Array(n);
	if (n === 0) return out;
	const oddSize = Math.max(3, Math.floor(windowSize) | 1);
	const half = Math.floor(oddSize / 2);
	const buf = new Array<number>(oddSize);

	for (let i = 0; i < n; i++) {
		for (let k = -half; k <= half; k++) {
			const idx = clamp(i + k, 0, n - 1);
			const v = src[idx] ?? Number.NaN;
			buf[k + half] = Number.isFinite(v) ? v : SOFT_PROFILE_NAN_SENTINEL;
		}
		buf.sort((a, b) => a - b);
		const med = buf[half] ?? SOFT_PROFILE_NAN_SENTINEL;
		out[i] = med < SOFT_PROFILE_SENTINEL_CUTOFF ? Number.NaN : med;
	}
	return out;
}

function normalizedGaussianFilter1D(src: Float64Array, sigma: number): Float64Array {
	const n = src.length;
	const out = new Float64Array(n);
	out.fill(Number.NaN);

	let validCount = 0;
	for (let i = 0; i < n; i++) {
		if (Number.isFinite(src[i] ?? Number.NaN)) validCount += 1;
	}
	if (validCount <= SOFT_PROFILE_MIN_VALID_ROWS_FOR_GAUSS) {
		out.set(src);
		return out;
	}

	const kernel = buildGaussianKernel1D(sigma);
	const radius = (kernel.length - 1) >> 1;

	for (let i = 0; i < n; i++) {
		const center = src[i] ?? Number.NaN;
		if (!Number.isFinite(center)) continue;
		let num = 0;
		let den = 0;
		for (let k = -radius; k <= radius; k++) {
			const idx = clamp(i + k, 0, n - 1);
			const val = src[idx] ?? Number.NaN;
			if (!Number.isFinite(val)) continue;
			const w = kernel[k + radius] ?? 0;
			num += w * val;
			den += w;
		}
		out[i] = num / Math.max(den, 1e-6);
	}
	return out;
}

/**
 * Strips thin bottom-margin anterior flare ledges (e.g., CBCT scanner table/chinrest
 * or circular FOV rim artifacts protruding far anteriorly over the last <=12% of rows
 * with a sharp step jump) before median/Gaussian smoothing so they cannot drag the
 * smoothed profile spline out into empty black background.
 */
function stripAnteriorTailFlareInPlace(
	rawXByRow: Float64Array,
	width: number,
	height: number,
	facing: "right" | "left",
): void {
	const zoneRows = clamp(Math.floor(height * SOFT_PROFILE_TAIL_FLARE_ZONE_RATIO), 4, 24);
	const scanStart = Math.max(2, height - zoneRows);
	const minJumpPx = Math.max(SOFT_PROFILE_TAIL_FLARE_MIN_JUMP_PX, width * SOFT_PROFILE_TAIL_FLARE_JUMP_FACTOR);

	let flareStart = -1;
	for (let y = scanStart; y < height; y++) {
		const prevX = rawXByRow[y - 1] ?? Number.NaN;
		const curX = rawXByRow[y] ?? Number.NaN;
		if (!Number.isFinite(prevX) || !Number.isFinite(curX)) continue;
		const prevAnt = anteriorCoord(prevX, width, facing);
		const curAnt = anteriorCoord(curX, width, facing);
		const stepAnterior = curAnt - prevAnt;
		if (stepAnterior < minJumpPx) continue;

		// Confirm a short stable baseline directly above (prevents stripping legitimate steep chin curves).
		const baseStart = Math.max(0, y - 5);
		let stablePrevCount = 0;
		for (let by = baseStart; by < y - 1; by++) {
			const bx = rawXByRow[by] ?? Number.NaN;
			if (!Number.isFinite(bx)) continue;
			const bAnt = anteriorCoord(bx, width, facing);
			if (Math.abs(bAnt - prevAnt) <= minJumpPx * 0.5) {
				stablePrevCount += 1;
			}
		}
		if (stablePrevCount < 2) continue;

		// Confirm every remaining valid row stays far anterior of the pre-jump baseline.
		const stayThreshold = prevAnt + minJumpPx * 0.5;
		let allAnterior = true;
		let tailCount = 0;
		for (let ty = y; ty < height; ty++) {
			const tx = rawXByRow[ty] ?? Number.NaN;
			if (!Number.isFinite(tx)) continue;
			tailCount += 1;
			if (anteriorCoord(tx, width, facing) < stayThreshold) {
				allAnterior = false;
				break;
			}
		}
		if (allAnterior && tailCount >= 1) {
			flareStart = y;
			break;
		}
	}

	if (flareStart >= 0) {
		for (let y = flareStart; y < height; y++) {
			rawXByRow[y] = Number.NaN;
		}
	}
}

function createEmptySoftTissueCurve(
	width: number,
	height: number,
	facing: "right" | "left",
	reasonRu: string,
	bg = 0,
	tissue = 0,
	threshold = 0,
): SoftTissueProfileCurveResult {
	const safeW = Number.isInteger(width) && width > 0 ? width : 0;
	const safeH = Number.isInteger(height) && height > 0 ? height : 0;
	const xByRow = new Float64Array(safeH);
	const rawXByRow = new Float64Array(safeH);
	xByRow.fill(Number.NaN);
	rawXByRow.fill(Number.NaN);
	return {
		width: safeW,
		height: safeH,
		facing,
		xByRow,
		rawXByRow,
		segments: [],
		validCount: 0,
		minValidY: null,
		maxValidY: null,
		backgroundLevel: bg,
		tissueLevel: tissue,
		threshold,
		anteriorBorderClipRatio: 1,
		isAnteriorCropped: false,
		isUsable: false,
		doubtReasonRu: reasonRu,
	};
}

/**
 * Extracts the smoothed 1D anterior skin-profile curve from a 2D grayscale lateral radiograph.
 * Mirrors MIT Oraxis `core/cephoutline.pyd` (`_silhouette` + `profile`):
 *   - adaptive air/skin threshold `bg + 0.15 * (tissue - bg)`
 *   - 1-iteration morphological opening against isolated air spikes
 *   - per-row anterior hit (`facing="right"` scans right-to-left; `facing="left"` scans left-to-right)
 *   - median filter (width 7) with `-999`/`< -900` NaN sentinel protection
 *   - validity-masked normalized Gaussian smoothing (`sigma = 3.0`, `num / max(den, 1e-6)`)
 */
export function extractSoftTissueProfileCurve(
	grayscale: ArrayLike<number>,
	width: number,
	height: number,
	facing: "right" | "left" = "right",
	options?: SoftTissueProfileOptions,
): SoftTissueProfileCurveResult {
	if (
		!Number.isInteger(width) ||
		!Number.isInteger(height) ||
		width < 3 ||
		height < 3 ||
		grayscale.length < width * height
	) {
		return createEmptySoftTissueCurve(
			width,
			height,
			facing,
			"Недостаточный размер изображения для выделения профиля мягких тканей.",
		);
	}

	const count = width * height;
	let minVal = Number.POSITIVE_INFINITY;
	let maxVal = Number.NEGATIVE_INFINITY;
	let finiteCount = 0;

	for (let i = 0; i < count; i++) {
		const v = grayscale[i] ?? Number.NaN;
		if (!Number.isFinite(v)) continue;
		finiteCount += 1;
		if (v < minVal) minVal = v;
		if (v > maxVal) maxVal = v;
	}

	const range = maxVal - minVal;
	if (finiteCount < 9 || !Number.isFinite(range) || range < 1e-3) {
		return createEmptySoftTissueCurve(
			width,
			height,
			facing,
			"На снимке не найден чёткий профиль мягких тканей — проверьте точки вручную.",
			Number.isFinite(minVal) ? minVal : 0,
			Number.isFinite(maxVal) ? maxVal : 0,
			Number.isFinite(minVal) ? minVal : 0,
		);
	}

	// Build 256-bin histogram for O(N) robust quantiles (safe for 4 GB RAM).
	const binCount = 256;
	const bins = new Uint32Array(binCount);
	const invRange = (binCount - 1) / range;
	for (let i = 0; i < count; i++) {
		const v = grayscale[i] ?? Number.NaN;
		if (!Number.isFinite(v)) continue;
		const b = clamp(Math.floor((v - minVal) * invRange), 0, binCount - 1);
		bins[b] = (bins[b] ?? 0) + 1;
	}

	// Sample the anterior outer strip (skipping 2px frame border when wide enough) for air background & noise MAD.
	const borderSkip = width > 12 ? 2 : 0;
	const stripW = clamp(Math.floor(width * 0.08), 2, Math.max(2, Math.floor((width - borderSkip * 2) * 0.2)));
	const stripXStart = facing === "right" ? Math.max(0, width - borderSkip - stripW) : borderSkip;
	const stripXEnd = facing === "right" ? Math.max(stripXStart + 1, width - borderSkip) : Math.min(width, borderSkip + stripW);
	const stripStepY = Math.max(1, Math.floor(height / 120));
	const stripSamples: number[] = [];
	for (let y = 0; y < height; y += stripStepY) {
		const row = y * width;
		for (let x = stripXStart; x < stripXEnd; x++) {
			const v = grayscale[row + x] ?? Number.NaN;
			if (Number.isFinite(v)) stripSamples.push(v);
		}
	}

	const globalBg = computeHistogramQuantile(bins, finiteCount, minVal, maxVal, 0.1);
	const sortedStrip = [...stripSamples].sort((a, b) => a - b);
	const stripBg = sortedStrip.length >= 6 ? percentile(sortedStrip, 0.25) : globalBg;
	const bg =
		options?.airSoftLevel !== undefined && Number.isFinite(options.airSoftLevel)
			? options.airSoftLevel
			: Math.min(globalBg, stripBg);

	let airNoiseMad = 0;
	if (sortedStrip.length >= 6) {
		const stripMed = computeMedianFromSorted(sortedStrip);
		const absDevs: number[] = [];
		for (const v of sortedStrip) {
			if (v <= stripMed + range * 0.2) {
				absDevs.push(Math.abs(v - stripMed));
			}
		}
		if (absDevs.length >= 4) {
			airNoiseMad = computeMedianFromSorted(absDevs) * 1.4826;
		}
	}

	let tissue =
		options?.softLevel !== undefined && Number.isFinite(options.softLevel)
			? options.softLevel
			: 0;
	if (!(options?.softLevel !== undefined && Number.isFinite(options.softLevel))) {
		const fgFloor = bg + Math.max(range * 0.06, airNoiseMad * 2.5);
		const fgBinStart = clamp(Math.ceil((fgFloor - minVal) * invRange), 0, binCount - 1);
		let fgTotal = 0;
		for (let b = fgBinStart; b < binCount; b++) {
			fgTotal += bins[b] ?? 0;
		}
		if (fgTotal > 0) {
			// Lower-quartile foreground captures soft skin intensity even when bright cortical bone dominates peak brightness.
			const target = Math.floor(fgTotal * 0.25);
			let cum = 0;
			let found = maxVal;
			for (let b = fgBinStart; b < binCount; b++) {
				cum += bins[b] ?? 0;
				if (cum > target) {
					found = minVal + ((b + 0.5) / binCount) * range;
					break;
				}
			}
			tissue = Math.max(found, bg);
		} else {
			tissue = bg;
		}
	}

	const rawThreshold = bg + SOFT_PROFILE_THRESHOLD_FACTOR * (tissue - bg);
	const threshold =
		options?.threshold !== undefined && Number.isFinite(options.threshold)
			? options.threshold
			: Math.max(rawThreshold, bg + airNoiseMad * 3.0);

	const tissueContrast = tissue - bg;
	if (
		options?.threshold === undefined &&
		(!Number.isFinite(tissueContrast) || tissueContrast < Math.max(range * 0.08, airNoiseMad * 2.5))
	) {
		return createEmptySoftTissueCurve(
			width,
			height,
			facing,
			"На снимке не найден чёткий профиль мягких тканей — проверьте точки вручную.",
			bg,
			tissue,
			threshold,
		);
	}

	const rawSil = new Uint8Array(count);
	for (let i = 0; i < count; i++) {
		const v = grayscale[i] ?? Number.NaN;
		if (Number.isFinite(v) && v > threshold) {
			rawSil[i] = 1;
		}
	}

	const opened = options?.binaryOpening === false ? rawSil : applyCrossBinaryOpening1(rawSil, width, height);
	const sil = keepLargestConnectedComponentInPlace(opened, width, height);

	const rawXByRow = new Float64Array(height);
	rawXByRow.fill(Number.NaN);
	let rawValid = 0;

	for (let y = 0; y < height; y++) {
		const row = y * width;
		let hitX = -1;
		if (facing === "right") {
			for (let x = width - 1; x >= 0; x--) {
				if ((sil[row + x] ?? 0) === 1) {
					hitX = x;
					break;
				}
			}
		} else {
			for (let x = 0; x < width; x++) {
				if ((sil[row + x] ?? 0) === 1) {
					hitX = x;
					break;
				}
			}
		}
		if (hitX >= 0) {
			rawXByRow[y] = hitX;
			rawValid += 1;
		}
	}

	if (rawValid <= SOFT_PROFILE_MIN_VALID_ROWS_FOR_GAUSS) {
		return createEmptySoftTissueCurve(
			width,
			height,
			facing,
			"На снимке не найден чёткий профиль мягких тканей — проверьте точки вручную.",
			bg,
			tissue,
			threshold,
		);
	}

	stripAnteriorTailFlareInPlace(rawXByRow, width, height, facing);

	const medianWindow = options?.medianWindow ?? SOFT_PROFILE_DEFAULT_MEDIAN_WINDOW;
	const gaussianSigma = options?.gaussianSigma ?? SOFT_PROFILE_DEFAULT_GAUSS_SIGMA;
	const medianed = medianFilter1DWithSentinel(rawXByRow, medianWindow);
	const xByRow = normalizedGaussianFilter1D(medianed, gaussianSigma);

	const segmentGapPx =
		options?.segmentGapPx !== undefined && Number.isFinite(options.segmentGapPx) && options.segmentGapPx > 0
			? options.segmentGapPx
			: SOFT_PROFILE_DEFAULT_SEGMENT_GAP_PX;

	const segments: SoftTissueProfileSegment[] = [];
	let currentPts: Point2D[] = [];
	let currentStartY = 0;
	let prevY = -1;
	let prevX = Number.NaN;
	let validCount = 0;
	let borderHitCount = 0;
	let minValidY: number | null = null;
	let maxValidY: number | null = null;

	const flushSegment = () => {
		if (currentPts.length > 0) {
			segments.push({
				startY: currentStartY,
				endY: prevY,
				points: currentPts,
			});
			currentPts = [];
		}
	};

	for (let y = 0; y < height; y++) {
		const xv = xByRow[y] ?? Number.NaN;
		if (!Number.isFinite(xv)) {
			flushSegment();
			prevY = -1;
			prevX = Number.NaN;
			continue;
		}
		validCount += 1;
		if (minValidY === null) minValidY = y;
		maxValidY = y;
		const distFromAnteriorEdge = facing === "right" ? width - 1 - xv : xv;
		if (distFromAnteriorEdge <= 1.0) {
			borderHitCount += 1;
		}
		if (prevY >= 0 && (y - prevY > 1 || Math.abs(xv - prevX) > segmentGapPx)) {
			flushSegment();
		}
		if (currentPts.length === 0) currentStartY = y;
		currentPts.push({ x: xv, y });
		prevY = y;
		prevX = xv;
	}
	flushSegment();

	const anteriorBorderClipRatio = validCount > 0 ? borderHitCount / validCount : 1;
	const isAnteriorCropped = anteriorBorderClipRatio > SOFT_PROFILE_BORDER_CLIP_LIMIT;
	const isUsable = validCount >= 12 && !isAnteriorCropped;
	const doubtReasonRu = !isUsable
		? isAnteriorCropped
			? "Край профиля уходит за границу снимка — уточните положение носа, губ и подбородка вручную."
			: "На снимке не найден чёткий профиль мягких тканей — проверьте точки вручную."
		: null;

	return {
		width,
		height,
		facing,
		xByRow,
		rawXByRow,
		segments,
		validCount,
		minValidY,
		maxValidY,
		backgroundLevel: bg,
		tissueLevel: tissue,
		threshold,
		anteriorBorderClipRatio,
		isAnteriorCropped,
		isUsable,
		doubtReasonRu,
	};
}

function anteriorCoord(x: number, width: number, facing: "right" | "left"): number {
	return facing === "right" ? x : width - 1 - x;
}

function findProfileExtreme(
	curve: SoftTissueProfileCurveResult,
	yLo: number,
	yHi: number,
	mode: "max_anterior" | "min_anterior",
	facing: "right" | "left",
): Point2D | null {
	const rLo = clamp(Math.round(Math.min(yLo, yHi)), 0, curve.height - 1);
	const rHi = clamp(Math.round(Math.max(yLo, yHi)), 0, curve.height - 1);
	if (rHi - rLo + 1 < SOFT_PROFILE_MIN_WINDOW_POINTS) return null;

	let valid = 0;
	let bestPt: Point2D | null = null;
	let bestAnt = mode === "max_anterior" ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY;

	// Build a conservative border-flare mask for top/bottom rows connected straight to anterior frame edge
	// (or monotonically flaring toward the anterior border within 4% of width — catches CBCT circular rim haze).
	const edgeNearThreshold = Math.max(1.5, curve.width * 0.04);
	const isFlareRow = (rowY: number): boolean => {
		const xv = curve.xByRow[rowY] ?? Number.NaN;
		if (!Number.isFinite(xv)) return false;
		const distFromAnterior = facing === "right" ? curve.width - 1 - xv : xv;
		return distFromAnterior <= 1.0;
	};
	const isEdgeRampSeed = (rowY: number): boolean => {
		const xv = curve.xByRow[rowY] ?? Number.NaN;
		if (!Number.isFinite(xv)) return false;
		const distFromAnterior = facing === "right" ? curve.width - 1 - xv : xv;
		return distFromAnterior <= edgeNearThreshold;
	};
	let topFlareEnd = -1;
	const maxTopFlareScan = Math.min(curve.height - 1, Math.floor(curve.height * 0.25));
	for (let y = 0; y <= maxTopFlareScan; y++) {
		if (!isFlareRow(y) && !(y <= 2 && isEdgeRampSeed(y))) continue;
		// Walk down until the curve detaches away from the border ramp.
		let end = y;
		while (end + 1 < curve.height) {
			const curX = curve.xByRow[end] ?? Number.NaN;
			const nxtX = curve.xByRow[end + 1] ?? Number.NaN;
			if (!Number.isFinite(curX) || !Number.isFinite(nxtX)) break;
			const curAnt = anteriorCoord(curX, curve.width, facing);
			const nxtAnt = anteriorCoord(nxtX, curve.width, facing);
			if (isFlareRow(end + 1) || nxtAnt < curAnt - 0.15) {
				end += 1;
				continue;
			}
			break;
		}
		topFlareEnd = Math.max(topFlareEnd, end);
		break;
	}
	let botFlareStart = curve.height;
	const minBotFlareScan = Math.max(0, Math.floor(curve.height * 0.75));
	for (let y = curve.height - 1; y >= minBotFlareScan; y--) {
		if (!isFlareRow(y) && !(y >= curve.height - 3 && isEdgeRampSeed(y))) continue;
		let start = y;
		while (start - 1 >= 0) {
			const curX = curve.xByRow[start] ?? Number.NaN;
			const prvX = curve.xByRow[start - 1] ?? Number.NaN;
			if (!Number.isFinite(curX) || !Number.isFinite(prvX)) break;
			const curAnt = anteriorCoord(curX, curve.width, facing);
			const prvAnt = anteriorCoord(prvX, curve.width, facing);
			if (isFlareRow(start - 1) || prvAnt < curAnt - 0.15) {
				start -= 1;
				continue;
			}
			break;
		}
		botFlareStart = Math.min(botFlareStart, start);
		break;
	}

	for (let y = rLo; y <= rHi; y++) {
		const xv = curve.xByRow[y] ?? Number.NaN;
		if (!Number.isFinite(xv)) continue;
		if (mode === "max_anterior" && (y <= topFlareEnd || y >= botFlareStart || isFlareRow(y))) {
			continue;
		}
		valid += 1;
		const ant = anteriorCoord(xv, curve.width, facing);
		const isBetter = mode === "max_anterior" ? ant > bestAnt : ant < bestAnt;
		if (isBetter) {
			bestAnt = ant;
			bestPt = { x: xv, y };
		}
	}
	if (valid >= SOFT_PROFILE_MIN_WINDOW_POINTS && bestPt) return bestPt;
	// Fallback only when every row inside the window sits in a flare ramp (never fabricate off-edge).
	return null;
}

function findDeepestConcavity(
	curve: SoftTissueProfileCurveResult,
	p: Point2D,
	q: Point2D,
	facing: "right" | "left",
): Point2D | null {
	const dx = q.x - p.x;
	const dy = q.y - p.y;
	const chordLen = Math.hypot(dx, dy);
	if (!Number.isFinite(chordLen) || chordLen < 1e-9) return null;

	// Unit normal pointing posteriorly (opposite facing direction).
	const antSign = facing === "right" ? 1 : -1;
	let nx = -dy / chordLen;
	let ny = dx / chordLen;
	if (nx * antSign > 0) {
		nx = -nx;
		ny = -ny;
	}

	const rLo = clamp(Math.ceil(Math.min(p.y, q.y)), 0, curve.height - 1);
	const rHi = clamp(Math.floor(Math.max(p.y, q.y)), 0, curve.height - 1);
	if (rHi - rLo + 1 < SOFT_PROFILE_MIN_WINDOW_POINTS) return null;

	let valid = 0;
	let bestPt: Point2D | null = null;
	let bestDepth = Number.NEGATIVE_INFINITY;

	for (let y = rLo; y <= rHi; y++) {
		const xv = curve.xByRow[y] ?? Number.NaN;
		if (!Number.isFinite(xv)) continue;
		valid += 1;
		const depth = (xv - p.x) * nx + (y - p.y) * ny;
		if (depth > bestDepth) {
			bestDepth = depth;
			bestPt = { x: xv, y };
		}
	}
	return valid >= SOFT_PROFILE_MIN_WINDOW_POINTS ? bestPt : null;
}

function detectSubnasaleByInflection(
	curve: SoftTissueProfileCurveResult,
	yLo: number,
	yHi: number,
	facing: "right" | "left",
): Point2D | null {
	const rLo = clamp(Math.round(Math.min(yLo, yHi)), 0, curve.height - 1);
	const rHi = clamp(Math.round(Math.max(yLo, yHi)), 0, curve.height - 1);
	const len = rHi - rLo + 1;
	if (len < SOFT_PROFILE_MIN_WINDOW_POINTS) return null;

	const slice = new Float64Array(len);
	let validCount = 0;
	for (let i = 0; i < len; i++) {
		const xv = curve.xByRow[rLo + i] ?? Number.NaN;
		slice[i] = xv;
		if (Number.isFinite(xv)) validCount += 1;
	}
	if (validCount < SOFT_PROFILE_MIN_WINDOW_POINTS) return null;

	const smooth =
		validCount > SOFT_PROFILE_MIN_VALID_ROWS_FOR_GAUSS
			? normalizedGaussianFilter1D(slice, SOFT_PROFILE_SN_GAUSS_SIGMA)
			: slice;

	const g1 = new Float64Array(len);
	g1.fill(Number.NaN);
	let maxAbsG1 = 0;

	for (let i = 0; i < len; i++) {
		const cur = smooth[i] ?? Number.NaN;
		if (!Number.isFinite(cur)) continue;
		const prev = i > 0 ? (smooth[i - 1] ?? Number.NaN) : Number.NaN;
		const next = i < len - 1 ? (smooth[i + 1] ?? Number.NaN) : Number.NaN;
		let deriv = Number.NaN;
		if (Number.isFinite(prev) && Number.isFinite(next)) {
			deriv = (next - prev) * 0.5;
		} else if (Number.isFinite(next)) {
			deriv = next - cur;
		} else if (Number.isFinite(prev)) {
			deriv = cur - prev;
		}
		if (Number.isFinite(deriv)) {
			g1[i] = deriv;
			const absD = Math.abs(deriv);
			if (absD > maxAbsG1) maxAbsG1 = absD;
		}
	}

	// Exact Oraxis `cephoutline.soft_points` gentle-slope threshold: |g1| <= 0.6 * max(|g1|).
	const slopeLimit = maxAbsG1 * SOFT_PROFILE_SN_SLOPE_RATIO;
	let bestPt: Point2D | null = null;
	let bestAnt = Number.POSITIVE_INFINITY;

	for (let i = 0; i < len; i++) {
		const xv = smooth[i] ?? Number.NaN;
		const d = g1[i] ?? Number.NaN;
		if (!Number.isFinite(xv) || !Number.isFinite(d)) continue;
		if (maxAbsG1 > 1e-6 && Math.abs(d) > slopeLimit) continue;
		const ant = anteriorCoord(xv, curve.width, facing);
		if (ant < bestAnt) {
			bestAnt = ant;
			bestPt = { x: curve.xByRow[rLo + i] ?? xv, y: rLo + i };
		}
	}

	return bestPt ?? findProfileExtreme(curve, rLo, rHi, "min_anterior", facing);
}

function estimatePixelsPerMm(
	boneAnchors: SoftTissueBoneAnchors,
	frameHeight: number,
): number {
	if (
		boneAnchors.scaleMmPerPixel !== undefined &&
		Number.isFinite(boneAnchors.scaleMmPerPixel) &&
		boneAnchors.scaleMmPerPixel > 0
	) {
		return clamp(1 / boneAnchors.scaleMmPerPixel, 0.4, 25);
	}
	if (isFinitePoint(boneAnchors.S) && isFinitePoint(boneAnchors.N)) {
		const snPx = distance(boneAnchors.S, boneAnchors.N);
		if (Number.isFinite(snPx) && snPx >= MIN_CRANIAL_BASE_LENGTH_PX) {
			// Adult cranial base S-N averages ~70 mm.
			return clamp(snPx / 70, 0.4, 25);
		}
	}
	if (isFinitePoint(boneAnchors.N) && isFinitePoint(boneAnchors.Me)) {
		const nMePx = distance(boneAnchors.N, boneAnchors.Me);
		if (Number.isFinite(nMePx) && nMePx >= 20) {
			// Anterior facial height N-Me averages ~120 mm.
			return clamp(nMePx / 120, 0.4, 25);
		}
	}
	return clamp(frameHeight / 240, 0.4, 25);
}

function isProfilePointPlausible(
	pt: Point2D | null,
	curve: SoftTissueProfileCurveResult,
	facing: "right" | "left",
	boneRef: Point2D | undefined,
	snLenPx: number,
	allowEdge = false,
): pt is Point2D {
	if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return false;
	if (pt.x < 0 || pt.x >= curve.width || pt.y < 0 || pt.y >= curve.height) return false;
	if (!allowEdge) {
		const distFromAnterior = facing === "right" ? curve.width - 1 - pt.x : pt.x;
		if (distFromAnterior <= 1.0) return false;
	}
	if (isFinitePoint(boneRef) && Number.isFinite(snLenPx) && snLenPx >= MIN_CRANIAL_BASE_LENGTH_PX) {
		const ptAnt = anteriorCoord(pt.x, curve.width, facing);
		const refAnt = anteriorCoord(boneRef.x, curve.width, facing);
		const deltaAnt = ptAnt - refAnt;
		// Wide envelopes accommodate severe Class II/III profiles while rejecting background/headrest hits.
		if (deltaAnt < -0.55 * snLenPx || deltaAnt > 0.95 * snLenPx) {
			return false;
		}
	}
	return true;
}

function findNearestValidProfilePoint(
	curve: SoftTissueProfileCurveResult,
	targetY: number,
): Point2D | null {
	const r = clamp(Math.round(targetY), 0, curve.height - 1);
	for (let d = 0; d < curve.height; d++) {
		const y1 = r + d;
		if (y1 < curve.height) {
			const x1 = curve.xByRow[y1] ?? Number.NaN;
			if (Number.isFinite(x1)) return { x: x1, y: y1 };
		}
		if (d > 0) {
			const y2 = r - d;
			if (y2 >= 0) {
				const x2 = curve.xByRow[y2] ?? Number.NaN;
				if (Number.isFinite(x2)) return { x: x2, y: y2 };
			}
		}
	}
	return null;
}

function buildUnusableSoftTissueLandmarks(reasonRu: string): SoftTissueProfileLandmarks {
	return {
		Prn: null,
		Sn: null,
		Ls: null,
		Li: null,
		Pog_prime: null,
		Ns: null,
		Sm: null,
		detectedCount: 0,
		isUsable: false,
		doubt: true,
		doubtReasonsRu: [reasonRu],
	};
}

/**
 * Detects the 7 primary soft-tissue profile landmarks (`Prn`, `Sn`, `Ls`, `Li`, `Pog'`, `Ns`, `Sm`)
 * purely from the geometry of the 1D smoothed skin curve and skeletal anchors.
 * Returns `isUsable: false` / `doubt: true` whenever fewer than 3 coherent points are found or
 * the profile is clipped against the image edge (never fabricates coordinates on blank/cropped frames).
 */
export function detectSoftTissueProfileLandmarks(
	curve: SoftTissueProfileCurveResult,
	boneAnchors: SoftTissueBoneAnchors,
	facing: "right" | "left" = curve.facing,
): SoftTissueProfileLandmarks {
	if (!curve.isUsable || curve.validCount < 12) {
		return buildUnusableSoftTissueLandmarks(
			curve.doubtReasonRu ??
				"На снимке не найден чёткий профиль мягких тканей — проверьте точки вручную.",
		);
	}

	const N = isFinitePoint(boneAnchors.N) ? boneAnchors.N : undefined;
	const S = isFinitePoint(boneAnchors.S) ? boneAnchors.S : undefined;
	const ANS = isFinitePoint(boneAnchors.ANS) ? boneAnchors.ANS : undefined;
	const A = isFinitePoint(boneAnchors.A) ? boneAnchors.A : undefined;
	const U1t = isFinitePoint(boneAnchors.U1t) ? boneAnchors.U1t : undefined;
	const B = isFinitePoint(boneAnchors.B) ? boneAnchors.B : undefined;
	const Pog = isFinitePoint(boneAnchors.Pog) ? boneAnchors.Pog : undefined;
	const Me = isFinitePoint(boneAnchors.Me) ? boneAnchors.Me : undefined;

	if (!N && !ANS && !A && !Pog) {
		return buildUnusableSoftTissueLandmarks(
			"Недостаточно костных ориентиров для сопоставления профиля мягких тканей.",
		);
	}

	const pxPerMm = estimatePixelsPerMm(boneAnchors, curve.height);
	const mm = (val: number) => val * pxPerMm;
	const snLenPx = S && N ? distance(S, N) : mm(70);

	// Reject cbct_crop frames missing the forehead/nasal region above maxilla.
	const minY = curve.minValidY;
	const maxY = curve.maxValidY;
	if (minY === null || maxY === null || maxY - minY < mm(25)) {
		return buildUnusableSoftTissueLandmarks(
			"Поле снимка обрезано — профиль мягких тканей слишком короткий для автопосадки.",
		);
	}

	// Verify profile has real anatomical relief (not a straight vertical crop edge or flat rectangle).
	let minAnt = Number.POSITIVE_INFINITY;
	let maxAnt = Number.NEGATIVE_INFINITY;
	const reliefLo = clamp(Math.round(N ? N.y : minY), 0, curve.height - 1);
	const reliefHi = clamp(Math.round(Me ? Me.y : maxY), 0, curve.height - 1);
	for (let y = reliefLo; y <= reliefHi; y++) {
		const xv = curve.xByRow[y] ?? Number.NaN;
		if (!Number.isFinite(xv)) continue;
		const ant = anteriorCoord(xv, curve.width, facing);
		if (ant < minAnt) minAnt = ant;
		if (ant > maxAnt) maxAnt = ant;
	}
	if (!Number.isFinite(maxAnt - minAnt) || maxAnt - minAnt < mm(3)) {
		return buildUnusableSoftTissueLandmarks(
			"Профиль мягких тканей не имеет выраженного рельефа — проверьте точки вручную.",
		);
	}

	const doubtReasonsRu: string[] = [];

	// 1. Prn (nose tip): maximum anterior protrusion between N + 15 mm and ANS + 5 mm.
	let prn: Point2D | null = null;
	if (N && (ANS || A)) {
		const ansY = (ANS ?? A ?? N).y;
		const noseSpan = ansY - N.y;
		const prnLo = N.y + Math.min(mm(15), Math.max(mm(3), noseSpan * 0.35));
		const prnHi = ansY + mm(5);
		const candidate =
			minY <= prnLo + mm(10)
				? findProfileExtreme(curve, prnLo, prnHi, "max_anterior", facing)
				: null;
		if (isProfilePointPlausible(candidate, curve, facing, ANS ?? A ?? N, snLenPx)) {
			prn = candidate;
		}
	}

	// 1b. Early Ns (soft-tissue nasion): allows nose-height calibration when auto-estimated Pog/Me clamp to bottom edge.
	// On cropped/unanchored CBCT-derived TRG frames, contour-estimated N can sit posteriorly inside the maxilla/sinus
	// while the real nasion concavity stays sharp on the anterior skin curve between top/forehead border flare and Prn.
	let ns: Point2D | null = null;
	if (N && minY <= N.y + mm(6)) {
		const nsLo = clamp(N.y - mm(16), minY, curve.height - 1);
		const nsHi = clamp(
			prn ? Math.min(N.y + mm(16), prn.y - mm(10)) : N.y + mm(16),
			0,
			curve.height - 1,
		);
		if (nsHi - nsLo >= mm(6)) {
			const topAnchor = findNearestValidProfilePoint(curve, nsLo);
			const botAnchor = findNearestValidProfilePoint(curve, nsHi);
			let cand: Point2D | null = null;
			if (topAnchor && botAnchor && botAnchor.y > topAnchor.y + 4) {
				cand = findDeepestConcavity(curve, topAnchor, botAnchor, facing);
			}
			if (!cand) {
				cand = findProfileExtreme(curve, nsLo, nsHi, "min_anterior", facing);
			}
			if (isProfilePointPlausible(cand, curve, facing, N, snLenPx)) {
				const distMm = distance(cand, N) / pxPerMm;
				const antOffsetMm = (anteriorCoord(cand.x, curve.width, facing) - anteriorCoord(N.x, curve.width, facing)) / pxPerMm;
				if (distMm <= 16 && antOffsetMm >= -1 && antOffsetMm <= 18) {
					ns = cand;
				}
			}
		}
	}

	const boneBottomClamped =
		(Pog !== undefined && Pog.y >= curve.height - 2) ||
		(Me !== undefined && Me.y >= curve.height - 2);

	// Fallback Ns for cropped/auto-estimated CBCT-derived TRG where bone N is shifted posteriorly relative to the real face skin:
	// locate the anterior nasion saddle (local min_anterior strictly inside a clear concavity flanked anteriorly by forehead/rim above and Prn below).
	if (!ns && N && prn && boneBottomClamped) {
		const searchLo = Math.max(minY + 2, Math.floor(curve.height * 0.14));
		const searchHi = Math.floor(prn.y - Math.max(3, mm(6)));
		if (searchHi - searchLo >= Math.max(5, mm(6))) {
			const saddle = findProfileExtreme(curve, searchLo, searchHi, "min_anterior", facing);
			if (saddle && saddle.y > searchLo + 1 && saddle.y < searchHi - 1) {
				const saddleAnt = anteriorCoord(saddle.x, curve.width, facing);
				const prnAnt = anteriorCoord(prn.x, curve.width, facing);
				let upperMaxAnt = Number.NEGATIVE_INFINITY;
				for (let y = Math.max(minY, searchLo - Math.round(mm(10))); y < saddle.y; y++) {
					const xv = curve.xByRow[y] ?? Number.NaN;
					if (!Number.isFinite(xv)) continue;
					const a = anteriorCoord(xv, curve.width, facing);
					if (a > upperMaxAnt) upperMaxAnt = a;
				}
				const upperDropPx = upperMaxAnt - saddleAnt;
				const lowerRisePx = prnAnt - saddleAnt;
				const antOffsetFromN = saddleAnt - anteriorCoord(N.x, curve.width, facing);
				const vertOffsetFromN = Math.abs(saddle.y - N.y);
				if (
					isProfilePointPlausible(saddle, curve, facing, N, snLenPx) &&
					upperDropPx >= 2.0 &&
					lowerRisePx >= 3.0 &&
					antOffsetFromN >= -mm(2) &&
					antOffsetFromN <= 0.72 * snLenPx &&
					vertOffsetFromN <= mm(20)
				) {
					ns = saddle;
				}
			}
		}
	}

	// If auto-estimated skeletal anchors clipped at the bottom frame edge (common on unanchored radiographs),
	// calibrate lower facial vertical windows from the real detected nose height (Ns -> Prn) instead of clamped U1t/Pog.
	// Guard with `maxY - prn.y >= noseHeightPx * 1.2`, and require `noseHeightPx` to be anatomically sane vs the real vertical span;
	// on short CBCT crops where auto-estimated `U1t` hit the bottom border, use the classical `ANS/A`-anchored vertical window when `Prn -> Sn` inflection is sharp.
	const noseHeightPx = ns && prn ? prn.y - ns.y : 0;
	const useNoseHeightAnchors =
		boneBottomClamped &&
		ns !== null &&
		prn !== null &&
		noseHeightPx >= mm(15) &&
		maxY - prn.y >= noseHeightPx * 1.2;

	// On short CBCT crops where the chin/B/Pog are cut off below the frame edge (`maxY - prn.y < noseHeightPx * 1.8`),
	// keep `pxPerMm` anchored to the cranial base, keep `Sn` bounded to the nose-to-incisor span (`prn + noseHeightPx * 0.65`),
	// and do not hallucinate `Li` onto the upper-lip curve.
	const isBottomTruncatedAtLips = useNoseHeightAnchors && prn !== null && maxY - prn.y < noseHeightPx * 1.8;
	const effectivePxPerMm = useNoseHeightAnchors && !isBottomTruncatedAtLips ? clamp(noseHeightPx / 50, 0.4, 25) : pxPerMm;
	const effMm = (val: number) => val * effectivePxPerMm;
	const effU1tY = useNoseHeightAnchors && prn
		? isBottomTruncatedAtLips
			? U1t ? U1t.y : prn.y + noseHeightPx * 0.65
			: prn.y + noseHeightPx * 0.65
		: U1t ? U1t.y : A ? A.y + mm(10) : ANS ? ANS.y + mm(18) : null;
	const effBRefY = useNoseHeightAnchors && prn
		? isBottomTruncatedAtLips
			? B ? B.y : Math.max(maxY, prn.y + noseHeightPx * 1.15)
			: prn.y + noseHeightPx * 1.15
		: B ? B.y : null;
	const effPogRefY = useNoseHeightAnchors && prn
		? prn.y + noseHeightPx * 1.58
		: Pog ? Pog.y : null;
	const effMeRefY = useNoseHeightAnchors && prn
		? prn.y + noseHeightPx * 1.80
		: Me ? Me.y : null;

	// 2. Sn (initial subnasale inflection between Prn and U1t, |g1| <= 0.6 * max(|g1|)).
	let sn: Point2D | null = null;
	const u1tY = effU1tY;
	const snSearchHi =
		isBottomTruncatedAtLips && prn && u1tY !== null
			? Math.min(u1tY, prn.y + noseHeightPx * 0.65)
			: u1tY;
	if (prn && snSearchHi !== null && snSearchHi > prn.y + effMm(5)) {
		const cand = detectSubnasaleByInflection(curve, prn.y + effMm(2), snSearchHi, facing);
		if (isProfilePointPlausible(cand, curve, facing, ANS ?? A ?? N, snLenPx)) {
			sn = cand;
		}
	}

	// 3. Ls (upper lip): maximum anterior protrusion below Sn (never on the descending nose flank).
	let ls: Point2D | null = null;
	if ((sn || prn) && u1tY !== null) {
		const fallbackSubnasale =
			!sn && prn ? findProfileExtreme(curve, prn.y + effMm(2), u1tY, "min_anterior", facing) : null;
		const subnasaleRef = sn ?? fallbackSubnasale;
		const baseTopY = subnasaleRef
			? subnasaleRef.y + effMm(2)
			: (prn ? prn.y + effMm(12) : u1tY - effMm(18));
		const lsHi = Math.max(baseTopY + effMm(6), u1tY + effMm(3));
		const cappedHi = effBRefY !== null ? Math.min(lsHi, effBRefY - effMm(4)) : lsHi;
		if (cappedHi > baseTopY + 2) {
			const cand = findProfileExtreme(curve, baseTopY, cappedHi, "max_anterior", facing);
			if (isProfilePointPlausible(cand, curve, facing, A ?? U1t ?? ANS, snLenPx)) {
				ls = cand;
			}
		}
	}

	// 4. Sn refinement: most posterior point between Prn and Ls (with 5 mm offset clamped safely).
	if (prn && ls && ls.y - prn.y >= 6) {
		const pad = Math.min(effMm(5), (ls.y - prn.y) * 0.15);
		const refined = findProfileExtreme(curve, prn.y + pad, ls.y - pad, "min_anterior", facing);
		if (isProfilePointPlausible(refined, curve, facing, ANS ?? A ?? N, snLenPx)) {
			sn = refined;
		}
	}

	// 5. Li (lower lip): find interlabial cleft (stomion) below Ls first so severe Class II upper lips
	// do not pull Li onto the descending upper-lip flank.
	let li: Point2D | null = null;
	const lowerRefY = effBRefY !== null ? effBRefY : effPogRefY !== null ? effPogRefY - effMm(8) : null;
	if (!isBottomTruncatedAtLips && u1tY !== null && lowerRefY !== null) {
		let liLo = ls ? Math.max(ls.y + effMm(4), u1tY - effMm(5)) : u1tY - effMm(4);
		if (ls) {
			const cleftHi = Math.min(lowerRefY - effMm(4), Math.max(u1tY + effMm(6), ls.y + effMm(18)));
			if (cleftHi > ls.y + effMm(3)) {
				const stomion = findProfileExtreme(curve, ls.y + effMm(2), cleftHi, "min_anterior", facing);
				if (stomion && stomion.y > ls.y) {
					liLo = Math.max(stomion.y + 1, ls.y + effMm(4));
				}
			}
		}
		const liHi = lowerRefY + effMm(4);
		if (liHi > liLo + 2) {
			const cand = findProfileExtreme(curve, liLo, liHi, "max_anterior", facing);
			if (isProfilePointPlausible(cand, curve, facing, B ?? Pog ?? U1t, snLenPx)) {
				li = cand;
			}
		}
	}

	// 6. Pog' (soft-tissue pogonion / Oraxis `Pos`): step past the mentolabial fold below Li so
	// protruding lower lips do not hijack the chin peak on Class II/retrusive chins.
	let pogPrime: Point2D | null = null;
	if (effPogRefY !== null || effMeRefY !== null || effBRefY !== null) {
		const pogY = effPogRefY !== null ? effPogRefY : effMeRefY !== null ? effMeRefY - effMm(12) : (effBRefY !== null ? effBRefY + effMm(15) : 0);
		const meY = effMeRefY !== null ? effMeRefY : pogY + effMm(12);
		let posLo = li
			? Math.max(li.y + effMm(8), pogY - effMm(8))
			: effBRefY !== null
				? Math.max(effBRefY + effMm(5), pogY - effMm(8))
				: pogY - effMm(8);
		if (li) {
			const foldHi = Math.min(pogY + effMm(2), Math.max(effBRefY !== null ? effBRefY + effMm(10) : pogY, li.y + effMm(22)));
			if (foldHi > li.y + effMm(4)) {
				const fold = findProfileExtreme(curve, li.y + effMm(2), foldHi, "min_anterior", facing);
				if (fold && fold.y > li.y) {
					posLo = Math.max(posLo, fold.y + 1);
				}
			}
		}
		const posHi = Math.max(
			posLo + effMm(6),
			Math.min(maxY, Math.max(meY + effMm(10), pogY + effMm(16))),
		);
		const cand = findProfileExtreme(curve, posLo, posHi, "max_anterior", facing);
		if (isProfilePointPlausible(cand, curve, facing, Pog ?? B ?? Me, snLenPx)) {
			pogPrime = cand;
		}
	}

	// 8. Sm (mentolabial fold): deepest concavity relative to chord Li -> Pog'.
	let sm: Point2D | null = null;
	if (li && pogPrime && pogPrime.y > li.y + 4) {
		const cand = findDeepestConcavity(curve, li, pogPrime, facing);
		if (isProfilePointPlausible(cand, curve, facing, B ?? Pog, snLenPx)) {
			sm = cand;
		}
	}

	// Vertical monotonicity check (discard any inverted point rather than outputting impossible anatomy).
	if (prn && sn && sn.y <= prn.y) sn = null;
	if (sn && ls && ls.y <= sn.y) ls = null;
	if (ls && li && li.y <= ls.y) li = null;
	if (li && pogPrime && pogPrime.y <= li.y) pogPrime = null;
	if (sm && ((li && sm.y <= li.y) || (pogPrime && sm.y >= pogPrime.y))) sm = null;

	const detectedCount = [prn, sn, ls, li, pogPrime, ns, sm].filter((p) => p !== null).length;
	const isUsable = detectedCount >= SOFT_PROFILE_MIN_WINDOW_POINTS;
	if (!isUsable) {
		doubtReasonsRu.push(
			"Удалось определить менее трёх ориентиров профиля — оставлена шаблонная расстановка.",
		);
	}
	if (!prn) {
		doubtReasonsRu.push("Не удалось надёжно определить кончик носа (Prn) на профиле кожи.");
	}
	if (!pogPrime) {
		doubtReasonsRu.push("Не удалось надёжно определить кожный погонион (Pog') на профиле кожи.");
	}

	return {
		Prn: prn,
		Sn: sn,
		Ls: ls,
		Li: li,
		Pog_prime: pogPrime,
		Ns: ns,
		Sm: sm,
		detectedCount,
		isUsable,
		doubt: !isUsable || detectedCount < 5,
		doubtReasonsRu,
	};
}

function scaleOptionalPoint(
	pt: Point2D | null,
	sx: number,
	sy: number,
	maxW: number,
	maxH: number,
): Point2D | null {
	return pt ? scalePoint(pt, sx, sy, maxW, maxH) : null;
}

function scaleSoftTissueLandmarks(
	soft: SoftTissueProfileLandmarks,
	sx: number,
	sy: number,
	maxW: number,
	maxH: number,
): SoftTissueProfileLandmarks {
	return {
		...soft,
		Prn: scaleOptionalPoint(soft.Prn, sx, sy, maxW, maxH),
		Sn: scaleOptionalPoint(soft.Sn, sx, sy, maxW, maxH),
		Ls: scaleOptionalPoint(soft.Ls, sx, sy, maxW, maxH),
		Li: scaleOptionalPoint(soft.Li, sx, sy, maxW, maxH),
		Pog_prime: scaleOptionalPoint(soft.Pog_prime, sx, sy, maxW, maxH),
		Ns: scaleOptionalPoint(soft.Ns, sx, sy, maxW, maxH),
		Sm: scaleOptionalPoint(soft.Sm, sx, sy, maxW, maxH),
	};
}

/**
 * Computes deterministic draft cephalometric landmark placement anchored on `S -> N`
 * and verified against local Sobel contour contrast + SSOT `evaluateCephLandmarkDoubts`.
 * Preserves existing/manual points unless `overwriteExisting: true`.
 */
export function computeContourDraftLandmarks(
	options: CephContourAutoAlignOptions,
): CephContourAutoAlignResult {
	if (options.signal?.aborted) {
		const err =
			typeof DOMException === "function"
				? new DOMException("Расстановка по контуру отменена.", "AbortError")
				: Object.assign(new Error("Расстановка по контуру отменена."), { name: "AbortError" });
		throw err;
	}
	const image = options.image;
	const frameWidth = options.frameWidth ?? image?.width ?? 0;
	const frameHeight = options.frameHeight ?? image?.height ?? 0;

	if (
		!Number.isFinite(frameWidth) ||
		!Number.isFinite(frameHeight) ||
		frameWidth < 20 ||
		frameHeight < 20
	) {
		return {
			ok: false,
			code: "invalid_frame",
			messageRu: "Не удалось определить размеры снимка ТРГ. Загрузите снимок в полном разрешении.",
		};
	}

	const maxX = Math.max(0, Math.floor(frameWidth) - 1);
	const maxY = Math.max(0, Math.floor(frameHeight) - 1);
	const requestedFacing = options.facing ?? "right";
	const overwriteExisting = options.overwriteExisting === true;
	const existing = options.existingLandmarks ?? {};
	const locked = options.lockedKeys;
	const lowContrastThreshold =
		options.lowContrastThreshold !== undefined && Number.isFinite(options.lowContrastThreshold)
			? clamp(options.lowContrastThreshold, 0.01, 0.99)
			: DEFAULT_LOW_CONTRAST_DOUBT_THRESHOLD;

	const grid = image ? buildWorkingGrayscaleAndSobel(image, options.maxWorkingDim) : null;
	const contourPoints = grid
		? extractContourPointsFromGrid(grid, {
				maxPoints: options.maxContourPoints ?? DEFAULT_MAX_CONTOUR_POINTS,
		  })
		: [];

	const candidateS = options.sellaAnchor ?? existing.S;
	const candidateN = options.nasionAnchor ?? existing.N;
	const hasAnyExplicitAnchor = candidateS !== undefined || candidateN !== undefined;
	const hasBothExplicitAnchors = candidateS !== undefined && candidateN !== undefined;

	// Resolve true facing direction: explicit S->N vector wins unconditionally; otherwise verify from the compact working grid.
	const facing: "right" | "left" =
		hasBothExplicitAnchors &&
		isFinitePoint(candidateS) &&
		isFinitePoint(candidateN) &&
		Math.abs(candidateN.x - candidateS.x) >= 1
			? candidateN.x < candidateS.x
				? "left"
				: "right"
			: grid && options.autoDetectFacing !== false
				? detectCephFacingFromWorkingLum01(grid.lum01, grid.width, grid.height, requestedFacing)
				: requestedFacing;

	let sella: Point2D | null = null;
	let nasion: Point2D | null = null;
	let cranialBaseSource: "manual" | "contour_estimate" = "manual";

	if (hasBothExplicitAnchors) {
		if (!isFinitePoint(candidateS) || !isFinitePoint(candidateN)) {
			return {
				ok: false,
				code: "degenerate_cranial_base",
				messageRu:
					"Координаты точек S и N повреждены. Переставьте их вручную и повторите расстановку.",
			};
		}
		if (distance(candidateS, candidateN) < MIN_CRANIAL_BASE_LENGTH_PX) {
			return {
				ok: false,
				code: "degenerate_cranial_base",
				messageRu:
					"Точки S и N совпадают или расположены слишком близко. Раздвиньте их на снимке и повторите расстановку.",
			};
		}
		sella = { x: clamp(candidateS.x, 0, maxX), y: clamp(candidateS.y, 0, maxY) };
		nasion = { x: clamp(candidateN.x, 0, maxX), y: clamp(candidateN.y, 0, maxY) };
		cranialBaseSource = "manual";
	} else {
		if (contourPoints.length === 0) {
			return {
				ok: false,
				code: hasAnyExplicitAnchor ? "no_cranial_base" : "empty_contour",
				messageRu: hasAnyExplicitAnchor
					? "Укажите обе опорные точки S и N либо загрузите более контрастный снимок."
					: "На снимке не найден чёткий костный контур. Поставьте точки S и N вручную или загрузите более контрастный снимок.",
			};
		}
		const estimated = estimateCranialBaseFromContour(
			contourPoints,
			frameWidth,
			frameHeight,
			facing,
		);
		if (!estimated) {
			return {
				ok: false,
				code: "no_cranial_base",
				messageRu:
					"По контуру не удалось оценить основание черепа. Укажите точки S и N вручную и повторите расстановку.",
			};
		}
		sella = estimated.sella;
		nasion = estimated.nasion;
		cranialBaseSource = "contour_estimate";
	}

	const sVec: Vec2 = [sella.x, sella.y];
	const nVec: Vec2 = [nasion.x, nasion.y];
	const snLenPx = distance(sella, nasion);
	if (!Number.isFinite(snLenPx) || snLenPx < MIN_CRANIAL_BASE_LENGTH_PX) {
		return {
			ok: false,
			code: "degenerate_cranial_base",
			messageRu:
				"Точки S и N расположены слишком близко. Проверьте опоры и повторите расстановку.",
		};
	}

	const normalizedContour = normalizeSagittalContourToSellaNasion(
		contourPoints.map((pt): Vec2 => [pt.x, pt.y]),
		sVec,
		nVec,
	);

	const landmarks: LandmarkMap = {};
	const clampedKeys = new Set<LandmarkKey>();
	const edgeStrengthByKey = new Map<LandmarkKey, number | null>();
	const sourceByKey = new Map<LandmarkKey, CephDraftLandmarkSource>();
	let preservedManualCount = 0;
	let draftPlacedCount = 0;

	const shouldSnap = Boolean(grid && options.snapToContour !== false);
	const snapRadiusPx = clamp(Math.round(snLenPx * 0.03), 2, 7);
	const checkRadiusPx = clamp(Math.round(snLenPx * 0.04), 2, 9);
	const activeProportions =
		options.templateSource === "class_i_preset"
			? NORMALIZED_CLASS_I_SN_PROPORTIONS
			: HYBRID_ORAXIS_SN_PROPORTIONS;

	for (const key of ALL_PROPOSED_LANDMARK_KEYS) {
		const existingPt = existing[key];
		const isLocked = Boolean(locked?.has(key));
		const preserveExisting =
			isFinitePoint(existingPt) && (isLocked || !overwriteExisting);

		if (preserveExisting) {
			landmarks[key] = { x: existingPt.x, y: existingPt.y };
			sourceByKey.set(key, "manual");
			preservedManualCount += 1;
			edgeStrengthByKey.set(
				key,
				grid ? sampleLocalEdgePeak(grid, existingPt, checkRadiusPx).strength01 : null,
			);
			continue;
		}

		let rawVec: Vec2 | null = null;
		if (key === "S") {
			rawVec = sVec;
		} else if (key === "N") {
			rawVec = nVec;
		} else {
			const normPt = activeProportions[key];
			if (normPt) {
				rawVec = unprojectFromSellaNasionBasis(normPt, sVec, nVec);
			}
		}
		if (!rawVec) continue;

		const clampedX = clamp(Math.round(rawVec[0]), 0, maxX);
		const clampedY = clamp(Math.round(rawVec[1]), 0, maxY);
		const wasClamped = Math.abs(clampedX - rawVec[0]) > 1 || Math.abs(clampedY - rawVec[1]) > 1;
		let candidate: Point2D = { x: clampedX, y: clampedY };

		let edgeStrength01: number | null = null;
		if (grid) {
			const peak = sampleLocalEdgePeak(grid, candidate, checkRadiusPx);
			edgeStrength01 = peak.strength01;
			if (
				shouldSnap &&
				key !== "S" &&
				key !== "N" &&
				peak.strength01 >= lowContrastThreshold &&
				distance(candidate, peak.bestPoint) <= snapRadiusPx
			) {
				candidate = peak.bestPoint;
			}
		}

		landmarks[key] = candidate;
		sourceByKey.set(key, "contour_draft");
		draftPlacedCount += 1;
		edgeStrengthByKey.set(key, edgeStrength01);
		if (wasClamped) clampedKeys.add(key);
	}

	// MIT Oraxis `cephoutline.soft_points`: refine soft-tissue landmarks directly on the real 1D skin curve
	// so Class II/III profiles and prominent noses do not stay anchored to the Class I template projection.
	let softTissueProfile: SoftTissueProfileCurveResult | undefined;
	let softTissueLandmarksFrame: SoftTissueProfileLandmarks | undefined;
	let secondarySoftTissueFrame: SecondarySoftTissueLandmarks | undefined;
	const softTissueAppliedKeys: SoftTissueLandmarkMapKey[] = [];

	if (grid && grid.maxGradMag > 1e-4 && options.snapToContour !== false) {
		softTissueProfile = extractSoftTissueProfileCurve(grid.lum01, grid.width, grid.height, facing);
		const sxToGrid = grid.width / frameWidth;
		const syToGrid = grid.height / frameHeight;
		const toGridPt = (pt: Point2D | undefined): Point2D | undefined =>
			pt ? { x: pt.x * sxToGrid, y: pt.y * syToGrid } : undefined;
		const gridBoneAnchors: SoftTissueBoneAnchors = {
			S: toGridPt(landmarks.S),
			N: toGridPt(landmarks.N),
			ANS: toGridPt(landmarks.ANS),
			A: toGridPt(landmarks.A),
			U1t: toGridPt(landmarks.U1t),
			B: toGridPt(landmarks.B),
			Pog: toGridPt(landmarks.Pog),
			Me: toGridPt(landmarks.Me),
			...(options.scaleMmPerPixel !== undefined
				? { scaleMmPerPixel: options.scaleMmPerPixel * (frameWidth / grid.width) }
				: {}),
		};
		const detectedSoft = detectSoftTissueProfileLandmarks(softTissueProfile, gridBoneAnchors, facing);
		const sxFromGrid = frameWidth / grid.width;
		const syFromGrid = frameHeight / grid.height;
		softTissueLandmarksFrame = scaleSoftTissueLandmarks(detectedSoft, sxFromGrid, syFromGrid, maxX, maxY);
		if (detectedSoft.isUsable) {
			const secondaryGrid = detectSecondarySoftTissueLandmarks(
				softTissueProfile,
				detectedSoft,
				gridBoneAnchors,
				facing,
				options.signal !== undefined ? { signal: options.signal } : undefined,
			);
			secondarySoftTissueFrame = {
				...secondaryGrid,
				Gs: scaleOptionalPoint(secondaryGrid.Gs, sxFromGrid, syFromGrid, maxX, maxY),
				As: scaleOptionalPoint(secondaryGrid.As, sxFromGrid, syFromGrid, maxX, maxY),
				Su: scaleOptionalPoint(secondaryGrid.Su, sxFromGrid, syFromGrid, maxX, maxY),
				Sl: scaleOptionalPoint(secondaryGrid.Sl, sxFromGrid, syFromGrid, maxX, maxY),
				Mp: scaleOptionalPoint(secondaryGrid.Mp, sxFromGrid, syFromGrid, maxX, maxY),
				Gp: scaleOptionalPoint(secondaryGrid.Gp, sxFromGrid, syFromGrid, maxX, maxY),
				Cv: scaleOptionalPoint(secondaryGrid.Cv, sxFromGrid, syFromGrid, maxX, maxY),
			};
		}

		if (detectedSoft.isUsable) {
			for (const softKey of SOFT_PROFILE_KEYS_IN_LANDMARK_MAP) {
				if (sourceByKey.get(softKey) === "manual") continue;
				const detectedPt = softTissueLandmarksFrame[softKey];
				if (!detectedPt) continue;
				landmarks[softKey] = detectedPt;
				clampedKeys.delete(softKey);
				const peak = sampleLocalEdgePeak(grid, detectedPt, checkRadiusPx);
				edgeStrengthByKey.set(softKey, peak.strength01);
				softTissueAppliedKeys.push(softKey);
			}
		}
	}

	const qaDoubts = evaluateCephLandmarkDoubts(
		landmarks,
		frameWidth,
		frameHeight,
		options.scaleMmPerPixel !== undefined
			? { scaleMmPerPixel: options.scaleMmPerPixel }
			: undefined,
	);

	const qaByKey = new Map<LandmarkKey, CephLandmarkDoubt[]>();
	for (const d of qaDoubts) {
		if (d.key === "Co") continue;
		const list = qaByKey.get(d.key);
		if (list) {
			list.push(d);
		} else {
			qaByKey.set(d.key, [d]);
		}
	}

	const outW =
		options.outputWidth !== undefined && Number.isFinite(options.outputWidth) && options.outputWidth > 0
			? options.outputWidth
			: frameWidth;
	const outH =
		options.outputHeight !== undefined && Number.isFinite(options.outputHeight) && options.outputHeight > 0
			? options.outputHeight
			: frameHeight;
	const sxOut = outW / frameWidth;
	const syOut = outH / frameHeight;
	const outMaxX = Math.max(0, Math.round(outW) - 1);
	const outMaxY = Math.max(0, Math.round(outH) - 1);

	const scaledLandmarks: LandmarkMap = {};
	const assessments: Partial<Record<LandmarkKey, CephContourLandmarkAssessment>> = {};
	const doubtfulKeys: LandmarkKey[] = [];

	for (const key of ALL_PROPOSED_LANDMARK_KEYS) {
		const pt = landmarks[key];
		if (!pt) continue;
		const finalPt =
			sxOut === 1 && syOut === 1 ? pt : scalePoint(pt, sxOut, syOut, outMaxX, outMaxY);
		scaledLandmarks[key] = finalPt;

		const source = sourceByKey.get(key) ?? "contour_draft";
		const edgeStrength01 = edgeStrengthByKey.get(key) ?? null;
		const wasClamped = clampedKeys.has(key);
		const doubtCodes: CephContourDoubtCode[] = [];
		const doubtReasonsRu: string[] = [];

		if (wasClamped) {
			doubtCodes.push("clamped_to_frame");
			doubtReasonsRu.push("Точка ограничена краем снимка — проверьте опоры S и N.");
		}
		if (grid && edgeStrength01 !== null && edgeStrength01 < lowContrastThreshold) {
			doubtCodes.push("low_contour_contrast");
			doubtReasonsRu.push(
				"Низкий контраст контура рядом с точкой — проверьте положение вручную.",
			);
		}
		const qaList = qaByKey.get(key);
		if (qaList) {
			for (const qa of qaList) {
				doubtCodes.push(qa.code);
				doubtReasonsRu.push(qa.messageRu);
			}
		}

		const isDoubtful = doubtCodes.length > 0;
		if (isDoubtful) doubtfulKeys.push(key);

		assessments[key] = {
			key,
			point: finalPt,
			source,
			edgeStrength01,
			wasClamped,
			doubt: isDoubtful,
			doubtCodes,
			doubtReasonsRu,
		};
	}

	const canonicalLandmarks: Partial<Record<Canonical3DCephLandmarkKey, Point2D>> = {};
	for (const canonKey of CANONICAL_3D_CEPH_LANDMARKS) {
		const lateralKey = CANONICAL_TO_LATERAL_KEY[canonKey];
		if (lateralKey === "Co") {
			const normCo = activeProportions.Co;
			const rawCo = normCo ? unprojectFromSellaNasionBasis(normCo, sVec, nVec) : null;
			if (rawCo) {
				const coPt = {
					x: clamp(Math.round(rawCo[0]), 0, maxX),
					y: clamp(Math.round(rawCo[1]), 0, maxY),
				};
				canonicalLandmarks[canonKey] =
					sxOut === 1 && syOut === 1 ? coPt : scalePoint(coPt, sxOut, syOut, outMaxX, outMaxY);
			}
			continue;
		}
		const placed = scaledLandmarks[lateralKey];
		if (placed) {
			canonicalLandmarks[canonKey] = placed;
		}
	}

	const placedCount = Object.keys(scaledLandmarks).length;
	const finalSella = sxOut === 1 && syOut === 1 ? sella : scalePoint(sella, sxOut, syOut, outMaxX, outMaxY);
	const finalNasion = sxOut === 1 && syOut === 1 ? nasion : scalePoint(nasion, sxOut, syOut, outMaxX, outMaxY);

	const mandibleOutline =
		options.mandibleMaskPointsMm !== undefined
			? extractCephMandibleOutline2D(options.mandibleMaskPointsMm)
			: undefined;

	let distalMolarMd: OraxisMdLandmarkResult | undefined;
	const scaledU1t = scaledLandmarks.U1t;
	if (options.u6Anchor && scaledU1t && options.scaleMmPerPixel !== undefined) {
		const u6Out =
			sxOut === 1 && syOut === 1
				? options.u6Anchor
				: scalePoint(options.u6Anchor, sxOut, syOut, outMaxX, outMaxY);
		const outScaleMmPerPx = options.scaleMmPerPixel / (sxOut > 0 ? sxOut : 1);
		distalMolarMd =
			computeOraxisMdLandmarkFromU6AndUit(u6Out, scaledU1t, outScaleMmPerPx) ?? undefined;
	}

	const softTissueProfile3D =
		options.softTissueVolume3D !== undefined
			? extractSoftTissueProfile3D({
					...options.softTissueVolume3D,
					...(options.signal !== undefined ? { signal: options.signal } : {}),
			  })
			: undefined;

	return {
		ok: true,
		landmarks: scaledLandmarks,
		canonicalLandmarks,
		assessments,
		contourPoints:
			sxOut === 1 && syOut === 1
				? contourPoints
				: contourPoints.map((pt) => ({
						x: clamp(Math.round(pt.x * sxOut), 0, outMaxX),
						y: clamp(Math.round(pt.y * syOut), 0, outMaxY),
						gradient: pt.gradient,
				  })),
		normalizedContour,
		cranialBaseSource,
		sella: finalSella,
		nasion: finalNasion,
		placedCount,
		draftPlacedCount,
		preservedManualCount,
		doubtfulKeys,
		qaDoubts,
		noticeRu: DRAFT_PLACEMENT_NOTICE_RU,
		...(softTissueProfile !== undefined ? { softTissueProfile } : {}),
		...(softTissueLandmarksFrame !== undefined
			? {
					softTissueLandmarks:
						sxOut === 1 && syOut === 1
							? softTissueLandmarksFrame
							: scaleSoftTissueLandmarks(softTissueLandmarksFrame, sxOut, syOut, outMaxX, outMaxY),
			  }
			: {}),
		...(secondarySoftTissueFrame !== undefined
			? {
					secondarySoftTissueLandmarks:
						sxOut === 1 && syOut === 1
							? secondarySoftTissueFrame
							: {
									...secondarySoftTissueFrame,
									Gs: scaleOptionalPoint(secondarySoftTissueFrame.Gs, sxOut, syOut, outMaxX, outMaxY),
									As: scaleOptionalPoint(secondarySoftTissueFrame.As, sxOut, syOut, outMaxX, outMaxY),
									Su: scaleOptionalPoint(secondarySoftTissueFrame.Su, sxOut, syOut, outMaxX, outMaxY),
									Sl: scaleOptionalPoint(secondarySoftTissueFrame.Sl, sxOut, syOut, outMaxX, outMaxY),
									Mp: scaleOptionalPoint(secondarySoftTissueFrame.Mp, sxOut, syOut, outMaxX, outMaxY),
									Gp: scaleOptionalPoint(secondarySoftTissueFrame.Gp, sxOut, syOut, outMaxX, outMaxY),
									Cv: scaleOptionalPoint(secondarySoftTissueFrame.Cv, sxOut, syOut, outMaxX, outMaxY),
							  },
			  }
			: {}),
		...(softTissueProfile3D !== undefined ? { softTissueProfile3D } : {}),
		...(softTissueAppliedKeys.length > 0 ? { softTissueAppliedKeys } : {}),
		...(mandibleOutline !== undefined ? { mandibleOutline } : {}),
		...(distalMolarMd !== undefined ? { distalMolarMd } : {}),
	};
}

// ============================================================================
// MIT Oraxis `core/cephoutline.pyd` — `mandible()` 2D sagittal contour
// SPDX-License-Identifier: MIT | Copyright (c) 2026 Владислав Фисенко, Юрий Понык
// Source: Oraxis CT 0.4.9 (SHA-256 af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5)
// Spec: research/oraxis_ct_reference/extracted_specs/ceph_outline_classic_spec.md
// ============================================================================

export const MANDIBLE_OUTLINE_DEFAULT_STEP_MM = 0.5;
export const MANDIBLE_OUTLINE_DEFAULT_PAD_PX = 8;
export const MANDIBLE_OUTLINE_DEFAULT_MIN_POINTS = 100;
export const MANDIBLE_OUTLINE_DEFAULT_MAX_SAMPLE_POINTS = 600_000;
export const MANDIBLE_OUTLINE_DEFAULT_MAX_GRID_DIM = 512;
export const MANDIBLE_OUTLINE_DEFAULT_CLOSING_ITERATIONS = 3;
export const MANDIBLE_OUTLINE_DEFAULT_OPENING_ITERATIONS = 1;
export const MANDIBLE_OUTLINE_DEFAULT_GAUSS_SIGMA = 1.5;

export interface CephMandibleMaskPoint2D {
	readonly anteriorMm: number;
	readonly superiorMm: number;
}

export interface ExtractCephMandibleOutlineOptions {
	/** Rasterization step in mm (default 0.5 mm per Oraxis spec). */
	readonly stepMm?: number | undefined;
	/** Padding around bounding box in grid pixels (default 8 px per Oraxis spec). */
	readonly padPx?: number | undefined;
	/** Morphological closing iterations (default 3). */
	readonly closingIterations?: number | undefined;
	/** Morphological opening iterations (default 1). */
	readonly openingIterations?: number | undefined;
	/** Periodic Gaussian smoothing sigma (`mode = "wrap"`, default 1.5). */
	readonly gaussianSigma?: number | undefined;
	/** RAM guard: caps grid width/height in pixels (default 512 => <= 262 KB mask). */
	readonly maxGridDim?: number | undefined;
	/** Minimum valid mask point count (default 100 per Oraxis spec). */
	readonly minPoints?: number | undefined;
	/** Deterministic subsample cap (default 600_000 per Oraxis spec). */
	readonly maxSamplePoints?: number | undefined;
}

export interface CephMandibleOutlineResult {
	readonly ok: boolean;
	readonly contourMm: readonly CephMandibleMaskPoint2D[];
	readonly contourPx: readonly Point2D[];
	readonly gridWidth: number;
	readonly gridHeight: number;
	readonly stepMm: number;
	readonly usedPoints: number;
	readonly minAnteriorMm: number;
	readonly minSuperiorMm: number;
	readonly reasonRu: string | null;
}

function applyCrossBinaryDilateStep(
	src: Uint8Array,
	dst: Uint8Array,
	width: number,
	height: number,
): void {
	for (let y = 0; y < height; y++) {
		const row = y * width;
		for (let x = 0; x < width; x++) {
			const idx = row + x;
			if (
				(src[idx] ?? 0) === 1 ||
				(x > 0 && (src[idx - 1] ?? 0) === 1) ||
				(x < width - 1 && (src[idx + 1] ?? 0) === 1) ||
				(y > 0 && (src[idx - width] ?? 0) === 1) ||
				(y < height - 1 && (src[idx + width] ?? 0) === 1)
			) {
				dst[idx] = 1;
			} else {
				dst[idx] = 0;
			}
		}
	}
}

function applyCrossBinaryErodeStep(
	src: Uint8Array,
	dst: Uint8Array,
	width: number,
	height: number,
): void {
	dst.fill(0);
	for (let y = 1; y < height - 1; y++) {
		const row = y * width;
		const rowUp = row - width;
		const rowDn = row + width;
		for (let x = 1; x < width - 1; x++) {
			const idx = row + x;
			if (
				(src[idx] ?? 0) === 1 &&
				(src[idx - 1] ?? 0) === 1 &&
				(src[idx + 1] ?? 0) === 1 &&
				(src[rowUp + x] ?? 0) === 1 &&
				(src[rowDn + x] ?? 0) === 1
			) {
				dst[idx] = 1;
			}
		}
	}
}

function applyCrossBinaryClosing(
	grid: Uint8Array,
	width: number,
	height: number,
	iterations: number,
): Uint8Array {
	const steps = Math.max(0, Math.floor(iterations));
	if (steps === 0) return grid;
	let src: Uint8Array = grid;
	let dst: Uint8Array = new Uint8Array(width * height);
	for (let i = 0; i < steps; i++) {
		applyCrossBinaryDilateStep(src, dst, width, height);
		const tmp = src;
		src = dst;
		dst = tmp;
	}
	for (let i = 0; i < steps; i++) {
		applyCrossBinaryErodeStep(src, dst, width, height);
		const tmp = src;
		src = dst;
		dst = tmp;
	}
	return src;
}

function fillBinaryHoles4Connected(
	grid: Uint8Array,
	width: number,
	height: number,
): void {
	const size = width * height;
	if (size === 0) return;
	const visited = new Uint8Array(size);
	const queue = new Int32Array(size);
	let head = 0;
	let tail = 0;

	const enqueueIfOutside = (idx: number): void => {
		if ((visited[idx] ?? 0) === 0 && (grid[idx] ?? 0) === 0) {
			visited[idx] = 1;
			queue[tail] = idx;
			tail += 1;
		}
	};

	for (let x = 0; x < width; x++) {
		enqueueIfOutside(x);
		enqueueIfOutside((height - 1) * width + x);
	}
	for (let y = 1; y < height - 1; y++) {
		enqueueIfOutside(y * width);
		enqueueIfOutside(y * width + width - 1);
	}

	while (head < tail) {
		const idx = queue[head] ?? 0;
		head += 1;
		const x = idx % width;
		const y = (idx - x) / width;
		if (x > 0) enqueueIfOutside(idx - 1);
		if (x < width - 1) enqueueIfOutside(idx + 1);
		if (y > 0) enqueueIfOutside(idx - width);
		if (y < height - 1) enqueueIfOutside(idx + width);
	}

	for (let i = 0; i < size; i++) {
		if ((grid[i] ?? 0) === 0 && (visited[i] ?? 0) === 0) {
			grid[i] = 1;
		}
	}
}

// Marching squares lookup at iso-level 0.5: corner bits (TL=8, TR=4, BR=2, BL=1); edges (0=top, 1=right, 2=bottom, 3=left).
const MARCHING_SQUARES_EDGE_PAIRS: readonly (readonly (readonly [number, number])[])[] = [
	[], // 0
	[[3, 2]], // 1: BL
	[[2, 1]], // 2: BR
	[[3, 1]], // 3: BL, BR
	[[0, 1]], // 4: TR
	[[0, 3], [2, 1]], // 5: TR, BL
	[[0, 2]], // 6: TR, BR
	[[0, 3]], // 7: TR, BR, BL
	[[0, 3]], // 8: TL
	[[0, 2]], // 9: TL, BL
	[[0, 1], [3, 2]], // 10: TL, BR
	[[0, 1]], // 11: TL, BR, BL
	[[3, 1]], // 12: TL, TR
	[[2, 1]], // 13: TL, TR, BL
	[[3, 2]], // 14: TL, TR, BR
	[], // 15
];

function edgeMidpointDouble(x: number, y: number, edgeId: number): readonly [number, number] {
	switch (edgeId) {
		case 0:
			return [x * 2 + 1, y * 2];
		case 1:
			return [x * 2 + 2, y * 2 + 1];
		case 2:
			return [x * 2 + 1, y * 2 + 2];
		default:
			return [x * 2, y * 2 + 1];
	}
}

function findLongestMarchingSquaresContour(
	grid: Uint8Array,
	width: number,
	height: number,
): Point2D[] {
	const stride = width * 2 + 4;
	const edgeStartKeys: number[] = [];
	const edgeEndKeys: number[] = [];
	const adjacency = new Map<number, number[]>();

	const pushVertexEdge = (key: number, edgeIdx: number): void => {
		const list = adjacency.get(key);
		if (list) {
			list.push(edgeIdx);
		} else {
			adjacency.set(key, [edgeIdx]);
		}
	};

	for (let y = 0; y < height - 1; y++) {
		const row = y * width;
		const rowNext = row + width;
		for (let x = 0; x < width - 1; x++) {
			const tl = (grid[row + x] ?? 0) !== 0 ? 8 : 0;
			const tr = (grid[row + x + 1] ?? 0) !== 0 ? 4 : 0;
			const br = (grid[rowNext + x + 1] ?? 0) !== 0 ? 2 : 0;
			const bl = (grid[rowNext + x] ?? 0) !== 0 ? 1 : 0;
			const code = tl | tr | br | bl;
			const pairs = MARCHING_SQUARES_EDGE_PAIRS[code];
			if (!pairs || pairs.length === 0) continue;

			for (const [e0, e1] of pairs) {
				const [ax2, ay2] = edgeMidpointDouble(x, y, e0);
				const [bx2, by2] = edgeMidpointDouble(x, y, e1);
				const keyA = ay2 * stride + ax2;
				const keyB = by2 * stride + bx2;
				const edgeIdx = edgeStartKeys.length;
				edgeStartKeys.push(keyA);
				edgeEndKeys.push(keyB);
				pushVertexEdge(keyA, edgeIdx);
				pushVertexEdge(keyB, edgeIdx);
			}
		}
	}

	const totalEdges = edgeStartKeys.length;
	if (totalEdges === 0) return [];

	const visited = new Uint8Array(totalEdges);
	let bestKeys: number[] = [];

	for (let startEdge = 0; startEdge < totalEdges; startEdge++) {
		if ((visited[startEdge] ?? 0) === 1) continue;
		visited[startEdge] = 1;
		const startKey = edgeStartKeys[startEdge] ?? 0;
		const secondKey = edgeEndKeys[startEdge] ?? 0;
		const chain: number[] = [startKey, secondKey];

		let curKey = secondKey;
		while (curKey !== startKey) {
			const incident = adjacency.get(curKey);
			if (!incident) break;
			let nextEdge = -1;
			for (const candidate of incident) {
				if ((visited[candidate] ?? 0) === 0) {
					nextEdge = candidate;
					break;
				}
			}
			if (nextEdge < 0) break;
			visited[nextEdge] = 1;
			const ea = edgeStartKeys[nextEdge] ?? 0;
			const eb = edgeEndKeys[nextEdge] ?? 0;
			curKey = ea === curKey ? eb : ea;
			chain.push(curKey);
		}

		// Drop duplicate closing vertex before periodic wrapped Gaussian smoothing.
		if (chain.length > 1 && chain[chain.length - 1] === chain[0]) {
			chain.pop();
		}
		if (chain.length > bestKeys.length) {
			bestKeys = chain;
		}
	}

	return bestKeys.map((key) => {
		const ix2 = key % stride;
		const iy2 = (key - ix2) / stride;
		return { x: ix2 * 0.5, y: iy2 * 0.5 };
	});
}

function smoothClosedContourGaussianWrap(points: readonly Point2D[], sigma: number): Point2D[] {
	const n = points.length;
	if (n < 4 || !Number.isFinite(sigma) || sigma <= 0) {
		return [...points];
	}
	const kernel = buildGaussianKernel1D(sigma);
	const radius = (kernel.length - 1) >> 1;
	const out: Point2D[] = new Array<Point2D>(n);

	for (let i = 0; i < n; i++) {
		let sx = 0;
		let sy = 0;
		for (let k = -radius; k <= radius; k++) {
			const wrappedIdx = ((i + k) % n + n) % n;
			const pt = points[wrappedIdx];
			const w = kernel[k + radius] ?? 0;
			sx += w * (pt?.x ?? 0);
			sy += w * (pt?.y ?? 0);
		}
		out[i] = { x: sx, y: sy };
	}
	return out;
}

/**
 * Extracts a closed smoothed sagittal mandibular outline from projected 2D mask points (in mm),
 * matching MIT Oraxis `core/cephoutline.pyd` (`mandible`):
 * `closing(3) -> fill_holes -> opening(1) -> marching squares (0.5) -> gaussian_filter1d(sigma=1.5, mode='wrap')`.
 * Enforces `minPoints=100`, deterministic `600_000` subsampling, and `maxGridDim=512` (~262 KB mask cap).
 */
export function extractCephMandibleOutline2D(
	pointsMm: readonly CephMandibleMaskPoint2D[],
	options?: ExtractCephMandibleOutlineOptions,
): CephMandibleOutlineResult {
	const rawStepMm =
		options?.stepMm !== undefined && Number.isFinite(options.stepMm) && options.stepMm > 0
			? options.stepMm
			: MANDIBLE_OUTLINE_DEFAULT_STEP_MM;
	const padPx = clamp(
		Math.floor(options?.padPx ?? MANDIBLE_OUTLINE_DEFAULT_PAD_PX),
		4,
		32,
	);
	const maxGridDim = clamp(
		Math.floor(options?.maxGridDim ?? MANDIBLE_OUTLINE_DEFAULT_MAX_GRID_DIM),
		32,
		1024,
	);
	const closingIterations = clamp(
		Math.floor(options?.closingIterations ?? MANDIBLE_OUTLINE_DEFAULT_CLOSING_ITERATIONS),
		0,
		Math.max(0, padPx - 1),
	);
	const openingIterations = clamp(
		Math.floor(options?.openingIterations ?? MANDIBLE_OUTLINE_DEFAULT_OPENING_ITERATIONS),
		0,
		6,
	);
	const gaussianSigma =
		options?.gaussianSigma !== undefined && Number.isFinite(options.gaussianSigma) && options.gaussianSigma >= 0
			? options.gaussianSigma
			: MANDIBLE_OUTLINE_DEFAULT_GAUSS_SIGMA;
	const minPoints = Math.max(
		1,
		Math.floor(options?.minPoints ?? MANDIBLE_OUTLINE_DEFAULT_MIN_POINTS),
	);
	const maxSamplePoints = Math.max(
		minPoints,
		Math.floor(options?.maxSamplePoints ?? MANDIBLE_OUTLINE_DEFAULT_MAX_SAMPLE_POINTS),
	);

	const totalInput = pointsMm.length;
	const stride = totalInput > maxSamplePoints ? totalInput / maxSamplePoints : 1;
	const sampleCount = totalInput > maxSamplePoints ? maxSamplePoints : totalInput;

	let validCount = 0;
	let minA = Number.POSITIVE_INFINITY;
	let maxA = Number.NEGATIVE_INFINITY;
	let minS = Number.POSITIVE_INFINITY;
	let maxS = Number.NEGATIVE_INFINITY;

	for (let k = 0; k < sampleCount; k++) {
		const idx = stride === 1 ? k : Math.floor(k * stride);
		const pt = pointsMm[idx];
		if (!pt || !Number.isFinite(pt.anteriorMm) || !Number.isFinite(pt.superiorMm)) continue;
		validCount += 1;
		if (pt.anteriorMm < minA) minA = pt.anteriorMm;
		if (pt.anteriorMm > maxA) maxA = pt.anteriorMm;
		if (pt.superiorMm < minS) minS = pt.superiorMm;
		if (pt.superiorMm > maxS) maxS = pt.superiorMm;
	}

	if (validCount < minPoints || !Number.isFinite(maxA - minA) || !Number.isFinite(maxS - minS)) {
		return {
			ok: false,
			contourMm: [],
			contourPx: [],
			gridWidth: 0,
			gridHeight: 0,
			stepMm: rawStepMm,
			usedPoints: validCount,
			minAnteriorMm: 0,
			minSuperiorMm: 0,
			reasonRu: "Недостаточно точек маски нижней челюсти для построения контура.",
		};
	}

	const spanA = Math.max(rawStepMm, maxA - minA);
	const spanS = Math.max(rawStepMm, maxS - minS);
	const maxInner = Math.max(16, maxGridDim - 2 * padPx - 1);
	const effectiveStepMm = Math.max(rawStepMm, spanA / maxInner, spanS / maxInner);
	const gridWidth = Math.max(2 * padPx + 2, Math.ceil(spanA / effectiveStepMm) + 2 * padPx + 1);
	const gridHeight = Math.max(2 * padPx + 2, Math.ceil(spanS / effectiveStepMm) + 2 * padPx + 1);
	const maxInnerX = gridWidth - padPx - 1;
	const maxInnerY = gridHeight - padPx - 1;

	const grid = new Uint8Array(gridWidth * gridHeight);
	for (let k = 0; k < sampleCount; k++) {
		const idx = stride === 1 ? k : Math.floor(k * stride);
		const pt = pointsMm[idx];
		if (!pt || !Number.isFinite(pt.anteriorMm) || !Number.isFinite(pt.superiorMm)) continue;
		const gx = clamp(padPx + Math.round((pt.anteriorMm - minA) / effectiveStepMm), padPx, maxInnerX);
		const gy = clamp(padPx + Math.round((pt.superiorMm - minS) / effectiveStepMm), padPx, maxInnerY);
		grid[gy * gridWidth + gx] = 1;
	}

	const closed = applyCrossBinaryClosing(grid, gridWidth, gridHeight, closingIterations);
	fillBinaryHoles4Connected(closed, gridWidth, gridHeight);

	let opened: Uint8Array = closed;
	if (openingIterations === 1) {
		opened = applyCrossBinaryOpening1(closed, gridWidth, gridHeight);
	} else if (openingIterations > 1) {
		let cur: Uint8Array = closed;
		let tmp: Uint8Array = new Uint8Array(gridWidth * gridHeight);
		for (let i = 0; i < openingIterations; i++) {
			applyCrossBinaryErodeStep(cur, tmp, gridWidth, gridHeight);
			const swap = cur;
			cur = tmp;
			tmp = swap;
		}
		for (let i = 0; i < openingIterations; i++) {
			applyCrossBinaryDilateStep(cur, tmp, gridWidth, gridHeight);
			const swap = cur;
			cur = tmp;
			tmp = swap;
		}
		opened = cur;
	}

	const rawContour = findLongestMarchingSquaresContour(opened, gridWidth, gridHeight);
	if (rawContour.length < 3) {
		return {
			ok: false,
			contourMm: [],
			contourPx: [],
			gridWidth,
			gridHeight,
			stepMm: effectiveStepMm,
			usedPoints: validCount,
			minAnteriorMm: minA,
			minSuperiorMm: minS,
			reasonRu: "После очистки маски не осталось замкнутого контура нижней челюсти.",
		};
	}

	const smoothedPx = smoothClosedContourGaussianWrap(rawContour, gaussianSigma);
	const contourMm: CephMandibleMaskPoint2D[] = smoothedPx.map((pt) => ({
		anteriorMm: minA + (pt.x - padPx) * effectiveStepMm,
		superiorMm: minS + (pt.y - padPx) * effectiveStepMm,
	}));

	return {
		ok: true,
		contourMm,
		contourPx: smoothedPx,
		gridWidth,
		gridHeight,
		stepMm: effectiveStepMm,
		usedPoints: validCount,
		minAnteriorMm: minA,
		minSuperiorMm: minS,
		reasonRu: null,
	};
}

/**
 * Loads raw pixel data from a browser image URL onto a bounded offscreen canvas (<= 480px side)
 * to run contour-based draft landmark placement offline without external services.
 */
export async function runContourDraftAutoAlignFromImageUrl(
	imageUrl: string,
	options: Omit<CephContourAutoAlignOptions, "image" | "frameWidth" | "frameHeight" | "outputWidth" | "outputHeight">,
): Promise<CephContourAutoAlignResult> {
	if (typeof document === "undefined" || typeof Image === "undefined") {
		return {
			ok: false,
			code: "invalid_frame",
			messageRu: "Чтение пикселей снимка доступно только в окне просмотра.",
		};
	}

	const img = await new Promise<HTMLImageElement | null>((resolve) => {
		const el = new Image();
		if (!imageUrl.startsWith("data:") && !imageUrl.startsWith("blob:")) {
			el.crossOrigin = "anonymous";
		}
		el.onload = () => resolve(el);
		el.onerror = () => {
			clientLogger.warn("[cephContourAutoAlign] Failed to load TRG image for contour extraction", undefined, {
				module: "CephContourAutoAlign",
			});
			resolve(null);
		};
		el.src = imageUrl;
	});

	if (!img || !img.naturalWidth || !img.naturalHeight) {
		return {
			ok: false,
			code: "invalid_frame",
			messageRu:
				"Не удалось загрузить снимок ТРГ для поиска контура. Текущие точки не изменены — проверьте файл.",
		};
	}

	const naturalWidth = img.naturalWidth;
	const naturalHeight = img.naturalHeight;
	const maxDim = clamp(Math.floor(options.maxWorkingDim ?? DEFAULT_MAX_WORKING_DIM), 32, 480);
	const scale = Math.min(1, maxDim / Math.max(naturalWidth, naturalHeight));
	const canvasW = Math.max(3, Math.round(naturalWidth * scale));
	const canvasH = Math.max(3, Math.round(naturalHeight * scale));

	const canvas = document.createElement("canvas");
	canvas.width = canvasW;
	canvas.height = canvasH;
	const ctx = canvas.getContext("2d", { willReadFrequently: true });
	if (!ctx) {
		return {
			ok: false,
			code: "invalid_frame",
			messageRu:
				"Не удалось подготовить область чтения снимка. Текущие точки не изменены — обновите страницу.",
		};
	}

	ctx.drawImage(img, 0, 0, canvasW, canvasH);
	let imageData: ImageData;
	try {
		imageData = ctx.getImageData(0, 0, canvasW, canvasH);
	} catch (err: unknown) {
		clientLogger.warn("[cephContourAutoAlign] Unable to read canvas pixels (CORS or security restriction)", err, {
			module: "CephContourAutoAlign",
		});
		return {
			ok: false,
			code: "invalid_frame",
			messageRu:
				"Не удалось прочитать пиксели снимка для контурного поиска. Текущие точки не изменены — загрузите файл PNG или JPEG с диска.",
		};
	} finally {
		canvas.width = 0;
		canvas.height = 0;
	}

	// Scale any existing manual landmarks into working canvas coordinates for accurate S->N anchoring.
	const sxIn = canvasW / naturalWidth;
	const syIn = canvasH / naturalHeight;
	const scaledExisting: LandmarkMap = {};
	if (options.existingLandmarks) {
		for (const key of ALL_PROPOSED_LANDMARK_KEYS) {
			const pt = options.existingLandmarks[key];
			if (isFinitePoint(pt)) {
				scaledExisting[key] = { x: pt.x * sxIn, y: pt.y * syIn };
			}
		}
	}

	const scaledSella = isFinitePoint(options.sellaAnchor)
		? { x: options.sellaAnchor.x * sxIn, y: options.sellaAnchor.y * syIn }
		: undefined;
	const scaledNasion = isFinitePoint(options.nasionAnchor)
		? { x: options.nasionAnchor.x * sxIn, y: options.nasionAnchor.y * syIn }
		: undefined;

	const result = computeContourDraftLandmarks({
		...options,
		image: {
			width: canvasW,
			height: canvasH,
			data: imageData.data,
			channels: 4,
		},
		frameWidth: canvasW,
		frameHeight: canvasH,
		outputWidth: naturalWidth,
		outputHeight: naturalHeight,
		existingLandmarks: scaledExisting,
		...(scaledSella !== undefined ? { sellaAnchor: scaledSella } : {}),
		...(scaledNasion !== undefined ? { nasionAnchor: scaledNasion } : {}),
		...(options.scaleMmPerPixel !== undefined
			? { scaleMmPerPixel: options.scaleMmPerPixel * (naturalWidth / canvasW) }
			: {}),
	});

	if (!result.ok) return result;

	// Preserve exact original coordinates for manually locked/existing landmarks (zero rounding drift).
	const finalLandmarks: LandmarkMap = { ...result.landmarks };
	if (options.existingLandmarks && options.overwriteExisting !== true) {
		for (const key of ALL_PROPOSED_LANDMARK_KEYS) {
			const origPt = options.existingLandmarks[key];
			if (isFinitePoint(origPt)) {
				finalLandmarks[key] = { x: origPt.x, y: origPt.y };
			}
		}
	}
	if (options.existingLandmarks && options.lockedKeys) {
		for (const key of options.lockedKeys) {
			const origPt = options.existingLandmarks[key];
			if (isFinitePoint(origPt)) {
				finalLandmarks[key] = { x: origPt.x, y: origPt.y };
			}
		}
	}

	return {
		...result,
		landmarks: finalLandmarks,
	};
}

/**
 * cephContourAutoAlign.ts — Офлайн-расстановка черновых точек ТРГ по контуру
 * в нормализованном базисе основания черепа `S -> N`.
 *
 * Особенности:
 * - Переиспользует `CANONICAL_3D_CEPH_LANDMARKS`, `projectToSellaNasionBasis`
 *   и `normalizeSagittalContourToSellaNasion` из `research/oraxis_ct_reference/oraxisCleanRoomContracts.ts`.
 * - Переиспользует `evaluateCephLandmarkDoubts` из `./cephQualityAndWhatIf`
 *   и `CLASS_I_NORMAL_LANDMARKS_PRESET` из `../../orthodontics/cephalometricMath`.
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
	  }
	| {
			readonly ok: false;
			readonly code: CephContourAutoAlignErrorCode;
			readonly messageRu: string;
	  };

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

/**
 * Computes deterministic draft cephalometric landmark placement anchored on `S -> N`
 * and verified against local Sobel contour contrast + SSOT `evaluateCephLandmarkDoubts`.
 * Preserves existing/manual points unless `overwriteExisting: true`.
 */
export function computeContourDraftLandmarks(
	options: CephContourAutoAlignOptions,
): CephContourAutoAlignResult {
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
	const facing = options.facing ?? "right";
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

/**
 * bilateralCephTableMath.ts — Pure bilateral cephalometric table engine
 * ("Справа | Слева | Норма | Откл.") across 16 clinical parameters:
 *   - Вертикальные (7): SN–MP (GoMe), OP–FH, Ar–Go–Me, N–ANS, ANS–Me, ANS–Me / N–Me, Jarabak
 *   - Сагиттальные (8): Beta, Wits, N–S–Ar, SNA, SNB, ANB, Go–Pog, S–N
 *   - Мягкие ткани (1): Ls – E-линия
 *
 * Reuses SSOT functions from `cephalometricMath.ts` and `cephQualityAndWhatIf.ts`.
 * Missing landmarks or invalid scale always return `null` (rendered as "—"), never 0 or NaN.
 */

import {
	angle3Points,
	angleBetweenLines,
	calculateCephalometrics,
	distance,
	getRequiredLandmarksForMeasurement,
	projectPointOntoLine,
	type CephalometricAnalysisResult,
	type LandmarkKey,
	type LandmarkMap,
	type Point2D,
} from "../../orthodontics/cephalometricMath";
import {
	computeJarabakRatio,
	computeSlavicekLowerFaceRatio,
} from "./cephQualityAndWhatIf";

/** Standard `LandmarkMap` plus optional Condylion (`Co`) needed strictly for Baik & Ververidou Beta angle. */
export type BilateralCephLandmarkMap = LandmarkMap & {
	readonly Co?: Point2D | undefined;
};

export type BilateralCephCategoryId = "vertical" | "sagittal" | "soft_tissue";

export type BilateralCephUnit = "°" | "мм" | "%";

export type BilateralCephStatus =
	| "normal"
	| "deviation_high"
	| "deviation_low"
	| "unmeasured";

export type BilateralCephFormulaSource =
	| "calculateCephalometrics"
	| "computeSlavicekLowerFaceRatio"
	| "computeJarabakRatio"
	| "direct";

export interface BilateralCephRow {
	readonly id: string;
	readonly label: string;
	readonly category: BilateralCephCategoryId;
	readonly unit: BilateralCephUnit;
	readonly normMin: number;
	readonly normMax: number;
	readonly normCenter: number;
	readonly normText: string;
	readonly rightValue: number | null;
	readonly leftValue: number | null;
	/** Signed deviation from `normCenter` for the right (or single) side. */
	readonly rightDeviation: number | null;
	/** Signed deviation from `normCenter` for the left side. */
	readonly leftDeviation: number | null;
	/** Absolute `|rightValue - leftValue|` asymmetry when both sides are measured. */
	readonly asymmetryDelta: number | null;
	readonly statusRight: BilateralCephStatus;
	readonly statusLeft: BilateralCephStatus;
	readonly missingRightKeys: readonly string[];
	readonly missingLeftKeys: readonly string[];
	readonly source: BilateralCephFormulaSource;
}

export interface BilateralCephGroup {
	readonly id: BilateralCephCategoryId;
	readonly titleRu: string;
	readonly rows: readonly BilateralCephRow[];
}

export interface BilateralCephTableModel {
	readonly groups: readonly BilateralCephGroup[];
	readonly rows: readonly BilateralCephRow[];
	readonly hasRightSide: boolean;
	readonly hasLeftSide: boolean;
	readonly isBilateral: boolean;
	readonly scaleValid: boolean;
}

export interface BuildBilateralCephTableOptions {
	readonly landmarks?: BilateralCephLandmarkMap | undefined;
	readonly rightLandmarks?: BilateralCephLandmarkMap | undefined;
	readonly leftLandmarks?: BilateralCephLandmarkMap | undefined;
	readonly scaleMmPerPixel?: number | undefined;
}

const KNOWN_LANDMARK_KEYS: readonly LandmarkKey[] = [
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

interface RowSpec {
	readonly id: string;
	readonly label: string;
	readonly category: BilateralCephCategoryId;
	readonly unit: BilateralCephUnit;
	readonly normMin: number;
	readonly normMax: number;
	readonly normCenter: number;
	readonly normText: string;
	readonly source: BilateralCephFormulaSource;
	readonly compute: (ctx: SideEvaluationContext) => number | null;
	readonly getMissingKeys: (map: BilateralCephLandmarkMap | null) => readonly string[];
}

interface SideEvaluationContext {
	readonly map: BilateralCephLandmarkMap;
	readonly analysis: CephalometricAnalysisResult;
	readonly scaleMmPerPixel: number;
	readonly scaleValid: boolean;
}

function isFinitePoint(pt: Point2D | undefined): pt is Point2D {
	return Boolean(pt && Number.isFinite(pt.x) && Number.isFinite(pt.y));
}

function roundOneDecimal(value: number): number {
	const rounded = Number(value.toFixed(1));
	return Object.is(rounded, -0) ? 0 : rounded;
}

function sanitizeLandmarks(input: BilateralCephLandmarkMap | undefined): BilateralCephLandmarkMap | null {
	if (!input) return null;
	const clean: BilateralCephLandmarkMap = {};
	let count = 0;
	for (const key of KNOWN_LANDMARK_KEYS) {
		const pt = input[key];
		if (isFinitePoint(pt)) {
			clean[key] = { x: pt.x, y: pt.y };
			count += 1;
		}
	}
	if (isFinitePoint(input.Co)) {
		return { ...clean, Co: { x: input.Co.x, y: input.Co.y } };
	}
	return count > 0 ? clean : null;
}

function hasAnyFiniteLandmark(input: BilateralCephLandmarkMap | undefined): boolean {
	if (!input) return false;
	for (const key of KNOWN_LANDMARK_KEYS) {
		if (isFinitePoint(input[key])) return true;
	}
	return isFinitePoint(input.Co);
}

function missingStandardKeys(
	map: BilateralCephLandmarkMap | null,
	required: readonly string[],
): readonly string[] {
	if (!map) return required;
	const missing: string[] = [];
	for (const key of required) {
		if (key === "Co") {
			if (!isFinitePoint(map.Co)) missing.push("Co");
		} else if (key === "Pog_prime") {
			if (!isFinitePoint(map.Pog_prime) && !isFinitePoint(map.Pog)) {
				missing.push("Pog'");
			}
		} else {
			const pt = Reflect.get(map, key);
			if (!pt || typeof pt !== "object" || !("x" in pt) || !("y" in pt) || !isFinitePoint(pt)) {
				missing.push(key);
			}
		}
	}
	return missing;
}

function readMeasuredValue(
	analysis: CephalometricAnalysisResult,
	id: string,
	requireValidScale: boolean,
	scaleValid: boolean,
): number | null {
	if (requireValidScale && !scaleValid) return null;
	const found = analysis.measurements.find((m) => m.id === id);
	if (!found || found.status === "unmeasured") return null;
	if (found.value === null || !Number.isFinite(found.value)) return null;
	return roundOneDecimal(found.value);
}

function computeDistanceMm(
	a: Point2D | undefined,
	b: Point2D | undefined,
	scaleMmPerPixel: number,
	scaleValid: boolean,
): number | null {
	if (!scaleValid || !isFinitePoint(a) || !isFinitePoint(b)) return null;
	const px = distance(a, b);
	if (!Number.isFinite(px) || px <= 1e-6) return null;
	const mm = px * scaleMmPerPixel;
	return Number.isFinite(mm) ? roundOneDecimal(mm) : null;
}

function computeLineAngleDeg(
	a1: Point2D | undefined,
	a2: Point2D | undefined,
	b1: Point2D | undefined,
	b2: Point2D | undefined,
): number | null {
	if (!isFinitePoint(a1) || !isFinitePoint(a2) || !isFinitePoint(b1) || !isFinitePoint(b2)) {
		return null;
	}
	if (distance(a1, a2) <= 1e-6 || distance(b1, b2) <= 1e-6) return null;
	const deg = angleBetweenLines(a1, a2, b1, b2);
	return Number.isFinite(deg) ? roundOneDecimal(deg) : null;
}

function computeVertexAngleDeg(
	p1: Point2D | undefined,
	vertex: Point2D | undefined,
	p2: Point2D | undefined,
): number | null {
	if (!isFinitePoint(p1) || !isFinitePoint(vertex) || !isFinitePoint(p2)) {
		return null;
	}
	if (distance(vertex, p1) <= 1e-6 || distance(vertex, p2) <= 1e-6) return null;
	const deg = angle3Points(p1, vertex, p2);
	return Number.isFinite(deg) ? roundOneDecimal(deg) : null;
}

/**
 * Baik & Ververidou (2004) Beta angle:
 * Angle between line A–B and the perpendicular dropped from point A onto line Co–B.
 * Norm: 27°–35° (Class I), <27° (Class II), >35° (Class III).
 */
function computeBaikBetaAngle(map: BilateralCephLandmarkMap): number | null {
	const Co = map.Co;
	const A = map.A;
	const B = map.B;
	if (!isFinitePoint(Co) || !isFinitePoint(A) || !isFinitePoint(B)) return null;
	if (distance(Co, B) <= 1e-6 || distance(A, B) <= 1e-6) return null;
	const aProj = projectPointOntoLine(A, Co, B);
	if (!isFinitePoint(aProj) || distance(A, aProj) <= 1e-6) return null;
	const deg = angle3Points(aProj, A, B);
	return Number.isFinite(deg) ? roundOneDecimal(deg) : null;
}

function resolveStatus(value: number | null, normMin: number, normMax: number): BilateralCephStatus {
	if (value === null || !Number.isFinite(value)) return "unmeasured";
	if (value > normMax) return "deviation_high";
	if (value < normMin) return "deviation_low";
	return "normal";
}

function resolveDeviation(value: number | null, normCenter: number): number | null {
	if (value === null || !Number.isFinite(value)) return null;
	return roundOneDecimal(value - normCenter);
}

const BILATERAL_ROW_SPECS: readonly RowSpec[] = [
	// ── Вертикальные (7) ──
	{
		id: "sn_mp_gome",
		label: "SN–MP (GoMe)",
		category: "vertical",
		unit: "°",
		normMin: 28,
		normMax: 36,
		normCenter: 32,
		normText: "28–36°",
		source: "direct",
		compute: ({ map }) => computeLineAngleDeg(map.S, map.N, map.Go, map.Me),
		getMissingKeys: (map) => missingStandardKeys(map, ["S", "N", "Go", "Me"]),
	},
	{
		id: "op_fh",
		label: "OP–FH",
		category: "vertical",
		unit: "°",
		normMin: 5.5,
		normMax: 13.1,
		normCenter: 9.3,
		normText: "5.5–13.1°",
		source: "calculateCephalometrics",
		compute: ({ analysis, scaleValid }) => readMeasuredValue(analysis, "Downs-CantOP", false, scaleValid),
		getMissingKeys: (map) => missingStandardKeys(map, getRequiredLandmarksForMeasurement("Downs-CantOP")),
	},
	{
		id: "gonial_ar_go_me",
		label: "Гониальный угол Ar–Go–Me",
		category: "vertical",
		unit: "°",
		normMin: 122,
		normMax: 134,
		normCenter: 128,
		normText: "122–134°",
		source: "direct",
		compute: ({ map }) => computeVertexAngleDeg(map.Ar, map.Go, map.Me),
		getMissingKeys: (map) => missingStandardKeys(map, ["Ar", "Go", "Me"]),
	},
	{
		id: "n_ans",
		label: "N–ANS",
		category: "vertical",
		unit: "мм",
		normMin: 50,
		normMax: 56,
		normCenter: 53,
		normText: "50–56 мм",
		source: "direct",
		compute: ({ map, scaleMmPerPixel, scaleValid }) => computeDistanceMm(map.N, map.ANS, scaleMmPerPixel, scaleValid),
		getMissingKeys: (map) => missingStandardKeys(map, ["N", "ANS"]),
	},
	{
		id: "ans_me",
		label: "ANS–Me",
		category: "vertical",
		unit: "мм",
		normMin: 62,
		normMax: 72,
		normCenter: 67,
		normText: "62–72 мм",
		source: "direct",
		compute: ({ map, scaleMmPerPixel, scaleValid }) => computeDistanceMm(map.ANS, map.Me, scaleMmPerPixel, scaleValid),
		getMissingKeys: (map) => missingStandardKeys(map, ["ANS", "Me"]),
	},
	{
		id: "ans_me_to_n_me",
		label: "ANS–Me / N–Me",
		category: "vertical",
		unit: "%",
		normMin: 53,
		normMax: 57,
		normCenter: 55,
		normText: "53–57%",
		source: "computeSlavicekLowerFaceRatio",
		compute: ({ map }) => {
			const result = computeSlavicekLowerFaceRatio(map);
			return result && Number.isFinite(result.ratioPercent) ? roundOneDecimal(result.ratioPercent) : null;
		},
		getMissingKeys: (map) => missingStandardKeys(map, ["ANS", "Me", "N"]),
	},
	{
		id: "jarabak_ratio",
		label: "Индекс Jarabak S–Go/N–Me",
		category: "vertical",
		unit: "%",
		normMin: 62,
		normMax: 65,
		normCenter: 63.5,
		normText: "62–65%",
		source: "computeJarabakRatio",
		compute: ({ map }) => {
			const result = computeJarabakRatio(map);
			return result && Number.isFinite(result.ratioPercent) ? roundOneDecimal(result.ratioPercent) : null;
		},
		getMissingKeys: (map) => missingStandardKeys(map, ["S", "Go", "N", "Me"]),
	},

	// ── Сагиттальные (8) ──
	{
		id: "beta_angle",
		label: "Beta",
		category: "sagittal",
		unit: "°",
		normMin: 27,
		normMax: 35,
		normCenter: 31,
		normText: "27–35°",
		source: "direct",
		compute: ({ map }) => computeBaikBetaAngle(map),
		getMissingKeys: (map) => missingStandardKeys(map, ["Co", "A", "B"]),
	},
	{
		id: "wits",
		label: "Wits",
		category: "sagittal",
		unit: "мм",
		normMin: -1,
		normMax: 1,
		normCenter: 0,
		normText: "-1…+1 мм",
		source: "calculateCephalometrics",
		compute: ({ analysis, scaleValid }) => readMeasuredValue(analysis, "Wits", true, scaleValid),
		getMissingKeys: (map) => missingStandardKeys(map, getRequiredLandmarksForMeasurement("Wits")),
	},
	{
		id: "saddle_n_s_ar",
		label: "Седловидный угол N–S–Ar",
		category: "sagittal",
		unit: "°",
		normMin: 118,
		normMax: 128,
		normCenter: 123,
		normText: "118–128°",
		source: "direct",
		compute: ({ map }) => computeVertexAngleDeg(map.N, map.S, map.Ar),
		getMissingKeys: (map) => missingStandardKeys(map, ["N", "S", "Ar"]),
	},
	{
		id: "sna",
		label: "SNA",
		category: "sagittal",
		unit: "°",
		normMin: 80,
		normMax: 84,
		normCenter: 82,
		normText: "80–84°",
		source: "calculateCephalometrics",
		compute: ({ analysis, scaleValid }) => readMeasuredValue(analysis, "SNA", false, scaleValid),
		getMissingKeys: (map) => missingStandardKeys(map, getRequiredLandmarksForMeasurement("SNA")),
	},
	{
		id: "snb",
		label: "SNB",
		category: "sagittal",
		unit: "°",
		normMin: 78,
		normMax: 82,
		normCenter: 80,
		normText: "78–82°",
		source: "calculateCephalometrics",
		compute: ({ analysis, scaleValid }) => readMeasuredValue(analysis, "SNB", false, scaleValid),
		getMissingKeys: (map) => missingStandardKeys(map, getRequiredLandmarksForMeasurement("SNB")),
	},
	{
		id: "anb",
		label: "ANB",
		category: "sagittal",
		unit: "°",
		normMin: 0,
		normMax: 4,
		normCenter: 2,
		normText: "0–4°",
		source: "calculateCephalometrics",
		compute: ({ analysis, scaleValid }) => readMeasuredValue(analysis, "ANB", false, scaleValid),
		getMissingKeys: (map) => missingStandardKeys(map, getRequiredLandmarksForMeasurement("ANB")),
	},
	{
		id: "go_pog",
		label: "Длина тела н/ч Go–Pog",
		category: "sagittal",
		unit: "мм",
		normMin: 71,
		normMax: 79,
		normCenter: 75,
		normText: "71–79 мм",
		source: "direct",
		compute: ({ map, scaleMmPerPixel, scaleValid }) => computeDistanceMm(map.Go, map.Pog, scaleMmPerPixel, scaleValid),
		getMissingKeys: (map) => missingStandardKeys(map, ["Go", "Pog"]),
	},
	{
		id: "sn_len",
		label: "S–N",
		category: "sagittal",
		unit: "мм",
		normMin: 68,
		normMax: 74,
		normCenter: 71,
		normText: "68–74 мм",
		source: "direct",
		compute: ({ map, scaleMmPerPixel, scaleValid }) => computeDistanceMm(map.S, map.N, scaleMmPerPixel, scaleValid),
		getMissingKeys: (map) => missingStandardKeys(map, ["S", "N"]),
	},

	// ── Мягкие ткани (1) ──
	{
		id: "ls_e_line",
		label: "Ls – E-линия",
		category: "soft_tissue",
		unit: "мм",
		normMin: -6,
		normMax: -2,
		normCenter: -4,
		normText: "-6…-2 мм",
		source: "calculateCephalometrics",
		compute: ({ analysis, scaleValid }) => readMeasuredValue(analysis, "Ricketts-E-Ls", true, scaleValid),
		getMissingKeys: (map) => missingStandardKeys(map, getRequiredLandmarksForMeasurement("Ricketts-E-Ls")),
	},
];

const GROUP_TITLES_RU: Readonly<Record<BilateralCephCategoryId, string>> = {
	vertical: "Вертикальные",
	sagittal: "Сагиттальные",
	soft_tissue: "Мягкие ткани",
};

const GROUP_ORDER: readonly BilateralCephCategoryId[] = [
	"vertical",
	"sagittal",
	"soft_tissue",
];

function createSideContext(
	map: BilateralCephLandmarkMap | null,
	effectiveScale: number,
	scaleValid: boolean,
): SideEvaluationContext | null {
	if (!map) return null;
	// Pass safe scale to calculateCephalometrics for angular metrics; linear metrics are gated by `scaleValid`.
	const analysis = calculateCephalometrics(map, effectiveScale);
	return { map, analysis, scaleMmPerPixel: effectiveScale, scaleValid };
}

/**
 * Builds the 16-row bilateral cephalometric comparison model.
 * - Linear measurements (`мм`) strictly require `scaleMmPerPixel > 0`; without calibration they return `null` ("—").
 * - If both `rightLandmarks` and `leftLandmarks` are provided: computes each side independently (`isBilateral: true`).
 * - If only one side (or single `landmarks`) is provided: never fabricates the missing side (`null` -> "—").
 */
export function buildBilateralCephTable(
	options: BuildBilateralCephTableOptions,
): BilateralCephTableModel {
	const rawScale = options.scaleMmPerPixel;
	const scaleValid =
		rawScale !== undefined && Number.isFinite(rawScale) && rawScale > 0;
	// Angular metrics in calculateCephalometrics ignore scale; linear metrics are strictly gated by `scaleValid`.
	const effectiveScale = scaleValid ? rawScale : 1;

	const explicitRight = options.rightLandmarks !== undefined && hasAnyFiniteLandmark(options.rightLandmarks);
	const explicitLeft = options.leftLandmarks !== undefined && hasAnyFiniteLandmark(options.leftLandmarks);

	let rightMap: BilateralCephLandmarkMap | null = null;
	let leftMap: BilateralCephLandmarkMap | null = null;

	if (explicitRight || explicitLeft) {
		rightMap = explicitRight ? sanitizeLandmarks(options.rightLandmarks) : null;
		leftMap = explicitLeft ? sanitizeLandmarks(options.leftLandmarks) : null;
	} else if (options.landmarks && hasAnyFiniteLandmark(options.landmarks)) {
		rightMap = sanitizeLandmarks(options.landmarks);
		leftMap = null;
	}

	const rightCtx = createSideContext(rightMap, effectiveScale, scaleValid);
	const leftCtx = createSideContext(leftMap, effectiveScale, scaleValid);

	const rows: BilateralCephRow[] = BILATERAL_ROW_SPECS.map((spec) => {
		const rightValue = rightCtx ? spec.compute(rightCtx) : null;
		const leftValue = leftCtx ? spec.compute(leftCtx) : null;
		const asymmetryDelta =
			rightValue !== null && leftValue !== null
				? roundOneDecimal(Math.abs(rightValue - leftValue))
				: null;

		return {
			id: spec.id,
			label: spec.label,
			category: spec.category,
			unit: spec.unit,
			normMin: spec.normMin,
			normMax: spec.normMax,
			normCenter: spec.normCenter,
			normText: spec.normText,
			rightValue,
			leftValue,
			rightDeviation: resolveDeviation(rightValue, spec.normCenter),
			leftDeviation: resolveDeviation(leftValue, spec.normCenter),
			asymmetryDelta,
			statusRight: resolveStatus(rightValue, spec.normMin, spec.normMax),
			statusLeft: resolveStatus(leftValue, spec.normMin, spec.normMax),
			missingRightKeys: rightValue === null ? spec.getMissingKeys(rightMap) : [],
			missingLeftKeys: leftValue === null ? spec.getMissingKeys(leftMap) : [],
			source: spec.source,
		};
	});

	const groups: BilateralCephGroup[] = GROUP_ORDER.map((id) => ({
		id,
		titleRu: GROUP_TITLES_RU[id],
		rows: rows.filter((row) => row.category === id),
	}));

	const hasRightSide = rightMap !== null;
	const hasLeftSide = leftMap !== null;

	return {
		groups,
		rows,
		hasRightSide,
		hasLeftSide,
		isBilateral: hasRightSide && hasLeftSide,
		scaleValid,
	};
}

export function formatBilateralValue(
	value: number | null,
	unit: BilateralCephUnit,
): string {
	if (value === null || !Number.isFinite(value)) return "—";
	const safe = Object.is(value, -0) ? 0 : value;
	const suffix = unit === "мм" ? " мм" : unit;
	return `${safe.toFixed(1)}${suffix}`;
}

export function formatBilateralDeviation(
	deviation: number | null,
	unit: BilateralCephUnit,
): string {
	if (deviation === null || !Number.isFinite(deviation)) return "—";
	const safe = Object.is(deviation, -0) ? 0 : deviation;
	const sign = safe > 0 ? "+" : "";
	const suffix = unit === "мм" ? " мм" : unit;
	return `${sign}${safe.toFixed(1)}${suffix}`;
}

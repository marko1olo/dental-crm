/**
 * cbctDualStreamContracts.ts — Schemas, frame role splitter, FOV scope normalizer,
 * Pass A output parser (reusing cbctVlmSanityGuard SSOT), deterministic discrepancy
 * comparator, and narrow Judge prompt builder.
 *
 * Strictly advisory (MINE-10), zero DB/network/UI deps, zero hardcoded models/brands/prices.
 */

import { z } from "zod";
import {
	cbctJawGeometryClassSchema,
	expandEdentulousZoneFdi,
	type CbctCoordRefFrame,
	type CbctVlmSanityFlag,
	type OpgMultimodalBatchRequestV1,
	type OpgMultimodalFrameV1,
	type ScoutDetectedTooth,
} from "@dental/shared";
import {
	buildEffectiveSanityPayload,
	type GuardedCoordRefToothEntry,
	type GuardedEdentulousZoneEntry,
} from "./opgPassAPromptAndSanity.js";
import { scrubForbiddenMeasurementsFromText, type PassCsResult } from "./opgPassCsPrompt.js";
import { sanitizeVisionClinicalText } from "./visionTypes.js";

const CROSS_SECTION_VIEW_ID = "V3_CROSS_SECTIONS" as const;
const GAP_POINT_HALF_WIDTH_NORM = 45;
const GAP_MATCH_IOU_THRESHOLD = 0.35;
const P1_X_MATCH_TOLERANCE_NORM = 60;
const MAX_JUDGE_ZONES = 12;

export const detectedFovScopeSchema = z.enum([...cbctJawGeometryClassSchema.options, "uncertain"]);
export type DetectedFovScope = z.infer<typeof detectedFovScopeSchema>;

const FOV_SCOPE_ALIASES: Readonly<Record<string, DetectedFovScope>> = {
	hemi_left: "hemi_jaw_left",
	hemi_right: "hemi_jaw_right",
	both_jaws: "full_both_jaws",
};

export const dualStreamRoleSchema = z.enum(["primary", "cross_check"]);
export type DualStreamRole = z.infer<typeof dualStreamRoleSchema>;

export const dualStreamAgreementLevelSchema = z.enum([
	"unanimous",
	"consensus_with_review",
	"judge_resolved",
	"single_stream_degraded",
	"unresolved_conflict",
	"both_streams_failed",
]);
export type DualStreamAgreementLevel = z.infer<typeof dualStreamAgreementLevelSchema>;

export const dualStreamWarningEventSchema = z.object({
	event: z.enum([
		"stream_failed",
		"stream_parse_failed",
		"pass_cs_failed",
		"pass_cs_parse_failed",
		"judge_failed",
		"judge_parse_failed",
		"fov_scope_normalized",
	]),
	streamRole: z.enum(["primary", "cross_check", "pass_cs", "judge"]),
	message: z.string(),
	errorName: z.string().optional(),
});
export type DualStreamWarningEvent = z.infer<typeof dualStreamWarningEventSchema>;

export interface ToothCountByHalf {
	readonly q1: number;
	readonly q2: number;
	readonly q3: number;
	readonly q4: number;
}

export type StreamJaw = "maxilla" | "mandible" | "unknown";
export type StreamXSide = "right" | "left" | "midline" | "unknown";

export interface NormalizedEdentulousGap {
	readonly zoneLabel: string;
	readonly jaw: StreamJaw;
	readonly xSide: StreamXSide;
	readonly xStartNorm: number | null;
	readonly xEndNorm: number | null;
	readonly fdiCodes: readonly number[];
}

export interface NormalizedP1Finding {
	readonly kind: string;
	readonly fdiCode: number | null;
	readonly jaw: StreamJaw;
	readonly xSide: StreamXSide;
	readonly xNorm: number | null;
	readonly noteRu: string | null;
}

export interface ParsedDualStreamOutput {
	readonly detectedFovScope: DetectedFovScope;
	readonly rawFovScope: string | null;
	readonly fovScopeWasNormalized: boolean;
	readonly toothCountByHalf: ToothCountByHalf | null;
	readonly edentulousGaps: readonly NormalizedEdentulousGap[];
	readonly p1Findings: readonly NormalizedP1Finding[];
	readonly teeth: readonly ScoutDetectedTooth[];
	readonly edentulousZonesRu: readonly string[];
	readonly edentulousZonesStructured: readonly GuardedEdentulousZoneEntry[];
	readonly clinicalSummaryRu: string;
	readonly sanityFlags: readonly CbctVlmSanityFlag[];
	readonly sanityNotesRu: readonly string[];
	readonly needsDoctorReview: boolean;
	readonly hasSevereSanityFlag: boolean;
	readonly invalidCoordScale: boolean;
	readonly coordScaleNormalized: boolean;
	readonly coordRefFrameByViewId: Record<string, CbctCoordRefFrame>;
	readonly coordRefFramesByTooth: readonly GuardedCoordRefToothEntry[];
	readonly coordRefFrameWarningsRu: readonly string[];
	readonly hasCoordRefFrameMismatch: boolean;
	readonly rawPass2Modules: unknown;
	readonly warningsRu: readonly string[];
}

export type StreamDiscrepancyKind =
	| "fov_scope_mismatch"
	| "tooth_count_delta_1"
	| "tooth_count_mismatch"
	| "tooth_count_missing_side"
	| "edentulous_gap_mismatch"
	| "p1_finding_mismatch";

export interface StreamDiscrepancy {
	readonly kind: StreamDiscrepancyKind;
	readonly severity: "minor_review" | "major_conflict";
	readonly zoneKey: string;
	readonly requiresJudge: boolean;
	readonly primaryValue: string;
	readonly crossCheckValue: string;
	readonly descriptionRu: string;
}

export interface StreamDiscrepancyReport {
	readonly discrepancies: readonly StreamDiscrepancy[];
	readonly majorConflicts: readonly StreamDiscrepancy[];
	readonly minorReviews: readonly StreamDiscrepancy[];
	readonly hasMajorConflict: boolean;
	readonly hasAnyDiscrepancy: boolean;
}

export interface DualStreamPassCallInput {
	readonly streamRole: DualStreamRole;
	readonly prompt: string;
	readonly frames: readonly OpgMultimodalFrameV1[];
	readonly signal: AbortSignal;
}

export interface DualStreamPassCsCallInput {
	readonly prompt: string;
	readonly frames: readonly OpgMultimodalFrameV1[];
	readonly signal: AbortSignal;
}

export interface DualStreamJudgeCallInput {
	readonly prompt: string;
	readonly discrepancies: readonly StreamDiscrepancy[];
	readonly disputedZones: readonly string[];
	readonly signal: AbortSignal;
}

export interface DualStreamCallResult {
	readonly rawJsonText: string;
	readonly provider: string;
	readonly model: string;
	readonly promptTokens: number;
	readonly completionTokens: number;
	readonly isLocal: boolean;
}

export interface DualStreamConsensusDeps {
	readonly invokePassFn: (input: DualStreamPassCallInput) => Promise<DualStreamCallResult>;
	readonly invokePassCsFn?: ((input: DualStreamPassCsCallInput) => Promise<DualStreamCallResult>) | undefined;
	readonly invokeJudgeFn?: ((input: DualStreamJudgeCallInput) => Promise<DualStreamCallResult>) | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly streamTimeoutMs?: number | undefined;
	readonly onLogWarning?: ((entry: DualStreamWarningEvent) => void) | undefined;
}

export interface DualStreamConsensusInput {
	readonly request: OpgMultimodalBatchRequestV1;
}

export interface DualStreamCallTelemetry {
	readonly role: "primary" | "cross_check" | "pass_cs" | "judge";
	readonly provider: string;
	readonly model: string;
	readonly promptTokens: number;
	readonly completionTokens: number;
	readonly isLocal: boolean;
}

export const dualStreamConsensusSummarySchema = z
	.object({
		agreementLevel: dualStreamAgreementLevelSchema,
		judgeInvoked: z.boolean(),
		judgeCalls: z.number().int().min(0).max(1),
		passAFrameCount: z.number().int().min(0),
		crossSectionFrameCount: z.number().int().min(0),
		detectedFovScope: detectedFovScopeSchema,
		discrepancyCount: z.number().int().min(0),
		majorConflictCount: z.number().int().min(0),
		minorReviewCount: z.number().int().min(0),
		degradedStreams: z.array(z.string()).max(4),
		passCsExecuted: z.boolean(),
		passCsNeedsReview: z.boolean(),
		requiresDoctor3dMeasurement: z.literal(true),
	})
	.strict();
export type DualStreamConsensusSummary = z.infer<typeof dualStreamConsensusSummarySchema>;

export interface DualStreamConsensusResult {
	readonly agreementLevel: DualStreamAgreementLevel;
	readonly judgeInvoked: boolean;
	readonly judgeCalls: number;
	readonly passAFrames: readonly OpgMultimodalFrameV1[];
	readonly crossSectionFrames: readonly OpgMultimodalFrameV1[];
	readonly detectedFovScope: DetectedFovScope;
	readonly toothCountByHalf: ToothCountByHalf | null;
	readonly edentulousGaps: readonly NormalizedEdentulousGap[];
	readonly p1Findings: readonly NormalizedP1Finding[];
	readonly detectedTeeth: readonly ScoutDetectedTooth[];
	readonly edentulousZonesRu: readonly string[];
	readonly edentulousZonesStructured: readonly GuardedEdentulousZoneEntry[];
	readonly clinicalSummaryRu: string;
	readonly sanityFlags: readonly CbctVlmSanityFlag[];
	readonly sanityNotesRu: readonly string[];
	readonly needsDoctorReview: boolean;
	readonly hasSevereSanityFlag: boolean;
	readonly invalidCoordScale: boolean;
	readonly coordRefFrameByViewId: Record<string, CbctCoordRefFrame>;
	readonly coordRefFramesByTooth: readonly GuardedCoordRefToothEntry[];
	readonly coordRefFrameWarningsRu: readonly string[];
	readonly hasCoordRefFrameMismatch: boolean;
	readonly rawPass2Modules: unknown;
	readonly discrepancies: readonly StreamDiscrepancy[];
	readonly passCsResult: PassCsResult | null;
	readonly degradedReasonRu: string | null;
	readonly degradedStreams: readonly string[];
	readonly warnings: readonly DualStreamWarningEvent[];
	readonly callTelemetry: readonly DualStreamCallTelemetry[];
	readonly summary: DualStreamConsensusSummary;
	readonly requiresDoctor3dMeasurement: true;
	readonly isAdvisoryOnly: true;
}

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function toFiniteNumber(value: unknown): number | null {
	return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function inferXSideFromXNorm(xNorm: number | null): StreamXSide {
	if (xNorm === null) return "unknown";
	return xNorm < 440 ? "right" : xNorm > 560 ? "left" : "midline";
}

function inferJawAndSideFromFdi(fdiCodes: readonly number[]): { jaw: StreamJaw; xSide: StreamXSide } {
	const first = fdiCodes[0];
	if (first === undefined) return { jaw: "unknown", xSide: "unknown" };
	const q = Math.floor(first / 10);
	return {
		jaw: q === 1 || q === 2 || q === 5 || q === 6 ? "maxilla" : "mandible",
		xSide: q === 1 || q === 4 || q === 5 || q === 8 ? "right" : "left",
	};
}

function normalizeXSideLabel(raw: unknown): StreamXSide | null {
	if (typeof raw !== "string") return null;
	const norm = raw.trim().toLowerCase();
	if (norm === "left" || norm === "patient_left" || norm === "xabove500" || norm === "q2" || norm === "q3") return "left";
	if (norm === "right" || norm === "patient_right" || norm === "xbelow500" || norm === "q1" || norm === "q4") return "right";
	return norm === "midline" || norm === "center" ? "midline" : null;
}

function normalizeJawLabel(raw: unknown): StreamJaw | null {
	if (typeof raw !== "string") return null;
	const norm = raw.trim().toLowerCase();
	return norm === "maxilla" || norm === "upper" ? "maxilla" : norm === "mandible" || norm === "lower" ? "mandible" : null;
}

/** Separates Pass A frames (panoramic/regional/axial/coronal) from Pass CS sheets. */
export function splitFramesByPassRole(frames: readonly OpgMultimodalFrameV1[]): {
	readonly passAFrames: OpgMultimodalFrameV1[];
	readonly crossSectionFrames: OpgMultimodalFrameV1[];
} {
	const passAFrames: OpgMultimodalFrameV1[] = [];
	const crossSectionFrames: OpgMultimodalFrameV1[] = [];
	for (const frame of frames) {
		if (frame.viewId === CROSS_SECTION_VIEW_ID) crossSectionFrames.push(frame);
		else passAFrames.push(frame);
	}
	return { passAFrames, crossSectionFrames };
}

/** Safely coerces `detectedFovScope` to a strict enum; free strings become `"uncertain"`. */
export function normalizeDetectedFovScope(raw: unknown): {
	readonly value: DetectedFovScope;
	readonly wasNormalized: boolean;
	readonly warningRu: string | null;
} {
	if (raw === undefined || raw === null) return { value: "uncertain", wasNormalized: false, warningRu: null };
	if (typeof raw !== "string") {
		return {
			value: "uncertain",
			wasNormalized: true,
			warningRu: "Тип области охвата снимка некорректен — назначено значение «требует уточнения».",
		};
	}
	const trimmed = raw.trim();
	const direct = detectedFovScopeSchema.safeParse(trimmed);
	if (direct.success) return { value: direct.data, wasNormalized: false, warningRu: null };
	const aliased = FOV_SCOPE_ALIASES[trimmed.toLowerCase().replace(/[\s-]+/g, "_")];
	if (aliased !== undefined) {
		return {
			value: aliased,
			wasNormalized: true,
			warningRu: `Область охвата «${trimmed.slice(0, 60)}» приведена к стандартному значению.`,
		};
	}
	return {
		value: "uncertain",
		wasNormalized: true,
		warningRu: `Нестандартное описание области охвата («${trimmed.slice(0, 60)}») переведено в «требует уточнения».`,
	};
}

type LocalScale = "norm_0_1000" | "unit_float_0_1" | "mixed_invalid" | "out_of_range" | "none";

function detectLocalCoordScale(values: readonly number[]): LocalScale {
	if (values.length === 0) return "none";
	if (values.some((v) => !Number.isFinite(v) || v < 0 || v > 1000)) return "out_of_range";
	const hasFrac = values.some((v) => v > 0 && v < 1);
	if (values.every((v) => v >= 0 && v <= 1) && hasFrac) return "unit_float_0_1";
	if (hasFrac && values.some((v) => v > 1)) return "mixed_invalid";
	return "norm_0_1000";
}

export function normalizeGapEntries(
	rawObj: Record<string, unknown>,
	warningsRu: string[],
	teethCoordScale: LocalScale,
): { gaps: NormalizedEdentulousGap[]; invalidScale: boolean; normalizedScale: boolean } {
	const sourceList = Array.isArray(rawObj.edentulousGaps)
		? rawObj.edentulousGaps
		: Array.isArray(rawObj.edentulousZones)
			? rawObj.edentulousZones
			: [];
	if (sourceList.length === 0) return { gaps: [], invalidScale: false, normalizedScale: false };

	const rawCoords: number[] = [];
	for (const item of sourceList) {
		if (!isPlainRecord(item)) continue;
		for (const k of ["xNorm", "xStartNorm", "xEndNorm"] as const) {
			const n = toFiniteNumber(item[k]);
			if (n !== null) rawCoords.push(n);
		}
		if (Array.isArray(item.bboxNorm) && item.bboxNorm.length === 4) {
			const x1 = toFiniteNumber(item.bboxNorm[0]);
			const x2 = toFiniteNumber(item.bboxNorm[2]);
			if (x1 !== null) rawCoords.push(x1);
			if (x2 !== null) rawCoords.push(x2);
		}
	}

	const localScale = detectLocalCoordScale(rawCoords);
	const crossMixed =
		(localScale === "unit_float_0_1" && teethCoordScale === "norm_0_1000") ||
		(localScale === "norm_0_1000" && teethCoordScale === "unit_float_0_1");
	const invalidScale = crossMixed || localScale === "mixed_invalid" || localScale === "out_of_range";
	const normalizedScale = !invalidScale && localScale === "unit_float_0_1";
	const factor = normalizedScale ? 1000 : 1;

	if (normalizedScale) warningsRu.push("Координаты беззубых промежутков переведены из долей 0–1 в шкалу 0–1000.");
	else if (invalidScale) warningsRu.push("В беззубых промежутках обнаружены смешанные или некорректные координаты — сопоставление выполнено без числовых границ.");

	const gaps: NormalizedEdentulousGap[] = [];
	for (const item of sourceList) {
		if (typeof item === "string") {
			const trimmed = item.trim();
			if (!trimmed) continue;
			const expanded = expandEdentulousZoneFdi(trimmed);
			const inferred = inferJawAndSideFromFdi(expanded.fdiCodes);
			gaps.push({
				zoneLabel: trimmed,
				jaw: inferred.jaw,
				xSide: inferred.xSide !== "unknown" ? inferred.xSide : (normalizeXSideLabel(trimmed) ?? "unknown"),
				xStartNorm: null,
				xEndNorm: null,
				fdiCodes: expanded.fdiCodes,
			});
			continue;
		}
		if (!isPlainRecord(item)) continue;
		const zoneLabel =
			typeof item.zoneFdiRange === "string" && item.zoneFdiRange.trim()
				? item.zoneFdiRange.trim()
				: typeof item.zoneLabel === "string" && item.zoneLabel.trim()
					? item.zoneLabel.trim()
					: typeof item.quadrant === "string" && item.quadrant.trim()
						? item.quadrant.trim()
						: "gap";
		const expanded = expandEdentulousZoneFdi(zoneLabel);
		const fdiInferred = inferJawAndSideFromFdi(expanded.fdiCodes);
		let xStartNorm: number | null = null;
		let xEndNorm: number | null = null;
		if (!invalidScale) {
			const xs = toFiniteNumber(item.xStartNorm);
			const xe = toFiniteNumber(item.xEndNorm);
			const xn = toFiniteNumber(item.xNorm);
			if (xs !== null && xe !== null) {
				xStartNorm = Math.round(Math.min(xs, xe) * factor);
				xEndNorm = Math.round(Math.max(xs, xe) * factor);
			} else if (Array.isArray(item.bboxNorm) && item.bboxNorm.length === 4) {
				const x1 = toFiniteNumber(item.bboxNorm[0]);
				const x2 = toFiniteNumber(item.bboxNorm[2]);
				if (x1 !== null && x2 !== null) {
					xStartNorm = Math.round(Math.min(x1, x2) * factor);
					xEndNorm = Math.round(Math.max(x1, x2) * factor);
				}
			} else if (xn !== null) {
				const center = Math.round(xn * factor);
				xStartNorm = Math.max(0, center - GAP_POINT_HALF_WIDTH_NORM);
				xEndNorm = Math.min(1000, center + GAP_POINT_HALF_WIDTH_NORM);
			}
		}
		const centerX = xStartNorm !== null && xEndNorm !== null ? (xStartNorm + xEndNorm) / 2 : null;
		gaps.push({
			zoneLabel,
			jaw: normalizeJawLabel(item.jaw) ?? fdiInferred.jaw,
			xSide: normalizeXSideLabel(item.xSide) ?? normalizeXSideLabel(item.quadrant) ?? (fdiInferred.xSide !== "unknown" ? fdiInferred.xSide : inferXSideFromXNorm(centerX)),
			xStartNorm,
			xEndNorm,
			fdiCodes: expanded.fdiCodes,
		});
	}
	return { gaps, invalidScale, normalizedScale };
}

function normalizeToothCountByHalf(rawObj: Record<string, unknown>, teeth: readonly ScoutDetectedTooth[]): ToothCountByHalf | null {
	if (isPlainRecord(rawObj.toothCountByHalf)) {
		const h = rawObj.toothCountByHalf;
		const q1 = toFiniteNumber(h.q1 ?? h.Q1 ?? h.upperRight);
		const q2 = toFiniteNumber(h.q2 ?? h.Q2 ?? h.upperLeft);
		const q3 = toFiniteNumber(h.q3 ?? h.Q3 ?? h.lowerLeft);
		const q4 = toFiniteNumber(h.q4 ?? h.Q4 ?? h.lowerRight);
		if (q1 !== null && q2 !== null && q3 !== null && q4 !== null) {
			return { q1: Math.round(q1), q2: Math.round(q2), q3: Math.round(q3), q4: Math.round(q4) };
		}
	}
	if (isPlainRecord(rawObj.quadrants)) {
		const qObj = rawObj.quadrants;
		const getQ = (key: string) => (isPlainRecord(qObj[key]) ? toFiniteNumber(qObj[key].declaredCount) : null);
		const q1 = getQ("Q1");
		const q2 = getQ("Q2");
		const q3 = getQ("Q3");
		const q4 = getQ("Q4");
		if (q1 !== null && q2 !== null && q3 !== null && q4 !== null) {
			return { q1: Math.round(q1), q2: Math.round(q2), q3: Math.round(q3), q4: Math.round(q4) };
		}
	}
	if (teeth.length === 0) return null;
	let q1 = 0, q2 = 0, q3 = 0, q4 = 0;
	for (const tooth of teeth) {
		if (tooth.presenceStatus === "missing") continue;
		const q = Math.floor(tooth.fdiCode / 10);
		if (q === 1) q1 += 1;
		else if (q === 2) q2 += 1;
		else if (q === 3) q3 += 1;
		else if (q === 4) q4 += 1;
	}
	return { q1, q2, q3, q4 };
}

export function normalizeP1Findings(
	rawObj: Record<string, unknown>,
	warningsRu: string[],
	teethCoordScale: LocalScale,
): NormalizedP1Finding[] {
	if (!Array.isArray(rawObj.p1Findings)) return [];
	const coords = rawObj.p1Findings.flatMap((item) => (isPlainRecord(item) && toFiniteNumber(item.xNorm) !== null ? [Number(item.xNorm)] : []));
	const localScale = detectLocalCoordScale(coords);
	const factor = localScale === "unit_float_0_1" && teethCoordScale !== "norm_0_1000" ? 1000 : 1;
	const dropX = localScale === "mixed_invalid" || localScale === "out_of_range" || (localScale === "unit_float_0_1" && teethCoordScale === "norm_0_1000");

	const out: NormalizedP1Finding[] = [];
	for (const item of rawObj.p1Findings.slice(0, 40)) {
		if (!isPlainRecord(item)) continue;
		const kind = typeof item.kind === "string" ? item.kind.trim().toLowerCase() : "finding";
		if (!kind) continue;
		const fdiNum = toFiniteNumber(item.fdiCode);
		const fdiCode = fdiNum !== null && Number.isInteger(fdiNum) && fdiNum >= 11 && fdiNum <= 85 ? fdiNum : null;
		const rawX = !dropX ? toFiniteNumber(item.xNorm) : null;
		const xNorm = rawX !== null ? Math.round(rawX * factor) : null;
		const fdiInferred = fdiCode !== null ? inferJawAndSideFromFdi([fdiCode]) : { jaw: "unknown" as StreamJaw, xSide: "unknown" as StreamXSide };
		let noteRu: string | null = null;
		if (typeof item.noteRu === "string" && item.noteRu.trim()) {
			const scrubbed = scrubForbiddenMeasurementsFromText(item.noteRu);
			if (scrubbed.strippedCount > 0) warningsRu.push(`В находке P1 (${kind}) удалены числовые замеры от модели (${scrubbed.strippedCount}).`);
			noteRu = sanitizeVisionClinicalText(scrubbed.text) || null;
		}
		out.push({
			kind,
			fdiCode,
			jaw: normalizeJawLabel(item.jaw) ?? fdiInferred.jaw,
			xSide: normalizeXSideLabel(item.xSide) ?? (fdiInferred.xSide !== "unknown" ? fdiInferred.xSide : inferXSideFromXNorm(xNorm)),
			xNorm,
			noteRu,
		});
	}
	return out;
}

/** Parses one Pass A stream JSON output through the canonical cbctVlmSanityGuard SSOT. */
export function parseDualStreamPassOutput(rawObj: Record<string, unknown>, req: OpgMultimodalBatchRequestV1): ParsedDualStreamOutput | null {
	let effectiveRawObj = rawObj;
	const hasNonEmptyZones = Array.isArray(rawObj.edentulousZones) && rawObj.edentulousZones.length > 0;
	if (!hasNonEmptyZones && Array.isArray(rawObj.edentulousGaps)) {
		const bridgedZones: unknown[] = [];
		for (const item of rawObj.edentulousGaps) {
			if (typeof item === "string") {
				bridgedZones.push(item);
			} else if (isPlainRecord(item) && typeof item.zoneFdiRange === "string" && item.zoneFdiRange.trim().length > 0) {
				bridgedZones.push({
					zoneFdiRange: item.zoneFdiRange,
					...(typeof item.xNorm === "number" ? { xNorm: item.xNorm } : {}),
					...(typeof item.yNorm === "number" ? { yNorm: item.yNorm } : {}),
					...(Array.isArray(item.bboxNorm) ? { bboxNorm: item.bboxNorm } : {}),
					...(typeof item.panelId === "string" ? { panelId: item.panelId } : {}),
					...(typeof item.coordRefFrame === "string" ? { coordRefFrame: item.coordRefFrame } : {}),
				});
			}
		}
		if (bridgedZones.length > 0) effectiveRawObj = { ...rawObj, edentulousZones: bridgedZones };
	}
	const guarded = buildEffectiveSanityPayload(effectiveRawObj, req);
	if (guarded === null) return null;

	const warningsRu: string[] = [];
	const fovNorm = normalizeDetectedFovScope(rawObj.detectedFovScope);
	if (fovNorm.warningRu) warningsRu.push(fovNorm.warningRu);
	const gapRes = normalizeGapEntries(rawObj, warningsRu, guarded.sanityReport.coordScaleDetected);
	const p1Findings = normalizeP1Findings(rawObj, warningsRu, guarded.sanityReport.coordScaleDetected);
	const toothCountByHalf = normalizeToothCountByHalf(rawObj, guarded.teeth);
	const summaryScrubbed = scrubForbiddenMeasurementsFromText(guarded.envelope.clinicalSummaryRu);
	if (summaryScrubbed.strippedCount > 0) warningsRu.push(`Из текстового резюме удалены числовые замеры модели (${summaryScrubbed.strippedCount}).`);

	return {
		detectedFovScope: fovNorm.value,
		rawFovScope: typeof rawObj.detectedFovScope === "string" ? rawObj.detectedFovScope : null,
		fovScopeWasNormalized: fovNorm.wasNormalized,
		toothCountByHalf,
		edentulousGaps: gapRes.gaps,
		p1Findings,
		teeth: guarded.teeth,
		edentulousZonesRu: guarded.envelope.edentulousZonesRu.map((s) => sanitizeVisionClinicalText(s)),
		edentulousZonesStructured: guarded.edentulousZonesStructured,
		clinicalSummaryRu: sanitizeVisionClinicalText(summaryScrubbed.text),
		sanityFlags: [...guarded.sanityReport.flags],
		sanityNotesRu: [...guarded.sanityNotesRu, ...warningsRu],
		needsDoctorReview: guarded.needsDoctorReview || fovNorm.wasNormalized || gapRes.invalidScale || summaryScrubbed.strippedCount > 0,
		hasSevereSanityFlag: guarded.hasSevereFlag,
		invalidCoordScale: guarded.invalidCoordScale || gapRes.invalidScale,
		coordScaleNormalized: guarded.sanityReport.coordScaleNormalized || gapRes.normalizedScale,
		coordRefFrameByViewId: guarded.coordRefFrameByViewId,
		coordRefFramesByTooth: guarded.coordRefFramesByTooth,
		coordRefFrameWarningsRu: guarded.coordRefFrameWarningsRu,
		hasCoordRefFrameMismatch: guarded.hasCoordRefFrameMismatch,
		rawPass2Modules: guarded.rawPass2Modules,
		warningsRu,
	};
}

function gapsMatch(a: NormalizedEdentulousGap, b: NormalizedEdentulousGap): boolean {
	if (a.jaw !== "unknown" && b.jaw !== "unknown" && a.jaw !== b.jaw) return false;
	if (a.xSide !== "unknown" && b.xSide !== "unknown" && a.xSide !== b.xSide) return false;
	if (a.fdiCodes.length > 0 && b.fdiCodes.length > 0) {
		const bSet = new Set(b.fdiCodes);
		if (a.fdiCodes.some((code) => bSet.has(code))) return true;
	}
	if (a.xStartNorm !== null && a.xEndNorm !== null && b.xStartNorm !== null && b.xEndNorm !== null) {
		const inter = Math.max(0, Math.min(a.xEndNorm, b.xEndNorm) - Math.max(a.xStartNorm, b.xStartNorm));
		const union = Math.max(a.xEndNorm, b.xEndNorm) - Math.min(a.xStartNorm, b.xStartNorm);
		return inter > 0 && union > 0 && inter / union >= GAP_MATCH_IOU_THRESHOLD;
	}
	return a.xStartNorm === null && b.xStartNorm === null && a.jaw === b.jaw && a.xSide === b.xSide && a.xSide !== "unknown";
}

function p1FindingsMatch(a: NormalizedP1Finding, b: NormalizedP1Finding): boolean {
	if (a.kind !== b.kind) return false;
	if (a.jaw !== "unknown" && b.jaw !== "unknown" && a.jaw !== b.jaw) return false;
	if (a.xSide !== "unknown" && b.xSide !== "unknown" && a.xSide !== b.xSide) return false;
	if (a.fdiCode !== null && b.fdiCode !== null) return a.fdiCode === b.fdiCode;
	if (a.xNorm !== null && b.xNorm !== null) return Math.abs(a.xNorm - b.xNorm) <= P1_X_MATCH_TOLERANCE_NORM;
	return a.jaw === b.jaw && a.xSide === b.xSide;
}

const formatGap = (g: NormalizedEdentulousGap) =>
	`${g.zoneLabel} (${g.jaw}/${g.xSide}, ${g.xStartNorm !== null && g.xEndNorm !== null ? `x=${g.xStartNorm}..${g.xEndNorm}` : "без координат"})`;

/** Deterministically compares two Pass A stream readouts for consensus or narrow adjudication. */
export function computeStreamDiscrepancies(
	primary: ParsedDualStreamOutput,
	crossCheck: ParsedDualStreamOutput,
): StreamDiscrepancyReport {
	const discrepancies: StreamDiscrepancy[] = [];
	if (primary.detectedFovScope !== crossCheck.detectedFovScope) {
		discrepancies.push({
			kind: "fov_scope_mismatch", severity: "major_conflict", zoneKey: "fov_scope", requiresJudge: true,
			primaryValue: primary.detectedFovScope, crossCheckValue: crossCheck.detectedFovScope,
			descriptionRu: `Расхождение области охвата снимка: ${primary.detectedFovScope} против ${crossCheck.detectedFovScope}.`,
		});
	}
	if (primary.toothCountByHalf && crossCheck.toothCountByHalf) {
		for (const qKey of ["q1", "q2", "q3", "q4"] as const) {
			const c1 = primary.toothCountByHalf[qKey];
			const c2 = crossCheck.toothCountByHalf[qKey];
			const delta = Math.abs(c1 - c2);
			const label = qKey.toUpperCase();
			if (delta === 1) {
				discrepancies.push({ kind: "tooth_count_delta_1", severity: "minor_review", zoneKey: label, requiresJudge: false, primaryValue: String(c1), crossCheckValue: String(c2), descriptionRu: `Разница счёта зубов на 1 в квадранте ${label} (${c1} против ${c2}).` });
			} else if (delta >= 2) {
				discrepancies.push({ kind: "tooth_count_mismatch", severity: "major_conflict", zoneKey: label, requiresJudge: true, primaryValue: String(c1), crossCheckValue: String(c2), descriptionRu: `Расхождение счёта зубов в квадранте ${label} (${c1} против ${c2}).` });
			}
		}
	} else if (primary.toothCountByHalf !== crossCheck.toothCountByHalf) {
		discrepancies.push({ kind: "tooth_count_missing_side", severity: "minor_review", zoneKey: "tooth_count", requiresJudge: false, primaryValue: primary.toothCountByHalf ? "present" : "missing", crossCheckValue: crossCheck.toothCountByHalf ? "present" : "missing", descriptionRu: "Один из потоков не вернул сводный счёт зубов по квадрантам." });
	}

	const matchedGaps = new Set<number>();
	for (const pGap of primary.edentulousGaps) {
		const idx = crossCheck.edentulousGaps.findIndex((c, i) => !matchedGaps.has(i) && gapsMatch(pGap, c));
		if (idx >= 0) matchedGaps.add(idx);
		else discrepancies.push({ kind: "edentulous_gap_mismatch", severity: "major_conflict", zoneKey: `${pGap.zoneLabel}:${pGap.jaw}:${pGap.xSide}`, requiresJudge: true, primaryValue: formatGap(pGap), crossCheckValue: "none", descriptionRu: `Беззубый промежуток ${formatGap(pGap)} отмечен только первым потоком.` });
	}
	crossCheck.edentulousGaps.forEach((cGap, i) => {
		if (!matchedGaps.has(i)) discrepancies.push({ kind: "edentulous_gap_mismatch", severity: "major_conflict", zoneKey: `${cGap.zoneLabel}:${cGap.jaw}:${cGap.xSide}`, requiresJudge: true, primaryValue: "none", crossCheckValue: formatGap(cGap), descriptionRu: `Беззубый промежуток ${formatGap(cGap)} отмечен только вторым потоком.` });
	});

	const matchedP1 = new Set<number>();
	for (const pFind of primary.p1Findings) {
		const idx = crossCheck.p1Findings.findIndex((c, i) => !matchedP1.has(i) && p1FindingsMatch(pFind, c));
		if (idx >= 0) matchedP1.add(idx);
		else discrepancies.push({ kind: "p1_finding_mismatch", severity: "major_conflict", zoneKey: `${pFind.kind}:${pFind.jaw}:${pFind.xSide}`, requiresJudge: true, primaryValue: `${pFind.kind}@${pFind.fdiCode ?? pFind.xNorm ?? "unlocated"}`, crossCheckValue: "none", descriptionRu: `Находка ${pFind.kind} (${pFind.jaw}/${pFind.xSide}) отмечена только первым потоком.` });
	}
	crossCheck.p1Findings.forEach((cFind, i) => {
		if (!matchedP1.has(i)) discrepancies.push({ kind: "p1_finding_mismatch", severity: "major_conflict", zoneKey: `${cFind.kind}:${cFind.jaw}:${cFind.xSide}`, requiresJudge: true, primaryValue: "none", crossCheckValue: `${cFind.kind}@${cFind.fdiCode ?? cFind.xNorm ?? "unlocated"}`, descriptionRu: `Находка ${cFind.kind} (${cFind.jaw}/${cFind.xSide}) отмечена только вторым потоком.` });
	});

	const majorConflicts = discrepancies.filter((d) => d.severity === "major_conflict");
	const minorReviews = discrepancies.filter((d) => d.severity === "minor_review");
	return { discrepancies, majorConflicts, minorReviews, hasMajorConflict: majorConflicts.length > 0, hasAnyDiscrepancy: discrepancies.length > 0 };
}

/** Builds a narrow adjudication prompt strictly limited to disputed zones. */
export function buildDiscrepancyJudgePrompt(params: {
	readonly discrepancies: readonly StreamDiscrepancy[];
	readonly primary: ParsedDualStreamOutput;
	readonly crossCheck: ParsedDualStreamOutput;
	readonly passAFrames: readonly OpgMultimodalFrameV1[];
}): string {
	const disputedLines = params.discrepancies.slice(0, MAX_JUDGE_ZONES).map(
		(d, idx) => `${idx + 1}. [${d.kind}] zone=${d.zoneKey} | streamA=${d.primaryValue} | streamB=${d.crossCheckValue}`,
	);
	return [
		"You are an independent dental radiology adjudicator resolving ONLY the listed discrepancies between two Pass A streams (strictly advisory, zero PII).",
		`Available Pass A views: ${params.passAFrames.map((f) => f.viewId).join(", ") || "none"}.`,
		"Disputed zones to adjudicate (ignore agreed zones):",
		...disputedLines,
		"Rules:",
		"1) Return strictly valid JSON with keys: resolvedFovScope (full_both_jaws | hemi_jaw_left | hemi_jaw_right | maxilla_only | mandible_only | uncertain), resolvedEdentulousGaps (array of { zoneFdiRange, jaw, xSide, xStartNorm?, xEndNorm? } strictly for disputed zones), resolvedP1Findings (optional array of { kind, fdiCode?, jaw, xSide, xNorm?, noteRu? }), resolutionSummaryRu (calm clinical Russian, zero technical/vendor/model jargon, zero prices, zero brands, zero mm/degree measurements), needsDoctorReview (boolean), requiresDoctor3dMeasurement (true).",
		"2) Never output millimeter or angle estimates from the JPEG ruler. Always prefer honest uncertainty (needsDoctorReview: true) when evidence is ambiguous.",
	].join("\n");
}

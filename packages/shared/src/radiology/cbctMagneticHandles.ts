/**
 * ═══════════════════════════════════════════════════════════════════════════
 * CBCT ADAPTIVE MAGNETIC ARCH CONTROL HANDLES (2..5 Handles)
 * ═══════════════════════════════════════════════════════════════════════════
 * Pure deterministic collapse/expand math with jaw-aware Russian labels.
 * Zero DOM/WebGL/ML dependencies, zero scanner hardcoding.
 * ═══════════════════════════════════════════════════════════════════════════
 */

import { z } from "zod";
import type { CbctAnatomicalSpan, CbctFovSizeTier } from "./cbctFovTaxonomy.js";

export const magneticArchRoleSchema = z.enum([
	"right_molar",
	"right_canine",
	"incisal_midline",
	"left_canine",
	"left_molar",
	"segment_start",
	"segment_mid",
	"segment_end",
]);

export type MagneticArchRole = z.infer<typeof magneticArchRoleSchema>;

export const magneticArchControlPointSchema = z.object({
	index: z.number().int().min(0).max(4),
	role: magneticArchRoleSchema,
	label: z.string(),
	xMm: z.number(),
	yMm: z.number(),
});

export type MagneticArchControlPoint = z.infer<typeof magneticArchControlPointSchema>;

export interface MagneticControlPointOptions {
	readonly jawType?: "mandible" | "maxilla" | undefined;
	readonly fovSizeTier?: CbctFovSizeTier | undefined;
	readonly anatomicalSpan?: CbctAnatomicalSpan | undefined;
	readonly isEdentulous?: boolean | undefined;
}

function clampVal(v: number, min: number, max: number): number {
	return v < min ? min : v > max ? max : v;
}

function buildFullArchPointDefs(
	options?: MagneticControlPointOptions,
): ReadonlyArray<{ index: number; anchorIdx: number; role: MagneticArchRole; label: string }> {
	const isMaxilla = options?.jawType === "maxilla";
	const span = options?.anatomicalSpan;
	if (options?.isEdentulous || span === "edentulous_arch") {
		return [
			{ index: 0, anchorIdx: 0, role: "right_molar", label: "Край гребня П" },
			{ index: 1, anchorIdx: 4, role: "right_canine", label: "Боковой сегмент П" },
			{ index: 2, anchorIdx: 7, role: "incisal_midline", label: "Передний центр" },
			{ index: 3, anchorIdx: 11, role: "left_canine", label: "Боковой сегмент Л" },
			{ index: 4, anchorIdx: 15, role: "left_molar", label: "Край гребня Л" },
		];
	}
	if (span === "anterior_segment") {
		return [
			{ index: 0, anchorIdx: 0, role: "right_molar", label: "Край дуги П" },
			{ index: 1, anchorIdx: 4, role: "right_canine", label: "Клык П" },
			{ index: 2, anchorIdx: 7, role: "incisal_midline", label: "Центр резцов" },
			{ index: 3, anchorIdx: 11, role: "left_canine", label: "Клык Л" },
			{ index: 4, anchorIdx: 15, role: "left_molar", label: "Край дуги Л" },
		];
	}
	if (isMaxilla) {
		return [
			{ index: 0, anchorIdx: 0, role: "right_molar", label: "Моляр П (17)" },
			{ index: 1, anchorIdx: 4, role: "right_canine", label: "Клык П (13)" },
			{ index: 2, anchorIdx: 7, role: "incisal_midline", label: "Центр резцов" },
			{ index: 3, anchorIdx: 11, role: "left_canine", label: "Клык Л (23)" },
			{ index: 4, anchorIdx: 15, role: "left_molar", label: "Моляр Л (27)" },
		];
	}
	return [
		{ index: 0, anchorIdx: 0, role: "right_molar", label: "Моляр П (47)" },
		{ index: 1, anchorIdx: 4, role: "right_canine", label: "Клык П (43)" },
		{ index: 2, anchorIdx: 7, role: "incisal_midline", label: "Центр резцов" },
		{ index: 3, anchorIdx: 11, role: "left_canine", label: "Клык Л (33)" },
		{ index: 4, anchorIdx: 15, role: "left_molar", label: "Моляр Л (37)" },
	];
}

/**
 * Collapses an arch polyline down to 2..5 ergonomic magnetic handles matched to real span/tier:
 * - micro_segment_endo / single_tooth -> 2 handles
 * - hemi_left / hemi_right / posterior_segment (non-full-arch) -> 3 handles
 * - full_arch / edentulous_arch / anterior_segment / partial_islands -> 5 handles
 */
export function collapseToAdaptiveMagneticHandles(
	anchors: ReadonlyArray<{ xMm: number; yMm: number }>,
	options?: MagneticControlPointOptions,
): MagneticArchControlPoint[] {
	if (anchors.length === 0) return [];
	const lastIdx = anchors.length - 1;
	const tier = options?.fovSizeTier;
	const span = options?.anatomicalSpan;

	if (tier === "micro_segment_endo" || span === "single_tooth") {
		const a0 = anchors[0];
		const a1 = anchors[lastIdx] ?? a0;
		if (!a0 || !a1) return [];
		return [
			{ index: 0, role: "segment_start", label: "Начало участка", xMm: Number(a0.xMm.toFixed(2)), yMm: Number(a0.yMm.toFixed(2)) },
			{ index: 1, role: "segment_end", label: "Конец участка", xMm: Number(a1.xMm.toFixed(2)), yMm: Number(a1.yMm.toFixed(2)) },
		];
	}

	if (
		span === "hemi_left" ||
		span === "hemi_right" ||
		span === "posterior_segment" ||
		((tier === "quadrant_segment" || tier === "hemi_jaw") && span !== "full_arch")
	) {
		const midIdx = Math.floor(lastIdx * 0.5);
		const a0 = anchors[0];
		const aM = anchors[midIdx] ?? a0;
		const a1 = anchors[lastIdx] ?? aM;
		if (!a0 || !aM || !a1) return [];
		const isHemi = span === "hemi_left" || span === "hemi_right";
		return [
			{ index: 0, role: "segment_start", label: isHemi ? "Дистальный край" : "Начало сегмента", xMm: Number(a0.xMm.toFixed(2)), yMm: Number(a0.yMm.toFixed(2)) },
			{ index: 1, role: "segment_mid", label: "Середина сегмента", xMm: Number(aM.xMm.toFixed(2)), yMm: Number(aM.yMm.toFixed(2)) },
			{ index: 2, role: "segment_end", label: isHemi ? "Передний край" : "Конец сегмента", xMm: Number(a1.xMm.toFixed(2)), yMm: Number(a1.yMm.toFixed(2)) },
		];
	}

	return collapseToMagneticControlPoints(anchors, options);
}

/** Collapses an arch down to 5 magnetic handles (keeps 5-point contract intact for Scout schemas). */
export function collapseToMagneticControlPoints(
	anchors: ReadonlyArray<{ xMm: number; yMm: number }>,
	options?: MagneticControlPointOptions,
): MagneticArchControlPoint[] {
	if (anchors.length === 0) return [];
	const lastIdx = anchors.length - 1;
	const defs = buildFullArchPointDefs(options);
	return defs.map((def) => {
		if (def.role === "incisal_midline" && anchors.length >= 9) {
			const a = anchors[Math.min(7, lastIdx)];
			const b = anchors[Math.min(8, lastIdx)];
			if (a && b) {
				return {
					index: def.index,
					role: def.role,
					label: def.label,
					xMm: Number(((a.xMm + b.xMm) * 0.5).toFixed(2)),
					yMm: Number(((a.yMm + b.yMm) * 0.5).toFixed(2)),
				};
			}
		}
		const ratio = def.anchorIdx / 15;
		const srcIdx = clampVal(Math.round(ratio * lastIdx), 0, lastIdx);
		const pt = anchors[srcIdx] ?? anchors[0];
		return {
			index: def.index,
			role: def.role,
			label: def.label,
			xMm: Number((pt?.xMm ?? 0).toFixed(2)),
			yMm: Number((pt?.yMm ?? 0).toFixed(2)),
		};
	});
}

function catmullRomScalar(p0: number, p1: number, p2: number, p3: number, t: number): number {
	const t2 = t * t;
	const t3 = t2 * t;
	return (
		0.5 *
		(2 * p1 +
			(-p0 + p2) * t +
			(2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
			(-p0 + 3 * p1 - 3 * p2 + p3) * t3)
	);
}

/** Expands 2..5 magnetic control points smoothly back into 16 uniformly spaced arch coordinates. */
export function expandMagneticControlPointsTo16(
	points: ReadonlyArray<{ xMm: number; yMm: number }>,
): Array<{ xMm: number; yMm: number }> {
	const firstPt = points[0];
	if (!firstPt) return [];
	if (points.length === 1) {
		return Array.from({ length: 16 }, () => ({ xMm: firstPt.xMm, yMm: firstPt.yMm }));
	}
	if (points.length === 2) {
		const lastPt = points[1] ?? firstPt;
		return Array.from({ length: 16 }, (_, i) => {
			const t = i / 15;
			return {
				xMm: Number((firstPt.xMm + (lastPt.xMm - firstPt.xMm) * t).toFixed(3)),
				yMm: Number((firstPt.yMm + (lastPt.yMm - firstPt.yMm) * t).toFixed(3)),
			};
		});
	}
	const count = points.length;
	const result: Array<{ xMm: number; yMm: number }> = [];
	const segments = count - 1;
	for (let i = 0; i < 16; i++) {
		const u = (i / 15) * segments;
		const segIdx = Math.min(segments - 1, Math.floor(u));
		const t = u - segIdx;
		const p0 = points[Math.max(0, segIdx - 1)] ?? firstPt;
		const p1 = points[segIdx] ?? firstPt;
		const p2 = points[Math.min(count - 1, segIdx + 1)] ?? p1;
		const p3 = points[Math.min(count - 1, segIdx + 2)] ?? p2;
		result.push({
			xMm: Number(catmullRomScalar(p0.xMm, p1.xMm, p2.xMm, p3.xMm, t).toFixed(3)),
			yMm: Number(catmullRomScalar(p0.yMm, p1.yMm, p2.yMm, p3.yMm, t).toFixed(3)),
		});
	}
	return result;
}

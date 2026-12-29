/**
 * SPDX-License-Identifier: MIT | Copyright (c) 2026 Владислав Фисенко, Юрий Понык (Vladislav Fisenko, Yuri Ponyk)
 * Source: Oraxis CT 0.4.9 (installed copy, license SHA-256 af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5)
 *
 * archToothFdiDp.ts — Dynamic-programming FDI tooth numbering (`number()`) over 16 arch slots.
 *
 * Reuses `ORAXIS_TEETH_ANTHROPOMETRY_MM.WIDE` and `ORAXIS_TEETH_ANTHROPOMETRY_MM.MISSING`
 * from `cbctToothAxisSegmentation.ts` (zero table duplication):
 * - Upper canonical order (right → left): `18..11, 21..28`
 * - Lower canonical order (right → left): `48..41, 31..38`
 * - Asymmetric width mismatch penalties matching Oraxis `0.45 / 0.3 / 2.5 / 1.5`.
 * - Missing penalties: `1=4.0, 2=2.5, 3=4.0, 4=2.0, 5=2.5, 6=3.0, 7=3.0, 8=0.3` (wisdom teeth skip cheaply).
 * - Zero hardcoded tooth counts: handles full dentition, adentia, implants, gaps, and extra/spurious segments.
 * - Explicit duplicate-FDI conflict check and low-confidence margin detection.
 */

import {
	ORAXIS_TEETH_ANTHROPOMETRY_MM,
	type ToothArchKey,
} from "../cbctToothAxisSegmentation";

/** Asymmetric width-deviation penalties from Oraxis `teethaxes.number()`. */
export const ORAXIS_FDI_WIDTH_PENALTIES = {
	under: 0.45,
	over: 0.3,
	strongUnder: 2.5,
	strongOver: 1.5,
} as const;

/** Per-tooth width standard deviations (1..8, mm) from Oraxis `teethpolar.WIDTH_SD`. */
export const ORAXIS_POLAR_WIDTH_SD_MM = [0.9, 0.9, 0.9, 0.9, 0.9, 1.15, 1.2, 1.5] as const;

export const FDI_SKIP_SEGMENT_PENALTY = 9.0;
export const FDI_LOW_CONFIDENCE_MARGIN = 0.75;
export const FDI_POSITION_WEIGHT = 0.14;
export const FDI_GAP_DISCOUNT_FACTOR = 0.38;

export interface FdiNumberingSegmentInput {
	readonly id: number;
	readonly centerArcMm: number;
	readonly widthMdMm: number;
	readonly isImplant?: boolean | undefined;
	readonly isPontic?: boolean | undefined;
	readonly hasLeftGap?: boolean | undefined;
	readonly hasRightGap?: boolean | undefined;
}

export interface FdiNumberingOptions {
	readonly arch: ToothArchKey;
	readonly totalArchLengthMm: number;
	/** Optional arch midline (contact between `11-21` or `41-31`) in arc mm. */
	readonly midlineArcMm?: number | undefined;
	/** Allow right-to-left order reversal if the caller's arch spline runs left → right. */
	readonly reversedArchDirection?: boolean | undefined;
}

export interface FdiNumberedAssignment {
	readonly segmentId: number;
	readonly fdi: number;
	readonly toothNumber: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
	readonly quadrant: 1 | 2 | 3 | 4;
	readonly expectedWidthMm: number;
	readonly measuredWidthMm: number;
	readonly expectedArcMm: number;
	readonly centerArcMm: number;
	readonly widthCost: number;
	readonly positionErrorMm: number;
	readonly confidence: number;
	readonly lowConfidence: boolean;
	readonly conflictDuplicate: boolean;
	readonly warningRu: string | null;
}

export interface FdiNumberingResult {
	readonly arch: ToothArchKey;
	readonly midlineArcMm: number;
	readonly assignments: readonly FdiNumberedAssignment[];
	readonly missingFdis: readonly number[];
	readonly unassignedSegmentIds: readonly number[];
	readonly duplicateFdis: readonly number[];
	readonly totalCost: number;
	readonly warningsRu: readonly string[];
}

export interface CanonicalArchSlot {
	readonly slotIndex: number;
	readonly fdi: number;
	readonly quadrant: 1 | 2 | 3 | 4;
	readonly toothNumber: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
	readonly expectedWidthMm: number;
	readonly missingPenalty: number;
	readonly expectedOffsetFromMidMm: number;
}

/**
 * Builds the 16 canonical permanent tooth slots ordered patient-right → patient-left
 * directly from `ORAXIS_TEETH_ANTHROPOMETRY_MM`.
 */
export function buildCanonicalOraxisArchSlots(arch: ToothArchKey): CanonicalArchSlot[] {
	const rightQuadrant: 1 | 4 = arch === "upper" ? 1 : 4;
	const leftQuadrant: 2 | 3 = arch === "upper" ? 2 : 3;
	const widths = ORAXIS_TEETH_ANTHROPOMETRY_MM.WIDE[arch];
	const missing = ORAXIS_TEETH_ANTHROPOMETRY_MM.MISSING;

	const rightOffsets = new Array<number>(8).fill(0);
	let accumRight = 0;
	for (let t = 1; t <= 8; t++) {
		const w = widths[t - 1] ?? 7.0;
		rightOffsets[8 - t] = -(accumRight + w * 0.5);
		accumRight += w;
	}

	const leftOffsets = new Array<number>(8).fill(0);
	let accumLeft = 0;
	for (let t = 1; t <= 8; t++) {
		const w = widths[t - 1] ?? 7.0;
		leftOffsets[t - 1] = accumLeft + w * 0.5;
		accumLeft += w;
	}

	const rightOrder: readonly (1 | 2 | 3 | 4 | 5 | 6 | 7 | 8)[] = [8, 7, 6, 5, 4, 3, 2, 1];
	const leftOrder: readonly (1 | 2 | 3 | 4 | 5 | 6 | 7 | 8)[] = [1, 2, 3, 4, 5, 6, 7, 8];
	const slots: CanonicalArchSlot[] = [];
	for (let i = 0; i < rightOrder.length; i++) {
		const toothNumber = rightOrder[i] ?? 8;
		slots.push({
			slotIndex: i,
			fdi: rightQuadrant * 10 + toothNumber,
			quadrant: rightQuadrant,
			toothNumber,
			expectedWidthMm: widths[toothNumber - 1] ?? 7.0,
			missingPenalty: missing[toothNumber - 1] ?? 2.5,
			expectedOffsetFromMidMm: rightOffsets[i] ?? 0,
		});
	}
	for (let i = 0; i < leftOrder.length; i++) {
		const toothNumber = leftOrder[i] ?? 1;
		slots.push({
			slotIndex: 8 + i,
			fdi: leftQuadrant * 10 + toothNumber,
			quadrant: leftQuadrant,
			toothNumber,
			expectedWidthMm: widths[toothNumber - 1] ?? 7.0,
			missingPenalty: missing[toothNumber - 1] ?? 2.5,
			expectedOffsetFromMidMm: leftOffsets[i] ?? 0,
		});
	}
	return slots;
}

/**
 * Computes Oraxis asymmetric width mismatch cost using `0.45 / 0.3 / 2.5 / 1.5` weights.
 * Metal implants receive relaxed under-width penalty because fixtures are narrower than crowns.
 */
export function computeFdiWidthMismatchCost(
	measuredWidthMm: number,
	arch: ToothArchKey,
	toothNumber: number,
	isImplant = false,
): number {
	const idx = Math.max(0, Math.min(7, Math.floor(toothNumber) - 1));
	const expected = ORAXIS_TEETH_ANTHROPOMETRY_MM.WIDE[arch][idx] ?? 7.0;
	const safeMeasured = Number.isFinite(measuredWidthMm) && measuredWidthMm > 0 ? measuredWidthMm : expected;
	const diff = safeMeasured - expected;
	const ratio = safeMeasured / Math.max(0.5, expected);

	if (diff < 0) {
		const base = Math.abs(diff) * ORAXIS_FDI_WIDTH_PENALTIES.under;
		if (isImplant) {
			return base * 0.25;
		}
		const severe = ratio < 0.65 ? (0.65 - ratio) * ORAXIS_FDI_WIDTH_PENALTIES.strongUnder * 2.0 : 0;
		return base + severe;
	}
	const base = diff * ORAXIS_FDI_WIDTH_PENALTIES.over;
	const severe = ratio > 1.45 ? (ratio - 1.45) * ORAXIS_FDI_WIDTH_PENALTIES.strongOver * 2.0 : 0;
	return base + severe;
}

/**
 * Estimates the dental arch midline (arc coordinate between central incisors `11-21` or `41-31`).
 */
export function estimateOraxisArchMidlineMm(
	segments: readonly FdiNumberingSegmentInput[],
	totalArchLengthMm: number,
): number {
	const safeLen = Number.isFinite(totalArchLengthMm) && totalArchLengthMm > 0 ? totalArchLengthMm : 100;
	const fallback = safeLen * 0.5;
	if (segments.length < 2) return fallback;

	const sorted = [...segments].sort((a, b) => a.centerArcMm - b.centerArcMm);
	let bestMid = fallback;
	let bestScore = Number.POSITIVE_INFINITY;

	for (let i = 0; i < sorted.length - 1; i++) {
		const left = sorted[i];
		const right = sorted[i + 1];
		if (!left || !right) continue;
		const mid = (left.centerArcMm + right.centerArcMm) * 0.5;
		const distFromArchMid = Math.abs(mid - fallback);
		if (distFromArchMid > 18.0) continue;
		const gap = right.centerArcMm - left.centerArcMm;
		if (gap < 3.0 || gap > 13.0) continue;
		// Prefer symmetric pair widths near the arch midpoint (incisor contact symmetry)
		const symmetry = Math.abs(left.widthMdMm - right.widthMdMm);
		const score = distFromArchMid * 0.9 + symmetry * 1.4 + Math.abs(gap - 6.8) * 0.25;
		if (score < bestScore) {
			bestScore = score;
			bestMid = mid;
		}
	}
	return bestMid;
}

/**
 * Detects duplicate FDI codes across any list of numbered tooth entries (`teethseg.check`).
 */
export function detectDuplicateFdiConflicts(
	entries: readonly { readonly fdi: number }[],
): number[] {
	const counts = new Map<number, number>();
	for (const entry of entries) {
		if (!Number.isInteger(entry.fdi)) continue;
		counts.set(entry.fdi, (counts.get(entry.fdi) ?? 0) + 1);
	}
	const duplicates: number[] = [];
	for (const [fdi, count] of counts) {
		if (count >= 2) duplicates.push(fdi);
	}
	duplicates.sort((a, b) => a - b);
	return duplicates;
}

function solveNumberingDpTable(
	segments: readonly FdiNumberingSegmentInput[],
	slots: readonly CanonicalArchSlot[],
	arch: ToothArchKey,
	midlineArcMm: number,
	forcedMatch?: { readonly segIdx: number; readonly slotIdx: number; readonly forbid: boolean } | undefined,
): {
	totalCost: number;
	matches: Array<{ segIdx: number; slotIdx: number }>;
	skippedSegIndices: number[];
} {
	const M = segments.length;
	const N = slots.length; // 16
	const stride = N + 1;
	const dp = new Float64Array((M + 1) * stride);
	dp.fill(Number.POSITIVE_INFINITY);
	// 0 = MATCH, 1 = SKIP_SLOT, 2 = SKIP_SEGMENT
	const back = new Uint8Array((M + 1) * stride);

	const getSkipSlotCost = (segIdxBefore: number, slot: CanonicalArchSlot): number => {
		const prevSeg = segIdxBefore > 0 ? (segments[segIdxBefore - 1] ?? null) : null;
		const nextSeg = segIdxBefore < M ? (segments[segIdxBefore] ?? null) : null;
		// Only discount missing positions when bordered by an actual inter-run panoramic gap
		// (never reward dropping real matched segments just to inflate spacing).
		const hasActualGap = prevSeg?.hasRightGap === true || nextSeg?.hasLeftGap === true;
		const isOutsideObservedArc =
			(prevSeg === null && nextSeg !== null && (midlineArcMm + slot.expectedOffsetFromMidMm) < nextSeg.centerArcMm - nextSeg.widthMdMm * 0.6) ||
			(nextSeg === null && prevSeg !== null && (midlineArcMm + slot.expectedOffsetFromMidMm) > prevSeg.centerArcMm + prevSeg.widthMdMm * 0.6);
		if (hasActualGap || isOutsideObservedArc) {
			return slot.missingPenalty * FDI_GAP_DISCOUNT_FACTOR;
		}
		return slot.missingPenalty;
	};

	dp[0] = 0;
	for (let j = 1; j <= N; j++) {
		const slot = slots[j - 1];
		if (!slot) continue;
		dp[j] = (dp[j - 1] ?? 0) + getSkipSlotCost(0, slot);
		back[j] = 1;
	}
	for (let i = 1; i <= M; i++) {
		dp[i * stride] = (dp[(i - 1) * stride] ?? 0) + FDI_SKIP_SEGMENT_PENALTY;
		back[i * stride] = 2;
	}

	for (let i = 1; i <= M; i++) {
		const seg = segments[i - 1];
		if (!seg) continue;
		for (let j = 1; j <= N; j++) {
			const slot = slots[j - 1];
			if (!slot) continue;

			// Option 1: SKIP_SLOT (edentulous position)
			let best = (dp[i * stride + (j - 1)] ?? Number.POSITIVE_INFINITY) + getSkipSlotCost(i, slot);
			let move = 1;

			// Option 2: SKIP_SEGMENT (extra / noise / supernumerary segment)
			const skipSegCost = (dp[(i - 1) * stride + j] ?? Number.POSITIVE_INFINITY) + FDI_SKIP_SEGMENT_PENALTY;
			if (skipSegCost < best) {
				best = skipSegCost;
				move = 2;
			}

			// Option 3: MATCH segment i-1 to canonical slot j-1
			const forbidden =
				forcedMatch !== undefined &&
				forcedMatch.forbid &&
				forcedMatch.segIdx === i - 1 &&
				forcedMatch.slotIdx === j - 1;
			if (!forbidden) {
				const expectedArcMm = midlineArcMm + slot.expectedOffsetFromMidMm;
				const widthCost = computeFdiWidthMismatchCost(
					seg.widthMdMm,
					arch,
					slot.toothNumber,
					seg.isImplant === true,
				);
				const posErrMm = Math.abs(seg.centerArcMm - expectedArcMm);
				const posCost = posErrMm * FDI_POSITION_WEIGHT;
				const matchCost = (dp[(i - 1) * stride + (j - 1)] ?? Number.POSITIVE_INFINITY) + widthCost + posCost;
				if (matchCost < best) {
					best = matchCost;
					move = 0;
				}
			}

			dp[i * stride + j] = best;
			back[i * stride + j] = move;
		}
	}

	let ci = M;
	let cj = N;
	const matches: Array<{ segIdx: number; slotIdx: number }> = [];
	const skippedSegIndices: number[] = [];
	while (ci > 0 || cj > 0) {
		const move = back[ci * stride + cj] ?? 1;
		if (move === 0) {
			matches.push({ segIdx: ci - 1, slotIdx: cj - 1 });
			ci--;
			cj--;
		} else if (move === 1) {
			cj--;
		} else {
			skippedSegIndices.push(ci - 1);
			ci--;
		}
	}
	matches.reverse();
	skippedSegIndices.reverse();
	return {
		totalCost: dp[M * stride + N] ?? Number.POSITIVE_INFINITY,
		matches,
		skippedSegIndices,
	};
}

/**
 * Assigns optimal permanent FDI codes (11..28 or 31..48) to detected dental-arch segments
 * using Oraxis `WIDE` + `MISSING` (`8 = 0.3`, `1/3 = 4.0`) dynamic programming.
 */
export function numberArchSegmentsFdiDp(
	segments: readonly FdiNumberingSegmentInput[],
	options: FdiNumberingOptions,
): FdiNumberingResult {
	const arch = options.arch;
	const baseSlots = buildCanonicalOraxisArchSlots(arch);
	const slots = options.reversedArchDirection
		? [...baseSlots].reverse().map((s, idx) => ({
				...s,
				slotIndex: idx,
				expectedOffsetFromMidMm: -s.expectedOffsetFromMidMm,
			}))
		: baseSlots;

	if (segments.length === 0) {
		const fallbackMid = Number.isFinite(options.totalArchLengthMm) && options.totalArchLengthMm > 0
			? options.totalArchLengthMm * 0.5
			: 0;
		return {
			arch,
			midlineArcMm: options.midlineArcMm ?? fallbackMid,
			assignments: [],
			missingFdis: baseSlots.map((s) => s.fdi),
			unassignedSegmentIds: [],
			duplicateFdis: [],
			totalCost: 0,
			warningsRu: ["На дуге не найдено сегментов зубов для нумерации."],
		};
	}

	const sorted = [...segments].sort((a, b) => a.centerArcMm - b.centerArcMm);
	const midlineArcMm =
		options.midlineArcMm !== undefined && Number.isFinite(options.midlineArcMm)
			? options.midlineArcMm
			: estimateOraxisArchMidlineMm(sorted, options.totalArchLengthMm);

	const best = solveNumberingDpTable(sorted, slots, arch, midlineArcMm);
	const matchedSlotSet = new Set<number>();
	const assignments: FdiNumberedAssignment[] = [];
	const warningsSet = new Set<string>();

	for (const match of best.matches) {
		const seg = sorted[match.segIdx];
		const slot = slots[match.slotIdx];
		if (!seg || !slot) continue;
		matchedSlotSet.add(slot.fdi);

		const expectedArcMm = midlineArcMm + slot.expectedOffsetFromMidMm;
		const posErrMm = Math.abs(seg.centerArcMm - expectedArcMm);
		const widthCost = computeFdiWidthMismatchCost(
			seg.widthMdMm,
			arch,
			slot.toothNumber,
			seg.isImplant === true,
		);

		// Margin check against best alternative without this specific assignment
		const alt = solveNumberingDpTable(sorted, slots, arch, midlineArcMm, {
			segIdx: match.segIdx,
			slotIdx: match.slotIdx,
			forbid: true,
		});
		const margin = Number.isFinite(alt.totalCost - best.totalCost)
			? Math.max(0, alt.totalCost - best.totalCost)
			: 2.0;
		const lowConfidence = margin < FDI_LOW_CONFIDENCE_MARGIN || widthCost >= 1.2 || posErrMm > 9.5;
		const confidence = Math.max(
			0.2,
			Math.min(
				0.99,
				0.58 +
					Math.min(0.28, margin * 0.2) -
					Math.min(0.35, widthCost * 0.14) +
					(posErrMm <= 4.0 ? 0.12 : -Math.min(0.28, (posErrMm - 4.0) * 0.03)),
			),
		);
		const warningRu = lowConfidence
			? "Номер под вопросом — проверьте положение зуба на панораме."
			: null;
		if (warningRu) warningsSet.add(warningRu);

		assignments.push({
			segmentId: seg.id,
			fdi: slot.fdi,
			toothNumber: slot.toothNumber,
			quadrant: slot.quadrant,
			expectedWidthMm: slot.expectedWidthMm,
			measuredWidthMm: seg.widthMdMm,
			expectedArcMm,
			centerArcMm: seg.centerArcMm,
			widthCost,
			positionErrorMm: posErrMm,
			confidence: Number(confidence.toFixed(2)),
			lowConfidence,
			conflictDuplicate: false,
			warningRu,
		});
	}

	const duplicateFdis = detectDuplicateFdiConflicts(assignments);
	const dupSet = new Set(duplicateFdis);
	const finalized = assignments.map((entry) => {
		if (!dupSet.has(entry.fdi)) return entry;
		const dupMsg = "Этот номер получил и другой зуб.";
		warningsSet.add(dupMsg);
		return {
			...entry,
			lowConfidence: true,
			conflictDuplicate: true,
			warningRu: entry.warningRu ? `${entry.warningRu} ${dupMsg}` : dupMsg,
		};
	});

	const missingFdis = baseSlots.filter((s) => !matchedSlotSet.has(s.fdi)).map((s) => s.fdi);
	const unassignedSegmentIds = best.skippedSegIndices
		.map((idx) => sorted[idx]?.id)
		.filter((id): id is number => id !== undefined);
	if (unassignedSegmentIds.length > 0) {
		warningsSet.add("Часть найденных фрагментов не удалось уверенно пронумеровать — проверьте их вручную.");
	}

	return {
		arch,
		midlineArcMm,
		assignments: finalized,
		missingFdis,
		unassignedSegmentIds,
		duplicateFdis,
		totalCost: Number(best.totalCost.toFixed(3)),
		warningsRu: Array.from(warningsSet),
	};
}

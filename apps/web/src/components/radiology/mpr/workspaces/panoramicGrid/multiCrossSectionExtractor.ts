/**
 * DENTE CRM — Multi-Cross-Section Extractor Engine
 * Mandate 8b (<= 120 lines).
 */

import type { CbctVoxelVolume } from "../../../cbctMprMath";
import type { CrossSectionSliceData, DentalArchCurve } from "../../../dentalCurveEngine";
import { findNearestToothAnchorToDistance, extractSingleCrossSectionSlice } from "../../../cbctCrossSectionResliceMath";
import { formatArcPositionRu } from "../../panoramic/cbctCrossSectionSeriesMath";
import { findArchPointAndNormalAtDistance } from "./archDistanceMath";

export interface MultiCrossSectionItem {
	readonly slice: CrossSectionSliceData;
	readonly deltaOffsetMm: number;
	readonly isCenter: boolean;
	readonly labelMm: string;
}

export function formatCrossSectionCardLabelRu(
	targetDistanceMm: number,
	offsetIdx: number,
	stepMm: number,
	isCenter: boolean,
): string {
	if (isCenter) {
		return `${formatArcPositionRu(targetDistanceMm)} мм`;
	}
	if (Math.abs(stepMm - 1.0) < 1e-4) {
		return offsetIdx > 0 ? `+${offsetIdx}` : `${offsetIdx}`;
	}
	const deltaOffsetMm = offsetIdx * stepMm;
	return `${deltaOffsetMm > 0 ? "+" : ""}${deltaOffsetMm.toFixed(1).replace(".", ",")} мм`;
}

/**
 * Extracts a balanced multi-slice transverse gallery (default 5: -2, -1, <pos> мм, +1, +2)
 * centered around the active cursor/tooth position along the dental arch.
 */
export function extractMultiCrossSectionsAroundCenter(
	volume: CbctVoxelVolume,
	archCurve: DentalArchCurve,
	centerDistanceMm: number,
	options: {
		readonly count?: number | undefined;
		readonly stepMm?: number | undefined;
		readonly sliceCenterZMm?: number | undefined;
		readonly windowWidth?: number | undefined;
		readonly windowLevel?: number | undefined;
		readonly gamma?: number | undefined;
		readonly useGpu?: boolean | undefined;
		readonly slabThicknessMm?: number | undefined;
		readonly widthMm?: number | undefined;
	} = {},
): MultiCrossSectionItem[] {
	const totalArcLen = archCurve.totalArcLengthMm;
	if (!archCurve.splinePointsMm?.length || !Number.isFinite(totalArcLen) || totalArcLen <= 0) {
		return [];
	}
	const rawCount =
		options.count !== undefined && Number.isFinite(options.count) && options.count > 0
			? Math.floor(options.count)
			: 5;
	const count = Math.max(1, Math.min(16, rawCount));
	const stepMm =
		options.stepMm !== undefined && Number.isFinite(options.stepMm) && options.stepMm > 0
			? options.stepMm
			: 1.0;
	const zCenter =
		options.sliceCenterZMm !== undefined && Number.isFinite(options.sliceCenterZMm)
			? options.sliceCenterZMm
			: (archCurve.planeZMm ?? -10.0);
	const windowWidth = options.windowWidth ?? 4025;
	const windowLevel = options.windowLevel ?? 525;
	const gamma = options.gamma ?? 1.50;

	const centerIndex = Math.floor((count - 1) / 2);
	const items: MultiCrossSectionItem[] = [];

	for (let i = 0; i < count; i++) {
		const offsetIdx = i - centerIndex;
		const deltaOffsetMm = offsetIdx * stepMm;
		const targetDistanceMm = Math.max(0, Math.min(totalArcLen, centerDistanceMm + deltaOffsetMm));
		const { point, normal } = findArchPointAndNormalAtDistance(targetDistanceMm, archCurve);
		const nearestAnchor = findNearestToothAnchorToDistance(targetDistanceMm, archCurve);

		const isCenter = offsetIdx === 0;
		const labelMm = formatCrossSectionCardLabelRu(targetDistanceMm, offsetIdx, stepMm, isCenter);

		const slice = extractSingleCrossSectionSlice(
			volume,
			{ x: point.x, y: point.y, z: zCenter },
			normal,
			i + 1,
			targetDistanceMm,
			nearestAnchor,
			{
				windowWidth,
				windowLevel,
				gamma,
				useGpu: options.useGpu ?? true,
				offsetFromMidlineMm: deltaOffsetMm,
				...(options.slabThicknessMm !== undefined && Number.isFinite(options.slabThicknessMm)
					? { slabThicknessMm: options.slabThicknessMm }
					: {}),
				...(options.widthMm !== undefined && Number.isFinite(options.widthMm) && options.widthMm > 0
					? { widthMm: options.widthMm }
					: {}),
			},
		);

		items.push({ slice, deltaOffsetMm, isCenter, labelMm });
	}

	return items;
}

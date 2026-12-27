/**
 * opgMultimodalBatchBuilder.ts — Generates 4–6 diagnostically distinct OPG panoramic
 * reconstructions with genuine buccal/lingual normal shifts, jaw-specific root Z focus,
 * and a thin metal-safe unsharp slice, all stamped with a clean 0..1000 10×10 grid.
 *
 * ViewId enum stays backward-compatible (`V2_ANT_PLUS` = +3.5mm buccal, `V3_POST_MINUS` = -3.5mm lingual).
 */

import {
	opgMultimodalBatchRequestSchema,
	type OpgMultimodalBatchRequestV1,
	type OpgMultimodalFrameV1,
	type OpgMultimodalViewId,
} from "@dental/shared/radiology";
import type { CbctVoxelVolume } from "../cbctMprMath";
import {
	calculateArchLengthMm,
	calculateArchTangentsAndNormals,
	reconstructPanoramicView,
	type DentalArchCurve,
} from "../dentalCurveEngine";
import {
	encodeRgbaToBase64Png,
	getCollagePanelChromePx,
	renderPanelsCollageRgba,
} from "./cbctCollagePngEncoder";
import { resolveScoutAxialZPlanes } from "./cbctOneShotScoutCollageBuilder";

export interface BuildOpgMultimodalBatchOptions {
	readonly studyId?: string | undefined;
	readonly patientId?: string | undefined;
	readonly maxillaArch: DentalArchCurve;
	readonly mandibleArch: DentalArchCurve;
	readonly includeSharpThin?: boolean | undefined;
	readonly includeJawSpecific?: boolean | undefined;
	readonly pixelSpacingMm?: number | undefined;
}

interface ViewSpec {
	readonly viewId: OpgMultimodalViewId;
	readonly labelRu: string;
	readonly jawFocus: "both" | "maxilla" | "mandible";
	readonly arch: DentalArchCurve;
	readonly centerZMm: number;
	readonly heightMm: number;
	readonly normalOffsetMm: number;
	readonly troughThicknessMm: number;
	readonly enableVariableTrough: boolean;
	readonly projectionMode: "ray_sum" | "film_opg";
	readonly sharpenAmount: number;
	readonly localContrastAmount?: number | undefined;
}

/**
 * Offsets a dental arch curve strictly along its outward buccal unit normal (`+offsetMm` = buccal/labial,
 * `-offsetMm` = lingual/palatal), clamped inside the physical volume bounds so rays stay inside tissue.
 */
export function offsetArchAlongOutwardNormal(
	arch: DentalArchCurve,
	normalOffsetMm: number,
	volume: CbctVoxelVolume,
): DentalArchCurve {
	if (!Number.isFinite(normalOffsetMm) || Math.abs(normalOffsetMm) < 0.05) {
		return arch;
	}
	const spline = arch.splinePointsMm;
	if (spline.length < 3) return arch;

	const p0 = spline[0];
	const pLast = spline[spline.length - 1];
	if (!p0 || !pLast) return arch;
	const midEndX = 0.5 * (p0.x + pLast.x);
	const midEndY = 0.5 * (p0.y + pLast.y);
	const chordX = pLast.x - p0.x;
	const chordY = pLast.y - p0.y;
	const chordLen = Math.hypot(chordX, chordY) || 1;
	const nAx = -chordY / chordLen;
	const nAy = chordX / chordLen;
	let maxPos = 0;
	let maxNeg = 0;
	for (const pt of spline) {
		const proj = (pt.x - midEndX) * nAx + (pt.y - midEndY) * nAy;
		if (proj > maxPos) maxPos = proj;
		if (-proj > maxNeg) maxNeg = -proj;
	}
	const sagitta = Math.max(maxPos, maxNeg);
	const antSign = maxPos >= maxNeg ? 1 : -1;
	const antX = nAx * antSign;
	const antY = nAy * antSign;
	const refX = sagitta >= 6.0 ? midEndX + antX * 2.0 : midEndX - antX * 15.0;
	const refY = sagitta >= 6.0 ? midEndY + antY * 2.0 : midEndY - antY * 15.0;

	const marginMm = 1.5;
	const spX = Math.abs(volume.spacingMm.x || 0.25);
	const spY = Math.abs(volume.spacingMm.y || 0.25);
	const maxW = volume.physicalSizeMm.x > 0 ? volume.physicalSizeMm.x : volume.dimensions.width * spX;
	const maxH = volume.physicalSizeMm.y > 0 ? volume.physicalSizeMm.y : volume.dimensions.height * spY;
	const minX = volume.originMm.x + marginMm;
	const maxX = volume.originMm.x + maxW - marginMm;
	const minY = volume.originMm.y + marginMm;
	const maxY = volume.originMm.y + maxH - marginMm;
	const clampPt = (x: number, y: number) => ({
		x: Number(Math.max(minX, Math.min(maxX, x)).toFixed(3)),
		y: Number(Math.max(minY, Math.min(maxY, y)).toFixed(3)),
	});

	const vectorField = calculateArchTangentsAndNormals(spline);
	const shiftedSpline = vectorField.map((node) => {
		let nx = node.normal.x;
		let ny = node.normal.y;
		const dotRef = nx * (node.point.x - refX) + ny * (node.point.y - refY);
		if (Math.abs(dotRef) > 1e-3 ? dotRef < 0 : nx * antX + ny * antY < 0) {
			nx = -nx;
			ny = -ny;
		}
		return clampPt(node.point.x + nx * normalOffsetMm, node.point.y + ny * normalOffsetMm);
	});

	// Shift anchors using their nearest spline normal so tooth markers track buccal/lingual views cleanly.
	const shiftedAnchors = arch.anchors.map((anchor) => {
		let bestIdx = 0;
		let bestDist = Number.POSITIVE_INFINITY;
		for (let i = 0; i < vectorField.length; i++) {
			const node = vectorField[i];
			if (!node) continue;
			const d = Math.hypot(anchor.positionMm.x - node.point.x, anchor.positionMm.y - node.point.y);
			if (d < bestDist) {
				bestDist = d;
				bestIdx = i;
			}
		}
		const nearest = vectorField[bestIdx];
		if (!nearest) return anchor;
		let nx = nearest.normal.x;
		let ny = nearest.normal.y;
		const dotRef = nx * (nearest.point.x - refX) + ny * (nearest.point.y - refY);
		if (Math.abs(dotRef) > 1e-3 ? dotRef < 0 : nx * antX + ny * antY < 0) {
			nx = -nx;
			ny = -ny;
		}
		return {
			...anchor,
			positionMm: clampPt(anchor.positionMm.x + nx * normalOffsetMm, anchor.positionMm.y + ny * normalOffsetMm),
		};
	});

	return {
		...arch,
		anchors: shiftedAnchors,
		splinePointsMm: shiftedSpline,
		totalArcLengthMm: calculateArchLengthMm(shiftedSpline),
	};
}

function clampZWindowCenter(targetZMm: number, heightMm: number, zLo: number, zHi: number): number {
	const halfH = heightMm * 0.5;
	const lo = zLo + halfH;
	const hi = zHi - halfH;
	if (lo > hi) return Number(((zLo + zHi) * 0.5).toFixed(2));
	return Number(Math.max(lo, Math.min(hi, targetZMm)).toFixed(2));
}

export function buildOpgMultimodalBatch(
	volume: CbctVoxelVolume,
	options: BuildOpgMultimodalBatchOptions,
): OpgMultimodalBatchRequestV1 {
	const stepMm = options.pixelSpacingMm ?? 0.3;
	const planes = resolveScoutAxialZPlanes(volume, options.maxillaArch, options.mandibleArch);
	const physZ = Math.max(1, planes.zVolHiMm - planes.zVolLoMm);
	const fullHeightMm = Math.min(76, Math.max(24, physZ * 0.96));
	const jawCropHeightMm = Math.min(54, Math.max(20, physZ * 0.68));

	const coreCenterZ = clampZWindowCenter(planes.occlusalMidZMm, fullHeightMm, planes.zVolLoMm, planes.zVolHiMm);
	const maxillaFocusZ = clampZWindowCenter(planes.zMaxAxialMm, jawCropHeightMm, planes.zVolLoMm, planes.zVolHiMm);
	const mandibleFocusZ = clampZWindowCenter(planes.zMandAxialMm, jawCropHeightMm, planes.zVolLoMm, planes.zVolHiMm);

	const tOptMand = options.mandibleArch.optimalTroughThicknessMm ?? 14;
	const tOptMax = options.maxillaArch.optimalTroughThicknessMm ?? 14;
	const focusedShiftTroughMm = Math.max(6, Math.min(8, Math.round(tOptMand * 0.5)));

	const specs: ViewSpec[] = [
		{
			viewId: "V1_CORE",
			labelRu: "V1-CORE",
			jawFocus: "both",
			arch: options.mandibleArch,
			centerZMm: coreCenterZ,
			heightMm: fullHeightMm,
			normalOffsetMm: 0,
			troughThicknessMm: Math.max(12, tOptMand),
			enableVariableTrough: true,
			projectionMode: "ray_sum",
			sharpenAmount: 0.15,
		},
		{
			viewId: "V2_ANT_PLUS",
			labelRu: "V2+BUCC",
			jawFocus: "both",
			arch: options.mandibleArch,
			centerZMm: coreCenterZ,
			heightMm: fullHeightMm,
			normalOffsetMm: 3.5,
			troughThicknessMm: focusedShiftTroughMm,
			enableVariableTrough: false,
			projectionMode: "ray_sum",
			sharpenAmount: 0.25,
		},
		{
			viewId: "V3_POST_MINUS",
			labelRu: "V3-LING",
			jawFocus: "both",
			arch: options.mandibleArch,
			centerZMm: coreCenterZ,
			heightMm: fullHeightMm,
			normalOffsetMm: -3.5,
			troughThicknessMm: focusedShiftTroughMm,
			enableVariableTrough: false,
			projectionMode: "ray_sum",
			sharpenAmount: 0.25,
		},
		{
			viewId: "V4_MAXILLA_OPT",
			labelRu: "V4-MAX",
			jawFocus: "maxilla",
			arch: options.maxillaArch,
			centerZMm: maxillaFocusZ,
			heightMm: jawCropHeightMm,
			normalOffsetMm: 0,
			troughThicknessMm: Math.max(8, Math.min(12, tOptMax)),
			enableVariableTrough: true,
			projectionMode: "film_opg",
			sharpenAmount: 0.35,
			localContrastAmount: 0.3,
		},
	];

	if (options.includeJawSpecific !== false) {
		specs.push({
			viewId: "V5_MANDIBLE_OPT",
			labelRu: "V5-MAND",
			jawFocus: "mandible",
			arch: options.mandibleArch,
			centerZMm: mandibleFocusZ,
			heightMm: jawCropHeightMm,
			normalOffsetMm: 0,
			troughThicknessMm: Math.max(8, Math.min(12, tOptMand)),
			enableVariableTrough: true,
			projectionMode: "film_opg",
			sharpenAmount: 0.35,
			localContrastAmount: 0.3,
		});
	}

	if (options.includeSharpThin !== false) {
		specs.push({
			viewId: "V6_SHARP_THIN",
			labelRu: "V6-THIN",
			jawFocus: "both",
			arch: options.mandibleArch,
			centerZMm: coreCenterZ,
			heightMm: fullHeightMm,
			normalOffsetMm: 0,
			troughThicknessMm: 4.5,
			enableVariableTrough: false,
			// Uses ray_sum (not average) so metal compression, MAR-lite, and coring unsharp mask run actively.
			projectionMode: "ray_sum",
			sharpenAmount: 0.8,
			localContrastAmount: 0.42,
		});
	}

	const frames: OpgMultimodalFrameV1[] = specs.map((spec) => {
		const effectiveArch = offsetArchAlongOutwardNormal(spec.arch, spec.normalOffsetMm, volume);
		const arcLen = Math.max(20, effectiveArch.totalArcLengthMm || 80);
		const frameStepMm = Number(
			Math.min(stepMm, Math.max(0.12, Math.min(arcLen / 64, spec.heightMm / 56))).toFixed(3),
		);
		const pano = reconstructPanoramicView(volume, effectiveArch, {
			centerZMm: spec.centerZMm,
			heightMm: spec.heightMm,
			pixelSpacingMm: frameStepMm,
			focalTroughThicknessMm: spec.troughThicknessMm,
			enableVariableTrough: spec.enableVariableTrough,
			projectionMode: spec.projectionMode,
			sharpenAmount: spec.sharpenAmount,
			...(spec.localContrastAmount !== undefined ? { localContrastAmount: spec.localContrastAmount } : {}),
		});

		const chrome = getCollagePanelChromePx(pano.widthPx, true);
		const outW = pano.widthPx + chrome.axisLeftW + chrome.axisRightW;
		const outH = pano.heightPx + chrome.headerH + chrome.axisTopH + chrome.footerH;
		const offsetSuffix =
			spec.normalOffsetMm > 0
				? ` N+${spec.normalOffsetMm.toFixed(1)}MM`
				: spec.normalOffsetMm < 0
					? ` N${spec.normalOffsetMm.toFixed(1)}MM`
					: "";

		const griddedRgba = renderPanelsCollageRgba({
			columns: 1,
			rows: 1,
			targetWidthPx: outW,
			targetHeightPx: outH,
			panels: [
				{
					title: `${spec.labelRu} Z=${spec.centerZMm.toFixed(1)}MM${offsetSuffix} T=${spec.troughThicknessMm}MM`,
					rgba: pano.pixelData,
					srcWidth: pano.widthPx,
					srcHeight: pano.heightPx,
					drawGrid: true,
					gridCols: 10,
					gridRows: 10,
					leftLabel: "R",
					rightLabel: "L",
					mmPerPx: pano.pixelSpacingMm ?? stepMm,
				},
			],
		});

		return {
			viewId: spec.viewId,
			labelRu: spec.labelRu,
			jawFocus: spec.jawFocus,
			troughThicknessMm: spec.troughThicknessMm,
			centerZMm: Number(spec.centerZMm.toFixed(2)),
			offsetMm: spec.normalOffsetMm,
			widthPx: pano.widthPx,
			heightPx: pano.heightPx,
			mmPerPx: Number((pano.pixelSpacingMm ?? stepMm).toFixed(3)),
			gridSpec: { xMin: 0, xMax: 1000, yMin: 0, yMax: 1000, cols: 10, rows: 10 },
			imageBase64: encodeRgbaToBase64Png(griddedRgba, outW, outH),
		};
	});

	return opgMultimodalBatchRequestSchema.parse({
		...(options.studyId ? { studyId: options.studyId } : {}),
		...(options.patientId ? { patientId: options.patientId } : {}),
		frames,
		jawTopologyHint: options.mandibleArch.jawGeometryClass ?? "full_both_jaws",
		isEdentulousHint: Boolean(options.mandibleArch.isEdentulous || options.maxillaArch.isEdentulous),
		pixelSpacingMm: stepMm,
	});
}

/**
 * opgMultimodalBatchBuilder.ts — Generates 4–6 shifted OPG panoramic reconstructions
 * (V1_CORE, V2_ANT_PLUS, V3_POST_MINUS, V4_MAXILLA_OPT, V5_MANDIBLE_OPT, V6_SHARP_THIN)
 * with 0..1000 coordinate grid, widthPx × heightPx, and mmPerPx metadata.
 */

import {
	opgMultimodalBatchRequestSchema,
	type OpgMultimodalBatchRequestV1,
	type OpgMultimodalFrameV1,
	type OpgMultimodalViewId,
} from "@dental/shared/radiology";
import type { CbctVoxelVolume } from "../cbctMprMath";
import { reconstructPanoramicView, type DentalArchCurve } from "../dentalCurveEngine";
import { encodeRgbaToBase64Png, renderPanelsCollageRgba } from "./cbctCollagePngEncoder";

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
	readonly offsetMm: number;
	readonly troughThicknessMm: number;
	readonly projectionMode: "ray_sum" | "average" | "mip";
	readonly windowWidth: number;
	readonly windowLevel: number;
	readonly sharpenAmount: number;
}

export function buildOpgMultimodalBatch(
	volume: CbctVoxelVolume,
	options: BuildOpgMultimodalBatchOptions,
): OpgMultimodalBatchRequestV1 {
	const stepMm = options.pixelSpacingMm ?? 0.3;
	const baseZ = ((options.maxillaArch.planeZMm ?? 4) + (options.mandibleArch.planeZMm ?? -4)) * 0.5;
	const tOptMand = options.mandibleArch.optimalTroughThicknessMm ?? 12;
	const tOptMax = options.maxillaArch.optimalTroughThicknessMm ?? 12;

	const specs: ViewSpec[] = [
		{
			viewId: "V1_CORE",
			labelRu: "V1-CORE",
			jawFocus: "both",
			arch: options.mandibleArch,
			offsetMm: 0,
			troughThicknessMm: tOptMand,
			projectionMode: "ray_sum",
			windowWidth: 4400,
			windowLevel: 1000,
			sharpenAmount: 0,
		},
		{
			viewId: "V2_ANT_PLUS",
			labelRu: "V2+4MM",
			jawFocus: "both",
			arch: options.mandibleArch,
			offsetMm: 4,
			troughThicknessMm: Math.max(8, tOptMand - 2),
			projectionMode: "ray_sum",
			windowWidth: 4400,
			windowLevel: 1000,
			sharpenAmount: 0,
		},
		{
			viewId: "V3_POST_MINUS",
			labelRu: "V3-4MM",
			jawFocus: "both",
			arch: options.mandibleArch,
			offsetMm: -4,
			troughThicknessMm: Math.max(8, tOptMand - 2),
			projectionMode: "ray_sum",
			windowWidth: 4400,
			windowLevel: 1000,
			sharpenAmount: 0,
		},
		{
			viewId: "V4_MAXILLA_OPT",
			labelRu: "V4-MAX",
			jawFocus: "maxilla",
			arch: options.maxillaArch,
			offsetMm: 0,
			troughThicknessMm: tOptMax,
			projectionMode: "ray_sum",
			windowWidth: 4200,
			windowLevel: 950,
			sharpenAmount: 0.12,
		},
	];

	if (options.includeJawSpecific !== false) {
		specs.push({
			viewId: "V5_MANDIBLE_OPT",
			labelRu: "V5-MAND",
			jawFocus: "mandible",
			arch: options.mandibleArch,
			offsetMm: 0,
			troughThicknessMm: tOptMand,
			projectionMode: "ray_sum",
			windowWidth: 4400,
			windowLevel: 1050,
			sharpenAmount: 0.12,
		});
	}

	if (options.includeSharpThin !== false) {
		specs.push({
			viewId: "V6_SHARP_THIN",
			labelRu: "V6-THIN",
			jawFocus: "both",
			arch: options.mandibleArch,
			offsetMm: 0,
			troughThicknessMm: 5.0,
			projectionMode: "average",
			// Wide metal-safe window compressing >2500 HU titanium spikes
			windowWidth: 7200,
			windowLevel: 1900,
			sharpenAmount: 0.25,
		});
	}

	const frames: OpgMultimodalFrameV1[] = specs.map((spec) => {
		const centerZMm = (spec.arch.planeZMm ?? baseZ) + spec.offsetMm;
		const heightMm = Math.min(76, Math.max(24, volume.physicalSizeMm.z * 0.96));
		const arcLen = Math.max(20, spec.arch.totalArcLengthMm || 80);
		const frameStepMm = Number(
			Math.min(stepMm, Math.max(0.12, Math.min(arcLen / 64, heightMm / 56))).toFixed(3),
		);
		const pano = reconstructPanoramicView(volume, spec.arch, {
			centerZMm,
			heightMm,
			pixelSpacingMm: frameStepMm,
			focalTroughThicknessMm: spec.troughThicknessMm,
			enableVariableTrough: spec.viewId !== "V6_SHARP_THIN",
			projectionMode: spec.projectionMode,
			windowWidth: spec.windowWidth,
			windowLevel: spec.windowLevel,
			sharpenAmount: spec.sharpenAmount,
			useSoftKnee: spec.viewId === "V6_SHARP_THIN",
		});

		const griddedRgba = renderPanelsCollageRgba({
			columns: 1,
			rows: 1,
			targetWidthPx: pano.widthPx,
			targetHeightPx: pano.heightPx,
			panels: [
				{
					title: `${spec.labelRu} Z=${centerZMm.toFixed(1)}MM`,
					rgba: pano.pixelData,
					srcWidth: pano.widthPx,
					srcHeight: pano.heightPx,
					drawGrid: true,
					gridCols: 10,
					gridRows: 6,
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
			centerZMm: Number(centerZMm.toFixed(2)),
			offsetMm: spec.offsetMm,
			widthPx: pano.widthPx,
			heightPx: pano.heightPx,
			mmPerPx: Number((pano.pixelSpacingMm ?? stepMm).toFixed(3)),
			gridSpec: { xMin: 0, xMax: 1000, yMin: 0, yMax: 1000, cols: 10, rows: 6 },
			imageBase64: encodeRgbaToBase64Png(griddedRgba, pano.widthPx, pano.heightPx),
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

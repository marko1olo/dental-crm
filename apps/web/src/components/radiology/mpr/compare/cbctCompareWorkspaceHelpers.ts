/**
 * cbctCompareWorkspaceHelpers.ts — Типы, константы и чистые хелперы рабочего пространства сравнения КТ.
 *
 * SPDX-License-Identifier: MIT
 * Copyright (c) 2026 Владислав Фисенко, Юрий Понык (разработчики программ Oraxis)
 * Source reference: Oraxis CT 0.4.9 / 0.4.12 (`cmp3d.pyd`, `compare.pyd`, `cmpteeth.pyd`),
 * license SHA-256: `af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5`.
 * Full MIT notice with decompilation permission: `research/oraxis_ct_reference/ORAXIS_MIT_LICENSE.txt`.
 */

import type React from "react";
import type { ImagingStudy } from "@dental/shared";
import type { CbctVoxelVolume } from "../../cbctMprMath";
import type {
	ToothAxisPoseMm,
	ToothMovementDeltaOptions,
	ToothMovementDeltaResult,
} from "../cbctVolumeCompare";
import { clientLogger } from "../../../../services/logging/clientLogger";
import type {
	CompareStudyMetaOverride,
	CompareViewMode,
} from "./cbctCompareEngine";
import type { CompareBoneLandmarksInput } from "./cbctCompareWheelerBridge";
import type { SelectedSecondStudyPayload } from "./CbctSecondStudyModal";
import type {
	CompareRegistrationRegion,
	JawRegionLandmarks,
} from "./math/cbctCompareChecksAndJawShift";
import type { CompareRegistrationMethod } from "./math/cbctPointToPlaneAndHuberNcc";

export interface CbctCompareWorkspaceProps {
	readonly beforeVolume: CbctVoxelVolume | null;
	readonly initialAfterVolume?: CbctVoxelVolume | null | undefined;
	readonly patientId?: string | null | undefined;
	readonly patientDisplayName?: string | undefined;
	readonly clinicTimezone?: string | undefined;
	readonly currentStudyId?: string | null | undefined;
	readonly beforeMeta?: CompareStudyMetaOverride | null | undefined;
	readonly afterMeta?: CompareStudyMetaOverride | null | undefined;
	readonly windowWidth?: number | undefined;
	readonly windowLevel?: number | undefined;
	readonly patientStudies?: readonly ImagingStudy[] | undefined;
	readonly onSelectPatientStudy?: ((study: ImagingStudy) => Promise<void> | void) | undefined;
	readonly onSelectSecondStudy?: ((payload: SelectedSecondStudyPayload) => void) | undefined;
	readonly boneLandmarks?: CompareBoneLandmarksInput | null | undefined;
	readonly beforeRegionLandmarks?: JawRegionLandmarks | null | undefined;
	readonly afterRegionLandmarks?: JawRegionLandmarks | null | undefined;
	readonly toothDeltas?: readonly ToothMovementDeltaResult[] | null | undefined;
	readonly beforeToothPoses?: readonly ToothAxisPoseMm[] | null | undefined;
	readonly afterToothPoses?: readonly ToothAxisPoseMm[] | null | undefined;
	readonly toothDeltaOptionsByFdi?: ReadonlyMap<number, ToothMovementDeltaOptions> | null | undefined;
	readonly initialViewMode?: CompareViewMode | undefined;
	readonly initialRegistrationRegion?: CompareRegistrationRegion | undefined;
	readonly initialAnonymize?: boolean | undefined;
	readonly skipVolumetricRefine?: boolean | undefined;
}

export interface CompareRegionOption {
	readonly value: CompareRegistrationRegion;
	readonly label: string;
	readonly title: string;
	readonly testId: string;
}

export const COMPARE_REGION_OPTIONS: readonly CompareRegionOption[] = [
	{
		value: "skull",
		label: "Череп",
		title: "Совмещение по основанию черепа и стабильным костным структурам",
		testId: "cbct-compare-region-skull",
	},
	{
		value: "upper",
		label: "В. челюсть",
		title: "Совмещение по кости верхней челюсти вне зубов",
		testId: "cbct-compare-region-upper",
	},
	{
		value: "lower",
		label: "Н. челюсть",
		title: "Совмещение по кости нижней челюсти вне зубов",
		testId: "cbct-compare-region-lower",
	},
];

export const FLICKER_INTERVAL_MS = 850;

export function formatRegistrationRegionRu(
	region: CompareRegistrationRegion | undefined,
): string {
	switch (region) {
		case "upper":
			return "В. челюсть";
		case "lower":
			return "Н. челюсть";
		default:
			return "Череп";
	}
}

export function formatRegistrationMethodRu(
	method: CompareRegistrationMethod | undefined,
): string | null {
	switch (method) {
		case "point_to_plane_huber_ncc":
			return "По поверхностям и плотности кости";
		case "point_to_plane_icp":
			return "По костным поверхностям";
		case "horn_icp_huber_ncc":
			return "По опорным точкам и плотности";
		case "horn_icp":
			return "По опорным точкам";
		default:
			return null;
	}
}

export function drawRgbaToCanvas(
	canvas: HTMLCanvasElement | null,
	width: number,
	height: number,
	rgba: Uint8ClampedArray,
	imageDataRef: React.MutableRefObject<ImageData | null>,
): void {
	if (!canvas) return;
	if (canvas.width !== width || canvas.height !== height) {
		canvas.width = width;
		canvas.height = height;
	}
	const ctx = canvas.getContext("2d");
	if (!ctx || typeof ImageData === "undefined") return;
	let img = imageDataRef.current;
	if (!img || img.width !== width || img.height !== height) {
		img = ctx.createImageData(width, height);
		imageDataRef.current = img;
	}
	img.data.set(rgba);
	ctx.putImageData(img, 0, 0);
}

export function buildExportSnapshotDataUrl(params: {
	readonly viewMode: CompareViewMode;
	readonly compositeCanvas: HTMLCanvasElement | null;
	readonly beforeCanvas: HTMLCanvasElement | null;
	readonly afterCanvas: HTMLCanvasElement | null;
	readonly rmseBadgeText: string;
	readonly anonymize: boolean;
	readonly patientDisplayName?: string | undefined;
}): string | null {
	if (typeof document === "undefined") return null;
	try {
		const isDual = params.viewMode === "side_by_side";
		const srcA = isDual ? params.beforeCanvas : params.compositeCanvas;
		const srcB = isDual ? params.afterCanvas : null;
		if (!srcA || srcA.width <= 0 || srcA.height <= 0) return null;

		const gap = isDual ? 8 : 0;
		const headerH = 28;
		const totalW = isDual && srcB && srcB.width > 0 ? srcA.width + gap + srcB.width : srcA.width;
		const totalH = Math.max(srcA.height, srcB?.height ?? 0) + headerH;

		const out = document.createElement("canvas");
		out.width = totalW;
		out.height = totalH;
		const ctx = out.getContext("2d");
		if (!ctx) return null;

		ctx.fillStyle = "#06090c";
		ctx.fillRect(0, 0, totalW, totalH);
		ctx.fillStyle = "#0e141a";
		ctx.fillRect(0, 0, totalW, headerH);
		ctx.fillStyle = "#e2e8f0";
		ctx.font = "600 12px -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif";
		const cleanPatientName = params.patientDisplayName?.trim() ?? "";
		const label = params.anonymize
			? `Сравнение КТ · Без имени пациента · ${params.rmseBadgeText}`
			: cleanPatientName
				? `Сравнение КТ · ${cleanPatientName} · ${params.rmseBadgeText}`
				: `Сравнение КТ · ${params.rmseBadgeText}`;
		ctx.fillText(label, 10, 18);
		ctx.drawImage(srcA, 0, headerH);
		if (isDual && srcB && srcB.width > 0) {
			ctx.drawImage(srcB, srcA.width + gap, headerH);
		}
		return out.toDataURL("image/png");
	} catch (err: unknown) {
		clientLogger.warn("[CbctCompareWorkspace] Failed to capture composite PNG snapshot", err, {
			module: "CbctCompareWorkspace",
		});
		return null;
	}
}

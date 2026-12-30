/**
 * tools3dActions/toothAndTmjAnalysis.ts — Layer 2 adapters for study-level dentine HU resolution,
 * single tooth axis segmentation, full-arch tooth map ensemble, and TMJ condyle gap checks.
 */

import type { CbctVoxelVolume, Point3D } from "../../cbctMprMath";
import {
	checkSegmentedToothQuality,
	classifySegmentedStructureKind,
	segmentToothAndAxis,
	type SegmentedStructureKind,
	type ToothArchKey,
} from "../cbctToothAxisSegmentation";
import {
	segmentFullArchTeethEnsemble,
	type FullArchProgressEvent,
	type FullArchToothSegmentationResult,
	type FullArchToothSegmentationSuccess,
} from "../toothArch/archToothSdfEnsemble";
import { deriveAdaptiveMetalBaselineLevels } from "../toothArch/archPanoramicStrip";
import type { DentalArchCurve } from "../../archSpline/cbctArchSplineTypes";
import { TMJ_BILATERAL_FOV_THRESHOLD_MM, analyzeTmjCondyle } from "../cbctTmjCondyleMath";
import { computeAdaptiveTissueLevels, computeAutoCameraWindowLevel } from "../cbctHistogramLevels";
import { appendCbct3DDiagnosticAction } from "./diagnosticsAndPerf";
import {
	formatDegRu,
	formatMmRu,
	getEffectiveCrosshairMm,
	isValidVolumeData,
} from "./tools3dGeometryAndFormat";

/**
 * Resolves study-level affine-invariant `{ air, dentine }` levels and cancellous bone contact
 * threshold via `computeAdaptiveTissueLevels` + `deriveAdaptiveMetalBaselineLevels` (0 hardcoded HU)
 * for Oraxis `2.2×` metal exclusion and `classifySegmentedStructureKind`.
 * Rejects empty, 1-voxel, NaN/Inf, and flat (`max <= min`) volumes without division by zero.
 */
export function resolveStudyDentineHu(volume: CbctVoxelVolume): {
	readonly dentineHu: number | undefined;
	readonly airHu: number | undefined;
	readonly adaptiveLevels: { readonly air: number; readonly dentine: number } | undefined;
	readonly boneThresholdHu: number | undefined;
} {
	if (!isValidVolumeData(volume) || !volume.data || volume.data.length === 0) {
		return { dentineHu: undefined, airHu: undefined, adaptiveLevels: undefined, boneThresholdHu: undefined };
	}
	const tissue = computeAdaptiveTissueLevels(volume.data, {
		dimensions: volume.dimensions,
		maxSamples: 32_000,
	});
	const adaptiveLevels = deriveAdaptiveMetalBaselineLevels(tissue);
	if (!adaptiveLevels) {
		return { dentineHu: undefined, airHu: undefined, adaptiveLevels: undefined, boneThresholdHu: undefined };
	}
	const dentineHu = Number.isFinite(adaptiveLevels.dentine) && adaptiveLevels.dentine > 0
		? Math.round(adaptiveLevels.dentine)
		: undefined;
	const airHu = Number.isFinite(tissue.air) ? Math.round(tissue.air) : undefined;
	const camLevels = computeAutoCameraWindowLevel(volume);
	const rawBoneThreshold = camLevels
		? camLevels.isUncalibratedGreyscale
			? camLevels.boneThresholdHu
			: Math.min(camLevels.calibration.cancellousBoneThresholdHu, camLevels.boneThresholdHu)
		: tissue.bone;
	const boneThresholdHu = Number.isFinite(rawBoneThreshold) ? rawBoneThreshold : undefined;
	return { dentineHu, airHu, adaptiveLevels, boneThresholdHu };
}

export interface ToothAxisCheckSuccess {
	readonly ok: true;
	readonly lengthMm: number;
	readonly tiltFromVerticalDeg: number;
	readonly hasMetalArtifact: boolean;
	readonly structureKind: SegmentedStructureKind;
	readonly structureHintRu?: string | undefined;
	readonly qualityWarningRu?: string | undefined;
	readonly hasUnusualTilt?: boolean | undefined;
	readonly titleRu: string;
	readonly detailRu: string;
}

export type ToothAxisCheckResult =
	| ToothAxisCheckSuccess
	| { readonly ok: false; readonly code: string; readonly messageRu: string };

export function runToothAxisCheck(
	volume: CbctVoxelVolume | null | undefined,
	crosshairMm?: Point3D | null | undefined,
	options?: {
		readonly volumeKey?: string | null | undefined;
		readonly signal?: AbortSignal | undefined;
		readonly toothFdi?: number | string | null | undefined;
		readonly dentineHu?: number | null | undefined;
		readonly adaptiveLevels?: { readonly air: number; readonly dentine: number } | null | undefined;
		readonly archNormal?: Point3D | null | undefined;
		readonly expectedUpVector?: Point3D | null | undefined;
		readonly crownDirection?: "+z" | "-z" | undefined;
	},
): ToothAxisCheckResult {
	if (options?.signal?.aborted) {
		return {
			ok: false,
			code: "ABORTED",
			messageRu: "Расчёт оси зуба отменён.",
		};
	}
	if (!isValidVolumeData(volume)) {
		return {
			ok: false,
			code: "INVALID_VOLUME",
			messageRu: "Сначала загрузите снимок КТ, чтобы измерить ось зуба.",
		};
	}

	const target = getEffectiveCrosshairMm(volume, crosshairMm, options?.volumeKey);
	const hasExplicitDentine =
		options?.dentineHu !== undefined &&
		options?.dentineHu !== null &&
		Number.isFinite(options.dentineHu) &&
		options.dentineHu > 0;
	const hasExplicitAdaptive =
		options?.adaptiveLevels !== undefined &&
		options?.adaptiveLevels !== null &&
		Number.isFinite(options.adaptiveLevels.air) &&
		Number.isFinite(options.adaptiveLevels.dentine) &&
		options.adaptiveLevels.dentine > options.adaptiveLevels.air;
	const histogramLevels = hasExplicitDentine || hasExplicitAdaptive
		? {
				dentineHu: hasExplicitDentine ? (options?.dentineHu ?? undefined) : undefined,
				adaptiveLevels: hasExplicitAdaptive ? (options?.adaptiveLevels ?? undefined) : undefined,
				boneThresholdHu: undefined,
			}
		: resolveStudyDentineHu(volume);

	const res = segmentToothAndAxis(volume, target.point, {
		signal: options?.signal,
		excludeMetalGlare: true,
		...(histogramLevels.dentineHu !== undefined ? { dentineHu: histogramLevels.dentineHu } : {}),
		...(histogramLevels.adaptiveLevels !== undefined ? { adaptiveLevels: histogramLevels.adaptiveLevels } : {}),
		...(options?.crownDirection !== undefined ? { crownDirection: options.crownDirection } : {}),
	});
	if (!res.ok) {
		if (res.code === "SEED_IN_METAL" && !options?.signal?.aborted) {
			const structure = classifySegmentedStructureKind(volume, target.point, {
				...(histogramLevels.dentineHu !== undefined ? { dentineHu: histogramLevels.dentineHu } : {}),
				...(histogramLevels.adaptiveLevels !== undefined ? { adaptiveLevels: histogramLevels.adaptiveLevels } : {}),
				...(histogramLevels.boneThresholdHu !== undefined
					? { boneThresholdHu: histogramLevels.boneThresholdHu }
					: {}),
				...(options?.crownDirection !== undefined ? { crownDirection: options.crownDirection } : {}),
				signal: options?.signal,
			});
			if (structure.hintRu && structure.confidence > 0) {
				return {
					ok: false,
					code: res.code,
					messageRu: structure.hintRu,
				};
			}
		}
		const messageRu =
			res.code === "SEED_BELOW_TOOTH_HU"
				? "В точке курсора мягкая ткань или воздух. Переведите перекрестье на корень или коронку зуба."
				: res.code === "SEED_IN_METAL"
					? "Точка попала в металл (коронку, штифт или имплантат). Сдвиньте перекрестье в ткань зуба."
					: res.code === "TOO_FEW_VOXELS"
						? "В этой точке недостаточно ткани зуба для расчёта оси. Выберите центр корня."
						: res.code === "ABORTED"
							? "Расчёт оси зуба отменён."
							: res.messageRu;
		return { ok: false, code: res.code, messageRu };
	}

	const structure = classifySegmentedStructureKind(volume, target.point, {
		...(histogramLevels.dentineHu !== undefined ? { dentineHu: histogramLevels.dentineHu } : {}),
		...(histogramLevels.adaptiveLevels !== undefined ? { adaptiveLevels: histogramLevels.adaptiveLevels } : {}),
		...(histogramLevels.boneThresholdHu !== undefined
			? { boneThresholdHu: histogramLevels.boneThresholdHu }
			: {}),
		...(options?.crownDirection !== undefined ? { crownDirection: options.crownDirection } : {}),
		signal: options?.signal,
	});
	if (options?.signal?.aborted) {
		return {
			ok: false,
			code: "ABORTED",
			messageRu: "Расчёт оси зуба отменён.",
		};
	}

	const structureHintRu = structure.hintRu ?? undefined;
	const baseDetail = `Длина ${formatMmRu(res.lengthMm)} · наклон ${formatDegRu(res.tiltFromVerticalDeg)}${
		target.source === "center" ? " (расчёт по центру объёма — наведите курсор на зуб)" : ""
	}`;
	const metalWarning = res.hasMetalArtifact
		? " Рядом есть металл: блики учтены при расчёте, проверьте контур коронки и корня на срезах."
		: "";
	const structureNote = structureHintRu ? ` ${structureHintRu}` : "";

	const quality = checkSegmentedToothQuality(res, options?.toothFdi, {
		...(options?.archNormal !== undefined ? { archNormal: options.archNormal } : {}),
		...(options?.expectedUpVector !== undefined
			? { expectedUpVector: options.expectedUpVector }
			: {}),
	});
	const hasUnusualTilt = quality.flags.includes("unusual_tilt");
	const qualityNote = quality.warningRu ? ` ${quality.warningRu}` : "";

	return {
		ok: true,
		lengthMm: res.lengthMm,
		tiltFromVerticalDeg: res.tiltFromVerticalDeg,
		hasMetalArtifact: res.hasMetalArtifact,
		structureKind: structure.kind,
		...(structureHintRu ? { structureHintRu } : {}),
		...(quality.warningRu ? { qualityWarningRu: quality.warningRu } : {}),
		...(hasUnusualTilt ? { hasUnusualTilt: true } : {}),
		titleRu: `Ось зуба: ${formatMmRu(res.lengthMm)}, наклон ${formatDegRu(res.tiltFromVerticalDeg)}`,
		detailRu: `${baseDetail}.${metalWarning}${structureNote}${qualityNote}`,
	};
}

export type FullArchToothMapCheckSuccess = FullArchToothSegmentationSuccess;
export type FullArchToothMapCheckResult = FullArchToothSegmentationResult;

export interface FullArchToothMapCheckOptions {
	readonly arch?: ToothArchKey | undefined;
	readonly archCurve?: Pick<DentalArchCurve, "jawType" | "splinePointsMm" | "planeZMm" | "centerZMm" | "focalTroughThicknessMm"> | null | undefined;
	readonly archPointsMm?: readonly { readonly x: number; readonly y: number }[] | undefined;
	readonly planeZMm?: number | undefined;
	readonly crownDirection?: "+z" | "-z" | undefined;
	readonly dentineHu?: number | null | undefined;
	readonly adaptiveLevels?: { readonly air: number; readonly dentine: number } | null | undefined;
	readonly metalThresholdHu?: number | null | undefined;
	readonly minToothHu?: number | undefined;
	readonly midlineArcMm?: number | undefined;
	readonly allowCoarseSpacing?: boolean | undefined;
	readonly onProgress?: ((event: FullArchProgressEvent) => void) | undefined;
	readonly signal?: AbortSignal | undefined;
}

/**
 * Pure adapter for running the bounded 3-pass full-arch tooth segmentation ensemble
 * with study-adaptive `2.2 × dentineHu` metal exclusion and anonymized diagnostic logging.
 */
export function runFullArchToothMapCheck(
	volume: CbctVoxelVolume | null | undefined,
	options?: FullArchToothMapCheckOptions | undefined,
): FullArchToothMapCheckResult {
	if (options?.signal?.aborted) {
		return {
			ok: false,
			code: "ABORTED",
			messageRu: "Построение карты зубов остановлено.",
		};
	}
	if (!isValidVolumeData(volume)) {
		return {
			ok: false,
			code: "INVALID_VOLUME",
			messageRu: "Сначала загрузите снимок КТ, чтобы построить карту зубов дуги.",
		};
	}

	const hasExplicitDentine =
		options?.dentineHu !== undefined &&
		options?.dentineHu !== null &&
		Number.isFinite(options.dentineHu) &&
		options.dentineHu > 0;
	const hasExplicitAdaptive =
		options?.adaptiveLevels !== undefined &&
		options?.adaptiveLevels !== null &&
		Number.isFinite(options.adaptiveLevels.air) &&
		Number.isFinite(options.adaptiveLevels.dentine) &&
		options.adaptiveLevels.dentine > options.adaptiveLevels.air;
	const histogramLevels = hasExplicitDentine || hasExplicitAdaptive
		? {
				dentineHu: hasExplicitDentine ? (options?.dentineHu ?? undefined) : undefined,
				adaptiveLevels: hasExplicitAdaptive ? (options?.adaptiveLevels ?? undefined) : undefined,
				boneThresholdHu: undefined,
			}
		: resolveStudyDentineHu(volume);

	const res = segmentFullArchTeethEnsemble(volume, {
		arch: options?.arch,
		archCurve: options?.archCurve,
		archPointsMm: options?.archPointsMm,
		planeZMm: options?.planeZMm,
		crownDirection: options?.crownDirection,
		dentineHu: histogramLevels.dentineHu,
		adaptiveLevels: histogramLevels.adaptiveLevels,
		metalThresholdHu: options?.metalThresholdHu,
		minToothHu: options?.minToothHu,
		boneThresholdHu: histogramLevels.boneThresholdHu,
		midlineArcMm: options?.midlineArcMm,
		allowCoarseSpacing: options?.allowCoarseSpacing,
		onProgress: options?.onProgress,
		signal: options?.signal,
	});
	if (res.ok) {
		appendCbct3DDiagnosticAction(
			`full_arch_teeth ok arch=${res.arch} count=${res.teeth.length} seams=${res.seamCount} ms=${res.elapsedMs}`,
		);
	}
	return res;
}

export interface TmjCondyleCheckSuccess {
	readonly ok: true;
	readonly ajsMm: number | null;
	readonly sjsMm: number | null;
	readonly pjsMm: number | null;
	readonly titleRu: string;
	readonly detailRu: string;
}

export type TmjCondyleCheckResult =
	| TmjCondyleCheckSuccess
	| { readonly ok: false; readonly code: string; readonly messageRu: string };

function formatGapMm(value: number | null): string {
	return value === null ? "не определена" : formatMmRu(value);
}

export function runTmjCondyleCheck(
	volume: CbctVoxelVolume | null | undefined,
	crosshairMm?: Point3D | null | undefined,
	volumeKey?: string | null | undefined,
): TmjCondyleCheckResult {
	if (!isValidVolumeData(volume)) {
		return {
			ok: false,
			code: "INVALID_VOLUME",
			messageRu: "Сначала загрузите снимок КТ для оценки сустава ВНЧС.",
		};
	}

	const target = getEffectiveCrosshairMm(volume, crosshairMm, volumeKey);
	const res = analyzeTmjCondyle({ volume, seedMm: target.point });
	if (!res.ok) {
		const messageRu =
			res.code === "TMJ_OUT_OF_FOV"
				? `Поле этого снимка слишком мало для оценки сустава ВНЧС (нужно от ${TMJ_BILATERAL_FOV_THRESHOLD_MM.widthMm}×${TMJ_BILATERAL_FOV_THRESHOLD_MM.heightMm} мм).`
				: res.code === "SEED_NOT_IN_BONE"
					? "Переведите перекрестье внутрь головки сустава и повторите расчёт."
					: res.reasonRu;
		return { ok: false, code: res.code, messageRu };
	}

	const gapsText = `Передняя: ${formatGapMm(res.ajsMm)} · Верхняя: ${formatGapMm(res.sjsMm)} · Задняя: ${formatGapMm(res.pjsMm)}`;
	return {
		ok: true,
		ajsMm: res.ajsMm,
		sjsMm: res.sjsMm,
		pjsMm: res.pjsMm,
		titleRu: "Щели сустава ВНЧС",
		detailRu: target.source === "center"
			? `${gapsText}. Наведите курсор на головку сустава для точного замера.`
			: gapsText,
	};
}

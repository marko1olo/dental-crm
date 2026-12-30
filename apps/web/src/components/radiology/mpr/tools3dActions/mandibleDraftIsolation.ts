/**
 * tools3dActions/mandibleDraftIsolation.ts — Layer 2 adapter for RAM-bounded lower mandible
 * draft segmentation (`separateMandibleDraftMask` and `occlusal_3d` mode) with packed bitmask output.
 */

import type { CbctVoxelVolume } from "../../cbctMprMath";
import { computeAdaptiveTissueLevels } from "../cbctHistogramLevels";
import {
	DEFAULT_MANDIBLE_MAX_VOXELS,
	MANDIBLE_MASK_FORMAT,
	encodeBinaryMaskToBase64,
	separateMandibleDraftMask,
	type EncodedBinaryMaskPayload,
} from "../cbctMandibleMaskCodec";
import { segmentMandible3D } from "../mandible/cbctMandibleSegmentation";
import { appendCbct3DDiagnosticAction } from "./diagnosticsAndPerf";
import {
	formatBytesRu,
	formatCm3Ru,
	isValidVolumeData,
} from "./tools3dGeometryAndFormat";

export const DEFAULT_MANDIBLE_TARGET_VOXELS = 1_500_000;

export interface MandibleDraftIsolationOptions {
	readonly mode?: "draft" | "occlusal_3d" | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly maxVoxels?: number | undefined;
	readonly targetVoxels?: number | undefined;
	readonly allowDownsample?: boolean | undefined;
	readonly boneThresholdHu?: number | undefined;
	readonly metalThresholdHu?: number | undefined;
	readonly minComponentVoxels?: number | undefined;
}

export interface MandibleDraftIsolationSuccess {
	readonly ok: true;
	readonly format: typeof MANDIBLE_MASK_FORMAT;
	readonly dimensions: { readonly width: number; readonly height: number; readonly depth: number };
	readonly strideUsed: number;
	readonly voxelCount: number;
	readonly volumeCm3: number;
	readonly componentCount: number;
	readonly excludedSmallComponents: number;
	readonly packedBytes: number;
	readonly packedSizeLabelRu: string;
	readonly encodedPayload: EncodedBinaryMaskPayload;
	readonly touchesBoundary: boolean;
	readonly warningsRu: readonly string[];
	readonly durationMs: number;
	readonly titleRu: string;
	readonly detailRu: string;
}

export type MandibleDraftIsolationResult =
	| MandibleDraftIsolationSuccess
	| { readonly ok: false; readonly code: string; readonly messageRu: string };

/**
 * Выделяет черновую 3D-маску нижней челюсти с автоматическим подбором шага сетки
 * под ограничение ОЗУ (4 ГБ / HDD) и компактной упаковкой битовой маски.
 */
export function runMandibleDraftIsolation(
	volume: CbctVoxelVolume | null | undefined,
	options?: MandibleDraftIsolationOptions | undefined,
): MandibleDraftIsolationResult {
	if (options?.signal?.aborted) {
		return {
			ok: false,
			code: "ABORTED",
			messageRu: "Выделение нижней челюсти отменено.",
		};
	}
	if (!isValidVolumeData(volume) || !(volume.data instanceof Int16Array)) {
		return {
			ok: false,
			code: "INVALID_VOLUME",
			messageRu: "Сначала загрузите снимок КТ, чтобы выделить нижнюю челюсть.",
		};
	}

	const maxVoxels =
		options?.maxVoxels !== undefined && Number.isFinite(options.maxVoxels) && options.maxVoxels > 0
			? Math.min(DEFAULT_MANDIBLE_MAX_VOXELS, Math.floor(options.maxVoxels))
			: DEFAULT_MANDIBLE_MAX_VOXELS;
	const targetVoxels =
		options?.targetVoxels !== undefined && Number.isFinite(options.targetVoxels) && options.targetVoxels > 0
			? Math.min(maxVoxels, Math.floor(options.targetVoxels))
			: Math.min(maxVoxels, DEFAULT_MANDIBLE_TARGET_VOXELS);

	const { width, height, depth } = volume.dimensions;
	const totalVoxels = width * height * depth;
	if (!Number.isSafeInteger(totalVoxels) || totalVoxels <= 0) {
		return {
			ok: false,
			code: "INVALID_VOLUME",
			messageRu: "Не удалось прочитать размеры снимка КТ. Перезагрузите исследование.",
		};
	}

	const allowDownsample = options?.allowDownsample !== false;
	if (!allowDownsample && totalVoxels > maxVoxels) {
		return {
			ok: false,
			code: "VOLUME_TOO_LARGE",
			messageRu: "Снимок слишком большой для выделения без уменьшения сетки.",
		};
	}

	const tStart = typeof performance !== "undefined" ? performance.now() : Date.now();
	const strideUsed =
		allowDownsample && totalVoxels > targetVoxels
			? Math.max(1, Math.ceil(Math.cbrt(totalVoxels / targetVoxels)))
			: 1;

	let workingData: Int16Array;
	let workingDim: { readonly width: number; readonly height: number; readonly depth: number };

	if (strideUsed === 1) {
		workingData = volume.data;
		workingDim = { width, height, depth };
	} else {
		const dw = Math.ceil(width / strideUsed);
		const dh = Math.ceil(height / strideUsed);
		const dd = Math.ceil(depth / strideUsed);
		if (dw * dh * dd > maxVoxels) {
			return {
				ok: false,
				code: "VOLUME_TOO_LARGE",
				messageRu: "Снимок слишком большой для быстрого выделения в браузере.",
			};
		}
		const sub = new Int16Array(dw * dh * dd);
		const sliceStride = width * height;
		let outIdx = 0;
		for (let z = 0; z < depth; z += strideUsed) {
			if ((z & 7) === 0 && options?.signal?.aborted) {
				return {
					ok: false,
					code: "ABORTED",
					messageRu: "Выделение нижней челюсти отменено.",
				};
			}
			const zOff = z * sliceStride;
			for (let y = 0; y < height; y += strideUsed) {
				const yOff = zOff + y * width;
				for (let x = 0; x < width; x += strideUsed) {
					sub[outIdx++] = volume.data[yOff + x] ?? -1024;
				}
			}
		}
		workingData = sub;
		workingDim = { width: dw, height: dh, depth: dd };
	}

	if (options?.signal?.aborted) {
		return {
			ok: false,
			code: "ABORTED",
			messageRu: "Выделение нижней челюсти отменено.",
		};
	}

	const levels = computeAdaptiveTissueLevels(workingData, {
		dimensions: workingDim,
		maxSamples: 250_000,
	});
	const hasExplicitBone =
		options?.boneThresholdHu !== undefined && Number.isFinite(options.boneThresholdHu);
	if (!hasExplicitBone && (!Number.isFinite(levels.max) || !Number.isFinite(levels.min) || levels.max - levels.min <= 1e-3)) {
		return {
			ok: false,
			code: "MANDIBLE_TOO_SMALL",
			messageRu: "На снимке недостаточно контраста между воздухом и костью. Проверьте загрузку исследования.",
		};
	}

	const boneThreshold = hasExplicitBone && options.boneThresholdHu !== undefined ? options.boneThresholdHu : levels.bone;
	const metalThreshold =
		options?.metalThresholdHu !== undefined && Number.isFinite(options.metalThresholdHu)
			? options.metalThresholdHu
			: Number.isFinite(levels.metal) && levels.metal > boneThreshold
				? levels.metal
				: undefined;

	if (options?.mode === "occlusal_3d") {
		const occRes = segmentMandible3D(
			{
				data: workingData,
				dimensions: workingDim,
				spacingMm: {
					x: (Number.isFinite(volume.spacingMm.x) && volume.spacingMm.x > 0 ? volume.spacingMm.x : 1) * strideUsed,
					y: (Number.isFinite(volume.spacingMm.y) && volume.spacingMm.y > 0 ? volume.spacingMm.y : 1) * strideUsed,
					z: (Number.isFinite(volume.spacingMm.z) && volume.spacingMm.z > 0 ? volume.spacingMm.z : 1) * strideUsed,
				},
				originMm: volume.originMm,
				isCalibrated: volume.isCalibrated,
				minHU: volume.minHU,
				maxHU: volume.maxHU,
			},
			{
				thresholds: {
					bone: boneThreshold,
					...(Number.isFinite(levels.teeth) ? { teeth: levels.teeth } : {}),
					...(metalThreshold !== undefined ? { metal: metalThreshold } : {}),
				},
				maxVoxels: Math.min(maxVoxels, 250_000),
				...(options.minComponentVoxels !== undefined ? { minMandibleVoxels: options.minComponentVoxels } : {}),
				...(options.signal !== undefined ? { signal: options.signal } : {}),
			},
		);
		if (!occRes.ok) {
			return { ok: false, code: occRes.code, messageRu: occRes.reasonRu };
		}
		const sxOcc = occRes.gridSpacingMm.x;
		const syOcc = occRes.gridSpacingMm.y;
		const szOcc = occRes.gridSpacingMm.z;
		const volumeCm3Occ = (occRes.voxelCount * sxOcc * syOcc * szOcc) / 1000;
		const packedSizeLabelRuOcc = formatBytesRu(occRes.encodedPayload.packedBytes);
		const durationMsOcc = (typeof performance !== "undefined" ? performance.now() : Date.now()) - tStart;
		const occDetailParts = [
			`Объём ≈ ${formatCm3Ru(volumeCm3Occ)} · ${occRes.voxelCount.toLocaleString("ru-RU")} точек · маска ${packedSizeLabelRuOcc}.`,
		];
		if (occRes.narrowFilledVoxels > 0) {
			occDetailParts.push(`Заполнено узких полостей: ${occRes.narrowFilledVoxels}.`);
		}
		if (occRes.warningsRu.length > 0) {
			occDetailParts.push(...occRes.warningsRu);
		}
		appendCbct3DDiagnosticAction(
			`mandible_occlusal3d ok stride=${strideUsed * occRes.downsampleFactor} vox=${occRes.voxelCount} packed=${occRes.encodedPayload.packedBytes} ms=${Math.round(durationMsOcc)}`,
		);
		return {
			ok: true,
			format: MANDIBLE_MASK_FORMAT,
			dimensions: occRes.gridDimensions,
			strideUsed: strideUsed * occRes.downsampleFactor,
			voxelCount: occRes.voxelCount,
			volumeCm3: volumeCm3Occ,
			componentCount: 1,
			excludedSmallComponents: 0,
			packedBytes: occRes.encodedPayload.packedBytes,
			packedSizeLabelRu: packedSizeLabelRuOcc,
			encodedPayload: occRes.encodedPayload,
			touchesBoundary: occRes.touchesBoundary,
			warningsRu: occRes.warningsRu,
			durationMs: durationMsOcc,
			titleRu: "Нижняя челюсть выделена",
			detailRu: occDetailParts.join(" "),
		};
	}

	const res = separateMandibleDraftMask(
		workingData,
		workingDim,
		{
			bone: boneThreshold,
			...(Number.isFinite(levels.teeth) ? { teeth: levels.teeth } : {}),
			...(metalThreshold !== undefined ? { metal: metalThreshold } : {}),
		},
		{
			maxVoxels,
			...(options?.minComponentVoxels !== undefined ? { minComponentVoxels: options.minComponentVoxels } : {}),
			...(options?.signal !== undefined ? { signal: options.signal } : {}),
		},
	);

	if (!res) {
		if (options?.signal?.aborted) {
			return {
				ok: false,
				code: "ABORTED",
				messageRu: "Выделение нижней челюсти отменено.",
			};
		}
		return {
			ok: false,
			code: "VOLUME_TOO_LARGE",
			messageRu: "Снимок слишком большой для быстрого выделения в браузере.",
		};
	}

	if (res.truncatedOrTooSmall || res.voxelCount === 0) {
		return {
			ok: false,
			code: "MANDIBLE_TOO_SMALL",
			messageRu: "Мало костной ткани на снимке, чтобы выделить нижнюю челюсть. Проверьте область исследования.",
		};
	}

	const encodedPayload = encodeBinaryMaskToBase64(res.mask);
	const sx = Number.isFinite(volume.spacingMm.x) && volume.spacingMm.x > 0 ? volume.spacingMm.x : 1;
	const sy = Number.isFinite(volume.spacingMm.y) && volume.spacingMm.y > 0 ? volume.spacingMm.y : 1;
	const sz = Number.isFinite(volume.spacingMm.z) && volume.spacingMm.z > 0 ? volume.spacingMm.z : 1;
	const voxelVolMm3 = (sx * strideUsed) * (sy * strideUsed) * (sz * strideUsed);
	const volumeCm3 = (res.voxelCount * voxelVolMm3) / 1000;
	const packedSizeLabelRu = formatBytesRu(encodedPayload.packedBytes);
	const durationMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - tStart;

	const detailParts = [
		`Объём ≈ ${formatCm3Ru(volumeCm3)} · ${res.voxelCount.toLocaleString("ru-RU")} точек · маска ${packedSizeLabelRu}.`,
	];
	if (res.componentCount >= 2) {
		detailParts.push("Найдено несколько костных областей — выбрана нижняя.");
	}
	if (res.touchesBoundary) {
		detailParts.push("Контур касается края снимка — часть челюсти может быть не видна.");
	}

	appendCbct3DDiagnosticAction(
		`mandible_mask ok stride=${strideUsed} vox=${res.voxelCount} packed=${encodedPayload.packedBytes} ms=${Math.round(durationMs)}`,
	);

	return {
		ok: true,
		format: MANDIBLE_MASK_FORMAT,
		dimensions: workingDim,
		strideUsed,
		voxelCount: res.voxelCount,
		volumeCm3,
		componentCount: res.componentCount,
		excludedSmallComponents: res.excludedSmallComponents,
		packedBytes: encodedPayload.packedBytes,
		packedSizeLabelRu,
		encodedPayload,
		touchesBoundary: res.touchesBoundary,
		warningsRu: res.warningsRu,
		durationMs,
		titleRu: "Нижняя челюсть выделена",
		detailRu: detailParts.join(" "),
	};
}

/**
 * tools3dActions/compareVolumePipeline.ts — Layer 2 adapters for rigid ICP + Huber-NCC
 * before/after CBCT comparison, sync `.nii` buffer comparison, and async streaming `.nii/.nii.gz`
 * comparison with `AbortSignal` cancellation and gzip-bomb byte cap.
 */

import type { CbctVoxelVolume } from "../../cbctMprMath";
import { clientLogger } from "../../../../services/logging/clientLogger";
import {
	Nifti1IoError,
	classifyNiftiFileName,
	parseNifti1Volume,
	parseNifti1VolumeAsync,
} from "../cbctNiftiIo";
import {
	computeRigidRegistrationIcp,
	evaluateCompareOverlap,
	evaluateVolumeCompareChecks,
	refineVolumeRegistrationNccHuber,
	sampleBoneSurfacePoints,
} from "../cbctVolumeCompare";
import { appendCbct3DDiagnosticAction } from "./diagnosticsAndPerf";
import {
	formatDegRu,
	formatMmRu,
	isValidVolumeData,
} from "./tools3dGeometryAndFormat";

export interface CompareVolumesResultSuccess {
	readonly ok: true;
	readonly rmseMm: number;
	readonly rotationDeg: number;
	readonly translationMm: number;
	readonly inField: boolean;
	readonly overlapPercent: number;
	readonly volumetricRefined?: boolean | undefined;
	readonly warningRu: string | null;
	readonly titleRu: string;
	readonly detailRu: string;
}

export type CompareVolumesResult =
	| CompareVolumesResultSuccess
	| { readonly ok: false; readonly code: string; readonly messageRu: string };

export interface CompareVolumeAsyncOptions {
	readonly maxDecompressedBytes?: number | undefined;
}

export function runCompareVolumesCheck(
	baseVolume: CbctVoxelVolume | null | undefined,
	secondVolume: CbctVoxelVolume | null | undefined,
	options?: {
		readonly refineVolumetric?: boolean | undefined;
		readonly signal?: AbortSignal | undefined;
	},
): CompareVolumesResult {
	if (!isValidVolumeData(baseVolume)) {
		return {
			ok: false,
			code: "INVALID_BASE_VOLUME",
			messageRu: "Сначала загрузите основной снимок КТ, чтобы сравнить исследования.",
		};
	}
	if (!isValidVolumeData(secondVolume)) {
		return {
			ok: false,
			code: "INVALID_SECOND_VOLUME",
			messageRu: "Выберите второй файл КТ для сравнения «до и после».",
		};
	}

	const fixedPts = sampleBoneSurfacePoints(baseVolume);
	const movingPts = sampleBoneSurfacePoints(secondVolume);
	const icp = computeRigidRegistrationIcp(fixedPts, movingPts, { signal: options?.signal });
	if (!icp.ok) {
		return {
			ok: false,
			code: "ALIGNMENT_FAILED",
			messageRu: icp.warningRu ?? "Не удалось совместить два снимка. Проверьте, что снята одна и та же область.",
		};
	}

	let finalTransform = icp.transform4x4;
	let finalRotationDeg = icp.rotationDeg;
	let finalTranslation = icp.translationMm;
	let volumetricRefined = false;
	if (options?.refineVolumetric !== false && !options?.signal?.aborted) {
		const refined = refineVolumeRegistrationNccHuber(baseVolume, secondVolume, {
			initialTransform: icp.transform4x4,
			signal: options?.signal,
		});
		if (refined.ok && refined.improved) {
			finalTransform = refined.transform4x4;
			finalRotationDeg = refined.rotationDeg;
			finalTranslation = refined.translationMm;
			volumetricRefined = true;
		}
	}

	const compatWarnings = evaluateVolumeCompareChecks(
		{ patientName: baseVolume.patientName, spacingMm: baseVolume.spacingMm },
		{ patientName: secondVolume.patientName, spacingMm: secondVolume.spacingMm },
	);
	const overlap = evaluateCompareOverlap(baseVolume, secondVolume, finalTransform);
	const shiftMm = Math.hypot(finalTranslation.x, finalTranslation.y, finalTranslation.z);
	const overlapPercent = Number.isFinite(overlap.overlapRatioMin)
		? Math.round(overlap.overlapRatioMin * 100)
		: 0;
	const warningRu = overlap.warningRu ?? icp.warningRu ?? compatWarnings[0]?.messageRu ?? null;
	const refinedSuffix = volumetricRefined ? " · уточнено по плотности кости" : "";
	const detailBase = `Точность совмещения ${formatMmRu(icp.rmseMm)} · смещение ${formatMmRu(shiftMm)} · поворот ${formatDegRu(finalRotationDeg)} · общая зона ${overlapPercent}%${refinedSuffix}.`;
	appendCbct3DDiagnosticAction(
		`compare_volumes ok rmse=${icp.rmseMm.toFixed(2)} overlap=${overlapPercent} inField=${overlap.inField} volRefined=${volumetricRefined}`,
	);

	return {
		ok: true,
		rmseMm: icp.rmseMm,
		rotationDeg: finalRotationDeg,
		translationMm: shiftMm,
		inField: overlap.inField,
		overlapPercent,
		volumetricRefined,
		warningRu,
		titleRu: overlap.inField
			? "Снимки «до и после» совмещены"
			: "Снимки совмещены с неполным перекрытием",
		detailRu: warningRu ? `${detailBase} ${warningRu}` : detailBase,
	};
}

export const MAX_COMPARE_VOLUME_BYTES = 160 * 1024 * 1024;

function validateCompareBufferBase(
	baseVolume: CbctVoxelVolume | null | undefined,
	buffer: ArrayBuffer,
): { readonly ok: false; readonly code: string; readonly messageRu: string } | null {
	if (!isValidVolumeData(baseVolume)) {
		return {
			ok: false,
			code: "INVALID_BASE_VOLUME",
			messageRu: "Сначала загрузите основной снимок КТ, чтобы сравнить исследования.",
		};
	}
	if (buffer.byteLength === 0) {
		return {
			ok: false,
			code: "EMPTY_FILE",
			messageRu: "Выбранный файл исследования пуст. Выгрузите КТ ещё раз.",
		};
	}
	if (buffer.byteLength > MAX_COMPARE_VOLUME_BYTES) {
		return {
			ok: false,
			code: "FILE_TOO_LARGE",
			messageRu: "Файл слишком большой для быстрого сравнения в браузере (максимум 160 МБ).",
		};
	}
	return null;
}

function mapCompareNiftiErrorRu(err: Nifti1IoError): string {
	switch (err.code) {
		case "VOXEL_LIMIT_EXCEEDED":
			return "Второй снимок слишком большой для сравнения в браузере — проверьте файл или выберите исследование меньшего размера.";
		case "DECOMPRESS_FAILED":
			return "Не удалось распаковать сжатый файл .nii.gz — он повреждён или загружен не полностью. Выгрузите файл ещё раз.";
		case "TRUNCATED_HEADER":
		case "TRUNCATED_DATA":
			return "Второй снимок обрезан или повреждён. Выгрузите файл исследования ещё раз.";
		case "COMPRESSED_UNSUPPORTED":
			return "В этом браузере недоступна распаковка архива .nii.gz. Сохраните снимок в обычный файл .nii и выберите его снова.";
		default:
			return "Не удалось прочитать второй снимок. Проверьте, что файл не повреждён и выгружен в поддерживаемом формате.";
	}
}

export function runCompareVolumeBuffer(
	baseVolume: CbctVoxelVolume | null | undefined,
	buffer: ArrayBuffer,
	fileName: string,
): CompareVolumesResult {
	const baseErr = validateCompareBufferBase(baseVolume, buffer);
	if (baseErr) return baseErr;

	const kind = classifyNiftiFileName(fileName);
	if (kind === "nifti_gzip") {
		return {
			ok: false,
			code: "COMPRESSED_UNSUPPORTED",
			messageRu: "Распакуйте архив .nii.gz в обычный файл .nii и выберите его снова.",
		};
	}
	if (kind !== "nifti") {
		return {
			ok: false,
			code: "UNSUPPORTED_FORMAT",
			messageRu: "Выберите обезличенный файл 3D-объёма (.nii), выгруженный из этой студии.",
		};
	}
	try {
		const secondVolume = parseNifti1Volume(buffer);
		return runCompareVolumesCheck(baseVolume, secondVolume);
	} catch (err: unknown) {
		if (err instanceof Nifti1IoError) {
			clientLogger.warn("[cbctTools3DActions] Compare volume parse failed", { code: err.code, message: err.message });
			return {
				ok: false,
				code: err.code,
				messageRu: "Не удалось прочитать второй снимок. Проверьте, что файл не повреждён.",
			};
		}
		clientLogger.warn("[cbctTools3DActions] Unexpected compare volume error", err);
		return {
			ok: false,
			code: "COMPARE_ERROR",
			messageRu: "Не удалось сравнить снимки. Попробуйте выбрать файл ещё раз.",
		};
	}
}

/**
 * Async comparison adapter supporting both `.nii` and streaming gzip-compressed `.nii.gz`
 * volumes via `parseNifti1VolumeAsync` with `AbortSignal` cancellation and gzip-bomb byte cap.
 */
export async function runCompareVolumeBufferAsync(
	baseVolume: CbctVoxelVolume | null | undefined,
	buffer: ArrayBuffer,
	fileName: string,
	signal?: AbortSignal | undefined,
	options?: CompareVolumeAsyncOptions | undefined,
): Promise<CompareVolumesResult> {
	if (signal?.aborted) {
		return {
			ok: false,
			code: "ABORTED",
			messageRu: "Сравнение снимков отменено.",
		};
	}
	const baseErr = validateCompareBufferBase(baseVolume, buffer);
	if (baseErr) return baseErr;

	const kind = classifyNiftiFileName(fileName);
	if (kind !== "nifti" && kind !== "nifti_gzip") {
		return {
			ok: false,
			code: "UNSUPPORTED_FORMAT",
			messageRu: "Выберите обезличенный файл 3D-объёма (.nii или .nii.gz), выгруженный из этой студии.",
		};
	}

	const maxDecompressedBytes =
		options?.maxDecompressedBytes !== undefined &&
		Number.isFinite(options.maxDecompressedBytes) &&
		options.maxDecompressedBytes > 0
			? Math.min(MAX_COMPARE_VOLUME_BYTES, Math.floor(options.maxDecompressedBytes))
			: MAX_COMPARE_VOLUME_BYTES;

	try {
		const secondVolume = await parseNifti1VolumeAsync(buffer, {
			maxDecompressedBytes,
			signal,
		});
		if (signal?.aborted) {
			return {
				ok: false,
				code: "ABORTED",
				messageRu: "Сравнение снимков отменено.",
			};
		}
		const compared = runCompareVolumesCheck(baseVolume, secondVolume, { signal });
		if (signal?.aborted) {
			return {
				ok: false,
				code: "ABORTED",
				messageRu: "Сравнение снимков отменено.",
			};
		}
		return compared;
	} catch (err: unknown) {
		if (signal?.aborted || (err instanceof Error && err.name === "AbortError")) {
			return {
				ok: false,
				code: "ABORTED",
				messageRu: "Сравнение снимков отменено.",
			};
		}
		if (err instanceof Nifti1IoError) {
			clientLogger.warn("[cbctTools3DActions] Async compare volume parse failed", {
				code: err.code,
				message: err.message,
			});
			return {
				ok: false,
				code: err.code,
				messageRu: mapCompareNiftiErrorRu(err),
			};
		}
		clientLogger.warn("[cbctTools3DActions] Unexpected async compare volume error", err);
		return {
			ok: false,
			code: "COMPARE_ERROR",
			messageRu: "Не удалось сравнить снимки. Выберите файл .nii или .nii.gz ещё раз.",
		};
	}
}

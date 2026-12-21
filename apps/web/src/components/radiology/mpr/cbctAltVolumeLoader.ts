/**
 * cbctAltVolumeLoader.ts — Safe loader for single-file/paired non-DICOM 3D CBCT volumes:
 * `.nii` (NIfTI-1), `.nrrd` (NRRD raw/ascii), `.mha` (MetaImage LOCAL), `.mhd` + `.raw`.
 *
 * 4 GB RAM / HDD safety:
 * - Enforces byte-size and voxel caps BEFORE allocating volume buffers.
 * - Rejects `.nii.gz` and compressed/truncated/corrupt files with clear Russian messages.
 * - Supports `AbortSignal` before/after async file reads.
 */

import type { CbctVoxelVolume } from "../cbctMprMath";
import {
	classifyNiftiFileName,
	Nifti1IoError,
	parseNifti1Volume,
} from "./cbctNiftiIo";
import {
	classifyVolumeMetaNrrdFileName,
	parseMetaImageVolume,
	parseNrrdVolume,
	VolumeMetaNrrdError,
} from "./cbctMetaNrrdIo";

export const ALT_VOLUME_DEFAULT_MAX_FILE_BYTES = 160 * 1024 * 1024;
export const ALT_VOLUME_DEFAULT_MAX_VOXELS = 80_000_000;

export interface AltVolumeFileLike {
	readonly name: string;
	readonly size: number;
	arrayBuffer(): Promise<ArrayBuffer>;
}

export interface LoadAltVolumeOptions {
	readonly id?: string | undefined;
	readonly patientName?: string | undefined;
	readonly maxFileBytes?: number | undefined;
	readonly maxVoxels?: number | undefined;
	readonly signal?: AbortSignal | undefined;
}

export type AltVolumeLoadResult =
	| { readonly handled: false }
	| {
			readonly handled: true;
			readonly volume: CbctVoxelVolume;
			readonly formatLabel: "NIfTI" | "NRRD" | "MetaImage";
	  };

function createAbortError(message = "Загрузка отменена"): Error {
	if (typeof DOMException === "function") {
		return new DOMException(message, "AbortError");
	}
	const err = new Error(message);
	err.name = "AbortError";
	return err;
}

function throwIfAborted(signal: AbortSignal | undefined): void {
	if (signal?.aborted) {
		throw createAbortError();
	}
}

function assertFileSizeWithinLimit(file: AltVolumeFileLike, maxFileBytes: number, label: string): void {
	if (file.size > maxFileBytes) {
		const maxMb = Math.max(1, Math.round(maxFileBytes / (1024 * 1024)));
		throw new VolumeMetaNrrdError(
			"VOXEL_LIMIT_EXCEEDED",
			`Файл ${label} слишком большой для безопасного открытия (предел ${maxMb} МБ).`,
		);
	}
}

function baseNameLower(filePath: string): string {
	const parts = filePath.split(/[\\/]/);
	return (parts[parts.length - 1] ?? filePath).trim().toLowerCase();
}

function findCompanionFile(
	allFiles: readonly AltVolumeFileLike[],
	headerFile: AltVolumeFileLike,
	declaredName: string | null,
): AltVolumeFileLike | undefined {
	if (declaredName) {
		const wanted = baseNameLower(declaredName);
		const exact = allFiles.find((f) => f !== headerFile && baseNameLower(f.name) === wanted);
		if (exact) return exact;
	}
	const stem = baseNameLower(headerFile.name).replace(/\.[^.]+$/, "");
	return allFiles.find((f) => {
		if (f === headerFile) return false;
		const name = baseNameLower(f.name);
		return name === `${stem}.raw` || name === `${stem}.img` || name.endsWith(".raw");
	});
}

function extractHeaderFieldValue(buffer: ArrayBuffer, pattern: RegExp): string | null {
	const scanLen = Math.min(buffer.byteLength, 64 * 1024);
	const text = new TextDecoder("utf-8", { fatal: false }).decode(new Uint8Array(buffer, 0, scanLen));
	const match = pattern.exec(text);
	const value = match?.[1]?.trim();
	return value && value.length > 0 ? value : null;
}

/**
 * Checks whether a list of dropped/selected files contains a non-DICOM 3D volume candidate
 * (`.nii.gz`, `.nii`, `.nrrd`, `.mhd`, `.mha`).
 */
export function hasAlternateCbctVolumeFile(files: readonly AltVolumeFileLike[]): boolean {
	return files.some((file) => {
		const niftiKind = classifyNiftiFileName(file.name);
		if (niftiKind === "nifti" || niftiKind === "nifti_gzip") return true;
		const metaKind = classifyVolumeMetaNrrdFileName(file.name);
		return metaKind === "nrrd" || metaKind === "mhd" || metaKind === "mha";
	});
}

/**
 * Attempts to parse `.nii`, `.nrrd`, `.mha`, or paired `.mhd` + `.raw` from a file selection.
 * Returns `{ handled: false }` for DICOM/ZIP selections so the caller keeps normal DICOM loading.
 * Throws typed `Nifti1IoError` or `VolumeMetaNrrdError` with Russian clinician-facing messages.
 */
export async function loadAlternateCbctVolumeFromFiles(
	files: readonly AltVolumeFileLike[],
	options: LoadAltVolumeOptions = {},
): Promise<AltVolumeLoadResult> {
	if (files.length === 0) return { handled: false };

	const maxFileBytes =
		options.maxFileBytes !== undefined && Number.isFinite(options.maxFileBytes) && options.maxFileBytes > 0
			? options.maxFileBytes
			: ALT_VOLUME_DEFAULT_MAX_FILE_BYTES;
	const maxVoxels =
		options.maxVoxels !== undefined && Number.isFinite(options.maxVoxels) && options.maxVoxels > 0
			? Math.floor(options.maxVoxels)
			: ALT_VOLUME_DEFAULT_MAX_VOXELS;
	const signal = options.signal;

	const gzipFile = files.find((f) => classifyNiftiFileName(f.name) === "nifti_gzip");
	if (gzipFile) {
		throw new Nifti1IoError(
			"COMPRESSED_UNSUPPORTED",
			"Сжатый файл .nii.gz пока не поддерживается — распакуйте его в .nii перед загрузкой.",
		);
	}

	const niftiFile = files.find((f) => classifyNiftiFileName(f.name) === "nifti");
	if (niftiFile) {
		throwIfAborted(signal);
		assertFileSizeWithinLimit(niftiFile, maxFileBytes, "NIfTI (.nii)");
		const buffer = await niftiFile.arrayBuffer();
		throwIfAborted(signal);
		const volume = parseNifti1Volume(buffer, {
			id: options.id ?? `nifti-${niftiFile.name}`,
			maxVoxels,
			...(options.patientName !== undefined ? { patientName: options.patientName } : {}),
		});
		return { handled: true, volume, formatLabel: "NIfTI" };
	}

	const nrrdFile = files.find((f) => classifyVolumeMetaNrrdFileName(f.name) === "nrrd");
	if (nrrdFile) {
		throwIfAborted(signal);
		assertFileSizeWithinLimit(nrrdFile, maxFileBytes, "NRRD (.nrrd)");
		const buffer = await nrrdFile.arrayBuffer();
		throwIfAborted(signal);
		const detachedName = extractHeaderFieldValue(buffer, /^\s*data\s*file\s*:\s*(.+)$/im);
		let externalData: ArrayBuffer | undefined;
		if (detachedName) {
			const companion = findCompanionFile(files, nrrdFile, detachedName);
			if (!companion) {
				throw new VolumeMetaNrrdError(
					"MISSING_DATA_BUFFER",
					`Для файла NRRD нужен файл данных «${detachedName}». Перетащите оба файла вместе.`,
				);
			}
			assertFileSizeWithinLimit(companion, maxFileBytes, `данных «${companion.name}»`);
			externalData = await companion.arrayBuffer();
			throwIfAborted(signal);
		}
		const volume = parseNrrdVolume(buffer, {
			id: options.id ?? `nrrd-${nrrdFile.name}`,
			maxVoxels,
			...(externalData !== undefined ? { externalData } : {}),
			...(options.patientName !== undefined ? { patientName: options.patientName } : {}),
		});
		return { handled: true, volume, formatLabel: "NRRD" };
	}

	const mhaFile = files.find((f) => classifyVolumeMetaNrrdFileName(f.name) === "mha");
	if (mhaFile) {
		throwIfAborted(signal);
		assertFileSizeWithinLimit(mhaFile, maxFileBytes, "MetaImage (.mha)");
		const buffer = await mhaFile.arrayBuffer();
		throwIfAborted(signal);
		const volume = parseMetaImageVolume(buffer, {
			id: options.id ?? `mha-${mhaFile.name}`,
			maxVoxels,
			...(options.patientName !== undefined ? { patientName: options.patientName } : {}),
		});
		return { handled: true, volume, formatLabel: "MetaImage" };
	}

	const mhdFile = files.find((f) => classifyVolumeMetaNrrdFileName(f.name) === "mhd");
	if (mhdFile) {
		throwIfAborted(signal);
		assertFileSizeWithinLimit(mhdFile, maxFileBytes, "MetaImage (.mhd)");
		const headerBuffer = await mhdFile.arrayBuffer();
		throwIfAborted(signal);
		const declaredDataFile = extractHeaderFieldValue(headerBuffer, /^\s*ElementDataFile\s*=\s*(.+)$/im);
		let externalData: ArrayBuffer | undefined;
		if (!declaredDataFile || declaredDataFile.toUpperCase() !== "LOCAL") {
			const companion = findCompanionFile(files, mhdFile, declaredDataFile);
			if (!companion) {
				throw new VolumeMetaNrrdError(
					"MISSING_DATA_BUFFER",
					`Для файла .mhd не хватает файла данных «${declaredDataFile ?? ".raw"}». Перетащите оба файла вместе.`,
				);
			}
			assertFileSizeWithinLimit(companion, maxFileBytes, `данных «${companion.name}»`);
			externalData = await companion.arrayBuffer();
			throwIfAborted(signal);
		}
		const volume = parseMetaImageVolume(headerBuffer, {
			id: options.id ?? `mhd-${mhdFile.name}`,
			maxVoxels,
			...(externalData !== undefined ? { externalData } : {}),
			...(options.patientName !== undefined ? { patientName: options.patientName } : {}),
		});
		return { handled: true, volume, formatLabel: "MetaImage" };
	}

	return { handled: false };
}

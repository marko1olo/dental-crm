/**
 * dicomZipExtractor.ts — Защищённая потоковая распаковка ZIP-архивов КЛКТ через fflate.
 * Защита от ZIP-бомб, ZIP64, Zip-Slip и OOM на ПК с 4 ГБ ОЗУ:
 * проверка Central Directory до инфляции + потоковый контроль реального объёма.
 */

import * as fflate from "fflate";
import { isDicomEntry, isDicomdirEntry, sortDicomEntries } from "../dicomArchiveFilter";
import {
	getDicomImageLoader,
	type DicomWadoLoader,
	BATCH_PROCESSING_CHUNK_SIZE,
} from "./dicomStowUploader";
import type { ParsedDicomResult } from "./types";

export const DICOM_ZIP_LIMITS = {
	MAX_COMPRESSED_BYTES: 512 * 1024 * 1024, // 512 МБ сжатый архив (защита 4 ГБ ОЗУ)
	MAX_ENTRY_UNCOMPRESSED_BYTES: 256 * 1024 * 1024, // 256 МБ на один файл
	MAX_TOTAL_UNCOMPRESSED_BYTES: 1024 * 1024 * 1024, // 1 ГБ суммарно на архив
	MAX_FILES: 2000, // типичная серия КЛКТ: 300–1200 срезов + служебные файлы
	MAX_COMPRESSION_RATIO: 200,
} as const;

export interface DicomZipLimits {
	readonly maxCompressedBytes?: number | undefined;
	readonly maxEntryUncompressedBytes?: number | undefined;
	readonly maxTotalUncompressedBytes?: number | undefined;
	readonly maxFiles?: number | undefined;
	readonly maxCompressionRatio?: number | undefined;
}

export interface ZipExtractorOptions {
	onProgress: (pct: number, status: string) => void;
	isMounted: () => boolean;
}

interface ResolvedDicomZipLimits {
	readonly maxCompressedBytes: number;
	readonly maxEntryUncompressedBytes: number;
	readonly maxTotalUncompressedBytes: number;
	readonly maxFiles: number;
	readonly maxCompressionRatio: number;
}

const STREAM_PUSH_CHUNK_BYTES = 1024 * 1024;
const RATIO_CHECK_MIN_UNCOMPRESSED_BYTES = 1024 * 1024;

function resolveDicomZipLimits(overrides?: DicomZipLimits): ResolvedDicomZipLimits {
	return {
		maxCompressedBytes: overrides?.maxCompressedBytes ?? DICOM_ZIP_LIMITS.MAX_COMPRESSED_BYTES,
		maxEntryUncompressedBytes:
			overrides?.maxEntryUncompressedBytes ?? DICOM_ZIP_LIMITS.MAX_ENTRY_UNCOMPRESSED_BYTES,
		maxTotalUncompressedBytes:
			overrides?.maxTotalUncompressedBytes ?? DICOM_ZIP_LIMITS.MAX_TOTAL_UNCOMPRESSED_BYTES,
		maxFiles: overrides?.maxFiles ?? DICOM_ZIP_LIMITS.MAX_FILES,
		maxCompressionRatio: overrides?.maxCompressionRatio ?? DICOM_ZIP_LIMITS.MAX_COMPRESSION_RATIO,
	};
}

function formatMb(bytes: number): string {
	return `${Math.max(1, Math.round(bytes / (1024 * 1024)))} МБ`;
}

function isUnsafeDicomZipEntryPath(rawPath: string): boolean {
	if (!rawPath || rawPath.includes("\0")) return true;
	const normalized = rawPath.replace(/\\/g, "/");
	if (normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized)) return true;
	return normalized.split("/").some((seg) => seg === "..");
}

function isMacMetadataOrDirectory(filename: string): boolean {
	const lower = filename.toLowerCase();
	return (
		lower.endsWith("/") ||
		lower.includes("__macosx") ||
		lower.includes("/._") ||
		lower.startsWith("._")
	);
}

function readUint16Le(bytes: Uint8Array, offset: number): number {
	return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8);
}

function readUint32Le(bytes: Uint8Array, offset: number): number {
	return (
		((bytes[offset] ?? 0) |
			((bytes[offset + 1] ?? 0) << 8) |
			((bytes[offset + 2] ?? 0) << 16) |
			((bytes[offset + 3] ?? 0) << 24)) >>>
		0
	);
}

/**
 * Проверяет Central Directory заголовков ZIP ДО запуска распаковки.
 * Блокирует multi-disk, ZIP64, Zip-Slip, переполнение числа файлов,
 * лимитов размера и аномального коэффициента сжатия.
 */
export function inspectDicomZipCentralDirectory(
	zipBytes: Uint8Array,
	limitOverrides?: DicomZipLimits,
): { readonly entryCount: number; readonly totalDeclaredUncompressedBytes: number } {
	const limits = resolveDicomZipLimits(limitOverrides);
	const len = zipBytes.byteLength;
	if (len > limits.maxCompressedBytes) {
		throw new Error(
			`Архив слишком велик (${formatMb(len)}). Максимум — ${formatMb(limits.maxCompressedBytes)}. Выберите папку со срезами.`,
		);
	}
	if (len < 22) {
		throw new Error("Архив повреждён или не является ZIP-файлом. Выберите папку со срезами .dcm.");
	}

	const searchStart = Math.max(0, len - 65_557);
	let eocdOffset = -1;
	for (let i = len - 22; i >= searchStart; i -= 1) {
		if (
			zipBytes[i] === 0x50 &&
			zipBytes[i + 1] === 0x4b &&
			zipBytes[i + 2] === 0x05 &&
			zipBytes[i + 3] === 0x06
		) {
			eocdOffset = i;
			break;
		}
	}
	if (eocdOffset === -1) {
		throw new Error("Не удалось прочитать структуру ZIP-архива. Проверьте файл или выберите папку со срезами.");
	}

	const diskNumber = readUint16Le(zipBytes, eocdOffset + 4);
	const cdDisk = readUint16Le(zipBytes, eocdOffset + 6);
	const diskEntries = readUint16Le(zipBytes, eocdOffset + 8);
	const entryCount = readUint16Le(zipBytes, eocdOffset + 10);
	const cdSize = readUint32Le(zipBytes, eocdOffset + 12);
	const cdOffset = readUint32Le(zipBytes, eocdOffset + 16);

	if (diskNumber !== 0 || cdDisk !== 0 || diskEntries !== entryCount) {
		throw new Error("Многотомные ZIP-архивы не поддерживаются. Выберите папку со срезами .dcm.");
	}
	if (entryCount === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) {
		throw new Error("Архив использует формат ZIP64 и слишком велик для открытия в браузере. Выберите папку со срезами.");
	}
	if (entryCount > limits.maxFiles) {
		throw new Error(
			`В архиве слишком много файлов (${entryCount}). Максимум за одну загрузку — ${limits.maxFiles}.`,
		);
	}
	if (cdOffset + cdSize > len) {
		throw new Error("Заголовок ZIP-архива повреждён. Повторите выгрузку исследования.");
	}

	const decoder = new TextDecoder("utf-8", { fatal: false });
	let cursor = cdOffset;
	let totalDeclaredUncompressedBytes = 0;

	for (let idx = 0; idx < entryCount; idx += 1) {
		if (cursor + 46 > len || readUint32Le(zipBytes, cursor) !== 0x02014b50) {
			throw new Error("Оглавление ZIP-архива повреждено. Выберите папку со срезами .dcm.");
		}
		const compressedSize = readUint32Le(zipBytes, cursor + 20);
		const uncompressedSize = readUint32Le(zipBytes, cursor + 24);
		const nameLen = readUint16Le(zipBytes, cursor + 28);
		const extraLen = readUint16Le(zipBytes, cursor + 30);
		const commentLen = readUint16Le(zipBytes, cursor + 32);
		const localHeaderOffset = readUint32Le(zipBytes, cursor + 42);
		const nextCursor = cursor + 46 + nameLen + extraLen + commentLen;
		if (nextCursor > len) {
			throw new Error("Запись в оглавлении ZIP-архива обрезана. Повторите выгрузку исследования.");
		}

		const filename = decoder.decode(zipBytes.subarray(cursor + 46, cursor + 46 + nameLen));
		if (isUnsafeDicomZipEntryPath(filename)) {
			throw new Error("Архив содержит небезопасные пути к файлам и отклонён.");
		}
		if (
			compressedSize === 0xffffffff ||
			uncompressedSize === 0xffffffff ||
			localHeaderOffset === 0xffffffff
		) {
			throw new Error("Архив содержит запись ZIP64 и отклонён. Выберите папку со срезами .dcm.");
		}
		if (localHeaderOffset + 30 > len || localHeaderOffset + compressedSize > len) {
			throw new Error("Запись в ZIP-архиве выходит за границы файла. Архив повреждён.");
		}
		if (compressedSize === 0 && uncompressedSize > 0) {
			throw new Error(
				`Архив отклонён: некорректный размер сжатия у файла «${filename.split("/").pop() || filename}».`,
			);
		}
		if (uncompressedSize > limits.maxEntryUncompressedBytes) {
			throw new Error(
				`Файл «${filename.split("/").pop() || filename}» слишком велик (${formatMb(uncompressedSize)}). Максимум на один файл — ${formatMb(limits.maxEntryUncompressedBytes)}.`,
			);
		}
		if (
			uncompressedSize > RATIO_CHECK_MIN_UNCOMPRESSED_BYTES &&
			compressedSize > 0 &&
			uncompressedSize / compressedSize > limits.maxCompressionRatio
		) {
			throw new Error(
				`Архив отклонён: подозрительно высокая степень сжатия у файла «${filename.split("/").pop() || filename}».`,
			);
		}
		totalDeclaredUncompressedBytes += uncompressedSize;
		if (totalDeclaredUncompressedBytes > limits.maxTotalUncompressedBytes) {
			throw new Error(
				`Распакованный размер архива превышает лимит ${formatMb(limits.maxTotalUncompressedBytes)}. Выберите папку со срезами .dcm.`,
			);
		}

		cursor = nextCursor;
	}

	return { entryCount, totalDeclaredUncompressedBytes };
}

function concatChunks(chunks: readonly Uint8Array[], totalBytes: number): Uint8Array {
	const out = new Uint8Array(totalBytes);
	let offset = 0;
	for (const chunk of chunks) {
		out.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return out;
}

/**
 * Потоково распаковывает проверенный буфер ZIP-архива с контролем реального числа байт
 * (останавливает подделанные заголовки до исчерпания памяти).
 */
export function unzipDicomEntriesBounded(
	zipBytes: Uint8Array,
	limitOverrides?: DicomZipLimits,
	isMounted: () => boolean = () => true,
): Record<string, Uint8Array> {
	const limits = resolveDicomZipLimits(limitOverrides);
	inspectDicomZipCentralDirectory(zipBytes, limits);

	const extracted: Record<string, Uint8Array> = Object.create(null) as Record<string, Uint8Array>;
	const activeFiles = new Set<fflate.UnzipFile>();
	let abortError: Error | null = null;
	let actualTotalBytes = 0;
	let acceptedCount = 0;

	const fail = (err: Error): void => {
		if (!abortError) abortError = err;
		for (const active of activeFiles) {
			active.terminate();
		}
		activeFiles.clear();
		for (const k of Object.keys(extracted)) delete extracted[k];
	};

	const unzipper = new fflate.Unzip();
	unzipper.register(fflate.UnzipPassThrough);
	unzipper.register(fflate.UnzipInflate);

	unzipper.onfile = (file) => {
		if (abortError || !isMounted()) return;
		if (isUnsafeDicomZipEntryPath(file.name)) {
			fail(new Error("Архив содержит небезопасные пути к файлам и отклонён."));
			return;
		}
		if (isMacMetadataOrDirectory(file.name) || isDicomdirEntry(file.name)) {
			return;
		}
		acceptedCount += 1;
		if (acceptedCount > limits.maxFiles) {
			fail(
				new Error(`В архиве слишком много файлов. Максимум за одну загрузку — ${limits.maxFiles}.`),
			);
			return;
		}
		const declaredSize = typeof file.originalSize === "number" ? file.originalSize : 0;
		const compressedSize = typeof file.size === "number" ? file.size : 0;
		if (declaredSize > limits.maxEntryUncompressedBytes) {
			fail(
				new Error(
					`Файл «${file.name.split("/").pop() || file.name}» превышает лимит ${formatMb(limits.maxEntryUncompressedBytes)}.`,
				),
			);
			return;
		}
		if (
			declaredSize > RATIO_CHECK_MIN_UNCOMPRESSED_BYTES &&
			(compressedSize === 0 || declaredSize / compressedSize > limits.maxCompressionRatio)
		) {
			fail(
				new Error(
					`Архив отклонён: подозрительно высокая степень сжатия у файла «${file.name.split("/").pop() || file.name}».`,
				),
			);
			return;
		}
		if (file.compression !== 0 && file.compression !== 8) {
			return;
		}

		const chunks: Uint8Array[] = [];
		let fileBytes = 0;
		activeFiles.add(file);

		file.ondata = (err, chunk, final) => {
			if (abortError || !isMounted()) {
				chunks.length = 0;
				activeFiles.delete(file);
				return;
			}
			if (err) {
				chunks.length = 0;
				fail(new Error(`Не удалось распаковать архив: ${err.message}`));
				return;
			}
			if (chunk.byteLength > 0) {
				fileBytes += chunk.byteLength;
				actualTotalBytes += chunk.byteLength;
				if (fileBytes > limits.maxEntryUncompressedBytes) {
					chunks.length = 0;
					fail(
						new Error(
							`Распакованный файл «${file.name.split("/").pop() || file.name}» превышает лимит ${formatMb(limits.maxEntryUncompressedBytes)}.`,
						),
					);
					return;
				}
				if (actualTotalBytes > limits.maxTotalUncompressedBytes) {
					chunks.length = 0;
					fail(
						new Error(
							`Распакованный размер архива превышает лимит ${formatMb(limits.maxTotalUncompressedBytes)}. Выберите папку со срезами .dcm.`,
						),
					);
					return;
				}
				chunks.push(chunk);
			}
			if (final) {
				activeFiles.delete(file);
				const merged = concatChunks(chunks, fileBytes);
				chunks.length = 0;
				if (isDicomEntry(file.name, merged)) {
					extracted[file.name] = merged;
				}
			}
		};

		file.start();
	};

	for (let offset = 0; offset < zipBytes.byteLength; offset += STREAM_PUSH_CHUNK_BYTES) {
		if (abortError) break;
		if (!isMounted()) {
			for (const k of Object.keys(extracted)) delete extracted[k];
			return Object.create(null) as Record<string, Uint8Array>;
		}
		const end = Math.min(offset + STREAM_PUSH_CHUNK_BYTES, zipBytes.byteLength);
		const isFinal = end >= zipBytes.byteLength;
		unzipper.push(zipBytes.subarray(offset, end), isFinal);
	}

	if (abortError) {
		throw abortError;
	}
	return extracted;
}

export async function extractZipArchive(
	zipFile: File,
	options: ZipExtractorOptions,
	limitOverrides?: DicomZipLimits,
): Promise<ParsedDicomResult[]> {
	const limits = resolveDicomZipLimits(limitOverrides);
	if (zipFile.size > limits.maxCompressedBytes) {
		throw new Error(
			`Архив слишком велик (${formatMb(zipFile.size)}). Максимум — ${formatMb(limits.maxCompressedBytes)}. Выберите папку со срезами.`,
		);
	}

	options.onProgress(0, `Распаковка архива ${zipFile.name}...`);
	const initialBuffer = new Uint8Array(await zipFile.arrayBuffer());
	const unzipped = unzipDicomEntriesBounded(initialBuffer, limits, options.isMounted);

	const entries = sortDicomEntries(Object.keys(unzipped));
	const totalFiles = entries.length;
	const results: ParsedDicomResult[] = [];
	if (totalFiles === 0) return results;

	const loader: DicomWadoLoader = await getDicomImageLoader();
	let currentIndex = 0;

	return new Promise<ParsedDicomResult[]>((resolve) => {
		const processNextBatch = () => {
			if (!options.isMounted()) {
				for (const k of Object.keys(unzipped)) delete unzipped[k];
				resolve([]);
				return;
			}

			const batchEnd = Math.min(currentIndex + BATCH_PROCESSING_CHUNK_SIZE, totalFiles);
			for (let i = currentIndex; i < batchEnd; i += 1) {
				const filename = entries[i];
				if (!filename) continue;
				const fileData = unzipped[filename];
				if (fileData) {
					const safeBytes = new Uint8Array(fileData.byteLength);
					safeBytes.set(fileData);
					const file = new File([safeBytes], filename);
					const imageId = loader.wadouri.fileManager.add(file);
					results.push({ imageId, file });
				}
				delete unzipped[filename];
			}

			currentIndex = batchEnd;
			const pct = Math.round((currentIndex / totalFiles) * 100);
			options.onProgress(
				pct,
				`Обработка срезов КЛКТ: ${currentIndex}/${totalFiles} (${results.length} DICOM)...`,
			);

			if (currentIndex < totalFiles) {
				setTimeout(processNextBatch, 0);
			} else {
				resolve(results);
			}
		};

		processNextBatch();
	});
}

/**
 * archiveInspector.ts — Layer 1: Потоковая инспекция ZIP/DICOM архивов без полной
 * распаковки, проверка Part 10 сигнатуры и безопасная авто-распаковка в кэш.
 */

import { createWriteStream } from "node:fs";
import { open, mkdir, lstat, writeFile, rename, unlink, chmod } from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createInflateRaw } from "node:zlib";
import { once } from "node:events";
import yauzl from "yauzl";
import {
	hasDicomPart10Magic,
	buildStudyManifest,
	formatStudyManifestJson,
	generateWindowsUrlShortcut,
	generateMacWeblocShortcut,
	generateMacCommandShortcut,
	type DicomArchiveInspectionResult,
} from "@dental/shared";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import {
	parseDicomIngestBuffer,
	type DicomIngestMetadata,
} from "../dicomIngestMetadataParser.js";

import {
	getNormalizedDicomArchiveExt,
	inspectNonZipArchiveForDicom,
	isUnsafeDicomArchiveEntryName,
	resolveNonZipArchiveFormat,
	unpackNonZipArchive,
} from "./nonZipArchiveInspector.js";

const logger = createApiLogger("dicomArchiveInspector");

export const SUPPORTED_DICOM_ARCHIVE_EXTENSIONS = new Set([".zip", ".7z", ".rar"]);

export function isSupportedDicomArchiveExt(fileNameOrPath: string): boolean {
	return SUPPORTED_DICOM_ARCHIVE_EXTENSIONS.has(path.extname(fileNameOrPath).toLowerCase());
}

function isUnsafeArchiveEntryName(entryName: string): boolean {
	return isUnsafeDicomArchiveEntryName(entryName);
}

function getNormalizedArchiveExt(fileName: string): string {
	return getNormalizedDicomArchiveExt(fileName);
}
import {
	ZIP_EOCD_SEARCH_WINDOW,
	ZIP_MAX_HEADER_PREFIX,
	JUNK_VIEWER_EXTENSIONS,
	JUNK_VIEWER_PATH_REGEX,
	type ZipCentralEntry,
	type StudyUnpackMetadata,
	type ArchiveStatsCollector,
} from "./types.js";

/**
 * Чтение префикса файла внутри ZIP (хранимого или сжатого Deflate)
 */
export async function readZipEntryPrefix(
	fileHandle: FileHandle,
	entry: ZipCentralEntry,
	maxBytes: number,
): Promise<Buffer | null> {
	if (entry.encrypted) return null;

	// Читаем Local File Header
	const localHdrBuf = Buffer.alloc(30);
	await fileHandle.read(localHdrBuf, 0, 30, entry.localHeaderOffset);
	if (localHdrBuf.readUInt32LE(0) !== 0x04034b50) return null;

	const fileNameLen = localHdrBuf.readUInt16LE(26);
	const extraLen = localHdrBuf.readUInt16LE(28);
	const dataStart = entry.localHeaderOffset + 30 + fileNameLen + extraLen;

	// Метод 0: Без сжатия (Store)
	if (entry.compressionMethod === 0) {
		const readLen = Math.min(entry.uncompressedSize, maxBytes);
		const buf = Buffer.alloc(readLen);
		await fileHandle.read(buf, 0, readLen, dataStart);
		return buf;
	}

	// Метод 8: Deflate
	if (entry.compressionMethod === 8) {
		return new Promise<Buffer | null>((resolve) => {
			const inflater = createInflateRaw();
			const chunks: Buffer[] = [];
			let totalOut = 0;
			let settled = false;

			const finish = (result: Buffer | null) => {
				if (settled) return;
				settled = true;
				inflater.removeAllListeners();
				inflater.destroy();
				resolve(result);
			};

			inflater.on("data", (chunk: Buffer) => {
				if (settled) return;
				const need = maxBytes - totalOut;
				if (need > 0) {
					const part = chunk.length > need ? chunk.subarray(0, need) : chunk;
					chunks.push(part);
					totalOut += part.length;
				}
				if (totalOut >= maxBytes) {
					finish(Buffer.concat(chunks, totalOut));
				}
			});

			inflater.on("error", (err: unknown) => {
				logger.debug({ err: safeLogError(err), entryName: entry.name }, "ZIP prefix inflater error");
				finish(null);
			});
			inflater.on("end", () => finish(Buffer.concat(chunks, totalOut)));

			void (async () => {
				const readBudget = Math.min(entry.compressedSize, 256 * 1024);
				const compBuf = Buffer.alloc(readBudget);
				await fileHandle.read(compBuf, 0, readBudget, dataStart);
				if (!inflater.write(compBuf)) {
					await once(inflater, "drain");
				}
				inflater.end();
			})().catch((err: unknown) => {
				logger.debug({ err: safeLogError(err), entryName: entry.name }, "ZIP prefix decompression failed");
				finish(null);
			});
		});
	}

	return null;
}

/**
 * ИНСПЕКЦИЯ ZIP-АРХИВА БЕЗ ПОЛНОЙ РАСПАКОВКИ:
 * Читает Central Directory, ищет файлы срезов и проверяет магическую 4-байтовую
 * сигнатуру DICM на 128-м байте первого среза!
 */
export async function inspectZipForDicom(
	filePath: string,
	errorsCollector?: string[],
): Promise<DicomArchiveInspectionResult> {
	let stats;
	try {
		stats = await lstat(filePath);
	} catch (err: unknown) {
		logger.debug({ err: safeLogError(err), filePath }, "ZIP archive stat failed");
		return { isDicomArchive: false, sliceCount: 0, totalArchiveBytes: 0, dicomFileNames: [], confidence: 0 };
	}

	if (stats.isSymbolicLink() || !stats.isFile()) {
		logger.warn({ filePath }, "Rejected symlink or non-file ZIP archive during inspection");
		return { isDicomArchive: false, sliceCount: 0, totalArchiveBytes: 0, dicomFileNames: [], confidence: 0 };
	}

	if (stats.size < 132) {
		return { isDicomArchive: false, sliceCount: 0, totalArchiveBytes: stats.size, dicomFileNames: [], confidence: 0 };
	}

	let fileHandle: FileHandle | null = null;
	try {
		fileHandle = await open(filePath, "r");

		// 1. Ищем EOCD (End of Central Directory)
		const tailLength = Math.min(stats.size, ZIP_EOCD_SEARCH_WINDOW);
		const tailBuf = Buffer.alloc(tailLength);
		await fileHandle.read(tailBuf, 0, tailLength, stats.size - tailLength);

		let eocdOffset = -1;
		for (let i = tailBuf.length - 22; i >= 0; i--) {
			if (tailBuf.readUInt32LE(i) === 0x06054b50) {
				eocdOffset = i;
				break;
			}
		}

		if (eocdOffset < 0) {
			return { isDicomArchive: false, sliceCount: 0, totalArchiveBytes: stats.size, dicomFileNames: [], confidence: 0 };
		}

		const totalEntries = tailBuf.readUInt16LE(eocdOffset + 10);
		const centralDirSize = tailBuf.readUInt32LE(eocdOffset + 12);
		const centralDirOffset = tailBuf.readUInt32LE(eocdOffset + 16);

		const MAX_ZIP_CENTRAL_DIR_BYTES = 32 * 1024 * 1024;
		if (
			centralDirSize > MAX_ZIP_CENTRAL_DIR_BYTES ||
			centralDirOffset + centralDirSize > stats.size
		) {
			return { isDicomArchive: false, sliceCount: 0, totalArchiveBytes: stats.size, dicomFileNames: [], confidence: 0 };
		}

		// 2. Читаем Central Directory
		const cdBuf = Buffer.alloc(centralDirSize);
		await fileHandle.read(cdBuf, 0, centralDirSize, centralDirOffset);

		const entries: ZipCentralEntry[] = [];
		let cursor = 0;
		while (cursor + 46 <= cdBuf.length && entries.length < totalEntries) {
			if (cdBuf.readUInt32LE(cursor) !== 0x02014b50) break;
			const flags = cdBuf.readUInt16LE(cursor + 8);
			const method = cdBuf.readUInt16LE(cursor + 10);
			const compSize = cdBuf.readUInt32LE(cursor + 20);
			const uncompSize = cdBuf.readUInt32LE(cursor + 24);
			const nameLen = cdBuf.readUInt16LE(cursor + 28);
			const extraLen = cdBuf.readUInt16LE(cursor + 30);
			const commLen = cdBuf.readUInt16LE(cursor + 32);
			const localOffset = cdBuf.readUInt32LE(cursor + 42);

			const nameStart = cursor + 46;
			const nameEnd = nameStart + nameLen;
			if (nameEnd > cdBuf.length) break;

			const name = cdBuf.toString("utf8", nameStart, nameEnd);
			entries.push({
				name,
				compressionMethod: method,
				compressedSize: compSize,
				uncompressedSize: uncompSize,
				localHeaderOffset: localOffset,
				encrypted: Boolean(flags & 1),
			});

			cursor = nameEnd + extraLen + commLen;
		}

		// 3. Фильтруем кандидатов в DICOM файлы с тотальным исключением мусора, Zip-Slip и сторонних ридеров
		const nonJunkEntries = entries.filter((e) => {
			if (isUnsafeArchiveEntryName(e.name)) return false;
			const ext = getNormalizedArchiveExt(e.name);
			if (JUNK_VIEWER_EXTENSIONS.has(ext)) return false;
			if (JUNK_VIEWER_PATH_REGEX.test(e.name)) return false;
			return true;
		});

		const candidateEntries = nonJunkEntries.filter((e) => {
			const lower = e.name.toLowerCase();
			return (
				lower.endsWith(".dcm") ||
				lower.endsWith(".dicom") ||
				lower.endsWith(".ima") ||
				/(?:^|\/)DICOMDIR$/i.test(e.name) ||
				/(?:^|\/)(?:CT|IMG|SERIES|SLICE)[0-9_.-]/i.test(e.name) ||
				(lower.includes("/dicom/") && !e.name.endsWith("/"))
			);
		});

		// Если явных расширений нет, но есть файлы без расширения > 132 байт (срезы томографов без .dcm)
		const finalCandidates =
			candidateEntries.length > 0
				? candidateEntries
				: nonJunkEntries.filter((e) => !e.name.endsWith("/") && e.uncompressedSize >= 132);

		if (finalCandidates.length === 0) {
			return { isDicomArchive: false, sliceCount: 0, totalArchiveBytes: stats.size, dicomFileNames: [], confidence: 0 };
		}

		// 4. Заглядываем внутрь первого файла: читаем первые байты
		const firstEntry = finalCandidates[0];
		if (!firstEntry) {
			return { isDicomArchive: false, sliceCount: 0, totalArchiveBytes: stats.size, dicomFileNames: [], confidence: 0 };
		}
		const prefixBuffer = await readZipEntryPrefix(fileHandle, firstEntry, ZIP_MAX_HEADER_PREFIX);

		if (!prefixBuffer || prefixBuffer.length < 132) {
			return { isDicomArchive: false, sliceCount: 0, totalArchiveBytes: stats.size, dicomFileNames: [], confidence: 0 };
		}

		// 5. ПРОВЕРКА МАГИЧЕСКОЙ СИГНАТУРЫ DICM
		const isPart10Dicom = hasDicomPart10Magic(prefixBuffer);
		const isDicomdir = /(?:^|\/)DICOMDIR$/i.test(firstEntry.name);

		if (!isPart10Dicom && !isDicomdir) {
			return { isDicomArchive: false, sliceCount: 0, totalArchiveBytes: stats.size, dicomFileNames: [], confidence: 0 };
		}

		// 6. Парсим метаданные первого среза
		let metadata: DicomIngestMetadata | null = null;
		try {
			metadata = parseDicomIngestBuffer(prefixBuffer);
		} catch (err: unknown) {
			logger.debug({ err: safeLogError(err), filePath }, "DICOM ingest metadata parse failed for truncated ZIP prefix");
		}

		const sliceCount = finalCandidates.length;
		const studyInstanceUid =
			metadata?.studyInstanceUid ||
			`archive.study.${path.basename(filePath).replace(/[^a-zA-Z0-9.-]/g, "_")}`;

		return {
			isDicomArchive: true,
			studyInstanceUid,
			seriesInstanceUid: metadata?.seriesInstanceUid ?? undefined,
			sopInstanceUid: metadata?.sopInstanceUid ?? undefined,
			patientName: metadata?.patientFullName ?? null,
			patientId: metadata?.patientChartNumber ?? null,
			patientBirthDate: metadata?.patientBirthDate ?? null,
			studyDate: metadata?.studyDate ?? null,
			modality: metadata?.modalityKind?.toUpperCase() ?? (sliceCount > 20 ? "CT" : "DX"),
			sliceCount,
			dimensions: metadata?.rows && metadata?.columns ? `${metadata.columns}x${metadata.rows}` : null,
			voxelSpacing: metadata?.sliceThickness ? `${metadata.sliceThickness}mm` : null,
			totalArchiveBytes: stats.size,
			dicomFileNames: finalCandidates.map((c) => c.name),
			confidence: 100,
		};
	} catch (err) {
		if (errorsCollector) {
			errorsCollector.push(`Ошибка инспекции ZIP ${filePath}: ${String(err)}`);
		}
		return { isDicomArchive: false, sliceCount: 0, totalArchiveBytes: stats.size, dicomFileNames: [], confidence: 0 };
	} finally {
		if (fileHandle) {
			await fileHandle.close();
		}
	}
}

const MAX_ZIP_ENTRY_UNCOMPRESSED_BYTES = 128 * 1024 * 1024;
const MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES = 512 * 1024 * 1024;
const MAX_ZIP_COMPRESSION_RATIO = 100;
const MAX_ZIP_ENTRIES = 5000;
const UNIX_FILE_TYPE_MASK = 0o170000;
const UNIX_SYMLINK_MODE = 0o120000;

async function assertParentDirsNotSymlink(rootDir: string, targetDir: string): Promise<boolean> {
	const rel = path.relative(rootDir, targetDir);
	if (!rel || rel === ".") return true;
	if (rel.startsWith("..") || path.isAbsolute(rel)) return false;
	const segments = rel.split(/[\\/]+/).filter(Boolean);
	let current = rootDir;
	for (const seg of segments) {
		current = path.join(current, seg);
		try {
			const st = await lstat(current);
			if (st.isSymbolicLink() || !st.isDirectory()) return false;
		} catch (err: unknown) {
			const code = typeof err === "object" && err !== null && "code" in err ? Reflect.get(err, "code") : undefined;
			if (code === "ENOENT") return true;
			return false;
		}
	}
	return true;
}

function openZipStreamLazy(zipPath: string): Promise<yauzl.ZipFile> {
	return new Promise<yauzl.ZipFile>((resolve, reject) => {
		// decodeStrings: false prevents yauzl from aborting the whole archive when encountering a Zip-Slip entry;
		// every entry name is decoded and strictly validated by isUnsafeArchiveEntryName / normalizeSafeArchiveRelativePath.
		yauzl.open(zipPath, { lazyEntries: true, autoClose: false, decodeStrings: false }, (err, zipfile) => {
			if (err || !zipfile) {
				reject(err ?? new Error("Failed to open ZIP archive"));
				return;
			}
			resolve(zipfile);
		});
	});
}

function decodeRawZipEntryName(rawName: string | Buffer): string {
	return Buffer.isBuffer(rawName) ? rawName.toString("utf8") : rawName;
}

function openZipEntryStream(zipfile: yauzl.ZipFile, entry: yauzl.Entry): Promise<NodeJS.ReadableStream> {
	return new Promise<NodeJS.ReadableStream>((resolve, reject) => {
		zipfile.openReadStream(entry, (err, stream) => {
			if (err || !stream) {
				reject(err ?? new Error(`Failed to open ZIP entry stream: ${entry.fileName}`));
				return;
			}
			resolve(stream);
		});
	});
}

function normalizeSafeArchiveRelativePath(rawEntryName: string): string | null {
	if (isUnsafeArchiveEntryName(rawEntryName)) return null;
	const posixNormalized = path.posix.normalize(rawEntryName.replace(/\\/g, "/")).replace(/^\/+/, "");
	if (
		!posixNormalized ||
		posixNormalized === "." ||
		posixNormalized === ".." ||
		posixNormalized.startsWith("../") ||
		posixNormalized.includes("\0")
	) {
		return null;
	}
	return posixNormalized;
}

/**
 * Автоматическая потоковая распаковка ZIP-архива в целевой каталог кэша через yauzl
 * (без буферизации всего файла в RAM, с защитой от symlink, Zip-Slip, bomb-ratio и коллизий имён).
 */
export async function unpackZipArchive(
	zipPath: string,
	destinationDir: string,
	studyMetadata?: StudyUnpackMetadata,
	statsCollector?: ArchiveStatsCollector,
	errorsCollector?: string[],
): Promise<string[]> {
	const extractedPaths: string[] = [];
	const stats = await lstat(zipPath);
	if (stats.isSymbolicLink() || !stats.isFile()) {
		errorsCollector?.push(`Отклонён символический/недопустимый ZIP-архив: ${zipPath}`);
		return extractedPaths;
	}
	const resolvedDest = path.resolve(destinationDir);
	await mkdir(resolvedDest, { recursive: true });

	const zipfile = await openZipStreamLazy(zipPath);
	const seenRelativePaths = new Set<string>();
	let cumulativeUncompressedBytes = 0;
	let totalEntriesSeen = 0;

	try {
		await new Promise<void>((resolve, reject) => {
			let settled = false;
			let processing = false;

			const finishOk = () => {
				if (settled) return;
				settled = true;
				resolve();
			};
			const finishErr = (err: unknown) => {
				if (settled) return;
				settled = true;
				reject(err);
			};

			zipfile.on("error", (err) => {
				logger.warn({ err: safeLogError(err), zipPath }, "yauzl ZIP stream error during unpack");
				finishErr(err);
			});

			zipfile.on("end", () => {
				if (!processing) finishOk();
			});

			zipfile.on("entry", (entry: yauzl.Entry) => {
				processing = true;
				const entryName = decodeRawZipEntryName(entry.fileName);
				void (async () => {
					// Пропускаем директории
					if (entryName.endsWith("/") || entryName.endsWith("\\")) {
						return;
					}

					// Блокируем Unix symlinks
					const unixFileType = (entry.externalFileAttributes >>> 16) & UNIX_FILE_TYPE_MASK;
					if (unixFileType === UNIX_SYMLINK_MODE) {
						logger.warn({ zipPath, entryName }, "Blocked Unix symlink inside ZIP archive");
						errorsCollector?.push(`Заблокирована символическая ссылка в архиве: ${entryName}`);
						return;
					}

					// Защита от Zip-Slip, null-байтов и абсолютных путей при сохранении структуры подпапок
					const safeRelPath = normalizeSafeArchiveRelativePath(entryName);
					if (!safeRelPath) {
						logger.warn({ zipPath, entryName }, "Blocked unsafe ZIP entry path during unpack");
						errorsCollector?.push(`Заблокирован небезопасный путь в архиве: ${entryName}`);
						return;
					}

					const lowerEntry = safeRelPath.toLowerCase();
					const ext = getNormalizedArchiveExt(safeRelPath);
					if (JUNK_VIEWER_EXTENSIONS.has(ext) || JUNK_VIEWER_PATH_REGEX.test(safeRelPath)) {
						statsCollector?.onJunkSkipped?.(entry.uncompressedSize);
						return;
					}

					totalEntriesSeen += 1;
					if (totalEntriesSeen > MAX_ZIP_ENTRIES) {
						errorsCollector?.push(`Превышен лимит числа файлов в ZIP-архиве (${MAX_ZIP_ENTRIES})`);
						throw new Error(`ZIP entry count limit exceeded (${MAX_ZIP_ENTRIES})`);
					}

					if (seenRelativePaths.has(lowerEntry)) {
						logger.warn({ zipPath, entryName: safeRelPath }, "Skipped duplicate ZIP entry path");
						return;
					}

					if (
						entry.uncompressedSize > MAX_ZIP_ENTRY_UNCOMPRESSED_BYTES ||
						cumulativeUncompressedBytes + entry.uncompressedSize > MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES ||
						(entry.compressedSize > 0 &&
							entry.uncompressedSize > 1024 * 1024 &&
							entry.uncompressedSize / entry.compressedSize > MAX_ZIP_COMPRESSION_RATIO)
					) {
						errorsCollector?.push(`Превышен безопасный лимит размера ZIP-архива для записи ${safeRelPath}`);
						throw new Error(`ZIP entry limit exceeded for ${safeRelPath}`);
					}

					const outFilePath = path.resolve(resolvedDest, safeRelPath);
					if (!outFilePath.startsWith(resolvedDest + path.sep)) {
						logger.warn({ zipPath, entryName: safeRelPath }, "ZIP entry escaped destination directory");
						return;
					}

					const parentDir = path.dirname(outFilePath);
					if (!(await assertParentDirsNotSymlink(resolvedDest, parentDir))) {
						errorsCollector?.push(`Заблокирован выход через символическую ссылку в каталоге распаковки: ${safeRelPath}`);
						return;
					}
					await mkdir(parentDir, { recursive: true });
					const tmpPath = `${outFilePath}.part-${process.pid}-${Date.now()}-${extractedPaths.length}`;

					const readStream = await openZipEntryStream(zipfile, entry);
					let entryBytes = 0;
					const prefixChunks: Buffer[] = [];
					let prefixBytes = 0;

					const guardTransform = new Transform({
						transform(chunk: Buffer, _encoding, callback) {
							entryBytes += chunk.length;
							if (
								entryBytes > MAX_ZIP_ENTRY_UNCOMPRESSED_BYTES ||
								cumulativeUncompressedBytes + entryBytes > MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES ||
								(entry.compressedSize > 0 &&
									entryBytes > 1024 * 1024 &&
									entryBytes / entry.compressedSize > MAX_ZIP_COMPRESSION_RATIO)
							) {
								callback(new Error(`ZIP decompression bomb limit exceeded for ${safeRelPath}`));
								return;
							}
							if (prefixBytes < 132) {
								const need = 132 - prefixBytes;
								prefixChunks.push(chunk.length > need ? chunk.subarray(0, need) : chunk);
								prefixBytes += Math.min(chunk.length, need);
							}
							callback(null, chunk);
						},
					});

					try {
						await pipeline(readStream, guardTransform, createWriteStream(tmpPath, { flags: "wx" }));
					} catch (streamErr: unknown) {
						await unlink(tmpPath).catch((unlinkErr: unknown) => {
							logger.debug({ err: safeLogError(unlinkErr), tmpPath }, "Cleanup of failed ZIP tmp file skipped");
						});
						throw streamErr;
					}

					if (entryBytes === 0) {
						await unlink(tmpPath).catch((unlinkErr: unknown) => {
							logger.debug({ err: safeLogError(unlinkErr), tmpPath }, "Cleanup of empty ZIP tmp file skipped");
						});
						return;
					}

					const prefixBuf = Buffer.concat(prefixChunks, prefixBytes);
					const isPart10 = hasDicomPart10Magic(prefixBuf);
					const isDicomdir = /(?:^|\/)DICOMDIR$/i.test(safeRelPath);
					const isDicomExt = ext === ".dcm" || ext === ".dicom" || ext === ".ima";

					if (!isPart10 && !isDicomdir && !isDicomExt) {
						await unlink(tmpPath).catch((unlinkErr: unknown) => {
							logger.debug({ err: safeLogError(unlinkErr), tmpPath }, "Cleanup of non-DICOM ZIP tmp file skipped");
						});
						statsCollector?.onJunkSkipped?.(entryBytes);
						return;
					}

					await rename(tmpPath, outFilePath);
					cumulativeUncompressedBytes += entryBytes;
					seenRelativePaths.add(lowerEntry);
					extractedPaths.push(outFilePath);

					if (extractedPaths.length % 10 === 0) {
						await new Promise((r) => setImmediate(r));
					}
				})()
					.then(() => {
						processing = false;
						if (!settled) zipfile.readEntry();
					})
					.catch((entryErr: unknown) => {
						processing = false;
						logger.warn({ err: safeLogError(entryErr), zipPath, entryName }, "ZIP entry unpack aborted");
						errorsCollector?.push(`Ошибка распаковки записи ${entryName}: ${safeLogError(entryErr).message ?? "файл повреждён или превышен безопасный лимит архива"}`);
						finishOk();
					});
			});

			zipfile.readEntry();
		});
	} finally {
		try {
			zipfile.close();
		} catch (closeErr: unknown) {
			logger.debug({ err: safeLogError(closeErr), zipPath }, "yauzl zipfile.close warning");
		}
	}

	// Если распакованы файлы, формируем манифест и ярлыки прямого запуска без двойного копирования срезов
	if (extractedPaths.length > 0) {
		await writeUnpackedStudyArtifacts(resolvedDest, extractedPaths, studyMetadata, errorsCollector);
	}

	return extractedPaths;
}

export async function writeUnpackedStudyArtifacts(
	resolvedDest: string,
	extractedPaths: string[],
	studyMetadata?: StudyUnpackMetadata,
	errorsCollector?: string[],
): Promise<void> {
	try {
		const dicomSlices = extractedPaths.filter((p) => !/DICOMDIR$/i.test(path.basename(p)));
		const studyUid =
			studyMetadata?.studyInstanceUid ||
			`study.${path.basename(resolvedDest)}`;
		const patientName = studyMetadata?.patientFullName || null;
		const studyDate = studyMetadata?.studyDate || null;
		const modality = studyMetadata?.modalityKind?.toUpperCase() || (dicomSlices.length > 20 ? "CT" : "DX");
		const sliceCount = studyMetadata?.sliceCount || dicomSlices.length;

		// 3. Ярлыки прямого открытия в нашей программе
		const shortcutOpts = {
			studyInstanceUid: studyUid,
		};
		const winShortcut = generateWindowsUrlShortcut(shortcutOpts);
		await writeFile(path.join(resolvedDest, "Открыть в DENTE.url"), winShortcut, "utf8");

		const macWebloc = generateMacWeblocShortcut(shortcutOpts);
		await writeFile(path.join(resolvedDest, "Открыть в DENTE.webloc"), macWebloc, "utf8");

		const macCommand = generateMacCommandShortcut(shortcutOpts);
		const macCommandPath = path.join(resolvedDest, "Открыть_в_DENTE.command");
		await writeFile(macCommandPath, macCommand, "utf8");
		if (os.platform() !== "win32") {
			try {
				await chmod(macCommandPath, 0o755);
			} catch (err: unknown) {
				logger.debug({ err: safeLogError(err), macCommandPath }, "chmod 0755 skipped for macOS command shortcut");
			}
		}

		// 4. Манифест study_manifest.json
		const manifest = buildStudyManifest({
			studyInstanceUid: studyUid,
			seriesInstanceUid: studyMetadata?.seriesInstanceUid,
			sopInstanceUid: studyMetadata?.sopInstanceUid,
			patientFullName: patientName,
			patientChartNumber: studyMetadata?.patientChartNumber,
			patientBirthDate: studyMetadata?.patientBirthDate,
			studyDate,
			modality,
			modalityKind: studyMetadata?.modalityKind || (dicomSlices.length > 20 ? "ct" : "intraoral"),
			sliceCount,
			packageLayout: dicomSlices.length === 1 ? "single_multiframe" : "series_slices",
			dimensions: studyMetadata?.rows && studyMetadata?.columns ? `${studyMetadata.columns}x${studyMetadata.rows}` : undefined,
			voxelSpacing: studyMetadata?.sliceThickness ? `${studyMetadata.sliceThickness}mm` : undefined,
			sliceThickness: studyMetadata?.sliceThickness,
			kvp: studyMetadata?.kvp,
			ma: studyMetadata?.ma,
			exposureTimeMs: studyMetadata?.exposureTimeMs,
			doseAreaProductDap: studyMetadata?.doseAreaProductDap != null ? String(studyMetadata.doseAreaProductDap) : undefined,
			effectiveDoseMsv: studyMetadata?.estimatedEffectiveDoseMsv,
			manufacturer: studyMetadata?.manufacturer,
			manufacturerModelName: studyMetadata?.manufacturerModelName,
		});

		await writeFile(
			path.join(resolvedDest, "study_manifest.json"),
			formatStudyManifestJson(manifest),
			"utf8",
		);
	} catch (err) {
		if (errorsCollector) {
			errorsCollector.push(`Не удалось создать манифест/ярлыки в ${resolvedDest}: ${String(err)}`);
		}
	}
}

export async function inspectArchiveForDicom(
	filePath: string,
	errorsCollector?: string[],
): Promise<DicomArchiveInspectionResult> {
	const nonZipFormat = resolveNonZipArchiveFormat(filePath);
	if (nonZipFormat) {
		return await inspectNonZipArchiveForDicom(filePath, nonZipFormat, errorsCollector);
	}
	return await inspectZipForDicom(filePath, errorsCollector);
}

export async function unpackArchive(
	archivePath: string,
	destinationDir: string,
	studyMetadata?: StudyUnpackMetadata,
	statsCollector?: ArchiveStatsCollector,
	errorsCollector?: string[],
): Promise<string[]> {
	const nonZipFormat = resolveNonZipArchiveFormat(archivePath);
	if (nonZipFormat) {
		return await unpackNonZipArchive(
			archivePath,
			nonZipFormat,
			destinationDir,
			studyMetadata,
			statsCollector,
			errorsCollector,
			writeUnpackedStudyArtifacts,
		);
	}
	return await unpackZipArchive(
		archivePath,
		destinationDir,
		studyMetadata,
		statsCollector,
		errorsCollector,
	);
}

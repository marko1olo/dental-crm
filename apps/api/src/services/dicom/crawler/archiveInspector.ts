/**
 * archiveInspector.ts — Layer 1: Потоковая инспекция ZIP/DICOM архивов без полной
 * распаковки, проверка Part 10 сигнатуры и безопасная авто-распаковка в кэш.
 */

import { createWriteStream } from "node:fs";
import { lstat, mkdir, rename, unlink, writeFile, chmod } from "node:fs/promises";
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
	ZIP_MAX_HEADER_PREFIX,
	JUNK_VIEWER_EXTENSIONS,
	JUNK_VIEWER_PATH_REGEX,
	buildContentHashArchiveStudyUid,
	recordCrawlerError,
	type ZipCentralEntry,
	type StudyUnpackMetadata,
	type ArchiveStatsCollector,
	type ErrorCollector,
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
	if (
		!Number.isFinite(maxBytes) ||
		maxBytes <= 0 ||
		!Number.isFinite(entry.localHeaderOffset) ||
		entry.localHeaderOffset < 0 ||
		!Number.isFinite(entry.uncompressedSize) ||
		entry.uncompressedSize < 0 ||
		!Number.isFinite(entry.compressedSize) ||
		entry.compressedSize < 0
	) {
		return null;
	}
	const safeMaxBytes = Math.min(Math.floor(maxBytes), ZIP_MAX_HEADER_PREFIX);
	const fileStat = await fileHandle.stat();
	if (entry.localHeaderOffset + 30 > fileStat.size) return null;

	// Читаем Local File Header
	const localHdrBuf = Buffer.alloc(30);
	const hdrRead = await fileHandle.read(localHdrBuf, 0, 30, entry.localHeaderOffset);
	if (hdrRead.bytesRead < 30) return null;
	if (localHdrBuf.readUInt32LE(0) !== 0x04034b50) return null;

	const fileNameLen = localHdrBuf.readUInt16LE(26);
	const extraLen = localHdrBuf.readUInt16LE(28);
	const dataStart = entry.localHeaderOffset + 30 + fileNameLen + extraLen;
	if (dataStart >= fileStat.size) return null;
	const availableBytes = fileStat.size - dataStart;

	// Метод 0: Без сжатия (Store)
	if (entry.compressionMethod === 0) {
		const readLen = Math.min(entry.uncompressedSize, safeMaxBytes, availableBytes);
		if (readLen <= 0) return Buffer.alloc(0);
		const buf = Buffer.alloc(readLen);
		const { bytesRead } = await fileHandle.read(buf, 0, readLen, dataStart);
		return buf.subarray(0, bytesRead);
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
				const need = safeMaxBytes - totalOut;
				if (need > 0) {
					const part = chunk.length > need ? chunk.subarray(0, need) : chunk;
					chunks.push(part);
					totalOut += part.length;
				}
				if (totalOut >= safeMaxBytes) {
					finish(Buffer.concat(chunks, totalOut));
				}
			});

			inflater.on("error", (err: unknown) => {
				logger.debug({ err: safeLogError(err), entryName: entry.name }, "ZIP prefix inflater error");
				finish(null);
			});
			inflater.on("end", () => finish(Buffer.concat(chunks, totalOut)));

			void (async () => {
				const readBudget = Math.min(entry.compressedSize, 256 * 1024, availableBytes);
				if (readBudget <= 0) {
					finish(null);
					return;
				}
				const compBuf = Buffer.alloc(readBudget);
				const { bytesRead } = await fileHandle.read(compBuf, 0, readBudget, dataStart);
				const payload = bytesRead < readBudget ? compBuf.subarray(0, bytesRead) : compBuf;
				if (!inflater.write(payload)) {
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
 * Потоково читает Central Directory через yauzl (поддержка ZIP64 и 0 пиков на 32 МБ CD в RAM),
 * ищет файлы срезов и проверяет магическую 4-байтовую сигнатуру DICM на 128-м байте первого среза!
 */
export async function inspectZipForDicom(
	filePath: string,
	errorsCollector?: ErrorCollector,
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

	let zipfile: yauzl.ZipFile | null = null;
	try {
		zipfile = await openZipStreamLazy(filePath);
		const nonJunkEntries: Array<{ entry: yauzl.Entry; safeRelPath: string }> = [];
		let totalEntriesSeen = 0;

		await new Promise<void>((resolve, reject) => {
			if (!zipfile) {
				resolve();
				return;
			}
			let settled = false;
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
			zipfile.on("error", finishErr);
			zipfile.on("end", finishOk);
			zipfile.on("entry", (entry: yauzl.Entry) => {
				totalEntriesSeen += 1;
				if (totalEntriesSeen > MAX_ZIP_ENTRIES) {
					finishErr(new Error(`ZIP entry count limit exceeded (${MAX_ZIP_ENTRIES})`));
					return;
				}
				const rawName = decodeRawZipEntryName(entry.fileName);
				if (rawName.endsWith("/") || rawName.endsWith("\\")) {
					zipfile?.readEntry();
					return;
				}
				const unixFileType = (entry.externalFileAttributes >>> 16) & UNIX_FILE_TYPE_MASK;
				if (unixFileType === UNIX_SYMLINK_MODE) {
					zipfile?.readEntry();
					return;
				}
				const safeRelPath = normalizeSafeArchiveRelativePath(rawName);
				if (!safeRelPath) {
					zipfile?.readEntry();
					return;
				}
				const ext = getNormalizedArchiveExt(safeRelPath);
				if (JUNK_VIEWER_EXTENSIONS.has(ext) || JUNK_VIEWER_PATH_REGEX.test(safeRelPath)) {
					zipfile?.readEntry();
					return;
				}
				nonJunkEntries.push({ entry, safeRelPath });
				zipfile?.readEntry();
			});
			zipfile.readEntry();
		});

		const candidateEntries = nonJunkEntries.filter(({ safeRelPath }) => {
			const lower = safeRelPath.toLowerCase();
			return (
				lower.endsWith(".dcm") ||
				lower.endsWith(".dicom") ||
				lower.endsWith(".ima") ||
				/(?:^|\/)DICOMDIR$/i.test(safeRelPath) ||
				/(?:^|\/)(?:CT|IMG|SERIES|SLICE)[0-9_.-]/i.test(safeRelPath) ||
				lower.includes("/dicom/")
			);
		});

		const finalCandidates =
			candidateEntries.length > 0
				? candidateEntries
				: nonJunkEntries.filter(({ entry }) => entry.uncompressedSize >= 132);

		if (finalCandidates.length === 0) {
			return { isDicomArchive: false, sliceCount: 0, totalArchiveBytes: stats.size, dicomFileNames: [], confidence: 0 };
		}

		let matchedCandidate: { entry: yauzl.Entry; safeRelPath: string } | null = null;
		let matchedPrefixBuffer: Buffer | null = null;
		const probeCandidates = finalCandidates.slice(0, MAX_INSPECT_PROBE_CANDIDATES);

		for (const candidate of probeCandidates) {
			// Skip encrypted or oversized candidate entries cleanly instead of failing on the first non-DICOM/locked file
			if ((candidate.entry.generalPurposeBitFlag & 1) !== 0) {
				recordCrawlerError(errorsCollector, `ZIP-архив защищён паролем: ${candidate.safeRelPath}`);
				continue;
			}
			if (candidate.entry.uncompressedSize > MAX_ZIP_ENTRY_UNCOMPRESSED_BYTES) {
				recordCrawlerError(errorsCollector, `Превышен безопасный лимит размера записи ZIP: ${candidate.safeRelPath}`);
				continue;
			}

			const readStream = await openZipEntryStream(zipfile, candidate.entry);
			const prefixBuffer = await new Promise<Buffer | null>((resolve) => {
				const chunks: Buffer[] = [];
				let totalOut = 0;
				let settled = false;
				const finish = (buf: Buffer | null) => {
					if (settled) return;
					settled = true;
					if ("destroy" in readStream && typeof readStream.destroy === "function") {
						readStream.destroy();
					}
					resolve(buf);
				};
				readStream.on("data", (rawChunk: Buffer | string) => {
					if (settled) return;
					const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
					const need = ZIP_MAX_HEADER_PREFIX - totalOut;
					if (need > 0) {
						const part = chunk.length > need ? chunk.subarray(0, need) : chunk;
						chunks.push(part);
						totalOut += part.length;
					}
					if (totalOut >= ZIP_MAX_HEADER_PREFIX) {
						finish(Buffer.concat(chunks, totalOut));
					}
				});
				readStream.on("end", () => finish(Buffer.concat(chunks, totalOut)));
				readStream.on("error", (streamErr: unknown) => {
					logger.debug({ err: safeLogError(streamErr), filePath }, "ZIP prefix stream error during inspection");
					finish(null);
				});
			});

			if (!prefixBuffer || prefixBuffer.length < 132) {
				continue;
			}

			const isPart10Dicom = hasDicomPart10Magic(prefixBuffer);
			const isDicomdir = /(?:^|\/)DICOMDIR$/i.test(candidate.safeRelPath);
			if (isPart10Dicom || isDicomdir) {
				matchedCandidate = candidate;
				matchedPrefixBuffer = prefixBuffer;
				break;
			}
		}

		if (!matchedCandidate || !matchedPrefixBuffer) {
			return { isDicomArchive: false, sliceCount: 0, totalArchiveBytes: stats.size, dicomFileNames: [], confidence: 0 };
		}

		const prefixBuffer = matchedPrefixBuffer;

		let metadata: DicomIngestMetadata | null = null;
		try {
			metadata = parseDicomIngestBuffer(prefixBuffer);
		} catch (err: unknown) {
			logger.debug({ err: safeLogError(err), filePath }, "DICOM ingest metadata parse failed for truncated ZIP prefix");
		}

		const sliceCount = finalCandidates.length;
		const studyInstanceUid =
			metadata?.studyInstanceUid || (await buildContentHashArchiveStudyUid(filePath));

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
			dicomFileNames: finalCandidates.map((c) => c.safeRelPath),
			confidence: 100,
		};
	} catch (err) {
		recordCrawlerError(errorsCollector, `Ошибка инспекции ZIP ${filePath}: ${String(err)}`);
		logger.warn({ err: safeLogError(err), filePath }, "ZIP inspection failed");
		return { isDicomArchive: false, sliceCount: 0, totalArchiveBytes: stats.size, dicomFileNames: [], confidence: 0 };
	} finally {
		if (zipfile) {
			try {
				zipfile.close();
			} catch (closeErr: unknown) {
				logger.debug({ err: safeLogError(closeErr), filePath }, "yauzl zipfile.close warning in inspect");
			}
		}
	}
}

const MAX_ZIP_ENTRY_UNCOMPRESSED_BYTES = 128 * 1024 * 1024;
// Streaming unpack uses constant RAM (~64 KB chunks), while 512 MB stays aligned with
// nonZipArchiveInspector.ts / externalCtMediaService.ts / 08P §1.2 as a clinic HDD disk-bomb cap.
const MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES = 512 * 1024 * 1024;
const MAX_ZIP_COMPRESSION_RATIO = 100;
const MAX_ZIP_ENTRIES = 5000;
const MAX_INSPECT_PROBE_CANDIDATES = 5;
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
	errorsCollector?: ErrorCollector,
	renameFileFn: (srcPath: string, destPath: string) => Promise<void> = rename,
): Promise<string[]> {
	const extractedPaths: string[] = [];
	const stats = await lstat(zipPath);
	if (stats.isSymbolicLink() || !stats.isFile()) {
		recordCrawlerError(errorsCollector, `Отклонён символический/недопустимый ZIP-архив: ${zipPath}`);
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
						recordCrawlerError(errorsCollector, `Заблокирована символическая ссылка в архиве: ${entryName}`);
						return;
					}

					// Защита от Zip-Slip, null-байтов и абсолютных путей при сохранении структуры подпапок
					const safeRelPath = normalizeSafeArchiveRelativePath(entryName);
					if (!safeRelPath) {
						logger.warn({ zipPath, entryName }, "Blocked unsafe ZIP entry path during unpack");
						recordCrawlerError(errorsCollector, `Заблокирован небезопасный путь в архиве: ${entryName}`);
						throw new Error(`Invalid relative path in ZIP archive: ${entryName}`);
					}

					const lowerEntry = safeRelPath.toLowerCase();
					const ext = getNormalizedArchiveExt(safeRelPath);
					if (JUNK_VIEWER_EXTENSIONS.has(ext) || JUNK_VIEWER_PATH_REGEX.test(safeRelPath)) {
						statsCollector?.onJunkSkipped?.(entry.uncompressedSize);
						return;
					}

					totalEntriesSeen += 1;
					if (totalEntriesSeen > MAX_ZIP_ENTRIES) {
						recordCrawlerError(errorsCollector, `Превышен лимит числа файлов в ZIP-архиве (${MAX_ZIP_ENTRIES})`);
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
						recordCrawlerError(errorsCollector, `Превышен безопасный лимит размера ZIP-архива для записи ${safeRelPath}`);
						throw new Error(`ZIP entry limit exceeded for ${safeRelPath}`);
					}

					const outFilePath = path.resolve(resolvedDest, safeRelPath);
					if (!outFilePath.startsWith(resolvedDest + path.sep)) {
						logger.warn({ zipPath, entryName: safeRelPath }, "ZIP entry escaped destination directory");
						return;
					}

					const parentDir = path.dirname(outFilePath);
					if (!(await assertParentDirsNotSymlink(resolvedDest, parentDir))) {
						recordCrawlerError(errorsCollector, `Заблокирован выход через символическую ссылку в каталоге распаковки: ${safeRelPath}`);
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

					if (!isPart10 && !isDicomdir) {
						await unlink(tmpPath).catch((unlinkErr: unknown) => {
							logger.debug({ err: safeLogError(unlinkErr), tmpPath }, "Cleanup of non-DICOM ZIP tmp file skipped");
						});
						statsCollector?.onJunkSkipped?.(entryBytes);
						return;
					}

					try {
						await renameFileFn(tmpPath, outFilePath);
					} catch (renameErr: unknown) {
						await unlink(tmpPath).catch((unlinkErr: unknown) => {
							const code =
								typeof unlinkErr === "object" && unlinkErr !== null && "code" in unlinkErr
									? Reflect.get(unlinkErr, "code")
									: undefined;
							if (code !== "ENOENT") {
								logger.debug({ err: safeLogError(unlinkErr), tmpPath }, "Cleanup of failed ZIP rename tmp file skipped");
							}
						});
						throw renameErr;
					}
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
						recordCrawlerError(
							errorsCollector,
							`Ошибка распаковки записи ${entryName}: ${safeLogError(entryErr).message ?? "файл повреждён или превышен безопасный лимит архива"}`,
						);
						finishErr(entryErr);
					});
			});

			zipfile.readEntry();
		});
	} catch (unpackErr) {
		// Remove any partially extracted slices so corrupt/aborted archives never masquerade as valid studies
		const partialFiles = extractedPaths.splice(0);
		await Promise.all(
			partialFiles.map((partialPath) =>
				unlink(partialPath).catch((unlinkErr: unknown) => {
					logger.debug({ err: safeLogError(unlinkErr), partialPath }, "Partial ZIP extract cleanup skipped");
				}),
			),
		);
		throw unpackErr;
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
	errorsCollector?: ErrorCollector,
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
		logger.warn(
			{ err: safeLogError(err), resolvedDest },
			"Failed to create unpacked DICOM study artifacts (manifest/shortcuts)",
		);
		recordCrawlerError(
			errorsCollector,
			`Не удалось создать манифест/ярлыки в ${resolvedDest}: ${String(err)}`,
		);
	}
}

export async function inspectArchiveForDicom(
	filePath: string,
	errorsCollector?: ErrorCollector,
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
	errorsCollector?: ErrorCollector,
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

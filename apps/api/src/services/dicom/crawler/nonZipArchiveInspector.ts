/**
 * nonZipArchiveInspector.ts — Безопасная инспекция и распаковка .7z / .rar DICOM-архивов
 * поверх существующего SSOT `migration/formats/archiveContainers.ts` (7zip-bin, node-unrar-js).
 * Запрещает полную буферизацию архивов в ОЗУ, блокирует Zip-Slip, symlink, .exe/.bat/.cmd и bomb-лимиты.
 */

import { mkdtemp, open, rm, unlink } from "node:fs/promises";
import { lstat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
	hasDicomPart10Magic,
	type DicomArchiveInspectionResult,
} from "@dental/shared";
import {
	extractArchiveEntriesToDir,
	extractArchiveEntryToFile,
	listArchiveEntries,
} from "../../../migration/formats/archiveContainers.js";
import {
	ArchiveSecurityError,
	type StreamZipOptions,
} from "../../../migration/formats/archiveUnpacker.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import { readFilePrefixAsync } from "../../../routes/imaging/dicomParsing.js";
import {
	parseDicomIngestBuffer,
	type DicomIngestMetadata,
} from "../dicomIngestMetadataParser.js";
import {
	JUNK_VIEWER_EXTENSIONS,
	JUNK_VIEWER_PATH_REGEX,
	ZIP_MAX_HEADER_PREFIX,
	buildContentHashArchiveStudyUid,
	recordCrawlerError,
	type ArchiveStatsCollector,
	type ErrorCollector,
	type StudyUnpackMetadata,
} from "./types.js";

const logger = createApiLogger("dicomNonZipArchiveInspector");

export const MAX_DICOM_ARCHIVE_ENTRY_BYTES = 128 * 1024 * 1024;
export const MAX_DICOM_ARCHIVE_TOTAL_BYTES = 512 * 1024 * 1024;
export const MAX_DICOM_ARCHIVE_COMPRESSION_RATIO = 100;
export const MAX_DICOM_ARCHIVE_ENTRIES = 5000;
export const MAX_INSPECT_PROBE_CANDIDATES = 5;

export function getNormalizedDicomArchiveExt(fileName: string): string {
	// Strip NTFS trailing spaces/dots so "viewer.exe " or "script.bat." cannot bypass the blocklist
	const cleaned = fileName.trim().replace(/[. ]+$/, "").toLowerCase();
	return path.extname(cleaned);
}

export function isUnsafeDicomArchiveEntryName(entryName: string): boolean {
	if (!entryName || entryName.includes("\0")) return true;
	if (/^[\\/]/.test(entryName) || /^[a-zA-Z]:/.test(entryName)) return true;
	const segments = entryName.split(/[\\/]+/);
	return segments.includes("..");
}

export function resolveNonZipArchiveFormat(
	filePath: string,
): "seven_zip" | "rar" | null {
	const ext = path.extname(filePath).toLowerCase();
	if (ext === ".7z") return "seven_zip";
	if (ext === ".rar") return "rar";
	return null;
}

function isJunkDicomArchiveEntry(cleanPath: string): boolean {
	if (isUnsafeDicomArchiveEntryName(cleanPath)) return true;
	const ext = getNormalizedDicomArchiveExt(cleanPath);
	if (JUNK_VIEWER_EXTENSIONS.has(ext)) return true;
	if (JUNK_VIEWER_PATH_REGEX.test(cleanPath)) return true;
	return false;
}

function isDicomCandidateEntry(entryName: string): boolean {
	const lower = entryName.toLowerCase();
	return (
		lower.endsWith(".dcm") ||
		lower.endsWith(".dicom") ||
		lower.endsWith(".ima") ||
		/(?:^|\/)DICOMDIR$/i.test(entryName) ||
		/(?:^|\/)(?:CT|IMG|SERIES|SLICE)[0-9_.-]/i.test(entryName) ||
		(lower.includes("/dicom/") && !entryName.endsWith("/"))
	);
}

function buildDicomArchiveOptions(
	onJunkSkipped?: (bytes: number) => void,
): StreamZipOptions {
	return {
		maxEntries: MAX_DICOM_ARCHIVE_ENTRIES,
		maxEntryBytes: MAX_DICOM_ARCHIVE_ENTRY_BYTES,
		maxTotalBytes: MAX_DICOM_ARCHIVE_TOTAL_BYTES,
		maxCompressionRatio: MAX_DICOM_ARCHIVE_COMPRESSION_RATIO,
		quarantineUnsafeEntries: true,
		skipEntry: (cleanPath, rawSizeBytes) => {
			if (!isJunkDicomArchiveEntry(cleanPath)) return false;
			onJunkSkipped?.(rawSizeBytes);
			return true;
		},
	};
}

/**
 * Читает только оглавление .7z / .rar и распаковывает ровно 1 первый срез
 * во временный каталог для проверки сигнатуры Part 10 DICM и разбора тегов.
 */
export async function inspectNonZipArchiveForDicom(
	filePath: string,
	formatId: "seven_zip" | "rar",
	errorsCollector?: ErrorCollector,
): Promise<DicomArchiveInspectionResult> {
	let stats: Awaited<ReturnType<typeof lstat>>;
	try {
		stats = await lstat(filePath);
	} catch (err: unknown) {
		logger.debug({ err: safeLogError(err), filePath }, "Non-ZIP archive stat failed");
		return { isDicomArchive: false, sliceCount: 0, totalArchiveBytes: 0, dicomFileNames: [], confidence: 0 };
	}

	if (stats.isSymbolicLink() || !stats.isFile()) {
		logger.warn({ filePath }, "Rejected symlink or non-file non-ZIP archive during inspection");
		return { isDicomArchive: false, sliceCount: 0, totalArchiveBytes: 0, dicomFileNames: [], confidence: 0 };
	}

	if (stats.size < 32) {
		return { isDicomArchive: false, sliceCount: 0, totalArchiveBytes: stats.size, dicomFileNames: [], confidence: 0 };
	}

	let probeTempDir: string | null = null;
	try {
		const options = buildDicomArchiveOptions();
		const listing = await listArchiveEntries(filePath, formatId, options);
		for (const warning of listing.warnings) {
			recordCrawlerError(errorsCollector, warning);
		}

		const explicitCandidates = listing.entries.filter((e) => isDicomCandidateEntry(e.entryName));
		const finalCandidates =
			explicitCandidates.length > 0
				? explicitCandidates
				: listing.entries.filter((e) => e.declaredUncompressedBytes >= 132);

		if (finalCandidates.length === 0) {
			return { isDicomArchive: false, sliceCount: 0, totalArchiveBytes: stats.size, dicomFileNames: [], confidence: 0 };
		}

		probeTempDir = await mkdtemp(path.join(tmpdir(), "dente-dicom-arc-probe-"));
		const probeCandidates = finalCandidates.slice(0, MAX_INSPECT_PROBE_CANDIDATES);
		let matchedCandidate: (typeof finalCandidates)[number] | null = null;
		let matchedPrefixBuffer: Buffer | null = null;

		for (const candidate of probeCandidates) {
			const extractedProbe = await extractArchiveEntryToFile(
				filePath,
				formatId,
				candidate.entryName,
				probeTempDir,
				options,
			);
			if (!extractedProbe) {
				continue;
			}
			try {
				const prefixBuffer = await readFilePrefixAsync(extractedProbe.filePath, ZIP_MAX_HEADER_PREFIX);
				if (prefixBuffer.length < 132) {
					continue;
				}
				const isPart10Dicom = hasDicomPart10Magic(prefixBuffer);
				const isDicomdir = /(?:^|\/)DICOMDIR$/i.test(candidate.entryName);
				if (isPart10Dicom || isDicomdir) {
					matchedCandidate = candidate;
					matchedPrefixBuffer = prefixBuffer;
					break;
				}
			} finally {
				await unlink(extractedProbe.filePath).catch((unlinkErr: unknown) => {
					const code =
						typeof unlinkErr === "object" && unlinkErr !== null && "code" in unlinkErr
							? Reflect.get(unlinkErr, "code")
							: undefined;
					if (code !== "ENOENT") {
						logger.debug({ err: safeLogError(unlinkErr), filePath: extractedProbe.filePath }, "Probe candidate cleanup skipped");
					}
				});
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
			logger.debug({ err: safeLogError(err), filePath }, "DICOM ingest metadata parse failed for non-ZIP prefix");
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
			dicomFileNames: finalCandidates.map((c) => c.entryName),
			confidence: 100,
		};
	} catch (err: unknown) {
		const msg = err instanceof ArchiveSecurityError ? err.message : String(err);
		recordCrawlerError(errorsCollector, `Ошибка инспекции архива ${filePath}: ${msg}`);
		logger.warn({ err: safeLogError(err), filePath, formatId }, "Non-ZIP DICOM archive inspection failed");
		return { isDicomArchive: false, sliceCount: 0, totalArchiveBytes: stats.size, dicomFileNames: [], confidence: 0 };
	} finally {
		if (probeTempDir) {
			await rm(probeTempDir, { recursive: true, force: true }).catch((rmErr: unknown) => {
				logger.warn({ err: safeLogError(rmErr), probeTempDir }, "Failed to remove non-ZIP DICOM probe dir");
			});
		}
	}
}

async function readMagicPrefixAsync(filePath: string): Promise<Buffer> {
	const handle = await open(filePath, "r");
	try {
		const buf = Buffer.alloc(132);
		const { bytesRead } = await handle.read(buf, 0, 132, 0);
		return buf.subarray(0, bytesRead);
	} finally {
		await handle.close();
	}
}

/**
 * Безопасная распаковка .7z / .rar DICOM-архива в целевой каталог с фильтрацией .exe/.dll/мусора,
 * проверкой Zip-Slip/symlink, лимитами 128 МБ/файл и 512 МБ/архив, и записью манифеста.
 */
export async function unpackNonZipArchive(
	archivePath: string,
	formatId: "seven_zip" | "rar",
	destinationDir: string,
	studyMetadata: StudyUnpackMetadata | undefined,
	statsCollector: ArchiveStatsCollector | undefined,
	errorsCollector: ErrorCollector | undefined,
	writeArtifacts: (
		resolvedDest: string,
		extractedPaths: string[],
		studyMetadata: StudyUnpackMetadata | undefined,
		errorsCollector: ErrorCollector | undefined,
	) => Promise<void>,
): Promise<string[]> {
	const stats = await lstat(archivePath);
	if (stats.isSymbolicLink() || !stats.isFile()) {
		recordCrawlerError(errorsCollector, `Отклонён символический/недопустимый архив: ${archivePath}`);
		return [];
	}

	const options = buildDicomArchiveOptions((bytes) => statsCollector?.onJunkSkipped?.(bytes));
	const resolvedDest = path.resolve(destinationDir);
	const extractedDicomPaths: string[] = [];
	let extractedFiles: Array<{ filePath: string; entryName: string }> = [];
	let listingEntryNames: string[] = [];

	try {
		const listing = await listArchiveEntries(archivePath, formatId, options);
		for (const warning of listing.warnings) {
			recordCrawlerError(errorsCollector, warning);
		}
		if (listing.entries.length === 0) return [];
		listingEntryNames = listing.entries.map((entry) => entry.entryName);

		extractedFiles = await extractArchiveEntriesToDir(
			archivePath,
			formatId,
			listingEntryNames,
			resolvedDest,
			options,
		);

		for (let i = 0; i < extractedFiles.length; i += 1) {
			const item = extractedFiles[i];
			if (!item) continue;
			const fileInfo = await lstat(item.filePath);
			if (fileInfo.isSymbolicLink() || !fileInfo.isFile() || fileInfo.size === 0) {
				await unlink(item.filePath).catch((unlinkErr: unknown) => {
					logger.debug({ err: safeLogError(unlinkErr), filePath: item.filePath }, "Skipped cleanup of invalid extracted entry");
				});
				continue;
			}

			const prefixBuf = await readMagicPrefixAsync(item.filePath);
			const isPart10 = hasDicomPart10Magic(prefixBuf);
			const isDicomdir = /(?:^|\/)DICOMDIR$/i.test(item.entryName);

			if (!isPart10 && !isDicomdir) {
				await unlink(item.filePath).catch((unlinkErr: unknown) => {
					logger.debug({ err: safeLogError(unlinkErr), filePath: item.filePath }, "Skipped cleanup of non-DICOM extracted entry");
				});
				statsCollector?.onJunkSkipped?.(fileInfo.size);
				continue;
			}

			extractedDicomPaths.push(item.filePath);
			if (i > 0 && i % 10 === 0) {
				await new Promise((r) => setImmediate(r));
			}
		}
	} catch (err: unknown) {
		const partialFiles = new Set<string>([
			...extractedDicomPaths.splice(0),
			...extractedFiles.map((item) => item.filePath),
		]);
		await Promise.all(
			Array.from(partialFiles).map((partialPath) =>
				unlink(partialPath).catch((unlinkErr: unknown) => {
					const code =
						typeof unlinkErr === "object" && unlinkErr !== null && "code" in unlinkErr
							? Reflect.get(unlinkErr, "code")
							: undefined;
					if (code !== "ENOENT") {
						logger.debug(
							{ err: safeLogError(unlinkErr), partialPath },
							"Partial non-ZIP extract cleanup skipped",
						);
					}
				}),
			),
		);
		const msg = err instanceof ArchiveSecurityError ? err.message : String(err);
		recordCrawlerError(errorsCollector, `Ошибка распаковки архива ${archivePath}: ${msg}`);
		logger.warn({ err: safeLogError(err), archivePath, formatId }, "Non-ZIP DICOM archive unpack aborted");
	}

	if (extractedDicomPaths.length > 0) {
		await writeArtifacts(resolvedDest, extractedDicomPaths, studyMetadata, errorsCollector);
	}

	return extractedDicomPaths;
}

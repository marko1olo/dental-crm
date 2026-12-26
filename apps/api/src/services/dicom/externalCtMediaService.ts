/**
 * externalCtMediaService.ts — Safe External CT Flash/CD/Archive Scanner & Importer (H2-Delta)
 *
 * Security invariants:
 * - ZERO executable execution (`0` spawn/execFile, skips `.exe/.msi/.bat/.cmd/.ps1/.vbs/.dll/.scr/autorun.inf`).
 * - Skips symlinks (`fs.lstat`) to prevent directory escape / loop traps.
 * - Verifies true DICOM Part 10 `DICM` magic at byte offset 128..132 (or DICOMDIR marker).
 * - Imports strictly sequentially (`concurrency = 1`) with patient mismatch protection.
 */

import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type {
	ExternalCtDetectedSeries,
	ExternalCtImportRequest,
	ExternalCtImportResult,
	ExternalCtPatientCandidate,
	ExternalCtScanRequest,
	ExternalCtScanResult,
} from "@dental/shared";
import dicomParser from "dicom-parser";
import { and, eq, ilike, isNull } from "drizzle-orm";
import yauzl from "yauzl";
import { withTenantReadCtx } from "../../db/rls.js";
import * as schema from "../../db/schema.js";
import { createApiLogger } from "../../observability/index.js";
import { cleanDicomText } from "../../routes/imaging/dicomParsingModules/dicomTagCoreReader.js";
import { generateStudyWebpPreviewsOffTx } from "./dicomPreviewCacheGenerator.js";
import { dicomStudyIngestService } from "./dicomStudyIngestService.js";

const logger = createApiLogger("externalCtMediaService");

const BLOCKED_EXECUTABLE_NAMES = new Set([
	"autorun.inf",
	"desktop.ini",
	"thumbs.db",
]);

const BLOCKED_EXECUTABLE_EXTS = new Set([
	".exe",
	".dll",
	".sys",
	".drv",
	".bat",
	".cmd",
	".ps1",
	".psm1",
	".vbs",
	".vbe",
	".js",
	".jse",
	".wsf",
	".wsh",
	".msi",
	".msp",
	".scr",
	".com",
	".cpl",
	".hta",
]);

const MAX_SCAN_DEPTH = 10;
const MAX_SINGLE_DICOM_BYTES = 128 * 1024 * 1024;
const MAX_DICOM_HEADER_READ_BYTES = 256 * 1024;
const MAX_ZIP_ENTRY_BYTES = 128 * 1024 * 1024;
const MAX_ZIP_TOTAL_BYTES = 512 * 1024 * 1024;
const MAX_ZIP_COMPRESSION_RATIO = 100;

const SENSITIVE_PATH_PATTERNS = [
	/(?:^|[\\/])\.env(?:\.|$)/i,
	/(?:^|[\\/])\.git(?:[\\/]|$)/i,
	/(?:^|[\\/])\.ssh(?:[\\/]|$)/i,
	/(?:^|[\\/])windows[\\/]system32(?:[\\/]|$)/i,
	/^\/etc(?:\/|$)/i,
	/^\/proc(?:\/|$)/i,
	/^\/root(?:\/|$)/i,
	/(?:^|[\\/])appdata(?:[\\/]|$)/i,
];

export function validateExternalCtRootPath(rawPath: string): string {
	const trimmed = typeof rawPath === "string" ? rawPath.trim() : "";
	if (!trimmed) {
		throw new Error("Путь к внешнему носителю КТ не указан.");
	}
	if (trimmed.includes("\0")) {
		throw new Error("Недопустимый путь к носителю КТ (null-byte).");
	}
	if (/^(?:\\\\|\/\/)/.test(trimmed)) {
		throw new Error("Сетевые UNC/device пути запрещены для сканирования внешнего КТ-носителя.");
	}
	const rawSegments = trimmed.split(/[\\/]+/);
	if (rawSegments.includes("..")) {
		throw new Error("Недопустимый путь к носителю КТ (обнаружен обход каталогов '..').");
	}
		const raw = path.resolve(trimmed);
		const normalizedResolved = raw.replace(/\\/g, "/").toLowerCase();
		const normalizedOsTmp = os.tmpdir().replace(/\\/g, "/").toLowerCase();
		const isWithinOsTmp =
			normalizedResolved === normalizedOsTmp ||
			normalizedResolved.startsWith(`${normalizedOsTmp}/`);
		for (const pattern of SENSITIVE_PATH_PATTERNS) {
			if (isWithinOsTmp && /appdata/i.test(pattern.source)) continue;
			if (pattern.test(trimmed) || pattern.test(raw)) {
				throw new Error("Доступ к системным и конфигурационным каталогам запрещён.");
			}
		}
		return raw;
}

export function isUnsafeZipEntryPath(entryName: string): boolean {
	if (!entryName || entryName.includes("\0")) return true;
	if (/^[\\/]/.test(entryName) || /^[a-zA-Z]:/.test(entryName)) return true;
	const segments = entryName.split(/[\\/]+/);
	return segments.includes("..");
}

async function readBoundedHeaderPrefix(
	filePath: string,
	maxBytes = MAX_DICOM_HEADER_READ_BYTES,
): Promise<Buffer> {
	const fh = await fs.open(filePath, "r");
	try {
		const st = await fh.stat();
		const toRead = Math.min(st.size, maxBytes);
		if (toRead <= 0) return Buffer.alloc(0);
		const buf = Buffer.alloc(toRead);
		const { bytesRead } = await fh.read(buf, 0, toRead, 0);
		return bytesRead === toRead ? buf : buf.subarray(0, bytesRead);
	} finally {
		await fh.close();
	}
}

function isBlockedExecutableFile(fileName: string): boolean {
	// Strip NTFS trailing spaces/dots so "evil.exe " or "evil.bat." cannot bypass extension filter
	const normalized = fileName.trim().replace(/[. ]+$/, "").toLowerCase();
	if (BLOCKED_EXECUTABLE_NAMES.has(normalized)) return true;
	const ext = path.extname(normalized);
	return BLOCKED_EXECUTABLE_EXTS.has(ext);
}

function hasDicomPart10Magic(buf: Buffer): boolean {
	return (
		buf.length >= 132 &&
		buf[128] === 0x44 &&
		buf[129] === 0x49 &&
		buf[130] === 0x43 &&
		buf[131] === 0x4d
	);
}

async function readMagicSlice(filePath: string): Promise<boolean> {
	const fh = await fs.open(filePath, "r");
	try {
		const header = Buffer.alloc(132);
		const { bytesRead } = await fh.read(header, 0, 132, 0);
		return bytesRead === 132 && hasDicomPart10Magic(header);
	} finally {
		await fh.close();
	}
}

interface ParsedSliceTags {
	readonly studyInstanceUid: string;
	readonly seriesInstanceUid: string;
	readonly modality: string;
	readonly dicomPatientName: string | null;
	readonly dicomPatientId: string | null;
	readonly dicomBirthDate: string | null;
	readonly studyDate: string | null;
	readonly seriesDescription: string | null;
	readonly voxelSpacing: string | null;
}

function parseSliceHeaderTags(buf: Buffer, fallbackName: string): ParsedSliceTags | null {
	if (!hasDicomPart10Magic(buf)) return null;
	try {
		const ds = dicomParser.parseDicom(new Uint8Array(buf), {
			untilTag: "x7fe00010",
		});
		const studyUid = ds.string("x0020000d")?.trim();
		const seriesUid = ds.string("x0020000e")?.trim();
		const sopClass = ds.string("x00080016")?.trim() ?? "";
		// Skip DICOMDIR directory file itself (Media Storage Directory Storage = 1.2.840.10008.1.3.10)
		if (sopClass === "1.2.840.10008.1.3.10") {
			return null;
		}
		if (!studyUid && !seriesUid) {
			return null;
		}
		const pixelSpacing = ds.string("x00280030")?.trim() ?? null;
		const sliceThickness = ds.string("x00180050")?.trim() ?? null;
		const voxelSpacing = pixelSpacing
			? sliceThickness
				? `${pixelSpacing}\\${sliceThickness}`
				: pixelSpacing
			: sliceThickness;

		const readTagText = (tag: string, charset: string | null): string | null => {
			const el = ds.elements[tag];
			if (!el || el.length <= 0) return null;
			const start = ds.byteArray.byteOffset + el.dataOffset;
			const end = start + el.length;
			if (start < 0 || end > ds.byteArray.buffer.byteLength || end < start) return null;
			return cleanDicomText(Buffer.from(ds.byteArray.buffer, start, el.length), charset);
		};
		const charsetEl = ds.elements.x00080005;
		const specificCharacterSet =
			charsetEl && charsetEl.length > 0 && ds.byteArray.byteOffset + charsetEl.dataOffset + charsetEl.length <= ds.byteArray.buffer.byteLength
				? Buffer.from(ds.byteArray.buffer, ds.byteArray.byteOffset + charsetEl.dataOffset, charsetEl.length)
						.toString("latin1")
						.replace(/\0/g, "")
						.trim() || null
				: null;

		return {
			studyInstanceUid: studyUid || `ext-study-${fallbackName}`,
			seriesInstanceUid: seriesUid || `ext-series-${studyUid || fallbackName}`,
			modality: (ds.string("x00080060")?.trim() || "CT").toUpperCase(),
			dicomPatientName: readTagText("x00100010", specificCharacterSet) || ds.string("x00100010")?.trim() || null,
			dicomPatientId: readTagText("x00100020", specificCharacterSet) || ds.string("x00100020")?.trim() || null,
			dicomBirthDate: ds.string("x00100030")?.trim() || null,
			studyDate: ds.string("x00080020")?.trim() || null,
			seriesDescription: readTagText("x0008103e", specificCharacterSet) || ds.string("x0008103e")?.trim() || null,
			voxelSpacing,
		};
	} catch (err: unknown) {
		logger.debug(
			{ fallbackName, error: err instanceof Error ? err.message : String(err) },
			"Failed to parse DICOM slice header tags",
		);
		return null;
	}
}

function normalizePersonNameTokens(raw: string | null | undefined): string[] {
	if (!raw) return [];
	return raw
		.replace(/\^+/g, " ")
		.toLowerCase()
		.replace(/[^a-zа-яё0-9\s]/gi, " ")
		.trim()
		.split(/\s+/)
		.filter((t) => t.length >= 2);
}

function normalizeDigits(raw: string | null | undefined): string {
	return (raw ?? "").replace(/\D/g, "");
}

async function resolvePatientCandidatesAndMismatch(params: {
	readonly organizationId: string;
	readonly targetPatientId?: string | undefined;
	readonly dicomPatientName: string | null;
	readonly dicomBirthDate: string | null;
}): Promise<{
	readonly candidates: ExternalCtPatientCandidate[];
	readonly mismatchWarning: string | null;
}> {
	const tokens = normalizePersonNameTokens(params.dicomPatientName);
	const firstToken = tokens[0] ?? "";
	const dobDigits = normalizeDigits(params.dicomBirthDate);

	return withTenantReadCtx(params.organizationId, async (tx) => {
		let mismatchWarning: string | null = null;
		if (params.targetPatientId) {
			const [target] = await tx
				.select({
					id: schema.patients.id,
					fullName: schema.patients.fullName,
					birthDate: schema.patients.birthDate,
				})
				.from(schema.patients)
				.where(
					and(
						eq(schema.patients.organizationId, params.organizationId),
						eq(schema.patients.id, params.targetPatientId),
						isNull(schema.patients.mergedIntoPatientId),
					),
				)
				.limit(1);

			if (target && params.dicomPatientName) {
				const targetTokens = new Set(normalizePersonNameTokens(target.fullName));
				const hasNameOverlap = tokens.some((tok) => targetTokens.has(tok));
				const targetDob = normalizeDigits(target.birthDate);
				const dobDiffers =
					dobDigits.length === 8 &&
					targetDob.length === 8 &&
					dobDigits !== targetDob;
				if (!hasNameOverlap || dobDiffers) {
					mismatchWarning =
						`Данные пациента в DICOM (${params.dicomPatientName}${params.dicomBirthDate ? `, ${params.dicomBirthDate}` : ""}) ` +
						`не совпадают с выбранной карточкой (${target.fullName}). Подтвердите привязку вручную.`;
				}
			}
		}

		if (!firstToken) {
			return { candidates: [], mismatchWarning };
		}

		const rows = await tx
			.select({
				id: schema.patients.id,
				fullName: schema.patients.fullName,
				birthDate: schema.patients.birthDate,
			})
			.from(schema.patients)
			.where(
				and(
					eq(schema.patients.organizationId, params.organizationId),
					eq(schema.patients.isTrainingSandbox, false),
					isNull(schema.patients.mergedIntoPatientId),
					ilike(schema.patients.fullName, `%${firstToken}%`),
				),
			)
			.limit(10);

		const candidates: ExternalCtPatientCandidate[] = rows.map((row) => {
			const rowTokens = new Set(normalizePersonNameTokens(row.fullName));
			const matchedCount = tokens.filter((t) => rowTokens.has(t)).length;
			const rowDob = normalizeDigits(row.birthDate);
			const dobMatch =
				dobDigits.length === 8 && rowDob.length === 8 && dobDigits === rowDob;
			const confidence = Math.min(
				100,
				matchedCount * 35 + (dobMatch ? 30 : 0),
			);
			return {
				patientId: row.id,
				fullName: row.fullName,
				birthDate: row.birthDate ?? null,
				confidence,
				matchReason: dobMatch ? "ФИО + дата рождения" : "Совпадение по ФИО",
			};
		});

		candidates.sort((a, b) => b.confidence - a.confidence);
		return { candidates, mismatchWarning };
	});
}

async function readZipArchiveEntriesSafe(
	zipPath: string,
	maxFiles: number,
	options: { headerOnly?: boolean | undefined } = {},
): Promise<{
	readonly dicomBuffers: Array<{ entryName: string; buffer: Buffer }>;
	readonly skippedExe: number;
	readonly skippedSymlinkOrOversize: number;
}> {
	const headerOnly = options.headerOnly === true;
	const perEntryLimit = headerOnly ? MAX_DICOM_HEADER_READ_BYTES : MAX_ZIP_ENTRY_BYTES;
	return new Promise((resolve, reject) => {
		yauzl.open(zipPath, { lazyEntries: true, autoClose: false }, (openErr, zipfile) => {
			if (openErr || !zipfile) {
				reject(openErr ?? new Error("Unable to open zip archive"));
				return;
			}
			const dicomBuffers: Array<{ entryName: string; buffer: Buffer }> = [];
			let skippedExe = 0;
			let skippedSymlinkOrOversize = 0;
			let totalReadBytes = 0;
			let finished = false;

			const closeQuietly = () => {
				try {
					zipfile.close();
				} catch (closeErr: unknown) {
					logger.debug(
						{ zipPath, error: closeErr instanceof Error ? closeErr.message : String(closeErr) },
						"ZIP handle close warning",
					);
				}
			};

			const finish = () => {
				if (finished) return;
				finished = true;
				closeQuietly();
				resolve({ dicomBuffers, skippedExe, skippedSymlinkOrOversize });
			};

			const fail = (err: unknown) => {
				if (finished) return;
				finished = true;
				closeQuietly();
				reject(err);
			};

			zipfile.on("error", (err) => {
				const msg = err instanceof Error ? err.message : String(err);
				if (/invalid relative path|absolute path/i.test(msg)) {
					fail(new Error(`ZIP_SLIP_BLOCKED: ${msg}`));
					return;
				}
				fail(err);
			});
			zipfile.on("end", finish);

			zipfile.on("entry", (entry: yauzl.Entry) => {
				if (entry.fileName.endsWith("/") || entry.fileName.endsWith("\\")) {
					zipfile.readEntry();
					return;
				}
				if (isUnsafeZipEntryPath(entry.fileName)) {
					logger.warn(
						{ zipPath, entryName: entry.fileName },
						"Blocked Zip-Slip entry in external CT archive",
					);
					skippedSymlinkOrOversize += 1;
					zipfile.readEntry();
					return;
				}
				const unixMode = (entry.externalFileAttributes >>> 16) & 0o170000;
				if (unixMode === 0o120000) {
					skippedSymlinkOrOversize += 1;
					zipfile.readEntry();
					return;
				}
				const baseName = path.basename(entry.fileName);
				if (isBlockedExecutableFile(baseName)) {
					skippedExe += 1;
					zipfile.readEntry();
					return;
				}
				const declaredBomb =
					entry.compressedSize > 0 &&
					entry.uncompressedSize > 1024 * 1024 &&
					entry.uncompressedSize / entry.compressedSize > MAX_ZIP_COMPRESSION_RATIO;
				if (
					declaredBomb ||
					entry.uncompressedSize > MAX_ZIP_ENTRY_BYTES ||
					(!headerOnly && totalReadBytes + entry.uncompressedSize > MAX_ZIP_TOTAL_BYTES) ||
					dicomBuffers.length >= maxFiles
				) {
					skippedSymlinkOrOversize += 1;
					zipfile.readEntry();
					return;
				}

				zipfile.openReadStream(entry, (streamErr, readStream) => {
					if (streamErr || !readStream) {
						skippedSymlinkOrOversize += 1;
						zipfile.readEntry();
						return;
					}
					const chunks: Buffer[] = [];
					let bytes = 0;
					let entrySettled = false;
					const advanceEntry = () => {
						if (entrySettled) return;
						entrySettled = true;
						zipfile.readEntry();
					};
					const finalizeBuffer = () => {
						if (entrySettled) return;
						totalReadBytes += bytes;
						const buf = Buffer.concat(chunks, bytes);
						if (hasDicomPart10Magic(buf)) {
							dicomBuffers.push({
								entryName: `${zipPath}::${entry.fileName}`,
								buffer: buf,
							});
						}
						advanceEntry();
					};
					readStream.on("data", (chunk: Buffer) => {
						if (entrySettled) return;
						if (headerOnly) {
							const remaining = perEntryLimit - bytes;
							if (remaining > 0) {
								const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
								chunks.push(slice);
								bytes += slice.length;
							}
							if (bytes >= perEntryLimit) {
								readStream.removeAllListeners("end");
								readStream.removeAllListeners("error");
								readStream.destroy();
								finalizeBuffer();
							}
							return;
						}
						bytes += chunk.length;
						const runtimeBomb =
							entry.compressedSize > 0 &&
							bytes > 1024 * 1024 &&
							bytes / entry.compressedSize > MAX_ZIP_COMPRESSION_RATIO;
						if (
							runtimeBomb ||
							bytes > perEntryLimit ||
							totalReadBytes + bytes > MAX_ZIP_TOTAL_BYTES
						) {
							readStream.destroy(new Error("ZIP_ENTRY_OVERFLOW"));
							return;
						}
						chunks.push(chunk);
					});
					readStream.on("error", (streamReadErr: unknown) => {
						if (entrySettled) return;
						logger.warn(
							{
								zipPath,
								entryName: entry.fileName,
								error: streamReadErr instanceof Error ? streamReadErr.message : String(streamReadErr),
							},
							"Error reading ZIP entry stream on external CT media",
						);
						skippedSymlinkOrOversize += 1;
						advanceEntry();
					});
					readStream.on("end", finalizeBuffer);
				});
			});

			zipfile.readEntry();
		});
	});
}

export async function scanExternalCtMedia(
	organizationId: string,
	input: ExternalCtScanRequest,
): Promise<ExternalCtScanResult> {
	const rootResolved = validateExternalCtRootPath(input.rootPath);
	const maxFiles = input.maxFiles ?? 1500;
	const rootStat = await fs.lstat(rootResolved);
	if (rootStat.isSymbolicLink()) {
		return {
			rootPath: rootResolved,
			hasDicomDir: false,
			detectedSeries: [],
			skippedExecutableFilesCount: 0,
			skippedSymlinkCount: 1,
			skippedArchiveEntriesCount: 0,
			patientMismatchWarning: null,
			candidatePatients: [],
		};
	}

	let hasDicomDir = false;
	let skippedExecutableFilesCount = 0;
	let skippedSymlinkCount = 0;
	let skippedArchiveEntriesCount = 0;
	let inspectedFiles = 0;

	const seriesAccumulator = new Map<
		string,
		{
			studyInstanceUid: string;
			seriesInstanceUid: string;
			modality: string;
			dicomPatientName: string | null;
			dicomPatientId: string | null;
			dicomBirthDate: string | null;
			studyDate: string | null;
			seriesDescription: string | null;
			voxelSpacing: string | null;
			totalBytes: number;
			sampleFilePath: string;
			filePaths: string[];
		}
	>();

	const recordSlice = (
		tags: ParsedSliceTags,
		filePathLabel: string,
		sizeBytes: number,
	) => {
		const existing = seriesAccumulator.get(tags.seriesInstanceUid);
		if (!existing) {
			seriesAccumulator.set(tags.seriesInstanceUid, {
				...tags,
				totalBytes: sizeBytes,
				sampleFilePath: filePathLabel,
				filePaths: [filePathLabel],
			});
			return;
		}
		existing.totalBytes += sizeBytes;
		existing.filePaths.push(filePathLabel);
	};

	const walkDir = async (dirPath: string, depth: number): Promise<void> => {
		if (depth > MAX_SCAN_DEPTH || inspectedFiles >= maxFiles) return;
		const entries = await fs.readdir(dirPath);
		for (const entryName of entries) {
			if (inspectedFiles >= maxFiles) break;
			const fullPath = path.join(dirPath, entryName);
			let st: fsSync.Stats | null = null;
			try {
				st = await fs.lstat(fullPath);
			} catch (lstatErr) {
				logger.debug(
					{
						fullPath,
						error: lstatErr instanceof Error ? lstatErr.message : String(lstatErr),
					},
					"Skipped unstatable external CT entry",
				);
			}
			if (!st) continue;
			if (st.isSymbolicLink()) {
				skippedSymlinkCount += 1;
				continue;
			}
			if (st.isDirectory()) {
				await walkDir(fullPath, depth + 1);
				continue;
			}
			if (!st.isFile()) continue;

			if (entryName.toUpperCase() === "DICOMDIR") {
				hasDicomDir = true;
				continue;
			}
			if (isBlockedExecutableFile(entryName)) {
				skippedExecutableFilesCount += 1;
				continue;
			}

			inspectedFiles += 1;

			if (entryName.toLowerCase().endsWith(".zip")) {
				try {
					const zipScan = await readZipArchiveEntriesSafe(fullPath, maxFiles, { headerOnly: true });
					skippedExecutableFilesCount += zipScan.skippedExe;
					skippedArchiveEntriesCount += zipScan.skippedSymlinkOrOversize;
					for (const item of zipScan.dicomBuffers) {
						const tags = parseSliceHeaderTags(
							item.buffer,
							path.basename(item.entryName),
						);
						if (tags) {
							recordSlice(tags, item.entryName, item.buffer.length);
						}
					}
				} catch (err) {
					skippedArchiveEntriesCount += 1;
					logger.warn(
						{
							fullPath,
							error: err instanceof Error ? err.message : String(err),
						},
						"Skipped unreadable CT zip archive",
					);
				}
				continue;
			}

			if (st.size < 132 || st.size > MAX_SINGLE_DICOM_BYTES) continue;
			let isMagic = false;
			try {
				isMagic = await readMagicSlice(fullPath);
			} catch (magicErr) {
				logger.debug(
					{
						fullPath,
						error: magicErr instanceof Error ? magicErr.message : String(magicErr),
					},
					"Skipped unreadable CT magic slice",
				);
			}
			if (!isMagic) continue;

			let buf: Buffer | null = null;
			try {
				buf = await readBoundedHeaderPrefix(fullPath);
			} catch (readErr) {
				logger.debug(
					{
						fullPath,
						error: readErr instanceof Error ? readErr.message : String(readErr),
					},
					"Skipped unreadable CT file",
				);
			}
			if (!buf) continue;
			const tags = parseSliceHeaderTags(buf, entryName);
			if (tags) {
				recordSlice(tags, fullPath, st.size);
			}
		}
	};

	if (rootStat.isDirectory()) {
		await walkDir(rootResolved, 0);
	} else if (rootStat.isFile()) {
		if (rootResolved.toLowerCase().endsWith(".zip")) {
			const zipScan = await readZipArchiveEntriesSafe(rootResolved, maxFiles, { headerOnly: true });
			skippedExecutableFilesCount += zipScan.skippedExe;
			skippedArchiveEntriesCount += zipScan.skippedSymlinkOrOversize;
			for (const item of zipScan.dicomBuffers) {
				const tags = parseSliceHeaderTags(
					item.buffer,
					path.basename(item.entryName),
				);
				if (tags) {
					recordSlice(tags, item.entryName, item.buffer.length);
				}
			}
		} else if (!isBlockedExecutableFile(path.basename(rootResolved))) {
			if (rootStat.size >= 132 && rootStat.size <= MAX_SINGLE_DICOM_BYTES) {
				const buf = await readBoundedHeaderPrefix(rootResolved);
				const tags = parseSliceHeaderTags(buf, path.basename(rootResolved));
				if (tags) {
					recordSlice(tags, rootResolved, rootStat.size);
				}
			}
		} else {
			skippedExecutableFilesCount += 1;
		}
	}

	const detectedSeries: ExternalCtDetectedSeries[] = Array.from(
		seriesAccumulator.values(),
	).map((s) => ({
		...s,
		fileCount: s.filePaths.length,
	}));

	const primary = detectedSeries[0];
	const { candidates, mismatchWarning } =
		await resolvePatientCandidatesAndMismatch({
			organizationId,
			targetPatientId: input.patientId,
			dicomPatientName: primary?.dicomPatientName ?? null,
			dicomBirthDate: primary?.dicomBirthDate ?? null,
		});

	return {
		rootPath: rootResolved,
		hasDicomDir,
		detectedSeries,
		skippedExecutableFilesCount,
		skippedSymlinkCount,
		skippedArchiveEntriesCount,
		patientMismatchWarning: mismatchWarning,
		candidatePatients: candidates,
	};
}

export function normalizeExternalCtBindingStatus(
	rawStatus: string,
): ExternalCtImportResult["bindingStatus"] {
	switch (rawStatus) {
		case "auto_bound":
		case "pending_review":
		case "ambiguous":
			return rawStatus;
		default:
			return "unassigned";
	}
}

export class ExternalCtPatientMismatchError extends Error {
	public readonly candidates: readonly ExternalCtPatientCandidate[];
	constructor(message: string, candidates: readonly ExternalCtPatientCandidate[]) {
		super(message);
		this.name = "ExternalCtPatientMismatchError";
		this.candidates = candidates;
	}
}

export async function importExternalCtMedia(
	organizationId: string,
	input: ExternalCtImportRequest,
): Promise<ExternalCtImportResult> {
	const scanResult = await scanExternalCtMedia(organizationId, {
		rootPath: input.rootPath,
		...(input.patientId ? { patientId: input.patientId } : {}),
	});

	if (scanResult.patientMismatchWarning && !input.confirmMismatch) {
		throw new ExternalCtPatientMismatchError(
			scanResult.patientMismatchWarning,
			scanResult.candidatePatients,
		);
	}

	const selectedSeries = input.seriesInstanceUid
		? scanResult.detectedSeries.find(
				(s) => s.seriesInstanceUid === input.seriesInstanceUid,
			)
		: scanResult.detectedSeries[0];

	if (!selectedSeries || selectedSeries.filePaths.length === 0) {
		throw new Error(
			"На выбранном носителе не найдено ни одной валидной DICOM-серии (magic DICM).",
		);
	}

	// Load buffers strictly sequentially (concurrency = 1) to protect 5400 RPM HDD
	// Release zipCache entries as soon as moved into buffers to avoid triple RAM duplication.
	const buffers: Buffer[] = [];
	const zipEntryPathsByArchive = new Map<string, Set<string>>();
	const plainFilePaths: string[] = [];

	for (const fileSpec of selectedSeries.filePaths) {
		const sepIdx = fileSpec.indexOf("::");
		if (sepIdx !== -1) {
			const zipPath = fileSpec.slice(0, sepIdx);
			let needed = zipEntryPathsByArchive.get(zipPath);
			if (!needed) {
				needed = new Set<string>();
				zipEntryPathsByArchive.set(zipPath, needed);
			}
			needed.add(fileSpec);
		} else {
			plainFilePaths.push(fileSpec);
		}
	}

	for (const [zipPath, neededEntries] of zipEntryPathsByArchive.entries()) {
		const extracted = await readZipArchiveEntriesSafe(zipPath, 5000);
		for (const item of extracted.dicomBuffers) {
			if (neededEntries.has(item.entryName)) {
				buffers.push(item.buffer);
			}
		}
		extracted.dicomBuffers.length = 0;
	}
	zipEntryPathsByArchive.clear();

	for (const fileSpec of plainFilePaths) {
		if (!fsSync.existsSync(fileSpec)) continue;
		const st = await fs.lstat(fileSpec);
		if (st.isSymbolicLink() || !st.isFile()) continue;
		if (st.size < 132 || st.size > MAX_SINGLE_DICOM_BYTES) continue;
		const fileBuf = await fs.readFile(fileSpec);
		if (hasDicomPart10Magic(fileBuf)) {
			buffers.push(fileBuf);
		}
	}

	if (buffers.length === 0) {
		throw new Error("Не удалось прочитать ни одного DICOM-файла из выбранной серии.");
	}

	const ingestRes = await dicomStudyIngestService.ingestBatch(buffers, {
		organizationId,
		...(input.patientId ? { resolvedPatientId: input.patientId } : {}),
		...(input.visitId ? { visitId: input.visitId } : {}),
		sourceKind: "dicom_file",
		sourceName: `USB/CD CT Import (${path.basename(scanResult.rootPath)})`,
		autoCreateDraftIfNotFound: false,
		copyConcurrency: 1,
	});

	// Off-TX WebP preview generation on the central slice
	const middleIdx = Math.floor(buffers.length / 2);
	const centralBuf = buffers[middleIdx] ?? buffers[0];
	let previewThumbPath: string | null = null;
	let previewViewPath: string | null = null;
	if (centralBuf) {
		const preview = await generateStudyWebpPreviewsOffTx({
			organizationId,
			studyId: ingestRes.studyId,
			studyInstanceUid: ingestRes.studyInstanceUid,
			sopInstanceUid: `${ingestRes.seriesInstanceUid}-center`,
			sourceBuffer: centralBuf,
		});
		if (preview) {
			previewThumbPath = preview.previewThumbPath;
			previewViewPath = preview.previewViewPath;
		}
	}

	const normalizedBindingStatus = normalizeExternalCtBindingStatus(
		ingestRes.bindingStatus,
	);

	return {
		studyId: ingestRes.studyId,
		studyInstanceUid: ingestRes.studyInstanceUid,
		seriesInstanceUid: ingestRes.seriesInstanceUid,
		importedInstancesCount: ingestRes.newSlicesInserted,
		skippedExecutableFilesCount: scanResult.skippedExecutableFilesCount,
		patientId: ingestRes.patientId,
		bindingStatus: normalizedBindingStatus,
		previewThumbPath,
		previewViewPath,
	};
}

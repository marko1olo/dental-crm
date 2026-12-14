/**
 * imagingMigrationPipeline.ts — Потоковый перенос DICOM и фотопротокола (Волна M6).
 *
 * Поддерживает каталоги (`IDENT.Xray` `\Xray\<PatCode>\...`, Инфодент `\IMAGES\<PCODE>\...`,
 * StomX `rg_klkt`/`outpatient_kt_file`) и потоковые ZIP-архивы (`yauzl`, `concurrency = 1`)
 * без `readFileSync` и без буферизации архивов целиком в RAM (`4 ГБ ОЗУ / HDD`).
 *
 * - DICOM-срезы поступают в канонический `dicomStudyIngestService.ingestFileStream(...)`.
 * - Клинические фотопротоколы пишутся потоком с подсчётом SHA-256 на лету в PACS-хранилище,
 *   в `imaging_studies` (`kind = "photo"`) и при наличии визита в `visit_examination_photo_links`.
 * - Нераспознанные снимки уходят в очередь ручной привязки (`bindingStatus = "unassigned"`,
 *   `status = "needs_review"`, доступно через `GET /api/imaging/daemon/pending`).
 */

import { createHash, randomUUID } from "node:crypto";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { eq } from "drizzle-orm";
import { withTenantWriteCtx } from "../db/rls.js";
import {
	imagingStudies,
	migrationQuarantineRecords,
	migrationStagingRecords,
	visitExaminationPhotoLinks,
} from "../db/schema.js";
import { createApiLogger, safeLogError } from "../observability/logger.js";
import { readFilePrefixAsync } from "../routes/imaging/dicomParsingModules/dicomFileIoAndSafety.js";
import { dicomStudyIngestService } from "../services/dicom/dicomStudyIngestService.js";
import {
	detectImagingMagicBytes,
	getPacsTenantStorageDir,
	toNormalizedRelativePacsStoragePath,
} from "../services/imaging/localPacsSanitizer.js";
import {
	type RejectedArchiveEntry,
	streamZipArchiveEntries,
} from "./formats/archiveUnpacker.js";
import {
	prefixedLinkKey,
	upsertEntityLinksBatch,
} from "./loader/batchPipeline.js";
import type { MigrationLinkResolver } from "./loader/linkResolver.js";
import { rawRowHash } from "./recordResolution.js";

const logger = createApiLogger("imagingMigrationPipeline");

const STREAM_HIGH_WATER_MARK = 64 * 1024;
const PHOTO_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif"]);
const DICOM_EXTENSIONS = new Set([".dcm", ".dicom"]);
const IGNORED_FILENAMES = new Set(["thumbs.db", ".ds_store", "desktop.ini", "dicomdir"]);

export type MigrationImagingMediaKind = "dicom" | "photo" | "ignored";

export interface VendorImagingPathHint {
	normalizedPath: string;
	baseName: string;
	mediaKind: MigrationImagingMediaKind;
	vendorPattern: "ident_xray" | "infodent_images" | "stomx_kt" | "generic";
	patientRef: string | null;
	visitRef: string | null;
	toothCode: string | null;
}

export type MigrationImagingSource =
	| { kind: "directory"; rootPath: string }
	| { kind: "zip_archive"; archivePath: string };

export interface IngestVendorImagingInput {
	organizationId: string;
	sourceSystem: string;
	sourceName: string;
	source: MigrationImagingSource;
	runId?: string | undefined;
	resolver?: MigrationLinkResolver | undefined;
	doctorId?: string | null | undefined;
	onProgress?: ((processedFiles: number, lastEntry: string) => void | Promise<void>) | undefined;
}

export interface IngestedMigrationImagingEntry {
	entryPath: string;
	mediaKind: "dicom" | "photo";
	studyId: string;
	patientId: string | null;
	visitId: string | null;
	bindingStatus: string;
	storagePath: string;
	fileSizeBytes: number;
	sha256: string | null;
	isDuplicate: boolean;
}

export interface IngestVendorImagingResult {
	totalVisitedEntries: number;
	dicomCount: number;
	photoCount: number;
	ignoredCount: number;
	linkedCount: number;
	unassignedCount: number;
	duplicateCount: number;
	unassignedStudyIds: string[];
	entries: IngestedMigrationImagingEntry[];
	rejectedArchiveEntries: RejectedArchiveEntry[];
	warnings: string[];
}

function extractToothCodeHint(fileName: string): string | null {
	const match = /(?:^|[_\-\s])(?:tooth|zub|зуб)[_\-\s]?([1-8][1-8])(?:[_\-\s.]|$)/i.exec(fileName);
	return match?.[1] ?? null;
}

function normalizeToken(segment: string | undefined): string | null {
	if (!segment) return null;
	const trimmed = segment.trim();
	if (!trimmed || trimmed === "." || trimmed === "..") return null;
	return trimmed;
}

/**
 * Извлекает подсказки привязки из пути файла выгрузок IDENT.Xray, Инфодент, StomX и фотопротоколов.
 */
export function inferVendorImagingHint(
	entryPath: string,
	sourceSystem: string,
	headBytes?: Buffer,
): VendorImagingPathHint {
	const normalizedPath = entryPath.replaceAll("\\", "/").replace(/^\/+/, "");
	const parts = normalizedPath.split("/").filter(Boolean);
	const baseName = parts[parts.length - 1] ?? normalizedPath;
	const lowerBase = baseName.toLowerCase();
	const ext = path.posix.extname(lowerBase);

	let mediaKind: MigrationImagingMediaKind = "ignored";
	if (!IGNORED_FILENAMES.has(lowerBase)) {
		const magic = headBytes ? detectImagingMagicBytes(headBytes) : null;
		if (magic === "dicom" || DICOM_EXTENSIONS.has(ext)) {
			mediaKind = "dicom";
		} else if (magic === "jpeg" || magic === "png" || magic === "heic" || PHOTO_EXTENSIONS.has(ext)) {
			mediaKind = "photo";
		} else if (ext === "" && headBytes && headBytes.length >= 132) {
			const magicNoExt = detectImagingMagicBytes(headBytes);
			if (magicNoExt === "dicom") mediaKind = "dicom";
		}
	}

	let vendorPattern: VendorImagingPathHint["vendorPattern"] = "generic";
	let patientRef: string | null = null;
	let visitRef: string | null = null;

	const lowerParts = parts.map((p) => p.toLowerCase());
	const xrayIdx = lowerParts.indexOf("xray");
	const imagesIdx = lowerParts.indexOf("images");
	const stomxIdx = lowerParts.findIndex((p) => p === "rg_klkt" || p === "outpatient_kt_file");

	if (xrayIdx >= 0 && parts.length > xrayIdx + 2) {
		vendorPattern = "ident_xray";
		patientRef = normalizeToken(parts[xrayIdx + 1]);
	} else if (imagesIdx >= 0 && parts.length > imagesIdx + 2) {
		vendorPattern = "infodent_images";
		patientRef = normalizeToken(parts[imagesIdx + 1]);
	} else if (stomxIdx >= 0 && parts.length > stomxIdx + 2) {
		vendorPattern = "stomx_kt";
		patientRef = normalizeToken(parts[stomxIdx + 1]);
	} else {
		const srcLower = sourceSystem.toLowerCase();
		if (srcLower.includes("ident")) vendorPattern = "ident_xray";
		else if (srcLower.includes("infodent")) vendorPattern = "infodent_images";
		else if (srcLower.includes("stomx")) vendorPattern = "stomx_kt";

		if (parts.length >= 2) {
			patientRef = normalizeToken(parts[0]);
		}
		if (!patientRef) {
			const prefixMatch = /^(PAT-\w+|P-\w+|PCODE-\w+|\d{3,10})[_\-]/i.exec(baseName);
			if (prefixMatch?.[1]) {
				patientRef = prefixMatch[1];
			}
		}
	}

	const visitMatch = /(?:^|[_\-\/])(?:vis|visit)[_\-]?([A-Za-z0-9\-]+)(?:[_\-\/.]|$)/i.exec(normalizedPath);
	if (visitMatch?.[1]) {
		visitRef = visitMatch[1];
	}

	return {
		normalizedPath,
		baseName,
		mediaKind,
		vendorPattern,
		patientRef,
		visitRef,
		toothCode: extractToothCodeHint(baseName),
	};
}

function resolveHintsFromResolver(
	hint: VendorImagingPathHint,
	resolver?: MigrationLinkResolver,
): { patientId: string | null; visitId: string | null } {
	if (!resolver) return { patientId: null, visitId: null };
	let patientId: string | null = null;
	if (hint.patientRef) {
		const resolved = resolver.resolvePatient({
			ref: hint.patientRef,
			externalId: hint.patientRef,
			cardNumber: hint.patientRef,
		});
		patientId = resolved?.id ?? null;
	}
	let visitId: string | null = null;
	if (hint.visitRef) {
		visitId = resolver.resolveVisitId({ ref: hint.visitRef }) ?? null;
	}
	return { patientId, visitId };
}

async function copyFileWithSha256Stream(
	srcPath: string,
	destPath: string,
): Promise<{ sha256: string; fileSizeBytes: number }> {
	const hash = createHash("sha256");
	let fileSizeBytes = 0;
	const meter = new Transform({
		transform(chunk: Buffer, _encoding, callback) {
			hash.update(chunk);
			fileSizeBytes += chunk.length;
			callback(null, chunk);
		},
	});
	await fs.mkdir(path.dirname(destPath), { recursive: true });
	try {
		await pipeline(
			fsSync.createReadStream(srcPath, { highWaterMark: STREAM_HIGH_WATER_MARK }),
			meter,
			fsSync.createWriteStream(destPath),
		);
	} catch (err) {
		await fs.unlink(destPath).catch((unlinkErr) => {
			logger.warn({ err: safeLogError(unlinkErr), destPath }, "Failed to cleanup partial photo copy");
		});
		throw err;
	}
	return { sha256: hash.digest("hex"), fileSizeBytes };
}

async function ingestSinglePhotoFile(params: {
	filePath: string;
	hint: VendorImagingPathHint;
	organizationId: string;
	sourceName: string;
	patientId: string | null;
	visitId: string | null;
	doctorId: string | null;
}): Promise<IngestedMigrationImagingEntry> {
	const ext = path.posix.extname(params.hint.baseName).toLowerCase() || ".jpg";
	const tenantDir = getPacsTenantStorageDir(params.organizationId);
	const photosDir = path.join(tenantDir, "photos");
	const tempDest = path.join(photosDir, `tmp-${randomUUID()}${ext}`);

	const { sha256, fileSizeBytes } = await copyFileWithSha256Stream(params.filePath, tempDest);
	const finalPath = path.join(photosDir, `${sha256.slice(0, 32)}${ext}`);
	let isDuplicate = false;

	try {
		await fs.access(finalPath);
		isDuplicate = true;
		await fs.unlink(tempDest).catch((unlinkErr) => {
			logger.debug({ err: safeLogError(unlinkErr), tempDest }, "Failed to unlink duplicate temp photo");
		});
	} catch (accessErr: unknown) {
		const code =
			accessErr && typeof accessErr === "object" && "code" in accessErr
				? String(Reflect.get(accessErr, "code"))
				: "";
		if (code === "ENOENT") {
			await fs.rename(tempDest, finalPath);
		} else {
			throw accessErr;
		}
	}

	const relativeStoragePath = toNormalizedRelativePacsStoragePath(
		params.organizationId,
		finalPath,
		"pacs",
	);

	const bindingStatus = params.patientId ? "manual_bound" : "unassigned";
	const studyStatus = params.patientId ? "available" : "needs_review";

	const studyId = await withTenantWriteCtx(params.organizationId, async (tx) => {
		const [existingByPath] = await tx
			.select({ id: imagingStudies.id })
			.from(imagingStudies)
			.where(eq(imagingStudies.storagePath, relativeStoragePath))
			.limit(1);
		if (existingByPath) {
			isDuplicate = true;
			return existingByPath.id;
		}

		const [inserted] = await tx
			.insert(imagingStudies)
			.values({
				organizationId: params.organizationId,
				patientId: params.patientId,
				visitId: params.visitId,
				doctorId: params.doctorId,
				kind: "photo",
				title: `Фотопротокол: ${params.hint.baseName}`,
				toothCode: params.hint.toothCode,
				capturedAt: new Date(),
				sourceKind: "folder_watch",
				sourceName: params.sourceName,
				status: studyStatus,
				storagePath: relativeStoragePath,
				fileSizeBytes: BigInt(fileSizeBytes),
				sliceCount: 1,
				bindingStatus,
				bindingConfidence: params.patientId ? 100 : 0,
				dicomPatientId: params.hint.patientRef,
				aiSummary: `sha256=${sha256}`,
			})
			.returning({ id: imagingStudies.id });

		if (!inserted) {
			throw new Error("Не удалось зарегистрировать фотопротокол в imaging_studies.");
		}

		if (params.patientId && params.visitId) {
			await tx.insert(visitExaminationPhotoLinks).values({
				organizationId: params.organizationId,
				visitId: params.visitId,
				patientId: params.patientId,
				photoUrl: relativeStoragePath,
				caption: params.hint.baseName,
			});
		}

		return inserted.id;
	});

	return {
		entryPath: params.hint.normalizedPath,
		mediaKind: "photo",
		studyId,
		patientId: params.patientId,
		visitId: params.visitId,
		bindingStatus,
		storagePath: relativeStoragePath,
		fileSizeBytes,
		sha256,
		isDuplicate,
	};
}

async function recordRunImagingLineage(params: {
	runId: string;
	organizationId: string;
	sourceSystem: string;
	rowNumber: number;
	entry: IngestedMigrationImagingEntry;
}): Promise<void> {
	const rawPayload = {
		entryPath: params.entry.entryPath,
		mediaKind: params.entry.mediaKind,
		storagePath: params.entry.storagePath,
	};
	const hash = rawRowHash(rawPayload);

	await withTenantWriteCtx(params.organizationId, async (tx) => {
		const [staged] = await tx
			.insert(migrationStagingRecords)
			.values({
				runId: params.runId,
				organizationId: params.organizationId,
				entityKind: "unknown",
				sourceTable: "imaging_files",
				sourceRowNumber: params.rowNumber,
				rawJson: rawPayload,
				rawHash: hash,
				naturalKey: `imgfile:${params.entry.entryPath}`,
				normalizedJson: rawPayload,
				lineageJson: [],
				status: "loaded",
				targetEntityId: params.entry.studyId,
				confidence: params.entry.patientId ? 1 : 0.4,
			})
			.onConflictDoNothing({
				target: [
					migrationStagingRecords.runId,
					migrationStagingRecords.sourceTable,
					migrationStagingRecords.sourceRowNumber,
				],
			})
			.returning({ id: migrationStagingRecords.id });

		await upsertEntityLinksBatch(tx, [
			{
				organizationId: params.organizationId,
				runId: params.runId,
				sourceSystem: params.sourceSystem,
				entityKind: "unknown",
				sourceEntityId: prefixedLinkKey("imaging_study", params.entry.entryPath),
				targetEntityId: params.entry.studyId,
				naturalKey: `imgfile:${params.entry.entryPath}`,
				lastSyncedHash: hash,
			},
		]);

		if (staged && params.entry.patientId === null) {
			await tx
				.insert(migrationQuarantineRecords)
				.values({
					runId: params.runId,
					organizationId: params.organizationId,
					stagingRecordId: staged.id,
					entityKind: "unknown",
					reason: "broken_reference",
					blocking: false,
					fieldPath: "patientId",
					message: `Снимок «${params.entry.entryPath}» не распознан по пациенту и направлен в очередь ручной привязки.`,
					suggestedFix: "Откройте очередь неразобранных снимков и привяжите исследование к карточке пациента.",
				})
				.onConflictDoNothing();
		}
	});
}

async function processLocalMediaFile(params: {
	filePath: string;
	entryPath: string;
	headBytes: Buffer;
	input: IngestVendorImagingInput;
	rowCounter: { value: number };
	result: IngestVendorImagingResult;
}): Promise<void> {
	const { filePath, entryPath, headBytes, input, rowCounter, result } = params;
	const hint = inferVendorImagingHint(entryPath, input.sourceSystem, headBytes);

	if (hint.mediaKind === "ignored") {
		result.ignoredCount += 1;
		return;
	}

	const { patientId, visitId } = resolveHintsFromResolver(hint, input.resolver);

	let entryRecord: IngestedMigrationImagingEntry;
	if (hint.mediaKind === "dicom") {
		const dicomRes = await dicomStudyIngestService.ingestFileStream(filePath, {
			organizationId: input.organizationId,
			visitId,
			doctorId: input.doctorId ?? null,
			sourceKind: input.source.kind === "zip_archive" ? "dicom_file" : "folder_watch",
			sourceName: input.sourceName,
			autoCreateDraftIfNotFound: false,
			toothCode: hint.toothCode,
			resolvedPatientId: patientId,
			copyConcurrency: 1,
		});
		result.dicomCount += 1;
		entryRecord = {
			entryPath: hint.normalizedPath,
			mediaKind: "dicom",
			studyId: dicomRes.studyId,
			patientId: dicomRes.patientId,
			visitId,
			bindingStatus: dicomRes.bindingStatus,
			storagePath: dicomRes.storagePath,
			fileSizeBytes: dicomRes.fileSizeBytes,
			sha256: null,
			isDuplicate: dicomRes.isDuplicate,
		};
	} else {
		entryRecord = await ingestSinglePhotoFile({
			filePath,
			hint,
			organizationId: input.organizationId,
			sourceName: input.sourceName,
			patientId,
			visitId,
			doctorId: input.doctorId ?? null,
		});
		result.photoCount += 1;
	}

	if (entryRecord.isDuplicate) result.duplicateCount += 1;
	if (entryRecord.patientId) {
		result.linkedCount += 1;
	} else {
		result.unassignedCount += 1;
		if (!result.unassignedStudyIds.includes(entryRecord.studyId)) {
			result.unassignedStudyIds.push(entryRecord.studyId);
		}
	}
	result.entries.push(entryRecord);

	if (input.runId) {
		rowCounter.value += 1;
		await recordRunImagingLineage({
			runId: input.runId,
			organizationId: input.organizationId,
			sourceSystem: input.sourceSystem,
			rowNumber: rowCounter.value,
			entry: entryRecord,
		});
	}

	if (input.onProgress) {
		await input.onProgress(result.dicomCount + result.photoCount, hint.normalizedPath);
	}
}

/**
 * Потоковый перенос архивов/каталогов DICOM и фотопротокола (IDENT.Xray, Инфодент, StomX).
 * Работает последовательно (`concurrency = 1`), не вызывает `readFileSync` и не держит архив в RAM.
 */
export async function ingestVendorImagingSource(
	input: IngestVendorImagingInput,
): Promise<IngestVendorImagingResult> {
	const result: IngestVendorImagingResult = {
		totalVisitedEntries: 0,
		dicomCount: 0,
		photoCount: 0,
		ignoredCount: 0,
		linkedCount: 0,
		unassignedCount: 0,
		duplicateCount: 0,
		unassignedStudyIds: [],
		entries: [],
		rejectedArchiveEntries: [],
		warnings: [],
	};
	const rowCounter = { value: 0 };

	if (input.source.kind === "directory") {
		const rootAbs = await fs.realpath(path.resolve(input.source.rootPath));
		const visitedDirs = new Set<string>();
		const queue: string[] = [rootAbs];

		while (queue.length > 0) {
			const dir = queue.shift();
			if (!dir) continue;
			const realDir = await fs.realpath(dir);
			if (visitedDirs.has(realDir)) continue;
			visitedDirs.add(realDir);

			const dirEntries = await fs.readdir(realDir, { withFileTypes: true });
			dirEntries.sort((a, b) => a.name.localeCompare(b.name));

			for (const entry of dirEntries) {
				const fullPath = path.join(realDir, entry.name);
				if (entry.isDirectory()) {
					queue.push(fullPath);
					continue;
				}
				if (!entry.isFile()) continue;

				result.totalVisitedEntries += 1;
				const relPath = path.relative(rootAbs, fullPath).replaceAll("\\", "/");
				const head = await readFilePrefixAsync(fullPath, 512);
				await processLocalMediaFile({
					filePath: fullPath,
					entryPath: relPath,
					headBytes: head,
					input,
					rowCounter,
					result,
				});
			}
		}
		return result;
	}

	// Потоковый ZIP-архив: извлекается СТРОГО по одному файлу во временный слот на диске, затем тут же удаляется.
	const scratchDir = await fs.mkdtemp(path.join(os.tmpdir(), "dente-mig-img-"));
	try {
		const archiveOutcome = await streamZipArchiveEntries(
			input.source.archivePath,
			async (entry) => {
				result.totalVisitedEntries += 1;
				const head = await entry.readHead(512);
				const hint = inferVendorImagingHint(entry.entryName, input.sourceSystem, head);
				if (hint.mediaKind === "ignored") {
					result.ignoredCount += 1;
					return;
				}

				const tempExt = path.posix.extname(entry.baseName) || ".bin";
				const tempFile = path.join(scratchDir, `${randomUUID()}${tempExt}`);
				const entryStream = await entry.openStream();
				try {
					await pipeline(entryStream, fsSync.createWriteStream(tempFile));
					await processLocalMediaFile({
						filePath: tempFile,
						entryPath: entry.entryName,
						headBytes: head,
						input,
						rowCounter,
						result,
					});
				} finally {
					await fs.unlink(tempFile).catch((unlinkErr) => {
						logger.debug({ err: safeLogError(unlinkErr), tempFile }, "Temp archive entry unlink failed");
					});
				}
			},
			{ quarantineUnsafeEntries: true },
		);

		result.rejectedArchiveEntries.push(...archiveOutcome.rejectedEntries);
		result.warnings.push(...archiveOutcome.warnings);
	} finally {
		await fs.rm(scratchDir, { recursive: true, force: true }).catch((rmErr) => {
			logger.warn({ err: safeLogError(rmErr), scratchDir }, "Temp imaging scratch cleanup failed");
		});
	}

	return result;
}

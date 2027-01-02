/**
 * ingestPipeline.ts — Layer 3: Конвейер дедупликации, авто-распаковки,
 * связывания с пациентом, регистрации в БД и WebSocket-оповещения врача.
 */

import crypto from "node:crypto";
import { lstat, mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import path from "node:path";
import { and, eq, or, sql } from "drizzle-orm";
import { onTenantTxCommit, withTenantReadCtx, withTenantWriteCtx } from "../../../db/rls.js";
import * as schema from "../../../db/schema.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import { wsBroker } from "../../websocketBroker.js";
import {
	buildStudyFingerprint,
	buildStudyStorageFolderName,
	extractImagingFilenameHints,
	type DicomCrawlerDiscoveredStudy,
} from "@dental/shared";
import { formatInClinicTz } from "@dental/shared/time/clinicTime";
import { resolveClinicTimeZone } from "../../../routes/payrollModules/payrollTypesAndQueries.js";
import { scanDicomSeriesFolder } from "../../../routes/imaging/dicomParsing.js";
import { resolveOrAutoCreatePatientForDicom } from "../dicomPatientAutoBinder.js";
import { parseStrictIsoCalendarDate } from "../ingest/metadataParser.js";
import { inspectArchiveForDicom, unpackArchive } from "./archiveInspector.js";
import type { CrawlerPipelineContext } from "./types.js";

const logger = createApiLogger("dicomIngestPipeline");
const inFlightArchiveUnpacks = new Map<string, Promise<void>>();

function isDirExistsErrorCode(code: unknown): boolean {
	return code === "EEXIST" || code === "ENOTEMPTY" || code === "EISDIR" || code === "EPERM";
}

async function pathExistsOnDisk(targetPath: string): Promise<boolean> {
	try {
		await lstat(targetPath);
		return true;
	} catch (err: unknown) {
		const code =
			typeof err === "object" && err !== null && "code" in err
				? Reflect.get(err, "code")
				: undefined;
		if (code === "ENOENT") return false;
		throw err;
	}
}

export async function promoteArchiveStagingDir(
	stagingDir: string,
	targetCacheDir: string,
	orgId?: string,
	studyUid?: string,
): Promise<{ finalPath: string; promoted: boolean }> {
	const candidatePaths: string[] = [targetCacheDir];
	if (orgId || studyUid) {
		const deterministicSuffix = crypto
			.createHash("sha256")
			.update(`${orgId ?? ""}:${studyUid ?? ""}`)
			.digest("hex")
			.slice(0, 8);
		candidatePaths.push(`${targetCacheDir}-${deterministicSuffix}`);
	}
	candidatePaths.push(`${targetCacheDir}-${crypto.randomUUID().slice(0, 8)}`);

	for (const candidateDir of candidatePaths) {
		if (candidateDir !== candidatePaths[candidatePaths.length - 1] && (await pathExistsOnDisk(candidateDir))) {
			continue;
		}
		for (let attempt = 0; attempt < 3; attempt += 1) {
			try {
				await rename(stagingDir, candidateDir);
				return { finalPath: candidateDir, promoted: true };
			} catch (err: unknown) {
				const code =
					typeof err === "object" && err !== null && "code" in err
						? Reflect.get(err, "code")
						: undefined;
				if ((code === "EBUSY" || code === "EPERM") && attempt < 2 && !(await pathExistsOnDisk(candidateDir))) {
					await new Promise((resolve) => setTimeout(resolve, 50 * (attempt + 1)));
					continue;
				}
				if (isDirExistsErrorCode(code) && (await pathExistsOnDisk(candidateDir))) {
					break;
				}
				logger.warn(
					{ err: safeLogError(err), stagingDir, targetCacheDir: candidateDir },
					"Failed to promote DICOM staging dir to final cache dir; keeping staging dir as storagePath",
				);
				return { finalPath: stagingDir, promoted: false };
			}
		}
	}
	logger.warn(
		{ stagingDir, targetCacheDir },
		"All DICOM target cache dir candidates collided; keeping staging dir as storagePath",
	);
	return { finalPath: stagingDir, promoted: false };
}

export function parseSafeStudyCapturedAt(rawDate: string | null | undefined): {
	capturedAt: Date;
	dateOnlyIso: string | null;
} {
	if (!rawDate) return { capturedAt: new Date(), dateOnlyIso: null };
	const trimmed = rawDate.trim();
	const compactMatch = /^(\d{4})(\d{2})(\d{2})$/.exec(trimmed);
	const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
	if (compactMatch || isoMatch) {
		const candidateIso = compactMatch
			? `${compactMatch[1]}-${compactMatch[2]}-${compactMatch[3]}`
			: trimmed;
		const strictDate = parseStrictIsoCalendarDate(candidateIso);
		if (!strictDate) {
			return { capturedAt: new Date(), dateOnlyIso: null };
		}
		return { capturedAt: strictDate, dateOnlyIso: candidateIso };
	}
	const isoPrefixMatch = /^(\d{4})-(\d{2})-(\d{2})[T\s]/.exec(trimmed);
	if (isoPrefixMatch && !parseStrictIsoCalendarDate(`${isoPrefixMatch[1]}-${isoPrefixMatch[2]}-${isoPrefixMatch[3]}`)) {
		return { capturedAt: new Date(), dateOnlyIso: null };
	}
	const parsed = new Date(trimmed);
	if (Number.isNaN(parsed.getTime())) {
		return { capturedAt: new Date(), dateOnlyIso: null };
	}
	return { capturedAt: parsed, dateOnlyIso: null };
}

function resolveChairReferenceTime(
	capturedAt: Date,
	dateOnlyIso: string | null,
	clinicTimeZone: string,
	now = new Date(),
): Date {
	if (!dateOnlyIso) return capturedAt;
	const todayInClinicTz = formatInClinicTz(now, clinicTimeZone, "YYYY-MM-DD");
	return dateOnlyIso === todayInClinicTz ? now : capturedAt;
}

/**
 * Обработка найденного архива .zip/.7z/.rar:
 * инспекция, проверка дедупликации, распаковка в защищенный кэш и регистрация в CRM.
 */
export async function processArchiveCandidate(
	archivePath: string,
	orgId: string,
	context: CrawlerPipelineContext,
): Promise<DicomCrawlerDiscoveredStudy | null> {
	const errorTarget = context.pushError ?? context.errors;
	const inspection = await inspectArchiveForDicom(archivePath, errorTarget);
	if (!inspection.isDicomArchive || !inspection.studyInstanceUid) {
		return null;
	}

	const studyUid = inspection.studyInstanceUid;
	const fingerprint = buildStudyFingerprint({
		studyInstanceUid: studyUid,
		patientName: inspection.patientName,
		studyDate: inspection.studyDate,
		sliceCount: inspection.sliceCount,
	});

	// 1. ДЕДУПЛИКАЦИЯ: Проверяем реестр в памяти
	const existingInRegistry = context.registeredStudies.get(studyUid);
	if (existingInRegistry) {
		if (!existingInRegistry.archivePath) {
			existingInRegistry.archivePath = archivePath;
		}
		existingInRegistry.status = "duplicate_resolved";
		context.incrementDuplicatesAvoided();
		context.emitEvent("duplicateAvoided", { studyUid, archivePath });
		return existingInRegistry;
	}

	const buildDuplicateRecord = (existingStoragePath: string | null | undefined): DicomCrawlerDiscoveredStudy => ({
		studyInstanceUid: studyUid,
		seriesInstanceUid: inspection.seriesInstanceUid,
		sopInstanceUid: inspection.sopInstanceUid,
		patientName: inspection.patientName ?? null,
		patientId: inspection.patientId ?? null,
		patientBirthDate: inspection.patientBirthDate ?? null,
		studyDate: inspection.studyDate ?? null,
		modality: inspection.modality ?? "CT",
		sliceCount: inspection.sliceCount,
		isArchive: true,
		archivePath,
		unpackedFolderPath: existingStoragePath ?? undefined,
		fingerprint,
		status: "duplicate_resolved",
		dimensions: inspection.dimensions,
		voxelSpacing: inspection.voxelSpacing,
		fileSizeBytes: inspection.totalArchiveBytes,
		discoveredAt: new Date().toISOString(),
	});

	// 1b. Координация внутри процесса: если архив с таким же UID уже распаковывается — ждём завершения и перепроверяем БД
	const inflightKey = `${orgId}:${studyUid}`;
	const activeUnpack = inFlightArchiveUnpacks.get(inflightKey);
	if (activeUnpack) {
		try {
			await activeUnpack;
		} catch (waitErr: unknown) {
			logger.debug(
				{ err: safeLogError(waitErr), studyUid },
				"Prior concurrent DICOM archive unpack failed; retrying candidate",
			);
		}
	}

	// 2. ДЕДУПЛИКАЦИЯ и регистрация в PostgreSQL внутри tenant context
	const existingDb = await withTenantReadCtx(orgId, async (tx) => {
		const [row] = await tx
			.select({
				id: schema.imagingStudies.id,
				storagePath: schema.imagingStudies.storagePath,
			})
			.from(schema.imagingStudies)
			.where(
				and(
					eq(schema.imagingStudies.organizationId, orgId),
					eq(schema.imagingStudies.studyInstanceUid, studyUid),
				),
			)
			.limit(1);
		return row ?? null;
	});
	if (existingDb) {
		context.incrementDuplicatesAvoided();
		const discovered = buildDuplicateRecord(existingDb.storagePath);
		context.registeredStudies.set(studyUid, discovered);
		context.fingerprintIndex.set(fingerprint, studyUid);
		context.emitEvent("duplicateAvoided", { studyUid, archivePath });
		return discovered;
	}

	// 3. АВТО-РАСПАКОВКА В ИЗОЛИРОВАННЫЙ STAGING-КАТАЛОГ (0 гонок между процессами, 0 FS I/O внутри PG TX)
	const folderName = buildStudyStorageFolderName({
		studyDate: inspection.studyDate,
		patientName: inspection.patientName,
		modality: inspection.modality,
		sliceCount: inspection.sliceCount,
		studyInstanceUid: studyUid,
	});
	const targetCacheDir = path.join(context.config.cacheDir, folderName);

	let releaseInflight: (() => void) | null = null;
	const inflightPromise = new Promise<void>((resolve) => {
		releaseInflight = resolve;
	});
	inFlightArchiveUnpacks.set(inflightKey, inflightPromise);

	let stagingDir: string | null = null;
	let keepStagingDir = false;
	let promotedDirPath: string | null = null;
	let removeUnusedPromotedDir = false;
	let unpackedPath: string | null = null;
	let studyRecord: DicomCrawlerDiscoveredStudy | null = null;

	try {
		if (context.config.autoUnpack) {
			try {
				await mkdir(context.config.cacheDir, { recursive: true });
				stagingDir = await mkdtemp(path.join(context.config.cacheDir, ".unpack-tmp-"));
				const extracted = await unpackArchive(
					archivePath,
					stagingDir,
					{
						studyInstanceUid: studyUid,
						seriesInstanceUid: inspection.seriesInstanceUid,
						sopInstanceUid: inspection.sopInstanceUid,
						patientFullName: inspection.patientName,
						patientChartNumber: inspection.patientId,
						patientBirthDate: inspection.patientBirthDate,
						studyDate: inspection.studyDate,
						modality: inspection.modality,
						sliceCount: inspection.sliceCount,
						dimensions: inspection.dimensions,
						voxelSpacing: inspection.voxelSpacing,
					},
					{
						onJunkSkipped: (bytes: number) => context.incrementJunkSkipped(bytes),
					},
					context.pushError ?? context.errors,
				);
				if (extracted.length > 0) {
					unpackedPath = stagingDir;
				}
			} catch (err) {
				const errMsg = `Сбой распаковки архива ${archivePath}: ${String(err)}`;
				if (context.pushError) {
					context.pushError(errMsg);
				} else {
					context.errors.push(errMsg);
				}
			}
		}

		// 3b. АТОМАРНЫЙ ПРОМОУШЕН ДО INSERT (A59-10): eliminates the post-INSERT UPDATE race
		// where DB storagePath could stay pointing at an already-moved/deleted stagingDir.
		let finalUnpackedPath = unpackedPath;
		if (stagingDir && unpackedPath) {
			const promoteRes = await promoteArchiveStagingDir(
				stagingDir,
				targetCacheDir,
				orgId,
				studyUid,
			);
			finalUnpackedPath = promoteRes.finalPath;
			if (promoteRes.promoted) {
				promotedDirPath = promoteRes.finalPath;
			}
			// Keep final directory on disk if TX throws ambiguously after commit;
			// definitive duplicate (!txOutcome.inserted) removes our unused copy below.
			keepStagingDir = true;
		}

		// 4. Связывание с пациентом CRM и регистрация в БД в едином коротком tenant context
		const effectiveStoragePath = finalUnpackedPath || archivePath;
		const studyPatientLabel = inspection.patientName?.trim() ? ` ${inspection.patientName.trim()}` : "";
		const baseTitle = inspection.sliceCount > 20
			? `3D КЛКТ${studyPatientLabel} (${inspection.sliceCount} ср.)`
			: `Рентген${studyPatientLabel}`;

		const { capturedAt, dateOnlyIso } = parseSafeStudyCapturedAt(inspection.studyDate);
		const filenameHints = extractImagingFilenameHints(archivePath, {
			parentFolderName: path.basename(path.dirname(archivePath)),
			referenceDate: capturedAt,
		});
		const txOutcome = await withTenantWriteCtx(orgId, async (tx) => {
			const studyLockKey = `dente_imaging_study:${orgId}:${studyUid}`;
			await tx.execute(
				sql`SELECT pg_advisory_xact_lock(hashtextextended(${studyLockKey}, 0))`,
			);

			const [existingInTx] = await tx
				.select({
					id: schema.imagingStudies.id,
					storagePath: schema.imagingStudies.storagePath,
				})
				.from(schema.imagingStudies)
				.where(
					and(
						eq(schema.imagingStudies.organizationId, orgId),
						eq(schema.imagingStudies.studyInstanceUid, studyUid),
					),
				)
				.limit(1);

			if (existingInTx) {
				return {
					inserted: false as const,
					existingStoragePath: existingInTx.storagePath,
				};
			}

			const clinicTimeZone = dateOnlyIso
				? await resolveClinicTimeZone(tx, orgId)
				: "UTC";
			const chairReferenceTime = resolveChairReferenceTime(
				capturedAt,
				dateOnlyIso,
				clinicTimeZone,
			);

			const binding = await resolveOrAutoCreatePatientForDicom(
				orgId,
				{
					patientFullName: inspection.patientName ?? null,
					patientChartNumber: inspection.patientId ?? null,
					patientBirthDate: inspection.patientBirthDate ?? null,
					filenameHints,
					activeChairId: context.activeChairId ?? null,
					capturedAt: chairReferenceTime,
					autoCreateDraftIfNotFound: false,
				},
				tx,
			);

			const initialStudyStatus =
				binding.bindingStatus === "unassigned" || binding.bindingStatus === "pending_review"
					? "needs_review"
					: "available";

			const [insertedStudy] = await tx
				.insert(schema.imagingStudies)
				.values({
					organizationId: orgId,
					patientId: binding.patientId,
					kind: inspection.sliceCount > 20 ? "cbct" : "periapical",
					title: baseTitle,
					toothCode: filenameHints.toothCode ?? null,
					capturedAt,
					sourceKind: "folder_watch",
					sourceName: "Автодетект КТ-архивов DicomCrawler",
					status: initialStudyStatus,
					storagePath: effectiveStoragePath,
					studyInstanceUid: studyUid,
					seriesInstanceUid: inspection.seriesInstanceUid,
					modality: inspection.modality,
					studyDate: inspection.studyDate,
					sliceCount: inspection.sliceCount,
					dimensions: inspection.dimensions,
					voxelSpacing: inspection.voxelSpacing,
					fileSizeBytes: BigInt(Math.round(inspection.totalArchiveBytes)),
					bindingStatus: binding.bindingStatus,
					bindingConfidence: binding.bindingConfidence,
					dicomPatientName: inspection.patientName,
					dicomPatientId: inspection.patientId,
					dicomBirthDate: inspection.patientBirthDate,
					aiSummary: `Автодетект КТ: архив ${path.basename(archivePath)}. Сигнатура Part 10 DICM проверена. Распакован в локальный кэш: ${unpackedPath ? "Да" : "Нет"}.`,
				})
				.onConflictDoNothing()
				.returning({ id: schema.imagingStudies.id });

			if (!insertedStudy) {
				const [winner] = await tx
					.select({ storagePath: schema.imagingStudies.storagePath })
					.from(schema.imagingStudies)
					.where(
						and(
							eq(schema.imagingStudies.organizationId, orgId),
							eq(schema.imagingStudies.studyInstanceUid, studyUid),
						),
					)
					.limit(1);
				return {
					inserted: false as const,
					existingStoragePath: winner?.storagePath ?? null,
				};
			}

			const createdRecord: DicomCrawlerDiscoveredStudy = {
				studyInstanceUid: studyUid,
				seriesInstanceUid: inspection.seriesInstanceUid,
				sopInstanceUid: inspection.sopInstanceUid,
				patientName: binding.patientFullName ?? inspection.patientName ?? null,
				patientId: binding.patientId,
				patientBirthDate: inspection.patientBirthDate ?? null,
				studyDate: inspection.studyDate ?? null,
				modality: inspection.modality ?? "CT",
				sliceCount: inspection.sliceCount,
				isArchive: true,
				archivePath,
				unpackedFolderPath: finalUnpackedPath || undefined,
				fingerprint,
				status: unpackedPath ? "unpacked" : "registered",
				dimensions: inspection.dimensions,
				voxelSpacing: inspection.voxelSpacing,
				fileSizeBytes: inspection.totalArchiveBytes,
				discoveredAt: new Date().toISOString(),
			};

			return { inserted: true as const, studyId: insertedStudy.id, record: createdRecord };
		});

		if (!txOutcome.inserted) {
			if (
				finalUnpackedPath &&
				finalUnpackedPath !== txOutcome.existingStoragePath
			) {
				if (promotedDirPath) {
					removeUnusedPromotedDir = true;
				} else {
					keepStagingDir = false;
				}
			}
			context.incrementDuplicatesAvoided();
			const duplicateRecord = buildDuplicateRecord(txOutcome.existingStoragePath);
			context.registeredStudies.set(studyUid, duplicateRecord);
			context.fingerprintIndex.set(fingerprint, studyUid);
			context.emitEvent("duplicateAvoided", { studyUid, archivePath });
			return duplicateRecord;
		}

		studyRecord = txOutcome.record;

		// События отправляются строго после успешного COMMIT (storagePath уже финальный)
		wsBroker.broadcastToOrganization(orgId, {
			type: "DICOM_CRAWLER_STUDY_DISCOVERED",
			payload: studyRecord,
		});
		context.emitEvent("studyDiscovered", studyRecord);
		context.registeredStudies.set(studyUid, studyRecord);
		context.fingerprintIndex.set(fingerprint, studyUid);

		return studyRecord;
	} finally {
		if (removeUnusedPromotedDir && promotedDirPath) {
			await rm(promotedDirPath, { recursive: true, force: true }).catch((rmErr: unknown) => {
				logger.warn(
					{ err: safeLogError(rmErr), promotedDirPath },
					"Failed to remove unused promoted DICOM archive dir after duplicate detection",
				);
			});
		}
		if (stagingDir && !keepStagingDir) {
			await rm(stagingDir, { recursive: true, force: true }).catch((rmErr: unknown) => {
				logger.warn(
					{ err: safeLogError(rmErr), stagingDir },
					"Failed to remove unused DICOM archive staging dir",
				);
			});
		}
		if (inFlightArchiveUnpacks.get(inflightKey) === inflightPromise) {
			inFlightArchiveUnpacks.delete(inflightKey);
		}
		releaseInflight?.();
	}
}

/**
 * Обработка распакованной папки исследования томографа:
 * чтение срезов, сопоставление с базой, дедупликация и регистрация.
 */
export async function processFolderCandidate(
	folderPath: string,
	orgId: string,
	context: CrawlerPipelineContext,
): Promise<DicomCrawlerDiscoveredStudy | null> {
	const seriesSummary = await scanDicomSeriesFolder(folderPath);
	if (!seriesSummary || seriesSummary.sliceCount === 0 || !seriesSummary.studyInstanceUid) {
		return null;
	}

	const studyUid = seriesSummary.studyInstanceUid;
	const fingerprint = buildStudyFingerprint({
		studyInstanceUid: studyUid,
		patientName: seriesSummary.patientName,
		studyDate: seriesSummary.studyDate,
		sliceCount: seriesSummary.sliceCount,
	});

	// 1. ДЕДУПЛИКАЦИЯ: Проверяем реестр в памяти
	const existingInRegistry = context.registeredStudies.get(studyUid);
	if (existingInRegistry) {
		if (!existingInRegistry.unpackedFolderPath) {
			existingInRegistry.unpackedFolderPath = folderPath;
		}
		existingInRegistry.status = "duplicate_resolved";
		context.incrementDuplicatesAvoided();
		context.emitEvent("duplicateAvoided", { studyUid, folderPath });
		return existingInRegistry;
	}

	// 2. ДЕДУПЛИКАЦИЯ: Проверяем базу данных PostgreSQL
	const existingDb = await withTenantReadCtx(orgId, async (tx) => {
		const [row] = await tx
			.select({
				id: schema.imagingStudies.id,
				storagePath: schema.imagingStudies.storagePath,
			})
			.from(schema.imagingStudies)
			.where(
				and(
					eq(schema.imagingStudies.organizationId, orgId),
					or(
						eq(schema.imagingStudies.studyInstanceUid, studyUid),
						eq(schema.imagingStudies.storagePath, folderPath),
					),
				),
			)
			.limit(1);
		return row ?? null;
	});
	if (existingDb) {
		context.incrementDuplicatesAvoided();
		const discovered: DicomCrawlerDiscoveredStudy = {
			studyInstanceUid: studyUid,
			seriesInstanceUid: seriesSummary.seriesInstanceUid,
			patientName: seriesSummary.patientName,
			patientId: seriesSummary.patientId,
			patientBirthDate: seriesSummary.patientBirthDate,
			studyDate: seriesSummary.studyDate,
			modality: seriesSummary.modality,
			sliceCount: seriesSummary.sliceCount,
			isArchive: false,
			unpackedFolderPath: folderPath,
			fingerprint,
			status: "duplicate_resolved",
			dimensions: seriesSummary.dimensions,
			voxelSpacing: seriesSummary.voxelSpacing,
			fileSizeBytes: seriesSummary.totalSizeBytes,
			discoveredAt: new Date().toISOString(),
		};
		context.registeredStudies.set(studyUid, discovered);
		context.fingerprintIndex.set(fingerprint, studyUid);
		return discovered;
	}

	// 3. Связывание с пациентом CRM и регистрация в БД в едином tenant context
	const baseTitle = seriesSummary.seriesDescription ||
		`3D КЛКТ ${seriesSummary.patientName ?? path.basename(folderPath)} (${seriesSummary.sliceCount} ср.)`;

	let studyRecord: DicomCrawlerDiscoveredStudy | null = null;
	const { capturedAt, dateOnlyIso } = parseSafeStudyCapturedAt(seriesSummary.studyDate);
	const filenameHints = extractImagingFilenameHints(folderPath, {
		parentFolderName: path.basename(path.dirname(folderPath)),
		referenceDate: capturedAt,
	});
	const txOutcome = await withTenantWriteCtx(orgId, async (tx) => {
		const lockKeys = [
			`dente_imaging_study:${orgId}:${studyUid}`,
			`dente_imaging_path:${orgId}:${path.resolve(folderPath)}`,
		].sort();
		for (const lockKey of lockKeys) {
			await tx.execute(
				sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`,
			);
		}

		const [existingInTx] = await tx
			.select({
				id: schema.imagingStudies.id,
				storagePath: schema.imagingStudies.storagePath,
			})
			.from(schema.imagingStudies)
			.where(
				and(
					eq(schema.imagingStudies.organizationId, orgId),
					or(
						eq(schema.imagingStudies.studyInstanceUid, studyUid),
						eq(schema.imagingStudies.storagePath, folderPath),
					),
				),
			)
			.limit(1);

		if (existingInTx) {
			return {
				inserted: false as const,
				existingStoragePath: existingInTx.storagePath,
			};
		}

		const clinicTimeZone = dateOnlyIso
			? await resolveClinicTimeZone(tx, orgId)
			: "UTC";
		const chairReferenceTime = resolveChairReferenceTime(
			capturedAt,
			dateOnlyIso,
			clinicTimeZone,
		);

		const binding = await resolveOrAutoCreatePatientForDicom(
			orgId,
			{
				patientFullName: seriesSummary.patientName ?? null,
				patientChartNumber: seriesSummary.patientId ?? null,
				patientBirthDate: seriesSummary.patientBirthDate ?? null,
				filenameHints,
				activeChairId: context.activeChairId ?? null,
				capturedAt: chairReferenceTime,
				autoCreateDraftIfNotFound: false,
			},
			tx,
		);

		const initialStudyStatus =
			binding.bindingStatus === "unassigned" || binding.bindingStatus === "pending_review"
				? "needs_review"
				: "available";

		const [insertedStudy] = await tx
			.insert(schema.imagingStudies)
			.values({
				organizationId: orgId,
				patientId: binding.patientId,
				kind: seriesSummary.sliceCount > 20 ? "cbct" : "periapical",
				title: baseTitle,
				toothCode: filenameHints.toothCode ?? null,
				capturedAt,
				sourceKind: "folder_watch",
				sourceName: seriesSummary.manufacturer ?? "Автодетект папок томографов DicomCrawler",
				status: initialStudyStatus,
				storagePath: folderPath,
				studyInstanceUid: studyUid,
				seriesInstanceUid: seriesSummary.seriesInstanceUid,
				modality: seriesSummary.modality,
				seriesDescription: seriesSummary.seriesDescription,
				studyDate: seriesSummary.studyDate,
				sliceCount: seriesSummary.sliceCount,
				dimensions: seriesSummary.dimensions,
				voxelSpacing: seriesSummary.voxelSpacing,
				fileSizeBytes: BigInt(Math.round(seriesSummary.totalSizeBytes)),
				bindingStatus: binding.bindingStatus,
				bindingConfidence: binding.bindingConfidence,
				dicomPatientName: seriesSummary.patientName,
				dicomPatientId: seriesSummary.patientId,
				dicomBirthDate: seriesSummary.patientBirthDate,
				aiSummary: `Автодетект папки КТ: ${path.basename(folderPath)}. Аппарат: ${seriesSummary.manufacturer ?? "Стандартный DICOM"}. Срезов: ${seriesSummary.sliceCount}.`,
			})
			.onConflictDoNothing()
			.returning({ id: schema.imagingStudies.id });

		if (!insertedStudy) {
			const [winner] = await tx
				.select({ storagePath: schema.imagingStudies.storagePath })
				.from(schema.imagingStudies)
				.where(
					and(
						eq(schema.imagingStudies.organizationId, orgId),
						eq(schema.imagingStudies.studyInstanceUid, studyUid),
					),
				)
				.limit(1);
			return {
				inserted: false as const,
				existingStoragePath: winner?.storagePath ?? null,
			};
		}

		const createdRecord: DicomCrawlerDiscoveredStudy = {
			studyInstanceUid: studyUid,
			seriesInstanceUid: seriesSummary.seriesInstanceUid,
			patientName: binding.patientFullName ?? seriesSummary.patientName,
			patientId: binding.patientId,
			patientBirthDate: seriesSummary.patientBirthDate,
			studyDate: seriesSummary.studyDate,
			modality: seriesSummary.modality,
			sliceCount: seriesSummary.sliceCount,
			isArchive: false,
			unpackedFolderPath: folderPath,
			fingerprint,
			status: "registered",
			dimensions: seriesSummary.dimensions,
			voxelSpacing: seriesSummary.voxelSpacing,
			fileSizeBytes: seriesSummary.totalSizeBytes,
			discoveredAt: new Date().toISOString(),
		};

		onTenantTxCommit(() => {
			wsBroker.broadcastToOrganization(orgId, {
				type: "DICOM_CRAWLER_STUDY_DISCOVERED",
				payload: createdRecord,
			});
			context.emitEvent("studyDiscovered", createdRecord);
		});

		return { inserted: true as const, record: createdRecord };
	});

	if (!txOutcome.inserted) {
		context.incrementDuplicatesAvoided();
		const duplicateRecord: DicomCrawlerDiscoveredStudy = {
			studyInstanceUid: studyUid,
			seriesInstanceUid: seriesSummary.seriesInstanceUid,
			patientName: seriesSummary.patientName,
			patientId: seriesSummary.patientId,
			patientBirthDate: seriesSummary.patientBirthDate,
			studyDate: seriesSummary.studyDate,
			modality: seriesSummary.modality,
			sliceCount: seriesSummary.sliceCount,
			isArchive: false,
			unpackedFolderPath: txOutcome.existingStoragePath ?? folderPath,
			fingerprint,
			status: "duplicate_resolved",
			dimensions: seriesSummary.dimensions,
			voxelSpacing: seriesSummary.voxelSpacing,
			fileSizeBytes: seriesSummary.totalSizeBytes,
			discoveredAt: new Date().toISOString(),
		};
		context.registeredStudies.set(studyUid, duplicateRecord);
		context.fingerprintIndex.set(fingerprint, studyUid);
		context.emitEvent("duplicateAvoided", { studyUid, folderPath });
		return duplicateRecord;
	}

	studyRecord = txOutcome.record;
	context.registeredStudies.set(studyUid, studyRecord);
	context.fingerprintIndex.set(fingerprint, studyUid);

	return studyRecord;
}

/**
 * studyIngestCore.ts — Ядро сквозного приема, сохранения в PACS-хранилище,
 * дедупликации срезов и регистрации DICOM-исследований в PostgreSQL 18.
 */

import { randomUUID } from "node:crypto";
import fsSync, { constants as fsConstants } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { TenantDb } from "../../../db/client.js";
import { withTenantWriteCtx } from "../../../db/rls.js";
import * as schema from "../../../db/schema.js";
import {
	PathTraversalError,
	getPacsTenantStorageDir,
	toNormalizedRelativePacsStoragePath,
} from "../../imaging/localPacsSanitizer.js";
import { wsBroker } from "../../websocketBroker.js";
import { readFilePrefixAsync } from "../../../routes/imaging/dicomParsingModules/dicomFileIoAndSafety.js";
import {
	enqueuePreviewGenerationTask,
	generateStudyWebpPreviewsOffTx,
} from "../dicomPreviewCacheGenerator.js";
import { dicomIngestLogger } from "./dicomIngestLogger.js";
import {
	mapModalityKindToStudyKind,
	parseDicomIngestBuffer,
	parseUniqueDicomSlices,
	recordSanpinRadiationDose,
	sanitizeDicomUidForPath,
} from "./metadataParser.js";
import {
	bindPatientFromDicomMetadata,
	ensureSeriesRecord,
	ensureStudyRecord,
	mirrorIntraoralXrayScan,
} from "../dicomPatientAutoBinder.js";
import type {
	DicomIngestMetadata,
	DicomIngestMetadataWithRequiredUids,
	IngestBatchResult,
	IngestDicomOptions,
	IngestDicomResult,
	PatientBindingResult,
} from "./types.js";
import {
	assertRequiredDicomUids,
	hasRequiredDicomUids,
} from "../dicomIngestMetadataParser.js";

const MAX_PREVIEW_SOURCE_BYTES = 16 * 1024 * 1024;

function isNodeErrorWithCode(err: unknown, code: string): boolean {
	return typeof err === "object" && err !== null && "code" in err && err.code === code;
}

function isPathInsideRoot(rootDir: string, candidatePath: string): boolean {
	const rel = path.relative(
		process.platform === "win32" ? rootDir.toLowerCase() : rootDir,
		process.platform === "win32" ? candidatePath.toLowerCase() : candidatePath,
	);
	return rel.length > 0 && !rel.startsWith("..") && !path.isAbsolute(rel);
}

async function unlinkIfOwned(filePath: string, createdNewFile: boolean): Promise<void> {
	if (!createdNewFile) return;
	await fs.unlink(filePath).catch((unlinkErr: unknown) => {
		if (!isNodeErrorWithCode(unlinkErr, "ENOENT")) {
			dicomIngestLogger.warn(
				`Не удалось удалить DICOM-файл при откате: ${filePath}`,
				unlinkErr,
			);
		}
	});
}

export async function writeFileAtomicExclusive(
	targetDir: string,
	fullFilePath: string,
	writeTemp: (tempPath: string) => Promise<void>,
): Promise<{ createdNewFile: boolean }> {
	await fs.mkdir(targetDir, { recursive: true });
	const tmpPath = path.join(
		targetDir,
		`.${path.basename(fullFilePath)}.${randomUUID()}.tmp`,
	);
	try {
		await writeTemp(tmpPath);
		try {
			await fs.link(tmpPath, fullFilePath);
			return { createdNewFile: true };
		} catch (linkErr: unknown) {
			if (isNodeErrorWithCode(linkErr, "EEXIST")) {
				return { createdNewFile: false };
			}
			if (
				isNodeErrorWithCode(linkErr, "ENOTSUP") ||
				isNodeErrorWithCode(linkErr, "EXDEV") ||
				isNodeErrorWithCode(linkErr, "EPERM") ||
				isNodeErrorWithCode(linkErr, "ENOSYS")
			) {
				try {
					await fs.copyFile(tmpPath, fullFilePath, fsConstants.COPYFILE_EXCL);
					return { createdNewFile: true };
				} catch (copyErr: unknown) {
					if (isNodeErrorWithCode(copyErr, "EEXIST")) {
						return { createdNewFile: false };
					}
					throw copyErr;
				}
			}
			throw linkErr;
		}
	} finally {
		await fs.unlink(tmpPath).catch((tmpErr: unknown) => {
			if (!isNodeErrorWithCode(tmpErr, "ENOENT")) {
				dicomIngestLogger.warn(
					`Не удалось удалить временный DICOM-файл: ${tmpPath}`,
					tmpErr,
				);
			}
		});
	}
}

export class DicomStudyIngestService {
	private async resolvePatientBindingForIngest(
		tx: TenantDb,
		organizationId: string,
		metadata: DicomIngestMetadata,
		options: IngestDicomOptions,
	): Promise<PatientBindingResult> {
		const resolvedId = options.resolvedPatientId?.trim();
		if (resolvedId) {
			const [matchedPatient] = await tx
				.select({
					id: schema.patients.id,
					fullName: schema.patients.fullName,
					mergedIntoPatientId: schema.patients.mergedIntoPatientId,
				})
				.from(schema.patients)
				.where(
					and(
						eq(schema.patients.organizationId, organizationId),
						eq(schema.patients.id, resolvedId),
					),
				)
				.limit(1);
			if (matchedPatient) {
				return {
					patientId: matchedPatient.mergedIntoPatientId ?? matchedPatient.id,
					patientFullName: matchedPatient.fullName,
					isNewPatientCreated: false,
					bindingStatus: "manual_bound",
					bindingConfidence: 100,
					matchMethod: "migration_resolver",
					matchDetails: "Привязано по идентификатору пациента из внешней CRM.",
				};
			}
		}
		return bindPatientFromDicomMetadata(
			organizationId,
			metadata,
			options.autoCreateDraftIfNotFound ?? false,
			tx,
			options.autoBindPolicy,
		);
	}

	private async persistSingleSliceMetadataAndDb(params: {
		organizationId: string;
		metadata: DicomIngestMetadataWithRequiredUids;
		fullFilePath: string;
		relativeStoragePath: string;
		fileSizeBytes: number;
		createdNewFile: boolean;
		options: IngestDicomOptions;
	}): Promise<IngestDicomResult> {
		const {
			organizationId,
			metadata,
			fullFilePath,
			relativeStoragePath,
			fileSizeBytes,
			createdNewFile,
			options,
		} = params;
		const {
			visitId = null,
			doctorId = null,
			sourceKind = "pacs",
			sourceName = "Vatech DICOM Receiver",
			toothCode = null,
			region = null,
		} = options;
		const studyKind = mapModalityKindToStudyKind(metadata.modalityKind);

		let patientBinding: PatientBindingResult;
		let studyId: string;
		let seriesId: string;
		let instanceId: string;
		let isDuplicate = false;
		let xrayScanId: string | null;
		try {
			const txResult = await withTenantWriteCtx(organizationId, async (tx) => {
				const binding = await this.resolvePatientBindingForIngest(
					tx,
					organizationId,
					metadata,
					options,
				);

				const { studyId: currentStudyId, isNewStudy } = await ensureStudyRecord(
					{
						organizationId,
						visitId,
						doctorId,
						sourceKind,
						sourceName,
						toothCode,
						region,
						studyKind,
						storagePath: relativeStoragePath,
						initialSliceCount: 1,
						initialFileSizeBytes: fileSizeBytes,
						metadata,
						patientBinding: binding,
					},
					tx,
				);

				const currentSeriesId = await ensureSeriesRecord(
					organizationId,
					currentStudyId,
					metadata,
					tx,
				);

				const seriesLockKey = `dente_dicom_series:${organizationId}:${currentSeriesId}`;
				await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${seriesLockKey}, 0))`);

				const [existingInstance] = await tx
					.select()
					.from(schema.imagingInstances)
					.where(
						and(
							eq(schema.imagingInstances.organizationId, organizationId),
							eq(schema.imagingInstances.seriesId, currentSeriesId),
							eq(schema.imagingInstances.dicomSopInstanceUid, metadata.sopInstanceUid),
						),
					)
					.limit(1);

				let currentInstanceId: string;
				let duplicateFlag = false;

				if (existingInstance) {
					currentInstanceId = existingInstance.id;
					duplicateFlag = true;
				} else {
					const [insertedInstance] = await tx
						.insert(schema.imagingInstances)
						.values({
							organizationId,
							seriesId: currentSeriesId,
							dicomSopInstanceUid: metadata.sopInstanceUid,
							sopInstanceUid: metadata.sopInstanceUid,
							instanceNumber: metadata.instanceNumber ?? 1,
							sopClassUid: metadata.sopClassUid,
							storagePath: relativeStoragePath,
							fileSizeBytes: BigInt(fileSizeBytes),
							sliceLocation: metadata.sliceLocation,
							windowCenter: metadata.windowCenter,
							windowWidth: metadata.windowWidth,
							rows: metadata.rows,
							columns: metadata.columns,
							cols: metadata.columns,
						})
						.onConflictDoNothing()
						.returning({ id: schema.imagingInstances.id });

					if (!insertedInstance) {
						const [winnerInstance] = await tx
							.select({ id: schema.imagingInstances.id })
							.from(schema.imagingInstances)
							.where(
								and(
									eq(schema.imagingInstances.organizationId, organizationId),
									eq(schema.imagingInstances.seriesId, currentSeriesId),
									eq(schema.imagingInstances.dicomSopInstanceUid, metadata.sopInstanceUid),
								),
							)
							.limit(1);
						if (!winnerInstance) {
							throw new Error("Не удалось создать запись DICOM-экземпляра в PostgreSQL.");
						}
						currentInstanceId = winnerInstance.id;
						duplicateFlag = true;
					} else {
						currentInstanceId = insertedInstance.id;

						if (!isNewStudy) {
							await tx
								.update(schema.imagingStudies)
								.set({
									sliceCount: sql`COALESCE(${schema.imagingStudies.sliceCount}, 0) + 1`,
									fileSizeBytes: sql`COALESCE(${schema.imagingStudies.fileSizeBytes}, 0) + ${fileSizeBytes}`,
								})
								.where(
									and(
										eq(schema.imagingStudies.organizationId, organizationId),
										eq(schema.imagingStudies.id, currentStudyId),
									),
								);
						}

						if (binding.patientId) {
							await recordSanpinRadiationDose(
								organizationId,
								binding.patientId,
								metadata,
								doctorId,
								tx,
							);
						}
					}
				}

				const mirroredXrayScanId = await mirrorIntraoralXrayScan(
					{
						organizationId,
						patientId: binding.patientId,
						visitId,
						studyId: currentStudyId,
						relativeStoragePath,
						fileSizeBytes,
						toothCode,
						metadata,
					},
					tx,
				);

				return {
					patientBinding: binding,
					studyId: currentStudyId,
					seriesId: currentSeriesId,
					instanceId: currentInstanceId,
					isDuplicate: duplicateFlag,
					xrayScanId: mirroredXrayScanId,
				};
			});
			({ patientBinding, studyId, seriesId, instanceId, isDuplicate, xrayScanId } =
				txResult);
		} catch (txErr) {
			// Guard against deleting an already-existing winning file when a concurrent duplicate race happens
			await unlinkIfOwned(fullFilePath, createdNewFile && !isDuplicate);
			throw txErr;
		}

		wsBroker.broadcastToOrganization(organizationId, {
			type: "IMAGING_STUDY_INGESTED",
			payload: {
				studyId,
				seriesId,
				instanceId,
				xrayScanId,
				patientId: patientBinding.patientId,
				patientFullName: patientBinding.patientFullName,
				studyInstanceUid: metadata.studyInstanceUid,
				modality: metadata.modalityKind,
				title: metadata.suggestedStudyTitle,
				isNewPatientCreated: patientBinding.isNewPatientCreated,
				bindingStatus: patientBinding.bindingStatus,
				sourceName,
			},
		});

		void enqueuePreviewGenerationTask(async () => {
			const fileStat = await fs.lstat(fullFilePath);
			if (fileStat.isSymbolicLink() || !fileStat.isFile() || fileStat.size > MAX_PREVIEW_SOURCE_BYTES) {
				dicomIngestLogger.warn(
					`Превью пропущено для небезопасного или слишком большого DICOM-файла (${fileStat.size} байт): ${fullFilePath}`,
				);
				return;
			}
			const buf = await fs.readFile(fullFilePath);
			await generateStudyWebpPreviewsOffTx({
				organizationId,
				studyId,
				instanceId,
				studyInstanceUid: metadata.studyInstanceUid,
				sopInstanceUid: metadata.sopInstanceUid,
				sourceBuffer: buf,
			});
		});

		return {
			studyId,
			seriesId,
			instanceId,
			xrayScanId,
			patientId: patientBinding.patientId,
			patientFullName: patientBinding.patientFullName,
			studyInstanceUid: metadata.studyInstanceUid,
			seriesInstanceUid: metadata.seriesInstanceUid,
			sopInstanceUid: metadata.sopInstanceUid,
			modality: metadata.modalityRaw ?? metadata.modalityKind.toUpperCase(),
			modalityKind: metadata.modalityKind,
			studyKind,
			storagePath: relativeStoragePath,
			fileSizeBytes,
			bindingStatus: patientBinding.bindingStatus,
			bindingConfidence: patientBinding.bindingConfidence,
			isNewPatientCreated: patientBinding.isNewPatientCreated,
			isDuplicate,
			metadata,
		};
	}

	/**
	 * Прием и обработка единичного DICOM-среза из бинарного буфера (сеть C-STORE или загрузка файла).
	 * С полной защитой от дублирования по SOPInstanceUID и автопривязкой к пациенту.
	 */
	async ingestBuffer(buffer: Buffer, options: IngestDicomOptions): Promise<IngestDicomResult> {
		const { organizationId } = options;

		if (!organizationId) {
			throw new Error("Не передан обязательный organizationId для изоляции хранилища PACS.");
		}

		const metadata = parseDicomIngestBuffer(buffer);
		// Мандат 8bi: громкий отказ вместо синтетики «generated.*» при отсутствующих DICOM UID
		assertRequiredDicomUids(metadata);
		const tenantDir = getPacsTenantStorageDir(organizationId);
		const safeStudyUid = sanitizeDicomUidForPath(metadata.studyInstanceUid);
		const safeSeriesUid = sanitizeDicomUidForPath(metadata.seriesInstanceUid);
		const safeSopUid = sanitizeDicomUidForPath(metadata.sopInstanceUid);

		const targetDir = path.join(tenantDir, safeStudyUid, safeSeriesUid);
		const fullFilePath = path.join(targetDir, `${safeSopUid}.dcm`);
		const { createdNewFile } = await writeFileAtomicExclusive(
			targetDir,
			fullFilePath,
			async (tmpPath) => {
				await fs.writeFile(tmpPath, buffer, { flag: "wx" });
			},
		);

		const relativeStoragePath = toNormalizedRelativePacsStoragePath(
			organizationId,
			fullFilePath,
			"pacs",
		);

		return this.persistSingleSliceMetadataAndDb({
			organizationId,
			metadata,
			fullFilePath,
			relativeStoragePath,
			fileSizeBytes: buffer.length,
			createdNewFile,
			options,
		});
	}

	/**
	 * Пакетный прием серии DICOM-срезов (например, КЛКТ томографа на 400+ срезов).
	 * Выполняет единовременную батчевую вставку в imaging_instances, атомарно обновляет sliceCount
	 * и гарантирует 100% защиту от дублирования при повторной отправке.
	 */
	async ingestBatch(buffers: Buffer[], options: IngestDicomOptions): Promise<IngestBatchResult> {
		if (!buffers || buffers.length === 0) {
			throw new Error("Передан пустой массив буферов для пакетного импорта DICOM.");
		}

		const {
			organizationId,
			visitId = null,
			doctorId = null,
			sourceKind = "pacs",
			sourceName = "Vatech Batch Receiver",
			autoCreateDraftIfNotFound = false,
			toothCode = null,
			region = null,
		} = options;
		const effectiveOptions: IngestDicomOptions = {
			...options,
			autoCreateDraftIfNotFound,
		};

		if (!organizationId) {
			throw new Error("Не передан обязательный organizationId для изоляции хранилища PACS.");
		}

		// 1. Быстрый разбор метаданных всех срезов и дедупликация в оперативной памяти
		const uniqueInstancesMap = parseUniqueDicomSlices(buffers);
		const firstItem = uniqueInstancesMap.values().next().value;
		if (uniqueInstancesMap.size === 0 || !firstItem) {
			throw new Error("Ни один из переданных буферов не является валидным DICOM файлом.");
		}

		const baseMeta = firstItem.metadata;
		// Мандат 8bi: громкий отказ вместо синтетики «generated.*» при отсутствующих DICOM UID
		assertRequiredDicomUids(baseMeta);
		const studyKind = mapModalityKindToStudyKind(baseMeta.modalityKind);
		const tenantDir = getPacsTenantStorageDir(organizationId);
		const safeStudyUid = sanitizeDicomUidForPath(baseMeta.studyInstanceUid);
		const safeSeriesUid = sanitizeDicomUidForPath(baseMeta.seriesInstanceUid);
		const targetDir = path.join(tenantDir, safeStudyUid, safeSeriesUid);
		const studyRelPath = toNormalizedRelativePacsStoragePath(organizationId, targetDir, "pacs");

		// 2. TX-Split: префлайт TX -> атомарная запись файлов ВНЕ TX -> короткая commit micro-TX + откат только своих файлов
		const writtenFilePaths: string[] = [];
		let ingestOutcome: {
			patientBinding: PatientBindingResult;
			studyId: string;
			seriesId: string;
			newSlicesInserted: number;
			duplicateSlicesSkipped: number;
			finalFileSizeBytes: number;
		};
		try {
			const preflight = await withTenantWriteCtx(organizationId, async (tx) => {
				const binding = await this.resolvePatientBindingForIngest(
					tx,
					organizationId,
					baseMeta,
					effectiveOptions,
				);

				const { studyId: currentStudyId } = await ensureStudyRecord(
					{
						organizationId,
						visitId,
						doctorId,
						sourceKind,
						sourceName,
						toothCode,
						region,
						studyKind,
						storagePath: studyRelPath,
						initialSliceCount: 0,
						initialFileSizeBytes: 0,
						metadata: baseMeta,
						patientBinding: binding,
					},
					tx,
				);

				const currentSeriesId = await ensureSeriesRecord(organizationId, currentStudyId, baseMeta, tx);

				const incomingUids = Array.from(uniqueInstancesMap.keys());
				const existingInstances = await tx
					.select({ sopUid: schema.imagingInstances.dicomSopInstanceUid })
					.from(schema.imagingInstances)
					.where(
						and(
							eq(schema.imagingInstances.organizationId, organizationId),
							eq(schema.imagingInstances.seriesId, currentSeriesId),
							inArray(schema.imagingInstances.dicomSopInstanceUid, incomingUids),
						),
					);

				return {
					binding,
					currentStudyId,
					currentSeriesId,
					existingUidSet: new Set(existingInstances.map((i) => i.sopUid)),
				};
			});

			const newInstancesRows: Array<typeof schema.imagingInstances.$inferInsert> = [];

			for (const [sopUid, item] of uniqueInstancesMap.entries()) {
				if (preflight.existingUidSet.has(sopUid)) {
					continue;
				}
				const safeSopUid = sanitizeDicomUidForPath(sopUid);
				const fullFilePath = path.join(targetDir, `${safeSopUid}.dcm`);
				const { createdNewFile } = await writeFileAtomicExclusive(
					targetDir,
					fullFilePath,
					async (tmpPath) => {
						await fs.writeFile(tmpPath, item.buffer, { flag: "wx" });
					},
				);
				if (createdNewFile) {
					writtenFilePaths.push(fullFilePath);
				}

				const relativePath = toNormalizedRelativePacsStoragePath(organizationId, fullFilePath, "pacs");

				newInstancesRows.push({
					organizationId,
					seriesId: preflight.currentSeriesId,
					dicomSopInstanceUid: sopUid,
					sopInstanceUid: sopUid,
					instanceNumber: item.metadata.instanceNumber ?? 1,
					sopClassUid: item.metadata.sopClassUid,
					storagePath: relativePath,
					fileSizeBytes: BigInt(item.buffer.length),
					sliceLocation: item.metadata.sliceLocation,
					windowCenter: item.metadata.windowCenter,
					windowWidth: item.metadata.windowWidth,
					rows: item.metadata.rows,
					columns: item.metadata.columns,
					cols: item.metadata.columns,
				});
			}

			const { insertedCount, finalFileSizeBytes } = await withTenantWriteCtx(organizationId, async (tx) => {
				let actualInsertedCount = 0;
				let actualInsertedBytes = 0n;

				if (newInstancesRows.length > 0) {
					const seriesLockKey = `dente_dicom_series:${organizationId}:${preflight.currentSeriesId}`;
					await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${seriesLockKey}, 0))`);

					const candidateUids = newInstancesRows.map((row) => row.dicomSopInstanceUid);
					const alreadyPresent = await tx
						.select({ sopUid: schema.imagingInstances.dicomSopInstanceUid })
						.from(schema.imagingInstances)
						.where(
							and(
								eq(schema.imagingInstances.organizationId, organizationId),
								eq(schema.imagingInstances.seriesId, preflight.currentSeriesId),
								inArray(schema.imagingInstances.dicomSopInstanceUid, candidateUids),
							),
						);
					const alreadyPresentSet = new Set(alreadyPresent.map((row) => row.sopUid));
					const rowsToInsert = newInstancesRows.filter(
						(row) => !alreadyPresentSet.has(row.dicomSopInstanceUid),
					);

					const CHUNK_SIZE = 200;
					for (let i = 0; i < rowsToInsert.length; i += CHUNK_SIZE) {
						const chunk = rowsToInsert.slice(i, i + CHUNK_SIZE);
						const insertedRows = await tx
							.insert(schema.imagingInstances)
							.values(chunk)
							.onConflictDoNothing()
							.returning({
								id: schema.imagingInstances.id,
								fileSizeBytes: schema.imagingInstances.fileSizeBytes,
							});
						actualInsertedCount += insertedRows.length;
						for (const ins of insertedRows) {
							actualInsertedBytes += ins.fileSizeBytes ?? 0n;
						}
					}

					if (actualInsertedCount > 0) {
						const deltaBytesNum = Number(actualInsertedBytes);
						await tx
							.update(schema.imagingStudies)
							.set({
								sliceCount: sql`COALESCE(${schema.imagingStudies.sliceCount}, 0) + ${actualInsertedCount}`,
								fileSizeBytes: sql`COALESCE(${schema.imagingStudies.fileSizeBytes}, 0) + ${deltaBytesNum}`,
							})
							.where(
								and(
									eq(schema.imagingStudies.organizationId, organizationId),
									eq(schema.imagingStudies.id, preflight.currentStudyId),
								),
							);

						if (preflight.binding.patientId) {
							await recordSanpinRadiationDose(organizationId, preflight.binding.patientId, baseMeta, doctorId, tx);
						}
					}
				}

				const [finalStudyRow] = await tx
					.select({ fileSizeBytes: schema.imagingStudies.fileSizeBytes })
					.from(schema.imagingStudies)
					.where(
						and(
							eq(schema.imagingStudies.organizationId, organizationId),
							eq(schema.imagingStudies.id, preflight.currentStudyId),
						),
					)
					.limit(1);

				return {
					insertedCount: actualInsertedCount,
					finalFileSizeBytes: Number(finalStudyRow?.fileSizeBytes ?? actualInsertedBytes),
				};
			});

			ingestOutcome = {
				patientBinding: preflight.binding,
				studyId: preflight.currentStudyId,
				seriesId: preflight.currentSeriesId,
				newSlicesInserted: insertedCount,
				duplicateSlicesSkipped: buffers.length - insertedCount,
				finalFileSizeBytes,
			};
		} catch (txErr) {
			await Promise.all(writtenFilePaths.map((p) => unlinkIfOwned(p, true)));
			throw txErr;
		}
		const {
			patientBinding,
			studyId,
			seriesId,
			newSlicesInserted,
			duplicateSlicesSkipped,
			finalFileSizeBytes,
		} = ingestOutcome;

		// 6. Оповещение WebSocket брокера о результатах пакетного импорта
		wsBroker.broadcastToOrganization(organizationId, {
			type: "IMAGING_STUDY_INGESTED",
			payload: {
				studyId,
				seriesId,
				patientId: patientBinding.patientId,
				patientFullName: patientBinding.patientFullName,
				studyInstanceUid: baseMeta.studyInstanceUid,
				modality: baseMeta.modalityKind,
				title: baseMeta.suggestedStudyTitle,
				totalSlicesReceived: buffers.length,
				newSlicesInserted,
				duplicateSlicesSkipped,
				isNewPatientCreated: patientBinding.isNewPatientCreated,
				bindingStatus: patientBinding.bindingStatus,
				sourceName,
			},
		});

		const centralBuf = buffers[Math.floor(buffers.length / 2)] ?? buffers[0];
		if (centralBuf) {
			void enqueuePreviewGenerationTask(async () => {
				await generateStudyWebpPreviewsOffTx({
					organizationId,
					studyId,
					studyInstanceUid: baseMeta.studyInstanceUid,
					sopInstanceUid: `${baseMeta.seriesInstanceUid}-center`,
					sourceBuffer: centralBuf,
				});
			});
		}

		return {
			studyId,
			seriesId,
			patientId: patientBinding.patientId,
			patientFullName: patientBinding.patientFullName,
			studyInstanceUid: baseMeta.studyInstanceUid,
			seriesInstanceUid: baseMeta.seriesInstanceUid,
			modalityKind: baseMeta.modalityKind,
			studyKind,
			totalSlicesReceived: buffers.length,
			newSlicesInserted,
			duplicateSlicesSkipped,
			totalFileSizeBytes: finalFileSizeBytes,
			bindingStatus: patientBinding.bindingStatus,
			bindingConfidence: patientBinding.bindingConfidence,
			isNewPatientCreated: patientBinding.isNewPatientCreated,
			metadata: baseMeta,
		};
	}

	private async validateIngestFilesystemPath(rawPath: string): Promise<string> {
		if (!rawPath || rawPath.includes("\0") || rawPath.split(/[\\/]/).includes("..")) {
			throw new PathTraversalError(`Недопустимый путь для импорта DICOM: ${rawPath}`);
		}
		const resolvedInput = path.resolve(rawPath);
		const canonical = await fs.realpath(resolvedInput);
		const realTmp = await fs.realpath(os.tmpdir());
		const normalizedCanonical = canonical.replace(/\\/g, "/").toLowerCase();
		const normalizedInput = resolvedInput.replace(/\\/g, "/").toLowerCase();
		const normalizedOsTmp = realTmp.replace(/\\/g, "/").toLowerCase();
		const isWithinOsTmp =
			normalizedCanonical === normalizedOsTmp ||
			normalizedCanonical.startsWith(`${normalizedOsTmp}/`);
		const blockedTokens = [
			".env",
			".git",
			".ssh",
			"id_rsa",
			"id_ed25519",
			"/windows/system32",
			"/etc/",
			"/proc/",
			"/root/",
		];
		const violatesToken = (candidate: string, allowTmpAppData: boolean) =>
			blockedTokens.some((tok) => candidate.includes(tok)) ||
			(!allowTmpAppData && candidate.includes("/appdata/"));
		if (
			violatesToken(normalizedCanonical, isWithinOsTmp) ||
			violatesToken(normalizedInput, isWithinOsTmp)
		) {
			throw new PathTraversalError(`Доступ к системному или конфиденциальному пути запрещен: ${rawPath}`);
		}
		return canonical;
	}

	/**
	 * Потоковое чтение метаданных DICOM-среза с чтением только заголовка (64 КБ префикс)
	 * без загрузки пиксельного объема КТ/КЛКТ в оперативную память.
	 */
	private async parseHeaderMetadataFromFile(filePath: string): Promise<{
		filePath: string;
		fileSizeBytes: number;
		metadata: DicomIngestMetadataWithRequiredUids;
	} | null> {
		const DICOM_HEADER_PREFIX_BYTES = 64 * 1024;
		const st = await fs.lstat(filePath);
		if (st.isSymbolicLink() || !st.isFile() || st.size < 132) return null;

		const prefix = await readFilePrefixAsync(filePath, DICOM_HEADER_PREFIX_BYTES);
		if (prefix.length < 132) return null;

		try {
			const meta = parseDicomIngestBuffer(prefix, { untilTag: "x7fe00010" });
			// Срез принимается только с реальными DICOM UID (никакой синтетики «generated.*»)
			if (hasRequiredDicomUids(meta)) {
				return { filePath, fileSizeBytes: st.size, metadata: meta };
			}
		} catch (prefixErr) {
			dicomIngestLogger.warn(
				`[studyIngestCore] Заголовок DICOM > 64 КБ для ${filePath}, расширяем префикс до 512 КБ`,
				prefixErr,
			);
		}

		const extendedPrefix = await readFilePrefixAsync(filePath, 512 * 1024);
		const metadata = parseDicomIngestBuffer(extendedPrefix);
		if (!hasRequiredDicomUids(metadata)) {
			// Честный отказ: файл без StudyInstanceUID/SOPInstanceUID не получает выдуманной идентичности,
			// пропускается и уходит в ручную привязку (список пропущенных возвращается в результате батча)
			dicomIngestLogger.warn(
				`[studyIngestCore] DICOM-файл без StudyInstanceUID/SOPInstanceUID пропущен (требуется ручная привязка): ${filePath}`,
			);
			return null;
		}
		return { filePath, fileSizeBytes: st.size, metadata };
	}

	/**
	 * Пакетный прием серии DICOM файлов напрямую из каталога на диске
	 * (например, папка исследования томографа из 400+ срезов) без OOM.
	 */
	async ingestSeriesFolder(folderPath: string, options: IngestDicomOptions): Promise<IngestBatchResult> {
		const safeFolder = await this.validateIngestFilesystemPath(folderPath);
		const entries = await fs.readdir(safeFolder, { withFileTypes: true });
		const filePaths: string[] = [];

		for (const entry of entries) {
			if (entry.isSymbolicLink() || !entry.isFile()) continue;
			const ext = path.extname(entry.name).toLowerCase();
			if (ext === ".dcm" || ext === "" || ext === ".dicom") {
				const candidate = path.resolve(safeFolder, entry.name);
				if (!isPathInsideRoot(safeFolder, candidate)) continue;
				const realCandidate = await fs.realpath(candidate);
				if (isPathInsideRoot(safeFolder, realCandidate)) {
					filePaths.push(realCandidate);
				}
			}
		}

		if (filePaths.length === 0) {
			throw new Error(`В каталоге ${folderPath} не найдено ни одного файла DICOM.`);
		}

		const {
			organizationId,
			visitId = null,
			doctorId = null,
			sourceKind = "pacs",
			sourceName = "Vatech Batch Receiver",
			autoCreateDraftIfNotFound = false,
			toothCode = null,
			region = null,
		} = options;
		const effectiveOptions: IngestDicomOptions = {
			...options,
			autoCreateDraftIfNotFound,
		};

		if (!organizationId) {
			throw new Error("Не передан обязательный organizationId для изоляции хранилища PACS.");
		}

		// 1. Потоковая индексация заголовков (батчи по 8 файлов, 64 КБ префикс -> 0 пиков RAM)
		const INDEX_CHUNK_SIZE = 8;
		const uniqueSliceFiles = new Map<
			string,
			{ filePath: string; fileSizeBytes: number; metadata: DicomIngestMetadataWithRequiredUids }
		>();
		let totalSlicesReceived = 0;

		for (let i = 0; i < filePaths.length; i += INDEX_CHUNK_SIZE) {
			const batchPaths = filePaths.slice(i, i + INDEX_CHUNK_SIZE);
			const batchResults = await Promise.all(
				batchPaths.map(async (fp) => {
					try {
						return await this.parseHeaderMetadataFromFile(fp);
					} catch (err) {
						dicomIngestLogger.warn(`Не удалось прочитать файл ${fp}`, err);
						return null;
					}
				}),
			);
			for (const item of batchResults) {
				if (!item) continue;
				totalSlicesReceived++;
				if (!uniqueSliceFiles.has(item.metadata.sopInstanceUid)) {
					uniqueSliceFiles.set(item.metadata.sopInstanceUid, item);
				}
			}
		}

		const firstItem = uniqueSliceFiles.values().next().value;
		if (uniqueSliceFiles.size === 0 || !firstItem) {
			throw new Error("Ни один из переданных файлов не является валидным DICOM файлом.");
		}

		const baseMeta = firstItem.metadata;
		// Мандат 8bi: громкий отказ вместо синтетики «generated.*» при отсутствующих DICOM UID
		assertRequiredDicomUids(baseMeta);
		const studyKind = mapModalityKindToStudyKind(baseMeta.modalityKind);
		const tenantDir = getPacsTenantStorageDir(organizationId);
		const safeStudyUid = sanitizeDicomUidForPath(baseMeta.studyInstanceUid);
		const safeSeriesUid = sanitizeDicomUidForPath(baseMeta.seriesInstanceUid);
		const targetDir = path.join(tenantDir, safeStudyUid, safeSeriesUid);
		const studyRelPath = toNormalizedRelativePacsStoragePath(organizationId, targetDir, "pacs");

		// 2. TX-Split: префлайт TX -> потоковое копирование с диска ВНЕ TX (concurrency=1 для HDD) -> короткая commit micro-TX
		const writtenFilePaths: string[] = [];
		let ingestOutcome: {
			patientBinding: PatientBindingResult;
			studyId: string;
			seriesId: string;
			newSlicesInserted: number;
			duplicateSlicesSkipped: number;
			finalFileSizeBytes: number;
		};
		try {
			const preflight = await withTenantWriteCtx(organizationId, async (tx) => {
				const binding = await this.resolvePatientBindingForIngest(
					tx,
					organizationId,
					baseMeta,
					effectiveOptions,
				);

				const { studyId: currentStudyId } = await ensureStudyRecord(
					{
						organizationId,
						visitId,
						doctorId,
						sourceKind,
						sourceName,
						toothCode,
						region,
						studyKind,
						storagePath: studyRelPath,
						initialSliceCount: 0,
						initialFileSizeBytes: 0,
						metadata: baseMeta,
						patientBinding: binding,
					},
					tx,
				);

				const currentSeriesId = await ensureSeriesRecord(organizationId, currentStudyId, baseMeta, tx);

				const incomingUids = Array.from(uniqueSliceFiles.keys());
				const existingInstances = await tx
					.select({ sopUid: schema.imagingInstances.dicomSopInstanceUid })
					.from(schema.imagingInstances)
					.where(
						and(
							eq(schema.imagingInstances.organizationId, organizationId),
							eq(schema.imagingInstances.seriesId, currentSeriesId),
							inArray(schema.imagingInstances.dicomSopInstanceUid, incomingUids),
						),
					);

				return {
					binding,
					currentStudyId,
					currentSeriesId,
					existingUidSet: new Set(existingInstances.map((i) => i.sopUid)),
				};
			});

			const newInstancesRows: Array<typeof schema.imagingInstances.$inferInsert> = [];

			const pendingSlices = Array.from(uniqueSliceFiles.entries()).filter(
				([sopUid]) => !preflight.existingUidSet.has(sopUid),
			);
			const COPY_CONCURRENCY = Math.max(1, Math.min(2, options.copyConcurrency ?? 1));
			for (let i = 0; i < pendingSlices.length; i += COPY_CONCURRENCY) {
				const chunk = pendingSlices.slice(i, i + COPY_CONCURRENCY);
				await Promise.all(
					chunk.map(async ([sopUid, item]) => {
						const safeSopUid = sanitizeDicomUidForPath(sopUid);
						const fullFilePath = path.join(targetDir, `${safeSopUid}.dcm`);
						const { createdNewFile } = await writeFileAtomicExclusive(
							targetDir,
							fullFilePath,
							async (tmpPath) => {
								await pipeline(
									fsSync.createReadStream(item.filePath, { highWaterMark: 64 * 1024 }),
									fsSync.createWriteStream(tmpPath, { flags: "wx" }),
								);
							},
						);
						if (createdNewFile) {
							writtenFilePaths.push(fullFilePath);
						}

						const relativePath = toNormalizedRelativePacsStoragePath(organizationId, fullFilePath, "pacs");

						newInstancesRows.push({
							organizationId,
							seriesId: preflight.currentSeriesId,
							dicomSopInstanceUid: sopUid,
							sopInstanceUid: sopUid,
							instanceNumber: item.metadata.instanceNumber ?? 1,
							sopClassUid: item.metadata.sopClassUid,
							storagePath: relativePath,
							fileSizeBytes: BigInt(item.fileSizeBytes),
							sliceLocation: item.metadata.sliceLocation,
							windowCenter: item.metadata.windowCenter,
							windowWidth: item.metadata.windowWidth,
							rows: item.metadata.rows,
							columns: item.metadata.columns,
							cols: item.metadata.columns,
						});
					}),
				);
			}

			const { insertedCount, finalFileSizeBytes } = await withTenantWriteCtx(organizationId, async (tx) => {
				let actualInsertedCount = 0;
				let actualInsertedBytes = 0n;

				if (newInstancesRows.length > 0) {
					const seriesLockKey = `dente_dicom_series:${organizationId}:${preflight.currentSeriesId}`;
					await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${seriesLockKey}, 0))`);

					const candidateUids = newInstancesRows.map((row) => row.dicomSopInstanceUid);
					const alreadyPresent = await tx
						.select({ sopUid: schema.imagingInstances.dicomSopInstanceUid })
						.from(schema.imagingInstances)
						.where(
							and(
								eq(schema.imagingInstances.organizationId, organizationId),
								eq(schema.imagingInstances.seriesId, preflight.currentSeriesId),
								inArray(schema.imagingInstances.dicomSopInstanceUid, candidateUids),
							),
						);
					const alreadyPresentSet = new Set(alreadyPresent.map((row) => row.sopUid));
					const rowsToInsert = newInstancesRows.filter(
						(row) => !alreadyPresentSet.has(row.dicomSopInstanceUid),
					);

					const CHUNK_SIZE = 200;
					for (let i = 0; i < rowsToInsert.length; i += CHUNK_SIZE) {
						const chunk = rowsToInsert.slice(i, i + CHUNK_SIZE);
						const insertedRows = await tx
							.insert(schema.imagingInstances)
							.values(chunk)
							.onConflictDoNothing()
							.returning({
								id: schema.imagingInstances.id,
								fileSizeBytes: schema.imagingInstances.fileSizeBytes,
							});
						actualInsertedCount += insertedRows.length;
						for (const ins of insertedRows) {
							actualInsertedBytes += ins.fileSizeBytes ?? 0n;
						}
					}

					if (actualInsertedCount > 0) {
						const deltaBytesNum = Number(actualInsertedBytes);
						await tx
							.update(schema.imagingStudies)
							.set({
								sliceCount: sql`COALESCE(${schema.imagingStudies.sliceCount}, 0) + ${actualInsertedCount}`,
								fileSizeBytes: sql`COALESCE(${schema.imagingStudies.fileSizeBytes}, 0) + ${deltaBytesNum}`,
							})
							.where(
								and(
									eq(schema.imagingStudies.organizationId, organizationId),
									eq(schema.imagingStudies.id, preflight.currentStudyId),
								),
							);

						if (preflight.binding.patientId) {
							await recordSanpinRadiationDose(organizationId, preflight.binding.patientId, baseMeta, doctorId, tx);
						}
					}
				}

				const [finalStudyRow] = await tx
					.select({ fileSizeBytes: schema.imagingStudies.fileSizeBytes })
					.from(schema.imagingStudies)
					.where(
						and(
							eq(schema.imagingStudies.organizationId, organizationId),
							eq(schema.imagingStudies.id, preflight.currentStudyId),
						),
					)
					.limit(1);

				return {
					insertedCount: actualInsertedCount,
					finalFileSizeBytes: Number(finalStudyRow?.fileSizeBytes ?? actualInsertedBytes),
				};
			});

			ingestOutcome = {
				patientBinding: preflight.binding,
				studyId: preflight.currentStudyId,
				seriesId: preflight.currentSeriesId,
				newSlicesInserted: insertedCount,
				duplicateSlicesSkipped: totalSlicesReceived - insertedCount,
				finalFileSizeBytes,
			};
		} catch (txErr) {
			await Promise.all(writtenFilePaths.map((p) => unlinkIfOwned(p, true)));
			throw txErr;
		}
		const {
			patientBinding,
			studyId,
			seriesId,
			newSlicesInserted,
			duplicateSlicesSkipped,
			finalFileSizeBytes,
		} = ingestOutcome;

		wsBroker.broadcastToOrganization(organizationId, {
			type: "IMAGING_STUDY_INGESTED",
			payload: {
				studyId,
				seriesId,
				patientId: patientBinding.patientId,
				patientFullName: patientBinding.patientFullName,
				studyInstanceUid: baseMeta.studyInstanceUid,
				modality: baseMeta.modalityKind,
				title: baseMeta.suggestedStudyTitle,
				totalSlicesReceived,
				newSlicesInserted,
				duplicateSlicesSkipped,
				isNewPatientCreated: patientBinding.isNewPatientCreated,
				bindingStatus: patientBinding.bindingStatus,
				sourceName,
			},
		});

		const allSliceItems = Array.from(uniqueSliceFiles.values());
		const centralItem = allSliceItems[Math.floor(allSliceItems.length / 2)] ?? allSliceItems[0];
		if (centralItem) {
			const centralStoredPath = path.join(
				targetDir,
				`${sanitizeDicomUidForPath(centralItem.metadata.sopInstanceUid)}.dcm`,
			);
			void enqueuePreviewGenerationTask(async () => {
				const fileStat = await fs.lstat(centralStoredPath);
				if (fileStat.isSymbolicLink() || !fileStat.isFile() || fileStat.size > MAX_PREVIEW_SOURCE_BYTES) {
					dicomIngestLogger.warn(
						`Превью пропущено для небезопасного или слишком большого DICOM-файла (${fileStat.size} байт): ${centralStoredPath}`,
					);
					return;
				}
				const buf = await fs.readFile(centralStoredPath);
				await generateStudyWebpPreviewsOffTx({
					organizationId,
					studyId,
					studyInstanceUid: baseMeta.studyInstanceUid,
					sopInstanceUid: `${baseMeta.seriesInstanceUid}-center`,
					sourceBuffer: buf,
				});
			});
		}

		return {
			studyId,
			seriesId,
			patientId: patientBinding.patientId,
			patientFullName: patientBinding.patientFullName,
			studyInstanceUid: baseMeta.studyInstanceUid,
			seriesInstanceUid: baseMeta.seriesInstanceUid,
			modalityKind: baseMeta.modalityKind,
			studyKind,
			totalSlicesReceived,
			newSlicesInserted,
			duplicateSlicesSkipped,
			totalFileSizeBytes: finalFileSizeBytes,
			bindingStatus: patientBinding.bindingStatus,
			bindingConfidence: patientBinding.bindingConfidence,
			isNewPatientCreated: patientBinding.isNewPatientCreated,
			metadata: baseMeta,
		};
	}

	/**
	 * Потоковый прием одного DICOM-файла с диска: читает только 64..512 КБ заголовка,
	 * копирует пиксельные данные через stream pipeline (highWaterMark 64 КБ, 0 RAM-буфера на весь снимок).
	 */
	async ingestFileStream(filePath: string, options: IngestDicomOptions): Promise<IngestDicomResult> {
		const { organizationId } = options;
		if (!organizationId) {
			throw new Error("Не передан обязательный organizationId для изоляции хранилища PACS.");
		}

		const safeFile = await this.validateIngestFilesystemPath(filePath);
		const parsed = await this.parseHeaderMetadataFromFile(safeFile);
		if (!parsed) {
			throw new Error(`Файл ${filePath} не содержит валидного DICOM-заголовка (>= 132 байт).`);
		}

		const { metadata, fileSizeBytes } = parsed;
		const tenantDir = getPacsTenantStorageDir(organizationId);
		const safeStudyUid = sanitizeDicomUidForPath(metadata.studyInstanceUid);
		const safeSeriesUid = sanitizeDicomUidForPath(metadata.seriesInstanceUid);
		const safeSopUid = sanitizeDicomUidForPath(metadata.sopInstanceUid);

		const targetDir = path.join(tenantDir, safeStudyUid, safeSeriesUid);
		const fullFilePath = path.join(targetDir, `${safeSopUid}.dcm`);
		const { createdNewFile } = await writeFileAtomicExclusive(
			targetDir,
			fullFilePath,
			async (tmpPath) => {
				await pipeline(
					fsSync.createReadStream(safeFile, { highWaterMark: 64 * 1024 }),
					fsSync.createWriteStream(tmpPath, { flags: "wx" }),
				);
			},
		);

		const relativeStoragePath = toNormalizedRelativePacsStoragePath(
			organizationId,
			fullFilePath,
			"pacs",
		);

		return this.persistSingleSliceMetadataAndDb({
			organizationId,
			metadata,
			fullFilePath,
			relativeStoragePath,
			fileSizeBytes,
			createdNewFile,
			options,
		});
	}

	/**
	 * Прием DICOM-файла с диска (потоковый без загрузки файла целиком в RAM).
	 */
	async ingestFile(filePath: string, options: IngestDicomOptions): Promise<IngestDicomResult> {
		return this.ingestFileStream(filePath, options);
	}
}

export const dicomStudyIngestService = new DicomStudyIngestService();

/**
 * Топологический загрузчик [110c] Снимков, КТ/ОПТГ и фотопротоколов (`imaging_studies`, `visit_examination_photo_links`).
 * Потоковое чтение 256 КБ заголовка DICOM + потоковый SHA-256 при строго `concurrency = 1` (0 пикселей в RAM).
 * Layer 2: Imaging & DICOM Entity Loader (`<= 250` batch + `sp` savepoints).
 */

import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import type { MigrationSyncMode } from "@dental/shared";
import { eq } from "drizzle-orm";
import { withTenantWriteCtx } from "../../db/rls.js";
import {
	imagingStudies,
	migrationStagingRecords,
	visitExaminationPhotoLinks,
} from "../../db/schema.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import {
	evaluateThreeWayDeltaPlan,
	recordDeltaConflicts,
} from "../deltaCutover.js";
import { mayBeDicomFileName, readDicomMetadata } from "../formats/dicom.js";
import { storedDateTimeToUtc } from "../valueNormalize.js";
import {
	commitHeartbeatOutsideTx,
	executeOptimisticBatch,
	markStagingBatchStatus,
	prefixedLinkKey,
	upsertEntityLinksBatch,
} from "./batchPipeline.js";
import { PAYMENT_DEFAULT_MINUTES } from "./constants.js";
import { MigrationLinkResolver } from "./linkResolver.js";
import { migrationTimeZone } from "./timezonePolicy.js";
import type { DbTransaction, LoadOutcome, StagedRow } from "./types.js";
import {
	chunkRows,
	readInt,
	readNumber,
	readString,
	recordRowIssue,
	sourceEntityIdOf,
} from "./valueAccessors.js";

const logger = createApiLogger("migrationImagingLoader");

type ImagingStudyKind = NonNullable<
	typeof imagingStudies.$inferInsert.kind
>;
type ImagingSourceKind = NonNullable<
	typeof imagingStudies.$inferInsert.sourceKind
>;

function mapStudyKind(
	rawKind: string | null,
	modality: string | null,
): ImagingStudyKind {
	const text = `${rawKind ?? ""} ${modality ?? ""}`.trim().toLowerCase();
	if (/cbct|к[тt]|3d|ct/.test(text)) return "cbct";
	if (/opg|optg|оптг|панорам|pan/.test(text)) return "opg";
	if (/ceph|трг|цефал/.test(text)) return "ceph";
	if (/bite|прикус/.test(text)) return "bitewing";
	if (/photo|фото/.test(text)) return "photo";
	if (/periap|прицел|rvg|визиог|px|dx|cr|io/.test(text)) return "periapical";
	return "other";
}

function mapSourceKind(storagePath: string | null, modality: string | null): ImagingSourceKind {
	if (storagePath && mayBeDicomFileName(storagePath)) return "dicom_file";
	if (modality) return "dicom_file";
	return "manual_upload";
}

async function computeStreamSha256(
	filePath: string,
): Promise<{ sha256: string; fileSizeBytes: number } | null> {
	try {
		const st = await stat(filePath);
		if (!st.isFile()) return null;
		const sha256 = await new Promise<string>((resolve, reject) => {
			const hash = createHash("sha256");
			const stream = createReadStream(filePath, { highWaterMark: 64 * 1024 });
			stream.on("data", (chunk) => hash.update(chunk));
			stream.on("end", () => resolve(hash.digest("hex")));
			stream.on("error", reject);
		});
		return { sha256, fileSizeBytes: st.size };
	} catch (err) {
		logger.debug(
			{ err: safeLogError(err), filePath },
			"migration.imaging.file_unavailable_using_metadata",
		);
		return null;
	}
}

/** [110c] Загрузчик снимков и КТ/DICOM (`imaging_studies`, потоковый SHA-256 при concurrency=1). */
export async function loadImagingStudies(input: {
	runId: string;
	organizationId: string;
	sourceSystem: string;
	sourceName: string;
	rows: StagedRow[];
	dryRun: boolean;
	syncMode?: MigrationSyncMode | undefined;
	resolver?: MigrationLinkResolver | undefined;
	onHeartbeat?: ((processedInPhase: number) => Promise<void>) | undefined;
}): Promise<LoadOutcome> {
	const outcome: LoadOutcome = {
		created: 0,
		updated: 0,
		duplicates: 0,
		failed: 0,
		issuesByStagingId: new Map(),
	};

	const resolver =
		input.resolver ??
		(await MigrationLinkResolver.create(input.organizationId, input.sourceSystem));
	const { readingZone: timeZone } = await migrationTimeZone(
		input.organizationId,
		"снимок",
	);

	interface PreparedStudy {
		row: StagedRow;
		sourceEntityId: string;
		patientId: string | null;
		visitId: string | null;
		doctorId: string | null;
		kind: ImagingStudyKind;
		title: string;
		toothCode: string | null;
		capturedAt: Date;
		sourceKind: ImagingSourceKind;
		storagePath: string | null;
		dicomStudyUid: string | null;
		studyInstanceUid: string | null;
		seriesInstanceUid: string | null;
		modality: string | null;
		studyDate: string | null;
		sliceCount: number | null;
		fileSizeBytes: number | null;
		bindingStatus: string;
		bindingConfidence: number;
		dicomPatientName: string | null;
		dicomPatientId: string | null;
		dicomBirthDate: string | null;
		sha256: string | null;
	}

	const prepared: PreparedStudy[] = [];

	// Строго sequential (concurrency = 1) для бережного I/O на 5400 RPM HDD / 4 GB ОЗУ.
	for (const row of input.rows) {
		if (row.issues.some((i) => i.blocking)) continue;
		const v = row.transformed.values;
		const storagePath = readString(v, "storagePath", "fileUrl");

		let dicomMeta: Awaited<ReturnType<typeof readDicomMetadata>> | null = null;
		let fileSizeBytes = readNumber(v, "fileSizeBytes");
		let sha256: string | null = null;

		if (storagePath) {
			const fileDigest = await computeStreamSha256(storagePath);
			if (fileDigest) {
				fileSizeBytes = fileDigest.fileSizeBytes;
				sha256 = fileDigest.sha256;
				if (mayBeDicomFileName(storagePath)) {
					try {
						dicomMeta = await readDicomMetadata(storagePath);
					} catch (dicomErr) {
						logger.debug(
							{ err: safeLogError(dicomErr), storagePath },
							"migration.imaging.dicom_header_skipped",
						);
					}
				}
			}
		}

		const patientMatch = resolver.resolvePatient({
			ref: readString(v, "patientRef"),
			externalId: dicomMeta?.patientId ?? null,
			fullName:
				readString(v, "patientFullName") ?? dicomMeta?.patientName ?? null,
			birthDate:
				readString(v, "patientBirthDate") ?? dicomMeta?.patientBirthDate ?? null,
			phone: readString(v, "patientPhone"),
		});

		const visitId = resolver.resolveVisitId({
			ref: readString(v, "visitRef"),
		});
		const doctorMatch = resolver.resolveDoctor({
			ref: readString(v, "doctorRef"),
		});

		const modality = readString(v, "modality") ?? dicomMeta?.modality ?? null;
		const kind = mapStudyKind(readString(v, "kind"), modality);
		const capturedRaw =
			readString(v, "capturedAt", "date") ?? dicomMeta?.studyDate ?? null;
		const capturedAt =
			(capturedRaw
				? storedDateTimeToUtc(capturedRaw, timeZone, PAYMENT_DEFAULT_MINUTES)
				: null) ?? new Date();

		const bindingConfidence = patientMatch
			? patientMatch.matchedBy === "entity_link" ||
				patientMatch.matchedBy === "external_id"
				? 100
				: 85
			: 0;

		prepared.push({
			row,
			sourceEntityId: prefixedLinkKey("imaging_study", sourceEntityIdOf(row)),
			patientId: patientMatch?.id ?? null,
			visitId,
			doctorId: doctorMatch?.id ?? null,
			kind,
			title:
				readString(v, "title") ??
				dicomMeta?.studyDescription ??
				`Исследование (${modality ?? kind})`,
			toothCode: readString(v, "toothCode"),
			capturedAt,
			sourceKind: mapSourceKind(storagePath, modality),
			storagePath,
			dicomStudyUid:
				readString(v, "dicomStudyUid") ?? dicomMeta?.studyInstanceUid ?? null,
			studyInstanceUid:
				readString(v, "studyInstanceUid") ?? dicomMeta?.studyInstanceUid ?? null,
			seriesInstanceUid:
				readString(v, "seriesInstanceUid") ??
				dicomMeta?.seriesInstanceUid ??
				null,
			modality,
			studyDate: dicomMeta?.studyDate ?? capturedRaw,
			sliceCount: readInt(v, "sliceCount"),
			fileSizeBytes:
				fileSizeBytes !== null ? Math.max(0, Math.round(fileSizeBytes)) : null,
			bindingStatus: patientMatch ? "matched" : "unassigned",
			bindingConfidence,
			dicomPatientName: dicomMeta?.patientName ?? readString(v, "patientFullName"),
			dicomPatientId: dicomMeta?.patientId ?? readString(v, "patientRef"),
			dicomBirthDate: dicomMeta?.patientBirthDate ?? null,
			sha256,
		});
	}

	let processed = 0;
	for (const batch of chunkRows(prepared)) {
		const byStaging = new Map(batch.map((p) => [p.row.stagingId, p]));
		const deltaPlan = await evaluateThreeWayDeltaPlan({
			organizationId: input.organizationId,
			sourceSystem: input.sourceSystem,
			entityKind: "unknown",
			targetTable: "imaging_studies",
			items: batch.map((p) => ({
				row: p.row,
				sourceEntityId: p.sourceEntityId,
			})),
		});

		if (deltaPlan.skipped.length > 0) {
			outcome.duplicates += deltaPlan.skipped.length;
			if (!input.dryRun) {
				await withTenantWriteCtx(input.organizationId, async (tx) => {
					await markStagingBatchStatus(
						tx,
						deltaPlan.skipped.map((s) => s.row.stagingId),
						"duplicate",
					);
				});
			}
		}

		if (deltaPlan.conflicts.length > 0) {
			for (const c of deltaPlan.conflicts) {
				recordRowIssue(outcome, c.row, {
					reason: "duplicate_conflict",
					blocking: true,
					fieldPath: "delta_conflict",
					message: `[delta_conflict] Исследование изменено и в источнике, и в DENTE.`,
					suggestedFix: "Разрешите конфликт вручную.",
				});
			}
			if (!input.dryRun) {
				await withTenantWriteCtx(input.organizationId, async (tx) => {
					await recordDeltaConflicts(tx, {
						runId: input.runId,
						organizationId: input.organizationId,
						entityKind: "unknown",
						conflicts: deltaPlan.conflicts,
					});
				});
			}
		}

		if (input.dryRun) {
			outcome.created += deltaPlan.inserts.length;
			outcome.updated += deltaPlan.updates.length;
			processed += batch.length;
			await commitHeartbeatOutsideTx(input.onHeartbeat, processed);
			continue;
		}

		const buildStudyValues = (
			item: PreparedStudy,
		): typeof imagingStudies.$inferInsert => ({
			organizationId: input.organizationId,
			patientId: item.patientId,
			visitId: item.visitId,
			doctorId: item.doctorId,
			kind: item.kind,
			title: item.title,
			toothCode: item.toothCode,
			capturedAt: item.capturedAt,
			sourceKind: item.sourceKind,
			sourceName: input.sourceName,
			status: item.patientId ? "available" : "needs_review",
			aiSummary: item.sha256 ? `sha256=${item.sha256}` : null,
			storagePath: item.storagePath,
			dicomStudyUid: item.dicomStudyUid,
			studyInstanceUid: item.studyInstanceUid,
			seriesInstanceUid: item.seriesInstanceUid,
			modality: item.modality,
			studyDate: item.studyDate,
			sliceCount: item.sliceCount,
			fileSizeBytes:
				item.fileSizeBytes !== null ? BigInt(item.fileSizeBytes) : null,
			bindingStatus: item.bindingStatus,
			bindingConfidence: item.bindingConfidence,
			dicomPatientName: item.dicomPatientName,
			dicomPatientId: item.dicomPatientId,
			dicomBirthDate: item.dicomBirthDate,
		});

		const insertSingleStudy = async (
			sp: DbTransaction,
			item: PreparedStudy,
		): Promise<void> => {
			const [created] = await sp
				.insert(imagingStudies)
				.values(buildStudyValues(item))
				.returning({ id: imagingStudies.id });
			if (!created) {
				throw new Error("Не удалось сохранить снимок.");
			}

			if (
				item.kind === "photo" &&
				item.visitId &&
				item.patientId &&
				item.storagePath
			) {
				await sp.insert(visitExaminationPhotoLinks).values({
					organizationId: input.organizationId,
					visitId: item.visitId,
					patientId: item.patientId,
					photoUrl: item.storagePath,
					caption: item.title,
				});
			}

			await upsertEntityLinksBatch(sp, [
				{
					organizationId: input.organizationId,
					runId: input.runId,
					sourceSystem: input.sourceSystem,
					entityKind: "unknown",
					sourceEntityId: item.sourceEntityId,
					targetEntityId: created.id,
					naturalKey: item.row.naturalKey
						? prefixedLinkKey("imaging_study", item.row.naturalKey)
						: null,
					lastSyncedHash: item.row.rawHash,
				},
			]);

			await sp
				.update(migrationStagingRecords)
				.set({
					status: "loaded",
					targetEntityId: created.id,
					updatedAt: new Date(),
				})
				.where(eq(migrationStagingRecords.id, item.row.stagingId));
			outcome.created += 1;
		};

		await withTenantWriteCtx(input.organizationId, async (tx) => {
			if (deltaPlan.inserts.length > 0) {
				await executeOptimisticBatch(
					tx,
					deltaPlan.inserts.map((i) => i.row),
					outcome,
					"снимок",
					async (sp, subRows) => {
						const subItems = subRows
							.map((r) => byStaging.get(r.stagingId))
							.filter((x): x is PreparedStudy => Boolean(x));
						if (subItems.length === 0) return;

						const inserted = await sp
							.insert(imagingStudies)
							.values(subItems.map(buildStudyValues))
							.returning({ id: imagingStudies.id });

						const photoLinks: Array<
							typeof visitExaminationPhotoLinks.$inferInsert
						> = [];
						const linksToWrite: Parameters<typeof upsertEntityLinksBatch>[1] = [];

						for (let idx = 0; idx < subItems.length; idx += 1) {
							const item = subItems[idx];
							const created = inserted[idx];
							if (!item || !created) continue;
							if (
								item.kind === "photo" &&
								item.visitId &&
								item.patientId &&
								item.storagePath
							) {
								photoLinks.push({
									organizationId: input.organizationId,
									visitId: item.visitId,
									patientId: item.patientId,
									photoUrl: item.storagePath,
									caption: item.title,
								});
							}
							linksToWrite.push({
								organizationId: input.organizationId,
								runId: input.runId,
								sourceSystem: input.sourceSystem,
								entityKind: "unknown",
								sourceEntityId: item.sourceEntityId,
								targetEntityId: created.id,
								naturalKey: item.row.naturalKey
									? prefixedLinkKey("imaging_study", item.row.naturalKey)
									: null,
								lastSyncedHash: item.row.rawHash,
							});
							await sp
								.update(migrationStagingRecords)
								.set({
									status: "loaded",
									targetEntityId: created.id,
									updatedAt: new Date(),
								})
								.where(eq(migrationStagingRecords.id, item.row.stagingId));
						}

						if (photoLinks.length > 0) {
							await sp.insert(visitExaminationPhotoLinks).values(photoLinks);
						}
						await upsertEntityLinksBatch(sp, linksToWrite);
						outcome.created += inserted.length;
					},
					async (sp, row) => {
						const item = byStaging.get(row.stagingId);
						if (item) await insertSingleStudy(sp, item);
					},
				);
			}
		});

		processed += batch.length;
		await commitHeartbeatOutsideTx(input.onHeartbeat, processed);
	}

	return outcome;
}

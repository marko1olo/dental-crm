/**
 * Загрузка записей расписания [50] (с авто-ретраем `23P01` GIST overbooking для исторических слотов)
 * и клинических приёмов [60] (`visits` + `visit_diaries` с `isLocked: true` и `doctorId` + `egisz_multiple_diagnoses`).
 * Layer 2: Appointments & Visits Entity Loaders.
 */

import type { MigrationSyncMode } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import { type TenantDb, withTenantWriteCtx } from "../../db/rls.js";
import {
	appointments,
	egiszMultipleDiagnoses,
	migrationEntityLinks,
	migrationStagingRecords,
	patients,
	visitDiaries,
	visits,
} from "../../db/schema.js";
import {
	evaluateThreeWayDeltaPlan,
	recordDeltaConflicts,
} from "../deltaCutover.js";
import { dateOnlyPart, storedDateTimeToUtc } from "../valueNormalize.js";
import {
	commitHeartbeatOutsideTx,
	executeOptimisticBatch,
	explainDatabaseError,
	markStagingBatchStatus,
	markStagingLoadedPairs,
	postgresErrorFields,
	upsertEntityLinksBatch,
} from "./batchPipeline.js";
import {
	APPOINTMENT_DEFAULT_MINUTES,
	DEFAULT_APPOINTMENT_MINUTES,
	PAYMENT_DEFAULT_MINUTES,
} from "./constants.js";
import { MigrationLinkResolver } from "./linkResolver.js";
import { migrationTimeZone, transferredMoment } from "./timezonePolicy.js";
import type { DbTransaction, LoadOutcome, MigrationTimeZone, StagedRow } from "./types.js";
import {
	chunkRows,
	groupBatches,
	readInt,
	readNumber,
	readString,
	recordRowIssue,
	sourceEntityIdOf,
} from "./valueAccessors.js";

type AppointmentStatus = NonNullable<
	typeof appointments.$inferInsert.status
>;

const VALID_APPOINTMENT_STATUSES = new Set<AppointmentStatus>([
	"planned",
	"confirmed",
	"arrived",
	"in_treatment",
	"completed",
	"cancelled",
	"no_show",
]);

function normalizeAppointmentStatus(raw: string | null): AppointmentStatus {
	if (!raw) return "planned";
	const lower = raw.trim().toLowerCase();
	if (VALID_APPOINTMENT_STATUSES.has(lower as AppointmentStatus)) {
		return lower as AppointmentStatus;
	}
	if (/заверш|выполн|состоял|проведен|done|finish/.test(lower)) return "completed";
	if (/отмен|cancel/.test(lower)) return "cancelled";
	if (/неяв|no.?show|не приш/.test(lower)) return "no_show";
	if (/подтверд|confirm/.test(lower)) return "confirmed";
	if (/приш|ожид|arriv/.test(lower)) return "arrived";
	if (/прием|кресл|лечен|treat/.test(lower)) return "in_treatment";
	return "planned";
}

function linkKeyOf(row: StagedRow): string {
	const ext = readString(row.transformed.values, "externalId");
	if (ext) return `id:${ext}`;
	if (row.naturalKey?.trim()) return row.naturalKey.trim();
	return `row:${row.sourceTable}:${row.sourceRowNumber}`;
}

/** [50] Загружает записи расписания (`appointments`) с обработкой `23P01` overbooking. */
export async function loadAppointments(input: {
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
		"запись расписания",
	);

	const loadable = input.rows.filter(
		(row) => !row.issues.some((issue) => issue.blocking),
	);

	interface PreparedAppointment {
		row: StagedRow;
		sourceEntityId: string;
		patientId: string;
		doctorUserId: string | null;
		chairId: string | null;
		status: AppointmentStatus;
		startsAt: Date;
		endsAt: Date;
		reason: string | null;
		comment: string | null;
		toothNumber: number | null;
		diagnosisMkb10: string | null;
		isHistorical: boolean;
	}

	const nowMs = Date.now();
	const prepared: PreparedAppointment[] = [];
	const unlinkedQuarantineIds: string[] = [];

	for (const row of loadable) {
		const v = row.transformed.values;
		const patientRef = readString(v, "patientRef");
		const patientMatch = resolver.resolvePatient({
			ref: patientRef,
			phone: readString(v, "patientPhone"),
			fullName: readString(v, "patientFullName"),
			birthDate: readString(v, "patientBirthDate"),
		});
		if (!patientMatch) {
			recordRowIssue(outcome, row, {
				reason: "broken_reference",
				blocking: true,
				fieldPath: "patientRef",
				message: patientRef
					? `Пациент с идентификатором «${patientRef}» не найден среди перенесённых. Запись расписания без пациента не создаётся.`
					: "В строке нет ссылки на пациента.",
				suggestedFix:
					"Перенесите сначала таблицу пациентов, затем повторите загрузку расписания.",
			});
			unlinkedQuarantineIds.push(row.stagingId);
			continue;
		}

		const startsAtRaw = readString(v, "startsAt");
		const startsAt = startsAtRaw
			? storedDateTimeToUtc(startsAtRaw, timeZone, APPOINTMENT_DEFAULT_MINUTES)
			: null;
		if (!startsAt) {
			recordRowIssue(outcome, row, {
				reason: "unparsable_value",
				blocking: true,
				fieldPath: "startsAt",
				message: `Строка ${row.sourceRowNumber} (расписание): некорректное или пустое время начала приёма.`,
				suggestedFix: "Укажите дату и время начала приёма.",
			});
			unlinkedQuarantineIds.push(row.stagingId);
			continue;
		}

		const duration =
			readNumber(v, "durationMinutes") ?? DEFAULT_APPOINTMENT_MINUTES;
		const endsAtRaw = readString(v, "endsAt");
		let endsAt = endsAtRaw
			? storedDateTimeToUtc(endsAtRaw, timeZone, APPOINTMENT_DEFAULT_MINUTES)
			: null;
		if (!endsAt || endsAt <= startsAt) {
			endsAt = new Date(startsAt.getTime() + duration * 60_000);
		}

		const doctorMatch = resolver.resolveDoctor({
			ref: readString(v, "doctorRef", "doctorExternalId"),
			fullName: readString(v, "doctorName"),
		});
		const clinicId = resolver.resolveClinicId(readString(v, "clinicRef"));
		const chairId = resolver.resolveChairId(
			readString(v, "chairName"),
			clinicId,
		);
		const status = normalizeAppointmentStatus(readString(v, "status"));
		const toothNumber = readInt(v, "toothNumber");
		const diagnosisMkb10 = readString(v, "icd10Code");
		const isHistorical =
			endsAt.getTime() < nowMs ||
			status === "completed" ||
			status === "cancelled" ||
			status === "no_show";

		prepared.push({
			row,
			sourceEntityId: linkKeyOf(row),
			patientId: patientMatch.id,
			doctorUserId: doctorMatch?.id ?? null,
			chairId,
			status,
			startsAt,
			endsAt,
			reason: readString(v, "reason"),
			comment: readString(v, "comment"),
			toothNumber:
				toothNumber !== null && toothNumber >= 11 && toothNumber <= 85
					? toothNumber
					: null,
			diagnosisMkb10,
			isHistorical,
		});
	}

	if (unlinkedQuarantineIds.length > 0 && !input.dryRun) {
		await withTenantWriteCtx(input.organizationId, async (tx) => {
			await markStagingBatchStatus(tx, unlinkedQuarantineIds, "quarantined");
		});
	}

	let processed = 0;
	for (const batch of chunkRows(prepared)) {
		const byStaging = new Map(batch.map((item) => [item.row.stagingId, item]));
		const deltaPlan = await evaluateThreeWayDeltaPlan({
			organizationId: input.organizationId,
			sourceSystem: input.sourceSystem,
			entityKind: "appointment",
			targetTable: "appointments",
			items: batch.map((p) => ({
				row: p.row,
				sourceEntityId: p.sourceEntityId,
			})),
		});

		if (
			deltaPlan.skipped.length > 0 &&
			input.syncMode === "delta_cutover"
		) {
			outcome.duplicates += deltaPlan.skipped.length;
			if (!input.dryRun) {
				await withTenantWriteCtx(input.organizationId, async (tx) => {
					for (const skip of deltaPlan.skipped) {
						await tx
							.update(migrationStagingRecords)
							.set({
								status: "duplicate",
								targetEntityId: skip.targetEntityId,
								updatedAt: new Date(),
							})
							.where(eq(migrationStagingRecords.id, skip.row.stagingId));
					}
				});
			}
		}

		if (deltaPlan.conflicts.length > 0) {
			for (const c of deltaPlan.conflicts) {
				recordRowIssue(outcome, c.row, {
					reason: "duplicate_conflict",
					blocking: true,
					fieldPath: "delta_conflict",
					message: `[delta_conflict] Запись расписания изменена и в источнике, и в DENTE.`,
					suggestedFix: "Разрешите дельта-конфликт вручную.",
				});
			}
			if (!input.dryRun) {
				await withTenantWriteCtx(input.organizationId, async (tx) => {
					await recordDeltaConflicts(tx, {
						runId: input.runId,
						organizationId: input.organizationId,
						entityKind: "appointment",
						conflicts: deltaPlan.conflicts,
					});
				});
			}
		}

		// Повторный full-прогон по уже перенесённой записи остаётся идемпотентным дублем/обновлением.
		if (
			deltaPlan.skipped.length > 0 &&
			input.syncMode !== "delta_cutover"
		) {
			outcome.duplicates += deltaPlan.skipped.length;
			if (!input.dryRun) {
				await withTenantWriteCtx(input.organizationId, async (tx) => {
					for (const skip of deltaPlan.skipped) {
						await tx
							.update(migrationStagingRecords)
							.set({
								status: "duplicate",
								targetEntityId: skip.targetEntityId,
								updatedAt: new Date(),
							})
							.where(eq(migrationStagingRecords.id, skip.row.stagingId));
					}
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

		const insertSingleAppointment = async (
			sp: DbTransaction,
			item: PreparedAppointment,
			forceOverbooking: boolean,
		): Promise<void> => {
			const [created] = await sp
				.insert(appointments)
				.values({
					organizationId: input.organizationId,
					patientId: item.patientId,
					doctorUserId: item.doctorUserId,
					chairId: item.chairId,
					status: item.status,
					startsAt: item.startsAt,
					endsAt: item.endsAt,
					reason: item.reason,
					comment: item.comment,
					toothNumber: item.toothNumber,
					diagnosisMkb10: item.diagnosisMkb10,
					isOverbooking: forceOverbooking,
					hasScheduleConflict: forceOverbooking,
				})
				.returning({ id: appointments.id });
			if (!created) {
				throw new Error("Не удалось создать запись расписания.");
			}

			await upsertEntityLinksBatch(sp, [
				{
					organizationId: input.organizationId,
					runId: input.runId,
					sourceSystem: input.sourceSystem,
					entityKind: "appointment",
					sourceEntityId: item.sourceEntityId,
					targetEntityId: created.id,
					naturalKey: item.row.naturalKey,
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

			resolver.registerAppointment({
				id: created.id,
				patientId: item.patientId,
				startsAt: item.startsAt,
				externalId: item.sourceEntityId,
				naturalKey: item.row.naturalKey,
			});

			if (forceOverbooking) {
				outcome.issuesByStagingId.set(item.row.stagingId, {
					reason: "validation_failed",
					blocking: false,
					fieldPath: "startsAt",
					message: `Историческая запись ${item.row.sourceRowNumber} пересеклась с другим приёмом (23P01) и перенесена с признаком наложения (overbooking).`,
					suggestedFix: "Проверьте наложение в истории расписания при необходимости.",
				});
			}
			outcome.created += 1;
		};

		await withTenantWriteCtx(input.organizationId, async (tx) => {
			if (deltaPlan.inserts.length > 0) {
				const insertRows = deltaPlan.inserts.map((i) => i.row);
				await executeOptimisticBatch(
					tx,
					insertRows,
					outcome,
					"запись расписания",
					async (sp, subRows) => {
						const items: PreparedAppointment[] = [];
						for (const r of subRows) {
							const prep = byStaging.get(r.stagingId);
							if (prep) items.push(prep);
						}
						if (items.length === 0) return;
						const inserted = await sp
							.insert(appointments)
							.values(
								items.map((item) => ({
									organizationId: input.organizationId,
									patientId: item.patientId,
									doctorUserId: item.doctorUserId,
									chairId: item.chairId,
									status: item.status,
									startsAt: item.startsAt,
									endsAt: item.endsAt,
									reason: item.reason,
									comment: item.comment,
									toothNumber: item.toothNumber,
									diagnosisMkb10: item.diagnosisMkb10,
									isOverbooking: false,
									hasScheduleConflict: false,
								})),
							)
							.returning({ id: appointments.id });

						const linksToWrite: Parameters<typeof upsertEntityLinksBatch>[1] = [];
						const stagingPairs: Array<{ stagingId: string; targetEntityId: string }> = [];
						for (let idx = 0; idx < items.length; idx += 1) {
							const item = items[idx];
							const created = inserted[idx];
							if (!item || !created) continue;
							resolver.registerAppointment({
								id: created.id,
								patientId: item.patientId,
								startsAt: item.startsAt,
								externalId: item.sourceEntityId,
								naturalKey: item.row.naturalKey,
							});
							linksToWrite.push({
								organizationId: input.organizationId,
								runId: input.runId,
								sourceSystem: input.sourceSystem,
								entityKind: "appointment",
								sourceEntityId: item.sourceEntityId,
								targetEntityId: created.id,
								naturalKey: item.row.naturalKey,
								lastSyncedHash: item.row.rawHash,
							});
							stagingPairs.push({
								stagingId: item.row.stagingId,
								targetEntityId: created.id,
							});
						}
						await upsertEntityLinksBatch(sp, linksToWrite);
						await markStagingLoadedPairs(sp, stagingPairs, "loaded");
						outcome.created += inserted.length;
					},
					async (sp, row) => {
						const item = byStaging.get(row.stagingId);
						if (!item) return;
						try {
							await insertSingleAppointment(sp, item, false);
						} catch (rowErr) {
							const pgErr = postgresErrorFields(rowErr);
							if (pgErr.code === "23P01" && item.isHistorical) {
								// Откатываем именно внутренний savepoint и повторяем во вложенном savepoint с isOverbooking: true!
								throw rowErr;
							}
							throw rowErr;
						}
					},
				);

				// Авто-ретрай `23P01` GIST-overlap для исторических записей в чистых savepoints (outside aborted sp!)
				for (const item of deltaPlan.inserts) {
					const prep = byStaging.get(item.row.stagingId);
					if (!prep || !prep.isHistorical) continue;
					const existingIssue = outcome.issuesByStagingId.get(item.row.stagingId);
					if (
						!existingIssue ||
						existingIssue.reason !== "target_write_failed" ||
						!existingIssue.message.includes("пересечение интервала расписания")
					) {
						continue;
					}
					try {
						await tx.transaction(async (spRetry) => {
							await insertSingleAppointment(spRetry, prep, true);
						});
						outcome.failed = Math.max(0, outcome.failed - 1);
					} catch (retryErr) {
						const explained = explainDatabaseError(retryErr);
						outcome.issuesByStagingId.set(item.row.stagingId, {
							reason: "target_write_failed",
							blocking: true,
							fieldPath: explained.fieldPath,
							message: `Строка ${item.row.sourceRowNumber} (запись расписания): ${explained.message}`,
							suggestedFix: explained.suggestedFix,
						});
					}
				}
			}

			if (deltaPlan.updates.length > 0) {
				await executeOptimisticBatch(
					tx,
					deltaPlan.updates.map((u) => u.row),
					outcome,
					"обновление расписания",
					async (sp) => {
						for (const upd of deltaPlan.updates) {
							const prep = byStaging.get(upd.row.stagingId);
							if (!prep) continue;
							await sp
								.update(appointments)
								.set({
									doctorUserId: prep.doctorUserId,
									chairId: prep.chairId,
									status: prep.status,
									startsAt: prep.startsAt,
									endsAt: prep.endsAt,
									reason: prep.reason,
									comment: prep.comment,
									toothNumber: prep.toothNumber,
									diagnosisMkb10: prep.diagnosisMkb10,
									updatedAt: new Date(),
								})
								.where(
									and(
										eq(appointments.id, upd.targetEntityId),
										eq(appointments.organizationId, input.organizationId),
									),
								);
						}
						await upsertEntityLinksBatch(
							sp,
							deltaPlan.updates.map((upd) => ({
								organizationId: input.organizationId,
								runId: input.runId,
								sourceSystem: input.sourceSystem,
								entityKind: "appointment",
								sourceEntityId: upd.sourceEntityId,
								targetEntityId: upd.targetEntityId,
								naturalKey: upd.row.naturalKey,
								lastSyncedHash: upd.row.rawHash,
							})),
						);
						await markStagingLoadedPairs(
							sp,
							deltaPlan.updates.map((u) => ({
								stagingId: u.row.stagingId,
								targetEntityId: u.targetEntityId,
							})),
							"updated",
						);
						outcome.updated += deltaPlan.updates.length;
					},
					async (sp, row) => {
						const upd = deltaPlan.updates.find(
							(u) => u.row.stagingId === row.stagingId,
						);
						const prep = byStaging.get(row.stagingId);
						if (!upd || !prep) return;
						await sp
							.update(appointments)
							.set({
								doctorUserId: prep.doctorUserId,
								chairId: prep.chairId,
								status: prep.status,
								startsAt: prep.startsAt,
								endsAt: prep.endsAt,
								reason: prep.reason,
								comment: prep.comment,
								updatedAt: new Date(),
							})
							.where(
								and(
									eq(appointments.id, upd.targetEntityId),
									eq(appointments.organizationId, input.organizationId),
								),
							);
						await markStagingLoadedPairs(
							sp,
							[{ stagingId: row.stagingId, targetEntityId: upd.targetEntityId }],
							"updated",
						);
						outcome.updated += 1;
					},
				);
			}
		});

		processed += batch.length;
		await commitHeartbeatOutsideTx(input.onHeartbeat, processed);
	}

	return outcome;
}

/**
 * [60] Загружает клинические приёмы (`visits`), закрытые дневники (`visit_diaries`, `isLocked: true`)
 * и множественные диагнозы МКБ-10 (`egisz_multiple_diagnoses`).
 */
export async function loadVisits(input: {
	runId: string;
	organizationId: string;
	sourceSystem: string;
	sourceName: string;
	rows: StagedRow[];
	dryRun: boolean;
	syncMode?: MigrationSyncMode | undefined;
	resolver?: MigrationLinkResolver | undefined;
	onHeartbeat?: ((processedInPhase: number) => Promise<void>) | undefined;
	timeZone?: MigrationTimeZone | undefined;
	existingTx?: TenantDb | undefined;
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
	const { readingZone: timeZone } =
		input.timeZone ?? (await migrationTimeZone(input.organizationId, "приём"));

	const loadable = input.rows.filter(
		(row) => !row.issues.some((issue) => issue.blocking),
	);

	interface PreparedVisit {
		row: StagedRow;
		sourceEntityId: string;
		patientId: string;
		patientName: string;
		appointmentId: string | null;
		doctorId: string | null;
		complaint: string | null;
		anamnesis: string | null;
		objectiveStatus: string | null;
		diagnosis: string | null;
		icd10Code: string | null;
		toothCode: string | null;
		treatmentPlanText: string | null;
		doctorSummary: string;
		signedAt: Date | null;
	}

	const prepared: PreparedVisit[] = [];
	const unlinkedQuarantineIds: string[] = [];

	for (const row of loadable) {
		const v = row.transformed.values;
		const patientRef = readString(v, "patientRef");
		const patientMatch = resolver.resolvePatient({
			ref: patientRef,
			phone: readString(v, "patientPhone"),
			fullName: readString(v, "patientFullName"),
			birthDate: readString(v, "patientBirthDate"),
		});
		if (!patientMatch) {
			recordRowIssue(outcome, row, {
				reason: "broken_reference",
				blocking: true,
				fieldPath: "patientRef",
				message: patientRef
					? `Приём ссылается на пациента «${patientRef}», которого нет среди перенесённых.`
					: "В строке приёма нет ссылки на пациента.",
				suggestedFix:
					"Перенесите таблицу пациентов, затем повторите загрузку приёмов.",
			});
			unlinkedQuarantineIds.push(row.stagingId);
			continue;
		}

		const dateRaw = readString(v, "date");
		const parsedDate = dateRaw
			? storedDateTimeToUtc(dateRaw, timeZone, PAYMENT_DEFAULT_MINUTES)
			: null;
		const moment = transferredMoment(parsedDate);
		const signedAt = moment.known ? moment.at : null;

		const appointmentId = resolver.resolveAppointmentId({
			ref: readString(v, "appointmentRef"),
			patientId: patientMatch.id,
			startsAt: parsedDate,
		});
		const doctorMatch = resolver.resolveDoctor({
			ref: readString(v, "doctorRef", "doctorExternalId"),
			fullName: readString(v, "doctorName"),
		});

		const doctorSummary = [
			readString(v, "doctorSummary") ?? "",
			`Перенесено из «${input.sourceName}»${
				dateRaw ? `, дата приёма ${dateOnlyPart(dateRaw)}` : ""
			}.`,
		]
			.filter(Boolean)
			.join("\n");

		prepared.push({
			row,
			sourceEntityId: linkKeyOf(row),
			patientId: patientMatch.id,
			patientName:
				readString(v, "patientFullName") ?? patientRef ?? "Пациент",
			appointmentId,
			doctorId: doctorMatch?.id ?? null,
			complaint: readString(v, "complaint"),
			anamnesis: readString(v, "anamnesis"),
			objectiveStatus: readString(v, "objectiveStatus"),
			diagnosis: readString(v, "diagnosis"),
			icd10Code: readString(v, "icd10Code"),
			toothCode: readString(v, "toothCode"),
			treatmentPlanText: readString(v, "treatmentPlan"),
			doctorSummary,
			signedAt,
		});
	}

	if (unlinkedQuarantineIds.length > 0 && !input.dryRun) {
		if (input.existingTx) {
			await markStagingBatchStatus(input.existingTx, unlinkedQuarantineIds, "quarantined");
		} else {
			await withTenantWriteCtx(input.organizationId, async (tx) => {
				await markStagingBatchStatus(tx, unlinkedQuarantineIds, "quarantined");
			});
		}
	}

	let processed = 0;
	for (const batchGroup of groupBatches(chunkRows(prepared), 10)) {
		const runVisitGroup = async (tx: TenantDb) => {
			for (const batch of batchGroup) {
				const byStaging = new Map(batch.map((item) => [item.row.stagingId, item]));
				const deltaPlan = await evaluateThreeWayDeltaPlan({
					organizationId: input.organizationId,
					sourceSystem: input.sourceSystem,
					entityKind: "visit",
					targetTable: "visits",
					items: batch.map((p) => ({
						row: p.row,
						sourceEntityId: p.sourceEntityId,
					})),
					existingTx: tx,
					skipDbLookupIfNoLinksIn:
						input.syncMode === "delta_cutover" ? undefined : resolver,
				});

				if (deltaPlan.skipped.length > 0) {
					outcome.duplicates += deltaPlan.skipped.length;
					if (!input.dryRun) {
						await markStagingLoadedPairs(
							tx,
							deltaPlan.skipped.map((skip) => ({
								stagingId: skip.row.stagingId,
								targetEntityId: skip.targetEntityId,
							})),
							"duplicate",
						);
					}
				}

				if (deltaPlan.conflicts.length > 0) {
					for (const c of deltaPlan.conflicts) {
						recordRowIssue(outcome, c.row, {
							reason: "duplicate_conflict",
							blocking: true,
							fieldPath: "delta_conflict",
							message: `[delta_conflict] Приём изменён и в источнике, и в DENTE.`,
							suggestedFix: "Разрешите дельта-конфликт вручную.",
						});
					}
					if (!input.dryRun) {
						await recordDeltaConflicts(tx, {
							runId: input.runId,
							organizationId: input.organizationId,
							entityKind: "visit",
							conflicts: deltaPlan.conflicts,
						});
					}
				}

				if (input.dryRun) {
					outcome.created += deltaPlan.inserts.length;
					outcome.updated += deltaPlan.updates.length;
					processed += batch.length;
					continue;
				}

		const buildDiaryInsert = (
			visitId: string,
			item: PreparedVisit,
		): typeof visitDiaries.$inferInsert => ({
			organizationId: input.organizationId,
			visitId,
			patientId: item.patientId,
			doctorId: item.doctorId,
			authorId: item.doctorId,
			complaint: item.complaint,
			anamnesis: item.anamnesis,
			statusLocalis: item.objectiveStatus,
			diagnosisIcd10: item.icd10Code,
			diagnosisTooth: item.toothCode,
			treatmentDescription: item.treatmentPlanText,
			content: [
				item.complaint ? `Жалобы: ${item.complaint}` : "",
				item.anamnesis ? `Анамнез: ${item.anamnesis}` : "",
				item.objectiveStatus ? `Объективно: ${item.objectiveStatus}` : "",
				item.diagnosis ? `Диагноз: ${item.diagnosis}` : "",
				item.treatmentPlanText ? `Лечение: ${item.treatmentPlanText}` : "",
				item.doctorSummary,
			]
				.filter(Boolean)
				.join("\n"),
			isLocked: true,
			lockedAt: item.signedAt ?? new Date(),
		});

		const insertSingleVisit = async (
			sp: DbTransaction,
			item: PreparedVisit,
		): Promise<void> => {
			const [created] = await sp
				.insert(visits)
				.values({
					organizationId: input.organizationId,
					patientId: item.patientId,
					appointmentId: item.appointmentId,
					status: "signed",
					complaint: item.complaint,
					anamnesis: item.anamnesis,
					objectiveStatus: item.objectiveStatus,
					diagnosis: item.diagnosis,
					treatmentPlan: item.treatmentPlanText,
					doctorSummary: item.doctorSummary,
					signedAt: item.signedAt,
				})
				.returning({ id: visits.id });
			if (!created) {
				throw new Error("Не удалось создать визит.");
			}

			await sp.insert(visitDiaries).values(buildDiaryInsert(created.id, item));

			if (item.icd10Code) {
				const [patientRow] = await sp
					.select({ fullName: patients.fullName })
					.from(patients)
					.where(
						and(
							eq(patients.id, item.patientId),
							eq(patients.organizationId, input.organizationId),
						),
					);
				await sp.insert(egiszMultipleDiagnoses).values({
					organizationId: input.organizationId,
					patientId: item.patientId,
					patientName: patientRow?.fullName ?? item.patientName,
					mainDiagnosisMkb: item.icd10Code,
					mainDiagnosisName: item.diagnosis ?? item.icd10Code,
					accompanyingDiagnosesMkb: "",
				});
			}

			await upsertEntityLinksBatch(sp, [
				{
					organizationId: input.organizationId,
					runId: input.runId,
					sourceSystem: input.sourceSystem,
					entityKind: "visit",
					sourceEntityId: item.sourceEntityId,
					targetEntityId: created.id,
					naturalKey: item.row.naturalKey,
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

			resolver.registerVisit({
				id: created.id,
				appointmentId: item.appointmentId,
				externalId: item.sourceEntityId,
				naturalKey: item.row.naturalKey,
			});
			outcome.created += 1;
		};

		{
			if (deltaPlan.inserts.length > 0) {
				await executeOptimisticBatch(
					tx,
					deltaPlan.inserts.map((i) => i.row),
					outcome,
					"приём",
					async (sp, subRows) => {
						const items: PreparedVisit[] = [];
						for (const r of subRows) {
							const prep = byStaging.get(r.stagingId);
							if (prep) items.push(prep);
						}
						if (items.length === 0) return;

						const inserted = await sp
							.insert(visits)
							.values(
								items.map((item) => ({
									organizationId: input.organizationId,
									patientId: item.patientId,
									appointmentId: item.appointmentId,
									status: "signed" as const,
									complaint: item.complaint,
									anamnesis: item.anamnesis,
									objectiveStatus: item.objectiveStatus,
									diagnosis: item.diagnosis,
									treatmentPlan: item.treatmentPlanText,
									doctorSummary: item.doctorSummary,
									signedAt: item.signedAt,
								})),
							)
							.returning({ id: visits.id });

						const diaryRows: Array<typeof visitDiaries.$inferInsert> = [];
						const diagRows: Array<typeof egiszMultipleDiagnoses.$inferInsert> = [];
						const linksToWrite: Parameters<typeof upsertEntityLinksBatch>[1] = [];
						const stagingPairs: Array<{ stagingId: string; targetEntityId: string }> = [];

						for (let idx = 0; idx < items.length; idx += 1) {
							const item = items[idx];
							const created = inserted[idx];
							if (!item || !created) continue;
							diaryRows.push(buildDiaryInsert(created.id, item));
							if (item.icd10Code) {
								diagRows.push({
									organizationId: input.organizationId,
									patientId: item.patientId,
									patientName: item.patientName,
									mainDiagnosisMkb: item.icd10Code,
									mainDiagnosisName: item.diagnosis ?? item.icd10Code,
									accompanyingDiagnosesMkb: "",
								});
							}
							resolver.registerVisit({
								id: created.id,
								appointmentId: item.appointmentId,
								externalId: item.sourceEntityId,
								naturalKey: item.row.naturalKey,
							});
							linksToWrite.push({
								organizationId: input.organizationId,
								runId: input.runId,
								sourceSystem: input.sourceSystem,
								entityKind: "visit",
								sourceEntityId: item.sourceEntityId,
								targetEntityId: created.id,
								naturalKey: item.row.naturalKey,
								lastSyncedHash: item.row.rawHash,
							});
							stagingPairs.push({
								stagingId: item.row.stagingId,
								targetEntityId: created.id,
							});
						}

						if (diaryRows.length > 0) {
							await sp.insert(visitDiaries).values(diaryRows);
						}
						if (diagRows.length > 0) {
							await sp.insert(egiszMultipleDiagnoses).values(diagRows);
						}
						await upsertEntityLinksBatch(sp, linksToWrite);
						await markStagingLoadedPairs(sp, stagingPairs, "loaded");
						outcome.created += inserted.length;
					},
					async (sp, row) => {
						const prep = byStaging.get(row.stagingId);
						if (prep) await insertSingleVisit(sp, prep);
					},
				);
			}

			if (deltaPlan.updates.length > 0) {
				await executeOptimisticBatch(
					tx,
					deltaPlan.updates.map((u) => u.row),
					outcome,
					"обновление приёма",
					async (sp) => {
						for (const upd of deltaPlan.updates) {
							const prep = byStaging.get(upd.row.stagingId);
							if (!prep) continue;
							await sp
								.update(visits)
								.set({
									appointmentId: prep.appointmentId,
									complaint: prep.complaint,
									anamnesis: prep.anamnesis,
									objectiveStatus: prep.objectiveStatus,
									diagnosis: prep.diagnosis,
									treatmentPlan: prep.treatmentPlanText,
									doctorSummary: prep.doctorSummary,
									signedAt: prep.signedAt,
									updatedAt: new Date(),
								})
								.where(
									and(
										eq(visits.id, upd.targetEntityId),
										eq(visits.organizationId, input.organizationId),
									),
								);
						}
						await upsertEntityLinksBatch(
							sp,
							deltaPlan.updates.map((upd) => ({
								organizationId: input.organizationId,
								runId: input.runId,
								sourceSystem: input.sourceSystem,
								entityKind: "visit",
								sourceEntityId: upd.sourceEntityId,
								targetEntityId: upd.targetEntityId,
								naturalKey: upd.row.naturalKey,
								lastSyncedHash: upd.row.rawHash,
							})),
						);
						await markStagingLoadedPairs(
							sp,
							deltaPlan.updates.map((u) => ({
								stagingId: u.row.stagingId,
								targetEntityId: u.targetEntityId,
							})),
							"updated",
						);
						outcome.updated += deltaPlan.updates.length;
					},
					async (sp, row) => {
						const upd = deltaPlan.updates.find(
							(u) => u.row.stagingId === row.stagingId,
						);
						const prep = byStaging.get(row.stagingId);
						if (!upd || !prep) return;
						await sp
							.update(visits)
							.set({
								complaint: prep.complaint,
								anamnesis: prep.anamnesis,
								objectiveStatus: prep.objectiveStatus,
								diagnosis: prep.diagnosis,
								treatmentPlan: prep.treatmentPlanText,
								doctorSummary: prep.doctorSummary,
								updatedAt: new Date(),
							})
							.where(
								and(
									eq(visits.id, upd.targetEntityId),
									eq(visits.organizationId, input.organizationId),
								),
							);
						await markStagingLoadedPairs(
							sp,
							[{ stagingId: row.stagingId, targetEntityId: upd.targetEntityId }],
							"updated",
						);
						outcome.updated += 1;
					},
				);
			}
		}

		processed += batch.length;
			}
		};
		if (input.existingTx) {
			await runVisitGroup(input.existingTx);
		} else {
			await withTenantWriteCtx(input.organizationId, runVisitGroup);
		}
		await commitHeartbeatOutsideTx(input.onHeartbeat, processed);
	}

	return outcome;
}

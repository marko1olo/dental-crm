import { and, eq } from "drizzle-orm";
import type { TenantDb } from "../../../db/rls.js";
import { appointments, migrationStagingRecords } from "../../../db/schema.js";
import type { ThreeWayDeltaPlan } from "../../deltaCutover.js";
import {
	explainDatabaseError,
	markStagingLoadedPairs,
	postgresErrorFields,
	upsertEntityLinksBatch,
} from "../batchPipeline.js";
import type { MigrationLinkResolver } from "../linkResolver.js";
import type { DbTransaction, LoadOutcome, StagedRow } from "../types.js";
import type {
	LoadAppointmentsInput,
	PreparedAppointment,
} from "./appointmentsTypes.js";

/** Отмечает неизменившиеся строки стейджинга как дубликаты в рамках `tx`. */
export async function markSkippedAppointmentsDuplicates(
	tx: TenantDb,
	skipped: ThreeWayDeltaPlan["skipped"],
): Promise<void> {
	await markStagingLoadedPairs(
		tx,
		skipped.map((skip) => ({
			stagingId: skip.row.stagingId,
			targetEntityId: skip.targetEntityId,
		})),
		"duplicate",
	);
}

/** Вставляет одну запись расписания в savepoint `sp` с поддержкой флага `forceOverbooking`. */
export async function insertSingleAppointment(
	sp: DbTransaction,
	input: LoadAppointmentsInput,
	item: PreparedAppointment,
	resolver: MigrationLinkResolver,
	outcome: LoadOutcome,
	forceOverbooking: boolean,
): Promise<void> {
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
			suggestedFix:
				"Проверьте наложение в истории расписания при необходимости.",
		});
	}
	outcome.created += 1;
}

/** Пакетная вставка записей расписания внутри savepoint `sp`. */
export async function insertAppointmentsBatch(
	sp: DbTransaction,
	input: LoadAppointmentsInput,
	subRows: StagedRow[],
	byStaging: ReadonlyMap<string, PreparedAppointment>,
	resolver: MigrationLinkResolver,
	outcome: LoadOutcome,
): Promise<void> {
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
	const stagingPairs: Array<{ stagingId: string; targetEntityId: string }> =
		[];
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
}

/** Авто-ретрай `23P01` GIST-overlap для исторических записей в чистых savepoint-транзакциях. */
export async function retryHistoricalOverbooking(
	tx: TenantDb,
	input: LoadAppointmentsInput,
	inserts: ThreeWayDeltaPlan["inserts"],
	byStaging: ReadonlyMap<string, PreparedAppointment>,
	resolver: MigrationLinkResolver,
	outcome: LoadOutcome,
): Promise<void> {
	for (const item of inserts) {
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
				await insertSingleAppointment(
					spRetry,
					input,
					prep,
					resolver,
					outcome,
					true,
				);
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

/** Одиночная вставка с пробросом `23P01` (откат внешнего savepoint перед ретраем overbooking). */
export async function insertSingleAppointmentStrict(
	sp: DbTransaction,
	input: LoadAppointmentsInput,
	item: PreparedAppointment,
	resolver: MigrationLinkResolver,
	outcome: LoadOutcome,
): Promise<void> {
	try {
		await insertSingleAppointment(sp, input, item, resolver, outcome, false);
	} catch (rowErr) {
		const pgErr = postgresErrorFields(rowErr);
		if (pgErr.code === "23P01" && item.isHistorical) {
			throw rowErr;
		}
		throw rowErr;
	}
}

/** Пакетное обновление записей расписания в savepoint `sp`. */
export async function updateAppointmentsBatch(
	sp: DbTransaction,
	input: LoadAppointmentsInput,
	updates: ThreeWayDeltaPlan["updates"],
	byStaging: ReadonlyMap<string, PreparedAppointment>,
	outcome: LoadOutcome,
): Promise<void> {
	for (const upd of updates) {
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
		updates.map((upd) => ({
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
		updates.map((u) => ({
			stagingId: u.row.stagingId,
			targetEntityId: u.targetEntityId,
		})),
		"updated",
	);
	outcome.updated += updates.length;
}

/** Построчный fallback-апдейт записи расписания внутри savepoint `sp`. */
export async function updateSingleAppointmentFallback(
	sp: DbTransaction,
	input: LoadAppointmentsInput,
	updates: ThreeWayDeltaPlan["updates"],
	byStaging: ReadonlyMap<string, PreparedAppointment>,
	row: StagedRow,
	outcome: LoadOutcome,
): Promise<void> {
	const upd = updates.find((u) => u.row.stagingId === row.stagingId);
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
}

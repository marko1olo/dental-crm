import { and, eq } from "drizzle-orm";
import {
	egiszMultipleDiagnoses,
	migrationStagingRecords,
	patients,
	visitDiaries,
	visits,
} from "../../../db/schema.js";
import type { ThreeWayDeltaPlan } from "../../deltaCutover.js";
import {
	markStagingLoadedPairs,
	upsertEntityLinksBatch,
} from "../batchPipeline.js";
import type { MigrationLinkResolver } from "../linkResolver.js";
import type { DbTransaction, LoadOutcome, StagedRow } from "../types.js";
import { buildVisitDiaryInsert } from "./appointmentsTransform.pure.js";
import type { LoadVisitsInput, PreparedVisit } from "./appointmentsTypes.js";

/** Вставляет один визит с закрытым дневником и диагнозами МКБ-10 в savepoint `sp`. */
export async function insertSingleVisit(
	sp: DbTransaction,
	input: LoadVisitsInput,
	item: PreparedVisit,
	resolver: MigrationLinkResolver,
	outcome: LoadOutcome,
): Promise<void> {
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

	await sp
		.insert(visitDiaries)
		.values(buildVisitDiaryInsert(input.organizationId, created.id, item));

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
}

/** Пакетная вставка визитов, дневников и диагнозов ЕГИСЗ в savepoint `sp`. */
export async function insertVisitsBatch(
	sp: DbTransaction,
	input: LoadVisitsInput,
	subRows: StagedRow[],
	byStaging: ReadonlyMap<string, PreparedVisit>,
	resolver: MigrationLinkResolver,
	outcome: LoadOutcome,
): Promise<void> {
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
	const stagingPairs: Array<{ stagingId: string; targetEntityId: string }> =
		[];

	for (let idx = 0; idx < items.length; idx += 1) {
		const item = items[idx];
		const created = inserted[idx];
		if (!item || !created) continue;
		diaryRows.push(
			buildVisitDiaryInsert(input.organizationId, created.id, item),
		);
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
}

/** Пакетное обновление визитов в savepoint `sp`. */
export async function updateVisitsBatch(
	sp: DbTransaction,
	input: LoadVisitsInput,
	updates: ThreeWayDeltaPlan["updates"],
	byStaging: ReadonlyMap<string, PreparedVisit>,
	outcome: LoadOutcome,
): Promise<void> {
	for (const upd of updates) {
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
		updates.map((upd) => ({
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
		updates.map((u) => ({
			stagingId: u.row.stagingId,
			targetEntityId: u.targetEntityId,
		})),
		"updated",
	);
	outcome.updated += updates.length;
}

/** Построчный fallback-апдейт визита в savepoint `sp`. */
export async function updateSingleVisitFallback(
	sp: DbTransaction,
	input: LoadVisitsInput,
	updates: ThreeWayDeltaPlan["updates"],
	byStaging: ReadonlyMap<string, PreparedVisit>,
	row: StagedRow,
	outcome: LoadOutcome,
): Promise<void> {
	const upd = updates.find((u) => u.row.stagingId === row.stagingId);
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
}

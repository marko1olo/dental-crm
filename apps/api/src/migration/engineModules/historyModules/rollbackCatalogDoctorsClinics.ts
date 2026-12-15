import type { MigrationEntityKind } from "@dental/shared";
import { and, eq, inArray } from "drizzle-orm";
import type { TenantDb } from "../../../db/rls.js";
import {
	appointments,
	auditEvents,
	chairs,
	clinics,
	doctorCommissions,
	familyGroups,
	migrationEntityLinks,
	migrationRuns,
	migrationStagingRecords,
	patients,
	serviceCatalogItems,
	staffSessions,
	treatmentItems,
	treatmentPlans,
	users,
	visitDiaries,
} from "../../../db/schema.js";
import type { RollbackOutcome } from "../types.js";
import { formatRollbackAuditReason, uniqIds } from "./historyMappers.pure.js";
import { deleteUnreferencedBatch } from "./historyQueries.js";
import type { UnknownRollbackGroups } from "./historyTypes.js";

/**
 * Откат справочников и инфраструктуры (35 -> 10): семейные группы, услуги,
 * врачи и клиники/кресла внутри транзакции `tx`.
 */
export async function rollbackCatalogDoctorsAndClinics(
	tx: TenantDb,
	orgId: string,
	byKind: ReadonlyMap<MigrationEntityKind, string[]>,
	unknownGroups: UnknownRollbackGroups,
): Promise<RollbackOutcome[]> {
	const outcomes: RollbackOutcome[] = [];

	// 35: family_groups
	const familyIds = uniqIds(unknownGroups.familyGroup);
	if (familyIds.length > 0) {
		const res = await deleteUnreferencedBatch(
			familyIds,
			async (batch) => {
				const refs = await tx
					.select({ id: patients.familyGroupId })
					.from(patients)
					.where(
						and(
							eq(patients.organizationId, orgId),
							inArray(patients.familyGroupId, batch),
						),
					);
				return refs.map((r) => r.id);
			},
			async (deletable) => {
				const removed = await tx
					.delete(familyGroups)
					.where(
						and(
							eq(familyGroups.organizationId, orgId),
							inArray(familyGroups.id, deletable),
						),
					)
					.returning({ id: familyGroups.id });
				return removed.length;
			},
		);
		outcomes.push({
			entityKind: "unknown",
			deleted: res.deleted,
			retained: res.retained,
			retainedReason: null,
		});
	}

	// 30: service_catalog_items
	const serviceIds = uniqIds(byKind.get("service"));
	if (serviceIds.length > 0) {
		const res = await deleteUnreferencedBatch(
			serviceIds,
			async (batch) => {
				const refs = await tx
					.select({ id: treatmentItems.serviceId })
					.from(treatmentItems)
					.where(
						and(
							eq(treatmentItems.organizationId, orgId),
							inArray(treatmentItems.serviceId, batch),
						),
					);
				return refs.map((r) => r.id);
			},
			async (deletable) => {
				const removed = await tx
					.delete(serviceCatalogItems)
					.where(
						and(
							eq(serviceCatalogItems.organizationId, orgId),
							inArray(serviceCatalogItems.id, deletable),
						),
					)
					.returning({ id: serviceCatalogItems.id });
				return removed.length;
			},
		);
		outcomes.push({
			entityKind: "service",
			deleted: res.deleted,
			retained: res.retained,
			retainedReason: null,
		});
	}

	// 20: users (врачи)
	const doctorIds = uniqIds(byKind.get("doctor"));
	if (doctorIds.length > 0) {
		const res = await deleteUnreferencedBatch(
			doctorIds,
			async (batch) => {
				const [aRefs, dRefs, tpRefs, sRefs] = await Promise.all([
					tx
						.select({ id: appointments.doctorUserId })
						.from(appointments)
						.where(
							and(
								eq(appointments.organizationId, orgId),
								inArray(appointments.doctorUserId, batch),
							),
						),
					tx
						.select({ id: visitDiaries.doctorId })
						.from(visitDiaries)
						.where(
							and(
								eq(visitDiaries.organizationId, orgId),
								inArray(visitDiaries.doctorId, batch),
							),
						),
					tx
						.select({ id: treatmentPlans.doctorId })
						.from(treatmentPlans)
						.where(
							and(
								eq(treatmentPlans.organizationId, orgId),
								inArray(treatmentPlans.doctorId, batch),
							),
						),
					tx
						.select({ id: staffSessions.userId })
						.from(staffSessions)
						.where(
							and(
								eq(staffSessions.organizationId, orgId),
								inArray(staffSessions.userId, batch),
							),
						),
				]);
				return [
					...aRefs.map((r) => r.id),
					...dRefs.map((r) => r.id),
					...tpRefs.map((r) => r.id),
					...sRefs.map((r) => r.id),
				];
			},
			async (deletable) => {
				await tx
					.delete(doctorCommissions)
					.where(
						and(
							eq(doctorCommissions.organizationId, orgId),
							inArray(doctorCommissions.userId, deletable),
						),
					);
				const removed = await tx
					.delete(users)
					.where(and(eq(users.organizationId, orgId), inArray(users.id, deletable)))
					.returning({ id: users.id });
				return removed.length;
			},
		);
		outcomes.push({
			entityKind: "doctor",
			deleted: res.deleted,
			retained: res.retained,
			retainedReason:
				res.retained > 0
					? "Учётные записи врачей привязаны к действующим приёмам или сессиям."
					: null,
		});
	}

	// 10: clinics / branches
	const clinicIds = uniqIds(unknownGroups.clinic);
	if (clinicIds.length > 0) {
		const res = await deleteUnreferencedBatch(
			clinicIds,
			async (batch) => {
				const pRefs = await tx
					.select({ id: patients.homeClinicId })
					.from(patients)
					.where(
						and(
							eq(patients.organizationId, orgId),
							inArray(patients.homeClinicId, batch),
						),
					);
				return pRefs.map((r) => r.id);
			},
			async (deletable) => {
				const chairRefs = await tx
					.select({ chairId: appointments.chairId })
					.from(appointments)
					.where(eq(appointments.organizationId, orgId));
				const activeChairIds = new Set(
					chairRefs
						.map((c) => c.chairId)
						.filter((c): c is string => Boolean(c)),
				);
				const clinicChairs = await tx
					.select({ id: chairs.id, clinicId: chairs.clinicId })
					.from(chairs)
					.where(
						and(
							eq(chairs.organizationId, orgId),
							inArray(chairs.clinicId, deletable),
						),
					);
				const deletableChairIds = clinicChairs
					.filter((c) => !activeChairIds.has(c.id))
					.map((c) => c.id);
				if (deletableChairIds.length > 0) {
					await tx
						.delete(chairs)
						.where(
							and(
								eq(chairs.organizationId, orgId),
								inArray(chairs.id, deletableChairIds),
							),
						);
				}
				const clinicsStillHoldingChair = new Set(
					clinicChairs
						.filter((c) => activeChairIds.has(c.id))
						.map((c) => c.clinicId)
						.filter((id): id is string => Boolean(id)),
				);
				const cleanClinics = deletable.filter(
					(cid) => !clinicsStillHoldingChair.has(cid),
				);
				if (cleanClinics.length === 0) return 0;
				const removed = await tx
					.delete(clinics)
					.where(
						and(
							eq(clinics.organizationId, orgId),
							inArray(clinics.id, cleanClinics),
						),
					)
					.returning({ id: clinics.id });
				return removed.length;
			},
		);
		outcomes.push({
			entityKind: "unknown",
			deleted: res.deleted,
			retained: res.retained,
			retainedReason: null,
		});
	}

	return outcomes;
}

/** Завершает откат прогона: очищает ссылки, возвращает стейджинг в skipped и пишет аудит. */
export async function finalizeRunRollbackInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		runId: string;
		sourceName: string;
		actorUserId?: string | null;
		outcomes: readonly RollbackOutcome[];
	},
): Promise<void> {
	const { organizationId: orgId, runId, sourceName, actorUserId, outcomes } =
		params;

	await tx
		.delete(migrationEntityLinks)
		.where(
			and(
				eq(migrationEntityLinks.createdByRunId, runId),
				eq(migrationEntityLinks.organizationId, orgId),
			),
		);

	await tx
		.update(migrationStagingRecords)
		.set({ status: "skipped", targetEntityId: null, updatedAt: new Date() })
		.where(
			and(
				eq(migrationStagingRecords.runId, runId),
				eq(migrationStagingRecords.organizationId, orgId),
				inArray(migrationStagingRecords.status, ["loaded", "updated"]),
			),
		);

	await tx
		.update(migrationRuns)
		.set({
			status: "rolled_back",
			updatedAt: new Date(),
			finishedAt: new Date(),
		})
		.where(
			and(
				eq(migrationRuns.id, runId),
				eq(migrationRuns.organizationId, orgId),
			),
		);

	await tx.insert(auditEvents).values({
		organizationId: orgId,
		actorUserId: actorUserId ?? null,
		entityType: "migration_run",
		entityId: runId,
		action: "migration_rolled_back",
		reason: formatRollbackAuditReason(sourceName, outcomes),
	});
}

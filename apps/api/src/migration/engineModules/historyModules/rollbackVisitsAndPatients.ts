import type { MigrationEntityKind } from "@dental/shared";
import { and, eq, inArray, or } from "drizzle-orm";
import type { TenantDb } from "../../../db/rls.js";
import {
	advanceDepositTaggings,
	appointments,
	egiszMultipleDiagnoses,
	generatedDocuments,
	imagingStudies,
	patientDuplicateMergeQueues,
	patientInvoices,
	patients,
	payments,
	toothStates,
	treatmentPlans,
	visitDiaries,
	visits,
} from "../../../db/schema.js";
import type { RollbackOutcome } from "../types.js";
import { uniqIds } from "./historyMappers.pure.js";
import { deleteUnreferencedBatch } from "./historyQueries.js";

/**
 * Откат клинических слоёв (60 -> 40): приёмы, записи расписания и карточки пациентов
 * с сохранением карточек, на которые ссылаются пост-миграционные данные клиники.
 */
export async function rollbackVisitsAndPatients(
	tx: TenantDb,
	orgId: string,
	byKind: ReadonlyMap<MigrationEntityKind, string[]>,
): Promise<{ outcomes: RollbackOutcome[]; retainedPatientsCount: number }> {
	const outcomes: RollbackOutcome[] = [];
	let retainedPatientsCount = 0;

	// 60: visits
	const visitIds = uniqIds(byKind.get("visit"));
	if (visitIds.length > 0) {
		const res = await deleteUnreferencedBatch(
			visitIds,
			async (batch) => {
				const [docRefs, payRefs, invRefs] = await Promise.all([
					tx
						.select({ id: generatedDocuments.visitId })
						.from(generatedDocuments)
						.where(
							and(
								eq(generatedDocuments.organizationId, orgId),
								inArray(generatedDocuments.visitId, batch),
							),
						),
					tx
						.select({ id: payments.visitId })
						.from(payments)
						.where(
							and(
								eq(payments.organizationId, orgId),
								inArray(payments.visitId, batch),
							),
						),
					tx
						.select({ id: patientInvoices.visitId })
						.from(patientInvoices)
						.where(
							and(
								eq(patientInvoices.organizationId, orgId),
								inArray(patientInvoices.visitId, batch),
							),
						),
				]);
				return [
					...docRefs.map((r) => r.id),
					...payRefs.map((r) => r.id),
					...invRefs.map((r) => r.id),
				];
			},
			async (deletable) => {
				await tx
					.delete(visitDiaries)
					.where(
						and(
							eq(visitDiaries.organizationId, orgId),
							inArray(visitDiaries.visitId, deletable),
						),
					);
				const removed = await tx
					.delete(visits)
					.where(
						and(eq(visits.organizationId, orgId), inArray(visits.id, deletable)),
					)
					.returning({ id: visits.id });
				return removed.length;
			},
		);
		outcomes.push({
			entityKind: "visit",
			deleted: res.deleted,
			retained: res.retained,
			retainedReason:
				res.retained > 0
					? "На визит ссылаются сохранённые документы или платежи."
					: null,
		});
	}

	// 50: appointments
	const apptIds = uniqIds(byKind.get("appointment"));
	if (apptIds.length > 0) {
		const res = await deleteUnreferencedBatch(
			apptIds,
			async (batch) => {
				const vRefs = await tx
					.select({ id: visits.appointmentId })
					.from(visits)
					.where(
						and(
							eq(visits.organizationId, orgId),
							inArray(visits.appointmentId, batch),
						),
					);
				return vRefs.map((r) => r.id);
			},
			async (deletable) => {
				const removed = await tx
					.delete(appointments)
					.where(
						and(
							eq(appointments.organizationId, orgId),
							inArray(appointments.id, deletable),
						),
					)
					.returning({ id: appointments.id });
				return removed.length;
			},
		);
		outcomes.push({
			entityKind: "appointment",
			deleted: res.deleted,
			retained: res.retained,
			retainedReason:
				res.retained > 0
					? "К записи расписания привязан сохранённый визит."
					: null,
		});
	}

	// 40: patients
	const patientIds = uniqIds(byKind.get("patient"));
	if (patientIds.length > 0) {
		const res = await deleteUnreferencedBatch(
			patientIds,
			async (batch) => {
				const [
					aRefs,
					vRefs,
					pRefs,
					invRefs,
					tpRefs,
					docRefs,
					imgRefs,
					tsRefs,
				] = await Promise.all([
					tx
						.select({ id: appointments.patientId })
						.from(appointments)
						.where(
							and(
								eq(appointments.organizationId, orgId),
								inArray(appointments.patientId, batch),
							),
						),
					tx
						.select({ id: visits.patientId })
						.from(visits)
						.where(
							and(
								eq(visits.organizationId, orgId),
								inArray(visits.patientId, batch),
							),
						),
					tx
						.select({ id: payments.patientId })
						.from(payments)
						.where(
							and(
								eq(payments.organizationId, orgId),
								inArray(payments.patientId, batch),
							),
						),
					tx
						.select({ id: patientInvoices.patientId })
						.from(patientInvoices)
						.where(
							and(
								eq(patientInvoices.organizationId, orgId),
								inArray(patientInvoices.patientId, batch),
							),
						),
					tx
						.select({ id: treatmentPlans.patientId })
						.from(treatmentPlans)
						.where(
							and(
								eq(treatmentPlans.organizationId, orgId),
								inArray(treatmentPlans.patientId, batch),
							),
						),
					tx
						.select({ id: generatedDocuments.patientId })
						.from(generatedDocuments)
						.where(
							and(
								eq(generatedDocuments.organizationId, orgId),
								inArray(generatedDocuments.patientId, batch),
							),
						),
					tx
						.select({ id: imagingStudies.patientId })
						.from(imagingStudies)
						.where(
							and(
								eq(imagingStudies.organizationId, orgId),
								inArray(imagingStudies.patientId, batch),
							),
						),
					tx
						.select({ id: toothStates.patientId })
						.from(toothStates)
						.where(
							and(
								eq(toothStates.organizationId, orgId),
								inArray(toothStates.patientId, batch),
							),
						),
				]);
				return [
					...aRefs.map((r) => r.id),
					...vRefs.map((r) => r.id),
					...pRefs.map((r) => r.id),
					...invRefs.map((r) => r.id),
					...tpRefs.map((r) => r.id),
					...docRefs.map((r) => r.id),
					...imgRefs.map((r) => r.id),
					...tsRefs.map((r) => r.id),
				];
			},
			async (deletable) => {
				await tx
					.delete(patientDuplicateMergeQueues)
					.where(
						and(
							eq(patientDuplicateMergeQueues.organizationId, orgId),
							or(
								inArray(patientDuplicateMergeQueues.sourcePatientId, deletable),
								inArray(patientDuplicateMergeQueues.targetPatientId, deletable),
							),
						),
					);
				await tx
					.delete(egiszMultipleDiagnoses)
					.where(
						and(
							eq(egiszMultipleDiagnoses.organizationId, orgId),
							inArray(egiszMultipleDiagnoses.patientId, deletable),
						),
					);
				await tx
					.delete(advanceDepositTaggings)
					.where(
						and(
							eq(advanceDepositTaggings.organizationId, orgId),
							inArray(advanceDepositTaggings.patientId, deletable),
						),
					);
				const removed = await tx
					.delete(patients)
					.where(
						and(
							eq(patients.organizationId, orgId),
							inArray(patients.id, deletable),
						),
					)
					.returning({ id: patients.id });
				return removed.length;
			},
		);
		retainedPatientsCount = res.retained;
		outcomes.push({
			entityKind: "patient",
			deleted: res.deleted,
			retained: res.retained,
			retainedReason:
				res.retained > 0
					? "На карточки уже ссылаются приёмы, записи, платежи, документы или снимки после переноса — карточки сохранены."
					: null,
		});
	}

	return { outcomes, retainedPatientsCount };
}

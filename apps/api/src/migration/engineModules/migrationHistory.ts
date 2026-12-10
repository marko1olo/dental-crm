import {
	type MigrationEntityKind,
	type MigrationQuarantineItem,
	type MigrationRunSummary,
} from "@dental/shared";
import { and, asc, desc, eq, inArray, or } from "drizzle-orm";
import {
	buildAscTimestampIdKeysetCondition,
	decodeBooleanTimestampIdCursor,
} from "../../db/keysetPagination.js";
import { withTenantReadCtx, withTenantWriteCtx, type TenantDb } from "../../db/rls.js";
import {
	advanceDepositTaggings,
	appointments,
	auditEvents,
	chairs,
	clinics,
	doctorCommissions,
	egiszMultipleDiagnoses,
	familyGroups,
	generatedDocuments,
	imagingStudies,
	inventoryItems,
	invoiceItems,
	migrationEntityLinks,
	migrationQuarantineRecords,
	migrationRuns,
	migrationStagingRecords,
	patientDuplicateMergeQueues,
	patientInvoices,
	patients,
	paymentFiscalLineAllocations,
	payments,
	payrollClawbackAdjustments,
	serviceCatalogItems,
	staffSessions,
	toothStateHistory,
	toothStates,
	treatmentItems,
	treatmentPlanItemsNew,
	treatmentPlanStages,
	treatmentPlans,
	users,
	visitDiaries,
	visits,
} from "../../db/schema.js";
import { LOAD_BATCH_SIZE } from "../loader/constants.js";
import { chunkRows } from "../loader/valueAccessors.js";
import { type RollbackOutcome } from "./types.js";

export function summaryFrom(
	run: typeof migrationRuns.$inferSelect,
): MigrationRunSummary {
	return {
		runId: run.id,
		sourceName: run.sourceName,
		sourceKind: run.sourceKind,
		vendorProfile: run.vendorProfile,
		status: run.status,
		dryRun: run.dryRun,
		sourceRows: run.sourceRows,
		stagedRows: run.stagedRows,
		loadedRows: run.loadedRows,
		updatedRows: run.updatedRows,
		duplicateRows: run.duplicateRows,
		quarantinedRows: run.quarantinedRows,
		skippedRows: run.skippedRows,
		llmCalls: run.llmCalls,
		llmRejectedSuggestions: run.llmRejectedSuggestions,
		startedAt: run.startedAt?.toISOString() ?? null,
		finishedAt: run.finishedAt?.toISOString() ?? null,
		errorMessage: run.errorMessage,
	};
}

/** Записи карантина прогона с keyset-выборкой и привязкой к строке источника. */
export async function listQuarantine(
	organizationId: string,
	runId: string,
	limit = 200,
	cursor?: string,
	externalTx?: TenantDb,
): Promise<MigrationQuarantineItem[]> {
	const parsedCursor = decodeBooleanTimestampIdCursor(cursor);
	const baseConditions = [
		eq(migrationQuarantineRecords.runId, runId),
		eq(migrationQuarantineRecords.organizationId, organizationId),
	];
	if (parsedCursor) {
		const tailCond = buildAscTimestampIdKeysetCondition(
			migrationQuarantineRecords.createdAt,
			migrationQuarantineRecords.id,
			{ ts: parsedCursor.ts, id: parsedCursor.id },
		);
		if (parsedCursor.flag && tailCond) {
			const blockOrAfter = or(
				eq(migrationQuarantineRecords.blocking, false),
				and(eq(migrationQuarantineRecords.blocking, true), tailCond),
			);
			if (blockOrAfter) baseConditions.push(blockOrAfter);
		} else if (!parsedCursor.flag && tailCond) {
			const falseTail = and(
				eq(migrationQuarantineRecords.blocking, false),
				tailCond,
			);
			if (falseTail) baseConditions.push(falseTail);
		}
	}

	const loadRows = async (tx: TenantDb) =>
		tx
			.select({
				id: migrationQuarantineRecords.id,
				stagingRecordId: migrationQuarantineRecords.stagingRecordId,
				entityKind: migrationQuarantineRecords.entityKind,
				reason: migrationQuarantineRecords.reason,
				blocking: migrationQuarantineRecords.blocking,
				fieldPath: migrationQuarantineRecords.fieldPath,
				message: migrationQuarantineRecords.message,
				suggestedFix: migrationQuarantineRecords.suggestedFix,
				resolution: migrationQuarantineRecords.resolution,
				sourceRowNumber: migrationStagingRecords.sourceRowNumber,
				sourceTable: migrationStagingRecords.sourceTable,
			})
			.from(migrationQuarantineRecords)
			.leftJoin(
				migrationStagingRecords,
				eq(
					migrationQuarantineRecords.stagingRecordId,
					migrationStagingRecords.id,
				),
			)
			.where(and(...baseConditions))
			.orderBy(
				desc(migrationQuarantineRecords.blocking),
				asc(migrationQuarantineRecords.createdAt),
				asc(migrationQuarantineRecords.id),
			)
			.limit(limit);
	const rows = externalTx
		? await loadRows(externalTx)
		: await withTenantReadCtx(organizationId, loadRows);

	return rows.map((row) => ({
		id: row.id,
		stagingRecordId: row.stagingRecordId,
		entityKind: row.entityKind,
		reason: row.reason,
		blocking: row.blocking,
		fieldPath: row.fieldPath,
		message: row.message,
		suggestedFix: row.suggestedFix,
		resolution: row.resolution,
		sourceRowNumber: row.sourceRowNumber,
		sourceTable: row.sourceTable,
	}));
}

/** Прогоны организации, свежие первыми. */
export async function listRuns(
	organizationId: string,
	limit = 50,
	externalTx?: TenantDb,
): Promise<MigrationRunSummary[]> {
	const loadRows = async (tx: TenantDb) =>
		tx
			.select()
			.from(migrationRuns)
			.where(eq(migrationRuns.organizationId, organizationId))
			.orderBy(desc(migrationRuns.createdAt))
			.limit(limit);
	const rows = externalTx
		? await loadRows(externalTx)
		: await withTenantReadCtx(organizationId, loadRows);
	return rows.map(summaryFrom);
}

async function deleteUnreferencedBatch<TId extends string>(
	tx: TenantDb,
	ids: TId[],
	collectReferenced: (batch: TId[]) => Promise<Array<string | null>>,
	performDelete: (deletable: TId[]) => Promise<number>,
): Promise<{ deleted: number; retained: number }> {
	if (ids.length === 0) return { deleted: 0, retained: 0 };
	let deleted = 0;
	let retained = 0;
	for (const batch of chunkRows(ids, LOAD_BATCH_SIZE)) {
		const rawRefs = await collectReferenced(batch);
		const refSet = new Set(
			rawRefs.filter((v): v is string => typeof v === "string" && v.length > 0),
		);
		const deletable = batch.filter((id) => !refSet.has(id));
		retained += batch.length - deletable.length;
		if (deletable.length > 0) {
			deleted += await performDelete(deletable);
		}
	}
	return { deleted, retained };
}

/**
 * Полный обратный откат прогона (110 -> 10) под FORCE RLS:
 * удаляет ТОЛЬКО созданные прогоном сущности, сохраняя карточки и записи,
 * на которые уже сослалась пост-миграционная работа клиники.
 */
export async function rollbackRun(input: {
	organizationId: string;
	runId: string;
	actorUserId?: string | null;
}): Promise<{
	outcomes: RollbackOutcome[];
	status: "rolled_back";
	retainedPatientsCount: number;
	message: string;
}> {
	const [run] = await withTenantReadCtx(input.organizationId, async (tx) =>
		tx
			.select()
			.from(migrationRuns)
			.where(
				and(
					eq(migrationRuns.id, input.runId),
					eq(migrationRuns.organizationId, input.organizationId),
				),
			),
	);

	if (!run) throw new Error("Прогон переноса не найден в этой организации.");
	if (run.status === "rolled_back") throw new Error("Этот прогон уже откачен.");
	if (run.dryRun) {
		throw new Error("Сухой прогон ничего не записывал — откатывать нечего.");
	}

	const links = await withTenantReadCtx(input.organizationId, async (tx) =>
		tx
			.select({
				id: migrationEntityLinks.id,
				entityKind: migrationEntityLinks.entityKind,
				sourceEntityId: migrationEntityLinks.sourceEntityId,
				targetEntityId: migrationEntityLinks.targetEntityId,
			})
			.from(migrationEntityLinks)
			.where(
				and(
					eq(migrationEntityLinks.createdByRunId, input.runId),
					eq(migrationEntityLinks.organizationId, input.organizationId),
				),
			),
	);

	const byKind = new Map<MigrationEntityKind, string[]>();
	const unknownGroups = {
		imaging: [] as string[],
		inventory: [] as string[],
		invoice: [] as string[],
		familyGroup: [] as string[],
		clinic: [] as string[],
		other: [] as string[],
	};

	for (const link of links) {
		const group = byKind.get(link.entityKind) ?? [];
		group.push(link.targetEntityId);
		byKind.set(link.entityKind, group);
		if (link.entityKind === "unknown") {
			if (link.sourceEntityId.startsWith("imaging_study:")) {
				unknownGroups.imaging.push(link.targetEntityId);
			} else if (link.sourceEntityId.startsWith("inventory_item:")) {
				unknownGroups.inventory.push(link.targetEntityId);
			} else if (link.sourceEntityId.startsWith("invoice:")) {
				unknownGroups.invoice.push(link.targetEntityId);
			} else if (link.sourceEntityId.startsWith("family_group:")) {
				unknownGroups.familyGroup.push(link.targetEntityId);
			} else if (
				link.sourceEntityId.startsWith("clinic:") ||
				link.sourceEntityId.startsWith("branch:")
			) {
				unknownGroups.clinic.push(link.targetEntityId);
			} else {
				unknownGroups.other.push(link.targetEntityId);
			}
		}
	}

	const uniq = (arr: string[] | undefined): string[] =>
		arr ? Array.from(new Set(arr)) : [];

	const outcomes: RollbackOutcome[] = [];
	let retainedPatientsCount = 0;

	await withTenantWriteCtx(input.organizationId, async (tx) => {
		const orgId = input.organizationId;

		// 110a: imaging_studies
		const imagingIds = uniq(unknownGroups.imaging);
		if (imagingIds.length > 0) {
			let deleted = 0;
			for (const batch of chunkRows(imagingIds, LOAD_BATCH_SIZE)) {
				const removed = await tx
					.delete(imagingStudies)
					.where(
						and(
							eq(imagingStudies.organizationId, orgId),
							inArray(imagingStudies.id, batch),
						),
					)
					.returning({ id: imagingStudies.id });
				deleted += removed.length;
			}
			outcomes.push({
				entityKind: "unknown",
				deleted,
				retained: imagingIds.length - deleted,
				retainedReason: null,
			});
		}

		// 110b: generated_documents
		const docIds = uniq(byKind.get("document"));
		if (docIds.length > 0) {
			let deleted = 0;
			for (const batch of chunkRows(docIds, LOAD_BATCH_SIZE)) {
				const removed = await tx
					.delete(generatedDocuments)
					.where(
						and(
							eq(generatedDocuments.organizationId, orgId),
							inArray(generatedDocuments.id, batch),
						),
					)
					.returning({ id: generatedDocuments.id });
				deleted += removed.length;
			}
			outcomes.push({
				entityKind: "document",
				deleted,
				retained: docIds.length - deleted,
				retainedReason: null,
			});
		}

		// 110c: inventory_items
		const invIds = uniq(unknownGroups.inventory);
		if (invIds.length > 0) {
			let deleted = 0;
			for (const batch of chunkRows(invIds, LOAD_BATCH_SIZE)) {
				const removed = await tx
					.delete(inventoryItems)
					.where(
						and(
							eq(inventoryItems.organizationId, orgId),
							inArray(inventoryItems.id, batch),
						),
					)
					.returning({ id: inventoryItems.id });
				deleted += removed.length;
			}
			outcomes.push({
				entityKind: "unknown",
				deleted,
				retained: invIds.length - deleted,
				retainedReason: null,
			});
		}

		// 100: payments
		const payIds = uniq(byKind.get("payment"));
		if (payIds.length > 0) {
			let deleted = 0;
			for (const batch of chunkRows(payIds, LOAD_BATCH_SIZE)) {
				await tx
					.delete(paymentFiscalLineAllocations)
					.where(
						and(
							eq(paymentFiscalLineAllocations.organizationId, orgId),
							inArray(paymentFiscalLineAllocations.paymentId, batch),
						),
					);
				await tx
					.delete(payrollClawbackAdjustments)
					.where(
						and(
							eq(payrollClawbackAdjustments.organizationId, orgId),
							inArray(payrollClawbackAdjustments.originalPaymentId, batch),
						),
					);
				const removed = await tx
					.delete(payments)
					.where(
						and(
							eq(payments.organizationId, orgId),
							inArray(payments.id, batch),
						),
					)
					.returning({ id: payments.id });
				deleted += removed.length;
			}
			outcomes.push({
				entityKind: "payment",
				deleted,
				retained: payIds.length - deleted,
				retainedReason: null,
			});
		}

		// 90: patient_invoices
		const invoiceIds = uniq(unknownGroups.invoice);
		if (invoiceIds.length > 0) {
			const res = await deleteUnreferencedBatch(
				tx,
				invoiceIds,
				async (batch) => {
					const refs = await tx
						.select({ id: payments.invoiceId })
						.from(payments)
						.where(
							and(
								eq(payments.organizationId, orgId),
								inArray(payments.invoiceId, batch),
							),
						);
					return refs.map((r) => r.id);
				},
				async (deletable) => {
					await tx
						.delete(invoiceItems)
						.where(
							and(
								eq(invoiceItems.organizationId, orgId),
								inArray(invoiceItems.invoiceId, deletable),
							),
						);
					const removed = await tx
						.delete(patientInvoices)
						.where(
							and(
								eq(patientInvoices.organizationId, orgId),
								inArray(patientInvoices.id, deletable),
							),
						)
						.returning({ id: patientInvoices.id });
					return removed.length;
				},
			);
			outcomes.push({
				entityKind: "unknown",
				deleted: res.deleted,
				retained: res.retained,
				retainedReason:
					res.retained > 0
						? "Счета привязаны к действующим платежам."
						: null,
			});
		}

		// 80: treatment_plans
		const planIds = uniq(byKind.get("treatment_plan"));
		if (planIds.length > 0) {
			const res = await deleteUnreferencedBatch(
				tx,
				planIds,
				async (batch) => {
					const refs = await tx
						.select({ id: patientInvoices.treatmentPlanId })
						.from(patientInvoices)
						.where(
							and(
								eq(patientInvoices.organizationId, orgId),
								inArray(patientInvoices.treatmentPlanId, batch),
							),
						);
					return refs.map((r) => r.id);
				},
				async (deletable) => {
					await tx
						.delete(treatmentItems)
						.where(
							and(
								eq(treatmentItems.organizationId, orgId),
								inArray(treatmentItems.treatmentPlanId, deletable),
							),
						);
					await tx
						.delete(treatmentPlanItemsNew)
						.where(
							and(
								eq(treatmentPlanItemsNew.organizationId, orgId),
								inArray(treatmentPlanItemsNew.planId, deletable),
							),
						);
					await tx
						.delete(treatmentPlanStages)
						.where(
							and(
								eq(treatmentPlanStages.organizationId, orgId),
								inArray(treatmentPlanStages.planId, deletable),
							),
						);
					const removed = await tx
						.delete(treatmentPlans)
						.where(
							and(
								eq(treatmentPlans.organizationId, orgId),
								inArray(treatmentPlans.id, deletable),
							),
						)
						.returning({ id: treatmentPlans.id });
					return removed.length;
				},
			);
			outcomes.push({
				entityKind: "treatment_plan",
				deleted: res.deleted,
				retained: res.retained,
				retainedReason:
					res.retained > 0 ? "На план лечения ссылаются счета." : null,
			});
		}

		// 70: tooth_states
		const toothIds = uniq(byKind.get("tooth_state"));
		if (toothIds.length > 0) {
			let deleted = 0;
			for (const batch of chunkRows(toothIds, LOAD_BATCH_SIZE)) {
				const removed = await tx
					.delete(toothStates)
					.where(
						and(
							eq(toothStates.organizationId, orgId),
							inArray(toothStates.id, batch),
						),
					)
					.returning({
						id: toothStates.id,
						patientId: toothStates.patientId,
					});
				deleted += removed.length;
				if (removed.length > 0) {
					const patIds = Array.from(new Set(removed.map((r) => r.patientId)));
					await tx
						.delete(toothStateHistory)
						.where(
							and(
								eq(toothStateHistory.organizationId, orgId),
								inArray(toothStateHistory.patientId, patIds),
							),
						);
				}
			}
			outcomes.push({
				entityKind: "tooth_state",
				deleted,
				retained: toothIds.length - deleted,
				retainedReason: null,
			});
		}

		// 60: visits
		const visitIds = uniq(byKind.get("visit"));
		if (visitIds.length > 0) {
			const res = await deleteUnreferencedBatch(
				tx,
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
		const apptIds = uniq(byKind.get("appointment"));
		if (apptIds.length > 0) {
			const res = await deleteUnreferencedBatch(
				tx,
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
		const patientIds = uniq(byKind.get("patient"));
		if (patientIds.length > 0) {
			const res = await deleteUnreferencedBatch(
				tx,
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

		// 35: family_groups
		const familyIds = uniq(unknownGroups.familyGroup);
		if (familyIds.length > 0) {
			const res = await deleteUnreferencedBatch(
				tx,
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
		const serviceIds = uniq(byKind.get("service"));
		if (serviceIds.length > 0) {
			const res = await deleteUnreferencedBatch(
				tx,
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
		const doctorIds = uniq(byKind.get("doctor"));
		if (doctorIds.length > 0) {
			const res = await deleteUnreferencedBatch(
				tx,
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
						.where(
							and(eq(users.organizationId, orgId), inArray(users.id, deletable)),
						)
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
		const clinicIds = uniq(unknownGroups.clinic);
		if (clinicIds.length > 0) {
			const res = await deleteUnreferencedBatch(
				tx,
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

		await tx
			.delete(migrationEntityLinks)
			.where(
				and(
					eq(migrationEntityLinks.createdByRunId, input.runId),
					eq(migrationEntityLinks.organizationId, orgId),
				),
			);

		await tx
			.update(migrationStagingRecords)
			.set({ status: "skipped", targetEntityId: null, updatedAt: new Date() })
			.where(
				and(
					eq(migrationStagingRecords.runId, input.runId),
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
					eq(migrationRuns.id, input.runId),
					eq(migrationRuns.organizationId, orgId),
				),
			);

		await tx.insert(auditEvents).values({
			organizationId: orgId,
			actorUserId: input.actorUserId ?? null,
			entityType: "migration_run",
			entityId: input.runId,
			action: "migration_rolled_back",
			reason: `Откат переноса из «${run.sourceName}»: ${outcomes
				.map(
					(outcome) =>
						`${outcome.entityKind} удалено ${outcome.deleted}, сохранено ${outcome.retained}`,
				)
				.join("; ")}.`,
		});
	});

	const totalDeleted = outcomes.reduce(
		(sum, outcome) => sum + outcome.deleted,
		0,
	);
	const totalRetained = outcomes.reduce(
		(sum, outcome) => sum + outcome.retained,
		0,
	);

	return {
		outcomes,
		status: "rolled_back",
		retainedPatientsCount,
		message:
			totalRetained === 0
				? `Откат выполнен: удалено ${totalDeleted} записей, созданных переносом. Исходные строки сохранены в стейджинге и доступны для повторной загрузки.`
				: `Откат выполнен частично: удалено ${totalDeleted} записей, сохранено ${totalRetained}, на которые уже сослались после переноса. Подробности по сущностям — в отчёте.`,
	};
}

import type { MigrationEntityKind } from "@dental/shared";
import { and, eq, inArray } from "drizzle-orm";
import type { TenantDb } from "../../../db/rls.js";
import {
	generatedDocuments,
	imagingStudies,
	inventoryItems,
	invoiceItems,
	patientInvoices,
	paymentFiscalLineAllocations,
	payments,
	payrollClawbackAdjustments,
	toothStateHistory,
	toothStates,
	treatmentItems,
	treatmentPlanItemsNew,
	treatmentPlanStages,
	treatmentPlans,
} from "../../../db/schema.js";
import { LOAD_BATCH_SIZE } from "../../loader/constants.js";
import { chunkRows } from "../../loader/valueAccessors.js";
import type { RollbackOutcome } from "../types.js";
import { uniqIds } from "./historyMappers.pure.js";
import { deleteBatchedIds, deleteUnreferencedBatch } from "./historyQueries.js";
import type { UnknownRollbackGroups } from "./historyTypes.js";

/**
 * Откат верхних слоёв (110 -> 70): снимки, документы, склад, платежи, счета,
 * планы лечения и зубная формула строго в переданной транзакции `tx`.
 */
export async function rollbackArtifactsAndBilling(
	tx: TenantDb,
	orgId: string,
	byKind: ReadonlyMap<MigrationEntityKind, string[]>,
	unknownGroups: UnknownRollbackGroups,
): Promise<RollbackOutcome[]> {
	const outcomes: RollbackOutcome[] = [];

	// 110a: imaging_studies
	const imagingIds = uniqIds(unknownGroups.imaging);
	if (imagingIds.length > 0) {
		const deleted = await deleteBatchedIds(imagingIds, async (batch) => {
			const removed = await tx
				.delete(imagingStudies)
				.where(
					and(
						eq(imagingStudies.organizationId, orgId),
						inArray(imagingStudies.id, batch),
					),
				)
				.returning({ id: imagingStudies.id });
			return removed.length;
		});
		outcomes.push({
			entityKind: "unknown",
			deleted,
			retained: imagingIds.length - deleted,
			retainedReason: null,
		});
	}

	// 110b: generated_documents
	const docIds = uniqIds(byKind.get("document"));
	if (docIds.length > 0) {
		const deleted = await deleteBatchedIds(docIds, async (batch) => {
			const removed = await tx
				.delete(generatedDocuments)
				.where(
					and(
						eq(generatedDocuments.organizationId, orgId),
						inArray(generatedDocuments.id, batch),
					),
				)
				.returning({ id: generatedDocuments.id });
			return removed.length;
		});
		outcomes.push({
			entityKind: "document",
			deleted,
			retained: docIds.length - deleted,
			retainedReason: null,
		});
	}

	// 110c: inventory_items
	const invIds = uniqIds(unknownGroups.inventory);
	if (invIds.length > 0) {
		const deleted = await deleteBatchedIds(invIds, async (batch) => {
			const removed = await tx
				.delete(inventoryItems)
				.where(
					and(
						eq(inventoryItems.organizationId, orgId),
						inArray(inventoryItems.id, batch),
					),
				)
				.returning({ id: inventoryItems.id });
			return removed.length;
		});
		outcomes.push({
			entityKind: "unknown",
			deleted,
			retained: invIds.length - deleted,
			retainedReason: null,
		});
	}

	// 100: payments
	const payIds = uniqIds(byKind.get("payment"));
	if (payIds.length > 0) {
		const deleted = await deleteBatchedIds(payIds, async (batch) => {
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
					and(eq(payments.organizationId, orgId), inArray(payments.id, batch)),
				)
				.returning({ id: payments.id });
			return removed.length;
		});
		outcomes.push({
			entityKind: "payment",
			deleted,
			retained: payIds.length - deleted,
			retainedReason: null,
		});
	}

	// 90: patient_invoices
	const invoiceIds = uniqIds(unknownGroups.invoice);
	if (invoiceIds.length > 0) {
		const res = await deleteUnreferencedBatch(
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
	const planIds = uniqIds(byKind.get("treatment_plan"));
	if (planIds.length > 0) {
		const res = await deleteUnreferencedBatch(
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
	const toothIds = uniqIds(byKind.get("tooth_state"));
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

	return outcomes;
}

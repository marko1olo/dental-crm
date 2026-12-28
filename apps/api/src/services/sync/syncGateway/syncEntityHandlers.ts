import {
	isValidUuid,
	type SyncMutationEnvelope,
	type SyncMutationStatus,
} from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import type { TenantDb } from "../../../db/rls.js";
import {
	appointments,
	clinicalTasks,
	patients,
	toothStateHistory,
	toothStates,
	treatmentItems,
	visits,
} from "../../../db/schema.js";
import { SyncAdministrativeHandlers } from "./syncAdministrativeHandlers.js";
import { SyncClinicalHandlers } from "./syncClinicalHandlers.js";
import { SyncQueueManager } from "./syncQueueManager.js";
import type { EntityMutationHandlerResult } from "./types.js";

function isStrictUuid(value: unknown): value is string {
	return typeof value === "string" && value.trim() === value && isValidUuid(value);
}

export { SyncAdministrativeHandlers } from "./syncAdministrativeHandlers.js";
export { SyncClinicalHandlers } from "./syncClinicalHandlers.js";

/**
 * Unified facade for entity-specific mutation handlers.
 * Delegates to administrative and clinical handlers preserving clean DAG boundaries.
 */
export class SyncEntityHandlers {
	public static handlePaymentMutation(
		tx: TenantDb,
		organizationId: string,
		mutation: SyncMutationEnvelope,
		logger?: import("./types.js").SyncProcessOptions["logger"],
	): Promise<EntityMutationHandlerResult> {
		return SyncAdministrativeHandlers.handlePaymentMutation(tx, organizationId, mutation, logger);
	}

	public static handleInvoiceMutation(
		tx: TenantDb,
		organizationId: string,
		mutation: SyncMutationEnvelope,
	): Promise<{ status: SyncMutationStatus; entity: Record<string, unknown> }> {
		return SyncAdministrativeHandlers.handleInvoiceMutation(tx, organizationId, mutation);
	}

	public static handlePatientMutation(
		tx: TenantDb,
		organizationId: string,
		mutation: SyncMutationEnvelope,
		clientId: string,
		authorUserId?: string,
	): Promise<EntityMutationHandlerResult> {
		return SyncAdministrativeHandlers.handlePatientMutation(
			tx,
			organizationId,
			mutation,
			clientId,
			authorUserId,
		);
	}

	public static handleClinicalMutation(
		tx: TenantDb,
		organizationId: string,
		mutation: SyncMutationEnvelope,
		clientId: string,
		authorUserId?: string,
	): Promise<EntityMutationHandlerResult> {
		return SyncClinicalHandlers.handleClinicalMutation(
			tx,
			organizationId,
			mutation,
			clientId,
			authorUserId,
		);
	}

	public static handleAppointmentMutation(
		tx: TenantDb,
		organizationId: string,
		mutation: SyncMutationEnvelope,
		clientId: string,
		authorUserId?: string,
	): Promise<EntityMutationHandlerResult> {
		return SyncAdministrativeHandlers.handleAppointmentMutation(
			tx,
			organizationId,
			mutation,
			clientId,
			authorUserId,
		);
	}

	public static handleOdontogramMutation(
		tx: TenantDb,
		organizationId: string,
		mutation: SyncMutationEnvelope,
		clientId: string,
		authorUserId?: string,
	): Promise<EntityMutationHandlerResult> {
		return SyncClinicalHandlers.handleOdontogramMutation(
			tx,
			organizationId,
			mutation,
			clientId,
			authorUserId,
		);
	}

	public static handleTreatmentItemMutation(
		tx: TenantDb,
		organizationId: string,
		mutation: SyncMutationEnvelope,
		clientId: string,
		authorUserId?: string,
	): Promise<EntityMutationHandlerResult> {
		return SyncClinicalHandlers.handleTreatmentItemMutation(
			tx,
			organizationId,
			mutation,
			clientId,
			authorUserId,
		);
	}

	public static handleClinicalTaskMutation(
		tx: TenantDb,
		organizationId: string,
		mutation: SyncMutationEnvelope,
		clientId: string,
		authorUserId?: string,
	): Promise<EntityMutationHandlerResult> {
		return SyncClinicalHandlers.handleClinicalTaskMutation(
			tx,
			organizationId,
			mutation,
			clientId,
			authorUserId,
		);
	}

	public static handlePatientAdministrativeProfileMutation(
		tx: TenantDb,
		organizationId: string,
		mutation: SyncMutationEnvelope,
		clientId: string,
		authorUserId?: string,
	): Promise<EntityMutationHandlerResult> {
		return SyncAdministrativeHandlers.handlePatientAdministrativeProfileMutation(
			tx,
			organizationId,
			mutation,
			clientId,
			authorUserId,
		);
	}

	public static async handleDeleteMutation(
		tx: TenantDb,
		organizationId: string,
		mutation: SyncMutationEnvelope,
		authorUserId?: string,
	): Promise<EntityMutationHandlerResult> {
		const isUuid = isStrictUuid(mutation.entityId);
		const rawReason =
			mutation.payload && typeof mutation.payload.reason === "string"
				? mutation.payload.reason
				: null;
		const rawClinicId =
			mutation.payload && typeof mutation.payload.clinicId === "string" && isStrictUuid(mutation.payload.clinicId)
				? mutation.payload.clinicId
				: null;
		const validActorId =
			authorUserId && isStrictUuid(authorUserId) ? authorUserId : null;
		const now = new Date();

		if (isUuid) {
			if (mutation.entityKind === "patient") {
				await tx
					.update(patients)
					.set({ status: "archived", updatedAt: now })
					.where(
						and(
							eq(patients.organizationId, organizationId),
							eq(patients.id, mutation.entityId),
						),
					);
			} else if (mutation.entityKind === "appointment") {
				await tx
					.update(appointments)
					.set({ status: "cancelled", updatedAt: now })
					.where(
						and(
							eq(appointments.organizationId, organizationId),
							eq(appointments.id, mutation.entityId),
						),
					);
			} else if (mutation.entityKind === "visit") {
				await tx
					.update(visits)
					.set({ status: "voided", updatedAt: now })
					.where(
						and(
							eq(visits.organizationId, organizationId),
							eq(visits.id, mutation.entityId),
						),
					);
			} else if (mutation.entityKind === "odontogram_state") {
				// MINE-39 / 323-ФЗ: Never physically DELETE tooth_states — record immutable history + soft-reset to healthy + tombstone
				const [existingTooth] = await tx
					.select()
					.from(toothStates)
					.where(
						and(
							eq(toothStates.organizationId, organizationId),
							eq(toothStates.id, mutation.entityId),
						),
					)
					.limit(1);
				if (existingTooth) {
					await tx.insert(toothStateHistory).values({
						organizationId,
						patientId: existingTooth.patientId,
						toothNumber: existingTooth.toothNumber,
						previousState: existingTooth.state,
						newState: "healthy",
						previousSurfaces: existingTooth.surfaces,
						newSurfaces: null,
						clinicalData: existingTooth.clinicalData,
						canalMeasurements: existingTooth.canalMeasurements,
						changedByUserId: validActorId,
						reason: rawReason ?? "offline_sync_soft_cancel",
						changedAt: now,
					});
					const softCancelNote = [
						existingTooth.notes?.trim(),
						rawReason ? `[Отменено: ${rawReason}]` : "[Отменено при синхронизации]",
					]
						.filter(Boolean)
						.join(" ");
					await tx
						.update(toothStates)
						.set({
							state: "healthy",
							surfaces: null,
							notes: softCancelNote,
							isSynced: true,
							version: sql`${toothStates.version} + 1`,
							updatedAt: now,
						})
						.where(
							and(
								eq(toothStates.organizationId, organizationId),
								eq(toothStates.id, existingTooth.id),
							),
						);
				}
			} else if (mutation.entityKind === "clinical_task") {
				// MINE-39: Never physically DELETE clinical_tasks — soft-cancel open tasks, block deletion of completed tasks
				const [existingTask] = await tx
					.select({ id: clinicalTasks.id, status: clinicalTasks.status })
					.from(clinicalTasks)
					.where(
						and(
							eq(clinicalTasks.organizationId, organizationId),
							eq(clinicalTasks.id, mutation.entityId),
						),
					)
					.limit(1);
				if (existingTask?.status === "completed") {
					return {
						status: "rejected",
						entity: {
							id: existingTask.id,
							entityKind: mutation.entityKind,
							status: existingTask.status,
							errorCode: "CLINICAL_TASK_COMPLETED_DELETE_FORBIDDEN",
							error: "Нельзя удалить уже выполненную клиническую задачу",
						},
					};
				}
				if (existingTask) {
					await tx
						.update(clinicalTasks)
						.set({ status: "cancelled", completedAt: null, updatedAt: now })
						.where(
							and(
								eq(clinicalTasks.organizationId, organizationId),
								eq(clinicalTasks.id, existingTask.id),
							),
						);
				}
			} else if (mutation.entityKind === "treatment_item") {
				// MINE-39 / DEF-PLAN-03: Never physically DELETE treatment_items; forbid cancelling paid/invoiced/visit-linked/completed items
				const [existingItem] = await tx
					.select({
						id: treatmentItems.id,
						status: treatmentItems.status,
						visitId: treatmentItems.visitId,
						invoiceId: treatmentItems.invoiceId,
					})
					.from(treatmentItems)
					.where(
						and(
							eq(treatmentItems.organizationId, organizationId),
							eq(treatmentItems.id, mutation.entityId),
						),
					)
					.limit(1);
				if (
					existingItem &&
					(existingItem.visitId !== null ||
						existingItem.invoiceId !== null ||
						existingItem.status === "completed")
				) {
					return {
						status: "rejected",
						entity: {
							id: existingItem.id,
							entityKind: mutation.entityKind,
							status: existingItem.status,
							visitId: existingItem.visitId,
							invoiceId: existingItem.invoiceId,
							errorCode: "TREATMENT_ITEM_LOCKED_PAID_OR_LINKED_TO_VISIT",
							error:
								"Запрещено удалять позицию плана лечения, привязанную к визиту, счёту или уже выполненную",
						},
					};
				}
				if (existingItem) {
					await tx
						.update(treatmentItems)
						.set({
							status: "cancelled",
							isSynced: true,
							version: sql`${treatmentItems.version} + 1`,
						})
						.where(
							and(
								eq(treatmentItems.organizationId, organizationId),
								eq(treatmentItems.id, existingItem.id),
							),
						);
				}
			}
		}

		const changeLogRow = await SyncQueueManager.recordSyncChangeLog({
			tx,
			organizationId,
			entityKind: mutation.entityKind,
			entityId: mutation.entityId,
			op: "delete",
		});

		const tombstone = await SyncQueueManager.recordEntityTombstone({
			tx,
			organizationId,
			clinicId: rawClinicId,
			entityKind: mutation.entityKind,
			entityId: mutation.entityId,
			hlcTs: mutation.updatedAt || now.toISOString(),
			seqId: changeLogRow.seqId > 0 ? BigInt(changeLogRow.seqId) : null,
			deletedByUserId: validActorId,
			reason: rawReason,
		});

		return {
			status: "applied",
			entity: {
				id: mutation.entityId,
				entityKind: mutation.entityKind,
				deleted: true,
				softCancelled: true,
				tombstoneId: tombstone.id,
				seqId: tombstone.seqId,
				deletedAt: tombstone.deletedAt.toISOString(),
			},
		};
	}
}

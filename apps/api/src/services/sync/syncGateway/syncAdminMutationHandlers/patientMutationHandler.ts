import crypto from "node:crypto";
import { type MutationVector, type SyncMutationEnvelope, type SyncMutationStatus } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { TenantDb } from "../../../../db/rls.js";
import { patients, syncEntityVectors } from "../../../../db/schema.js";
import { SyncQueueManager } from "../syncQueueManager.js";
import { type EntityMutationHandlerResult, ensureEntityRecord, toEntityRecord } from "../types.js";
import { performFieldLevelCrdtMerge } from "../syncConflictResolver.js";
import { isValidUuid } from "./syncAdminMutationHelpers.js";

/**
 * S16-F2: обработчик карточек пациентов со слиянием CRDT на уровне полей,
 * перенесён 1:1 из монолита syncAdministrativeHandlers.ts.
 */
export async function handlePatientMutation(
	tx: TenantDb,
	organizationId: string,
	mutation: SyncMutationEnvelope,
	clientId: string,
	authorUserId?: string,
): Promise<EntityMutationHandlerResult> {
	const serverPatient = isValidUuid(mutation.entityId)
		? (
				await tx
					.select()
					.from(patients)
					.where(
						and(
							eq(patients.organizationId, organizationId),
							eq(patients.id, mutation.entityId),
						),
					)
					.limit(1)
			)[0]
		: undefined;

	const [vectorRow] = await tx
		.select()
		.from(syncEntityVectors)
		.where(
			and(
				eq(syncEntityVectors.organizationId, organizationId),
				eq(syncEntityVectors.entityKind, "patient"),
				eq(syncEntityVectors.entityId, mutation.entityId),
			),
		)
		.limit(1);

	const serverVector = (vectorRow?.vectorJson as MutationVector) || {};

	const mergeResult = performFieldLevelCrdtMerge({
		entityKind: "patient",
		entityId: mutation.entityId,
		serverEntity: toEntityRecord(serverPatient),
		serverVector,
		clientPatch: mutation.payload,
		clientVector: mutation.mutationVector,
		clientUpdatedAt: mutation.updatedAt,
		serverUpdatedAt:
			serverPatient?.updatedAt?.toISOString() ||
			vectorRow?.updatedAt?.toISOString() ||
			null,
		clientId,
		authorUserId: authorUserId || mutation.authorUserId,
	});

	if (!serverPatient) {
		const newPatientPayload = mergeResult.mergedEntity;
		const patientId = isValidUuid(mutation.entityId)
			? mutation.entityId
			: crypto.randomUUID();
		const [inserted] = await tx
			.insert(patients)
			.values({
				id: patientId,
				organizationId,
				fullName: String(newPatientPayload.fullName || "Без имени"),
				phone: newPatientPayload.phone
					? String(newPatientPayload.phone)
					: null,
				birthDate: newPatientPayload.birthDate
					? String(newPatientPayload.birthDate)
					: null,
				email: newPatientPayload.email
					? String(newPatientPayload.email)
					: null,
				notes: newPatientPayload.notes
					? String(newPatientPayload.notes)
					: null,
				administrativeProfile: newPatientPayload.administrativeProfile ?? null,
			})
			.returning();

		await SyncQueueManager.upsertEntityVector(
			tx,
			organizationId,
			"patient",
			mutation.entityId,
			mergeResult.updatedVector,
			mutation.mutationId,
		);

		return {
			status: "applied",
			mergedFields: mergeResult.changedFields,
			conflicts: [],
			entity: ensureEntityRecord(inserted),
		};
	}

	const merged = mergeResult.mergedEntity;
	const updateData: Record<string, unknown> = {
		updatedAt: new Date(),
	};

	if ("fullName" in merged) updateData.fullName = merged.fullName;
	if ("phone" in merged) updateData.phone = merged.phone;
	if ("birthDate" in merged) updateData.birthDate = merged.birthDate;
	if ("email" in merged) updateData.email = merged.email;
	if ("notes" in merged) updateData.notes = merged.notes;
	if ("administrativeProfile" in merged)
		updateData.administrativeProfile = merged.administrativeProfile;

	const [updated] = await tx
		.update(patients)
		.set(updateData)
		.where(
			and(
				eq(patients.organizationId, organizationId),
				eq(patients.id, mutation.entityId),
			),
		)
		.returning();

	await SyncQueueManager.upsertEntityVector(
		tx,
		organizationId,
		"patient",
		mutation.entityId,
		mergeResult.updatedVector,
		mutation.mutationId,
	);

	const status: SyncMutationStatus = mergeResult.hasConflicts
		? "conflict_resolved"
		: mergeResult.changedFields.length > 0
			? "merged"
			: "applied";

	return {
		status,
		mergedFields: mergeResult.changedFields,
		conflicts: mergeResult.conflicts,
		entity: ensureEntityRecord(updated || merged),
	};
}

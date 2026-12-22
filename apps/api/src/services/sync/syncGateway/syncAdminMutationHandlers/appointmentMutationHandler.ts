import crypto from "node:crypto";
import {
	type MutationVector,
	type SyncMutationEnvelope,
	type SyncMutationStatus,
} from "@dental/shared";
import { type SQL, and, eq, gt, lt, ne, notInArray, or, sql } from "drizzle-orm";
import { type TenantDb, onTenantTxCommit } from "../../../../db/rls.js";
import { appointments, syncEntityVectors } from "../../../../db/schema.js";
import {
	formatDateIsoInTimeZone,
	resolveClinicTimeZone,
} from "../../../../routes/payrollModules/payrollTypesAndQueries.js";
import { wsBroker } from "../../../websocketBroker.js";
import { SyncQueueManager } from "../syncQueueManager.js";
import {
	type EntityMutationHandlerResult,
	ensureEntityRecord,
	toEntityRecord,
} from "../types.js";
import {
	performFieldLevelCrdtMerge,
	resolveAppointmentStatusConflict,
} from "../syncConflictResolver.js";
import { insertClinicalTaskCompat, isValidUuid } from "./syncAdminMutationHelpers.js";

/**
 * S16-F2: обработчик записей на приём со слиянием CRDT и защитой от конфликтов
 * расписания, перенесён 1:1 из монолита syncAdministrativeHandlers.ts.
 */
export async function handleAppointmentMutation(
	tx: TenantDb,
	organizationId: string,
	mutation: SyncMutationEnvelope,
	clientId: string,
	authorUserId?: string,
): Promise<EntityMutationHandlerResult> {
	const serverAppointment = isValidUuid(mutation.entityId)
		? (
				await tx
					.select()
					.from(appointments)
					.where(
						and(
							eq(appointments.organizationId, organizationId),
							eq(appointments.id, mutation.entityId),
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
				eq(syncEntityVectors.entityKind, "appointment"),
				eq(syncEntityVectors.entityId, mutation.entityId),
			),
		)
		.limit(1);

	const serverVector = (vectorRow?.vectorJson as MutationVector) || {};

	const incomingStatus = mutation.payload.status
		? String(mutation.payload.status)
		: undefined;
	const existingStatus = serverAppointment?.status
		? String(serverAppointment.status)
		: undefined;

	const statusResolution = resolveAppointmentStatusConflict({
		incomingStatus,
		existingStatus,
		clientUpdatedAt: mutation.updatedAt,
		serverUpdatedAt:
			vectorRow?.updatedAt?.toISOString() ||
			serverAppointment?.createdAt?.toISOString() ||
			null,
	});

	const effectivePayload = {
		...mutation.payload,
		...(incomingStatus && incomingStatus !== statusResolution.effectiveStatus
			? { status: statusResolution.effectiveStatus }
			: {}),
	};

	const mergeResult = performFieldLevelCrdtMerge({
		entityKind: "appointment",
		entityId: mutation.entityId,
		serverEntity: toEntityRecord(serverAppointment),
		serverVector,
		clientPatch: effectivePayload,
		clientVector: mutation.mutationVector,
		clientUpdatedAt: mutation.updatedAt,
		serverUpdatedAt:
			vectorRow?.updatedAt?.toISOString() ||
			serverAppointment?.createdAt?.toISOString() ||
			null,
		clientId,
		authorUserId: authorUserId || mutation.authorUserId,
	});

	if (statusResolution.conflictDetail) {
		mergeResult.conflicts.push(statusResolution.conflictDetail);
		mergeResult.hasConflicts = true;
	}

	const detectAndFlagOverlap = async (params: {
		appointmentId: string;
		patientId: string | null;
		doctorUserId: string | null;
		chairId: string | null;
		status: string;
		startsAt: Date;
		endsAt: Date;
	}): Promise<{ hasScheduleConflict: boolean; conflictGroupId: string | null; isOverbooking: boolean }> => {
		if (params.status === "cancelled" || params.status === "no_show") {
			return { hasScheduleConflict: false, conflictGroupId: null, isOverbooking: false };
		}
		if (params.endsAt.getTime() <= params.startsAt.getTime()) {
			return { hasScheduleConflict: false, conflictGroupId: null, isOverbooking: false };
		}

		const clinicTimeZone = await resolveClinicTimeZone(tx, organizationId);
		const dateKey = formatDateIsoInTimeZone(params.startsAt, clinicTimeZone);
		const lockKeys: string[] = [];
		if (params.doctorUserId) lockKeys.push(`sync:sched:doc:${organizationId}:${params.doctorUserId}:${dateKey}`);
		if (params.chairId) lockKeys.push(`sync:sched:chair:${organizationId}:${params.chairId}:${dateKey}`);
		if (params.patientId) lockKeys.push(`sync:sched:pat:${organizationId}:${params.patientId}:${dateKey}`);
		lockKeys.sort();
		for (const lockKey of lockKeys) {
			await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);
		}

		const resourcePredicates: SQL[] = [];
		if (params.doctorUserId) resourcePredicates.push(eq(appointments.doctorUserId, params.doctorUserId));
		if (params.chairId) resourcePredicates.push(eq(appointments.chairId, params.chairId));
		if (params.patientId) resourcePredicates.push(eq(appointments.patientId, params.patientId));
		if (resourcePredicates.length === 0) {
			return { hasScheduleConflict: false, conflictGroupId: null, isOverbooking: false };
		}

		const overlapping = await tx
			.select({
				id: appointments.id,
				patientId: appointments.patientId,
				conflictGroupId: appointments.conflictGroupId,
			})
			.from(appointments)
			.where(
				and(
					eq(appointments.organizationId, organizationId),
					ne(appointments.id, params.appointmentId),
					notInArray(appointments.status, ["cancelled", "no_show"]),
					lt(appointments.startsAt, params.endsAt),
					gt(appointments.endsAt, params.startsAt),
					or(...resourcePredicates),
				),
			);

		if (overlapping.length === 0) {
			return { hasScheduleConflict: false, conflictGroupId: null, isOverbooking: false };
		}

		const conflictGroupId =
			overlapping.find((row) => row.conflictGroupId !== null)?.conflictGroupId ??
			crypto.randomUUID();

		for (const row of overlapping) {
			await tx
				.update(appointments)
				.set({
					hasScheduleConflict: true,
					conflictGroupId,
				})
				.where(
					and(
						eq(appointments.organizationId, organizationId),
						eq(appointments.id, row.id),
					),
				);
		}

		const taskPatientId =
			params.patientId ??
			overlapping.find((row) => isValidUuid(row.patientId))?.patientId ??
			null;
		if (taskPatientId) {
			await insertClinicalTaskCompat(tx, {
				organizationId,
				patientId: taskPatientId,
				assignedDoctorId: params.doctorUserId,
				taskType: "schedule_overlap_conflict",
				status: "pending",
				title: "Конфликт расписания после офлайн-синхронизации",
				description: `Обнаружено пересечение слота ${params.startsAt.toISOString()} — ${params.endsAt.toISOString()} (группа ${conflictGroupId}). Необходимо перенести одного из пациентов без потери записи.`,
			});
		}

		mergeResult.conflicts.push({
			field: "schedule_slot",
			clientValue: `${params.startsAt.toISOString()}..${params.endsAt.toISOString()}`,
			serverValue: overlapping.map((o) => o.id),
			resolvedValue: { conflictGroupId, hasScheduleConflict: true },
			strategy: "status_priority",
			winner: "merged",
			reason: "Schedule slot overlap detected during offline sync; preserved both appointments with conflict flag and created coordinator task",
		});
		mergeResult.hasConflicts = true;

		onTenantTxCommit(() => {
			wsBroker.broadcastToOrganization(organizationId, {
				type: "SCHEDULE_OVERLAP_CONFLICT",
				payload: {
					organizationId,
					appointmentId: params.appointmentId,
					conflictGroupId,
					overlappingAppointmentIds: overlapping.map((o) => o.id),
					doctorUserId: params.doctorUserId,
					chairId: params.chairId,
					startsAt: params.startsAt.toISOString(),
					endsAt: params.endsAt.toISOString(),
				},
			});
		});

		return { hasScheduleConflict: true, conflictGroupId, isOverbooking: true };
	};

	if (!serverAppointment) {
		const p = mergeResult.mergedEntity;
		const startsAt = p.startsAt ? new Date(String(p.startsAt)) : new Date();
		const endsAt = p.endsAt
			? new Date(String(p.endsAt))
			: new Date(startsAt.getTime() + 30 * 60000);

		const validStatuses = new Set([
			"planned",
			"confirmed",
			"arrived",
			"in_treatment",
			"completed",
			"cancelled",
			"no_show",
		]);
		const rawStatus = String(p.status || "planned");
		const appointmentState = (
			validStatuses.has(rawStatus) ? rawStatus : "planned"
		) as
			| "planned"
			| "confirmed"
			| "arrived"
			| "in_treatment"
			| "completed"
			| "cancelled"
			| "no_show";

		const appointmentId = isValidUuid(mutation.entityId)
			? mutation.entityId
			: crypto.randomUUID();
		const patientId = isValidUuid(p.patientId) ? String(p.patientId) : null;
		const doctorUserId = isValidUuid(p.doctorUserId) ? String(p.doctorUserId) : null;
		const chairId = isValidUuid(p.chairId) ? String(p.chairId) : null;

		const overlapState = await detectAndFlagOverlap({
			appointmentId,
			patientId,
			doctorUserId,
			chairId,
			status: appointmentState,
			startsAt,
			endsAt,
		});

		const [inserted] = await tx
			.insert(appointments)
			.values({
				id: appointmentId,
				organizationId,
				patientId,
				doctorUserId,
				assistantUserId: isValidUuid(p.assistantUserId) ? String(p.assistantUserId) : null,
				chairId,
				status: appointmentState,
				startsAt,
				endsAt,
				reason: p.reason ? String(p.reason) : null,
				comment: p.comment ? String(p.comment) : null,
				isOverbooking: Boolean(p.isOverbooking) || overlapState.isOverbooking,
				hasScheduleConflict: overlapState.hasScheduleConflict,
				conflictGroupId: overlapState.conflictGroupId,
			})
			.returning();

		await SyncQueueManager.upsertEntityVector(
			tx,
			organizationId,
			"appointment",
			mutation.entityId,
			mergeResult.updatedVector,
			mutation.mutationId,
		);

		return {
			status: overlapState.hasScheduleConflict ? "conflict_resolved" : "applied",
			mergedFields: mergeResult.changedFields,
			conflicts: mergeResult.conflicts,
			entity: ensureEntityRecord(inserted),
		};
	}

	const merged = mergeResult.mergedEntity;
	const updateData: Record<string, unknown> = {
		updatedAt: new Date(),
	};
	const nextPatientId =
		"patientId" in merged
			? isValidUuid(merged.patientId)
				? String(merged.patientId)
				: null
			: serverAppointment.patientId;
	const nextDoctorId =
		"doctorUserId" in merged
			? isValidUuid(merged.doctorUserId)
				? String(merged.doctorUserId)
				: null
			: serverAppointment.doctorUserId;
	const nextChairId =
		"chairId" in merged
			? isValidUuid(merged.chairId)
				? String(merged.chairId)
				: null
			: serverAppointment.chairId;
	const rawStat =
		"status" in merged && merged.status
			? String(merged.status)
			: String(serverAppointment.status);
	const nextStatus = (
		[
			"planned",
			"confirmed",
			"arrived",
			"in_treatment",
			"completed",
			"cancelled",
			"no_show",
		].includes(rawStat)
			? rawStat
			: "planned"
	) as "planned";
	const nextStartsAt =
		"startsAt" in merged && merged.startsAt
			? new Date(String(merged.startsAt))
			: serverAppointment.startsAt;
	const nextEndsAt =
		"endsAt" in merged && merged.endsAt
			? new Date(String(merged.endsAt))
			: serverAppointment.endsAt;

	const overlapState = await detectAndFlagOverlap({
		appointmentId: serverAppointment.id,
		patientId: nextPatientId,
		doctorUserId: nextDoctorId,
		chairId: nextChairId,
		status: nextStatus,
		startsAt: nextStartsAt,
		endsAt: nextEndsAt,
	});

	if ("patientId" in merged) updateData.patientId = nextPatientId;
	if ("doctorUserId" in merged) updateData.doctorUserId = nextDoctorId;
	if ("chairId" in merged) updateData.chairId = nextChairId;
	if ("status" in merged && merged.status) updateData.status = nextStatus;
	if ("startsAt" in merged && merged.startsAt) updateData.startsAt = nextStartsAt;
	if ("endsAt" in merged && merged.endsAt) updateData.endsAt = nextEndsAt;
	if ("reason" in merged)
		updateData.reason = merged.reason ? String(merged.reason) : null;
	if ("comment" in merged)
		updateData.comment = merged.comment ? String(merged.comment) : null;
	if (overlapState.hasScheduleConflict) {
		updateData.hasScheduleConflict = true;
		updateData.conflictGroupId = overlapState.conflictGroupId;
		updateData.isOverbooking = true;
	}

	const [updated] = await tx
		.update(appointments)
		.set(updateData)
		.where(
			and(
				eq(appointments.organizationId, organizationId),
				eq(appointments.id, mutation.entityId),
			),
		)
		.returning();

	await SyncQueueManager.upsertEntityVector(
		tx,
		organizationId,
		"appointment",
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

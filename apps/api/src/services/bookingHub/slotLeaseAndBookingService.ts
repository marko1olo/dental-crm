import crypto from "node:crypto";
import {
	type BookingChannelCode,
	type BookingSlotAlternative,
	type BookingWebhookPayload,
} from "@dental/shared";
import { and, asc, eq, gte, gt, lt, ne, notInArray, or } from "drizzle-orm";
import { acquireCanonicalScheduleAdvisoryLocks } from "../../db/appointmentsQueryModules/scheduleReservationLockHelpers.js";
import { withTenantReadCtx, withTenantWriteCtx, type TenantDb } from "../../db/rls.js";
import {
	appointments,
	bookingChannelConnections,
	externalBookingLinks,
	scheduleSlotLeases,
} from "../../db/schema.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { resolveOperationalVaultSecret } from "../settings/clinicSecretVaultService.js";
import { TaskQueueService } from "../tasks/TaskQueueService.js";
import {
	getBookingChannelAdapter,
	resolvePatientLinkInTx,
} from "./bookingChannelAdapter.js";

const logger = createApiLogger("slotLeaseAndBookingService");

const TERMINAL_APPOINTMENT_STATUSES = ["cancelled", "no_show"] as const;

export interface SlotLeaseConflictResult {
	ok: false;
	reason: "appointment_conflict" | "lease_conflict";
	nearestAlternativeSlots: BookingSlotAlternative[];
}

export interface SlotLeaseAcquiredResult {
	ok: true;
	leaseId: string;
	leaseToken: string;
}

export type AcquireSlotLeaseOutcome =
	| SlotLeaseAcquiredResult
	| SlotLeaseConflictResult;

export function computeAttributedCommissionKopecks(
	commissionModel: "none" | "fixed_per_visit" | "percent_first_visit",
	commissionValue: number,
	payload: BookingWebhookPayload,
): number {
	if (payload.firstVisitCommissionKopecks !== undefined) {
		return payload.firstVisitCommissionKopecks;
	}
	if (commissionModel === "fixed_per_visit") {
		return Math.max(0, Math.trunc(commissionValue));
	}
	if (commissionModel === "percent_first_visit") {
		const baseKopecks = BigInt(Math.max(0, payload.serviceTotalKopecks ?? 0));
		const rawBps = BigInt(Math.max(0, Math.trunc(commissionValue)));
		const bps = rawBps > 10_000n ? 10_000n : rawBps;
		return Number((baseKopecks * bps + 5_000n) / 10_000n);
	}
	return 0;
}

export async function findNearestAlternativeSlotsInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		doctorUserId: string;
		chairId: string | null;
		requestedStart: Date;
		durationMs: number;
		limit?: number;
	},
): Promise<BookingSlotAlternative[]> {
	const horizonEnd = new Date(params.requestedStart.getTime() + 24 * 60 * 60_000);
	const now = new Date();
	const stepMs = 30 * 60_000;
	const maxAlternatives = params.limit ?? 4;

	const conflictFilter = params.chairId
		? or(
				eq(appointments.doctorUserId, params.doctorUserId),
				eq(appointments.chairId, params.chairId),
			)
		: eq(appointments.doctorUserId, params.doctorUserId);

	const busyAppointments = await tx
		.select({
			startsAt: appointments.startsAt,
			endsAt: appointments.endsAt,
		})
		.from(appointments)
		.where(
			and(
				eq(appointments.organizationId, params.organizationId),
				conflictFilter,
				notInArray(appointments.status, [...TERMINAL_APPOINTMENT_STATUSES]),
				lt(appointments.startsAt, horizonEnd),
				gt(appointments.endsAt, params.requestedStart),
			),
		)
		.orderBy(asc(appointments.startsAt));

	const leaseFilter = params.chairId
		? or(
				eq(scheduleSlotLeases.doctorUserId, params.doctorUserId),
				eq(scheduleSlotLeases.chairId, params.chairId),
			)
		: eq(scheduleSlotLeases.doctorUserId, params.doctorUserId);

	const activeLeases = await tx
		.select({
			startsAt: scheduleSlotLeases.startsAt,
			endsAt: scheduleSlotLeases.endsAt,
		})
		.from(scheduleSlotLeases)
		.where(
			and(
				eq(scheduleSlotLeases.organizationId, params.organizationId),
				leaseFilter,
				gt(scheduleSlotLeases.expiresAt, now),
				lt(scheduleSlotLeases.startsAt, horizonEnd),
				gt(scheduleSlotLeases.endsAt, params.requestedStart),
			),
		);

	const busyWindows = [...busyAppointments, ...activeLeases];
	const alternatives: BookingSlotAlternative[] = [];

	for (
		let candidateMs = params.requestedStart.getTime() + stepMs;
		candidateMs + params.durationMs <= horizonEnd.getTime() &&
		alternatives.length < maxAlternatives;
		candidateMs += stepMs
	) {
		const candidateStart = new Date(candidateMs);
		const candidateEnd = new Date(candidateMs + params.durationMs);
		const overlaps = busyWindows.some(
			(w) => w.startsAt < candidateEnd && w.endsAt > candidateStart,
		);
		if (!overlaps) {
			alternatives.push({
				startsAt: candidateStart.toISOString(),
				endsAt: candidateEnd.toISOString(),
				doctorUserId: params.doctorUserId,
				chairId: params.chairId,
			});
		}
	}

	return alternatives;
}

/**
 * 2-фазный захват слота под `pg_advisory_xact_lock(orgId, doctor/chair)`
 * с проверкой занятости `appointments` и активных `schedule_slot_leases`.
 */
export async function acquireSlotLeaseInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		doctorUserId: string;
		chairId: string | null;
		startsAt: Date;
		endsAt: Date;
		holderSessionId: string;
		excludeAppointmentId?: string;
	},
): Promise<AcquireSlotLeaseOutcome> {
	await acquireCanonicalScheduleAdvisoryLocks(tx, params.organizationId, {
		chairId: params.chairId,
		doctorUserId: params.doctorUserId,
	});

	const now = new Date();
	const apptResourceFilter = params.chairId
		? or(
				eq(appointments.doctorUserId, params.doctorUserId),
				eq(appointments.chairId, params.chairId),
			)
		: eq(appointments.doctorUserId, params.doctorUserId);

	const apptConditions = [
		eq(appointments.organizationId, params.organizationId),
		apptResourceFilter,
		notInArray(appointments.status, [...TERMINAL_APPOINTMENT_STATUSES]),
		lt(appointments.startsAt, params.endsAt),
		gt(appointments.endsAt, params.startsAt),
	];
	if (params.excludeAppointmentId) {
		apptConditions.push(ne(appointments.id, params.excludeAppointmentId));
	}

	const [apptConflict] = await tx
		.select({ id: appointments.id })
		.from(appointments)
		.where(and(...apptConditions))
		.limit(1);

	const durationMs = Math.max(
		15 * 60_000,
		params.endsAt.getTime() - params.startsAt.getTime(),
	);

	if (apptConflict) {
		const nearestAlternativeSlots = await findNearestAlternativeSlotsInTx(tx, {
			organizationId: params.organizationId,
			doctorUserId: params.doctorUserId,
			chairId: params.chairId,
			requestedStart: params.startsAt,
			durationMs,
		});
		return {
			ok: false,
			reason: "appointment_conflict",
			nearestAlternativeSlots,
		};
	}

	const leaseResourceFilter = params.chairId
		? or(
				eq(scheduleSlotLeases.doctorUserId, params.doctorUserId),
				eq(scheduleSlotLeases.chairId, params.chairId),
			)
		: eq(scheduleSlotLeases.doctorUserId, params.doctorUserId);

	const [leaseConflict] = await tx
		.select({ id: scheduleSlotLeases.id })
		.from(scheduleSlotLeases)
		.where(
			and(
				eq(scheduleSlotLeases.organizationId, params.organizationId),
				leaseResourceFilter,
				gt(scheduleSlotLeases.expiresAt, now),
				lt(scheduleSlotLeases.startsAt, params.endsAt),
				gt(scheduleSlotLeases.endsAt, params.startsAt),
			),
		)
		.limit(1);

	if (leaseConflict) {
		const nearestAlternativeSlots = await findNearestAlternativeSlotsInTx(tx, {
			organizationId: params.organizationId,
			doctorUserId: params.doctorUserId,
			chairId: params.chairId,
			requestedStart: params.startsAt,
			durationMs,
		});
		return {
			ok: false,
			reason: "lease_conflict",
			nearestAlternativeSlots,
		};
	}

	const leaseToken = `bh-${crypto.randomUUID()}`;
	const [lease] = await tx
		.insert(scheduleSlotLeases)
		.values({
			organizationId: params.organizationId,
			chairId: params.chairId,
			doctorUserId: params.doctorUserId,
			startsAt: params.startsAt,
			endsAt: params.endsAt,
			leaseToken,
			holderSessionId: params.holderSessionId,
			source: "booking_hub",
			expiresAt: new Date(now.getTime() + 90_000),
		})
		.returning({ id: scheduleSlotLeases.id });

	if (!lease) {
		throw new Error("Не удалось зафиксировать блокировку слота");
	}

	return {
		ok: true,
		leaseId: lease.id,
		leaseToken,
	};
}

export type UnifiedBookingWebhookOutcome =
	| {
			kind: "created";
			appointmentId: string;
			externalBookingLinkId: string;
			patientId: string;
			needsProfileCompletion: boolean;
			attributedCommissionKopecks: number;
	  }
	| {
			kind: "deduplicated";
			appointmentId: string;
			externalBookingLinkId: string;
			lastSyncedStatus: string | null;
	  }
	| {
			kind: "cancelled";
			appointmentId: string;
			externalBookingLinkId: string;
	  }
	| {
			kind: "rescheduled";
			appointmentId: string;
			externalBookingLinkId: string;
	  }
	| {
			kind: "not_found";
			message: string;
	  }
	| {
			kind: "conflict";
			nearestAlternativeSlots: BookingSlotAlternative[];
	  };

export async function processUnifiedBookingWebhookInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		channelCode: BookingChannelCode;
		connection: {
			id: string;
			commissionModel: "none" | "fixed_per_visit" | "percent_first_visit";
			commissionValue: number;
		};
		payload: BookingWebhookPayload;
	},
): Promise<UnifiedBookingWebhookOutcome> {
	const { organizationId, channelCode, payload } = params;

	const [existingLink] = await tx
		.select()
		.from(externalBookingLinks)
		.where(
			and(
				eq(externalBookingLinks.organizationId, organizationId),
				eq(externalBookingLinks.channelCode, channelCode),
				eq(externalBookingLinks.externalBookingId, payload.externalBookingId),
			),
		)
		.limit(1);

	if (payload.action === "cancel") {
		if (!existingLink) {
			return {
				kind: "not_found",
				message: "Связанная запись агрегатора для отмены не найдена",
			};
		}
		await tx
			.update(appointments)
			.set({ status: "cancelled", updatedAt: new Date() })
			.where(
				and(
					eq(appointments.id, existingLink.appointmentId),
					eq(appointments.organizationId, organizationId),
				),
			);
		await tx
			.update(externalBookingLinks)
			.set({ lastSyncedStatus: "cancelled", updatedAt: new Date() })
			.where(eq(externalBookingLinks.id, existingLink.id));
		return {
			kind: "cancelled",
			appointmentId: existingLink.appointmentId,
			externalBookingLinkId: existingLink.id,
		};
	}

	const startsAt = new Date(payload.startsAt);
	const endsAt = new Date(payload.endsAt);
	const chairId = payload.chairId ?? null;

	if (payload.action === "reschedule") {
		if (!existingLink) {
			return {
				kind: "not_found",
				message: "Связанная запись агрегатора для переноса не найдена",
			};
		}
		const lease = await acquireSlotLeaseInTx(tx, {
			organizationId,
			doctorUserId: payload.doctorUserId,
			chairId,
			startsAt,
			endsAt,
			holderSessionId: `${channelCode}:${payload.externalBookingId}`,
			excludeAppointmentId: existingLink.appointmentId,
		});
		if (!lease.ok) {
			return {
				kind: "conflict",
				nearestAlternativeSlots: lease.nearestAlternativeSlots,
			};
		}
		await tx
			.update(appointments)
			.set({
				doctorUserId: payload.doctorUserId,
				chairId,
				startsAt,
				endsAt,
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(appointments.id, existingLink.appointmentId),
					eq(appointments.organizationId, organizationId),
				),
			);
		await tx
			.delete(scheduleSlotLeases)
			.where(eq(scheduleSlotLeases.id, lease.leaseId));
		await tx
			.update(externalBookingLinks)
			.set({ lastSyncedStatus: "rescheduled", updatedAt: new Date() })
			.where(eq(externalBookingLinks.id, existingLink.id));
		return {
			kind: "rescheduled",
			appointmentId: existingLink.appointmentId,
			externalBookingLinkId: existingLink.id,
		};
	}

	if (existingLink) {
		return {
			kind: "deduplicated",
			appointmentId: existingLink.appointmentId,
			externalBookingLinkId: existingLink.id,
			lastSyncedStatus: existingLink.lastSyncedStatus,
		};
	}

	const lease = await acquireSlotLeaseInTx(tx, {
		organizationId,
		doctorUserId: payload.doctorUserId,
		chairId,
		startsAt,
		endsAt,
		holderSessionId: `${channelCode}:${payload.externalBookingId}`,
	});
	if (!lease.ok) {
		return {
			kind: "conflict",
			nearestAlternativeSlots: lease.nearestAlternativeSlots,
		};
	}

	const patientLink = await resolvePatientLinkInTx(
		tx,
		organizationId,
		payload.patient,
	);

	const [createdAppt] = await tx
		.insert(appointments)
		.values({
			organizationId,
			patientId: patientLink.patientId,
			doctorUserId: payload.doctorUserId,
			chairId,
			status: "planned",
			startsAt,
			endsAt,
			reason: payload.reason ?? "Запись через внешний канал",
			comment: `Канал записи: ${channelCode} (${payload.externalBookingId})`,
		})
		.returning({ id: appointments.id });

	if (!createdAppt) {
		throw new Error("Не удалось создать приём по вебхуку агрегатора");
	}

	// Слот занят подтверждённой записью — освобождаем переходный lease
	await tx
		.delete(scheduleSlotLeases)
		.where(eq(scheduleSlotLeases.id, lease.leaseId));

	const attributedCommissionKopecks = computeAttributedCommissionKopecks(
		params.connection.commissionModel,
		params.connection.commissionValue,
		payload,
	);

	const [link] = await tx
		.insert(externalBookingLinks)
		.values({
			organizationId,
			channelCode,
			externalBookingId: payload.externalBookingId,
			appointmentId: createdAppt.id,
			attributedCommissionKopecks: BigInt(attributedCommissionKopecks),
			lastSyncedStatus: "booked",
		})
		.returning({ id: externalBookingLinks.id });

	if (!link) {
		throw new Error("Не удалось сохранить связь external_booking_links");
	}

	await tx
		.update(bookingChannelConnections)
		.set({ lastSyncAt: new Date(), lastError: null, updatedAt: new Date() })
		.where(eq(bookingChannelConnections.id, params.connection.id));

	return {
		kind: "created",
		appointmentId: createdAppt.id,
		externalBookingLinkId: link.id,
		patientId: patientLink.patientId,
		needsProfileCompletion: patientLink.needsProfileCompletion,
		attributedCommissionKopecks,
	};
}

export interface PushSlotDeltaPayload {
	appointmentId: string;
	doctorUserId: string | null;
	chairId: string | null;
	startsAt: string;
	endsAt: string;
	event: "booked" | "cancelled" | "rescheduled";
}

export async function enqueuePushSlotDelta(
	organizationId: string,
	payload: PushSlotDeltaPayload,
): Promise<void> {
	const debounceBucket = Math.floor(Date.now() / 5_000);
	const idempotencyKey = `slot-delta:${organizationId}:${payload.appointmentId}:${payload.event}:${debounceBucket}`;
	try {
		await TaskQueueService.enqueue({
			organizationId,
			queueName: "booking_hub",
			taskName: "booking_hub.push_slot_delta",
			payload: {
				appointmentId: payload.appointmentId,
				doctorUserId: payload.doctorUserId,
				chairId: payload.chairId,
				startsAt: payload.startsAt,
				endsAt: payload.endsAt,
				event: payload.event,
			},
			scheduledFor: new Date(Date.now() + 1_500),
			idempotencyKey,
		});
	} catch (error) {
		logger.warn(
			{ err: safeLogError(error), organizationId, appointmentId: payload.appointmentId },
			"[bookingHub] Не удалось поставить дельту расписания в TaskQueueService",
		);
	}
}

let bookingHubHandlersRegistered = false;

export function registerBookingHubTaskHandlers(): void {
	if (bookingHubHandlersRegistered) return;
	bookingHubHandlersRegistered = true;

	TaskQueueService.registerHandler("booking_hub.push_slot_delta", async ({ job }) => {
		const orgId = job.organizationId;
		if (!orgId) return { skipped: true, reason: "missing_organization_id" };

		const raw = job.payload;
		if (typeof raw !== "object" || raw === null) {
			return { skipped: true, reason: "invalid_payload" };
		}

		const appointmentId =
			typeof raw.appointmentId === "string" ? raw.appointmentId : "";
		const startsAt = typeof raw.startsAt === "string" ? raw.startsAt : "";
		const endsAt = typeof raw.endsAt === "string" ? raw.endsAt : "";
		const doctorUserId =
			typeof raw.doctorUserId === "string" ? raw.doctorUserId : null;
		const chairId = typeof raw.chairId === "string" ? raw.chairId : null;
		const eventVal =
			raw.event === "booked" ||
			raw.event === "cancelled" ||
			raw.event === "rescheduled"
				? raw.event
				: "booked";

		const connections = await withTenantReadCtx(orgId, async (tx) => {
			const rows = await tx
				.select()
				.from(bookingChannelConnections)
				.where(
					and(
						eq(bookingChannelConnections.organizationId, orgId),
						eq(bookingChannelConnections.isEnabled, true),
					),
				);
			const secretsByConnection = new Map<string, string | null>();
			for (const conn of rows) {
				if (!conn.secretVaultKey) {
					secretsByConnection.set(conn.id, null);
					continue;
				}
				const resolved = await resolveOperationalVaultSecret(
					orgId,
					conn.secretVaultKey,
					{ branchId: conn.clinicId, tx },
				);
				secretsByConnection.set(conn.id, resolved?.plaintext ?? null);
			}
			return { rows, secretsByConnection };
		});

		const results: Array<{ channelCode: BookingChannelCode; ok: boolean }> = [];
		for (const conn of connections.rows) {
			const adapter = getBookingChannelAdapter(conn.channelCode);
			// Дельта расписания отправляется через CircuitBreaker вне PG-транзакции
			const callbackUrl =
				conn.lastError && conn.lastError.startsWith("url:")
					? conn.lastError.slice(4)
					: null;
			if (!callbackUrl) {
				await withTenantWriteCtx(orgId, async (tx) => {
					await tx
						.update(bookingChannelConnections)
						.set({ lastSyncAt: new Date(), updatedAt: new Date() })
						.where(eq(bookingChannelConnections.id, conn.id));
				});
				results.push({ channelCode: conn.channelCode, ok: true });
				continue;
			}
			const pushOutcome = await adapter.pushSlotDelta({
				externalClinicId: conn.externalClinicId,
				webhookUrl: callbackUrl,
				secret: connections.secretsByConnection.get(conn.id) ?? null,
				appointmentId,
				doctorUserId,
				chairId,
				startsAt,
				endsAt,
				event: eventVal,
			});
			await withTenantWriteCtx(orgId, async (tx) => {
				await tx
					.update(bookingChannelConnections)
					.set({
						lastSyncAt: pushOutcome.ok ? new Date() : conn.lastSyncAt,
						lastError: pushOutcome.ok ? null : pushOutcome.errorMessage,
						updatedAt: new Date(),
					})
					.where(eq(bookingChannelConnections.id, conn.id));
			});
			results.push({ channelCode: conn.channelCode, ok: pushOutcome.ok });
		}

		return { dispatched: results.length, results };
	});
}

export async function collectDoctorBusySlotsInTx(
	tx: TenantDb,
	organizationId: string,
	horizonDays: number,
): Promise<
	Array<{
		doctorUserId: string;
		chairId: string | null;
		startsAt: string;
		endsAt: string;
		status: "free" | "busy";
	}>
> {
	const now = new Date();
	const horizonEnd = new Date(now.getTime() + horizonDays * 24 * 60 * 60_000);
	const rows = await tx
		.select({
			doctorUserId: appointments.doctorUserId,
			chairId: appointments.chairId,
			startsAt: appointments.startsAt,
			endsAt: appointments.endsAt,
		})
		.from(appointments)
		.where(
			and(
				eq(appointments.organizationId, organizationId),
				notInArray(appointments.status, [...TERMINAL_APPOINTMENT_STATUSES]),
				gte(appointments.endsAt, now),
				lt(appointments.startsAt, horizonEnd),
			),
		)
		.orderBy(asc(appointments.startsAt));

	const out: Array<{
		doctorUserId: string;
		chairId: string | null;
		startsAt: string;
		endsAt: string;
		status: "free" | "busy";
	}> = [];
	for (const row of rows) {
		if (!row.doctorUserId) continue;
		out.push({
			doctorUserId: row.doctorUserId,
			chairId: row.chairId,
			startsAt: row.startsAt.toISOString(),
			endsAt: row.endsAt.toISOString(),
			status: "busy",
		});
	}
	return out;
}

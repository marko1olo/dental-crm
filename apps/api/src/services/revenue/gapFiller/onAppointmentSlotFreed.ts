/**
 * onAppointmentSlotFreed.ts — Единый триггер Smart Gap-Filler при освобождении окна расписания.
 *
 * Вызывается из всех 3 точек отмены / неявки:
 *  1. CRM мутации (`appointmentsMutationRoutes.ts`)
 *  2. Публичные действия пациента `/api/p/:code` (`publicAppointmentActions.ts`)
 *  3. Омниканальный бот переноса/отмены (`ServiceReminderPlugin.ts`)
 *
 * Гарантирует:
 *  - Гард перехода: только `planned | confirmed` -> `cancelled | no_show`
 *  - Проверку kill-switch (`DENTE_AUTOPILOT_GLOBAL_KILL` и `autopilot.master_enabled`)
 *  - Учёт `clinics.timezone`, горизонта окна (future..14d), длительности (>=15 мин)
 *  - Исключение самого отменившего пациента и проверку перекрытия/блокировки слота
 *  - Ранжирование через `waitlistMatching.ts` / `triggerSmartGapFiller`
 *  - Постановку задачи строго через `onTenantTxCommit` / вне открытой TX БД
 */

import { and, eq, gt, inArray, lt, ne } from "drizzle-orm";
import { findConflictingTimeReservation } from "../../../db/appointmentsQueryModules/scheduleReservationLockHelpers.js";
import { onTenantTxCommit, runDetachedInTenantCtx, withTenantReadCtx, withTenantWriteCtx } from "../../../db/rls.js";
import { appointments } from "../../../db/schema.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import {
	isAutopilotMasterEnabled,
	isGlobalAutopilotKillSwitchActive,
} from "../../communications/dispatcher.js";
import { triggerSmartGapFiller, type GapFillerAlert } from "../../daemons/smartGapFillerService.js";
import { clinicTimeZone, DEFAULT_CLINIC_TIME_ZONE } from "../../reports/managerReports/timezone.js";
import { TaskQueueService } from "../../tasks/TaskQueueService.js";
import { wsBroker } from "../../websocketBroker.js";
import { createOrGetWaitlistOfferInTx } from "./gapFillerWaveService.js";

const logger = createApiLogger("onAppointmentSlotFreed");

const ELIGIBLE_PREVIOUS_STATUSES = new Set(["planned", "confirmed"]);
const ELIGIBLE_NEXT_STATUSES = new Set(["cancelled", "no_show"]);
const MIN_SLOT_DURATION_MINUTES = 15;
const MAX_HORIZON_DAYS = 14;

export type SlotFreedSource = "crm_mutation" | "public_action" | "bot_reschedule";

export interface OnAppointmentSlotFreedInput {
	readonly organizationId: string;
	readonly appointmentId: string;
	readonly previousStatus: string;
	readonly nextStatus: string;
	readonly source: SlotFreedSource;
	readonly now?: Date | undefined;
}

export interface OnAppointmentSlotFreedResult {
	readonly triggered: boolean;
	readonly reason?: string | undefined;
	readonly alert?: GapFillerAlert | null | undefined;
	readonly jobId?: string | undefined;
}

export function isEligibleSlotFreedTransition(
	previousStatus: string,
	nextStatus: string,
): boolean {
	return (
		ELIGIBLE_PREVIOUS_STATUSES.has(previousStatus) &&
		ELIGIBLE_NEXT_STATUSES.has(nextStatus)
	);
}

/**
 * Выполняет полную проверку гардов, подбор кандидатов и постановку фоновой волны
 * строго ВНЕ транзакции отмены приёма.
 */
export async function runAppointmentSlotFreed(
	input: OnAppointmentSlotFreedInput,
): Promise<OnAppointmentSlotFreedResult> {
	if (!isEligibleSlotFreedTransition(input.previousStatus, input.nextStatus)) {
		return { triggered: false, reason: "invalid_status_transition" };
	}

	if (isGlobalAutopilotKillSwitchActive()) {
		return { triggered: false, reason: "kill_switch_active" };
	}

	const now = input.now ?? new Date();
	const horizonEnd = new Date(now.getTime() + MAX_HORIZON_DAYS * 24 * 60 * 60_000);

	try {
		const masterEnabled = await isAutopilotMasterEnabled(input.organizationId);
		if (!masterEnabled) {
			return { triggered: false, reason: "autopilot_disabled" };
		}

		const guardCheck = await withTenantReadCtx(input.organizationId, async (tx) => {
			const [appt] = await tx
				.select({
					id: appointments.id,
					patientId: appointments.patientId,
					doctorUserId: appointments.doctorUserId,
					chairId: appointments.chairId,
					startsAt: appointments.startsAt,
					endsAt: appointments.endsAt,
					status: appointments.status,
				})
				.from(appointments)
				.where(
					and(
						eq(appointments.organizationId, input.organizationId),
						eq(appointments.id, input.appointmentId),
					),
				)
				.limit(1);

			if (!appt) {
				return { ok: false as const, reason: "appointment_not_found" };
			}

			if (!ELIGIBLE_NEXT_STATUSES.has(appt.status)) {
				return { ok: false as const, reason: "appointment_not_cancelled" };
			}

			if (appt.startsAt <= now) {
				return { ok: false as const, reason: "slot_in_past" };
			}

			if (appt.startsAt > horizonEnd) {
				return { ok: false as const, reason: "slot_beyond_horizon" };
			}

			const durationMinutes = Math.round(
				(appt.endsAt.getTime() - appt.startsAt.getTime()) / 60_000,
			);
			if (durationMinutes < MIN_SLOT_DURATION_MINUTES) {
				return { ok: false as const, reason: "slot_too_short" };
			}

			// Проверяем, не занят ли этот же слот у врача другим активным приёмом
			if (appt.doctorUserId) {
				const [overlapping] = await tx
					.select({ id: appointments.id })
					.from(appointments)
					.where(
						and(
							eq(appointments.organizationId, input.organizationId),
							eq(appointments.doctorUserId, appt.doctorUserId),
							ne(appointments.id, appt.id),
							inArray(appointments.status, ["planned", "confirmed", "arrived", "in_treatment"]),
							lt(appointments.startsAt, appt.endsAt),
							gt(appointments.endsAt, appt.startsAt),
						),
					)
					.limit(1);

				if (overlapping) {
					return { ok: false as const, reason: "slot_overlapping_active_appointment" };
				}
			}

			const tz = (await clinicTimeZone(input.organizationId, tx)) || DEFAULT_CLINIC_TIME_ZONE;

			// Проверяем технологические блокировки времени в сетке строго для этого кресла/времени
			const reservationConflict = await findConflictingTimeReservation(
				tx,
				input.organizationId,
				{
					startsAt: appt.startsAt,
					endsAt: appt.endsAt,
					chairId: appt.chairId,
					timeZone: tz,
				},
			);
			if (reservationConflict) {
				return { ok: false as const, reason: "slot_locked_by_reservation" };
			}

			return {
				ok: true as const,
				timezone: tz,
				patientId: appt.patientId,
				doctorUserId: appt.doctorUserId,
				chairId: appt.chairId,
				startsAt: appt.startsAt,
				endsAt: appt.endsAt,
			};
		});

		if (!guardCheck.ok) {
			return { triggered: false, reason: guardCheck.reason };
		}

		const alert = await triggerSmartGapFiller(input.appointmentId, {
			organizationId: input.organizationId,
			timezone: guardCheck.timezone,
			excludePatientId: guardCheck.patientId ?? undefined,
		});

		if (!alert || alert.candidates.length === 0) {
			return { triggered: false, reason: "no_waitlist_candidates", alert };
		}

		const offer = await withTenantWriteCtx(input.organizationId, (tx) =>
			createOrGetWaitlistOfferInTx(tx, {
				organizationId: input.organizationId,
				sourceAppointmentId: input.appointmentId,
				cancelledPatientId: guardCheck.patientId ?? null,
				doctorUserId: guardCheck.doctorUserId ?? null,
				chairId: guardCheck.chairId ?? null,
				slotStartsAt: guardCheck.startsAt,
				slotEndsAt: guardCheck.endsAt,
				sourceTrigger:
					input.nextStatus === "no_show" ? "no_show_same_day" : input.source,
				now,
			}),
		);

		let enqueuedJobId: string | undefined;
		try {
			const enq = await TaskQueueService.enqueue({
				organizationId: input.organizationId,
				queueName: "revenue_autopilot",
				taskName: "revenue.gap_filler_wave",
				payload: {
					offerId: offer.id,
					appointmentId: input.appointmentId,
					slotStartsAt: alert.slotStartsAt,
					slotEndsAt: alert.slotEndsAt,
					doctorId: alert.doctorId,
					source: input.source,
					candidatesCount: alert.candidates.length,
				},
				idempotencyKey: `gap_filler_wave:${input.organizationId}:${input.appointmentId}`,
			});
			enqueuedJobId = enq.id;
		} catch (jobErr: unknown) {
			logger.warn(
				{ err: safeLogError(jobErr), organizationId: input.organizationId, appointmentId: input.appointmentId },
				"[onAppointmentSlotFreed] Failed to enqueue background gap_filler_wave job",
			);
		}

		wsBroker.broadcastToOrganization(input.organizationId, {
			type: "HOT_SLOT_FREED",
			payload: alert,
		});

		return {
			triggered: true,
			alert,
			...(enqueuedJobId ? { jobId: enqueuedJobId } : {}),
		};
	} catch (err: unknown) {
		logger.warn(
			{ err: safeLogError(err), organizationId: input.organizationId, appointmentId: input.appointmentId },
			"[onAppointmentSlotFreed] Gap-filler trigger failed",
		);
		return { triggered: false, reason: "execution_error" };
	}
}

/**
 * Регистрирует post-commit хук внутри текущей транзакции отмены приёма.
 */
export function scheduleOnAppointmentSlotFreedInTx(
	input: OnAppointmentSlotFreedInput,
): void {
	if (!isEligibleSlotFreedTransition(input.previousStatus, input.nextStatus)) {
		return;
	}
	onTenantTxCommit(() => {
		void runDetachedInTenantCtx(input.organizationId, async () =>
			runAppointmentSlotFreed(input),
		).catch((err: unknown) => {
			logger.warn(
				{ err: safeLogError(err), organizationId: input.organizationId, appointmentId: input.appointmentId },
				"[scheduleOnAppointmentSlotFreedInTx] Detached execution failed",
			);
		});
	});
}

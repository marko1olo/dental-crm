import { and, asc, desc, eq, gt, inArray, lt, ne, notInArray, or } from "drizzle-orm";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { definePublicRoute } from "../../core/routeFactories.js";
import {
	acquireCanonicalScheduleAdvisoryLocks,
	findConflictingTimeReservation,
} from "../../db/appointmentsQueryModules/scheduleReservationLockHelpers.js";
import { isPatientBookingBlocked } from "../../db/patientArchiveReasonsAndBlacklistsQuery.js";
import { getPgErrorCode } from "../../db/resilientTransaction.js";
import {
	onTenantTxCommit,
	withTenantReadCtx,
	withTenantWriteCtx,
	type TenantDb,
} from "../../db/rls.js";
import {
	appointments,
	chairs,
	idempotencyKeys,
	organizations,
	patients,
	scheduleSlotLeases,
	users,
} from "../../db/schema.js";
import {
	extractExclusionConstraintMessage,
	FREED_APPOINTMENT_STATUSES,
} from "../appointmentErrors.js";
import { enqueuePushSlotDelta } from "../../services/bookingHub/slotLeaseAndBookingService.js";
import { invalidateAppointmentReminders } from "../../services/communications/appointmentReminders.js";
import { reverseAbonementUsageOnVisitCancel } from "../../services/loyalty/abonementService.js";
import { scheduleOnAppointmentSlotFreedInTx } from "../../services/revenue/gapFiller/onAppointmentSlotFreed.js";
import { wsBroker } from "../../services/websocketBroker.js";
import { resolveClinicTimeZone } from "../payrollModules/payrollTypesAndQueries.js";
import { loadDoctorRosterIntervalsForDate } from "../publicBooking/bookingModules/publicBookingSlotEngine.js";
import {
	BOOKABLE_CLINICAL_ROLES,
	isBookableClinician,
	isSlotWithinAnyWindow,
	resolveDaySchedule,
	resolveDoctorEffectiveWindows,
	resolveLocalSlotMinutes,
} from "../publicBooking/slotAvailabilityEngine.js";
import { extractPortalPatient } from "./portalAuthStore.js";
import {
	bookAppointmentBodySchema,
	cancelAppointmentBodySchema,
	rescheduleAppointmentBodySchema,
} from "./types.js";
import {
	computePayloadHash,
	DEFAULT_CLINIC_TIMEZONE,
	isValidUuid,
	resolveValidIanaTimeZone,
} from "@dental/shared";
import { formatInClinicTz } from "@dental/shared/time/clinicTime";

const portalAppointmentIdParamsSchema = z
	.object({
		id: z.string().optional(),
	})
	.passthrough();

type PortalGuardRejection = {
	readonly ok: false;
	readonly status: number;
	readonly error: string;
	readonly message: string;
};

const NON_MUTABLE_PORTAL_STATUSES = new Set([
	"cancelled",
	"completed",
	"in_treatment",
	"arrived",
	"no_show",
]);

function extractCancellationCutoffHours(clinicSchedule: unknown): number {
	if (!clinicSchedule || typeof clinicSchedule !== "object" || Array.isArray(clinicSchedule)) {
		return 0;
	}
	const record = Object.fromEntries(Object.entries(clinicSchedule));
	const candidates = [
		record.minCancellationHours,
		record.cancellationCutoffHours,
		record.cancelDeadlineHours,
	];
	for (const candidate of candidates) {
		if (typeof candidate === "number" && Number.isFinite(candidate) && candidate > 0) {
			return Math.min(168, candidate);
		}
	}
	return 0;
}

function checkPortalAppointmentMutable(params: {
	readonly status: string;
	readonly startsAt: Date;
	readonly nowMs: number;
	readonly cutoffHours: number;
	readonly clinicTz: string;
	readonly action: "cancel" | "reschedule";
}): PortalGuardRejection | null {
	const { status, startsAt, nowMs, cutoffHours, clinicTz, action } = params;
	if (status === "cancelled") {
		return {
			ok: false,
			status: 409,
			error: action === "cancel" ? "AppointmentAlreadyCancelled" : "CannotReschedule",
			message:
				action === "cancel"
					? "Эта запись уже отменена."
					: "Нельзя перенести уже отменённую запись.",
		};
	}
	if (status === "completed") {
		return {
			ok: false,
			status: 409,
			error: action === "cancel" ? "CannotCancelCompleted" : "CannotReschedule",
			message:
				action === "cancel"
					? "Нельзя отменить уже завершённый приём."
					: "Нельзя перенести уже завершённый приём.",
		};
	}
	if (status === "in_treatment" || status === "arrived") {
		return {
			ok: false,
			status: 409,
			error: action === "cancel" ? "CannotCancelInProgress" : "CannotReschedule",
			message:
				action === "cancel"
					? "Приём уже начался — отменить его онлайн нельзя. Обратитесь к администратору."
					: "Приём уже начался — перенести его онлайн нельзя. Обратитесь к администратору.",
		};
	}
	if (NON_MUTABLE_PORTAL_STATUSES.has(status)) {
		return {
			ok: false,
			status: 409,
			error: action === "cancel" ? "CannotCancelClosed" : "CannotReschedule",
			message:
				action === "cancel"
					? "Эту запись уже нельзя отменить онлайн."
					: "Эту запись уже нельзя перенести онлайн.",
		};
	}

	const startMs = startsAt.getTime();
	if (startMs <= nowMs) {
		return {
			ok: false,
			status: 409,
			error: action === "cancel" ? "CannotCancelPastAppointment" : "CannotReschedulePastAppointment",
			message:
				action === "cancel"
					? "Время приёма уже наступило или прошло — отменить запись онлайн нельзя."
					: "Время приёма уже наступило или прошло — перенести запись онлайн нельзя.",
		};
	}

	if (cutoffHours > 0) {
		const remainingMs = startMs - nowMs;
		if (remainingMs < cutoffHours * 3_600_000) {
			const formattedStart = formatInClinicTz(startsAt, clinicTz, "DD.MM.YYYY HH:mm");
			return {
				ok: false,
				status: 409,
				error: action === "cancel" ? "CancellationCutoffExceeded" : "RescheduleCutoffExceeded",
				message:
					action === "cancel"
						? `Отменить запись онлайн можно не позднее чем за ${cutoffHours} ч до приёма (${formattedStart}). Позвоните в клинику — администратор поможет.`
						: `Перенести запись онлайн можно не позднее чем за ${cutoffHours} ч до приёма (${formattedStart}). Позвоните в клинику — администратор поможет.`,
			};
		}
	}

	return null;
}

async function assertPortalPatientCanBook(
	tx: TenantDb,
	organizationId: string,
	patientId: string,
): Promise<PortalGuardRejection | null> {
	const [patientRow] = await tx
		.select({ id: patients.id, status: patients.status })
		.from(patients)
		.where(and(eq(patients.id, patientId), eq(patients.organizationId, organizationId)))
		.limit(1);

	if (!patientRow) {
		return {
			ok: false,
			status: 404,
			error: "PatientNotFound",
			message: "Карта пациента не найдена в клинике.",
		};
	}

	if (patientRow.status === "archived") {
		return {
			ok: false,
			status: 403,
			error: "PatientArchived",
			message:
				"Запись невозможна: карта пациента находится в архиве. Пожалуйста, обратитесь в клинику по телефону.",
		};
	}

	const blocked = await isPatientBookingBlocked(organizationId, patientId, tx);
	if (blocked) {
		return {
			ok: false,
			status: 403,
			error: "BookingBlocked",
			message: "Онлайн-запись для этого пациента закрыта. Позвоните в клинику.",
		};
	}

	return null;
}

async function validatePortalDoctorAndWorkingWindow(
	tx: TenantDb,
	params: {
		organizationId: string;
		doctorId: string;
		startDate: Date;
		endDate: Date;
	},
): Promise<{ readonly ok: true; readonly tz: string } | PortalGuardRejection> {
	const { organizationId, doctorId, startDate, endDate } = params;

	const [orgRow] = await tx
		.select({
			clinicSchedule: organizations.clinicSchedule,
			clinicMode: organizations.clinicMode,
		})
		.from(organizations)
		.where(eq(organizations.id, organizationId))
		.limit(1);

	const [doctorRow] = await tx
		.select({
			id: users.id,
			role: users.role,
			isActive: users.isActive,
			specialties: users.specialties,
			workingHours: users.workingHours,
		})
		.from(users)
		.where(and(eq(users.id, doctorId), eq(users.organizationId, organizationId)))
		.orderBy(asc(users.id))
		.limit(1);

	if (
		!doctorRow ||
		!doctorRow.isActive ||
		!isBookableClinician(doctorRow.role, orgRow?.clinicMode, doctorRow.specialties)
	) {
		return {
			ok: false,
			status: 404,
			error: "DoctorNotFound",
			message: "Выбранный врач не найден или не ведёт приём в этой клинике.",
		};
	}

	const rawTz = await resolveClinicTimeZone(tx, organizationId);
	const tz = resolveValidIanaTimeZone(rawTz, DEFAULT_CLINIC_TIMEZONE);
	const localSlot = resolveLocalSlotMinutes(startDate, endDate, tz);

	const clinicDaySchedule = resolveDaySchedule(
		orgRow?.clinicSchedule,
		localSlot.weekday,
	);
	if (!clinicDaySchedule.isWorking) {
		return {
			ok: false,
			status: 409,
			error: "ClinicClosed",
			message: "В этот день клиника не работает. Пожалуйста, выберите другую дату.",
		};
	}

	const rosterIntervalsByDoctor = await loadDoctorRosterIntervalsForDate(
		tx,
		organizationId,
		localSlot.dateIso,
		[doctorRow.id],
	);
	const workingWindows = resolveDoctorEffectiveWindows({
		clinicDay: clinicDaySchedule,
		doctorWorkingHours: doctorRow.workingHours,
		weekday: localSlot.weekday,
		rosterOverride: rosterIntervalsByDoctor.get(doctorRow.id),
		minSlotMinutes: 1,
	});
	if (workingWindows.length === 0) {
		return {
			ok: false,
			status: 409,
			error: "DoctorNotWorking",
			message: "В этот день выбранный врач не ведёт приём. Пожалуйста, выберите другую дату.",
		};
	}

	if (
		!localSlot.valid ||
		!isSlotWithinAnyWindow(localSlot.startMinute, localSlot.endMinute, workingWindows)
	) {
		return {
			ok: false,
			status: 409,
			error: "OutsideWorkingHours",
			message:
				"Выбранное время находится вне рабочих часов приёма. Пожалуйста, выберите рабочее окно врача.",
		};
	}

	return { ok: true, tz };
}

async function lockAndSelectPortalChair(
	tx: TenantDb,
	params: {
		organizationId: string;
		doctorId: string | null;
		startDate: Date;
		endDate: Date;
		tz: string;
		excludeAppointmentId?: string | undefined;
		preferredChairId?: string | null | undefined;
	},
): Promise<{ readonly ok: true; readonly selectedChairId: string | null } | PortalGuardRejection> {
	const {
		organizationId,
		doctorId,
		startDate,
		endDate,
		tz,
		excludeAppointmentId,
		preferredChairId,
	} = params;

	const activeChairs = await tx
		.select({ id: chairs.id, name: chairs.name })
		.from(chairs)
		.where(and(eq(chairs.organizationId, organizationId), eq(chairs.isActive, true)));

	const canonicalChairs = [...activeChairs].sort((a, b) => a.id.localeCompare(b.id));

	await acquireCanonicalScheduleAdvisoryLocks(tx, organizationId, {
		chairIds: canonicalChairs.map((c) => c.id),
		doctorUserId: doctorId,
		startsAt: startDate,
		endsAt: endDate,
		timeZone: tz,
	});

	if (canonicalChairs.length > 0) {
		await tx
			.select({ id: chairs.id })
			.from(chairs)
			.where(
				and(
					eq(chairs.organizationId, organizationId),
					inArray(chairs.id, canonicalChairs.map((c) => c.id)),
				),
			)
			.orderBy(asc(chairs.id))
			.for("no key update");
	}

	const activeLeases = await tx
		.select({
			chairId: scheduleSlotLeases.chairId,
			doctorUserId: scheduleSlotLeases.doctorUserId,
		})
		.from(scheduleSlotLeases)
		.where(
			and(
				eq(scheduleSlotLeases.organizationId, organizationId),
				gt(scheduleSlotLeases.expiresAt, new Date()),
				lt(scheduleSlotLeases.startsAt, endDate),
				gt(scheduleSlotLeases.endsAt, startDate),
			),
		);

	if (doctorId && activeLeases.some((l) => l.doctorUserId === doctorId)) {
		return {
			ok: false,
			status: 409,
			error: "SlotConflict",
			message:
				"Выбранное время у врача временно удерживается другой записью. Пожалуйста, выберите другой интервал.",
		};
	}

	const leasedChairIds = new Set(
		activeLeases.map((l) => l.chairId).filter((id): id is string => Boolean(id)),
	);

	if (canonicalChairs.length === 0) {
		const globalReserved = await findConflictingTimeReservation(tx, organizationId, {
			startsAt: startDate,
			endsAt: endDate,
			timeZone: tz,
		});
		if (globalReserved) {
			return {
				ok: false,
				status: 409,
				error: "SlotConflict",
				message:
					"Выбранное время заблокировано технологическим резервом клиники. Пожалуйста, выберите другой интервал.",
			};
		}
		return { ok: true, selectedChairId: null };
	}

	const candidateChairs = preferredChairId
		? [...canonicalChairs].sort((a, b) => {
				if (a.id === preferredChairId) return -1;
				if (b.id === preferredChairId) return 1;
				return a.id.localeCompare(b.id);
			})
		: canonicalChairs;

	for (const chair of candidateChairs) {
		if (leasedChairIds.has(chair.id)) continue;

		const reserved = await findConflictingTimeReservation(tx, organizationId, {
			startsAt: startDate,
			endsAt: endDate,
			chairId: chair.id,
			chairName: chair.name,
			timeZone: tz,
		});
		if (reserved) continue;

		const [occupied] = await tx
			.select({ id: appointments.id })
			.from(appointments)
			.where(
				and(
					eq(appointments.organizationId, organizationId),
					...(excludeAppointmentId ? [ne(appointments.id, excludeAppointmentId)] : []),
					eq(appointments.chairId, chair.id),
					lt(appointments.startsAt, endDate),
					gt(appointments.endsAt, startDate),
					notInArray(appointments.status, [...FREED_APPOINTMENT_STATUSES]),
				),
			)
			.limit(1);

		if (!occupied) {
			return { ok: true, selectedChairId: chair.id };
		}
	}

	return {
		ok: false,
		status: 409,
		error: "NoAvailableChairs",
		message:
			"На выбранное время нет свободных стоматологических кресел. Пожалуйста, выберите другой интервал.",
	};
}

export function handlePortalSlotExclusionError(
	err: unknown,
	reply: FastifyReply,
): { error: "SlotConflict"; message: string } | null {
	const pgCode = getPgErrorCode(err);
	const exclusionMessage = extractExclusionConstraintMessage(err);
	if (pgCode === "23P01" || exclusionMessage !== null) {
		reply.status(409);
		return {
			error: "SlotConflict",
			message:
				exclusionMessage ??
				"Выбранное время уже занято другой записью. Пожалуйста, выберите другой интервал.",
		};
	}
	return null;
}

export async function registerPortalAppointmentsRoutes(server: FastifyInstance): Promise<void> {
	// 17. Get Patient Appointments (Protected)
	definePublicRoute(server, {
		method: "GET",
		path: "/appointments",
		handler: async ({ request, reply }) => {
			const auth = await extractPortalPatient(request);
			if (!auth) {
				reply.status(401);
				return { error: "Unauthorized" };
			}

			return withTenantReadCtx(auth.organizationId, async (tx) => {
				const list = await tx
					.select({
						id: appointments.id,
						doctorUserId: appointments.doctorUserId,
						chairId: appointments.chairId,
						startsAt: appointments.startsAt,
						endsAt: appointments.endsAt,
						status: appointments.status,
						reason: appointments.reason,
						comment: appointments.comment,
					})
					.from(appointments)
					.where(
						and(
							eq(appointments.patientId, auth.patientId),
							eq(appointments.organizationId, auth.organizationId),
						),
					)
					.orderBy(desc(appointments.startsAt));

				return { success: true, appointments: list };
			});
		},
	});

	// 18. Book Appointment with Strict Pessimistic Double-Booking Concurrency Lock (Protected)
	definePublicRoute(server, {
		method: "POST",
		path: "/appointments",
		handler: async ({ request, reply }) => {
			const auth = await extractPortalPatient(request);
			if (!auth) {
				reply.status(401);
				return { error: "Unauthorized" };
			}

			const rawHeader =
				request.headers["idempotency-key"] ?? request.headers["x-idempotency-key"];
			const rawIdempotencyKey = Array.isArray(rawHeader)
				? rawHeader[0]
				: typeof rawHeader === "string"
					? rawHeader
					: undefined;
			const idempotencyKey = rawIdempotencyKey?.trim();
			if (idempotencyKey && !isValidUuid(idempotencyKey)) {
				reply.status(400);
				return {
					error: "ValidationError",
					message: "Некорректный формат Idempotency-Key (ожидается UUID/UUIDv7).",
				};
			}

			const parsedBody = bookAppointmentBodySchema.safeParse(request.body ?? {});
			if (!parsedBody.success) {
				reply.status(400);
				return {
					error: "ValidationError",
					message: "Некорректные параметры записи на приём.",
					details: parsedBody.error.format(),
				};
			}

			const doctorId = parsedBody.data.doctorId?.trim() ?? "";
			const startsAtStr = parsedBody.data.startsAt?.trim() ?? "";
			const endsAtStr = parsedBody.data.endsAt?.trim() ?? "";
			const reason =
				parsedBody.data.reason?.trim() || "Запись через личный кабинет";
			const comment = parsedBody.data.comment?.trim() || undefined;

			if (!doctorId || !startsAtStr || !endsAtStr) {
				reply.status(400);
				return {
					error: "MissingRequiredFields",
					message: "Укажите врача, время начала и окончания приёма.",
				};
			}

			if (!isValidUuid(doctorId)) {
				reply.status(400);
				return {
					error: "ValidationError",
					message: "Идентификатор врача должен быть валидным UUID.",
				};
			}

			const startDate = new Date(startsAtStr);
			const endDate = new Date(endsAtStr);
			if (
				Number.isNaN(startDate.getTime()) ||
				Number.isNaN(endDate.getTime()) ||
				endDate <= startDate
			) {
				reply.status(400);
				return {
					error: "InvalidAppointmentTime",
					message: "Некорректное время приёма.",
				};
			}

			// SEV-2: Запрет бронирования в прошлое
			if (startDate.getTime() <= Date.now()) {
				reply.status(400);
				return {
					error: "InvalidAppointmentTime",
					message: "Нельзя записаться на прошедшее время.",
				};
			}

			// SEV-2: Защита от абсурдной длительности приёма
			const durationMs = endDate.getTime() - startDate.getTime();
			if (durationMs < 15 * 60 * 1000 || durationMs > 8 * 60 * 60 * 1000) {
				reply.status(400);
				return {
					error: "InvalidAppointmentTime",
					message: "Длительность приёма должна составлять от 15 минут до 8 часов.",
				};
			}

			const payloadHash = computePayloadHash({
				patientId: auth.patientId,
				doctorId,
				startsAt: startDate.toISOString(),
				endsAt: endDate.toISOString(),
				reason,
				comment: comment ?? null,
			});

			try {
				return await withTenantWriteCtx(auth.organizationId, async (tx) => {
					// 0. Check idempotency key inside the same PG TX
					const apptIdempKey = idempotencyKey ? `portal-appt:${idempotencyKey}` : null;
				if (apptIdempKey) {
					const [existingIdemp] = await tx
						.select({
							status: idempotencyKeys.status,
							payloadHash: idempotencyKeys.payloadHash,
							responseBody: idempotencyKeys.responseBody,
						})
						.from(idempotencyKeys)
						.where(
							and(
								eq(idempotencyKeys.clinicId, auth.organizationId),
								eq(idempotencyKeys.key, apptIdempKey),
							),
						)
						.limit(1);
					if (existingIdemp) {
						if (existingIdemp.payloadHash && existingIdemp.payloadHash !== payloadHash) {
							reply.status(409);
							return {
								error: "IdempotencyConflict",
								message: "Ключ идемпотентности уже использован с другими параметрами записи.",
							};
						}
						const cachedApptId =
							existingIdemp.status === "completed" &&
							existingIdemp.responseBody &&
							typeof existingIdemp.responseBody.appointmentId === "string"
								? existingIdemp.responseBody.appointmentId
								: null;
						if (cachedApptId) {
							const [cachedAppt] = await tx
								.select()
								.from(appointments)
								.where(
									and(
										eq(appointments.id, cachedApptId),
										eq(appointments.organizationId, auth.organizationId),
										eq(appointments.patientId, auth.patientId),
									),
								)
								.limit(1);
							if (cachedAppt) {
								reply.status(200);
								reply.header("idempotency-replayed", "true");
								reply.header("Idempotency-Key", idempotencyKey);
								reply.header("X-Idempotency-Key", idempotencyKey);
								return { success: true, appointment: cachedAppt };
							}
						}
					}
				}

				// 0b. Block archived or blacklisted patients from booking via portal
				const patientBlock = await assertPortalPatientCanBook(
					tx,
					auth.organizationId,
					auth.patientId,
				);
				if (patientBlock) {
					reply.status(patientBlock.status);
					return { error: patientBlock.error, message: patientBlock.message };
				}

				// 1. Verify active bookable clinician + clinic timezone + shift rosters / working hours
				const scheduleCheck = await validatePortalDoctorAndWorkingWindow(tx, {
					organizationId: auth.organizationId,
					doctorId,
					startDate,
					endDate,
				});
				if (!scheduleCheck.ok) {
					reply.status(scheduleCheck.status);
					return { error: scheduleCheck.error, message: scheduleCheck.message };
				}

				// 2. Canonical advisory locks + active leases + time reservations + free chair selection
				const chairSelection = await lockAndSelectPortalChair(tx, {
					organizationId: auth.organizationId,
					doctorId,
					startDate,
					endDate,
					tz: scheduleCheck.tz,
				});
				if (!chairSelection.ok) {
					reply.status(chairSelection.status);
					return { error: chairSelection.error, message: chairSelection.message };
				}
				const selectedChairId = chairSelection.selectedChairId;

				// 2b. Lock Doctor row FOR NO KEY UPDATE (Chair -> Doctor -> Patient; avoids 40P01 with FOR KEY SHARE FKs)
				await tx
					.select({ id: users.id })
					.from(users)
					.where(
						and(
							eq(users.id, doctorId),
							eq(users.organizationId, auth.organizationId),
						),
					)
					.orderBy(asc(users.id))
					.limit(1)
					.for("no key update");

				// 3. Lock Patient row FOR NO KEY UPDATE
				await tx
					.select({ id: patients.id })
					.from(patients)
					.where(
						and(
							eq(patients.id, auth.patientId),
							eq(patients.organizationId, auth.organizationId),
						),
					)
					.orderBy(asc(patients.id))
					.limit(1)
					.for("no key update");

				// 4. Collision / Overlap check across active appointments
				const resourceMatchConditions = [
					eq(appointments.doctorUserId, doctorId),
					eq(appointments.patientId, auth.patientId),
				];
				if (selectedChairId) {
					resourceMatchConditions.push(eq(appointments.chairId, selectedChairId));
				}

				const overlapping = await tx
					.select({ id: appointments.id })
					.from(appointments)
					.where(
						and(
							eq(appointments.organizationId, auth.organizationId),
							or(...resourceMatchConditions),
							lt(appointments.startsAt, endDate),
							gt(appointments.endsAt, startDate),
							notInArray(appointments.status, [...FREED_APPOINTMENT_STATUSES]),
						),
					)
					.limit(1);

				if (overlapping.length > 0) {
					reply.status(409);
					return {
						error: "SlotConflict",
						message:
							"Выбранное время у врача уже занято другой записью. Пожалуйста, выберите другой интервал.",
					};
				}

				// 5. Atomic insertion с гарантированным chairId
				const [created] = await tx
					.insert(appointments)
					.values({
						organizationId: auth.organizationId,
						patientId: auth.patientId,
						doctorUserId: doctorId,
						chairId: selectedChairId,
						status: "planned",
						startsAt: startDate,
						endsAt: endDate,
						reason,
						comment: comment
							? `[Личный кабинет] ${comment}`
							: "Запись через личный кабинет пациента",
					})
					.returning();

				if (apptIdempKey && created?.id) {
					await tx
						.insert(idempotencyKeys)
						.values({
							clinicId: auth.organizationId,
							key: apptIdempKey,
							status: "completed",
							payloadHash,
							responseBody: { appointmentId: created.id },
							responseCode: 201,
						})
						.onConflictDoNothing({
							target: [idempotencyKeys.clinicId, idempotencyKeys.key],
						});
				}

					reply.status(201);
					if (idempotencyKey) {
						reply.header("Idempotency-Key", idempotencyKey);
						reply.header("X-Idempotency-Key", idempotencyKey);
					}
					return { success: true, appointment: created };
				});
			} catch (err: unknown) {
				const conflict = handlePortalSlotExclusionError(err, reply);
				if (conflict) return conflict;
				throw err;
			}
		},
	});

	// 19. Cancel Patient Appointment (Protected)
	definePublicRoute(server, {
		method: "PATCH",
		path: "/appointments/:id/cancel",
		handler: async ({ request, reply }) => {
			const auth = await extractPortalPatient(request);
			if (!auth) {
				reply.status(401);
				return { error: "Unauthorized" };
			}

			const parsedParams = portalAppointmentIdParamsSchema.safeParse(request.params);
			const appointmentId = parsedParams.success ? parsedParams.data.id?.trim() : undefined;
			if (!appointmentId || !isValidUuid(appointmentId)) {
				reply.status(400);
				return {
					error: "ValidationError",
					message: "Идентификатор записи на приём должен быть валидным UUID.",
				};
			}
			const parsedBody = cancelAppointmentBodySchema.safeParse(request.body ?? {});
			if (!parsedBody.success) {
				reply.status(400);
				return {
					error: "ValidationError",
					message: "Некорректные параметры отмены записи.",
					details: parsedBody.error.format(),
				};
			}
			const cancelReason =
				parsedBody.data.reason?.trim() || "Отменено пациентом через личный кабинет";

			return withTenantWriteCtx(auth.organizationId, async (tx) => {
				// 1. Read snapshot without FOR UPDATE to align lock order with book/reschedule/CRM update
				// (Advisory -> Chair -> Doctor -> Patient -> Appointment) and prevent 40P01 deadlocks.
				const [initialAppRow] = await tx
					.select()
					.from(appointments)
					.where(
						and(
							eq(appointments.id, appointmentId),
							eq(appointments.patientId, auth.patientId),
							eq(appointments.organizationId, auth.organizationId),
						),
					)
					.limit(1);

				if (!initialAppRow) {
					reply.status(404);
					return {
						error: "AppointmentNotFound",
						message: "Запись на приём не найдена.",
					};
				}

				const [orgScheduleRow] = await tx
					.select({ clinicSchedule: organizations.clinicSchedule })
					.from(organizations)
					.where(eq(organizations.id, auth.organizationId))
					.limit(1);
				const clinicTz = resolveValidIanaTimeZone(
					await resolveClinicTimeZone(tx, auth.organizationId),
					DEFAULT_CLINIC_TIMEZONE,
				);
				const cutoffHours = extractCancellationCutoffHours(orgScheduleRow?.clinicSchedule);
				const initialCancelRejection = checkPortalAppointmentMutable({
					status: initialAppRow.status,
					startsAt: initialAppRow.startsAt,
					nowMs: Date.now(),
					cutoffHours,
					clinicTz,
					action: "cancel",
				});
				if (initialCancelRejection) {
					reply.status(initialCancelRejection.status);
					return {
						error: initialCancelRejection.error,
						message: initialCancelRejection.message,
					};
				}

				// 2. Canonical lock order: Advisory -> Chair -> Doctor -> Patient -> Appointment
				await acquireCanonicalScheduleAdvisoryLocks(tx, auth.organizationId, {
					chairIds: initialAppRow.chairId ? [initialAppRow.chairId] : [],
					doctorUserId: initialAppRow.doctorUserId,
					startsAt: initialAppRow.startsAt,
					endsAt: initialAppRow.endsAt,
					timeZone: clinicTz,
				});
				if (initialAppRow.chairId) {
					await tx
						.select({ id: chairs.id })
						.from(chairs)
						.where(
							and(
								eq(chairs.id, initialAppRow.chairId),
								eq(chairs.organizationId, auth.organizationId),
							),
						)
						.orderBy(asc(chairs.id))
						.limit(1)
						.for("no key update");
				}
				if (initialAppRow.doctorUserId) {
					await tx
						.select({ id: users.id })
						.from(users)
						.where(
							and(
								eq(users.id, initialAppRow.doctorUserId),
								eq(users.organizationId, auth.organizationId),
							),
						)
						.orderBy(asc(users.id))
						.limit(1)
						.for("no key update");
				}
				await tx
					.select({ id: patients.id })
					.from(patients)
					.where(
						and(
							eq(patients.id, auth.patientId),
							eq(patients.organizationId, auth.organizationId),
						),
					)
					.orderBy(asc(patients.id))
					.limit(1)
					.for("no key update");

				const [appRow] = await tx
					.select()
					.from(appointments)
					.where(
						and(
							eq(appointments.id, appointmentId),
							eq(appointments.patientId, auth.patientId),
							eq(appointments.organizationId, auth.organizationId),
						),
					)
					.orderBy(asc(appointments.id))
					.limit(1)
					.for("update");

				if (!appRow) {
					reply.status(404);
					return {
						error: "AppointmentNotFound",
						message: "Запись на приём не найдена.",
					};
				}

				const cancelRejection = checkPortalAppointmentMutable({
					status: appRow.status,
					startsAt: appRow.startsAt,
					nowMs: Date.now(),
					cutoffHours,
					clinicTz,
					action: "cancel",
				});
				if (cancelRejection) {
					reply.status(cancelRejection.status);
					return {
						error: cancelRejection.error,
						message: cancelRejection.message,
					};
				}

				const [updated] = await tx
					.update(appointments)
					.set({
						status: "cancelled",
						updatedAt: new Date(),
						comment: appRow.comment
							? `${appRow.comment} | [Отмена: ${cancelReason}]`
							: `[Отмена: ${cancelReason}]`,
					})
					.where(
						and(
							eq(appointments.id, appointmentId),
							eq(appointments.organizationId, auth.organizationId),
						),
					)
					.returning();

				await invalidateAppointmentReminders(
					auth.organizationId,
					appointmentId,
					"Приём отменён пациентом в личном кабинете",
					tx,
				);

				onTenantTxCommit(() => {
					wsBroker.broadcastToOrganization(auth.organizationId, {
						type: "APPOINTMENT_UPDATED",
						payload: {
							appointmentId,
							status: "cancelled",
							source: "portal_cancel",
						},
					});
					if (updated) {
						void enqueuePushSlotDelta(auth.organizationId, {
							appointmentId,
							doctorUserId: updated.doctorUserId ?? null,
							chairId: updated.chairId ?? null,
							startsAt: updated.startsAt.toISOString(),
							endsAt: updated.endsAt.toISOString(),
							event: "cancelled",
						});
					}
				});

				scheduleOnAppointmentSlotFreedInTx({
					organizationId: auth.organizationId,
					appointmentId,
					previousStatus: appRow.status,
					nextStatus: "cancelled",
					source: "public_action",
				});

				await reverseAbonementUsageOnVisitCancel(tx, auth.organizationId, {
					appointmentId,
					reason: "portal_appointment_cancelled",
				});

				return { success: true, appointment: updated };
			});
		},
	});

	// 19.1 Reschedule Patient Appointment (Protected)
	definePublicRoute(server, {
		method: "PATCH",
		path: "/appointments/:id/reschedule",
		handler: async ({ request, reply }) => {
			const auth = await extractPortalPatient(request);
			if (!auth) {
				reply.status(401);
				return { error: "Unauthorized" };
			}

			const parsedParams = portalAppointmentIdParamsSchema.safeParse(request.params);
			const appointmentId = parsedParams.success ? parsedParams.data.id?.trim() : undefined;
			if (!appointmentId || !isValidUuid(appointmentId)) {
				reply.status(400);
				return {
					error: "ValidationError",
					message: "Идентификатор записи на приём должен быть валидным UUID.",
				};
			}

			const parsedBody = rescheduleAppointmentBodySchema.safeParse(
				request.body ?? {},
			);
			if (!parsedBody.success) {
				reply.status(400);
				return {
					error: "ValidationError",
					message: "Некорректные параметры переноса записи.",
					details: parsedBody.error.format(),
				};
			}

			const startsAtStr = parsedBody.data.startsAt?.trim() ?? "";
			if (!startsAtStr) {
				reply.status(400);
				return {
					error: "MissingRequiredFields",
					message: "Укажите новое время начала приёма.",
				};
			}

			const startDate = new Date(startsAtStr);
			const endsAtStr = parsedBody.data.endsAt?.trim() ?? "";
			const explicitEndDate = endsAtStr ? new Date(endsAtStr) : null;

			if (
				Number.isNaN(startDate.getTime()) ||
				(explicitEndDate !== null &&
					(Number.isNaN(explicitEndDate.getTime()) || explicitEndDate <= startDate))
			) {
				reply.status(400);
				return {
					error: "InvalidAppointmentTime",
					message: "Некорректное время приёма.",
				};
			}

			if (startDate.getTime() <= Date.now()) {
				reply.status(400);
				return {
					error: "InvalidAppointmentTime",
					message: "Нельзя перенести запись на прошедшее время.",
				};
			}

			if (explicitEndDate !== null) {
				const explicitDurationMs = explicitEndDate.getTime() - startDate.getTime();
				if (explicitDurationMs < 15 * 60 * 1000 || explicitDurationMs > 8 * 60 * 60 * 1000) {
					reply.status(400);
					return {
						error: "InvalidAppointmentTime",
						message: "Длительность приёма должна составлять от 15 минут до 8 часов.",
					};
				}
			}

			const rescheduleReason =
				parsedBody.data.reason?.trim() || "Перенос пациентом через личный кабинет";

			try {
				return await withTenantWriteCtx(auth.organizationId, async (tx) => {
					// Read appointment first without row lock — canonical lock order is Chair -> Doctor -> Patient -> Appointment
					const [appRow] = await tx
					.select()
					.from(appointments)
					.where(
						and(
							eq(appointments.id, appointmentId),
							eq(appointments.patientId, auth.patientId),
							eq(appointments.organizationId, auth.organizationId),
						),
					)
					.orderBy(asc(appointments.id))
					.limit(1);

				if (!appRow) {
					reply.status(404);
					return {
						error: "AppointmentNotFound",
						message: "Запись на приём не найдена.",
					};
				}

				const rawExistingDurationMs = appRow.endsAt.getTime() - appRow.startsAt.getTime();
				const preservedDurationMs =
					Number.isFinite(rawExistingDurationMs) && rawExistingDurationMs > 0
						? Math.min(8 * 60 * 60 * 1000, Math.max(15 * 60 * 1000, rawExistingDurationMs))
						: 30 * 60 * 1000;
				const endDate = explicitEndDate ?? new Date(startDate.getTime() + preservedDurationMs);

				const [orgScheduleRow] = await tx
					.select({ clinicSchedule: organizations.clinicSchedule })
					.from(organizations)
					.where(eq(organizations.id, auth.organizationId))
					.limit(1);
				let clinicTz = resolveValidIanaTimeZone(
					await resolveClinicTimeZone(tx, auth.organizationId),
					DEFAULT_CLINIC_TIMEZONE,
				);
				const cutoffHours = extractCancellationCutoffHours(orgScheduleRow?.clinicSchedule);
				const initialRescheduleRejection = checkPortalAppointmentMutable({
					status: appRow.status,
					startsAt: appRow.startsAt,
					nowMs: Date.now(),
					cutoffHours,
					clinicTz,
					action: "reschedule",
				});
				if (initialRescheduleRejection) {
					reply.status(initialRescheduleRejection.status);
					return {
						error: initialRescheduleRejection.error,
						message: initialRescheduleRejection.message,
					};
				}

				// 0. Block archived or blacklisted patients from rescheduling via portal
				const patientBlock = await assertPortalPatientCanBook(
					tx,
					auth.organizationId,
					auth.patientId,
				);
				if (patientBlock) {
					reply.status(patientBlock.status);
					return { error: patientBlock.error, message: patientBlock.message };
				}

				// 1. Проверка активного врача-клинициста, таймзоны клиники и графика смен (rosters -> workingHours)
				if (appRow.doctorUserId) {
					const scheduleCheck = await validatePortalDoctorAndWorkingWindow(tx, {
						organizationId: auth.organizationId,
						doctorId: appRow.doctorUserId,
						startDate,
						endDate,
					});
					if (!scheduleCheck.ok) {
						reply.status(scheduleCheck.status);
						return { error: scheduleCheck.error, message: scheduleCheck.message };
					}
					clinicTz = scheduleCheck.tz;
				}

				// 2. Валидация leases / технологических резервов и назначение свободного кресла с блокировками
				const chairSelection = await lockAndSelectPortalChair(tx, {
					organizationId: auth.organizationId,
					doctorId: appRow.doctorUserId,
					startDate,
					endDate,
					tz: clinicTz,
					excludeAppointmentId: appointmentId,
					preferredChairId: appRow.chairId,
				});
				if (!chairSelection.ok) {
					reply.status(chairSelection.status);
					return { error: chairSelection.error, message: chairSelection.message };
				}
				const selectedChairId = chairSelection.selectedChairId;

				// 2b. Lock Doctor row FOR NO KEY UPDATE (Chair -> Doctor -> Patient -> Appointment)
				if (appRow.doctorUserId) {
					await tx
						.select({ id: users.id })
						.from(users)
						.where(
							and(
								eq(users.id, appRow.doctorUserId),
								eq(users.organizationId, auth.organizationId),
							),
						)
						.orderBy(asc(users.id))
						.limit(1)
						.for("no key update");
				}

				// 3. Блокируем строку пациента FOR NO KEY UPDATE
				await tx
					.select({ id: patients.id })
					.from(patients)
					.where(
						and(
							eq(patients.id, auth.patientId),
							eq(patients.organizationId, auth.organizationId),
						),
					)
					.orderBy(asc(patients.id))
					.limit(1)
					.for("no key update");

				// 3b. Lock Appointment row FOR UPDATE and re-verify status & window
				const [lockedAppRow] = await tx
					.select({
						id: appointments.id,
						status: appointments.status,
						startsAt: appointments.startsAt,
						endsAt: appointments.endsAt,
					})
					.from(appointments)
					.where(
						and(
							eq(appointments.id, appointmentId),
							eq(appointments.patientId, auth.patientId),
							eq(appointments.organizationId, auth.organizationId),
						),
					)
					.orderBy(asc(appointments.id))
					.limit(1)
					.for("update");
				if (
					lockedAppRow &&
					explicitEndDate === null &&
					(lockedAppRow.startsAt.getTime() !== appRow.startsAt.getTime() ||
						lockedAppRow.endsAt.getTime() !== appRow.endsAt.getTime())
				) {
					reply.status(409);
					return {
						error: "AppointmentModifiedConcurrently",
						message: "Параметры записи только что изменились. Обновите страницу и повторите перенос.",
					};
				}
				const lockedRescheduleRejection = lockedAppRow
					? checkPortalAppointmentMutable({
							status: lockedAppRow.status,
							startsAt: lockedAppRow.startsAt,
							nowMs: Date.now(),
							cutoffHours,
							clinicTz,
							action: "reschedule",
						})
					: ({
							ok: false as const,
							status: 404,
							error: "AppointmentNotFound",
							message: "Запись на приём не найдена.",
						});
				if (lockedRescheduleRejection) {
					reply.status(lockedRescheduleRejection.status);
					return {
						error: lockedRescheduleRejection.error,
						message: lockedRescheduleRejection.message,
					};
				}

				// 4. Проверка коллизий по врачу, пациенту и креслу
				const resourceConditions = [
					eq(appointments.patientId, auth.patientId),
				];
				if (appRow.doctorUserId) {
					resourceConditions.push(eq(appointments.doctorUserId, appRow.doctorUserId));
				}
				if (selectedChairId) {
					resourceConditions.push(eq(appointments.chairId, selectedChairId));
				}

				const [collision] = await tx
					.select({ id: appointments.id })
					.from(appointments)
					.where(
						and(
							eq(appointments.organizationId, auth.organizationId),
							ne(appointments.id, appointmentId),
							or(...resourceConditions),
							lt(appointments.startsAt, endDate),
							gt(appointments.endsAt, startDate),
							notInArray(appointments.status, [...FREED_APPOINTMENT_STATUSES]),
						),
					)
					.limit(1);

				if (collision) {
					reply.status(409);
					return {
						error: "SlotConflict",
						message: "Выбранное время у врача или в кресле уже занято другой записью. Пожалуйста, выберите другое время.",
					};
				}

				const [updated] = await tx
					.update(appointments)
					.set({
						startsAt: startDate,
						endsAt: endDate,
						chairId: selectedChairId,
						updatedAt: new Date(),
						comment: appRow.comment
							? `${appRow.comment} | [Перенос: ${rescheduleReason}]`
							: `[Перенос: ${rescheduleReason}]`,
					})
					.where(
						and(
							eq(appointments.id, appointmentId),
							eq(appointments.organizationId, auth.organizationId),
						),
					)
					.returning();

					await invalidateAppointmentReminders(
						auth.organizationId,
						appointmentId,
						"Приём перенесён пациентом в личном кабинете",
						tx,
					);

					onTenantTxCommit(() => {
						wsBroker.broadcastToOrganization(auth.organizationId, {
							type: "APPOINTMENT_UPDATED",
							payload: {
								appointmentId,
								status: updated?.status ?? appRow.status,
								source: "portal_reschedule",
							},
						});
						if (updated) {
							void enqueuePushSlotDelta(auth.organizationId, {
								appointmentId,
								doctorUserId: updated.doctorUserId ?? null,
								chairId: updated.chairId ?? null,
								startsAt: updated.startsAt.toISOString(),
								endsAt: updated.endsAt.toISOString(),
								event: "rescheduled",
							});
						}
					});

					return { success: true, appointment: updated };
				});
			} catch (err: unknown) {
				const conflict = handlePortalSlotExclusionError(err, reply);
				if (conflict) return conflict;
				throw err;
			}
		},
	});

	// 20. Get Clinic Doctors for Online Booking (Protected)
	definePublicRoute(server, {
		method: "GET",
		path: "/doctors",
		handler: async ({ request, reply }) => {
			const auth = await extractPortalPatient(request);
			if (!auth) {
				reply.status(401);
				return { error: "Unauthorized" };
			}

			return withTenantReadCtx(auth.organizationId, async (tx) => {
				const [orgRow] = await tx
					.select({ clinicMode: organizations.clinicMode })
					.from(organizations)
					.where(eq(organizations.id, auth.organizationId))
					.limit(1);

				const rawDoctors = await tx
					.select({
						id: users.id,
						fullName: users.fullName,
						specialties: users.specialties,
						role: users.role,
					})
					.from(users)
					.where(
						and(
							eq(users.organizationId, auth.organizationId),
							inArray(users.role, [...BOOKABLE_CLINICAL_ROLES]),
							eq(users.isActive, true),
						),
					)
					.limit(100);

				const list = rawDoctors
					.filter((doc) =>
						isBookableClinician(doc.role, orgRow?.clinicMode, doc.specialties),
					)
					.map(({ id, fullName, specialties }) => ({
						id,
						fullName,
						specialties,
					}));

				return { success: true, doctors: list };
			});
		},
	});
}

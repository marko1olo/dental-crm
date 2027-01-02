import { and, asc, eq, gt, inArray, isNotNull, lt, notInArray } from "drizzle-orm";
import type { FastifyReply } from "fastify";
import {
	buildReservationDateWindowCondition,
	isReservationMatchingChair,
	parseReservationInstant,
	SCHEDULE_RESERVATIONS_QUERY_LIMIT,
} from "../../../db/appointmentsQueryModules/scheduleReservationLockHelpers.js";
import { withTenantReadCtx, type TenantDb } from "../../../db/rls.js";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";
import { createApiLogger } from "../../../observability/logger.js";
import {
	appointments,
	chairs,
	clinics,
	doctorShiftRosters,
	organizations,
	scheduleSlotLeases,
	scheduleTimeReservations,
	users,
} from "../../../db/schema.js";
import { FREED_APPOINTMENT_STATUSES } from "../../appointmentErrors.js";
import {
	type PublicSlotDto,
	CLINIC_LINK_DEAD_MESSAGE,
	DEFAULT_SLOT_MINUTES,
	DEFAULT_TIMEZONE,
	dateSchema,
	organizationIdSchema,
} from "./publicBookingSchemas.js";
import {
	BOOKABLE_CLINICAL_ROLES,
	type ChairOccupiedInterval,
	type DoctorRosterDayOverride,
	type EffectiveMinuteWindow,
	isAnyChairAvailable,
	isBookableClinician,
	localWallTimeToUtc,
	parseRosterClockToMinutes,
	resolveDaySchedule,
	resolveDoctorEffectiveWindows,
} from "../slotAvailabilityEngine.js";
import { resolvePublicBookingPolicyInTx } from "./publicBookingPolicyService.js";
import {
	formatDateIsoInTimeZone,
	formatDateKeyInTimeZone,
	isBookingCategoryAllowed,
	resolveValidIanaTimeZone,
} from "@dental/shared";

export type DatabaseTransaction = TenantDb;

const logger = createApiLogger("publicBookingSlotEngine");

function isRosterRowDayOff(row: {
	readonly role?: string | null | undefined;
	readonly specialty?: string | null | undefined;
	readonly startTime?: string | null | undefined;
	readonly endTime?: string | null | undefined;
}): boolean {
	const offTokens = new Set(["off", "day_off", "vacation", "sick", "leave", "выходной", "отпуск"]);
	const roleNorm = (row.role ?? "").trim().toLowerCase();
	const specNorm = (row.specialty ?? "").trim().toLowerCase();
	if (offTokens.has(roleNorm) || offTokens.has(specNorm)) {
		return true;
	}
	const sMin = parseRosterClockToMinutes(row.startTime);
	const eMin = parseRosterClockToMinutes(row.endTime);
	return sMin === null || eMin === null || eMin <= sMin;
}

export async function loadDoctorRosterIntervalsForDate(
	tx: DatabaseTransaction,
	organizationId: string,
	dateIso: string,
	doctorIds: readonly string[],
): Promise<Map<string, DoctorRosterDayOverride>> {
	const rosterByDoctor = new Map<string, { intervals: EffectiveMinuteWindow[] }>();
	if (doctorIds.length === 0) {
		return new Map();
	}

	const dateRosters = await tx
		.select({
			doctorId: doctorShiftRosters.doctorId,
			startTime: doctorShiftRosters.startTime,
			endTime: doctorShiftRosters.endTime,
			role: doctorShiftRosters.role,
			specialty: doctorShiftRosters.specialty,
		})
		.from(doctorShiftRosters)
		.where(
			and(
				eq(doctorShiftRosters.organizationId, organizationId),
				eq(doctorShiftRosters.dateIso, dateIso),
				inArray(doctorShiftRosters.doctorId, [...doctorIds]),
			),
		);

	for (const row of dateRosters) {
		let bucket = rosterByDoctor.get(row.doctorId);
		if (!bucket) {
			bucket = { intervals: [] };
			rosterByDoctor.set(row.doctorId, bucket);
		}
		if (isRosterRowDayOff(row)) {
			continue;
		}
		const sMin = parseRosterClockToMinutes(row.startTime);
		const eMin = parseRosterClockToMinutes(row.endTime);
		if (sMin === null || eMin === null || eMin <= sMin) continue;
		bucket.intervals.push({ startMinute: sMin, endMinute: eMin });
	}

	const result = new Map<string, DoctorRosterDayOverride>();
	for (const [docId, bucket] of rosterByDoctor) {
		result.set(docId, {
			hasExplicitRoster: true,
			intervals: bucket.intervals,
		});
	}
	return result;
}

export interface SlotCalculationOptions {
	organizationId: string;
	date: string;
	requestedDoctorId?: string | undefined;
	serviceCategory?: string | undefined;
	/** Optional override for callers/tests checking horizon explicitly. Defaults to true when running from public HTTP endpoints. */
	enforcePolicyLimits?: boolean | undefined;
	/** Optional clock injection for deterministic timezone/horizon checks. */
	now?: Date | undefined;
}

export type SlotCalculationResult =
	| {
			success: true;
			slots: PublicSlotDto[];
	  }
	| {
			success: false;
			statusCode: number;
			error: string;
			message: string;
	  };

/**
 * Pure Slot Engine: calculates available schedule slots for an organization and date.
 * Enforces clinic schedule, doctor shift rosters & schedule windows, slot leases,
 * double-booking guard, and timezone offsets.
 */
export async function calculateAvailableSlots(
	tx: DatabaseTransaction,
	options: SlotCalculationOptions,
): Promise<SlotCalculationResult> {
	const { organizationId, date, requestedDoctorId, serviceCategory, enforcePolicyLimits = false, now } = options;
	const nowDate = now ?? new Date();

	const [org] = await tx
		.select({
			clinicSchedule: organizations.clinicSchedule,
			clinicMode: organizations.clinicMode,
		})
		.from(organizations)
		.where(eq(organizations.id, organizationId))
		.limit(1);

	if (!org) {
		return {
			success: false,
			statusCode: 404,
			error: "ClinicNotFound",
			message: CLINIC_LINK_DEAD_MESSAGE,
		};
	}

	const [clinic] = await tx
		.select({ timezone: clinics.timezone })
		.from(clinics)
		.where(eq(clinics.organizationId, organizationId))
		.orderBy(asc(clinics.createdAt), asc(clinics.id))
		.limit(1);

	const timeZone = resolveValidIanaTimeZone(clinic?.timezone, DEFAULT_TIMEZONE);
	const schedule: unknown = org.clinicSchedule;
	const policy = await resolvePublicBookingPolicyInTx(tx, organizationId, schedule);
	if (enforcePolicyLimits && !policy.onlineBookingEnabled) {
		return {
			success: false,
			statusCode: 403,
			error: "OnlineBookingDisabled",
			message: "Онлайн-запись в эту клинику сейчас закрыта. Позвоните администратору.",
		};
	}
	if (
		enforcePolicyLimits &&
		serviceCategory &&
		!isBookingCategoryAllowed(serviceCategory, policy.allowedServicesMode)
	) {
		return {
			success: false,
			statusCode: 403,
			error: "ServiceCategoryNotAllowed",
			message: "Выбранная услуга недоступна для самостоятельной записи. Выберите другую категорию или позвоните в клинику.",
		};
	}
	const slotMinutes = policy.slotDurationMinutes || DEFAULT_SLOT_MINUTES;

	const [wyStr, wmStr, wdStr] = date.split("-");
	const wy = Number.parseInt(wyStr ?? "", 10);
	const wm = Number.parseInt(wmStr ?? "", 10);
	const wd = Number.parseInt(wdStr ?? "", 10);
	if (!Number.isFinite(wy) || !Number.isFinite(wm) || !Number.isFinite(wd)) {
		return {
			success: false,
			statusCode: 400,
			error: "BookingDateInvalid",
			message:
				"Дату приёма сервер не разобрал. Выберите корректную дату в формате YYYY-MM-DD.",
		};
	}
	if (enforcePolicyLimits && policy.hasExplicitHorizonDays) {
		const todayYmd = formatDateKeyInTimeZone(nowDate, timeZone);
		const todayUtcMs = Date.parse(`${todayYmd}T00:00:00.000Z`);
		const targetUtcMs = Date.parse(`${date}T00:00:00.000Z`);
		if (Number.isFinite(todayUtcMs) && Number.isFinite(targetUtcMs)) {
			const diffDays = Math.round((targetUtcMs - todayUtcMs) / 86_400_000);
			if (diffDays > policy.bookingHorizonDays) {
				return {
					success: false,
					statusCode: 400,
					error: "BookingHorizonExceeded",
					message: `Онлайн-запись открыта не дальше чем на ${policy.bookingHorizonDays} дн. вперёд. Выберите более раннюю дату.`,
				};
			}
		}
	}
	const calendarWeekday = new Date(Date.UTC(wy, wm - 1, wd)).getUTCDay();
	const clinicDaySchedule = resolveDaySchedule(schedule, calendarWeekday);

	if (!clinicDaySchedule.isWorking) {
		return {
			success: false,
			statusCode: 409,
			error: "ClinicClosedThatDay",
			message: "В этот день клиника не работает. Выберите другую дату.",
		};
	}
	if (clinicDaySchedule.closeMinute <= clinicDaySchedule.openMinute) {
		return {
			success: false,
			statusCode: 409,
			error: "ClinicHoursMisconfigured",
			message:
				"Часы приёма на этот день у клиники заданы неверно. Выберите другую дату или позвоните в клинику.",
		};
	}

	// Load target clinical doctors (including solo_doctor owner)
	const doctorConditions = [
		eq(users.organizationId, organizationId),
		inArray(users.role, [...BOOKABLE_CLINICAL_ROLES]),
		eq(users.isActive, true),
	];
	if (requestedDoctorId) {
		doctorConditions.push(eq(users.id, requestedDoctorId));
	}

	const rawDoctors = await tx
		.select({
			id: users.id,
			fullName: users.fullName,
			role: users.role,
			specialties: users.specialties,
			workingHours: users.workingHours,
		})
		.from(users)
		.where(and(...doctorConditions));

	const targetDoctors = rawDoctors.filter((doc) =>
		isBookableClinician(doc.role, org.clinicMode, doc.specialties),
	);

	if (targetDoctors.length === 0) {
		if (requestedDoctorId) {
			return {
				success: false,
				statusCode: 404,
				error: "DoctorNotFound",
				message: "Выбранный врач не найден или не принимает в этой клинике.",
			};
		}
		return { success: true, slots: [] };
	}

	// Load active physical clinic chairs to prevent chair double-booking 409 collisions
	const activeChairs = await tx
		.select({ id: chairs.id, name: chairs.name })
		.from(chairs)
		.where(
			and(
				eq(chairs.organizationId, organizationId),
				eq(chairs.isActive, true),
			),
		);
	const activeChairIds = activeChairs.map((c) => c.id);

	const lockedReservations = await tx
		.select({
			chairName: scheduleTimeReservations.chairName,
			startTime: scheduleTimeReservations.startTime,
			endTime: scheduleTimeReservations.endTime,
		})
		.from(scheduleTimeReservations)
		.where(
			and(
				eq(scheduleTimeReservations.organizationId, organizationId),
				eq(scheduleTimeReservations.bookingLocked, true),
				buildReservationDateWindowCondition(date, date, 1),
			),
		)
		.orderBy(asc(scheduleTimeReservations.startTime), asc(scheduleTimeReservations.id))
		.limit(SCHEDULE_RESERVATIONS_QUERY_LIMIT);
	if (lockedReservations.length === SCHEDULE_RESERVATIONS_QUERY_LIMIT) {
		logger.warn(
			{ organizationId, date, limit: SCHEDULE_RESERVATIONS_QUERY_LIMIT },
			"scheduleTimeReservations hit safety limit in publicBookingSlotEngine",
		);
	}

	// Load explicit doctor shift rosters for the target date
	const doctorIds = targetDoctors.map((d) => d.id);
	const rosterIntervalsByDoctor = await loadDoctorRosterIntervalsForDate(
		tx,
		organizationId,
		date,
		doctorIds,
	);

	// Load appointments and active slot leases on this date
	const dayStartUtc = localWallTimeToUtc(date, 0, timeZone);
	const dayEndUtc = new Date(dayStartUtc.getTime() + 24 * 60 * 60_000);

	const existingApps = await tx
		.select({
			doctorUserId: appointments.doctorUserId,
			startsAt: appointments.startsAt,
			endsAt: appointments.endsAt,
		})
		.from(appointments)
		.where(
			and(
				eq(appointments.organizationId, organizationId),
				inArray(appointments.doctorUserId, doctorIds),
				lt(appointments.startsAt, dayEndUtc),
				gt(appointments.endsAt, dayStartUtc),
				notInArray(appointments.status, [...FREED_APPOINTMENT_STATUSES]),
			),
		);

	const activeLeases = await tx
		.select({
			doctorUserId: scheduleSlotLeases.doctorUserId,
			chairId: scheduleSlotLeases.chairId,
			startsAt: scheduleSlotLeases.startsAt,
			endsAt: scheduleSlotLeases.endsAt,
		})
		.from(scheduleSlotLeases)
		.where(
			and(
				eq(scheduleSlotLeases.organizationId, organizationId),
				gt(scheduleSlotLeases.expiresAt, nowDate),
				lt(scheduleSlotLeases.startsAt, dayEndUtc),
				gt(scheduleSlotLeases.endsAt, dayStartUtc),
			),
		);

	const chairAppointments =
		activeChairIds.length > 0
			? await tx
					.select({
						chairId: appointments.chairId,
						startsAt: appointments.startsAt,
						endsAt: appointments.endsAt,
					})
					.from(appointments)
					.where(
						and(
							eq(appointments.organizationId, organizationId),
							isNotNull(appointments.chairId),
							lt(appointments.startsAt, dayEndUtc),
							gt(appointments.endsAt, dayStartUtc),
							notInArray(appointments.status, [
								...FREED_APPOINTMENT_STATUSES,
							]),
						),
					)
			: [];

	const occupiedChairIntervals: ChairOccupiedInterval[] = chairAppointments
		.filter((a): a is { chairId: string; startsAt: Date; endsAt: Date } => Boolean(a.chairId))
		.map((a) => ({
			chairId: a.chairId,
			startMs: new Date(a.startsAt).getTime(),
			endMs: new Date(a.endsAt).getTime(),
		}));

	for (const lease of activeLeases) {
		if (lease.chairId) {
			occupiedChairIntervals.push({
				chairId: lease.chairId,
				startMs: new Date(lease.startsAt).getTime(),
				endMs: new Date(lease.endsAt).getTime(),
			});
		}
	}

	const globalReservedIntervals: Array<{ startMs: number; endMs: number }> = [];
	for (const res of lockedReservations) {
		const rStartMs = parseReservationInstant(res.startTime, timeZone);
		const rEndMs = parseReservationInstant(res.endTime, timeZone);
		if (rStartMs === null || rEndMs === null || rEndMs <= rStartMs) continue;
		if (rStartMs >= dayEndUtc.getTime() || rEndMs <= dayStartUtc.getTime()) continue;
		if (activeChairs.length === 0) {
			if (isReservationMatchingChair(res.chairName, null)) {
				globalReservedIntervals.push({ startMs: rStartMs, endMs: rEndMs });
			}
		} else {
			for (const ch of activeChairs) {
				if (isReservationMatchingChair(res.chairName, ch.name)) {
					occupiedChairIntervals.push({
						chairId: ch.id,
						startMs: rStartMs,
						endMs: rEndMs,
					});
				}
			}
		}
	}

	const nowMs = nowDate.getTime();
	const earliestAllowedStartMs = enforcePolicyLimits
		? nowMs + policy.minHoursBeforeAppointment * 3_600_000
		: nowMs;
	const slotUnionMap = new Map<
		string,
		{ time: string; startsAt: string; endsAt: string; doctorIds: Set<string> }
	>();

	let totalDoctorWindows = 0;

	for (const doctor of targetDoctors) {
		const workingWindows = resolveDoctorEffectiveWindows({
			clinicDay: clinicDaySchedule,
			doctorWorkingHours: doctor.workingHours,
			weekday: calendarWeekday,
			rosterOverride: rosterIntervalsByDoctor.get(doctor.id),
			minSlotMinutes: slotMinutes,
		});
		if (workingWindows.length === 0) {
			continue;
		}

		totalDoctorWindows += 1;
		const doctorApps = existingApps.filter((a) => a.doctorUserId === doctor.id);
		const doctorLeases = activeLeases.filter((l) => l.doctorUserId === doctor.id);

		for (const effectiveWindow of workingWindows) {
			for (
				let minute = effectiveWindow.startMinute;
				minute + slotMinutes <= effectiveWindow.endMinute;
				minute += slotMinutes
			) {
				const slotStart = localWallTimeToUtc(date, minute, timeZone);
				const slotEnd = new Date(slotStart.getTime() + slotMinutes * 60_000);
				const slotStartMs = slotStart.getTime();
				const slotEndMs = slotEnd.getTime();

				if (slotStartMs <= earliestAllowedStartMs) continue;

				const globalBlocked = globalReservedIntervals.some(
					(iv) => slotStartMs < iv.endMs && slotEndMs > iv.startMs,
				);
				if (globalBlocked) continue;

				const chairAvailable = isAnyChairAvailable(
					activeChairIds,
					occupiedChairIntervals,
					slotStartMs,
					slotEndMs,
				);
				if (!chairAvailable) {
					continue;
				}

				const isTakenByAppt = doctorApps.some((app) => {
					const appStart = new Date(app.startsAt).getTime();
					const appEnd = new Date(app.endsAt).getTime();
					return slotStartMs < appEnd && slotEndMs > appStart;
				});
				if (isTakenByAppt) continue;

				const isTakenByLease = doctorLeases.some((lease) => {
					const leaseStart = new Date(lease.startsAt).getTime();
					const leaseEnd = new Date(lease.endsAt).getTime();
					return slotStartMs < leaseEnd && slotEndMs > leaseStart;
				});
				if (isTakenByLease) continue;

				const startsAtIso = slotStart.toISOString();
				const existingSlot = slotUnionMap.get(startsAtIso);
				if (existingSlot) {
					existingSlot.doctorIds.add(doctor.id);
				} else {
					const hh = Math.floor(minute / 60).toString().padStart(2, "0");
					const mm = (minute % 60).toString().padStart(2, "0");
					slotUnionMap.set(startsAtIso, {
						time: `${hh}:${mm}`,
						startsAt: startsAtIso,
						endsAt: slotEnd.toISOString(),
						doctorIds: new Set([doctor.id]),
					});
				}
			}
		}
	}

	if (requestedDoctorId && totalDoctorWindows === 0) {
		return { success: true, slots: [] };
	}

	const sortedSlots: PublicSlotDto[] = Array.from(slotUnionMap.values())
		.sort((a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime())
		.map((s) => ({
			time: s.time,
			startsAt: s.startsAt,
			endsAt: s.endsAt,
			availableDoctorIds: Array.from(s.doctorIds),
		}));

	return { success: true, slots: sortedSlots };
}

export interface NextOpenDateOptions {
	organizationId: string;
	fromDate?: string | undefined;
	requestedDoctorId?: string | undefined;
	serviceCategory?: string | undefined;
	now?: Date | undefined;
}

export type NextOpenDateResult =
	| {
			success: true;
			nextOpenDate: string | null;
			checkedDays: number;
	  }
	| {
			success: false;
			statusCode: number;
			error: string;
			message: string;
	  };

const MAX_NEXT_OPEN_SCAN_DAYS = 90;

/**
 * Finds the nearest date (inclusive of `fromDate`, clamped to clinic `today`) with at least one
 * bookable slot inside the clinic booking horizon (capped at 90 days) without emitting 409 probes.
 * Closed weekdays are skipped in memory; zero PII is returned.
 */
export async function findNextOpenBookingDate(
	tx: DatabaseTransaction,
	options: NextOpenDateOptions,
): Promise<NextOpenDateResult> {
	const { organizationId, fromDate, requestedDoctorId, serviceCategory, now } = options;
	const nowDate = now ?? new Date();

	const [org] = await tx
		.select({
			clinicSchedule: organizations.clinicSchedule,
			clinicMode: organizations.clinicMode,
		})
		.from(organizations)
		.where(eq(organizations.id, organizationId))
		.limit(1);

	if (!org) {
		return {
			success: false,
			statusCode: 404,
			error: "ClinicNotFound",
			message: CLINIC_LINK_DEAD_MESSAGE,
		};
	}

	const [clinic] = await tx
		.select({ timezone: clinics.timezone })
		.from(clinics)
		.where(eq(clinics.organizationId, organizationId))
		.orderBy(asc(clinics.createdAt), asc(clinics.id))
		.limit(1);

	const timeZone = resolveValidIanaTimeZone(clinic?.timezone, DEFAULT_TIMEZONE);
	const policy = await resolvePublicBookingPolicyInTx(tx, organizationId, org.clinicSchedule);

	if (!policy.onlineBookingEnabled) {
		return {
			success: false,
			statusCode: 403,
			error: "OnlineBookingDisabled",
			message: "Онлайн-запись в эту клинику сейчас закрыта. Позвоните администратору.",
		};
	}
	if (
		serviceCategory &&
		!isBookingCategoryAllowed(serviceCategory, policy.allowedServicesMode)
	) {
		return {
			success: false,
			statusCode: 403,
			error: "ServiceCategoryNotAllowed",
			message: "Выбранная услуга недоступна для самостоятельной записи. Выберите другую категорию или позвоните в клинику.",
		};
	}

	const todayYmd = formatDateKeyInTimeZone(nowDate, timeZone);
	const todayUtcMs = Date.parse(`${todayYmd}T00:00:00.000Z`);
	const horizonDays = Math.min(Math.max(policy.bookingHorizonDays, 1), MAX_NEXT_OPEN_SCAN_DAYS);
	const maxUtcMs = todayUtcMs + horizonDays * 86_400_000;
	const effectiveStartYmd = fromDate && fromDate >= todayYmd ? fromDate : todayYmd;
	const startUtcMs = Date.parse(`${effectiveStartYmd}T00:00:00.000Z`);

	if (!Number.isFinite(todayUtcMs) || !Number.isFinite(startUtcMs)) {
		return {
			success: false,
			statusCode: 400,
			error: "BookingDateInvalid",
			message: "Дату приёма сервер не разобрал. Выберите корректную дату в формате YYYY-MM-DD.",
		};
	}
	if (startUtcMs > maxUtcMs) {
		return { success: true, nextOpenDate: null, checkedDays: 0 };
	}

	let checkedDays = 0;
	for (
		let curUtcMs = startUtcMs;
		checkedDays < MAX_NEXT_OPEN_SCAN_DAYS && curUtcMs <= maxUtcMs;
		curUtcMs += 86_400_000
	) {
		checkedDays += 1;
		const candidateDate = formatDateIsoInTimeZone(new Date(curUtcMs), "UTC");
		const weekday = new Date(curUtcMs).getUTCDay();
		const clinicDay = resolveDaySchedule(org.clinicSchedule, weekday);
		if (!clinicDay.isWorking || clinicDay.closeMinute <= clinicDay.openMinute) {
			continue;
		}
		const dayResult = await calculateAvailableSlots(tx, {
			organizationId,
			date: candidateDate,
			requestedDoctorId,
			serviceCategory,
			enforcePolicyLimits: true,
			now: nowDate,
		});
		if (!dayResult.success) {
			if (dayResult.statusCode === 409) {
				continue;
			}
			return dayResult;
		}
		if (dayResult.slots.length > 0) {
			return {
				success: true,
				nextOpenDate: candidateDate,
				checkedDays,
			};
		}
	}

	return {
		success: true,
		nextOpenDate: null,
		checkedDays,
	};
}

export const handleNextOpenDateQuery = async (
	organizationId: string,
	fromDate: string | undefined,
	requestedDoctorId: string | undefined,
	reply: FastifyReply,
	serviceCategory?: string | undefined,
) => {
	if (!organizationIdSchema.safeParse(organizationId).success) {
		return reply.status(404).send({
			error: "ClinicNotFound",
			message: CLINIC_LINK_DEAD_MESSAGE,
		});
	}
	if (fromDate !== undefined && !dateSchema.safeParse(fromDate).success) {
		return reply.status(400).send({
			error: "BookingDateInvalid",
			message: "Дату приёма сервер не разобрал. Выберите корректную дату в формате YYYY-MM-DD.",
		});
	}

	return withTenantReadCtx(organizationId, async (tx) => {
		const result = await findNextOpenBookingDate(tx, {
			organizationId,
			fromDate,
			requestedDoctorId,
			serviceCategory,
		});
		if (!result.success) {
			return reply
				.status(result.statusCode)
				.send({ error: result.error, message: result.message });
		}
		return {
			nextOpenDate: result.nextOpenDate,
			checkedDays: result.checkedDays,
		};
	});
};

/**
 * Core Slot Generation Handler:
 * Supports both single-doctor queries and multi-doctor union aggregation.
 */
export const handleSlotsQuery = async (
	organizationId: string,
	date: string,
	requestedDoctorId: string | undefined,
	reply: FastifyReply,
	serviceCategory?: string | undefined,
) => {
	if (!organizationIdSchema.safeParse(organizationId).success) {
		return reply.status(404).send({
			error: "ClinicLinkInvalid",
			message: CLINIC_LINK_DEAD_MESSAGE,
		});
	}
	if (!dateSchema.safeParse(date).success) {
		return reply.status(400).send({
			error: "BookingDateInvalid",
			message:
				"Дату приёма сервер не разобрал. Выберите корректную дату в формате YYYY-MM-DD.",
		});
	}

	return withTenantReadCtx(organizationId, async (tx) => {
		const result = await calculateAvailableSlots(tx, {
			organizationId,
			date,
			requestedDoctorId,
			serviceCategory,
			enforcePolicyLimits: true,
		});

		if (!result.success) {
			return reply
				.status(result.statusCode)
				.send({ error: result.error, message: result.message });
		}

		return result.slots;
	});
};

/**
 * Loads bookable doctors for an organization.
 */
export async function handleDoctorList(
	organizationId: string,
	reply: FastifyReply,
) {
	if (!organizationIdSchema.safeParse(organizationId).success) {
		return reply.status(404).send({
			error: "ClinicLinkInvalid",
			message: CLINIC_LINK_DEAD_MESSAGE,
		});
	}

	return withTenantReadCtx(organizationId, async (tx) => {
		const [organization] = await tx
			.select({
				id: organizations.id,
				clinicMode: organizations.clinicMode,
				clinicSchedule: organizations.clinicSchedule,
			})
			.from(organizations)
			.where(eq(organizations.id, organizationId))
			.limit(1);
		if (!organization) {
			return reply.status(404).send({
				error: "ClinicNotFound",
				message: CLINIC_LINK_DEAD_MESSAGE,
			});
		}

		const policy = await resolvePublicBookingPolicyInTx(
			tx,
			organizationId,
			organization.clinicSchedule,
		);
		if (!policy.onlineBookingEnabled) {
			return reply.status(403).send({
				error: "OnlineBookingDisabled",
				message: "Онлайн-запись в эту клинику сейчас закрыта. Позвоните администратору.",
			});
		}

		const [clinicRow] = await tx
			.select({ timezone: clinics.timezone })
			.from(clinics)
			.where(eq(clinics.organizationId, organizationId))
			.orderBy(asc(clinics.createdAt), asc(clinics.id))
			.limit(1);
		const timeZone = resolveValidIanaTimeZone(clinicRow?.timezone, DEFAULT_TIMEZONE);

		const rawDoctors = await tx
			.select({
				id: users.id,
				fullName: users.fullName,
				specialties: users.specialties,
				role: users.role,
				workingHours: users.workingHours,
			})
			.from(users)
			.where(
				and(
					eq(users.organizationId, organizationId),
					inArray(users.role, [...BOOKABLE_CLINICAL_ROLES]),
					eq(users.isActive, true),
				),
			)
			.limit(50);

		const bookableDoctors = rawDoctors.filter((doc) =>
			isBookableClinician(doc.role, organization.clinicMode, doc.specialties),
		);

		let filteredDoctors = bookableDoctors;
		if (policy.onlyDoctorsWithActiveShifts && bookableDoctors.length > 0) {
			const horizonCheckDays = Math.min(Math.max(policy.bookingHorizonDays, 1), 30);
			const todayYmd = formatDateKeyInTimeZone(new Date(), timeZone);
			const todayUtcMs = Date.parse(`${todayYmd}T00:00:00.000Z`);
			const dateCandidates: Array<{ dateIso: string; weekday: number }> = [];
			for (let offset = 0; offset <= horizonCheckDays; offset += 1) {
				const d = new Date(todayUtcMs + offset * 86_400_000);
				dateCandidates.push({
					dateIso: formatDateIsoInTimeZone(d, "UTC"),
					weekday: d.getUTCDay(),
				});
			}
			const dateIsos = dateCandidates.map((c) => c.dateIso);
			const rosterRows = await tx
				.select({
					doctorId: doctorShiftRosters.doctorId,
					dateIso: doctorShiftRosters.dateIso,
					startTime: doctorShiftRosters.startTime,
					endTime: doctorShiftRosters.endTime,
					role: doctorShiftRosters.role,
					specialty: doctorShiftRosters.specialty,
				})
				.from(doctorShiftRosters)
				.where(
					and(
						eq(doctorShiftRosters.organizationId, organizationId),
						inArray(doctorShiftRosters.doctorId, bookableDoctors.map((d) => d.id)),
						inArray(doctorShiftRosters.dateIso, dateIsos),
					),
				);
			const rosterByDocAndDate = new Map<string, DoctorRosterDayOverride>();
			for (const row of rosterRows) {
				const key = `${row.doctorId}|${row.dateIso}`;
				const existing = rosterByDocAndDate.get(key) ?? {
					hasExplicitRoster: true,
					intervals: [],
				};
				if (!isRosterRowDayOff(row)) {
					const sMin = parseRosterClockToMinutes(row.startTime);
					const eMin = parseRosterClockToMinutes(row.endTime);
					if (sMin !== null && eMin !== null && eMin > sMin) {
						rosterByDocAndDate.set(key, {
							hasExplicitRoster: true,
							intervals: [...existing.intervals, { startMinute: sMin, endMinute: eMin }],
						});
						continue;
					}
				}
				rosterByDocAndDate.set(key, existing);
			}
			filteredDoctors = bookableDoctors.filter((doc) =>
				dateCandidates.some((cand) => {
					const clinicDay = resolveDaySchedule(organization.clinicSchedule, cand.weekday);
					const windows = resolveDoctorEffectiveWindows({
						clinicDay,
						doctorWorkingHours: doc.workingHours,
						weekday: cand.weekday,
						rosterOverride: rosterByDocAndDate.get(`${doc.id}|${cand.dateIso}`),
						minSlotMinutes: policy.slotDurationMinutes,
					});
					return windows.length > 0;
				}),
			);
		}

		const doctorsList = filteredDoctors.map(({ id, fullName, specialties }) => ({
			id,
			fullName,
			...(policy.showDoctorExperience ? { specialties } : { specialties: [] }),
		}));

		if (doctorsList.length === 0) {
			return reply.status(503).send({
				error: "NoBookableDoctors",
				message:
					"В этой клинике пока нет ни одного врача, открытого для записи через сайт. Позвоните в клинику — там запишут на приём.",
			});
		}

		return doctorsList;
	});
}


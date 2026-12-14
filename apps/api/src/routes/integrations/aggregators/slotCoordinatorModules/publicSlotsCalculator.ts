import { resolveValidIanaTimeZone, shiftCalendarDay } from "@dental/shared";
import { getClinicDayBoundsUtc, getClinicTodayYmd } from "@dental/shared/time/clinicTime";
import { and, asc, eq, gt, lt, notInArray } from "drizzle-orm";
import type { TenantDb } from "../../../../db/rls.js";
import {
	appointments,
	chairs,
	medflexDoctorMappings,
	organizations,
	scheduleSlotLeases,
	scheduleTimeReservations,
	serviceCatalogItems,
	users,
} from "../../../../db/schema.js";
import { clinicTimeZone as loadClinicTimeZone } from "../../../../services/reports/managerReports/timezone.js";
import { isInternalTechnicalPosition } from "../../prodoctorov/index.js";
import { resolveClinicPrimaryIdInTx } from "../aggregatorConfigService.js";
import type {
	AggregatorChannel,
	AggregatorPublicDoctorSlots,
	AggregatorPublicSlotsResult,
	AggregatorSlotsQuery,
} from "../aggregatorTypes.js";
import {
	defaultFallbackTimeZoneForChannel,
	FREED_STATUSES,
	toBigIntKopecks,
	UUID_RE,
} from "./slotCoordinatorHelpers.js";
import { computeAvailableSlotsForDoctor } from "./slotWindowCalculator.pure.js";

export async function calculatePublicSlotsForAggregatorInTx(
	tx: TenantDb,
	params: {
		readonly organizationId: string;
		readonly channel: AggregatorChannel;
		readonly query: AggregatorSlotsQuery;
		readonly now?: Date | undefined;
	},
): Promise<AggregatorPublicSlotsResult> {
	const { organizationId, channel, query } = params;
	const now = params.now ?? new Date();

	const [{ clinicId, timezone: clinicRowTz }, rawClinicTz, orgRow] = await Promise.all([
		resolveClinicPrimaryIdInTx(tx, organizationId),
		loadClinicTimeZone(organizationId, tx),
		tx
			.select({ clinicSchedule: organizations.clinicSchedule })
			.from(organizations)
			.where(eq(organizations.id, organizationId))
			.limit(1)
			.then((rows) => rows[0] ?? null),
	]);

	const tz = resolveValidIanaTimeZone(
		rawClinicTz ?? clinicRowTz,
		defaultFallbackTimeZoneForChannel(channel),
	);

	const todayYmd = getClinicTodayYmd(tz, now);
	const effectiveStartYmd = query.startDate ?? todayYmd;
	const maxEndYmd = shiftCalendarDay(effectiveStartYmd, 30);
	const defaultEndYmd = shiftCalendarDay(effectiveStartYmd, 7);
	let effectiveEndYmd = query.endDate ?? defaultEndYmd;
	if (effectiveEndYmd > maxEndYmd) effectiveEndYmd = maxEndYmd;
	if (effectiveEndYmd < effectiveStartYmd) effectiveEndYmd = effectiveStartYmd;

	// Резолюция врача (только role="doctor" без утечки администраторов/пациентов)
	let resolvedDoctorId: string | undefined;
	let requestedDoctorNotFound = false;
	if (query.doctorId) {
		const [mapped] = await tx
			.select({ staffId: medflexDoctorMappings.staffId })
			.from(medflexDoctorMappings)
			.where(
				and(
					eq(medflexDoctorMappings.organizationId, organizationId),
					eq(medflexDoctorMappings.externalDoctorId, query.doctorId),
					eq(medflexDoctorMappings.isSyncEnabled, true),
				),
			)
			.limit(1);
		if (mapped) {
			resolvedDoctorId = mapped.staffId;
		} else if (UUID_RE.test(query.doctorId)) {
			resolvedDoctorId = query.doctorId;
		} else {
			requestedDoctorNotFound = true;
		}
	}

	const doctorConditions = [
		eq(users.organizationId, organizationId),
		eq(users.isActive, true),
		eq(users.role, "doctor"),
	];
	if (resolvedDoctorId) {
		doctorConditions.push(eq(users.id, resolvedDoctorId));
	}

	const activeDoctors = requestedDoctorNotFound
		? []
		: await tx
				.select({
					id: users.id,
					fullName: users.fullName,
					specialties: users.specialties,
					workingHours: users.workingHours,
				})
				.from(users)
				.where(and(...doctorConditions))
				.orderBy(asc(users.id))
				.limit(100);

	const startBounds = getClinicDayBoundsUtc(effectiveStartYmd, tz);
	const endBounds = getClinicDayBoundsUtc(effectiveEndYmd, tz);

	const [activeChairs, busyAppts, activeLeases, reservations, catalogItems] = await Promise.all([
		tx
			.select({ id: chairs.id, name: chairs.name })
			.from(chairs)
			.where(and(eq(chairs.organizationId, organizationId), eq(chairs.isActive, true)))
			.orderBy(asc(chairs.id))
			.limit(100),
		tx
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
					notInArray(appointments.status, [...FREED_STATUSES]),
					lt(appointments.startsAt, endBounds.endUtc),
					gt(appointments.endsAt, startBounds.startUtc),
				),
			)
			.limit(2000),
		tx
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
					gt(scheduleSlotLeases.expiresAt, now),
					lt(scheduleSlotLeases.startsAt, endBounds.endUtc),
					gt(scheduleSlotLeases.endsAt, startBounds.startUtc),
				),
			)
			.limit(500),
		tx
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
				),
			)
			.limit(500),
		tx
			.select({
				title: serviceCatalogItems.title,
				category: serviceCatalogItems.category,
				specialty: serviceCatalogItems.specialty,
				priceKopecks: serviceCatalogItems.priceKopecks,
				basePriceKopecks: serviceCatalogItems.basePriceKopecks,
				code: serviceCatalogItems.code,
			})
			.from(serviceCatalogItems)
			.where(
				and(
					eq(serviceCatalogItems.organizationId, organizationId),
					eq(serviceCatalogItems.isActive, true),
				),
			)
			.orderBy(asc(serviceCatalogItems.id))
			.limit(200),
	]);

	const clinicalServices = catalogItems.filter(
		(s) => !isInternalTechnicalPosition(s) && toBigIntKopecks(s.priceKopecks, s.basePriceKopecks) > 0n,
	);
	const defaultConsultation =
		clinicalServices.find((s) => s.category === "consultation") ?? clinicalServices[0] ?? null;

	const durationMinutes = query.durationMinutes;
	const minFutureMs = now.getTime() + 15 * 60_000;

	const doctorsOut: AggregatorPublicDoctorSlots[] = [];
	let totalAvailableSlots = 0;

	for (const doctor of activeDoctors) {
		const doctorSlots = computeAvailableSlotsForDoctor({
			clinicId,
			doctor,
			clinicSchedule: orgRow?.clinicSchedule,
			tz,
			effectiveStartYmd,
			effectiveEndYmd,
			durationMinutes,
			minFutureMs,
			activeChairs,
			busyAppts,
			activeLeases,
			reservations,
			clinicalServices,
			defaultConsultation,
		});
		totalAvailableSlots += doctorSlots.availableSlotsCount;
		doctorsOut.push(doctorSlots);
	}

	return {
		success: true,
		channel,
		clinicId,
		clinicTimeZone: tz,
		startDate: effectiveStartYmd,
		endDate: effectiveEndYmd,
		totalAvailableSlots,
		doctors: doctorsOut,
	};
}

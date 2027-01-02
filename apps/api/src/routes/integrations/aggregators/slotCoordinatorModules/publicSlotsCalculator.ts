import { resolveValidIanaTimeZone, shiftCalendarDay } from "@dental/shared";
import { getClinicDayBoundsUtc, getClinicTodayYmd } from "@dental/shared/time/clinicTime";
import { and, asc, eq, gt, inArray, lt, notInArray } from "drizzle-orm";
import {
	buildReservationDateWindowCondition,
	SCHEDULE_RESERVATIONS_QUERY_LIMIT,
} from "../../../../db/appointmentsQueryModules/scheduleReservationLockHelpers.js";
import type { TenantDb } from "../../../../db/rls.js";
import { createApiLogger } from "../../../../observability/logger.js";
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
import {
	BOOKABLE_CLINICAL_ROLES,
	isBookableClinician,
} from "../../../publicBooking/slotAvailabilityEngine.js";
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

const logger = createApiLogger("publicSlotsCalculator");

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

	const { clinicId, timezone: clinicRowTz } = await resolveClinicPrimaryIdInTx(
		tx,
		organizationId,
	);
	const rawClinicTz = await loadClinicTimeZone(organizationId, tx);
	const [orgRow = null] = await tx
		.select({
			clinicSchedule: organizations.clinicSchedule,
			clinicMode: organizations.clinicMode,
		})
		.from(organizations)
		.where(eq(organizations.id, organizationId))
		.limit(1);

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

	// Резолюция врача через SSOT BOOKABLE_CLINICAL_ROLES + isBookableClinician (вкл. solo_doctor owner; без утечки неклинических ролей и владельца-инвестора)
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
		inArray(users.role, [...BOOKABLE_CLINICAL_ROLES]),
	];
	if (resolvedDoctorId) {
		doctorConditions.push(eq(users.id, resolvedDoctorId));
	}

	const candidateDoctors = requestedDoctorNotFound
		? []
		: await tx
				.select({
					id: users.id,
					fullName: users.fullName,
					role: users.role,
					specialties: users.specialties,
					workingHours: users.workingHours,
					isMedicalWorker: users.isMedicalWorker,
				})
				.from(users)
				.where(and(...doctorConditions))
				.orderBy(asc(users.id))
				.limit(100);

	const activeDoctors = candidateDoctors.filter(
		(doc) =>
			doc.isMedicalWorker !== false &&
			isBookableClinician(doc.role, orgRow?.clinicMode, doc.specialties),
	);

	const startBounds = getClinicDayBoundsUtc(effectiveStartYmd, tz);
	const endBounds = getClinicDayBoundsUtc(effectiveEndYmd, tz);

	const activeChairs = await tx
		.select({ id: chairs.id, name: chairs.name })
		.from(chairs)
		.where(and(eq(chairs.organizationId, organizationId), eq(chairs.isActive, true)))
		.orderBy(asc(chairs.id))
		.limit(100);
	const busyAppts = await tx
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
		.limit(2000);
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
				gt(scheduleSlotLeases.expiresAt, now),
				lt(scheduleSlotLeases.startsAt, endBounds.endUtc),
				gt(scheduleSlotLeases.endsAt, startBounds.startUtc),
			),
		)
		.limit(500);
	const reservations = await tx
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
				buildReservationDateWindowCondition(effectiveStartYmd, effectiveEndYmd, 1),
			),
		)
		.orderBy(asc(scheduleTimeReservations.startTime), asc(scheduleTimeReservations.id))
		.limit(SCHEDULE_RESERVATIONS_QUERY_LIMIT);
	if (reservations.length === SCHEDULE_RESERVATIONS_QUERY_LIMIT) {
		logger.warn(
			{
				organizationId,
				channel,
				effectiveStartYmd,
				effectiveEndYmd,
				limit: SCHEDULE_RESERVATIONS_QUERY_LIMIT,
			},
			"scheduleTimeReservations hit safety limit in publicSlotsCalculator",
		);
	}
	const catalogItems = await tx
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
		.limit(200);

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

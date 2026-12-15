import { formatInClinicTz } from "@dental/shared/time/clinicTime";
import { and, asc, eq, gte } from "drizzle-orm";
import type { TenantDb } from "../../../db/client.js";
import {
	appointments,
	chairs,
	patients,
	scheduleTimeReservations,
	yandexCalendarSyncs,
} from "../../../db/schema.js";
import {
	type CalendarPhiDisclosureMode,
	generateZeroPhiDoctorIcsFeed,
	type ParsedInboundCaldavEvent,
} from "../icalGenerator.js";
import {
	loadDoctorCaldavContextInTx,
	upsertSettingInTx,
} from "./calendarConfigRepo.js";
import {
	buildCaldavReservationTag,
	buildZeroPhiCalendarEventInput,
	findConflictingClinicAppointmentIds,
	settingKeyForDoctor,
} from "./calendarFeedToken.pure.js";
import type { CalendarAppointmentRow } from "./calendarSync.types.js";

export async function generateDoctorZeroPhiFeedInTx(
	tx: TenantDb,
	params: {
		readonly organizationId: string;
		readonly doctorUserId: string;
		readonly disclosureModeOverride?: CalendarPhiDisclosureMode | undefined;
		readonly useUtcTimestamps?: boolean | undefined;
	},
): Promise<{ readonly ics: string; readonly eventCount: number; readonly clinicTimezone: string }> {
	const ctx = await loadDoctorCaldavContextInTx(
		tx,
		params.organizationId,
		params.doctorUserId,
	);
	const disclosureMode: CalendarPhiDisclosureMode =
		params.disclosureModeOverride ?? ctx.config.disclosureMode;

	const rows = await tx
		.select({
			id: appointments.id,
			startsAt: appointments.startsAt,
			endsAt: appointments.endsAt,
			status: appointments.status,
			reason: appointments.reason,
			updatedAt: appointments.updatedAt,
			chairName: chairs.name,
			patientFullName: patients.fullName,
		})
		.from(appointments)
		.leftJoin(chairs, eq(appointments.chairId, chairs.id))
		.leftJoin(patients, eq(appointments.patientId, patients.id))
		.where(
			and(
				eq(appointments.organizationId, params.organizationId),
				eq(appointments.doctorUserId, params.doctorUserId),
			),
		)
		.orderBy(asc(appointments.startsAt))
		.limit(500);

	const events = rows.map((row) =>
		buildZeroPhiCalendarEventInput(row, disclosureMode),
	);

	const ics = generateZeroPhiDoctorIcsFeed({
		doctorId: params.doctorUserId,
		doctorName: ctx.doctorName,
		clinicName: ctx.clinicName,
		clinicTimezone: ctx.clinicTimezone,
		disclosureMode,
		useUtcTimestamps: params.useUtcTimestamps,
		events,
	});

	return {
		ics,
		eventCount: events.length,
		clinicTimezone: ctx.clinicTimezone,
	};
}

export async function loadUpcomingAppointmentsForCaldavInTx(
	tx: TenantDb,
	organizationId: string,
	doctorUserId: string,
	fromDate: Date,
): Promise<CalendarAppointmentRow[]> {
	return tx
		.select({
			id: appointments.id,
			startsAt: appointments.startsAt,
			endsAt: appointments.endsAt,
			status: appointments.status,
			reason: appointments.reason,
			updatedAt: appointments.updatedAt,
			chairName: chairs.name,
			patientFullName: patients.fullName,
		})
		.from(appointments)
		.leftJoin(chairs, eq(appointments.chairId, chairs.id))
		.leftJoin(patients, eq(appointments.patientId, patients.id))
		.where(
			and(
				eq(appointments.organizationId, organizationId),
				eq(appointments.doctorUserId, doctorUserId),
				gte(appointments.endsAt, fromDate),
			),
		)
		.orderBy(asc(appointments.startsAt))
		.limit(200);
}

export async function persistOutboundSyncMetadataInTx(
	tx: TenantDb,
	params: {
		readonly organizationId: string;
		readonly doctorUserId: string;
		readonly actorUserId: string;
		readonly calendarUrl: string;
		readonly nextEtagMap: Readonly<Record<string, string>>;
		readonly syncToken?: string | undefined;
		readonly conflictCount: number;
	},
): Promise<void> {
	await upsertSettingInTx(
		tx,
		params.organizationId,
		params.actorUserId,
		settingKeyForDoctor(params.doctorUserId, "etag_map"),
		params.nextEtagMap,
	);
	if (params.syncToken) {
		await upsertSettingInTx(
			tx,
			params.organizationId,
			params.actorUserId,
			settingKeyForDoctor(params.doctorUserId, "sync_token"),
			params.syncToken,
		);
	}
	await recordSyncStatusInTx(tx, {
		organizationId: params.organizationId,
		doctorUserId: params.doctorUserId,
		calendarId: params.calendarUrl,
		status: params.conflictCount > 0 ? "conflict" : "synced",
		errorMessage:
			params.conflictCount > 0
				? `Обнаружено конфликтов ETag: ${params.conflictCount}`
				: null,
	});
}

export async function applyInboundBusyBlocksInTx(
	tx: TenantDb,
	params: {
		readonly organizationId: string;
		readonly doctorUserId: string;
		readonly actorUserId: string;
		readonly calendarUrl: string;
		readonly clinicTimezone: string;
		readonly externalBusyEvents: readonly ParsedInboundCaldavEvent[];
		readonly syncToken?: string | undefined;
	},
): Promise<{ readonly blockedSlotsCreated: number; readonly conflictAppointmentIds: readonly string[] }> {
	const existingClinicAppointments = await tx
		.select({
			id: appointments.id,
			startsAt: appointments.startsAt,
			endsAt: appointments.endsAt,
			status: appointments.status,
		})
		.from(appointments)
		.where(
			and(
				eq(appointments.organizationId, params.organizationId),
				eq(appointments.doctorUserId, params.doctorUserId),
			),
		)
		.orderBy(asc(appointments.startsAt))
		.limit(500);

	const conflictIds = new Set<string>();
	let blockedSlotsCreated = 0;

	for (const busy of params.externalBusyEvents) {
		const overlaps = findConflictingClinicAppointmentIds(
			busy.startsAtUtc.getTime(),
			busy.endsAtUtc.getTime(),
			existingClinicAppointments,
		);
		for (const id of overlaps) {
			conflictIds.add(id);
		}

		const localStart = formatInClinicTz(
			busy.startsAtUtc,
			params.clinicTimezone,
			"YYYY-MM-DD HH:mm",
		);
		const localEnd = formatInClinicTz(
			busy.endsAtUtc,
			params.clinicTimezone,
			"YYYY-MM-DD HH:mm",
		);
		const reservationTag = buildCaldavReservationTag(params.doctorUserId, busy.uid);

		const [existingRes] = await tx
			.select({ id: scheduleTimeReservations.id })
			.from(scheduleTimeReservations)
			.where(
				and(
					eq(scheduleTimeReservations.organizationId, params.organizationId),
					eq(scheduleTimeReservations.reservationType, "caldav_busy"),
					eq(scheduleTimeReservations.chairName, reservationTag),
				),
			)
			.limit(1);

		if (existingRes) {
			await tx
				.update(scheduleTimeReservations)
				.set({
					startTime: localStart,
					endTime: localEnd,
					bookingLocked: true,
					note: "Личное время врача (внешний календарь)",
				})
				.where(
					and(
						eq(scheduleTimeReservations.id, existingRes.id),
						eq(scheduleTimeReservations.organizationId, params.organizationId),
					),
				);
		} else {
			await tx.insert(scheduleTimeReservations).values({
				organizationId: params.organizationId,
				chairName: reservationTag,
				reservationType: "caldav_busy",
				startTime: localStart,
				endTime: localEnd,
				bookingLocked: true,
				hatchingStyle: "diagonal_slate",
				note: "Личное время врача (внешний календарь)",
			});
			blockedSlotsCreated += 1;
		}
	}

	if (params.syncToken) {
		await upsertSettingInTx(
			tx,
			params.organizationId,
			params.actorUserId,
			settingKeyForDoctor(params.doctorUserId, "sync_token"),
			params.syncToken,
		);
	}

	await recordSyncStatusInTx(tx, {
		organizationId: params.organizationId,
		doctorUserId: params.doctorUserId,
		calendarId: params.calendarUrl,
		status: conflictIds.size > 0 ? "conflict" : "synced",
		errorMessage:
			conflictIds.size > 0
				? `Пересечений с записями клиники: ${conflictIds.size}`
				: null,
	});

	return {
		blockedSlotsCreated,
		conflictAppointmentIds: Array.from(conflictIds),
	};
}

export async function recordSyncStatusInTx(
	tx: TenantDb,
	params: {
		readonly organizationId: string;
		readonly doctorUserId: string;
		readonly calendarId: string;
		readonly status: string;
		readonly errorMessage: string | null;
	},
): Promise<void> {
	const [existing] = await tx
		.select({ id: yandexCalendarSyncs.id })
		.from(yandexCalendarSyncs)
		.where(
			and(
				eq(yandexCalendarSyncs.organizationId, params.organizationId),
				eq(yandexCalendarSyncs.doctorId, params.doctorUserId),
			),
		)
		.limit(1);

	const now = new Date();
	if (existing) {
		await tx
			.update(yandexCalendarSyncs)
			.set({
				yandexCalendarId: params.calendarId,
				syncStatus: params.status,
				lastSyncAt: now,
				errorMessage: params.errorMessage,
			})
			.where(
				and(
					eq(yandexCalendarSyncs.id, existing.id),
					eq(yandexCalendarSyncs.organizationId, params.organizationId),
				),
			);
	} else {
		await tx.insert(yandexCalendarSyncs).values({
			organizationId: params.organizationId,
			doctorId: params.doctorUserId,
			yandexCalendarId: params.calendarId,
			syncStatus: params.status,
			lastSyncAt: now,
			errorMessage: params.errorMessage,
		});
	}
}

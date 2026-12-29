/**
 * Portal Patient Profile Appointments & Doctor Roster Queries
 * (DOMAIN: PATIENT PORTAL - LAYER 2 DATA ACCESS)
 */

import { and, desc, eq } from "drizzle-orm";
import { withTenantReadCtx, type TenantDb } from "../../../db/rls.js";
import { appointments, organizations, users } from "../../../db/schema.js";
import { formatDoctorSpecialtyLabelForCda } from "../../egisz/helpers.js";
import { isBookableClinician } from "../../publicBooking/slotAvailabilityEngine.js";

export interface EnrichedPortalAppointment {
	id: string;
	doctorUserId: string | null;
	chairId: string | null;
	startsAt: Date;
	endsAt: Date;
	status: string;
	reason: string | null;
	comment: string | null;
	doctorName: string;
	doctorSpecialtyRu: string;
}

export interface ClinicDoctorInfo {
	id: string;
	fullName: string;
	specialties: unknown;
}

/**
 * Получение истории и запланированных визитов пациента с обогащением именами врачей клиники.
 */
export async function fetchPatientAppointmentsAndDoctors(
	patientId: string,
	organizationId: string,
	executor?: TenantDb,
): Promise<{
	appointments: EnrichedPortalAppointment[];
	doctors: ClinicDoctorInfo[];
}> {
	const run = async (tx: TenantDb) => {
		const patientAppointments = await tx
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
					eq(appointments.patientId, patientId),
					eq(appointments.organizationId, organizationId),
				),
			)
			.orderBy(desc(appointments.startsAt));

		const [orgRow] = await tx
			.select({ clinicMode: organizations.clinicMode })
			.from(organizations)
			.where(eq(organizations.id, organizationId))
			.limit(1);

		const allOrgUsers = await tx
			.select({
				id: users.id,
				fullName: users.fullName,
				specialties: users.specialties,
				role: users.role,
				isActive: users.isActive,
			})
			.from(users)
			.where(eq(users.organizationId, organizationId));

		const doctorMap = new Map(allOrgUsers.map((u) => [u.id, u]));
		const clinicDoctors: ClinicDoctorInfo[] = allOrgUsers
			.filter(
				(u) =>
					u.isActive &&
					isBookableClinician(u.role, orgRow?.clinicMode, u.specialties),
			)
			.map(({ id, fullName, specialties }) => ({
				id,
				fullName,
				specialties,
			}));

		const enrichedAppointments: EnrichedPortalAppointment[] = patientAppointments.map((apt) => {
			const doc = apt.doctorUserId ? doctorMap.get(apt.doctorUserId) : null;
			const formattedSpec = formatDoctorSpecialtyLabelForCda(doc?.specialties);
			return {
				...apt,
				doctorName: doc?.fullName?.trim() || "",
				doctorSpecialtyRu: formattedSpec
					? formattedSpec.charAt(0).toUpperCase() + formattedSpec.slice(1)
					: "",
			};
		});

		return {
			appointments: enrichedAppointments,
			doctors: clinicDoctors,
		};
	};

	return executor ? await run(executor) : await withTenantReadCtx(organizationId, run);
}

/**
 * Фильтрация предстоящих приемов для быстрого напоминания и онлайн-переноса.
 */
export function filterUpcomingAppointments(
	appointmentList: EnrichedPortalAppointment[],
	now: Date = new Date(),
): EnrichedPortalAppointment[] {
	return appointmentList.filter(
		(apt) =>
			new Date(apt.startsAt).getTime() >= now.getTime() &&
			apt.status !== "cancelled" &&
			apt.status !== "completed",
	);
}

/**
 * Фильтрация истории прошедших завершенных визитов.
 */
export function filterPastAppointments(
	appointmentList: EnrichedPortalAppointment[],
	now: Date = new Date(),
): EnrichedPortalAppointment[] {
	return appointmentList.filter(
		(apt) =>
			new Date(apt.startsAt).getTime() < now.getTime() ||
			apt.status === "completed",
	);
}

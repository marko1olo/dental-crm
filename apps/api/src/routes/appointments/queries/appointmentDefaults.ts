import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db } from "../../../db/client.js";
import { chairs, clinics, organizations, users } from "../../../db/schema.js";
import {
	DEFAULT_SCHEDULE_TIMEZONE,
	isMissingOrDefaultChairId,
	isMissingOrDefaultDoctorId,
	normalizeAppointmentFieldAliases,
} from "../appointmentsHelpers.js";
import {
	BOOKABLE_CLINICAL_ROLES,
	isBookableClinician,
} from "../../publicBooking/slotAvailabilityEngine.js";
import { clinicTimeZone } from "../../../services/reports/managerReports/timezone.js";
import type { DbClientOrTransaction } from "../types.js";

/**
 * Резолвит активное кресло по умолчанию для новой записи.
 * Мандат 8n: суверенитет соло-врача и клиники 1–3 кресел без лишней бюрократии.
 */
export async function resolveDefaultChairForCreate(
	tx: DbClientOrTransaction = db,
	orgId: string,
): Promise<string | undefined> {
	const [firstActiveChair] = await tx
		.select({ id: chairs.id })
		.from(chairs)
		.where(and(eq(chairs.organizationId, orgId), eq(chairs.isActive, true)))
		.orderBy(asc(chairs.name), asc(chairs.id))
		.limit(1);
	if (firstActiveChair) {
		return firstActiveChair.id;
	}

	const [anyChair] = await tx
		.select({ id: chairs.id })
		.from(chairs)
		.where(eq(chairs.organizationId, orgId))
		.orderBy(asc(chairs.name), asc(chairs.id))
		.limit(1);
	if (anyChair) {
		return anyChair.id;
	}

	let [clinic] = await tx
		.select({ id: clinics.id })
		.from(clinics)
		.where(eq(clinics.organizationId, orgId))
		.orderBy(asc(clinics.createdAt), asc(clinics.id))
		.limit(1);
	if (!clinic) {
		const [org] = await tx
			.select({ name: organizations.name })
			.from(organizations)
			.where(eq(organizations.id, orgId))
			.limit(1);
		const orgName = org?.name?.trim() ?? "";
		if (!orgName) {
			return undefined;
		}
		const [newClinic] = await tx
			.insert(clinics)
			.values({
				organizationId: orgId,
				name: orgName,
			})
			.returning({ id: clinics.id });
		clinic = newClinic;
	}

	const targetClinicId = clinic?.id;
	if (targetClinicId) {
		const [autoChair] = await tx
			.insert(chairs)
			.values({
				organizationId: orgId,
				clinicId: targetClinicId,
				name: "Кресло 1",
				isActive: true,
			})
			.returning({ id: chairs.id });
		if (autoChair) {
			return autoChair.id;
		}
	}

	return undefined;
}

/**
 * Резолвит дефолтного активного врача клинической роли для создания записи.
 * Детерминированный порядок (createdAt ASC, id ASC);
 * без тихого подбора неактивного или неклинического пользователя.
 */
export async function resolveDefaultDoctorForCreate(
	tx: DbClientOrTransaction = db,
	orgId: string,
): Promise<string | undefined> {
	const [orgRow] = await tx
		.select({ clinicMode: organizations.clinicMode })
		.from(organizations)
		.where(eq(organizations.id, orgId))
		.limit(1);

	const candidates = await tx
		.select({
			id: users.id,
			role: users.role,
			specialties: users.specialties,
			isMedicalWorker: users.isMedicalWorker,
		})
		.from(users)
		.where(
			and(
				eq(users.organizationId, orgId),
				eq(users.isActive, true),
				eq(users.isMedicalWorker, true),
				inArray(users.role, [...BOOKABLE_CLINICAL_ROLES]),
			),
		)
		.orderBy(
			sql`CASE WHEN ${users.role} = 'doctor' THEN 0 ELSE 1 END`,
			asc(users.createdAt),
			asc(users.id),
		)
		.limit(200);

	const matched = candidates.find(
		(candidate) =>
			candidate.isMedicalWorker !== false &&
			isBookableClinician(candidate.role, orgRow?.clinicMode, candidate.specialties),
	);
	return matched?.id;
}

function cloneRecordIfObject(value: unknown): Record<string, unknown> | null {
	if (!value || typeof value !== "object" || Array.isArray(value)) return null;
	const copy: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(value)) {
		copy[k] = v;
	}
	return copy;
}

/**
 * Подготавливает тело запроса для создания записи с автозаполнением кресла и врача.
 */
export async function prepareCreateAppointmentRawBody(
	orgId: string,
	body: unknown,
	tx: DbClientOrTransaction = db,
	explicitTimeZone?: string | null,
): Promise<Record<string, unknown> | null> {
	const rawBody = cloneRecordIfObject(body);

	if (rawBody) {
		const zone =
			explicitTimeZone ||
			(await clinicTimeZone(orgId, tx)) ||
			DEFAULT_SCHEDULE_TIMEZONE;
		normalizeAppointmentFieldAliases(rawBody, zone);

		if (isMissingOrDefaultChairId(rawBody.chairId)) {
			const resolvedChairId = await resolveDefaultChairForCreate(tx, orgId);
			if (resolvedChairId) {
				rawBody.chairId = resolvedChairId;
			}
		}

		if (isMissingOrDefaultDoctorId(rawBody.doctorUserId)) {
			const resolvedDoctorId = await resolveDefaultDoctorForCreate(tx, orgId);
			if (resolvedDoctorId) {
				rawBody.doctorUserId = resolvedDoctorId;
			}
		}
	}

	return rawBody;
}

/**
 * Подготавливает тело запроса для обновления записи.
 */
export async function prepareUpdateAppointmentRawBody(
	orgId: string,
	body: unknown,
	tx: DbClientOrTransaction = db,
	explicitTimeZone?: string | null,
): Promise<Record<string, unknown> | null> {
	const rawBody = cloneRecordIfObject(body);

	if (rawBody) {
		const zone =
			explicitTimeZone ||
			(await clinicTimeZone(orgId, tx)) ||
			DEFAULT_SCHEDULE_TIMEZONE;
		normalizeAppointmentFieldAliases(rawBody, zone);

		if (
			rawBody.chairId !== undefined &&
			isMissingOrDefaultChairId(rawBody.chairId)
		) {
			const resolvedChairId = await resolveDefaultChairForCreate(tx, orgId);
			if (resolvedChairId) {
				rawBody.chairId = resolvedChairId;
			} else {
				delete rawBody.chairId;
			}
		}

		if (
			rawBody.doctorUserId !== undefined &&
			isMissingOrDefaultDoctorId(rawBody.doctorUserId)
		) {
			const resolvedDoctorId = await resolveDefaultDoctorForCreate(tx, orgId);
			if (resolvedDoctorId) {
				rawBody.doctorUserId = resolvedDoctorId;
			} else {
				delete rawBody.doctorUserId;
			}
		}
	}

	return rawBody;
}

import { and, asc, eq, sql } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { getPeriodStartInTimeZone } from "@dental/shared";
import { isValidDateParts } from "@dental/shared/datetime";
import { getAppointmentByIdInDb } from "../../db/appointmentsQuery.js";
import { type TenantDb, withTenantReadCtx } from "../../db/rls.js";
import { appointments, chairs, patients, users } from "../../db/schema.js";
import {
	DEFAULT_CLINIC_TIME_ZONE,
	clinicTimeZone,
} from "../../services/reports/managerReports/timezone.js";
import { instantOfLocalTime } from "../../services/reports/managerReports/periodBounds.js";
import { requireScheduleReadContext } from "../scheduleAuthGuard.js";
import { APPOINTMENT_ID_UUID_PATTERN } from "./appointmentsSchemas.js";
import type { VerifiedPrincipal } from "../../security/unifiedAuthPerimeter.js";
import {
	applyDlpMaskingToPatientPhoneItems,
	resolveListPhoneMasking,
} from "../../services/sec6/index.js";
import type {
	AppointmentOptionalIdParams,
	AppointmentQueryParams,
} from "./types.js";

/**
 * Вычисляет границы суток [dayStart, dayEnd] в часовом поясе клиники.
 * Защищает от срезания утренних приёмов в не-UTC регионах (Самара, Красноярск, Владивосток).
 */
export function resolveScheduleDateBounds(
	cleanDate: string,
	timeZone: string | null | undefined,
): { dayStart: Date; dayEnd: Date } {
	const parts = cleanDate.split("-").map(Number);
	const year = parts[0];
	const month = parts[1];
	const day = parts[2];
	const zone = timeZone || DEFAULT_CLINIC_TIME_ZONE;

	if (year && month && day) {
		const startMs = instantOfLocalTime(zone, year, month, day);
		const nextDate = new Date(Date.UTC(year, month - 1, day + 1));
		const nextStartMs = instantOfLocalTime(
			zone,
			nextDate.getUTCFullYear(),
			nextDate.getUTCMonth() + 1,
			nextDate.getUTCDate(),
		);

		if (startMs !== null && nextStartMs !== null) {
			return {
				dayStart: new Date(startMs),
				dayEnd: new Date(nextStartMs - 1),
			};
		}
	}

	return {
		dayStart: new Date(`${cleanDate}T00:00:00.000Z`),
		dayEnd: new Date(`${cleanDate}T23:59:59.999Z`),
	};
}

// Ре-экспорт вспомогательных резолверов и подготовителей тела запроса
export {
	prepareCreateAppointmentRawBody,
	prepareUpdateAppointmentRawBody,
	resolveDefaultChairForCreate,
	resolveDefaultDoctorForCreate,
} from "./queries/appointmentDefaults.js";

// Ре-экспорт сводки дашборда и каналов интеркома
export {
	buildDashboardResponseAfterUpdate,
	fetchArrivalAppointmentMeta,
	fetchDashboardAfterNextStage,
	fetchTargetIntercomChannels,
	sendDashboardResponseAfterCreate,
} from "./queries/appointmentDashboardQueries.js";

/**
 * Обработчик получения списка записей расписания с фильтрацией по дате/периоду/врачу/пациенту.
 */
function readQueryStringField(raw: unknown, key: string): string | undefined {
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
	const value: unknown = Reflect.get(raw, key);
	return typeof value === "string" ? value : undefined;
}

function readAppointmentQuery(raw: unknown): AppointmentQueryParams {
	const period = readQueryStringField(raw, "period");
	const doctorId = readQueryStringField(raw, "doctorId");
	const date = readQueryStringField(raw, "date");
	const patientId = readQueryStringField(raw, "patientId");
	return {
		...(period !== undefined ? { period } : {}),
		...(doctorId !== undefined ? { doctorId } : {}),
		...(date !== undefined ? { date } : {}),
		...(patientId !== undefined ? { patientId } : {}),
	};
}

function readAppointmentOptionalIdParams(raw: unknown): AppointmentOptionalIdParams {
	const appointmentId = readQueryStringField(raw, "appointmentId");
	const id = readQueryStringField(raw, "id");
	return {
		...(appointmentId !== undefined ? { appointmentId } : {}),
		...(id !== undefined ? { id } : {}),
	};
}

export const APPOINTMENTS_QUERY_LIMIT = 1000;

export async function handleGetAppointments(
	request: FastifyRequest,
	reply: FastifyReply,
	externalCtx?: {
		organizationId: string;
		tx: TenantDb;
		principal?: Pick<VerifiedPrincipal, "authMode" | "role"> | null | undefined;
	},
) {
	const context = externalCtx ?? (await requireScheduleReadContext(request, reply));
	if (reply.sent) return reply;
	if (!context) return reply;
	const orgId = context.organizationId;
	const resolvedPrincipal = context.principal ?? null;

	const { period, doctorId, date, patientId } = readAppointmentQuery(request.query);

	const conditions = [eq(appointments.organizationId, orgId)];
	if (doctorId) {
		if (!APPOINTMENT_ID_UUID_PATTERN.test(doctorId.trim())) {
			return reply.code(400).send({
				error: "AppointmentValidationError",
				message: "Некорректный идентификатор врача (ожидается UUID).",
			});
		}
		conditions.push(eq(appointments.doctorUserId, doctorId.trim()));
	}
	if (patientId) {
		if (!APPOINTMENT_ID_UUID_PATTERN.test(patientId.trim())) {
			return reply.code(400).send({
				error: "AppointmentValidationError",
				message: "Некорректный идентификатор пациента (ожидается UUID).",
			});
		}
		conditions.push(eq(appointments.patientId, patientId.trim()));
	}

	let cleanDateToResolve: string | null = null;
	if (date) {
		const trimmedDate = date.trim();
		const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmedDate);
		if (
			!match ||
			!isValidDateParts(Number(match[1]), Number(match[2]), Number(match[3]))
		) {
			return reply.code(400).send({
				error: "AppointmentValidationError",
				message: "Некорректный формат даты (ожидается YYYY-MM-DD).",
			});
		}
		cleanDateToResolve = trimmedDate;
	}

	const cardNumSql = sql<string | null>`coalesce(
		nullif(btrim(${patients.administrativeProfile}->>'cardNumber'), ''),
		nullif(btrim(${patients.administrativeProfile}->>'chartNumber'), ''),
		nullif(btrim(${patients.administrativeProfile}->>'medicalCardNumber'), '')
	)`;

	const runQuery = async (tx: TenantDb) => {
		const clinicZone = (await clinicTimeZone(orgId, tx)) ?? DEFAULT_CLINIC_TIME_ZONE;
		if (cleanDateToResolve) {
			const { dayStart, dayEnd } = resolveScheduleDateBounds(cleanDateToResolve, clinicZone);
			conditions.push(
				sql`${appointments.startsAt} >= ${dayStart} AND ${appointments.startsAt} <= ${dayEnd}`,
			);
		} else if (
			period === "day" ||
			period === "week" ||
			period === "month" ||
			period === "quarter" ||
			period === "year"
		) {
			const dateThreshold = getPeriodStartInTimeZone(period, clinicZone, new Date());
			conditions.push(sql`${appointments.startsAt} >= ${dateThreshold}`);
		}

		const rows = await tx
			.select({
				appointment: appointments,
				patientFullName: patients.fullName,
				patientPhone: patients.phone,
				patientBirthDate: patients.birthDate,
				cardNumber: cardNumSql,
				chairName: chairs.name,
				doctorFullName: users.fullName,
			})
			.from(appointments)
			.leftJoin(
				patients,
				and(
					eq(patients.id, appointments.patientId),
					eq(patients.organizationId, orgId),
				),
			)
			.leftJoin(
				chairs,
				and(
					eq(chairs.id, appointments.chairId),
					eq(chairs.organizationId, orgId),
				),
			)
			.leftJoin(
				users,
				and(
					eq(users.id, appointments.doctorUserId),
					eq(users.organizationId, orgId),
				),
			)
			.where(and(...conditions))
			.orderBy(asc(appointments.startsAt), asc(appointments.id))
			.limit(APPOINTMENTS_QUERY_LIMIT + 1);
		const hasMore = rows.length > APPOINTMENTS_QUERY_LIMIT;
		const boundedRows = hasMore ? rows.slice(0, APPOINTMENTS_QUERY_LIMIT) : rows;
		const maskPhones = await resolveListPhoneMasking(orgId, resolvedPrincipal, tx);
		return { rows: boundedRows, hasMore, maskPhones };
	};

	const { rows, hasMore, maskPhones } = externalCtx
		? await runQuery(externalCtx.tx)
		: await withTenantReadCtx(orgId, runQuery);

	const formatted = applyDlpMaskingToPatientPhoneItems(
		rows.map((r) => ({
			id: r.appointment.id,
			patientId: r.appointment.patientId,
			patientFullName: r.patientFullName ?? undefined,
			patientName: r.patientFullName ?? undefined,
			patientPhone: r.patientPhone ?? undefined,
			patientBirthDate: r.patientBirthDate ?? undefined,
			cardNumber: r.cardNumber ?? undefined,
			chairId: r.appointment.chairId,
			chairName: r.chairName ?? undefined,
			doctorId: r.appointment.doctorUserId,
			doctorUserId: r.appointment.doctorUserId,
			doctorFullName: r.doctorFullName ?? undefined,
			doctorName: r.doctorFullName ?? undefined,
			startsAt: r.appointment.startsAt.toISOString(),
			endsAt: r.appointment.endsAt.toISOString(),
			status: r.appointment.status,
			reason: r.appointment.reason,
			comment: r.appointment.comment,
			stageIndex: r.appointment.stageIndex,
			clinicalStage: r.appointment.clinicalStage,
			toothNumber: r.appointment.toothNumber,
			diagnosisMkb10: r.appointment.diagnosisMkb10,
			treatmentPlanId: r.appointment.treatmentPlanId ?? undefined,
			stageId: r.appointment.stageId ?? undefined,
		})),
		maskPhones,
	);

	return reply.send({
		success: true,
		data: formatted,
		appointments: formatted,
		hasMore,
		truncated: hasMore,
	});
}

/**
 * Обработчик получения одиночной записи по идентификатору.
 */
export async function handleGetAppointmentById(
	request: FastifyRequest,
	reply: FastifyReply,
	externalCtx?: { organizationId: string; tx: TenantDb },
) {
	const auth = externalCtx ?? (await requireScheduleReadContext(request, reply));
	if (!auth) return reply;
	const orgId = auth.organizationId;

	const { appointmentId, id } = readAppointmentOptionalIdParams(request.params);
	const targetId = appointmentId || id;
	if (!targetId || !APPOINTMENT_ID_UUID_PATTERN.test(targetId)) {
		return reply.code(400).send({
			code: "AppointmentValidationError",
			message: "Не указан ID приёма",
		});
	}

	const appt = externalCtx
		? await getAppointmentByIdInDb(orgId, targetId, externalCtx.tx)
		: await withTenantReadCtx(orgId, (tx) =>
				getAppointmentByIdInDb(orgId, targetId, tx),
			);
	if (!appt) {
		return reply.code(404).send({
			code: "AppointmentNotFound",
			message: "Приём не найден",
		});
	}

	return reply.send({
		success: true,
		appointment: {
			...appt,
			startsAt:
				appt.startsAt instanceof Date
					? appt.startsAt.toISOString()
					: new Date(appt.startsAt).toISOString(),
			endsAt:
				appt.endsAt instanceof Date
					? appt.endsAt.toISOString()
					: new Date(appt.endsAt).toISOString(),
		},
	});
}

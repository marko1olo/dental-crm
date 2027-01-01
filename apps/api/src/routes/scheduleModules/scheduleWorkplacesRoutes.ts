import { and, asc, eq, gte, lte, notInArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineTenantQuery } from "../../core/routeFactories.js";
import { type TenantDb } from "../../db/rls.js";
import { appointments, chairs, organizations } from "../../db/schema.js";
import { toPlainRecord } from "../../lib/safeHttpJson.js";
import {
	DEFAULT_CLINIC_TIME_ZONE,
	clinicTimeZone,
} from "../../services/reports/managerReports/timezone.js";
import { resolveScheduleDateBounds } from "../appointments/appointmentsQueryRoutes.js";

const SCHEDULE_READ_AUTH = {
	allowClinicTokenWithoutStaff: false,
	requireStaffToken: true,
} as const;

const SCHEDULE_READ_PERMISSION = {
	anyOf: ["schedule.read", "clinical.read"],
} as const;

function formatDateInTimeZone(date: Date, timeZone: string): string {
	try {
		return new Intl.DateTimeFormat("en-CA", {
			timeZone,
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
		}).format(date);
	} catch {
		return new Intl.DateTimeFormat("en-CA", {
			timeZone: DEFAULT_CLINIC_TIME_ZONE,
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
		}).format(date);
	}
}

const scheduleSlotsQuerySchema = z
	.object({
		date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal("")),
		chairId: z.string().uuid().optional().or(z.literal("")),
		doctorId: z.string().uuid().optional().or(z.literal("")),
	})
	.strict();

const SCHEDULE_SLOTS_LIMIT = 500;

async function resolveIsSoloPractice(tx: TenantDb, orgId: string): Promise<boolean> {
	const [org] = await tx
		.select({
			clinicMode: organizations.clinicMode,
			workspaceFeatureFlags: organizations.workspaceFeatureFlags,
		})
		.from(organizations)
		.where(eq(organizations.id, orgId))
		.limit(1);
	if (!org) return false;
	const flags = toPlainRecord(org.workspaceFeatureFlags);
	const team = toPlainRecord(flags.team);
	if (typeof team.format === "string") {
		return team.format === "solo";
	}
	return org.clinicMode === "solo_doctor";
}

/**
 * Маршруты рабочих мест (кресел) клиники и сетки слотов расписания.
 * Признак solo-практики определяется из профиля клиники (08U), а не по числу кресел (0 != 1 != solo_doctor).
 */
export async function registerScheduleWorkplacesRoutes(app: FastifyInstance) {
	/**
	 * Получение списка рабочих мест (кресел) клиники.
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/schedule/workplaces",
		permission: SCHEDULE_READ_PERMISSION,
		authOptions: SCHEDULE_READ_AUTH,
		handler: async ({ organizationId: orgId, tx, reply }) => {
			const dbChairs = await tx
				.select({
					id: chairs.id,
					name: chairs.name,
					clinicId: chairs.clinicId,
					isActive: chairs.isActive,
					equipment: chairs.equipment,
					specializations: chairs.specializations,
					workingHours: chairs.workingHours,
				})
				.from(chairs)
				.where(
					and(
						eq(chairs.organizationId, orgId),
						eq(chairs.isActive, true),
					),
				)
				.orderBy(asc(chairs.name));
			const isSoloPractice = await resolveIsSoloPractice(tx, orgId);

			return reply.send({
				ok: true,
				workplaces: dbChairs,
				count: dbChairs.length,
				isSoloPractice,
				primaryWorkplaceId: dbChairs[0]?.id ?? null,
			});
		},
	});

	/**
	 * Сетка слотов расписания на дату.
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/schedule/slots",
		permission: SCHEDULE_READ_PERMISSION,
		authOptions: SCHEDULE_READ_AUTH,
		handler: async ({ organizationId: orgId, tx, request, reply }) => {
			const parsedQuery = scheduleSlotsQuerySchema.safeParse(request.query ?? {});
			if (!parsedQuery.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректные параметры фильтрации слотов расписания (ожидается UUID).",
					issues: parsedQuery.error.issues,
				});
			}
			const dateParam = (parsedQuery.data.date || "").trim();
			const chairIdParam = (parsedQuery.data.chairId || "").trim();
			const doctorIdParam = (parsedQuery.data.doctorId || "").trim();

			const now = new Date();
			const zone = (await clinicTimeZone(orgId, tx)) || DEFAULT_CLINIC_TIME_ZONE;
			const targetDateStr = dateParam || formatDateInTimeZone(now, zone);
			const { dayStart, dayEnd } = resolveScheduleDateBounds(targetDateStr, zone);

			const dbChairs = await tx
				.select({ id: chairs.id, name: chairs.name })
				.from(chairs)
				.where(and(eq(chairs.organizationId, orgId), eq(chairs.isActive, true)));
			const isSoloPractice = await resolveIsSoloPractice(tx, orgId);

			const effectiveChairId =
				chairIdParam ||
				(isSoloPractice && dbChairs.length === 1 && dbChairs[0]?.id
					? dbChairs[0].id
					: undefined);

			const conditions = [
				eq(appointments.organizationId, orgId),
				gte(appointments.startsAt, dayStart),
				lte(appointments.startsAt, dayEnd),
				notInArray(appointments.status, ["cancelled", "no_show"]),
			];

			if (effectiveChairId) {
				conditions.push(eq(appointments.chairId, effectiveChairId));
			}
			if (doctorIdParam) {
				conditions.push(eq(appointments.doctorUserId, doctorIdParam));
			}

			const rawApptRows = await tx
				.select({
					id: appointments.id,
					patientId: appointments.patientId,
					doctorUserId: appointments.doctorUserId,
					assistantUserId: appointments.assistantUserId,
					chairId: appointments.chairId,
					status: appointments.status,
					startsAt: appointments.startsAt,
					endsAt: appointments.endsAt,
					reason: appointments.reason,
					comment: appointments.comment,
					isOverbooking: appointments.isOverbooking,
				})
				.from(appointments)
				.where(and(...conditions))
				.orderBy(asc(appointments.startsAt))
				.limit(SCHEDULE_SLOTS_LIMIT + 1);
			const hasMore = rawApptRows.length > SCHEDULE_SLOTS_LIMIT;
			const apptRows = hasMore ? rawApptRows.slice(0, SCHEDULE_SLOTS_LIMIT) : rawApptRows;

			const slots = apptRows.map((a) => ({
				id: a.id,
				patientId: a.patientId,
				doctorUserId: a.doctorUserId,
				assistantUserId: a.assistantUserId,
				chairId: a.chairId,
				status: a.status,
				startsAt: a.startsAt instanceof Date ? a.startsAt.toISOString() : String(a.startsAt),
				endsAt: a.endsAt instanceof Date ? a.endsAt.toISOString() : String(a.endsAt),
				reason: a.reason,
				comment: a.comment,
				isOverbooking: a.isOverbooking,
			}));

			return reply.send({
				ok: true,
				date: targetDateStr,
				isSoloPractice,
				workplacesCount: dbChairs.length,
				effectiveChairId: effectiveChairId || null,
				slotsCount: slots.length,
				hasMore,
				truncated: hasMore,
				slots,
			});
		},
	});
}

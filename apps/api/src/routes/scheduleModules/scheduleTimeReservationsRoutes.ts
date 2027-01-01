import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { and, asc, desc, eq, gte, lte } from "drizzle-orm";
import { isValidDateParts } from "@dental/shared/datetime";
import { z } from "zod";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import { onTenantTxCommit } from "../../db/rls.js";
import { parseReservationInstant } from "../../db/appointmentsQueryModules/scheduleReservationLockHelpers.js";
import { scheduleTimeReservations } from "../../db/schema.js";
import { wsBroker } from "../../services/websocketBroker.js";
import { extractIdempotencyKey, isValidUuid } from "../../utils/httpIdempotency.js";
import {
	DEFAULT_CLINIC_TIME_ZONE,
	clinicTimeZone,
} from "../../services/reports/managerReports/timezone.js";
import { resolveScheduleDateBounds } from "../appointments/appointmentsQueryRoutes.js";

const reservationQuerySchema = z
	.object({
		date: z
			.string()
			.regex(/^\d{4}-\d{2}-\d{2}$/, "Некорректный формат даты (ожидается YYYY-MM-DD)")
			.refine((val) => {
				const [y, m, d] = val.split("-").map(Number);
				return Boolean(y && m && d && isValidDateParts(y, m, d));
			}, "Некорректная календарная дата (ожидается YYYY-MM-DD)")
			.optional(),
		chairName: z.string().trim().min(1).max(160).optional(),
	})
	.strict();

const createReservationBodySchema = z
	.object({
		chairName: z.string().trim().min(1, "Укажите кресло или «Все кресла»").max(160).default("Все кресла"),
		reservationType: z
			.enum(["lunch", "maintenance", "meeting", "sanitation", "other"])
			.default("maintenance"),
		startTime: z.string().trim().min(1, "Укажите время начала резерва"),
		endTime: z.string().trim().min(1, "Укажите время окончания резерва"),
		bookingLocked: z.boolean().default(true),
		hatchingStyle: z
			.enum(["diagonal_red", "diagonal_amber", "diagonal_slate"])
			.default("diagonal_red"),
		note: z.string().trim().min(1, "Укажите причину резерва").max(300),
	})
	.strict();

const reservationParamsSchema = z
	.object({
		id: z.string().uuid("Некорректный идентификатор резерва времени"),
	})
	.strict();

function serializeReservation(row: typeof scheduleTimeReservations.$inferSelect) {
	return {
		id: row.id,
		organizationId: row.organizationId,
		chairName: row.chairName,
		reservationType: row.reservationType,
		startTime: row.startTime,
		endTime: row.endTime,
		bookingLocked: row.bookingLocked,
		hatchingStyle: row.hatchingStyle,
		note: row.note,
		createdAt:
			row.createdAt instanceof Date
				? row.createdAt.toISOString()
				: String(row.createdAt),
	};
}

function validateAndAttachIdempotencyKey(
	request: FastifyRequest,
	reply: FastifyReply,
): { error: string; message: string } | null {
	const rawKey = extractIdempotencyKey(request);
	const key = typeof rawKey === "string" ? rawKey.trim() : "";
	if (!key) return null;
	if (!isValidUuid(key)) {
		reply.code(400);
		return {
			error: "InvalidIdempotencyKey",
			message: "Заголовок Idempotency-Key должен быть валидным UUID.",
		};
	}
	reply.header("Idempotency-Key", key);
	return null;
}

const scheduleReservationAuthOptions = {
	allowClinicTokenWithoutStaff: false,
	requireStaffToken: true,
} as const;

/**
 * CRUD маршруты технологических резервов времени сетки расписания
 * (Обед, Ремонт кресла, Планёрка — таблица schedule_time_reservations).
 */
export async function registerScheduleTimeReservationsRoutes(app: FastifyInstance) {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/schedule/time-reservations",
		permission: "schedule.read",
		authOptions: scheduleReservationAuthOptions,
		handler: async ({ tx, organizationId: orgId, request, reply }) => {
			const parsedQuery = reservationQuerySchema.safeParse(request.query ?? {});
			if (!parsedQuery.success) {
				reply.code(400);
				return {
					error: "TimeReservationValidationError",
					message:
						parsedQuery.error.issues[0]?.message ??
						"Некорректные параметры фильтрации резервов времени.",
				};
			}

			const { date, chairName } = parsedQuery.data;

			const conditions = [eq(scheduleTimeReservations.organizationId, orgId)];
			if (chairName) {
				conditions.push(eq(scheduleTimeReservations.chairName, chairName));
			}

			let rows;
			let hasMore = false;
			if (date) {
				const zone = (await clinicTimeZone(orgId, tx)) ?? DEFAULT_CLINIC_TIME_ZONE;
				const { dayStart, dayEnd } = resolveScheduleDateBounds(date, zone);
				const dayStartMs = dayStart.getTime();
				const dayEndMs = dayEnd.getTime();
				// ±36h SQL window bounds any legacy ISO offset (-12..+14) without scanning 100k+ history rows.
				const minWindowIso = new Date(dayStartMs - 36 * 3_600_000).toISOString();
				const maxWindowIso = new Date(dayEndMs + 36 * 3_600_000).toISOString();
				conditions.push(gte(scheduleTimeReservations.endTime, minWindowIso));
				conditions.push(lte(scheduleTimeReservations.startTime, maxWindowIso));

				const boundedRows = await tx
					.select()
					.from(scheduleTimeReservations)
					.where(and(...conditions))
					.orderBy(asc(scheduleTimeReservations.startTime))
					.limit(501);
				hasMore = boundedRows.length > 500;

				rows = (hasMore ? boundedRows.slice(0, 500) : boundedRows).filter((row) => {
					const rStart = parseReservationInstant(row.startTime, zone);
					const rEnd = parseReservationInstant(row.endTime, zone);
					if (rStart !== null && rEnd !== null) {
						return rStart <= dayEndMs && rEnd >= dayStartMs;
					}
					return row.startTime.startsWith(date);
				});
			} else {
				const newestRows = await tx
					.select()
					.from(scheduleTimeReservations)
					.where(and(...conditions))
					.orderBy(desc(scheduleTimeReservations.startTime), desc(scheduleTimeReservations.id))
					.limit(501);
				hasMore = newestRows.length > 500;
				rows = hasMore ? newestRows.slice(0, 500) : newestRows;
			}

			const reservations = rows.map(serializeReservation);
			reply.code(200);
			return {
				success: true,
				data: reservations,
				reservations,
				hasMore,
				truncated: hasMore,
			};
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/schedule/time-reservations",
		permission: "schedule.write",
		authOptions: scheduleReservationAuthOptions,
		idempotency: "optional_header",
		handler: async ({ tx, organizationId: orgId, request, reply }) => {
			const idempotencyError = validateAndAttachIdempotencyKey(request, reply);
			if (idempotencyError) {
				return idempotencyError;
			}

			const parsedBody = createReservationBodySchema.safeParse(request.body ?? {});
			if (!parsedBody.success) {
				reply.code(400);
				return {
					error: "TimeReservationValidationError",
					message:
						parsedBody.error.issues[0]?.message ??
						"Некорректные данные технологического резерва времени.",
					issues: parsedBody.error.issues,
				};
			}

			const payload = parsedBody.data;
			const zone = (await clinicTimeZone(orgId, tx)) ?? DEFAULT_CLINIC_TIME_ZONE;
			const startMs = parseReservationInstant(payload.startTime, zone);
			const endMs = parseReservationInstant(payload.endTime, zone);
			if (startMs === null || endMs === null || endMs <= startMs) {
				reply.code(400);
				return {
					error: "TimeReservationValidationError",
					message: "Время окончания резерва должно быть позже времени начала.",
				};
			}

			const normalizedStartIso = new Date(startMs).toISOString();
			const normalizedEndIso = new Date(endMs).toISOString();

			const [created] = await tx
				.insert(scheduleTimeReservations)
				.values({
					organizationId: orgId,
					chairName: payload.chairName,
					reservationType: payload.reservationType,
					startTime: normalizedStartIso,
					endTime: normalizedEndIso,
					bookingLocked: payload.bookingLocked,
					hatchingStyle: payload.hatchingStyle,
					note: payload.note,
				})
				.returning();

			if (!created) {
				request.log.error(
					{ orgId },
					"[Schedule/TimeReservations] Не удалось сохранить технологический резерв времени",
				);
				reply.code(500);
				return {
					error: "InternalServerError",
					message: "Не удалось сохранить резерв времени.",
				};
			}

			const serialized = serializeReservation(created);
			request.log.info(
				{ reservationId: serialized.id, orgId, chairName: serialized.chairName },
				"[Schedule/TimeReservations] Создан технологический резерв времени",
			);
			onTenantTxCommit(() => {
				wsBroker.broadcastToOrganization(orgId, {
					type: "SCHEDULE_RESERVATION_CREATED",
					payload: { reservationId: serialized.id },
				});
			});

			reply.code(201);
			return {
				success: true,
				data: serialized,
				reservation: serialized,
			};
		},
	});

	defineTenantMutation(app, {
		method: "DELETE",
		path: "/api/schedule/time-reservations/:id",
		permission: "schedule.write",
		authOptions: scheduleReservationAuthOptions,
		idempotency: "optional_header",
		handler: async ({ tx, organizationId: orgId, request, reply }) => {
			const idempotencyError = validateAndAttachIdempotencyKey(request, reply);
			if (idempotencyError) {
				return idempotencyError;
			}

			const parsedParams = reservationParamsSchema.safeParse(request.params);
			if (!parsedParams.success) {
				reply.code(400);
				return {
					error: "TimeReservationValidationError",
					message:
						parsedParams.error.issues[0]?.message ??
						"Некорректный идентификатор резерва времени.",
				};
			}

			const reservationId = parsedParams.data.id;
			const [deleted] = await tx
				.delete(scheduleTimeReservations)
				.where(
					and(
						eq(scheduleTimeReservations.id, reservationId),
						eq(scheduleTimeReservations.organizationId, orgId),
					),
				)
				.returning({ id: scheduleTimeReservations.id });

			if (!deleted) {
				reply.code(404);
				return {
					error: "TimeReservationNotFound",
					message: "Резерв времени не найден.",
				};
			}

			request.log.info(
				{ reservationId: deleted.id, orgId },
				"[Schedule/TimeReservations] Удалён технологический резерв времени",
			);
			onTenantTxCommit(() => {
				wsBroker.broadcastToOrganization(orgId, {
					type: "SCHEDULE_RESERVATION_DELETED",
					payload: { reservationId: deleted.id },
				});
			});

			reply.code(200);
			return {
				success: true,
				id: deleted.id,
			};
		},
	});
}

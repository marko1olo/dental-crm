import { randomUUID } from "node:crypto";
import { and, asc, eq, gte, inArray, lte, or } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	clinicScheduleDefaultsSchema,
	detectCrossBranchScheduleCollisions,
	type DoctorBranchShift,
} from "@dental/shared";
import { defineTenantMutation, defineTenantQuery } from "../../core/routeFactories.js";
import { getPgErrorCode } from "../../db/resilientTransaction.js";
import {
	clinics,
	doctorShiftRosters,
	organizations,
	urgentScheduleRequests,
} from "../../db/schema.js";
import { extractIdempotencyKey, isValidUuid } from "../../utils/httpIdempotency.js";
import {
	DEFAULT_CLINIC_TIME_ZONE,
	clinicTimeZone,
} from "../../services/reports/managerReports/timezone.js";
import { chunkBatchRows } from "../treatmentPlan/handlers/mutations/treatmentPlanBatchUpdate.js";

function formatDoctorShiftDateInTimeZone(date: Date, timeZone: string): string {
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

const urgentRequestParamsSchema = z.object({
	id: z.string().uuid("Некорректный UUID экстренного запроса"),
});

const scheduleShiftsQuerySchema = z
	.object({
		clinicId: z.string().uuid("Некорректный UUID филиала (clinicId)").optional(),
		branchId: z.string().uuid("Некорректный UUID филиала (branchId)").optional(),
		dateIso: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Некорректный формат даты (YYYY-MM-DD)").optional(),
		fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Некорректный формат даты (YYYY-MM-DD)").optional(),
		toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Некорректный формат даты (YYYY-MM-DD)").optional(),
	})
	.strict();

const shiftDateIsoSchema = z
	.string()
	.regex(/^\d{4}-\d{2}-\d{2}$/, "Некорректный формат даты (YYYY-MM-DD)");

const scheduleShiftsSchema = z
	.object({
		shifts: z.array(
			z
				.object({
					id: z.string().trim().min(1, "Идентификатор смены не может быть пустым").max(200, "Идентификатор смены слишком длинный").optional(),
					clinicId: z.string().uuid("Некорректный UUID филиала (clinicId)").nullable().optional(),
					branchId: z.string().uuid("Некорректный UUID филиала (branchId)").nullable().optional(),
					doctorId: z.string().min(1, "Идентификатор врача обязателен"),
					doctorName: z.string(),
					assistantId: z.string().nullable().optional(),
					assistantName: z.string().nullable().optional(),
					cabinetId: z.string().nullable().optional(),
					chairId: z.string().nullable().optional(),
					dateIso: shiftDateIsoSchema.optional(),
					shiftDateIso: shiftDateIsoSchema.optional(),
					startTime: z.string().optional(),
					endTime: z.string().optional(),
					archetypeId: z.string().nullable().optional(),
					durationHours: z.number().optional(),
					breakMinutes: z.number().optional(),
					isNight: z.boolean().optional(),
					nightHours: z.number().optional(),
					status: z.string().optional(),
					customNotes: z.string().nullable().optional(),
					shiftPreset: z.string().nullable().optional(),
					doctorSpecialty: z.string().nullable().optional(),
					role: z.string().nullable().optional(),
					doctorRole: z.string().nullable().optional(),
					specialty: z.string().nullable().optional(),
					protocolHash: z.string().optional(),
					signedAtIso: z.string().optional(),
					signedAppointmentIds: z.array(z.string()).optional(),
					appointments: z.array(z.unknown()).optional(),
				})
				.strict(),
		),
		dateIso: shiftDateIsoSchema.optional(),
		chairId: z.string().nullable().optional(),
		doctorId: z.string().nullable().optional(),
		clinicId: z.string().uuid("Некорректный UUID филиала (clinicId)").optional(),
		branchId: z.string().uuid("Некорректный UUID филиала (branchId)").optional(),
		replaceAll: z.boolean().optional(),
		confirmReplaceAll: z.boolean().optional(),
	})
	.strict();

function buildShiftScopeKey(
	dateIso: string,
	doctorId: string,
	chairId: string | null | undefined,
	clinicId: string | null | undefined,
): string {
	return `${dateIso}\0${doctorId}\0${chairId ?? ""}\0${clinicId ?? ""}`;
}

class ScheduleShiftRouteError extends Error {
	readonly statusCode: number;
	readonly code: string;

	constructor(statusCode: number, code: string, message: string) {
		super(message);
		this.name = "ScheduleShiftRouteError";
		this.statusCode = statusCode;
		this.code = code;
	}
}

function handleScheduleShiftRouteError(
	err: unknown,
	reply: { code: (status: number) => { send: (body: Record<string, unknown>) => unknown } },
): boolean {
	if (err instanceof ScheduleShiftRouteError) {
		reply.code(err.statusCode).send({
			error: err.code,
			message: err.message,
		});
		return true;
	}
	if (getPgErrorCode(err) === "23505") {
		reply.code(409).send({
			error: "ScheduleShiftIdConflict",
			message: "Идентификатор смены уже используется. Обновите график и повторите сохранение.",
		});
		return true;
	}
	return false;
}

const SCHEDULE_SHIFT_WRITE_AUTH = {
	allowClinicTokenWithoutStaff: false,
	requireStaffToken: true,
} as const;

const SCHEDULE_SHIFT_READ_AUTH = {
	...SCHEDULE_SHIFT_WRITE_AUTH,
} as const;

const SCHEDULE_SHIFT_READ_PERMISSION = {
	anyOf: ["schedule.read", "clinical.read"],
} as const;

const SCHEDULE_SHIFT_WRITE_PERMISSION = {
	anyOf: ["schedule.write", "clinical.write"],
} as const;

/**
 * Управление графиками смен врачей, учет подмен,
 * экстренные запросы на добавление в расписание (urgentScheduleRequests).
 */
export async function registerScheduleDoctorShiftsRoutes(app: FastifyInstance) {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/schedule/urgent-schedule-requests",
		permission: SCHEDULE_SHIFT_READ_PERMISSION,
		authOptions: SCHEDULE_SHIFT_READ_AUTH,
		handler: async ({ organizationId: orgId, tx, reply }) => {
			const requests = await tx
				.select()
				.from(urgentScheduleRequests)
				.where(
					and(
						eq(urgentScheduleRequests.organizationId, orgId),
						eq(urgentScheduleRequests.isResolved, false),
					),
				)
				.orderBy(asc(urgentScheduleRequests.createdAt))
				.limit(500);

			return reply.code(200).send(requests);
		},
	});

	defineTenantMutation(app, {
		method: "PATCH",
		path: "/api/schedule/urgent-schedule-requests/:id/resolve",
		permission: SCHEDULE_SHIFT_WRITE_PERMISSION,
		authOptions: SCHEDULE_SHIFT_WRITE_AUTH,
		idempotency: "optional_header",
		onHandlerError: handleScheduleShiftRouteError,
		execute: async ({ organizationId: orgId, tx, request, reply }) => {
			const parsedParams = urgentRequestParamsSchema.safeParse(request.params);
			if (!parsedParams.success) {
				throw new ScheduleShiftRouteError(
					400,
					"ValidationError",
					"Некорректный ID экстренного запроса.",
				);
			}
			const { id } = parsedParams.data;

			const [updated] = await tx
				.update(urgentScheduleRequests)
				.set({ isResolved: true })
				.where(
					and(
						eq(urgentScheduleRequests.id, id),
						eq(urgentScheduleRequests.organizationId, orgId),
					),
				)
				.returning({ id: urgentScheduleRequests.id });

			if (!updated) {
				throw new ScheduleShiftRouteError(
					404,
					"UrgentScheduleRequestNotFound",
					"Экстренный запрос не найден.",
				);
			}

			return reply.code(200).send({ success: true, id: updated.id });
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/schedule/shifts",
		permission: SCHEDULE_SHIFT_READ_PERMISSION,
		authOptions: SCHEDULE_SHIFT_READ_AUTH,
		handler: async ({ organizationId: orgId, tx, request: req, reply }) => {
			const parsedQuery = scheduleShiftsQuerySchema.safeParse(req.query ?? {});
			if (!parsedQuery.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message:
						parsedQuery.error.issues[0]?.message ??
						"Некорректные параметры фильтрации смен (ожидается UUID).",
				});
			}
			const queryClinicId = parsedQuery.data.clinicId || parsedQuery.data.branchId;
			const conditions = [eq(doctorShiftRosters.organizationId, orgId)];
			if (queryClinicId) {
				conditions.push(eq(doctorShiftRosters.clinicId, queryClinicId));
			}
			if (parsedQuery.data.dateIso) {
				conditions.push(eq(doctorShiftRosters.dateIso, parsedQuery.data.dateIso));
			} else {
				if (parsedQuery.data.fromDate) {
					conditions.push(gte(doctorShiftRosters.dateIso, parsedQuery.data.fromDate));
				}
				if (parsedQuery.data.toDate) {
					conditions.push(lte(doctorShiftRosters.dateIso, parsedQuery.data.toDate));
				}
			}

			const rawRows = await tx
				.select()
				.from(doctorShiftRosters)
				.where(and(...conditions))
				.orderBy(asc(doctorShiftRosters.dateIso), asc(doctorShiftRosters.startTime))
				.limit(2001);
			const hasMore = rawRows.length > 2000;
			const rows = hasMore ? rawRows.slice(0, 2000) : rawRows;

			const shifts = rows.map((s) => ({
				id: s.id,
				clinicId: s.clinicId ?? null,
				doctorId: s.doctorId,
				doctorName: s.doctorName,
				cabinetId: s.cabinetId ?? "",
				chairId: s.chairId ?? "",
				dateIso: s.dateIso,
				startTime: s.startTime,
				endTime: s.endTime,
				role: s.role ?? undefined,
				specialty: s.specialty ?? undefined,
			}));
			return reply.send({ ok: true, shifts, hasMore, truncated: hasMore });
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/schedule/shifts",
		permission: SCHEDULE_SHIFT_WRITE_PERMISSION,
		authOptions: SCHEDULE_SHIFT_WRITE_AUTH,
		idempotency: "optional_header",
		onHandlerError: handleScheduleShiftRouteError,
		execute: async ({ organizationId: orgId, tx, request: req, reply }) => {
		const rawIdempotencyKey = extractIdempotencyKey(req);
		const idempotencyKey =
			typeof rawIdempotencyKey === "string" && rawIdempotencyKey.trim().length > 0
				? rawIdempotencyKey.trim()
				: undefined;

		if (idempotencyKey) {
			if (!isValidUuid(idempotencyKey)) {
				return reply.code(400).send({
					error: "InvalidIdempotencyKey",
					message: "Некорректный заголовок Idempotency-Key (ожидается UUID).",
				});
			}

			reply.header("Idempotency-Key", idempotencyKey);
		}

		const parsed = scheduleShiftsSchema.safeParse(req.body);
		if (!parsed.success) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Некорректная структура смен врачей (поле shifts обязательно).",
			});
		}
		const {
			shifts,
			dateIso,
			chairId: scopeChairId,
			doctorId: scopeDoctorId,
			clinicId: scopeClinicId,
			branchId: scopeBranchId,
			replaceAll,
			confirmReplaceAll,
		} = parsed.data;
		const replaceAllBranchId = scopeClinicId || scopeBranchId;
		const explicitDate = typeof dateIso === "string" ? dateIso.trim() : "";
		const targetDates = Array.from(
			new Set([...shifts.map((s) => s.dateIso || s.shiftDateIso || ""), explicitDate].filter((d): d is string => Boolean(d))),
		);

		const clinicRows = await tx
			.select({ id: clinics.id, name: clinics.name })
			.from(clinics)
			.where(eq(clinics.organizationId, orgId));
		const orgRows = await tx
			.select({ clinicSchedule: organizations.clinicSchedule })
			.from(organizations)
			.where(eq(organizations.id, orgId))
			.limit(1);
		const branchMap = new Map<string, string>(clinicRows.map((c) => [c.id, c.name]));
		const parsedSchedule = clinicScheduleDefaultsSchema.safeParse(
			orgRows[0]?.clinicSchedule,
		);
		const defaultWorkdayStart = parsedSchedule.success
			? parsedSchedule.data.workdayStart
			: undefined;
		const defaultWorkdayEnd = parsedSchedule.success
			? parsedSchedule.data.workdayEnd
			: undefined;
		const crossBranchBufferMinutes =
			parsedSchedule.success &&
			typeof parsedSchedule.data.appointmentBufferMinutes === "number" &&
			Number.isFinite(parsedSchedule.data.appointmentBufferMinutes) &&
			parsedSchedule.data.appointmentBufferMinutes >= 0
				? parsedSchedule.data.appointmentBufferMinutes
				: 0;

		if (replaceAll === true) {
			if (confirmReplaceAll !== true || !replaceAllBranchId || !branchMap.has(replaceAllBranchId)) {
				throw new ScheduleShiftRouteError(
					409,
					"ReplaceAllConfirmRequired",
					"Для полной замены смен укажите филиал вашей клиники и подтвердите операцию (confirmReplaceAll: true).",
				);
			}
			for (const s of shifts) {
				const explicitBranch = s.clinicId || s.branchId;
				if (explicitBranch && explicitBranch !== replaceAllBranchId) {
					throw new ScheduleShiftRouteError(
						400,
						"ValidationError",
						"При полной замене смен филиала все переданные смены должны относиться к указанному филиалу.",
					);
				}
			}
		}

		for (const s of shifts) {
			const explicitBranchId = s.clinicId || s.branchId;
			if (explicitBranchId && !branchMap.has(explicitBranchId)) {
				return reply.code(404).send({
					error: "ClinicNotFound",
					message: "Указанный филиал клиники не найден.",
				});
			}
		}

		const seenIncomingIds = new Set<string>();
		for (const s of shifts) {
			if (!s.id) continue;
			if (seenIncomingIds.has(s.id)) {
				throw new ScheduleShiftRouteError(
					400,
					"ValidationError",
					"В запросе переданы повторяющиеся идентификаторы смен.",
				);
			}
			seenIncomingIds.add(s.id);
		}

		const zone = (await clinicTimeZone(orgId, tx)) || DEFAULT_CLINIC_TIME_ZONE;
		const todayDateStr = formatDoctorShiftDateInTimeZone(new Date(), zone);

		const normalizedShifts: Array<{
			raw: (typeof shifts)[number];
			id: string;
			resolvedDate: string;
			resolvedClinicId: string | null;
			resolvedChairId: string | null;
			resolvedCabinetId: string | null;
			resolvedStart: string;
			resolvedEnd: string;
		}> = [];
		for (const s of shifts) {
			const resolvedDate = s.dateIso || s.shiftDateIso || explicitDate || todayDateStr;
			const resolvedClinicId = s.clinicId || s.branchId || null;
			const resolvedStart = s.startTime?.trim() || defaultWorkdayStart;
			const resolvedEnd = s.endTime?.trim() || defaultWorkdayEnd;
			if (!resolvedStart || !resolvedEnd) {
				throw new ScheduleShiftRouteError(
					400,
					"ScheduleHoursRequired",
					"Укажите время начала и окончания смены или настройте график работы клиники.",
				);
			}
			normalizedShifts.push({
				raw: s,
				id: s.id || randomUUID(),
				resolvedDate: String(resolvedDate),
				resolvedClinicId,
				resolvedChairId: s.chairId || null,
				resolvedCabinetId: s.cabinetId || null,
				resolvedStart,
				resolvedEnd,
			});
		}

		const shiftsToCheck: DoctorBranchShift[] = normalizedShifts.map((ns) => {
			const bId = ns.resolvedClinicId || "default";
			return {
				id: ns.id,
				doctorId: ns.raw.doctorId,
				doctorName: ns.raw.doctorName,
				organizationId: orgId,
				branchId: bId,
				branchName:
					(ns.resolvedClinicId ? branchMap.get(ns.resolvedClinicId) : undefined) ||
					(bId === "default" ? "Основной филиал" : "Филиал"),
				cabinetId: ns.resolvedCabinetId || undefined,
				shiftDate: ns.resolvedDate,
				startTime: ns.resolvedStart,
				endTime: ns.resolvedEnd,
			};
		});

		const incomingShiftIds = new Set(
			normalizedShifts.map((ns) => ns.raw.id).filter((id): id is string => Boolean(id)),
		);
		const incomingDoctorIds = new Set(normalizedShifts.map((ns) => ns.raw.doctorId));
		const incomingScopeKeys = new Set(
			normalizedShifts.map((ns) =>
				buildShiftScopeKey(
					ns.resolvedDate,
					ns.raw.doctorId,
					ns.resolvedChairId,
					ns.resolvedClinicId,
				),
			),
		);

		const replacedIds = new Set<string>();
		if (replaceAll !== true && targetDates.length > 0) {
			const filterOrConditions = [];
			if (incomingShiftIds.size > 0) {
				filterOrConditions.push(inArray(doctorShiftRosters.id, Array.from(incomingShiftIds)));
			}
			const queryDoctorIds = new Set(incomingDoctorIds);
			if (scopeDoctorId) queryDoctorIds.add(scopeDoctorId);
			if (queryDoctorIds.size > 0) {
				filterOrConditions.push(inArray(doctorShiftRosters.doctorId, Array.from(queryDoctorIds)));
			}
			const queryChairIds = new Set(
				normalizedShifts
					.map((ns) => ns.resolvedChairId)
					.filter((id): id is string => Boolean(id)),
			);
			if (scopeChairId) queryChairIds.add(scopeChairId);
			if (queryChairIds.size > 0) {
				const chairIdList = Array.from(queryChairIds);
				filterOrConditions.push(inArray(doctorShiftRosters.chairId, chairIdList));
				filterOrConditions.push(inArray(doctorShiftRosters.cabinetId, chairIdList));
			}

			if (filterOrConditions.length > 0) {
				const existingSameDatesShifts = await tx
					.select()
					.from(doctorShiftRosters)
					.where(
						and(
							eq(doctorShiftRosters.organizationId, orgId),
							inArray(doctorShiftRosters.dateIso, targetDates),
							or(...filterOrConditions),
						),
					);

				for (const ex of existingSameDatesShifts) {
					let isReplaced = incomingShiftIds.has(ex.id);
					if (!isReplaced) {
						if (scopeChairId && scopeDoctorId) {
							isReplaced = ex.chairId === scopeChairId && ex.doctorId === scopeDoctorId;
						} else if (scopeChairId) {
							isReplaced =
								shifts.length === 0
									? ex.chairId === scopeChairId || ex.cabinetId === scopeChairId
									: (ex.chairId === scopeChairId || ex.cabinetId === scopeChairId) &&
										incomingDoctorIds.has(ex.doctorId);
						} else if (scopeDoctorId) {
							isReplaced =
								shifts.length === 0
									? ex.doctorId === scopeDoctorId
									: ex.doctorId === scopeDoctorId &&
										incomingScopeKeys.has(
											buildShiftScopeKey(
												ex.dateIso,
												ex.doctorId,
												ex.chairId,
												ex.clinicId,
											),
										);
						} else {
							isReplaced = incomingScopeKeys.has(
								buildShiftScopeKey(ex.dateIso, ex.doctorId, ex.chairId, ex.clinicId),
							);
						}
					}

					if (isReplaced) {
						replacedIds.add(ex.id);
					} else if (incomingDoctorIds.has(ex.doctorId)) {
						const bId = ex.clinicId || "default";
						shiftsToCheck.push({
							id: ex.id,
							doctorId: ex.doctorId,
							doctorName: ex.doctorName,
							organizationId: orgId,
							branchId: bId,
							branchName:
								(ex.clinicId ? branchMap.get(ex.clinicId) : undefined) ||
								(bId === "default" ? "Основной филиал" : "Филиал"),
							cabinetId: ex.cabinetId || undefined,
							shiftDate: ex.dateIso,
							startTime: ex.startTime,
							endTime: ex.endTime,
						});
					}
				}
			}
		}

		const collisionReport = detectCrossBranchScheduleCollisions(
			shiftsToCheck,
			crossBranchBufferMinutes,
		);
		if (collisionReport.hasCollisions) {
			return reply.code(409).send({
				error: "ScheduleCollisionError",
				message:
					collisionReport.collisions[0]?.messageRu ||
					"Обнаружена коллизия смен врача между филиалами клиники.",
				collisions: collisionReport.collisions,
			});
		}

		if (replaceAll === true && replaceAllBranchId) {
			await tx
				.delete(doctorShiftRosters)
				.where(
					and(
						eq(doctorShiftRosters.organizationId, orgId),
						eq(doctorShiftRosters.clinicId, replaceAllBranchId),
					),
				);
		} else if (targetDates.length === 0) {
			return reply.send({ ok: true, savedCount: 0 });
		} else if (replacedIds.size > 0) {
			for (const chunkIds of chunkBatchRows(Array.from(replacedIds))) {
				await tx
					.delete(doctorShiftRosters)
					.where(
						and(
							eq(doctorShiftRosters.organizationId, orgId),
							inArray(doctorShiftRosters.id, chunkIds),
						),
					);
			}
		}

		if (normalizedShifts.length > 0) {
			const now = new Date();
			const shiftRows = normalizedShifts.map((ns) => ({
				id: ns.id,
				organizationId: orgId,
				clinicId: ns.resolvedClinicId,
				doctorId: ns.raw.doctorId,
				doctorName: ns.raw.doctorName,
				cabinetId: ns.resolvedCabinetId,
				chairId: ns.resolvedChairId,
				dateIso: ns.resolvedDate,
				startTime: ns.resolvedStart,
				endTime: ns.resolvedEnd,
				role: ns.raw.role
					? String(ns.raw.role)
					: ns.raw.doctorRole
						? String(ns.raw.doctorRole)
						: null,
				specialty: ns.raw.specialty ? String(ns.raw.specialty) : null,
				updatedAt: now,
			}));
			for (const chunk of chunkBatchRows(shiftRows)) {
				await tx.insert(doctorShiftRosters).values(chunk);
			}
		}

		return reply.send({ ok: true, savedCount: normalizedShifts.length });
		},
	});
}

import {
	formatDateKeyInTimeZone,
	resolveValidIanaTimeZone,
	todayDateKeyInTimeZone,
} from "@dental/shared";
import { getClinicWallClockParts } from "@dental/shared/time/clinicTime";
import { and, desc, eq, gt, gte, inArray, lte, ne, or, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { defineTenantMutation, defineTenantQuery } from "../../core/routeFactories.js";
import { requireExecutiveAccess } from "./executiveAccessGuard.js";
import {
	appointments,
	patients,
	rebookingConversionRules,
	users,
	visits,
} from "../../db/schema.js";
import { resolveRebookingSoloDoctorMode } from "../../db/appointmentsQueryModules/appointmentsCreateQuery.js";
import {
	type RebookingEvent,
	rebookingConversionBodySchema,
} from "./types.js";
import {
	applyRebookingPeriodBounds,
	calculateRebookingDeltaMinutes,
	formatDoctorSpecialty,
	matchRebookingCandidates,
} from "./utils.js";
import {
	clinicTimeZone,
	currentMonthPeriod,
	DEFAULT_CLINIC_TIME_ZONE,
} from "../../services/reports/managerReports.js";
import {
	resolvePeriod,
	resolvePeriodBoundary,
} from "../reports/reportsShared.js";
import {
	isNotSandboxAppointmentSql,
	isNotSandboxVisitSql,
} from "../../services/finance/trainingSandboxIsolation.js";

const rebookingQuerySchema = z
	.object({
		range: z.string().trim().min(1).max(32).optional(),
		startDate: z.string().trim().min(1).max(64).optional(),
		endDate: z.string().trim().min(1).max(64).optional(),
		period_start: z.string().trim().min(1).max(64).optional(),
		period_end: z.string().trim().min(1).max(64).optional(),
		doctorId: z.string().trim().min(1).max(64).optional(),
		doctor_id: z.string().trim().min(1).max(64).optional(),
		specialty: z.string().trim().max(120).optional(),
		// Kept solely for backward compatibility with older clients; server NEVER honors client override.
		isSoloDoctor: z.union([z.boolean(), z.enum(["true", "false", "1", "0"])]).optional(),
	})
	.strict();

function isValidCalendarDateKey(value: string): boolean {
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
	if (!match) return false;
	const year = Number(match[1]);
	const month = Number(match[2]);
	const day = Number(match[3]);
	if (month < 1 || month > 12 || day < 1) return false;
	const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
	return day <= maxDay;
}

function parseStrictDateBoundary(
	raw: string,
	edge: "from" | "to",
	timeZone: string,
): Date | null {
	const trimmed = raw.trim();
	if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
		if (!isValidCalendarDateKey(trimmed)) {
			return null;
		}
		const resolved = resolvePeriodBoundary(trimmed, edge, timeZone);
		return resolved && !Number.isNaN(resolved.getTime()) ? resolved : null;
	}
	if (/^\d{4}-\d{2}-\d{2}T/.test(trimmed) && !isValidCalendarDateKey(trimmed.slice(0, 10))) {
		return null;
	}
	const resolved = resolvePeriodBoundary(trimmed, edge, timeZone);
	if (resolved && !Number.isNaN(resolved.getTime())) {
		return resolved;
	}
	const fallback = new Date(trimmed);
	return Number.isNaN(fallback.getTime()) ? null : fallback;
}

const REBOOKING_MAX_RULES = 5000;
const REBOOKING_PATIENT_BATCH_SIZE = 500;
const REBOOKING_MAX_PROCESSED_VISITS = 25_000;
const REBOOKING_MAX_BATCH_CANDIDATES = 25_000;
const REBOOKING_MAX_RESPONSE_EVENTS = 1_000;
const REBOOKING_CANDIDATE_WINDOW_BEFORE_MS = 30 * 60 * 1000;

function buildRebookingComputedUuidKey(ev: {
	id: string;
	patientId?: string | null | undefined;
	visitId?: string | null | undefined;
	candidateAppointmentId?: string | null | undefined;
}): string {
	if (ev.visitId && ev.candidateAppointmentId) {
		return `${ev.patientId ?? ""}|${ev.visitId}__${ev.candidateAppointmentId}`;
	}
	return `ev_${ev.id}`;
}

function buildRebookingLegacyRuleMatchKey(params: {
	patientName: string;
	appointmentDate: string;
	creditedRole: "doctor" | "administrator";
	rebookedBy: string;
	timeDeltaMinutes: number;
}): string {
	return [
		params.patientName.trim().toLowerCase(),
		params.appointmentDate,
		params.creditedRole,
		params.rebookedBy.trim().toLowerCase(),
		String(params.timeDeltaMinutes),
	].join("|");
}

class RebookingRouteHttpError extends Error {
	readonly statusCode: number;
	readonly payload: Record<string, unknown>;

	constructor(statusCode: number, payload: Record<string, unknown>) {
		super(
			typeof payload.message === "string"
				? payload.message
				: String(payload.error ?? "RebookingRouteError"),
		);
		this.name = "RebookingRouteHttpError";
		this.statusCode = statusCode;
		this.payload = payload;
	}
}

async function handleRebookingMutationError(
	err: unknown,
	reply: FastifyReply,
): Promise<boolean> {
	if (err instanceof RebookingRouteHttpError) {
		await reply.code(err.statusCode).send(err.payload);
		return true;
	}
	return false;
}

/**
 * ====================================================================
 *  ФИЧА #54 / #61 — АЛГОРИТМ 15-МИНУТНОГО ОКНА КОНВЕРСИИ ПОВТОРНОЙ ЗАПИСИ
 *  (Врач vs Администратор, Мандаты 8e, 8n & 8j)
 * ====================================================================
 */
export async function registerRebookingRoutes(app: FastifyInstance) {
	const executiveAuthOptions = {
		requireStaffToken: true,
	} as const;
	const executiveWriteAuthOptions = {
		requireStaffToken: true,
	} as const;
	const executivePermission = {
		customCheck: async (
			_principal: unknown,
			request: Parameters<typeof requireExecutiveAccess>[0],
			reply: Parameters<typeof requireExecutiveAccess>[1],
		) => Boolean(await requireExecutiveAccess(request, reply)),
	};

	defineTenantQuery(app, {
		path: "/api/analytics/rebooking-conversion",
		permission: executivePermission,
		authOptions: executiveAuthOptions,
		handler: async ({ tx, organizationId: orgId, request, reply }) => {
			const queryParse = rebookingQuerySchema.safeParse(request.query ?? {});
			if (!queryParse.success) {
				return reply.code(400).send({
					success: false,
					error: "ValidationError",
					message:
						queryParse.error.issues.map((i) => i.message).join(", ") ||
						"Некорректные параметры запроса конверсии повторной записи.",
				});
			}

			try {
				const {
					range = "month",
					startDate: qStartDate,
					endDate: qEndDate,
					period_start: qPeriodStart,
					period_end: qPeriodEnd,
					doctorId: qDoctorId,
					doctor_id: qDoctorIdSnake,
					specialty: qSpecialty,
				} = queryParse.data;

				const targetDoctorId = qDoctorId || qDoctorIdSnake || undefined;
				const targetSpecialty = qSpecialty?.trim() || undefined;

				let startDate: Date | undefined;
				let endDate: Date | undefined;

				const timeZone = await clinicTimeZone(orgId, tx);
				const resolvedTimeZone = resolveValidIanaTimeZone(timeZone);
				const now = new Date();

				const rawStart = qStartDate || qPeriodStart;
				if (rawStart) {
					const parsedStart = parseStrictDateBoundary(rawStart, "from", timeZone);
					if (!parsedStart) {
						return reply.code(400).send({
							success: false,
							error: "ValidationError",
							message: "Некорректная дата начала периода.",
						});
					}
					startDate = parsedStart;
				}
				const rawEnd = qEndDate || qPeriodEnd;
				if (rawEnd) {
					const parsedEnd = parseStrictDateBoundary(rawEnd, "to", timeZone);
					if (!parsedEnd) {
						return reply.code(400).send({
							success: false,
							error: "ValidationError",
							message: "Некорректная дата окончания периода.",
						});
					}
					endDate = parsedEnd;
				}
				if (startDate && endDate && startDate.getTime() > endDate.getTime()) {
					return reply.code(400).send({
						success: false,
						error: "ValidationError",
						message: "Дата начала периода не может быть позже даты окончания.",
					});
				}

				if (!startDate) {
					let mappedPeriod: "day" | "week" | "month" | "quarter" | "year" | undefined;
					if (range === "today") mappedPeriod = "day";
					else if (range === "week") mappedPeriod = "week";
					else if (range === "month") mappedPeriod = "month";
					else if (range === "quarter" || range === "last_3_months")
						mappedPeriod = "quarter";
					else if (range === "year" || range === "this_year")
						mappedPeriod = "year";

					if (mappedPeriod) {
						const periodRes = resolvePeriod({ period: mappedPeriod }, timeZone);
						if (periodRes.ok) {
							startDate = periodRes.from;
							if (!endDate) {
								endDate = range === "today" ? periodRes.to : now;
							}
						}
					} else if (range === "last_month") {
						const wallNow = getClinicWallClockParts(now, resolvedTimeZone);
						const prevYear = wallNow.month === 1 ? wallNow.year - 1 : wallNow.year;
						const prevMonthNum = wallNow.month === 1 ? 12 : wallNow.month - 1;
						const prevMonthDate = new Date(Date.UTC(prevYear, prevMonthNum - 1, 15, 12, 0, 0, 0));
						const prevMonth = currentMonthPeriod(prevMonthDate, resolvedTimeZone);
						startDate = prevMonth.from;
						if (!endDate) {
							endDate = prevMonth.to;
						}
					}
				}
				if (!endDate) {
					endDate = now;
				}

				// Период обязателен: без range/дат дефолт — 12 месяцев, с явным диапазоном — потолок 3 года.
				const boundedPeriod = applyRebookingPeriodBounds(startDate, endDate);
				startDate = boundedPeriod.startDate;
				endDate = boundedPeriod.endDate;

				// Режим клиники всегда определяется из БД (запрещено переопределять через query ?isSoloDoctor=true).
				const isSoloDoctor = await resolveRebookingSoloDoctorMode(tx, orgId);
				const startDateKey = formatDateKeyInTimeZone(startDate, resolvedTimeZone);
				const endDateKey = formatDateKeyInTimeZone(endDate, resolvedTimeZone);

				// 1. Загружаем уже зафиксированные правила из таблицы rebooking_conversion_rules (фильтр по appointmentDate).
				const storedRules = await tx
					.select({
						id: rebookingConversionRules.id,
						patientName: rebookingConversionRules.patientName,
						rebookedBy: rebookingConversionRules.rebookedBy,
						timeDeltaMinutes: rebookingConversionRules.timeDeltaMinutes,
						creditedRole: rebookingConversionRules.creditedRole,
						appointmentDate: rebookingConversionRules.appointmentDate,
						createdAt: rebookingConversionRules.createdAt,
					})
					.from(rebookingConversionRules)
					.where(
						and(
							eq(rebookingConversionRules.organizationId, orgId),
							gte(rebookingConversionRules.appointmentDate, startDateKey),
							lte(rebookingConversionRules.appointmentDate, endDateKey),
						),
					)
					.orderBy(desc(rebookingConversionRules.createdAt))
					.limit(REBOOKING_MAX_RULES);

				// 2–4. Keyset-пагинация по DISTINCT patient_id (порциями <= 500 UUID):
				// - не выгружает 100k×2 строк одновременно в V8 Heap (профиль 4 ГБ ОЗУ / 1536 MB API);
				// - не превышает лимит PG18 на 65 535 bind-параметров в inArray;
				// - сохраняет все визиты и кандидаты одного пациента внутри одной порции для точного сопоставления.
				const poolCreatedAfter = new Date(
					startDate.getTime() - REBOOKING_CANDIDATE_WINDOW_BEFORE_MS,
				);
				const completedAtExpr = sql`coalesce(${visits.signedAt}, ${visits.updatedAt}, ${visits.createdAt})`;
				const needRuleDedup = storedRules.length > 0;
				const computedNaturalCounts = needRuleDedup ? new Map<string, number>() : null;
				const doctorIdByName = needRuleDedup ? new Map<string, string>() : null;
				const seenComputedUuidKeys = new Set<string>();
				const computedEvents: RebookingEvent[] = [];
				const allRecords: RebookingEvent[] = [];

				let totalCompletedVisits = 0;
				let doctorRebookingsCount = 0;
				let adminRebookingsCount = 0;
				let isTruncated = false;

				const doctorsMap = new Map<
					string,
					{
						staffId: string | null;
						staffName: string;
						role: string;
						specialty: string;
						completedVisitsCount: number;
						doctorRebookingsCount: number;
						adminRebookingsCount: number;
					}
				>();

				const registerEventInStats = (rec: RebookingEvent) => {
					if (rec.creditedRole === "doctor") {
						doctorRebookingsCount++;
						const docId = rec.doctorId || "unassigned";
						const docStat = doctorsMap.get(docId);
						if (docStat) {
							docStat.doctorRebookingsCount++;
						} else {
							doctorsMap.set(docId, {
								staffId: rec.doctorId ?? null,
								staffName: rec.rebookedBy?.trim() || rec.doctorName?.trim() || "",
								role: "doctor",
								specialty: rec.specialty ?? "",
								completedVisitsCount: 0,
								doctorRebookingsCount: 1,
								adminRebookingsCount: 0,
							});
						}
					} else {
						adminRebookingsCount++;
						const docId = rec.doctorId || "unassigned";
						const docStat = doctorsMap.get(docId);
						if (docStat) {
							docStat.adminRebookingsCount++;
						}
					}
				};

				let lastPatientId: string | null = null;
				while (true) {
					const remainingVisitsBudget = REBOOKING_MAX_PROCESSED_VISITS - totalCompletedVisits;
					const budgetExhausted = remainingVisitsBudget <= 0;

					const patientBatchRows = await tx
						.selectDistinct({ patientId: visits.patientId })
						.from(visits)
						.innerJoin(
							patients,
							and(eq(visits.patientId, patients.id), eq(patients.organizationId, orgId)),
						)
						.leftJoin(
							appointments,
							and(eq(visits.appointmentId, appointments.id), eq(appointments.organizationId, orgId)),
						)
						.where(
							and(
								eq(visits.organizationId, orgId),
								isNotSandboxVisitSql(),
								or(eq(visits.status, "signed"), sql`${visits.signedAt} is not null`),
								gte(completedAtExpr, startDate),
								lte(completedAtExpr, endDate),
								targetDoctorId ? eq(appointments.doctorUserId, targetDoctorId) : undefined,
								lastPatientId ? gt(visits.patientId, lastPatientId) : undefined,
							),
						)
						.orderBy(visits.patientId)
						.limit(budgetExhausted ? 1 : REBOOKING_PATIENT_BATCH_SIZE);

					if (patientBatchRows.length === 0) {
						break;
					}
					if (budgetExhausted) {
						isTruncated = true;
						break;
					}

					const batchPatientIds = patientBatchRows
						.map((row) => row.patientId)
						.filter((id): id is string => Boolean(id));
					lastPatientId = patientBatchRows[patientBatchRows.length - 1]?.patientId ?? null;

					if (batchPatientIds.length === 0) {
						if (patientBatchRows.length < REBOOKING_PATIENT_BATCH_SIZE) break;
						continue;
					}

					const rawVisitsBatch = await tx
						.select({
							visitId: visits.id,
							patientId: visits.patientId,
							patientName: patients.fullName,
							appointmentId: visits.appointmentId,
							signedAt: visits.signedAt,
							updatedAt: visits.updatedAt,
							createdAt: visits.createdAt,
							doctorUserId: appointments.doctorUserId,
							doctorName: users.fullName,
							doctorSpecialties: users.specialties,
							appointmentEndsAt: appointments.endsAt,
						})
						.from(visits)
						.innerJoin(
							patients,
							and(eq(visits.patientId, patients.id), eq(patients.organizationId, orgId)),
						)
						.leftJoin(
							appointments,
							and(eq(visits.appointmentId, appointments.id), eq(appointments.organizationId, orgId)),
						)
						.leftJoin(
							users,
							and(eq(appointments.doctorUserId, users.id), eq(users.organizationId, orgId)),
						)
						.where(
							and(
								eq(visits.organizationId, orgId),
								inArray(visits.patientId, batchPatientIds),
								isNotSandboxVisitSql(),
								or(eq(visits.status, "signed"), sql`${visits.signedAt} is not null`),
								gte(completedAtExpr, startDate),
								lte(completedAtExpr, endDate),
								targetDoctorId ? eq(appointments.doctorUserId, targetDoctorId) : undefined,
							),
						)
						.orderBy(desc(completedAtExpr))
						.limit(remainingVisitsBudget + 1);

					let visitsBatch = rawVisitsBatch;
					if (rawVisitsBatch.length > remainingVisitsBudget) {
						visitsBatch = rawVisitsBatch.slice(0, remainingVisitsBudget);
						isTruncated = true;
					}

					totalCompletedVisits += visitsBatch.length;

					// Инициализируем врачей и (при наличии правил) справочник имён для legacy-правил
					for (const visit of visitsBatch) {
						const docId = visit.doctorUserId || "unassigned";
						const docName = visit.doctorName?.trim() || "";
						const specialty = formatDoctorSpecialty(visit.doctorSpecialties);

						if (!doctorsMap.has(docId)) {
							doctorsMap.set(docId, {
								staffId: visit.doctorUserId,
								staffName: docName,
								role: "doctor",
								specialty,
								completedVisitsCount: 0,
								doctorRebookingsCount: 0,
								adminRebookingsCount: 0,
							});
						}
						const docStat = doctorsMap.get(docId);
						if (docStat) {
							docStat.completedVisitsCount++;
						}
						if (doctorIdByName && visit.doctorUserId && visit.doctorName) {
							doctorIdByName.set(visit.doctorName.trim().toLowerCase(), visit.doctorUserId);
						}
					}

					const batchUniquePatientIds = Array.from(
						new Set(visitsBatch.map((v) => v.patientId).filter(Boolean)),
					);

					const rawApptsBatch =
						batchUniquePatientIds.length > 0
							? await tx
									.select({
										id: appointments.id,
										patientId: appointments.patientId,
										doctorUserId: appointments.doctorUserId,
										startsAt: appointments.startsAt,
										createdAt: appointments.createdAt,
										rebookingDeltaMinutes: appointments.rebookingDeltaMinutes,
										attributedRole: appointments.attributedRole,
										attributedUserId: appointments.attributedUserId,
										attributionReason: appointments.attributionReason,
										doctorName: users.fullName,
										doctorSpecialties: users.specialties,
									})
									.from(appointments)
									.leftJoin(
										users,
										and(eq(appointments.doctorUserId, users.id), eq(users.organizationId, orgId)),
									)
									.where(
										and(
											eq(appointments.organizationId, orgId),
											inArray(appointments.patientId, batchUniquePatientIds),
											ne(appointments.status, "cancelled"),
											isNotSandboxAppointmentSql(),
											gte(appointments.createdAt, poolCreatedAfter),
										),
									)
									.orderBy(appointments.createdAt)
									.limit(REBOOKING_MAX_BATCH_CANDIDATES + 1)
							: [];

					let apptsBatch = rawApptsBatch;
					if (rawApptsBatch.length > REBOOKING_MAX_BATCH_CANDIDATES) {
						apptsBatch = rawApptsBatch.slice(0, REBOOKING_MAX_BATCH_CANDIDATES);
						isTruncated = true;
					}

					const matches = matchRebookingCandidates(visitsBatch, apptsBatch);

					for (const { visit, candidate: candidateAppt } of matches) {
						const completedAt =
							visit.signedAt ?? visit.updatedAt ?? visit.appointmentEndsAt ?? visit.createdAt;
						const apptCreatedAt = candidateAppt.createdAt ?? candidateAppt.startsAt;

						let deltaMinutes: number;
						let creditedRole: "doctor" | "administrator";
						let attributionReason: string;

						if (candidateAppt.attributedRole) {
							creditedRole =
								candidateAppt.attributedRole === "doctor"
									? "doctor"
									: "administrator";
							deltaMinutes =
								candidateAppt.rebookingDeltaMinutes ??
								Math.max(0, Math.floor((apptCreatedAt.getTime() - completedAt.getTime()) / 60000));
							attributionReason =
								candidateAppt.attributionReason ??
								(creditedRole === "doctor"
									? "chairside_rebooking_under_15m"
									: "frontdesk_rebooking_over_15m");
						} else {
							const calc = calculateRebookingDeltaMinutes(apptCreatedAt, completedAt, isSoloDoctor);
							deltaMinutes = calc.deltaMinutes;
							creditedRole = calc.creditedRole;
							attributionReason = calc.attributionReason;
						}

						const doctorName = visit.doctorName?.trim() || candidateAppt.doctorName?.trim() || "";
						const rebookedBy = creditedRole === "doctor" ? doctorName : "";

						const ev: RebookingEvent = {
							id: candidateAppt.id,
							patientId: visit.patientId,
							visitId: visit.visitId,
							candidateAppointmentId: candidateAppt.id,
							patientName: visit.patientName?.trim() || "",
							rebookedBy,
							timeDeltaMinutes: deltaMinutes,
							creditedRole,
							appointmentDate: formatDateKeyInTimeZone(candidateAppt.startsAt, resolvedTimeZone),
							createdAt: apptCreatedAt,
							attributionReason,
							// Выравниваем атрибуцию визита и повторной записи по врачу завершённого визита,
							// чтобы избежать призрачных строк врача с completedVisitsCount === 0.
							doctorId: visit.doctorUserId ?? candidateAppt.attributedUserId ?? candidateAppt.doctorUserId ?? null,
							doctorName,
							specialty: formatDoctorSpecialty(visit.doctorSpecialties ?? candidateAppt.doctorSpecialties),
						};

						const uuidKey = buildRebookingComputedUuidKey(ev);
						if (seenComputedUuidKeys.has(uuidKey)) {
							continue;
						}
						seenComputedUuidKeys.add(uuidKey);

						if (computedNaturalCounts) {
							const legacyKey = buildRebookingLegacyRuleMatchKey(ev);
							computedNaturalCounts.set(
								legacyKey,
								(computedNaturalCounts.get(legacyKey) ?? 0) + 1,
							);
						}

						registerEventInStats(ev);
						if (computedEvents.length < REBOOKING_MAX_RESPONSE_EVENTS) {
							computedEvents.push(ev);
						}
						if (allRecords.length < REBOOKING_MAX_RESPONSE_EVENTS) {
							allRecords.push(ev);
						}
					}

					if (isTruncated || patientBatchRows.length < REBOOKING_PATIENT_BATCH_SIZE) {
						break;
					}
				}

				if (isTruncated) {
					request.log.warn(
						{
							organizationId: orgId,
							totalCompletedVisits,
							maxVisits: REBOOKING_MAX_PROCESSED_VISITS,
							maxBatchCandidates: REBOOKING_MAX_BATCH_CANDIDATES,
						},
						"Rebooking conversion scan reached safety ceiling; returning truncated flag",
					);
				}

				// 5. [ANL-03] GET-эндпоинт строго Read-Only:
				// Побочные DB-мутации (insert/update) исключены для абсолютной идемпотентности чтения.
				// Фиксация правил осуществляется строго через явный POST /api/analytics/rebooking-conversion.

				// 6. Добавляем сохранённые правила из rebooking_conversion_rules.
				// Вычисленные события уже дедуплицированы по UUID (patientId|visitId__candidateAppointmentId).
				// В таблице rebooking_conversion_rules пока нет UUID-колонок, поэтому для legacy-правил
				// используем мультимножество (счётчик оставшихся совпадений) по полному ключу
				// (patientName|appointmentDate|creditedRole|rebookedBy|timeDeltaMinutes) —
				// 1 вычисленное событие поглощает максимум 1 идентичное правило, а однофамильцы с другим
				// врачом/дельтой или вторым правилом не схлопываются.
				for (const rule of storedRules) {
					const role = rule.creditedRole === "doctor" ? "doctor" : "administrator";
					if (computedNaturalCounts) {
						const legacyKey = buildRebookingLegacyRuleMatchKey({
							patientName: rule.patientName,
							appointmentDate: rule.appointmentDate,
							creditedRole: role,
							rebookedBy: rule.rebookedBy,
							timeDeltaMinutes: rule.timeDeltaMinutes,
						});
						const remainingMatches = computedNaturalCounts.get(legacyKey) ?? 0;
						if (remainingMatches > 0) {
							computedNaturalCounts.set(legacyKey, remainingMatches - 1);
							continue;
						}
					}
					const resolvedDoctorId =
						role === "doctor"
							? (doctorIdByName?.get(rule.rebookedBy.trim().toLowerCase()) ?? null)
							: null;
					const ruleEvent: RebookingEvent = {
						id: rule.id,
						patientId: null,
						visitId: null,
						patientName: rule.patientName,
						rebookedBy: rule.rebookedBy,
						timeDeltaMinutes: rule.timeDeltaMinutes,
						creditedRole: role,
						appointmentDate: rule.appointmentDate,
						createdAt: rule.createdAt,
						attributionReason:
							role === "doctor"
								? "chairside_rebooking_under_15m"
								: "frontdesk_rebooking_over_15m",
						doctorId: resolvedDoctorId,
						doctorName: role === "doctor" ? rule.rebookedBy : null,
					};
					registerEventInStats(ruleEvent);
					if (allRecords.length < REBOOKING_MAX_RESPONSE_EVENTS) {
						allRecords.push(ruleEvent);
					}
				}

			const totalRebookings = doctorRebookingsCount + adminRebookingsCount;

			const doctorConversionRate =
				totalCompletedVisits > 0
					? Math.round((doctorRebookingsCount / totalCompletedVisits) * 1000) / 10
					: null;

			const adminConversionRate =
				totalCompletedVisits > 0
					? Math.round((adminRebookingsCount / totalCompletedVisits) * 1000) / 10
					: null;

			const overallConversionRate =
				totalCompletedVisits > 0
					? Math.round((totalRebookings / totalCompletedVisits) * 1000) / 10
					: null;

			// Формируем список по сотрудникам
			const byStaff: Array<{
				staffId: string | null;
				staffName: string;
				role: "doctor" | "administrator";
				specialty: string;
				completedVisitsCount: number;
				doctorRebookingsCount: number;
				adminRebookingsCount: number;
				rebookingCount: number;
				conversionRate: number | null;
				chairsideRetentionRate: number | null;
				retentionKpiStatus: "target_met" | "needs_improvement" | null;
				targetKpiPercent: number;
			}> = Array.from(doctorsMap.values())
				.filter((d) => !targetSpecialty || d.specialty.toLowerCase().includes(targetSpecialty.toLowerCase()))
				.map((d) => {
					const convRate =
						d.completedVisitsCount > 0
							? Math.round((d.doctorRebookingsCount / d.completedVisitsCount) * 1000) / 10
							: null;
					return {
						staffId: d.staffId,
						staffName: d.staffName,
						role: "doctor",
						specialty: d.specialty,
						completedVisitsCount: d.completedVisitsCount,
						doctorRebookingsCount: d.doctorRebookingsCount,
						adminRebookingsCount: d.adminRebookingsCount,
						rebookingCount: d.doctorRebookingsCount + d.adminRebookingsCount,
						conversionRate: convRate,
						chairsideRetentionRate: convRate,
						retentionKpiStatus:
							convRate === null
								? null
								: convRate >= 70
									? ("target_met" as const)
									: ("needs_improvement" as const),
						targetKpiPercent: 70,
					};
				});

			// Добавляем администраторов отдельной строкой (только когда строка несёт реальную информацию,
			// без жёсткого RU-лейбла и без фантомного "target_met" при 0 завершённых визитов).
			if (adminRebookingsCount > 0 || !isSoloDoctor) {
				byStaff.push({
					staffId: null,
					staffName: "",
					role: "administrator" as const,
					specialty: "",
					completedVisitsCount: 0,
					doctorRebookingsCount: 0,
					adminRebookingsCount: adminRebookingsCount,
					rebookingCount: adminRebookingsCount,
					conversionRate: adminConversionRate,
					chairsideRetentionRate: null,
					retentionKpiStatus:
						adminConversionRate === null
							? null
							: adminConversionRate >= 70
								? ("target_met" as const)
								: ("needs_improvement" as const),
					targetKpiPercent: 70,
				});
			}

			return {
				success: true,
				data: {
					summary: {
						totalCompletedVisits,
						totalVisits: totalCompletedVisits,
						totalRebookings,
						rebookingRate: overallConversionRate,
						doctorRebookingsCount,
						chairsideRebookingsCount: doctorRebookingsCount,
						adminRebookingsCount,
						frontdeskRebookingsCount: adminRebookingsCount,
						doctorConversionRate,
						adminConversionRate,
						overallConversionRate,
						chairsideRetentionRate: doctorConversionRate,
						thresholdMinutes: 15,
						isSoloDoctor,
						isEmpty: totalCompletedVisits === 0 && totalRebookings === 0,
						isTruncated,
					},
					byStaff,
					byDoctors: byStaff.filter((s) => s.role === "doctor"),
					events: computedEvents.map((e) => ({
						id: e.id,
						patientId: e.patientId ?? null,
						visitId: e.visitId ?? null,
						patientName: e.patientName,
						rebookedBy: e.rebookedBy,
						timeDeltaMinutes: e.timeDeltaMinutes,
						creditedRole: e.creditedRole,
						appointmentDate: e.appointmentDate,
						createdAt:
							e.createdAt instanceof Date
								? e.createdAt.toISOString()
								: e.createdAt,
						attributionReason: e.attributionReason,
						doctorId: e.doctorId,
						doctorName: e.doctorName,
						specialty: e.specialty,
					})),
					records: allRecords.map((r) => ({
						id: r.id,
						patientId: r.patientId ?? null,
						visitId: r.visitId ?? null,
						patientName: r.patientName,
						rebookedBy: r.rebookedBy,
						timeDeltaMinutes: r.timeDeltaMinutes,
						creditedRole: r.creditedRole,
						appointmentDate: r.appointmentDate,
						createdAt:
							r.createdAt instanceof Date
								? r.createdAt.toISOString()
								: r.createdAt,
						attributionReason: r.attributionReason,
					})),
					period: {
						startDate: startDate?.toISOString() ?? null,
						endDate: endDate?.toISOString() ?? null,
						range,
					},
				},
			};
			} catch (e) {
				request.log.error({ err: e }, "Не удалось рассчитать конверсию повторной записи");
				return reply.code(500).send({
					success: false,
					error: "RebookingConversionCalculationFailed",
					message: "Не удалось рассчитать конверсию повторной записи. Повторите позже.",
				});
			}
		},
	});

	/**
	 * POST /api/analytics/rebooking-conversion
	 * Явная фиксация правила конверсии повторной записи в БД.
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/analytics/rebooking-conversion",
		permission: executivePermission,
		authOptions: executiveWriteAuthOptions,
		idempotency: "required_header",
		onHandlerError: handleRebookingMutationError,
		handler: async ({ tx, organizationId: orgId, request, reply }) => {
			const parseRes = rebookingConversionBodySchema.safeParse(request.body);
			if (!parseRes.success) {
				throw new RebookingRouteHttpError(400, {
					success: false,
					error: "InvalidRequestBody",
					message: "Некорректное тело запроса с данными о повторной записи.",
					details: parseRes.error.flatten(),
				});
			}

			const body = parseRes.data;

				const patientName = body.patientName?.trim() || "";
				if (!patientName) {
					throw new RebookingRouteHttpError(400, {
						success: false,
						error: "ValidationError",
						message: "Укажите имя пациента для фиксации повторной записи.",
					});
				}
				const rebookedBy = body.rebookedBy?.trim() || "";
				const rawAppointmentDate = body.appointmentDate?.trim();
				if (rawAppointmentDate && !isValidCalendarDateKey(rawAppointmentDate)) {
					throw new RebookingRouteHttpError(400, {
						success: false,
						error: "ValidationError",
						message: "Некорректный формат даты appointmentDate (ожидается YYYY-MM-DD).",
					});
				}
				const clinicTz = rawAppointmentDate
					? null
					: resolveValidIanaTimeZone(await clinicTimeZone(orgId, tx));
				const appointmentDate =
					rawAppointmentDate ||
					todayDateKeyInTimeZone(clinicTz ?? DEFAULT_CLINIC_TIME_ZONE);

				// Режим клиники всегда определяется из БД (запрещено переопределять через body.isSoloDoctor).
				const isSoloDoctor = await resolveRebookingSoloDoctorMode(tx, orgId);

				let timeDeltaMinutes = body.timeDeltaMinutes;
				let creditedRole = body.creditedRole;

				if (timeDeltaMinutes !== undefined) {
					if (!Number.isFinite(timeDeltaMinutes) || timeDeltaMinutes < 0) {
						throw new RebookingRouteHttpError(400, {
							success: false,
							error: "ValidationError",
							message: "Поле timeDeltaMinutes должно быть неотрицательным конечным числом.",
						});
					}
					timeDeltaMinutes = Math.floor(timeDeltaMinutes);
				} else {
					if (!body.createdAt || !body.completedAt) {
						throw new RebookingRouteHttpError(400, {
							success: false,
							error: "ValidationError",
							message: "Укажите timeDeltaMinutes или пару дат createdAt и completedAt.",
						});
					}
					const createdDate = new Date(body.createdAt);
					const completedDate = new Date(body.completedAt);
					if (Number.isNaN(createdDate.getTime()) || Number.isNaN(completedDate.getTime())) {
						throw new RebookingRouteHttpError(400, {
							success: false,
							error: "ValidationError",
							message: "Некорректный формат дат createdAt или completedAt.",
						});
					}
					const deltaCalc = calculateRebookingDeltaMinutes(
						createdDate,
						completedDate,
						isSoloDoctor,
					);
					timeDeltaMinutes = deltaCalc.deltaMinutes;
					if (!creditedRole) creditedRole = deltaCalc.creditedRole;
				}

				if (!creditedRole) {
					creditedRole =
						isSoloDoctor || timeDeltaMinutes <= 15 ? "doctor" : "administrator";
				}

				const [inserted] = await tx
					.insert(rebookingConversionRules)
					.values({
						organizationId: orgId,
						patientName,
						rebookedBy,
						timeDeltaMinutes,
						creditedRole,
						appointmentDate,
					})
					.returning();

				const responsePayload: Record<string, unknown> = {
					success: true,
					data: inserted,
					attribution: {
						timeDeltaMinutes,
						creditedRole,
						attributionReason:
							creditedRole === "doctor"
								? "chairside_rebooking_under_15m"
								: "frontdesk_rebooking_over_15m",
					},
				};

				reply.code(201);
				return responsePayload;
		},
	});
}

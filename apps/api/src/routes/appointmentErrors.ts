import { and, asc, eq, gt, gte, lt, lte } from "drizzle-orm";
import type { FastifyReply } from "fastify";
import { areIntervalsOverlapping, clinicScheduleDefaultsSchema, parseStrictInteger } from "@dental/shared";
import { formatDateIsoInTimeZone } from "@dental/shared/time/clinicTime";
import { PatientDeceasedError } from "../db/appointmentsQueryModules/emergencyBookingCheck.js";
import {
	buildReservationDateWindowCondition,
	isReservationMatchingChair,
	parseReservationInstant,
	SCHEDULE_RESERVATIONS_QUERY_LIMIT,
} from "../db/appointmentsQueryModules/scheduleReservationLockHelpers.js";
import { withTenantReadCtx } from "../db/rls.js";
import {
	appointments,
	chairs,
	clinics,
	organizations,
	scheduleSlotLeases,
	scheduleTimeReservations,
} from "../db/schema.js";
import { repairMojibakeText } from "../text/repairMojibake.js";
import { createApiLogger } from "../observability/logger.js";
import { DEFAULT_CLINIC_TIME_ZONE } from "../services/reports/managerReports/timezone.js";

export type SchedulePayloadSchema<T> = {
	safeParse: (
		value: unknown,
	) => { success: true; data: T } | { success: false };
};

export type AppointmentMutationCode =
	| "AppointmentCreateRejected"
	| "AppointmentUpdateRejected"
	| "AppointmentNotFound";

export type AppointmentRejectionReason =
	| "appointment_not_found"
	| "reference_missing"
	| "time_invalid"
	| "active_visit_locked"
	| "resource_missing"
	| "resource_overlap"
	| "outside_operational_hours"
	| "patient_blacklisted"
	| "patient_deceased"
	| "mutation_rejected";

export type AppointmentRejectionResponse = {
	statusCode: 403 | 404 | 409;
	code: AppointmentMutationCode | "CHAIR_OVERBOOKING_COLLISION" | "PatientDeceased";
	reason: AppointmentRejectionReason;
	message: string;
	collisionCode?: "CHAIR_OVERBOOKING_COLLISION" | undefined;
	error?: string | undefined;
	suggestedSlots?: string[] | undefined;
};

export const appointmentBlacklistedMessage =
	"Запись не создана: выбранный пациент внесен в черный список и заблокирован для записи.";
export const appointmentCreateValidationMessage =
	"Запись не создана: выберите пациента, врача, кресло, дату и время приема.";
export const appointmentUpdateValidationMessage =
	"Запись не обновлена: проверьте статус, время, врача, кресло и пациента.";
export const appointmentNotFoundMessage =
	"Запись не найдена. Обновите расписание и выберите актуальную строку.";
export const appointmentCreateFallbackMessage =
	"Запись не создана: проверьте пациента, врача, кресло, статус и рабочее время.";
export const appointmentUpdateFallbackMessage =
	"Запись не обновлена: проверьте пациента, врача, кресло, статус и рабочее время.";
export const appointmentReferenceMissingCreateMessage =
	"Запись не создана: выберите активного пациента, врача и кресло.";
export const appointmentReferenceMissingUpdateMessage =
	"Запись не обновлена: выберите активного пациента, врача и кресло.";
export const appointmentTimeInvalidCreateMessage =
	"Запись не создана: время окончания должно быть позже времени начала.";
export const appointmentTimeInvalidUpdateMessage =
	"Запись не обновлена: время окончания должно быть позже времени начала.";
export const appointmentActiveVisitLockedMessage =
	"Запись не обновлена: у нее открыт прием, поэтому нельзя менять пациента или переводить запись в закрывающий статус.";
export const appointmentResourceMissingCreateMessage =
	"Запись не создана: для активного будущего приема нужны пациент, врач и кресло (ассистент назначается опционально).";
export const appointmentResourceMissingUpdateMessage =
	"Запись не обновлена: для активного будущего приема нужны пациент, врач и кресло (ассистент назначается опционально).";
export const appointmentResourceOverlapCreateMessage =
	"Запись не создана: выбранное время уже занято пациентом, сотрудником или креслом.";
export const appointmentResourceOverlapUpdateMessage =
	"Запись не обновлена: выбранное время уже занято пациентом, сотрудником или креслом.";
export const appointmentOutsideHoursCreateMessage =
	"Запись не создана: выбранное время не входит в рабочее расписание клиники, сотрудника или кресла.";
export const appointmentOutsideHoursUpdateMessage =
	"Запись не обновлена: выбранное время не входит в рабочее расписание клиники, сотрудника или кресла.";

export function parseSchedulePayload<T>(
	schema: SchedulePayloadSchema<T>,
	value: unknown,
) {
	const parsed = schema.safeParse(value);
	if (!parsed.success) return null;
	return parsed.data;
}

export function normalizedAppointmentException(error: unknown): string {
	if (!(error instanceof Error)) return "";
	return repairMojibakeText(error.message).trim();
}

function readErrorObjectField(obj: unknown, key: string): unknown {
	if (!obj || typeof obj !== "object") return undefined;
	return Reflect.get(obj, key);
}

function readErrorPairString(
	errObj: unknown,
	cause: unknown,
	keys: readonly string[],
): string {
	for (const key of keys) {
		const fromErr = readErrorObjectField(errObj, key);
		if (fromErr !== undefined && fromErr !== null) return String(fromErr);
	}
	for (const key of keys) {
		const fromCause = readErrorObjectField(cause, key);
		if (fromCause !== undefined && fromCause !== null) return String(fromCause);
	}
	return "";
}

function toLogFields(obj: unknown): Record<string, unknown> {
	if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
		return { data: obj };
	}
	if (obj instanceof Error) {
		return { err: obj };
	}
	const fields: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(obj)) {
		fields[key] = value;
	}
	return fields;
}

export function extractExclusionConstraintMessage(error: unknown): string | null {
	if (!error || typeof error !== "object") return null;
	const rawCause = readErrorObjectField(error, "cause");
	const cause = rawCause && typeof rawCause === "object" ? rawCause : undefined;

	const code = readErrorPairString(error, cause, ["code"]);
	const constraint = readErrorPairString(error, cause, ["constraint", "constraint_name"]);
	const message = readErrorPairString(error, cause, ["message"]);
	const detail = readErrorPairString(error, cause, ["detail"]);
	const fullText = `${constraint} ${message} ${detail}`;

	const isExclusion =
		code === "23P01" ||
		fullText.includes("23P01") ||
		fullText.includes("exclusion constraint") ||
		fullText.includes("overlap_excl");

	if (
		constraint.includes("appointments_doctor_overlap_excl") ||
		fullText.includes("appointments_doctor_overlap_excl") ||
		(isExclusion && (fullText.includes("doctor_user_id") || fullText.includes("doctor")))
	) {
		return "У врача уже есть запись в это время";
	}
	if (
		constraint.includes("appointments_chair_overlap_excl") ||
		fullText.includes("appointments_chair_overlap_excl") ||
		(isExclusion && (fullText.includes("chair_id") || fullText.includes("chair")))
	) {
		return "Кресло уже занято другой записью в это время";
	}
	if (
		constraint.includes("appointments_assistant_overlap_excl") ||
		fullText.includes("appointments_assistant_overlap_excl") ||
		(isExclusion && (fullText.includes("assistant_user_id") || fullText.includes("assistant")))
	) {
		return "У ассистента уже есть запись в это время";
	}
	if (
		constraint.includes("appointments_patient_overlap_excl") ||
		fullText.includes("appointments_patient_overlap_excl") ||
		(isExclusion && (fullText.includes("patient_id") || fullText.includes("patient")))
	) {
		return "У пациента уже есть запись в это время";
	}

	if (isExclusion) {
		return appointmentResourceOverlapCreateMessage;
	}
	return null;
}

export function classifyAppointmentRejection(
	error: unknown,
): AppointmentRejectionReason {
	if (extractExclusionConstraintMessage(error) !== null) {
		return "resource_overlap";
	}
	const rawCause = readErrorObjectField(error, "cause");
	const cause = rawCause && typeof rawCause === "object" ? rawCause : undefined;
	const code = readErrorPairString(error, cause, ["code"]);
	if (code === "23P01") {
		return "resource_overlap";
	}
	const message = normalizedAppointmentException(error);
	if (error instanceof PatientDeceasedError || message.includes("в связи со смертью")) {
		return "patient_deceased";
	}
	if (
		message.includes("черный список") ||
		message.includes("черном списке") ||
		message.includes("Запись заблокирована") ||
		message.includes("в архиве")
	)
		return "patient_blacklisted";
	if (message === "Запись не найдена") return "appointment_not_found";
	if (
		message.includes("не найден") ||
		message.includes("не активен") ||
		message.includes("не активно") ||
		message.includes("не является практикующим врачом") ||
		message.includes("не относится к вашей клинике")
	)
		return "reference_missing";
	if (
		message.includes("Время окончания записи должно быть позже времени начала") ||
		message.includes("Время окончания должно быть позже времени начала")
	)
		return "time_invalid";
	if (
		message.includes("Нельзя закрыть") ||
		message.includes("Нельзя менять пациента")
	)
		return "active_visit_locked";
	if (
		message.includes("нужно выбрать") ||
		message.includes("нужен активный пациент")
	)
		return "resource_missing";
	if (
		message.includes("уже есть запись") ||
		message.includes("уже занято") ||
		message.includes("Слот уже занят") ||
		message.includes("Внимание: на это время уже записан пациент") ||
		message.includes("23P01") ||
		message.includes("exclusion constraint") ||
		message.includes("удерживается другим пользователем") ||
		message.includes("резервирования слота") ||
		message.includes("чужой токен резервирования") ||
		message.includes("не соответствует выбранному времени или ресурсу")
	)
		return "resource_overlap";
	if (
		message.includes("Запись вне расписания") ||
		message.includes("вне расписания") ||
		message.includes("вне работы")
	)
		return "outside_operational_hours";
	return "mutation_rejected";
}

export function appointmentRejectionMessage(
	reason: AppointmentRejectionReason,
	operation: "create" | "update",
): string {
	if (reason === "patient_blacklisted") return appointmentBlacklistedMessage;
	if (reason === "appointment_not_found") return appointmentNotFoundMessage;
	if (reason === "reference_missing") {
		return operation === "create"
			? appointmentReferenceMissingCreateMessage
			: appointmentReferenceMissingUpdateMessage;
	}
	if (reason === "time_invalid")
		return operation === "create"
			? appointmentTimeInvalidCreateMessage
			: appointmentTimeInvalidUpdateMessage;
	if (reason === "active_visit_locked")
		return appointmentActiveVisitLockedMessage;
	if (reason === "resource_missing") {
		return operation === "create"
			? appointmentResourceMissingCreateMessage
			: appointmentResourceMissingUpdateMessage;
	}
	if (reason === "resource_overlap") {
		return operation === "create"
			? appointmentResourceOverlapCreateMessage
			: appointmentResourceOverlapUpdateMessage;
	}
	if (reason === "outside_operational_hours") {
		return operation === "create"
			? appointmentOutsideHoursCreateMessage
			: appointmentOutsideHoursUpdateMessage;
	}
	return operation === "create"
		? appointmentCreateFallbackMessage
		: appointmentUpdateFallbackMessage;
}

export const FREED_APPOINTMENT_STATUSES = ["cancelled", "no_show"] as const;
export type FreedAppointmentStatus = (typeof FREED_APPOINTMENT_STATUSES)[number];

const FALLBACK_WORKDAY_WINDOW = { startHour: 8, endHour: 20 } as const;

export interface ClinicWorkdayWindow {
	readonly startHour: number;
	readonly endHour: number;
	readonly timeZone: string;
}

function clockToHour(value: string | undefined): number | null {
	const match = /^(\d{1,2}):(\d{2})$/.exec((value ?? "").trim());
	if (!match) return null;
	const hour = Number(match[1]);
	return Number.isFinite(hour) && hour >= 0 && hour <= 23 ? hour : null;
}

export async function readClinicWorkdayWindow(
	orgId: string,
	branchClinicId?: string | null,
): Promise<ClinicWorkdayWindow> {
	try {
		// Канон tenant-доступа (мандат 8bo): под FORCE RLS чтение вне
		// withTenantReadCtx молча возвращает [] — окно рабочего дня и таймзона
		// клиники обязаны читаться в RLS-контексте организации.
		const [orgRow, clinicRow] = await withTenantReadCtx(orgId, async (tx) => {
			const orgRows = await tx
				.select({ clinicSchedule: organizations.clinicSchedule })
				.from(organizations)
				.where(eq(organizations.id, orgId))
				.limit(1);
			const clinicRows = await tx
				.select({ timezone: clinics.timezone })
				.from(clinics)
				.where(
					branchClinicId
						? and(eq(clinics.organizationId, orgId), eq(clinics.id, branchClinicId))
						: eq(clinics.organizationId, orgId),
				)
				.orderBy(asc(clinics.createdAt), asc(clinics.id))
				.limit(1);
			return [orgRows, clinicRows] as const;
		});

		const parsed = clinicScheduleDefaultsSchema.safeParse(
			orgRow?.[0]?.clinicSchedule ?? {},
		);
		const startHour = clockToHour(parsed.success ? parsed.data.workdayStart : undefined);
		const endHour = clockToHour(parsed.success ? parsed.data.workdayEnd : undefined);
		const timeZone =
			typeof clinicRow?.[0]?.timezone === "string" && clinicRow?.[0]?.timezone.trim()
				? clinicRow[0].timezone.trim()
				: DEFAULT_CLINIC_TIME_ZONE;
		return {
			startHour: startHour ?? FALLBACK_WORKDAY_WINDOW.startHour,
			endHour: endHour ?? FALLBACK_WORKDAY_WINDOW.endHour,
			timeZone,
		};
	} catch (err) {
		apiLogger.warn({ err, orgId }, "[appointmentErrors] readClinicWorkdayWindow failed, using fallback");
		return { ...FALLBACK_WORKDAY_WINDOW, timeZone: DEFAULT_CLINIC_TIME_ZONE };
	}
}

function localDatePartsInTimeZone(
	instant: Date,
	timeZone: string,
): { year: number; month: number; day: number; hour: number; minute: number } {
	const parts = new Intl.DateTimeFormat("en-GB", {
		timeZone,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
		hour12: false,
	}).formatToParts(instant);
	const read = (type: Intl.DateTimeFormatPart["type"]): number => {
		const raw = parts.find((p) => p.type === type)?.value;
		return parseStrictInteger(raw, 10) ?? 0;
	};
	const hour = read("hour");
	return {
		year: read("year"),
		month: read("month"),
		day: read("day"),
		hour: hour === 24 ? 0 : hour,
		minute: read("minute"),
	};
}

export interface ScheduleConflictStructuredLogger {
	error: (obj: unknown, msg?: string) => void;
	warn?: (obj: unknown, msg?: string) => void;
	info?: (obj: unknown, msg?: string) => void;
}

const apiLogger = createApiLogger("appointmentErrors");

const defaultStructuredLogger: ScheduleConflictStructuredLogger = {
	error: (obj: unknown, msg?: string) => {
		apiLogger.error(toLogFields(obj), msg || "[appointmentErrors]");
	},
	warn: (obj: unknown, msg?: string) => {
		apiLogger.warn(toLogFields(obj), msg || "[appointmentErrors]");
	},
	info: (obj: unknown, msg?: string) => {
		apiLogger.info(toLogFields(obj), msg || "[appointmentErrors]");
	},
};

export async function findSuggestedAvailableSlots(
	orgId: string,
	params: {
		doctorUserId?: string | null | undefined;
		chairId?: string | null | undefined;
		startsAt: Date | string;
		endsAt?: Date | string | null | undefined;
		logger?: ScheduleConflictStructuredLogger | undefined;
	},
): Promise<string[]> {
	try {
		const reqStart = new Date(params.startsAt);
		const reqEnd = params.endsAt
			? new Date(params.endsAt)
			: new Date(reqStart.getTime() + 30 * 60 * 1000);
		if (!Number.isFinite(reqStart.getTime()) || !Number.isFinite(reqEnd.getTime())) {
			return [];
		}
		const durationMs = Math.max(
			reqEnd.getTime() - reqStart.getTime(),
			15 * 60 * 1000,
		);

		const { startHour, endHour, timeZone } = await readClinicWorkdayWindow(orgId);
		const reqLocal = localDatePartsInTimeZone(reqStart, timeZone);
		const sameLocalDay = (instant: Date): boolean => {
			const local = localDatePartsInTimeZone(instant, timeZone);
			return (
				local.year === reqLocal.year &&
				local.month === reqLocal.month &&
				local.day === reqLocal.day
			);
		};

		const dayStart = new Date(reqStart.getTime() - 36 * 60 * 60 * 1000);
		const dayEnd = new Date(reqEnd.getTime() + 36 * 60 * 60 * 1000);
		const windowStartYmd = formatDateIsoInTimeZone(reqStart, "UTC");
		const windowEndYmd = formatDateIsoInTimeZone(reqEnd, "UTC");

		// Чтение расписания дня, резервов и активных лизов — только в RLS-контексте организации.
		const now = new Date();
		const { dayAppointments, reservations, activeLeases, chairName } = await withTenantReadCtx(
			orgId,
			async (tx) => {
				const appts = await tx
					.select({
						id: appointments.id,
						doctorUserId: appointments.doctorUserId,
						chairId: appointments.chairId,
						startsAt: appointments.startsAt,
						endsAt: appointments.endsAt,
						status: appointments.status,
					})
					.from(appointments)
					.where(
						and(
							eq(appointments.organizationId, orgId),
							gte(appointments.endsAt, dayStart),
							lte(appointments.startsAt, dayEnd),
						),
					)
					.orderBy(asc(appointments.startsAt), asc(appointments.id))
					.limit(500);
				const resRows = await tx
					.select({
						chairName: scheduleTimeReservations.chairName,
						startTime: scheduleTimeReservations.startTime,
						endTime: scheduleTimeReservations.endTime,
					})
					.from(scheduleTimeReservations)
					.where(
						and(
							eq(scheduleTimeReservations.organizationId, orgId),
							eq(scheduleTimeReservations.bookingLocked, true),
							buildReservationDateWindowCondition(windowStartYmd, windowEndYmd, 2),
						),
					)
					.orderBy(
						asc(scheduleTimeReservations.startTime),
						asc(scheduleTimeReservations.id),
					)
					.limit(SCHEDULE_RESERVATIONS_QUERY_LIMIT);
				const leaseRows = await tx
					.select({
						doctorUserId: scheduleSlotLeases.doctorUserId,
						chairId: scheduleSlotLeases.chairId,
						startsAt: scheduleSlotLeases.startsAt,
						endsAt: scheduleSlotLeases.endsAt,
					})
					.from(scheduleSlotLeases)
					.where(
						and(
							eq(scheduleSlotLeases.organizationId, orgId),
							gt(scheduleSlotLeases.expiresAt, now),
							lt(scheduleSlotLeases.startsAt, dayEnd),
							gt(scheduleSlotLeases.endsAt, dayStart),
						),
					)
					.orderBy(asc(scheduleSlotLeases.startsAt))
					.limit(500);
				let targetChairName: string | null = null;
				if (params.chairId) {
					const [chairRow] = await tx
						.select({ name: chairs.name })
						.from(chairs)
						.where(and(eq(chairs.organizationId, orgId), eq(chairs.id, params.chairId)))
						.limit(1);
					targetChairName = chairRow?.name ?? null;
				}
				return {
					dayAppointments: appts,
					reservations: resRows,
					activeLeases: leaseRows,
					chairName: targetChairName,
				};
			},
		);

		if (reservations.length === SCHEDULE_RESERVATIONS_QUERY_LIMIT) {
			const activeLogger = params.logger ?? defaultStructuredLogger;
			activeLogger.warn?.(
				{
					orgId,
					limit: SCHEDULE_RESERVATIONS_QUERY_LIMIT,
					windowStartYmd,
					windowEndYmd,
				},
				"[appointmentErrors] scheduleTimeReservations hit safety limit in findSuggestedAvailableSlots",
			);
		}

		const activeAppts = dayAppointments.filter(
			(a) => a.status !== "cancelled" && a.status !== "no_show",
		);

		const formatTime = (d: Date): string => {
			const local = localDatePartsInTimeZone(d, timeZone);
			const hh = String(local.hour).padStart(2, "0");
			const mm = String(local.minute).padStart(2, "0");
			return `${hh}:${mm}`;
		};

		const suggested: string[] = [];
		const stepMs = 30 * 60 * 1000;

		for (let offset = stepMs; offset <= 5 * 60 * 60 * 1000; offset += stepMs) {
			const candStart = new Date(reqStart.getTime() + offset);
			const candEnd = new Date(candStart.getTime() + durationMs);

			if (!sameLocalDay(candStart)) break;

			const candLocal = localDatePartsInTimeZone(candStart, timeZone);
			if (candLocal.hour < startHour || candLocal.hour >= endHour) continue;

			const hasOverlap = activeAppts.some((a) => {
				const timeOverlaps = areIntervalsOverlapping(
					candStart,
					candEnd,
					a.startsAt,
					a.endsAt,
				);
				if (!timeOverlaps) return false;

				const doctorMatches =
					params.doctorUserId && a.doctorUserId === params.doctorUserId;
				const chairMatches =
					params.chairId && a.chairId === params.chairId;
				return Boolean(doctorMatches || chairMatches);
			});
			const hasLeaseOverlap = activeLeases.some((l) => {
				const timeOverlaps = areIntervalsOverlapping(
					candStart,
					candEnd,
					l.startsAt,
					l.endsAt,
				);
				if (!timeOverlaps) return false;
				const doctorMatches =
					params.doctorUserId && l.doctorUserId === params.doctorUserId;
				const chairMatches =
					params.chairId && l.chairId === params.chairId;
				return Boolean(doctorMatches || chairMatches);
			});
			const hasReservationOverlap = reservations.some((r) => {
				if (!isReservationMatchingChair(r.chairName, chairName)) return false;
				const rStart = parseReservationInstant(r.startTime, timeZone);
				const rEnd = parseReservationInstant(r.endTime, timeZone);
				if (rStart === null || rEnd === null) return false;
				return rStart < candEnd.getTime() && rEnd > candStart.getTime();
			});

			if (!hasOverlap && !hasLeaseOverlap && !hasReservationOverlap) {
				suggested.push(formatTime(candStart));
				if (suggested.length >= 3) break;
			}
		}

		return suggested;
	} catch (error) {
		const activeLogger = params.logger ?? defaultStructuredLogger;
		activeLogger.error(
			{ err: error, orgId },
			"[appointmentErrors] findSuggestedAvailableSlots failed",
		);
		return [];
	}
}


export async function appointmentRejectionResponse(
	operation: "create" | "update",
	error: unknown,
	conflictContext?: {
		orgId: string;
		doctorUserId?: string | null | undefined;
		chairId?: string | null | undefined;
		startsAt: Date | string;
		endsAt?: Date | string | null | undefined;
		logger?: { error: (obj: unknown, msg?: string) => void; warn?: (obj: unknown, msg?: string) => void } | undefined;
	} | undefined,
): Promise<AppointmentRejectionResponse> {
	const reason = classifyAppointmentRejection(error);
	if (reason === "appointment_not_found") {
		return {
			statusCode: 404,
			code: "AppointmentNotFound",
			reason,
			message: appointmentNotFoundMessage,
		};
	}
	if (reason === "patient_deceased") {
		return {
			statusCode: 403,
			code: "PatientDeceased",
			reason,
			message:
				error instanceof Error && error.message.trim()
					? error.message
					: "Карта пациента закрыта в связи со смертью. Запись на приём невозможна даже в экстренном порядке.",
		};
	}
	if (reason === "patient_blacklisted") {
		return {
			statusCode: 403,
			code:
				operation === "create"
					? "AppointmentCreateRejected"
					: "AppointmentUpdateRejected",
			reason,
			message:
				error instanceof Error &&
				(error.message.includes("черный список") ||
					error.message.includes("в архиве"))
					? error.message
					: appointmentBlacklistedMessage,
		};
	}
	const exclusionMessage = extractExclusionConstraintMessage(error);
	let specificMessage = exclusionMessage;
	if (!specificMessage) {
		if (
			reason === "resource_overlap" &&
			error instanceof Error &&
			(error.message.includes("уже есть запись") ||
				error.message.includes("уже занято") ||
				error.message.includes("Слот уже занят") ||
				error.message.includes("Внимание:"))
		) {
			specificMessage = error.message;
		} else if (
			reason === "reference_missing" &&
			error instanceof Error &&
			error.message.includes("не относится к вашей клинике")
		) {
			specificMessage = error.message;
		} else {
			specificMessage = appointmentRejectionMessage(reason, operation);
		}
	}

	let errorType: string | undefined;
	let suggestedSlots: string[] | undefined;

	if (reason === "resource_overlap") {
		errorType = "SlotConflict";
		// Слоты-подсказки приходят только из честного сканирования расписания.
		// Фейковый фолбэк вида ["14:30", "15:00"] выдавал администратору
		// выдуманную доступность — без контекста конфликта подсказки не
		// отправляются вовсе.
		if (conflictContext) {
			suggestedSlots = await findSuggestedAvailableSlots(
				conflictContext.orgId,
				conflictContext,
			);
		}
	}

	return {
		statusCode: 409,
		code:
			operation === "create"
				? "AppointmentCreateRejected"
				: "AppointmentUpdateRejected",
		reason,
		message: specificMessage,
		...(reason === "resource_overlap"
			? { collisionCode: "CHAIR_OVERBOOKING_COLLISION" as const }
			: {}),
		...(errorType ? { error: errorType } : {}),
		...(suggestedSlots ? { suggestedSlots } : {}),
	};
}

export function sendAppointmentRejection(
	reply: FastifyReply,
	rejection: AppointmentRejectionResponse,
) {
	if (reply.sent) return reply;
	const payload: Record<string, unknown> = {
		code: rejection.code,
		reason: rejection.reason,
		message: rejection.message,
	};
	if (rejection.collisionCode) {
		payload.collisionCode = rejection.collisionCode;
	}
	if (rejection.error) {
		payload.error = rejection.error;
	}
	if (rejection.suggestedSlots && rejection.suggestedSlots.length > 0) {
		payload.suggestedSlots = rejection.suggestedSlots;
	}
	return reply.code(rejection.statusCode).send(payload);
}

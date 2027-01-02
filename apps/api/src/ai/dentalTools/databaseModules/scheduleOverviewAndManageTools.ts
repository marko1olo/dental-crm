/**
 * scheduleOverviewAndManageTools.ts — Живое расписание клиники и агентное управление записями.
 * Инструменты:
 * - get_schedule_overview: сводка расписания на дату/период (в таймзоне клиники) с ФИО, врачом, креслом, статусом.
 * - update_appointment_status_or_reschedule: перенос времени, смена статуса и комментария записи в PG18 с 2-фазным Guard.
 */

import {
	formatDateKeyInTimeZone,
	resolveValidIanaTimeZone,
	todayDateKeyInTimeZone,
	wallClockToUtcInTimeZone,
} from "@dental/shared";
import { formatInClinicTz } from "@dental/shared/time/clinicTime";
import { and, asc, eq, gte, lte } from "drizzle-orm";
import { z } from "zod";
import { appointments, chairs, patients, users } from "../../../db/schema.js";
import { clinicTimeZone } from "../../../services/reports/managerReports/timezone.js";
import {
	projectAppointmentSnapshot,
	recordAiActionUndoEntry,
} from "../../harness/aiUndoLedgerService.js";
import {
	createOpenAIToolDefinition,
	type DentalToolContext,
	type DentalToolEntry,
} from "../types.js";
import { withToolTenantDb } from "./dbTypes.js";
import { checkToolPermissionWithOverrides, type ToolErrorOutcome } from "./domainToolGuards.js";

const APPOINTMENT_STATUS_VALUES = [
	"planned",
	"confirmed",
	"arrived",
	"in_treatment",
	"completed",
	"cancelled",
	"no_show",
] as const;

type AppointmentStatusValue = (typeof APPOINTMENT_STATUS_VALUES)[number];

const STATUS_LABELS_RU: Record<AppointmentStatusValue, string> = {
	planned: "Запланирован",
	confirmed: "Подтверждён",
	arrived: "В клинике",
	in_treatment: "В кресле",
	completed: "Завершён",
	cancelled: "Отменён",
	no_show: "Не пришёл",
};

export const getScheduleOverviewSchema = z
	.object({
		date: z
			.string()
			.optional()
			.describe("Дата в формате ГГГГ-ММ-ДД (по умолчанию сегодня в часовом поясе клиники)"),
		daysAhead: z
			.number()
			.int()
			.min(1)
			.max(14)
			.default(1)
			.describe("Количество дней для обзора (от 1 до 14, по умолчанию 1)"),
		doctorId: z
			.string()
			.uuid("Некорректный UUID врача")
			.optional()
			.describe("Фильтр по врачу (если опущен, возвращаются записи клиники)"),
		patientId: z
			.string()
			.uuid("Некорректный UUID пациента")
			.optional()
			.describe("Фильтр по пациенту"),
		includeCancelled: z
			.boolean()
			.default(false)
			.describe("Включать отменённые записи (по умолчанию false)"),
	})
	.strict();

export type GetScheduleOverviewInput = z.infer<typeof getScheduleOverviewSchema>;

export interface ScheduleOverviewItem {
	readonly id: string;
	readonly patientId: string | null;
	readonly patientName: string | null;
	readonly patientPhone: string | null;
	readonly doctorId: string | null;
	readonly doctorName: string | null;
	readonly chairId: string | null;
	readonly chairName: string | null;
	readonly status: string;
	readonly statusLabelRu: string;
	readonly startsAt: string;
	readonly endsAt: string;
	readonly reason: string | null;
	readonly comment: string | null;
}

export interface GetScheduleOverviewResult {
	readonly success: boolean;
	readonly date: string;
	readonly timezone: string;
	readonly totalCount: number;
	readonly appointments: readonly ScheduleOverviewItem[];
	readonly message: string;
}

export async function handleGetScheduleOverview(
	args: GetScheduleOverviewInput,
	context: DentalToolContext,
): Promise<GetScheduleOverviewResult | ToolErrorOutcome> {
	const permDenied = await checkToolPermissionWithOverrides(context, "schedule.read", {
		allowSoloDoctorOverride: true,
	});
	if (permDenied) return permDenied;
	const orgId = context.organizationId;
	const daysAhead = args.daysAhead ?? 1;

	return withToolTenantDb(
		context,
		async (tx) => {
			const tz = resolveValidIanaTimeZone(await clinicTimeZone(orgId, tx));
			const trimmedDate = args.date?.trim();
			let dateKey: string;
			if (trimmedDate && /^\d{4}-\d{2}-\d{2}$/.test(trimmedDate)) {
				dateKey = trimmedDate;
			} else if (trimmedDate) {
				const parsed = new Date(trimmedDate);
				dateKey = Number.isNaN(parsed.getTime())
					? todayDateKeyInTimeZone(tz)
					: formatDateKeyInTimeZone(parsed, tz);
			} else {
				dateKey = todayDateKeyInTimeZone(tz);
			}

			const rangeStart = wallClockToUtcInTimeZone(dateKey, 0, 0, tz) ?? new Date();
			const rangeEnd = new Date(rangeStart.getTime() + daysAhead * 86_400_000 - 1);

			const conditions = [
				eq(appointments.organizationId, orgId),
				gte(appointments.startsAt, rangeStart),
				lte(appointments.startsAt, rangeEnd),
			];
			if (args.doctorId) {
				conditions.push(eq(appointments.doctorUserId, args.doctorId));
			}
			if (args.patientId) {
				conditions.push(eq(appointments.patientId, args.patientId));
			}

			const rows = await tx
				.select({
					id: appointments.id,
					patientId: appointments.patientId,
					patientName: patients.fullName,
					patientPhone: patients.phone,
					doctorId: appointments.doctorUserId,
					doctorName: users.fullName,
					chairId: appointments.chairId,
					chairName: chairs.name,
					status: appointments.status,
					startsAt: appointments.startsAt,
					endsAt: appointments.endsAt,
					reason: appointments.reason,
					comment: appointments.comment,
				})
				.from(appointments)
				.leftJoin(patients, eq(appointments.patientId, patients.id))
				.leftJoin(users, eq(appointments.doctorUserId, users.id))
				.leftJoin(chairs, eq(appointments.chairId, chairs.id))
				.where(and(...conditions))
				.orderBy(asc(appointments.startsAt))
				.limit(60);

			const filtered = args.includeCancelled
				? rows
				: rows.filter((r) => r.status !== "cancelled");

			const mapped: ScheduleOverviewItem[] = filtered.map((r) => ({
				id: r.id,
				patientId: r.patientId ?? null,
				patientName: r.patientName ?? null,
				patientPhone: r.patientPhone ?? null,
				doctorId: r.doctorId ?? null,
				doctorName: r.doctorName ?? null,
				chairId: r.chairId ?? null,
				chairName: r.chairName ?? null,
				status: r.status,
				statusLabelRu:
					STATUS_LABELS_RU[r.status as AppointmentStatusValue] ?? r.status,
				startsAt: r.startsAt.toISOString(),
				endsAt: r.endsAt.toISOString(),
				reason: r.reason ?? null,
				comment: r.comment ?? null,
			}));

			return {
				success: true,
				date: dateKey,
				timezone: tz,
				totalCount: mapped.length,
				appointments: mapped,
				message:
					mapped.length > 0
						? `В расписании на ${dateKey} (${daysAhead} дн.) найдено записей: ${mapped.length}.`
						: `На ${dateKey} активных записей нет.`,
			};
		},
		{ readOnly: true },
	);
}

export const getScheduleOverviewTool: DentalToolEntry<typeof getScheduleOverviewSchema> = {
	name: "get_schedule_overview",
	description:
		"Получение реального расписания клиники или врача на дату/период с ФИО пациентов, временем, креслом и статусом.",
	schema: getScheduleOverviewSchema,
	destructive: false,
	titleRu: "Обзор расписания клиники",
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	definition: createOpenAIToolDefinition(
		"get_schedule_overview",
		"Запрос списка записей расписания клиники на указанную дату или ближайшие дни.",
		getScheduleOverviewSchema,
	),
	handler: handleGetScheduleOverview,
};

export const updateAppointmentSchema = z
	.object({
		appointmentId: z.string().uuid("Некорректный UUID записи"),
		status: z
			.enum(APPOINTMENT_STATUS_VALUES)
			.optional()
			.describe("Новый статус записи (planned/confirmed/arrived/in_treatment/completed/cancelled/no_show)"),
		newStartTime: z
			.string()
			.optional()
			.describe("Новое время начала при переносе (ISO 8601 строка)"),
		durationMinutes: z
			.number()
			.int()
			.min(15)
			.max(240)
			.optional()
			.describe("Новая длительность в минутах при переносе"),
		comment: z
			.string()
			.max(1000)
			.optional()
			.describe("Обновлённый комментарий к записи"),
		confirmed: z
			.boolean()
			.optional()
			.default(false)
			.describe("Флаг подтверждения изменения записи врачом/администратором"),
	})
	.strict();

export type UpdateAppointmentInput = z.infer<typeof updateAppointmentSchema>;

export interface UpdateAppointmentResult {
	readonly success: boolean;
	readonly appointmentId: string;
	readonly previousStatus: string | null;
	readonly status: string;
	readonly startsAt: string;
	readonly endsAt: string;
	readonly message: string;
}

export async function handleUpdateAppointment(
	args: UpdateAppointmentInput,
	context: DentalToolContext,
): Promise<UpdateAppointmentResult | ToolErrorOutcome> {
	const permDenied = await checkToolPermissionWithOverrides(context, "schedule.write", {
		allowSoloDoctorOverride: true,
	});
	if (permDenied) return permDenied;
	const orgId = context.organizationId;

	if (!args.status && !args.newStartTime && args.comment === undefined) {
		throw new Error("Укажите хотя бы одно изменение: status, newStartTime или comment.");
	}

	let parsedNewStart: Date | undefined;
	if (args.newStartTime) {
		parsedNewStart = new Date(args.newStartTime);
		if (Number.isNaN(parsedNewStart.getTime())) {
			throw new Error(`Некорректный формат времени newStartTime: '${args.newStartTime}'`);
		}
	}

	if (args.confirmed === false || (context.requireConfirmation && args.confirmed !== true)) {
		const fallbackTz = resolveValidIanaTimeZone(
			context.clinicTimezone ?? context.uiContext?.clinicTimezone,
		);
		const changeParts: string[] = [];
		if (args.status) changeParts.push(`статус «${STATUS_LABELS_RU[args.status]}»`);
		if (parsedNewStart) changeParts.push(`перенос на ${formatInClinicTz(parsedNewStart, fallbackTz, "DD.MM.YYYY HH:mm")} (${fallbackTz})`);
		if (args.comment !== undefined) changeParts.push("обновление комментария");
		return {
			success: false,
			appointmentId: args.appointmentId,
			previousStatus: null,
			status: "confirmation_required",
			startsAt: parsedNewStart?.toISOString() ?? "",
			endsAt: "",
			message: `Требуется подтверждение изменения записи: ${changeParts.join(", ")}.`,
		};
	}

	return withToolTenantDb(context, async (tx) => {
		const tz = resolveValidIanaTimeZone(
			context.clinicTimezone ?? (await clinicTimeZone(orgId, tx)),
		);
		const [existing] = await tx
			.select()
			.from(appointments)
			.where(
				and(
					eq(appointments.id, args.appointmentId),
					eq(appointments.organizationId, orgId),
				),
			)
			.limit(1);

		if (!existing) {
			throw new Error("Запись в расписании не найдена в текущей клинике.");
		}

		const currentDurationMs = Math.max(
			15 * 60_000,
			existing.endsAt.getTime() - existing.startsAt.getTime(),
		);
		const nextStartsAt = parsedNewStart ?? existing.startsAt;
		const nextDurationMs =
			args.durationMinutes !== undefined
				? args.durationMinutes * 60_000
				: currentDurationMs;
		const nextEndsAt =
			parsedNewStart || args.durationMinutes !== undefined
				? new Date(nextStartsAt.getTime() + nextDurationMs)
				: existing.endsAt;

		const nextStatus = args.status ?? existing.status;

		const [updated] = await tx
			.update(appointments)
			.set({
				status: nextStatus,
				startsAt: nextStartsAt,
				endsAt: nextEndsAt,
				...(args.comment !== undefined ? { comment: args.comment } : {}),
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(appointments.id, existing.id),
					eq(appointments.organizationId, orgId),
				),
			)
			.returning();

		if (!updated) {
			throw new Error("Не удалось обновить запись в расписании.");
		}

		const effectiveDoctorId = context.doctorId || context.userId;
		if (context.undoBatchId && effectiveDoctorId && !context.db) {
			await recordAiActionUndoEntry(tx, {
				organizationId: orgId,
				undoBatchId: context.undoBatchId,
				copilotSessionId: context.copilotSessionId ?? null,
				visitId: context.activeVisitId ?? null,
				patientId: updated.patientId ?? context.patientId ?? null,
				doctorId: effectiveDoctorId,
				toolName: "update_appointment_status_or_reschedule",
				actionSummaryRu: `Изменение записи (${STATUS_LABELS_RU[updated.status as AppointmentStatusValue] ?? updated.status})`,
				entityType: "appointments",
				entityId: updated.id,
				operationKind: "update",
				beforeSnapshot: projectAppointmentSnapshot(existing),
				afterSnapshot: projectAppointmentSnapshot(updated),
			});
		}

		return {
			success: true,
			appointmentId: updated.id,
			previousStatus: existing.status,
			status: updated.status,
			startsAt: updated.startsAt.toISOString(),
			endsAt: updated.endsAt.toISOString(),
			message: `Запись обновлена: статус «${STATUS_LABELS_RU[updated.status as AppointmentStatusValue] ?? updated.status}», время ${formatInClinicTz(updated.startsAt, tz, "DD.MM.YYYY HH:mm")} (${tz}).`,
		};
	});
}

export const updateAppointmentTool: DentalToolEntry<typeof updateAppointmentSchema> = {
	name: "update_appointment_status_or_reschedule",
	description:
		"Перенос времени, изменение статуса (подтверждён, в кресле, завершён, отменён, неявка) или комментария записи в расписании.",
	schema: updateAppointmentSchema,
	destructive: true,
	isHardLockedForArgs: (raw) => {
		if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
		const status = Reflect.get(raw, "status");
		return typeof status === "string" && status.trim().toLowerCase() === "cancelled";
	},
	titleRu: "Изменение или перенос записи в расписании",
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	definition: createOpenAIToolDefinition(
		"update_appointment_status_or_reschedule",
		"Обновление статуса, перенос времени или изменение комментария записи пациента в расписании.",
		updateAppointmentSchema,
	),
	handler: handleUpdateAppointment,
};

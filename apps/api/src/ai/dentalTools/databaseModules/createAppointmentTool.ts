/**
 * createAppointmentTool.ts — Создание записи пациента в расписании клиники.
 * Мандаты: 8b (<= 120 строк), 8e (2-фазный Guard), 8n (соло-врач: нет обязательных ассистентов).
 */

import { resolveValidIanaTimeZone } from "@dental/shared";
import { formatInClinicTz } from "@dental/shared/time/clinicTime";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { createAppointmentInDb } from "../../../db/appointmentsQuery.js";
import { appointments } from "../../../db/schema.js";
import { clinicTimeZone } from "../../../services/reports/managerReports/timezone.js";
import {
	projectAppointmentSnapshot,
	recordAiActionUndoEntry,
} from "../../harness/aiUndoLedgerService.js";
import { type DentalToolContext, type DentalToolEntry, createOpenAIToolDefinition } from "../types.js";
import { withToolTenantDb } from "./dbTypes.js";
import { checkToolPermissionWithOverrides, type ToolErrorOutcome } from "./domainToolGuards.js";

export const createAppointmentSchema = z.object({
	patientId: z.string().optional().describe("ID пациента (если опущен, берется из контекста открытой карты)"),
	doctorId: z.string().optional().describe("ID лечащего врача (если опущен, берется из контекста врача)"),
	startTime: z.string().describe("Время начала приёма (ISO 8601 строка, например 2026-10-15T10:00:00Z)"),
	durationMinutes: z.number().min(15, "Минимум 15 минут").max(240, "Максимум 4 часа").default(30).describe("Длительность приёма в минутах"),
	chairId: z.string().uuid("Некорректный UUID кресла").optional().describe("ID стоматологической установки"),
	serviceTitle: z.string().optional().describe("Планируемая услуга или повод обращения"),
	notes: z.string().optional().describe("Примечания к визиту"),
	confirmed: z.boolean().optional().default(true).describe("Флаг подтверждения бронирования (2-фазный Guard)"),
});

export type CreateAppointmentInput = z.infer<typeof createAppointmentSchema>;

export interface CreateAppointmentResult {
	readonly success: boolean;
	readonly appointmentId: string;
	readonly patientId: string;
	readonly doctorId: string;
	readonly startTime: string;
	readonly endTime: string;
	readonly durationMinutes: number;
	readonly status: string;
	readonly undoRecorded?: boolean | undefined;
	readonly message: string;
}

export async function handleCreateAppointment(
	args: CreateAppointmentInput,
	context: DentalToolContext,
): Promise<CreateAppointmentResult | ToolErrorOutcome> {
	const permDenied = await checkToolPermissionWithOverrides(context, "schedule.write", {
		allowSoloDoctorOverride: true,
	});
	if (permDenied) return permDenied;
	const patientId = args.patientId || context.patientId;
	if (!patientId) {
		throw new Error("MISSING_PATIENT_CONTEXT: Не указан пациент (patientId отсутствует в аргументах и контексте)");
	}
	const doctorId = args.doctorId || context.doctorId || context.userId;
	if (!doctorId) {
		throw new Error("MISSING_DOCTOR_CONTEXT: Не указан врач (doctorId отсутствует в аргументах и контексте)");
	}

	const orgId = context.organizationId;
	const start = new Date(args.startTime);
	if (Number.isNaN(start.getTime())) {
		throw new Error(`Некорректный формат времени startTime: '${args.startTime}'`);
	}

	const duration = args.durationMinutes ?? 30;
	const end = new Date(start.getTime() + duration * 60 * 1000);

	// 2-Phase Confirmation Guard (Мандат 8e)
	if (args.confirmed === false || (context.requireConfirmation && args.confirmed !== true)) {
		const fallbackTz = resolveValidIanaTimeZone(
			context.clinicTimezone ?? context.uiContext?.clinicTimezone,
		);
		return {
			success: false,
			appointmentId: "",
			patientId,
			doctorId,
			startTime: start.toISOString(),
			endTime: end.toISOString(),
			durationMinutes: duration,
			status: "confirmation_required",
			message: `Требуется подтверждение записи пациента на ${formatInClinicTz(start, fallbackTz, "DD.MM.YYYY HH:mm")} (${fallbackTz}).`,
		};
	}

	const { created, tz, undoRecorded } = await withToolTenantDb(context, async (tx) => {
		const resolvedTz = resolveValidIanaTimeZone(
			context.clinicTimezone ?? (await clinicTimeZone(orgId, tx)),
		);
		const row = await createAppointmentInDb(
			orgId,
			{
				patientId,
				doctorUserId: doctorId,
				chairId: args.chairId ?? null,
				startsAt: start.toISOString(),
				endsAt: end.toISOString(),
				status: "planned",
				reason: args.serviceTitle ?? "Стоматологический приём",
				comment: args.notes ?? null,
			},
			tx,
		);
		let recordedUndo = false;
		const effectiveDoctorId = context.doctorId || context.userId || doctorId;
		if (context.undoBatchId && effectiveDoctorId && !context.db) {
			const [fullAppt] = await tx
				.select()
				.from(appointments)
				.where(and(eq(appointments.id, row.id), eq(appointments.organizationId, orgId)))
				.limit(1);
			if (fullAppt) {
				await recordAiActionUndoEntry(tx, {
					organizationId: orgId,
					undoBatchId: context.undoBatchId,
					copilotSessionId: context.copilotSessionId ?? null,
					visitId: context.activeVisitId ?? null,
					patientId,
					doctorId: effectiveDoctorId,
					toolName: "create_appointment",
					actionSummaryRu: `Запись на ${formatInClinicTz(start, resolvedTz, "DD.MM.YYYY HH:mm")}`,
					entityType: "appointments",
					entityId: fullAppt.id,
					operationKind: "insert",
					beforeSnapshot: null,
					afterSnapshot: projectAppointmentSnapshot(fullAppt),
				});
				recordedUndo = true;
			}
		}
		return { created: row, tz: resolvedTz, undoRecorded: recordedUndo };
	});

	return {
		success: true,
		appointmentId: created.id,
		patientId,
		doctorId,
		startTime: start.toISOString(),
		endTime: end.toISOString(),
		durationMinutes: duration,
		status: "planned",
		...(undoRecorded ? { undoRecorded: true } : {}),
		message: `Запись добавлена в расписание клиники на ${formatInClinicTz(start, tz, "DD.MM.YYYY HH:mm")} (${tz}).`,
	};
}

export const createAppointmentTool: DentalToolEntry<typeof createAppointmentSchema> = {
	name: "create_appointment",
	description: "Создание записи пациента в расписании клиники на свободное время с привязкой к врачу и креслу.",
	schema: createAppointmentSchema,
	destructive: true,
	titleRu: "Создание записи на приём в расписании",
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	definition: createOpenAIToolDefinition("create_appointment", "Создание записи пациента в расписании клиники.", createAppointmentSchema),
	handler: handleCreateAppointment,
};

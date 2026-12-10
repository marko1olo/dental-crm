/**
 * noShowCascadeService.ts — Адаптивный каскад подтверждений визита (`T-48h / T-24h / T-3h`)
 * и безопасный контроль неподтверждённых записей высокого риска (`R3`).
 */

import { and, eq } from "drizzle-orm";
import { withTenantReadCtx, withTenantWriteCtx } from "../../../db/rls.js";
import {
	appointments,
	clinics,
	communicationTasks,
	organizations,
	patients,
} from "../../../db/schema.js";
import { issueAppointmentActionLinks } from "../../communications/appointmentActionLinks.js";
import {
	clinicTimeZone,
	DEFAULT_CLINIC_TIME_ZONE,
} from "../../reports/managerReports/timezone.js";
import { resolveEffectiveSettings } from "../../settings/clinicSettingsEngine.js";
import { enqueueViaRevenueDispatchGate } from "../dispatch/revenueDispatchGate.js";
import { runAppointmentSlotFreed } from "../gapFiller/onAppointmentSlotFreed.js";
import { scoreAppointmentNoShowRisk } from "./appointmentNoShowRiskScorer.js";

export type NoShowCheckpoint = "T-48h" | "T-24h" | "T-3h";

export async function runNoShowCascadeCheckpoint(params: {
	readonly organizationId: string;
	readonly appointmentId: string;
	readonly checkpoint: NoShowCheckpoint;
	readonly now?: Date | undefined;
}): Promise<{
	readonly action: "sent" | "escalated_call" | "auto_cancelled" | "skipped";
	readonly reason?: string | undefined;
}> {
	const now = params.now ?? new Date();
	const settings = await resolveEffectiveSettings(params.organizationId, {
		keys: [
			"autopilot.noshow.cascade_enabled",
			"autopilot.noshow.auto_cancel_unconfirmed_high_risk",
		],
	});
	if (settings["autopilot.noshow.cascade_enabled"]?.value === false) {
		return { action: "skipped", reason: "noshow_cascade_disabled" };
	}

	const ctx = await withTenantReadCtx(params.organizationId, async (tx) => {
		const [[appt], [clinic], [org]] = await Promise.all([
			tx
				.select()
				.from(appointments)
				.where(
					and(
						eq(appointments.organizationId, params.organizationId),
						eq(appointments.id, params.appointmentId),
					),
				)
				.limit(1),
			tx
				.select({ id: clinics.id, name: clinics.name })
				.from(clinics)
				.where(eq(clinics.organizationId, params.organizationId))
				.limit(1),
			tx
				.select({ name: organizations.name })
				.from(organizations)
				.where(eq(organizations.id, params.organizationId))
				.limit(1),
		]);
		if (!appt || !appt.patientId || appt.startsAt <= now) {
			return null;
		}
		if (appt.status !== "planned" && appt.status !== "confirmed") {
			return null;
		}

		const [pat] = await tx
			.select({ fullName: patients.fullName })
			.from(patients)
			.where(
				and(
					eq(patients.organizationId, params.organizationId),
					eq(patients.id, appt.patientId),
				),
			)
			.limit(1);

		const tz = (await clinicTimeZone(params.organizationId, tx)) || DEFAULT_CLINIC_TIME_ZONE;
		const risk = await scoreAppointmentNoShowRisk(
			params.organizationId,
			appt.id,
			tx,
			now,
		);
		return {
			appt,
			patientId: appt.patientId,
			clinicId: clinic?.id ?? null,
			clinicName: clinic?.name || org?.name || "Клиника",
			patientFullName: pat?.fullName ?? "",
			timeZone: tz,
			risk,
		};
	});

	if (!ctx) {
		return { action: "skipped", reason: "appointment_not_eligible" };
	}

	// Проверяем, подходит ли чекпоинт под профиль риска пациента
	if (
		params.checkpoint === "T-48h" &&
		ctx.risk.cascadeProfile === "T-24h"
	) {
		return { action: "skipped", reason: "low_risk_skips_48h" };
	}
	if (params.checkpoint === "T-3h" && ctx.appt.status === "confirmed") {
		return { action: "skipped", reason: "already_confirmed" };
	}

	// На T-3h неподтверждённой записи: автоотмена (если включено) или задача администратору
	if (params.checkpoint === "T-3h" && ctx.appt.status === "planned") {
		const autoCancel =
			settings["autopilot.noshow.auto_cancel_unconfirmed_high_risk"]?.value ===
				true && ctx.risk.tier === "high";

		if (autoCancel) {
			await withTenantWriteCtx(params.organizationId, (tx) =>
				tx
					.update(appointments)
					.set({
						status: "cancelled",
						comment: "Автоотмена за 3 часа: пациент не подтвердил визит (высокий риск неявки)",
						updatedAt: now,
					})
					.where(
						and(
							eq(appointments.organizationId, params.organizationId),
							eq(appointments.id, ctx.appt.id),
							eq(appointments.status, "planned"),
						),
					),
			);
			await runAppointmentSlotFreed({
				organizationId: params.organizationId,
				appointmentId: ctx.appt.id,
				previousStatus: "planned",
				nextStatus: "cancelled",
				source: "crm_mutation",
				now,
			});
			return { action: "auto_cancelled" };
		}

		await withTenantWriteCtx(params.organizationId, (tx) =>
			tx.insert(communicationTasks).values({
				organizationId: params.organizationId,
				clinicId: ctx.clinicId,
				patientId: ctx.patientId,
				appointmentId: ctx.appt.id,
				assignedRole: "admin",
				channel: "phone",
				intent: "appointment_confirmation",
				status: "needs_call",
				priority: ctx.risk.tier === "high" ? "urgent" : "high",
				dueAt: new Date(now.getTime() + 20 * 60_000),
				title: "Контрольный звонок за 3 часа до визита",
				body: `Запись не подтверждена (риск неявки ${ctx.risk.score}/100). Позвоните пациенту до начала приёма.`,
				workflowCode: "noshow_t3h_call",
			}),
		);
		return { action: "escalated_call" };
	}

	const links = await issueAppointmentActionLinks(
		{
			organizationId: params.organizationId,
			appointmentId: ctx.appt.id,
			startsAt: ctx.appt.startsAt,
		},
		now,
	);
	const slotLabel = new Intl.DateTimeFormat("ru-RU", {
		timeZone: ctx.timeZone,
		day: "numeric",
		month: "long",
		hour: "2-digit",
		minute: "2-digit",
	}).format(ctx.appt.startsAt);

	const confirmSuffix = links
		? `\nПодтвердить: ${links.confirmLink}\nОтменить: ${links.cancelLink}`
		: " Ответьте «Да», чтобы подтвердить визит.";

	const firstName =
		ctx.patientFullName.trim().split(/\s+/)[1] ||
		ctx.patientFullName.trim().split(/\s+/)[0] ||
		"";
	const greeting = firstName ? `${firstName}, здравствуйте!` : "Здравствуйте!";
	const body = `${greeting} Напоминаем о Вашем визите в ${ctx.clinicName} ${slotLabel}.${confirmSuffix}`;
	const fallbackSms = links
		? `Визит в ${ctx.clinicName} ${slotLabel}. Да: ${links.confirmLink}`
		: `Визит в ${ctx.clinicName} ${slotLabel}. Подтвердите ответным сообщением.`;

	const res = await enqueueViaRevenueDispatchGate({
		organizationId: params.organizationId,
		clinicId: ctx.clinicId,
		patientId: ctx.appt.patientId,
		requestedChannel: "auto",
		intent: "appointment_confirmation",
		scope: "service",
		priorityTier: "P1",
		body,
		fallbackSmsBody: fallbackSms,
		dedupeKey: `noshow_${params.checkpoint}:${ctx.appt.id}`,
		...(links
			? {
					replyMarkup: {
						inline_keyboard: [
							[
								{ text: "Подтвердить визит", url: links.confirmLink },
								{ text: "Перенести", url: links.rescheduleLink ?? links.cancelLink },
							],
						],
					},
				}
			: {}),
		attributionKind: `noshow_${params.checkpoint}`,
		attributionEntityId: ctx.appt.id,
		allowUnconfiguredChannelFallback: true,
		now,
	});

	return res.ok
		? { action: "sent" }
		: { action: "skipped", reason: res.blockedReason };
}

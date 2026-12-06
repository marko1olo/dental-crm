/**
 * postOpCareLoopService.ts — Деликатный цикл заботы после приёма и хирургии (`R3`).
 *
 * Правила:
 * - Бережный клинический режим без калькуляторов токсичности анестетика и 50-польных анкет.
 * - Спокойные чекапы `D+1` и `D+7` (снятие швов/контроль) через `RevenueDispatchGate`.
 * - При нажатии «Сильная боль/отёк» (или тревожном сигнале пациента):
 *   1. Создаётся P0-задача лечащему врачу + `proactive_clinical_alerts`;
 *   2. Мгновенно подавляются/отменяются отложенные запросы `revenue.nps_prompt_dispatch`
 *      для этого визита и пациента (человека с болью нельзя просить о 5★).
 */

import { and, eq, inArray, sql } from "drizzle-orm";
import { type TenantDb, withTenantReadCtx, withTenantWriteCtx } from "../../../db/rls.js";
import {
	appointments,
	clinics,
	communicationTasks,
	organizations,
	patients,
	proactiveClinicalAlerts,
	systemBackgroundJobs,
} from "../../../db/schema.js";
import { TaskQueueService } from "../../tasks/TaskQueueService.js";
import { enqueueViaRevenueDispatchGate } from "../dispatch/revenueDispatchGate.js";
import { enrollAutopilotSequenceInTx } from "../planHunter/planHunterEngine.js";

const SURGERY_KEYWORDS = [
	"удален",
	"имплант",
	"синус",
	"костн",
	"хирург",
	"резекц",
	"шв",
	"лоскут",
	"кист",
	"перикорон",
];

const SUTURE_KEYWORDS = ["шв", "имплант", "синус", "костн", "лоскут"];

export function isSurgeryOrImplantAppointment(
	reason: string | null | undefined,
	clinicalStage: string | null | undefined,
): { readonly isSurgery: boolean; readonly hasSutures: boolean } {
	const corpus = `${reason ?? ""} ${clinicalStage ?? ""}`.toLowerCase();
	const isSurgery = SURGERY_KEYWORDS.some((kw) => corpus.includes(kw));
	const hasSutures = SUTURE_KEYWORDS.some((kw) => corpus.includes(kw));
	return { isSurgery, hasSutures };
}

export async function suppressNpsPromptForAppointmentOrPatientInTx(
	tx: TenantDb,
	params: {
		readonly organizationId: string;
		readonly appointmentId?: string | null | undefined;
		readonly patientId?: string | null | undefined;
		readonly reason: string;
		readonly now?: Date | undefined;
	},
): Promise<number> {
	const now = params.now ?? new Date();
	const cancelled = await tx
		.update(systemBackgroundJobs)
		.set({
			status: "cancelled",
			lastError: params.reason,
			finishedAt: now,
		})
		.where(
			and(
				eq(systemBackgroundJobs.organizationId, params.organizationId),
				eq(systemBackgroundJobs.taskName, "revenue.nps_prompt_dispatch"),
				inArray(systemBackgroundJobs.status, ["pending", "failed"]),
				params.appointmentId
					? sql`${systemBackgroundJobs.payload}->>'appointmentId' = ${params.appointmentId}`
					: params.patientId
						? sql`${systemBackgroundJobs.payload}->>'patientId' = ${params.patientId}`
						: sql`true`,
			),
		)
		.returning({ id: systemBackgroundJobs.id });

	return cancelled.length;
}

export async function schedulePostOpCareForCompletedAppointment(params: {
	readonly organizationId: string;
	readonly clinicId?: string | null | undefined;
	readonly appointmentId: string;
	readonly patientId: string;
	readonly isSurgery: boolean;
	readonly hasSutures: boolean;
	readonly now?: Date | undefined;
}): Promise<void> {
	if (!params.isSurgery) return;
	const now = params.now ?? new Date();
	const day1At = new Date(now.getTime() + 24 * 3_600_000);
	const day7At = new Date(now.getTime() + 7 * 24 * 3_600_000);

	await withTenantWriteCtx(params.organizationId, async (tx) => {
		await enrollAutopilotSequenceInTx(tx, {
			organizationId: params.organizationId,
			clinicId: params.clinicId,
			patientId: params.patientId,
			sequenceKind: "post_op_care_d1",
			entityType: "appointment",
			entityId: params.appointmentId,
			nextStepAt: day1At,
		});
		if (params.hasSutures) {
			await enrollAutopilotSequenceInTx(tx, {
				organizationId: params.organizationId,
				clinicId: params.clinicId,
				patientId: params.patientId,
				sequenceKind: "post_op_suture_d7",
				entityType: "appointment",
				entityId: params.appointmentId,
				nextStepAt: day7At,
			});
		}
	});

	await TaskQueueService.enqueue({
		organizationId: params.organizationId,
		queueName: "revenue_autopilot",
		taskName: "post_op.care_d1",
		payload: {
			appointmentId: params.appointmentId,
			patientId: params.patientId,
		},
		scheduledFor: day1At,
		idempotencyKey: `post_op_d1:${params.organizationId}:${params.appointmentId}`,
	});

	if (params.hasSutures) {
		await TaskQueueService.enqueue({
			organizationId: params.organizationId,
			queueName: "revenue_autopilot",
			taskName: "post_op.suture_d7",
			payload: {
				appointmentId: params.appointmentId,
				patientId: params.patientId,
			},
			scheduledFor: day7At,
			idempotencyKey: `post_op_d7:${params.organizationId}:${params.appointmentId}`,
		});
	}
}

export async function dispatchPostOpCareCheckIn(params: {
	readonly organizationId: string;
	readonly appointmentId: string;
	readonly patientId: string;
	readonly stage: "d1" | "d7";
	readonly now?: Date | undefined;
}): Promise<{ readonly sent: boolean; readonly reason?: string | undefined }> {
	const now = params.now ?? new Date();
	const info = await withTenantReadCtx(params.organizationId, async (tx) => {
		const [[pat], [clinic], [org]] = await Promise.all([
			tx
				.select({ fullName: patients.fullName, status: patients.status })
				.from(patients)
				.where(
					and(
						eq(patients.organizationId, params.organizationId),
						eq(patients.id, params.patientId),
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
		if (!pat || pat.status !== "active") return null;
		return {
			clinicId: clinic?.id ?? null,
			clinicName: clinic?.name || org?.name || "Клиника",
			patientFullName: pat.fullName,
		};
	});

	if (!info) return { sent: false, reason: "patient_not_active" };

	const firstName =
		info.patientFullName.trim().split(/\s+/)[1] ||
		info.patientFullName.trim().split(/\s+/)[0] ||
		"";
	const greeting = firstName ? `${firstName}, здравствуйте!` : "Здравствуйте!";

	const body =
		params.stage === "d1"
			? `${greeting} Это заботливая служба ${info.clinicName}. Как Вы себя чувствуете сегодня после вчерашнего визита? Если беспокоит сильная боль или выраженный отёк — обязательно сообщите нам.`
			: `${greeting} Прошла неделя после приёма в ${info.clinicName}. Напоминаем про плановый контрольный осмотр и снятие швов — подсказать удобное время?`;

	const fallbackSms =
		params.stage === "d1"
			? `${greeting} Как самочувствие после визита в ${info.clinicName}? При сильной боли напишите или позвоните нам.`
			: `${greeting} Напоминаем про контрольный осмотр в ${info.clinicName}. Напишите для записи.`;

	const res = await enqueueViaRevenueDispatchGate({
		organizationId: params.organizationId,
		clinicId: info.clinicId,
		patientId: params.patientId,
		requestedChannel: "auto",
		intent: "post_visit_instruction",
		scope: "service",
		priorityTier: "P1",
		body,
		fallbackSmsBody: fallbackSms,
		dedupeKey: `post_op_${params.stage}:${params.organizationId}:${params.appointmentId}`,
		...(params.stage === "d1"
			? {
					replyMarkup: {
						inline_keyboard: [
							[
								{ text: "Всё хорошо", callback_data: "postop:day1:score:1" },
								{
									text: "Сильная боль / отёк",
									callback_data: "postop:day1:score:5",
								},
							],
						],
					},
				}
			: {}),
		attributionKind: `post_op_${params.stage}`,
		attributionEntityId: params.appointmentId,
		allowUnconfiguredChannelFallback: true,
		now,
	});

	return res.ok
		? { sent: true }
		: { sent: false, reason: res.blockedReason };
}

export async function handlePostOpPatientSymptomReport(params: {
	readonly organizationId: string;
	readonly patientId: string;
	readonly appointmentId?: string | null | undefined;
	readonly channel?: "telegram" | "whatsapp" | "max" | "vk" | "sms" | "phone" | undefined;
	readonly severity: "ok" | "mild" | "severe_pain_or_swelling";
	readonly symptomText: string;
	readonly now?: Date | undefined;
}): Promise<{
	readonly taskCreated: boolean;
	readonly taskId: string | null;
	readonly npsSuppressedCount: number;
	readonly replyText: string;
}> {
	const now = params.now ?? new Date();
	if (params.severity !== "severe_pain_or_swelling") {
		return {
			taskCreated: false,
			taskId: null,
			npsSuppressedCount: 0,
			replyText:
				"Рады слышать, что восстановление идёт спокойно! Если появятся вопросы, мы всегда на связи.",
		};
	}

	const outcome = await withTenantWriteCtx(params.organizationId, async (tx) => {
		const [clinic] = await tx
			.select({ id: clinics.id, phone: clinics.phone })
			.from(clinics)
			.where(eq(clinics.organizationId, params.organizationId))
			.limit(1);

		const [task] = await tx
			.insert(communicationTasks)
			.values({
				organizationId: params.organizationId,
				clinicId: clinic?.id ?? null,
				patientId: params.patientId,
				appointmentId: params.appointmentId ?? null,
				assignedRole: "doctor",
				channel: params.channel ?? "phone",
				intent: "post_visit_instruction",
				status: "needs_call",
				priority: "urgent",
				dueAt: new Date(now.getTime() + 10 * 60_000),
				title: "Срочный контакт с пациентом после приёма: боль / отёк",
				body: `Пациент сообщил о выраженном дискомфорте: ${params.symptomText.slice(0, 400)}`,
				workflowCode: "post_op_red_flag",
			})
			.returning({ id: communicationTasks.id });

		const dedupeKey = `post_op_pain:${params.organizationId}:${params.appointmentId ?? params.patientId}:${Math.floor(now.getTime() / 3_600_000)}`;
		await tx
			.insert(proactiveClinicalAlerts)
			.values({
				organizationId: params.organizationId,
				alertDomain: "post_op_care",
				dedupeKey,
				patientId: params.patientId,
				severity: "critical",
				title: "Жалоба пациента после вмешательства (сильная боль / отёк)",
				message: params.symptomText.slice(0, 500),
				payloadJson: {
					appointmentId: params.appointmentId ?? null,
					taskId: task?.id ?? null,
				},
				status: "active",
			})
			.onConflictDoNothing();

		// Подавляем NPS-запрос для пациента в боли (и конкретной записи, и открытых ожидающих задач пациента)
		let suppressed = await suppressNpsPromptForAppointmentOrPatientInTx(tx, {
			organizationId: params.organizationId,
			appointmentId: params.appointmentId,
			patientId: params.patientId,
			reason: "suppressed_due_to_post_op_pain",
			now,
		});
		if (params.appointmentId && suppressed === 0) {
			suppressed += await suppressNpsPromptForAppointmentOrPatientInTx(tx, {
				organizationId: params.organizationId,
				patientId: params.patientId,
				reason: "suppressed_due_to_post_op_pain",
				now,
			});
		}

		// Также если appointmentId не передан, ищем последний завершённый визит пациента
		if (!params.appointmentId) {
			const [lastAppt] = await tx
				.select({ id: appointments.id })
				.from(appointments)
				.where(
					and(
						eq(appointments.organizationId, params.organizationId),
						eq(appointments.patientId, params.patientId),
						eq(appointments.status, "completed"),
					),
				)
				.limit(1);
			if (lastAppt) {
				suppressed += await suppressNpsPromptForAppointmentOrPatientInTx(tx, {
					organizationId: params.organizationId,
					appointmentId: lastAppt.id,
					reason: "suppressed_due_to_post_op_pain",
					now,
				});
			}
		}

		return {
			taskId: task?.id ?? null,
			suppressed,
			clinicPhone: clinic?.phone ?? null,
		};
	});

	const phoneHint = outcome.clinicPhone
		? ` Если потребуется срочная помощь прямо сейчас, звоните: ${outcome.clinicPhone}.`
		: "";

	return {
		taskCreated: Boolean(outcome.taskId),
		taskId: outcome.taskId,
		npsSuppressedCount: outcome.suppressed,
		replyText: `Мы уже передали информацию Вашему лечащему врачу — доктор свяжется с Вами в течение 10–15 минут и подскажет, как облегчить состояние.${phoneHint}`,
	};
}

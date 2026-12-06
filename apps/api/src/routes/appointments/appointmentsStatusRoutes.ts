import { and, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { defineTenantMutation } from "../../core/routeFactories.js";
import { db, type TenantDb } from "../../db/client.js";
import { onTenantTxCommit, runDetachedInTenantCtx, withSavepoint } from "../../db/rls.js";
import { appointments, denteTelegramBotConfigs, visits } from "../../db/schema.js";
import { resolveEffectiveSettings } from "../../services/settings/clinicSettingsEngine.js";
import {
	isSurgeryOrImplantAppointment,
	schedulePostOpCareForCompletedAppointment,
} from "../../services/revenue/reputation/postOpCareLoopService.js";
import {
	ensureDefaultStaffChannels,
	insertStaffMessage,
} from "../../db/staffChatQuery.js";
import { openVisitForAppointmentInDb } from "../../db/visitsQuery.js";
import { getRequestIdentity } from "../../security/identity.js";
import { syncRecallOnAppointmentCompleted } from "../../services/patients/recallSyncService.js";
import { TaskQueueService } from "../../services/tasks/TaskQueueService.js";
import { executeAutoBomWriteoff } from "../../services/treatmentConsumables/autoBomWriteoffService.js";
import { wsBroker } from "../../services/websocketBroker.js";
import {
	fetchArrivalAppointmentMeta,
	fetchTargetIntercomChannels,
} from "./appointmentsQueryRoutes.js";
import { ARRIVAL_INTERCOM_CHANNEL_SLUGS } from "./appointmentsSchemas.js";
import type { AppointmentIdParams, DbClientOrTransaction } from "./types.js";

export async function dispatchPatientArrivedIntercom(
	tx: DbClientOrTransaction = db,
	request: FastifyRequest,
	orgId: string,
	appointmentId: string,
	updatedAppt: { patientId: string | null; chairId: string | null },
	identity: {
		userId: string | null;
		fullName?: string | null;
		role?: string | null;
	},
): Promise<void> {
	try {
		const apptMeta = await fetchArrivalAppointmentMeta(
			tx,
			orgId,
			appointmentId,
		);

		const patientName = apptMeta?.patientName || "Пациент";
		const doctorName = apptMeta?.doctorName || "Врач";
		const chairName = apptMeta?.chairName || "Кабинет";

		await ensureDefaultStaffChannels(orgId, tx);

		const senderName = identity.fullName || "Ресепшен (Регистратура)";
		const senderRole = identity.role || "admin";

		const targetChannels = await fetchTargetIntercomChannels(
			tx,
			orgId,
			ARRIVAL_INTERCOM_CHANNEL_SLUGS,
		);

		for (const targetChannel of targetChannels) {
			const slug = targetChannel.slug;
			const createdMessage = await insertStaffMessage({
				organizationId: orgId,
				channelId: targetChannel.id,
				senderUserId: identity.userId,
				senderName,
				senderRole,
				messageType: "intercom_ping",
				content: `🛎️ Пациент ${patientName} прибыл в холл клиники и ожидает приёма. Назначен к: ${doctorName} (${chairName}).`,
				tx,
				urgency: "urgent",
				intercomPreset: "patient_arrived",
				targetAudience: slug === "reception" ? "reception" : "all_assistants",
				patientAttachment: updatedAppt.patientId
					? {
							patientId: updatedAppt.patientId,
							fullName: patientName,
							cabinetNumber: chairName,
							doctorName,
						}
					: null,
				metadata: {
					appointmentId,
					cabinetNumber: chairName,
					chairId: updatedAppt.chairId,
				},
			});

			onTenantTxCommit(() => {
				wsBroker.broadcastToOrganization(orgId, {
					type: "STAFF_CHAT_MESSAGE",
					payload: createdMessage,
				});
			});
		}

		onTenantTxCommit(() => {
			wsBroker.broadcastToOrganization(orgId, {
				type: "INTERCOM_PING",
				payload: {
					ping: {
						content: `🛎️ Пациент ${patientName} прибыл в холл клиники (${doctorName})`,
						urgency: "urgent",
						intercomPreset: "patient_arrived",
						patientAttachment: {
							patientId: updatedAppt.patientId,
							fullName: patientName,
							cabinetNumber: chairName,
							doctorName,
						},
						createdAt: new Date().toISOString(),
					},
					preset: {
						key: "patient_arrived",
						label: "Пациент в холле",
						badge: "🛎️ В холле",
						urgency: "urgent",
					},
					appointmentId,
				},
			});
		});
	} catch (intercomErr) {
		request.log.warn(
			{ err: intercomErr, appointmentId, orgId },
			"[appointments] Не удалось разослать интерком-сигнал о прибытии пациента",
		);
	}
}

export async function applyAppointmentStatusTransitions(
	tx: DbClientOrTransaction = db,
	request: FastifyRequest,
	orgId: string,
	appointmentId: string,
	status: string | undefined,
	previousStatus?: string,
): Promise<void> {
	if (status === "in_treatment") {
		try {
			await openVisitForAppointmentInDb(orgId, appointmentId, tx);
		} catch (err) {
			request.log.error(
				{ err, appointmentId, orgId },
				"[scheduleRoutes] Не удалось открыть визит при переходе в in_treatment (откат транзакции)",
			);
			throw err;
		}
	} else if (status === "completed") {
		try {
			const updatedVisits = await tx
				.update(visits)
				.set({ status: "signed", updatedAt: new Date() })
				.where(
					and(
						eq(visits.appointmentId, appointmentId),
						eq(visits.organizationId, orgId),
						eq(visits.status, "draft"),
					),
				)
				.returning({
					id: visits.id,
					patientId: visits.patientId,
				});

			const isTransitionToCompleted = previousStatus !== "completed";
			if (isTransitionToCompleted || updatedVisits.length > 0) {
				let reviewDelayHours = 2;
				const [botCfg] = await tx
					.select({ reviewRequestDelayHours: denteTelegramBotConfigs.reviewRequestDelayHours })
					.from(denteTelegramBotConfigs)
					.where(eq(denteTelegramBotConfigs.organizationId, orgId))
					.limit(1);
				if (botCfg && Number.isFinite(botCfg.reviewRequestDelayHours) && botCfg.reviewRequestDelayHours >= 0) {
					reviewDelayHours = botCfg.reviewRequestDelayHours;
				}
				const [apptRow] = await tx
					.select({
						patientId: appointments.patientId,
						reason: appointments.reason,
						clinicalStage: appointments.clinicalStage,
					})
					.from(appointments)
					.where(
						and(
							eq(appointments.organizationId, orgId),
							eq(appointments.id, appointmentId),
						),
					)
					.limit(1);
				const surgeryInfo = isSurgeryOrImplantAppointment(
					apptRow?.reason,
					apptRow?.clinicalStage,
				);
				if (surgeryInfo.isSurgery) {
					const npsEff = await resolveEffectiveSettings(orgId, {
						tx,
						keys: ["autopilot.nps.surgery_delay_hours"],
					});
					const surgeryDelayRaw = npsEff["autopilot.nps.surgery_delay_hours"]?.value;
					const surgeryDelay =
						typeof surgeryDelayRaw === "number" && Number.isFinite(surgeryDelayRaw)
							? surgeryDelayRaw
							: 24;
					reviewDelayHours = Math.max(reviewDelayHours, surgeryDelay);
				}
				const npsScheduledFor = new Date(Date.now() + reviewDelayHours * 3600_000);
				const patientIdForPostOp = apptRow?.patientId ?? null;

				onTenantTxCommit(() => {
					void runDetachedInTenantCtx(orgId, async () => {
						await syncRecallOnAppointmentCompleted(orgId, appointmentId);
						await TaskQueueService.enqueue({
							organizationId: orgId,
							queueName: "revenue_autopilot",
							taskName: "revenue.nps_prompt_dispatch",
							payload: {
								organizationId: orgId,
								appointmentId,
								...(patientIdForPostOp ? { patientId: patientIdForPostOp } : {}),
							},
							scheduledFor: npsScheduledFor,
							idempotencyKey: `nps_prompt:${orgId}:${appointmentId}`,
						});
						if (patientIdForPostOp && surgeryInfo.isSurgery) {
							await schedulePostOpCareForCompletedAppointment({
								organizationId: orgId,
								appointmentId,
								patientId: patientIdForPostOp,
								isSurgery: surgeryInfo.isSurgery,
								hasSutures: surgeryInfo.hasSutures,
							});
						}
					}).catch((err) => {
						request.log.warn(
							{ err, appointmentId, orgId },
							"[scheduleRoutes] Фоновая синхронизация recall/NPS завершилась с ошибкой",
						);
					});
				});
			}

			const targetVisits =
				updatedVisits.length > 0
					? updatedVisits
					: isTransitionToCompleted
						? await tx
								.select({
									id: visits.id,
									patientId: visits.patientId,
								})
								.from(visits)
								.where(
									and(
										eq(visits.appointmentId, appointmentId),
										eq(visits.organizationId, orgId),
									),
								)
								.limit(1)
						: [];

			const identity = getRequestIdentity(request);
			for (const visit of targetVisits) {
				try {
					await withSavepoint(tx, async (spTx) =>
						executeAutoBomWriteoff(spTx, {
							organizationId: orgId,
							visitId: visit.id,
							patientId: visit.patientId,
							userId: identity.userId,
							allowOverdraft: true,
						}),
					);
					onTenantTxCommit(() => {
						wsBroker.broadcastToOrganization(orgId, {
							type: "INVENTORY_STOCK_CHANGED",
							payload: {
								visitId: visit.id,
								action: "auto_deduct",
							},
						});
					});
				} catch (bomErr) {
					request.log.warn(
						{ bomErr, visitId: visit.id, appointmentId, orgId },
						"[scheduleRoutes] Предупреждение автоматического списания по техкартам (BOM) при завершении приёма (мягкий овердрафт)",
					);
				}
			}
		} catch (err) {
			request.log.error(
				{ err, appointmentId, orgId },
				"[scheduleRoutes] Не удалось обновить статус визита при переходе в completed (откат транзакции)",
			);
			throw err;
		}
	}
}

export function registerAppointmentStatusRoutes(
	app: FastifyInstance,
	statusHandler: (
		request: FastifyRequest<{ Params: AppointmentIdParams }>,
		reply: FastifyReply,
		externalCtx?: { organizationId: string; tx: TenantDb },
	) => Promise<unknown>,
) {
	const authOptions = {
		allowClinicTokenWithoutStaff: true,
		allowAdminSecretBypass: true,
	} as const;

	for (const route of [
		{ method: "PATCH" as const, path: "/api/appointments/:appointmentId/status" },
		{ method: "PUT" as const, path: "/api/appointments/:appointmentId/status" },
		{ method: "PUT" as const, path: "/api/schedule/appointments/:appointmentId/status" },
		{ method: "PATCH" as const, path: "/api/schedule/appointments/:appointmentId/status" },
	]) {
		defineTenantMutation(app, {
			method: route.method,
			path: route.path,
			permission: "schedule.write",
			authOptions,
			idempotency: "optional_header",
			handler: async ({ organizationId, tx, request, reply }) =>
				statusHandler(
					request as FastifyRequest<{ Params: AppointmentIdParams }>,
					reply,
					{ organizationId, tx },
				),
		});
	}
}

import { and, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { defineTenantMutation } from "../../core/routeFactories.js";
import type { TenantDb } from "../../db/client.js";
import { loadNonContactablePatients } from "../../db/patientArchiveReasonsAndBlacklistsQuery.js";
import { onTenantTxCommit, runDetachedWithoutTx, withSavepoint } from "../../db/rls.js";
import { appointments, auditEvents, denteTelegramBotConfigs, users, visits } from "../../db/schema.js";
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
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";
import { syncRecallOnAppointmentCompleted } from "../../services/patients/recallSyncService.js";
import { TaskQueueService } from "../../services/tasks/TaskQueueService.js";
import { executeAutoBomWriteoff } from "../../services/treatmentConsumables/autoBomWriteoffService.js";
import { wsBroker } from "../../services/websocketBroker.js";
import {
	fetchArrivalAppointmentMeta,
	fetchTargetIntercomChannels,
} from "./appointmentsQueryRoutes.js";
import { ARRIVAL_INTERCOM_CHANNEL_SLUGS } from "./appointmentsSchemas.js";
import type { DbClientOrTransaction } from "./types.js";

export async function dispatchPatientArrivedIntercom(
	tx: DbClientOrTransaction,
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

		const patientName = apptMeta?.patientName?.trim() || "";
		const doctorName = apptMeta?.doctorName?.trim() || "";
		const chairName = apptMeta?.chairName || "Кабинет";
		const doctorSuffix = doctorName
			? ` Назначен к: ${doctorName} (${chairName}).`
			: ` Кабинет: ${chairName}.`;

		await ensureDefaultStaffChannels(orgId, tx);

		const senderName = identity.fullName?.trim() || "";
		const senderRole = identity.role?.trim() || "";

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
				content: patientName
					? `🛎️ Пациент ${patientName} прибыл в холл клиники и ожидает приёма.${doctorSuffix}`
					: `🛎️ Пациент прибыл в холл клиники и ожидает приёма.${doctorSuffix}`,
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
						content: `🛎️ Пациент${patientName ? ` ${patientName}` : ""} прибыл в холл клиники${doctorName ? ` (${doctorName})` : ` (${chairName})`}`,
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
	tx: DbClientOrTransaction,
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
			const identity = getRequestIdentity(request);
			const staffRole = identity.role ?? request.user?.role ?? null;
			let dbIsMedicalWorker: boolean | undefined = identity.isMedicalWorker;
			if (identity.userId) {
				const [actorRow] = await tx
					.select({ isMedicalWorker: users.isMedicalWorker })
					.from(users)
					.where(and(eq(users.organizationId, orgId), eq(users.id, identity.userId)))
					.limit(1);
				if (actorRow) {
					dbIsMedicalWorker = actorRow.isMedicalWorker;
				}
			}
			const clinicalAccess = staffRole
				? evaluateClinicalAccess(staffRole, {
						clinicalRole: identity.clinicalRole,
						canSignMedicalRecords: identity.canSignMedicalRecords,
						specialties: identity.specialties,
						isMedicalWorker: dbIsMedicalWorker,
					})
				: { hasClinicalAccess: false, reason: "Нет роли медработника" };
			const canAutoSignVisit = Boolean(
				clinicalAccess.hasClinicalAccess && identity.userId,
			);

			let updatedVisits: Array<{ id: string; patientId: string }> = [];
			if (canAutoSignVisit) {
				const signedAt = new Date();
				updatedVisits = await tx
					.update(visits)
					.set({ status: "signed", signedAt, updatedAt: signedAt })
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
				for (const signedVisit of updatedVisits) {
					await withSavepoint(tx, async (spTx) => {
						await spTx.insert(auditEvents).values({
							organizationId: orgId,
							actorUserId: identity.userId,
							entityType: "visit",
							entityId: signedVisit.id,
							action: "VISIT_AUTO_SIGNED_ON_COMPLETE",
							reason: `Визит подписан при завершении приёма ${appointmentId}.`,
						});
					});
				}
			}

			const isTransitionToCompleted = previousStatus !== "completed";
			const signedVisitRows =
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
										eq(visits.status, "signed"),
									),
								)
								.limit(1)
						: [];
			const hasUnsignedDraftVisit =
				!canAutoSignVisit &&
				(
					await tx
						.select({ id: visits.id })
						.from(visits)
						.where(
							and(
								eq(visits.appointmentId, appointmentId),
								eq(visits.organizationId, orgId),
								eq(visits.status, "draft"),
							),
						)
						.limit(1)
				).length > 0;

			// Побочные эффекты (NPS, post-op care, recall, BOM) не запускаем на неподписанном черновике
			// при закрытии приёма не-врачом и не повторяем при noop-переходе completed -> completed.
			if (!hasUnsignedDraftVisit && isTransitionToCompleted) {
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
				const nonContactableReason = patientIdForPostOp
					? (await loadNonContactablePatients(tx as TenantDb, orgId, [patientIdForPostOp])).get(
							patientIdForPostOp,
						)
					: undefined;

				if (!nonContactableReason) {
					onTenantTxCommit(() => {
						void runDetachedWithoutTx(async () => {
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
			}

			const targetVisits = hasUnsignedDraftVisit ? [] : signedVisitRows;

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
						"[scheduleRoutes] Предупреждение автосписания по техкартам при завершении приёма (списание в минус)",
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
		request: FastifyRequest,
		reply: FastifyReply,
		externalCtx?: { organizationId: string; tx: TenantDb },
	) => Promise<unknown>,
	onHandlerError?: (
		err: unknown,
		reply: FastifyReply,
	) => boolean | Promise<boolean>,
) {
	const authOptions = {
		requireStaffToken: true,
		distinguishExpiredClinicToken: true,
	} as const;

	defineTenantMutation(app, {
		method: "PATCH",
		path: "/api/appointments/:appointmentId/status",
		permission: "schedule.write",
		authOptions,
		idempotency: "required_header",
		...(onHandlerError ? { onHandlerError } : {}),
		handler: async ({ organizationId, tx, request, reply }) =>
			statusHandler(request, reply, { organizationId, tx }),
	});
}

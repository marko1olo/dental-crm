import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { formatDateKeyInTimeZone, resolveValidIanaTimeZone } from "@dental/shared";
import { and, desc, eq, notInArray } from "drizzle-orm";
import { defineTenantMutation } from "../../core/routeFactories.js";
import { onTenantTxCommit, type TenantDb } from "../../db/rls.js";
import { patientRecalls, warrantyCheckupCycles } from "../../db/schema.js";
import { isMachineDeliverableChannel } from "../../services/communications/channelRouter.js";
import { enqueueMessage } from "../../services/communications/dispatcher.js";
import type { EnqueueMessageResult } from "../../services/communications/dispatch/types.js";
import { recallCandidateBelongsTo } from "../../services/patients/recallCandidates.js";
import { clinicTimeZone } from "../../services/reports/managerReports/timezone.js";
import { wsBroker } from "../../services/websocketBroker.js";
import { badRequest, inviteSchema, type InviteBody } from "./types.js";

const CLOSED_RECALL_STATUSES = [
	"completed",
	"scheduled",
	"converted",
	"done",
	"declined",
	"cancelled",
	"contacted_scheduled",
	"contacted_declined",
] as const;

export function registerInviteRoutes(app: FastifyInstance) {
	const handleInvite = async (ctx: {
		tx: TenantDb;
		organizationId: string;
		body: InviteBody;
		request: FastifyRequest;
		reply: FastifyReply;
	}) => {
		const { tx, organizationId, body: parsedBody, request, reply } = ctx;
		const { channel, patientId, body, warrantyCycleId, noticeStage } = parsedBody;

		if (!isMachineDeliverableChannel(channel)) {
			return badRequest(
				reply,
				`Канал «${channel}» не отправляется автоматически — по нему нужно позвонить или пригласить лично.`,
			);
		}

		if (Boolean(warrantyCycleId) !== Boolean(noticeStage)) {
			return badRequest(
				reply,
				"Для гарантийного уведомления укажите одновременно гарантийный цикл и этап уведомления.",
			);
		}

		if (!(await recallCandidateBelongsTo(organizationId, patientId, tx))) {
			reply.code(404);
			return {
				error: "PatientNotFound",
				message: "Пациент не найден в этой клинике.",
			};
		}

		let isVerifiedWarrantyCycle = false;
		if (warrantyCycleId && noticeStage) {
			const [cycle] = await tx
				.select({ id: warrantyCheckupCycles.id })
				.from(warrantyCheckupCycles)
				.where(
					and(
						eq(warrantyCheckupCycles.organizationId, organizationId),
						eq(warrantyCheckupCycles.id, warrantyCycleId),
						eq(warrantyCheckupCycles.patientId, patientId),
					),
				)
				.limit(1);
			if (!cycle) {
				reply.code(404);
				return {
					error: "WarrantyCycleNotFound",
					message: "Гарантийный цикл осмотра не найден для этого пациента.",
				};
			}
			isVerifiedWarrantyCycle = true;
		}

		const now = new Date();
		const effectiveTz = resolveValidIanaTimeZone(await clinicTimeZone(organizationId, tx));
		const period = formatDateKeyInTimeZone(now, effectiveTz).slice(0, 7);
		const dedupeKey =
			isVerifiedWarrantyCycle && warrantyCycleId && noticeStage
				? `recall:${patientId}:cycle:${warrantyCycleId}:${noticeStage}`
				: `recall:${patientId}:${period}`;

		const effectiveScope = isVerifiedWarrantyCycle ? "service" : "marketing";

		const enqueueRes: EnqueueMessageResult = await enqueueMessage(
			{
				organizationId,
				patientId,
				channel,
				intent: "recall",
				scope: effectiveScope,
				body,
				dedupeKey,
			},
			tx,
		);

		if (!enqueueRes.ok) {
			return badRequest(reply, enqueueRes.reason ?? "Ошибка при постановке сообщения.");
		}

		if (isVerifiedWarrantyCycle && warrantyCycleId && noticeStage && enqueueRes.outboxId) {
			const updatedCycles = await tx
				.update(warrantyCheckupCycles)
				.set(
					noticeStage === "notice_1_t14d"
						? {
								notice1OutboxId: enqueueRes.outboxId,
								notice1SentAt: now,
								status: "notified_1",
								updatedAt: now,
							}
						: {
								notice2OutboxId: enqueueRes.outboxId,
								notice2SentAt: now,
								status: "notified_2",
								updatedAt: now,
							},
				)
				.where(
					and(
						eq(warrantyCheckupCycles.organizationId, organizationId),
						eq(warrantyCheckupCycles.id, warrantyCycleId),
						eq(warrantyCheckupCycles.patientId, patientId),
					),
				)
				.returning({ id: warrantyCheckupCycles.id });

			if (updatedCycles.length !== 1) {
				throw new Error(
					`Expected exactly 1 warranty checkup cycle updated for ${warrantyCycleId}, got ${updatedCycles.length}`,
				);
			}
		}

		const existingRecalls = await tx
			.select({ id: patientRecalls.id })
			.from(patientRecalls)
			.where(
				and(
					eq(patientRecalls.organizationId, organizationId),
					eq(patientRecalls.patientId, patientId),
					notInArray(patientRecalls.status, [...CLOSED_RECALL_STATUSES]),
				),
			)
			.orderBy(desc(patientRecalls.createdAt))
			.limit(1);

		const notes = `Приглашение отправлено через ${channel}: ${body.slice(0, 100)}`;
		if (existingRecalls.length > 0 && existingRecalls[0]) {
			await tx
				.update(patientRecalls)
				.set({
					status: "invited",
					channel,
					notes,
					updatedAt: now,
				})
				.where(
					and(
						eq(patientRecalls.id, existingRecalls[0].id),
						eq(patientRecalls.organizationId, organizationId),
					),
				);
		} else {
			await tx.insert(patientRecalls).values({
				organizationId,
				patientId,
				status: "invited",
				dueDate: now,
				channel,
				notes,
			});
		}

		onTenantTxCommit(() => {
			try {
				wsBroker.broadcastToOrganization(organizationId, {
					type: "PATIENT_RECALL_UPDATED",
					payload: {
						patientId,
						status: "invited",
						channel,
						note: `Приглашение отправлено через ${channel}`,
						updatedAt: now.toISOString(),
					},
				});
			} catch (wsErr) {
				request.log.warn(
					{ err: wsErr, patientId, orgId: organizationId },
					"[patientRecall] Ошибка отправки WS-уведомления о приглашении",
				);
			}
		});

		return {
			ok: true,
			outboxId: enqueueRes.outboxId,
			duplicate: enqueueRes.duplicate,
			message: enqueueRes.duplicate
				? "Этого пациента уже приглашали в этом месяце — второе сообщение не отправлено."
				: "Приглашение поставлено в очередь. Оно уйдёт, если пациент давал согласие на такие сообщения.",
		};
	};

	const inviteAuthOptions = {
		requireStaffToken: true,
		allowClinicTokenWithoutStaff: false,
	} as const;

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/recalls/invite",
		permission: "communications.write",
		authOptions: inviteAuthOptions,
		bodySchema: inviteSchema,
		validationErrorCode: "RecallValidationError",
		validationErrorMessage: "Укажите пациента, канал и текст приглашения.",
		idempotency: "optional_header",
		handler: async (ctx) => handleInvite(ctx),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/patients/recall-candidates/invite",
		permission: "communications.write",
		authOptions: inviteAuthOptions,
		bodySchema: inviteSchema,
		validationErrorCode: "RecallValidationError",
		validationErrorMessage: "Укажите пациента, канал и текст приглашения.",
		idempotency: "optional_header",
		handler: async (ctx) => handleInvite(ctx),
	});
}

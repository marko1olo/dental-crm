/**
 * revenueAutopilotRoutes.ts — Операционный API автопилота выручки (`R2+R3`).
 * Все маршруты строго на `defineTenantQuery` / `defineTenantMutation` + Zod `.strict()`.
 */

import {
	autopilotSequenceStatusSchema,
	launchGapOfferBodySchema,
	resolveNpsBodySchema,
	stopAutopilotSequenceBodySchema,
} from "@dental/shared";
import { and, desc, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineTenantMutation, defineTenantQuery } from "../core/routeFactories.js";
import {
	autopilotSequences,
	communicationOutbox,
	npsFeedbackResponses,
	organizations,
	patientCommunicationConsents,
	proactiveClinicalAlerts,
	waitlistSlotOffers,
} from "../db/schema.js";
import { getRequestIdentity } from "../security/identity.js";
import { revokePatientChannelConsents } from "../services/communications/patientReplyDecisionsRouter.js";
import {
	acknowledgeProactiveClinicalAlertInTx,
	listProactiveClinicalAlertsInTx,
	PATIENT_REPLY_ALERT_DOMAINS,
} from "../services/daemons/proactiveAlertsRepository.js";
import { dispatchGapFillerWave } from "../services/revenue/gapFiller/gapFillerWaveService.js";
import {
	listAutopilotSequences,
	stopAutopilotSequence,
} from "../services/revenue/planHunter/planHunterEngine.js";
import {
	acknowledgeOrResolveNpsResponse,
	listNpsFeedbackResponses,
} from "../services/revenue/reputation/reputationShieldEngine.js";
import {
	registerRevenueR4R5Routes,
	type RevenueR4R5RouteDeps,
} from "./revenueModules/revenueR4R5Routes.js";

const idParamSchema = z.object({ id: z.string().uuid() }).strict();

class RevenueAutopilotRouteError extends Error {
	readonly statusCode: number;
	readonly payload: Record<string, unknown>;

	constructor(statusCode: number, payload: Record<string, unknown>) {
		super(typeof payload.message === "string" ? payload.message : "Revenue autopilot mutation rejected");
		this.name = "RevenueAutopilotRouteError";
		this.statusCode = statusCode;
		this.payload = payload;
	}
}

const sequencesQuerySchema = z
	.object({
		status: autopilotSequenceStatusSchema.optional(),
		limit: z.coerce.number().int().min(1).max(100).optional(),
	})
	.strict();

const npsQuerySchema = z
	.object({
		limit: z.coerce.number().int().min(1).max(100).optional(),
	})
	.strict();

const patientReplyAlertsQuerySchema = z
	.object({
		status: z.enum(["active", "acknowledged", "all"]).optional(),
		limit: z.coerce.number().int().min(1).max(100).optional(),
	})
	.strict();

const acknowledgeAlertBodySchema = z
	.object({
		resolution: z
			.enum(["acknowledged", "confirm_opt_out", "restore_consent"])
			.optional(),
	})
	.strict()
	.optional();

const CONSENT_CHANNELS = new Set([
	"phone",
	"sms",
	"whatsapp",
	"telegram",
	"email",
	"in_person",
	"vk",
	"max",
]);

function normalizeConsentChannel(
	raw: unknown,
): "phone" | "sms" | "whatsapp" | "telegram" | "email" | "in_person" | "vk" | "max" {
	if (typeof raw === "string" && CONSENT_CHANNELS.has(raw)) {
		return raw as
			| "phone"
			| "sms"
			| "whatsapp"
			| "telegram"
			| "email"
			| "in_person"
			| "vk"
			| "max";
	}
	return "whatsapp";
}

function isMarketerRole(role: string | null | undefined): boolean {
	const normalized = role?.trim().toLowerCase() ?? "";
	return normalized === "marketer" || normalized === "marketing";
}

export async function registerRevenueAutopilotRoutes(
	app: FastifyInstance,
	deps?: RevenueR4R5RouteDeps,
): Promise<void> {
	defineTenantQuery(app, {
		path: "/api/revenue/autopilot/overview",
		permission: "communications.read",
		handler: async ({ tx, organizationId }) => {
			const seqStats = await tx
				.select({
					status: autopilotSequences.status,
					count: sql<number>`count(*)::int`,
				})
				.from(autopilotSequences)
				.where(eq(autopilotSequences.organizationId, organizationId))
				.groupBy(autopilotSequences.status);
			const offerStats = await tx
				.select({
					status: waitlistSlotOffers.status,
					count: sql<number>`count(*)::int`,
				})
				.from(waitlistSlotOffers)
				.where(eq(waitlistSlotOffers.organizationId, organizationId))
				.groupBy(waitlistSlotOffers.status);
			const npsStats = await tx
				.select({
					shieldOutcome: npsFeedbackResponses.shieldOutcome,
					count: sql<number>`count(*)::int`,
				})
				.from(npsFeedbackResponses)
				.where(eq(npsFeedbackResponses.organizationId, organizationId))
				.groupBy(npsFeedbackResponses.shieldOutcome);
			const outboxStats = await tx
				.select({
					status: communicationOutbox.status,
					count: sql<number>`count(*)::int`,
				})
				.from(communicationOutbox)
				.where(eq(communicationOutbox.organizationId, organizationId))
				.groupBy(communicationOutbox.status);

			const openOffers = await tx
				.select()
				.from(waitlistSlotOffers)
				.where(eq(waitlistSlotOffers.organizationId, organizationId))
				.orderBy(desc(waitlistSlotOffers.createdAt))
				.limit(20);

			return {
				sequencesByStatus: seqStats,
				offersByStatus: offerStats,
				npsByOutcome: npsStats,
				outboxByStatus: outboxStats,
				recentOffers: openOffers,
			};
		},
	});

	defineTenantQuery(app, {
		path: "/api/revenue/autopilot/sequences",
		permission: "communications.read",
		querySchema: sequencesQuerySchema,
		handler: async ({ organizationId, query }) => {
			const items = await listAutopilotSequences(organizationId, {
				status: query.status,
				limit: query.limit,
			});
			return { items };
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/revenue/autopilot/sequences/:id/stop",
		permission: "communications.write",
		paramsSchema: idParamSchema,
		bodySchema: stopAutopilotSequenceBodySchema,
		handler: async ({ organizationId, params, body, reply }) => {
			const res = await stopAutopilotSequence(
				organizationId,
				params.id,
				body.reason,
			);
			if (!res.updated) {
				return reply.code(404).send({
					success: false,
					error: "NotFound",
					message: "Цепочка автопилота не найдена.",
				});
			}
			return { success: true, status: res.status };
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/revenue/gap-filler/offers/:id/launch",
		permission: "communications.write",
		paramsSchema: idParamSchema,
		bodySchema: launchGapOfferBodySchema,
		handler: async ({ organizationId, params, body }) => {
			return dispatchGapFillerWave({
				organizationId,
				offerId: params.id,
				maxCandidates: body.maxCandidates,
				forceAutoDispatch: true,
			});
		},
	});

	defineTenantQuery(app, {
		path: "/api/revenue/reputation/nps",
		permission: "communications.read",
		querySchema: npsQuerySchema,
		handler: async ({ organizationId, query }) => {
			const items = await listNpsFeedbackResponses(
				organizationId,
				query.limit ?? 50,
			);
			return { items };
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/revenue/reputation/nps/:id/resolve",
		permission: "communications.write",
		paramsSchema: idParamSchema,
		bodySchema: resolveNpsBodySchema,
		handler: async ({ organizationId, params, body, request, reply }) => {
			const identity = getRequestIdentity(request);
			const res = await acknowledgeOrResolveNpsResponse({
				organizationId,
				npsId: params.id,
				actorUserId: identity.userId || null,
				resolutionNote: body.resolutionNote,
				acknowledgeOnly: body.acknowledgeOnly,
			});
			if (!res.updated) {
				return reply.code(404).send({
					success: false,
					error: "NotFound",
					message: "Оценка качества не найдена.",
				});
			}
			return { success: true };
		},
	});

	defineTenantQuery(app, {
		path: "/api/revenue/alerts/patient-replies",
		permission: "communications.read",
		querySchema: patientReplyAlertsQuerySchema,
		handler: async ({ tx, principal, organizationId, query, reply }) => {
			if (isMarketerRole(principal.role)) {
				return reply.code(403).send({
					error: "PermissionDenied",
					message:
						"Доступ к текстам входящих обращений пациентов для маркетологов ограничен.",
				});
			}
			const rows = await listProactiveClinicalAlertsInTx(tx, organizationId, {
				domains: PATIENT_REPLY_ALERT_DOMAINS,
				status: query.status ?? "active",
				includeExpired: query.status === "all",
				limit: query.limit ?? 50,
			});
			const [org] = await tx
				.select({ clinicMode: organizations.clinicMode })
				.from(organizations)
				.where(eq(organizations.id, organizationId))
				.limit(1);

			const items = rows.map((row) => ({
				id: row.id,
				alertDomain: row.alertDomain,
				patientId: row.patientId,
				severity: row.severity,
				title: row.title,
				message: row.message,
				status: row.status,
				channel:
					typeof row.payloadJson.channel === "string"
						? row.payloadJson.channel
						: null,
				replyIntent:
					typeof row.payloadJson.replyIntent === "string"
						? row.payloadJson.replyIntent
						: null,
				eventId:
					typeof row.payloadJson.eventId === "string"
						? row.payloadJson.eventId
						: null,
				acknowledgedAt: row.acknowledgedAt
					? row.acknowledgedAt.toISOString()
					: null,
				createdAt: row.createdAt.toISOString(),
			}));
			const activeCount = items.filter((item) => item.status === "active").length;
			return {
				ok: true,
				items,
				activeCount,
				clinicMode: org?.clinicMode ?? null,
			};
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/revenue/alerts/:id/acknowledge",
		permission: "communications.write",
		idempotency: "optional_header",
		paramsSchema: idParamSchema,
		bodySchema: acknowledgeAlertBodySchema,
		onHandlerError: async (err, reply) => {
			if (err instanceof RevenueAutopilotRouteError) {
				await reply.code(err.statusCode).send(err.payload);
				return true;
			}
			return false;
		},
		handler: async ({ tx, principal, organizationId, params, body, reply }) => {
			if (isMarketerRole(principal.role)) {
				return reply.code(403).send({
					error: "PermissionDenied",
					message:
						"Отметка входящих обращений пациентов для маркетологов недоступна.",
				});
			}
			const resolution = body?.resolution ?? "acknowledged";
			const [existingAlert] = await tx
				.select()
				.from(proactiveClinicalAlerts)
				.where(
					and(
						eq(proactiveClinicalAlerts.id, params.id),
						eq(proactiveClinicalAlerts.organizationId, organizationId),
					),
				)
				.limit(1);

			if (
				!existingAlert ||
				!PATIENT_REPLY_ALERT_DOMAINS.some((d) => d === existingAlert.alertDomain)
			) {
				return reply.code(404).send({
					success: false,
					error: "NotFound",
					message: "Оповещение об ответе пациента не найдено.",
				});
			}

			const channel = normalizeConsentChannel(existingAlert.payloadJson.channel);
			const isOptOutDomain =
				existingAlert.alertDomain === "patient_reply_opt_out" ||
				existingAlert.alertDomain === "patient_reply_opt_out_review";
			if ((resolution === "confirm_opt_out" || resolution === "restore_consent") && !isOptOutDomain) {
				return reply.code(400).send({
					success: false,
					error: "InvalidResolutionForAlertDomain",
					message: "Действие с согласием на рассылки доступно только для оповещений об отписке.",
				});
			}
			const updated = await acknowledgeProactiveClinicalAlertInTx(
				tx,
				organizationId,
				params.id,
				principal.userId ?? null,
				{ allowedDomains: PATIENT_REPLY_ALERT_DOMAINS },
			);
			if (!updated) {
				throw new RevenueAutopilotRouteError(404, {
					success: false,
					error: "NotFound",
					message: "Оповещение об ответе пациента не найдено.",
				});
			}

			if (resolution === "confirm_opt_out" && existingAlert.patientId) {
				await revokePatientChannelConsents(tx, {
					organizationId,
					patientId: existingAlert.patientId,
					channel,
					source: "inbound_stop_decisions",
					evidence: "Подтверждено администратором по оповещению об отписке",
					stopReason: "patient_opt_out_confirmed_by_staff",
				});
			} else if (
				resolution === "restore_consent" &&
				existingAlert.patientId &&
				existingAlert.alertDomain === "patient_reply_opt_out"
			) {
				// 38-ФЗ: восстанавливаем ТОЛЬКО ранее отозванные самим Decisions-роутером согласия,
				// никогда не создаём новое согласие на маркетинг «из воздуха».
				const now = new Date();
				await tx
					.update(patientCommunicationConsents)
					.set({
						state: "granted",
						source: "staff_alert_review",
						evidence: "Восстановлено администратором после проверки сообщения об отписке",
						decidedAt: now,
						updatedAt: now,
					})
					.where(
						and(
							eq(patientCommunicationConsents.organizationId, organizationId),
							eq(patientCommunicationConsents.patientId, existingAlert.patientId),
							eq(patientCommunicationConsents.channel, channel),
							eq(patientCommunicationConsents.state, "revoked"),
							eq(patientCommunicationConsents.source, "inbound_stop_decisions"),
						),
					);
			}
			return {
				success: true,
				id: updated.id,
				status: updated.status,
				resolution,
				acknowledgedAt: updated.acknowledgedAt
					? updated.acknowledgedAt.toISOString()
					: null,
			};
		},
	});

	await registerRevenueR4R5Routes(app, deps);
}

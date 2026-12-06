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
	waitlistSlotOffers,
} from "../db/schema.js";
import { getRequestIdentity } from "../security/identity.js";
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

export async function registerRevenueAutopilotRoutes(
	app: FastifyInstance,
	deps?: RevenueR4R5RouteDeps,
): Promise<void> {
	defineTenantQuery(app, {
		path: "/api/revenue/autopilot/overview",
		permission: "communications.read",
		handler: async ({ tx, organizationId }) => {
			const [seqStats, offerStats, npsStats, outboxStats] = await Promise.all([
				tx
					.select({
						status: autopilotSequences.status,
						count: sql<number>`count(*)::int`,
					})
					.from(autopilotSequences)
					.where(eq(autopilotSequences.organizationId, organizationId))
					.groupBy(autopilotSequences.status),
				tx
					.select({
						status: waitlistSlotOffers.status,
						count: sql<number>`count(*)::int`,
					})
					.from(waitlistSlotOffers)
					.where(eq(waitlistSlotOffers.organizationId, organizationId))
					.groupBy(waitlistSlotOffers.status),
				tx
					.select({
						shieldOutcome: npsFeedbackResponses.shieldOutcome,
						count: sql<number>`count(*)::int`,
					})
					.from(npsFeedbackResponses)
					.where(eq(npsFeedbackResponses.organizationId, organizationId))
					.groupBy(npsFeedbackResponses.shieldOutcome),
				tx
					.select({
						status: communicationOutbox.status,
						count: sql<number>`count(*)::int`,
					})
					.from(communicationOutbox)
					.where(eq(communicationOutbox.organizationId, organizationId))
					.groupBy(communicationOutbox.status),
			]);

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
				actorUserId: identity.userId || "00000000-0000-0000-0000-000000000000",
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

	await registerRevenueR4R5Routes(app, deps);
}

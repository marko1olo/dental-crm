import {
	callIntelligenceQuerySchema,
	createClinicalHandoffBodySchema,
	curatorBriefBodySchema,
	curatorBriefParamsSchema,
	growthTickBodySchema,
	listClinicalHandoffsQuerySchema,
	rescueCallBodySchema,
	rescueCallParamsSchema,
	revenueAttributionQuerySchema,
} from "@dental/shared";
import { and, asc, desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import {
	callAiAnalyses,
	organizations,
} from "../../db/schema.js";
import { enqueueMessage } from "../../services/communications/dispatcher.js";
import { MessageTemplateEngine } from "../../services/communications/MessageTemplateEngine.js";
import {
	queryRevenueAttributionReport,
} from "../../services/revenue/attribution/revenueAttributionEngine.js";
import { evaluateOwnerAnomaliesInTx } from "../../services/revenue/cockpit/ownerAnomalyAlertEngine.js";
import { enrollClinicalLoopsInTx } from "../../services/revenue/clinicalLoopsService.js";
import {
	generateCuratorPreCallBrief,
	type CuratorBriefDeps,
} from "../../services/revenue/curator/curatorCopilotService.js";
import { enqueueViaRevenueDispatchGate } from "../../services/revenue/dispatch/revenueDispatchGate.js";
import {
	createClinicalHandoffInTx,
	listClinicalHandoffsInTx,
	runGrowthLoopsTickInTx,
} from "../../services/revenue/growth/growthLoopsService.js";
import { enrollAutopilotSequenceInTx } from "../../services/revenue/planHunter/planHunterEngine.js";

export interface RevenueR4R5RouteDeps {
	readonly curatorDeps?: CuratorBriefDeps | undefined;
}

export async function registerRevenueR4R5Routes(
	app: FastifyInstance,
	deps?: RevenueR4R5RouteDeps,
) {
	// 1. R4 Call Intelligence List
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/revenue/calls/intelligence",
		permission: { anyOf: ["communications.read", "analytics.read"] },
		querySchema: callIntelligenceQuerySchema,
		handler: async ({ organizationId, tx, query, reply }) => {
			const conditions = [eq(callAiAnalyses.organizationId, organizationId)];
			if (query.outcome) conditions.push(eq(callAiAnalyses.outcome, query.outcome));
			if (query.rescueStatus) {
				conditions.push(eq(callAiAnalyses.rescueStatus, query.rescueStatus));
			}
			const [org] = await tx
				.select({ clinicMode: organizations.clinicMode })
				.from(organizations)
				.where(eq(organizations.id, organizationId))
				.limit(1);
			const isSolo = org?.clinicMode === "solo_doctor";

			const rows = await tx
				.select()
				.from(callAiAnalyses)
				.where(and(...conditions))
				.orderBy(desc(callAiAnalyses.createdAt))
				.limit(query.limit);

			const items = rows.map((row) => ({
				...row,
				coachingScoreTotal: isSolo ? null : row.coachingScoreTotal,
				coachingChecklistJson: isSolo ? {} : row.coachingChecklistJson,
			}));
			return reply.send({ ok: true, items });
		},
	});

	// 2. R4 Send or Dismiss Call Rescue Draft
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/revenue/calls/:analysisId/rescue",
		permission: "communications.write",
		idempotency: "required_header",
		paramsSchema: rescueCallParamsSchema,
		bodySchema: rescueCallBodySchema,
		handler: async ({ organizationId, tx, params, body, reply }) => {
			const [analysis] = await tx
				.select()
				.from(callAiAnalyses)
				.where(
					and(
						eq(callAiAnalyses.id, params.analysisId),
						eq(callAiAnalyses.organizationId, organizationId),
					),
				)
				.orderBy(asc(callAiAnalyses.id))
				.for("update")
				.limit(1);

			if (!analysis) {
				return reply.code(404).send({ error: "CallAnalysisNotFound" });
			}

			if (body.dismiss) {
				const [dismissed] = await tx
					.update(callAiAnalyses)
					.set({ rescueStatus: "dismissed", updatedAt: new Date() })
					.where(eq(callAiAnalyses.id, analysis.id))
					.returning();
				return reply.send({ ok: true, analysis: dismissed });
			}

			const messageText = (body.messageText ?? analysis.rescueDraftText ?? "").trim();
			if (!messageText) {
				return reply.code(400).send({
					error: "EmptyRescueDraft",
					message: "Текст сообщения для возврата пациента пуст",
				});
			}

			const leakCheck = MessageTemplateEngine.detectMedicalSecrecyLeaks(messageText, {
				scope: "open_messenger",
			});
			if (leakCheck.hasLeak) {
				return reply.code(400).send({
					error: "ClinicalSecrecyLeak",
					message: "Сообщение для открытого мессенджера содержит медицинскую тайну или номера зубов",
					findings: leakCheck.reasons,
				});
			}

			const dedupeKey = `call_ai_rescue:${analysis.id}`;
			let dispatchOutcome: { ok: boolean; reason?: string | undefined } = { ok: false };
			if (analysis.patientId) {
				const gated = await enqueueViaRevenueDispatchGate(
					{
						organizationId,
						clinicId: analysis.clinicId,
						patientId: analysis.patientId,
						requestedChannel: body.channel,
						recipientAddress: analysis.phoneE164,
						intent: "appointment_confirmation",
						scope: "service",
						priorityTier: "P0",
						body: messageText,
						fallbackSmsBody: messageText,
						dedupeKey,
						attributionKind: "call_ai_rescue",
						attributionEntityId: analysis.id,
						allowUnconfiguredChannelFallback: true,
					},
					{ tx },
				);
				dispatchOutcome = gated.ok
					? { ok: true }
					: { ok: false, reason: gated.blockedReason };
			} else {
				const fallbackChannel =
					body.channel === "auto" ? "whatsapp" : body.channel;
				const direct = await enqueueMessage({
					organizationId,
					clinicId: analysis.clinicId,
					patientId: null,
					channel: fallbackChannel,
					intent: "appointment_confirmation",
					scope: "service",
					priorityTier: "P0",
					recipientAddress: analysis.phoneE164,
					body: messageText,
					dedupeKey,
					attributionKind: "call_ai_rescue",
					attributionEntityId: analysis.id,
				});
				dispatchOutcome = direct.ok
					? { ok: true }
					: { ok: false, reason: direct.reason };
			}

			const [updated] = await tx
				.update(callAiAnalyses)
				.set({
					rescueDraftText: messageText,
					rescueStatus: dispatchOutcome.ok ? "sent" : analysis.rescueStatus,
					updatedAt: new Date(),
				})
				.where(eq(callAiAnalyses.id, analysis.id))
				.returning();

			return reply.send({
				ok: dispatchOutcome.ok,
				...(dispatchOutcome.reason ? { reason: dispatchOutcome.reason } : {}),
				analysis: updated,
			});
		},
	});

	// 3. R5 Curator Pre-Call Brief (STRICT TX-Split via defineStreamRoute: 0 PG TX held during LLM I/O)
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/revenue/curator/brief/:planId",
		permission: { anyOf: ["analytics.read", "clinical.read"] },
		paramsSchema: curatorBriefParamsSchema,
		bodySchema: curatorBriefBodySchema,
		handler: async ({ organizationId, runReadTx, runWriteTx, params, body, reply }) => {
			const brief = await generateCuratorPreCallBrief(
				{
					organizationId,
					planId: params.planId,
					focusQuestion: body.focusQuestion,
				},
				{ runReadTx, runWriteTx },
				deps?.curatorDeps,
			);
			if (!brief) {
				return reply.code(404).send({ error: "TreatmentPlanNotFound" });
			}
			return reply.send({ ok: true, brief });
		},
	});

	// 4. R5 Revenue Attribution Report (Zero Double-Counting)
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/revenue/autopilot/attributed-payments",
		permission: { anyOf: ["analytics.read", "finance.read"] },
		querySchema: revenueAttributionQuerySchema,
		handler: async ({ organizationId, tx, query, reply }) => {
			const report = await queryRevenueAttributionReport(tx, organizationId, query);
			return reply.send({ ok: true, ...report });
		},
	});

	// 5. R5 Internal Clinical Handoffs (hidden in solo_doctor)
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/revenue/handoffs",
		permission: { anyOf: ["clinical.read", "schedule.read"] },
		querySchema: listClinicalHandoffsQuerySchema,
		handler: async ({ organizationId, tx, query, reply }) => {
			const [org] = await tx
				.select({ clinicMode: organizations.clinicMode })
				.from(organizations)
				.where(eq(organizations.id, organizationId))
				.limit(1);
			if (org?.clinicMode === "solo_doctor") {
				return reply.send({ ok: true, hiddenInSoloMode: true, items: [] });
			}
			const items = await listClinicalHandoffsInTx(tx, organizationId, query);
			return reply.send({ ok: true, hiddenInSoloMode: false, items });
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/revenue/handoffs",
		permission: { anyOf: ["clinical.write", "schedule.write"] },
		idempotency: "required_header",
		bodySchema: createClinicalHandoffBodySchema,
		handler: async ({ organizationId, tx, body, reply }) => {
			try {
				const handoff = await createClinicalHandoffInTx(tx, organizationId, body);
				return reply.code(201).send({ ok: true, handoff });
			} catch (err) {
				if (err instanceof Error && err.message === "SOLO_DOCTOR_HANDOFFS_DISABLED") {
					return reply.code(403).send({
						error: "SoloDoctorModeRestriction",
						message: "Межврачебные эстафеты недоступны в режиме соло-практики",
					});
				}
				throw err;
			}
		},
	});

	// 6. R5 Growth & Clinical Loops + Cockpit Anomaly Tick
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/revenue/growth/run-tick",
		permission: "communications.write",
		idempotency: "optional_header",
		bodySchema: growthTickBodySchema,
		handler: async ({ organizationId, tx, body, reply }) => {
			const now = body.referenceDateIso
				? new Date(body.referenceDateIso)
				: new Date();
			const growth = await runGrowthLoopsTickInTx(tx, organizationId, {
				now,
				includeWarrantyRecall: body.includeWarrantyRecall,
				includeNdfl13: body.includeNdfl13,
				includeBirthdays: body.includeBirthdays,
				includeHandoffs: body.includeHandoffs,
			});
			const clinical = body.includeClinicalLoops
				? await enrollClinicalLoopsInTx(
						tx,
						organizationId,
						now,
						enrollAutopilotSequenceInTx,
					)
				: { ztlEnrolled: 0, osseointegrationEnrolled: 0 };
			const anomalies = await evaluateOwnerAnomaliesInTx(tx, organizationId, now);
			return reply.send({ ok: true, growth, clinical, anomalies });
		},
	});
}

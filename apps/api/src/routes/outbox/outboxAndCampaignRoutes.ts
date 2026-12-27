import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import { auditEvents } from "../../db/schema.js";
import { safeLogError } from "../../observability/logger.js";
import {
	SERVICE_INTENT_CODES,
	resolveEffectiveOutboxScope,
} from "../../services/communications/deliveryPolicy.js";
import { MessageTemplateEngine } from "../../services/communications/MessageTemplateEngine.js";
import { renderTemplate } from "../../services/communications/templateEngine/templateRenderer.js";
import {
	cancelCampaignRecord,
	cancelQueuedMessage,
	createCampaignRecord,
	dispatchOutboxBatch,
	enqueueOutboxMessage,
	getCampaignProgressRecord,
	getGatewayStatusOverview,
	launchCampaignRecord,
	previewCampaignRecord,
	retryQueuedMessage,
	runAppointmentReminders,
} from "./outboxDispatcher.js";
import {
	fetchCampaignsList,
	fetchOutboxJournal,
	fetchTemplateById,
} from "./outboxQueries.js";
import {
	type Intent,
	campaignCreateSchema,
	dispatchBodySchema,
	enqueueSchema,
	intentSchema,
	outboxQuerySchema,
	validationError,
} from "./types.js";

const OUTBOX_AUTH_OPTIONS = {
	allowClinicTokenWithoutStaff: true,
} as const;

const outboxMutationSchema = {
	description:
		"Communications outbox mutation with mandatory RFC 9562 Idempotency-Key and organizationId tenant isolation",
	headers: {
		type: "object",
		properties: {
			"idempotency-key": { type: "string" },
			"x-idempotency-key": { type: "string" },
			organizationid: { type: "string" },
			"x-organization-id": { type: "string" },
		},
	},
} as const;

const outboxIdParamsSchema = z.object({
	outboxId: z.string().uuid(),
});

const campaignIdParamsSchema = z.object({
	campaignId: z.string().uuid(),
});

export async function registerOutboxAndCampaignRoutes(app: FastifyInstance) {
	// ─── Очередь и журнал ─────────────────────────────────────────────────────

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/communications/outbox",
		permission: "communications.read",
		authOptions: OUTBOX_AUTH_OPTIONS,
		handler: async ({ organizationId, request, reply }) => {
			const parsed = outboxQuerySchema.safeParse(request.query);
			if (!parsed.success) {
				validationError(reply, ["Проверьте параметры фильтра журнала."]);
				return;
			}
			return fetchOutboxJournal(organizationId, parsed.data);
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/communications/outbox",
		permission: "communications.write",
		authOptions: OUTBOX_AUTH_OPTIONS,
		idempotency: "optional_header",
		execute: async ({ organizationId, principal, request, reply }) => {
			const parsed = enqueueSchema.safeParse(request.body);
			if (!parsed.success) {
				validationError(reply, ["Проверьте получателя, канал и текст сообщения."]);
				return;
			}
			const input = parsed.data;
			if (input.intent === "transactional_reply") {
				validationError(reply, [
					"Назначение «transactional_reply» зарезервировано для автоматического ответа на входящее сообщение пациента.",
				]);
				return;
			}

			let body = input.body?.trim() ?? "";
			const templateId: string | null = input.templateId ?? null;
			let subject = input.subject?.trim() || null;
			let templateIntent: Intent | undefined;

			if (templateId) {
				const template = await fetchTemplateById(organizationId, templateId);
				if (!template) {
					reply.code(404).send({
						error: "TemplateNotFound",
						message: "Шаблон не найден в этой клинике.",
					});
					return;
				}
				if (!template.isActive) {
					validationError(reply, ["Шаблон отключён и не может использоваться для отправки."]);
					return;
				}
				const parsedTemplateIntent = intentSchema.safeParse(template.intent);
				if (parsedTemplateIntent.success) {
					templateIntent = parsedTemplateIntent.data;
				}

				const rendered = renderTemplate(template.body, input.values, {
					allowPhi: true,
				});
				if (!rendered.ok) {
					reply.code(400).send({
						error: "TemplateRenderError",
						message: rendered.problems.join(" "),
						problems: rendered.problems,
						missingVariables: rendered.missingVariables,
					});
					return;
				}
				body = rendered.text;
				if (!subject) subject = template.title;
			}

			if (!body) {
				validationError(reply, ["Нужен либо шаблон, либо готовый текст сообщения."]);
				return;
			}

			// Сервер не доверяет клиентскому scope (152-ФЗ / ФЗ-38 ст. 18):
			// интент шаблона главнее подменённого input.intent, а неслужебный интент
			// (general / recall) всегда переводится в маркетинговый режим с проверкой согласия.
			const effectiveIntent: Intent =
				templateIntent && !SERVICE_INTENT_CODES.includes(templateIntent)
					? templateIntent
					: (templateIntent && templateIntent !== "transactional_reply"
							? templateIntent
							: input.intent);
			const effectiveScope = resolveEffectiveOutboxScope(
				input.scope,
				effectiveIntent,
			);

			const secrecy = MessageTemplateEngine.detectMedicalSecrecyLeaks(body, {
				scope: effectiveScope,
				allowToothNumbers: effectiveScope === "service",
			});
			if (secrecy.hasLeak) {
				reply.code(422).send({
					error: "MedicalSecrecyViolation",
					message: `Отправка сведений о здоровье, диагнозов или формулы зубов по открытым каналам связи запрещена (152-ФЗ / 323-ФЗ ст. 13): ${secrecy.reasons.join("; ")}`,
					detectedTerms: secrecy.detectedTerms,
				});
				return;
			}

			const result = await enqueueOutboxMessage({
				organizationId,
				patientId: input.patientId ?? null,
				templateId,
				channel: input.channel,
				intent: effectiveIntent,
				scope: effectiveScope,
				recipientAddress: input.recipientAddress ?? null,
				subject,
				body,
				...(input.dedupeKey ? { dedupeKey: input.dedupeKey } : {}),
				scheduledAt: input.scheduledAt ?? null,
			});

			if (!result.ok) {
				if (result.code === "CONSENT_REQUIRED") {
					reply.code(422).send({
						error: "MarketingConsentRequired",
						message: result.reason,
					});
					return;
				}
				validationError(reply, [result.reason]);
				return;
			}

			try {
				const escalated = effectiveScope !== input.scope;
				await withTenantWriteCtx(organizationId, (tx) =>
					tx.insert(auditEvents).values({
						organizationId,
						actorUserId: principal.userId ?? null,
						entityType: "communication_outbox",
						entityId: result.outboxId,
						action: escalated
							? "OUTBOX_SCOPE_ESCALATED"
							: "OUTBOX_SCOPE_DECLARED",
						reason: escalated
							? `152-ФЗ / ФЗ-38 ст. 18: запрошенный scope «${input.scope}» повышен сервером до «${effectiveScope}» (интент ${effectiveIntent}, канал ${input.channel}).`
							: `Отправитель объявил scope «${effectiveScope}» (интент ${effectiveIntent}, канал ${input.channel}).`,
					}),
				);
			} catch (err: unknown) {
				request.log.warn(
					{ err: safeLogError(err), organizationId, outboxId: result.outboxId },
					"[Outbox] Failed to persist scope audit event",
				);
			}

			reply.code(result.duplicate ? 200 : 201);
			return {
				outboxId: result.outboxId,
				scope: effectiveScope,
				duplicate: result.duplicate,
				message: result.duplicate
					? "Такое сообщение уже стоит в очереди."
					: "Сообщение поставлено в очередь.",
			};
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/communications/outbox/:outboxId/cancel",
		permission: "communications.write",
		authOptions: OUTBOX_AUTH_OPTIONS,
		idempotency: "optional_header",
		paramsSchema: outboxIdParamsSchema,
		execute: async ({ organizationId, params, reply }) => {
			const { outboxId } = params;
			if (!outboxId) {
				validationError(reply, ["Не указано сообщение."]);
				return;
			}

			const cancelled = await cancelQueuedMessage(organizationId, outboxId);
			if (!cancelled) {
				reply.code(409).send({
					error: "OutboxNotCancellable",
					message: "Сообщение не найдено или уже отправлено — отменять нечего.",
				});
				return;
			}
			return { ok: true, outboxId: cancelled.id };
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/communications/outbox/:outboxId/retry",
		permission: "communications.write",
		authOptions: OUTBOX_AUTH_OPTIONS,
		idempotency: "optional_header",
		paramsSchema: outboxIdParamsSchema,
		execute: async ({ organizationId, params, reply }) => {
			const { outboxId } = params;
			if (!outboxId) {
				validationError(reply, ["Не указано сообщение."]);
				return;
			}

			const restored = await retryQueuedMessage(organizationId, outboxId);
			if (!restored) {
				reply.code(409).send({
					error: "OutboxNotRetryable",
					message:
						"Повторить можно только неудачное, отменённое или задержанное сообщение.",
				});
				return;
			}
			return { ok: true, outboxId: restored.id };
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/communications/outbox/dispatch",
		permission: "communications.write",
		authOptions: OUTBOX_AUTH_OPTIONS,
		schema: outboxMutationSchema,
		handler: async ({ organizationId, request, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({ error: "AuthRequired" });
			}
			const parsedBody = dispatchBodySchema.safeParse(request.body ?? {});
			const rawBatch = parsedBody.success ? parsedBody.data.batchSize : undefined;
			const batchSize = Number.parseInt(String(rawBatch ?? "25"), 10);
			const report = await dispatchOutboxBatch(
				organizationId,
				Number.isFinite(batchSize) ? batchSize : 25,
			);
			return { report };
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/communications/reminders/run",
		permission: "communications.write",
		authOptions: OUTBOX_AUTH_OPTIONS,
		schema: outboxMutationSchema,
		handler: async ({ organizationId, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({ error: "AuthRequired" });
			}
			const report = await runAppointmentReminders(organizationId);
			return { report };
		},
	});

	// ─── Рассылки ─────────────────────────────────────────────────────────────

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/communications/campaigns",
		permission: "communications.read",
		authOptions: OUTBOX_AUTH_OPTIONS,
		handler: async ({ organizationId }) => {
			const campaigns = await fetchCampaignsList(organizationId);
			return { campaigns };
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/communications/campaigns",
		permission: "communications.write",
		authOptions: OUTBOX_AUTH_OPTIONS,
		idempotency: "optional_header",
		execute: async ({ organizationId, request, reply }) => {
			const parsed = campaignCreateSchema.safeParse(request.body);
			if (!parsed.success) {
				validationError(reply, [
					"Проверьте название, шаблон и условия отбора получателей.",
				]);
				return;
			}
			if (
				parsed.data.criteria.ageFrom !== undefined &&
				parsed.data.criteria.ageTo !== undefined &&
				parsed.data.criteria.ageFrom > parsed.data.criteria.ageTo
			) {
				validationError(reply, ["Возраст «от» больше возраста «до»."]);
				return;
			}

			const result = await createCampaignRecord({
				organizationId,
				title: parsed.data.title,
				templateId: parsed.data.templateId,
				scope: parsed.data.scope,
				criteria: parsed.data.criteria,
				clinicId: parsed.data.clinicId ?? null,
				scheduledAt: parsed.data.scheduledAt ?? null,
			});
			if (!result.ok) {
				validationError(reply, [result.reason]);
				return;
			}
			reply.code(201);
			return { campaign: result.campaign };
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/communications/campaigns/:campaignId/preview",
		permission: "communications.read",
		authOptions: OUTBOX_AUTH_OPTIONS,
		paramsSchema: campaignIdParamsSchema,
		handler: async ({ organizationId, params, reply }) => {
			const { campaignId } = params;
			if (!campaignId) {
				validationError(reply, ["Не указана рассылка."]);
				return;
			}

			const preview = await previewCampaignRecord(organizationId, campaignId, {
				allowPhi: false,
			});
			if (!preview) {
				reply.code(404).send({
					error: "CampaignNotFound",
					message: "Рассылка не найдена в этой клинике.",
				});
				return;
			}
			return preview;
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/communications/campaigns/:campaignId/launch",
		permission: "communications.write",
		authOptions: OUTBOX_AUTH_OPTIONS,
		schema: outboxMutationSchema,
		paramsSchema: campaignIdParamsSchema,
		handler: async ({ organizationId, principal, params, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({ error: "AuthRequired" });
			}
			const { campaignId } = params;
			if (!campaignId) return validationError(reply, ["Не указана рассылка."]);

			const result = await launchCampaignRecord(
				organizationId,
				campaignId,
				principal.userId ?? null,
			);
			if (!result.ok) return validationError(reply, [result.reason]);
			return {
				queued: result.queued,
				alreadyQueued: result.alreadyQueued,
				skipped: result.skipped,
				matched: result.matched,
				message: `Поставлено в очередь: ${result.queued}. Уже стояли: ${result.alreadyQueued}.`,
			};
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/communications/campaigns/:campaignId/cancel",
		permission: "communications.write",
		authOptions: OUTBOX_AUTH_OPTIONS,
		idempotency: "optional_header",
		paramsSchema: campaignIdParamsSchema,
		execute: async ({ organizationId, params, reply }) => {
			const { campaignId } = params;
			if (!campaignId) {
				validationError(reply, ["Не указана рассылка."]);
				return;
			}

			const result = await cancelCampaignRecord(organizationId, campaignId);
			if (!result.ok) {
				reply.code(404).send({
					error: "CampaignNotFound",
					message: "Рассылка не найдена в этой клинике.",
				});
				return;
			}
			return { ok: true, cancelledMessages: result.cancelledMessages };
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/communications/campaigns/:campaignId/progress",
		permission: "communications.read",
		authOptions: OUTBOX_AUTH_OPTIONS,
		paramsSchema: campaignIdParamsSchema,
		handler: async ({ organizationId, params, reply }) => {
			const { campaignId } = params;
			if (!campaignId) {
				validationError(reply, ["Не указана рассылка."]);
				return;
			}

			const progress = await getCampaignProgressRecord(organizationId, campaignId);
			if (!progress) {
				reply.code(404).send({
					error: "CampaignNotFound",
					message: "Рассылка не найдена в этой клинике.",
				});
				return;
			}
			return progress;
		},
	});

	// ─── Состояние шлюзов ─────────────────────────────────────────────────────

	defineStreamRoute(app, {
		method: "GET",
		path: "/api/communications/gateway-status",
		permission: "communications.read",
		authOptions: OUTBOX_AUTH_OPTIONS,
		handler: async ({ organizationId, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({ error: "AuthRequired" });
			}
			return getGatewayStatusOverview(organizationId);
		},
	});
}

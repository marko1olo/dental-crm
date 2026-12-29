import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import {
	createDenteTelegramLinkCodeSchema, denteTelegramChatLinkPublicSchema,
	denteTelegramChatLinkStatusSchema, denteTelegramLinkCodeStatusSchema,
	denteTelegramMessagePreviewRequestSchema, denteTelegramOutboxDeliveryStatusSchema,
	denteTelegramOutboxSendDueResponseSchema, denteTelegramOutboxSendRequestSchema,
	denteTelegramOutboxSendResponseSchema, denteTelegramSubjectTypeSchema,
	denteTelegramTemplateKindSchema, isValidUuid, updateDenteTelegramBotSettingsSchema,
	type UpdateDenteTelegramBotSettingsInput,
} from "@dental/shared";
import { definePublicRoute } from "../../core/routeFactories.js";
import { withTenantReadCtx } from "../../db/rls.js";
import { clinics, organizations } from "../../db/schema.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import {
	buildDenteTelegramChatLinkList,
	revokeDenteTelegramChatLink,
	toDenteTelegramChatLinkPublic,
} from "../../telegram/chatLinks.js";
import {
	buildDenteTelegramLinkCodeList, buildDenteTelegramOutbox,
	createDenteTelegramLinkCode, denteTelegramOutboxDeliveryReceipts,
	getDenteTelegramBotSettings, renderDenteTelegramMessagePreview,
	revokeDenteTelegramChatLink as revokeLegacyInMemoryTelegramChatLink,
	updateDenteTelegramBotSettings, applyLoadedTelegramBotSettings,
} from "./telegramCanonicalStore.js";
import { getRequestIdentity } from "../../security/identity.js";
import {
	TelegramBotBillingService,
	TELEGRAM_BOT_SAAS_TIERS,
	type TelegramBotSaasTierId,
} from "../../services/telegram/TelegramBotBillingService.js";
import {
	firstTelegramQueryValue,
	parseTelegramChatLinkListQuery,
	parseTelegramLinkCodeListQuery,
	parseTelegramOutboxQuery,
	parseTelegramOutboxSendDueInput,
	parseTelegramRouteBody,
	readableTelegramSettingsSchemaMessage,
	readableTelegramSettingsValidationMessage,
	sendTelegramValidationError,
	telegramLinkCodeRejection,
	telegramMessagePreviewRejection,
} from "./telegramUtils.js";
import {
	buildStatus,
	buildFeaturePlan,
} from "./telegramStatusService.js";
import {
	telegramChatLinkNotFoundMessage,
} from "./types.js";
import {
	configuredBotUsername,
	denteTelegramResolvedOutboxRuntime,
	hydrateTelegramDomainState,
	resolveTelegramOutboxRuntimeScopeFromQuery,
	resolveTelegramRuntimeContext,
	persistTelegramBotSettingsToDatabase,
	loadTelegramBotSettingsFromDatabase,
	telegramBotConfigId,
	type TelegramResolvedOutboxRuntime,
} from "./telegramRuntimeContext.js";
import {
	deliverTelegramOutboxParts,
	executeTelegramOutboxSend,
} from "./telegramOutboxDelivery.js";
import { executeDenteTelegramOutboxDueBatch } from "./telegramOutboxWorker.js";

const logger = createApiLogger("telegramManagementRoutes");
const rawQueryRecordSchema = z.record(z.string(), z.unknown());
const outboxItemParamsSchema = z.object({ itemId: z.string() }).passthrough();
const chatLinkParamsSchema = z.object({ linkId: z.string() }).passthrough();
const billingUsageQuerySchema = z.object({ organizationId: z.string().optional() }).passthrough();

function resolveAuthorizedTelegramQueryScope(
	request: FastifyRequest,
	reply: FastifyReply,
): Record<string, unknown> | null {
	const parsedQuery = rawQueryRecordSchema.safeParse(request.query);
	const queryObj: Record<string, unknown> = parsedQuery.success
		? { ...parsedQuery.data }
		: {};
	const identity = getRequestIdentity(request);
	if (identity.verified && identity.organizationId) {
		const requestedOrg =
			typeof queryObj.organizationId === "string"
				? queryObj.organizationId.trim()
				: "";
		if (requestedOrg && requestedOrg !== identity.organizationId) {
			void reply.code(403).send({
				error: "TelegramCrossTenantDenied",
				message: "Запрещён доступ к данным Telegram другой организации.",
			});
			return null;
		}
		queryObj.organizationId = identity.organizationId;
	}
	return queryObj;
}

async function runControlPlanePreHandler(
	options: {
		preHandler: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
	},
	request: FastifyRequest,
	reply: FastifyReply,
): Promise<boolean> {
	await options.preHandler(request, reply);
	return !reply.sent;
}

export function registerTelegramSettingsRoutes(
	app: FastifyInstance,
	telegramControlPlaneRouteOptions: {
		preHandler: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
	},
) {
	const telegramMutationSchema = {
		description: "Telegram settings mutation with mandatory RFC 9562 Idempotency-Key",
		headers: {
			type: "object",
			properties: {
				"idempotency-key": { type: "string" },
				"x-idempotency-key": { type: "string" },
				organizationid: { type: "string" },
				"x-organization-id": { type: "string" },
			},
		},
	};
	definePublicRoute(app, {
		method: "PUT",
		path: "/api/settings/telegram",
		schema: telegramMutationSchema,
		handler: async ({ request, reply }) => {
			if (!(await runControlPlanePreHandler(telegramControlPlaneRouteOptions, request, reply))) return;
			const parsedInput = parseTelegramRouteBody(
				updateDenteTelegramBotSettingsSchema,
				request.body,
			);
			if (!parsedInput.ok) {
				const schemaResult = updateDenteTelegramBotSettingsSchema.safeParse(
					request.body,
				);
				const issueCount = schemaResult.success
					? 0
					: schemaResult.error.issues.length;
				return reply.code(400).send({
					error: "TelegramSettingsValidationFailed",
					message:
						schemaResult.success || issueCount !== 1
							? parsedInput.message
							: readableTelegramSettingsSchemaMessage(schemaResult.error),
				});
			}
			const identity = getRequestIdentity(request);
			let input: UpdateDenteTelegramBotSettingsInput = parsedInput.value;
			if (identity.verified && identity.organizationId) {
				if (
					input.organizationId &&
					input.organizationId !== identity.organizationId
				) {
					return reply.code(403).send({
						error: "TelegramCrossTenantDenied",
						message: "Запрещено изменять настройки Telegram другой организации.",
					});
				}
				input = {
					...input,
					organizationId: identity.organizationId,
				};
			}
			let savedOrgId: string | null = null;
			try {
				const updated = updateDenteTelegramBotSettings(input);
				savedOrgId = updated.organizationId;
				await persistTelegramBotSettingsToDatabase(updated);
			} catch (settingsError) {
				return reply.code(400).send({
					error: "TelegramSettingsValidationFailed",
					message: readableTelegramSettingsValidationMessage(settingsError),
				});
			}
			return await buildStatus(savedOrgId);
		},
	});

	definePublicRoute(app, {
		method: "GET",
		path: "/api/telegram/feature-plan",
		handler: async ({ request, reply }) => {
			if (!(await runControlPlanePreHandler(telegramControlPlaneRouteOptions, request, reply))) return;
			const identity = getRequestIdentity(request);
			return buildFeaturePlan(
				getDenteTelegramBotSettings(identity.organizationId ?? null),
			);
		},
	});
}

async function resolveControlPlaneOutboxRuntime(
	request: FastifyRequest,
	scopedQuery: Record<string, unknown>,
): Promise<
	| { ok: true; runtime: TelegramResolvedOutboxRuntime }
	| { ok: false; statusCode: number; error: string; message: string }
> {
	const scopedOrgId =
		typeof scopedQuery.organizationId === "string"
			? scopedQuery.organizationId.trim()
			: "";
	const requestedBotConfigId =
		typeof scopedQuery.botConfigId === "string"
			? scopedQuery.botConfigId.trim()
			: "";

	if (scopedOrgId) {
		const loaded = await loadTelegramBotSettingsFromDatabase(scopedOrgId);
		if (loaded) {
			applyLoadedTelegramBotSettings(loaded);
		}
	}

	const resolved = resolveTelegramOutboxRuntimeScopeFromQuery(scopedQuery);
	if (resolved.ok) {
		return resolved;
	}

	const identity = getRequestIdentity(request);
	if (
		identity.verified &&
		identity.organizationId &&
		scopedOrgId === identity.organizationId &&
		!requestedBotConfigId &&
		resolved.error === "TelegramTenantNotFound"
	) {
		const baseSettings = getDenteTelegramBotSettings();
		const tenantSettings = {
			...baseSettings,
			organizationId: identity.organizationId,
		};
		const botUsername = configuredBotUsername(tenantSettings);
		return {
			ok: true,
			runtime: denteTelegramResolvedOutboxRuntime({
				settings: tenantSettings,
				organizationId: identity.organizationId,
				clinicId: null,
				botConfigId: telegramBotConfigId(tenantSettings, botUsername),
				botUsername,
				botToken: null,
				webhookSecret: null,
				tokenConfigured: false,
				webhookSecretConfigured: false,
				webhookReady: false,
				clinicOwnedBotReady: false,
			}),
		};
	}

	return resolved;
}

export function registerTelegramOutboxRoutes(
	app: FastifyInstance,
	telegramControlPlaneRouteOptions: {
		preHandler: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
	},
) {
	definePublicRoute(app, {
		method: "GET",
		path: "/api/telegram/outbox",
		handler: async ({ request, reply }) => {
			if (!(await runControlPlanePreHandler(telegramControlPlaneRouteOptions, request, reply))) return;
			const scopedQuery = resolveAuthorizedTelegramQueryScope(request, reply);
			if (!scopedQuery) return;
			const runtimeResult = await resolveControlPlaneOutboxRuntime(
				request,
				scopedQuery,
			);
			if (!runtimeResult.ok) {
				return reply.code(runtimeResult.statusCode).send({
					error: runtimeResult.error,
					message: runtimeResult.message,
				});
			}
			const domainState = await hydrateTelegramDomainState(
				request,
				runtimeResult.runtime.context.organizationId,
			);
			return buildDenteTelegramOutbox(
				parseTelegramOutboxQuery(scopedQuery),
				runtimeResult.runtime.runtimeScope,
				domainState,
			);
		},
	});

	definePublicRoute(app, {
		method: "POST",
		path: "/api/telegram/outbox/:itemId/send",
		handler: async ({ request, reply }) => {
			if (!(await runControlPlanePreHandler(telegramControlPlaneRouteOptions, request, reply))) return;
			const parsedInput = parseTelegramRouteBody(
				denteTelegramOutboxSendRequestSchema,
				request.body ?? {},
			);
			if (!parsedInput.ok) return sendTelegramValidationError(reply);
			const scopedQuery = resolveAuthorizedTelegramQueryScope(request, reply);
			if (!scopedQuery) return;
			const runtimeResult = await resolveControlPlaneOutboxRuntime(
				request,
				scopedQuery,
			);
			if (!runtimeResult.ok) {
				return reply.code(runtimeResult.statusCode).send({
					error: runtimeResult.error,
					message: runtimeResult.message,
				});
			}
			const domainState = await hydrateTelegramDomainState(
				request,
				runtimeResult.runtime.context.organizationId,
			);
			const parsedParams = outboxItemParamsSchema.safeParse(request.params);
			const itemId = parsedParams.success ? parsedParams.data.itemId : "";
			const result = await executeTelegramOutboxSend(
				itemId,
				parsedInput.value,
				runtimeResult.runtime,
				domainState,
			);
			return reply.code(result.statusCode).send(result.body);
		},
	});

	definePublicRoute(app, {
		method: "POST",
		path: "/api/telegram/outbox/send-due",
		handler: async ({ request, reply }) => {
			if (!(await runControlPlanePreHandler(telegramControlPlaneRouteOptions, request, reply))) return;
			const input = parseTelegramOutboxSendDueInput(request.body ?? {});
			if (!input)
				return sendTelegramValidationError(
					reply,
					"TelegramOutboxDueValidationFailed",
				);
			const scopedQuery = resolveAuthorizedTelegramQueryScope(request, reply);
			if (!scopedQuery) return;
			const runtimeResult = await resolveControlPlaneOutboxRuntime(
				request,
				scopedQuery,
			);
			if (!runtimeResult.ok) {
				return reply.code(runtimeResult.statusCode).send({
					error: runtimeResult.error,
					message: runtimeResult.message,
				});
			}
			const domainState = await hydrateTelegramDomainState(
				request,
				runtimeResult.runtime.context.organizationId,
			);
			const response = await executeDenteTelegramOutboxDueBatch(
				input,
				runtimeResult.runtime,
				domainState,
			);
			return reply
				.code(
					response.failedCount > 0
						? 502
						: response.blockedCount > 0
							? 409
							: 200,
				)
				.send(response);
		},
	});
}

export function registerTelegramLinkRoutes(
	app: FastifyInstance,
	telegramControlPlaneRouteOptions: {
		preHandler: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
	},
) {
	definePublicRoute(app, {
		method: "POST",
		path: "/api/telegram/link-codes",
		handler: async ({ request, reply }) => {
			if (!(await runControlPlanePreHandler(telegramControlPlaneRouteOptions, request, reply))) return;
			const parsedInput = parseTelegramRouteBody(
				createDenteTelegramLinkCodeSchema,
				request.body,
			);
			if (!parsedInput.ok) return sendTelegramValidationError(reply);
			const input = parsedInput.value;
			const identity = getRequestIdentity(request);
			if (
				identity.verified &&
				identity.organizationId &&
				input.organizationId &&
				input.organizationId !== identity.organizationId
			) {
				return reply.code(403).send({
					error: "TelegramCrossTenantDenied",
					message: "Запрещено создавать код привязки для другой организации.",
				});
			}
			const requestedOrganizationId =
				identity.verified && identity.organizationId
					? identity.organizationId
					: (input.organizationId ??
						(input.botConfigId ? (input.clinicId ?? null) : null));
			const runtimeResult = resolveTelegramRuntimeContext(
				requestedOrganizationId,
				input.botConfigId ?? null,
			);
			if (!runtimeResult.ok) {
				return reply.code(runtimeResult.statusCode).send({
					error: runtimeResult.error,
					message: runtimeResult.message,
				});
			}
			const runtime = runtimeResult.context;
			const settings = runtime.settings;
			const requestedClinicId = input.clinicId?.trim() || null;
			if (requestedClinicId && requestedClinicId !== runtime.clinicId) {
				return reply.code(409).send({
					error: "TelegramLinkCodeScopeInvalid",
					message: "Код привязки Telegram относится к другой клинике.",
				});
			}
			if (
				settings.mode === "disabled" ||
				!settings.enabledFeatures.includes("patient_linking")
			) {
				return reply.code(409).send({
					error: "TelegramLinkingDisabled",
					message: "Привязка Telegram отключена в настройках клиники.",
				});
			}
			try {
				const effectiveClinicId = input.clinicId ?? runtime.clinicId;
				let clinicName: string | null = null;
				if (isValidUuid(runtime.organizationId)) {
					try {
						clinicName = await withTenantReadCtx(runtime.organizationId, async (tx) => {
							if (effectiveClinicId && isValidUuid(effectiveClinicId)) {
								const [clinicRow] = await tx
									.select({ name: clinics.name })
									.from(clinics)
									.where(
										and(
											eq(clinics.id, effectiveClinicId),
											eq(clinics.organizationId, runtime.organizationId),
										),
									)
									.limit(1);
								if (clinicRow?.name?.trim()) return clinicRow.name.trim();
							}
							const [orgRow] = await tx
								.select({ name: organizations.name })
								.from(organizations)
								.where(eq(organizations.id, runtime.organizationId))
								.limit(1);
							return orgRow?.name?.trim() || null;
						});
					} catch (lookupErr: unknown) {
						logger.warn(
							{ err: safeLogError(lookupErr), organizationId: runtime.organizationId },
							"Failed to load clinic name for Telegram link code shareText",
						);
					}
				}
				return createDenteTelegramLinkCode({
					...input,
					organizationId: runtime.organizationId,
					clinicId: effectiveClinicId,
					botConfigId: runtime.botConfigId,
					botUsername: runtime.botUsername,
					clinicName,
				});
			} catch (linkCodeError) {
				const rejection = telegramLinkCodeRejection(linkCodeError);
				return reply.code(409).send({
					error: rejection.error,
					reason: rejection.reason,
					message: rejection.message,
				});
			}
		},
	});

	definePublicRoute(app, {
		method: "GET",
		path: "/api/telegram/link-codes",
		handler: async ({ request, reply }) => {
			if (!(await runControlPlanePreHandler(telegramControlPlaneRouteOptions, request, reply))) return;
			const scopedQuery = resolveAuthorizedTelegramQueryScope(request, reply);
			if (!scopedQuery) return;
			const runtimeResult = await resolveControlPlaneOutboxRuntime(
				request,
				scopedQuery,
			);
			if (!runtimeResult.ok) {
				return reply.code(runtimeResult.statusCode).send({
					error: runtimeResult.error,
					message: runtimeResult.message,
				});
			}
			const runtime = runtimeResult.runtime.context;
			return buildDenteTelegramLinkCodeList({
				...parseTelegramLinkCodeListQuery(scopedQuery),
				organizationId: runtime.organizationId,
				clinicId: runtime.clinicId,
				botConfigId: runtime.botConfigId,
			});
		},
	});

	definePublicRoute(app, {
		method: "GET",
		path: "/api/telegram/chat-links",
		handler: async ({ request, reply }) => {
			if (!(await runControlPlanePreHandler(telegramControlPlaneRouteOptions, request, reply))) return;
			const scopedQuery = resolveAuthorizedTelegramQueryScope(request, reply);
			if (!scopedQuery) return;
			const runtimeResult = await resolveControlPlaneOutboxRuntime(
				request,
				scopedQuery,
			);
			if (!runtimeResult.ok) {
				return reply.code(runtimeResult.statusCode).send({
					error: runtimeResult.error,
					message: runtimeResult.message,
				});
			}
			const runtime = runtimeResult.runtime.context;
			return await buildDenteTelegramChatLinkList({
				...parseTelegramChatLinkListQuery(scopedQuery),
				organizationId: runtime.organizationId,
				clinicId: runtime.clinicId,
				botConfigId: runtime.botConfigId,
			});
		},
	});

	definePublicRoute(app, {
		method: "POST",
		path: "/api/telegram/chat-links/:linkId/revoke",
		handler: async ({ request, reply }) => {
			if (!(await runControlPlanePreHandler(telegramControlPlaneRouteOptions, request, reply))) return;
			const scopedQuery = resolveAuthorizedTelegramQueryScope(request, reply);
			if (!scopedQuery) return;
			const runtimeResult = resolveTelegramOutboxRuntimeScopeFromQuery(
				scopedQuery,
			);
			if (!runtimeResult.ok) {
				return reply.code(runtimeResult.statusCode).send({
					error: runtimeResult.error,
					message: runtimeResult.message,
				});
			}
			const runtime = runtimeResult.runtime.context;
			const parsedParams = chatLinkParamsSchema.safeParse(request.params);
			const linkId = parsedParams.success ? parsedParams.data.linkId : "";
			const revoked = await revokeDenteTelegramChatLink(
				{
					organizationId: runtime.organizationId,
					clinicId: runtime.clinicId,
					botConfigId: runtime.botConfigId,
				},
				linkId,
			);
			// Копия в памяти снимается второй и её результат ни на что не влияет: пока
			// очередь отправки читает массив процесса, оставить там активную связку
			// значило бы продолжать писать в отключённый чат.
			revokeLegacyInMemoryTelegramChatLink(linkId, {
				organizationId: runtime.organizationId,
				clinicId: runtime.clinicId,
				botConfigId: runtime.botConfigId,
			});
			if (!revoked) {
				return reply.code(404).send({
					error: "TelegramChatLinkNotFound",
					message: telegramChatLinkNotFoundMessage,
				});
			}
			return denteTelegramChatLinkPublicSchema.parse(
				toDenteTelegramChatLinkPublic(revoked),
			);
		},
	});
}

export function registerTelegramPreviewRoutes(
	app: FastifyInstance,
	telegramControlPlaneRouteOptions: {
		preHandler: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
	},
) {
	definePublicRoute(app, {
		method: "POST",
		path: "/api/telegram/messages/preview",
		handler: async ({ request, reply }) => {
			if (!(await runControlPlanePreHandler(telegramControlPlaneRouteOptions, request, reply))) return;
			const scopedQuery = resolveAuthorizedTelegramQueryScope(request, reply);
			if (!scopedQuery) return;
			const runtimeResult = await resolveControlPlaneOutboxRuntime(
				request,
				scopedQuery,
			);
			if (!runtimeResult.ok) {
				return reply.code(runtimeResult.statusCode).send({
					error: runtimeResult.error,
					message: runtimeResult.message,
				});
			}
			const parsedInput = parseTelegramRouteBody(
				denteTelegramMessagePreviewRequestSchema,
				request.body,
			);
			if (!parsedInput.ok) return sendTelegramValidationError(reply);
			const input = parsedInput.value;
			try {
				return renderDenteTelegramMessagePreview(
					input,
					runtimeResult.runtime.context.settings,
				);
			} catch (previewError) {
				const rejection = telegramMessagePreviewRejection(previewError);
				return reply.code(404).send({
					error: "TelegramMessagePreviewNotFound",
					reason: rejection.reason,
					message: rejection.message,
				});
			}
		},
	});
}

export function registerTelegramBillingRoutes(
	app: FastifyInstance,
	telegramControlPlaneRouteOptions: {
		preHandler: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
	},
) {
	// 1. Каталог B2B SaaS-тарифов сервиса Telegram-ботов
	definePublicRoute(app, {
		method: "GET",
		path: "/api/telegram/billing/plans",
		handler: async ({ request, reply }) => {
			if (!(await runControlPlanePreHandler(telegramControlPlaneRouteOptions, request, reply))) return;
			return {
				plans: Object.values(TELEGRAM_BOT_SAAS_TIERS),
				tiers: TELEGRAM_BOT_SAAS_TIERS,
				defaultPlanId: "free",
				currency: "RUB",
			};
		},
	});

	// 2. Статистика использования квоты сообщений текущей клиники
	definePublicRoute(app, {
		method: "GET",
		path: "/api/telegram/billing/usage",
		handler: async ({ request, reply }) => {
			if (!(await runControlPlanePreHandler(telegramControlPlaneRouteOptions, request, reply))) return;
			const identity = getRequestIdentity(request);
			const parsedQuery = billingUsageQuerySchema.safeParse(request.query);
			const requestedOrgId = parsedQuery.success
				? parsedQuery.data.organizationId?.trim()
				: undefined;
			if (
				identity.verified &&
				identity.organizationId &&
				requestedOrgId &&
				requestedOrgId !== identity.organizationId
			) {
				return reply.code(403).send({
					error: "TelegramCrossTenantDenied",
					message: "Запрещён доступ к биллингу другой организации.",
				});
			}
			const effectiveRequestedOrgId =
				identity.verified && identity.organizationId
					? identity.organizationId
					: requestedOrgId;
			const runtimeResult = resolveTelegramRuntimeContext(effectiveRequestedOrgId);
			const organizationId = runtimeResult.ok
				? runtimeResult.context.organizationId
				: effectiveRequestedOrgId;
			if (!organizationId) {
				return reply.code(400).send({
					error: "TelegramBillingOrganizationRequired",
					message: "Не удалось определить организацию для биллинга Telegram-бота.",
				});
			}

			await TelegramBotBillingService.hydrateOrganizationBilling(organizationId);
			const usage = TelegramBotBillingService.getBillingUsage(organizationId);
			return usage;
		},
	});

	const telegramBillingChangePlanSchema = z
		.object({
			planId: z.string().trim().min(1),
			organizationId: z.string().trim().min(1).optional(),
		})
		.strict();

	const isValidTelegramBotSaasTierId = (
		value: string,
	): value is TelegramBotSaasTierId =>
		Object.prototype.hasOwnProperty.call(TELEGRAM_BOT_SAAS_TIERS, value);

	// 3. Смена тарифного плана клиники
	definePublicRoute(app, {
		method: "POST",
		path: "/api/telegram/billing/change-plan",
		handler: async ({ request, reply }) => {
			if (!(await runControlPlanePreHandler(telegramControlPlaneRouteOptions, request, reply))) return;
			const parsedBody = telegramBillingChangePlanSchema.safeParse(request.body);
			if (!parsedBody.success) {
				return reply.code(400).send({
					error: "TelegramBillingInvalidInput",
					message: "Необходимо передать корректное тело запроса с параметром planId.",
				});
			}

			const targetPlanId = parsedBody.data.planId;
			if (!isValidTelegramBotSaasTierId(targetPlanId)) {
				return reply.code(400).send({
					error: "TelegramBillingInvalidPlan",
					message: `Недопустимый тарифный план '${targetPlanId}'. Доступны: free, pro, enterprise.`,
				});
			}

			const identity = getRequestIdentity(request);
			const requestedOrgId = parsedBody.data.organizationId;
			if (
				identity.verified &&
				identity.organizationId &&
				requestedOrgId &&
				requestedOrgId !== identity.organizationId
			) {
				return reply.code(403).send({
					error: "TelegramCrossTenantDenied",
					message: "Запрещено изменять тарифный план другой организации.",
				});
			}
			const effectiveRequestedOrgId =
				identity.verified && identity.organizationId
					? identity.organizationId
					: requestedOrgId;
			const runtimeResult = resolveTelegramRuntimeContext(effectiveRequestedOrgId);
			const organizationId = runtimeResult.ok
				? runtimeResult.context.organizationId
				: effectiveRequestedOrgId;
			if (!organizationId) {
				return reply.code(400).send({
					error: "TelegramBillingOrganizationRequired",
					message: "Не удалось определить организацию для смены тарифа Telegram-бота.",
				});
			}

			await TelegramBotBillingService.hydrateOrganizationBilling(organizationId);
			const updated = TelegramBotBillingService.changePlan({
				organizationId,
				newPlanId: targetPlanId,
			});
			await TelegramBotBillingService.persistBillingRecord(organizationId);

			return reply.code(200).send({
				success: true,
				message: `Тарифный план изменен на ${updated.plan.nameRu}`,
				usage: updated,
			});
		},
	});
}

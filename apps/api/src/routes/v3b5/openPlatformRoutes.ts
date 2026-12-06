import {
	biFactsQuerySchema,
	createOrganizationApiKeySchema,
	createOutboundWebhookSchema,
	updateOutboundWebhookSchema,
} from "@dental/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	definePublicRoute,
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import { withTenantReadCtx } from "../../db/rls.js";
import {
	assertSafeOutboundWebhookUrl,
	authenticateOpenApiKey,
	createApiKeyInTx,
	createWebhookSubscriptionInTx,
	deleteWebhookSubscriptionInTx,
	deliverWebhookDelivery,
	enqueueOutboundWebhookEventInTx,
	listApiKeysInTx,
	listWebhookDeliveriesInTx,
	listWebhookSubscriptionsInTx,
	OpenApiAuthError,
	queryBiPaymentFactsInTx,
	queryBiUnitEconomicsFactsInTx,
	queryBiVisitFactsInTx,
	revokeApiKeyInTx,
	updateWebhookSubscriptionInTx,
	WebhookSsrfError,
} from "../../services/openPlatform/index.js";

const uuidParamSchema = z
	.object({
		id: z.string().uuid(),
	})
	.strict();

const deliveriesQuerySchema = z
	.object({
		limit: z.coerce.number().int().min(1).max(200).default(50),
	})
	.strict();

const testWebhookBodySchema = z
	.object({
		payload: z.record(z.unknown()).optional(),
	})
	.strict()
	.optional();

function extractBearerToken(authorizationHeader: string | undefined): string {
	if (!authorizationHeader) return "";
	const match = authorizationHeader.match(/^Bearer\s+(.+)$/i);
	return match?.[1]?.trim() ?? "";
}

export async function registerV3B5OpenPlatformRoutes(
	app: FastifyInstance,
): Promise<void> {
	// --- Scoped API Keys Management ---

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/platform/api-keys",
		permission: "system.secrets.read",
		authOptions: {
			requireStaffToken: true,
			allowAdminSecretBypass: true,
		},
		handler: async ({ tx, organizationId }) => {
			const keys = await listApiKeysInTx(tx, organizationId);
			return { apiKeys: keys };
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/platform/api-keys",
		permission: "system.secrets.write",
		authOptions: {
			requireStaffToken: true,
			allowAdminSecretBypass: true,
		},
		idempotency: "optional_header",
		bodySchema: createOrganizationApiKeySchema,
		handler: async ({ tx, organizationId, principal, body, reply }) => {
			const created = await createApiKeyInTx(tx, {
				organizationId,
				actorUserId: principal.userId,
				input: body,
			});
			reply.code(201);
			return created;
		},
	});

	defineTenantMutation(app, {
		method: "DELETE",
		path: "/api/platform/api-keys/:id",
		permission: "system.secrets.write",
		authOptions: {
			requireStaffToken: true,
			allowAdminSecretBypass: true,
		},
		idempotency: "optional_header",
		paramsSchema: uuidParamSchema,
		handler: async ({ tx, organizationId, params, reply }) => {
			const revoked = await revokeApiKeyInTx(tx, organizationId, params.id);
			if (!revoked) {
				reply.code(404);
				return {
					error: "ApiKeyNotFound",
					message: "Ключ доступа не найден.",
				};
			}
			return { apiKey: revoked };
		},
	});

	// --- Outbound Webhooks Management (SSRF + DNS outside PG TX!) ---

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/platform/webhooks",
		permission: "settings.read",
		authOptions: {
			requireStaffToken: true,
			allowAdminSecretBypass: true,
		},
		handler: async ({ tx, organizationId }) => {
			const subscriptions = await listWebhookSubscriptionsInTx(
				tx,
				organizationId,
			);
			return { subscriptions };
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/platform/webhooks",
		permission: "settings.write",
		authOptions: {
			requireStaffToken: true,
			allowAdminSecretBypass: true,
		},
		bodySchema: createOutboundWebhookSchema,
		handler: async ({ organizationId, principal, body, runWriteTx, reply }) => {
			try {
				await assertSafeOutboundWebhookUrl(body.targetUrl);
			} catch (err: unknown) {
				if (err instanceof WebhookSsrfError) {
					reply.code(err.statusCode);
					return { error: err.code, message: err.message };
				}
				throw err;
			}

			const created = await runWriteTx((tx) =>
				createWebhookSubscriptionInTx(tx, {
					organizationId,
					actorUserId: principal.userId,
					input: body,
				}),
			);
			reply.code(201);
			return created;
		},
	});

	defineStreamRoute(app, {
		method: "PATCH",
		path: "/api/platform/webhooks/:id",
		permission: "settings.write",
		authOptions: {
			requireStaffToken: true,
			allowAdminSecretBypass: true,
		},
		paramsSchema: uuidParamSchema,
		bodySchema: updateOutboundWebhookSchema,
		handler: async ({
			organizationId,
			principal,
			params,
			body,
			runWriteTx,
			reply,
		}) => {
			if (body.targetUrl !== undefined) {
				try {
					await assertSafeOutboundWebhookUrl(body.targetUrl);
				} catch (err: unknown) {
					if (err instanceof WebhookSsrfError) {
						reply.code(err.statusCode);
						return { error: err.code, message: err.message };
					}
					throw err;
				}
			}

			const updated = await runWriteTx((tx) =>
				updateWebhookSubscriptionInTx(tx, {
					organizationId,
					subscriptionId: params.id,
					actorUserId: principal.userId,
					input: body,
				}),
			);
			if (!updated) {
				reply.code(404);
				return {
					error: "WebhookNotFound",
					message: "Подписка вебхука не найдена.",
				};
			}
			return updated;
		},
	});

	defineTenantMutation(app, {
		method: "DELETE",
		path: "/api/platform/webhooks/:id",
		permission: "settings.write",
		authOptions: {
			requireStaffToken: true,
			allowAdminSecretBypass: true,
		},
		idempotency: "optional_header",
		paramsSchema: uuidParamSchema,
		handler: async ({ tx, organizationId, params, reply }) => {
			const deleted = await deleteWebhookSubscriptionInTx(
				tx,
				organizationId,
				params.id,
			);
			if (!deleted) {
				reply.code(404);
				return {
					error: "WebhookNotFound",
					message: "Подписка вебхука не найдена.",
				};
			}
			return { deleted: true, id: params.id };
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/platform/webhooks/:id/deliveries",
		permission: "settings.read",
		authOptions: {
			requireStaffToken: true,
			allowAdminSecretBypass: true,
		},
		paramsSchema: uuidParamSchema,
		querySchema: deliveriesQuerySchema,
		handler: async ({ tx, organizationId, params, query }) => {
			const deliveries = await listWebhookDeliveriesInTx(
				tx,
				organizationId,
				params.id,
				query.limit,
			);
			return { deliveries };
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/platform/webhooks/:id/test",
		permission: "settings.write",
		authOptions: {
			requireStaffToken: true,
			allowAdminSecretBypass: true,
		},
		paramsSchema: uuidParamSchema,
		bodySchema: testWebhookBodySchema,
		handler: async ({ organizationId, params, body, runWriteTx, reply }) => {
			const queued = await runWriteTx((tx) =>
				enqueueOutboundWebhookEventInTx(tx, {
					organizationId,
					eventType: "webhook.test",
					subscriptionId: params.id,
					payload: body?.payload ?? { message: "Тестовое уведомление клиники" },
					enqueueTask: false,
				}),
			);

			const firstDelivery = queued[0];
			if (!firstDelivery) {
				reply.code(404);
				return {
					error: "WebhookNotFoundOrInactive",
					message: "Активная подписка вебхука не найдена.",
				};
			}

			const result = await deliverWebhookDelivery({
				organizationId,
				deliveryId: firstDelivery.id,
				enqueueNextRetry: false,
			});

			return { delivery: result };
		},
	});

	// --- Open Ecosystem BI v2 Keyset Facts (Scoped API Key + 323-ФЗ Protection) ---

	definePublicRoute(app, {
		method: "GET",
		path: "/api/open/v2/bi/facts/visits",
		querySchema: biFactsQuerySchema,
		handler: async ({ request, query, reply }) => {
			try {
				const token = extractBearerToken(request.headers.authorization);
				const auth = await authenticateOpenApiKey(token, ["analytics:read"]);
				const page = await withTenantReadCtx(auth.organizationId, (tx) =>
					queryBiVisitFactsInTx(
						tx,
						auth.organizationId,
						query,
						auth.allowClinicalDiagnoses,
					),
				);
				reply.header(
					"X-RateLimit-Remaining",
					String(auth.remainingTokens),
				);
				return page;
			} catch (err: unknown) {
				if (err instanceof OpenApiAuthError) {
					if (err.retryAfterSeconds !== undefined) {
						reply.header("Retry-After", String(err.retryAfterSeconds));
					}
					reply.code(err.statusCode);
					return { error: err.code, message: err.message };
				}
				throw err;
			}
		},
	});

	definePublicRoute(app, {
		method: "GET",
		path: "/api/open/v2/bi/facts/payments",
		querySchema: biFactsQuerySchema,
		handler: async ({ request, query, reply }) => {
			try {
				const token = extractBearerToken(request.headers.authorization);
				const auth = await authenticateOpenApiKey(token, ["finance:read"]);
				const page = await withTenantReadCtx(auth.organizationId, (tx) =>
					queryBiPaymentFactsInTx(tx, auth.organizationId, query),
				);
				reply.header(
					"X-RateLimit-Remaining",
					String(auth.remainingTokens),
				);
				return page;
			} catch (err: unknown) {
				if (err instanceof OpenApiAuthError) {
					if (err.retryAfterSeconds !== undefined) {
						reply.header("Retry-After", String(err.retryAfterSeconds));
					}
					reply.code(err.statusCode);
					return { error: err.code, message: err.message };
				}
				throw err;
			}
		},
	});

	definePublicRoute(app, {
		method: "GET",
		path: "/api/open/v2/bi/facts/unit-economics",
		querySchema: biFactsQuerySchema,
		handler: async ({ request, query, reply }) => {
			try {
				const token = extractBearerToken(request.headers.authorization);
				const auth = await authenticateOpenApiKey(token, ["analytics:read"]);
				const page = await withTenantReadCtx(auth.organizationId, (tx) =>
					queryBiUnitEconomicsFactsInTx(tx, auth.organizationId, query),
				);
				reply.header(
					"X-RateLimit-Remaining",
					String(auth.remainingTokens),
				);
				return page;
			} catch (err: unknown) {
				if (err instanceof OpenApiAuthError) {
					if (err.retryAfterSeconds !== undefined) {
						reply.header("Retry-After", String(err.retryAfterSeconds));
					}
					reply.code(err.statusCode);
					return { error: err.code, message: err.message };
				}
				throw err;
			}
		},
	});
}

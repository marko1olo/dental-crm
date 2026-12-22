import {
	biFactsQuerySchema,
	createOrganizationApiKeySchema,
	createOutboundWebhookSchema,
	updateOutboundWebhookSchema,
} from "@dental/shared";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { validateExternalHttpUrl } from "../../ai/c1c4/ssrfEgressGuard.js";
import {
	definePublicRoute,
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import { withTenantReadCtx } from "../../db/rls.js";
import {
	outboundWebhookDeliveries,
	outboundWebhookSubscriptions,
} from "../../db/schema.js";
import {
	assertSafeOutboundWebhookUrl,
	authenticateOpenApiKey,
	createApiKeyInTx,
	createWebhookSubscriptionInTx,
	deleteWebhookSubscriptionInTx,
	deliverWebhookDelivery,
	type DnsLookupFn,
	enqueueOutboundWebhookEventInTx,
	listApiKeysInTx,
	listWebhookDeliveriesInTx,
	listWebhookSubscriptionsInTx,
	OpenApiAuthError,
	queryBiPaymentFactsInTx,
	queryBiUnitEconomicsFactsInTx,
	queryBiVisitFactsInTx,
	revokeApiKeyInTx,
	toOutboundWebhookDeliveryDto,
	updateWebhookSubscriptionInTx,
	WebhookSsrfError,
} from "../../services/openPlatform/index.js";

const uuidParamSchema = z
	.object({
		id: z.string().uuid(),
	})
	.strict();

const retryDeliveryParamsSchema = z
	.object({
		id: z.string().uuid(),
		deliveryId: z.string().uuid(),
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

export interface OpenPlatformRouteOptions {
	readonly allowTestLoopback?: boolean | undefined;
	readonly resolveDns?: DnsLookupFn | undefined;
	readonly fetchImpl?: typeof fetch | undefined;
}

export async function validateOutboundWebhookTargetUrlStrict(
	rawUrl: string,
	options: OpenPlatformRouteOptions = {},
): Promise<{ readonly ok: true } | { readonly ok: false; readonly statusCode: 403; readonly error: string; readonly message: string }> {
	const allowTestLoopback = options.allowTestLoopback === true;
	const egressCheck = await validateExternalHttpUrl(rawUrl, {
		allowPrivateLan: allowTestLoopback,
	});
	if (!egressCheck.valid) {
		return {
			ok: false,
			statusCode: 403,
			error: "WEBHOOK_SSRF_BLOCKED",
			message:
				egressCheck.error ??
				"URL вебхука заблокирован политикой сетевой безопасности SSRF.",
		};
	}

	if (!allowTestLoopback) {
		try {
			await assertSafeOutboundWebhookUrl(rawUrl, {
				requireHttps: true,
				resolveDns: options.resolveDns,
			});
		} catch (err: unknown) {
			if (err instanceof WebhookSsrfError) {
				return {
					ok: false,
					statusCode: 403,
					error: err.code,
					message: err.message,
				};
			}
			throw err;
		}
	}

	return { ok: true };
}

function extractBearerToken(authorizationHeader: string | undefined): string {
	if (!authorizationHeader) return "";
	const match = authorizationHeader.match(/^Bearer\s+(.+)$/i);
	return match?.[1]?.trim() ?? "";
}

export async function registerV3B5OpenPlatformRoutes(
	app: FastifyInstance,
	options: OpenPlatformRouteOptions = {},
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

	// n8n-нода Dente шлёт Bearer dnt_live_... на все /api/platform/webhooks*
	// маршруты: доступ по скоупу ключа (webhooks:manage), а не по роли.
	// Управление ключами API (/api/platform/api-keys) под мост НЕ подпадает.
	const webhookAuthOptions = {
		requireStaffToken: true,
		allowAdminSecretBypass: true,
		allowOpenApiKey: true,
	} as const;

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/platform/webhooks",
		permission: "settings.read",
		authOptions: webhookAuthOptions,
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
		authOptions: webhookAuthOptions,
		bodySchema: createOutboundWebhookSchema,
		handler: async ({ organizationId, principal, body, runWriteTx, reply }) => {
			const ssrfCheck = await validateOutboundWebhookTargetUrlStrict(
				body.targetUrl,
				options,
			);
			if (!ssrfCheck.ok) {
				reply.code(ssrfCheck.statusCode);
				return { error: ssrfCheck.error, message: ssrfCheck.message };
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
		authOptions: webhookAuthOptions,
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
				const ssrfCheck = await validateOutboundWebhookTargetUrlStrict(
					body.targetUrl,
					options,
				);
				if (!ssrfCheck.ok) {
					reply.code(ssrfCheck.statusCode);
					return { error: ssrfCheck.error, message: ssrfCheck.message };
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
		authOptions: webhookAuthOptions,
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
		authOptions: webhookAuthOptions,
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
		authOptions: webhookAuthOptions,
		paramsSchema: uuidParamSchema,
		bodySchema: testWebhookBodySchema,
		handler: async ({ organizationId, params, body, runReadTx, runWriteTx, reply }) => {
			const subscription = await runReadTx(async (tx) => {
				const [row] = await tx
					.select({
						id: outboundWebhookSubscriptions.id,
						targetUrl: outboundWebhookSubscriptions.targetUrl,
						isActive: outboundWebhookSubscriptions.isActive,
					})
					.from(outboundWebhookSubscriptions)
					.where(
						and(
							eq(outboundWebhookSubscriptions.organizationId, organizationId),
							eq(outboundWebhookSubscriptions.id, params.id),
						),
					)
					.limit(1);
				return row ?? null;
			});

			if (!subscription || !subscription.isActive) {
				reply.code(404);
				return {
					error: "WebhookNotFoundOrInactive",
					message: "Активная подписка вебхука не найдена.",
				};
			}

			const ssrfCheck = await validateOutboundWebhookTargetUrlStrict(
				subscription.targetUrl,
				options,
			);
			if (!ssrfCheck.ok) {
				reply.code(ssrfCheck.statusCode);
				return { error: ssrfCheck.error, message: ssrfCheck.message };
			}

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
				allowHttp: options.allowTestLoopback === true,
				resolveDns: options.resolveDns,
				fetchImpl: options.fetchImpl,
				enqueueNextRetry: false,
			});

			return { delivery: result };
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/platform/webhooks/:id/dlq",
		permission: "settings.read",
		authOptions: webhookAuthOptions,
		paramsSchema: uuidParamSchema,
		querySchema: deliveriesQuerySchema,
		handler: async ({ tx, organizationId, params, query }) => {
			const rows = await tx
				.select()
				.from(outboundWebhookDeliveries)
				.where(
					and(
						eq(outboundWebhookDeliveries.organizationId, organizationId),
						eq(outboundWebhookDeliveries.subscriptionId, params.id),
						eq(outboundWebhookDeliveries.status, "dead_letter"),
					),
				)
				.orderBy(desc(outboundWebhookDeliveries.createdAt))
				.limit(query.limit);
			return {
				deliveries: rows.map(toOutboundWebhookDeliveryDto),
			};
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/platform/webhooks/:id/deliveries/:deliveryId/retry",
		permission: "settings.write",
		authOptions: webhookAuthOptions,
		paramsSchema: retryDeliveryParamsSchema,
		handler: async ({ organizationId, params, runReadTx, runWriteTx, reply }) => {
			const loaded = await runReadTx(async (tx) => {
				const [sub] = await tx
					.select({
						id: outboundWebhookSubscriptions.id,
						targetUrl: outboundWebhookSubscriptions.targetUrl,
					})
					.from(outboundWebhookSubscriptions)
					.where(
						and(
							eq(outboundWebhookSubscriptions.organizationId, organizationId),
							eq(outboundWebhookSubscriptions.id, params.id),
						),
					)
					.limit(1);
				if (!sub) return null;
				const [del] = await tx
					.select({ id: outboundWebhookDeliveries.id })
					.from(outboundWebhookDeliveries)
					.where(
						and(
							eq(outboundWebhookDeliveries.organizationId, organizationId),
							eq(outboundWebhookDeliveries.subscriptionId, params.id),
							eq(outboundWebhookDeliveries.id, params.deliveryId),
						),
					)
					.limit(1);
				return del ? { sub, del } : null;
			});

			if (!loaded) {
				reply.code(404);
				return {
					error: "DeliveryNotFound",
					message: "Доставка вебхука не найдена.",
				};
			}

			const ssrfCheck = await validateOutboundWebhookTargetUrlStrict(
				loaded.sub.targetUrl,
				options,
			);
			if (!ssrfCheck.ok) {
				reply.code(ssrfCheck.statusCode);
				return { error: ssrfCheck.error, message: ssrfCheck.message };
			}

			const retriedRow = await runWriteTx(async (tx) => {
				const [updated] = await tx
					.update(outboundWebhookDeliveries)
					.set({ status: "retrying", nextRetryAt: new Date() })
					.where(
						and(
							eq(outboundWebhookDeliveries.organizationId, organizationId),
							eq(outboundWebhookDeliveries.subscriptionId, params.id),
							eq(outboundWebhookDeliveries.id, params.deliveryId),
							inArray(outboundWebhookDeliveries.status, ["dead_letter", "retrying"]),
						),
					)
					.returning({ id: outboundWebhookDeliveries.id });
				return updated ?? null;
			});

			if (!retriedRow) {
				reply.code(409);
				return {
					error: "DeliveryNotRetryable",
					message: "Повторная отправка доступна только для доставок со статусом «ошибка» или «повтор».",
				};
			}

			const result = await deliverWebhookDelivery({
				organizationId,
				deliveryId: params.deliveryId,
				allowHttp: options.allowTestLoopback === true,
				resolveDns: options.resolveDns,
				fetchImpl: options.fetchImpl,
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

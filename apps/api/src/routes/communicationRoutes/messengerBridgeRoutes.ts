/**
 * messengerBridgeRoutes.ts — HTTP & Webhook Routes for RF Messenger Bridges (W49C / H-23).
 *
 * Exposes:
 * - POST /api/communications/bridges/webhooks/:provider    (`defineWebhookRoute`, timingSafeEqual verified, 0 TX on HTTP)
 * - POST /api/communications/bridges/:provider/send        (`defineStreamRoute`, Idempotency-Key UUIDv7, TX-split)
 * - POST /api/communications/bridges/wazzup24/webhooks/setup (`defineStreamRoute`, PATCH /v3/webhooks)
 * - POST /api/communications/bridges/:provider/probe       (`defineStreamRoute`, live connectivity probe)
 */

import { Readable } from "node:stream";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import {
	defineStreamRoute,
	defineWebhookRoute,
} from "../../core/routeFactories.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { extractIdempotencyKey } from "../../plugins/idempotencyModules/idempotencyHeaderParser.js";
import { isValidUuid } from "../../utils/httpIdempotency.js";
import {
	bridgeMessageChannelSchema,
	configureWazzupWebhooksService,
	isPlainRecord,
	MessengerBridgeError,
	messengerBridgeProviderSchema,
	type ProcessBridgeWebhookDeps,
	probeMessengerBridgeHealthService,
	processVerifiedBridgeWebhookService,
	sendViaMessengerBridgeService,
	type VerifiedBridgeWebhookContext,
	verifyBridgeWebhookSignature,
} from "../../services/communications/bridges/index.js";
import { intentSchema } from "../outbox/types.js";

const logger = createApiLogger("messengerBridgeRoutes");

const BRIDGE_AUTH_OPTIONS = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
} as const;

const providerParamSchema = z
	.object({
		provider: messengerBridgeProviderSchema,
	})
	.strict();

const bridgeSendBodySchema = z
	.object({
		patientId: z.string().uuid().optional().nullable(),
		recipient: z.string().trim().min(3).max(160),
		channel: bridgeMessageChannelSchema.optional(),
		text: z.string().trim().max(4096).optional(),
		mediaUrl: z.string().url().max(1024).optional(),
		fileName: z.string().trim().min(1).max(255).optional(),
		scope: z.enum(["service", "marketing"]).optional(),
		intent: intentSchema.optional(),
		isCampaignOrBulk: z.boolean().optional(),
		enforceQuietHoursForService: z.boolean().optional(),
		requireExplicitMessengerConsent: z.boolean().optional(),
		templateId: z.string().trim().min(1).max(160).optional(),
		templateValues: z.array(z.string().max(512)).max(20).optional(),
	})
	.strict()
	.refine((val) => Boolean(val.text || val.mediaUrl), {
		message: "Необходимо указать text или mediaUrl для отправки сообщения.",
	});

const wazzupWebhookSetupBodySchema = z
	.object({
		webhooksUri: z.string().url().max(512),
		messagesAndStatuses: z.boolean().optional(),
		contactsAndDealsCreation: z.boolean().optional(),
		messagesAndStatusesOnlyOnAnswer: z.boolean().optional(),
	})
	.strict();

const rawBridgeWebhookBuffers = new WeakMap<FastifyRequest, Buffer>();
const verifiedBridgeWebhookContexts = new WeakMap<
	FastifyRequest,
	VerifiedBridgeWebhookContext
>();

function extractRawBodyBuffer(request: FastifyRequest): Buffer {
	const captured = rawBridgeWebhookBuffers.get(request);
	if (captured) return captured;
	if (Buffer.isBuffer(request.body)) return request.body;
	if (typeof request.body === "string") {
		return Buffer.from(request.body, "utf8");
	}
	return Buffer.from(JSON.stringify(request.body ?? {}), "utf8");
}

function toParsedWebhookBody(
	body: unknown,
	rawBuffer: Buffer,
): Record<string, unknown> {
	if (isPlainRecord(body)) return body;
	const rawStr = rawBuffer.toString("utf8").trim();
	if (rawStr.startsWith("{")) {
		try {
			const parsed: unknown = JSON.parse(rawStr);
			if (isPlainRecord(parsed)) return parsed;
		} catch (err: unknown) {
			logger.debug({ err: safeLogError(err) }, "[messengerBridgeRoutes] Invalid JSON webhook payload");
			return {};
		}
	}
	return {};
}

export type MessengerBridgeRoutesDeps = ProcessBridgeWebhookDeps;

export async function registerMessengerBridgeRoutes(
	app: FastifyInstance,
	deps: MessengerBridgeRoutesDeps = {},
): Promise<void> {
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/communications/bridges/:provider/send",
		permission: "communications.write",
		authOptions: BRIDGE_AUTH_OPTIONS,
		paramsSchema: providerParamSchema,
		bodySchema: bridgeSendBodySchema,
		handler: async ({ organizationId, params, body, runReadTx, runWriteTx, request, reply }) => {
			const idempotencyKey = extractIdempotencyKey(request);
			if (!idempotencyKey || !isValidUuid(idempotencyKey)) {
				return reply.status(400).send({
					error: "IdempotencyKeyRequired",
					message:
						"Заголовок Idempotency-Key (UUID/UUIDv7) обязателен для отправки через мессенджер-мост.",
				});
			}
			reply.header("Idempotency-Key", idempotencyKey);

			try {
				const outcome = await sendViaMessengerBridgeService(
					{
						runReadTx,
						runWriteTx,
					},
					{
						organizationId,
						provider: params.provider,
						channel: body.channel,
						patientId: body.patientId,
						recipientPhoneOrId: body.recipient,
						text: body.text,
						mediaUrl: body.mediaUrl,
						fileName: body.fileName,
						scope: body.scope,
						intent: body.intent,
						crmMessageId: idempotencyKey,
						isCampaignOrBulk: body.isCampaignOrBulk,
						enforceQuietHoursForService: body.enforceQuietHoursForService,
						requireExplicitMessengerConsent:
							body.requireExplicitMessengerConsent,
						templateId: body.templateId,
						templateValues: body.templateValues,
					},
					deps,
				);

				if (!outcome.ok) {
					return reply.status(outcome.statusCode).send({
						ok: false,
						error: outcome.errorCode,
						message: outcome.message,
						...(outcome.recommendedChannels
							? { recommendedChannels: outcome.recommendedChannels }
							: {}),
						...(outcome.detectedTerms
							? { detectedTerms: outcome.detectedTerms }
							: {}),
					});
				}

				return reply.status(outcome.statusCode).send({
					ok: true,
					provider: outcome.result.providerCode,
					providerMessageId: outcome.result.providerMessageId,
					crmMessageId: outcome.result.crmMessageId,
					scope: outcome.scope,
					deduplicated: outcome.result.deduplicated,
					antiBanDelayMs: outcome.antiBanDelayMs,
					scheduledAtIso: outcome.scheduledAtIso,
				});
			} catch (err: unknown) {
				if (err instanceof MessengerBridgeError) {
					return reply.status(err.statusCode).send({
						ok: false,
						error: err.code,
						message: err.message,
					});
				}
				request.log.warn(
					{ organizationId, provider: params.provider, err },
					"Messenger bridge send failed",
				);
				return reply.status(502).send({
					ok: false,
					error: "MessengerBridgeError",
					message:
						err instanceof Error
							? err.message
							: "Ошибка отправки через мессенджер-мост.",
				});
			}
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/communications/bridges/wazzup24/webhooks/setup",
		permission: "settings.write",
		authOptions: BRIDGE_AUTH_OPTIONS,
		bodySchema: wazzupWebhookSetupBodySchema,
		handler: async ({ organizationId, body, runReadTx, runWriteTx, request, reply }) => {
			try {
				const setupResult = await configureWazzupWebhooksService(
					{
						runReadTx,
						runWriteTx,
					},
					organizationId,
					{
						webhooksUri: body.webhooksUri,
						subscriptions: {
							messagesAndStatuses: body.messagesAndStatuses,
							contactsAndDealsCreation: body.contactsAndDealsCreation,
							messagesAndStatusesOnlyOnAnswer:
								body.messagesAndStatusesOnlyOnAnswer,
						},
					},
					deps,
				);
				return reply.status(200).send(setupResult);
			} catch (err: unknown) {
				if (err instanceof MessengerBridgeError) {
					return reply.status(err.statusCode).send({
						ok: false,
						error: err.code,
						message: err.message,
					});
				}
				request.log.warn(
					{ organizationId, err },
					"Failed to configure Wazzup24 webhooks",
				);
				return reply.status(502).send({
					ok: false,
					error: "WAZZUP24_WEBHOOK_SETUP_FAILED",
					message:
						err instanceof Error
							? err.message
							: "Ошибка настройки вебхука Wazzup24.",
				});
			}
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/communications/bridges/:provider/probe",
		permission: { anyOf: ["settings.read", "communications.read"] },
		authOptions: BRIDGE_AUTH_OPTIONS,
		paramsSchema: providerParamSchema,
		handler: async ({ organizationId, params, runReadTx, runWriteTx, reply }) => {
			try {
				const probe = await probeMessengerBridgeHealthService(
					{
						runReadTx,
						runWriteTx,
					},
					organizationId,
					params.provider,
					deps,
				);
				return reply.status(200).send(probe);
			} catch (err: unknown) {
				if (err instanceof MessengerBridgeError) {
					return reply.status(err.statusCode).send({
						ok: false,
						providerCode: params.provider,
						latencyMs: 0,
						humanMessageRu: err.message,
						errorCode: err.code,
					});
				}
				return reply.status(502).send({
					ok: false,
					providerCode: params.provider,
					latencyMs: 0,
					humanMessageRu: "Ошибка проверки подключения мессенджер-моста.",
					errorCode: "BRIDGE_PROBE_ERROR",
				});
			}
		},
	});

	await app.register(async (webhookScope) => {
		const MAX_BRIDGE_WEBHOOK_BYTES = 1 * 1024 * 1024;
		webhookScope.addHook("preParsing", async (request, reply, payload) => {
			const declaredLength = Number(request.headers["content-length"] ?? 0);
			if (Number.isFinite(declaredLength) && declaredLength > MAX_BRIDGE_WEBHOOK_BYTES) {
				reply.code(413).send({
					error: "PayloadTooLarge",
					message: "Размер тела webhook мессенджер-моста превышает 1 МБ.",
				});
				return Readable.from(Buffer.alloc(0));
			}
			const chunks: Buffer[] = [];
			let totalBytes = 0;
			for await (const chunk of payload) {
				const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
				totalBytes += buf.byteLength;
				if (totalBytes > MAX_BRIDGE_WEBHOOK_BYTES) {
					reply.code(413).send({
						error: "PayloadTooLarge",
						message: "Размер тела webhook мессенджер-моста превышает 1 МБ.",
					});
					return Readable.from(Buffer.alloc(0));
				}
				chunks.push(buf);
			}
			const rawBuf = Buffer.concat(chunks);
			rawBridgeWebhookBuffers.set(request, rawBuf);
			return Readable.from(rawBuf);
		});

		defineWebhookRoute(webhookScope, {
			method: "POST",
			path: "/api/communications/bridges/webhooks/:provider",
			paramsSchema: providerParamSchema,
			verifySignature: async (request, reply) => {
				if (reply.sent) {
					return false;
				}
				const parsedParams = providerParamSchema.safeParse(request.params);
				if (!parsedParams.success) {
					return true;
				}
				const rawBodyBuffer = extractRawBodyBuffer(request);
				const parsedBody = toParsedWebhookBody(request.body, rawBodyBuffer);
				const queryRec = isPlainRecord(request.query)
					? request.query
					: undefined;
				const orgIdHint =
					queryRec && typeof queryRec.organizationId === "string"
						? queryRec.organizationId
						: undefined;

				const verified = await verifyBridgeWebhookSignature(
					(orgId) => ({
						runReadTx: (fn) => withTenantReadCtx(orgId, fn),
						runWriteTx: (fn) => withTenantWriteCtx(orgId, fn),
					}),
					{
						provider: parsedParams.data.provider,
						rawBodyBuffer,
						parsedBody,
						headers: request.headers,
						query: queryRec,
						organizationIdHint: orgIdHint,
					},
					deps,
				);
				if (!verified.ok) {
					reply.status(verified.statusCode).send({
						error: verified.error,
						message: verified.message,
					});
					return false;
				}
				verifiedBridgeWebhookContexts.set(request, verified);
				return true;
			},
			handler: async ({
				params,
				runTenantReadTx,
				runTenantWriteTx,
				request,
				reply,
			}) => {
				const rawBodyBuffer = extractRawBodyBuffer(request);
				const parsedBody = toParsedWebhookBody(request.body, rawBodyBuffer);
				const queryRec = isPlainRecord(request.query)
					? request.query
					: undefined;
				const orgIdHint =
					queryRec && typeof queryRec.organizationId === "string"
						? queryRec.organizationId
						: undefined;

				const txRunnerFactory = (orgId: string) => ({
					runReadTx: <T>(fn: Parameters<typeof runTenantReadTx<T>>[1]) =>
						runTenantReadTx(orgId, fn),
					runWriteTx: <T>(fn: Parameters<typeof runTenantWriteTx<T>>[1]) =>
						runTenantWriteTx(orgId, fn),
				});

				const verified = verifiedBridgeWebhookContexts.get(request);
				if (!verified) {
					return reply.status(401).send({
						error: "BridgeWebhookUnauthorized",
						message: `Вебхук ${params.provider} не прошёл предварительную проверку подписи.`,
					});
				}

				const outcome = await processVerifiedBridgeWebhookService(
					txRunnerFactory,
					verified,
					{
						provider: params.provider,
						rawBodyBuffer,
						parsedBody,
						headers: request.headers,
						query: queryRec,
						organizationIdHint: orgIdHint,
					},
					deps,
				);
				return reply.status(outcome.statusCode).send(outcome.body);
			},
		});
	});
}

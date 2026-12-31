/**
 * rfVpbxRoutes.ts — HTTP & Webhook Routes for RF Cloud VPBX Providers (W49B / H-22):
 * МегаФон ВАТС, Билайн ОАТС, МТС Exolve, Sipuni, Ростелеком ВАТС.
 *
 * Strictly uses `defineWebhookRoute` and `defineStreamRoute` (0 PG TX held during
 * external HTTP calls, signature checks, or recording downloads).
 */

import { Readable } from "node:stream";
import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import { z } from "zod";
import {
	defineStreamRoute,
	defineWebhookRoute,
} from "../../core/routeFactories.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { extractIdempotencyKey } from "../../plugins/idempotencyModules/idempotencyHeaderParser.js";
import {
	dispatchRfVpbxClickToCallService,
	isPlainRecord,
	normalizeRfCisPhoneE164,
	probeRfVpbxHealthService,
	processRfVpbxWebhookService,
	RfVpbxGatewayError,
	rfVpbxProviderSchema,
	type RfVpbxServiceDeps,
} from "../../services/telephony/providers/index.js";

const logger = createApiLogger("rfVpbxRoutes");

const VPBX_AUTH_OPTIONS = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
} as const;

const providerParamSchema = z
	.object({
		provider: rfVpbxProviderSchema,
	})
	.strict();

const orgAndProviderParamSchema = z
	.object({
		organizationId: z.string().uuid(),
		provider: rfVpbxProviderSchema,
	})
	.strict();

const clickToCallBodySchema = z
	.object({
		phone: z.string().trim().min(3).max(64),
		extension: z.string().trim().min(1).max(64).optional(),
		patientId: z.string().uuid().optional().nullable(),
		patientName: z.string().trim().max(200).optional(),
	})
	.strict();

const MAX_VPBX_WEBHOOK_BYTES = 512 * 1024;
const rawVpbxWebhookBuffers = new WeakMap<FastifyRequest, Buffer>();

function extractRawBodyBuffer(request: FastifyRequest): Buffer {
	const captured = rawVpbxWebhookBuffers.get(request);
	if (captured) return captured;
	if (Buffer.isBuffer(request.body)) return request.body;
	if (typeof request.body === "string") {
		return Buffer.from(request.body, "utf8");
	}
	return Buffer.from(JSON.stringify(request.body ?? {}), "utf8");
}

function toParsedWebhookRecord(
	body: unknown,
	rawBuffer: Buffer,
): Record<string, unknown> {
	if (isPlainRecord(body)) return body;
	const rawStr = Buffer.isBuffer(body)
		? body.toString("utf8").trim()
		: typeof body === "string"
			? body.trim()
			: rawBuffer.toString("utf8").trim();
	if (!rawStr) return {};
	if (rawStr.startsWith("{")) {
		try {
			const parsed: unknown = JSON.parse(rawStr);
			if (isPlainRecord(parsed)) return parsed;
		} catch (err: unknown) {
			logger.debug({ err: safeLogError(err) }, "[rfVpbxRoutes] Invalid JSON webhook payload");
			return {};
		}
	}
	if (!rawStr.startsWith("<") && rawStr.includes("=")) {
		const params = new URLSearchParams(rawStr);
		const out: Record<string, unknown> = {};
		for (const [k, v] of params.entries()) {
			out[k] = v;
		}
		return out;
	}
	return {};
}

export type RfVpbxRoutesOptions = RfVpbxServiceDeps;

export const rfVpbxRoutes: FastifyPluginAsync<RfVpbxRoutesOptions> = async (
	server,
	deps = {},
) => {
	const registerClickToCall = <
		TParams extends typeof providerParamSchema | typeof orgAndProviderParamSchema,
	>(
		path: string,
		paramsSchema: TParams,
	) => {
		defineStreamRoute(server, {
			method: "POST",
			path,
			permission: { anyOf: ["communications.write", "schedule.write"] },
			authOptions: VPBX_AUTH_OPTIONS,
			paramsSchema,
			bodySchema: clickToCallBodySchema,
			handler: async ({ organizationId, params, body, runReadTx, runWriteTx, request, reply }) => {
				const rawOrgId =
					"organizationId" in params && typeof params.organizationId === "string"
						? params.organizationId
						: undefined;
				if (rawOrgId && rawOrgId !== organizationId) {
					return reply.status(403).send({
						error: "OrganizationMismatch",
						message: "Идентификатор организации не совпадает с авторизованным контекстом.",
					});
				}

				const normalized = normalizeRfCisPhoneE164(body.phone);
				if (!normalized.isValid) {
					return reply.status(400).send({
						error: "InvalidPhoneNumber",
						message: "Некорректный номер телефона для исходящего звонка.",
					});
				}

				const idempotencyKey = extractIdempotencyKey(request);
				if (idempotencyKey) {
					reply.header("Idempotency-Key", idempotencyKey);
				}

				try {
					const result = await dispatchRfVpbxClickToCallService(
						{
							runReadTx,
							runWriteTx,
						},
						{
							organizationId,
							provider: params.provider,
							phone: normalized.e164,
							extension: body.extension ?? "101",
							patientId: body.patientId,
							patientName: body.patientName,
							idempotencyKey,
						},
						deps,
					);
					return reply.status(200).send({
						ok: true,
						...result,
					});
				} catch (err: unknown) {
					if (err instanceof RfVpbxGatewayError) {
						return reply.status(err.statusCode).send({
							ok: false,
							error: err.code,
							message: err.message,
						});
					}
					request.log.warn(
						{ organizationId, provider: params.provider, err },
						"RF VPBX click-to-call failed",
					);
					return reply.status(502).send({
						ok: false,
						error: "VPBX_CLICK_TO_CALL_FAILED",
						message:
							err instanceof Error
								? err.message
								: "Ошибка инициации звонка через ВАТС.",
					});
				}
			},
		});
	};

	registerClickToCall("/providers/:provider/click-to-call", providerParamSchema);

	const registerProbe = <
		TParams extends typeof providerParamSchema | typeof orgAndProviderParamSchema,
	>(
		path: string,
		paramsSchema: TParams,
	) => {
		defineStreamRoute(server, {
			method: "POST",
			path,
			permission: { anyOf: ["settings.read", "communications.read"] },
			authOptions: VPBX_AUTH_OPTIONS,
			paramsSchema,
			handler: async ({ organizationId, params, runReadTx, runWriteTx, reply }) => {
				const rawOrgId =
					"organizationId" in params && typeof params.organizationId === "string"
						? params.organizationId
						: undefined;
				if (rawOrgId && rawOrgId !== organizationId) {
					return reply.status(403).send({
						error: "OrganizationMismatch",
						message: "Идентификатор организации не совпадает с авторизованным контекстом.",
					});
				}

				try {
					const probe = await probeRfVpbxHealthService(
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
					if (err instanceof RfVpbxGatewayError) {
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
						humanMessageRu: "Ошибка проверки подключения ВАТС.",
						errorCode: "VPBX_PROBE_ERROR",
					});
				}
			},
		});
	};

	registerProbe("/providers/:provider/probe", providerParamSchema);

	await server.register(async (webhookScope) => {
		for (const ct of [
			"application/x-www-form-urlencoded",
			"text/xml",
			"application/xml",
		] as const) {
			if (!webhookScope.hasContentTypeParser(ct)) {
				webhookScope.addContentTypeParser(
					ct,
					{ parseAs: "string" },
					(_req, body, done) => {
						done(null, body);
					},
				);
			}
		}

		webhookScope.addHook("preParsing", async (request, _reply, payload) => {
			const declaredLen = Number(request.headers["content-length"] ?? 0);
			if (Number.isFinite(declaredLen) && declaredLen > MAX_VPBX_WEBHOOK_BYTES) {
				const err: Error & { statusCode?: number; code?: string } = new Error(
					"Размер тела webhook ВАТС превышает 512 КБ.",
				);
				err.statusCode = 413;
				err.code = "PayloadTooLarge";
				throw err;
			}
			const chunks: Buffer[] = [];
			let totalBytes = 0;
			for await (const chunk of payload) {
				const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
				totalBytes += buf.byteLength;
				if (totalBytes > MAX_VPBX_WEBHOOK_BYTES) {
					const err: Error & { statusCode?: number; code?: string } = new Error(
						"Размер тела webhook ВАТС превышает 512 КБ.",
					);
					err.statusCode = 413;
					err.code = "PayloadTooLarge";
					throw err;
				}
				chunks.push(buf);
			}
			const rawBuf = Buffer.concat(chunks, totalBytes);
			rawVpbxWebhookBuffers.set(request, rawBuf);
			return Readable.from(rawBuf);
		});

		const registerWebhook = <
			TParams extends typeof providerParamSchema | typeof orgAndProviderParamSchema,
		>(
			path: string,
			paramsSchema: TParams,
		) => {
			defineWebhookRoute(webhookScope, {
				method: "POST",
				path,
				paramsSchema,
				verifySignature: async (request, reply) => {
					const contentLength = Number(request.headers["content-length"] ?? 0);
					if (Number.isFinite(contentLength) && contentLength > 512 * 1024) {
						reply.code(413).send({
							error: "PayloadTooLarge",
							message: "Размер тела webhook ВАТС превышает 512 КБ.",
						});
						return false;
					}
					const rawBodyBuffer = extractRawBodyBuffer(request);
					if (rawBodyBuffer.length > 512 * 1024) {
						reply.code(413).send({
							error: "PayloadTooLarge",
							message: "Размер тела webhook ВАТС превышает 512 КБ.",
						});
						return false;
					}
					// Tenant-scoped cryptographic HMAC/token verification is enforced fail-closed in processRfVpbxWebhookService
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
					const parsedBody = toParsedWebhookRecord(request.body, rawBodyBuffer);
					const queryRec = isPlainRecord(request.query)
						? request.query
						: undefined;
					const orgIdFromParam =
						"organizationId" in params && typeof params.organizationId === "string"
							? params.organizationId
							: undefined;
					const orgIdHint =
						orgIdFromParam ??
						(queryRec && typeof queryRec.organizationId === "string"
							? queryRec.organizationId
							: undefined);

					const outcome = await processRfVpbxWebhookService(
						(orgId) => ({
							runReadTx: (fn) => runTenantReadTx(orgId, fn),
							runWriteTx: (fn) => runTenantWriteTx(orgId, fn),
						}),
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
		};

		registerWebhook("/providers/:provider/webhook", providerParamSchema);
		registerWebhook(
			"/:organizationId/providers/:provider/webhook",
			orgAndProviderParamSchema,
		);
	});
};

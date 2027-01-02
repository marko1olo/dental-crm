/**
 * acquiringRoutes.ts — RF Out-of-the-Box Acquiring HTTP & Webhook Routes (W49A / H-21).
 *
 * Exposes:
 * - POST /api/acquiring/payments                      (create payment link / SBP QR via TX-Split)
 * - GET  /api/acquiring/payments/:provider/:providerPaymentId/status
 * - POST /api/acquiring/payments/:provider/:providerPaymentId/refund
 * - POST /api/acquiring/probe/:provider               (real connectivity healthProbe)
 * - POST /api/acquiring/webhooks/:provider            (crypto-verified webhook receiver)
 *
 * All external bank I/O runs strictly outside PG18 transactions via `defineStreamRoute` / `defineWebhookRoute`.
 */

import { Readable } from "node:stream";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import {
	defineStreamRoute,
	defineWebhookRoute,
} from "../../core/routeFactories.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { parseSafeHttpUrl } from "../../lib/publicOrigin.js";
import { createApiLogger, safeLogError } from "../../observability/index.js";
import { extractIdempotencyKey } from "../../plugins/idempotencyModules/idempotencyHeaderParser.js";
import { FINANCE_CASHBOX_WRITE_PERMISSION } from "../../security/financeWriteGuard.js";
import { isValidUuid } from "../../utils/httpIdempotency.js";
import {
	AcquiringGatewayError,
	acquiringCurrencyCodeSchema,
	acquiringProviderCodeSchema,
	type AcquiringServiceDeps,
	createAcquiringPaymentLinkService,
	fiscalizationOwnerSchema,
	formatKopecksDecimalString,
	getAcquiringPaymentStatusService,
	isPlainRecord,
	probeAcquiringProviderHealthService,
	processAcquiringWebhookService,
	refundAcquiringPaymentService,
	safeBigIntToNumber,
} from "../../services/acquiring/index.js";

const ACQUIRING_WRITE_AUTH_OPTIONS = {
	requireStaffToken: true,
	// n8n-нода Dente шлёт Bearer dnt_live_... на этот маршрут: доступ по
	// скоупу ключа (finance:write), а не по роли.
	allowOpenApiKey: true,
} as const;

const ACQUIRING_READ_AUTH_OPTIONS = {
	requireStaffToken: true,
	allowOpenApiKey: true,
} as const;

const createAcquiringReceiptLineSchema = z
	.object({
		lineId: z.string().trim().min(1).max(120),
		name: z.string().trim().min(1).max(200),
		quantity: z.number().int().positive(),
		unitPriceKopecks: z.number().int().nonnegative(),
		netKopecks: z.number().int().nonnegative(),
		vatRate: z
			.enum([
				"none",
				"vat_none",
				"vat_0",
				"vat_5",
				"vat_7",
				"vat_10",
				"vat_20",
				"vat_22",
				"vat_5_105",
				"vat_7_107",
				"vat_10_110",
				"vat_20_120",
				"vat_22_122",
				"vat20",
				"vat10",
			])
			.optional(),
		ikpuCode17: z.string().trim().max(32).optional(),
		packageCode: z.string().trim().max(64).optional(),
	})
	.strict();

const createAcquiringPaymentBodySchema = z
	.object({
		provider: acquiringProviderCodeSchema,
		patientId: z.string().uuid(),
		invoiceId: z.string().uuid().optional().nullable(),
		visitId: z.string().uuid().optional().nullable(),
		amountKopecks: z.number().int().positive(),
		currencyCode: acquiringCurrencyCodeSchema.optional(),
		description: z.string().trim().min(1).max(256).optional(),
		customerEmail: z.string().trim().email().max(160).optional(),
		customerPhone: z.string().trim().min(5).max(32).optional(),
		returnUrl: z.string().url().max(512).optional(),
		failUrl: z.string().url().max(512).optional(),
		notificationUrl: z.string().url().max(512).optional(),
		preferSbpQr: z.boolean().optional(),
		isAdvanceDeposit: z.boolean().optional(),
		fiscalizationOwner: fiscalizationOwnerSchema.optional(),
		receiptLines: z.array(createAcquiringReceiptLineSchema).max(100).optional(),
	})
	.strict();

const providerParamSchema = z
	.object({
		provider: acquiringProviderCodeSchema,
	})
	.strict();

const paymentIdParamsSchema = z
	.object({
		provider: acquiringProviderCodeSchema,
		providerPaymentId: z.string().trim().min(1).max(160),
	})
	.strict();

const refundAcquiringBodySchema = z
	.object({
		refundKopecks: z.number().int().positive(),
		reason: z.string().trim().min(1).max(240),
		fiscalizationOwner: fiscalizationOwnerSchema.optional(),
	})
	.strict();

const MAX_WEBHOOK_BODY_BYTES = 1_048_576;

const rawWebhookBuffers = new WeakMap<FastifyRequest, Buffer>();

function extractRawBodyBuffer(request: FastifyRequest): Buffer {
	const captured = rawWebhookBuffers.get(request);
	if (captured) return captured;
	if (Buffer.isBuffer(request.body)) return request.body;
	if (typeof request.body === "string") {
		return Buffer.from(request.body, "utf8");
	}
	return Buffer.from(JSON.stringify(request.body ?? {}), "utf8");
}

const logger = createApiLogger("acquiringRoutes");

function tryParseJsonRecord(raw: string): Record<string, unknown> | null {
	try {
		const parsed: unknown = JSON.parse(raw);
		return isPlainRecord(parsed) ? parsed : null;
	} catch (err: unknown) {
		logger.warn(
			{ err: safeLogError(err) },
			"Failed to parse webhook JSON body",
		);
		return null;
	}
}

function toParsedWebhookBody(
	body: unknown,
	rawBuffer: Buffer,
): Record<string, unknown> {
	if (isPlainRecord(body)) return body;
	if (typeof body === "string" && body.trim().startsWith("{")) {
		const parsedBody = tryParseJsonRecord(body);
		if (parsedBody) return parsedBody;
	}
	const rawStr = rawBuffer.toString("utf8").trim();
	if (rawStr.startsWith("{")) {
		const parsedRaw = tryParseJsonRecord(rawStr);
		if (parsedRaw) return parsedRaw;
	}
	return {};
}

export async function registerAcquiringRoutes(
	app: FastifyInstance,
	deps: AcquiringServiceDeps = {},
): Promise<void> {
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/acquiring/payments",
		permission: FINANCE_CASHBOX_WRITE_PERMISSION,
		authOptions: ACQUIRING_WRITE_AUTH_OPTIONS,
		bodySchema: createAcquiringPaymentBodySchema,
		handler: async ({ organizationId, body, request, reply }) => {
			const idempotencyKey = extractIdempotencyKey(request);
			if (!idempotencyKey || !isValidUuid(idempotencyKey)) {
				return reply.status(400).send({
					error: "IdempotencyKeyRequired",
					message:
						"Заголовок Idempotency-Key (UUID/UUIDv7) обязателен для создания платежа эквайринга.",
				});
			}
			reply.header("Idempotency-Key", idempotencyKey);

			const safeOptionalRedirectUrl = (label: "returnUrl" | "failUrl" | "notificationUrl", raw: string | undefined) => {
				if (!raw) return { ok: true as const, value: undefined };
				const parsed = parseSafeHttpUrl(raw);
				if (!parsed) {
					return { ok: false as const, label };
				}
				return { ok: true as const, value: parsed };
			};

			const checkedReturnUrl = safeOptionalRedirectUrl("returnUrl", body.returnUrl);
			const checkedFailUrl = safeOptionalRedirectUrl("failUrl", body.failUrl);
			const checkedNotificationUrl = safeOptionalRedirectUrl("notificationUrl", body.notificationUrl);
			const invalidUrlField = !checkedReturnUrl.ok
				? checkedReturnUrl.label
				: !checkedFailUrl.ok
					? checkedFailUrl.label
					: !checkedNotificationUrl.ok
						? checkedNotificationUrl.label
						: null;
			if (invalidUrlField) {
				return reply.status(400).send({
					error: "ACQUIRING_FISCAL_INVARIANT_ERROR",
					message: `Укажите корректный адрес ${invalidUrlField} с протоколом http:// или https:// без логина и пароля в ссылке.`,
				});
			}

			try {
				const result = await createAcquiringPaymentLinkService(
					{
						runReadTx: (fn) => withTenantReadCtx(organizationId, fn),
						runWriteTx: (fn) => withTenantWriteCtx(organizationId, fn),
					},
					{
						organizationId,
						provider: body.provider,
						patientId: body.patientId,
						invoiceId: body.invoiceId,
						visitId: body.visitId,
						amountKopecks: BigInt(body.amountKopecks),
						currencyCode: body.currencyCode,
						description: body.description,
						customerEmail: body.customerEmail,
						customerPhone: body.customerPhone,
						returnUrl: checkedReturnUrl.value,
						failUrl: checkedFailUrl.value,
						notificationUrl: checkedNotificationUrl.value,
						preferSbpQr: body.preferSbpQr,
						isAdvanceDeposit: body.isAdvanceDeposit,
						fiscalizationOwnerOverride: body.fiscalizationOwner,
						idempotencyKeyUuidV7: idempotencyKey,
						originHeader:
							typeof request.headers.origin === "string"
								? request.headers.origin
								: undefined,
						receiptLinesOverride: body.receiptLines?.map((line) => ({
							lineId: line.lineId,
							name: line.name,
							quantity: BigInt(line.quantity),
							unitPriceKopecks: BigInt(line.unitPriceKopecks),
							netKopecks: BigInt(line.netKopecks),
							// W5: omitted vatRate resolves from clinic_tax_profiles inside TX — never default to vat_none.
							...(line.vatRate !== undefined ? { vatRate: line.vatRate } : {}),
							...(line.ikpuCode17 !== undefined
								? { ikpuCode17: line.ikpuCode17 }
								: {}),
							...(line.packageCode !== undefined
								? { packageCode: line.packageCode }
								: {}),
						})),
					},
					deps,
				);

				return reply.status(result.deduplicated ? 200 : 201).send({
					success: true,
					deduplicated: result.deduplicated,
					provider: result.provider,
					providerPaymentId: result.providerPaymentId,
					compositeOrderId: result.compositeOrderId,
					confirmationUrl: result.confirmationUrl,
					qrPayload: result.qrPayload ?? null,
					qrcId: result.qrcId ?? null,
					fiscalizationOwner: result.fiscalizationOwner,
					fiscalReceiptTransmittedToProvider:
						result.fiscalReceiptTransmittedToProvider,
					amountKopecks: safeBigIntToNumber(
						result.amountKopecks,
						"response.amountKopecks",
					),
					amountRubString: formatKopecksDecimalString(result.amountKopecks),
					sagaId: result.sagaId,
				});
			} catch (err: unknown) {
				if (err instanceof AcquiringGatewayError) {
					return reply.status(err.statusCode).send({
						error: err.code,
						message: err.message,
					});
				}
				request.log.warn(
					{ organizationId, provider: body.provider, err },
					"Failed to create acquiring payment link",
				);
				return reply.status(502).send({
					error: "AcquiringGatewayError",
					message:
						err instanceof Error
							? err.message
							: "Ошибка создания платежа эквайринга.",
				});
			}
		},
	});

	defineStreamRoute(app, {
		method: "GET",
		path: "/api/acquiring/payments/:provider/:providerPaymentId/status",
		permission: "finance.read",
		authOptions: ACQUIRING_READ_AUTH_OPTIONS,
		paramsSchema: paymentIdParamsSchema,
		handler: async ({ organizationId, params, runReadTx, request, reply }) => {
			try {
				const status = await getAcquiringPaymentStatusService(
					{ runReadTx },
					{
						organizationId,
						provider: params.provider,
						providerPaymentId: params.providerPaymentId,
					},
					deps,
				);
				return reply.status(200).send({
					success: true,
					provider: status.providerCode,
					providerPaymentId: status.providerPaymentId,
					status: status.status,
					paidKopecks: safeBigIntToNumber(
						status.paidKopecks,
						"status.paidKopecks",
					),
					paidRubString: formatKopecksDecimalString(status.paidKopecks),
					...(status.refundedKopecks !== undefined
						? {
								refundedKopecks: safeBigIntToNumber(
									status.refundedKopecks,
									"status.refundedKopecks",
								),
							}
						: {}),
					rrn: status.rrn ?? null,
					authCode: status.authCode ?? null,
					paidAtIso: status.paidAtIso ?? null,
					rawStatus: status.rawStatus,
				});
			} catch (err: unknown) {
				if (err instanceof AcquiringGatewayError) {
					return reply.status(err.statusCode).send({
						error: err.code,
						message: err.message,
					});
				}
				request.log.warn(
					{ organizationId, provider: params.provider, err },
					"Failed to check acquiring payment status",
				);
				return reply.status(502).send({
					error: "AcquiringGatewayError",
					message:
						err instanceof Error
							? err.message
							: "Ошибка запроса статуса платежа.",
				});
			}
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/acquiring/payments/:provider/:providerPaymentId/refund",
		permission: FINANCE_CASHBOX_WRITE_PERMISSION,
		authOptions: ACQUIRING_WRITE_AUTH_OPTIONS,
		paramsSchema: paymentIdParamsSchema,
		bodySchema: refundAcquiringBodySchema,
		handler: async ({ organizationId, params, body, request, reply }) => {
			const idempotencyKey = extractIdempotencyKey(request);
			if (!idempotencyKey || !isValidUuid(idempotencyKey)) {
				return reply.status(400).send({
					error: "IdempotencyKeyRequired",
					message:
						"Заголовок Idempotency-Key (UUID/UUIDv7) обязателен для возврата оплаты.",
				});
			}
			reply.header("Idempotency-Key", idempotencyKey);

			try {
				const result = await refundAcquiringPaymentService(
					{
						runReadTx: (fn) => withTenantReadCtx(organizationId, fn),
						runWriteTx: (fn) => withTenantWriteCtx(organizationId, fn),
					},
					{
						organizationId,
						provider: params.provider,
						providerPaymentId: params.providerPaymentId,
						refundKopecks: BigInt(body.refundKopecks),
						reason: body.reason,
						idempotencyKeyUuidV7: idempotencyKey,
						fiscalizationOwnerOverride: body.fiscalizationOwner,
					},
					deps,
				);

				return reply.status(result.status === "pending" ? 202 : 200).send({
					success: true,
					provider: result.provider,
					providerPaymentId: result.providerPaymentId,
					providerRefundId: result.providerRefundId,
					status: result.status,
					refundKopecks: safeBigIntToNumber(
						result.refundKopecks,
						"refund.refundKopecks",
					),
					refundRubString: formatKopecksDecimalString(result.refundKopecks),
					isFullRefund: result.isFullRefund,
					fiscalizationOwner: result.fiscalizationOwner,
					fiscalReceiptTransmittedToProvider:
						result.fiscalReceiptTransmittedToProvider,
				});
			} catch (err: unknown) {
				if (err instanceof AcquiringGatewayError) {
					return reply.status(err.statusCode).send({
						error: err.code,
						message: err.message,
						...(err.needsReconciliation ? { needsReconciliation: true } : {}),
					});
				}
				request.log.warn(
					{ organizationId, provider: params.provider, err },
					"Failed to refund acquiring payment",
				);
				return reply.status(502).send({
					error: "AcquiringGatewayError",
					message:
						err instanceof Error
							? err.message
							: "Ошибка возврата оплаты эквайринга.",
				});
			}
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/acquiring/probe/:provider",
		permission: "settings.write",
		authOptions: ACQUIRING_WRITE_AUTH_OPTIONS,
		paramsSchema: providerParamSchema,
		handler: async ({ organizationId, params, request, reply }) => {
			try {
				const probe = await probeAcquiringProviderHealthService(
					{
						runReadTx: (fn) => withTenantReadCtx(organizationId, fn),
						runWriteTx: (fn) => withTenantWriteCtx(organizationId, fn),
					},
					organizationId,
					params.provider,
					deps,
				);
				return reply.status(200).send(probe);
			} catch (err: unknown) {
				if (err instanceof AcquiringGatewayError) {
					return reply.status(err.statusCode).send({
						ok: false,
						latencyMs: 0,
						humanMessageRu: err.message,
						errorCode: err.code,
					});
				}
				request.log.warn(
					{ organizationId, provider: params.provider, err },
					"Failed to probe acquiring provider",
				);
				return reply.status(502).send({
					ok: false,
					latencyMs: 0,
					humanMessageRu: "Ошибка проверки подключения эквайринга.",
					errorCode: "ACQUIRING_HTTP_ERROR",
				});
			}
		},
	});

	await app.register(async (webhookScope) => {
		// Preserve exact raw bytes for HMAC/JWS verification on acquiring webhooks
		webhookScope.addHook("preParsing", async (request, _reply, payload) => {
			const chunks: Buffer[] = [];
			let totalBytes = 0;
			for await (const chunk of payload) {
				const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
				totalBytes += buf.byteLength;
				if (totalBytes > MAX_WEBHOOK_BODY_BYTES) {
					throw Object.assign(
						new Error("Тело webhook-уведомления превышает лимит 1 МБ."),
						{ statusCode: 413, code: "FST_ERR_CTP_BODY_TOO_LARGE" },
					);
				}
				chunks.push(buf);
			}
			const rawBuf = Buffer.concat(chunks, totalBytes);
			rawWebhookBuffers.set(request, rawBuf);
			return Readable.from(rawBuf);
		});

		webhookScope.addContentTypeParser(
			["application/jwt", "text/plain", "application/x-www-form-urlencoded"],
			{ parseAs: "string" },
			(_req, body, done) => {
				if (typeof body === "string" && body.includes("=") && !body.trim().startsWith("{")) {
					const params = new URLSearchParams(body);
					const record: Record<string, string> = {};
					for (const [k, v] of params.entries()) {
						record[k] = v;
					}
					done(null, record);
					return;
				}
				done(null, body);
			},
		);

		defineWebhookRoute(webhookScope, {
			method: "POST",
			path: "/api/acquiring/webhooks/:provider",
			paramsSchema: providerParamSchema,
			handler: async ({
				params,
				runTenantReadTx,
				runTenantWriteTx,
				request,
				reply,
			}) => {
				const rawBodyBuffer = extractRawBodyBuffer(request);
				const parsedBody = toParsedWebhookBody(request.body, rawBodyBuffer);
				const outcome = await processAcquiringWebhookService(
					(orgId) => ({
						runReadTx: (fn) => runTenantReadTx(orgId, fn),
						runWriteTx: (fn) => runTenantWriteTx(orgId, fn),
					}),
					{
						provider: params.provider,
						rawBodyBuffer,
						parsedBody,
						headers: request.headers,
						sourceIp: request.ip,
					},
					deps,
				);
				return reply.status(outcome.statusCode).send(outcome.body);
			},
		});
	});
}

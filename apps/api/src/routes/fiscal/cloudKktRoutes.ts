/**
 * cloudKktRoutes.ts — Tier-2 Cloud KKT HTTP & Webhook Routes (W51 / H-25).
 *
 * Exposes:
 * - POST /api/fiscal/cloud/receipts                            (TX-Split fiscal receipt dispatch)
 * - GET  /api/fiscal/cloud/:provider/status/:providerReceiptId (poll receipt status outside PG TX)
 * - POST /api/fiscal/cloud/:provider/probe                     (live provider connectivity healthProbe)
 * - POST /api/fiscal/cloud/webhooks/:provider                  (HMAC-verified cloud KKT webhook)
 *
 * Zero PG18 transactions are held open during external HTTP I/O.
 */

import { Readable } from "node:stream";
import { and, asc, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import {
	defineStreamRoute,
	defineWebhookRoute,
} from "../../core/routeFactories.js";
import {
	fiscalReceiptQueue,
	payments,
} from "../../db/schema/billingModules/billingPaymentsAndFiscalSchema.js";
import { formatKopecksDecimalString } from "../../lib/moneyBigint.js";
import { createApiLogger, safeLogError } from "../../observability/index.js";
import { extractIdempotencyKey } from "../../plugins/idempotencyModules/idempotencyHeaderParser.js";
import {
	CASHBOX_READ_PERMISSION,
	CASHBOX_WRITE_PERMISSION,
} from "../../security/cashboxAccessGuard.js";
import { publicApiErrorMessage } from "../../serverModules/lifecycleHooks.js";
import {
	CloudKktGatewayError,
	type CloudKktItemInput,
	cloudKktMeasureSchema,
	cloudKktOperationTypeSchema,
	cloudKktPaymentMethodSchema,
	cloudKktPaymentSubjectSchema,
	cloudKktProviderCodeSchema,
	type CloudKktServiceDeps,
	cloudKktTaxSystemSchema,
	type CloudKktTxRunner,
	cloudKktVatRateSchema,
	createCloudKktAdapter,
	dispatchCloudKktReceiptWithTxSplit,
	hasCompleteFiscalTriplet,
	isPlainRecord,
	loadClinicCloudKktContextInTx,
} from "../../services/kkt/providers/index.js";
import { isValidUuid } from "../../utils/httpIdempotency.js";

const logger = createApiLogger("cloudKktRoutes");

const CLOUD_KKT_AUTH_OPTIONS = {
	requireStaffToken: true,
} as const;

const providerParamSchema = z
	.object({
		provider: cloudKktProviderCodeSchema,
	})
	.strict();

const receiptStatusParamsSchema = z
	.object({
		provider: cloudKktProviderCodeSchema,
		providerReceiptId: z.string().trim().min(1).max(160),
	})
	.strict();

const cloudKktItemBodySchema = z
	.object({
		lineId: z.string().trim().min(1).max(64).optional(),
		name: z.string().trim().min(1).max(128),
		unitPriceKopecks: z.number().int().nonnegative(),
		quantity: z.number().positive().finite(),
		lineDiscountKopecks: z.number().int().nonnegative().optional(),
		allowCheckDiscount: z.boolean().optional(),
		vatRate: cloudKktVatRateSchema,
		isMedicalArt149: z.boolean().optional(),
		paymentSubject: cloudKktPaymentSubjectSchema.optional(),
		paymentMethod: cloudKktPaymentMethodSchema.optional(),
		measure: cloudKktMeasureSchema.optional(),
		markingCode: z.string().trim().max(256).nullable().optional(),
	})
	.strict();

const createCloudKktReceiptBodySchema = z
	.object({
		provider: cloudKktProviderCodeSchema,
		externalRequestId: z.string().trim().min(1).max(128).optional(),
		operationType: cloudKktOperationTypeSchema.default("income"),
		taxSystem: cloudKktTaxSystemSchema.optional(),
		companyInn: z.string().trim().min(10).max(12).optional(),
		companyEmail: z.string().trim().email().max(160).optional(),
		paymentAddress: z.string().trim().max(256).optional(),
		paymentPlace: z.string().trim().max(256).optional(),
		cashierName: z.string().trim().max(128).optional(),
		cashierInn: z.string().trim().max(12).optional(),
		customerContact: z.string().trim().min(3).max(160),
		customerName: z.string().trim().max(160).optional(),
		customerInn: z.string().trim().max(12).optional(),
		globalDiscountKopecks: z.number().int().nonnegative().optional(),
		loyaltyBonusKopecks: z.number().int().nonnegative().optional(),
		partialPaymentTargetKopecks: z.number().int().positive().optional(),
		visitId: z.string().uuid().nullable().optional(),
		paymentId: z.string().uuid().nullable().optional(),
		callbackUrl: z.string().url().max(512).optional(),
		additionalAttribute1192: z.string().trim().max(64).optional(),
		tenders: z
			.object({
				cashKopecks: z.number().int().nonnegative().default(0),
				cardKopecks: z.number().int().nonnegative().default(0),
				sbpKopecks: z.number().int().nonnegative().default(0),
				advanceKopecks: z.number().int().nonnegative().default(0),
				creditKopecks: z.number().int().nonnegative().default(0),
			})
			.strict(),
		items: z.array(cloudKktItemBodySchema).min(1).max(200),
	})
	.strict();

const webhookQuerySchema = z
	.object({
		organizationId: z.string().uuid().optional(),
	})
	.strict();

export interface CloudKktRouteDeps {
	readonly txRunnerFactory?: (organizationId: string) => CloudKktTxRunner;
	readonly serviceDeps?: CloudKktServiceDeps | undefined;
}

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

function toParsedWebhookBody(
	body: unknown,
	rawBuffer: Buffer,
): Record<string, unknown> {
	if (isPlainRecord(body)) return body;
	const text =
		typeof body === "string" ? body.trim() : rawBuffer.toString("utf8").trim();
	if (text.startsWith("{")) {
		try {
			const parsed: unknown = JSON.parse(text);
			if (isPlainRecord(parsed)) return parsed;
		} catch (err: unknown) {
			logger.warn(
				{ err: safeLogError(err), rawLength: rawBuffer.length },
				"[cloudKkt] Malformed JSON webhook payload",
			);
			return {};
		}
	}
	return {};
}

function serializeBigIntKopecks(value: bigint): {
	readonly numberValue: number | null;
	readonly stringValue: string;
	readonly rubString: string;
} {
	const maxSafe = BigInt(Number.MAX_SAFE_INTEGER);
	const minSafe = BigInt(-Number.MAX_SAFE_INTEGER);
	const numberValue =
		value >= minSafe && value <= maxSafe ? Number(value) : null;
	return {
		numberValue,
		stringValue: value.toString(10),
		rubString: formatKopecksDecimalString(value),
	};
}

function resolveWebhookOrganizationId(
	queryOrgId: string | undefined,
	parsedBody: Record<string, unknown>,
): string | null {
	if (queryOrgId && isValidUuid(queryOrgId)) {
		return queryOrgId;
	}
	const topOrg = parsedBody.organizationId;
	if (typeof topOrg === "string" && isValidUuid(topOrg)) {
		return topOrg;
	}
	if (isPlainRecord(parsedBody.Data)) {
		const nestedOrg = parsedBody.Data.organizationId;
		if (typeof nestedOrg === "string" && isValidUuid(nestedOrg)) {
			return nestedOrg;
		}
	}
	return null;
}

export async function registerCloudKktRoutes(
	app: FastifyInstance,
	deps: CloudKktRouteDeps = {},
): Promise<void> {
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/fiscal/cloud/receipts",
		permission: CASHBOX_WRITE_PERMISSION,
		authOptions: CLOUD_KKT_AUTH_OPTIONS,
		bodySchema: createCloudKktReceiptBodySchema,
		handler: async ({
			organizationId,
			body,
			runReadTx,
			runWriteTx,
			request,
			reply,
		}) => {
			const idempotencyKey = extractIdempotencyKey(request);
			if (!idempotencyKey || !isValidUuid(idempotencyKey)) {
				return reply.status(400).send({
					error: "IdempotencyKeyRequired",
					message:
						"Заголовок Idempotency-Key (UUID/UUIDv7) обязателен для печати облачного чека.",
				});
			}
			reply.header("Idempotency-Key", idempotencyKey);

			const txRunner = deps.txRunnerFactory
				? deps.txRunnerFactory(organizationId)
				: { runReadTx, runWriteTx };

			const items: CloudKktItemInput[] = body.items.map((item, idx) => {
				if (Number.isInteger(item.quantity)) {
					return {
						lineId: item.lineId ?? `item-${idx + 1}`,
						name: item.name,
						unitPriceKopecks: BigInt(item.unitPriceKopecks),
						quantity: BigInt(item.quantity),
						...(item.lineDiscountKopecks !== undefined
							? { lineDiscountKopecks: BigInt(item.lineDiscountKopecks) }
							: {}),
						...(item.allowCheckDiscount !== undefined
							? { allowCheckDiscount: item.allowCheckDiscount }
							: {}),
						vatRate: item.vatRate,
						...(item.isMedicalArt149 !== undefined
							? { isMedicalArt149: item.isMedicalArt149 }
							: {}),
						...(item.paymentSubject ? { paymentSubject: item.paymentSubject } : {}),
						...(item.paymentMethod ? { paymentMethod: item.paymentMethod } : {}),
						...(item.measure ? { measure: item.measure } : {}),
						...(item.markingCode !== undefined
							? { markingCode: item.markingCode }
							: {}),
					};
				}
				const scaledQty = Math.round(item.quantity * 1_000_000);
				const grossScaled = BigInt(item.unitPriceKopecks) * BigInt(scaledQty);
				const grossRounded = (grossScaled + 500_000n) / 1_000_000n;
				const lineDisc = BigInt(item.lineDiscountKopecks ?? 0);
				const lineNet = grossRounded > lineDisc ? grossRounded - lineDisc : 0n;
				return {
					lineId: item.lineId ?? `item-${idx + 1}`,
					name: item.name,
					unitPriceKopecks: lineNet,
					quantity: 1n,
					fractionalQuantity: item.quantity,
					originalUnitPriceKopecks: BigInt(item.unitPriceKopecks),
					...(item.allowCheckDiscount !== undefined
						? { allowCheckDiscount: item.allowCheckDiscount }
						: {}),
					vatRate: item.vatRate,
					...(item.isMedicalArt149 !== undefined
						? { isMedicalArt149: item.isMedicalArt149 }
						: {}),
					...(item.paymentSubject ? { paymentSubject: item.paymentSubject } : {}),
					...(item.paymentMethod ? { paymentMethod: item.paymentMethod } : {}),
					...(item.measure ? { measure: item.measure } : {}),
					...(item.markingCode !== undefined
						? { markingCode: item.markingCode }
						: {}),
				};
			});

			try {
				const result = await dispatchCloudKktReceiptWithTxSplit(
					txRunner,
					{
						organizationId,
						providerCode: body.provider,
						visitId: body.visitId,
						paymentId: body.paymentId,
						receiptInput: {
							organizationId,
							externalRequestId: body.externalRequestId ?? idempotencyKey,
							operationType: body.operationType,
							...(body.taxSystem ? { taxSystem: body.taxSystem } : {}),
							...(body.companyInn ? { companyInn: body.companyInn } : {}),
							...(body.companyEmail ? { companyEmail: body.companyEmail } : {}),
							...(body.paymentAddress
								? { paymentAddress: body.paymentAddress }
								: {}),
							...(body.paymentPlace ? { paymentPlace: body.paymentPlace } : {}),
							...(body.cashierName ? { cashierName: body.cashierName } : {}),
							...(body.cashierInn ? { cashierInn: body.cashierInn } : {}),
							customerContact: body.customerContact,
							...(body.customerName ? { customerName: body.customerName } : {}),
							...(body.customerInn ? { customerInn: body.customerInn } : {}),
							...(body.globalDiscountKopecks !== undefined
								? { globalDiscountKopecks: BigInt(body.globalDiscountKopecks) }
								: {}),
							...(body.loyaltyBonusKopecks !== undefined
								? { loyaltyBonusKopecks: BigInt(body.loyaltyBonusKopecks) }
								: {}),
							...(body.partialPaymentTargetKopecks !== undefined
								? {
										partialPaymentTargetKopecks: BigInt(
											body.partialPaymentTargetKopecks,
										),
									}
								: {}),
							...(body.callbackUrl ? { callbackUrl: body.callbackUrl } : {}),
							...(body.additionalAttribute1192
								? { additionalAttribute1192: body.additionalAttribute1192 }
								: {}),
							tenders: {
								cashKopecks: BigInt(body.tenders.cashKopecks),
								cardKopecks: BigInt(body.tenders.cardKopecks),
								sbpKopecks: BigInt(body.tenders.sbpKopecks),
								advanceKopecks: BigInt(body.tenders.advanceKopecks),
								creditKopecks: BigInt(body.tenders.creditKopecks),
							},
							items,
						},
					},
					deps.serviceDeps,
				);

				const totalSer = serializeBigIntKopecks(result.dispatch.totalNetKopecks);
				const art149Ser = serializeBigIntKopecks(
					result.dispatch.withoutVatArt149Kopecks,
				);

				return reply.status(result.deduplicated ? 200 : 201).send({
					success: result.dispatch.success,
					deduplicated: result.deduplicated,
					queueId: result.queueId,
					providerCode: result.dispatch.providerCode,
					status: result.dispatch.status,
					externalRequestId: result.dispatch.externalRequestId,
					providerReceiptId: result.dispatch.providerReceiptId ?? null,
					fnSerial: result.dispatch.fnSerial ?? null,
					fiscalDocumentNumber: result.dispatch.fiscalDocumentNumber ?? null,
					fiscalSign: result.dispatch.fiscalSign ?? null,
					receiptIssuedAt: result.dispatch.receiptIssuedAt,
					totalNetKopecks: totalSer.numberValue ?? totalSer.stringValue,
					totalNetKopecksString: totalSer.stringValue,
					totalNetRubString: totalSer.rubString,
					withoutVatArt149Kopecks:
						art149Ser.numberValue ?? art149Ser.stringValue,
					withoutVatArt149KopecksString: art149Ser.stringValue,
					vatTotals: result.dispatch.vatTotals.map((vt) => ({
						vatRate: vt.vatRate,
						tag1199: vt.tag1199_vatRateCode,
						baseKopecksString: vt.tag1119_taxableBaseKopecks.toString(10),
						vatKopecksString: vt.tag1120_vatAmountKopecks.toString(10),
					})),
					errorCode: result.dispatch.errorCode ?? null,
					errorMessage: result.dispatch.errorMessage ?? null,
				});
			} catch (err: unknown) {
				if (err instanceof CloudKktGatewayError) {
					return reply.status(err.statusCode).send({
						error: err.code,
						provider: err.providerCode,
						message: err.message,
					});
				}
				request.log.error(
					{ organizationId, provider: body.provider, err: safeLogError(err) },
					"Failed to dispatch cloud KKT receipt",
				);
				return reply.status(502).send({
					error: "CLOUD_KKT_HTTP_ERROR",
					message: publicApiErrorMessage(err, 502),
				});
			}
		},
	});

	defineStreamRoute(app, {
		method: "GET",
		path: "/api/fiscal/cloud/:provider/status/:providerReceiptId",
		permission: CASHBOX_READ_PERMISSION,
		authOptions: CLOUD_KKT_AUTH_OPTIONS,
		paramsSchema: receiptStatusParamsSchema,
		handler: async ({ organizationId, params, runReadTx, request, reply }) => {
			const txRunner = deps.txRunnerFactory
				? deps.txRunnerFactory(organizationId)
				: { runReadTx };

			try {
				const context = await txRunner.runReadTx((tx) =>
					loadClinicCloudKktContextInTx(tx, organizationId, params.provider, {
						transport: deps.serviceDeps?.transport,
						clinicId: deps.serviceDeps?.clinicId,
						workstationId: deps.serviceDeps?.workstationId,
						userId: deps.serviceDeps?.userId,
						allowEnvFallback: deps.serviceDeps?.allowEnvFallback,
					}),
				);
				const factory = deps.serviceDeps?.adapterFactory ?? createCloudKktAdapter;
				const adapter = factory(
					context.providerConfig,
					deps.serviceDeps?.transport,
				);
				const status = await adapter.getReceiptStatus(params.providerReceiptId);
				return reply.status(200).send({
					success: true,
					...status,
				});
			} catch (err: unknown) {
				if (err instanceof CloudKktGatewayError) {
					return reply.status(err.statusCode).send({
						error: err.code,
						provider: err.providerCode,
						message: err.message,
					});
				}
				request.log.error(
					{ organizationId, provider: params.provider, err: safeLogError(err) },
					"Failed to query cloud KKT receipt status",
				);
				return reply.status(502).send({
					error: "CLOUD_KKT_HTTP_ERROR",
					message: publicApiErrorMessage(err, 502),
				});
			}
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/fiscal/cloud/:provider/probe",
		permission: "settings.write",
		authOptions: CLOUD_KKT_AUTH_OPTIONS,
		paramsSchema: providerParamSchema,
		handler: async ({ organizationId, params, runReadTx, request, reply }) => {
			const txRunner = deps.txRunnerFactory
				? deps.txRunnerFactory(organizationId)
				: { runReadTx };

			try {
				const context = await txRunner.runReadTx((tx) =>
					loadClinicCloudKktContextInTx(tx, organizationId, params.provider, {
						transport: deps.serviceDeps?.transport,
						clinicId: deps.serviceDeps?.clinicId,
						workstationId: deps.serviceDeps?.workstationId,
						userId: deps.serviceDeps?.userId,
						allowEnvFallback: deps.serviceDeps?.allowEnvFallback,
					}),
				);
				const factory = deps.serviceDeps?.adapterFactory ?? createCloudKktAdapter;
				const adapter = factory(
					context.providerConfig,
					deps.serviceDeps?.transport,
				);
				const probe = await adapter.healthProbe();
				return reply.status(200).send(probe);
			} catch (err: unknown) {
				if (err instanceof CloudKktGatewayError) {
					return reply.status(err.statusCode).send({
						providerCode: params.provider,
						ok: false,
						latencyMs: 0,
						humanMessageRu: err.message,
						errorCode: err.code,
					});
				}
				request.log.warn(
					{ organizationId, provider: params.provider, err: safeLogError(err) },
					"Cloud KKT healthProbe error",
				);
				return reply.status(502).send({
					providerCode: params.provider,
					ok: false,
					latencyMs: 0,
					humanMessageRu: "Ошибка проверки подключения облачной ККТ.",
					errorCode: "CLOUD_KKT_HTTP_ERROR",
				});
			}
		},
	});

	await app.register(async (webhookScope) => {
		webhookScope.addHook("preParsing", async (request, _reply, payload) => {
			const chunks: Buffer[] = [];
			let totalBytes = 0;
			for await (const chunk of payload) {
				const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
				totalBytes += buf.byteLength;
				if (totalBytes > MAX_WEBHOOK_BODY_BYTES) {
					throw Object.assign(
						new Error("Тело webhook-уведомления облачной ККТ превышает лимит 1 МБ."),
						{ statusCode: 413, code: "FST_ERR_CTP_BODY_TOO_LARGE" },
					);
				}
				chunks.push(buf);
			}
			const rawBuf = Buffer.concat(chunks, totalBytes);
			rawWebhookBuffers.set(request, rawBuf);
			return Readable.from(rawBuf);
		});

		defineWebhookRoute(webhookScope, {
			method: "POST",
			path: "/api/fiscal/cloud/webhooks/:provider",
			paramsSchema: providerParamSchema,
			querySchema: webhookQuerySchema,
			handler: async ({
				params,
				query,
				runTenantReadTx,
				runTenantWriteTx,
				request,
				reply,
			}) => {
				const rawBodyBuffer = extractRawBodyBuffer(request);
				const parsedBody = toParsedWebhookBody(request.body, rawBodyBuffer);
				const organizationId = resolveWebhookOrganizationId(
					query.organizationId,
					parsedBody,
				);
				if (!organizationId) {
					return reply.status(400).send({
						error: "OrganizationIdRequired",
						message:
							"Не указан organizationId в параметрах запроса или теле webhook-уведомления облачной ККТ.",
					});
				}

				const customRunner = deps.txRunnerFactory
					? deps.txRunnerFactory(organizationId)
					: null;
				const runRead =
					customRunner?.runReadTx ??
					(<T>(fn: Parameters<typeof runTenantReadTx<T>>[1]) =>
						runTenantReadTx(organizationId, fn));
				const runWrite =
					customRunner?.runWriteTx ??
					(<T>(fn: Parameters<typeof runTenantWriteTx<T>>[1]) =>
						runTenantWriteTx(organizationId, fn));

				try {
					const context = await runRead((tx) =>
						loadClinicCloudKktContextInTx(tx, organizationId, params.provider, {
							transport: deps.serviceDeps?.transport,
							clinicId: deps.serviceDeps?.clinicId,
							workstationId: deps.serviceDeps?.workstationId,
							userId: deps.serviceDeps?.userId,
							allowEnvFallback: deps.serviceDeps?.allowEnvFallback,
						}),
					);
					const factory =
						deps.serviceDeps?.adapterFactory ?? createCloudKktAdapter;
					const adapter = factory(
						context.providerConfig,
						deps.serviceDeps?.transport,
					);

					if (!adapter.verifyWebhook) {
						return reply.status(400).send({
							error: "WebhookNotSupported",
							message: `Провайдер ${params.provider} не поддерживает webhook-подпись.`,
						});
					}

					const event = adapter.verifyWebhook({
						rawBodyBuffer,
						parsedBody,
						headers: request.headers,
					});
					const effectiveStatus: "printed" | "pending" | "failed" =
						event.status === "failed"
							? "failed"
							: event.status === "printed" && hasCompleteFiscalTriplet(event)
								? "printed"
								: "pending";

					const externalRequestId = event.externalRequestId;
					if (externalRequestId) {
						await runWrite(async (tx) => {
							const [existing] = await tx
								.select()
								.from(fiscalReceiptQueue)
								.where(
									and(
										eq(fiscalReceiptQueue.organizationId, organizationId),
										eq(fiscalReceiptQueue.externalRequestId, externalRequestId),
									),
								)
								.orderBy(asc(fiscalReceiptQueue.id))
								.for("update")
								.limit(1);

							if (!existing) {
								return;
							}
							if (existing.status === "printed" && effectiveStatus !== "printed") {
								return;
							}

							const prevPayload = isPlainRecord(existing.payloadJson)
								? existing.payloadJson
								: {};
							const mergedPayload: Record<string, unknown> = {
								...prevPayload,
								providerReceiptId: event.providerReceiptId,
								...(event.fnSerial !== undefined ? { fnSerial: event.fnSerial } : {}),
								...(event.fiscalDocumentNumber !== undefined
									? { fiscalDocumentNumber: event.fiscalDocumentNumber }
									: {}),
								...(event.fiscalSign !== undefined ? { fiscalSign: event.fiscalSign } : {}),
							};
							const parsedIssuedAt = event.issuedAtIso ? new Date(event.issuedAtIso) : null;
							const nextPrintedAt =
								effectiveStatus === "printed"
									? existing.printedAt ??
										(parsedIssuedAt && !Number.isNaN(parsedIssuedAt.getTime())
											? parsedIssuedAt
											: new Date())
									: existing.printedAt;
							const nextQueueStatus =
								effectiveStatus === "printed"
									? "printed"
									: effectiveStatus === "failed"
										? "failed"
										: "pending_print";

							await tx
								.update(fiscalReceiptQueue)
								.set({
									status: nextQueueStatus,
									printedAt: nextPrintedAt,
									payloadJson: mergedPayload,
									updatedAt: new Date(),
								})
								.where(
									and(
										eq(fiscalReceiptQueue.organizationId, organizationId),
										eq(fiscalReceiptQueue.externalRequestId, externalRequestId),
									),
								);

							if (effectiveStatus === "printed" && existing.paymentId) {
								const [payment] = await tx
									.select({
										id: payments.id,
										fiscalReceiptNumber: payments.fiscalReceiptNumber,
										fiscalReceiptIssuedAt: payments.fiscalReceiptIssuedAt,
										fiscalReceipt: payments.fiscalReceipt,
									})
									.from(payments)
									.where(
										and(
											eq(payments.organizationId, organizationId),
											eq(payments.id, existing.paymentId),
										),
									)
									.for("update")
									.limit(1);

								if (payment) {
									const prevFiscal = isPlainRecord(payment.fiscalReceipt)
										? payment.fiscalReceipt
										: {};
									const alreadyStampedSame =
										prevFiscal.fd === event.fiscalDocumentNumber &&
										prevFiscal.fpd === event.fiscalSign &&
										prevFiscal.fn === event.fnSerial &&
										Boolean(payment.fiscalReceiptNumber);
									if (!alreadyStampedSame) {
										const issuedAtStr = nextPrintedAt
											? nextPrintedAt.toISOString()
											: new Date().toISOString();
										await tx
											.update(payments)
											.set({
												fiscalReceiptNumber:
													payment.fiscalReceiptNumber ??
													event.fiscalDocumentNumber ??
													null,
												fiscalReceiptIssuedAt:
													payment.fiscalReceiptIssuedAt ?? issuedAtStr,
												fiscalReceipt: {
													...prevFiscal,
													fn: event.fnSerial,
													fd: event.fiscalDocumentNumber,
													fpd: event.fiscalSign,
													provider: event.providerCode,
													providerReceiptId: event.providerReceiptId,
												},
												updatedAt: new Date(),
											})
											.where(
												and(
													eq(payments.organizationId, organizationId),
													eq(payments.id, payment.id),
												),
											);
									}
								}
							}
						});
					}

					return reply.status(200).send({
						received: true,
						providerCode: event.providerCode,
						providerReceiptId: event.providerReceiptId,
						externalRequestId: event.externalRequestId ?? null,
						status: effectiveStatus,
						fnSerial: event.fnSerial ?? null,
						fiscalDocumentNumber: event.fiscalDocumentNumber ?? null,
						fiscalSign: event.fiscalSign ?? null,
						issuedAtIso: event.issuedAtIso,
					});
				} catch (err: unknown) {
					if (err instanceof CloudKktGatewayError) {
						return reply.status(err.statusCode).send({
							error: err.code,
							provider: err.providerCode,
							message: err.message,
						});
					}
					request.log.error(
						{ organizationId, provider: params.provider, err: safeLogError(err) },
						"Cloud KKT webhook processing error",
					);
					return reply.status(500).send({
						error: "CLOUD_KKT_WEBHOOK_ERROR",
						message: publicApiErrorMessage(err, 500),
					});
				}
			},
		});
	});
}

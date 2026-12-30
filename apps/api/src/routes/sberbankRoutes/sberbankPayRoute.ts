import { and, desc, eq, inArray, ne, notLike } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { defineStreamRoute } from "../../core/routeFactories.js";
import { CASHBOX_WRITE_PERMISSION } from "../../security/cashboxAccessGuard.js";
import { getApiContainerForFastify } from "../../di/createApiContainer.js";
import type { DenteApiContainer } from "../../di/types.js";
import {
	generatedDocuments,
	patientInvoices,
	patients,
	sberbankTransactions,
	visits,
} from "../../db/schema.js";
import { isValidUuid } from "../../plugins/idempotencyModules/idempotencyHeaderParser.js";
import {
	AcquiringConfigError,
	loadSberbankEcomAdapterForOrganization,
	SberbankEcomConfigError,
} from "../../services/acquiring/index.js";
import { resolveAcquiringOrderFiscalContextInTx } from "./fiscalTaxation.js";
import {
	acquireSberTxAdvisoryLock,
	resolveSberReturnUrl,
} from "./sberbankUtils.js";
import { sberbankPayBodySchema, sberbankPayFastifySchema } from "./types.js";

export interface SberbankPayGatewayClient {
	registerOrder(
		orderNumber: string,
		amountKopecks: number,
		returnUrl: string,
	): Promise<{
		orderId?: string | undefined;
		formUrl?: string | undefined;
		errorMessage?: string | undefined;
	}>;
}

export interface RegisterSberbankPayRouteOptions {
	createClient?: (() => SberbankPayGatewayClient) | undefined;
	container?: DenteApiContainer | undefined;
}

export async function registerSberbankPayRoute(
	app: FastifyInstance,
	options?: RegisterSberbankPayRouteOptions,
): Promise<void> {
	const container = options?.container ?? getApiContainerForFastify(app);
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/sberbank/pay",
		permission: CASHBOX_WRITE_PERMISSION,
		authOptions: { requireStaffToken: true },
		schema: sberbankPayFastifySchema.schema,
		handler: async ({ organizationId, runReadTx, runWriteTx, request, reply }) => {
			if (!organizationId) {
				return reply.status(401).send({ error: "AuthRequired", message: "Требуется авторизация." });
			}
			const parsed = sberbankPayBodySchema.safeParse(request.body);
			if (!parsed.success) {
				return reply.status(400).send({
					error: "ValidationError",
					message: "Некорректные параметры платежа.",
					details: parsed.error.issues,
				});
			}

			const rawIdempotencyKey =
				(typeof request.headers["idempotency-key"] === "string"
					? request.headers["idempotency-key"]
					: undefined) ||
				(typeof request.headers["x-idempotency-key"] === "string"
					? request.headers["x-idempotency-key"]
					: undefined);
			const idempotencyKey = rawIdempotencyKey?.trim();

			if (!idempotencyKey || !isValidUuid(idempotencyKey)) {
				return reply.status(400).send({
					error: "IdempotencyKeyRequired",
					message:
						"Заголовок Idempotency-Key (корректный UUID) обязателен для инициализации оплаты.",
				});
			}
			reply.header("Idempotency-Key", idempotencyKey);
			reply.header("X-Idempotency-Key", idempotencyKey);

			const { patientId, amountKopecks, visitId, documentId, invoiceId } = parsed.data;

			const returnUrl = resolveSberReturnUrl(
				typeof request.headers.origin === "string" ? request.headers.origin : undefined,
				container
					? { allowLocalhostFallback: container.policies.allowSberLocalhostReturnUrl }
					: undefined,
			);
			if (!returnUrl) {
				request.log.error("Sberbank payment returnUrl (APP_URL / Origin) is not configured");
				return reply.status(500).send({
					error: "ReturnUrlNotConfigured",
					message: "Не настроен безопасный адрес возврата для платёжной формы.",
				});
			}

			// Validate patient and linked clinical/billing entities + load fiscal context BEFORE contacting external acquiring gateway
			const preflight = await runReadTx(async (tx) => {
				const [patient] = await tx
					.select({ id: patients.id })
					.from(patients)
					.where(and(eq(patients.id, patientId), eq(patients.organizationId, organizationId)))
					.limit(1);
				if (!patient) {
					return {
						ok: false as const,
						status: 404 as const,
						error: "PatientNotFound",
						message: "Пациент не найден в вашей клинике.",
					};
				}

				let resolvedClinicId: string | null = null;
				if (invoiceId) {
					const [inv] = await tx
						.select({
							id: patientInvoices.id,
							patientId: patientInvoices.patientId,
							clinicId: patientInvoices.clinicId,
							status: patientInvoices.status,
						})
						.from(patientInvoices)
						.where(
							and(
								eq(patientInvoices.id, invoiceId),
								eq(patientInvoices.organizationId, organizationId),
							),
						)
						.limit(1);
					if (!inv || inv.patientId !== patientId) {
						return {
							ok: false as const,
							status: 404 as const,
							error: "InvoiceNotFound",
							message: "Счёт не найден или принадлежит другому пациенту.",
						};
					}
					if (
						inv.status === "paid" ||
						inv.status === "refunded" ||
						inv.status === "voided" ||
						inv.status === "cancelled"
					) {
						return {
							ok: false as const,
							status: 409 as const,
							error: "InvoiceAlreadyPaid",
							message: "Счёт уже оплачен или аннулирован.",
						};
					}
					const [existingOpenCardTx] = await tx
						.select({ orderId: sberbankTransactions.orderId })
						.from(sberbankTransactions)
						.where(
							and(
								eq(sberbankTransactions.organizationId, organizationId),
								eq(sberbankTransactions.patientId, patientId),
								eq(sberbankTransactions.invoiceId, inv.id),
								inArray(sberbankTransactions.status, [
									"WAITING_FOR_CARD",
									"pending",
								]),
								eq(
									sberbankTransactions.amountKopecks,
									BigInt(amountKopecks),
								),
								notLike(sberbankTransactions.orderId, "SBPA%"),
								ne(sberbankTransactions.orderId, idempotencyKey),
							),
						)
						.orderBy(desc(sberbankTransactions.createdAt))
						.limit(1);
					if (existingOpenCardTx) {
						return {
							ok: false as const,
							status: 409 as const,
							error: "CardOrderAlreadyPending",
							message:
								"Ссылка на оплату картой для этого счёта уже создана. Завершите оплату по открытой ссылке или проверьте её статус.",
							orderId: existingOpenCardTx.orderId,
						};
					}
					resolvedClinicId = inv.clinicId ?? null;
				}

				if (documentId) {
					const [doc] = await tx
						.select({ id: generatedDocuments.id, patientId: generatedDocuments.patientId })
						.from(generatedDocuments)
						.where(
							and(
								eq(generatedDocuments.id, documentId),
								eq(generatedDocuments.organizationId, organizationId),
							),
						)
						.limit(1);
					if (!doc || doc.patientId !== patientId) {
						return {
							ok: false as const,
							status: 404 as const,
							error: "DocumentNotFound",
							message: "Документ не найден или принадлежит другому пациенту.",
						};
					}
				}

				if (visitId) {
					const [visit] = await tx
						.select({ id: visits.id, patientId: visits.patientId })
						.from(visits)
						.where(and(eq(visits.id, visitId), eq(visits.organizationId, organizationId)))
						.limit(1);
					if (!visit || visit.patientId !== patientId) {
						return {
							ok: false as const,
							status: 404 as const,
							error: "VisitNotFound",
							message: "Приём не найден или принадлежит другому пациенту.",
						};
					}
				}

				const fiscalCtx = await resolveAcquiringOrderFiscalContextInTx(tx, {
					organizationId,
					clinicId: resolvedClinicId,
					invoiceId: invoiceId ?? null,
					patientId,
					amountKopecks: BigInt(amountKopecks),
				});
				if (!fiscalCtx.ok) {
					return {
						ok: false as const,
						status: fiscalCtx.status,
						error: fiscalCtx.error,
						message: fiscalCtx.message,
					};
				}

				return { ok: true as const, fiscalCtx };
			});

			if (!preflight.ok) {
				return reply.status(preflight.status).send({
					error: preflight.error,
					message: preflight.message,
					...("orderId" in preflight && preflight.orderId
						? { orderId: preflight.orderId }
						: {}),
				});
			}

			let client: SberbankPayGatewayClient;
			try {
				if (options?.createClient) {
					client = options.createClient();
				} else {
					const adapter = await loadSberbankEcomAdapterForOrganization(organizationId);
					const { fiscalCtx } = preflight;
					client = {
						registerOrder: async (ordNum, amtKop, retUrl) => {
							const created = await adapter.createPaymentLink({
								organizationId,
								patientId,
								...(invoiceId ? { invoiceId } : {}),
								idempotencyKeyUuidV7: idempotencyKey,
								orderNumber: ordNum,
								amountKopecks: BigInt(amtKop),
								currencyCode: fiscalCtx.currencyCode,
								fiscalizationOwner: fiscalCtx.fiscalizationOwner,
								taxSystem: fiscalCtx.taxSystem,
								description: `Оплата заказа ${ordNum}`,
								returnUrl: retUrl,
								receiptLines: fiscalCtx.receiptLines,
								...(fiscalCtx.customerEmail
									? { customerEmail: fiscalCtx.customerEmail }
									: {}),
								...(fiscalCtx.customerPhone
									? { customerPhone: fiscalCtx.customerPhone }
									: {}),
							});
							return {
								orderId: created.providerPaymentId,
								formUrl: created.confirmationUrl,
							};
						},
					};
				}
			} catch (error) {
				if (
					error instanceof AcquiringConfigError ||
					error instanceof SberbankEcomConfigError
				) {
					request.log.warn(
						{ organizationId },
						"Sberbank gateway credentials are not configured for organization",
					);
					return reply.status(501).send({
						error: "PaymentGatewayNotConfigured",
						message:
							"Платёжный шлюз Сбербанка не настроен в настройках клиники.",
					});
				}
				throw error;
			}

			const orderNumber = idempotencyKey;

			try {
				const res = await client.registerOrder(orderNumber, amountKopecks, returnUrl);

				if (!res.orderId || !res.formUrl) {
					request.log.warn(
						{ organizationId, orderNumber, gatewayError: res.errorMessage },
						"Sberbank registerOrder returned incomplete response",
					);
					return reply.status(500).send({
						error: "SberbankError",
						message:
							"Ошибка регистрации заказа в платёжном шлюзе Сбербанка.",
					});
				}

				const sberbankOrderId = res.orderId;
				await runWriteTx(async (tx) => {
					await acquireSberTxAdvisoryLock(tx, organizationId, sberbankOrderId);
					await tx
						.insert(sberbankTransactions)
						.values({
							organizationId,
							patientId,
							visitId: visitId || null,
							documentId: documentId || null,
							invoiceId: invoiceId || null,
							orderId: sberbankOrderId,
							amountKopecks: BigInt(amountKopecks),
							status: "pending",
						})
						.onConflictDoNothing({
							target: [
								sberbankTransactions.organizationId,
								sberbankTransactions.orderId,
							],
						});
				});

				return { success: true, orderId: res.orderId, formUrl: res.formUrl };
			} catch (error) {
				request.log.error(
					{ err: error, organizationId, orderNumber },
					"Sberbank registerOrder failed",
				);
				return reply.status(500).send({
					error: "SberbankError",
					message:
						"Не удалось зарегистрировать заказ в платёжном шлюзе Сбербанка.",
				});
			}
		},
	});
}

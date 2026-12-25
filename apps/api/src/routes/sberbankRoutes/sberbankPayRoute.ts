import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { defineStreamRoute } from "../../core/routeFactories.js";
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
	SberbankClient,
	SberbankNotConfiguredError,
} from "../../services/sberbankClient.js";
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
		permission: "finance.write",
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

			// Validate patient and linked clinical/billing entities BEFORE contacting external acquiring gateway
			const preflightError = await runReadTx(async (tx) => {
				const [patient] = await tx
					.select({ id: patients.id })
					.from(patients)
					.where(and(eq(patients.id, patientId), eq(patients.organizationId, organizationId)))
					.limit(1);
				if (!patient) {
					return {
						status: 404 as const,
						error: "PatientNotFound",
						message: "Пациент не найден в вашей клинике.",
					};
				}

				if (invoiceId) {
					const [inv] = await tx
						.select({
							id: patientInvoices.id,
							patientId: patientInvoices.patientId,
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
							status: 409 as const,
							error: "InvoiceAlreadyPaid",
							message: "Счёт уже оплачен или аннулирован.",
						};
					}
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
							status: 404 as const,
							error: "VisitNotFound",
							message: "Приём не найден или принадлежит другому пациенту.",
						};
					}
				}

				return null;
			});

			if (preflightError) {
				return reply.status(preflightError.status).send({
					error: preflightError.error,
					message: preflightError.message,
				});
			}

			let client: SberbankPayGatewayClient;
			try {
				client = options?.createClient
					? options.createClient()
					: await SberbankClient.forOrganization(organizationId);
			} catch (error) {
				if (error instanceof SberbankNotConfiguredError) {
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

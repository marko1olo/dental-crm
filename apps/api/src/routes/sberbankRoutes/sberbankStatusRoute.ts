import type { FastifyInstance } from "fastify";
import { defineStreamRoute } from "../../core/routeFactories.js";
import { CASHBOX_WRITE_PERMISSION } from "../../security/cashboxAccessGuard.js";
import {
	AcquiringConfigError,
	loadSberbankEcomAdapterForOrganization,
	SberbankEcomConfigError,
} from "../../services/acquiring/index.js";
import {
	findUniqueSberbankTxInTenant,
	mapSberbankOrderStatus,
} from "./sberbankUtils.js";
import { sberbankStatusFastifySchema, sberbankStatusParamsSchema } from "./types.js";

export interface SberbankStatusGatewayClient {
	getOrderStatusExtended(orderId: string): Promise<{
		orderStatus?: number | undefined;
	}>;
}

export interface RegisterSberbankStatusRouteOptions {
	createClient?: (() => SberbankStatusGatewayClient) | undefined;
}

export async function registerSberbankStatusRoutes(
	app: FastifyInstance,
	options?: RegisterSberbankStatusRouteOptions,
): Promise<void> {
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/sberbank/status/:orderId",
		permission: CASHBOX_WRITE_PERMISSION,
		authOptions: { requireStaffToken: true },
		schema: sberbankStatusFastifySchema.schema,
		handler: async ({ organizationId, runReadTx, request, reply }) => {
			if (!organizationId) {
				return reply.status(401).send({ error: "AuthRequired", message: "Требуется авторизация." });
			}
			const orgId = organizationId;
			const paramsParsed = sberbankStatusParamsSchema.safeParse(request.params);
			if (!paramsParsed.success) {
				return reply.status(400).send({
					error: "ValidationError",
					message: "Некорректный идентификатор заказа.",
					details: paramsParsed.error.issues,
				});
			}
			const { orderId } = paramsParsed.data;

			const lookup = await runReadTx(async (tx) => {
				return findUniqueSberbankTxInTenant(tx, orgId, orderId, false);
			});

			if (lookup.kind === "ambiguous") {
				return reply.status(409).send({
					error: "AmbiguousOrderId",
					message: "Обнаружено несколько транзакций с одинаковым orderId.",
				});
			}
			if (lookup.kind === "not_found") {
				return reply.status(404).send({
					error: "TransactionNotFound",
					message: "Транзакция оплаты Сбербанк не найдена.",
				});
			}

			let client: SberbankStatusGatewayClient;
			try {
				if (options?.createClient) {
					client = options.createClient();
				} else {
					const adapter = await loadSberbankEcomAdapterForOrganization(orgId);
					client = {
						getOrderStatusExtended: async (ordId) => {
							const st = await adapter.checkPaymentStatus({
								organizationId: orgId,
								providerPaymentId: ordId,
							});
							const numeric = Number.parseInt(st.rawStatus ?? "", 10);
							return {
								orderStatus: Number.isFinite(numeric) ? numeric : undefined,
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
						{ organizationId: orgId, orderId },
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

			try {
				const sberStatus = await client.getOrderStatusExtended(orderId);
				const mappedStatus = mapSberbankOrderStatus(sberStatus.orderStatus);

				return {
					success: true,
					status: mappedStatus,
					recordedStatus: lookup.txRow.status,
					amount: Number(lookup.txRow.amountKopecks),
				};
			} catch (error) {
				request.log.error(
					{ err: error, organizationId: orgId, orderId },
					"Sberbank status lookup failed",
				);
				return reply.status(500).send({
					error: "SberbankError",
					message:
						"Не удалось получить статус заказа в платёжном шлюзе Сбербанка.",
				});
			}
		},
	});
	// 0-caller POST /api/sberbank/status/:orderId removed (callbacks are processed via /api/payments/sberbank/*/webhook).
}

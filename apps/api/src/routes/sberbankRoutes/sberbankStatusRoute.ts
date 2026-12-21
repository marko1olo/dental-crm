import type { FastifyInstance } from "fastify";
import { defineStreamRoute } from "../../core/routeFactories.js";
import { SberbankClient } from "../../services/sberbankClient.js";
import {
	findUniqueSberbankTxInTenant,
	mapSberbankOrderStatus,
} from "./sberbankUtils.js";
import { sberbankStatusFastifySchema, sberbankStatusParamsSchema } from "./types.js";

export async function registerSberbankStatusRoutes(app: FastifyInstance): Promise<void> {
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/sberbank/status/:orderId",
		permission: "finance.write",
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

			let client: SberbankClient;
			try {
				client = await SberbankClient.forOrganization(orgId);
			} catch {
				return reply.status(501).send({
					error: "PaymentGatewayNotConfigured",
					message:
						"Платёжный шлюз Сбербанка не подключён: интеграция отсутствует в сборке.",
				});
			}

			try {
				const sberStatus = await client.getOrderStatusExtended(orderId);
				const mappedStatus = mapSberbankOrderStatus(sberStatus.orderStatus);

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

				return {
					success: true,
					status: mappedStatus,
					recordedStatus: lookup.txRow.status,
					amount: Number(lookup.txRow.amountKopecks),
				};
			} catch (error) {
				return reply.status(500).send({
					error: "SberbankError",
					message: error instanceof Error ? error.message : "Неизвестная ошибка",
				});
			}
		},
	});
	// 0-caller POST /api/sberbank/status/:orderId removed (callbacks are processed via /api/payments/sberbank/*/webhook).
}

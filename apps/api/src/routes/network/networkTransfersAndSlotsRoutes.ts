import {
	createCrossOrgEmrConsentBodySchema,
	createStockTransferBodySchema,
	crossOrgConsentIdParamSchema,
	dispatchStockTransferBodySchema,
	listStockTransfersQuerySchema,
	networkAvailableSlotsQuerySchema,
	receiveStockTransferBodySchema,
	stockTransferIdParamSchema,
	upsertFranchiseLinkBodySchema,
} from "@dental/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineTenantMutation, defineTenantQuery } from "../../core/routeFactories.js";
import {
	createCrossOrgEmrConsentInTx,
	createStockTransferInTx,
	dispatchStockTransferInTx,
	findNetworkAvailableSlotsInTx,
	getStockTransferByIdInTx,
	listCrossOrgEmrConsentsInTx,
	listFranchiseLinksInTx,
	listStockTransfersInTx,
	receiveStockTransferInTx,
	revokeCrossOrgEmrConsentInTx,
	upsertFranchiseLinkInTx,
} from "../../services/network/index.js";
import { handleNetworkRouteError } from "./networkRouteErrors.js";

const crossOrgEmrConsentsListQuerySchema = z
	.object({
		patientId: z.string().uuid().optional(),
	})
	.strict();

export async function registerNetworkTransfersAndSlotsRoutes(
	app: FastifyInstance,
): Promise<void> {
	// 1. Список межфилиальных перемещений склада (keyset)
	defineTenantQuery(app, {
		path: "/api/network/stock-transfers",
		permission: "inventory.read",
		querySchema: listStockTransfersQuerySchema,
		handler: async ({ tx, organizationId, query, reply }) => {
			try {
				return await listStockTransfersInTx(tx, {
					organizationId,
					status: query.status,
					clinicId: query.clinicId,
					afterCursor: query.afterCursor,
					limit: query.limit,
				});
			} catch (err) {
				if (handleNetworkRouteError(err, reply)) return;
				throw err;
			}
		},
	});

	// 2. Карточка межфилиального перемещения с позициями и сериями
	defineTenantQuery(app, {
		path: "/api/network/stock-transfers/:id",
		permission: "inventory.read",
		paramsSchema: stockTransferIdParamSchema,
		handler: async ({ tx, organizationId, params, reply }) => {
			try {
				return await getStockTransferByIdInTx(tx, {
					organizationId,
					transferId: params.id,
				});
			} catch (err) {
				if (handleNetworkRouteError(err, reply)) return;
				throw err;
			}
		},
	});

	// 3. Создание черновика перемещения склада между филиалами
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/network/stock-transfers",
		permission: "inventory.write",
		idempotency: "required_header",
		bodySchema: createStockTransferBodySchema,
		onHandlerError: (err, reply) => handleNetworkRouteError(err, reply),
		handler: async ({ tx, principal, organizationId, body, reply }) => {
			const transfer = await createStockTransferInTx(tx, {
				organizationId,
				actorUserId: principal.userId,
				body,
			});
			return reply.code(201).send(transfer);
		},
	});

	// 4. Фаза 1 перемещения: отгрузка со склада-отправителя по FEFO (ORDER BY id ASC FOR UPDATE)
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/network/stock-transfers/:id/dispatch",
		permission: "inventory.write",
		idempotency: "required_header",
		paramsSchema: stockTransferIdParamSchema,
		bodySchema: dispatchStockTransferBodySchema,
		onHandlerError: (err, reply) => handleNetworkRouteError(err, reply),
		handler: async ({ tx, principal, organizationId, params, body }) => {
			return dispatchStockTransferInTx(tx, {
				organizationId,
				actorUserId: principal.userId,
				transferId: params.id,
				notes: body.notes,
			});
		},
	});

	// 5. Фаза 2 перемещения: приёмка в филиале-получателе (с фиксацией discrepancy при недостаче)
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/network/stock-transfers/:id/receive",
		permission: "inventory.write",
		idempotency: "required_header",
		paramsSchema: stockTransferIdParamSchema,
		bodySchema: receiveStockTransferBodySchema,
		onHandlerError: (err, reply) => handleNetworkRouteError(err, reply),
		handler: async ({ tx, principal, organizationId, params, body }) => {
			return receiveStockTransferInTx(tx, {
				organizationId,
				actorUserId: principal.userId,
				transferId: params.id,
				body,
			});
		},
	});

	// 6. Поиск свободных окон единого колл-центра по филиалам (без врачебной тайны)
	defineTenantQuery(app, {
		path: "/api/network/schedule/available-slots",
		permission: "schedule.read",
		querySchema: networkAvailableSlotsQuerySchema,
		handler: async ({ tx, principal, organizationId, query, reply }) => {
			try {
				return await findNetworkAvailableSlotsInTx(tx, {
					organizationId,
					principalUserId: principal.userId,
					query,
				});
			} catch (err) {
				if (handleNetworkRouteError(err, reply)) return;
				throw err;
			}
		},
	});

	// 7. Связи головной сети и франчайзи (роялти в bps + политика обмена ЭМК)
	defineTenantQuery(app, {
		path: "/api/network/franchise/links",
		permission: "settings.read",
		handler: async ({ tx, organizationId }) => {
			return listFranchiseLinksInTx(tx, { organizationId });
		},
	});

	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/network/franchise/links",
		permission: "settings.write",
		idempotency: "required_header",
		bodySchema: upsertFranchiseLinkBodySchema,
		onHandlerError: (err, reply) => handleNetworkRouteError(err, reply),
		handler: async ({ tx, principal, organizationId, body }) => {
			return upsertFranchiseLinkInTx(tx, {
				organizationId,
				actorUserId: principal.userId,
				franchiseeOrganizationId: body.franchiseeOrganizationId,
				royaltyRateBps: body.royaltyRateBps,
				allowCrossOrgEmrWithConsent: body.allowCrossOrgEmrWithConsent,
				status: body.status,
			});
		},
	});

	// 8. Согласия 152-ФЗ на кросс-юрлицевой обмен ЭМК в рамках франшизы
	defineTenantQuery(app, {
		path: "/api/network/franchise/emr-consents",
		permission: "patients.read",
		querySchema: crossOrgEmrConsentsListQuerySchema,
		handler: async ({ tx, organizationId, query }) => {
			return listCrossOrgEmrConsentsInTx(tx, {
				organizationId,
				patientId: query.patientId,
			});
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/network/franchise/emr-consents",
		permission: "patients.write",
		idempotency: "required_header",
		bodySchema: createCrossOrgEmrConsentBodySchema,
		onHandlerError: (err, reply) => handleNetworkRouteError(err, reply),
		handler: async ({ tx, principal, organizationId, body, reply }) => {
			const consent = await createCrossOrgEmrConsentInTx(tx, {
				organizationId,
				actorUserId: principal.userId,
				targetOrganizationId: body.targetOrganizationId,
				patientId: body.patientId,
				scope: body.scope,
				expiresAt: body.expiresAt,
			});
			return reply.code(201).send(consent);
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/network/franchise/emr-consents/:id/revoke",
		permission: "patients.write",
		idempotency: "required_header",
		paramsSchema: crossOrgConsentIdParamSchema,
		onHandlerError: (err, reply) => handleNetworkRouteError(err, reply),
		handler: async ({ tx, principal, organizationId, params }) => {
			return revokeCrossOrgEmrConsentInTx(tx, {
				organizationId,
				actorUserId: principal.userId,
				consentId: params.id,
			});
		},
	});
}

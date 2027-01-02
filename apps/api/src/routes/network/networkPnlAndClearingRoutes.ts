import {
	advanceTransferBodySchema,
	networkClearingListQuerySchema,
	networkClinicIdParamSchema,
	networkConsolidatedPnlQuerySchema,
	networkPriceOverridesQuerySchema,
	upsertBranchPriceOverridesBodySchema,
} from "@dental/shared";
import type { FastifyInstance } from "fastify";
import { defineTenantMutation, defineTenantQuery } from "../../core/routeFactories.js";
import {
	getNetworkConsolidatedPnlInTx,
	listClearingEntriesInTx,
	listClinicPriceOverridesInTx,
	transferPatientAdvanceInTx,
	upsertClinicPriceOverridesInTx,
} from "../../services/network/index.js";
import { handleNetworkRouteError } from "./networkRouteErrors.js";
import { resolveExecutivePnlWithOverrides } from "../../ai/dentalTools/databaseModules/domainToolGuards.js";
import { FINANCE_CASHBOX_WRITE_PERMISSION } from "../../security/financeWriteGuard.js";
import { fetchRoleMatrixOverrides } from "../../security/permissionsModules/permissionGuards.js";

/*
 * S14-2: executive-роль определяется из SSOT-матрицы прав (isExecutiveRole:
 * право `analytics.pnl` из собственной строки матрицы; алиасы без собственной
 * строки — через гранулярную нормализацию). Прежний хардкод-Set дрейфовал от
 * матрицы при её изменении; теперь источник один — ROLE_PERMISSIONS.
 */

export async function registerNetworkPnlAndClearingRoutes(
	app: FastifyInstance,
): Promise<void> {
	// 1. Консолидированный P&L / ДДС по всей сети филиалов (READ ONLY, без песочницы)
	defineTenantQuery(app, {
		path: "/api/network/branches/pnl-consolidated",
		permission: "analytics.pnl",
		querySchema: networkConsolidatedPnlQuerySchema,
		handler: async ({ tx, principal, organizationId, query, reply }) => {
			const normalizedRole = principal.role.trim().toLowerCase();
			const roleMatrixOverrides = await fetchRoleMatrixOverrides(organizationId, tx);
			if (!resolveExecutivePnlWithOverrides(normalizedRole, roleMatrixOverrides)) {
				return reply.code(403).send({
					error: "PermissionDenied",
					message:
						"Недостаточно прав для просмотра консолидированной финансовой аналитики сети.",
				});
			}

			try {
				return await getNetworkConsolidatedPnlInTx(tx, {
					organizationId,
					query,
				});
			} catch (err) {
				if (handleNetworkRouteError(err, reply)) return;
				throw err;
			}
		},
	});

	// 2. Чтение прейскуранта филиала с COALESCE(override, base) и keyset-пагинацией
	defineTenantQuery(app, {
		path: "/api/network/pricelist/overrides/:clinicId",
		permission: "settings.read",
		paramsSchema: networkClinicIdParamSchema,
		querySchema: networkPriceOverridesQuerySchema,
		handler: async ({ tx, organizationId, params, query, reply }) => {
			const activeOnly =
				query.activeOnly === true || query.activeOnly === "true"
					? true
					: undefined;
			try {
				return await listClinicPriceOverridesInTx(tx, {
					organizationId,
					clinicId: params.clinicId,
					afterId: query.afterId,
					limit: query.limit,
					activeOnly,
				});
			} catch (err) {
				if (handleNetworkRouteError(err, reply)) return;
				throw err;
			}
		},
	});

	// 3. Батч-обновление филиальных оверрайдов прайс-листа (Single-TX Idempotency)
	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/network/pricelist/overrides/:clinicId",
		permission: "settings.write",
		idempotency: "required_header",
		paramsSchema: networkClinicIdParamSchema,
		bodySchema: upsertBranchPriceOverridesBodySchema,
		onHandlerError: (err, reply) => handleNetworkRouteError(err, reply),
		handler: async ({ tx, principal, organizationId, params, body }) => {
			return upsertClinicPriceOverridesInTx(tx, {
				organizationId,
				clinicId: params.clinicId,
				actorUserId: principal.userId,
				items: body.items,
			});
		},
	});

	// 4. Журнал межфилиального клиринга (keyset по (createdAt, id))
	defineTenantQuery(app, {
		path: "/api/network/clearing/entries",
		permission: "finance.read",
		querySchema: networkClearingListQuerySchema,
		handler: async ({ tx, organizationId, query, reply }) => {
			try {
				return await listClearingEntriesInTx(tx, {
					organizationId,
					clinicId: query.clinicId,
					patientId: query.patientId,
					kind: query.kind,
					afterCursor: query.afterCursor,
					limit: query.limit,
				});
			} catch (err) {
				if (handleNetworkRouteError(err, reply)) return;
				throw err;
			}
		},
	});

	// 5. Межфилиальный перенос аванса пациента (контроль совпадения ИНН -> 422 при несовпадении)
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/network/clearing/advance-transfer",
		permission: FINANCE_CASHBOX_WRITE_PERMISSION,
		idempotency: "required_header",
		bodySchema: advanceTransferBodySchema,
		onHandlerError: (err, reply) => handleNetworkRouteError(err, reply),
		handler: async ({
			tx,
			principal,
			organizationId,
			idempotencyKey,
			body,
		}) => {
			return transferPatientAdvanceInTx(tx, {
				organizationId,
				actorUserId: principal.userId,
				idempotencyKey,
				body,
			});
		},
	});
}

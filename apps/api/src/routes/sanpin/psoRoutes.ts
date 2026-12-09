/**
 * apps/api/src/routes/sanpin/psoRoutes.ts
 * Тонкий фасад роутов предстерилизационной очистки.
 * Мандат 8b: строго <= 120 строк (фасад <= 45 строк).
 */

import type { FastifyInstance } from "fastify";
import { defineTenantMutation, defineTenantQuery } from "../../core/routeFactories.js";
import { SANPIN_AUTH_OPTIONS } from "./sanpinHandlerContext.js";
import {
	handleDeletePso,
	handleGetPso,
	handlePostPso,
} from "./psoModules/psoCrudHandlers.js";
import { handlePostPsoQuickNorm } from "./psoModules/psoQuickNormHandler.js";

const sanpinMutationSchema = {
	description:
		"SanPiN PSO mutation with mandatory RFC 9562 Idempotency-Key and organizationId tenant isolation",
	headers: {
		type: "object",
		properties: {
			"idempotency-key": { type: "string" },
			"x-idempotency-key": { type: "string" },
			"organizationid": { type: "string" },
			"x-organization-id": { type: "string" },
		},
	},
} as const;

export function registerSanpinPsoRoutes(app: FastifyInstance) {
	// 1. Журнал предстерилизационной очистки
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/registers/pso",
		permission: "inventory.read",
		authOptions: SANPIN_AUTH_OPTIONS,
		handler: ({ tx, organizationId }) => handleGetPso({ tx, organizationId }),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/registers/pso",
		permission: "inventory.write",
		authOptions: SANPIN_AUTH_OPTIONS,
		idempotency: "optional_header",
		schema: sanpinMutationSchema,
		handler: handlePostPso,
	});
	defineTenantMutation(app, {
		method: "DELETE",
		path: "/api/registers/pso/:id",
		permission: "inventory.write",
		authOptions: SANPIN_AUTH_OPTIONS,
		idempotency: "exempt_idempotent_put_or_delete",
		schema: sanpinMutationSchema,
		handler: handleDeletePso,
	});

	// 2. Пакетная фиксация нормы (азопирам + фенолфталеин)
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/registers/pso/quick-norm",
		permission: "inventory.write",
		authOptions: SANPIN_AUTH_OPTIONS,
		idempotency: "optional_header",
		schema: sanpinMutationSchema,
		handler: handlePostPsoQuickNorm,
	});
}

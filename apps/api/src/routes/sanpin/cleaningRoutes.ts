/**
 * apps/api/src/routes/sanpin/cleaningRoutes.ts
 * Тонкий фасад роутов генеральных уборок и дезинфекции.
 * Мандат 8b: строго <= 120 строк (фасад <= 45 строк).
 */

import type { FastifyInstance } from "fastify";
import { defineTenantMutation, defineTenantQuery } from "../../core/routeFactories.js";
import { SANPIN_AUTH_OPTIONS } from "./sanpinHandlerContext.js";
import { handlePostCleaningAutopilotMonth } from "./cleaningModules/cleaningAutopilotHandler.js";
import {
	handleGetCleaning,
	handlePostCleaning,
	handleVerifyCleaning,
} from "./cleaningModules/cleaningCrudHandlers.js";

const sanpinMutationSchema = {
	description:
		"SanPiN cleaning & disinfection mutation with mandatory RFC 9562 Idempotency-Key and organizationId tenant isolation",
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

export function registerSanpinCleaningRoutes(app: FastifyInstance) {
	// 1. Журнал генеральных уборок и дезинфекции
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/registers/cleaning",
		permission: "inventory.read",
		authOptions: SANPIN_AUTH_OPTIONS,
		handler: ({ tx, organizationId }) => handleGetCleaning({ tx, organizationId }),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/registers/cleaning",
		permission: "inventory.write",
		authOptions: SANPIN_AUTH_OPTIONS,
		idempotency: "optional_header",
		schema: sanpinMutationSchema,
		handler: handlePostCleaning,
	});
	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/registers/cleaning/:id/verify",
		permission: "inventory.write",
		authOptions: SANPIN_AUTH_OPTIONS,
		idempotency: "exempt_idempotent_put_or_delete",
		schema: sanpinMutationSchema,
		handler: handleVerifyCleaning,
	});

	// 2. Месячный график генеральных уборок (пакетное формирование)
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/registers/cleaning/autopilot-month",
		permission: "inventory.write",
		authOptions: SANPIN_AUTH_OPTIONS,
		idempotency: "optional_header",
		schema: sanpinMutationSchema,
		handler: handlePostCleaningAutopilotMonth,
	});
}

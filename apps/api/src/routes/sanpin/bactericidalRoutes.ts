/**
 * @file bactericidalRoutes.ts
 * @description Canonical thin route facade for SanPiN 3.3686-21 and R 3.5.1904-04
 * Bactericidal Irradiators & Recirculators Equipment and Logs.
 * Decomposed into apps/api/src/routes/sanpin/bactericidalModules/ per Mandate 8b / /decomposer.
 */

import type { FastifyInstance } from "fastify";
import { defineTenantMutation, defineTenantQuery } from "../../core/routeFactories.js";
import { SANPIN_AUTH_OPTIONS } from "./sanpinHandlerContext.js";
import {
	handleCreateBactericidalEquipment,
	handleCreateBactericidalLog,
	handleDeleteBactericidalEquipment,
	handleGetBactericidalEquipments,
	handleGetBactericidalLogs,
	handleUpdateBactericidalEquipment,
} from "./bactericidalModules/bactericidalLogHandlers.js";
import {
	handleBactericidalShiftAutopilot,
	handleCloseEveningShift,
	handleOpenMorningShift,
} from "./bactericidalModules/bactericidalShiftHandlers.js";

const bactericidalMutationSchema = {
	description:
		"SanPiN bactericidal mutation with mandatory RFC 9562 Idempotency-Key and organizationId tenant isolation",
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

export function registerSanpinBactericidalRoutes(app: FastifyInstance): void {
	// ─────────────────────────────────────────────────────────────────────────
	// ЖУРНАЛ РЕЦИРКУЛЯТОЛЯТОРОВ И ОБЛУЧАТЕЛЕЙ (Р 3.5.1904-04 / СанПиН 3.3686-21)
	// ─────────────────────────────────────────────────────────────────────────

	// Парк оборудования (облучатели и рециркуляторы)
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/registers/bactericidal/equipments",
		permission: "inventory.read",
		authOptions: SANPIN_AUTH_OPTIONS,
		handler: ({ tx, organizationId }) => handleGetBactericidalEquipments({ tx, organizationId }),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/registers/bactericidal/equipments",
		permission: "inventory.write",
		authOptions: SANPIN_AUTH_OPTIONS,
		idempotency: "optional_header",
		schema: bactericidalMutationSchema,
		handler: handleCreateBactericidalEquipment,
	});
	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/registers/bactericidal/equipments/:id",
		permission: "inventory.write",
		authOptions: SANPIN_AUTH_OPTIONS,
		idempotency: "exempt_idempotent_put_or_delete",
		schema: bactericidalMutationSchema,
		handler: handleUpdateBactericidalEquipment,
	});
	defineTenantMutation(app, {
		method: "DELETE",
		path: "/api/registers/bactericidal/equipments/:id",
		permission: "inventory.write",
		authOptions: SANPIN_AUTH_OPTIONS,
		idempotency: "exempt_idempotent_put_or_delete",
		schema: bactericidalMutationSchema,
		handler: handleDeleteBactericidalEquipment,
	});

	// Журнал учёта работы бактерицидных установок
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/registers/bactericidal/logs",
		permission: "inventory.read",
		authOptions: SANPIN_AUTH_OPTIONS,
		handler: ({ tx, organizationId }) => handleGetBactericidalLogs({ tx, organizationId }),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/registers/bactericidal/logs",
		permission: "inventory.write",
		authOptions: SANPIN_AUTH_OPTIONS,
		idempotency: "optional_header",
		schema: bactericidalMutationSchema,
		handler: handleCreateBactericidalLog,
	});

	// Пакетные действия смены и автопилот наработки часов
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/registers/bactericidal/shift-autopilot",
		permission: "inventory.write",
		authOptions: SANPIN_AUTH_OPTIONS,
		idempotency: "optional_header",
		schema: bactericidalMutationSchema,
		handler: handleBactericidalShiftAutopilot,
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/registers/bactericidal/open-morning-shift",
		permission: "inventory.write",
		authOptions: SANPIN_AUTH_OPTIONS,
		idempotency: "optional_header",
		schema: bactericidalMutationSchema,
		handler: handleOpenMorningShift,
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/registers/bactericidal/close-evening-shift",
		permission: "inventory.write",
		authOptions: SANPIN_AUTH_OPTIONS,
		idempotency: "optional_header",
		schema: bactericidalMutationSchema,
		handler: handleCloseEveningShift,
	});
}

export * from "./bactericidalModules/bactericidalSchemas.js";
export * from "./bactericidalModules/bactericidalHoursCalculator.js";
export * from "./bactericidalModules/bactericidalLogHandlers.js";
export * from "./bactericidalModules/bactericidalShiftHandlers.js";

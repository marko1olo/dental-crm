/**
 * apps/api/src/routes/sanpin/wasteAndBiohazardRoutes.ts
 * Тонкий фасад роутов учета медотходов и журнала аварийных ситуаций.
 * Мандат 8b: строго <= 120 строк (фасад <= 45 строк).
 */

import type { FastifyInstance } from "fastify";
import { defineTenantMutation, defineTenantQuery } from "../../core/routeFactories.js";
import { SANPIN_AUTH_OPTIONS } from "./sanpinHandlerContext.js";
import {
	handleGetEmergencyBiohazard,
	handlePostEmergencyBiohazard,
} from "./wasteModules/emergencyBiohazardHandlers.js";
import {
	handleGetMedicalWaste,
	handlePostMedicalWaste,
} from "./wasteModules/medicalWasteCrudHandlers.js";
import { handlePostMedicalWasteQuickShiftBundle } from "./wasteModules/medicalWasteQuickShiftHandler.js";

const sanpinMutationSchema = {
	description:
		"SanPiN medical waste & biohazard mutation with mandatory RFC 9562 Idempotency-Key and organizationId tenant isolation",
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

export function registerSanpinWasteAndBiohazardRoutes(app: FastifyInstance) {
	// 1. Медицинские отходы классов А и Б
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/registers/medical-waste",
		permission: "inventory.read",
		authOptions: SANPIN_AUTH_OPTIONS,
		handler: ({ tx, organizationId }) => handleGetMedicalWaste({ tx, organizationId }),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/registers/medical-waste",
		permission: "inventory.write",
		authOptions: SANPIN_AUTH_OPTIONS,
		idempotency: "optional_header",
		schema: sanpinMutationSchema,
		handler: handlePostMedicalWaste,
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/registers/medical-waste/quick-shift-bundle",
		permission: "inventory.write",
		authOptions: SANPIN_AUTH_OPTIONS,
		idempotency: "optional_header",
		schema: sanpinMutationSchema,
		handler: handlePostMedicalWasteQuickShiftBundle,
	});

	// 2. Журнал аварийных ситуаций («Анти-ВИЧ»)
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/registers/emergency-biohazard",
		permission: "inventory.read",
		authOptions: SANPIN_AUTH_OPTIONS,
		handler: ({ tx, organizationId }) => handleGetEmergencyBiohazard({ tx, organizationId }),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/registers/emergency-biohazard",
		permission: "inventory.write",
		authOptions: SANPIN_AUTH_OPTIONS,
		idempotency: "optional_header",
		schema: sanpinMutationSchema,
		handler: handlePostEmergencyBiohazard,
	});
}

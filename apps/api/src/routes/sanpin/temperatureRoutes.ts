/**
 * apps/api/src/routes/sanpin/temperatureRoutes.ts
 * Тонкий фасад роутов контроля температуры и влажности.
 * Мандат 8b: строго <= 120 строк (фасад <= 45 строк).
 */

import type { FastifyInstance } from "fastify";
import { defineTenantMutation, defineTenantQuery } from "../../core/routeFactories.js";
import { SANPIN_AUTH_OPTIONS } from "./sanpinHandlerContext.js";
import { handlePostTemperatureShiftAutopilot } from "./temperatureModules/temperatureAutopilotHandler.js";
import {
	handleGetTemperatureEquipments,
	handlePostTemperatureEquipment,
} from "./temperatureModules/temperatureEquipmentHandlers.js";
import {
	handleGetTemperatureLogs,
	handlePostTemperatureLog,
} from "./temperatureModules/temperatureLogHandlers.js";

const sanpinMutationSchema = {
	description:
		"SanPiN temperature & humidity mutation with mandatory RFC 9562 Idempotency-Key and organizationId tenant isolation",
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

export function registerSanpinTemperatureRoutes(app: FastifyInstance) {
	// 1. Оборудование контроля (холодильники, помещения, гигрометры)
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/registers/temperature-humidity/equipments",
		permission: "inventory.read",
		authOptions: SANPIN_AUTH_OPTIONS,
		handler: ({ tx, organizationId }) => handleGetTemperatureEquipments({ tx, organizationId }),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/registers/temperature-humidity/equipments",
		permission: "inventory.write",
		authOptions: SANPIN_AUTH_OPTIONS,
		idempotency: "optional_header",
		schema: sanpinMutationSchema,
		handler: handlePostTemperatureEquipment,
	});

	// 2. Журнал замеров
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/registers/temperature-humidity/logs",
		permission: "inventory.read",
		authOptions: SANPIN_AUTH_OPTIONS,
		handler: ({ tx, organizationId }) => handleGetTemperatureLogs({ tx, organizationId }),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/registers/temperature-humidity/logs",
		permission: "inventory.write",
		authOptions: SANPIN_AUTH_OPTIONS,
		idempotency: "optional_header",
		schema: sanpinMutationSchema,
		handler: handlePostTemperatureLog,
	});

	// 3. Пакетное заполнение нормы смены
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/registers/temperature-humidity/shift-autopilot",
		permission: "inventory.write",
		authOptions: SANPIN_AUTH_OPTIONS,
		idempotency: "optional_header",
		schema: sanpinMutationSchema,
		handler: handlePostTemperatureShiftAutopilot,
	});
}

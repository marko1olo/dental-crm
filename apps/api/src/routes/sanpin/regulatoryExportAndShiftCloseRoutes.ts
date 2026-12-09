/**
 * apps/api/src/routes/sanpin/regulatoryExportAndShiftCloseRoutes.ts
 * Тонкий фасад роутов регуляторной выгрузки и закрытия смены СанПиН.
 * Мандат 8b: строго <= 120 строк (фасад <= 45 строк).
 */

import type { FastifyInstance } from "fastify";
import { defineTenantMutation, defineTenantQuery } from "../../core/routeFactories.js";
import { SANPIN_AUTH_OPTIONS } from "./sanpinHandlerContext.js";
import { handleGetRegulatoryExport } from "./regulatoryExportModules/autoclaveRegulatoryExportHandler.js";
import { handlePostSanpinShiftClose } from "./regulatoryExportModules/shiftCloseBatchHandler.js";
import { handleGetSanpinRegister } from "./regulatoryExportModules/shiftSummaryRegisterHandler.js";

const sanpinMutationSchema = {
	description:
		"SanPiN shift-close batch mutation with mandatory RFC 9562 Idempotency-Key and organizationId tenant isolation",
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

export function registerSanpinRegulatoryExportAndShiftCloseRoutes(app: FastifyInstance) {
	// 1. Нормативная выгрузка журналов автоклавирования и предстерилизационной очистки
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/registers/regulatory-export",
		permission: "inventory.read",
		authOptions: SANPIN_AUTH_OPTIONS,
		handler: ({ tx, organizationId }) => handleGetRegulatoryExport({ tx, organizationId }),
	});

	// 2. Сводка журналов СанПиН за дату
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/registers/sanpin",
		permission: "inventory.read",
		authOptions: SANPIN_AUTH_OPTIONS,
		handler: ({ tx, organizationId, request, reply }) =>
			handleGetSanpinRegister({ tx, organizationId, request, reply }),
	});

	// 3. Закрытие смены и фиксация комплекта журналов
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/registers/sanpin",
		permission: "inventory.write",
		authOptions: SANPIN_AUTH_OPTIONS,
		idempotency: "optional_header",
		schema: sanpinMutationSchema,
		handler: handlePostSanpinShiftClose,
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/registers/sanpin/shift-close",
		permission: "inventory.write",
		authOptions: SANPIN_AUTH_OPTIONS,
		idempotency: "optional_header",
		schema: sanpinMutationSchema,
		handler: handlePostSanpinShiftClose,
	});
}

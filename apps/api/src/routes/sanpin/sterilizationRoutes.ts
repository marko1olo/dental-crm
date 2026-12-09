/**
 * apps/api/src/routes/sanpin/sterilizationRoutes.ts
 *
 * Канонический SSOT маршрутизатор стерилизации и автоклавирования.
 * Базовый путь: /api/sanpin/sterilization
 * Пакетная обработка сменами в 1 клик, списание со склада.
 * Мандат 8b: строго <= 140 строк.
 */

import { autoclaveImportRequestSchema } from "@dental/shared";
import type { FastifyInstance } from "fastify";
import { defineTenantMutation, defineTenantQuery } from "../../core/routeFactories.js";
import { importAutoclaveLogBatch } from "../../services/sterilization/autoclaveLogParser.js";
import { extractIdempotencyKey, isValidUuid } from "../../utils/httpIdempotency.js";
import {
	handleCreateDailyTest,
	handleCreatePsoTest,
	handleCreateSterilizationLog,
	handleGetDailyTests,
	handleGetPsoTests,
	handleGetSterilizationLogs,
	handlePsoQuickNorm,
	handleQuickNormCycle,
	handleScanSterilization,
	handleSterilizationShiftBatch,
} from "./sterilizationModules/sterilizationLogHandlers.js";
import {
	handleGenerateBarcode,
	handleSterilizationLink,
	handleUnsealKraftPackage,
} from "./sterilizationModules/sterilizationKraftHandlers.js";
import {
	handleCreateSterilizerEquipment,
	handleDeleteSterilizerEquipment,
	handleGetSterilizerEquipments,
	handleUpdateSterilizerEquipment,
} from "./sterilizationModules/sterilizerEquipmentHandlers.js";

const SANPIN_STERILIZATION_AUTH = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
} as const;

const sanpinMutationSchema = {
	description:
		"SanPiN sterilization mutation with mandatory RFC 9562 Idempotency-Key and organizationId tenant isolation",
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

const registeredSterilizationApps = new WeakSet<FastifyInstance>();

export function registerSanpinSterilizationRoutes(app: FastifyInstance): void {
	if (registeredSterilizationApps.has(app)) {
		return;
	}
	registeredSterilizationApps.add(app);

	// Журнал работы стерилизаторов: канонические циклы с изоляцией organizationId и Idempotency-Key
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/sanpin/sterilization",
		permission: "inventory.read",
		authOptions: SANPIN_STERILIZATION_AUTH,
		handler: ({ tx, organizationId, request }) =>
			handleGetSterilizationLogs({ tx, organizationId, request }),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/sanpin/sterilization",
		permission: "inventory.write",
		authOptions: SANPIN_STERILIZATION_AUTH,
		idempotency: "optional_header",
		schema: sanpinMutationSchema,
		handler: handleCreateSterilizationLog,
	});
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/sanpin/autoclave/cycles",
		permission: "inventory.read",
		authOptions: SANPIN_STERILIZATION_AUTH,
		handler: ({ tx, organizationId, request }) =>
			handleGetSterilizationLogs({ tx, organizationId, request }),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/sanpin/autoclave/cycles",
		permission: "inventory.write",
		authOptions: SANPIN_STERILIZATION_AUTH,
		idempotency: "optional_header",
		schema: sanpinMutationSchema,
		handler: handleCreateSterilizationLog,
	});
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/sterilization/cycles",
		permission: "inventory.read",
		authOptions: SANPIN_STERILIZATION_AUTH,
		handler: ({ tx, organizationId, request }) =>
			handleGetSterilizationLogs({ tx, organizationId, request }),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/sterilization/cycles",
		permission: "inventory.write",
		authOptions: SANPIN_STERILIZATION_AUTH,
		idempotency: "optional_header",
		schema: sanpinMutationSchema,
		handler: handleCreateSterilizationLog,
	});
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/sanpin/sterilization/cycles",
		permission: "inventory.read",
		authOptions: SANPIN_STERILIZATION_AUTH,
		handler: ({ tx, organizationId, request }) =>
			handleGetSterilizationLogs({ tx, organizationId, request }),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/sanpin/sterilization/cycles",
		permission: "inventory.write",
		authOptions: SANPIN_STERILIZATION_AUTH,
		idempotency: "optional_header",
		schema: sanpinMutationSchema,
		handler: handleCreateSterilizationLog,
	});

	// Запуск партии автоклава (134°C / 2.15 бар или 121°C / 1.15 бар) — канонический роут и алиасы
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/sanpin/sterilization/quick-norm",
		permission: "inventory.write",
		authOptions: SANPIN_STERILIZATION_AUTH,
		idempotency: "optional_header",
		schema: sanpinMutationSchema,
		handler: handleQuickNormCycle,
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/sanpin/sterilization/quick-norm-cycle",
		permission: "inventory.write",
		authOptions: SANPIN_STERILIZATION_AUTH,
		idempotency: "optional_header",
		schema: sanpinMutationSchema,
		handler: handleQuickNormCycle,
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/sanpin/sterilization-cycles/quick-norm",
		permission: "inventory.write",
		authOptions: SANPIN_STERILIZATION_AUTH,
		idempotency: "optional_header",
		schema: sanpinMutationSchema,
		handler: handleQuickNormCycle,
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/sanpin/sterilization-cycles/quick-norm-cycle",
		permission: "inventory.write",
		authOptions: SANPIN_STERILIZATION_AUTH,
		idempotency: "optional_header",
		schema: sanpinMutationSchema,
		handler: handleQuickNormCycle,
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/sanpin/sterilization-cycles/shift-batch",
		permission: "inventory.write",
		authOptions: SANPIN_STERILIZATION_AUTH,
		idempotency: "optional_header",
		schema: sanpinMutationSchema,
		handler: handleSterilizationShiftBatch,
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/sanpin/sterilization-cycles/batch",
		permission: "inventory.write",
		authOptions: SANPIN_STERILIZATION_AUTH,
		idempotency: "optional_header",
		schema: sanpinMutationSchema,
		handler: handleSterilizationShiftBatch,
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/sanpin/sterilization/shift-batch",
		permission: "inventory.write",
		authOptions: SANPIN_STERILIZATION_AUTH,
		idempotency: "optional_header",
		schema: sanpinMutationSchema,
		handler: handleSterilizationShiftBatch,
	});

	// Контроль качества предстерилизационной очистки (азопирам, фенолфталеин)
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/sanpin/sterilization/pso-tests",
		permission: "inventory.read",
		authOptions: SANPIN_STERILIZATION_AUTH,
		handler: ({ tx, organizationId }) => handleGetPsoTests({ tx, organizationId }),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/sanpin/sterilization/pso-tests",
		permission: "inventory.write",
		authOptions: SANPIN_STERILIZATION_AUTH,
		idempotency: "optional_header",
		schema: sanpinMutationSchema,
		handler: handleCreatePsoTest,
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/sanpin/sterilization/pso/quick-norm",
		permission: "inventory.write",
		authOptions: SANPIN_STERILIZATION_AUTH,
		idempotency: "optional_header",
		schema: sanpinMutationSchema,
		handler: handlePsoQuickNorm,
	});

	// Ежедневный контроль автоклавов (Bowie-Dick, Вакуум-тест)
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/sanpin/sterilization/daily-tests",
		permission: "inventory.read",
		authOptions: SANPIN_STERILIZATION_AUTH,
		handler: ({ tx, organizationId }) => handleGetDailyTests({ tx, organizationId }),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/sanpin/sterilization/daily-tests",
		permission: "inventory.write",
		authOptions: SANPIN_STERILIZATION_AUTH,
		idempotency: "optional_header",
		schema: sanpinMutationSchema,
		handler: handleCreateDailyTest,
	});

	// Парк стерилизаторов и автоклавов (оборудование ЦСО)
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/sanpin/sterilization/equipments",
		permission: "inventory.read",
		authOptions: SANPIN_STERILIZATION_AUTH,
		handler: ({ tx, organizationId, request, afterRead }) =>
			handleGetSterilizerEquipments({ tx, organizationId, request, afterRead }),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/sanpin/sterilization/equipments",
		permission: "inventory.write",
		authOptions: SANPIN_STERILIZATION_AUTH,
		idempotency: "optional_header",
		schema: sanpinMutationSchema,
		handler: handleCreateSterilizerEquipment,
	});
	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/sanpin/sterilization/equipments/:id",
		permission: "inventory.write",
		authOptions: SANPIN_STERILIZATION_AUTH,
		idempotency: "exempt_idempotent_put_or_delete",
		schema: sanpinMutationSchema,
		handler: handleUpdateSterilizerEquipment,
	});
	defineTenantMutation(app, {
		method: "DELETE",
		path: "/api/sanpin/sterilization/equipments/:id",
		permission: "inventory.write",
		authOptions: SANPIN_STERILIZATION_AUTH,
		idempotency: "exempt_idempotent_put_or_delete",
		schema: sanpinMutationSchema,
		handler: handleDeleteSterilizerEquipment,
	});

	// Сканирование, привязка крафт-пакетов и маркировка штрихкодами
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/sanpin/sterilization/scan",
		permission: "inventory.write",
		authOptions: SANPIN_STERILIZATION_AUTH,
		idempotency: "optional_header",
		schema: sanpinMutationSchema,
		handler: handleScanSterilization,
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/sanpin/sterilization/link",
		permission: "inventory.write",
		authOptions: SANPIN_STERILIZATION_AUTH,
		idempotency: "optional_header",
		schema: sanpinMutationSchema,
		handler: handleSterilizationLink,
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/sanpin/sterilization/generate-barcode",
		permission: "inventory.write",
		authOptions: SANPIN_STERILIZATION_AUTH,
		idempotency: "optional_header",
		schema: sanpinMutationSchema,
		handler: handleGenerateBarcode,
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/sanpin/sterilization/unseal",
		permission: "inventory.write",
		authOptions: SANPIN_STERILIZATION_AUTH,
		idempotency: "optional_header",
		schema: sanpinMutationSchema,
		handler: handleUnsealKraftPackage,
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/sterilization/scan",
		permission: "inventory.write",
		authOptions: SANPIN_STERILIZATION_AUTH,
		idempotency: "optional_header",
		schema: sanpinMutationSchema,
		handler: handleScanSterilization,
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/sterilization/link",
		permission: "inventory.write",
		authOptions: SANPIN_STERILIZATION_AUTH,
		idempotency: "optional_header",
		schema: sanpinMutationSchema,
		handler: handleSterilizationLink,
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/sterilization/autoclave-import",
		permission: "inventory.write",
		authOptions: SANPIN_STERILIZATION_AUTH,
		idempotency: "optional_header",
		schema: sanpinMutationSchema,
		handler: async ({ tx, organizationId, request, reply }) => {
			const idempotencyKey = extractIdempotencyKey(request);
			if (idempotencyKey && !isValidUuid(idempotencyKey)) {
				return reply.status(400).send({
					error: "InvalidIdempotencyKey",
					message: "Некорректный Idempotency-Key (ожидается UUID).",
				});
			}
			const parsed = autoclaveImportRequestSchema.safeParse(request.body ?? {});
			if (!parsed.success) {
				return reply.status(400).send({
					error: "ValidationError",
					message: "Некорректные данные файла лога автоклава.",
					issues: parsed.error.issues,
				});
			}
			const result = await importAutoclaveLogBatch(organizationId, parsed.data, tx);
			return reply.status(200).send({ success: true, ...result });
		},
	});
}

export const registerSterilizationRoutes = registerSanpinSterilizationRoutes;

export * from "./sterilizationModules/sterilizationCycleEngine.js";
export * from "./sterilizationModules/sterilizationHelpers.js";
export * from "./sterilizationModules/sterilizationKraftHandlers.js";
export * from "./sterilizationModules/sterilizationLogHandlers.js";
export * from "./sterilizationModules/sterilizationSchemas.js";
export * from "./sterilizationModules/sterilizationStockDeduction.js";
export * from "./sterilizationModules/sterilizerEquipmentHandlers.js";

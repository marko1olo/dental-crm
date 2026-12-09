import type { FastifyInstance } from "fastify";
import { defineTenantMutation } from "../../core/routeFactories.js";
import { LAB_READ_AUTH, labClinicalPermission } from "./ordersCrudRoutes.js";
import { patchLabOrderHandler } from "./patchModules/labOrderPatchHandler.js";
import { batchPatchLabOrdersHandler } from "./patchModules/labOrderBatchPatchHandler.js";

const LAB_PATCH_PERMISSION = labClinicalPermission("clinical.lab_order.write");

export async function registerOrderStatusPatchRoutes(app: FastifyInstance) {
	/**
	 * Пакетное обновление статусов нарядов ЗТЛ (макро-батч).
	 * Контекст: defineStreamRoute -> runWriteTx (organizationId), атомарная db.transaction (tx), Idempotency-Key (UUIDv7, RFC 9562).
	 */
	const batchStatusSchema = {
		headers: {
			type: "object",
			description: "Пакетное обновление статусов нарядов ЗТЛ с проверкой organizationId и Idempotency-Key",
		},
	} as const;

	defineTenantMutation(app, {
		method: "PATCH",
		path: "/api/lab/orders/batch-status",
		permission: LAB_PATCH_PERMISSION,
		authOptions: LAB_READ_AUTH,
		idempotency: "optional_header",
		schema: batchStatusSchema,
		handler: async ({ tx, organizationId, request, reply }) =>
			batchPatchLabOrdersHandler(request, reply, { organizationId, tx }),
	});
	defineTenantMutation(app, {
		method: "PATCH",
		path: "/api/clinical/lab-orders/batch-status",
		permission: LAB_PATCH_PERMISSION,
		authOptions: LAB_READ_AUTH,
		idempotency: "optional_header",
		schema: batchStatusSchema,
		handler: async ({ tx, organizationId, request, reply }) =>
			batchPatchLabOrdersHandler(request, reply, { organizationId, tx }),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/clinical/lab-orders/batch-status",
		permission: LAB_PATCH_PERMISSION,
		authOptions: LAB_READ_AUTH,
		idempotency: "optional_header",
		schema: batchStatusSchema,
		handler: async ({ tx, organizationId, request, reply }) =>
			batchPatchLabOrdersHandler(request, reply, { organizationId, tx }),
	});

	/**
	 * PATCH /api/lab/orders/:id, /api/clinical/lab-orders/:id
	 * Частичное обновление наряда ЗТЛ (статус, этап, клинические заметки, фиксация события в labOrderEvents).
	 */
	const partialUpdateSchema = {
		headers: {
			type: "object",
			description: "Частичное обновление наряда ЗТЛ с проверкой organizationId и Idempotency-Key",
		},
	} as const;
	const statusUpdateSchema = {
		headers: {
			type: "object",
			description: "Обновление статуса наряда ЗТЛ с проверкой organizationId и Idempotency-Key",
		},
	} as const;
	const putStatusUpdateSchema = {
		headers: {
			type: "object",
			description: "Обновление статуса наряда ЗТЛ (PUT-алиас) с проверкой organizationId и Idempotency-Key",
		},
	} as const;

	defineTenantMutation(app, {
		method: "PATCH",
		path: "/api/lab/orders/:id",
		permission: LAB_PATCH_PERMISSION,
		authOptions: LAB_READ_AUTH,
		idempotency: "optional_header",
		schema: partialUpdateSchema,
		handler: async ({ tx, organizationId, request, reply }) =>
			patchLabOrderHandler(request, reply, { organizationId, tx }),
	});
	defineTenantMutation(app, {
		method: "PATCH",
		path: "/api/lab/orders/:id/status",
		permission: LAB_PATCH_PERMISSION,
		authOptions: LAB_READ_AUTH,
		idempotency: "optional_header",
		schema: statusUpdateSchema,
		handler: async ({ tx, organizationId, request, reply }) =>
			patchLabOrderHandler(request, reply, { organizationId, tx }),
	});
	defineTenantMutation(app, {
		method: "PATCH",
		path: "/api/clinical/lab-orders/:id",
		permission: LAB_PATCH_PERMISSION,
		authOptions: LAB_READ_AUTH,
		idempotency: "optional_header",
		schema: partialUpdateSchema,
		handler: async ({ tx, organizationId, request, reply }) =>
			patchLabOrderHandler(request, reply, { organizationId, tx }),
	});
	defineTenantMutation(app, {
		method: "PATCH",
		path: "/api/clinical/lab-orders/:id/status",
		permission: LAB_PATCH_PERMISSION,
		authOptions: LAB_READ_AUTH,
		idempotency: "optional_header",
		schema: statusUpdateSchema,
		handler: async ({ tx, organizationId, request, reply }) =>
			patchLabOrderHandler(request, reply, { organizationId, tx }),
	});

	// PUT aliases for unified status updates
	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/clinical/lab-orders/:id/status",
		permission: LAB_PATCH_PERMISSION,
		authOptions: LAB_READ_AUTH,
		idempotency: "exempt_idempotent_put_or_delete",
		schema: putStatusUpdateSchema,
		handler: async ({ tx, organizationId, request, reply }) =>
			patchLabOrderHandler(request, reply, { organizationId, tx }),
	});
	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/lab/orders/:id/status",
		permission: LAB_PATCH_PERMISSION,
		authOptions: LAB_READ_AUTH,
		idempotency: "exempt_idempotent_put_or_delete",
		schema: putStatusUpdateSchema,
		handler: async ({ tx, organizationId, request, reply }) =>
			patchLabOrderHandler(request, reply, { organizationId, tx }),
	});
}

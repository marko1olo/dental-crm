import type { FastifyInstance } from "fastify";
import { defineTenantMutation, defineTenantQuery } from "../../core/routeFactories.js";
import { labClinicalPermission } from "./ordersCrudRoutes.js";
import {
	handleCreateLabOrderEvent,
	handleGetLabOrderEvents,
} from "./pipelineModules/labOrderEventsHandlers.js";
import { handleUpdatePipelineStage } from "./pipelineModules/pipelineStageHandler.js";
import { handleGetWarrantyPassport } from "./pipelineModules/warrantyPassportHandler.js";
import { handleIssueWarrantyPassport } from "./pipelineModules/warrantyPassportIssueHandler.js";

const LAB_PIPELINE_AUTH = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
} as const;

const LAB_PIPELINE_READ_PERMISSION = {
	...labClinicalPermission("clinical.lab_order.read"),
} as const;
const LAB_PIPELINE_PASSPORT_PERMISSION = {
	...labClinicalPermission("clinical.lab_order.passport.read"),
} as const;
const LAB_PIPELINE_WRITE_PERMISSION = {
	...labClinicalPermission("clinical.lab_order.write"),
} as const;

export async function registerLabPipelineRoutes(app: FastifyInstance) {
	// Журнал этапов наряда ЗТЛ и аудит событий (READ ONLY)
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/clinical/lab-orders/:id/events",
		permission: LAB_PIPELINE_READ_PERMISSION,
		authOptions: LAB_PIPELINE_AUTH,
		handler: async ({ organizationId, tx, request, reply }) =>
			handleGetLabOrderEvents(request, reply, tx, organizationId),
	});
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/lab/orders/:id/events",
		permission: LAB_PIPELINE_READ_PERMISSION,
		authOptions: LAB_PIPELINE_AUTH,
		handler: async ({ organizationId, tx, request, reply }) =>
			handleGetLabOrderEvents(request, reply, tx, organizationId),
	});

	// POST: Фиксация этапа наряда ЗТЛ
	const eventPostSchema = {
		headers: {
			type: "object",
			description: "Фиксация этапа наряда ЗТЛ с проверкой organizationId и Idempotency-Key",
		},
	} as const;
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/clinical/lab-orders/:id/events",
		permission: LAB_PIPELINE_WRITE_PERMISSION,
		authOptions: LAB_PIPELINE_AUTH,
		idempotency: "optional_header",
		schema: eventPostSchema,
		handler: async ({ tx, organizationId, request, reply }) =>
			handleCreateLabOrderEvent(request, reply, { organizationId, tx }),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/lab/orders/:id/events",
		permission: LAB_PIPELINE_WRITE_PERMISSION,
		authOptions: LAB_PIPELINE_AUTH,
		idempotency: "optional_header",
		schema: eventPostSchema,
		handler: async ({ tx, organizationId, request, reply }) =>
			handleCreateLabOrderEvent(request, reply, { organizationId, tx }),
	});

	// Официальный гарантийный паспорт ортопедической конструкции (строго READ ONLY на GET)
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/clinical/lab-orders/:id/warranty-passport",
		permission: LAB_PIPELINE_PASSPORT_PERMISSION,
		authOptions: LAB_PIPELINE_AUTH,
		handler: async ({ tx, organizationId, request, reply, afterRead }) =>
			handleGetWarrantyPassport(request, reply, { organizationId, tx, afterRead }),
	});
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/lab/orders/:id/warranty-passport",
		permission: LAB_PIPELINE_PASSPORT_PERMISSION,
		authOptions: LAB_PIPELINE_AUTH,
		handler: async ({ tx, organizationId, request, reply, afterRead }) =>
			handleGetWarrantyPassport(request, reply, { organizationId, tx, afterRead }),
	});

	const issueWarrantyPassportSchema = {
		headers: {
			type: "object",
			description: "Оформление гарантийного паспорта ЗТЛ в PG18 с проверкой Idempotency-Key",
		},
	} as const;
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/clinical/lab-orders/:id/warranty-passport",
		permission: LAB_PIPELINE_WRITE_PERMISSION,
		authOptions: LAB_PIPELINE_AUTH,
		idempotency: "optional_header",
		schema: issueWarrantyPassportSchema,
		handler: async ({ tx, organizationId, request, reply }) =>
			handleIssueWarrantyPassport(request, reply, { organizationId, tx }),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/lab/orders/:id/warranty-passport",
		permission: LAB_PIPELINE_WRITE_PERMISSION,
		authOptions: LAB_PIPELINE_AUTH,
		idempotency: "optional_header",
		schema: issueWarrantyPassportSchema,
		handler: async ({ tx, organizationId, request, reply }) =>
			handleIssueWarrantyPassport(request, reply, { organizationId, tx }),
	});

	// Перевод заказа ЗТЛ по каноническому 5-этапному пайплайну
	const pipelineStageSchema = {
		headers: {
			type: "object",
			description: "Обновление этапа ЗТЛ с проверкой organizationId и Idempotency-Key",
		},
	} as const;
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/clinical/lab-orders/:id/pipeline-stage",
		permission: LAB_PIPELINE_WRITE_PERMISSION,
		authOptions: LAB_PIPELINE_AUTH,
		idempotency: "optional_header",
		schema: pipelineStageSchema,
		handler: async ({ tx, organizationId, request, reply }) =>
			handleUpdatePipelineStage(request, reply, { organizationId, tx }),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/lab/orders/:id/pipeline-stage",
		permission: LAB_PIPELINE_WRITE_PERMISSION,
		authOptions: LAB_PIPELINE_AUTH,
		idempotency: "optional_header",
		schema: pipelineStageSchema,
		handler: async ({ tx, organizationId, request, reply }) =>
			handleUpdatePipelineStage(request, reply, { organizationId, tx }),
	});
}

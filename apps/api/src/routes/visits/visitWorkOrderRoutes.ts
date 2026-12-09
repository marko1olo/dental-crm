import type { FastifyInstance } from "fastify";
import { defineTenantMutation } from "../../core/routeFactories.js";
import { VisitWorkOrderError } from "../../services/clinical/VisitWorkOrderService.js";
import { handleApplyPlanItemsToVisit } from "./visitWorkOrderApplyPlanHandler.js";
import { handleCompleteVisitWorkOrder } from "./visitWorkOrderCompleteHandler.js";

const VISIT_WORK_ORDER_AUTH_OPTIONS = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
} as const;

const workOrderParamsSchema = {
	type: "object",
	required: ["visitId"],
	properties: {
		visitId: { type: "string" },
	},
};

const workOrderRouteSchema: Record<string, unknown> = {
	params: workOrderParamsSchema,
	headers: {
		type: "object",
		properties: {
			"idempotency-key": { type: "string" },
			"x-idempotency-key": { type: "string" },
			organizationid: { type: "string" },
			"x-organization-id": { type: "string" },
		},
	},
};

export function registerVisitWorkOrderRoutes(app: FastifyInstance) {
	// Перенос согласованных услуг из плана лечения в наряд / протокол приёма
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/visits/:visitId/apply-plan-items",
		permission: "clinical.write",
		idempotency: "optional_header",
		authOptions: VISIT_WORK_ORDER_AUTH_OPTIONS,
		onHandlerError: (error, reply) => {
			if (error instanceof VisitWorkOrderError) {
				reply.code(error.statusCode).send({
					error: error.code,
					message: error.message,
				});
				return true;
			}
			return false;
		},
		handler: async ({ principal, organizationId, tx, req, reply }) =>
			handleApplyPlanItemsToVisit(principal, organizationId, tx, req, reply),
	});

	// Атомарное завершение наряда приёма: списание материалов со склада и фиксация статуса визита
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/visits/:visitId/complete-work-order",
		permission: "clinical.write",
		authOptions: VISIT_WORK_ORDER_AUTH_OPTIONS,
		idempotency: "optional_header",
		schema: workOrderRouteSchema,
		handler: async ({ tx, principal, organizationId, request, reply }) =>
			handleCompleteVisitWorkOrder(principal, organizationId, tx, request, reply),
	});
}

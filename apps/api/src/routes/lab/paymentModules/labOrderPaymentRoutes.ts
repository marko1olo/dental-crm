import type { FastifyInstance } from "fastify";
import { defineTenantMutation } from "../../../core/routeFactories.js";
import { LAB_READ_AUTH } from "../ordersCrudRoutes.js";
import { labOrderMarkInstalledHandler } from "./labOrderMarkInstalledHandler.js";
import { labOrderPayHandler } from "./labOrderPayHandler.js";

const registeredLabPaymentApps = new WeakSet<FastifyInstance>();

const LAB_PAYMENT_PERMISSION = {
	anyOf: ["finance.write", "clinical.write"],
} as const;

export async function registerLabPaymentRoutes(app: FastifyInstance) {
	if (registeredLabPaymentApps.has(app)) {
		return;
	}
	registeredLabPaymentApps.add(app);

	const paySchema = {
		headers: {
			type: "object",
			description: "Оплата наряда ЗТЛ из кассы с изоляцией организации (organizationId) и заголовком Idempotency-Key",
		},
	} as const;
	const markInstalledSchema = {
		headers: {
			type: "object",
			description: "Сдача ортопедической конструкции пациенту с проверкой organizationId и Idempotency-Key",
		},
	} as const;

	// 1. Оплата наряда ЗТЛ из кассы по статье 11 («Оплата услуг лаборатории»)
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/lab-orders/:id/pay",
		permission: LAB_PAYMENT_PERMISSION,
		authOptions: LAB_READ_AUTH,
		idempotency: "domain_managed",
		schema: paySchema,
		handler: async ({ tx, organizationId, request, reply }) =>
			labOrderPayHandler(request, reply, organizationId, tx),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/lab/orders/:id/pay",
		permission: LAB_PAYMENT_PERMISSION,
		authOptions: LAB_READ_AUTH,
		idempotency: "domain_managed",
		schema: paySchema,
		handler: async ({ tx, organizationId, request, reply }) =>
			labOrderPayHandler(request, reply, organizationId, tx),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/clinical/lab-orders/:id/pay",
		permission: LAB_PAYMENT_PERMISSION,
		authOptions: LAB_READ_AUTH,
		idempotency: "domain_managed",
		schema: paySchema,
		handler: async ({ tx, organizationId, request, reply }) =>
			labOrderPayHandler(request, reply, organizationId, tx),
	});

	// 2. Сдача конструкции пациенту и намертво блокировка наряда (installed)
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/lab-orders/:id/mark-installed",
		permission: LAB_PAYMENT_PERMISSION,
		authOptions: LAB_READ_AUTH,
		idempotency: "domain_managed",
		schema: markInstalledSchema,
		handler: async ({ tx, organizationId, request, reply }) =>
			labOrderMarkInstalledHandler(request, reply, organizationId, tx),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/lab/orders/:id/mark-installed",
		permission: LAB_PAYMENT_PERMISSION,
		authOptions: LAB_READ_AUTH,
		idempotency: "domain_managed",
		schema: markInstalledSchema,
		handler: async ({ tx, organizationId, request, reply }) =>
			labOrderMarkInstalledHandler(request, reply, organizationId, tx),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/clinical/lab-orders/:id/mark-installed",
		permission: LAB_PAYMENT_PERMISSION,
		authOptions: LAB_READ_AUTH,
		idempotency: "domain_managed",
		schema: markInstalledSchema,
		handler: async ({ tx, organizationId, request, reply }) =>
			labOrderMarkInstalledHandler(request, reply, organizationId, tx),
	});
}

export const registerCashLabPaymentRoutes = registerLabPaymentRoutes;


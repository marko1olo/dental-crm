import type { FastifyInstance } from "fastify";
import { defineStreamRoute } from "../../../core/routeFactories.js";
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
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/lab-orders/:id/pay",
		permission: LAB_PAYMENT_PERMISSION,
		authOptions: LAB_READ_AUTH,
		schema: paySchema,
		handler: async ({ organizationId, request, reply }) =>
			labOrderPayHandler(request, reply, organizationId),
	});
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/lab/orders/:id/pay",
		permission: LAB_PAYMENT_PERMISSION,
		authOptions: LAB_READ_AUTH,
		schema: paySchema,
		handler: async ({ organizationId, request, reply }) =>
			labOrderPayHandler(request, reply, organizationId),
	});
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/clinical/lab-orders/:id/pay",
		permission: LAB_PAYMENT_PERMISSION,
		authOptions: LAB_READ_AUTH,
		schema: paySchema,
		handler: async ({ organizationId, request, reply }) =>
			labOrderPayHandler(request, reply, organizationId),
	});

	// 2. Сдача конструкции пациенту и намертво блокировка наряда (installed)
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/lab-orders/:id/mark-installed",
		permission: LAB_PAYMENT_PERMISSION,
		authOptions: LAB_READ_AUTH,
		schema: markInstalledSchema,
		handler: async ({ organizationId, request, reply }) =>
			labOrderMarkInstalledHandler(request, reply, organizationId),
	});
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/lab/orders/:id/mark-installed",
		permission: LAB_PAYMENT_PERMISSION,
		authOptions: LAB_READ_AUTH,
		schema: markInstalledSchema,
		handler: async ({ organizationId, request, reply }) =>
			labOrderMarkInstalledHandler(request, reply, organizationId),
	});
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/clinical/lab-orders/:id/mark-installed",
		permission: LAB_PAYMENT_PERMISSION,
		authOptions: LAB_READ_AUTH,
		schema: markInstalledSchema,
		handler: async ({ organizationId, request, reply }) =>
			labOrderMarkInstalledHandler(request, reply, organizationId),
	});
}

export const registerCashLabPaymentRoutes = registerLabPaymentRoutes;


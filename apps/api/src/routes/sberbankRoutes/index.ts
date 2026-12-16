import type { FastifyInstance } from "fastify";
import { attachApiContainerToFastify } from "../../di/createApiContainer.js";
import { registerSberbankPaymentRoutes } from "./sberbankPaymentHandlers.js";
import type { RegisterSberbankPayRouteOptions } from "./sberbankPayRoute.js";
import { registerSberbankWebhookRoutes } from "./sberbankWebhookHandlers.js";

/**
 * Master Fastify Registration Plugin for Sberbank Acquiring & Webhook Routes.
 * Assembles payment handlers and webhook callbacks in a clean, decoupled DAG.
 */
export async function registerSberbankRoutes(
	app: FastifyInstance,
	options?: RegisterSberbankPayRouteOptions,
): Promise<void> {
	if (options?.container) {
		attachApiContainerToFastify(app, options.container);
	}
	await registerSberbankPaymentRoutes(app, options);
	await registerSberbankWebhookRoutes(app);
}

export default registerSberbankRoutes;

export * from "./types.js";
export * from "./sberbankSecurityHelpers.js";
export * from "./sberbankPaymentHandlers.js";
export * from "./sberbankWebhookHandlers.js";

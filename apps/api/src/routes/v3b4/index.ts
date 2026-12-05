import type { FastifyInstance } from "fastify";
import { registerBookingHubRoutes } from "./bookingHubRoutes.js";
import { registerCurrencyRoutes } from "./currencyRoutes.js";
import { registerDmsAndCorporateRoutes } from "./dmsAndCorporateRoutes.js";

export async function registerV3B4Routes(
	app: FastifyInstance,
): Promise<void> {
	await registerBookingHubRoutes(app);
	await registerDmsAndCorporateRoutes(app);
	await registerCurrencyRoutes(app);
}

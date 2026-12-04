import type { FastifyInstance } from "fastify";
import { registerLabExchangeClinicRoutes } from "./labExchangeClinicRoutes.js";
import { registerLabExchangePartnerRoutes } from "./labExchangePartnerRoutes.js";

export async function registerLabExchangeRoutes(
	app: FastifyInstance,
): Promise<void> {
	await registerLabExchangeClinicRoutes(app);
	await registerLabExchangePartnerRoutes(app);
}

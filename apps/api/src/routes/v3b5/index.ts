import type { FastifyInstance } from "fastify";
import { registerV3B5FleetRoutes } from "./fleetRoutes.js";
import { registerV3B5OpenPlatformRoutes } from "./openPlatformRoutes.js";

export async function registerV3B5Routes(
	app: FastifyInstance,
): Promise<void> {
	await registerV3B5FleetRoutes(app);
	await registerV3B5OpenPlatformRoutes(app);
}

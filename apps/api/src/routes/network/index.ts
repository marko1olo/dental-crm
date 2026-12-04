import type { FastifyInstance } from "fastify";
import { registerNetworkPnlAndClearingRoutes } from "./networkPnlAndClearingRoutes.js";
import { registerNetworkTransfersAndSlotsRoutes } from "./networkTransfersAndSlotsRoutes.js";

/**
 * Маршруты Multi-Branch Network & Franchise HQ (Волна V3-B1).
 */
export async function registerNetworkRoutes(
	app: FastifyInstance,
): Promise<void> {
	await registerNetworkPnlAndClearingRoutes(app);
	await registerNetworkTransfersAndSlotsRoutes(app);
}

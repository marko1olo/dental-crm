import type { FastifyInstance } from "fastify";
import { registerFinancialArmorRoutes } from "./financialArmorRoutes.js";
import { registerFraudAuditRoutes } from "./fraudAuditRoutes.js";
import { registerWarehouseAnalyticsRoutes } from "./warehouseAnalyticsRoutes.js";

export async function registerV3B6Routes(app: FastifyInstance): Promise<void> {
	await registerWarehouseAnalyticsRoutes(app);
	await registerFinancialArmorRoutes(app);
	await registerFraudAuditRoutes(app);
}

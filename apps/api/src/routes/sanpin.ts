import type { FastifyInstance } from "fastify";
import { registerSanpinShiftAutofillRoutes } from "./sanpin/shiftAutofillRoutes.js";
import { registerSanpinSterilizationRoutes } from "./sanpin/sterilizationRoutes.js";
import { registerSanpinSummaryRoutes } from "./sanpin/summaryRoutes.js";

declare module "fastify" {
	interface FastifyRequest {
		user?: { id: string; role?: string; organizationId?: string; [key: string]: unknown };
	}
}

/**
 * SanPiN 3.3686-21 Registers Master Route Facade.
 *
 * Dispatches to modular domain route sub-modules:
 * - Summary & Compliance Dashboard (`summaryRoutes.ts`)
 * - Sterilization Equipment & Logs (`sterilizationRoutes.ts`)
 * - Rapid Shift Autofill Engine (`shiftAutofillRoutes.ts`)
 */
export async function registerSanpinRoutes(app: FastifyInstance): Promise<void> {
	registerSanpinSummaryRoutes(app);
	registerSanpinSterilizationRoutes(app);
	registerSanpinShiftAutofillRoutes(app);
}

export {
	registerSanpinShiftAutofillRoutes,
	registerSanpinSterilizationRoutes,
	registerSanpinSummaryRoutes,
};

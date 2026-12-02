import type { FastifyInstance } from "fastify";
import { registerSystemAuditRoutes } from "./systemAuditHandlers.js";
import { registerSystemConfigRoutes } from "./systemConfigHandlers.js";
import { registerSystemHealthRoutes } from "./systemHealthHandlers.js";
import { registerSystemMaintenanceRoutes } from "./systemMaintenanceHandlers.js";
import { registerSystemSessionRoutes } from "./systemSessionHandlers.js";
import { registerOpsQueuesRoutes } from "./opsQueuesRoutes.js";
import { registerDiagnosticsBundleRoutes } from "./diagnosticsBundleRoutes.js";

export async function registerSystemRoutes(app: FastifyInstance): Promise<void> {
	registerSystemHealthRoutes(app);
	registerSystemConfigRoutes(app);
	registerSystemAuditRoutes(app);
	registerSystemMaintenanceRoutes(app);
	registerSystemSessionRoutes(app);
	registerOpsQueuesRoutes(app);
	registerDiagnosticsBundleRoutes(app);
}

export * from "./types.js";
export * from "./systemHealthHandlers.js";
export * from "./systemConfigHandlers.js";
export * from "./systemAuditHandlers.js";
export * from "./systemMaintenanceHandlers.js";
export * from "./systemSessionHandlers.js";

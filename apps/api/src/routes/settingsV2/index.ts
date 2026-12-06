import type { FastifyInstance } from "fastify";
import { registerAuditRollbackRoutes } from "./auditRollbackRoutes.js";
import { registerClinicPublicLookupRoutes } from "./clinicPublicLookupRoutes.js";
import { registerConfigBundleRoutes } from "./configBundleRoutes.js";
import { registerConnectionTestersRoutes } from "./connectionTestersRoutes.js";
import { registerResolvedAndBatchRoutes } from "./resolvedAndBatchRoutes.js";
import { registerSecretsVaultRoutes } from "./secretsVaultRoutes.js";
import { registerWorkstationsRoutes } from "./workstationsRoutes.js";

export function registerSettingsV2Routes(app: FastifyInstance): void {
	registerResolvedAndBatchRoutes(app);
	registerSecretsVaultRoutes(app);
	registerAuditRollbackRoutes(app);
	registerWorkstationsRoutes(app);
	registerConnectionTestersRoutes(app);
	registerConfigBundleRoutes(app);
	registerClinicPublicLookupRoutes(app);
}

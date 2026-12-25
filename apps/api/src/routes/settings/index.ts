import type { FastifyInstance } from "fastify";
import { attachApiContainerToFastify } from "../../di/createApiContainer.js";
import type { DenteApiContainer } from "../../di/types.js";
import { registerBackupRoutes } from "./backupRoutes.js";
import { registerBranchesRoutes } from "./branchesRoutes.js";
import { registerBrandingRoutes } from "./brandingRoutes.js";
import { registerChairsRoutes } from "./chairsRoutes.js";
import { registerClinicProfileRoutes } from "./clinicProfileRoutes.js";
import { registerProtocolTemplatesRoutes } from "./protocolTemplatesRoutes.js";
import { registerSecurityPolicyRoutes } from "./securityPolicyRoutes.js";
import { registerServiceCatalogRoutes } from "./serviceCatalogRoutes.js";
import { registerStaffSettingsRoutes } from "./staffSettingsRoutes.js";
import { registerUiPreferencesRoutes } from "./uiPreferencesRoutes.js";

export {
	chairMutationRejection,
	chairWorkingHoursRejection,
	clinicProfileMutationRejection,
	parseSettingsPayload,
	protocolTemplateMutationRejection,
	requireSettingsAccess,
	requireSettingsMutationAccess,
	requireSettingsSensitiveReadAccess,
	serviceCatalogMutationRejection,
	staffAuthorityMutationRejection,
	staffMutationRejection,
	staffWorkingHoursRejection,
} from "./helpers.js";

export interface RegisterSettingsRoutesOptions {
	readonly container?: DenteApiContainer | undefined;
}

export async function registerSettingsRoutes(
	app: FastifyInstance,
	options?: RegisterSettingsRoutesOptions,
): Promise<void> {
	if (options?.container) {
		attachApiContainerToFastify(app, options.container);
	}
	registerClinicProfileRoutes(app);
	registerUiPreferencesRoutes(app);
	registerStaffSettingsRoutes(app);
	registerChairsRoutes(app);
	registerServiceCatalogRoutes(app);
	registerProtocolTemplatesRoutes(app);
	registerBackupRoutes(app);
	registerBranchesRoutes(app);
	registerBrandingRoutes(app);
	registerSecurityPolicyRoutes(app);
}

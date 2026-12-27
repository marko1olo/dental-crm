import type { AnyDentalToolEntry } from "../dentalTools/types.js";
import {
	manageAutopilotSequencesTool,
	manageLoyaltyAbonementsTool,
	managePricelistUiAndTemplatesTool,
	manageStaffAndRbacTool,
	testClinicConnectionTool,
} from "./clinicDomainAdminTools.js";
import {
	applyClinicSettingsBatchTool,
	inspectIntegrationSetupReadinessTool,
	requestSecretInputTool,
	rollbackClinicSettingsBatchTool,
	searchAndReadClinicSettingsTool,
} from "./settingsTools.js";

export * from "./integrationSetupMatrix.js";
export * from "./settingsTools.js";
export * from "./clinicDomainAdminTools.js";

export const configuratorToolsRegistry: readonly AnyDentalToolEntry[] = [
	searchAndReadClinicSettingsTool,
	inspectIntegrationSetupReadinessTool,
	applyClinicSettingsBatchTool,
	rollbackClinicSettingsBatchTool,
	requestSecretInputTool,
	managePricelistUiAndTemplatesTool,
	manageLoyaltyAbonementsTool,
	manageAutopilotSequencesTool,
	manageStaffAndRbacTool,
	testClinicConnectionTool,
];

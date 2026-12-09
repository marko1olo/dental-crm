import { aiVoiceSettings } from "./domains/aiVoice.js";
import { autopilotRevenueSettings } from "./domains/autopilotRevenue.js";
import { clinicBranchesSettings } from "./domains/clinicBranches.js";
import { clinicKpiSettings } from "./domains/clinicKpi.js";
import { clinicalEmrSettings } from "./domains/clinicalEmr.js";
import { dataBackupSecuritySettings } from "./domains/dataBackupSecurity.js";
import { financeCashboxSettings } from "./domains/financeCashbox.js";
import { hardwareLanSettings } from "./domains/hardwareLan.js";
import { integrationsChannelsSettings } from "./domains/integrationsChannels.js";
import { localizationAndJurisdictionSettings } from "./domains/localizationAndJurisdiction.js";
import { profileSettings } from "./domains/profile.js";
import { scheduleChairsSettings } from "./domains/scheduleChairs.js";
import type {
	SettingDefinition,
	SettingDomainId,
	SettingsSectionId,
} from "./registryTypes.js";

export const SETTINGS_REGISTRY: readonly SettingDefinition[] = [
	...profileSettings,
	...clinicBranchesSettings,
	...clinicKpiSettings,
	...scheduleChairsSettings,
	...clinicalEmrSettings,
	...financeCashboxSettings,
	...hardwareLanSettings,
	...integrationsChannelsSettings,
	...autopilotRevenueSettings,
	...aiVoiceSettings,
	...dataBackupSecuritySettings,
	...localizationAndJurisdictionSettings,
];

const settingsIndex = new Map<string, SettingDefinition>();
for (const entry of SETTINGS_REGISTRY) {
	if (!settingsIndex.has(entry.key)) {
		settingsIndex.set(entry.key, entry);
	}
}

export const SETTINGS_BY_KEY: ReadonlyMap<string, SettingDefinition> = settingsIndex;

export function getSettingDefinition(key: string): SettingDefinition | undefined {
	return SETTINGS_BY_KEY.get(key);
}

export function getSettingsByDomain(domain: SettingDomainId): readonly SettingDefinition[] {
	return SETTINGS_REGISTRY.filter((entry) => entry.domain === domain);
}

export function getSettingsBySection(section: SettingsSectionId): readonly SettingDefinition[] {
	return SETTINGS_REGISTRY.filter((entry) => entry.section === section);
}

export interface RegistryIntegrityReport {
	readonly valid: boolean;
	readonly totalCount: number;
	readonly errors: readonly string[];
}

export function validateSettingsRegistryIntegrity(): RegistryIntegrityReport {
	const errors: string[] = [];
	const seenKeys = new Set<string>();

	for (const entry of SETTINGS_REGISTRY) {
		if (seenKeys.has(entry.key)) {
			errors.push(`Duplicate setting key: ${entry.key}`);
		}
		seenKeys.add(entry.key);

		if (entry.allowedScopes.length === 0) {
			errors.push(`Setting "${entry.key}" has no allowedScopes`);
		}
		if (entry.titleRu.trim().length === 0) {
			errors.push(`Setting "${entry.key}" has empty titleRu`);
		}
		if (entry.descriptionRu.trim().length === 0) {
			errors.push(`Setting "${entry.key}" has empty descriptionRu`);
		}
		if (entry.keywordsRu.length === 0) {
			errors.push(`Setting "${entry.key}" has empty keywordsRu`);
		}
		const parsedDefault = entry.schema.safeParse(entry.defaultValue);
		if (!parsedDefault.success) {
			errors.push(`Setting "${entry.key}" has invalid defaultValue: ${parsedDefault.error.message}`);
		}
	}

	return {
		valid: errors.length === 0,
		totalCount: SETTINGS_REGISTRY.length,
		errors,
	};
}

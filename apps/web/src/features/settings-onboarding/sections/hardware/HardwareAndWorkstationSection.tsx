import React from "react";
import { HardwareSettingsTab, type HardwareDomainTab } from "../../../../components/settings/HardwareSettingsTab";
import { ConnectionTesterCard } from "../../shared";
import type {
	SettingsSectionNavigateFn,
	SettingsVisibilityContext,
} from "../../shell/types";
import { ClinicDiagnosticsPanel } from "../system/ClinicDiagnosticsPanel";

function parseHardwareDomain(raw?: string): HardwareDomainTab | undefined {
	if (
		raw === "workstation" ||
		raw === "imaging" ||
		raw === "kkt" ||
		raw === "scanners" ||
		raw === "labels" ||
		raw === "audio"
	) {
		return raw;
	}
	return undefined;
}

export interface HardwareAndWorkstationSectionProps {
	readonly resolvedSubTab: string;
	readonly visibility?: SettingsVisibilityContext | undefined;
	readonly clinicTimezone?: string | null | undefined;
	readonly initialHardwareDomain?: string | undefined;
	readonly onNavigateToSection?: SettingsSectionNavigateFn | undefined;
	readonly renderRegistryList: () => React.ReactNode;
}

/**
 * Домен 6 (S4-B): Оборудование, фискальная касса (ККТ), принтеры, рентген-мост
 * и локальные параметры рабочей станции с живыми проверками связи.
 */
export const HardwareAndWorkstationSection: React.FC<HardwareAndWorkstationSectionProps> = ({
	resolvedSubTab,
	visibility,
	clinicTimezone,
	initialHardwareDomain,
	onNavigateToSection,
	renderRegistryList,
}) => {
	if (resolvedSubTab === "parameters") {
		return (
			<div className="space-y-6" data-testid="settings-domain-hardware-parameters">
				<ClinicDiagnosticsPanel
					visibility={visibility}
					clinicTimezone={clinicTimezone}
					onNavigateToSection={onNavigateToSection}
					compact
				/>
				{renderRegistryList()}
			</div>
		);
	}

	return (
		<div className="space-y-6" data-testid="settings-domain-hardware">
			<HardwareSettingsTab
				hideCockpitBar={true}
				initialDomain={parseHardwareDomain(initialHardwareDomain)}
			/>

			<section className="space-y-3 pt-4" aria-label="Живая диагностика оборудования">
				<div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
					<ConnectionTesterCard target="kkt" compact />
					<ConnectionTesterCard target="printer" compact />
					<ConnectionTesterCard target="radiology_bridge" compact />
				</div>
			</section>

			{renderRegistryList()}
		</div>
	);
};

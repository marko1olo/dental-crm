import React from "react";
import { HardwareSettingsTab } from "../../../../components/settings/HardwareSettingsTab";
import { ConnectionTesterCard } from "../../shared";
import type { SettingsVisibilityContext } from "../../shell/types";
import { ClinicDiagnosticsPanel } from "../system/ClinicDiagnosticsPanel";

export interface HardwareAndWorkstationSectionProps {
	readonly resolvedSubTab: string;
	readonly visibility?: SettingsVisibilityContext | undefined;
	readonly renderRegistryList: () => React.ReactNode;
}

/**
 * Домен 6 (S4-B): Оборудование, фискальная касса (ККТ), принтеры, рентген-мост
 * и локальные параметры рабочей станции с живыми проверками связи.
 */
export const HardwareAndWorkstationSection: React.FC<HardwareAndWorkstationSectionProps> = ({
	resolvedSubTab,
	visibility,
	renderRegistryList,
}) => {
	if (resolvedSubTab === "parameters") {
		return (
			<div className="space-y-6" data-testid="settings-domain-hardware-parameters">
				<ClinicDiagnosticsPanel visibility={visibility} compact />
				{renderRegistryList()}
			</div>
		);
	}

	return (
		<div className="space-y-6" data-testid="settings-domain-hardware">
			<HardwareSettingsTab hideCockpitBar={true} />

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

import React from "react";
import { HardwareSettingsTab } from "../../../../components/settings/HardwareSettingsTab";
import { ConnectionTesterCard } from "../../shared";

export interface HardwareAndWorkstationSectionProps {
	readonly resolvedSubTab: string;
	readonly renderRegistryList: () => React.ReactNode;
}

/**
 * Домен 6 (S4-B): Оборудование, фискальная касса (ККТ), принтеры, рентген-мост
 * и локальные параметры рабочей станции с живыми проверками связи.
 */
export const HardwareAndWorkstationSection: React.FC<HardwareAndWorkstationSectionProps> = ({
	resolvedSubTab,
	renderRegistryList,
}) => {
	if (resolvedSubTab === "parameters") {
		return (
			<div className="space-y-6" data-testid="settings-domain-hardware-parameters">
				{renderRegistryList()}
			</div>
		);
	}

	return (
		<div className="space-y-6" data-testid="settings-domain-hardware">
			<HardwareSettingsTab hideCockpitBar={true} />

			<section className="space-y-3 pt-24 md:pt-8" aria-label="Живая диагностика оборудования">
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

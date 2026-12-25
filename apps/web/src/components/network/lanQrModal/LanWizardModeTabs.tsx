import React from "react";
import { Monitor, Smartphone } from "lucide-react";
import { DenteSegmented } from "../../ui";

export type LanWizardMode = "host" | "client";

export interface LanWizardModeTabsProps {
	readonly mode: LanWizardMode;
	readonly onChange: (mode: LanWizardMode) => void;
}

export const LanWizardModeTabs: React.FC<LanWizardModeTabsProps> = ({
	mode,
	onChange,
}) => {
	return (
		<DenteSegmented
			ariaLabel="Режим настройки локальной сети"
			fullWidth
			mobileLayout="grid2"
			size="md"
			value={mode}
			onChange={onChange}
			options={[
				{
					value: "host",
					label: "Главный ПК клиники",
					shortLabel: "Главный ПК",
					icon: <Monitor className="w-4 h-4 shrink-0" />,
					testId: "lan-wizard-mode-host",
				},
				{
					value: "client",
					label: "Подключиться к клинике",
					shortLabel: "Подключиться",
					icon: <Smartphone className="w-4 h-4 shrink-0" />,
					testId: "lan-wizard-mode-client",
				},
			]}
		/>
	);
};

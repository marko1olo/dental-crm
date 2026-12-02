import type React from "react";
import { ShieldCheck } from "lucide-react";
import { DenteBadge, DenteButton } from "../../ui";
import {
	type EMERGENCY_DISPENSE_PRESETS,
	getEmergencyDispensePresets,
} from "../mdlpPresetsData.js";

export interface MdlpEmergencyDrawerProps {
	readonly show: boolean;
	readonly onEmergencyDispense: (preset: (typeof EMERGENCY_DISPENSE_PRESETS)[0]) => void;
}

export const MdlpEmergencyDrawer: React.FC<MdlpEmergencyDrawerProps> = ({
	show,
	onEmergencyDispense,
}) => {
	const presets = getEmergencyDispensePresets();
	if (!show || presets.length === 0) return null;

	return (
		<div className="mdlp-emergency-bypass-box" data-testid="mdlp-emergency-scanner-bypass">
			<div className="mdlp-emergency-title">
				<ShieldCheck className="w-4 h-4 text-emerald-400" />
				<span>Аварийная выдача медикаментов и имплантатов (поломка 2D-сканера или сбой сети):</span>
			</div>
			<div className="mdlp-emergency-pills-row">
				{presets.map((preset) => (
					<DenteButton
						key={preset.label}
						variant="secondary"
						size="sm"
						onClick={() => onEmergencyDispense(preset)}
						data-testid={`emergency-dispense-${preset.shortName.replace(/[^a-zA-Z0-9а-яА-Я]/g, "_")}`}
						title={`Немедленно выдать врачу: ${preset.label}`}
					>
						<DenteBadge tone="neutral">{preset.badge}</DenteBadge>
						<span className="ml-1.5">+ {preset.shortName}</span>
					</DenteButton>
				))}
			</div>
		</div>
	);
};

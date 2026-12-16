import React from "react";
import { DenteSwitch } from "../../ui/DenteSwitch";

export interface ToggleSwitchProps {
	readonly checked: boolean;
	readonly onChange: (nextValue: boolean) => void;
	readonly ariaLabel?: string;
}

export function ToggleSwitch({
	checked,
	onChange,
	ariaLabel,
}: ToggleSwitchProps) {
	return (
		<DenteSwitch
			checked={checked}
			onCheckedChange={onChange}
			ariaLabel={ariaLabel}
		/>
	);
}

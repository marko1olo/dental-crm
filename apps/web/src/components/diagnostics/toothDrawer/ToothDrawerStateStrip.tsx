import React from "react";
import type { ToothState } from "../../odontogram/ToothChart";
import { DenteButton } from "../../ui";

interface ToothDrawerStateStripProps {
	currentState: ToothState;
	onQuickStateSelect: (state: ToothState) => void;
}

const TOOTH_STATE_OPTIONS: readonly { readonly state: ToothState; readonly label: string }[] = [
	{ state: "Healthy", label: "Здоров" },
	{ state: "Caries", label: "Кариес" },
	{ state: "Filled", label: "Пломба" },
	{ state: "Pulpitis", label: "Пульпит" },
	{ state: "Periodontitis", label: "Периодонтит" },
	{ state: "Crown", label: "Коронка" },
	{ state: "Implant", label: "Имплант" },
	{ state: "Planned_Implant", label: "Имплант (план)" },
	{ state: "Missing", label: "Отсутствует" },
];

export const ToothDrawerStateStrip: React.FC<ToothDrawerStateStripProps> = ({
	currentState,
	onQuickStateSelect,
}) => {
	return (
		<div className="dente-drawer-state-strip" role="group" aria-label="Клинический статус зуба">
			{TOOTH_STATE_OPTIONS.map((opt) => {
				const isSelected = currentState === opt.state;
				return (
					<DenteButton
						key={opt.state}
						variant={isSelected ? "primary" : "secondary"}
						size="sm"
						onClick={() => onQuickStateSelect(opt.state)}
						className={`dente-state-quick-chip ${isSelected ? "active" : ""}`}
						data-testid={`tooth-card-state-${opt.state}`}
						title={opt.label}
					>
						{opt.label}
					</DenteButton>
				);
			})}
		</div>
	);
};

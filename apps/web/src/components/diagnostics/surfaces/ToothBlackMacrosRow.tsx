import React from "react";
import {
	type BlackClassificationMacro,
	BLACK_MACROS,
} from "../toothSurfacesConstants";
import { DenteButton } from "../../ui";

interface ToothBlackMacrosRowProps {
	onApplyMacro: (macro: BlackClassificationMacro) => void;
}

export const ToothBlackMacrosRow: React.FC<ToothBlackMacrosRowProps> = ({
	onApplyMacro,
}) => {
	return (
		<div className="dente-macros-chips-row">
			<span className="dente-macros-title">По Блэку:</span>
			{BLACK_MACROS.map((macro) => (
				<DenteButton
					key={macro.id}
					variant="secondary"
					size="sm"
					onClick={() => onApplyMacro(macro)}
					className="dente-macro-chip"
					title={macro.titleRu}
				>
					{macro.label}
				</DenteButton>
			))}
		</div>
	);
};

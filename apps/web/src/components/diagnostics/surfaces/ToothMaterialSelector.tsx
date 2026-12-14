import React from "react";
import type { RestorativeMaterialKey } from "../../odontogram/anatomicalGeometriesTypes";
import type { ToothData } from "../../odontogram/ToothChart";
import { RESTORATIVE_MATERIALS } from "../toothSurfacesConstants";
import { DenteButton } from "../../ui";

interface ToothMaterialSelectorProps {
	toothData?: ToothData | undefined;
	onMaterialChange: (material: RestorativeMaterialKey) => void;
}

export const ToothMaterialSelector: React.FC<ToothMaterialSelectorProps> = ({
	toothData,
	onMaterialChange,
}) => {
	return (
		<div className="dente-material-selection-box">
			<label className="dente-field-label">Пломбировочный / ортопедический материал:</label>
			<div className="dente-materials-grid">
				{RESTORATIVE_MATERIALS.map((mat) => {
					const isSelected = (toothData?.material ?? "composite") === mat.id;
					return (
						<DenteButton
							key={mat.id}
							variant={isSelected ? "primary" : "secondary"}
							size="md"
							multiline
							onClick={() => onMaterialChange(mat.id)}
							className={`dente-material-btn ${isSelected ? "selected" : ""}`}
						>
							<span className="material-title block">{mat.label}</span>
							<span className="material-sub block">{mat.subLabel}</span>
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
};

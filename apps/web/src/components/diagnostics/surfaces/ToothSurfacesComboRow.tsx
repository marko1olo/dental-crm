import React from "react";
import type { SurfaceKey } from "../toothSurfacesConstants";
import { DenteButton } from "../../ui";

interface ToothSurfacesComboRowProps {
	currentSurfaces: SurfaceKey[];
	onSetSurfaces: (surfaces: SurfaceKey[]) => void;
	onClearSurfaces: () => void;
}

export const ToothSurfacesComboRow: React.FC<ToothSurfacesComboRowProps> = ({
	currentSurfaces,
	onSetSurfaces,
	onClearSurfaces,
}) => {
	const isMOD = currentSurfaces.includes("M") && currentSurfaces.includes("O") && currentSurfaces.includes("D");
	const isMO = currentSurfaces.includes("M") && currentSurfaces.includes("O") && !currentSurfaces.includes("D");
	const isOD = currentSurfaces.includes("O") && currentSurfaces.includes("D") && !currentSurfaces.includes("M");

	return (
		<div className="dente-surface-label-row">
			<span className="dente-surface-label">
				Выбор поверхностей поражения: <strong>{currentSurfaces.length > 0 ? currentSurfaces.join("") : "Интактно"}</strong>
			</span>
			<div className="flex items-center gap-1.5">
				<DenteButton
					variant={isMOD ? "primary" : "secondary"}
					size="sm"
					onClick={() => onSetSurfaces(["M", "O", "D"])}
					className={`dente-surface-quick-combo-btn ${isMOD ? "active" : ""}`}
					title="Медиально-окклюзионно-дистальная (MOD)"
				>
					MOD
				</DenteButton>
				<DenteButton
					variant={isMO ? "primary" : "secondary"}
					size="sm"
					onClick={() => onSetSurfaces(["M", "O"])}
					className={`dente-surface-quick-combo-btn ${isMO ? "active" : ""}`}
					title="Медиально-окклюзионная (MO)"
				>
					MO
				</DenteButton>
				<DenteButton
					variant={isOD ? "primary" : "secondary"}
					size="sm"
					onClick={() => onSetSurfaces(["O", "D"])}
					className={`dente-surface-quick-combo-btn ${isOD ? "active" : ""}`}
					title="Окклюзионно-дистальная (OD)"
				>
					OD
				</DenteButton>
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={onClearSurfaces}
					className="dente-text-action-btn"
					title="Очистить поверхности (интактно)"
				>
					Сбросить
				</DenteButton>
			</div>
		</div>
	);
};

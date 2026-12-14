import React from "react";
import type { SurfaceKey, BlackClassificationMacro } from "../toothSurfacesConstants";
import { ToothSurfacesComboRow } from "./ToothSurfacesComboRow";
import { ToothBlackMacrosRow } from "./ToothBlackMacrosRow";
import { DenteButton } from "../../ui";

interface ToothSurfacesCrossDiagramProps {
	currentSurfaces: SurfaceKey[];
	isFrontal: boolean;
	onToggleSurface: (surface: SurfaceKey) => void;
	onSetSurfaces: (surfaces: SurfaceKey[]) => void;
	onClearSurfaces: () => void;
	onApplyMacro: (macro: BlackClassificationMacro) => void;
}

export const ToothSurfacesCrossDiagram: React.FC<ToothSurfacesCrossDiagramProps> = ({
	currentSurfaces,
	isFrontal,
	onToggleSurface,
	onSetSurfaces,
	onClearSurfaces,
	onApplyMacro,
}) => {
	return (
		<div className="dente-surface-interactive-box">
			<ToothSurfacesComboRow
				currentSurfaces={currentSurfaces}
				onSetSurfaces={onSetSurfaces}
				onClearSurfaces={onClearSurfaces}
			/>

			<div className="dente-surface-diagram-container">
				<div className="dente-surface-cross-layout">
					<DenteButton
						variant={currentSurfaces.includes("V") ? "primary" : "secondary"}
						size="md"
						multiline
						onClick={() => onToggleSurface("V")}
						className={`dente-surface-tile tile-top ${currentSurfaces.includes("V") ? "selected" : ""}`}
						title="Вестибулярная / Щечная поверхность (V/B)"
						data-testid="surface-btn-V"
					>
						<span className="tile-letter block">V</span>
						<span className="tile-name block">Вестиб.</span>
					</DenteButton>

					<div className="dente-surface-middle-row">
						<DenteButton
							variant={currentSurfaces.includes("M") ? "primary" : "secondary"}
							size="md"
							multiline
							onClick={() => onToggleSurface("M")}
							className={`dente-surface-tile tile-left ${currentSurfaces.includes("M") ? "selected" : ""}`}
							title="Медиальная поверхность (M)"
							data-testid="surface-btn-M"
						>
							<span className="tile-letter block">M</span>
							<span className="tile-name block">Медиал.</span>
						</DenteButton>

						<DenteButton
							variant={currentSurfaces.includes("O") ? "primary" : "secondary"}
							size="md"
							multiline
							onClick={() => onToggleSurface("O")}
							className={`dente-surface-tile tile-center ${currentSurfaces.includes("O") ? "selected" : ""}`}
							title={isFrontal ? "Режущий край (Incisal)" : "Окклюзионная поверхность (Occlusal)"}
							data-testid="surface-btn-O"
						>
							<span className="tile-letter block">{isFrontal ? "I" : "O"}</span>
							<span className="tile-name block">{isFrontal ? "Реж." : "Окклюз."}</span>
						</DenteButton>

						<DenteButton
							variant={currentSurfaces.includes("D") ? "primary" : "secondary"}
							size="md"
							multiline
							onClick={() => onToggleSurface("D")}
							className={`dente-surface-tile tile-right ${currentSurfaces.includes("D") ? "selected" : ""}`}
							title="Дистальная поверхность (D)"
							data-testid="surface-btn-D"
						>
							<span className="tile-letter block">D</span>
							<span className="tile-name block">Дистал.</span>
						</DenteButton>
					</div>

					<DenteButton
						variant={currentSurfaces.includes("L") ? "primary" : "secondary"}
						size="md"
						multiline
						onClick={() => onToggleSurface("L")}
						className={`dente-surface-tile tile-bottom ${currentSurfaces.includes("L") ? "selected" : ""}`}
						title="Язычная / Нёбная поверхность (L/P)"
						data-testid="surface-btn-L"
					>
						<span className="tile-letter block">L</span>
						<span className="tile-name block">Язычн.</span>
					</DenteButton>
				</div>
			</div>

			<ToothBlackMacrosRow onApplyMacro={onApplyMacro} />
		</div>
	);
};

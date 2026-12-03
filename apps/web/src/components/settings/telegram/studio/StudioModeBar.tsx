import React from "react";
import { Compass, Maximize2, Sliders } from "lucide-react";
import { DenteButton } from "../../../ui";

interface StudioModeBarProps {
	studioMode: "wizard" | "advanced";
	onSelectMode: (mode: "wizard" | "advanced") => void;
	onOpenModal: () => void;
}

export const StudioModeBar: React.FC<StudioModeBarProps> = ({
	studioMode,
	onSelectMode,
	onOpenModal,
}) => {
	return (
		<div className="tg-mode-switch-bar">
			<div className="tg-mode-switch-group" role="tablist">
				<DenteButton
					type="button"
					variant={studioMode === "wizard" ? "secondary" : "ghost"}
					size="sm"
					role="tab"
					aria-selected={studioMode === "wizard"}
					onClick={() => onSelectMode("wizard")}
					className={`tg-mode-btn ${studioMode === "wizard" ? "active" : ""}`}
					leftIcon={<Compass size={15} />}
				>
					<span>Пошаговый мастер запуска (4 шага)</span>
				</DenteButton>

				<DenteButton
					type="button"
					variant={studioMode === "advanced" ? "secondary" : "ghost"}
					size="sm"
					role="tab"
					aria-selected={studioMode === "advanced"}
					onClick={() => onSelectMode("advanced")}
					className={`tg-mode-btn ${studioMode === "advanced" ? "active" : ""}`}
					leftIcon={<Sliders size={15} />}
				>
					<span>Тонкие настройки и пресеты</span>
				</DenteButton>
			</div>

			<div className="tg-mode-meta-actions">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onOpenModal}
					className="tg-fullscreen-btn"
					title="Развернуть студию на весь экран"
					leftIcon={<Maximize2 size={13} />}
				>
					<span>На весь экран</span>
				</DenteButton>
			</div>
		</div>
	);
};

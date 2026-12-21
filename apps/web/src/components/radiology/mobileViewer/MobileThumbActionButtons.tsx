import {
	Contrast,
	RotateCw,
	Ruler,
	Sliders,
	Sparkles,
} from "lucide-react";
import React from "react";
import type { MobileRadiologyFilterToolbarProps } from "./types.js";
import { DenteButton } from "../../ui";

export const MobileThumbActionButtons: React.FC<
	Pick<
		MobileRadiologyFilterToolbarProps,
		| "inverted"
		| "contrast"
		| "enhancementClahe"
		| "isRulerActive"
		| "zoom"
		| "rotationDeg"
		| "onToggleInvert"
		| "onCycleContrast"
		| "onToggleFilterPopover"
		| "onToggleRuler"
		| "onCycleZoom"
		| "onRotate"
	>
> = (p) => {
	return (
		<>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				multiline
				onClick={p.onToggleInvert}
				className={`mobile-radiology-thumb-btn ${p.inverted ? "active" : ""}`}
				data-testid="btn-mobile-thumb-invert"
				aria-label="Инвертировать рентген (Негатив/Позитив)"
				title="Инверсия (Негатив)"
			>
				<span className="mobile-radiology-thumb-content">
					<Contrast size={18} className="shrink-0" aria-hidden="true" />
					<span>Негатив</span>
				</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				multiline
				onClick={p.onCycleContrast}
				onContextMenu={(e) => {
					e.preventDefault();
					p.onToggleFilterPopover();
				}}
				className={`mobile-radiology-thumb-btn ${p.contrast > 1.0 || p.enhancementClahe ? "active" : ""}`}
				data-testid="btn-mobile-thumb-contrast"
				aria-label="Усиление контраста деталей"
				title="Контраст"
			>
				<span className="mobile-radiology-thumb-content">
					<Sparkles size={18} className="shrink-0" aria-hidden="true" />
					<span>
						{p.contrast > 1.0 ? `${Math.round(p.contrast * 100)}%` : "Контраст"}
					</span>
				</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				multiline
				onClick={p.onToggleRuler}
				className={`mobile-radiology-thumb-btn ${p.isRulerActive ? "active" : ""}`}
				data-testid="btn-mobile-thumb-ruler"
				aria-label="Клиническая линейка (мм)"
				title="Линейка (мм)"
			>
				<span className="mobile-radiology-thumb-content">
					<Ruler size={18} className="shrink-0" aria-hidden="true" />
					<span>Линейка</span>
				</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				multiline
				onClick={p.onRotate}
				className={`mobile-radiology-thumb-btn ${p.rotationDeg !== 0 ? "active" : ""}`}
				data-testid="btn-mobile-thumb-rotate"
				aria-label="Повернуть на 90 градусов"
				title="Поворот"
			>
				<span className="mobile-radiology-thumb-content">
					<RotateCw size={18} className="shrink-0" aria-hidden="true" />
					<span>{p.rotationDeg !== 0 ? `${p.rotationDeg}°` : "Поворот"}</span>
				</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				multiline
				onClick={p.onToggleFilterPopover}
				className="mobile-radiology-thumb-btn"
				data-testid="btn-mobile-thumb-sliders"
				aria-label="Тонкие фильтры (яркость, контраст, чёткость)"
				title="Фильтры"
			>
				<span className="mobile-radiology-thumb-content">
					<Sliders size={18} className="shrink-0" aria-hidden="true" />
					<span>Фильтры</span>
				</span>
			</DenteButton>
		</>
	);
};

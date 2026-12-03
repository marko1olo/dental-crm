import {
	Contrast,
	RotateCw,
	Ruler,
	Sliders,
	Sparkles,
	ZoomIn,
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
				onClick={p.onToggleInvert}
				className={`mobile-radiology-thumb-btn h-auto ${p.inverted ? "active" : ""}`}
				data-testid="btn-mobile-thumb-invert"
				aria-label="Инвертировать рентген (Негатив/Позитив)"
				title="Инверсия (Негатив)"
				leftIcon={<Contrast size={19} />}
			>
				<span>Негатив</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={p.onCycleContrast}
				onContextMenu={(e) => {
					e.preventDefault();
					p.onToggleFilterPopover();
				}}
				className={`mobile-radiology-thumb-btn h-auto ${p.contrast > 1.0 || p.enhancementClahe ? "active" : ""}`}
				data-testid="btn-mobile-thumb-contrast"
				aria-label="Усиление контраста деталей"
				title="Контраст"
				leftIcon={<Sparkles size={19} />}
			>
				<span>
					{p.contrast > 1.0 ? `${Math.round(p.contrast * 100)}%` : "Контраст"}
				</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={p.onToggleRuler}
				className={`mobile-radiology-thumb-btn h-auto ${p.isRulerActive ? "active" : ""}`}
				data-testid="btn-mobile-thumb-ruler"
				aria-label="Клиническая линейка (мм)"
				title="Линейка (мм)"
				leftIcon={<Ruler size={19} />}
			>
				<span>Линейка</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={p.onCycleZoom}
				className={`mobile-radiology-thumb-btn h-auto ${p.zoom > 1.0 ? "active" : ""}`}
				data-testid="btn-mobile-thumb-zoom"
				aria-label="Шаг масштаба 1x / 1.5x / 2.0x"
				title="Масштаб"
				leftIcon={<ZoomIn size={19} />}
			>
				<span>{p.zoom > 1.0 ? `${p.zoom.toFixed(1)}x` : "Зум"}</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={p.onRotate}
				className={`mobile-radiology-thumb-btn h-auto ${p.rotationDeg !== 0 ? "active" : ""}`}
				data-testid="btn-mobile-thumb-rotate"
				aria-label="Повернуть на 90 градусов"
				title="Поворот"
				leftIcon={<RotateCw size={19} />}
			>
				<span>{p.rotationDeg !== 0 ? `${p.rotationDeg}°` : "90°"}</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={p.onToggleFilterPopover}
				className="mobile-radiology-thumb-btn h-auto"
				data-testid="btn-mobile-thumb-sliders"
				aria-label="Тонкие фильтры (Яркость, Контраст, CLAHE)"
				title="Фильтры"
				leftIcon={<Sliders size={19} />}
			>
				<span>Фильтры</span>
			</DenteButton>
		</>
	);
};

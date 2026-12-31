import React from "react";
import { Maximize2, Minimize2, RotateCcw } from "lucide-react";
import type { CbctViewportType } from "../cbctMprMath";
import { DenteButton } from "../../ui";

export interface ViewportTopRightControlsProps {
	readonly viewportType: CbctViewportType;
	readonly isMaximized?: boolean | undefined;
	readonly onToggleMaximize?: (() => void) | undefined;
	readonly onResetView?: (() => void) | undefined;
	readonly obliqueAngleDeg?: number | undefined;
	readonly onResetAngle?: (() => void) | undefined;
	readonly isRotating?: boolean | undefined;
	readonly isHandleHovered?: boolean | undefined;
	readonly toolsSlot?: React.ReactNode | undefined;
}

export const ViewportTopRightControls: React.FC<ViewportTopRightControlsProps> = ({
	viewportType, isMaximized = false, onToggleMaximize, onResetView,
	obliqueAngleDeg, onResetAngle, isRotating = false, isHandleHovered = false, toolsSlot,
}) => {
	return (
		<div className="absolute top-2 right-2 pointer-events-auto flex flex-col items-end gap-1 z-30 select-none">
			{onToggleMaximize && (
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={(e) => { e.stopPropagation(); onToggleMaximize(); }}
					className="w-7 h-7 min-w-[28px] min-h-[28px] max-w-[28px] max-h-[28px] px-0 max-md:w-11 max-md:h-11 max-md:max-w-[44px] max-md:max-h-[44px] rounded-md bg-[color-mix(in_srgb,var(--palette-graphite-900)_90%,transparent)] backdrop-blur-sm hover:bg-[var(--palette-graphite-800)] text-[var(--palette-graphite-300)] hover:text-[var(--palette-teal-300)] hover:border-[var(--palette-teal-400)]/50 border border-[var(--line-strong)] shadow-xs"
					title={isMaximized ? "Свернуть квадрант в сетку (двойной клик)" : "Развернуть квадрант на весь экран (двойной клик)"}
					data-testid={isMaximized ? `btn-viewport-collapse-${viewportType}` : `btn-viewport-expand-${viewportType}`}
					data-legacy-testid={`cbct-maximize-${viewportType}-btn`}
					data-expand-testid={`btn-viewport-expand-${viewportType}`}
					data-collapse-testid={`btn-viewport-collapse-${viewportType}`}
					aria-label={isMaximized ? "Свернуть окно" : "Развернуть окно"}
				>
					{isMaximized ? (
						<Minimize2 size={13} className="text-zinc-400 hover:text-cyan-300 transition-colors max-md:w-4 max-md:h-4" />
					) : (
						<Maximize2 size={13} className="text-zinc-400 hover:text-cyan-300 transition-colors max-md:w-4 max-md:h-4" />
					)}
				</DenteButton>
			)}

			{onResetView && (
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={(e) => { e.stopPropagation(); onResetView(); }}
					className="w-7 h-7 min-w-[28px] min-h-[28px] max-w-[28px] max-h-[28px] px-0 max-md:w-11 max-md:h-11 max-md:max-w-[44px] max-md:max-h-[44px] rounded-md bg-[color-mix(in_srgb,var(--palette-graphite-900)_90%,transparent)] backdrop-blur-sm hover:bg-[var(--palette-graphite-800)] text-[var(--palette-graphite-300)] hover:text-[var(--palette-teal-300)] hover:border-[var(--palette-teal-400)]/50 border border-[var(--line-strong)] shadow-xs"
					title="Сбросить позицию среза: поворот 0.0°, масштаб 1.0x, перекрестие по центру"
					data-testid={`cbct-reset-view-${viewportType}-btn`}
					aria-label="Сбросить позицию среза"
				>
					<RotateCcw size={13} className="text-zinc-400 hover:text-cyan-300 transition-colors max-md:w-4 max-md:h-4" />
				</DenteButton>
			)}

			{obliqueAngleDeg !== undefined && (Math.abs(obliqueAngleDeg) > 0.05 || isHandleHovered || isRotating) && (
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={(e) => { e.stopPropagation(); onResetAngle?.(); }}
					className={`h-7 min-h-[28px] max-h-[28px] max-md:h-11 max-md:max-h-[44px] px-2 py-0.5 rounded-md bg-[color-mix(in_srgb,var(--palette-graphite-900)_95%,transparent)] hover:bg-[var(--palette-graphite-800)] backdrop-blur-sm text-xs font-mono font-bold border ${
						isRotating
							? "border-[var(--palette-teal-400)] text-[var(--palette-teal-200)] ring-1 ring-[var(--palette-teal-400)]/50 animate-pulse shadow-[0_0_8px_rgba(6,182,212,0.4)]"
							: isHandleHovered
								? "border-[var(--palette-teal-400)] text-[var(--palette-teal-300)] shadow-md"
								: "border-[var(--palette-teal-400)]/50 hover:border-[var(--palette-teal-400)] text-[var(--palette-teal-300)] hover:text-[var(--palette-teal-200)]"
					} shadow-md gap-1`}
					title={`Угол поворота: ${obliqueAngleDeg > 0 ? "+" : ""}${obliqueAngleDeg.toFixed(1)}° (Нажмите для сброса в 0.0°)`}
					data-testid={`cbct-reset-angle-badge-${viewportType}`}
				>
					<span>∡ {obliqueAngleDeg > 0 ? "+" : ""}{obliqueAngleDeg.toFixed(1)}°</span>
					<RotateCcw size={10} className="inline text-slate-400 hover:text-zinc-200 shrink-0 ml-0.5" />
					<span className="text-[10px] text-slate-400 hover:text-zinc-200 font-bold">0°</span>
				</DenteButton>
			)}

			{toolsSlot}
		</div>
	);
};

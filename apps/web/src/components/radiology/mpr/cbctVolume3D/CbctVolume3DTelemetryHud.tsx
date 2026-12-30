/**
 * DENTE CRM — CBCT 3D Volume Telemetry HUD (Layer 4 Presentation)
 * Standards: DICOM Part 3 PS 3.3, Planmeca Romexis 6.x
 */

import { Compass, Scissors } from "lucide-react";
import React from "react";
import type { CbctVoxelVolume, Point3D } from "../../cbctMprMath";
import { getVolume3DPreset, type Volume3DPresetId } from "../cbctVolume3DMath";

export interface CbctVolume3DTelemetryHudProps {
	readonly volume: CbctVoxelVolume | null;
	readonly activePreset: Volume3DPresetId;
	readonly crosshairMm?: Point3D | undefined;
	readonly yaw: number;
	readonly pitch: number;
	readonly hasActiveClipping: boolean;
	readonly effectiveHibernated: boolean;
	readonly isGpuActive: boolean;
	readonly lastRenderTimeMs?: number | undefined;
	readonly isMarActive: boolean;
	readonly isMaximized?: boolean | undefined;
}

export const CbctVolume3DTelemetryHud: React.FC<CbctVolume3DTelemetryHudProps> = ({
	volume,
	activePreset,
	crosshairMm,
	yaw,
	pitch,
	hasActiveClipping,
	effectiveHibernated,
	isGpuActive,
	lastRenderTimeMs = 1.5,
	isMarActive,
	isMaximized = false,
}) => {
	const activePresetSpec = getVolume3DPreset(activePreset);

	return (
		<div className="absolute bottom-2.5 left-3 right-3 flex items-center justify-between gap-2 text-[11px] leading-none font-sans tabular-nums text-white/90 pointer-events-none z-20 select-none overflow-hidden whitespace-nowrap drop-shadow-[0_1px_2px_rgba(0,0,0,0.95)]">
			<div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-hidden">
				<span className="flex items-center gap-1 text-white font-semibold whitespace-nowrap shrink-0">
					<Compass className="w-3 h-3 text-[var(--palette-teal-200)] shrink-0" />
					<span>3D: {activePresetSpec.shortLabel}</span>
				</span>
				{volume && (
					<div className="flex items-center gap-1.5 min-w-0 overflow-hidden">
						<span className="text-white/50 shrink-0" aria-hidden="true">·</span>
						<span
							className="text-white/90 tabular-nums whitespace-nowrap truncate"
							data-testid="cbct-3d-fov-telemetry"
						>
							{Math.round(volume.dimensions.width * volume.spacingMm.x)} × {Math.round(volume.dimensions.depth * volume.spacingMm.z)} мм
						</span>
						<span
							className={`${isMaximized ? "hidden md:inline" : "hidden"} text-white/85 tabular-nums text-[11px] whitespace-nowrap shrink-0`}
							data-testid="cbct-3d-axis-telemetry"
						>
							{crosshairMm ? `${crosshairMm.x.toFixed(1)}, ${crosshairMm.y.toFixed(1)}, ${crosshairMm.z.toFixed(1)}` : "0.0, 0.0, 0.0"}
						</span>
					</div>
				)}
			</div>

			<div className="flex items-center gap-1.5 shrink-0">
				<span className="hidden md:inline text-white/90 tabular-nums text-[11px] whitespace-nowrap shrink-0">
					{Math.round(yaw)}°/{Math.round(pitch)}°
				</span>
				{hasActiveClipping && (
					<span
						className="text-amber-300 font-semibold flex items-center gap-0.5 text-[11px] whitespace-nowrap shrink-0"
						title="Активно 3D отсечение объема черепа"
						data-testid="cbct-hud-clipping-indicator"
					>
						<Scissors className="w-2.5 h-2.5 shrink-0" />
						<span>Срез</span>
					</span>
				)}
				{effectiveHibernated && (
					<span
						className="text-white/85 flex items-center gap-1 text-[11px] whitespace-nowrap shrink-0"
						data-testid="cbct-hud-hibernation-status"
						title="Вкладка свёрнута: рендерер находится в спящем режиме"
					>
						<span className="w-1 h-1 rounded-full bg-white/80 shrink-0" />
						<span>Пауза</span>
					</span>
				)}
				<span className="hidden md:inline text-white/50 shrink-0" aria-hidden="true">·</span>
				<span
					className="text-white/90 text-[11px] whitespace-nowrap shrink-0"
					data-testid="cbct-hud-gpu-status"
				>
					{isGpuActive ? "3D-режим" : "2D-превью"}
				</span>
				<span
					className={`${isMaximized ? "hidden sm:inline" : "hidden"} text-white/85 text-[11px] whitespace-nowrap shrink-0`}
					data-testid="cbct-hud-mar-status"
				>
					{isMarActive ? "Фильтр металла" : "Без фильтра"}
				</span>
				<span className={`${isMaximized ? "hidden xl:inline" : "hidden"} text-white/80 tabular-nums text-[11px] whitespace-nowrap shrink-0`}>
					{activePresetSpec.huMin}..{activePresetSpec.huMax} HU
				</span>
			</div>
		</div>
	);
};

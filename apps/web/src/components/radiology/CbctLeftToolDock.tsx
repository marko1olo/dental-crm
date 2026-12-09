/**
 * CbctLeftToolDock.tsx — Вертикальная панель инструментов КЛКТ (Romexis / Ez3D-i).
 */

import React, { useState } from "react";
import { Sliders, X } from "lucide-react";
import {
	CBCT_COLORMAP_PRESETS,
	CbctColormapFlyout,
	getNextSharpenAmount,
	type CbctColorMapMode,
	type CbctLeftToolDockProps,
} from "./CbctColormapFlyout";
import { CbctSlabFlyout } from "./CbctSlabFlyout";
import type { SlabProjectionMode } from "./cbctMprMath";
import { CLINICAL_RADIOLOGY_PRESETS } from "./cbctLutMath";
import { CbctLeftDockNavGroup } from "./leftDock/CbctLeftDockNavGroup";
import { CbctLeftDockMeasureGroup } from "./leftDock/CbctLeftDockMeasureGroup";
import { CbctLeftDockFilterGroup } from "./leftDock/CbctLeftDockFilterGroup";
import { CbctLeftDockActionsGroup } from "./leftDock/CbctLeftDockActionsGroup";
import { DenteButton } from "../ui";

export * from "./CbctColormapFlyout";

const QUICK_WL_PRESET_IDS = ["teeth", "bone", "endo", "sinus", "soft", "mip"] as const;

export const CbctLeftToolDock: React.FC<CbctLeftToolDockProps> = ({
	activeTool,
	onSelectTool,
	slabMode = "single",
	onSelectSlabMode,
	slabThicknessMm = 1,
	onChangeSlabThicknessMm,
	activePresetId,
	onSelectPreset,
	colorMap = "grayscale",
	onSelectColorMap,
	sharpenAmount = 0,
	onChangeSharpenAmount,
	onResetView,
	invertColors,
	onToggleInvertColors,
	showDentalArch,
	onToggleDentalArch,
	onOpenDicomFolder,
	windowWidth = 2600,
	windowLevel = 720,
	onChangeWindowWidth,
	onChangeWindowLevel,
	onOpenSettings,
	className = "",
}) => {
	const [openFlyout, setOpenFlyout] = useState<"wl" | "colormap" | "slab" | null>(null);
	const normalizedColorMap: CbctColorMapMode =
		typeof colorMap === "number"
			? (CBCT_COLORMAP_PRESETS[colorMap]?.id ?? "grayscale")
			: (colorMap as CbctColorMapMode);
	const normalizedSlab: SlabProjectionMode =
		slabMode === "mip" || slabMode === "minip" || slabMode === "average"
			? slabMode
			: "single";
	const wlPresets = QUICK_WL_PRESET_IDS
		.map((id) => CLINICAL_RADIOLOGY_PRESETS.find((p) => p.id === id))
		.filter((p): p is NonNullable<typeof p> => Boolean(p));

	return (
		<aside
			className={`hidden md:flex w-[60px] bg-[var(--paper-strong)] border-r border-[var(--line)] flex-col items-center select-none flex-shrink-0 z-20 relative ${className}`}
			data-testid="cbct-left-tool-dock"
		>
			<div className="w-full flex-1 min-h-0 overflow-y-auto no-scrollbar flex flex-col items-center py-1 gap-0.5">
				<CbctLeftDockNavGroup
					activeTool={activeTool}
					onSelectTool={onSelectTool}
					isWlMenuOpen={openFlyout === "wl"}
					onToggleWlMenu={() => setOpenFlyout((prev) => (prev === "wl" ? null : "wl"))}
				/>
				<div className="w-8 h-px bg-[var(--line)] shrink-0 my-0.5" />
				<CbctLeftDockMeasureGroup activeTool={activeTool} onSelectTool={onSelectTool} />
				<div className="w-8 h-px bg-[var(--line)] shrink-0 my-0.5" />
				<CbctLeftDockFilterGroup
					onToggleColormapMenu={() => setOpenFlyout((prev) => (prev === "colormap" ? null : "colormap"))}
					isColormapOpen={openFlyout === "colormap"}
					colorMap={colorMap}
					onToggleSlabMenu={() => setOpenFlyout((prev) => (prev === "slab" ? null : "slab"))}
					isSlabOpen={openFlyout === "slab"}
					sharpenAmount={sharpenAmount}
					onCycleSharpen={() => onChangeSharpenAmount?.(getNextSharpenAmount(sharpenAmount))}
					invertColors={invertColors}
					onToggleInvertColors={onToggleInvertColors}
				/>
				<div className="w-8 h-px bg-[var(--line)] shrink-0 my-0.5" />
				<CbctLeftDockActionsGroup
					showDentalArch={showDentalArch}
					onToggleDentalArch={onToggleDentalArch}
					onOpenDicomFolder={onOpenDicomFolder}
					onOpenSettings={onOpenSettings}
					onResetView={onResetView}
				/>
			</div>

			{openFlyout === "wl" && (
				<div
					role="dialog"
					aria-label="Окно контраста и пресеты"
					data-testid="cbct-wl-flyout"
					className="absolute left-full top-2 ml-2 z-50 w-64 bg-[var(--paper-strong)] border border-[var(--line)] shadow-xl rounded-xl p-3 text-[var(--ink)] flex flex-col gap-2.5"
				>
					<div className="flex items-center justify-between pb-1.5 border-b border-[var(--line)]">
						<span className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ink)]">
							<Sliders className="w-3.5 h-3.5 text-[var(--primary)]" />
							<span>Контраст и яркость</span>
						</span>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => setOpenFlyout(null)}
							className="w-7 h-7 min-w-[28px] min-h-[28px] px-0 text-[var(--ink-muted)] hover:text-[var(--ink)]"
							aria-label="Закрыть меню"
						>
							<X className="w-4 h-4" />
						</DenteButton>
					</div>

					<div className="grid grid-cols-3 gap-1">
						{wlPresets.map((preset) => (
							<DenteButton
								key={preset.id}
								type="button"
								variant={activePresetId === preset.id ? "secondary" : "ghost"}
								size="sm"
								onClick={() => onSelectPreset?.(preset.id)}
								className={`h-7 min-h-[28px] px-1.5 text-[11px] border ${
									activePresetId === preset.id
										? "border-[var(--primary)] bg-[var(--primary)]/15 text-[var(--primary)] font-semibold"
										: "border-[var(--line)] text-[var(--ink-muted)]"
								}`}
							>
								<span>{preset.shortLabel}</span>
							</DenteButton>
						))}
					</div>

					<label className="flex flex-col gap-1 text-[11px]">
						<span className="flex justify-between text-[var(--ink-muted)]">
							<span>Яркость (L)</span>
							<span className="font-mono text-[var(--ink)]">{Math.round(windowLevel)}</span>
						</span>
						<input
							type="range"
							min={-1000}
							max={2500}
							step={10}
							value={windowLevel}
							onChange={(e) => onChangeWindowLevel?.(Number(e.target.value))}
							className="accent-[var(--primary)] cursor-pointer"
						/>
					</label>

					<label className="flex flex-col gap-1 text-[11px]">
						<span className="flex justify-between text-[var(--ink-muted)]">
							<span>Контраст (W)</span>
							<span className="font-mono text-[var(--ink)]">{Math.round(windowWidth)}</span>
						</span>
						<input
							type="range"
							min={300}
							max={5000}
							step={50}
							value={windowWidth}
							onChange={(e) => onChangeWindowWidth?.(Number(e.target.value))}
							className="accent-[var(--primary)] cursor-pointer"
						/>
					</label>
				</div>
			)}

			{openFlyout === "colormap" && (
				<div className="absolute left-full top-16 ml-2 z-50">
					<CbctColormapFlyout
						activeColorMap={normalizedColorMap}
						onSelectColorMap={(mode) => {
							onSelectColorMap?.(mode);
							setOpenFlyout(null);
						}}
						onClose={() => setOpenFlyout(null)}
					/>
				</div>
			)}

			{openFlyout === "slab" && (
				<div className="absolute left-full top-24 ml-2 z-50">
					<CbctSlabFlyout
						normalizedSlabMode={normalizedSlab}
						slabThicknessMm={slabThicknessMm}
						onSelectSlabMode={(mode) => onSelectSlabMode?.(mode)}
						onChangeSlabThicknessMm={onChangeSlabThicknessMm}
						onClose={() => setOpenFlyout(null)}
					/>
				</div>
			)}
		</aside>
	);
};

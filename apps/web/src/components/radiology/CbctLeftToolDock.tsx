/**
 * CbctLeftToolDock.tsx — Вертикальная панель инструментов КЛКТ (Romexis / Ez3D-i).
 */

import React, { useState } from "react";
import { Settings2, Sliders, SunMoon, X } from "lucide-react";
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
import { DenteButton, DenteSelect } from "../ui";

export * from "./CbctColormapFlyout";

const QUICK_WL_PRESET_IDS = ["teeth", "bone", "sinus", "endo", "soft", "mip"] as const;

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
			className={`hidden md:flex w-[56px] bg-[#0b100e] border-r border-[#1f2926] flex-col items-center select-none flex-shrink-0 z-20 relative ${className}`}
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
							data-testid="cbct-wl-flyout-close-btn"
							style={{ padding: 0 }}
							className="w-6 h-6 min-w-[24px] min-h-[24px] inline-flex items-center justify-center rounded-md text-[#b7c7c1] hover:text-white hover:bg-[#1a2421] shrink-0"
							aria-label="Закрыть меню"
						>
							<X className="w-4 h-4 shrink-0" strokeWidth={2.25} />
						</DenteButton>
					</div>

					<div className="grid grid-cols-3 gap-1">
						{wlPresets.slice(0, 3).map((preset) => (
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

					<DenteSelect
						ariaLabel="Режим визуализации КТ"
						testId="cbct-wl-preset-select"
						value={activePresetId || "teeth"}
						onChange={(val) => onSelectPreset?.(val)}
						className="[&>button]:h-7 [&>button]:min-h-[28px] [&>button]:px-2 [&>button]:text-xs"
						options={wlPresets.map((preset) => ({
							value: preset.id,
							label: preset.shortLabel,
						}))}
					/>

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
							data-testid="cbct-wl-flyout-slider-l"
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
							data-testid="cbct-wl-flyout-slider-w"
							className="accent-[var(--primary)] cursor-pointer"
						/>
					</label>

					<div className="flex items-center justify-between gap-1.5 pt-1 border-t border-[var(--line)]">
						{onToggleInvertColors && (
							<DenteButton
								type="button"
								variant={invertColors ? "secondary" : "ghost"}
								size="sm"
								onClick={onToggleInvertColors}
								data-testid="cbct-wl-flyout-invert-btn"
								aria-pressed={Boolean(invertColors)}
								className={`flex-1 h-7 min-h-[28px] px-2 text-[11px] gap-1 border ${
									invertColors
										? "border-[var(--primary)] bg-[var(--primary)]/15 text-[var(--primary)] font-semibold"
										: "border-[var(--line)] text-[var(--ink-muted)]"
								}`}
								leftIcon={<SunMoon className="w-3.5 h-3.5 shrink-0" />}
							>
								<span>Инверсия</span>
							</DenteButton>
						)}
						{onOpenSettings && (
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => {
									setOpenFlyout(null);
									onOpenSettings();
								}}
								data-testid="cbct-wl-flyout-settings-btn"
								className="h-7 min-h-[28px] px-2 text-[11px] gap-1 border border-[var(--line)] text-[var(--ink-muted)] hover:text-[var(--ink)]"
								leftIcon={<Settings2 className="w-3.5 h-3.5 shrink-0 text-[var(--primary)]" />}
							>
								<span>Настройки КТ</span>
							</DenteButton>
						)}
					</div>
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

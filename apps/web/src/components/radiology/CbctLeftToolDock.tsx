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
import { PRIMARY_CLINICAL_RADIOLOGY_PRESETS } from "./cbctLutMath";
import { CbctLeftDockNavGroup } from "./leftDock/CbctLeftDockNavGroup";
import { CbctLeftDockMeasureGroup } from "./leftDock/CbctLeftDockMeasureGroup";
import { CbctLeftDockFilterGroup } from "./leftDock/CbctLeftDockFilterGroup";
import { CbctLeftDockActionsGroup } from "./leftDock/CbctLeftDockActionsGroup";
import {
	CbctMeasurementFlyout,
	type CbctMeasurementActionId,
	type CbctMeasurementHandlers,
} from "./mpr/toolRail/CbctMeasurementFlyout";
import { DenteButton, DenteCheckbox, DenteSelect, DenteSlider } from "../ui";

export * from "./CbctColormapFlyout";

export interface CbctWlScopeToggleProps {
	readonly windowScope: "all" | "active";
	readonly onChangeWindowScope: (scope: "all" | "active") => void;
}

export const CbctWlScopeToggle: React.FC<CbctWlScopeToggleProps> = ({
	windowScope,
	onChangeWindowScope,
}) => (
	<div
		role="group"
		aria-label="Применение контраста к окнам"
		data-testid="cbct-wl-scope-segmented"
		className="grid grid-cols-2 gap-1 p-1 bg-[rgba(255,255,255,0.05)] rounded-xl border border-[rgba(255,255,255,0.14)]"
	>
		{(
			[
				{ id: "all", label: "Все окна", testId: "cbct-wl-scope-all" },
				{ id: "active", label: "Это окно", testId: "cbct-wl-scope-active" },
			] as const
		).map((item) => {
			const active = windowScope === item.id;
			return (
				<DenteButton
					key={item.id}
					type="button"
					variant={active ? "secondary" : "ghost"}
					size="sm"
					onClick={() => onChangeWindowScope(item.id)}
					aria-pressed={active}
					data-testid={item.testId}
					className={`h-8 min-h-[32px] max-md:h-11 max-md:min-h-[44px] px-2 rounded-lg text-[11px] max-md:text-xs font-medium whitespace-nowrap ${
						active
							? "[&.dente-ui-btn]:bg-[rgba(13,148,136,0.28)] [&.dente-ui-btn]:text-[#f1f5f9] [&.dente-ui-btn]:border [&.dente-ui-btn]:border-[#14b8a6] font-semibold shadow-xs"
							: "[&.dente-ui-btn]:bg-transparent [&.dente-ui-btn]:text-[#cbd5e1] hover:[&.dente-ui-btn]:text-[#f1f5f9] [&.dente-ui-btn]:border [&.dente-ui-btn]:border-transparent"
					}`}
				>
					{item.label}
				</DenteButton>
			);
		})}
	</div>
);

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
	gamma = 1.05,
	onChangeGamma,
	denoiseAmount = 0,
	onChangeDenoiseAmount,
	metalArtifactReduction = false,
	onToggleMetalArtifactReduction,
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
	windowScope = "all",
	onChangeWindowScope,
	onOpenSettings,
	onOpenLesionVolume,
	onOpenRidgeWidth,
	className = "",
}) => {
	const [openFlyout, setOpenFlyout] = useState<"wl" | "colormap" | "slab" | null>(null);
	const measurementHandlers: CbctMeasurementHandlers = {
		distance: () => onSelectTool("ruler"),
		angle: () => onSelectTool("angle"),
		density_point: () => onSelectTool("probe"),
		...(onOpenRidgeWidth ? { ridge_width: onOpenRidgeWidth } : {}),
		...(onOpenLesionVolume ? { lesion_volume: onOpenLesionVolume } : {}),
	};
	const activeMeasurementId: CbctMeasurementActionId | null =
		activeTool === "ruler"
			? "distance"
			: activeTool === "angle"
				? "angle"
				: activeTool === "probe"
					? "density_point"
					: null;
	const normalizedColorMap: CbctColorMapMode =
		typeof colorMap === "number"
			? (CBCT_COLORMAP_PRESETS[colorMap]?.id ?? "grayscale")
			: (colorMap as CbctColorMapMode);
	const normalizedSlab: SlabProjectionMode =
		slabMode === "mip" || slabMode === "minip" || slabMode === "average" || slabMode === "sum"
			? slabMode
			: "single";
	const wlPresets = PRIMARY_CLINICAL_RADIOLOGY_PRESETS;

	return (
		<aside
			className={`hidden md:flex w-[76px] bg-[#0b100e] border-r border-[#1f2926] flex-col items-center select-none flex-shrink-0 z-20 relative ${className}`}
			data-testid="cbct-left-tool-dock"
		>
			<div className="w-full flex-1 min-h-0 overflow-y-auto no-scrollbar flex flex-col items-center py-2 gap-1">
				<CbctLeftDockNavGroup
					activeTool={activeTool}
					onSelectTool={onSelectTool}
					isWlMenuOpen={openFlyout === "wl"}
					onToggleWlMenu={() => setOpenFlyout((prev) => (prev === "wl" ? null : "wl"))}
				/>
				<div className="w-9 h-px bg-[var(--line)] shrink-0 my-1.5" />
				<CbctMeasurementFlyout
					handlers={measurementHandlers}
					activeMeasurementId={activeMeasurementId}
				/>
				<CbctLeftDockMeasureGroup activeTool={activeTool} onSelectTool={onSelectTool} />
				<div className="w-9 h-px bg-[var(--line)] shrink-0 my-1.5" />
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
				<div className="w-9 h-px bg-[var(--line)] shrink-0 my-1.5" />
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
					data-radiology-darkroom="true"
					data-theme="dark"
					style={{ colorScheme: "dark" }}
					className="absolute left-full top-2 ml-2 z-50 w-72 max-h-[calc(100vh-120px)] overflow-y-auto bg-[#0f1614] border border-[#24312d] shadow-2xl rounded-xl p-3 text-[#f1f5f9] flex flex-col gap-2.5"
				>
					<div className="flex items-center justify-between pb-1.5 border-b border-[#24312d]">
						<span className="flex items-center gap-1.5 text-xs font-semibold text-[#f1f5f9]">
							<Sliders className="w-3.5 h-3.5 text-[#5eead4]" />
							<span>Контраст и яркость</span>
						</span>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => setOpenFlyout(null)}
							data-testid="cbct-wl-flyout-close-btn"
							style={{ padding: 0 }}
							className="w-8 h-8 min-w-[32px] min-h-[32px] inline-flex items-center justify-center rounded-md text-[#cbd5e1] hover:text-[#f1f5f9] hover:bg-[#1a2421] shrink-0"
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
								variant="secondary"
								size="sm"
								onClick={() => onSelectPreset?.(preset.id)}
								className={`h-8 min-h-[32px] px-1.5 text-[11px] whitespace-nowrap ${
									activePresetId === preset.id
										? "[&.dente-ui-btn]:border-[#14b8a6] [&.dente-ui-btn]:bg-[rgba(13,148,136,0.28)] [&.dente-ui-btn]:text-[#f1f5f9] font-semibold"
										: "[&.dente-ui-btn]:border-[rgba(255,255,255,0.16)] [&.dente-ui-btn]:bg-[rgba(255,255,255,0.06)] [&.dente-ui-btn]:text-[#e2e8f0] hover:[&.dente-ui-btn]:bg-[rgba(255,255,255,0.12)]"
								}`}
							>
								<span>{preset.shortLabel}</span>
							</DenteButton>
						))}
					</div>

					<DenteSelect
						ariaLabel="Режим визуализации КТ"
						testId="cbct-wl-preset-select"
						menuPlacement="right"
						value={activePresetId || "teeth"}
						onChange={(val) => onSelectPreset?.(val)}
						className="[&>button]:h-8 [&>button]:min-h-[32px] [&>button]:px-2 [&>button]:text-xs [&>button]:bg-[rgba(255,255,255,0.06)] [&>button]:border-[rgba(255,255,255,0.18)]"
						options={wlPresets.map((preset) => ({
							value: preset.id,
							label: preset.shortLabel,
						}))}
					/>

					{onChangeWindowScope && (
						<CbctWlScopeToggle
							windowScope={windowScope}
							onChangeWindowScope={onChangeWindowScope}
						/>
					)}

					<DenteSlider
						label="Яркость (L)"
						min={-1000}
						max={3000}
						step={10}
						value={windowLevel}
						formatValue={(val) => String(Math.round(val))}
						onChange={(val) => onChangeWindowLevel?.(val)}
						testId="cbct-wl-flyout-slider-l"
					/>

					<DenteSlider
						label="Контраст (W)"
						min={300}
						max={5000}
						step={50}
						value={windowWidth}
						formatValue={(val) => String(Math.round(val))}
						onChange={(val) => onChangeWindowWidth?.(val)}
						testId="cbct-wl-flyout-slider-w"
					/>

					{(onChangeGamma || onChangeDenoiseAmount || onToggleMetalArtifactReduction) && (
						<div className="flex flex-col gap-2 pt-1.5 border-t border-[var(--line)]">
							<span className="text-[10px] font-semibold text-[var(--ink-muted)]">
								Качество среза
							</span>
							{onChangeGamma && (
								<DenteSlider
									label="Гамма"
									min={0.4}
									max={2.4}
									step={0.05}
									value={gamma}
									formatValue={(val) => val.toFixed(2).replace(".", ",")}
									onChange={onChangeGamma}
									showMinMax
									testId="cbct-wl-flyout-slider-gamma"
								/>
							)}
							{onChangeDenoiseAmount && (
								<DenteSlider
									label="Шумоподавление"
									min={0}
									max={1}
									step={0.05}
									value={denoiseAmount}
									unit="%"
									formatValue={(val) => String(Math.round(val * 100))}
									onChange={onChangeDenoiseAmount}
									showMinMax
									testId="cbct-wl-flyout-slider-denoise"
								/>
							)}
							{onToggleMetalArtifactReduction && (
								<DenteCheckbox
									checked={metalArtifactReduction}
									onCheckedChange={onToggleMetalArtifactReduction}
									label="Меньше полос от металла"
									data-testid="cbct-wl-flyout-toggle-metal-reduction"
								/>
							)}
						</div>
					)}

					<div className="flex items-center justify-between gap-1.5 pt-1 border-t border-[#24312d]">
						{onToggleInvertColors && (
							<DenteButton
								type="button"
								variant={invertColors ? "secondary" : "ghost"}
								size="sm"
								onClick={onToggleInvertColors}
								data-testid="cbct-wl-flyout-invert-btn"
								aria-pressed={Boolean(invertColors)}
								className={`flex-1 h-8 min-h-[32px] px-2 text-[11px] gap-1 whitespace-nowrap ${
									invertColors
										? "[&.dente-ui-btn]:border-[#14b8a6] [&.dente-ui-btn]:bg-[rgba(13,148,136,0.28)] [&.dente-ui-btn]:text-[#f1f5f9] font-semibold"
										: "[&.dente-ui-btn]:border-[rgba(255,255,255,0.16)] [&.dente-ui-btn]:bg-[rgba(255,255,255,0.06)] [&.dente-ui-btn]:text-[#e2e8f0] hover:[&.dente-ui-btn]:bg-[rgba(255,255,255,0.12)]"
								}`}
								leftIcon={<SunMoon className="w-3.5 h-3.5 shrink-0" />}
							>
								<span>Инверсия</span>
							</DenteButton>
						)}
						{onOpenSettings && (
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => {
									setOpenFlyout(null);
									onOpenSettings();
								}}
								data-testid="cbct-wl-flyout-settings-btn"
								className="h-8 min-h-[32px] px-2 text-[11px] gap-1 [&.dente-ui-btn]:border-[rgba(255,255,255,0.16)] [&.dente-ui-btn]:bg-[rgba(255,255,255,0.06)] [&.dente-ui-btn]:text-[#e2e8f0] hover:[&.dente-ui-btn]:bg-[rgba(255,255,255,0.12)] whitespace-nowrap"
								leftIcon={<Settings2 className="w-3.5 h-3.5 shrink-0 text-[#5eead4]" />}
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

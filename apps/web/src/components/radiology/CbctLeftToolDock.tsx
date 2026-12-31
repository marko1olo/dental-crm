/**
 * CbctLeftToolDock.tsx — Вертикальная панель инструментов КЛКТ (Romexis / Ez3D-i).
 */

import React, { useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Settings2, Sliders, SunMoon, X } from "lucide-react";
import { OVERLAY_PRIORITY, useOverlayEscapeStack } from "../../hooks/useOverlayEscapeStack";
import {
	CBCT_COLORMAP_PRESETS,
	CbctColormapFlyout,
	getNextSharpenAmount,
	type CbctColorMapMode,
	type CbctLeftToolDockProps,
} from "./CbctColormapFlyout";
import { CbctSlabFlyout } from "./CbctSlabFlyout";
import type { SlabProjectionMode } from "./cbctMprMath";
import { computeAdaptiveTissueLevels } from "./mpr/cbctHistogramLevels";
import {
	CbctViewportWindowOverrideBadge,
	CbctWindowHistogramControl,
	computeOraxisDensityPresets,
	resolveAdaptiveWindowBounds,
} from "./mpr/windowPanel";
import { CbctLeftDockNavGroup } from "./leftDock/CbctLeftDockNavGroup";
import { CbctLeftDockMeasureGroup } from "./leftDock/CbctLeftDockMeasureGroup";
import { CbctLeftDockFilterGroup } from "./leftDock/CbctLeftDockFilterGroup";
import { CbctLeftDockActionsGroup } from "./leftDock/CbctLeftDockActionsGroup";
import {
	CbctMeasurementFlyout,
	type CbctMeasurementActionId,
	type CbctMeasurementHandlers,
} from "./mpr/toolRail/CbctMeasurementFlyout";
import { DenteButton, DenteCheckbox, DenteSlider } from "../ui";
import { DARKROOM_TOKEN_SCOPE } from "../imaging/darkroomTokens";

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
							? "[&.dente-ui-btn]:bg-[rgba(94,234,212,0.16)] [&.dente-ui-btn]:text-[var(--palette-graphite-100)] [&.dente-ui-btn]:border [&.dente-ui-btn]:border-[var(--palette-teal-500)] font-semibold shadow-xs"
							: "[&.dente-ui-btn]:bg-transparent [&.dente-ui-btn]:text-[var(--palette-graphite-200)] hover:[&.dente-ui-btn]:text-[var(--palette-graphite-100)] [&.dente-ui-btn]:border [&.dente-ui-btn]:border-transparent"
					}`}
				>
					{item.label}
				</DenteButton>
			);
		})}
	</div>
);

const DOCK_HISTOGRAM_MAX_SAMPLES = 65_536;

export interface CbctDesktopWlFlyoutProps {
	readonly volume?: CbctLeftToolDockProps["volume"];
	readonly activePresetId?: string | undefined;
	readonly onSelectPreset?: ((presetId: string) => void) | undefined;
	readonly windowWidth: number;
	readonly windowLevel: number;
	readonly onChangeWindowWidth?: ((val: number) => void) | undefined;
	readonly onChangeWindowLevel?: ((val: number) => void) | undefined;
	readonly windowScope: "all" | "active";
	readonly onChangeWindowScope?: ((scope: "all" | "active") => void) | undefined;
	readonly activeViewportLabel?: string | undefined;
	readonly hasActiveViewportWindowOverride?: boolean | undefined;
	readonly onResetViewportWindow?: (() => void) | undefined;
	readonly onSelectSlabMode?: CbctLeftToolDockProps["onSelectSlabMode"];
	readonly onChangeSlabThicknessMm?: CbctLeftToolDockProps["onChangeSlabThicknessMm"];
	readonly sharpenAmount: number;
	readonly onChangeSharpenAmount?: ((val: number) => void) | undefined;
	readonly gamma: number;
	readonly onChangeGamma?: ((val: number) => void) | undefined;
	readonly denoiseAmount: number;
	readonly onChangeDenoiseAmount?: ((val: number) => void) | undefined;
	readonly interpolationMethod?: CbctLeftToolDockProps["interpolationMethod"];
	readonly onChangeInterpolationMethod?: CbctLeftToolDockProps["onChangeInterpolationMethod"];
	readonly colorMap: CbctColorMapMode;
	readonly onSelectColorMap?: ((mode: CbctColorMapMode) => void) | undefined;
	readonly metalArtifactReduction: boolean;
	readonly onToggleMetalArtifactReduction?: ((next: boolean) => void) | undefined;
	readonly invertColors?: boolean | undefined;
	readonly onToggleInvertColors?: (() => void) | undefined;
	readonly onOpenSettings?: (() => void) | undefined;
	readonly onClose: () => void;
	readonly anchorPos?: { readonly top: number; readonly left: number } | null | undefined;
}

export const CbctDesktopWlFlyout: React.FC<CbctDesktopWlFlyoutProps> = ({
	volume,
	activePresetId,
	onSelectPreset,
	windowWidth,
	windowLevel,
	onChangeWindowWidth,
	onChangeWindowLevel,
	windowScope,
	onChangeWindowScope,
	activeViewportLabel,
	hasActiveViewportWindowOverride = false,
	onResetViewportWindow,
	onSelectSlabMode,
	onChangeSlabThicknessMm,
	sharpenAmount,
	onChangeSharpenAmount,
	gamma,
	onChangeGamma,
	denoiseAmount,
	onChangeDenoiseAmount,
	interpolationMethod,
	onChangeInterpolationMethod,
	colorMap,
	onSelectColorMap,
	metalArtifactReduction,
	onToggleMetalArtifactReduction,
	invertColors,
	onToggleInvertColors,
	onOpenSettings,
	onClose,
	anchorPos,
}) => {
	const adaptiveLevels = useMemo(() => {
		if (!volume?.data || volume.isDisposed || volume.data.length === 0) return null;
		return computeAdaptiveTissueLevels(volume.data, {
			dimensions: volume.dimensions,
			maxSamples: DOCK_HISTOGRAM_MAX_SAMPLES,
		});
	}, [volume]);
	const densityPresets = useMemo(
		() => computeOraxisDensityPresets(adaptiveLevels),
		[adaptiveLevels],
	);
	const sliderBounds = useMemo(
		() => resolveAdaptiveWindowBounds(adaptiveLevels, windowWidth, windowLevel),
		[adaptiveLevels, windowWidth, windowLevel],
	);
	const isUnsignedScale = Boolean(adaptiveLevels && adaptiveLevels.min >= 0 && adaptiveLevels.max > 500);
	const windowUnit = isUnsignedScale ? undefined : "HU";
	const isCubicInterpolation =
		interpolationMethod === "catmull_rom" || interpolationMethod === "b_spline";

	return (
		<div
			role="dialog"
			aria-label="Окно контраста и пресеты"
			data-testid="cbct-wl-flyout"
			data-radiology-darkroom="true"
			data-theme="dark"
			style={
				anchorPos
					? {
							...DARKROOM_TOKEN_SCOPE,
							colorScheme: "dark",
							position: "fixed",
							top: `${anchorPos.top}px`,
							left: `${anchorPos.left}px`,
						}
					: { ...DARKROOM_TOKEN_SCOPE, colorScheme: "dark" }
			}
			className={`${
				anchorPos ? "z-[140]" : "absolute left-full top-2 ml-2 z-50"
			} w-80 max-w-[320px] max-h-[calc(100vh-120px)] overflow-y-auto bg-[var(--palette-graphite-900)] border border-[rgba(150,180,172,0.22)] shadow-2xl rounded-xl p-3 text-[var(--palette-graphite-100)] flex flex-col gap-2.5 [&>*]:shrink-0`}
		>
			<div className="shrink-0 flex items-center justify-between pb-1.5 border-b border-[rgba(150,180,172,0.22)]">
				<span className="flex items-center gap-1.5 text-xs font-semibold text-[var(--palette-graphite-100)]">
					<Sliders className="w-3.5 h-3.5 text-[var(--palette-teal-300)]" />
					<span>Контраст и яркость</span>
				</span>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onClose}
					data-testid="cbct-wl-flyout-close-btn"
					style={{ padding: 0 }}
					className="w-8 h-8 min-w-[32px] min-h-[32px] inline-flex items-center justify-center rounded-md text-[var(--palette-graphite-200)] hover:text-[var(--palette-graphite-100)] hover:bg-[var(--palette-graphite-750)] shrink-0"
					aria-label="Закрыть меню"
					leftIcon={<X className="w-4 h-4 shrink-0" strokeWidth={2.25} />}
				/>
			</div>

			{onChangeWindowScope && (
				<div className="shrink-0 flex flex-col gap-1.5">
					<CbctWlScopeToggle
						windowScope={windowScope}
						onChangeWindowScope={onChangeWindowScope}
					/>
					{(windowScope === "active" || hasActiveViewportWindowOverride) && onResetViewportWindow && (
						<div className="flex items-center justify-between gap-2 min-h-[22px]">
							<span className="text-[11px] text-[var(--palette-graphite-300)] truncate">
								{activeViewportLabel
									? `«${activeViewportLabel}»: своё окно`
									: "Только текущее окно"}
							</span>
							<CbctViewportWindowOverrideBadge
								viewportLabel={activeViewportLabel ?? "текущее окно"}
								onReset={onResetViewportWindow}
								testId="cbct-wl-flyout-override-badge"
							/>
						</div>
					)}
				</div>
			)}

			<div className="shrink-0 grid grid-cols-2 gap-1" data-testid="cbct-wl-flyout-presets-grid">
				{densityPresets.map((preset) => {
					const isActive =
						activePresetId === preset.id ||
						(activePresetId === undefined &&
							Math.abs(windowWidth - preset.windowWidth) <= 50 &&
							Math.abs(windowLevel - preset.windowLevel) <= 30);
					return (
						<DenteButton
							key={preset.id}
							type="button"
							variant="secondary"
							size="sm"
							aria-pressed={isActive}
							onClick={() => {
								onSelectPreset?.(preset.id);
								onChangeWindowWidth?.(preset.windowWidth);
								onChangeWindowLevel?.(preset.windowLevel);
								onSelectSlabMode?.(preset.slabMode);
								onChangeSlabThicknessMm?.(preset.slabThicknessMm);
							}}
							data-testid={`cbct-wl-flyout-preset-${preset.id}`}
							title={preset.descriptionRu}
							className={`h-8 min-h-[32px] px-1.5 text-[11px] whitespace-nowrap w-full ${
								isActive
									? "[&.dente-ui-btn]:border-[var(--palette-teal-500)] [&.dente-ui-btn]:bg-[rgba(94,234,212,0.16)] [&.dente-ui-btn]:text-[var(--palette-graphite-100)] font-semibold"
									: "[&.dente-ui-btn]:border-[rgba(255,255,255,0.16)] [&.dente-ui-btn]:bg-[rgba(255,255,255,0.06)] [&.dente-ui-btn]:text-[var(--palette-graphite-100)] hover:[&.dente-ui-btn]:bg-[rgba(255,255,255,0.12)]"
							}`}
						>
							<span>{preset.label}</span>
						</DenteButton>
					);
				})}
			</div>

			<div className="shrink-0">
				<CbctWindowHistogramControl
					volume={volume}
					levels={adaptiveLevels}
					windowWidth={windowWidth}
					windowLevel={windowLevel}
					onChangeWindow={(nextWidth, nextLevel) => {
						onChangeWindowWidth?.(nextWidth);
						onChangeWindowLevel?.(nextLevel);
					}}
					testId="cbct-wl-flyout-histogram"
				/>
			</div>

			<div className="shrink-0">
				<DenteSlider
					label="Уровень (L)"
					min={sliderBounds.wlMin}
					max={sliderBounds.wlMax}
					step={sliderBounds.wlStep}
					value={windowLevel}
					unit={windowUnit}
					formatValue={(val) => String(Math.round(val))}
					onChange={(val) => onChangeWindowLevel?.(val)}
					testId="cbct-wl-flyout-slider-l"
				/>
			</div>

			<div className="shrink-0">
				<DenteSlider
					label="Ширина (W)"
					min={sliderBounds.wwMin}
					max={sliderBounds.wwMax}
					step={sliderBounds.wwStep}
					value={windowWidth}
					unit={windowUnit}
					formatValue={(val) => String(Math.round(val))}
					onChange={(val) => onChangeWindowWidth?.(val)}
					testId="cbct-wl-flyout-slider-w"
				/>
			</div>

			{(onChangeSharpenAmount ||
				onChangeGamma ||
				onChangeDenoiseAmount ||
				onChangeInterpolationMethod ||
				onSelectColorMap ||
				onToggleMetalArtifactReduction) && (
				<div className="shrink-0 flex flex-col gap-2 pt-1.5 border-t border-[rgba(150,180,172,0.22)]">
					<span className="text-[11px] font-semibold text-[var(--palette-graphite-300)]">
						Качество изображения
					</span>
					{onChangeSharpenAmount && (
						<DenteSlider
							label="Резкость"
							min={0}
							max={1}
							step={0.05}
							value={sharpenAmount}
							unit="%"
							formatValue={(val) => String(Math.round(val * 100))}
							onChange={onChangeSharpenAmount}
							showMinMax
							testId="cbct-wl-flyout-slider-sharpen"
						/>
					)}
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
					{onChangeInterpolationMethod && (
						<DenteCheckbox
							checked={isCubicInterpolation}
							onCheckedChange={(checked) =>
								onChangeInterpolationMethod(checked ? "catmull_rom" : "bilinear")
							}
							label="Кубическая интерполяция"
							data-testid="cbct-wl-flyout-toggle-cubic-interp"
						/>
					)}
					{onSelectColorMap && (
						<DenteCheckbox
							checked={colorMap === "bone_density"}
							onCheckedChange={(checked) =>
								onSelectColorMap(checked ? "bone_density" : "grayscale")
							}
							label="Цвет по плотности"
							data-testid="cbct-wl-flyout-toggle-density-color"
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

			<div className="shrink-0 flex items-center justify-between gap-1.5 pt-1 border-t border-[rgba(150,180,172,0.22)]">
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
								? "[&.dente-ui-btn]:border-[var(--palette-teal-500)] [&.dente-ui-btn]:bg-[rgba(94,234,212,0.16)] [&.dente-ui-btn]:text-[var(--palette-graphite-100)] font-semibold"
								: "[&.dente-ui-btn]:border-[rgba(255,255,255,0.16)] [&.dente-ui-btn]:bg-[rgba(255,255,255,0.06)] [&.dente-ui-btn]:text-[var(--palette-graphite-100)] hover:[&.dente-ui-btn]:bg-[rgba(255,255,255,0.12)]"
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
							onClose();
							onOpenSettings();
						}}
						data-testid="cbct-wl-flyout-settings-btn"
						className="h-8 min-h-[32px] px-2 text-[11px] gap-1 [&.dente-ui-btn]:border-[rgba(255,255,255,0.16)] [&.dente-ui-btn]:bg-[rgba(255,255,255,0.06)] [&.dente-ui-btn]:text-[var(--palette-graphite-100)] hover:[&.dente-ui-btn]:bg-[rgba(255,255,255,0.12)] whitespace-nowrap"
						leftIcon={<Settings2 className="w-3.5 h-3.5 shrink-0 text-[var(--palette-teal-300)]" />}
					>
						<span>Настройки КТ</span>
					</DenteButton>
				)}
			</div>
		</div>
	);
};

export const CbctLeftToolDock: React.FC<CbctLeftToolDockProps> = ({
	activeTool,
	onSelectTool,
	volume,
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
	interpolationMethod,
	onChangeInterpolationMethod,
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
	activeViewportLabel,
	hasActiveViewportWindowOverride = false,
	onResetViewportWindow,
	onOpenSettings,
	onOpenLesionVolume,
	onOpenRidgeWidth,
	className = "",
}) => {
	const [openFlyout, setOpenFlyout] = useState<"wl" | "colormap" | "slab" | null>(null);
	const dockAsideRef = useRef<HTMLElement | null>(null);
	const [wlAnchorPos, setWlAnchorPos] = useState<{ readonly top: number; readonly left: number } | null>(null);
	const measurementHandlers: CbctMeasurementHandlers = {
		distance: () => onSelectTool("ruler"),
		angle: () => onSelectTool("angle"),
		area: () => onSelectTool("area"),
		density_point: () => onSelectTool("probe"),
		arrow_label: () => onSelectTool("arrow_label"),
		...(onOpenRidgeWidth ? { ridge_width: onOpenRidgeWidth } : {}),
		...(onOpenLesionVolume ? { lesion_volume: onOpenLesionVolume } : {}),
	};
	const activeMeasurementId: CbctMeasurementActionId | null =
		activeTool === "ruler"
			? "distance"
			: activeTool === "angle"
				? "angle"
				: activeTool === "area"
					? "area"
					: activeTool === "probe"
						? "density_point"
						: activeTool === "arrow_label"
							? "arrow_label"
							: null;
	const normalizedColorMap: CbctColorMapMode =
		typeof colorMap === "number"
			? (CBCT_COLORMAP_PRESETS[colorMap]?.id ?? "grayscale")
			: (colorMap as CbctColorMapMode);
	const normalizedSlab: SlabProjectionMode =
		slabMode === "mip" || slabMode === "minip" || slabMode === "average" || slabMode === "sum"
			? slabMode
			: "single";

	const handleToggleWlMenu = () => {
		setOpenFlyout((prev) => {
			if (prev === "wl") return null;
			const rect = dockAsideRef.current?.getBoundingClientRect();
			if (rect) {
				setWlAnchorPos({
					top: Math.max(8, Math.round(rect.top + 8)),
					left: Math.round(rect.right + 8),
				});
			} else {
				setWlAnchorPos(null);
			}
			return "wl";
		});
	};

	useOverlayEscapeStack({
		id: "cbct-left-dock-wl-flyout",
		isOpen: openFlyout === "wl",
		priority: OVERLAY_PRIORITY.POPOVER,
		onClose: () => {
			setOpenFlyout(null);
			return true;
		},
	});

	useOverlayEscapeStack({
		id: "cbct-left-dock-colormap-flyout",
		isOpen: openFlyout === "colormap",
		priority: OVERLAY_PRIORITY.POPOVER,
		onClose: () => {
			setOpenFlyout(null);
			return true;
		},
	});

	useOverlayEscapeStack({
		id: "cbct-left-dock-slab-flyout",
		isOpen: openFlyout === "slab",
		priority: OVERLAY_PRIORITY.POPOVER,
		onClose: () => {
			setOpenFlyout(null);
			return true;
		},
	});

	const wlFlyoutDialog =
		openFlyout === "wl" ? (
			<CbctDesktopWlFlyout
				volume={volume}
				activePresetId={activePresetId}
				onSelectPreset={onSelectPreset}
				windowWidth={windowWidth}
				windowLevel={windowLevel}
				onChangeWindowWidth={onChangeWindowWidth}
				onChangeWindowLevel={onChangeWindowLevel}
				windowScope={windowScope}
				onChangeWindowScope={onChangeWindowScope}
				activeViewportLabel={activeViewportLabel}
				hasActiveViewportWindowOverride={hasActiveViewportWindowOverride}
				onResetViewportWindow={onResetViewportWindow}
				onSelectSlabMode={onSelectSlabMode}
				onChangeSlabThicknessMm={onChangeSlabThicknessMm}
				sharpenAmount={sharpenAmount}
				onChangeSharpenAmount={onChangeSharpenAmount}
				gamma={gamma}
				onChangeGamma={onChangeGamma}
				denoiseAmount={denoiseAmount}
				onChangeDenoiseAmount={onChangeDenoiseAmount}
				interpolationMethod={interpolationMethod}
				onChangeInterpolationMethod={onChangeInterpolationMethod}
				colorMap={normalizedColorMap}
				onSelectColorMap={onSelectColorMap}
				metalArtifactReduction={metalArtifactReduction}
				onToggleMetalArtifactReduction={onToggleMetalArtifactReduction}
				invertColors={invertColors}
				onToggleInvertColors={onToggleInvertColors}
				onOpenSettings={onOpenSettings}
				onClose={() => setOpenFlyout(null)}
				anchorPos={wlAnchorPos}
			/>
		) : null;

	return (
		<aside
			ref={dockAsideRef}
			data-radiology-darkroom="true"
			style={{ ...DARKROOM_TOKEN_SCOPE, colorScheme: "dark" }}
			className={`hidden md:flex w-[76px] bg-[var(--palette-graphite-950)] border-r border-[var(--palette-graphite-750)] flex-col items-center select-none flex-shrink-0 z-20 relative ${className}`}
			data-testid="cbct-left-tool-dock"
		>
			<div className="w-full flex-1 min-h-0 overflow-y-auto no-scrollbar flex flex-col items-center py-2 gap-1">
				<CbctLeftDockNavGroup
					activeTool={activeTool}
					onSelectTool={onSelectTool}
					isWlMenuOpen={openFlyout === "wl"}
					onToggleWlMenu={handleToggleWlMenu}
				/>
				<div className="w-9 h-px bg-[var(--palette-graphite-750)] shrink-0 my-1.5" />
				<CbctMeasurementFlyout
					handlers={measurementHandlers}
					activeMeasurementId={activeMeasurementId}
				/>
				<CbctLeftDockMeasureGroup activeTool={activeTool} onSelectTool={onSelectTool} />
				<div className="w-9 h-px bg-[var(--palette-graphite-750)] shrink-0 my-1.5" />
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
				<div className="w-9 h-px bg-[var(--palette-graphite-750)] shrink-0 my-1.5" />
				<CbctLeftDockActionsGroup
					showDentalArch={showDentalArch}
					onToggleDentalArch={onToggleDentalArch}
					onOpenDicomFolder={onOpenDicomFolder}
					onOpenSettings={onOpenSettings}
					onResetView={onResetView}
				/>
			</div>

			{wlFlyoutDialog &&
				(typeof document !== "undefined" && document.body
					? createPortal(wlFlyoutDialog, document.body)
					: wlFlyoutDialog)}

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

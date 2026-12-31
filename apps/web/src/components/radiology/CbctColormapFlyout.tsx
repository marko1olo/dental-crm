/**
 * DENTE CRM — CBCT Colormap & Sharpening Flyout Library
 * Clinical Colormap Presets & WebGL2 Hardware Synchronization
 */

import { Check, Palette, X } from "lucide-react";
import React from "react";
import type { CbctInterpolationMethod } from "./cbctLutMath";
import type { CbctVoxelVolume, SlabProjectionMode } from "./cbctMprMath";
import { DenteButton } from "../ui";
import {
	CBCT_COLORMAP_MODES,
	type CbctColorMapMode,
} from "./mpr/webgl/CbctVolumeGlContext";

export { CBCT_COLORMAP_MODES, type CbctColorMapMode };

/** Clinical Colormap Presets (DICOM Grayscale, Misch D1-D4 Bone Density, Endo Microcracks, Inverted Paper) */
export interface CbctColormapPreset {
	readonly id: CbctColorMapMode;
	readonly code: number;
	readonly label: string;
	readonly shortLabel: string;
	readonly descriptionRu: string;
	readonly testId: string;
}

export const CBCT_COLORMAP_PRESETS: readonly CbctColormapPreset[] = [
	{
		id: "grayscale",
		code: 0,
		label: "Серый (DICOM)",
		shortLabel: "Серый",
		descriptionRu: "Стандартный монохромный рентген DICOM PS 3.3",
		testId: "cbct-colormap-grayscale",
	},
	{
		id: "bone_density",
		code: 1,
		label: "Плотность кости (Миш D1-D4)",
		shortLabel: "Миш D1-D4",
		descriptionRu: "Клиническая карта плотности кости Misch D1-D4 (D1-D4)",
		testId: "cbct-colormap-bone-density",
	},
	{
		id: "endo",
		code: 2,
		label: "Эндо (Микротрещины)",
		shortLabel: "Эндо",
		descriptionRu: "Высококонтрастный режим для поиска скрытых каналов (MB2) и микротрещин",
		testId: "cbct-colormap-endo",
	},
	{
		id: "inverted",
		code: 3,
		label: "Белая бумага (Печать)",
		shortLabel: "Печать",
		descriptionRu: "Инвертированный рентген (негатив) для качественной печати на бумаге",
		testId: "cbct-colormap-inverted",
	},
] as const;

/** Cycles sharpness amount in 1-click: Off (0.0) -> 50% (0.5) -> 100% (1.0) -> Off (0.0) */
export function getNextSharpenAmount(current: number): number {
	if (current < 0.25) return 0.5;
	if (current < 0.75) return 1.0;
	return 0.0;
}

export interface CbctColormapFlyoutProps {
	readonly activeColorMap: CbctColorMapMode;
	readonly onSelectColorMap: (mode: CbctColorMapMode) => void;
	readonly onClose: () => void;
}

export const CbctColormapFlyout: React.FC<CbctColormapFlyoutProps> = ({
	activeColorMap,
	onSelectColorMap,
	onClose,
}) => {
	return (
		<div
			role="dialog"
			aria-label="Цветовые схемы"
			data-testid="cbct-colormap-flyout"
			className="w-72 bg-[var(--paper-strong)] border border-[var(--line)] shadow-xl rounded-xl p-3 text-[var(--ink)] max-sm:max-h-[calc(100vh-120px)] max-sm:overflow-y-auto"
		>
			<div className="flex items-center justify-between pb-2 border-b border-[var(--line)] mb-2">
				<div className="flex items-center gap-1.5">
					<Palette className="w-4 h-4 text-[var(--palette-teal-300)]" />
					<span className="text-xs font-semibold text-[var(--ink)]">
						Цветовые схемы
					</span>
				</div>
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={onClose}
					className="w-7 h-7 min-w-[28px] min-h-[28px] px-0 max-md:w-11 max-md:h-11 max-md:min-w-[44px] max-md:min-h-[44px] text-[var(--ink-muted)] hover:text-[var(--ink)]"
					aria-label="Закрыть меню"
				>
					<X className="w-4 h-4" />
				</DenteButton>
			</div>

			<div className="space-y-1">
				{CBCT_COLORMAP_PRESETS.map((p) => {
					const isActive = activeColorMap === p.id;
					return (
						<DenteButton
							key={p.id}
							variant="ghost"
							size="sm"
							onClick={() => onSelectColorMap(p.id)}
							className={`w-full h-auto px-2.5 py-1.5 max-md:py-2 rounded-lg text-left justify-between gap-2 border ${
								isActive
									? "bg-[rgba(94,234,212,0.14)] text-[var(--palette-teal-200)] border-[rgba(94,234,212,0.45)] shadow-xs"
									: "bg-[var(--paper-soft)] text-[var(--ink-muted)] hover:text-[var(--ink)] border-[var(--line)]"
							}`}
							data-testid={p.testId}
							rightIcon={isActive ? <Check className="w-4 h-4 text-[var(--palette-teal-300)] shrink-0" /> : undefined}
						>
							<div className="flex flex-col min-w-0">
								<div className="flex items-center gap-2">
									<span
										className={`w-2.5 h-2.5 rounded-full shrink-0 ${
											p.id === "bone_density"
												? "bg-amber-500"
												: p.id === "endo"
													? "bg-[var(--palette-teal-300)]"
													: p.id === "inverted"
														? "bg-[var(--ink)]"
														: "bg-[var(--ink-muted)]"
										}`}
									/>
									<span className="text-xs font-semibold truncate text-[var(--ink)]">
										{p.label}
									</span>
								</div>
								<span className="text-[10px] text-[var(--ink-muted)] font-sans truncate pl-4.5">
									{p.descriptionRu}
								</span>
							</div>
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
};

/** Active Cursor / Mouse Tool Modes */
export type CbctToolMode =
	| "crosshair"
	| "pan"
	| "zoom"
	| "window_level"
	| "rotate"
	| "ruler"
	| "angle"
	| "area"
	| "probe"
	| "arrow_label"
	| "nerve"
	| "endo_canal"
	| "airway";

export interface CbctLeftToolDockProps {
	/** Active cursor / mouse tool */
	readonly activeTool: CbctToolMode;
	/** Callback when tool is selected */
	readonly onSelectTool: (tool: CbctToolMode) => void;

	/** Current slab projection mode ('single' | 'mip' | 'average' | 'minip' | 'sum') */
	readonly slabMode?: SlabProjectionMode | string | undefined;
	/** Callback when slab projection mode is selected */
	readonly onSelectSlabMode?: ((mode: SlabProjectionMode) => void) | undefined;

	/** Current slab thickness in physical millimeters (1..30 mm) */
	readonly slabThicknessMm?: number | undefined;
	/** Callback when slab thickness changes */
	readonly onChangeSlabThicknessMm?: ((thicknessMm: number) => void) | undefined;

	/** Active HU preset ID (e.g. 'bone_dense', 'enamel_dentin', 'soft_tissue') */
	readonly activePresetId?: string | undefined;
	/** Callback when HU preset is selected */
	readonly onSelectPreset?: ((presetId: string) => void) | undefined;

	/** WebGL2 Colormap Mode ('grayscale' | 'bone_density' | 'endo' | 'inverted' or 0..3) */
	readonly colorMap?: CbctColorMapMode | number | undefined;
	/** Callback when Colormap Mode changes */
	readonly onSelectColorMap?: ((mode: CbctColorMapMode) => void) | undefined;

	/** Hardware Trabecular Sharpening Amount (0.0 .. 1.0) */
	readonly sharpenAmount?: number | undefined;
	/** Callback when Sharpening Amount changes */
	readonly onChangeSharpenAmount?: ((amount: number) => void) | undefined;

	/** Slice display gamma curve (0.4 .. 2.4, default 1.05) */
	readonly gamma?: number | undefined;
	readonly onChangeGamma?: ((gamma: number) => void) | undefined;
	/** Edge-preserving 3x3 denoising strength (0.0 .. 1.0) */
	readonly denoiseAmount?: number | undefined;
	readonly onChangeDenoiseAmount?: ((amount: number) => void) | undefined;
	/** Reduces bright metal beam-hardening bloom & adjacent dark streak bands */
	readonly metalArtifactReduction?: boolean | undefined;
	readonly onToggleMetalArtifactReduction?: ((next: boolean) => void) | undefined;

	/** 1-Click Reset all axes rotation, zoom, and pan */
	readonly onResetAll?: (() => void) | undefined;
	/** 1-Click Reset view (zoom, pan, rotation) */
	readonly onResetView?: (() => void) | undefined;

	/** Invert Grayscale LUT (Negative/Positive toggle) */
	readonly invertColors?: boolean | undefined;
	/** Callback to toggle LUT inversion */
	readonly onToggleInvertColors?: (() => void) | undefined;

	/** Loaded CBCT volume for adaptive density presets and live histogram */
	readonly volume?: CbctVoxelVolume | null | undefined;
	/** Current Window Width / Level for compact W/L flyout */
	readonly windowWidth?: number | undefined;
	readonly windowLevel?: number | undefined;
	readonly onChangeWindowWidth?: ((val: number) => void) | undefined;
	readonly onChangeWindowLevel?: ((val: number) => void) | undefined;
	/** Scope for Window/Level adjustments ('all' synchronized vs 'active' viewport only) */
	readonly windowScope?: "all" | "active" | undefined;
	readonly onChangeWindowScope?: ((scope: "all" | "active") => void) | undefined;
	/** Human label for active orthogonal viewport (for per-viewport override badge) */
	readonly activeViewportLabel?: string | undefined;
	/** Whether active viewport has its own independent window/level override */
	readonly hasActiveViewportWindowOverride?: boolean | undefined;
	/** Reset per-viewport window override back to shared studio window */
	readonly onResetViewportWindow?: (() => void) | undefined;
	/** Active slice interpolation method (optional — hidden if unwired) */
	readonly interpolationMethod?: CbctInterpolationMethod | undefined;
	readonly onChangeInterpolationMethod?: ((method: CbctInterpolationMethod) => void) | undefined;
	/** Open CBCT Settings Drawer */
	readonly onOpenSettings?: (() => void) | undefined;

	/** Show / Hide Dental Arch (OPTT Spline) */
	readonly showDentalArch?: boolean | undefined;
	/** Callback to toggle Dental Arch visibility */
	readonly onToggleDentalArch?: (() => void) | undefined;
	/** Callback to trigger automatic dental arch detection */
	readonly onAutoDetectArch?: (() => void) | undefined;

	/** Active Studio Mode ('diagnostic' | 'implant' | 'endo' | 'tmj') */
	readonly studioMode?: string | undefined;
	/** Callback to switch Studio Mode */
	readonly onSelectStudioMode?: ((mode: "implant" | "diagnostic") => void) | undefined;

	/** Trigger loading real DICOM folder */
	readonly onOpenDicomFolder?: (() => void) | undefined;
	/** Trigger loading real DICOM ZIP archive */
	readonly onOpenDicomZip?: (() => void) | undefined;
	/** Clear View mode: temporarily hide all overlays and grids for fine bone crack inspection */
	readonly isClearView?: boolean | undefined;
	/** Callback to toggle Clear View mode */
	readonly onToggleClearView?: (() => void) | undefined;

	/** Trigger opening the lesion volume panel/card (V) */
	readonly onOpenLesionVolume?: (() => void) | undefined;
	/** Trigger opening ridge width measurement section (G) */
	readonly onOpenRidgeWidth?: (() => void) | undefined;

	/** Optional container class name */
	readonly className?: string | undefined;
}

export interface DockTooltipProps {
	readonly title?: string | undefined;
	readonly text?: string | undefined;
	readonly subtitle?: string | undefined;
	readonly shortcut?: string | undefined;
	readonly titleColor?: string | undefined;
	readonly bottomClass?: string | undefined;
	readonly children?: React.ReactNode | undefined;
}

export const DockTooltip: React.FC<DockTooltipProps> = ({
	title,
	text,
	subtitle,
	shortcut,
	titleColor = "",
	bottomClass = "top-1/2 -translate-y-1/2",
	children,
}) => {
	const heading = title ?? text ?? "";
	const tooltipContent = (
		<div
			role="tooltip"
			className={`pointer-events-none hidden group-hover:flex group-focus-visible:flex absolute left-full ml-2 ${bottomClass} z-50 bg-[var(--palette-graphite-900)] text-[var(--palette-graphite-100)] text-xs px-2.5 py-1.5 rounded-md border border-[rgba(150,180,172,0.22)] shadow-xl whitespace-nowrap items-center gap-2`}
		>
			<span className={`font-semibold ${titleColor}`}>{heading}</span>
			{subtitle && <span className="text-[var(--palette-graphite-300)] text-[11px]">{subtitle}</span>}
			{shortcut && (
				<kbd className="text-[10px] bg-[var(--palette-graphite-800)] text-[var(--palette-teal-300)] px-1.5 py-0.5 rounded border border-[rgba(150,180,172,0.22)] font-mono">
					{shortcut}
				</kbd>
			)}
		</div>
	);
	if (children) {
		return (
			<div className="relative group flex items-center justify-center">
				{children}
				{tooltipContent}
			</div>
		);
	}
	return tooltipContent;
};

export const getToolBtnClass = (
	isActive: boolean,
	activeStyle = "bg-[var(--primary)]/15 text-[var(--palette-teal-200)] border border-[rgba(94,234,212,0.55)] shadow-xs",
) =>
	`w-[70px] min-w-[32px] min-h-[32px] px-1 py-1 max-md:w-11 max-md:h-11 max-md:min-w-[44px] max-md:min-h-[44px] rounded-md max-md:rounded-lg flex flex-col items-center justify-center gap-0.5 whitespace-nowrap transition-all duration-150 ${
		isActive
			? activeStyle
			: "bg-[var(--paper-soft)] text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper)] border border-[var(--line)] hover:border-[rgba(94,234,212,0.45)]"
	}`;

/**
 * DENTE CRM — CBCT 3D MPR Bottom Hotkeys Hint Bar & Help Cheat Sheet
 * Standards: WCAG 2.1 touch targets, pure CSS design tokens, Romexis / Ez3D-i UX
 *
 * Status Bar Ergonomics:
 * - Height: strictly 28px (h-7) compact single row avoiding screen real-estate loss (Mandate 8p)
 * - Mouse controls: Wheel: slices | Ctrl+Wheel: zoom | Right Click: W/L | Middle Click: pan | 2-click: maximize/reset
 * - Keyboard: W/S (↑/↓): slice ±1 | PageUp/PageDown: slice ±10 | 0/R: reset zoom | 1..5: HU presets (Bone, Endo, Tissue, Metal, Sinus)
 * - Full cheat sheet modal: ? / F1
 */

import {
	HelpCircle,
	Maximize2,
	MousePointer,
	RotateCw,
	Sliders,
} from "lucide-react";
import React from "react";
import { CBCT_HOTKEY_DEFINITIONS, type CbctNavViewport } from "./useCbctKeyboardShortcuts";
import { getViewportOrientationLabels, type CbctVoxelVolume } from "./cbctMprMath";
import {
	formatCbctCursorReadoutRu,
	formatCbctVolumeMetaRu,
	resolveCbctVolumeBitDepth,
} from "./mpr/cbctFovAwareness";
import type { StudioMode } from "./mpr/cbctStudioTypes";
import { DenteButton, ResponsiveModalSurface } from "../ui";

export interface CbctHotkeysStatusBarProps {
	readonly activeViewport: CbctNavViewport;
	readonly onToggleHelp: () => void;
	readonly isHelpOpen?: boolean;
	readonly onToggleMaximize?: () => void;
	readonly isMaximized?: boolean;
	readonly onTogglePanel?: () => void;
	readonly isPanelOpen?: boolean;
	readonly onToggleClearView?: () => void;
	readonly isClearView?: boolean;
	readonly isVolume3DActive?: boolean | undefined;
	readonly studioMode?: StudioMode | undefined;
	readonly volume?: CbctVoxelVolume | null | undefined;
	readonly cursorReadout?: {
		readonly xMm: number;
		readonly yMm: number;
		readonly zMm: number;
		readonly hu?: number | null | undefined;
		readonly bitDepth?: number | null | undefined;
	} | null | undefined;
}

export const CbctHotkeysStatusBar: React.FC<CbctHotkeysStatusBarProps> = ({
	activeViewport,
	onToggleHelp,
	isHelpOpen = false,
	onToggleMaximize,
	isMaximized = false,
	onTogglePanel,
	isPanelOpen = true,
	onToggleClearView,
	isClearView = false,
	isVolume3DActive = false,
	studioMode,
	volume,
	cursorReadout,
}) => {
	const activeMeta = getViewportOrientationLabels(activeViewport);
	const volumeMetaText = volume ? formatCbctVolumeMetaRu(volume) : "";
	const resolvedBitDepth = cursorReadout?.bitDepth ?? resolveCbctVolumeBitDepth(volume);
	const cursorText = cursorReadout
		? formatCbctCursorReadoutRu(
				cursorReadout.xMm,
				cursorReadout.yMm,
				cursorReadout.zMm,
				cursorReadout.hu,
				resolvedBitDepth,
			)
		: null;
	const isTealMode =
		isVolume3DActive ||
		studioMode === "volume3d" ||
		studioMode === "panoramic" ||
		studioMode === "endo" ||
		studioMode === "implant" ||
		studioMode === "tmj";
	const displayPlaneName =
		studioMode === "volume3d" || isVolume3DActive
			? "3D Объём"
			: studioMode === "panoramic"
				? "Панорама ОПТГ"
				: studioMode === "endo"
					? "Эндодонтия"
					: studioMode === "implant"
						? "Имплантация · 4 среза"
						: studioMode === "tmj"
							? "ВНЧС"
							: activeMeta.planeNameRu;

	return (
		<>
			{/* Bottom compact status bar: desktop only (32px clean, single ? Hotkeys trigger) */}
			<footer
				className="hidden md:flex h-8 min-h-[32px] px-2.5 bg-[var(--paper-soft)] border-t border-[var(--line)] items-center justify-between shrink-0 gap-2 overflow-hidden text-[11px] text-[var(--ink-2)] select-none w-full min-w-0 max-w-full leading-none"
				data-testid="cbct-hotkeys-status-bar"
			>
				{/* Left: Active Viewport Indicator */}
				<div className="flex items-center gap-1.5 shrink-0">
					<span
						className="w-1.5 h-1.5 rounded-full shrink-0"
						style={{ backgroundColor: isTealMode ? "var(--primary)" : activeMeta.planeColor }}
					/>
					<span className="font-semibold text-[var(--ink)]">{displayPlaneName}</span>
				</div>

				{/* Center: Live CBCT volume metadata & cursor coordinates */}
				{(volumeMetaText || cursorText) && (
					<div className="hidden lg:flex items-center gap-3 min-w-0 font-mono text-[11px] text-[var(--ink-2)] whitespace-nowrap">
						{cursorText && (
							<span className="text-[var(--ink)]" data-testid="cbct-status-cursor-readout">
								{cursorText}
							</span>
						)}
						{volumeMetaText && (
							<span className="hidden xl:inline text-[var(--ink-2)]" data-testid="cbct-status-volume-meta">
								{volumeMetaText}
							</span>
						)}
					</div>
				)}

				{/* Right: Panel toggle + Single ? Hotkeys popover trigger */}
				<div className="flex items-center gap-1.5 shrink-0">
					{onTogglePanel && (
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={onTogglePanel}
							style={{ paddingInline: 8 }}
							className="hidden xl:inline-flex [&.dente-ui-btn]:h-7 [&.dente-ui-btn]:min-h-[28px] rounded bg-[var(--paper)] hover:bg-[var(--paper-strong)] border border-[var(--line)] text-[11px] text-[var(--ink-muted)] hover:text-[var(--ink)] whitespace-nowrap shrink-0"
							title="Скрыть или показать правую панель планирования (P)"
							data-testid="cbct-status-bar-panel-btn"
						>
							<span>{isPanelOpen ? "Скрыть панель" : "Панель"}</span>
						</DenteButton>
					)}

					<DenteButton
						variant="ghost"
						size="sm"
						onClick={onToggleHelp}
						style={{ paddingInline: 8 }}
						className="[&.dente-ui-btn]:h-7 [&.dente-ui-btn]:min-h-[28px] rounded bg-[var(--paper)] hover:bg-[var(--paper-strong)] text-[var(--ink)] border border-[var(--line)] text-[11px] font-medium gap-1 whitespace-nowrap shrink-0"
						title="Показать справку горячих клавиш (? / F1)"
						data-testid="cbct-status-bar-help-btn"
						leftIcon={<HelpCircle className="w-3 h-3 text-[var(--primary)] shrink-0" />}
					>
						<span>Справка</span>
					</DenteButton>
				</div>
			</footer>

			<ResponsiveModalSurface
				open={Boolean(isHelpOpen)}
				onClose={onToggleHelp}
				title="Горячие клавиши и управление КЛКТ"
				subtitle={resolvedBitDepth ? `${resolvedBitDepth}-bit DICOM` : "DICOM"}
				size="lg"
				testId="cbct-hotkeys-modal"
				footer={
					<span className="text-[11px] text-[var(--ink-muted)]">
						Нажмите Esc или ? для закрытия окна
					</span>
				}
			>
				<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
					{/* Section 1: Slices */}
					<div className="p-2.5 rounded bg-[var(--paper)] border border-[var(--line)] flex flex-col gap-2">
						<h4 className="text-xs font-bold text-[var(--primary)] flex items-center gap-1.5">
							<Sliders className="w-3.5 h-3.5" />
							<span>Навигация по срезам</span>
						</h4>
						<div className="flex flex-col gap-1 text-[11px]">
							{CBCT_HOTKEY_DEFINITIONS.filter((h) => h.category === "slices").map((h) => (
								<div key={h.keyLabel} className="flex items-center justify-between py-1 border-b border-[var(--line)]/60">
									<span className="font-mono font-bold text-[var(--primary)] bg-[var(--paper-soft)] px-1.5 py-0.5 rounded border border-[var(--line)]">
										{h.keyLabel}
									</span>
									<span className="text-[var(--ink-muted)] text-right">{h.actionLabel}</span>
								</div>
							))}
						</div>
					</div>

					{/* Section 2: Zoom & Pan */}
					<div className="p-2.5 rounded bg-[var(--paper)] border border-[var(--line)] flex flex-col gap-2">
						<h4 className="text-xs font-bold text-[var(--primary)] flex items-center gap-1.5">
							<MousePointer className="w-3.5 h-3.5" />
							<span>Масштаб и панорама</span>
						</h4>
						<div className="flex flex-col gap-1 text-[11px]">
							{CBCT_HOTKEY_DEFINITIONS.filter((h) => h.category === "zoom_pan").map((h) => (
								<div key={h.keyLabel} className="flex items-center justify-between py-1 border-b border-[var(--line)]/60">
									<span className="font-mono font-bold text-[var(--primary)] bg-[var(--paper-soft)] px-1.5 py-0.5 rounded border border-[var(--line)]">
										{h.keyLabel}
									</span>
									<span className="text-[var(--ink-muted)] text-right">{h.actionLabel}</span>
								</div>
							))}
						</div>
					</div>

					{/* Section 3: Viewports & Tools */}
					<div className="p-2.5 rounded bg-[var(--paper)] border border-[var(--line)] flex flex-col gap-2">
						<h4 className="text-xs font-bold text-[var(--primary)] flex items-center gap-1.5">
							<Maximize2 className="w-3.5 h-3.5" />
							<span>Окна и инструменты</span>
						</h4>
						<div className="flex flex-col gap-1 text-[11px]">
							{CBCT_HOTKEY_DEFINITIONS.filter((h) => h.category === "viewports").map((h) => (
								<div key={h.keyLabel} className="flex items-center justify-between py-1 border-b border-[var(--line)]/60">
									<span className="font-mono font-bold text-[var(--primary)] bg-[var(--paper-soft)] px-1.5 py-0.5 rounded border border-[var(--line)]">
										{h.keyLabel}
									</span>
									<span className="text-[var(--ink-muted)] text-right">{h.actionLabel}</span>
								</div>
							))}
						</div>
					</div>

					{/* Section 4: Presets & Modes */}
					<div className="p-2.5 rounded bg-[var(--paper)] border border-[var(--line)] flex flex-col gap-2">
						<h4 className="text-xs font-bold text-[var(--primary)] flex items-center gap-1.5">
							<RotateCw className="w-3.5 h-3.5" />
							<span>Пресеты HU и режимы</span>
						</h4>
						<div className="flex flex-col gap-1 text-[11px]">
							{CBCT_HOTKEY_DEFINITIONS.filter((h) => h.category === "presets_modes").map((h) => (
								<div key={h.keyLabel} className="flex items-center justify-between py-1 border-b border-[var(--line)]/60">
									<span className="font-mono font-bold text-[var(--primary)] bg-[var(--paper-soft)] px-1.5 py-0.5 rounded border border-[var(--line)]">
										{h.keyLabel}
									</span>
									<span className="text-[var(--ink-muted)] text-right">{h.actionLabel}</span>
								</div>
							))}
						</div>
					</div>
				</div>
			</ResponsiveModalSurface>
		</>
	);
};

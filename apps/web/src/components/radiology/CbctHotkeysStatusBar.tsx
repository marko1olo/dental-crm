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
import { formatTimeInTimeZone } from "@dental/shared/datetime";
import { DEFAULT_CLINIC_TIMEZONE, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import { CBCT_HOTKEY_DEFINITIONS, type CbctNavViewport } from "./useCbctKeyboardShortcuts";
import { getViewportOrientationLabels, type CbctVoxelVolume } from "./cbctMprMath";
import {
	formatCbctCursorReadoutRu,
	formatCbctStatusCursorCompactRu,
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
	readonly windowScope?: "all" | "active" | undefined;
	readonly hasViewportWindowOverride?: boolean | undefined;
	readonly lastSavedAtIso?: string | null | undefined;
	readonly clinicTimezone?: string | null | undefined;
	readonly cursorReadout?: {
		readonly xMm: number;
		readonly yMm: number;
		readonly zMm: number;
		readonly hu?: number | null | undefined;
		readonly bitDepth?: number | null | undefined;
	} | null | undefined;
}

export function formatStatusBarSavedTime(
	savedAtIso: string | null | undefined,
	clinicTimezone?: string | null | undefined,
): string | null {
	if (!savedAtIso || savedAtIso.trim().length === 0) return null;
	const parsed = new Date(savedAtIso);
	if (Number.isNaN(parsed.getTime())) return null;
	const tz = clinicTimezone?.trim();
	const resolvedTz = tz && isValidIanaTimeZone(tz) ? tz : DEFAULT_CLINIC_TIMEZONE;
	return formatTimeInTimeZone(parsed, resolvedTz);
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
	windowScope = "all",
	hasViewportWindowOverride = false,
	lastSavedAtIso,
	clinicTimezone,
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
	const compactCursorText = cursorReadout
		? formatCbctStatusCursorCompactRu(
				cursorReadout.xMm,
				cursorReadout.yMm,
				cursorReadout.zMm,
				cursorReadout.hu,
			)
		: null;
	const savedTimeText = formatStatusBarSavedTime(lastSavedAtIso, clinicTimezone);
	const isLocalWindowScope = windowScope === "active" || hasViewportWindowOverride;
	const windowScopeLabel = isLocalWindowScope
		? `только «${activeMeta.planeNameRu}»`
		: "Окно, масштаб: все окна · с Alt одно окно";
	const cursorMissingHuLabel = cursorReadout && (cursorReadout.hu === null || cursorReadout.hu === undefined)
		? " · —"
		: "";
	const isTealMode =
		isVolume3DActive ||
		studioMode === "volume3d" ||
		studioMode === "panoramic" ||
		studioMode === "endo" ||
		studioMode === "implant" ||
		studioMode === "tmj" ||
		studioMode === "trg" ||
		studioMode === "compare";
	const displayPlaneName =
		studioMode === "volume3d" || isVolume3DActive
			? "3D Объём"
			: studioMode === "panoramic"
				? "Панорама ОПТГ"
				: studioMode === "endo"
					? "Эндодонтия"
					: studioMode === "implant"
						? "Имплантация · 4 среза"
						: studioMode === "trg"
							? "ТРГ из КТ"
							: studioMode === "compare"
								? "Сравнение КТ"
								: studioMode === "tmj"
									? "ВНЧС"
									: activeMeta.planeNameRu;

	return (
		<>
			{/* Non-overlapping 28px bottom status bar (flex sibling below main viewports) */}
			<footer
				className="hidden md:flex shrink-0 h-7 min-h-[28px] max-h-[28px] pl-3 pr-1 bg-[var(--paper-strong)] border-t border-[var(--line)] items-center justify-between gap-3 text-[11px] font-sans tabular-nums text-[var(--ink-2)] select-none whitespace-nowrap leading-none z-20"
				data-testid="cbct-hotkeys-status-bar"
			>
				<div className="flex items-center gap-2 min-w-0">
					<span
						className="w-1.5 h-1.5 rounded-full shrink-0"
						style={{ backgroundColor: isTealMode ? "var(--palette-teal-300)" : activeMeta.planeColor }}
					/>
					<span className="font-medium text-[var(--ink)] shrink-0">{displayPlaneName}</span>
					{compactCursorText && (
						<span
							className="font-sans tabular-nums text-[var(--ink-2)] hidden lg:inline truncate"
							data-testid="cbct-status-bar-cursor"
						>
							{compactCursorText}{cursorMissingHuLabel}
						</span>
					)}
				</div>

				<div className="hidden xl:flex items-center gap-2 text-[var(--ink-muted)] shrink-0" data-testid="cbct-status-bar-scope">
					<span>{windowScopeLabel}</span>
				</div>

				<div className="flex items-center gap-2 shrink-0">
					{savedTimeText && (
						<span
							className="font-sans tabular-nums text-[var(--ink-muted)] hidden md:inline"
							data-testid="cbct-status-bar-saved-time"
						>
							сохранено {savedTimeText}
						</span>
					)}
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={onToggleHelp}
						className="[&.dente-ui-btn]:h-7 [&.dente-ui-btn]:min-h-[28px] [&.dente-ui-btn]:w-7 [&.dente-ui-btn]:min-w-[28px] [&.dente-ui-btn]:p-0 rounded text-[var(--ink-2)] hover:text-[var(--ink)] shrink-0"
						title="Справка и данные снимка"
						aria-label="Справка горячих клавиш и данные снимка"
						data-testid="cbct-status-bar-help-btn"
						leftIcon={<HelpCircle className="w-3.5 h-3.5 text-[var(--palette-teal-300)] shrink-0" />}
					/>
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
				{(volumeMetaText || cursorText) && (
					<div className="mb-3 p-2.5 rounded bg-[var(--paper)] border border-[var(--line)] flex flex-col gap-1 text-[11px]">
						<span className="font-semibold text-[var(--primary-text)]">Параметры снимка</span>
						{cursorText && (
							<span className="font-mono text-[var(--ink)]" data-testid="cbct-status-cursor-readout">
								{cursorText}
							</span>
						)}
						{volumeMetaText && (
							<span className="font-mono text-[var(--ink-2)]" data-testid="cbct-status-volume-meta">
								{volumeMetaText}
							</span>
						)}
					</div>
				)}
				<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
					{/* Section 1: Slices */}
					<div className="p-2.5 rounded bg-[var(--paper)] border border-[var(--line)] flex flex-col gap-2">
						<h4 className="text-xs font-bold text-[var(--primary-text)] flex items-center gap-1.5">
							<Sliders className="w-3.5 h-3.5" />
							<span>Навигация по срезам</span>
						</h4>
						<div className="flex flex-col gap-1 text-[11px]">
							{CBCT_HOTKEY_DEFINITIONS.filter((h) => h.category === "slices").map((h) => (
								<div key={h.keyLabel} className="flex items-center justify-between py-1 border-b border-[var(--line)]/60">
									<span className="font-mono font-bold text-[var(--primary-text)] bg-[var(--paper-soft)] px-1.5 py-0.5 rounded border border-[var(--line)]">
										{h.keyLabel}
									</span>
									<span className="text-[var(--ink-muted)] text-right">{h.actionLabel}</span>
								</div>
							))}
						</div>
					</div>

					{/* Section 2: Zoom & Pan */}
					<div className="p-2.5 rounded bg-[var(--paper)] border border-[var(--line)] flex flex-col gap-2">
						<h4 className="text-xs font-bold text-[var(--primary-text)] flex items-center gap-1.5">
							<MousePointer className="w-3.5 h-3.5" />
							<span>Масштаб и панорама</span>
						</h4>
						<div className="flex flex-col gap-1 text-[11px]">
							{CBCT_HOTKEY_DEFINITIONS.filter((h) => h.category === "zoom_pan").map((h) => (
								<div key={h.keyLabel} className="flex items-center justify-between py-1 border-b border-[var(--line)]/60">
									<span className="font-mono font-bold text-[var(--primary-text)] bg-[var(--paper-soft)] px-1.5 py-0.5 rounded border border-[var(--line)]">
										{h.keyLabel}
									</span>
									<span className="text-[var(--ink-muted)] text-right">{h.actionLabel}</span>
								</div>
							))}
						</div>
					</div>

					{/* Section 3: Viewports & Tools */}
					<div className="p-2.5 rounded bg-[var(--paper)] border border-[var(--line)] flex flex-col gap-2">
						<h4 className="text-xs font-bold text-[var(--primary-text)] flex items-center gap-1.5">
							<Maximize2 className="w-3.5 h-3.5" />
							<span>Окна и инструменты</span>
						</h4>
						<div className="flex flex-col gap-1 text-[11px]">
							{CBCT_HOTKEY_DEFINITIONS.filter((h) => h.category === "viewports").map((h) => (
								<div key={h.keyLabel} className="flex items-center justify-between py-1 border-b border-[var(--line)]/60">
									<span className="font-mono font-bold text-[var(--primary-text)] bg-[var(--paper-soft)] px-1.5 py-0.5 rounded border border-[var(--line)]">
										{h.keyLabel}
									</span>
									<span className="text-[var(--ink-muted)] text-right">{h.actionLabel}</span>
								</div>
							))}
						</div>
					</div>

					{/* Section 4: Presets & Modes */}
					<div className="p-2.5 rounded bg-[var(--paper)] border border-[var(--line)] flex flex-col gap-2">
						<h4 className="text-xs font-bold text-[var(--primary-text)] flex items-center gap-1.5">
							<RotateCw className="w-3.5 h-3.5" />
							<span>Пресеты HU и режимы</span>
						</h4>
						<div className="flex flex-col gap-1 text-[11px]">
							{CBCT_HOTKEY_DEFINITIONS.filter((h) => h.category === "presets_modes").map((h) => (
								<div key={h.keyLabel} className="flex items-center justify-between py-1 border-b border-[var(--line)]/60">
									<span className="font-mono font-bold text-[var(--primary-text)] bg-[var(--paper-soft)] px-1.5 py-0.5 rounded border border-[var(--line)]">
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

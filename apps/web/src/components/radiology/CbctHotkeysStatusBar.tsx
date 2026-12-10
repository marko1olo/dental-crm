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
	Keyboard,
	Maximize2,
	MousePointer,
	RotateCw,
	Sliders,
	X,
} from "lucide-react";
import React from "react";
import { CBCT_HOTKEY_DEFINITIONS, type CbctNavViewport } from "./useCbctKeyboardShortcuts";
import { getViewportOrientationLabels } from "./cbctMprMath";
import type { StudioMode } from "./mpr/cbctStudioTypes";
import { DenteButton } from "../ui";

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
}) => {
	const activeMeta = getViewportOrientationLabels(activeViewport);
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
			{/* Bottom compact status bar: desktop only (24px clean, single ? Hotkeys trigger) */}
			<footer
				className="hidden md:flex h-6 px-2.5 bg-[var(--paper-soft)] border-t border-[var(--line)] items-center justify-between shrink-0 gap-2 overflow-hidden text-[10px] text-[var(--ink-muted)] select-none w-full min-w-0 max-w-full leading-none"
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

				{/* Right: Panel toggle + Single ? Hotkeys popover trigger */}
				<div className="flex items-center gap-1.5 shrink-0">
					{onTogglePanel && (
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={onTogglePanel}
							style={{ paddingInline: 6 }}
							className="hidden xl:inline-flex h-5 min-h-0 rounded bg-[var(--paper)] hover:bg-[var(--paper-strong)] border border-[var(--line)] text-[10px] text-[var(--ink-muted)] hover:text-[var(--ink)] whitespace-nowrap shrink-0"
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
						className="h-5 min-h-0 rounded bg-[var(--paper)] hover:bg-[var(--paper-strong)] text-[var(--ink)] border border-[var(--line)] text-[10px] font-medium gap-1 whitespace-nowrap shrink-0"
						title="Показать справку горячих клавиш (? / F1)"
						data-testid="cbct-status-bar-help-btn"
						leftIcon={<HelpCircle className="w-3 h-3 text-[var(--primary)] shrink-0" />}
					>
						<span>Хоткеи</span>
					</DenteButton>
				</div>
			</footer>

			{/* Modal / Overlay with Full Hotkey Cheat Sheet */}
			{isHelpOpen && (
				<div
					role="dialog"
					aria-modal="true"
					aria-label="Справка по горячим клавишам КЛКТ"
					className="fixed inset-0 z-[150] flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs"
					onClick={onToggleHelp}
				>
					<div
						className="bg-[var(--paper-strong)] border border-[var(--line)] rounded-lg shadow-2xl max-w-2xl w-full p-4 flex flex-col gap-4 text-[var(--ink)] animate-in fade-in zoom-in-95 duration-150"
						onClick={(e) => e.stopPropagation()}
					>
						<div className="flex items-center justify-between pb-2 border-b border-[var(--line)]">
							<div className="flex items-center gap-2">
								<Keyboard className="w-5 h-5 text-[var(--primary)]" />
								<h3 className="text-sm font-bold text-[var(--ink)]">
									Горячие клавиши и управление КЛКТ
								</h3>
								<span className="text-[10px] px-2 py-0.5 rounded bg-[var(--paper-soft)] text-[var(--ink-muted)] font-mono border border-[var(--line)]">
									16-bit DICOM
								</span>
							</div>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={onToggleHelp}
								className="w-8 h-8 px-0 rounded-md bg-[var(--paper-soft)] hover:bg-[var(--paper)] text-[var(--ink-muted)] hover:text-[var(--ink)] border border-[var(--line)]"
								aria-label="Закрыть справку"
							>
								<X className="w-4 h-4" />
							</DenteButton>
						</div>

						<div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[65vh] overflow-y-auto pr-1">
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

						<div className="pt-2 border-t border-[var(--line)] flex items-center justify-between text-[11px] text-[var(--ink-muted)]">
							<span>Нажмите Esc или ? для закрытия окна</span>
						</div>
					</div>
				</div>
			)}
		</>
	);
};

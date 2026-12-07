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
}) => {
	const activeMeta = getViewportOrientationLabels(activeViewport);

	return (
		<>
			{/* Bottom compact status bar: desktop only (no desktop hotkeys on mobile) */}
			<footer
				className="hidden md:flex h-7 px-2.5 bg-[var(--paper-deep,#070a12)] border-t border-[var(--line,#27272a)] items-center justify-between shrink-0 gap-2 overflow-hidden text-[10px] text-[var(--ink-muted,#94a3b8)] select-none w-full min-w-0 max-w-full leading-none"
				data-testid="cbct-hotkeys-status-bar"
			>
				{/* Left: Active Viewport Indicator Chip */}
				<div className="flex items-center gap-1.5 shrink-0">
					<div
						className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--paper-soft,rgba(255,255,255,0.06))] border border-[var(--line,#27272a)] font-mono text-[10px] text-[var(--ink,#f8fafc)] leading-none shrink-0"
						title={`Активное окно: ${activeMeta.planeNameRu}. Нажмите Tab для смены.`}
					>
						<span
							className="w-1.5 h-1.5 rounded-full shrink-0"
							style={{ backgroundColor: activeMeta.planeColor }}
						/>
						<span className="font-bold">{activeMeta.planeNameRu}</span>
						<span className="text-[var(--ink-muted,#94a3b8)] text-[9px]">(Tab ↹)</span>
					</div>
				</div>

				{/* Center: Mobile Touch Guide */}
				<div className="md:hidden flex items-center text-[10px] text-[var(--ink-muted,#94a3b8)] font-medium truncate px-1">
					<span>1 палец: срезы · 2 пальца: зум</span>
				</div>

				{/* Center: Desktop Ergonomic Hints (strictly 1 compact line) */}
				<div className="hidden md:flex items-center gap-1.5 overflow-hidden text-[10px] text-[var(--ink-muted,#94a3b8)] font-mono leading-none min-w-0">
					{/* Mouse: Wheel -> Slices */}
					<span
						className="inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded bg-[var(--paper-soft,rgba(255,255,255,0.06))] border border-[var(--line,#27272a)] text-[var(--ink,#e2e8f0)] whitespace-nowrap shrink-0"
						title="Колесо мыши: листание срезов активного окна"
					>
						<strong className="text-[var(--primary,#06b6d4)] font-semibold">Колесо:</strong>
						<span>срезы</span>
					</span>

					{/* Mouse: Ctrl+Wheel -> Zoom */}
					<span
						className="inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded bg-[var(--paper-soft,rgba(255,255,255,0.06))] border border-[var(--line,#27272a)] text-[var(--ink,#e2e8f0)] whitespace-nowrap shrink-0"
						title="Ctrl + Колесо мыши: зум в точку курсора"
					>
						<strong className="text-[var(--primary,#06b6d4)] font-semibold">Ctrl+Колесо:</strong>
						<span>зум</span>
					</span>

					{/* Mouse: Right Click -> W/L */}
					<span
						className="inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded bg-[var(--paper-soft,rgba(255,255,255,0.06))] border border-[var(--line,#27272a)] text-[var(--ink,#e2e8f0)] whitespace-nowrap shrink-0"
						title="ПКМ (Drag): W/L регулировка яркости и контраста HU"
					>
						<strong className="text-[var(--primary,#06b6d4)] font-semibold">ПКМ:</strong>
						<span>W/L</span>
					</span>

					{/* Mouse: Middle Click -> Pan */}
					<span
						className="inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded bg-[var(--paper-soft,rgba(255,255,255,0.06))] border border-[var(--line,#27272a)] text-[var(--ink,#e2e8f0)] whitespace-nowrap shrink-0"
						title="СКМ (Drag): панорамирование / перемещение проекции"
					>
						<strong className="text-[var(--primary,#06b6d4)] font-semibold">СКМ:</strong>
						<span>панорама</span>
					</span>

					{/* Keyboard: W/S Slices */}
					<span
						className="inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded bg-[var(--paper-soft,rgba(255,255,255,0.06))] border border-[var(--line,#27272a)] text-[var(--ink,#e2e8f0)] whitespace-nowrap shrink-0"
						title="Клавиши W / S или ↑ / ↓: срез активного окна (±1)"
					>
						<strong className="text-[var(--primary,#06b6d4)] font-semibold">W/S:</strong>
						<span>срез</span>
					</span>

					{/* Keyboard: 1..5 HU Presets */}
					<span
						className="inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded bg-[var(--paper-soft,rgba(255,255,255,0.06))] border border-[var(--line,#27272a)] text-[var(--ink,#e2e8f0)] whitespace-nowrap shrink-0"
						title="Клавиши 1..5: пресеты HU (1 — Кость, 2 — Эндо, 3 — Ткани, 4 — Металл, 5 — Пазухи)"
					>
						<strong className="text-[var(--primary,#06b6d4)] font-semibold">1..5:</strong>
						<span>HU пресеты</span>
					</span>

					{/* Mouse: Double Click -> Maximize / Reset Angle */}
					<span
						className="hidden 2xl:inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded bg-[var(--paper-soft,rgba(255,255,255,0.06))] border border-[var(--line,#27272a)] text-[var(--ink,#e2e8f0)] whitespace-nowrap shrink-0"
						title="Двойной щелчок: развернуть на весь экран или сбросить наклон осей"
					>
						<strong className="text-[var(--primary,#06b6d4)] font-semibold">2×ЛКМ:</strong>
						<span>развернуть/сброс</span>
					</span>

					{/* Keyboard/Mouse: Shift+LMB Rotate */}
					<span
						className="hidden 2xl:inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded bg-[var(--paper-soft,rgba(255,255,255,0.06))] border border-[var(--line,#27272a)] text-[var(--ink,#e2e8f0)] whitespace-nowrap shrink-0"
						title="Shift+ЛКМ: вращение осей косого среза (Oblique MPR)"
					>
						<strong className="text-[var(--primary,#06b6d4)] font-semibold">Shift+ЛКМ</strong>
						<span>Вращение</span>
					</span>
				</div>

				{/* Right: Quick Action Controls & Help Button */}
				<div className="flex items-center gap-1.5 shrink-0">
					{onToggleMaximize && (
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={onToggleMaximize}
							style={{ paddingInline: 6 }}
							className="h-5 min-h-0 rounded bg-[var(--paper-soft,rgba(255,255,255,0.06))] hover:bg-[var(--paper,rgba(255,255,255,0.1))] border border-[var(--line,#27272a)] font-mono text-[10px] text-[var(--ink,#e2e8f0)] hover:text-[var(--primary,#06b6d4)] whitespace-nowrap shrink-0"
							title="Развернуть активное окно на весь экран / свернуть в сетку (Space / F)"
							data-testid="cbct-status-bar-maximize-btn"
						>
							<span className="inline-flex items-center gap-1 whitespace-nowrap">
								<strong className="text-[var(--primary,#06b6d4)] font-semibold">Space</strong>
								<Maximize2 className="w-2.5 h-2.5 text-[var(--ink-muted,#94a3b8)] shrink-0" />
								<span>{isMaximized ? "2×2" : "100%"}</span>
							</span>
						</DenteButton>
					)}

					{onToggleClearView && (
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={onToggleClearView}
							style={{ paddingInline: 6 }}
							className={`hidden lg:inline-flex h-5 min-h-0 rounded border font-mono text-[10px] whitespace-nowrap shrink-0 ${
								isClearView
									? "bg-[var(--warning-soft,rgba(245,158,11,0.15))] text-[var(--warning,#f59e0b)] border-[var(--warning,#f59e0b)]/60"
									: "bg-[var(--paper-soft,rgba(255,255,255,0.06))] hover:bg-[var(--paper,rgba(255,255,255,0.1))] text-[var(--ink,#e2e8f0)] hover:text-[var(--primary,#06b6d4)] border-[var(--line,#27272a)]"
							}`}
							title="Временное скрытие всех оверлеев и сеток для осмотра тонких трещин кости (KeyH)"
							data-testid="cbct-status-bar-clearview-btn"
						>
							<span className="inline-flex items-center gap-1 whitespace-nowrap">
								<strong className={isClearView ? "text-[var(--warning,#f59e0b)] font-semibold" : "text-[var(--primary,#06b6d4)] font-semibold"}>H</strong>
								<span>{isClearView ? "Без разметки" : "Чистый снимок"}</span>
							</span>
						</DenteButton>
					)}

					{onTogglePanel && (
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={onTogglePanel}
							style={{ paddingInline: 6 }}
							className="hidden xl:inline-flex h-5 min-h-0 rounded bg-[var(--paper-soft,rgba(255,255,255,0.06))] hover:bg-[var(--paper,rgba(255,255,255,0.1))] border border-[var(--line,#27272a)] font-mono text-[10px] text-[var(--ink,#e2e8f0)] hover:text-[var(--primary,#06b6d4)] whitespace-nowrap shrink-0"
							title="Скрыть или показать правую панель планирования (KeyP)"
							data-testid="cbct-status-bar-panel-btn"
						>
							<span className="inline-flex items-center gap-1 whitespace-nowrap">
								<strong className="text-[var(--primary,#06b6d4)] font-semibold">P</strong>
								<span>{isPanelOpen ? "Скрыть" : "Панель"}</span>
							</span>
						</DenteButton>
					)}

					<DenteButton
						variant="ghost"
						size="sm"
						onClick={onToggleHelp}
						style={{ paddingInline: 8 }}
						className="h-5 min-h-0 rounded bg-[var(--paper-soft,rgba(255,255,255,0.06))] hover:bg-[var(--paper,rgba(255,255,255,0.1))] text-[var(--primary)] border border-[var(--primary)]/50 font-mono text-[10px] font-bold gap-1 whitespace-nowrap shrink-0"
						title="Показать полную справку горячих клавиш (? / F1)"
						data-testid="cbct-status-bar-help-btn"
						leftIcon={<HelpCircle className="w-3 h-3 shrink-0" />}
					>
						<span>Справка</span>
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
						className="bg-[var(--paper-deep,#09090b)] border border-[var(--line,#27272a)] rounded-lg shadow-2xl max-w-2xl w-full p-4 flex flex-col gap-4 text-[var(--ink,#f8fafc)] animate-in fade-in zoom-in-95 duration-150"
						onClick={(e) => e.stopPropagation()}
					>
						<div className="flex items-center justify-between pb-2 border-b border-[var(--line,#27272a)]">
							<div className="flex items-center gap-2">
								<Keyboard className="w-5 h-5 text-[var(--primary,#06b6d4)]" />
								<h3 className="text-sm font-bold text-[var(--ink,#f8fafc)]">
									Горячие клавиши и управление КЛКТ
								</h3>
								<span className="text-[10px] px-2 py-0.5 rounded bg-[var(--paper-soft,rgba(255,255,255,0.06))] text-[var(--ink-muted,#94a3b8)] font-mono border border-[var(--line,#27272a)]">
									16-bit DICOM
								</span>
							</div>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={onToggleHelp}
								className="w-8 h-8 px-0 rounded-md bg-[var(--paper-soft,rgba(255,255,255,0.06))] hover:bg-[var(--paper,rgba(255,255,255,0.1))] text-[var(--ink-muted,#94a3b8)] hover:text-[var(--ink,#ffffff)] border border-[var(--line,#27272a)]"
								aria-label="Закрыть справку"
							>
								<X className="w-4 h-4" />
							</DenteButton>
						</div>

						<div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[65vh] overflow-y-auto pr-1">
							{/* Section 1: Slices */}
							<div className="p-2.5 rounded bg-[var(--paper,#000000)] border border-[var(--line,#27272a)] flex flex-col gap-2">
								<h4 className="text-xs font-bold text-[var(--primary,#06b6d4)] flex items-center gap-1.5">
									<Sliders className="w-3.5 h-3.5" />
									<span>Навигация по срезам</span>
								</h4>
								<div className="flex flex-col gap-1 text-[11px]">
									{CBCT_HOTKEY_DEFINITIONS.filter((h) => h.category === "slices").map((h) => (
										<div key={h.keyLabel} className="flex items-center justify-between py-1 border-b border-[var(--line,#27272a)]/60">
											<span className="font-mono font-bold text-[var(--primary,#06b6d4)] bg-[var(--paper-soft,rgba(255,255,255,0.06))] px-1.5 py-0.5 rounded border border-[var(--line,#27272a)]">
												{h.keyLabel}
											</span>
											<span className="text-[var(--ink-muted,#94a3b8)] text-right">{h.actionLabel}</span>
										</div>
									))}
								</div>
							</div>

							{/* Section 2: Zoom & Pan */}
							<div className="p-2.5 rounded bg-[var(--paper,#000000)] border border-[var(--line,#27272a)] flex flex-col gap-2">
								<h4 className="text-xs font-bold text-[var(--primary,#06b6d4)] flex items-center gap-1.5">
									<MousePointer className="w-3.5 h-3.5" />
									<span>Масштаб и панорама</span>
								</h4>
								<div className="flex flex-col gap-1 text-[11px]">
									{CBCT_HOTKEY_DEFINITIONS.filter((h) => h.category === "zoom_pan").map((h) => (
										<div key={h.keyLabel} className="flex items-center justify-between py-1 border-b border-[var(--line,#27272a)]/60">
											<span className="font-mono font-bold text-[var(--primary,#06b6d4)] bg-[var(--paper-soft,rgba(255,255,255,0.06))] px-1.5 py-0.5 rounded border border-[var(--line,#27272a)]">
												{h.keyLabel}
											</span>
											<span className="text-[var(--ink-muted,#94a3b8)] text-right">{h.actionLabel}</span>
										</div>
									))}
								</div>
							</div>

							{/* Section 3: Viewports & Tools */}
							<div className="p-2.5 rounded bg-[var(--paper,#000000)] border border-[var(--line,#27272a)] flex flex-col gap-2">
								<h4 className="text-xs font-bold text-[var(--primary,#06b6d4)] flex items-center gap-1.5">
									<Maximize2 className="w-3.5 h-3.5" />
									<span>Окна и инструменты</span>
								</h4>
								<div className="flex flex-col gap-1 text-[11px]">
									{CBCT_HOTKEY_DEFINITIONS.filter((h) => h.category === "viewports").map((h) => (
										<div key={h.keyLabel} className="flex items-center justify-between py-1 border-b border-[var(--line,#27272a)]/60">
											<span className="font-mono font-bold text-[var(--primary,#06b6d4)] bg-[var(--paper-soft,rgba(255,255,255,0.06))] px-1.5 py-0.5 rounded border border-[var(--line,#27272a)]">
												{h.keyLabel}
											</span>
											<span className="text-[var(--ink-muted,#94a3b8)] text-right">{h.actionLabel}</span>
										</div>
									))}
								</div>
							</div>

							{/* Section 4: Presets & Modes */}
							<div className="p-2.5 rounded bg-[var(--paper,#000000)] border border-[var(--line,#27272a)] flex flex-col gap-2">
								<h4 className="text-xs font-bold text-[var(--primary,#06b6d4)] flex items-center gap-1.5">
									<RotateCw className="w-3.5 h-3.5" />
									<span>Пресеты HU и режимы</span>
								</h4>
								<div className="flex flex-col gap-1 text-[11px]">
									{CBCT_HOTKEY_DEFINITIONS.filter((h) => h.category === "presets_modes").map((h) => (
										<div key={h.keyLabel} className="flex items-center justify-between py-1 border-b border-[var(--line,#27272a)]/60">
											<span className="font-mono font-bold text-[var(--primary,#06b6d4)] bg-[var(--paper-soft,rgba(255,255,255,0.06))] px-1.5 py-0.5 rounded border border-[var(--line,#27272a)]">
												{h.keyLabel}
											</span>
											<span className="text-[var(--ink-muted,#94a3b8)] text-right">{h.actionLabel}</span>
										</div>
									))}
								</div>
							</div>
						</div>

						<div className="pt-2 border-t border-[var(--line,#27272a)] flex items-center justify-between text-[11px] text-[var(--ink-muted,#94a3b8)]">
							<span>Нажмите Esc или ? для закрытия окна</span>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={onToggleHelp}
								className="px-3.5 py-1.5 h-auto rounded bg-[var(--paper-soft,rgba(255,255,255,0.06))] hover:bg-[var(--paper,rgba(255,255,255,0.1))] text-[var(--ink,#f8fafc)] border border-[var(--line,#27272a)] font-semibold"
							>
								Понятно
							</DenteButton>
						</div>
					</div>
				</div>
			)}
		</>
	);
};

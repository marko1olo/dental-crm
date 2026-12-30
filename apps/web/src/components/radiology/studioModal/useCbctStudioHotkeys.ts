/**
 * useCbctStudioHotkeys.ts — обработка горячих клавиш клавиатуры, зумирование срезов и переключение резкости.
 */

import { useCallback, useEffect } from "react";
import {
	OVERLAY_PRIORITY,
	peekTopOverlayId,
	useOverlayEscapeStack,
} from "../../../hooks/useOverlayEscapeStack";
import type { CbctViewportType } from "../cbctMprMath";
import {
	CBCT_HOUNSFIELD_PRESETS,
	DEFAULT_VIEWPORT_TRANSFORM,
} from "../cbctMprMath";
import { useCbctKeyboardShortcuts, applyStepZoom } from "../useCbctKeyboardShortcuts";
import { getSharedCbctGlContext } from "../mpr/webgl/CbctVolumeGlContext";
import { showToast } from "../../GlobalToast";
import { clientLogger } from "../../../services/logging/clientLogger";
import type { useCbctStudioModalState } from "./useCbctStudioModalState";

export const CBCT_STUDIO_OVERLAY_ID = "cbct-studio-modal";
export const CBCT_MAXIMIZED_VIEWPORT_OVERLAY_ID = "cbct-studio-maximized-viewport";
export const CBCT_DRAW_ARCH_OVERLAY_ID = "cbct-studio-draw-arch";
export const CBCT_ACTIVE_TOOL_OVERLAY_ID = "cbct-studio-active-tool";

/**
 * Guards CBCT studio keyboard shortcuts and fallback Escape handling so any
 * modal/drawer/popover stacked above the studio (e.g. `CbctProblemReportModal`,
 * `CbctSettingsDrawer`, `CbctSecondStudyModal`, W/L flyout, hotkey help) consumes input first.
 */
export function isCbctStudioOverlayOnTop(
	topOverlayId: string | null = peekTopOverlayId(),
): boolean {
	return (
		topOverlayId === null ||
		topOverlayId === CBCT_STUDIO_OVERLAY_ID ||
		topOverlayId === CBCT_MAXIMIZED_VIEWPORT_OVERLAY_ID ||
		topOverlayId === CBCT_DRAW_ARCH_OVERLAY_ID ||
		topOverlayId === CBCT_ACTIVE_TOOL_OVERLAY_ID
	);
}

/**
 * Pure priority resolver for the top CBCT Escape action inside the studio:
 * 1. active arch drawing (cancels drawing without dropping the study),
 * 2. non-default active tool (`ruler`/`angle`/`probe`/`nerve` -> `crosshair`),
 * 3. maximized viewport (restores 2x2 grid),
 * 4. studio close.
 */
export function resolveCbctStudioEscapeAction(params: {
	readonly isDrawingArch: boolean;
	readonly activeTool: string;
	readonly isMaximized: boolean;
}): "cancel_draw_arch" | "reset_tool" | "restore_maximize" | "close_studio" {
	if (params.isDrawingArch) return "cancel_draw_arch";
	if (params.activeTool !== "crosshair") return "reset_tool";
	if (params.isMaximized) return "restore_maximize";
	return "close_studio";
}

export interface UseCbctStudioHotkeysProps {
	readonly isOpen: boolean;
	readonly state: ReturnType<typeof useCbctStudioModalState>;
	readonly onToggleMaximize: (viewport: CbctViewportType) => void;
	readonly onFullResetViewport: (viewport: CbctViewportType) => void;
	readonly onCancelDrawArch?: (() => void) | undefined;
	readonly onCloseStudio: () => void;
}

export function useCbctStudioHotkeys({
	isOpen,
	state,
	onToggleMaximize,
	onFullResetViewport,
	onCancelDrawArch,
	onCloseStudio,
}: UseCbctStudioHotkeysProps) {
	const handleToggleUnsharp = useCallback(() => {
		state.setIsUnsharpActive((prev) => {
			const next = !prev;
			try {
				getSharedCbctGlContext().setSharpenAmount(next ? 0.6 : 0.0);
			} catch (error) {
				clientLogger.error("[useCbctStudioHotkeys] Failed to set sharpen amount on CBCT GL context", error, {
					module: "useCbctStudioHotkeys",
				});
			}
			showToast(next ? "Резкость трабекул: ВКЛ (SHARP ON)" : "Резкость: Исходный воксел (RAW VOXEL)", "info");
			return next;
		});
	}, [state]);

	const cancelDrawArch = useCallback(() => {
		if (onCancelDrawArch) {
			onCancelDrawArch();
			return;
		}
		state.setDrawnArchPointsMm([]);
		state.setIsDrawingArch(false);
		showToast("Рисование дуги отменено", "info");
	}, [onCancelDrawArch, state]);

	useOverlayEscapeStack({
		id: CBCT_STUDIO_OVERLAY_ID,
		isOpen,
		priority: OVERLAY_PRIORITY.MODAL,
		onClose: () => {
			onCloseStudio();
			return true;
		},
	});

	useOverlayEscapeStack({
		id: CBCT_MAXIMIZED_VIEWPORT_OVERLAY_ID,
		isOpen: isOpen && state.maximizedViewport !== null,
		priority: OVERLAY_PRIORITY.MODAL,
		onClose: () => {
			state.setMaximizedViewport(null);
			return true;
		},
	});

	useOverlayEscapeStack({
		id: CBCT_ACTIVE_TOOL_OVERLAY_ID,
		isOpen: isOpen && state.activeTool !== "crosshair",
		priority: OVERLAY_PRIORITY.MODAL,
		onClose: () => {
			state.setActiveTool("crosshair");
			return true;
		},
	});

	useOverlayEscapeStack({
		id: CBCT_DRAW_ARCH_OVERLAY_ID,
		isOpen: isOpen && state.isDrawingArch,
		priority: OVERLAY_PRIORITY.MODAL + 1,
		onClose: () => {
			cancelDrawArch();
			return true;
		},
	});

	useCbctKeyboardShortcuts({
		enabled: isOpen,
		activeViewport: state.activeViewport,
		setActiveViewport: state.setActiveViewport,
		isMaximized: state.maximizedViewport !== null,
		shouldHandleEvent: () => isCbctStudioOverlayOnTop(),
		onRestoreMaximize: () => state.setMaximizedViewport(null),
		onToggleMaximize: () => onToggleMaximize(state.activeViewport),
		onScrollSlice: (direction, step) => {
			const vol = state.volume;
			if (!vol) return;
			const delta = (direction === "next" ? 1 : -1) * step;
			state.setCrosshairMm((prev) => ({ ...prev, z: prev.z + delta * vol.spacingMm.z }));
		},
		onZoom: (direction) => {
			state.setTransforms((prev) => ({
				...prev,
				[state.activeViewport]: applyStepZoom(prev[state.activeViewport] ?? DEFAULT_VIEWPORT_TRANSFORM, direction),
			}));
		},
		onResetTransform: () => onFullResetViewport(state.activeViewport),
		onSelectPreset: (preset) => {
			const id = preset === "bone" ? "bone_dense" : preset === "endo" ? "enamel_dentin" : "soft_tissue";
			state.setActivePreset(id);
			const p = CBCT_HOUNSFIELD_PRESETS.find((pr) => pr.id === id);
			if (p) {
				state.setWindowWidth(p.windowWidth);
				state.setWindowLevel(p.windowLevel);
			}
		},
		onToggleMode: () => state.setActiveTool((prev) => (prev === "ruler" ? "crosshair" : "ruler")),
		onTogglePanel: () => state.setIsSidebarOpen((prev) => !prev),
		onClose: () => {
			if (!isCbctStudioOverlayOnTop()) return;
			const action = resolveCbctStudioEscapeAction({
				isDrawingArch: state.isDrawingArch,
				activeTool: state.activeTool,
				isMaximized: state.maximizedViewport !== null,
			});
			if (action === "cancel_draw_arch") cancelDrawArch();
			else if (action === "reset_tool") state.setActiveTool("crosshair");
			else if (action === "restore_maximize") state.setMaximizedViewport(null);
			else onCloseStudio();
		},
	});

	useEffect(() => {
		if (!isOpen) return;
		const handleKeyDown = (e: KeyboardEvent) => {
			if (e.defaultPrevented || e.isComposing || !isCbctStudioOverlayOnTop()) return;
			if (e.target && (e.target as HTMLElement).tagName && ["INPUT", "TEXTAREA", "SELECT"].includes((e.target as HTMLElement).tagName)) return;
			if ((e.target as HTMLElement)?.isContentEditable) return;

			// 50-Step Undo / Redo for Implant Axis Pro
			if ((e.ctrlKey || e.metaKey) && !e.altKey) {
				if ((e.key === "z" || e.key === "Z" || e.key === "я" || e.key === "Я") && !e.shiftKey) {
					if (state.undoImplantAction()) {
						e.preventDefault();
						showToast("Откат позиции имплантата (Ctrl+Z)", "info");
					}
					return;
				}
				if (
					((e.key === "z" || e.key === "Z" || e.key === "я" || e.key === "Я") && e.shiftKey) ||
					e.key === "y" ||
					e.key === "Y" ||
					e.key === "н" ||
					e.key === "Н"
				) {
					if (state.redoImplantAction()) {
						e.preventDefault();
						showToast("Возврат позиции имплантата (Ctrl+Y)", "info");
					}
					return;
				}
			}

			if (e.ctrlKey || e.metaKey || e.altKey) return;
			if (e.key === "l" || e.key === "L" || e.key === "д" || e.key === "Д") {
				if (state.studioMode === "implant") {
					e.preventDefault();
					state.toggleImplantCentricLock();
					showToast(
						state.implantViewFocusMode === "arch_normal"
							? "Фиксация 360° вокруг оси имплантата"
							: "Режим нормали к зубной дуге",
						"info",
					);
				}
			} else if (e.key === "m" || e.key === "M" || e.key === "ь" || e.key === "Ь") {
				e.preventDefault();
				state.setActiveTool((prev) => (prev === "ruler" ? "crosshair" : "ruler"));
			} else if (e.key === "a" || e.key === "A" || e.key === "ф" || e.key === "Ф") {
				e.preventDefault();
				state.setActiveTool((prev) => (prev === "angle" ? "crosshair" : "angle"));
			} else if (e.key === "u" || e.key === "U" || e.key === "г" || e.key === "Г") {
				e.preventDefault();
				handleToggleUnsharp();
			} else if (e.key === "n" || e.key === "N" || e.key === "т" || e.key === "Т") {
				e.preventDefault();
				state.setActiveTool((prev) => (prev === "nerve" ? "crosshair" : "nerve"));
			}
		};
		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, [isOpen, handleToggleUnsharp, state]);

	return {
		handleToggleUnsharp,
	};
}

/**
 * DENTE CRM — Android Hardware & Gesture Back Button Modal Stack (Layer 2)
 *
 * LIFO modal back stack intercepting Android Back button, gesture navigation, and Escape key.
 */

import type { ModalBackHandlerEntry } from "./types";
import { triggerHaptic } from "./hapticsAndAudio";
import { onClinicEvent } from "../../lib/clinicEventBus";
import { logger } from "../../utils/logger";
import { loadCapacitorApp } from "./capacitorPlugins";
import { isNativePlatform } from "./platform";

const modalBackStack: ModalBackHandlerEntry[] = [];
let isHardwareBackListenerInitialized = false;
let activeCleanupFn: (() => void) | null = null;

export const OVERLAY_PRIORITY = {
	ORCHESTRATOR_FALLBACK: 5,
	DRAWER: 10,
	MODAL: 15,
	SUB_OVERLAY: 25,
	POPOVER: 30,
	MENU: 35,
	OMNIBAR: 45,
} as const;

export function peekTopOverlayId(): string | null {
	return modalBackStack[modalBackStack.length - 1]?.id ?? null;
}

export function getOverlayStackSnapshot(): ReadonlyArray<{
	readonly id: string;
	readonly priority: number;
}> {
	return modalBackStack.map(({ id, priority }) => ({ id, priority }));
}

/**
 * Registers a dismiss/close callback on the global LIFO Modal Back Stack.
 * When the user presses the Android hardware/gesture Back button or Escape key,
 * the topmost modal/drawer handler is executed instead of minimizing the app.
 */
export function pushModalBackHandler(
	id: string,
	handler: () => boolean | void,
	priority = 10,
): () => void {
	const existingIdx = modalBackStack.findIndex((entry) => entry.id === id);
	if (existingIdx !== -1) {
		modalBackStack.splice(existingIdx, 1);
	}

	modalBackStack.push({ id, handler, priority });
	// Higher priority at the end (top of stack); equal priority preserves LIFO order
	modalBackStack.sort((a, b) => a.priority - b.priority);

	if (typeof window !== "undefined" && !isHardwareBackListenerInitialized) {
		initHardwareBackButtonListener();
	}

	return () => {
		popModalBackHandler(id);
	};
}

/**
 * Removes a modal back handler by ID or pops the top handler from the stack.
 */
export function popModalBackHandler(id?: string): boolean {
	if (modalBackStack.length === 0) return false;
	if (id) {
		const idx = modalBackStack.findIndex((entry) => entry.id === id);
		if (idx !== -1) {
			modalBackStack.splice(idx, 1);
			return true;
		}
		return false;
	}
	modalBackStack.pop();
	return true;
}

/**
 * Returns current depth of the active modal back stack.
 */
export function getModalBackStackDepth(): number {
	return modalBackStack.length;
}

/**
 * Clears all modal back handlers (e.g. on full navigation reset).
 */
export function clearModalBackStack(): void {
	modalBackStack.length = 0;
}

/**
 * Executes the topmost modal back handler in the stack.
 * Returns true if an active modal/drawer was closed (consuming the back action),
 * or false if no modals were open (allowing default OS app minimization / navigation).
 */
export function handleHardwareBackAction(): boolean {
	if (modalBackStack.length === 0) {
		return false;
	}

	const skipped: ModalBackHandlerEntry[] = [];
	const restoreSkipped = () => {
		for (let i = skipped.length - 1; i >= 0; i -= 1) {
			const entry = skipped[i];
			if (entry) {
				modalBackStack.push(entry);
			}
		}
	};

	while (modalBackStack.length > 0) {
		const top = modalBackStack.pop();
		if (!top) break;

		try {
			const result = top.handler();
			if (result === false) {
				// Handler declined consumption; preserve it and walk down the stack
				skipped.push(top);
				continue;
			}
			restoreSkipped();
			triggerHaptic("light");
			return true;
		} catch (err: unknown) {
			logger.error("[HardwareBack] Error in modal back handler:", err);
			restoreSkipped();
			return true;
		}
	}

	restoreSkipped();
	return false;
}

export const popTopOverlay = handleHardwareBackAction;

/**
 * Initializes global Android hardware back button and Escape key listeners.
 * Uses typed @capacitor/app plugin on native shells with window fallback for tests.
 */
export function initHardwareBackButtonListener(): () => void {
	if (typeof window === "undefined") {
		return () => {};
	}
	if (isHardwareBackListenerInitialized && activeCleanupFn) {
		return activeCleanupFn;
	}

	isHardwareBackListenerInitialized = true;
	let disposed = false;

	// 1. Capacitor Native App backButton Event (Android .APK) via injected plugin or @capacitor/app
	const capacitorApp = window.Capacitor?.Plugins?.App;
	let capacitorListener: { remove: () => void | Promise<void> } | undefined;
	if (capacitorApp?.addListener) {
		try {
			capacitorListener = capacitorApp.addListener("backButton", ({ canGoBack }: { canGoBack: boolean }) => {
				const consumed = handleHardwareBackAction();
				if (!consumed && !canGoBack && capacitorApp.exitApp) {
					capacitorApp.exitApp();
				}
			});
		} catch (err) {
			logger.warn("[HardwareBack] Capacitor window listener attachment failed:", err);
		}
	} else if (isNativePlatform()) {
		void loadCapacitorApp().then(async (App) => {
			if (!App || disposed) return;
			try {
				const handle = await App.addListener("backButton", ({ canGoBack }) => {
					const consumed = handleHardwareBackAction();
					if (!consumed && !canGoBack) {
						void App.exitApp();
					}
				});
				if (disposed) {
					await handle.remove();
				} else {
					capacitorListener = handle;
				}
			} catch (err) {
				logger.warn("[HardwareBack] @capacitor/app backButton listener attachment failed:", err);
			}
		});
	}

	// 2. Keyboard Escape (physical event.code for RU/EN/CIS layouts) / Android keycode 4 (Back)
	const keydownHandler = (e: KeyboardEvent) => {
		if (e.defaultPrevented || e.isComposing) return;
		if (
			e.code === "Escape" ||
			e.key === "Escape" ||
			e.keyCode === 27 ||
			e.keyCode === 4
		) {
			const consumed = popTopOverlay();
			if (consumed) {
				e.preventDefault();
				e.stopPropagation();
				e.stopImmediatePropagation?.();
			}
		}
	};
	window.addEventListener("keydown", keydownHandler, true);

	// 3. Custom events for integration test harnesses
	const customBackHandler = (e: Event) => {
		const consumed = handleHardwareBackAction();
		if (consumed) {
			e.preventDefault();
			e.stopPropagation();
		}
	};
	window.addEventListener("ionBackButton", customBackHandler, true);
	const unsubHardwareBack = onClinicEvent("desktop:hardware-back", () => {
		handleHardwareBackAction();
	});

	const cleanup = () => {
		disposed = true;
		isHardwareBackListenerInitialized = false;
		activeCleanupFn = null;
		if (capacitorListener?.remove) {
			void capacitorListener.remove();
		}
		window.removeEventListener("keydown", keydownHandler, true);
		window.removeEventListener("ionBackButton", customBackHandler, true);
		unsubHardwareBack();
	};
	activeCleanupFn = cleanup;
	return cleanup;
}

/**
 * Canonical entry point for mounting LIFO Capacitor hardware back stack in AppNavigationShell / ModalHost.
 */
export function initCapacitorHardwareBackStack(): () => void {
	return initHardwareBackButtonListener();
}

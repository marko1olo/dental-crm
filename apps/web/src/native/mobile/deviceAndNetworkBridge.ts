/**
 * DENTE CRM — Device, Network & Platform Bridge (Layer 2)
 *
 * Screen Wake Lock, Form Factor detection, Safe Area Insets, Lifecycle Protection,
 * and re-exports of platform detection, modal stack, deep linking and push notifications.
 */

import type { DeviceFormFactor } from "./types";
import { getMobileNativeApi, hydrateCapacitorPlatform, isNativePlatform } from "./platform";
import {
	loadCapacitorApp,
	loadCapacitorKeyboard,
	loadCapacitorNetwork,
	loadCapacitorSplashScreen,
	loadCapacitorStatusBar,
} from "./capacitorPlugins";
import { emitClinicEvent } from "../../lib/clinicEventBus";
import { logger } from "../../utils/logger";
import { parseStrictFiniteNumber } from "../../utils/strictNumberParsing";

// ============================================================================
// SCREEN WAKE LOCK API (DOCTOR IPAD / SURGICAL OPERATORY SUPPORT)
// ============================================================================

interface WakeLockSentinelLike {
	released?: boolean;
	release: () => Promise<void>;
	addEventListener?: (type: string, listener: () => void) => void;
}

interface NavigatorWithWakeLock {
	wakeLock?: {
		request: (type: "screen") => Promise<WakeLockSentinelLike>;
	};
}

let activeWakeLockSentinel: WakeLockSentinelLike | null = null;

/**
 * Acquires Screen Wake Lock to prevent iPad / tablet screen dimming during clinical appointments.
 */
export async function acquireScreenWakeLock(): Promise<boolean> {
	if (typeof window === "undefined") return false;

	// 1. Native Bridge if available
	const nativeApi = getMobileNativeApi();
	if (nativeApi?.acquireWakeLock) {
		try {
			const res = await nativeApi.acquireWakeLock();
			return res.success;
		} catch (err: unknown) {
			logger.warn("[mobileBridge] native acquireWakeLock failed:", err);
		}
	}

	// 2. HTML5 Screen Wake Lock API (iPadOS Safari 16.4+ / Chrome Android)
	const nav: (Navigator & NavigatorWithWakeLock) | undefined =
		typeof navigator !== "undefined" ? navigator : undefined;
	if (nav?.wakeLock && typeof nav.wakeLock.request === "function") {
		try {
			if (!activeWakeLockSentinel) {
				activeWakeLockSentinel = await nav.wakeLock.request("screen");
				activeWakeLockSentinel.addEventListener?.("release", () => {
					activeWakeLockSentinel = null;
				});
			}
			return true;
		} catch (err: unknown) {
			logger.warn("[mobileBridge] navigator wakeLock.request failed:", err);
			return false;
		}
	}

	return false;
}

/**
 * Releases Screen Wake Lock allowing normal OS power management.
 */
export async function releaseScreenWakeLock(): Promise<boolean> {
	if (typeof window === "undefined") return true;

	const nativeApi = getMobileNativeApi();
	if (nativeApi?.releaseWakeLock) {
		try {
			const res = await nativeApi.releaseWakeLock();
			return res.success;
		} catch (err: unknown) {
			logger.warn("[mobileBridge] native releaseWakeLock failed:", err);
		}
	}

	if (activeWakeLockSentinel) {
		try {
			await activeWakeLockSentinel.release();
			activeWakeLockSentinel = null;
			return true;
		} catch (err: unknown) {
			logger.warn("[mobileBridge] activeWakeLockSentinel.release failed:", err);
			return false;
		}
	}

	return true;
}

/**
 * Checks if screen wake lock is actively held.
 */
export function isScreenWakeLockActive(): boolean {
	return activeWakeLockSentinel !== null;
}

/**
 * Detects device form factor: Doctor Tablet vs Administrator Phone vs Desktop
 */
export function getDeviceFormFactor(): DeviceFormFactor {
	if (typeof window === "undefined") return "desktop";
	const width = window.innerWidth || 1200;
	const isTouch = typeof navigator !== "undefined" && (navigator.maxTouchPoints > 0 || "ontouchstart" in window);

	if (isTouch) {
		if (width >= 768 && width <= 1366) return "tablet";
		if (width < 768) return "phone";
	}

	if (width < 768) return "phone";
	if (width < 1200) return "tablet";
	return "desktop";
}

/**
 * Returns true if the active device is a doctor tablet (e.g. iPad, Samsung Galaxy Tab in operatory)
 */
export function isTabletDevice(): boolean {
	return getDeviceFormFactor() === "tablet";
}

/**
 * Returns true if the active device is a mobile smartphone (e.g. administrator/doctor on call)
 */
export function isMobileSmartphone(): boolean {
	return getDeviceFormFactor() === "phone";
}

/**
 * Strictly parses a non-negative CSS pixel inset value (e.g. "44px", "24.5px", "0").
 * Returns `null` for empty, negative, or non-pixel strings instead of silently zeroing.
 */
export function parseCssInsetPx(rawValue: string): number | null {
	const trimmed = rawValue.trim();
	if (!trimmed) return null;
	const match = /^([+-]?\d+(?:\.\d+)?)(?:px)?$/i.exec(trimmed);
	if (!match || match[1] === undefined) return null;
	const parsed = parseStrictFiniteNumber(match[1]);
	if (parsed === null || parsed < 0) return null;
	return Math.round(parsed);
}

/**
 * Returns safe-area insets in pixels from CSS environment variables or defaults
 */
export function getSafeAreaInsets(): { top: number; bottom: number; left: number; right: number } {
	if (typeof window === "undefined") {
		return { top: 0, bottom: 0, left: 0, right: 0 };
	}

	const win: Window & {
		denteMobileNative?: {
			isMobileApp?: boolean | undefined;
			getSafeAreaInsets?: (() => { top: number; bottom: number; left: number; right: number }) | undefined;
		} | undefined;
		denteSafeArea?: { top: number; bottom: number; left: number; right: number } | undefined;
	} = window;

	if (win.denteSafeArea && typeof win.denteSafeArea.top === "number") {
		return {
			top: win.denteSafeArea.top,
			bottom: win.denteSafeArea.bottom || 0,
			left: win.denteSafeArea.left || 0,
			right: win.denteSafeArea.right || 0,
		};
	}

	if (typeof win.denteMobileNative?.getSafeAreaInsets === "function") {
		try {
			const res = win.denteMobileNative.getSafeAreaInsets();
			if (res && typeof res.top === "number") return res;
		} catch (err) {
			logger.debug("[mobileBridge] native getSafeAreaInsets fallback failed:", err);
		}
	}

	if (typeof document === "undefined") {
		return { top: 0, bottom: 0, left: 0, right: 0 };
	}

	const getStyleFn = typeof getComputedStyle === "function"
		? getComputedStyle
		: typeof window.getComputedStyle === "function"
			? window.getComputedStyle
			: null;

	if (!getStyleFn) {
		return { top: 0, bottom: 0, left: 0, right: 0 };
	}

	const style = getStyleFn(document.documentElement);
	const parseInset = (prop: string): number => {
		const raw = style.getPropertyValue(prop);
		const parsed = parseCssInsetPx(raw);
		if (parsed === null) {
			if (raw.trim().length > 0) {
				logger.warn("[mobileBridge] Invalid safe-area CSS inset value", { prop, rawValue: raw });
			}
			return 0;
		}
		return parsed;
	};

	return {
		top: parseInset("--sat"),
		bottom: parseInset("--sab"),
		left: parseInset("--sal"),
		right: parseInset("--sar"),
	};
}

/**
 * Synchronizes StatusBar, SplashScreen, Keyboard, and Network listeners with Capacitor v8 plugins.
 */
export async function initCapacitorShellPlugins(themeMode: "light" | "dark" = "dark"): Promise<() => void> {
	if (typeof window === "undefined") return () => {};
	await hydrateCapacitorPlatform();
	if (!isNativePlatform()) return () => {};

	const cleanups: Array<() => void> = [];

	const statusBarMod = await loadCapacitorStatusBar();
	if (statusBarMod) {
		try {
			const { StatusBar, Style } = statusBarMod;
			await StatusBar.setStyle({ style: themeMode === "light" ? Style.Light : Style.Dark });
			await StatusBar.setBackgroundColor({ color: themeMode === "light" ? "#ffffff" : "#0b1110" });
		} catch (err: unknown) {
			logger.debug("[CapacitorShell] StatusBar sync skipped:", err);
		}
	}

	const splash = await loadCapacitorSplashScreen();
	if (splash) {
		try {
			await splash.hide();
		} catch (err: unknown) {
			logger.debug("[CapacitorShell] SplashScreen.hide skipped:", err);
		}
	}

	const keyboardMod = await loadCapacitorKeyboard();
	if (keyboardMod) {
		try {
			const showHandle = await keyboardMod.Keyboard.addListener("keyboardWillShow", () => {
				document.documentElement.classList.add("native-keyboard-open");
			});
			const hideHandle = await keyboardMod.Keyboard.addListener("keyboardWillHide", () => {
				document.documentElement.classList.remove("native-keyboard-open");
			});
			cleanups.push(() => {
				void showHandle.remove();
				void hideHandle.remove();
			});
		} catch (err: unknown) {
			logger.debug("[CapacitorShell] Keyboard listeners skipped:", err);
		}
	}

	const network = await loadCapacitorNetwork();
	if (network) {
		try {
			const status = await network.getStatus();
			document.documentElement.setAttribute("data-online", status.connected ? "true" : "false");
			const netHandle = await network.addListener("networkStatusChange", (nextStatus) => {
				document.documentElement.setAttribute("data-online", nextStatus.connected ? "true" : "false");
				if (nextStatus.connected) {
					emitClinicEvent("desktop:network-online", {
						source: "capacitor_network",
						connectionType: nextStatus.connectionType,
					});
				}
			});
			cleanups.push(() => {
				void netHandle.remove();
			});
		} catch (err: unknown) {
			logger.debug("[CapacitorShell] Network listener skipped:", err);
		}
	}

	// Android Doze / App Standby recovery: wake outbox drain & WS reconnect when returning to foreground
	const capApp = await loadCapacitorApp();
	if (capApp) {
		try {
			const appStateHandle = await capApp.addListener("appStateChange", ({ isActive }) => {
				if (isActive && (typeof navigator === "undefined" || navigator.onLine !== false)) {
					emitClinicEvent("desktop:network-online", {
						source: "capacitor_app_resume",
					});
				}
			});
			cleanups.push(() => {
				void appStateHandle.remove();
			});
		} catch (err: unknown) {
			logger.debug("[CapacitorShell] App state listener skipped:", err);
		}
	}

	return () => {
		for (const fn of cleanups) fn();
	};
}

/**
 * Регистрация слушателей перехода мобильного приложения в фоновый режим / скрытия экрана
 * для гарантированного сброса черновиков и мутаций у кресла врача (Mandate 8e).
 */
export function setupMobileLifecycleProtection(onBackgroundCallback?: () => void): () => void {
	if (typeof window === "undefined") return () => {};

	const handleBackground = () => {
		try {
			onBackgroundCallback?.();
		} catch (err: unknown) {
			logger.warn("[mobileBridge] Background lifecycle callback failed:", err);
		}
	};

	const handleVisibilityChange = () => {
		if (document.visibilityState === "hidden") {
			handleBackground();
		}
	};

	window.addEventListener("pagehide", handleBackground);
	if (typeof document !== "undefined") {
		document.addEventListener("visibilitychange", handleVisibilityChange);
	}

	return () => {
		window.removeEventListener("pagehide", handleBackground);
		if (typeof document !== "undefined") {
			document.removeEventListener("visibilitychange", handleVisibilityChange);
		}
	};
}

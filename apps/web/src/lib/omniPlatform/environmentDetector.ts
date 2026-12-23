/**
 * DENTE CRM — Omni-Platform Environment Detectors (Layer 1)
 *
 * Provides runtime detection across Web Browser, Desktop EXE, Android APK, and PWA Standalone,
 * as well as PointerType ergonomics (fine vs coarse) and Safe Area DOM synchronization.
 */

import { isDesktopApp } from "../../native/desktop/platformDetection";
import {
	getDeviceFormFactor,
	getSafeAreaInsets,
} from "../../native/mobile/deviceAndNetworkBridge";
import { isMobileApp, isNativePlatform } from "../../native/mobile/platform";
import { logger } from "../../utils/logger";
import { probeServerHealthApi } from "../../services/systemStatusApi";
import type {
	OmniEnvironment,
	PointerType,
	OmniPlatformInfo,
} from "./types";

/**
 * Detects whether the current runtime is a desktop executable (Electron or Tauri).
 */
export function isDesktopExecutable(): boolean {
	if (typeof window === "undefined") return false;

	// 1. DENTE desktop native bridge injected
	if (isDesktopApp()) return true;

	// 2. Electron window object or process
	const win: Window & {
		electron?: unknown;
		process?: { type?: string; versions?: { electron?: string } };
		chrome?: { webview?: unknown };
		__DENTE_DESKTOP__?: boolean;
		__WEBVIEW2__?: boolean;
	} = window;
	if (win.electron !== undefined) return true;
	if (win.process?.versions?.electron !== undefined) return true;

	// 3. Microsoft Edge WebView2 embedded desktop runtime (.NET / C++ Windows host)
	if (win.chrome?.webview !== undefined || win.__WEBVIEW2__ === true || win.__DENTE_DESKTOP__ === true) {
		return true;
	}

	// 4. Tauri window object
	const tauriWin: Window & {
		__TAURI__?: unknown;
		__TAURI_INTERNALS__?: unknown;
	} = window;
	if (tauriWin.__TAURI__ !== undefined || tauriWin.__TAURI_INTERNALS__ !== undefined) {
		return true;
	}

	// 5. User Agent heuristics
	if (typeof navigator !== "undefined" && navigator.userAgent) {
		if (/Electron|Tauri|DenteDesktop|WebView2|DenteWin/i.test(navigator.userAgent)) {
			return true;
		}
	}

	return false;
}

/**
 * Detects whether the app is running as an installed PWA in standalone display mode.
 */
export function isStandalonePwa(): boolean {
	if (typeof window === "undefined") return false;

	// 1. CSS display-mode standalone media query
	if (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) {
		return true;
	}

	// 2. iOS Safari standalone property
	const nav: (Navigator & { standalone?: boolean }) | undefined =
		typeof navigator !== "undefined" ? navigator : undefined;
	if (nav?.standalone === true) {
		return true;
	}

	// 3. Android WebAPK launch intent referrer
	if (typeof document !== "undefined" && typeof document.referrer === "string" && document.referrer.startsWith("android-app://")) {
		return true;
	}

	return false;
}

/**
 * Detects whether the app is running in an Android APK native shell.
 */
export function isAndroidNativeApp(): boolean {
	if (typeof window === "undefined") return false;

	if (isNativePlatform() || isMobileApp()) {
		return true;
	}

	// Android WebView user agent inspection
	if (typeof navigator !== "undefined" && navigator.userAgent) {
		const ua = navigator.userAgent;
		if (/Android/i.test(ua) && (/wv|Version\/.*Chrome/i.test(ua) || /Capacitor/i.test(ua))) {
			return true;
		}
	}

	return false;
}

/**
 * Classifies the exact active omni-platform environment.
 */
export function detectOmniEnvironment(): OmniEnvironment {
	if (isDesktopExecutable()) return "desktop_exe";
	if (isAndroidNativeApp()) return "android_apk";
	if (isStandalonePwa()) return "pwa_standalone";
	return "web_browser";
}

/**
 * Determines primary pointing device precision (Mandate 8c):
 * - "coarse": Finger / glove on touchscreen (requires >= 44x44px targets)
 * - "fine": Mouse / trackpad (retains dense 28–36px desktop clinical layout)
 */
export function detectPointerType(): PointerType {
	if (typeof window === "undefined") return "fine";

	// Защита ПК-моноблоков с сенсорным экраном (Мандат 8al): на десктопе >=1024px (без explicit mobile-touch-shell)
	// проверяем (pointer: fine) РАНЬШЕ (pointer: coarse).
	const isMobileTouchShell =
		typeof document !== "undefined" &&
		document.documentElement.classList.contains("mobile-touch-shell");
	const isDesktopWidth = window.innerWidth >= 1024 && !isMobileTouchShell;

	// 1. Standard CSS Media Query matchMedia (desktop >=1024px always stays "fine" unless explicit mobile-touch-shell)
	if (isDesktopWidth) {
		return "fine";
	}
	if (window.matchMedia) {
		if (window.matchMedia("(pointer: fine)").matches) {
			return "fine";
		}
		if (window.matchMedia("(pointer: coarse)").matches) {
			return "coarse";
		}
	}

	// 2. Fallback to navigator touch points (only on non-desktop viewports)
	if (typeof navigator !== "undefined" && navigator.maxTouchPoints > 0) {
		return "coarse";
	}

	return "fine";
}

/**
 * Returns comprehensive platform, pointer, and hardware topology.
 */
export function getOmniPlatformInfo(): OmniPlatformInfo {
	const environment = detectOmniEnvironment();
	const pointerType = detectPointerType();
	const formFactor = getDeviceFormFactor();
	const isDesktop = environment === "desktop_exe";
	const isAndroid = environment === "android_apk";
	const isPwa = environment === "pwa_standalone";
	const isWeb = environment === "web_browser";
	const isTouch = pointerType === "coarse";
	const isMouse = pointerType === "fine";
	const isTablet = formFactor === "tablet";
	const isPhone = formFactor === "phone";
	const safeArea = getSafeAreaInsets();

	// Calculate recommended control dimensions based on pointer precision
	const controlHeights = isTouch
		? {
				primaryActionMinHeightPx: isPhone ? 52 : 48,
				standardMinHeightPx: 44,
				denseMinHeightPx: 36,
				touchTargetMinPx: 44,
				fontSizePx: isPhone ? 15 : 14,
			}
		: {
				primaryActionMinHeightPx: 36,
				standardMinHeightPx: 32,
				denseMinHeightPx: 28,
				touchTargetMinPx: 28,
				fontSizePx: 13,
			};

	const capabilities = {
		canSilentPrintThermal: isDesktop,
		canDirectFiscalKktTcp: isDesktop,
		canDirectEscPosSocket: isDesktop,
		canHardwareHotkeys: isDesktop,
		canPrintA4: true,
		canDirectTwainVisiograph: isDesktop,
		canCameraScanBarcode: isAndroid || (typeof navigator !== "undefined" && Boolean(navigator.mediaDevices)),
		canUsbHidScanner: isDesktop || isWeb || isPwa,
		canNativeBiometrics: isAndroid,
		canOfflineStorage: typeof window !== "undefined" && (Boolean(window.indexedDB) || Boolean(window.localStorage)),
		hasPwaOfflineCache: typeof navigator !== "undefined" && "serviceWorker" in navigator,
	};

	return {
		environment,
		pointerType,
		formFactor,
		isDesktop,
		isAndroid,
		isPwa,
		isWeb,
		isTouch,
		isMouse,
		isTablet,
		isPhone,
		safeArea,
		controlHeights,
		capabilities,
	};
}

/**
 * Synchronizes platform and pointer data attributes on document.documentElement.
 * Enables zero-JS CSS selectors:
 * `[data-pointer="coarse"] .btn { min-height: 44px; }`
 * `[data-pointer="fine"] .btn { min-height: 32px; }`
 * `[data-platform="desktop"] .titlebar { display: flex; }`
 */
export function syncPlatformDomAttributes(info?: OmniPlatformInfo): void {
	if (typeof document === "undefined" || !document.documentElement) return;

	const platformInfo = info ?? getOmniPlatformInfo();
	const root = document.documentElement;

	const platformMap: Record<OmniEnvironment, string> = {
		desktop_exe: "desktop",
		android_apk: "android",
		pwa_standalone: "pwa",
		web_browser: "web",
	};

	root.setAttribute("data-platform", platformMap[platformInfo.environment]);
	root.setAttribute("data-pointer", platformInfo.pointerType);
	root.setAttribute("data-form-factor", platformInfo.formFactor);

	if (platformInfo.isTouch) {
		root.classList.add("pointer-coarse");
		root.classList.remove("pointer-fine");
	} else {
		root.classList.add("pointer-fine");
		root.classList.remove("pointer-coarse");
	}

	// Synchronize Safe Area Insets as CSS custom properties for notch and home bar.
	if (root.style && typeof root.style.setProperty === "function") {
		root.style.setProperty("--sat", `${platformInfo.safeArea.top}px`);
		root.style.setProperty("--sab", `${platformInfo.safeArea.bottom}px`);
		root.style.setProperty("--sal", `${platformInfo.safeArea.left}px`);
		root.style.setProperty("--sar", `${platformInfo.safeArea.right}px`);
	}
}

export type ClinicNetworkRouteMode = "lan_wifi" | "cloud_wan" | "offline";

export interface ClinicNetworkModeResolution {
	readonly mode: ClinicNetworkRouteMode;
	readonly activeOrigin: string | null;
	readonly lanReachable: boolean;
	readonly cloudReachable: boolean;
	readonly latencyMs: number | null;
	readonly checkedAtIso: string;
}

export interface DetectClinicNetworkModeOptions {
	readonly lanOrigin?: string | null | undefined;
	readonly cloudOrigin?: string | null | undefined;
	readonly timeoutMs?: number | undefined;
	readonly navigatorOnlineOverride?: boolean | undefined;
	readonly probeUrlFn?: ((origin: string, timeoutMs: number) => Promise<{ reachable: boolean; latencyMs: number | null }>) | undefined;
}

async function defaultProbeClinicOrigin(
	origin: string,
	timeoutMs: number,
): Promise<{ reachable: boolean; latencyMs: number | null }> {
	const clean = origin.replace(/\/+$/, "");
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	const start = Date.now();
	try {
		const res = await probeServerHealthApi({
			baseUrl: clean,
			signal: controller.signal,
		});
		return {
			reachable: res.ok,
			latencyMs: res.ok ? res.latencyMs : null,
		};
	} catch (err: unknown) {
		logger.debug("[environmentDetector] Origin health probe failed", { origin: clean, err });
		return { reachable: false, latencyMs: null };
	} finally {
		clearTimeout(timer);
	}
}

/**
 * Deterministic `LAN Wi-Fi <-> 4G/Cloud <-> Full Offline` route detector for Capacitor APK & PWA.
 * Always resolves within bounded `timeoutMs` so mobile clients never hang on a dead Wi-Fi socket.
 */
export async function detectClinicNetworkMode(
	options: DetectClinicNetworkModeOptions = {},
): Promise<ClinicNetworkModeResolution> {
	const checkedAtIso = new Date().toISOString();
	const isOnline =
		options.navigatorOnlineOverride !== undefined
			? options.navigatorOnlineOverride
			: typeof navigator !== "undefined"
				? navigator.onLine
				: true;

	if (!isOnline) {
		return {
			mode: "offline",
			activeOrigin: null,
			lanReachable: false,
			cloudReachable: false,
			latencyMs: null,
			checkedAtIso,
		};
	}

	const timeoutMs = Math.max(300, Math.min(5000, options.timeoutMs ?? 1500));
	const probeFn = options.probeUrlFn ?? defaultProbeClinicOrigin;
	const lanOrigin = options.lanOrigin?.trim().replace(/\/+$/, "") || null;
	const cloudOrigin = options.cloudOrigin?.trim().replace(/\/+$/, "") || null;

	if (lanOrigin) {
		const lanRes = await probeFn(lanOrigin, timeoutMs);
		if (lanRes.reachable) {
			return {
				mode: "lan_wifi",
				activeOrigin: lanOrigin,
				lanReachable: true,
				cloudReachable: false,
				latencyMs: lanRes.latencyMs,
				checkedAtIso,
			};
		}
	}

	if (cloudOrigin) {
		const cloudRes = await probeFn(cloudOrigin, timeoutMs);
		if (cloudRes.reachable) {
			return {
				mode: "cloud_wan",
				activeOrigin: cloudOrigin,
				lanReachable: false,
				cloudReachable: true,
				latencyMs: cloudRes.latencyMs,
				checkedAtIso,
			};
		}
	}

	return {
		mode: "offline",
		activeOrigin: null,
		lanReachable: false,
		cloudReachable: false,
		latencyMs: null,
		checkedAtIso,
	};
}

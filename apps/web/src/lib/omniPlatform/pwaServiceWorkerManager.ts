/**
 * DENTE CRM — PWA Service Worker & Offline Cache Manager (Layer 1)
 *
 * Handles PWA service worker lifecycle, offline asset caching, and cache invalidation.
 */

import { clientLogger } from "../../services/logging/clientLogger";
import { safeLocalStorageGetItem } from "../safeLocalStorage";
import { isAndroidNativeApp, isDesktopExecutable } from "./environmentDetector";

export const PWA_SHELL_CACHE_NAME = "dental-crm-shell-v8";

export type SwCacheStrategyKind =
	| "precache_app_shell"
	| "cache_first_immutable_assets"
	| "network_first_clinical_api"
	| "network_only_fiscal_and_auth";

export interface PersistentStorageGuardStatus {
	readonly supported: boolean;
	readonly persisted: boolean;
	readonly usageBytes: number;
	readonly quotaBytes: number;
	readonly isIosSafari: boolean;
	readonly isStandalonePwa: boolean;
	readonly isIosSafariItpRisk: boolean;
	readonly warningRu: string | null;
}

export interface OfflineDraftsExportSnapshot {
	readonly exportedAtIso: string;
	readonly origin: string;
	readonly entryCount: number;
	readonly entries: Record<string, string>;
}

/**
 * Classifies a request URL into the deterministic Service Worker caching strategy
 * so F5 reload never produces a blank screen while fiscal/auth mutations are never cached.
 */
export function resolveSwCacheStrategy(urlString: string, method = "GET"): SwCacheStrategyKind {
	const upperMethod = method.toUpperCase();
	if (upperMethod !== "GET") {
		return "network_only_fiscal_and_auth";
	}
	let pathname = urlString;
	try {
		pathname = new URL(urlString, "https://dente.local").pathname;
	} catch {
		pathname = urlString.split("?")[0] ?? urlString;
	}
	if (
		pathname.startsWith("/api/auth") ||
		pathname.startsWith("/api/fiscal") ||
		pathname.startsWith("/api/cash") ||
		pathname.startsWith("/api/payments") ||
		pathname.startsWith("/api/kkt") ||
		pathname.startsWith("/api/sync/branch-lease") ||
		pathname.startsWith("/api/documents") ||
		pathname.startsWith("/api/imaging") ||
		pathname.startsWith("/api/dicom") ||
		pathname.startsWith("/api/files") ||
		pathname.startsWith("/api/uploads") ||
		pathname.startsWith("/api/medical-documents") ||
		/^\/(?:documents|imaging|dicom|files|uploads|medical-documents)(?:\/|$)/.test(pathname) ||
		/\.(?:dcm|dicom|stl|obj|ply|glb|gltf|nii|nrrd|mhd|raw)$/i.test(pathname)
	) {
		return "network_only_fiscal_and_auth";
	}
	if (pathname.startsWith("/api/")) {
		return "network_first_clinical_api";
	}
	if (
		pathname.startsWith("/assets/") ||
		/\.(?:js|css|woff2?|svg|png|webp|ico)$/i.test(pathname)
	) {
		return "cache_first_immutable_assets";
	}
	return "precache_app_shell";
}

function detectIosSafariEnvironment(userAgent?: string): boolean {
	const ua = userAgent ?? (typeof navigator !== "undefined" ? navigator.userAgent : "");
	if (!ua) return false;
	const isIosDevice = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && typeof navigator !== "undefined" && navigator.maxTouchPoints > 1);
	const isSafariEngine = /Safari/i.test(ua) && !/CriOS|FxiOS|EdgiOS|Capacitor/i.test(ua);
	return isIosDevice && isSafariEngine;
}

/**
 * Requests browser persistent storage (`navigator.storage.persist()`) and detects
 * Apple iOS Safari 7-day ITP eviction risk for non-installed browser tabs.
 */
export async function requestPersistentStorageGuard(options?: {
	readonly userAgent?: string | undefined;
	readonly standaloneOverride?: boolean | undefined;
}): Promise<PersistentStorageGuardStatus> {
	const isIosSafari = detectIosSafariEnvironment(options?.userAgent);
	const nav = typeof navigator !== "undefined" ? (navigator as Navigator & { standalone?: boolean }) : undefined;
	const isStandalonePwa =
		options?.standaloneOverride !== undefined
			? options.standaloneOverride
			: Boolean(
					nav?.standalone === true ||
						(typeof window !== "undefined" &&
							typeof window.matchMedia === "function" &&
							window.matchMedia("(display-mode: standalone)").matches),
				);

	let supported = false;
	let persisted = false;
	let usageBytes = 0;
	let quotaBytes = 0;

	if (nav?.storage) {
		supported = true;
		try {
			if (typeof nav.storage.persisted === "function") {
				persisted = await nav.storage.persisted();
			}
			if (!persisted && typeof nav.storage.persist === "function") {
				persisted = await nav.storage.persist();
			}
			if (typeof nav.storage.estimate === "function") {
				const est = await nav.storage.estimate();
				usageBytes = typeof est.usage === "number" ? est.usage : 0;
				quotaBytes = typeof est.quota === "number" ? est.quota : 0;
			}
		} catch (err: unknown) {
			clientLogger.warn("[pwaServiceWorkerManager] navigator.storage.persist failed", err, { module: "PWA" });
		}
	}

	const isIosSafariItpRisk = isIosSafari && !isStandalonePwa;
	const warningRu = isIosSafariItpRisk
		? "В Safari на iPhone/iPad локальные черновики могут очиститься через 7 дней бездействия. Добавьте DENTE на экран «Домой» или сохраните резервный файл черновиков."
		: !persisted && supported
			? "Браузер не закрепил постоянное хранилище. При нехватке памяти устройства возможна очистка кэша — сохраняйте важные черновики при появлении сети."
			: null;

	return {
		supported,
		persisted,
		usageBytes,
		quotaBytes,
		isIosSafari,
		isStandalonePwa,
		isIosSafariItpRisk,
		warningRu,
	};
}

/**
 * Exports all local DENTE offline drafts and booking queues into a portable JSON snapshot
 * so clinicians never lose unsent notes before Safari ITP eviction or device reset.
 */
export function exportOfflineDraftsSnapshot(): OfflineDraftsExportSnapshot {
	const entries: Record<string, string> = {};
	const origin = typeof window !== "undefined" && window.location ? window.location.origin : "offline";
	if (typeof localStorage !== "undefined") {
		try {
			for (let i = 0; i < localStorage.length; i += 1) {
				const key = localStorage.key(i);
				if (!key) continue;
				if (
					key.startsWith("dente_draft_") ||
					key.startsWith("dente_offline_") ||
					key.startsWith("dente_pwa_") ||
					key.startsWith("dente_mobile_draft_")
				) {
					const val = safeLocalStorageGetItem(key);
					if (val !== null) {
						entries[key] = val;
					}
				}
			}
		} catch (err: unknown) {
			clientLogger.warn("[pwaServiceWorkerManager] Failed to collect offline drafts snapshot", err, { module: "PWA" });
		}
	}
	return {
		exportedAtIso: new Date().toISOString(),
		origin,
		entryCount: Object.keys(entries).length,
		entries,
	};
}

/**
 * Checks whether Service Worker is supported in the current browser runtime.
 */
export function isServiceWorkerSupported(): boolean {
	return typeof navigator !== "undefined" && "serviceWorker" in navigator;
}

/**
 * Returns true only in real HTTP(S) web/PWA runtimes where a Service Worker is safe.
 * Disables SW registration inside Electron (`file://` / desktop) and Capacitor APK (`capacitor://` / native WebView)
 * so APK/EXE upgrades never get trapped behind stale Service Worker caches.
 */
export function shouldRegisterPwaServiceWorker(): boolean {
	if (typeof window === "undefined" || !isServiceWorkerSupported()) return false;
	if (isDesktopExecutable() || isAndroidNativeApp()) return false;
	const protocol = window.location?.protocol;
	return protocol === "https:" || protocol === "http:";
}

/**
 * Checks if a Service Worker is currently registered and active for offline caching.
 */
export async function isServiceWorkerActive(): Promise<boolean> {
	if (!isServiceWorkerSupported()) return false;
	try {
		const reg = await navigator.serviceWorker.getRegistration();
		return Boolean(reg?.active);
	} catch (err: unknown) {
		clientLogger.warn("[pwaServiceWorkerManager] Failed to inspect SW registration", err, { module: "PWA" });
		return false;
	}
}

/**
 * Registers PWA service worker for offline cache survivability (Web/PWA only).
 */
export async function registerPwaServiceWorker(swUrl = "/sw.js"): Promise<boolean> {
	if (!shouldRegisterPwaServiceWorker()) return false;
	try {
		const reg = await navigator.serviceWorker.register(swUrl, { scope: "/" });
		return Boolean(reg);
	} catch (err: unknown) {
		clientLogger.warn("[pwaServiceWorkerManager] Failed to register SW", err, { module: "PWA" });
		return false;
	}
}

/**
 * Triggers a check for an updated Service Worker in PWA mode.
 * Returns true if an update is waiting to activate.
 */
export async function checkForPwaUpdate(): Promise<boolean> {
	if (!isServiceWorkerSupported()) return false;
	try {
		const reg = await navigator.serviceWorker.getRegistration();
		if (!reg) return false;
		await reg.update();
		return Boolean(reg.waiting);
	} catch (err: unknown) {
		clientLogger.warn("[pwaServiceWorkerManager] Failed to check SW update", err, { module: "PWA" });
		return false;
	}
}

/**
 * Caches essential static assets into CacheStorage for offline PWA operation.
 */
export async function cacheOfflineAssets(urls: string[] = ["/", "/index.html"]): Promise<boolean> {
	if (typeof window === "undefined" || !("caches" in window)) return false;
	try {
		const cache = await caches.open(PWA_SHELL_CACHE_NAME);
		await cache.addAll(urls);
		return true;
	} catch (err: unknown) {
		clientLogger.warn("[pwaServiceWorkerManager] Failed to cache offline assets", err, { module: "PWA" });
		return false;
	}
}

/**
 * Clears all ServiceWorker and PWA caches on application reset, logout (152-FZ), or version migration.
 */
export async function clearPwaCaches(): Promise<boolean> {
	if (typeof window === "undefined" || !("caches" in window)) return false;
	try {
		const keys = await caches.keys();
		await Promise.all(keys.map((k) => caches.delete(k)));
		return true;
	} catch (err: unknown) {
		clientLogger.warn("[pwaServiceWorkerManager] Failed to clear PWA caches", err, { module: "PWA" });
		return false;
	}
}

/**
 * 152-FZ logout cache purge: clears all CacheStorage buckets and notifies the active
 * Service Worker (`DENTE_LOGOUT_PURGE_CACHES`) so no clinic/patient data survives on shared tablets.
 */
export async function purgePwaCachesOnLogout(): Promise<boolean> {
	if (isServiceWorkerSupported()) {
		try {
			navigator.serviceWorker.controller?.postMessage({
				type: "DENTE_LOGOUT_PURGE_CACHES",
			});
		} catch (err: unknown) {
			clientLogger.warn("[pwaServiceWorkerManager] Failed to notify SW about logout cache purge", err, { module: "PWA" });
		}
	}
	return clearPwaCaches();
}

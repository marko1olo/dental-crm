import { unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import { isLowSpecDevice } from "../../lib/hardwareCapabilities";
import { safeLocalStorageGetItem, safeLocalStorageSetItem } from "../../lib/safeLocalStorage";
import { fetchAtmosphereAssetResponseApi, fetchAtmosphereJsonApi } from "../../services/authApi";
import { logger } from "../../utils/logger";
import type { AuthArtItem, AuthArtPack } from "./authArtSelector";

export type AtmosphereIntensity = "subtle" | "balanced" | "vivid";

export interface AuthArtSettingsState {
	enabled: boolean;
	pack: AuthArtPack | string;
	dynamicByTimeOfDay: boolean;
	intensity: AtmosphereIntensity;
	driftEnabled: boolean;
}

export const ATMOSPHERE_SETTINGS_STORAGE_KEY = "dente_auth_art_settings";
export const ATMOSPHERE_SETTINGS_EVENT = "dente:atmosphere-settings-changed";
export const ATMOSPHERE_CACHE_NAME = "dente-atmosphere-v2";
export const ATMOSPHERE_GALLERY_BASE_PREFIX = "/api/public/atmosphere/";
const RICH_MANIFEST_CACHE_KEY = "/atmosphere-rich-manifest.json";
const MAX_CACHED_ATMOSPHERE_ASSETS = 60;

export const DEFAULT_ATMOSPHERE_SETTINGS: AuthArtSettingsState = {
	enabled: true,
	pack: "all",
	dynamicByTimeOfDay: true,
	intensity: "balanced",
	driftEnabled: true,
};

let starterManifestCache: AuthArtItem[] | null = null;
let starterManifestPromise: Promise<AuthArtItem[]> | null = null;
let richManifestCache: AuthArtItem[] | null = null;
let richManifestPromise: Promise<AuthArtItem[]> | null = null;

function isObjectRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

export function isAuthArtItem(value: unknown): value is AuthArtItem {
	return (
		isObjectRecord(value) &&
		typeof value.pack === "string" &&
		typeof value.slot === "string" &&
		typeof value.avif === "string" &&
		typeof value.lqip === "string" &&
		typeof value.dominantColor === "string"
	);
}

export function parseAtmosphereSettingsPatch(raw: string): Partial<AuthArtSettingsState> | null {
	const parsed: unknown = JSON.parse(raw);
	if (!isObjectRecord(parsed)) return null;
	const patch: Partial<AuthArtSettingsState> = {};
	if (typeof parsed.enabled === "boolean") patch.enabled = parsed.enabled;
	if (typeof parsed.pack === "string" && parsed.pack.trim()) patch.pack = parsed.pack;
	if (typeof parsed.dynamicByTimeOfDay === "boolean") {
		patch.dynamicByTimeOfDay = parsed.dynamicByTimeOfDay;
	}
	if (
		parsed.intensity === "subtle" ||
		parsed.intensity === "balanced" ||
		parsed.intensity === "vivid"
	) {
		patch.intensity = parsed.intensity;
	}
	if (typeof parsed.driftEnabled === "boolean") {
		patch.driftEnabled = parsed.driftEnabled;
	}
	return patch;
}

export function readAtmosphereSettings(): AuthArtSettingsState {
	const saved = safeLocalStorageGetItem(ATMOSPHERE_SETTINGS_STORAGE_KEY);
	if (!saved) return { ...DEFAULT_ATMOSPHERE_SETTINGS };
	try {
		const patch = parseAtmosphereSettingsPatch(saved);
		return patch ? { ...DEFAULT_ATMOSPHERE_SETTINGS, ...patch } : { ...DEFAULT_ATMOSPHERE_SETTINGS };
	} catch (err: unknown) {
		logger.warn("[AtmospherePreferences] Failed to parse saved settings, using defaults", err);
		return { ...DEFAULT_ATMOSPHERE_SETTINGS };
	}
}

export function saveAtmosphereSettings(patch: Partial<AuthArtSettingsState>): AuthArtSettingsState {
	const current = readAtmosphereSettings();
	const next: AuthArtSettingsState = {
		...current,
		...patch,
	};
	safeLocalStorageSetItem(ATMOSPHERE_SETTINGS_STORAGE_KEY, JSON.stringify(next));
	if (typeof window !== "undefined") {
		window.dispatchEvent(new CustomEvent(ATMOSPHERE_SETTINGS_EVENT, { detail: next }));
	}
	return next;
}

export function isSaveDataOrSlowConnection(): boolean {
	if (typeof navigator === "undefined" || !("connection" in navigator)) {
		return false;
	}
	const rawConnection = Reflect.get(navigator, "connection");
	if (!isObjectRecord(rawConnection)) return false;
	const saveData = rawConnection.saveData === true;
	const effectiveType =
		typeof rawConnection.effectiveType === "string" ? rawConnection.effectiveType.toLowerCase() : "";
	return saveData || effectiveType.includes("2g");
}

export function isAtmosphereLowSpecActive(): boolean {
	if (isLowSpecDevice()) return true;
	if (typeof document !== "undefined" && document.documentElement) {
		const root = document.documentElement;
		if (
			root.classList.contains("low-spec-mode") ||
			root.classList.contains("low-spec-perf") ||
			root.getAttribute("data-low-spec") === "true" ||
			root.getAttribute("data-hardware-tier") === "potato" ||
			root.getAttribute("data-hardware-tier") === "low" ||
			root.getAttribute("data-perf-state") === "degraded"
		) {
			return true;
		}
	}
	return false;
}

function attachSourceBase(items: AuthArtItem[], sourceBase: string): AuthArtItem[] {
	return items.map((item) => ({
		...item,
		sourceBase,
	}));
}

async function fetchManifestArray(url: string, sourceBase: string): Promise<AuthArtItem[]> {
	const { payload } = await fetchAtmosphereJsonApi(url);
	if (!Array.isArray(payload)) {
		throw new Error("Atmosphere manifest payload is not an array");
	}
	return attachSourceBase(payload.filter(isAuthArtItem), sourceBase);
}

export async function loadStarterAtmosphereManifest(): Promise<AuthArtItem[]> {
	if (starterManifestCache) return starterManifestCache;
	if (!starterManifestPromise) {
		starterManifestPromise = fetchManifestArray("/auth-art/manifest.json", "/auth-art")
			.then((items) => {
				starterManifestCache = items;
				return items;
			})
			.catch((err: unknown) => {
				starterManifestPromise = null;
				throw err;
			});
	}
	return starterManifestPromise;
}

export async function loadRichAtmosphereManifest(): Promise<AuthArtItem[]> {
	if (richManifestCache) return richManifestCache;
	if (isSaveDataOrSlowConnection() || isAtmosphereLowSpecActive()) {
		return [];
	}
	if (!richManifestPromise) {
		richManifestPromise = (async () => {
			try {
				if (typeof caches !== "undefined") {
					try {
						const cache = await caches.open(ATMOSPHERE_CACHE_NAME);
						const cached = await cache.match(RICH_MANIFEST_CACHE_KEY);
						if (cached && cached.ok) {
							const cachedRaw: unknown = await cached.json();
							const cachedPayload = unwrapApiEnvelope(cachedRaw);
							if (Array.isArray(cachedPayload) && cachedPayload.length > 0) {
								const validCached = attachSourceBase(
									cachedPayload.filter(isAuthArtItem),
									ATMOSPHERE_GALLERY_BASE_PREFIX,
								);
								if (validCached.length > 0) {
									richManifestCache = validCached;
								}
							}
						}
					} catch (cacheErr: unknown) {
						logger.warn("[AtmospherePreferences] CacheStorage manifest read skipped", cacheErr);
					}
				}

				const { res: cloneForCache, payload } = await fetchAtmosphereJsonApi("/api/public/atmosphere/manifest.json");
				if (!Array.isArray(payload)) {
					throw new Error("Rich atmosphere manifest payload is not an array");
				}
				const items = attachSourceBase(payload.filter(isAuthArtItem), ATMOSPHERE_GALLERY_BASE_PREFIX);
				richManifestCache = items;

				if (typeof caches !== "undefined" && items.length > 0) {
					try {
						const cache = await caches.open(ATMOSPHERE_CACHE_NAME);
						await cache.put(RICH_MANIFEST_CACHE_KEY, cloneForCache);
					} catch (putErr: unknown) {
						logger.warn("[AtmospherePreferences] CacheStorage manifest write skipped", putErr);
					}
				}

				return items;
			} catch (err: unknown) {
				logger.warn("[AtmospherePreferences] Rich atmosphere gallery unavailable, keeping starter pack", err);
				richManifestPromise = null;
				return richManifestCache ?? [];
			}
		})();
	}
	return richManifestPromise;
}

export function mergeAtmosphereManifests(
	starter: readonly AuthArtItem[],
	rich: readonly AuthArtItem[],
): AuthArtItem[] {
	if (rich.length === 0) return [...starter];
	const seen = new Set<string>();
	const merged: AuthArtItem[] = [];
	for (const item of rich) {
		const key = `${item.pack}/${item.slot}/${item.avif}`;
		if (!seen.has(key)) {
			seen.add(key);
			merged.push(item);
		}
	}
	for (const item of starter) {
		const key = `${item.pack}/${item.slot}/${item.avif}`;
		if (!seen.has(key)) {
			seen.add(key);
			merged.push(item);
		}
	}
	return merged;
}

export async function warmAtmosphereAssetCache(url: string): Promise<void> {
	if (!url.startsWith("/api/public/atmosphere/")) return;
	if (typeof caches === "undefined" || isSaveDataOrSlowConnection() || isAtmosphereLowSpecActive()) {
		return;
	}
	try {
		const cache = await caches.open(ATMOSPHERE_CACHE_NAME);
		const existing = await cache.match(url);
		if (existing) return;
		const res = await fetchAtmosphereAssetResponseApi(url);
		if (!res.ok) {
			// Фон-кэш вторичен: сбой прогрева фиксируем честным логом (мандат 8d/8zr).
			logger.warn("[AtmospherePreferences] Не удалось прогреть кэш фона", { status: res.status });
			return;
		}
		await cache.put(url, res);
		const keys = await cache.keys();
		const assetKeys = keys.filter((k) => !k.url.endsWith("manifest.json"));
		if (assetKeys.length > MAX_CACHED_ATMOSPHERE_ASSETS) {
			const excess = assetKeys.slice(0, assetKeys.length - MAX_CACHED_ATMOSPHERE_ASSETS);
			await Promise.all(excess.map((k) => cache.delete(k)));
		}
	} catch (err: unknown) {
		logger.warn("[AtmospherePreferences] Asset cache warm skipped", err);
	}
}

export function resetAtmosphereManifestCachesForTests(): void {
	starterManifestCache = null;
	starterManifestPromise = null;
	richManifestCache = null;
	richManifestPromise = null;
}

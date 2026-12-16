/**
 * DENTE CRM — Typed Dynamic Loader for Capacitor v8 Plugins (Layer 1)
 *
 * Isolates dynamic imports of @capacitor/* packages so web/desktop builds stay tree-shaken
 * while native Android/iOS builds invoke real Capacitor v8 plugins without untyped window casts.
 */

import { logger } from "../../utils/logger";

export async function loadCapacitorCore() {
	try {
		const mod = await import("@capacitor/core");
		return mod.Capacitor;
	} catch (err: unknown) {
		logger.debug("[CapacitorPlugins] @capacitor/core unavailable:", err);
		return null;
	}
}

export async function loadCapacitorApp() {
	try {
		const mod = await import("@capacitor/app");
		return mod.App;
	} catch (err: unknown) {
		logger.debug("[CapacitorPlugins] @capacitor/app unavailable:", err);
		return null;
	}
}

export async function loadCapacitorHaptics() {
	try {
		const mod = await import("@capacitor/haptics");
		return mod;
	} catch (err: unknown) {
		logger.debug("[CapacitorPlugins] @capacitor/haptics unavailable:", err);
		return null;
	}
}

export async function loadCapacitorCamera() {
	try {
		const mod = await import("@capacitor/camera");
		return mod;
	} catch (err: unknown) {
		logger.debug("[CapacitorPlugins] @capacitor/camera unavailable:", err);
		return null;
	}
}

export async function loadCapacitorStatusBar() {
	try {
		const mod = await import("@capacitor/status-bar");
		return mod;
	} catch (err: unknown) {
		logger.debug("[CapacitorPlugins] @capacitor/status-bar unavailable:", err);
		return null;
	}
}

export async function loadCapacitorKeyboard() {
	try {
		const mod = await import("@capacitor/keyboard");
		return mod;
	} catch (err: unknown) {
		logger.debug("[CapacitorPlugins] @capacitor/keyboard unavailable:", err);
		return null;
	}
}

export async function loadCapacitorSplashScreen() {
	try {
		const mod = await import("@capacitor/splash-screen");
		return mod.SplashScreen;
	} catch (err: unknown) {
		logger.debug("[CapacitorPlugins] @capacitor/splash-screen unavailable:", err);
		return null;
	}
}

export async function loadCapacitorNetwork() {
	try {
		const mod = await import("@capacitor/network");
		return mod.Network;
	} catch (err: unknown) {
		logger.debug("[CapacitorPlugins] @capacitor/network unavailable:", err);
		return null;
	}
}

export async function loadCapacitorPreferences() {
	try {
		const mod = await import("@capacitor/preferences");
		return mod.Preferences;
	} catch (err: unknown) {
		logger.debug("[CapacitorPlugins] @capacitor/preferences unavailable:", err);
		return null;
	}
}

export interface DenteSecureStoragePluginApi {
	set(options: { key: string; value: string }): Promise<void>;
	get(options: { key: string }): Promise<{ value: string | null }>;
	remove(options: { key: string }): Promise<void>;
}

/**
 * Нативный плагин DenteSecureStorage (SecureStoragePlugin.java): хранилище
 * auth-токенов на EncryptedSharedPreferences (AES-256-GCM, ключ в Android
 * Keystore). Регистрируется в MainActivity; доступен только на native-платформе.
 */
export async function loadDenteSecureStorage() {
	try {
		const mod = await import("@capacitor/core");
		const { registerPlugin } = mod;
		if (typeof registerPlugin !== "function") {
			return null;
		}
		return registerPlugin<DenteSecureStoragePluginApi>("DenteSecureStorage");
	} catch (err: unknown) {
		logger.debug("[CapacitorPlugins] DenteSecureStorage unavailable:", err);
		return null;
	}
}

export async function loadCapacitorFilesystem() {
	try {
		const mod = await import("@capacitor/filesystem");
		return mod;
	} catch (err: unknown) {
		logger.debug("[CapacitorPlugins] @capacitor/filesystem unavailable:", err);
		return null;
	}
}

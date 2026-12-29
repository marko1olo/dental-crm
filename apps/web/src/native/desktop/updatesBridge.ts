/**
 * DENTE CRM — Desktop Windows (.EXE) Silent Updates Bridge (Layer 2)
 *
 * Checks, downloads and triggers silent background auto-updates
 * for Electron desktop application host process.
 */

import { getDesktopNativeApi } from "./platformDetection";
import type {
	DesktopNativeApi,
	DesktopUpdateInfo,
	DesktopUpdateInstallResult,
	DesktopUpdatePrefs,
} from "./types";
import { logger } from "../../utils/logger";

function resolveApi(apiOverride?: DesktopNativeApi | null | undefined): DesktopNativeApi | null {
	return apiOverride !== undefined ? apiOverride : getDesktopNativeApi();
}

function isValidDesktopUpdatePrefs(raw: unknown): raw is DesktopUpdatePrefs {
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
		return false;
	}
	const skipVersion = "skipVersion" in raw ? raw.skipVersion : undefined;
	const installOnQuit = "installOnQuit" in raw ? raw.installOnQuit : undefined;
	return (
		(skipVersion === null || typeof skipVersion === "string") &&
		typeof installOnQuit === "boolean"
	);
}

function assertValidDesktopUpdatePrefs(raw: unknown): DesktopUpdatePrefs {
	if (!isValidDesktopUpdatePrefs(raw)) {
		throw new Error("Не удалось прочитать настройки обновлений — данные клиники не затронуты. Нажмите «Повторить».");
	}
	return {
		skipVersion: raw.skipVersion,
		installOnQuit: raw.installOnQuit,
	};
}

/**
 * Checks for desktop application updates quietly in the background.
 */
export async function checkDesktopUpdates(
	apiOverride?: DesktopNativeApi | null | undefined,
): Promise<DesktopUpdateInfo> {
	const api = resolveApi(apiOverride);
	if (api?.checkForUpdates) {
		try {
			return await api.checkForUpdates();
		} catch (err: unknown) {
			const message =
				err instanceof Error && err.message.trim().length > 0
					? err.message
					: "Не удалось проверить обновления — данные клиники не затронуты. Нажмите «Повторить».";
			logger.warn("[desktopBridge] checkForUpdates failed:", err);
			return {
				updateAvailable: false,
				currentVersion: api.version || "0.1.0",
				latestVersion: api.version || "0.1.0",
				error: message,
			};
		}
	}

	return {
		updateAvailable: false,
		currentVersion: "0.1.0",
		latestVersion: "0.1.0",
		releaseNotes: "Автоматическое обновление доступно в приложении DENTE Desktop (.exe).",
	};
}

/**
 * Loads persisted desktop update preferences (install on quit & skipped version).
 * Returns null when running in browser or when bridge lacks `getUpdatePrefs`.
 */
export async function getDesktopUpdatePrefs(
	apiOverride?: DesktopNativeApi | null | undefined,
): Promise<DesktopUpdatePrefs | null> {
	const api = resolveApi(apiOverride);
	if (!api || typeof api.getUpdatePrefs !== "function") {
		return null;
	}
	try {
		const raw = await api.getUpdatePrefs();
		return assertValidDesktopUpdatePrefs(raw);
	} catch (err: unknown) {
		logger.warn("[desktopBridge] getUpdatePrefs failed:", err);
		throw err instanceof Error
			? err
			: new Error("Не удалось загрузить настройки обновлений — данные клиники не затронуты. Нажмите «Повторить».");
	}
}

/**
 * Persists or clears (`null`) the skipped desktop update version.
 */
export async function setDesktopSkipVersion(
	version: string | null,
	apiOverride?: DesktopNativeApi | null | undefined,
): Promise<DesktopUpdatePrefs> {
	const api = resolveApi(apiOverride);
	if (!api || typeof api.setSkipVersion !== "function") {
		throw new Error("Сброс пропущенной версии доступен только в приложении для ПК.");
	}
	try {
		const raw = await api.setSkipVersion(version);
		return assertValidDesktopUpdatePrefs(raw);
	} catch (err: unknown) {
		logger.warn("[desktopBridge] setSkipVersion failed:", err);
		throw err instanceof Error
			? err
			: new Error("Не удалось сбросить пропуск версии — данные клиники не затронуты. Нажмите «Повторить».");
	}
}

/**
 * Persists whether downloaded updates wait until the user closes the desktop app.
 */
export async function setDesktopInstallOnQuit(
	enabled: boolean,
	apiOverride?: DesktopNativeApi | null | undefined,
): Promise<DesktopUpdatePrefs> {
	const api = resolveApi(apiOverride);
	if (!api || typeof api.setInstallOnQuit !== "function") {
		throw new Error("Настройка установки при закрытии доступна только в приложении для ПК.");
	}
	try {
		const raw = await api.setInstallOnQuit(enabled);
		return assertValidDesktopUpdatePrefs(raw);
	} catch (err: unknown) {
		logger.warn("[desktopBridge] setInstallOnQuit failed:", err);
		throw err instanceof Error
			? err
			: new Error("Не удалось сохранить настройку обновлений — значение возвращено к прежнему. Нажмите «Повторить».");
	}
}

/**
 * Initiates installation and application restart for downloaded desktop update.
 */
export async function installDesktopUpdate(
	apiOverride?: DesktopNativeApi | null | undefined,
): Promise<DesktopUpdateInstallResult> {
	const api = resolveApi(apiOverride);
	if (api?.installUpdate) {
		try {
			return await api.installUpdate();
		} catch (err: unknown) {
			const message =
				err instanceof Error && err.message.trim().length > 0
					? err.message
					: "Не удалось запустить установку обновления. Повторите попытку позже.";
			logger.warn("[desktopBridge] installUpdate failed:", err);
			return { success: false, error: message };
		}
	}

	return {
		success: false,
		error: "Установка обновлений поддерживается в DENTE Desktop (.exe).",
	};
}

/**
 * Subscribes to background update notifications dispatched by Electron main process.
 */
export function subscribeDesktopUpdates(
	callback: (info: DesktopUpdateInfo) => void,
	apiOverride?: DesktopNativeApi | null | undefined,
): () => void {
	const api = resolveApi(apiOverride);
	if (api?.onUpdateAvailable) {
		return api.onUpdateAvailable(callback);
	}
	return () => {};
}

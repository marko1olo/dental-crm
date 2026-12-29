import { create } from "zustand";
import {
	safeLocalStorageGetItem,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
} from "../lib/safeLocalStorage";
import { logger } from "../utils/logger";

export type ThemeMode =
	| "auto"
	| "light"
	| "dark"
	| "night"
	| "calm_teal"
	| "contrast"
	| "sakura"
	| "ocean"
	| "emerald"
	| "cyber_xray"
	| "warm_sand";

export type A11yFontSize = "normal" | "large" | "x-large" | "xx-large";

export const THEME_STORAGE_KEY = "dente_theme_mode";
export const LEGACY_THEME_STORAGE_KEY = "dente_theme";
export const THEME_PREV_STORAGE_KEY = "dente_theme_mode_prev";
export const A11Y_MODE_STORAGE_KEY = "dente_a11y_mode";
export const A11Y_FONT_STORAGE_KEY = "dente_a11y_font_size";

function isThemeMode(value: unknown): value is ThemeMode {
	return (
		value === "auto" ||
		value === "light" ||
		value === "dark" ||
		value === "night" ||
		value === "calm_teal" ||
		value === "contrast" ||
		value === "sakura" ||
		value === "ocean" ||
		value === "emerald" ||
		value === "cyber_xray" ||
		value === "warm_sand"
	);
}

function isA11yFontSize(value: unknown): value is A11yFontSize {
	return (
		value === "normal" ||
		value === "large" ||
		value === "x-large" ||
		value === "xx-large"
	);
}

function readThemeMode(): ThemeMode {
	const stored = safeLocalStorageGetItem(THEME_STORAGE_KEY);
	if (isThemeMode(stored)) return stored;
	const legacy = safeLocalStorageGetItem(LEGACY_THEME_STORAGE_KEY);
	return isThemeMode(legacy) ? legacy : "auto";
}

function persistThemeKey(key: string, value: string): boolean {
	const persisted = safeLocalStorageSetItem(key, value, true);
	if (!persisted && typeof localStorage !== "undefined") {
		logger.warn("[themeStore] Failed to persist theme preference", { key, value });
	}
	return persisted;
}

function readPrevThemeMode(): ThemeMode {
	const stored = safeLocalStorageGetItem(THEME_PREV_STORAGE_KEY);
	return isThemeMode(stored) && stored !== "contrast" ? stored : "auto";
}

function readA11yFontSize(): A11yFontSize {
	const stored = safeLocalStorageGetItem(A11Y_FONT_STORAGE_KEY);
	return isA11yFontSize(stored) ? stored : "normal";
}

function readA11yMode(mode: ThemeMode): boolean {
	if (mode === "contrast") return true;
	const stored = safeLocalStorageGetItem(A11Y_MODE_STORAGE_KEY);
	return stored === "true";
}

export interface ThemeState {
	themeMode: ThemeMode;
	isAccessibilityMode: boolean;
	a11yFontSize: A11yFontSize;
	setThemeMode: (mode: ThemeMode) => void;
	toggleAccessibilityMode: () => void;
	setA11yFontSize: (size: A11yFontSize) => void;
	reset: () => void;
}

export const useThemeStore = create<ThemeState>((set, get) => {
	const initialMode = readThemeMode();
	const initialA11y = readA11yMode(initialMode);
	const initialFontSize = readA11yFontSize();

	return {
		themeMode: initialA11y ? "contrast" : initialMode,
		isAccessibilityMode: initialA11y,
		a11yFontSize: initialFontSize,
		setThemeMode: (mode) => {
			const persisted = persistThemeKey(THEME_STORAGE_KEY, mode);
			if (persisted && safeLocalStorageGetItem(LEGACY_THEME_STORAGE_KEY) !== null) {
				safeLocalStorageRemoveItem(LEGACY_THEME_STORAGE_KEY);
			}
			const isA11y = mode === "contrast";
			if (!isA11y) {
				persistThemeKey(THEME_PREV_STORAGE_KEY, mode);
				persistThemeKey(A11Y_MODE_STORAGE_KEY, "false");
			} else {
				persistThemeKey(A11Y_MODE_STORAGE_KEY, "true");
			}
			set({
				themeMode: mode,
				isAccessibilityMode: isA11y,
			});
		},
		toggleAccessibilityMode: () => {
			const currentMode = get().themeMode;
			const isCurrentA11y =
				get().isAccessibilityMode || currentMode === "contrast";
			if (isCurrentA11y) {
				const prev = readPrevThemeMode();
				const target = prev === "contrast" ? "auto" : prev;
				const persisted = persistThemeKey(THEME_STORAGE_KEY, target);
				if (persisted && safeLocalStorageGetItem(LEGACY_THEME_STORAGE_KEY) !== null) {
					safeLocalStorageRemoveItem(LEGACY_THEME_STORAGE_KEY);
				}
				persistThemeKey(A11Y_MODE_STORAGE_KEY, "false");
				set({
					themeMode: target,
					isAccessibilityMode: false,
				});
			} else {
				persistThemeKey(THEME_PREV_STORAGE_KEY, currentMode);
				const persisted = persistThemeKey(THEME_STORAGE_KEY, "contrast");
				if (persisted && safeLocalStorageGetItem(LEGACY_THEME_STORAGE_KEY) !== null) {
					safeLocalStorageRemoveItem(LEGACY_THEME_STORAGE_KEY);
				}
				persistThemeKey(A11Y_MODE_STORAGE_KEY, "true");
				set({
					themeMode: "contrast",
					isAccessibilityMode: true,
				});
			}
		},
		setA11yFontSize: (size) => {
			persistThemeKey(A11Y_FONT_STORAGE_KEY, size);
			set({ a11yFontSize: size });
		},
		reset: () => {
			const mode = readThemeMode();
			const isA11y = readA11yMode(mode);
			set({
				themeMode: isA11y ? "contrast" : mode,
				isAccessibilityMode: isA11y,
				a11yFontSize: readA11yFontSize(),
			});
		},
	};
});

if (typeof window !== "undefined") {
	(
		window as Window & { __useThemeStore?: typeof useThemeStore }
	).__useThemeStore = useThemeStore;
}

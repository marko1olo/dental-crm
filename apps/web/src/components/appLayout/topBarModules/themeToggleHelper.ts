/**
 * themeToggleHelper — Переключение светлой/тёмной темы оформления через единый SSOT themeStore.
 */

import { resolveTheme, type ThemeMode as RootThemeMode } from "../../../lib/themeClasses";
import { useThemeStore } from "../../../store/themeStore";

function isRootThemeMode(value: string): value is RootThemeMode {
	return (
		value === "auto" ||
		value === "light" ||
		value === "dark" ||
		value === "night" ||
		value === "oled" ||
		value === "calm_teal" ||
		value === "contrast" ||
		value === "sakura" ||
		value === "ocean" ||
		value === "emerald" ||
		value === "cyber_xray" ||
		value === "warm_sand"
	);
}

export function toggleTheme(): void {
	if (typeof document === "undefined") return;
	const attrTheme = document.documentElement.getAttribute("data-theme");
	const isDark =
		attrTheme && attrTheme !== "auto" && isRootThemeMode(attrTheme)
			? resolveTheme(attrTheme, false).darkClass
			: document.documentElement.classList.contains("dark");
	const next = isDark ? "light" : "dark";
	document.documentElement.setAttribute("data-theme", next);
	document.body.setAttribute("data-theme", next);
	if (next === "dark") {
		document.documentElement.classList.add("dark");
		document.documentElement.classList.remove("light");
		document.body.classList.add("dark");
		document.body.classList.remove("light");
	} else {
		document.documentElement.classList.remove("dark");
		document.documentElement.classList.add("light");
		document.body.classList.remove("dark");
		document.body.classList.add("light");
	}
	useThemeStore.getState().setThemeMode(next);
}

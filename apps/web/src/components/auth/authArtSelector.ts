import { DEFAULT_CLINIC_TIMEZONE, getClinicWallClockParts, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";

export interface AuthArtFocalPoint {
	readonly x: number;
	readonly y: number;
}

export interface AuthArtItem {
	pack: string;
	slot: string;
	avif: string;
	webp?: string | undefined;
	lqip: string;
	dominantColor: string;
	meanLuminance?: number | undefined;
	hue?: number | undefined;
	saturation?: number | undefined;
	focalPoint?: AuthArtFocalPoint | undefined;
	sourceBase?: string | undefined;
	width: number;
	height: number;
	avifBytes?: number | undefined;
	avifQuality?: number | undefined;
}

export type AuthArtPack =
	| "nature"
	| "dental-epic"
	| "abstract"
	| "all";

export interface AuthArtOptions {
	pack: AuthArtPack | string;
	slot?: string | undefined;
	saveData?: boolean | undefined;
	reducedMotion?: boolean | undefined;
	theme?: string | undefined;
	seed?: number | undefined;
	excludeAvif?: string | undefined;
}

const LIGHT_THEME_SET = new Set([
	"light",
	"warm_sand",
	"sakura",
	"calm_teal",
	"contrast",
]);

const THEME_TARGET_HUE: Readonly<Record<string, { hue: number; weight: number }>> = {
	light: { hue: 174, weight: 0.45 },
	calm_teal: { hue: 175, weight: 0.55 },
	warm_sand: { hue: 38, weight: 0.65 },
	sakura: { hue: 335, weight: 0.65 },
	dark: { hue: 172, weight: 0.35 },
	night: { hue: 215, weight: 0.25 },
	ocean: { hue: 205, weight: 0.7 },
	emerald: { hue: 152, weight: 0.7 },
	cyber_xray: { hue: 192, weight: 0.7 },
	contrast: { hue: 180, weight: 0.1 },
};

function srgbChannelToLinear(c: number): number {
	const v = c / 255;
	return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

export function parseHexRgb(color?: string | null): [number, number, number] | null {
	if (!color) return null;
	const clean = color.replace("#", "").trim();
	if (clean.length === 3) {
		const r = Number.parseInt(clean.charAt(0) + clean.charAt(0), 16);
		const g = Number.parseInt(clean.charAt(1) + clean.charAt(1), 16);
		const b = Number.parseInt(clean.charAt(2) + clean.charAt(2), 16);
		return Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b) ? [r, g, b] : null;
	}
	if (clean.length === 6) {
		const r = Number.parseInt(clean.slice(0, 2), 16);
		const g = Number.parseInt(clean.slice(2, 4), 16);
		const b = Number.parseInt(clean.slice(4, 6), 16);
		return Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b) ? [r, g, b] : null;
	}
	return null;
}

export function computeItemLuminance(item: Pick<AuthArtItem, "meanLuminance" | "dominantColor">): number {
	if (typeof item.meanLuminance === "number" && Number.isFinite(item.meanLuminance)) {
		return item.meanLuminance;
	}
	const rgb = parseHexRgb(item.dominantColor);
	if (!rgb) return 0.35;
	return (
		0.2126 * srgbChannelToLinear(rgb[0]) +
		0.7152 * srgbChannelToLinear(rgb[1]) +
		0.0722 * srgbChannelToLinear(rgb[2])
	);
}

function computeItemHueAndSat(item: Pick<AuthArtItem, "hue" | "saturation" | "dominantColor">): {
	hue: number;
	saturation: number;
} {
	if (
		typeof item.hue === "number" &&
		Number.isFinite(item.hue) &&
		typeof item.saturation === "number" &&
		Number.isFinite(item.saturation)
	) {
		return { hue: item.hue, saturation: item.saturation };
	}
	const rgb = parseHexRgb(item.dominantColor);
	if (!rgb) return { hue: 175, saturation: 0.15 };
	const rn = rgb[0] / 255;
	const gn = rgb[1] / 255;
	const bn = rgb[2] / 255;
	const max = Math.max(rn, gn, bn);
	const min = Math.min(rn, gn, bn);
	const d = max - min;
	const l = (max + min) / 2;
	if (d === 0) return { hue: 0, saturation: 0 };
	const sat = l > 0.5 ? d / (2 - max - min) : d / (max + min);
	let h = 0;
	if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
	else if (max === gn) h = ((bn - rn) / d + 2) / 6;
	else h = ((rn - gn) / d + 4) / 6;
	return { hue: Math.round(h * 360), saturation: sat };
}

function circularHueDistance(hueA: number, hueB: number): number {
	const diff = Math.abs(hueA - hueB) % 360;
	return diff > 180 ? 360 - diff : diff;
}

function isDarkDominant(color: string): boolean {
	const rgb = parseHexRgb(color);
	if (!rgb) return false;
	const lum =
		0.2126 * srgbChannelToLinear(rgb[0]) +
		0.7152 * srgbChannelToLinear(rgb[1]) +
		0.0722 * srgbChannelToLinear(rgb[2]);
	return lum < 0.12;
}

function scoreThemeHarmony(item: AuthArtItem, themeKey: string | undefined, isLight: boolean): number {
	const lum = computeItemLuminance(item);
	// Luminance harmony: light themes favor luminous scenes (>= 0.42), dark themes favor deep scenes (< 0.45)
	const targetLum = isLight ? 0.62 : themeKey === "night" ? 0.16 : 0.24;
	const lumScore = Math.max(0, 1 - Math.abs(lum - targetLum) * 1.4);

	const pref = themeKey ? THEME_TARGET_HUE[themeKey] : undefined;
	if (!pref) {
		return lumScore;
	}
	const { hue, saturation } = computeItemHueAndSat(item);
	const hueDist = circularHueDistance(hue, pref.hue);
	// Neutral/low-saturation scenes remain broadly compatible across themes
	const hueAffinity = saturation < 0.12 ? 0.65 : Math.max(0, 1 - hueDist / 160);
	return lumScore * (1 - pref.weight) + hueAffinity * pref.weight;
}

export function resolveArtAssetUrl(item: Pick<AuthArtItem, "avif" | "webp" | "sourceBase">, preferAvif = true): string {
	const base = (item.sourceBase || "/auth-art").replace(/\/+$/, "");
	const rel = (preferAvif ? item.avif : item.webp || item.avif).replace(/^\/+/, "");
	return `${base}/${rel}`;
}

export function selectAuthArt(
	manifest: AuthArtItem[],
	options: AuthArtOptions,
): AuthArtItem | null {
	if (options.saveData || manifest.length === 0) {
		return null;
	}

	const isAll = options.pack === "all";
	const pool = isAll
		? manifest
		: manifest.filter((item) => item.pack === options.pack);

	if (pool.length === 0) {
		return null;
	}

	const isLight = options.theme ? LIGHT_THEME_SET.has(options.theme) : false;
	let slot = options.slot || getCurrentTimeSlot(isLight ? "light" : "dark");
	let eligibleItems: AuthArtItem[] = [];

	// Light theme invariant: light theme always prefers bright daylight/morning scenes (lum >= 0.42 or light slot)
	if (isLight) {
		if (slot === "night" || slot === "evening") {
			slot = "morning";
		}
		const lightPool = pool.filter((item) => {
			const lum = computeItemLuminance(item);
			const hasExplicitLum = typeof item.meanLuminance === "number";
			const brightEnough = hasExplicitLum ? lum >= 0.42 : !isDarkDominant(item.dominantColor);
			return (item.slot === "morning" || item.slot === "day") && brightEnough;
		});
		if (lightPool.length >= 2) {
			const slotMatches = lightPool.filter((item) => item.slot === slot);
			eligibleItems = slotMatches.length >= 2 ? slotMatches : lightPool;
		} else if (lightPool.length === 1) {
			eligibleItems = lightPool;
		} else {
			const slotMatches = pool.filter((item) => item.slot === slot && !isDarkDominant(item.dominantColor));
			eligibleItems = slotMatches.length >= 2 ? slotMatches : pool;
		}
	} else {
		const darkPool = pool.filter((item) => computeItemLuminance(item) <= 0.45);
		const effectiveDarkPool = darkPool.length > 0 ? darkPool : pool;
		const slotMatches = effectiveDarkPool.filter((item) => item.slot === slot);
		eligibleItems = slotMatches.length >= 2 ? slotMatches : effectiveDarkPool;
	}

	// Keep theme polarity strict when >= 1 polarity-matched item exists unless rotating away from the only item
	if (eligibleItems.length === 0 || (eligibleItems.length < 2 && options.excludeAvif)) {
		const themeFiltered = isLight
			? pool.filter((item) => computeItemLuminance(item) >= 0.35 && !isDarkDominant(item.dominantColor))
			: pool.filter((item) => computeItemLuminance(item) <= 0.55);
		if (options.excludeAvif && themeFiltered.length < 2) {
			eligibleItems = pool;
		} else {
			eligibleItems = themeFiltered.length >= 1 ? themeFiltered : pool;
		}
	}

	if (eligibleItems.length === 0) {
		return null;
	}

	if (options.excludeAvif && eligibleItems.length > 1) {
		const filtered = eligibleItems.filter((item) => item.avif !== options.excludeAvif);
		if (filtered.length > 0) {
			eligibleItems = filtered;
		}
	}

	// Rank by theme hue & luminance harmony and keep a diverse top slice
	const ranked = [...eligibleItems].sort(
		(a, b) => scoreThemeHarmony(b, options.theme, isLight) - scoreThemeHarmony(a, options.theme, isLight),
	);
	const topSliceSize = ranked.length <= 4 ? ranked.length : Math.min(Math.max(4, Math.ceil(ranked.length * 0.45)), 24);
	const topCandidates = ranked.slice(0, topSliceSize);

	const seed = typeof options.seed === "number" && Number.isFinite(options.seed)
		? Math.abs(Math.trunc(options.seed))
		: Date.now();
	const idx = seed % topCandidates.length;
	return topCandidates[idx] ?? null;
}

export function getCurrentTimeSlot(theme?: string, clinicTimezone?: string): string {
	const tzCandidate = clinicTimezone?.trim();
	const tz = tzCandidate && isValidIanaTimeZone(tzCandidate) ? tzCandidate : DEFAULT_CLINIC_TIMEZONE;
	const { hour } = getClinicWallClockParts(new Date(), tz);
	if (theme === "light") {
		if (hour >= 5 && hour < 12) return "morning";
		return "day";
	}
	if (hour >= 5 && hour < 11) return "morning";
	if (hour >= 11 && hour < 17) return "day";
	if (hour >= 17 && hour < 22) return "evening";
	return "night";
}

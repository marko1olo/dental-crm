/**
 * apps/web/src/components/odontogram/odontogramPaletteUtils.ts
 *
 * H-49 P2: Clinical Odontogram Palette Presets & Custom Stamp Contrast Guard.
 * - 3 curated presets: Стандартная, Пастельная, Контрастная.
 * - Up to 24 custom user marks with strict duplicate-HEX prevention and WCAG >= 4.5:1 validation.
 */

import { logger } from "../../utils/logger";
import type { ToothState } from "./ToothChart";

export type OdontogramPalettePresetId = "standard" | "pastel" | "contrast";

export interface PalettePresetDefinition {
	readonly id: OdontogramPalettePresetId;
	readonly label: string;
	readonly description: string;
	readonly colors: Readonly<Partial<Record<ToothState, string>>>;
}

export const PALETTE_PRESETS: readonly PalettePresetDefinition[] = [
	{
		id: "standard",
		label: "Стандартная",
		description: "Сбалансированная клиническая палитра",
		colors: {
			Healthy: "#047857",
			Caries: "#b45309",
			Filled: "#0369a1",
			Pulpitis: "#be123c",
			Periodontitis: "#c2410c",
			Crown: "#0f766e",
			Implant: "#4338ca",
			Missing: "#475569",
			Root_Canal_Treated: "#6d28d9",
			Bridge: "#0f766e",
			Root: "#9f1239",
			Retained: "#6d28d9",
			Calculus: "#a16207",
			Defective_Restoration: "#c2410c",
			Temporary_Crown: "#4f46e5",
		},
	},
	{
		id: "pastel",
		label: "Пастельная",
		description: "Мягкие приглушённые акценты для длительной работы",
		colors: {
			Healthy: "#15803d",
			Caries: "#a16207",
			Filled: "#0284c7",
			Pulpitis: "#e11d48",
			Periodontitis: "#ea580c",
			Crown: "#0d9488",
			Implant: "#4f46e5",
			Missing: "#64748b",
			Root_Canal_Treated: "#7c3aed",
			Bridge: "#0d9488",
			Root: "#be123c",
			Retained: "#7c3aed",
			Calculus: "#ca8a04",
			Defective_Restoration: "#ea580c",
			Temporary_Crown: "#6366f1",
		},
	},
	{
		id: "contrast",
		label: "Контрастная",
		description: "Повышенный контраст для быстрой навигации",
		colors: {
			Healthy: "#065f46",
			Caries: "#92400e",
			Filled: "#1d4ed8",
			Pulpitis: "#9f1239",
			Periodontitis: "#9a3412",
			Crown: "#115e59",
			Implant: "#312e81",
			Missing: "#1e293b",
			Root_Canal_Treated: "#4c1d95",
			Bridge: "#115e59",
			Root: "#881337",
			Retained: "#4c1d95",
			Calculus: "#854d0e",
			Defective_Restoration: "#9a3412",
			Temporary_Crown: "#3730a3",
		},
	},
];

export const MAX_CUSTOM_PALETTE_STAMPS = 24;
export const WCAG_AA_TEXT_CONTRAST = 4.5;

const LIGHT_SURFACE_HEX = "#FFFFFF";
const DARK_SURFACE_HEX = "#0F172A";

export interface CustomPaletteStamp {
	readonly id: string;
	readonly label: string;
	readonly hex: string;
	readonly lightHex: string;
	readonly darkHex: string;
	readonly mappedState: ToothState;
	readonly contrastLight: number;
	readonly contrastDark: number;
}

export interface CustomStampValidationResult {
	readonly valid: boolean;
	readonly normalizedHex: string | null;
	readonly lightHex: string | null;
	readonly darkHex: string | null;
	readonly contrastLight: number;
	readonly contrastDark: number;
	readonly bestBadgeContrast: number;
	readonly error?: string | undefined;
}

export function normalizeHexColor(raw: string): string | null {
	const cleaned = raw.trim().replace(/^#/, "");
	if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
		const r = cleaned[0];
		const g = cleaned[1];
		const b = cleaned[2];
		return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
	}
	if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
		return `#${cleaned.toUpperCase()}`;
	}
	return null;
}

function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
	const norm = normalizeHexColor(hex);
	if (!norm) return null;
	return {
		r: Number.parseInt(norm.slice(1, 3), 16),
		g: Number.parseInt(norm.slice(3, 5), 16),
		b: Number.parseInt(norm.slice(5, 7), 16),
	};
}

function rgbToHex(r: number, g: number, b: number): string {
	const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
	return `#${clamp(r)}${clamp(g)}${clamp(b)}`.toUpperCase();
}

function channelLinear(c8: number): number {
	const s = c8 / 255;
	return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function computeRelativeLuminance(hex: string): number {
	const rgb = hexToRgb(hex);
	if (!rgb) return 0;
	return (
		0.2126 * channelLinear(rgb.r) +
		0.7152 * channelLinear(rgb.g) +
		0.0722 * channelLinear(rgb.b)
	);
}

export function computeWcagContrastRatio(hexA: string, hexB: string): number {
	const l1 = computeRelativeLuminance(hexA);
	const l2 = computeRelativeLuminance(hexB);
	const lighter = Math.max(l1, l2);
	const darker = Math.min(l1, l2);
	return Number(((lighter + 0.05) / (darker + 0.05)).toFixed(2));
}

export function pickContrastForegroundHex(bgHex: string): "#FFFFFF" | "#0F172A" {
	const onWhite = computeWcagContrastRatio(bgHex, LIGHT_SURFACE_HEX);
	const onDark = computeWcagContrastRatio(bgHex, DARK_SURFACE_HEX);
	return onWhite >= onDark ? LIGHT_SURFACE_HEX : DARK_SURFACE_HEX;
}

function mixRgb(
	a: { r: number; g: number; b: number },
	b: { r: number; g: number; b: number },
	t: number,
): string {
	return rgbToHex(
		a.r + (b.r - a.r) * t,
		a.g + (b.g - a.g) * t,
		a.b + (b.b - a.b) * t,
	);
}

/**
 * Calibrates a hex color toward higher contrast against either Light (#FFFFFF) or Dark (#0F172A)
 * while preserving hue, so rendered dots/accents guarantee >= 4.5:1 in both themes.
 */
export function ensureSurfaceContrastHex(hex: string, targetSurface: "light" | "dark"): string {
	const norm = normalizeHexColor(hex);
	if (!norm) return targetSurface === "light" ? "#0F766E" : "#2DD4BF";
	const bg = targetSurface === "light" ? LIGHT_SURFACE_HEX : DARK_SURFACE_HEX;
	if (computeWcagContrastRatio(norm, bg) >= WCAG_AA_TEXT_CONTRAST) {
		return norm;
	}
	const src = hexToRgb(norm);
	if (!src) return norm;
	const targetRgb = targetSurface === "light" ? { r: 15, g: 23, b: 42 } : { r: 248, g: 250, b: 252 };
	for (let step = 1; step <= 20; step++) {
		const candidate = mixRgb(src, targetRgb, step / 20);
		if (computeWcagContrastRatio(candidate, bg) >= WCAG_AA_TEXT_CONTRAST) {
			return candidate;
		}
	}
	return targetSurface === "light" ? "#0F172A" : "#F8FAFC";
}

export function validateCustomStampColor(params: {
	readonly hex: string;
	readonly existingHexes: readonly string[];
	readonly activeTheme?: "light" | "dark" | "either" | undefined;
}): CustomStampValidationResult {
	const normalized = normalizeHexColor(params.hex);
	if (!normalized) {
		return {
			valid: false,
			normalizedHex: null,
			lightHex: null,
			darkHex: null,
			contrastLight: 0,
			contrastDark: 0,
			bestBadgeContrast: 0,
			error: "Введите корректный HEX-цвет формата #RRGGBB",
		};
	}

	const dupSet = new Set(
		params.existingHexes
			.map((h) => normalizeHexColor(h))
			.filter((h): h is string => Boolean(h)),
	);
	if (dupSet.has(normalized)) {
		return {
			valid: false,
			normalizedHex: normalized,
			lightHex: null,
			darkHex: null,
			contrastLight: computeWcagContrastRatio(normalized, LIGHT_SURFACE_HEX),
			contrastDark: computeWcagContrastRatio(normalized, DARK_SURFACE_HEX),
			bestBadgeContrast: 0,
			error: "Такой HEX-цвет уже есть в палитре — дубли запрещены",
		};
	}

	if (params.existingHexes.length >= MAX_CUSTOM_PALETTE_STAMPS) {
		return {
			valid: false,
			normalizedHex: normalized,
			lightHex: null,
			darkHex: null,
			contrastLight: computeWcagContrastRatio(normalized, LIGHT_SURFACE_HEX),
			contrastDark: computeWcagContrastRatio(normalized, DARK_SURFACE_HEX),
			bestBadgeContrast: 0,
			error: `Максимум ${MAX_CUSTOM_PALETTE_STAMPS} пользовательских отметок`,
		};
	}

	const contrastLight = computeWcagContrastRatio(normalized, LIGHT_SURFACE_HEX);
	const contrastDark = computeWcagContrastRatio(normalized, DARK_SURFACE_HEX);
	const bestBadgeContrast = Math.max(contrastLight, contrastDark);
	const activeTheme = params.activeTheme ?? "either";

	if (bestBadgeContrast < WCAG_AA_TEXT_CONTRAST) {
		return {
			valid: false,
			normalizedHex: normalized,
			lightHex: null,
			darkHex: null,
			contrastLight,
			contrastDark,
			bestBadgeContrast,
			error: `Низкий контраст (${bestBadgeContrast}:1) — требуется минимум 4.5:1`,
		};
	}

	if (activeTheme === "light" && contrastLight < WCAG_AA_TEXT_CONTRAST) {
		return {
			valid: false,
			normalizedHex: normalized,
			lightHex: null,
			darkHex: null,
			contrastLight,
			contrastDark,
			bestBadgeContrast,
			error: `В светлой теме контраст ${contrastLight}:1 ниже порога 4.5:1`,
		};
	}

	if (activeTheme === "dark" && contrastDark < WCAG_AA_TEXT_CONTRAST) {
		return {
			valid: false,
			normalizedHex: normalized,
			lightHex: null,
			darkHex: null,
			contrastLight,
			contrastDark,
			bestBadgeContrast,
			error: `В тёмной теме контраст ${contrastDark}:1 ниже порога 4.5:1`,
		};
	}

	return {
		valid: true,
		normalizedHex: normalized,
		lightHex: ensureSurfaceContrastHex(normalized, "light"),
		darkHex: ensureSurfaceContrastHex(normalized, "dark"),
		contrastLight,
		contrastDark,
		bestBadgeContrast,
	};
}

const PRESET_STORAGE_KEY = "dente_odontogram_palette_preset_v1";
const CUSTOM_STAMPS_STORAGE_KEY = "dente_odontogram_custom_stamps_v1";

export function loadSavedPalettePreset(): OdontogramPalettePresetId {
	if (typeof window === "undefined") return "standard";
	try {
		const raw = window.localStorage.getItem(PRESET_STORAGE_KEY);
		if (raw === "standard" || raw === "pastel" || raw === "contrast") {
			return raw;
		}
	} catch (err: unknown) {
		logger.debug("[odontogramPaletteUtils] localStorage preset read skipped:", err);
		return "standard";
	}
	return "standard";
}

export function savePalettePreset(presetId: OdontogramPalettePresetId): void {
	if (typeof window === "undefined") return;
	try {
		window.localStorage.setItem(PRESET_STORAGE_KEY, presetId);
	} catch (err: unknown) {
		logger.debug("[odontogramPaletteUtils] localStorage preset save skipped:", err);
	}
}

export function loadSavedCustomStamps(): CustomPaletteStamp[] {
	if (typeof window === "undefined") return [];
	try {
		const raw = window.localStorage.getItem(CUSTOM_STAMPS_STORAGE_KEY);
		if (!raw) return [];
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		const out: CustomPaletteStamp[] = [];
		const seenHex = new Set<string>();
		for (const item of parsed) {
			if (out.length >= MAX_CUSTOM_PALETTE_STAMPS) break;
			if (typeof item !== "object" || item === null) continue;
			const id = Reflect.get(item, "id");
			const label = Reflect.get(item, "label");
			const hex = Reflect.get(item, "hex");
			const mappedState = Reflect.get(item, "mappedState");
			if (typeof id !== "string" || typeof label !== "string" || typeof hex !== "string" || typeof mappedState !== "string") {
				continue;
			}
			const norm = normalizeHexColor(hex);
			if (!norm || seenHex.has(norm)) continue;
			seenHex.add(norm);
			out.push({
				id,
				label,
				hex: norm,
				lightHex: ensureSurfaceContrastHex(norm, "light"),
				darkHex: ensureSurfaceContrastHex(norm, "dark"),
				mappedState: mappedState as ToothState,
				contrastLight: computeWcagContrastRatio(norm, LIGHT_SURFACE_HEX),
				contrastDark: computeWcagContrastRatio(norm, DARK_SURFACE_HEX),
			});
		}
		return out;
	} catch (err: unknown) {
		logger.debug("[odontogramPaletteUtils] localStorage custom stamps read skipped:", err);
		return [];
	}
}

export function saveCustomStamps(stamps: readonly CustomPaletteStamp[]): void {
	if (typeof window === "undefined") return;
	try {
		window.localStorage.setItem(
			CUSTOM_STAMPS_STORAGE_KEY,
			JSON.stringify(stamps.slice(0, MAX_CUSTOM_PALETTE_STAMPS)),
		);
	} catch (err: unknown) {
		logger.debug("[odontogramPaletteUtils] localStorage custom stamps save skipped:", err);
	}
}

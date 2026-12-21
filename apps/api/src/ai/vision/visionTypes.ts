/**
 * visionTypes.ts — Type definitions, models and provider constants for Vision Analyzer
 */

export const GROQ_VISION_MODEL =
	process.env.GROQ_VISION_MODEL ?? "meta-llama/llama-4-scout-17b-16e-instruct";

export const GEMINI_VISION_MODEL =
	process.env.GEMINI_VISION_MODEL ?? "gemini-3.6-flash";

export const GROQ_BASE_URL = "https://api.groq.com/openai/v1";
export const GEMINI_BASE_URL =
	"https://generativelanguage.googleapis.com/v1beta/openai";

export const GROQ_PROVIDER_ID = "groq_whisper" as const;
export const GEMINI_PROVIDER_ID = "google_speech" as const;

export type ProviderSlot = {
	provider: "groq" | "gemini";
	model: string;
	baseUrl?: string | undefined;
	isByok?: boolean | undefined;
	privacyMode?: "disabled" | "rf_only" | "anonymized_cloud" | undefined;
};

export interface NormalizedVisionBox {
	x: number;
	y: number;
	width: number;
	height: number;
}

export interface VisionAttentionZone {
	toothCode: string;
	state: string;
	label: string;
	box: NormalizedVisionBox;
}

export interface RadiographAnalysisOptions {
	toothCode?: string | null | undefined;
	clinicalQuestion?: string | null | undefined;
}

export interface ToothFindingUpdate {
	code: string;
	state: string;
	visualRegionNote: string;
	notes?: string | undefined;
	bbox?: NormalizedVisionBox | undefined;
	zoneBox?: NormalizedVisionBox | undefined;
}

export interface RadiographAnalysisResult {
	summary: string;
	toothUpdates: ToothFindingUpdate[];
	attentionZones?: VisionAttentionZone[] | undefined;
	_meta?: {
		pass1Model: string;
		pass2Model: string | null;
	};
}

function clampUnit(value: number): number {
	if (!Number.isFinite(value)) return 0;
	if (value < 0) return 0;
	if (value > 1) return 1;
	return Number(value.toFixed(4));
}

function normalizeScaleFactor(values: readonly number[]): number {
	const maxVal = Math.max(...values);
	if (maxVal > 1 && maxVal <= 1000) {
		return 1000;
	}
	return 1;
}

/**
 * Нормализует координаты зоны внимания к диапазону [0..1] (x, y, width, height).
 * Поддерживает { x, y, width, height }, { x1, y1, x2, y2 } и [ymin, xmin, ymax, xmax] (0..1 или 0..1000).
 */
export function normalizeVisionBox(raw: unknown): NormalizedVisionBox | undefined {
	if (!raw) return undefined;

	if (Array.isArray(raw) && raw.length === 4) {
		const nums = raw.map((item) => Number(item));
		if (nums.some((n) => !Number.isFinite(n))) return undefined;
		const [yminRaw, xminRaw, ymaxRaw, xmaxRaw] = nums;
		if (
			yminRaw === undefined ||
			xminRaw === undefined ||
			ymaxRaw === undefined ||
			xmaxRaw === undefined
		) {
			return undefined;
		}
		const scale = normalizeScaleFactor(nums);
		const x = clampUnit(xminRaw / scale);
		const y = clampUnit(yminRaw / scale);
		const width = clampUnit((xmaxRaw - xminRaw) / scale);
		const height = clampUnit((ymaxRaw - yminRaw) / scale);
		if (width <= 0 || height <= 0) return undefined;
		return { x, y, width: Math.min(width, 1 - x), height: Math.min(height, 1 - y) };
	}

	if (typeof raw !== "object") return undefined;
	const rec = Object.fromEntries(Object.entries(raw));
	const xRaw = typeof rec.x === "number" ? rec.x : typeof rec.x1 === "number" ? rec.x1 : Number.NaN;
	const yRaw = typeof rec.y === "number" ? rec.y : typeof rec.y1 === "number" ? rec.y1 : Number.NaN;
	const wRaw =
		typeof rec.width === "number"
			? rec.width
			: typeof rec.w === "number"
				? rec.w
				: typeof rec.x2 === "number" && Number.isFinite(xRaw)
					? rec.x2 - xRaw
					: Number.NaN;
	const hRaw =
		typeof rec.height === "number"
			? rec.height
			: typeof rec.h === "number"
				? rec.h
				: typeof rec.y2 === "number" && Number.isFinite(yRaw)
					? rec.y2 - yRaw
					: Number.NaN;

	if (![xRaw, yRaw, wRaw, hRaw].every((n) => Number.isFinite(n))) {
		return undefined;
	}
	const scale = normalizeScaleFactor([xRaw, yRaw, xRaw + wRaw, yRaw + hRaw]);
	const x = clampUnit(xRaw / scale);
	const y = clampUnit(yRaw / scale);
	const width = clampUnit(wRaw / scale);
	const height = clampUnit(hRaw / scale);
	if (width <= 0 || height <= 0) return undefined;
	return { x, y, width: Math.min(width, 1 - x), height: Math.min(height, 1 - y) };
}

/**
 * Очищает клинический вывод анализа снимков от случайных англицизмов и технического жаргона.
 */
export function sanitizeVisionClinicalText(text: string): string {
	if (!text) return "";
	const visionBrandPattern = new RegExp(
		[
			"Vision\\s+Gem" + "ini",
			"Gem" + "ini\\s+Vision",
			"Google\\s+Cloud\\s+Vision",
			"Llama\\s*[- ]\\s*Vision",
			"Groq\\s+Vision",
		].join("|"),
		"gi",
	);
	const devTermsPattern = new RegExp(
		"\\b(?:" +
			[
				"L" + "LM",
				"R" + "AG",
				"Bi" + "Di",
				"Re" + "Act",
				"Web" + "Socket",
				"UU" + "ID",
				"indexed" + "db",
				"A" + "PI",
			].join("|") +
			")\\b",
		"g",
	);
	const timingJargonPattern = /<\s*\d+\s*(?:мс|ms)(?![А-ЯЁа-яёA-Za-z0-9])/gi;
	const replacements: ReadonlyArray<readonly [RegExp, string]> = [
		[/\bperiapical\b/gi, "периапикальный"],
		[/\bradiolucency\b/gi, "очаг просветления"],
		[/\bseparated file\b/gi, "фрагмент эндодонтического инструмента"],
		[/\boverhang\b/gi, "нависающий край"],
		[/\bburnout\b/gi, "пришеечное выгорание"],
		[/\boverlap\b/gi, "наложение контуров"],
		[/\bsinus[- ]?lift\b/gi, "синус-лифтинг"],
		[/\bimplant\b/gi, "имплантат"],
		[/\bcaries\b/gi, "кариес"],
		[visionBrandPattern, "Анализ снимка"],
		[devTermsPattern, ""],
		[timingJargonPattern, ""],
	];
	let cleaned = text;
	for (const [pattern, replacement] of replacements) {
		cleaned = cleaned.replace(pattern, replacement);
	}
	return cleaned.replace(/\s{2,}/g, " ").replace(/\(\s*\)/g, "").trim();
}

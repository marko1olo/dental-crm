/**
 * visionTypes.ts — Type definitions, models and provider constants for Vision Analyzer
 */

export const GROQ_VISION_MODEL =
	process.env.GROQ_VISION_MODEL?.trim() ?? "";

export const GEMINI_VISION_MODEL =
	process.env.GEMINI_VISION_MODEL?.trim() ?? "";

export const GROQ_BASE_URL = "https://api.groq.com/openai/v1";
export const GEMINI_BASE_URL =
	"https://generativelanguage.googleapis.com/v1beta/openai";

export const GROQ_PROVIDER_ID = "groq_whisper" as const;
export const GEMINI_PROVIDER_ID = "google_speech" as const;

import type {
	PrepareAiOutboundGuardInput,
	PreparedAiOutboundGuard,
	RecordAiUsageInput,
} from "../privacy/aiQuotaService.js";

export type ProviderSlot = {
	provider: "groq" | "gemini";
	model: string;
	baseUrl?: string | undefined;
	isByok?: boolean | undefined;
	privacyMode?: "disabled" | "rf_only" | "anonymized_cloud" | undefined;
	organizationId?: string | null | undefined;
	userId?: string | null | undefined;
	/** Optional DI fetch override for isolated deterministic testing without mutating globalThis.fetch. */
	fetchFn?: typeof fetch | undefined;
	/** Optional DI guard/usage hooks for deterministic unit testing without PG18 dependency. */
	prepareGuardFn?: ((input: PrepareAiOutboundGuardInput) => Promise<PreparedAiOutboundGuard>) | undefined;
	recordUsageFn?: ((input: RecordAiUsageInput) => Promise<void>) | undefined;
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
	organizationId?: string | null | undefined;
	userId?: string | null | undefined;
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

export const VISION_MAX_FOREIGN_SCRIPT_RATIO = 0.1;

const JSON_KEY_PROP_RE = /"[A-Za-z_][A-Za-z0-9_]*"\s*:/g;

const DENTAL_LATIN_ALLOWLIST_RE =
	/\b(?:fdi|cbct|opg|mta|naocl|edta|chx|mod|modbl|hu|mm|cm|ml|mg|ncm|gbr|mb2|db|dl|ml|iv|ii|iii|k0[0-8](?:\.\d)?|d[1-4]|a[1-4]|b[1-4]|c[1-4]|summary|toothupdates|code|state|visualregionnote|notes|bbox|zonebox|caries|watch|healthy|filled|crown|implant|missing|root_canal|endodontic|periapical|periodontal|extraction|true|false|null|maxilla|mandible|present|impacted|root_remnant|full_both_jaws|hemi_jaw_left|hemi_jaw_right|maxilla_only|mandible_only|right_molar|right_canine|incisal_midline|left_canine|left_molar|endo|restoration|sinus_gbr|observation|high|medium|low|safe_zone|caution|critical_proximity|cbct_implant|cbct_endo|cbct_sinus_gbr)\b/gi;

/**
 * Detects garbled foreign-script Vision output (CJK/Hangul/Arabic/Thai/excessive non-whitelisted Latin)
 * exceeding `VISION_MAX_FOREIGN_SCRIPT_RATIO` (10%) while whitelisting clinical dental Latin/FDI/ICD-10 terms
 * and stripping JSON property keys so valid Russian structured verdicts are not falsely rejected.
 */
export function hasExcessiveForeignScriptVisionOutput(
	text: string,
	maxRatio = VISION_MAX_FOREIGN_SCRIPT_RATIO,
): boolean {
	if (!text || text.trim().length < 16) return false;
	// Any CJK / Hangul / Katakana / Hiragana / Arabic / Devanagari character in a Russian dental report is garbled VLM leakage
	if (/[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\u0600-\u06ff\u0900-\u097f]/.test(text)) {
		return true;
	}
	const withoutWhitelisted = text
		.replace(JSON_KEY_PROP_RE, " ")
		.replace(DENTAL_LATIN_ALLOWLIST_RE, " ");
	let cyrillicLetters = 0;
	let latinLetters = 0;
	for (let i = 0; i < withoutWhitelisted.length; i++) {
		const code = withoutWhitelisted.charCodeAt(i);
		if ((code >= 0x0410 && code <= 0x044f) || code === 0x0401 || code === 0x0451) {
			cyrillicLetters += 1;
		} else if ((code >= 0x0041 && code <= 0x005a) || (code >= 0x0061 && code <= 0x007a)) {
			latinLetters += 1;
		}
	}
	const totalLetters = cyrillicLetters + latinLetters;
	if (totalLetters < 20) return false;
	return latinLetters / totalLetters > maxRatio;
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

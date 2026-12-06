/**
 * smartClinicSearch.ts — Единый умный поиск DENTE CRM (F11-C Craft Base).
 *
 * Возможности:
 * - Двусторонний транслит EN ↔ RU ("ivanov" <-> "иванов", "karies" <-> "кариес");
 * - Исправление неверной раскладки QWERTY ↔ ЙЦУКЕН ("bdfyjd" -> "иванов", "rfhb" -> "кари");
 * - Нормализация телефонов РФ ("8916...", "+7 (916)...", "7916..." -> единые 10 цифр + 4 последних);
 * - Замена "ё" -> "е", снятие лишней пунктуации и скоринг с защитой от ложных срабатываний.
 */

import { getNationalPhoneDigits } from "@dental/shared";
import { levenshteinDistance } from "../stringUtils";

const LATIN_TO_CYRILLIC_MULTI: readonly [string, string][] = [
	["shch", "щ"],
	["sch", "щ"],
	["sh", "ш"],
	["ch", "ч"],
	["zh", "ж"],
	["ts", "ц"],
	["tc", "ц"],
	["kh", "х"],
	["yu", "ю"],
	["ju", "ю"],
	["ya", "я"],
	["ja", "я"],
	["yo", "ё"],
	["jo", "ё"],
	["oy", "ой"],
	["ay", "ай"],
	["ey", "ей"],
	["uy", "уй"],
	["iy", "ий"],
	["yy", "ый"],
];

const LATIN_TO_CYRILLIC_SINGLE: Readonly<Record<string, string>> = {
	a: "а",
	b: "б",
	c: "к",
	d: "д",
	e: "е",
	f: "ф",
	g: "г",
	h: "х",
	i: "и",
	j: "й",
	k: "к",
	l: "л",
	m: "м",
	n: "н",
	o: "о",
	p: "п",
	q: "к",
	r: "р",
	s: "с",
	t: "т",
	u: "у",
	v: "в",
	w: "в",
	x: "кс",
	y: "ы",
	z: "з",
};

const CYRILLIC_TO_LATIN_MAP: Readonly<Record<string, string>> = {
	а: "a",
	б: "b",
	в: "v",
	г: "g",
	д: "d",
	е: "e",
	ё: "yo",
	ж: "zh",
	з: "z",
	и: "i",
	й: "y",
	к: "k",
	л: "l",
	м: "m",
	н: "n",
	о: "o",
	п: "p",
	р: "r",
	с: "s",
	т: "t",
	у: "u",
	ф: "f",
	х: "kh",
	ц: "ts",
	ч: "ch",
	ш: "sh",
	щ: "shch",
	ъ: "",
	ы: "y",
	ь: "",
	э: "e",
	ю: "yu",
	я: "ya",
};

const QWERTY_TO_JCUKEN: Readonly<Record<string, string>> = {
	q: "й",
	w: "ц",
	e: "у",
	r: "к",
	t: "е",
	y: "н",
	u: "г",
	i: "ш",
	o: "щ",
	p: "з",
	"[": "х",
	"]": "ъ",
	a: "ф",
	s: "ы",
	d: "в",
	f: "а",
	g: "п",
	h: "р",
	j: "о",
	k: "л",
	l: "д",
	";": "ж",
	"'": "э",
	z: "я",
	x: "ч",
	c: "с",
	v: "м",
	b: "и",
	n: "т",
	m: "ь",
	",": "б",
	".": "ю",
};

const JCUKEN_TO_QWERTY: Readonly<Record<string, string>> = Object.fromEntries(
	Object.entries(QWERTY_TO_JCUKEN).map(([lat, cyr]) => [cyr, lat]),
);

export function transliterateLatinToCyrillic(text: string): string {
	if (!text) return "";
	let lower = text.toLowerCase();
	for (const [latin, cyr] of LATIN_TO_CYRILLIC_MULTI) {
		lower = lower.replaceAll(latin, cyr);
	}
	let result = "";
	for (const char of lower) {
		result += LATIN_TO_CYRILLIC_SINGLE[char] ?? char;
	}
	return result;
}

export function transliterateCyrillicToLatin(text: string): string {
	if (!text) return "";
	let result = "";
	for (const char of text.toLowerCase()) {
		result += CYRILLIC_TO_LATIN_MAP[char] ?? char;
	}
	return result;
}

export function convertKeyboardMistype(text: string): string {
	if (!text) return "";
	let result = "";
	for (const char of text.toLowerCase()) {
		result += QWERTY_TO_JCUKEN[char] ?? char;
	}
	return result;
}

export function convertCyrillicMistypeToLatin(text: string): string {
	if (!text) return "";
	let result = "";
	for (const char of text.toLowerCase()) {
		result += JCUKEN_TO_QWERTY[char] ?? char;
	}
	return result;
}

export function normalizeCyrillicText(value: string | null | undefined): string {
	return (value ?? "")
		.toLocaleLowerCase("ru-RU")
		.replaceAll("ё", "е")
		.replace(/[^a-zа-я0-9\s]/gi, " ")
		.replace(/\s+/g, " ")
		.trim();
}

export function normalizePhoneDigits(value: string | null | undefined): string {
	return getNationalPhoneDigits(value);
}

/**
 * Генерирует нормализованные варианты запроса (оригинал, ЙЦУКЕН-раскладка, транслит,
 * обратный транслит) для поиска без переключения раскладки клавиатуры.
 */
export function expandSmartQueryVariants(rawQuery: string): string[] {
	const base = normalizeCyrillicText(rawQuery);
	if (!base) return [];
	const variants = new Set<string>([base]);

	const mistypeRu = normalizeCyrillicText(convertKeyboardMistype(rawQuery));
	if (mistypeRu) variants.add(mistypeRu);

	const mistypeEn = normalizeCyrillicText(convertCyrillicMistypeToLatin(rawQuery));
	if (mistypeEn) variants.add(mistypeEn);

	const translitRu = normalizeCyrillicText(transliterateLatinToCyrillic(rawQuery));
	if (translitRu) variants.add(translitRu);

	const translitEn = normalizeCyrillicText(transliterateCyrillicToLatin(rawQuery));
	if (translitEn) variants.add(translitEn);

	return Array.from(variants);
}

function tokenFuzzyScore(haystackTokens: readonly string[], queryToken: string): number {
	if (!queryToken) return 0;
	let best = 0;

	for (const target of haystackTokens) {
		if (target === queryToken) return 100;
		if (target.startsWith(queryToken)) {
			best = Math.max(best, 85);
			continue;
		}
		if (queryToken.length >= 3 && target.includes(queryToken)) {
			best = Math.max(best, 70);
			continue;
		}
		// Защита от ложных срабатываний на коротких фамилиях (Ли, Ким, Пак)
		if (queryToken.length <= 3 || target.length <= 3) {
			continue;
		}
		const maxDist = queryToken.length <= 5 ? 1 : 2;
		const dist = levenshteinDistance(queryToken, target);
		if (dist <= maxDist) {
			best = Math.max(best, dist === 1 ? 58 : 42);
		}
	}
	return best;
}

export interface SmartSearchMatchResult {
	readonly matched: boolean;
	readonly score: number;
	readonly matchedPhone: boolean;
}

export function matchSmartClinicQuery(
	fields: readonly (string | null | undefined)[],
	rawQuery: string,
	phoneFields: readonly (string | null | undefined)[] = [],
): SmartSearchMatchResult {
	const trimmed = rawQuery.trim();
	if (!trimmed) {
		return { matched: true, score: 0, matchedPhone: false };
	}

	const rawDigits = trimmed.replace(/\D/g, "");
	if (rawDigits.length >= 3 && phoneFields.length > 0) {
		const normQueryPhone = normalizePhoneDigits(trimmed);
		for (const candidatePhone of phoneFields) {
			const normCandidate = normalizePhoneDigits(candidatePhone);
			const candidateDigits = (candidatePhone ?? "").replace(/\D/g, "");
			if (!normCandidate && !candidateDigits) continue;
			if (
				(normQueryPhone.length >= 4 && normCandidate.includes(normQueryPhone)) ||
				candidateDigits.includes(rawDigits) ||
				(rawDigits.length === 4 && normCandidate.endsWith(rawDigits))
			) {
				return {
					matched: true,
					score: normQueryPhone === normCandidate ? 120 : 95,
					matchedPhone: true,
				};
			}
		}
	}

	const normalizedHaystack = fields
		.map((f) => normalizeCyrillicText(f))
		.filter(Boolean)
		.join(" ");
	if (!normalizedHaystack) {
		return { matched: false, score: 0, matchedPhone: false };
	}

	const haystackTokens = normalizedHaystack.split(" ").filter(Boolean);
	const variants = expandSmartQueryVariants(trimmed);
	let bestScore = 0;

	for (let vIdx = 0; vIdx < variants.length; vIdx++) {
		const variant = variants[vIdx];
		if (!variant) continue;
		const variantPenalty = vIdx === 0 ? 0 : 8;

		if (normalizedHaystack === variant) {
			bestScore = Math.max(bestScore, 115 - variantPenalty);
			continue;
		}
		if (normalizedHaystack.startsWith(variant)) {
			bestScore = Math.max(bestScore, 102 - variantPenalty);
			continue;
		}
		if (variant.length >= 2 && normalizedHaystack.includes(variant)) {
			bestScore = Math.max(bestScore, 88 - variantPenalty);
		}

		const queryTokens = variant.split(" ").filter(Boolean);
		if (queryTokens.length === 0) continue;

		let allMatched = true;
		let tokenScoreSum = 0;
		for (const qToken of queryTokens) {
			const score = tokenFuzzyScore(haystackTokens, qToken);
			if (score === 0) {
				allMatched = false;
				break;
			}
			tokenScoreSum += score;
		}

		if (allMatched) {
			const avgScore = Math.round(tokenScoreSum / queryTokens.length) - variantPenalty;
			bestScore = Math.max(bestScore, avgScore);
		}
	}

	return {
		matched: bestScore > 0,
		score: bestScore,
		matchedPhone: false,
	};
}

export interface SmartSearchRankedItem<T> {
	readonly item: T;
	readonly score: number;
	readonly matchedPhone: boolean;
}

export function searchSmartClinicItems<T>(
	items: readonly T[],
	rawQuery: string,
	extractFields: (item: T) => {
		readonly text: readonly (string | null | undefined)[];
		readonly phones?: readonly (string | null | undefined)[] | undefined;
	},
	limit = 40,
): SmartSearchRankedItem<T>[] {
	const trimmed = rawQuery.trim();
	if (!trimmed) {
		return items.slice(0, limit).map((item) => ({
			item,
			score: 0,
			matchedPhone: false,
		}));
	}

	const ranked: SmartSearchRankedItem<T>[] = [];
	for (const item of items) {
		const { text, phones } = extractFields(item);
		const match = matchSmartClinicQuery(text, trimmed, phones ?? []);
		if (match.matched) {
			ranked.push({
				item,
				score: match.score,
				matchedPhone: match.matchedPhone,
			});
		}
	}

	return ranked.sort((a, b) => b.score - a.score).slice(0, limit);
}

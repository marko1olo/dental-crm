/**
 * toothGrammarSsot.ts — Единый источник истины (SSOT) грамматического парсера зубов и поверхностей.
 *
 * Поддерживает все 3 международные зубные нотации (I18N-02 / P0-5):
 * - FDI / ISO 3950 (11..48 постоянные, 51..85 молочные)
 * - Universal (1..32 постоянные, A..T молочные) — напр. "tooth 14 caries" -> FDI 26.
 * - Palmer (UR1..LR8 постоянные, URA..LRE молочные, плюс Unicode ┘ └ ┌ ┐) — напр. "UL6" -> FDI 26.
 *
 * Всегда возвращает канонический номер FDI (ISO 3950) через `toCanonicalFdi` до записи в БД/Одонтограмму.
 */

import {
	ALL_FDI_TEETH,
	DECIDUOUS_TEETH,
	PERMANENT_TEETH,
	isValidFdiToothNumber as isValidFdiToothNumberCore,
} from "../clinical/dentalFormulaFdi.js";
import { toCanonicalFdi } from "../dental/toothNotationMapper.js";
import type { ToothNotation } from "../intl/countryCompliancePacks.js";

// ============================================================================
// 1. КОНСТАНТЫ ЗУБОВ FDI / ISO 3950
// ============================================================================

export const VALID_FDI_PERMANENT_TEETH: readonly number[] = PERMANENT_TEETH;

export const VALID_FDI_PRIMARY_TEETH: readonly number[] = DECIDUOUS_TEETH;

export const ALL_VALID_FDI_TEETH: readonly number[] = ALL_FDI_TEETH;

/**
 * Проверяет, является ли значение валидным номером зуба по классификации FDI (11..85).
 */
export function isValidFdiToothNumber(num: unknown): boolean {
	if (typeof num === "string") {
		const parsed = parseInt(num, 10);
		return isValidFdiToothNumberCore(parsed);
	}
	return isValidFdiToothNumberCore(num);
}

// ============================================================================
// 2. СЛОВАРИ СЛОВЕСНЫХ ЧИСЛИТЕЛЬНЫХ (РУССКИЙ + АНГЛИЙСКИЙ)
// ============================================================================

export const TEEN_NUMBER_WORDS: Readonly<Record<string, number>> = Object.freeze({
	одиннадцать: 11,
	одиннадцатый: 11,
	одиннадцатого: 11,
	одиннадцатом: 11,
	двенадцать: 12,
	двенадцатый: 12,
	двенадцатого: 12,
	двенадцатом: 12,
	тринадцать: 13,
	тринадцатый: 13,
	тринадцатого: 13,
	тринадцатом: 13,
	четырнадцать: 14,
	четырнадцатый: 14,
	четырнадцатого: 14,
	четырнадцатом: 14,
	пятнадцать: 15,
	пятнадцатый: 15,
	пятнадцатого: 15,
	пятнадцатом: 15,
	шестнадцать: 16,
	шестнадцатый: 16,
	шестнадцатого: 16,
	шестнадцатом: 16,
	семнадцать: 17,
	семнадцатый: 17,
	семнадцатого: 17,
	семнадцатом: 17,
	восемнадцать: 18,
	восемнадцатый: 18,
	восемнадцатого: 18,
	восемнадцатом: 18,
	девятнадцать: 19,
	девятнадцатый: 19,
	девятнадцатого: 19,
	девятнадцатом: 19,
	ten: 10,
	eleven: 11,
	twelve: 12,
	thirteen: 13,
	fourteen: 14,
	fifteen: 15,
	sixteen: 16,
	seventeen: 17,
	eighteen: 18,
	nineteen: 19,
});

export const TENS_WORDS: Readonly<Record<string, number>> = Object.freeze({
	десять: 10,
	десятый: 10,
	десятого: 10,
	десятом: 10,
	двадцать: 20,
	двадцатый: 20,
	двадцатого: 20,
	двадцатом: 20,
	тридцать: 30,
	тридцатый: 30,
	тридцатого: 30,
	тридцатом: 30,
	сорок: 40,
	сороковой: 40,
	сорокового: 40,
	сороковом: 40,
	пятьдесят: 50,
	пятидесятый: 50,
	пятидесятого: 50,
	пятидесятом: 50,
	шестьдесят: 60,
	шестидесятый: 60,
	шестидесятого: 60,
	шестидесятом: 60,
	семьдесят: 70,
	семидесятый: 70,
	семидесятого: 70,
	семидесятом: 70,
	восемьдесят: 80,
	восьмидесятый: 80,
	восьмидесятого: 80,
	восьмидесятом: 80,
	twenty: 20,
	thirty: 30,
	forty: 40,
	fifty: 50,
	sixty: 60,
	seventy: 70,
	eighty: 80,
});

export const ONES_WORDS: Readonly<Record<string, number>> = Object.freeze({
	один: 1,
	одна: 1,
	первый: 1,
	первого: 1,
	первом: 1,
	первая: 1,
	единица: 1,
	единичка: 1,
	два: 2,
	две: 2,
	второй: 2,
	второго: 2,
	втором: 2,
	вторая: 2,
	двойка: 2,
	двоечка: 2,
	три: 3,
	третий: 3,
	третьего: 3,
	третьем: 3,
	третья: 3,
	тройка: 3,
	троечка: 3,
	четыре: 4,
	четвертый: 4,
	четвёртый: 4,
	четвертого: 4,
	четвёртого: 4,
	четвертом: 4,
	четвёртом: 4,
	четвертая: 4,
	четверка: 4,
	четвёрка: 4,
	пять: 5,
	пятый: 5,
	пятого: 5,
	пятом: 5,
	пятая: 5,
	пятерка: 5,
	пятёрка: 5,
	шесть: 6,
	шестой: 6,
	шестого: 6,
	шестом: 6,
	шестая: 6,
	шестерка: 6,
	шестёрка: 6,
	семь: 7,
	седьмой: 7,
	седьмого: 7,
	седьмом: 7,
	седьмая: 7,
	семерка: 7,
	семёрка: 7,
	восемь: 8,
	восьмой: 8,
	восьмого: 8,
	восьмом: 8,
	восьмая: 8,
	восьмерка: 8,
	восьмёрка: 8,
	девять: 9,
	девятый: 9,
	девятого: 9,
	девятом: 9,
	девятая: 9,
	девятка: 9,
	one: 1,
	first: 1,
	two: 2,
	second: 2,
	three: 3,
	third: 3,
	four: 4,
	fourth: 4,
	five: 5,
	fifth: 5,
	six: 6,
	sixth: 6,
	seven: 7,
	seventh: 7,
	eight: 8,
	eighth: 8,
	nine: 9,
	ninth: 9,
});

// ============================================================================
// 3. АНАТОМИЧЕСКИЕ НАИМЕНОВАНИЯ И ПОЗИЦИИ ЗУБОВ (ИНВАРИАНТНЫ К НОТАЦИИ)
// ============================================================================

export const TOOTH_ANATOMICAL_POSITIONS: Readonly<Record<string, number>> = Object.freeze({
	// Резцы (1, 2)
	"центральный резец": 1,
	"центрального резца": 1,
	"медиальный резец": 1,
	"первый резец": 1,
	"central incisor": 1,
	единица: 1,
	единичка: 1,
	"боковой резец": 2,
	"бокового резца": 2,
	"латеральный резец": 2,
	"второй резец": 2,
	"lateral incisor": 2,
	двойка: 2,
	двоечка: 2,

	// Клыки (3)
	клык: 3,
	клыка: 3,
	клыке: 3,
	"третий зуб": 3,
	canine: 3,
	cuspid: 3,
	тройка: 3,
	троечка: 3,

	// Премоляры (4, 5)
	"первый премоляр": 4,
	"первого премоляра": 4,
	"четвертый зуб": 4,
	"четвёртый зуб": 4,
	"первый малый коренной": 4,
	"first premolar": 4,
	"first bicuspid": 4,
	четверка: 4,
	четвёрка: 4,
	"второй премоляр": 5,
	"второго премоляра": 5,
	"пятый зуб": 5,
	"второй малый коренной": 5,
	"second premolar": 5,
	"second bicuspid": 5,
	пятерка: 5,
	пятёрка: 5,

	// Моляры (6, 7, 8)
	"первый моляр": 6,
	"первого моляра": 6,
	"первом моляре": 6,
	"шестой зуб": 6,
	"шестого зуба": 6,
	"шестом зубе": 6,
	шестой: 6,
	шестом: 6,
	шестого: 6,
	"первый большой коренной": 6,
	"first molar": 6,
	шестерка: 6,
	шестёрка: 6,
	"второй моляр": 7,
	"второго моляра": 7,
	"втором моляре": 7,
	"седьмой зуб": 7,
	седьмой: 7,
	седьмом: 7,
	"второй большой коренной": 7,
	"second molar": 7,
	семерка: 7,
	семёрка: 7,
	"третий моляр": 8,
	"третьего моляра": 8,
	"восьмой зуб": 8,
	восьмой: 8,
	восьмом: 8,
	"зуб мудрости": 8,
	"зуба мудрости": 8,
	"third molar": 8,
	"wisdom tooth": 8,
	восьмерка: 8,
	восьмёрка: 8,
});

// ============================================================================
// 4. ИЗВЛЕЧЕНИЕ КАНОНИЧЕСКИХ НОМЕРОВ ЗУБОВ FDI С УЧЁТОМ АКТИВНОЙ НОТАЦИИ
// ============================================================================

interface MatchWithIndex {
	readonly tooth: number;
	readonly index: number;
}

const NON_DENTAL_FOLLOW_UNIT_STEMS = [
	"дн",
	"ден",
	"мес",
	"год",
	"лет",
	"час",
	"мин",
	"сек",
	"нед",
	"мг",
	"мл",
	"мм",
	"см",
	"кг",
	"руб",
	"проц",
	"раз",
	"шт",
	"табл",
	"капсул",
	"январ",
	"феврал",
	"март",
	"апрел",
	"май",
	"мая",
	"июн",
	"июл",
	"август",
	"сентябр",
	"октябр",
	"ноябр",
	"декабр",
	"кадр",
	"процен",
	"тыс",
	"тысяч",
	"миллион",
	"млн",
	"градус",
	"бал",
	"day",
	"week",
	"month",
	"year",
	"hour",
	"min",
	"sec",
	"mg",
	"ml",
	"mm",
	"cm",
	"kg",
	"usd",
	"eur",
	"aed",
	"kzt",
	"percent",
];

const NON_DENTAL_PREV_TOKENS = new Set([
	"через",
	"около",
	"почти",
	"более",
	"менее",
	"возраст",
	"старше",
	"младше",
	"длительностью",
	"сроком",
	"after",
	"about",
	"age",
	"over",
	"under",
	"every",
]);

const TRAILING_NON_DENTAL_UNIT_RE =
	/^(?:\s*(?:[:.]\s*\d|\s*(?:дн|ден|мес|год|лет|час|мин|сек|нед|мг|мл|мм|см|кг|руб|₽|%|раз|шт|табл|тыс|тысяч|млн|градус|бал|январ|феврал|март|апрел|ма[йя]|июн|июл|август|сентябр|октябр|ноябр|декабр|days?|weeks?|months?|years?|hours?|mins?|secs?|mg|ml|mm|cm|kg|usd|eur|aed|kzt|%)))/i;

const LEADING_NON_DENTAL_TIME_OR_FRACTION_RE = /[:./]\s*$/;

function hasNonDentalUnitAfter(word: string | undefined): boolean {
	if (!word) return false;
	return NON_DENTAL_FOLLOW_UNIT_STEMS.some((stem) => word.startsWith(stem));
}

function extractAnatomicalQuadrantMatches(rawNorm: string, matches: MatchWithIndex[]): void {
	const isUpper =
		rawNorm.includes("верхн") ||
		rawNorm.includes("максиллярн") ||
		rawNorm.includes("вч") ||
		rawNorm.includes("сверху") ||
		/\b(?:upper|maxillary)\b/.test(rawNorm);
	const isLower =
		rawNorm.includes("нижн") ||
		rawNorm.includes("мандибулярн") ||
		rawNorm.includes("нч") ||
		rawNorm.includes("снизу") ||
		/\b(?:lower|mandibular)\b/.test(rawNorm);
	const isRight =
		rawNorm.includes("прав") ||
		rawNorm.includes("справа") ||
		/\bright\b/.test(rawNorm);
	const isLeft =
		rawNorm.includes("лев") ||
		rawNorm.includes("слева") ||
		/\bleft\b/.test(rawNorm);
	const isPrimary =
		rawNorm.includes("молочн") ||
		rawNorm.includes("временн") ||
		/\b(?:primary|deciduous|milk|baby)\b/.test(rawNorm);

	if (!((isUpper || isLower) && (isRight || isLeft))) {
		return;
	}

	let quadrant = 0;
	if (!isPrimary) {
		if (isUpper && isRight) quadrant = 1;
		else if (isUpper && isLeft) quadrant = 2;
		else if (isLower && isLeft) quadrant = 3;
		else if (isLower && isRight) quadrant = 4;
	} else {
		if (isUpper && isRight) quadrant = 5;
		else if (isUpper && isLeft) quadrant = 6;
		else if (isLower && isLeft) quadrant = 7;
		else if (isLower && isRight) quadrant = 8;
	}

	if (quadrant <= 0) return;

	const entries = Object.entries(TOOTH_ANATOMICAL_POSITIONS).sort(
		(a, b) => b[0].length - a[0].length,
	);
	for (const [phrase, pos] of entries) {
		const normPhrase = phrase.replace(/ё/g, "е");
		const idx = rawNorm.indexOf(normPhrase);
		if (idx !== -1) {
			const tooth = quadrant * 10 + pos;
			if (isValidFdiToothNumber(tooth)) {
				matches.push({ tooth, index: idx });
			}
		}
	}
}

function extractFdiNotationMatches(rawNorm: string, matches: MatchWithIndex[]): void {
	const words = rawNorm.split(/[\s,.;:!?\-/]+/).filter(Boolean);

	for (let i = 0; i < words.length; i++) {
		const prev = i > 0 ? words[i - 1] : undefined;
		const current = words[i];
		const next = words[i + 1];
		const next2 = words[i + 2];
		const wordIndex = rawNorm.indexOf(current || "");

		// Десятки + единицы: «сорок шесть» -> 46
		if (current && TENS_WORDS[current] !== undefined) {
			const tens = TENS_WORDS[current];
			if (tens !== undefined && next && ONES_WORDS[next] !== undefined) {
				const ones = ONES_WORDS[next];
				if (
					ones !== undefined &&
					!hasNonDentalUnitAfter(next2) &&
					!(prev && NON_DENTAL_PREV_TOKENS.has(prev))
				) {
					const tooth = toCanonicalFdi(tens + ones, "fdi");
					if (tooth !== null) {
						matches.push({ tooth, index: wordIndex });
						i++;
						continue;
					}
				}
			} else if (tens !== undefined) {
				const tooth = toCanonicalFdi(tens, "fdi");
				if (tooth !== null) {
					matches.push({ tooth, index: wordIndex });
				}
			}
		}

		// Числа 11..18: «шестнадцать» -> 16, «одиннадцатый» -> 11, «fourteen» -> 14
		if (current && TEEN_NUMBER_WORDS[current] !== undefined) {
			const candidate = TEEN_NUMBER_WORDS[current];
			const tooth = candidate !== undefined ? toCanonicalFdi(candidate, "fdi") : null;
			if (
				tooth !== null &&
				!hasNonDentalUnitAfter(next) &&
				!(prev && NON_DENTAL_PREV_TOKENS.has(prev))
			) {
				matches.push({ tooth, index: wordIndex });
				continue;
			}
		}

		// Поцифровое произношение: «четыре семь» -> 47, «три шесть» -> 36
		if (current && ONES_WORDS[current] !== undefined && next && ONES_WORDS[next] !== undefined) {
			const d1 = ONES_WORDS[current];
			const d2 = ONES_WORDS[next];
			if (
				d1 !== undefined &&
				d2 !== undefined &&
				d1 >= 1 &&
				d1 <= 8 &&
				d2 >= 1 &&
				d2 <= 8 &&
				!hasNonDentalUnitAfter(next2)
			) {
				const tooth = toCanonicalFdi(d1 * 10 + d2, "fdi");
				if (tooth !== null) {
					matches.push({ tooth, index: wordIndex });
					i++;
					continue;
				}
			}
		}
	}

	// Прямые цифровые маркеры («зуб 46», «tooth 14», «d36», «#21», «№14»)
	const regexMatches = rawNorm.matchAll(
		/(?:(tooth|teeth|зуб[аеы]?|номер|no\.?|#|d|д|№)\s*)?([1-8][1-8])\b/g,
	);

	for (const match of regexMatches) {
		if (!match[2]) continue;
		const explicitPrefix = Boolean(match[1]);
		const matchIdx = match.index ?? 0;
		const matchEnd = matchIdx + match[0].length;
		const afterSlice = rawNorm.slice(matchEnd, matchEnd + 24);
		const beforeSlice = rawNorm.slice(Math.max(0, matchIdx - 20), matchIdx);

		if (
			!explicitPrefix &&
			(TRAILING_NON_DENTAL_UNIT_RE.test(afterSlice) ||
				LEADING_NON_DENTAL_TIME_OR_FRACTION_RE.test(beforeSlice) ||
				(/^\s*[-+]/.test(beforeSlice) && /\d/.test(afterSlice)))
		) {
			continue;
		}

		const tooth = toCanonicalFdi(match[2], "fdi");
		if (tooth !== null) {
			matches.push({ tooth, index: matchIdx });
		}
	}
}

function extractUniversalNotationMatches(rawNorm: string, matches: MatchWithIndex[]): void {
	const words = rawNorm.split(/[\s,.;:!?\-/]+/).filter(Boolean);

	for (let i = 0; i < words.length; i++) {
		const prev = i > 0 ? words[i - 1] : undefined;
		const current = words[i];
		const next = words[i + 1];
		const next2 = words[i + 2];
		const wordIndex = rawNorm.indexOf(current || "");

		// Десятки + единицы (20..32): "twenty six" / "двадцать шесть"
		if (current && TENS_WORDS[current] !== undefined) {
			const tens = TENS_WORDS[current];
			if (tens !== undefined && tens >= 20 && tens <= 30) {
				if (next && ONES_WORDS[next] !== undefined) {
					const ones = ONES_WORDS[next];
					if (
						ones !== undefined &&
						!hasNonDentalUnitAfter(next2) &&
						!(prev && NON_DENTAL_PREV_TOKENS.has(prev))
					) {
						const fdi = toCanonicalFdi(tens + ones, "universal");
						if (fdi !== null) {
							matches.push({ tooth: fdi, index: wordIndex });
							i++;
							continue;
						}
					}
				} else if (!hasNonDentalUnitAfter(next) && !(prev && NON_DENTAL_PREV_TOKENS.has(prev))) {
					const fdi = toCanonicalFdi(tens, "universal");
					if (fdi !== null) {
						matches.push({ tooth: fdi, index: wordIndex });
						continue;
					}
				}
			}
		}

		// Числа 10..19: "fourteen" -> Universal #14 -> FDI 26; "четырнадцать" -> FDI 26
		if (current && TEEN_NUMBER_WORDS[current] !== undefined) {
			const val = TEEN_NUMBER_WORDS[current];
			if (
				val !== undefined &&
				!hasNonDentalUnitAfter(next) &&
				!(prev && NON_DENTAL_PREV_TOKENS.has(prev))
			) {
				const fdi = toCanonicalFdi(val, "universal");
				if (fdi !== null) {
					matches.push({ tooth: fdi, index: wordIndex });
					continue;
				}
			}
		}

		// Одиночные словесные числа 1..9 при контексте tooth/зуб ("tooth five" -> #5 -> FDI 14)
		if (
			current &&
			ONES_WORDS[current] !== undefined &&
			prev &&
			/^(?:tooth|teeth|зуб[аеы]?|номер|#|№)$/i.test(prev) &&
			!hasNonDentalUnitAfter(next)
		) {
			const val = ONES_WORDS[current];
			if (val !== undefined) {
				const fdi = toCanonicalFdi(val, "universal");
				if (fdi !== null) {
					matches.push({ tooth: fdi, index: wordIndex });
					continue;
				}
			}
		}
	}

	// Цифровые маркеры Universal 1..32 ("tooth 14", "#14", "зуб 14", "зуб 5", "14 caries")
	// Важно: захватываем всё число целиком (\d+), чтобы "36" НЕ расщепилось на "3" и "6"!
	const numMatches = rawNorm.matchAll(
		/(?:(tooth|teeth|зуб[аеы]?|номер|no\.?|#|№)\s*)?(\b\d{1,3}\b)/g,
	);
	for (const match of numMatches) {
		if (!match[2]) continue;
		const explicitPrefix = Boolean(match[1]);
		const matchIdx = match.index ?? 0;
		const matchEnd = matchIdx + match[0].length;
		const afterSlice = rawNorm.slice(matchEnd, matchEnd + 24);
		const beforeSlice = rawNorm.slice(Math.max(0, matchIdx - 20), matchIdx);

		if (
			!explicitPrefix &&
			(TRAILING_NON_DENTAL_UNIT_RE.test(afterSlice) ||
				LEADING_NON_DENTAL_TIME_OR_FRACTION_RE.test(beforeSlice) ||
				(/^\s*[-+]/.test(beforeSlice) && /\d/.test(afterSlice)))
		) {
			continue;
		}

		const numVal = Number.parseInt(match[2], 10);
		if (numVal < 1 || numVal > 32) {
			continue;
		}
		const fdi = toCanonicalFdi(numVal, "universal");
		if (fdi !== null) {
			matches.push({ tooth: fdi, index: matchIdx });
		}
	}

	// Молочные зубы Universal A..T — строго с явным маркером зуба ("tooth A", "#J", "зуб T")
	const deciduousMatches = rawNorm.matchAll(
		/(?:tooth|teeth|зуб[аеы]?|#|№)\s*([a-t])\b/gi,
	);
	for (const match of deciduousMatches) {
		if (!match[1]) continue;
		const fdi = toCanonicalFdi(match[1].toUpperCase(), "universal");
		if (fdi !== null) {
			matches.push({ tooth: fdi, index: match.index ?? 0 });
		}
	}
}

function extractPalmerNotationMatches(rawNorm: string, matches: MatchWithIndex[]): void {
	// 1. ASCII коды Palmer: "UR1", "UL6", "UL 6", "LR-8", "URA", "LRE"
	const asciiMatches = rawNorm.matchAll(
		/\b(ur|ul|ll|lr)[\s\-_]*([1-8]|[a-e])\b/gi,
	);
	for (const match of asciiMatches) {
		if (!match[1] || !match[2]) continue;
		const token = `${match[1].toUpperCase()}${match[2].toUpperCase()}`;
		const fdi = toCanonicalFdi(token, "palmer");
		if (fdi !== null) {
			matches.push({ tooth: fdi, index: match.index ?? 0 });
		}
	}

	// 2. Символьный Unicode Palmer: "1┘", "└6", "┌4", "8┐", "E┘"
	const symbolMatches = rawNorm.matchAll(/([1-8a-e][┘┐]|[└┌][1-8a-e])/gi);
	for (const match of symbolMatches) {
		if (!match[1]) continue;
		const fdi = toCanonicalFdi(match[1].toUpperCase(), "palmer");
		if (fdi !== null) {
			matches.push({ tooth: fdi, index: match.index ?? 0 });
		}
	}

	// 3. Развёрнутые словесные квадранты Palmer: "upper left 6", "верхний правый 4", "lower right E"
	const spokenPalmerRe =
		/(?:^|[\s,.;:!?\-/])(upper|maxillary|верхн[а-я]*|lower|mandibular|нижн[а-я]*)\s+(right|прав[а-я]*|left|лев[а-я]*)\s+(?:tooth\s+|зуб[аеы]?\s+)?([1-8]|[a-e])(?=$|[\s,.;:!?\-/])/gi;
	for (const match of rawNorm.matchAll(spokenPalmerRe)) {
		const jaw = match[1]?.toLowerCase() ?? "";
		const side = match[2]?.toLowerCase() ?? "";
		const pos = match[3]?.toUpperCase() ?? "";
		const isUpper = jaw.startsWith("upper") || jaw.startsWith("maxil") || jaw.startsWith("верхн");
		const isRight = side.startsWith("right") || side.startsWith("прав");
		const quadPrefix = `${isUpper ? "U" : "L"}${isRight ? "R" : "L"}`;
		const fdi = toCanonicalFdi(`${quadPrefix}${pos}`, "palmer");
		if (fdi !== null) {
			matches.push({ tooth: fdi, index: match.index ?? 0 });
		}
	}
}

/**
 * Извлекает все валидные канонические номера зубов FDI (11..48, 51..85) из речи врача,
 * преобразуя входные токены из указанной нотации (`fdi` | `universal` | `palmer`) через `toCanonicalFdi`.
 *
 * Пример защиты от клинической ошибки (I18N-02):
 * - `extractFdiTeethNumbers("tooth 14 caries", "universal")` -> `[26]` (верхний левый 1-й моляр)
 * - `extractFdiTeethNumbers("tooth 14 caries", "fdi")` -> `[14]` (верхний правый 1-й премоляр)
 * - `extractFdiTeethNumbers("UL6 caries", "palmer")` -> `[26]` (верхний левый 1-й моляр)
 */
export function extractFdiTeethNumbers(
	text: string,
	notation: ToothNotation = "fdi",
): number[] {
	if (!text || typeof text !== "string") return [];

	const rawNorm = text.toLowerCase().trim().replace(/ё/g, "е");
	const matches: MatchWithIndex[] = [];

	// 1. Анатомические описания квадранта + позиции (инвариантны к нотации)
	extractAnatomicalQuadrantMatches(rawNorm, matches);

	// 2. Разбор с жёсткой привязкой к активной зубной нотации клиники
	if (notation === "universal") {
		extractUniversalNotationMatches(rawNorm, matches);
	} else if (notation === "palmer") {
		extractPalmerNotationMatches(rawNorm, matches);
	} else {
		extractFdiNotationMatches(rawNorm, matches);
	}

	// 3. Сортировка по порядку появления в тексте и дедупликация с сохранением порядка
	matches.sort((a, b) => a.index - b.index);

	const seen = new Set<number>();
	const result: number[] = [];
	for (const item of matches) {
		if (!seen.has(item.tooth)) {
			seen.add(item.tooth);
			result.push(item.tooth);
		}
	}

	return result;
}

/**
 * Распознаёт один канонический номер зуба FDI из словесного текста (возвращает первый найденный зуб).
 */
export function parseRussianSpokenToothNumber(
	text: string,
	notation: ToothNotation = "fdi",
): number | null {
	if (!text || typeof text !== "string") return null;
	const teeth = extractFdiTeethNumbers(text, notation);
	return teeth.length > 0 ? (teeth[0] ?? null) : null;
}

/**
 * Языково-нейтральный алиас парсинга первого номера зуба с преобразованием к каноническому FDI.
 */
export function parseSpokenToothNumber(
	text: string,
	notation: ToothNotation = "fdi",
): number | null {
	return parseRussianSpokenToothNumber(text, notation);
}

// ============================================================================
// 5. ИЗВЛЕЧЕНИЕ АНАТОМИЧЕСКИХ ПОВЕРХНОСТЕЙ ЗУБОВ
// ============================================================================

/**
 * Распознаёт анатомические поверхности зубов (Black / FDI) из русской и английской речи:
 * - MODBL, MOD, MO, OD
 * - O: Окклюзионная / occlusal / жевательная / режущий край
 * - V: Вестибулярная / vestibular / buccal / labial / щечная / губная / пришеечная / V класс
 * - M: Медиальная / мезиальная / mesial
 * - D: Дистальная / distal
 * - L: Язычная / lingual
 * - P: Небная / нёбная / palatal
 */
export function extractToothSurfaces(text: string): string[] {
	if (!text || typeof text !== "string") return [];
	const norm = text.toLowerCase().replace(/ё/g, "е");
	const surfaces = new Set<string>();

	if (/(?:^|[\s,.;:!?()/\-])(?:modbl|модбл)(?=$|[\s,.;:!?()/\-])/i.test(norm)) {
		surfaces.add("M");
		surfaces.add("O");
		surfaces.add("D");
		surfaces.add("V");
		surfaces.add("L");
	}
	if (/(?:^|[\s,.;:!?()/\-])(?:mod|м\s*од|мод)(?=$|[\s,.;:!?()/\-])/i.test(norm)) {
		surfaces.add("M");
		surfaces.add("O");
		surfaces.add("D");
	}
	if (
		/(?:^|[\s,.;:!?()/\-])(?:mo|мо)(?=$|[\s,.;:!?()/\-])/i.test(norm) ||
		norm.includes("медиально-окклюзи") ||
		norm.includes("мезиально-окклюзи")
	) {
		surfaces.add("M");
		surfaces.add("O");
	}
	if (
		/(?:^|[\s,.;:!?()/\-])(?:od|од)(?=$|[\s,.;:!?()/\-])/i.test(norm) ||
		norm.includes("окклюзионно-дистальн")
	) {
		surfaces.add("O");
		surfaces.add("D");
	}
	if (
		norm.includes("окклюзион") ||
		norm.includes("жевательн") ||
		norm.includes("режущ") ||
		norm.includes("occlusal") ||
		norm.includes("incisal")
	) {
		surfaces.add("O");
	}
	if (
		norm.includes("вестибулярн") ||
		norm.includes("щечн") ||
		norm.includes("губн") ||
		norm.includes("vestibular") ||
		norm.includes("buccal") ||
		norm.includes("labial") ||
		norm.includes("cervical")
	) {
		surfaces.add("V");
	}
	if (norm.includes("медиальн") || norm.includes("мезиальн") || norm.includes("mesial")) {
		surfaces.add("M");
	}
	if (norm.includes("дистальн") || norm.includes("distal")) {
		surfaces.add("D");
	}
	if (norm.includes("язычн") || norm.includes("lingual")) {
		surfaces.add("L");
	}
	if (norm.includes("небн") || norm.includes("нёбн") || norm.includes("palatal")) {
		surfaces.add("P");
	}
	if (norm.includes("пришеечн") || norm.includes("v класс") || norm.includes("5 класс")) {
		surfaces.add("V");
	}

	return Array.from(surfaces);
}

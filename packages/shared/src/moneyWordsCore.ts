/**
 * moneyWordsCore.ts — Pure Russian numeral & currency-in-words converter (zero dependencies).
 * Shared core used by both moneyWordsRu.ts and money.ts without circular imports.
 */

const HUNDREDS = [
	"",
	"сто",
	"двести",
	"триста",
	"четыреста",
	"пятьсот",
	"шестьсот",
	"семьсот",
	"восемьсот",
	"девятьсот",
];

const TENS = [
	"",
	"",
	"двадцать",
	"тридцать",
	"сорок",
	"пятьдесят",
	"шестьдесят",
	"семьдесят",
	"восемьдесят",
	"девяносто",
];

const TEENS = [
	"десять",
	"одиннадцать",
	"двенадцать",
	"тринадцать",
	"четырнадцать",
	"пятнадцать",
	"шестнадцать",
	"семнадцать",
	"восемнадцать",
	"девятнадцать",
];

const ONES_MASCULINE = [
	"",
	"один",
	"два",
	"три",
	"четыре",
	"пять",
	"шесть",
	"семь",
	"восемь",
	"девять",
];

const ONES_FEMININE = [
	"",
	"одна",
	"две",
	"три",
	"четыре",
	"пять",
	"шесть",
	"семь",
	"восемь",
	"девять",
];

export type WordDeclension = [one: string, twoToFour: string, fiveAndMore: string];

export const RUBLE_FORMS: WordDeclension = ["рубль", "рубля", "рублей"];
export const KOPECK_FORMS: WordDeclension = ["копейка", "копейки", "копеек"];
export const THOUSAND_FORMS: WordDeclension = ["тысяча", "тысячи", "тысяч"];
export const MILLION_FORMS: WordDeclension = ["миллион", "миллиона", "миллионов"];
export const BILLION_FORMS: WordDeclension = ["миллиард", "миллиарда", "миллиардов"];

export function getDeclension(n: number, forms: WordDeclension): string {
	const abs = Math.abs(Math.trunc(n)) % 100;
	const rem = abs % 10;
	if (abs > 10 && abs < 20) return forms[2];
	if (rem > 1 && rem < 5) return forms[1];
	if (rem === 1) return forms[0];
	return forms[2];
}

function tripletToWords(num: number, isFeminine: boolean): string[] {
	if (num === 0) return [];
	const words: string[] = [];
	const h = Math.floor(num / 100);
	const rem = num % 100;
	const t = Math.floor(rem / 10);
	const o = rem % 10;

	if (h > 0 && h < 10) {
		const hundredWord = HUNDREDS[h];
		if (hundredWord) words.push(hundredWord);
	}

	if (rem >= 10 && rem < 20) {
		const teenWord = TEENS[rem - 10];
		if (teenWord) words.push(teenWord);
	} else {
		if (t >= 2) {
			const tenWord = TENS[t];
			if (tenWord) words.push(tenWord);
		}
		if (o > 0) {
			const oneWord = isFeminine ? ONES_FEMININE[o] : ONES_MASCULINE[o];
			if (oneWord) words.push(oneWord);
		}
	}
	return words;
}

export function integerToWordsRu(num: number, forms?: WordDeclension, isFeminine = false): string {
	const isNegative = num < 0;
	if (num === 0 || Object.is(num, -0)) {
		const unit = forms ? ` ${getDeclension(0, forms)}` : "";
		return `ноль${unit}`;
	}

	const parts: string[] = [];
	let n = Math.abs(Math.trunc(num));

	// Миллиарды (10^9)
	const billions = Math.floor(n / 1_000_000_000);
	if (billions > 0) {
		parts.push(...tripletToWords(billions, false));
		parts.push(getDeclension(billions, BILLION_FORMS));
		n %= 1_000_000_000;
	}

	// Миллионы (10^6)
	const millions = Math.floor(n / 1_000_000);
	if (millions > 0) {
		parts.push(...tripletToWords(millions, false));
		parts.push(getDeclension(millions, MILLION_FORMS));
		n %= 1_000_000;
	}

	// Тысячи (10^3) - женский род (одна тысяча, две тысячи...)
	const thousands = Math.floor(n / 1_000);
	if (thousands > 0) {
		parts.push(...tripletToWords(thousands, true));
		parts.push(getDeclension(thousands, THOUSAND_FORMS));
		n %= 1_000;
	}

	// Единицы
	if (n > 0) {
		parts.push(...tripletToWords(n, isFeminine));
	}

	if (forms) {
		parts.push(getDeclension(Math.abs(Math.trunc(num)), forms));
	}

	const words = parts.join(" ");
	return isNegative ? `минус ${words}` : words;
}

/**
 * Преобразует сумму в целых копейках (number | bigint) в строку прописью с заглавной буквы.
 * Пример: 1545050 -> "Пятнадцать тысяч четыреста пятьдесят рублей 50 копеек"
 * Пример: -150050 -> "Минус одна тысяча пятьсот рублей 50 копеек"
 */
export function kopecksToWordsRu(kopecks: number | bigint): string {
	const val =
		typeof kopecks === "bigint"
			? kopecks
			: Number.isFinite(kopecks)
				? BigInt(Math.round(kopecks))
				: 0n;
	const negative = val < 0n;
	const abs = negative ? -val : val;
	const rubles = Number(abs / 100n);
	const kop = Number(abs % 100n);

	const rublesText = integerToWordsRu(rubles, RUBLE_FORMS, false);
	const kopStr = String(kop).padStart(2, "0");
	const kopDeclension = getDeclension(kop, KOPECK_FORMS);

	if (negative) {
		return `Минус ${rublesText} ${kopStr} ${kopDeclension}`;
	}
	const capitalized = rublesText.charAt(0).toUpperCase() + rublesText.slice(1);
	return `${capitalized} ${kopStr} ${kopDeclension}`;
}

/**
 * Преобразует целое количество рублей в строку прописью со склонением.
 */
export function rublesToWordsRu(rubles: number): string {
	return integerToWordsRu(rubles, RUBLE_FORMS, false);
}

/**
 * Канонический алиас для kopecksToWordsRu (стандарт точных копеек DENTE).
 */
export const moneyToWordsRu = kopecksToWordsRu;

/**
 * Преобразует сумму в рублях в строку прописью с заглавной буквы (для договоров и смет).
 */
export function formatAmountInWordsRu(rubles: number | null | undefined): string {
	if (rubles === null || rubles === undefined || !Number.isFinite(rubles)) {
		return "";
	}
	const abs = Math.abs(Math.round(rubles));
	const words = integerToWordsRu(abs, undefined, false);
	if (!words) return "";
	return (rubles < 0 ? "минус " : "") + words.charAt(0).toUpperCase() + words.slice(1);
}

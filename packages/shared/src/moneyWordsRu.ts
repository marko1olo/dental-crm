/**
 * moneyWordsRu.ts — Преобразование денежных сумм в рубли и копейки прописью на русском языке.
 * Разработано в соответствии с правилами русского языка и требованиями делопроизводства (ГОСТ Р 7.0.97-2016).
 *
 * Канонический источник истины (SSOT) для API и Web (Мандат 8s).
 */

import { formatKopecksRu, parseKopecks } from "./money.js";
import {
	BILLION_FORMS,
	formatAmountInWordsRu,
	getDeclension,
	integerToWordsRu,
	KOPECK_FORMS,
	kopecksToWordsRu,
	MILLION_FORMS,
	moneyToWordsRu,
	RUBLE_FORMS,
	rublesToWordsRu,
	THOUSAND_FORMS,
	type WordDeclension,
} from "./moneyWordsCore.js";

export {
	BILLION_FORMS,
	formatAmountInWordsRu,
	getDeclension,
	integerToWordsRu,
	KOPECK_FORMS,
	kopecksToWordsRu,
	MILLION_FORMS,
	moneyToWordsRu,
	RUBLE_FORMS,
	rublesToWordsRu,
	THOUSAND_FORMS,
	type WordDeclension,
};

/**
 * Полная официальная формулировка суммы прописью строго из КОПЕЕК (целое число)
 * для договоров, смет и актов выполненных работ.
 * Пример: 3850000 -> "38 500,00 ₽ (Тридцать восемь тысяч пятьсот) рублей 00 копеек"
 * Пример: -150050 -> "−1 500,50 ₽ (Минус одна тысяча пятьсот) рублей 50 копеек"
 */
export function legalMoneyInWordsFromKopecksRu(kopecks: number | null | undefined): string {
	if (kopecks === null || kopecks === undefined || !Number.isFinite(kopecks)) {
		return "не указана";
	}
	const roundKop = BigInt(Math.round(kopecks));
	const abs = roundKop < 0n ? -roundKop : roundKop;
	const rubles = Number(abs / 100n);
	const kop = Number(abs % 100n);
	const formattedNumeric = formatKopecksRu(roundKop);
	const rublesWords = integerToWordsRu(rubles, undefined, false);
	const rubDeclension = getDeclension(rubles, RUBLE_FORMS);
	const kopStr = String(kop).padStart(2, "0");
	const kopDeclension = getDeclension(kop, KOPECK_FORMS);

	const inParentheses =
		roundKop < 0n
			? `Минус ${rublesWords}`
			: rublesWords.charAt(0).toUpperCase() + rublesWords.slice(1);

	return `${formattedNumeric} (${inParentheses}) ${rubDeclension} ${kopStr} ${kopDeclension}`;
}

/**
 * Полная официальная формулировка суммы прописью для договоров, смет и актов.
 * Принимает рубли (число с плавающей точкой или целые рубли) либо строковое значение.
 * Пример: 15450.50 -> "15 450,50 ₽ (Пятнадцать тысяч четыреста пятьдесят) рублей 50 копеек"
 */
export function legalMoneyInWordsRu(kopecksOrRubles: number | null | undefined): string {
	if (kopecksOrRubles === null || kopecksOrRubles === undefined || !Number.isFinite(kopecksOrRubles)) {
		return "не указана";
	}
	const kopecks = parseKopecks(kopecksOrRubles);
	return legalMoneyInWordsFromKopecksRu(kopecks);
}

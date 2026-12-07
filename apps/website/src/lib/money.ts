import { formatCurrency, kopecksToRubles } from "../../../../packages/shared/src/money";

export {
	type Kopecks,
	RU_MONEY_NBSP,
	basisPointsFromPercent,
	formatCurrency,
	formatKopecksRu,
	formatKopecksToRub,
	formatKopecksToRubles,
	kopecksAdd,
	kopecksDiv,
	kopecksMul,
	kopecksSub,
	kopecksToRubles,
	multiplyKopecks,
	percentageOfKopecks,
	rublesToKopecks,
	sumKopecks,
	toExactKopecks,
} from "../../../../packages/shared/src/money";

/**
 * Форматирует копейки для публичного сайта через канонический formatCurrency:
 * целые рубли без лишних ",00" ("69 000 ₽"), дробные копейки — с точностью до копейки ("69 000,50 ₽").
 */
export function formatWebsiteRubles(kopecks: number | bigint): string {
	return formatCurrency(kopecksToRubles(kopecks));
}

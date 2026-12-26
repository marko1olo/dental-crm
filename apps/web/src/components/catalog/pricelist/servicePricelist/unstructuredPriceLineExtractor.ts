/**
 * DENTE Dental CRM — Statutory Service Catalog & Nomenclature
 *
 * Unstructured Price Text: Line Filtering, Code Extraction, Price Extraction & Title Cleaning
 */

import { findOrder804nCode, normalize804nCode } from "@dental/shared";

export function isSkippablePriceLine(line: string): boolean {
	if (!line || line.length < 3) return true;
	if (
		/^(?:прейскурант|прайс|каталог|утверждаю|главный\s*врач|лицензия|ооо|зао|ип)(?:\s|$|:)/i.test(
			line,
		)
	) {
		return true;
	}
	if (/(?:202\d|199\d)\s*(?:г|года|г\.)(?:\s|$|[.,;])/i.test(line)) {
		return true;
	}
	if (
		/^(?:наименование|услуга|цена|стоимость|код|№|разделы?|раздел|стр\.?|-+|=+|\*+)$/i.test(
			line,
		)
	) {
		return true;
	}
	return false;
}

export function extractCodeFromLine(line: string): string | null {
	const fullMatch = findOrder804nCode(line);
	if (fullMatch) return fullMatch.normalizedCode;
	const shortMatch = line.match(
		/(?<![\p{L}\p{N}_])([ABАВ]\d{2}\.\d{3}(?:\.\d{3})?)(?![\p{L}\p{N}_]|\.\d)/iu,
	);
	return shortMatch?.[1] ? normalize804nCode(shortMatch[1]) : null;
}

export function extractPriceFromLine(line: string): { priceRub: number; lineWithoutPrice: string } {
	let priceRub = 0;
	let lineWithoutPrice = line;

	const priceRegexEnd =
		/(?:[-:=–—\t]|\s+)(\d[\d\s]*(?:[.,]\d{1,2})?)\s*(?:руб|р|₽|rub)?\.?\s*$/i;
	const priceRegexMid = /(?<![\p{L}\p{N}_])(\d[\d\s]*(?:[.,]\d{1,2})?)\s*(?:руб|р|₽)(?![\p{L}\p{N}_])/iu;

	const endMatch = line.match(priceRegexEnd);
	if (endMatch?.[1]) {
		const cleanDigits = endMatch[1].replace(/\s+/g, "").replace(",", ".");
		const parsed = parseFloat(cleanDigits);
		if (Number.isFinite(parsed) && parsed > 0 && parsed <= 5000000) {
			priceRub = Math.round(parsed);
			lineWithoutPrice = line.slice(0, endMatch.index).trim();
			return { priceRub, lineWithoutPrice };
		}
	}

	const midMatch = line.match(priceRegexMid);
	if (midMatch?.[1]) {
		const cleanDigits = midMatch[1].replace(/\s+/g, "").replace(",", ".");
		const parsed = parseFloat(cleanDigits);
		if (Number.isFinite(parsed) && parsed > 0 && parsed <= 5000000) {
			priceRub = Math.round(parsed);
			lineWithoutPrice = line.replace(midMatch[0], " ").trim();
			return { priceRub, lineWithoutPrice };
		}
	}

	const fallbackNumMatch = line.match(/\s+(\d{2,7})\s*$/);
	if (fallbackNumMatch?.[1]) {
		const parsed = parseInt(fallbackNumMatch[1], 10);
		if (parsed >= 50 && parsed <= 5000000) {
			priceRub = parsed;
			lineWithoutPrice = line.slice(0, fallbackNumMatch.index).trim();
		}
	}

	return { priceRub, lineWithoutPrice };
}

export function cleanCommercialTitle(lineWithoutPrice: string, detectedCode: string | null): string {
	let title = lineWithoutPrice;
	if (detectedCode) {
		const escaped = detectedCode.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
		const withLookalike = escaped.replace(/^A/i, "[AА]").replace(/^B/i, "[BВ]");
		title = title.replace(
			new RegExp(`(?<![\\p{L}\\p{N}_])${withLookalike}(?![\\p{L}\\p{N}_])`, "iu"),
			" ",
		);
	}
	return title
		.replace(/^[\d.)\-–—\s]+/, "")
		.replace(/[-–—:=]+$/, "")
		.trim();
}

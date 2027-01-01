/**
 * DENTE Dental CRM — Statutory Service Catalog & Nomenclature
 *
 * Unstructured Price Text: Line Filtering, Code Extraction, Price Extraction & Title Cleaning
 */

import {
	CURRENCY_SPECS,
	findOrder804nCode,
	minorToMajorNumber,
	parseMajorInputToMinorUnits,
	type WorldCurrencyCode,
} from "@dental/shared";
import { activeStaffUiLocaleState } from "../../../../i18n/activeLocaleState";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { parseStrictFiniteNumber } from "../../../../utils/strictNumberParsing";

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
	return fullMatch ? fullMatch.normalizedCode : null;
}

const HIGH_NOMINAL_CURRENCIES = new Set<WorldCurrencyCode>([
	"UZS",
	"KRW",
	"JPY",
	"AMD",
	"KZT",
	"KGS",
]);

function escapeRegExp(raw: string): string {
	return raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildCurrencyTokenLookup(): {
	readonly tokenToCode: ReadonlyMap<string, WorldCurrencyCode>;
	readonly endTokensRegex: string;
	readonly midTokensRegex: string;
	readonly prefixTokensRegex: string;
} {
	const map = new Map<string, WorldCurrencyCode>();
	const endSet = new Set<string>();
	const midSet = new Set<string>();
	const prefixSet = new Set<string>();

	for (const spec of Object.values(CURRENCY_SPECS)) {
		const codeLower = spec.code.toLowerCase();
		map.set(codeLower, spec.code);
		endSet.add(spec.code);
		midSet.add(spec.code);
		prefixSet.add(spec.code);

		// Avoid ambiguous single-letter Cyrillic "с" (Russian preposition)
		if (spec.symbol !== "с") {
			map.set(spec.symbol.toLowerCase(), spec.code);
			endSet.add(spec.symbol);
			midSet.add(spec.symbol);
			if (spec.symbol.length <= 3 && !/^[а-яё]+$/i.test(spec.symbol)) {
				prefixSet.add(spec.symbol);
			}
		}
	}

	const aliases: ReadonlyArray<readonly [string, WorldCurrencyCode, boolean]> = [
		["руб", "RUB", false],
		["р", "RUB", false],
		["￥", "JPY", true],
		["сом", "KGS", false],
		["so'm", "UZS", false],
		["sum", "UZS", false],
		["som", "UZS", false],
	];
	for (const [alias, code, allowPrefix] of aliases) {
		map.set(alias.toLowerCase(), code);
		endSet.add(alias);
		midSet.add(alias);
		if (allowPrefix) {
			prefixSet.add(alias);
		}
	}

	const toAlt = (tokens: Set<string>): string =>
		Array.from(tokens)
			.sort((a, b) => b.length - a.length)
			.map(escapeRegExp)
			.join("|");

	return {
		tokenToCode: map,
		endTokensRegex: toAlt(endSet),
		midTokensRegex: toAlt(midSet),
		prefixTokensRegex: toAlt(prefixSet),
	};
}

const CURRENCY_LOOKUP = buildCurrencyTokenLookup();
const NUMBER_TOKEN_RE_SRC = "(\\d{1,3}(?:[\\s\\u00a0.,]\\d{3})+(?:[.,]\\d{1,3})?|\\d+(?:[.,]\\d{1,3})?)";
const PRICE_REGEX_END = new RegExp(
	`(?:[-:=–—\\t]|\\s+)${NUMBER_TOKEN_RE_SRC}\\s*(${CURRENCY_LOOKUP.endTokensRegex})?\\.?\\s*$`,
	"iu",
);
const PRICE_REGEX_MID_SUFFIX = new RegExp(
	`(?<![\\p{L}\\p{N}_])${NUMBER_TOKEN_RE_SRC}\\s*(${CURRENCY_LOOKUP.midTokensRegex})(?![\\p{L}\\p{N}_])`,
	"iu",
);
const PRICE_REGEX_PREFIX = new RegExp(
	`(?<![\\p{L}\\p{N}_])(${CURRENCY_LOOKUP.prefixTokensRegex})\\s*${NUMBER_TOKEN_RE_SRC}(?![\\p{L}\\p{N}_])`,
	"iu",
);

function resolveMaxAllowedPrice(currencyCode: WorldCurrencyCode): number {
	return HIGH_NOMINAL_CURRENCIES.has(currencyCode) ? 500_000_000 : 5_000_000;
}

function parseExtractedPrice(rawNumber: string, token?: string): number | null {
	const matchedCurrency = token
		? CURRENCY_LOOKUP.tokenToCode.get(token.toLowerCase())
		: undefined;
	const targetCurrency: WorldCurrencyCode =
		matchedCurrency ?? activeStaffUiLocaleState.currencyCode ?? "RUB";
	const maxPrice = resolveMaxAllowedPrice(targetCurrency);

	try {
		const minorUnits = parseMajorInputToMinorUnits(rawNumber, targetCurrency);
		if (minorUnits <= 0n || minorUnits > BigInt(Number.MAX_SAFE_INTEGER)) {
			return null;
		}
		const major = minorToMajorNumber(minorUnits, targetCurrency);
		if (!Number.isFinite(major) || major <= 0 || major > maxPrice) {
			return null;
		}
		return major;
	} catch (err) {
		clientLogger.warn(
			"[unstructuredPriceLineExtractor] Не удалось разобрать цену из строки прайса",
			err,
			{ rawNumber, targetCurrency },
		);
		return null;
	}
}

export function extractPriceFromLine(line: string): { priceRub: number; lineWithoutPrice: string } {
	let priceRub = 0;
	let lineWithoutPrice = line;

	const endMatch = line.match(PRICE_REGEX_END);
	if (endMatch?.[1]) {
		const parsed = parseExtractedPrice(endMatch[1], endMatch[2]);
		if (parsed !== null) {
			priceRub = parsed;
			lineWithoutPrice = line.slice(0, endMatch.index).trim();
			return { priceRub, lineWithoutPrice };
		}
	}

	const midMatch = line.match(PRICE_REGEX_MID_SUFFIX);
	if (midMatch?.[1]) {
		const parsed = parseExtractedPrice(midMatch[1], midMatch[2]);
		if (parsed !== null) {
			priceRub = parsed;
			lineWithoutPrice = line.replace(midMatch[0], " ").replace(/\s{2,}/g, " ").trim();
			return { priceRub, lineWithoutPrice };
		}
	}

	const prefixMatch = line.match(PRICE_REGEX_PREFIX);
	if (prefixMatch?.[1] && prefixMatch[2]) {
		const parsed = parseExtractedPrice(prefixMatch[2], prefixMatch[1]);
		if (parsed !== null) {
			priceRub = parsed;
			lineWithoutPrice = line.replace(prefixMatch[0], " ").replace(/\s{2,}/g, " ").trim();
			return { priceRub, lineWithoutPrice };
		}
	}

	const fallbackNumMatch = line.match(/\s+(\d{2,9})\s*$/);
	if (fallbackNumMatch?.[1]) {
		const parsed = parseStrictFiniteNumber(fallbackNumMatch[1]);
		const maxPrice = resolveMaxAllowedPrice(activeStaffUiLocaleState.currencyCode ?? "RUB");
		if (parsed !== null && parsed >= 50 && parsed <= maxPrice) {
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

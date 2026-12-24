/**
 * packages/shared/src/intl/icuMessageEngine.ts
 *
 * Lightweight zero-dependency deterministic ICU MessageFormat engine built on
 * Intl.PluralRules and Intl.NumberFormat. Supports:
 * - Named placeholders: {patientName}
 * - Pluralization with offset & # substitution: {count, plural, one {# tooth} other {# teeth}}
 * - Select: {gender, select, female {...} male {...} other {...}}
 * - Number formatting: {amount, number} / {amount, number, integer}
 * - Standard ICU single-quote escaping: '{', '}', ''
 * - Nested clauses inside plural/select branches
 */

import { parseStrictFiniteNumber } from "../money.js";

export type IcuParamValue = string | number | boolean | bigint | null | undefined;
export type IcuParams = Readonly<Record<string, IcuParamValue>>;

type IcuNode =
	| { readonly kind: "literal"; readonly text: string }
	| { readonly kind: "pound" }
	| { readonly kind: "arg"; readonly name: string }
	| { readonly kind: "number"; readonly name: string; readonly style?: "integer" | undefined }
	| {
			readonly kind: "plural";
			readonly name: string;
			readonly offset: number;
			readonly branches: ReadonlyMap<string, readonly IcuNode[]>;
	  }
	| {
			readonly kind: "select";
			readonly name: string;
			readonly branches: ReadonlyMap<string, readonly IcuNode[]>;
	  };

const MAX_CACHE_ENTRIES = 256;
const pluralRulesCache = new Map<string, Intl.PluralRules>();
const numberFormatCache = new Map<string, Intl.NumberFormat>();

function getCachedPluralRules(locale: string): Intl.PluralRules {
	const existing = pluralRulesCache.get(locale);
	if (existing) return existing;

	let pr: Intl.PluralRules;
	try {
		pr = new Intl.PluralRules(locale);
	} catch (err: unknown) {
		console.warn(
			`[intl/icuMessageEngine] Invalid locale "${locale}" for Intl.PluralRules, falling back to "en-US":`,
			err instanceof Error ? err.message : String(err),
		);
		pr = new Intl.PluralRules("en-US");
	}

	if (pluralRulesCache.size >= MAX_CACHE_ENTRIES) {
		const oldest = pluralRulesCache.keys().next().value;
		if (oldest !== undefined) pluralRulesCache.delete(oldest);
	}
	pluralRulesCache.set(locale, pr);
	return pr;
}

function getCachedNumberFormat(locale: string, integerOnly: boolean): Intl.NumberFormat {
	const key = `${locale}|${integerOnly ? "int" : "std"}`;
	const existing = numberFormatCache.get(key);
	if (existing) return existing;

	let nf: Intl.NumberFormat;
	try {
		nf = new Intl.NumberFormat(
			locale,
			integerOnly ? { maximumFractionDigits: 0 } : undefined,
		);
	} catch (err: unknown) {
		console.warn(
			`[intl/icuMessageEngine] Invalid locale "${locale}" for Intl.NumberFormat, falling back to "en-US":`,
			err instanceof Error ? err.message : String(err),
		);
		nf = new Intl.NumberFormat(
			"en-US",
			integerOnly ? { maximumFractionDigits: 0 } : undefined,
		);
	}

	if (numberFormatCache.size >= MAX_CACHE_ENTRIES) {
		const oldest = numberFormatCache.keys().next().value;
		if (oldest !== undefined) numberFormatCache.delete(oldest);
	}
	numberFormatCache.set(key, nf);
	return nf;
}

interface ParseCursor {
	readonly source: string;
	pos: number;
}

function parseNodes(cursor: ParseCursor, stopAtCloseBrace: boolean, inPluralBranch: boolean): IcuNode[] {
	const nodes: IcuNode[] = [];
	let literalBuf = "";

	const flushLiteral = () => {
		if (literalBuf.length > 0) {
			nodes.push({ kind: "literal", text: literalBuf });
			literalBuf = "";
		}
	};

	while (cursor.pos < cursor.source.length) {
		const ch = cursor.source[cursor.pos];
		if (ch === undefined) break;

		if (stopAtCloseBrace && ch === "}") {
			flushLiteral();
			return nodes;
		}

		// Single quote escaping per ICU spec
		if (ch === "'") {
			const next = cursor.source[cursor.pos + 1];
			if (next === "'") {
				literalBuf += "'";
				cursor.pos += 2;
				continue;
			}
			if (next === "{" || next === "}" || (inPluralBranch && next === "#")) {
				cursor.pos += 1;
				while (cursor.pos < cursor.source.length) {
					const inner = cursor.source[cursor.pos];
					if (inner === "'") {
						if (cursor.source[cursor.pos + 1] === "'") {
							literalBuf += "'";
							cursor.pos += 2;
							continue;
						}
						cursor.pos += 1;
						break;
					}
					literalBuf += inner ?? "";
					cursor.pos += 1;
				}
				continue;
			}
			literalBuf += "'";
			cursor.pos += 1;
			continue;
		}

		if (inPluralBranch && ch === "#") {
			flushLiteral();
			nodes.push({ kind: "pound" });
			cursor.pos += 1;
			continue;
		}

		if (ch === "{") {
			flushLiteral();
			nodes.push(parsePlaceholder(cursor));
			continue;
		}

		literalBuf += ch;
		cursor.pos += 1;
	}

	if (stopAtCloseBrace) {
		throw new Error(`Unclosed '{' in ICU message template: "${cursor.source}"`);
	}

	flushLiteral();
	return nodes;
}

function skipWhitespace(cursor: ParseCursor): void {
	while (cursor.pos < cursor.source.length) {
		const ch = cursor.source[cursor.pos];
		if (ch !== " " && ch !== "\t" && ch !== "\n" && ch !== "\r") break;
		cursor.pos += 1;
	}
}

function readIdentifierUntil(cursor: ParseCursor, stopChars: string): string {
	const start = cursor.pos;
	while (cursor.pos < cursor.source.length) {
		const ch = cursor.source[cursor.pos];
		if (!ch || stopChars.includes(ch)) break;
		cursor.pos += 1;
	}
	return cursor.source.slice(start, cursor.pos).trim();
}

function parseBranches(cursor: ParseCursor, isPlural: boolean): {
	readonly offset: number;
	readonly branches: Map<string, readonly IcuNode[]>;
} {
	let offset = 0;
	const branches = new Map<string, readonly IcuNode[]>();

	while (cursor.pos < cursor.source.length) {
		skipWhitespace(cursor);
		if (cursor.source[cursor.pos] === "}") {
			cursor.pos += 1;
			return { offset, branches };
		}

		const selector = readIdentifierUntil(cursor, " \t\n\r{}");
		if (!selector) {
			throw new Error(`Expected branch selector in ICU template: "${cursor.source}"`);
		}

		if (isPlural && selector.startsWith("offset:")) {
			const offsetStr = selector.slice("offset:".length);
			const parsedOffset = Number.parseInt(offsetStr, 10);
			if (!Number.isFinite(parsedOffset) || !/^-?\d+$/.test(offsetStr)) {
				throw new Error(`Invalid ICU plural offset "${selector}" in "${cursor.source}"`);
			}
			offset = parsedOffset;
			continue;
		}

		skipWhitespace(cursor);
		if (cursor.source[cursor.pos] !== "{") {
			throw new Error(`Expected '{' after selector "${selector}" in "${cursor.source}"`);
		}
		cursor.pos += 1; // consume '{'
		const branchNodes = parseNodes(cursor, true, isPlural);
		if (cursor.source[cursor.pos] !== "}") {
			throw new Error(`Expected '}' closing branch "${selector}" in "${cursor.source}"`);
		}
		cursor.pos += 1; // consume '}'
		branches.set(selector, branchNodes);
	}

	throw new Error(`Unclosed ICU plural/select block in "${cursor.source}"`);
}

function parsePlaceholder(cursor: ParseCursor): IcuNode {
	cursor.pos += 1; // consume '{'
	skipWhitespace(cursor);
	const name = readIdentifierUntil(cursor, ",}");
	if (!name) {
		throw new Error(`Empty placeholder in ICU template: "${cursor.source}"`);
	}

	skipWhitespace(cursor);
	const delimiter = cursor.source[cursor.pos];
	if (delimiter === "}") {
		cursor.pos += 1;
		return { kind: "arg", name };
	}

	if (delimiter !== ",") {
		throw new Error(`Expected ',' or '}' after argument "${name}" in "${cursor.source}"`);
	}

	cursor.pos += 1; // consume ','
	skipWhitespace(cursor);
	const argType = readIdentifierUntil(cursor, ",}");
	skipWhitespace(cursor);

	if (argType === "number") {
		let style: "integer" | undefined;
		if (cursor.source[cursor.pos] === ",") {
			cursor.pos += 1;
			const rawStyle = readIdentifierUntil(cursor, "}");
			if (rawStyle === "integer") {
				style = "integer";
			}
		}
		if (cursor.source[cursor.pos] !== "}") {
			throw new Error(`Unclosed number placeholder "${name}" in "${cursor.source}"`);
		}
		cursor.pos += 1;
		return { kind: "number", name, ...(style !== undefined ? { style } : {}) };
	}

	if (argType === "plural" || argType === "select") {
		if (cursor.source[cursor.pos] !== ",") {
			throw new Error(`Expected ',' after "${argType}" for "${name}" in "${cursor.source}"`);
		}
		cursor.pos += 1;
		const isPlural = argType === "plural";
		const { offset, branches } = parseBranches(cursor, isPlural);
		if (!branches.has("other")) {
			throw new Error(`Missing required "other" branch for "${name}" in "${cursor.source}"`);
		}
		return isPlural
			? { kind: "plural", name, offset, branches }
			: { kind: "select", name, branches };
	}

	throw new Error(`Unsupported ICU argument type "${argType}" in "${cursor.source}"`);
}

function parseIcuTemplate(template: string): readonly IcuNode[] {
	const cursor: ParseCursor = { source: template, pos: 0 };
	return parseNodes(cursor, false, false);
}

function toNumericValue(val: IcuParamValue): number {
	if (typeof val === "number") return Number.isFinite(val) ? val : 0;
	if (typeof val === "bigint") return Number(val);
	if (typeof val === "string") {
		return parseStrictFiniteNumber(val) ?? 0;
	}
	return 0;
}

function formatParamString(val: IcuParamValue): string {
	if (val === null || val === undefined) return "";
	return String(val);
}

function evaluateNodes(
	nodes: readonly IcuNode[],
	params: IcuParams,
	locale: string,
	activePluralCount: number | null,
): string {
	let out = "";
	for (const node of nodes) {
		switch (node.kind) {
			case "literal":
				out += node.text;
				break;
			case "pound": {
				if (activePluralCount !== null) {
					out += getCachedNumberFormat(locale, false).format(activePluralCount);
				} else {
					out += "#";
				}
				break;
			}
			case "arg": {
				const val = params[node.name];
				out += val === undefined ? `{${node.name}}` : formatParamString(val);
				break;
			}
			case "number": {
				const rawVal = params[node.name];
				if (rawVal === undefined) {
					out += `{${node.name}}`;
				} else {
					out += getCachedNumberFormat(locale, node.style === "integer").format(
						toNumericValue(rawVal),
					);
				}
				break;
			}
			case "select": {
				const rawVal = formatParamString(params[node.name]);
				const selected = node.branches.get(rawVal) ?? node.branches.get("other");
				if (selected) {
					out += evaluateNodes(selected, params, locale, activePluralCount);
				}
				break;
			}
			case "plural": {
				const rawNum = toNumericValue(params[node.name]);
				const exactKey = `=${rawNum}`;
				const exactBranch = node.branches.get(exactKey);
				if (exactBranch) {
					out += evaluateNodes(exactBranch, params, locale, rawNum - node.offset);
				} else {
					const effective = rawNum - node.offset;
					const pr = getCachedPluralRules(locale);
					const category = pr.select(Math.abs(effective));
					const branch = node.branches.get(category) ?? node.branches.get("other");
					if (branch) {
						out += evaluateNodes(branch, params, locale, effective);
					}
				}
				break;
			}
		}
	}
	return out;
}

export interface CompiledIcuMessage {
	readonly format: (params?: IcuParams) => string;
	readonly variables: readonly string[];
}

function collectVariables(nodes: readonly IcuNode[], out: Set<string>): void {
	for (const node of nodes) {
		if (node.kind === "arg" || node.kind === "number") {
			out.add(node.name);
		} else if (node.kind === "plural" || node.kind === "select") {
			out.add(node.name);
			for (const branchNodes of node.branches.values()) {
				collectVariables(branchNodes, out);
			}
		}
	}
}

/**
 * Extracts all ICU argument names referenced in a message template (for CI parity checks).
 */
export function extractIcuVariables(template: string): readonly string[] {
	const nodes = parseIcuTemplate(template);
	const vars = new Set<string>();
	collectVariables(nodes, vars);
	return Array.from(vars).sort();
}

/**
 * Compiles an ICU template once for repeated fast formatting in a given BCP-47 locale.
 */
export function compileIcuMessage(
	template: string,
	locale: string = "ru-RU",
): CompiledIcuMessage {
	const resolvedLocale = locale.trim() || "ru-RU";
	const ast = parseIcuTemplate(template);
	const vars = new Set<string>();
	collectVariables(ast, vars);
	const variables = Array.from(vars).sort();

	return {
		variables,
		format: (params: IcuParams = {}) => evaluateNodes(ast, params, resolvedLocale, null),
	};
}

/**
 * Formats an ICU MessageFormat string deterministically using Intl.PluralRules.
 * If the template has malformed syntax, logs a warning and falls back to safe simple interpolation.
 */
export function formatIcuMessage(
	template: string,
	params: IcuParams = {},
	locale: string = "ru-RU",
): string {
	const resolvedLocale = locale.trim() || "ru-RU";
	try {
		const ast = parseIcuTemplate(template);
		return evaluateNodes(ast, params, resolvedLocale, null);
	} catch (err: unknown) {
		console.warn(
			`[intl/icuMessageEngine] Failed to parse ICU template "${template}":`,
			err instanceof Error ? err.message : String(err),
		);
		return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (_match, key: string) => {
			const val = params[key];
			return val === undefined ? `{${key}}` : formatParamString(val);
		});
	}
}

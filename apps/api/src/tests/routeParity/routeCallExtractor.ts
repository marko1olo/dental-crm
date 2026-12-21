/**
 * apps/api/src/tests/routeParity/routeCallExtractor.ts
 *
 * Модуль извлечения вызовов API из исходного кода фронтенда (apps/web/src).
 * Разбирает обращения к /api/... через fetch, apiFetch, ky с учетом комментариев,
 * строковых шаблонов и методов HTTP (GET/POST/PUT/PATCH/DELETE).
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

export function collectFiles(
	directory: string,
	extensions: readonly string[],
): string[] {
	const collected: string[] = [];
	for (const entry of readdirSync(directory)) {
		const full = path.join(directory, entry);
		if (statSync(full).isDirectory()) {
			if (entry === "node_modules" || entry === "dist") continue;
			collected.push(...collectFiles(full, extensions));
			continue;
		}
		if (extensions.some((extension) => entry.endsWith(extension))) {
			collected.push(full);
		}
	}
	return collected;
}

/**
 * Приведение адреса к сравнимому виду: параметры пути обезличиваются, потому что
 * `/api/patients/${id}/duplicates` и `/api/patients/:patientId/duplicates` — один
 * и тот же маршрут. Хвостовой параметр отбрасывается: по нему нельзя отличить
 * `/api/egisz/logs/:id` от несуществующего `/api/egisz/logs`.
 */
export function normalizePath(raw: string): string {
	const withoutQuery = raw.split("?")[0] ?? "";
	const withParams = withoutQuery
		.replace(/\$\{[^}]*\}/g, ":param")
		.replace(/:[A-Za-z_][A-Za-z0-9_]*/g, ":param")
		.replace(/\/+$/, "");

	const segments = withParams.split("/");
	const glued = segments.findIndex(
		(segment) => segment.includes(":param") && segment !== ":param",
	);
	return glued === -1
		? withParams
		: [
				...segments.slice(0, glued),
				segments[glued]?.replace(/:param.*$/, "") ?? "",
			]
				.filter(Boolean)
				.join("/")
				.replace(/^/, "/");
}

/**
 * Вырезание комментариев перед поиском адресов.
 * Разбор знает про кавычки всех трех видов и экранирование,
 * чтобы не повреждать содержимое шаблонных строк и URL.
 */
export function stripComments(source: string): string {
	let out = "";
	let index = 0;
	let quote: string | null = null;
	while (index < source.length) {
		const char = source[index];
		const next = source[index + 1];
		if (quote) {
			out += char;
			if (char === "\\") {
				out += next ?? "";
				index += 2;
				continue;
			}
			if (char === quote) quote = null;
			index += 1;
			continue;
		}
		if (char === '"' || char === "'" || char === "`") {
			quote = char;
			out += char;
			index += 1;
			continue;
		}
		if (char === "/" && next === "*") {
			index += 2;
			while (
				index < source.length &&
				!(source[index] === "*" && source[index + 1] === "/")
			)
				index += 1;
			index += 2;
			out += " ";
			continue;
		}
		if (char === "/" && next === "/") {
			while (index < source.length && source[index] !== "\n") index += 1;
			continue;
		}
		out += char;
		index += 1;
	}
	return out;
}

/** Разбор аргументов вызова функции в скобках. */
export function callArguments(
	source: string,
	openParen: number,
): string[] | null {
	const args: string[] = [];
	let depth = 0;
	let quote: string | null = null;
	let start = openParen + 1;
	for (let index = openParen; index < source.length; index += 1) {
		const char = source[index];
		if (quote) {
			if (char === "\\") {
				index += 1;
				continue;
			}
			if (char === quote) quote = null;
			continue;
		}
		if (char === '"' || char === "'" || char === "`") {
			quote = char;
			continue;
		}
		if (char === "(" || char === "[" || char === "{") {
			depth += 1;
			continue;
		}
		if (char === ")" || char === "]" || char === "}") {
			depth -= 1;
			if (depth === 0) {
				args.push(source.slice(start, index));
				return args;
			}
			continue;
		}
		if (char === "," && depth === 1) {
			args.push(source.slice(start, index));
			start = index + 1;
		}
	}
	return null;
}

/** Строковый литерал целиком, без подстановок с кавычками внутри. */
export function literalValue(raw: string): string | null {
	const text = raw.trim();
	const quote = text[0];
	if (quote !== '"' && quote !== "'" && quote !== "`") return null;
	if (text.length < 2 || text[text.length - 1] !== quote) return null;
	const inner = text.slice(1, -1);
	return inner.includes(quote) ? null : inner;
}

/** Метод из объектного литерала настроек `fetch`; null — утверждать нельзя. */
export function methodFromOptions(raw: string): string | null {
	const text = raw.trim();
	if (text === "") return "GET";
	if (!text.startsWith("{") || !text.endsWith("}")) return null;
	const body = text.slice(1, -1);
	if (body.includes("...")) return null;
	const entries = callArguments(`(${body})`, 0);
	if (!entries) return null;
	for (const entry of entries) {
		if (/^\s*method\s*$/.test(entry)) return null;
		if (/^\s*\[\s*["'`]method["'`]\s*\]\s*:/.test(entry)) return null;
		const match = /^\s*(?:method|"method"|'method')\s*:([\s\S]*)$/.exec(entry);
		if (!match) continue;
		const value = literalValue(match[1] ?? "");
		if (!value) return null;
		return value.trim().toUpperCase();
	}
	return "GET";
}

const PREFIX_MATCH_METHODS = new Set([
	"startsWith",
	"endsWith",
	"includes",
	"indexOf",
	"lastIndexOf",
]);

const DIRECT_URL_CALL_NAMES = new Set([
	"fetch",
	"apiFetch",
	"fetchWithHandling",
	"fetchApiJson",
	"resilientFetch",
	"cachedApiFetch",
	"cachedApiFetchResponse",
	"settingsGetUnknown",
	"settingsMutateUnknown",
	"resolveApiUrl",
	"apiPath",
	"Request",
	"EventSource",
	"open",
]);

const URL_JSX_ATTRS = new Set(["href", "src", "action", "formAction"]);

function isPrefixMatcherCallArg(node: ts.Node): boolean {
	const parent = node.parent;
	if (!parent || !ts.isCallExpression(parent)) return false;
	if (!parent.arguments.includes(node as ts.Expression)) return false;
	const expr = parent.expression;
	if (ts.isPropertyAccessExpression(expr) && PREFIX_MATCH_METHODS.has(expr.name.text)) {
		return true;
	}
	return false;
}

function isDirectNetworkUrlUsage(node: ts.Node): boolean {
	let current: ts.Node = node;
	while (current.parent) {
		const parent = current.parent;
		if (ts.isCallExpression(parent) && parent.arguments.includes(current as ts.Expression)) {
			const callee = parent.expression;
			const calleeText = ts.isIdentifier(callee)
				? callee.text
				: ts.isPropertyAccessExpression(callee)
					? callee.name.text
					: "";
			if (DIRECT_URL_CALL_NAMES.has(calleeText)) {
				return true;
			}
			return false;
		}
		if (ts.isNewExpression(parent) && parent.arguments?.includes(current as ts.Expression)) {
			const exprText = ts.isIdentifier(parent.expression) ? parent.expression.text : "";
			return DIRECT_URL_CALL_NAMES.has(exprText);
		}
		if (ts.isJsxAttribute(parent) && ts.isIdentifier(parent.name) && URL_JSX_ATTRS.has(parent.name.text)) {
			return true;
		}
		if (
			ts.isParenthesizedExpression(parent) ||
			ts.isAsExpression(parent) ||
			ts.isTypeAssertionExpression(parent) ||
			ts.isConditionalExpression(parent) ||
			ts.isBinaryExpression(parent)
		) {
			current = parent;
			continue;
		}
		break;
	}
	return false;
}

export function extractWebApiLiteralsFromSource(file: string, source: string): string[] {
	const found: string[] = [];
	const scriptKind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
	const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, scriptKind);
	const literalPattern = /^\/api\/[^\s"'`]*/;

	const recordCandidate = (raw: string, node: ts.Node): void => {
		const matched = literalPattern.exec(raw);
		if (!matched) return;
		const candidate = matched[0];
		if (isPrefixMatcherCallArg(node)) return;
		if (candidate.endsWith("/") && !isDirectNetworkUrlUsage(node)) return;
		found.push(candidate);
	};

	const visit = (node: ts.Node): void => {
		if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
			recordCandidate(node.text, node);
		} else if (ts.isTemplateExpression(node)) {
			const trimmedHead = node.head.text.trimStart();
			if (/^https?:\/\//i.test(trimmedHead)) {
				// External host template (e.g. local POS daemon http://${hostIp}:${port}/api/sberpos/...), not relative DENTE API.
			} else if (node.head.text.startsWith("/api/")) {
				let assembled = node.head.text;
				for (const span of node.templateSpans) {
					assembled += `\${}${span.literal.text}`;
				}
				recordCandidate(assembled, node);
			} else {
				for (let idx = 0; idx < node.templateSpans.length; idx += 1) {
					const span = node.templateSpans[idx];
					if (!span) continue;
					const apiOffset = span.literal.text.indexOf("/api/");
					if (apiOffset !== -1) {
						let assembled = span.literal.text.slice(apiOffset);
						for (let j = idx + 1; j < node.templateSpans.length; j += 1) {
							const nextSpan = node.templateSpans[j];
							if (nextSpan) {
								assembled += `\${}${nextSpan.literal.text}`;
							}
						}
						recordCandidate(assembled, node);
						break;
					}
				}
			}
		}
		ts.forEachChild(node, visit);
	};
	ts.forEachChild(parsed, visit);
	return found;
}

/** Адреса, которые зовёт интерфейс (только пути). */
export function webCalls(webSrc: string): Map<string, string[]> {
	const calls = new Map<string, string[]>();

	for (const file of collectFiles(webSrc, [".ts", ".tsx"])) {
		if (
			file.includes(`${path.sep}tests${path.sep}`) ||
			file.endsWith(".test.ts") ||
			file.endsWith(".test.tsx")
		)
			continue;
		const rawSource = readFileSync(file, "utf8");
		// Быстрый отсев: 85%+ файлов фронта не содержат строковых литералов `/api/`.
		if (!rawSource.includes("/api/")) continue;
		for (const raw of extractWebApiLiteralsFromSource(file, rawSource)) {
			const normalized = normalizePath(raw);
			if (!normalized.startsWith("/api/")) continue;
			if (normalized.includes("${") || normalized.includes("...")) continue;
			const where = calls.get(normalized) ?? [];
			where.push(path.relative(webSrc, file));
			calls.set(normalized, where);
		}
	}
	return calls;
}

/** Пары «метод + адрес», которые зовёт интерфейс, и файлы вызывающих. */
export function webCallsWithMethod(webSrc: string): Map<string, string[]> {
	const calls = new Map<string, string[]>();

	for (const file of collectFiles(webSrc, [".ts", ".tsx"])) {
		if (
			file.includes(`${path.sep}tests${path.sep}`) ||
			file.endsWith(".test.ts") ||
			file.endsWith(".test.tsx")
		)
			continue;
		const rawSource = readFileSync(file, "utf8");
		// Быстрый отсев перед полным лексическим разбором комментариев.
		if (!rawSource.includes("/api/") || !rawSource.includes("fetch")) continue;
		const source = stripComments(rawSource);
		for (const match of source.matchAll(/\bfetch\s*\(/g)) {
			const openParen = source.indexOf("(", match.index);
			if (openParen === -1) continue;
			const args = callArguments(source, openParen);
			if (!args || args.length === 0) continue;
			const raw = literalValue(args[0] ?? "");
			if (!raw?.startsWith("/api/")) continue;
			const normalized = normalizePath(raw);
			if (
				!normalized.startsWith("/api/") ||
				normalized.includes("${") ||
				normalized.includes("...")
			)
				continue;
			const method = methodFromOptions(args.length > 1 ? (args[1] ?? "") : "");
			if (!method) continue;
			const key = `${method} ${normalized}`;
			const where = calls.get(key) ?? [];
			where.push(path.relative(webSrc, file));
			calls.set(key, where);
		}
	}
	return calls;
}

/**
 * @file apps/api/src/ai/harness/resilience/argumentRepairAndValidator.ts
 * @description Tool-call argument repair state machine, strict Zod rejection formatting,
 * Damerau-Levenshtein tool name suggestions, and retryability classification.
 *
 * Open-source design references:
 * - State-machine JSON repair approach inspired by `josdejong/jsonrepair` (MIT License).
 *   Zero-dependency implementation using character-level scanning without `eval` or `new Function`.
 *   Recommendation for L1 follow-up: installing `jsonrepair` (~15 KB, MIT, zero-dep) via npm
 *   can cover exotic cases (string concatenation, JSONP wrappers, deeply corrupted escapes).
 * - Tool-call rejection contract (`UNKNOWN_TOOL`, `MALFORMED_TOOL_ARGUMENTS`, `INVALID_TOOL_ARGS`)
 *   inspired by `anomalyco/opencode` (MIT License) issue analysis (#18108, #25789, #47830).
 */

import type { ZodError, ZodIssue, ZodTypeAny } from "zod";

export type ToolErrorCode =
	| "UNKNOWN_TOOL"
	| "MALFORMED_TOOL_ARGUMENTS"
	| "INVALID_TOOL_ARGS"
	| "FORBIDDEN_ROLE"
	| "DESKTOP_DENIED"
	| "TAINT_LOCKED"
	| "BUDGET_EXCEEDED"
	| "DUPLICATE_MUTATION_BLOCKED"
	| "DOOM_LOOP_BREAKER"
	| "ABORTED"
	| "SKIPPED"
	| "HOOK_BLOCKED"
	| "CONFLICT"
	| "NOT_FOUND"
	| "VALIDATION_FAILED"
	| "TIMEOUT"
	| "UPSTREAM_UNAVAILABLE"
	| "MALFORMED_NATIVE_TOOL_CALL"
	| "TOOL_EXECUTION_FAILED";

export interface JsonRepairResult {
	readonly repaired: string;
	readonly wasRepaired: boolean;
	readonly repairs: readonly string[];
	readonly parsed?: unknown;
	readonly error?: string | undefined;
}

export interface CompactValidationIssue {
	readonly field: string;
	readonly expected: string;
	readonly received: string;
	readonly allowedValues?: readonly string[] | undefined;
}

export interface ToolRejectionPayload {
	readonly ok: false;
	readonly code: ToolErrorCode;
	readonly tool: string;
	readonly error: string;
	readonly retryable: boolean;
	readonly retryHint: string;
	readonly didYouMean?: readonly string[] | undefined;
	readonly rawPreview?: string | undefined;
	readonly issues?: readonly CompactValidationIssue[] | undefined;
	readonly actionSignature?: string | undefined;
}

export interface ValidateToolCallParams {
	readonly toolName: string;
	readonly rawArguments: unknown;
	readonly knownTools?: readonly string[] | undefined;
	readonly schema?: ZodTypeAny | undefined;
	readonly crmActionSignatures?: Readonly<Record<string, string>> | undefined;
	readonly expectObject?: boolean | undefined;
	readonly maxPreviewChars?: number | undefined;
	readonly maxIssues?: number | undefined;
	readonly maxSuggestions?: number | undefined;
}

export type ValidateToolCallOutcome =
	| {
			readonly ok: true;
			readonly toolName: string;
			readonly args: Record<string, unknown>;
			readonly rawValue: unknown;
			readonly wasRepaired: boolean;
			readonly repairs: readonly string[];
	  }
	| {
			readonly ok: false;
			readonly rejection: ToolRejectionPayload;
	  };

const NON_RETRYABLE_CODES: ReadonlySet<ToolErrorCode> = new Set<ToolErrorCode>([
	"FORBIDDEN_ROLE",
	"DESKTOP_DENIED",
	"TAINT_LOCKED",
	"BUDGET_EXCEEDED",
	"DUPLICATE_MUTATION_BLOCKED",
	"DOOM_LOOP_BREAKER",
	"HOOK_BLOCKED",
	"ABORTED",
	"SKIPPED",
]);

const DEFAULT_PREVIEW_CHARS = 160;
const DEFAULT_MAX_ISSUES = 5;
const DEFAULT_MAX_SUGGESTIONS = 3;
const MAX_ALLOWED_VALUES_DISPLAY = 8;

function isWhitespace(ch: string): boolean {
	return ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f" || ch === "\v";
}

function isIdentStart(ch: string): boolean {
	const code = ch.charCodeAt(0);
	return (
		(code >= 65 && code <= 90) ||
		(code >= 97 && code <= 122) ||
		ch === "_" ||
		ch === "$"
	);
}

function isIdentPart(ch: string): boolean {
	const code = ch.charCodeAt(0);
	return isIdentStart(ch) || (code >= 48 && code <= 57);
}

function isQuoteChar(ch: string): boolean {
	return ch === '"' || ch === "'" || ch === "\u201c" || ch === "\u201d" || ch === "\u2018" || ch === "\u2019";
}

function recordRepair(repairs: string[], repairSet: Set<string>, label: string): void {
	if (!repairSet.has(label)) {
		repairSet.add(label);
		repairs.push(label);
	}
}

function extractLeadingFenceAndWrapper(
	raw: string,
	repairs: string[],
	repairSet: Set<string>,
): string {
	let text = raw.replace(/^\uFEFF/, "").trim();
	if (text.startsWith("```")) {
		const newlineIdx = text.indexOf("\n");
		if (newlineIdx !== -1) {
			text = text.slice(newlineIdx + 1);
		} else {
			text = text.replace(/^```[a-zA-Z0-9_-]*/, "");
		}
		const closingFence = text.lastIndexOf("```");
		if (closingFence !== -1) {
			text = text.slice(0, closingFence);
		}
		text = text.trim();
		recordRepair(repairs, repairSet, "stripped_markdown_fence");
	}

	if (text.length > 0 && text[0] !== "{" && text[0] !== "[") {
		const objIdx = text.indexOf("{");
		const arrIdx = text.indexOf("[");
		let firstJsonIdx = -1;
		if (objIdx !== -1 && arrIdx !== -1) {
			firstJsonIdx = Math.min(objIdx, arrIdx);
		} else if (objIdx !== -1) {
			firstJsonIdx = objIdx;
		} else if (arrIdx !== -1) {
			firstJsonIdx = arrIdx;
		}
		if (firstJsonIdx > 0) {
			text = text.slice(firstJsonIdx).trim();
			recordRepair(repairs, repairSet, "stripped_leading_text");
		}
	}

	return text;
}

function findNextNonWhitespace(text: string, start: number): string {
	let i = start;
	while (i < text.length && isWhitespace(text[i] ?? "")) {
		i++;
	}
	return text[i] ?? "";
}

function peekNextSignificantCharAfterQuote(text: string, quoteIdx: number): string {
	let i = quoteIdx + 1;
	while (i < text.length) {
		const ch = text[i] ?? "";
		if (isWhitespace(ch)) {
			i++;
			continue;
		}
		if (ch === "/" && text[i + 1] === "/") {
			const nl = text.indexOf("\n", i + 2);
			if (nl === -1) return "";
			i = nl + 1;
			continue;
		}
		return ch;
	}
	return "";
}

function isObjectKeyContext(stack: readonly ("{" | "[")[], expectKeyInObject: readonly boolean[]): boolean {
	if (stack.length === 0 || expectKeyInObject.length === 0) return false;
	return stack[stack.length - 1] === "{" && expectKeyInObject[expectKeyInObject.length - 1] === true;
}

function scanAndRepairStringLiteral(
	text: string,
	startIdx: number,
	isKey: boolean,
	repairs: string[],
	repairSet: Set<string>,
): { out: string; nextIdx: number; unclosed: boolean } {
	const openQuote = text[startIdx] ?? '"';
	const isSmartOrSingle = openQuote !== '"';
	if (isSmartOrSingle) {
		recordRepair(repairs, repairSet, "normalized_quotes");
	}

	const expectedClose =
		openQuote === "\u201c" ? "\u201d" : openQuote === "\u2018" ? "\u2019" : openQuote;

	let out = '"';
	let i = startIdx + 1;

	while (i < text.length) {
		const ch = text[i] ?? "";

		if (ch === "\\") {
			const next = text[i + 1];
			if (next === undefined) {
				recordRepair(repairs, repairSet, "closed_truncated_string");
				return { out: `${out}"`, nextIdx: text.length, unclosed: true };
			}
			if (next === "'") {
				out += "'";
				recordRepair(repairs, repairSet, "normalized_escape");
			} else if (
				next === '"' ||
				next === "\\" ||
				next === "/" ||
				next === "b" ||
				next === "f" ||
				next === "n" ||
				next === "r" ||
				next === "t" ||
				next === "u"
			) {
				out += `\\${next}`;
			} else {
				out += `\\\\${next}`;
				recordRepair(repairs, repairSet, "escaped_invalid_backslash");
			}
			i += 2;
			continue;
		}

		if (ch === expectedClose || (isSmartOrSingle && ch === openQuote)) {
			const after = peekNextSignificantCharAfterQuote(text, i);
			const looksLikeTerminator = isKey
				? after === ":" || after === "" || after === "}"
				: after === "" || after === "," || after === "}" || after === "]" || after === ":";

			if (looksLikeTerminator || openQuote === "\u201d" || openQuote === "\u201c" || openQuote === "\u2018" || openQuote === "\u2019") {
				out += '"';
				return { out, nextIdx: i + 1, unclosed: false };
			}

			out += openQuote === "'" && ch === "'" ? "'" : '\\"';
			recordRepair(repairs, repairSet, "escaped_inner_quote");
			i++;
			continue;
		}

		if (ch === '"' && isSmartOrSingle) {
			out += '\\"';
			recordRepair(repairs, repairSet, "escaped_inner_quote");
			i++;
			continue;
		}

		if (ch === "\n") {
			out += "\\n";
			recordRepair(repairs, repairSet, "escaped_control_chars");
			i++;
			continue;
		}
		if (ch === "\r") {
			out += "\\r";
			recordRepair(repairs, repairSet, "escaped_control_chars");
			i++;
			continue;
		}
		if (ch === "\t") {
			out += "\\t";
			recordRepair(repairs, repairSet, "escaped_control_chars");
			i++;
			continue;
		}

		const code = ch.charCodeAt(0);
		if (code < 0x20) {
			out += `\\u${code.toString(16).padStart(4, "0")}`;
			recordRepair(repairs, repairSet, "escaped_control_chars");
			i++;
			continue;
		}

		out += ch;
		i++;
	}

	recordRepair(repairs, repairSet, "closed_truncated_string");
	return { out: `${out}"`, nextIdx: text.length, unclosed: true };
}

const CRITICAL_NUMERIC_KEY_RE = /(?:kopecks|amount|price|cost|sum|total|debt|discount|percent|qty|quantity|count|tooth|teeth|dose|dosage|age|balance|salary|bonus|fine|rental)$/i;

function isTruncatedMidNumber(rawTrimmed: string): boolean {
	// Input ends directly on a numeric token character (digit, decimal point, sign, or exponent)
	// without a trailing delimiter (comma, closing brace/bracket, or whitespace).
	return /[:\[,\s]-?\d+(?:\.\d*)?(?:[eE][+-]?\d*)?$/.test(rawTrimmed) || /[:\[,\s]-$/.test(rawTrimmed);
}

function hasOpenCriticalNumericField(rawTrimmed: string): boolean {
	const match = /"([^"]+)"\s*:\s*-?\d+(?:\.\d*)?(?:[eE][+-]?\d*)?\s*$/.exec(rawTrimmed);
	if (!match) return false;
	const key = match[1] ?? "";
	return CRITICAL_NUMERIC_KEY_RE.test(key);
}

function runStateMachineRepair(
	input: string,
	repairs: string[],
	repairSet: Set<string>,
): { repaired: string; hasUnsupportedLiteral: boolean; truncatedCriticalNumber: boolean } {
	let out = "";
	const stack: ("{" | "[")[] = [];
	const expectKeyStack: boolean[] = [];
	let i = 0;
	let rootClosed = false;
	let hasUnsupportedLiteral = false;

	while (i < input.length) {
		const ch = input[i] ?? "";

		if (rootClosed && stack.length === 0) {
			const rest = input.slice(i).trim();
			if (rest.length > 0) {
				recordRepair(repairs, repairSet, "stripped_trailing_text");
			}
			break;
		}

		if (isWhitespace(ch)) {
			out += ch;
			i++;
			continue;
		}

		// Single-line and block comments outside strings
		if (ch === "/" && input[i + 1] === "/") {
			const nl = input.indexOf("\n", i + 2);
			i = nl === -1 ? input.length : nl + 1;
			recordRepair(repairs, repairSet, "removed_comment");
			continue;
		}
		if (ch === "/" && input[i + 1] === "*") {
			const endComment = input.indexOf("*/", i + 2);
			i = endComment === -1 ? input.length : endComment + 2;
			recordRepair(repairs, repairSet, "removed_comment");
			continue;
		}

		if (isQuoteChar(ch)) {
			const isKey = isObjectKeyContext(stack, expectKeyStack);
			const scanned = scanAndRepairStringLiteral(input, i, isKey, repairs, repairSet);
			out += scanned.out;
			i = scanned.nextIdx;
			continue;
		}

		if (ch === "{") {
			stack.push("{");
			expectKeyStack.push(true);
			out += "{";
			i++;
			continue;
		}

		if (ch === "[") {
			stack.push("[");
			expectKeyStack.push(false);
			out += "[";
			i++;
			continue;
		}

		if (ch === ":") {
			if (expectKeyStack.length > 0 && stack[stack.length - 1] === "{") {
				expectKeyStack[expectKeyStack.length - 1] = false;
			}
			out += ":";
			i++;
			continue;
		}

		if (ch === ",") {
			const nextChar = findNextNonWhitespace(input, i + 1);
			if (nextChar === "}" || nextChar === "]" || nextChar === "") {
				recordRepair(repairs, repairSet, "removed_trailing_comma");
				i++;
				continue;
			}
			if (expectKeyStack.length > 0 && stack[stack.length - 1] === "{") {
				expectKeyStack[expectKeyStack.length - 1] = true;
			}
			out += ",";
			i++;
			continue;
		}

		if (ch === "}" || ch === "]") {
			const expectedOpen = ch === "}" ? "{" : "[";
			if (stack.length > 0 && stack[stack.length - 1] === expectedOpen) {
				stack.pop();
				expectKeyStack.pop();
				out += ch;
				if (stack.length === 0) rootClosed = true;
			} else if (stack.length === 0) {
				recordRepair(repairs, repairSet, "removed_extra_closing_bracket");
			} else {
				const popped = stack.pop();
				expectKeyStack.pop();
				out += popped === "{" ? "}" : "]";
				recordRepair(repairs, repairSet, "fixed_mismatched_bracket");
				if (stack.length === 0) rootClosed = true;
			}
			i++;
			continue;
		}

		if (isIdentStart(ch)) {
			let j = i + 1;
			while (j < input.length && isIdentPart(input[j] ?? "")) {
				j++;
			}
			const word = input.slice(i, j);
			const nextChar = findNextNonWhitespace(input, j);

			if (isObjectKeyContext(stack, expectKeyStack) && nextChar === ":") {
				out += `"${word}"`;
				recordRepair(repairs, repairSet, "quoted_object_key");
				i = j;
				continue;
			}

			if (word === "True") {
				out += "true";
				recordRepair(repairs, repairSet, "normalized_python_literal");
				i = j;
				continue;
			}
			if (word === "False") {
				out += "false";
				recordRepair(repairs, repairSet, "normalized_python_literal");
				i = j;
				continue;
			}
			if (word === "None" || word === "undefined") {
				out += "null";
				recordRepair(repairs, repairSet, "normalized_python_literal");
				i = j;
				continue;
			}
			if (word === "NaN" || word === "Infinity") {
				hasUnsupportedLiteral = true;
				out += word;
				i = j;
				continue;
			}
			out += word;
			i = j;
			continue;
		}

		out += ch;
		i++;
	}

	// Trim trailing whitespace and trailing commas before auto-closing truncated brackets
	let truncatedCriticalNumber = false;
	if (stack.length > 0) {
		const trimmedEnd = out.trimEnd();
		if (isTruncatedMidNumber(out) || hasOpenCriticalNumericField(trimmedEnd)) {
			// MINE-1 guard: NEVER silently close a truncated numeric value (e.g. `{"amountKopecks": 1500`
			// cut mid-number instead of `150000`). Force explicit MALFORMED_TOOL_ARGUMENTS rejection.
			truncatedCriticalNumber = true;
		} else {
			if (trimmedEnd.endsWith(",")) {
				out = trimmedEnd.slice(0, -1);
				recordRepair(repairs, repairSet, "removed_trailing_comma");
			}
			// Never invent missing values after a dangling ':' (e.g. '{"patientId":')
			if (!out.trimEnd().endsWith(":")) {
				while (stack.length > 0) {
					const open = stack.pop();
					out += open === "{" ? "}" : "]";
				}
				recordRepair(repairs, repairSet, "closed_truncated_brackets");
			}
		}
	}

	return { repaired: out.trim(), hasUnsupportedLiteral, truncatedCriticalNumber };
}

/**
 * Attempts deterministic, semantic-preserving repair of malformed JSON produced by an LLM.
 * Never invents `{}` on failure and rejects unsupported JS numeric literals like `NaN`/`Infinity`.
 */
export function repairJsonString(raw: string): JsonRepairResult {
	if (typeof raw !== "string") {
		return {
			repaired: "",
			wasRepaired: false,
			repairs: [],
			error: "Аргументы должны быть JSON-строкой.",
		};
	}

	const trimmed = raw.trim();
	if (trimmed.length === 0) {
		return {
			repaired: "",
			wasRepaired: false,
			repairs: [],
			error: "Получена пустая строка вместо JSON-объекта аргументов.",
		};
	}

	const repairs: string[] = [];
	const repairSet = new Set<string>();
	const unwrapped = extractLeadingFenceAndWrapper(trimmed, repairs, repairSet);
	if (unwrapped.length === 0) {
		return {
			repaired: trimmed,
			wasRepaired: false,
			repairs,
			error: "После снятия обёртки JSON-объект не найден.",
		};
	}

	try {
		const directParsed: unknown = JSON.parse(unwrapped);
		return {
			repaired: unwrapped,
			wasRepaired: repairs.length > 0,
			repairs,
			parsed: directParsed,
		};
	} catch (directErr: unknown) {
		const directMessage = directErr instanceof Error ? directErr.message : String(directErr);
		// Reject obvious non-JSON text immediately without fabricating structures
		if (!unwrapped.startsWith("{") && !unwrapped.startsWith("[")) {
			return {
				repaired: trimmed,
				wasRepaired: false,
				repairs,
				error: `Не удалось разобрать JSON: ${directMessage}`,
			};
		}
	}

	const machine = runStateMachineRepair(unwrapped, repairs, repairSet);
	if (machine.truncatedCriticalNumber) {
		return {
			repaired: trimmed,
			wasRepaired: false,
			repairs,
			error: "Аргументы обрезаны посреди числового значения — автодозакрытие отклонено, чтобы не исказить сумму или параметр.",
		};
	}
	if (machine.hasUnsupportedLiteral) {
		return {
			repaired: trimmed,
			wasRepaired: false,
			repairs,
			error: "Обнаружены недопустимые числовые литералы (NaN/Infinity).",
		};
	}

	try {
		const parsed: unknown = JSON.parse(machine.repaired);
		return {
			repaired: machine.repaired,
			wasRepaired: true,
			repairs,
			parsed,
		};
	} catch (repairErr: unknown) {
		const errMsg = repairErr instanceof Error ? repairErr.message : String(repairErr);
		return {
			repaired: trimmed,
			wasRepaired: false,
			repairs,
			error: `Не удалось восстановить структуру аргументов: ${errMsg}`,
		};
	}
}

/**
 * Optimal String Alignment (restricted Damerau-Levenshtein) distance.
 * Accounts for insertions, deletions, substitutions, and adjacent transpositions.
 */
export function damerauLevenshteinDistance(a: string, b: string): number {
	const left = a.toLowerCase();
	const right = b.toLowerCase();
	const m = left.length;
	const n = right.length;
	if (m === 0) return n;
	if (n === 0) return m;

	const matrix: number[][] = Array.from({ length: m + 1 }, () =>
		Array.from({ length: n + 1 }, () => 0),
	);

	for (let i = 0; i <= m; i++) {
		const row = matrix[i];
		if (row) row[0] = i;
	}
	for (let j = 0; j <= n; j++) {
		const firstRow = matrix[0];
		if (firstRow) firstRow[j] = j;
	}

	for (let i = 1; i <= m; i++) {
		const row = matrix[i];
		const prevRow = matrix[i - 1];
		const prevPrevRow = i > 1 ? matrix[i - 2] : undefined;
		if (!row || !prevRow) continue;

		for (let j = 1; j <= n; j++) {
			const cost = left[i - 1] === right[j - 1] ? 0 : 1;
			const deletion = (prevRow[j] ?? 0) + 1;
			const insertion = (row[j - 1] ?? 0) + 1;
			const substitution = (prevRow[j - 1] ?? 0) + cost;
			let best = Math.min(deletion, insertion, substitution);

			if (
				i > 1 &&
				j > 1 &&
				prevPrevRow &&
				left[i - 1] === right[j - 2] &&
				left[i - 2] === right[j - 1]
			) {
				const transposition = (prevPrevRow[j - 2] ?? 0) + 1;
				if (transposition < best) {
					best = transposition;
				}
			}
			row[j] = best;
		}
	}

	return matrix[m]?.[n] ?? Math.max(m, n);
}

function tokenizeToolName(name: string): string[] {
	return name
		.replace(/([a-z0-9])([A-Z])/g, "$1_$2")
		.toLowerCase()
		.split(/[_\-.\s]+/)
		.filter((token) => token.length > 0);
}

/**
 * Returns top-N closest registered tool names using Damerau-Levenshtein distance
 * combined with token overlap and prefix/substring affinity.
 */
export function findDidYouMeanTools(
	requested: string,
	knownTools: readonly string[],
	maxSuggestions = DEFAULT_MAX_SUGGESTIONS,
): string[] {
	const cleanReq = requested.trim().toLowerCase();
	if (!cleanReq || knownTools.length === 0 || maxSuggestions <= 0) {
		return [];
	}

	const reqTokens = new Set(tokenizeToolName(cleanReq));
	const scored: Array<{ name: string; score: number }> = [];

	for (const candidate of knownTools) {
		const cleanCand = candidate.trim().toLowerCase();
		if (!cleanCand || cleanCand === cleanReq) continue;

		const dist = damerauLevenshteinDistance(cleanReq, cleanCand);
		const maxLen = Math.max(cleanReq.length, cleanCand.length);
		const editSimilarity = maxLen > 0 ? 1 - dist / maxLen : 0;

		const candTokens = tokenizeToolName(cleanCand);
		let sharedTokens = 0;
		for (const token of candTokens) {
			if (reqTokens.has(token)) sharedTokens++;
		}
		const denom = Math.max(reqTokens.size, candTokens.length, 1);
		const tokenSimilarity = sharedTokens / denom;

		const substringBonus =
			cleanCand.includes(cleanReq) || cleanReq.includes(cleanCand) ? 0.2 : 0;

		const score = editSimilarity * 0.5 + tokenSimilarity * 0.35 + substringBonus;
		if (score >= 0.25 || sharedTokens > 0) {
			scored.push({ name: candidate, score });
		}
	}

	scored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
	return scored.slice(0, maxSuggestions).map((entry) => entry.name);
}

/**
 * Produces a short, single-line preview free of stack traces and obvious PII (152-FZ).
 */
export function redactPreviewPii(raw: string, maxChars = DEFAULT_PREVIEW_CHARS): string {
	const withoutStack = raw.split(/\r?\n\s*at\s+/)[0] ?? raw;
	const singleLine = withoutStack.replace(/\s+/g, " ").trim();
	const masked = singleLine
		// Email
		.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]")
		// SNILS: 123-456-789 00
		.replace(/\b\d{3}[-\s]\d{3}[-\s]\d{3}[-\s]\d{2}\b/g, "[снилс]")
		// Russian phones: +7 / 8 + 10 digits with separators
		.replace(/(?:\+7|8)[\s()-]*\d{3}[\s()-]*\d{3}[\s-]*\d{2}[\s-]*\d{2}/g, "[телефон]")
		// Passport series + number: 4512 123456
		.replace(/\b\d{2}\s?\d{2}\s+\d{6}\b/g, "[паспорт]")
		// Any remaining long digit sequence (>= 10 digits)
		.replace(/\b\d{10,}\b/g, "[номер]");

	if (masked.length <= maxChars) {
		return masked;
	}
	return `${masked.slice(0, Math.max(1, maxChars - 1))}…`;
}

/**
 * Classifies a tool error code or HTTP status into retryable vs non-retryable
 * with clean Russian clinical guidance free of dev jargon.
 */
export function classifyToolError(
	codeOrStatus: string | number,
	context?: { readonly tool?: string | undefined; readonly message?: string | undefined },
): { readonly code: ToolErrorCode; readonly retryable: boolean; readonly retryHint: string } {
	let code: ToolErrorCode = "TOOL_EXECUTION_FAILED";

	if (typeof codeOrStatus === "number") {
		if (codeOrStatus === 403 || codeOrStatus === 401) code = "FORBIDDEN_ROLE";
		else if (codeOrStatus === 402) code = "BUDGET_EXCEEDED";
		else if (codeOrStatus === 404) code = "NOT_FOUND";
		else if (codeOrStatus === 408 || codeOrStatus === 504) code = "TIMEOUT";
		else if (codeOrStatus === 409) code = "CONFLICT";
		else if (codeOrStatus === 422 || codeOrStatus === 400) code = "VALIDATION_FAILED";
		else if (codeOrStatus === 429 || codeOrStatus >= 500) code = "UPSTREAM_UNAVAILABLE";
	} else {
		const normalized = codeOrStatus.trim().toUpperCase();
		if (normalized === "UNKNOWN_TOOL") code = "UNKNOWN_TOOL";
		else if (normalized === "MALFORMED_TOOL_ARGUMENTS") code = "MALFORMED_TOOL_ARGUMENTS";
		else if (normalized === "INVALID_TOOL_ARGS") code = "INVALID_TOOL_ARGS";
		else if (normalized === "FORBIDDEN_ROLE" || normalized === "FORBIDDEN" || normalized === "403") {
			code = "FORBIDDEN_ROLE";
		} else if (normalized === "DESKTOP_DENIED") code = "DESKTOP_DENIED";
		else if (normalized === "TAINT_LOCKED") code = "TAINT_LOCKED";
		else if (normalized === "BUDGET_EXCEEDED" || normalized === "QUOTA_EXCEEDED" || normalized === "402") {
			code = "BUDGET_EXCEEDED";
		} else if (normalized === "DUPLICATE_MUTATION_BLOCKED") code = "DUPLICATE_MUTATION_BLOCKED";
		else if (normalized === "DOOM_LOOP_BREAKER") code = "DOOM_LOOP_BREAKER";
		else if (normalized === "ABORTED") code = "ABORTED";
		else if (normalized === "SKIPPED") code = "SKIPPED";
		else if (normalized === "HOOK_BLOCKED") code = "HOOK_BLOCKED";
		else if (normalized === "CONFLICT" || normalized === "409") code = "CONFLICT";
		else if (normalized === "NOT_FOUND" || normalized === "404") code = "NOT_FOUND";
		else if (normalized === "VALIDATION_FAILED" || normalized === "422" || normalized === "400") {
			code = "VALIDATION_FAILED";
		} else if (normalized === "TIMEOUT" || normalized === "408" || normalized === "504") {
			code = "TIMEOUT";
		} else if (normalized === "UPSTREAM_UNAVAILABLE" || normalized === "429" || normalized === "503") {
			code = "UPSTREAM_UNAVAILABLE";
		} else if (normalized === "MALFORMED_NATIVE_TOOL_CALL") {
			code = "MALFORMED_NATIVE_TOOL_CALL";
		}
	}

	const retryable = !NON_RETRYABLE_CODES.has(code);
	const toolLabel = context?.tool ? `«${context.tool}»` : "действия";

	const hints: Readonly<Record<ToolErrorCode, string>> = {
		UNKNOWN_TOOL: "Выбери зарегистрированный инструмент из списка подсказок или найди редкое действие через crm_discover.",
		MALFORMED_TOOL_ARGUMENTS: `Передай корректный JSON-объект аргументов для ${toolLabel} строго по схеме.`,
		INVALID_TOOL_ARGS: `Исправь указанные поля для ${toolLabel} и повтори вызов один раз.`,
		FORBIDDEN_ROLE: "Не хватает прав роли для этой операции. Не повторяй вызов — объясни ограничение врачу.",
		DESKTOP_DENIED: "Операция доступна только на рабочем компьютере клиники. Не повторяй вызов в браузере или на телефоне.",
		TAINT_LOCKED: "Изменение заблокировано после чтения внешних данных. Не повторяй вызов — попроси врача подтвердить вручную.",
		BUDGET_EXCEEDED: "Лимит шагов или бюджета на текущий запрос исчерпан. Останови цепочку и покажи текущий итог.",
		DUPLICATE_MUTATION_BLOCKED: "Такое изменение уже прошло успешно в текущем ходе. Не дублируй запись.",
		DOOM_LOOP_BREAKER: "Повторные однотипные попытки остановлены. Объясни врачу, что именно мешает, и предложи другой шаг.",
		ABORTED: "Вызов прерван до завершения. Продолжать цепочку не нужно.",
		SKIPPED: "Вызов пропущен после остановки предыдущего шага.",
		HOOK_BLOCKED: "Действие остановило правило клиники. Не повторяй его без изменения условий.",
		CONFLICT: "Данные изменились или время уже заняли. Обнови сведения и предложи свободный вариант.",
		NOT_FOUND: "Запись не найдена. Проверь идентификатор или уточни поиск.",
		VALIDATION_FAILED: "Исправь неверные поля по подсказке и повтори один раз.",
		TIMEOUT: "Ответ не успел прийти. Попробуй сузить запрос или повторить позже.",
		UPSTREAM_UNAVAILABLE: "Сервис временно не отвечает. Подожди немного или перейди к ручному действию.",
		MALFORMED_NATIVE_TOOL_CALL: "Не отправляй сырые теги вызова в обычный текст. Используй штатный вызов инструмента один раз.",
		TOOL_EXECUTION_FAILED: "Попробуй изменить параметры запроса или сообщи врачу, что шаг не сработал.",
	};

	return {
		code,
		retryable,
		retryHint: hints[code],
	};
}

function summarizeIssue(issue: ZodIssue): CompactValidationIssue {
	const field = issue.path.length > 0 ? issue.path.join(".") : "(корень)";
	let expected = "корректное значение";
	let received = "недопустимое значение";
	let allowedValues: readonly string[] | undefined = undefined;

	switch (issue.code) {
		case "invalid_type":
			expected = issue.expected;
			received = issue.received;
			break;
		case "invalid_enum_value": {
			const opts = issue.options.slice(0, MAX_ALLOWED_VALUES_DISPLAY).map(String);
			expected = "одно из допустимых значений";
			received = typeof issue.received === "string" || typeof issue.received === "number"
				? String(issue.received)
				: typeof issue.received;
			allowedValues = opts;
			break;
		}
		case "invalid_literal":
			expected = String(issue.expected);
			received = String(issue.received);
			allowedValues = [String(issue.expected)];
			break;
		case "unrecognized_keys":
			expected = "только поля схемы (без лишних ключей)";
			received = issue.keys.slice(0, 5).join(", ");
			break;
		case "too_small":
			expected = `не меньше ${String(issue.minimum)}`;
			received = "значение меньше лимита";
			break;
		case "too_big":
			expected = `не больше ${String(issue.maximum)}`;
			received = "значение больше лимита";
			break;
		case "invalid_string":
			expected = `строка формата ${String(issue.validation)}`;
			received = "неверный формат строки";
			break;
		default:
			expected = issue.message;
			received = issue.code;
			break;
	}

	return {
		field,
		expected,
		received,
		...(allowedValues !== undefined ? { allowedValues } : {}),
	};
}

/**
 * Compacts a Zod validation error into at most `maxIssues` structured records without stack traces.
 */
export function formatZodIssues(
	error: ZodError,
	maxIssues = DEFAULT_MAX_ISSUES,
): CompactValidationIssue[] {
	return error.issues.slice(0, Math.max(1, maxIssues)).map(summarizeIssue);
}

function resolveCrmActionSignature(
	toolName: string,
	rawValue: unknown,
	crmActionSignatures?: Readonly<Record<string, string>>,
): string | undefined {
	if (toolName !== "crm_call" || !crmActionSignatures) return undefined;
	if (!rawValue || typeof rawValue !== "object" || Array.isArray(rawValue)) return undefined;
	const domain = Reflect.get(rawValue, "domain");
	const action = Reflect.get(rawValue, "action");
	if (typeof domain !== "string" || typeof action !== "string") return undefined;
	const key = `${domain.trim()}.${action.trim()}`;
	return crmActionSignatures[key];
}

function describeJsonValueType(value: unknown): string {
	if (value === null) return "null";
	if (Array.isArray(value)) return "массив";
	return typeof value;
}

/**
 * Full rejection pipeline before running any tool mutation:
 * 1) Unknown tool name check + Damerau-Levenshtein suggestions (`UNKNOWN_TOOL`)
 * 2) Zero-dep JSON repair without fabricating `{}` (`MALFORMED_TOOL_ARGUMENTS`)
 * 3) Strict object requirement (rejects arrays and primitives when expecting object)
 * 4) Zod `.strict()` schema validation capped to 5 compact issues (`INVALID_TOOL_ARGS`)
 */
export function validateAndFormatToolCall(
	params: ValidateToolCallParams,
): ValidateToolCallOutcome {
	const {
		toolName,
		rawArguments,
		knownTools,
		schema,
		crmActionSignatures,
		expectObject = true,
		maxPreviewChars = DEFAULT_PREVIEW_CHARS,
		maxIssues = DEFAULT_MAX_ISSUES,
		maxSuggestions = DEFAULT_MAX_SUGGESTIONS,
	} = params;

	const cleanToolName = toolName.trim();
	if (knownTools && knownTools.length > 0 && !knownTools.includes(cleanToolName)) {
		const didYouMean = findDidYouMeanTools(cleanToolName, knownTools, maxSuggestions);
		const cls = classifyToolError("UNKNOWN_TOOL", { tool: cleanToolName });
		return {
			ok: false,
			rejection: {
				ok: false,
				code: "UNKNOWN_TOOL",
				tool: cleanToolName,
				error: `Инструмент «${cleanToolName}» не зарегистрирован.`,
				retryable: cls.retryable,
				retryHint:
					didYouMean.length > 0
						? `Ближайшие инструменты: ${didYouMean.join(", ")}. Для редких действий сначала вызови crm_discover.`
						: cls.retryHint,
				didYouMean,
			},
		};
	}

	let parsedValue: unknown = rawArguments;
	let wasRepaired = false;
	let repairs: readonly string[] = [];

	if (typeof rawArguments === "string") {
		const repairResult = repairJsonString(rawArguments);
		if (repairResult.error !== undefined || !("parsed" in repairResult)) {
			const cls = classifyToolError("MALFORMED_TOOL_ARGUMENTS", { tool: cleanToolName });
			return {
				ok: false,
				rejection: {
					ok: false,
					code: "MALFORMED_TOOL_ARGUMENTS",
					tool: cleanToolName,
					error: repairResult.error ?? "Некорректная структура аргументов.",
					retryable: cls.retryable,
					retryHint: cls.retryHint,
					rawPreview: redactPreviewPii(rawArguments, maxPreviewChars),
				},
			};
		}
		parsedValue = repairResult.parsed;
		wasRepaired = repairResult.wasRepaired;
		repairs = repairResult.repairs;
	}

	if (expectObject) {
		if (parsedValue === null || typeof parsedValue !== "object" || Array.isArray(parsedValue)) {
			const preview =
				typeof rawArguments === "string"
					? redactPreviewPii(rawArguments, maxPreviewChars)
					: redactPreviewPii(JSON.stringify(parsedValue) ?? String(parsedValue), maxPreviewChars);
			const cls = classifyToolError("MALFORMED_TOOL_ARGUMENTS", { tool: cleanToolName });
			return {
				ok: false,
				rejection: {
					ok: false,
					code: "MALFORMED_TOOL_ARGUMENTS",
					tool: cleanToolName,
					error: `Ожидался объект аргументов, но получен тип «${describeJsonValueType(parsedValue)}».`,
					retryable: cls.retryable,
					retryHint: cls.retryHint,
					rawPreview: preview,
				},
			};
		}
	}

	if (schema) {
		const validation = schema.safeParse(parsedValue);
		if (!validation.success) {
			const issues = formatZodIssues(validation.error, maxIssues);
			const actionSignature = resolveCrmActionSignature(
				cleanToolName,
				parsedValue,
				crmActionSignatures,
			);
			const cls = classifyToolError("INVALID_TOOL_ARGS", { tool: cleanToolName });
			return {
				ok: false,
				rejection: {
					ok: false,
					code: "INVALID_TOOL_ARGS",
					tool: cleanToolName,
					error: `Аргументы инструмента «${cleanToolName}» не прошли проверку схемы (${validation.error.issues.length} ошибок).`,
					retryable: cls.retryable,
					retryHint: actionSignature
						? `${cls.retryHint} Сигнатура: ${actionSignature}`
						: cls.retryHint,
					issues,
					...(actionSignature !== undefined ? { actionSignature } : {}),
				},
			};
		}
		parsedValue = validation.data;
	}

	const normalizedRecord: Record<string, unknown> =
		parsedValue !== null && typeof parsedValue === "object" && !Array.isArray(parsedValue)
			? Object.fromEntries(Object.entries(parsedValue))
			: {};

	return {
		ok: true,
		toolName: cleanToolName,
		args: normalizedRecord,
		rawValue: parsedValue,
		wasRepaired,
		repairs,
	};
}

/**
 * @file apps/api/src/ai/harness/resilience/argumentRepairAndValidator.ts
 * @description Tool-call argument repair backed by `jsonrepair` (ISC, zero-dep) with strict
 * MINE-1 numeric truncation guard, Zod rejection formatting, Damerau-Levenshtein tool name
 * suggestions, and retryability classification.
 */

import { jsonrepair } from "jsonrepair";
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
	readonly errorCode?: ToolErrorCode | undefined;
	readonly tool: string;
	readonly error: string;
	readonly retryable: boolean;
	readonly retryHint: string;
	readonly hint?: string | undefined;
	readonly invalidFields?: readonly string[] | undefined;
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

	// Preserve JSONP wrappers like `callback({"a":1})` so jsonrepair can unwrap them
	const isJsonpWrapper = /^[A-Za-z_$][A-Za-z0-9_$.]*\s*\(\s*[{\[]/.test(text);
	if (!isJsonpWrapper && text.length > 0 && text[0] !== "{" && text[0] !== "[") {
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

const CRITICAL_NUMERIC_KEY_RE = /(?:kopecks|amount|price|cost|sum|total|debt|discount|percent|qty|quantity|count|tooth|teeth|dose|dosage|age|balance|salary|bonus|fine|rental)$/i;

function isTruncatedMidNumber(rawInput: string): boolean {
	// Input ends directly on a numeric token character (digit, decimal point, sign, or exponent)
	// without a trailing delimiter (comma, closing brace/bracket, or whitespace).
	return /[:\[,\s]-?\d+(?:\.\d*)?(?:[eE][+-]?\d*)?$/.test(rawInput) || /[:\[,\s]-$/.test(rawInput);
}

function hasOpenCriticalNumericField(rawTrimmed: string): boolean {
	const match = /["']?([A-Za-z0-9_]+)["']?\s*:\s*-?\d+(?:\.\d*)?(?:[eE][+-]?\d*)?\s*$/.exec(rawTrimmed);
	if (!match) return false;
	const key = match[1] ?? "";
	return CRITICAL_NUMERIC_KEY_RE.test(key);
}

interface StructuralPreScan {
	readonly hasUnclosedStructure: boolean;
	readonly hasUnsupportedNumericLiteral: boolean;
	readonly hasUnquotedNonLiteralValue: boolean;
	readonly hasDanglingColon: boolean;
	readonly hasCommentOutsideStrings: boolean;
	readonly hasTrailingText: boolean;
	readonly hasPythonLiteral: boolean;
	readonly hasSingleOrSmartQuotes: boolean;
	readonly hasRawControlCharInString: boolean;
	readonly hasTrailingComma: boolean;
	readonly hasUnquotedKey: boolean;
}

const VALID_BARE_VALUE_LITERALS = new Set([
	"true",
	"false",
	"null",
	"True",
	"False",
	"None",
	"undefined",
	"NaN",
	"Infinity",
]);

const APOSTROPHE_PLACEHOLDER = "__DENTE_APOS_TOKEN__";

function protectApostrophesInSingleQuotedStrings(input: string): string {
	// Replace word-internal apostrophes inside single-quoted JSON strings (e.g. `'O'Brien'`)
	// so `jsonrepair` does not convert the inner apostrophe into an escaped double quote.
	return input.replace(/([\p{L}])'([\p{L}])/gu, `$1${APOSTROPHE_PLACEHOLDER}$2`);
}

function restoreApostrophePlaceholder(input: string): string {
	return input.includes(APOSTROPHE_PLACEHOLDER)
		? input.replaceAll(APOSTROPHE_PLACEHOLDER, "'")
		: input;
}

/**
 * Single linear scan over `input` before invoking `jsonrepair` to enforce MINE-1 safety guards
 * (truncated mid-number, dangling colon, unquoted `NaN`/`Infinity`, bareword unquoted values)
 * and detect repair labels.
 */
function prescanStructure(input: string): StructuralPreScan {
	const stack: ("{" | "[")[] = [];
	let inQuote: string | null = null;
	let escaped = false;
	let rootClosed = false;
	let hasTrailingText = false;
	let hasUnsupportedNumericLiteral = false;
	let hasUnquotedNonLiteralValue = false;
	let hasCommentOutsideStrings = false;
	let hasPythonLiteral = false;
	let hasSingleOrSmartQuotes = false;
	let hasRawControlCharInString = false;
	let hasTrailingComma = false;
	let hasUnquotedKey = false;

	const isIdentStart = (ch: string): boolean => /[A-Za-z_$]/.test(ch);
	const isIdentPart = (ch: string): boolean => /[A-Za-z0-9_$]/.test(ch);

	for (let i = 0; i < input.length; i++) {
		const ch = input[i] ?? "";
		if (inQuote !== null) {
			if (escaped) {
				escaped = false;
				continue;
			}
			if (ch === "\\") {
				escaped = true;
				continue;
			}
			const expectedClose =
				inQuote === "\u201c" ? "\u201d" : inQuote === "\u2018" ? "\u2019" : inQuote;
			if (ch === expectedClose) {
				inQuote = null;
				continue;
			}
			if (ch === "\n" || ch === "\r" || ch === "\t" || ch.charCodeAt(0) < 0x20) {
				hasRawControlCharInString = true;
			}
			continue;
		}

		if (rootClosed && stack.length === 0) {
			if (ch.trim().length > 0 && ch !== ")" && ch !== ";") {
				hasTrailingText = true;
			}
			continue;
		}

		if (ch === "/" && (input[i + 1] === "/" || input[i + 1] === "*")) {
			hasCommentOutsideStrings = true;
			if (input[i + 1] === "/") {
				const nl = input.indexOf("\n", i + 2);
				i = nl === -1 ? input.length : nl;
			} else {
				const end = input.indexOf("*/", i + 2);
				i = end === -1 ? input.length : end + 1;
			}
			continue;
		}

		if (ch === '"' || ch === "'" || ch === "\u201c" || ch === "\u2018") {
			if (ch !== '"') hasSingleOrSmartQuotes = true;
			inQuote = ch;
			continue;
		}

		if (ch === "{" || ch === "[") {
			stack.push(ch);
			continue;
		}

		if (ch === "}" || ch === "]") {
			if (stack.length > 0) {
				stack.pop();
				if (stack.length === 0) rootClosed = true;
			}
			continue;
		}

		if (ch === ",") {
			let k = i + 1;
			while (k < input.length && /\s/.test(input[k] ?? "")) k++;
			const next = input[k] ?? "";
			if (next === "}" || next === "]" || next === "") {
				hasTrailingComma = true;
			}
			continue;
		}

		if (isIdentStart(ch)) {
			let j = i + 1;
			while (j < input.length && isIdentPart(input[j] ?? "")) j++;
			const word = input.slice(i, j);
			let k = j;
			while (k < input.length && /\s/.test(input[k] ?? "")) k++;
			const nextNonWs = input[k] ?? "";
			if (stack.length === 0 && nextNonWs === "(") {
				// JSONP wrapper function name before root object/array
				i = j - 1;
				continue;
			}
			if (nextNonWs === ":" && stack[stack.length - 1] === "{") {
				hasUnquotedKey = true;
			} else if (word === "NaN" || word === "Infinity") {
				hasUnsupportedNumericLiteral = true;
			} else if (word === "True" || word === "False" || word === "None" || word === "undefined") {
				hasPythonLiteral = true;
			} else if (stack.length > 0 && !VALID_BARE_VALUE_LITERALS.has(word)) {
				hasUnquotedNonLiteralValue = true;
			}
			i = j - 1;
		}
	}

	const trimmedEnd = input.trimEnd();
	const hasUnclosedStructure = stack.length > 0 || inQuote !== null;
	const hasDanglingColon = hasUnclosedStructure && inQuote === null && trimmedEnd.endsWith(":");

	return {
		hasUnclosedStructure,
		hasUnsupportedNumericLiteral,
		hasUnquotedNonLiteralValue,
		hasDanglingColon,
		hasCommentOutsideStrings,
		hasTrailingText,
		hasPythonLiteral,
		hasSingleOrSmartQuotes,
		hasRawControlCharInString,
		hasTrailingComma,
		hasUnquotedKey,
	};
}

/**
 * Attempts deterministic, semantic-preserving repair of malformed JSON produced by an LLM
 * via `jsonrepair` (ISC, zero-dep), while enforcing strict MINE-1 numeric truncation guards.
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
		const isJsonp = /^[A-Za-z_$][A-Za-z0-9_$.]*\s*\(\s*[{\[]/.test(unwrapped);
		// Reject obvious non-JSON text immediately without fabricating structures
		if (!isJsonp && !unwrapped.startsWith("{") && !unwrapped.startsWith("[")) {
			return {
				repaired: trimmed,
				wasRepaired: false,
				repairs,
				error: `Не удалось разобрать JSON: ${directMessage}`,
			};
		}
	}

	const protectedForScan = protectApostrophesInSingleQuotedStrings(unwrapped);
	const scan = prescanStructure(protectedForScan);

	// MINE-1 guard: NEVER silently close a truncated numeric value (e.g. `{"amountKopecks": 1500`
	// cut mid-number instead of `150000` or `{"toothNumber": 3`). Force explicit rejection.
	if (
		scan.hasUnclosedStructure &&
		(isTruncatedMidNumber(unwrapped) || hasOpenCriticalNumericField(unwrapped.trimEnd()))
	) {
		return {
			repaired: trimmed,
			wasRepaired: false,
			repairs,
			error: "Аргументы обрезаны посреди числового значения — автодозакрытие отклонено, чтобы не исказить сумму или параметр.",
		};
	}

	// Never fabricate missing values after a dangling ':' (e.g. '{"patientId":')
	if (scan.hasDanglingColon) {
		return {
			repaired: trimmed,
			wasRepaired: false,
			repairs,
			error: "Незавершённое поле после двоеточия — автоподстановка значения отклонена.",
		};
	}

	if (scan.hasUnsupportedNumericLiteral) {
		return {
			repaired: trimmed,
			wasRepaired: false,
			repairs,
			error: "Обнаружены недопустимые числовые литералы (NaN/Infinity).",
		};
	}

	if (scan.hasUnquotedNonLiteralValue) {
		return {
			repaired: trimmed,
			wasRepaired: false,
			repairs,
			error: "Обнаружено незакавыченное значение — структура аргументов повреждена.",
		};
	}

	// Strip trailing prose after a balanced root JSON structure before calling jsonrepair
	let repairInput = scan.hasSingleOrSmartQuotes ? protectedForScan : unwrapped;
	if (scan.hasTrailingText && !scan.hasUnclosedStructure) {
		let depth = 0;
		let inQ: string | null = null;
		let esc = false;
		let rootEnd = -1;
		for (let i = 0; i < repairInput.length; i++) {
			const ch = repairInput[i] ?? "";
			if (inQ !== null) {
				if (esc) {
					esc = false;
					continue;
				}
				if (ch === "\\") {
					esc = true;
					continue;
				}
				const expected = inQ === "\u201c" ? "\u201d" : inQ === "\u2018" ? "\u2019" : inQ;
				if (ch === expected) inQ = null;
				continue;
			}
			if (ch === '"' || ch === "'" || ch === "\u201c" || ch === "\u2018") {
				inQ = ch;
				continue;
			}
			if (ch === "{" || ch === "[") depth++;
			else if (ch === "}" || ch === "]") {
				depth--;
				if (depth === 0) {
					rootEnd = i;
					break;
				}
			}
		}
		if (rootEnd >= 0 && rootEnd + 1 < repairInput.length) {
			repairInput = repairInput.slice(0, rootEnd + 1);
			recordRepair(repairs, repairSet, "stripped_trailing_text");
		}
	}

	try {
		const repairedText = restoreApostrophePlaceholder(jsonrepair(repairInput).trim());
		const parsed: unknown = JSON.parse(repairedText);
		if (scan.hasTrailingComma) recordRepair(repairs, repairSet, "removed_trailing_comma");
		if (scan.hasSingleOrSmartQuotes) recordRepair(repairs, repairSet, "normalized_quotes");
		if (scan.hasUnquotedKey) recordRepair(repairs, repairSet, "quoted_object_key");
		if (scan.hasPythonLiteral) recordRepair(repairs, repairSet, "normalized_python_literal");
		if (scan.hasUnclosedStructure) recordRepair(repairs, repairSet, "closed_truncated_brackets");
		if (scan.hasRawControlCharInString) recordRepair(repairs, repairSet, "escaped_control_chars");
		if (scan.hasCommentOutsideStrings) recordRepair(repairs, repairSet, "removed_comment");
		if (repairedText.includes('\\"') && !repairInput.includes('\\"')) {
			recordRepair(repairs, repairSet, "escaped_inner_quote");
		}
		if (repairs.length === 0) {
			recordRepair(repairs, repairSet, "jsonrepair_applied");
		}
		return {
			repaired: repairedText,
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
		// International E.164 (+998, +49, +971, +7, +1, etc.) & Russian local (8...) phones
		.replace(
			/(?<![\d+])(?:\+[1-9]\d{0,3}[\s().-]*\d(?:[\s().-]*\d){6,14}|8[\s()-]*\d{3}[\s()-]*\d{3}[\s-]*\d{2}[\s-]*\d{2})(?!\d)/g,
			"[телефон]",
		)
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
		const retryHint =
			didYouMean.length > 0
				? `Ближайшие инструменты: ${didYouMean.join(", ")}. Для редких действий сначала вызови crm_discover.`
				: cls.retryHint;
		return {
			ok: false,
			rejection: {
				ok: false,
				code: "UNKNOWN_TOOL",
				errorCode: "UNKNOWN_TOOL",
				tool: cleanToolName,
				error: `Инструмент «${cleanToolName}» не зарегистрирован.`,
				retryable: cls.retryable,
				retryHint,
				hint: retryHint,
				invalidFields: ["tool"],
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
					errorCode: "MALFORMED_TOOL_ARGUMENTS",
					tool: cleanToolName,
					error: repairResult.error ?? "Некорректная структура аргументов.",
					retryable: cls.retryable,
					retryHint: cls.retryHint,
					hint: cls.retryHint,
					invalidFields: ["arguments"],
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
					errorCode: "MALFORMED_TOOL_ARGUMENTS",
					tool: cleanToolName,
					error: `Ожидался объект аргументов, но получен тип «${describeJsonValueType(parsedValue)}».`,
					retryable: cls.retryable,
					retryHint: cls.retryHint,
					hint: cls.retryHint,
					invalidFields: ["arguments"],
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
			const retryHint = actionSignature
				? `${cls.retryHint} Сигнатура: ${actionSignature}`
				: cls.retryHint;
			const invalidFields = Array.from(new Set(issues.map((i) => i.field)));
			return {
				ok: false,
				rejection: {
					ok: false,
					code: "INVALID_TOOL_ARGS",
					errorCode: "INVALID_TOOL_ARGS",
					tool: cleanToolName,
					error: `Аргументы инструмента «${cleanToolName}» не прошли проверку схемы (${validation.error.issues.length} ошибок).`,
					retryable: cls.retryable,
					retryHint,
					hint: retryHint,
					invalidFields,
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

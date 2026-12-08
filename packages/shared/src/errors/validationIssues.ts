/**
 * packages/shared/src/errors/validationIssues.ts
 *
 * 152-ФЗ safe Zod validation error sanitizer for API -> Web forms bridge.
 * Strictly extracts ONLY field path, issue code, and sanitized message.
 * NEVER forwards raw user input (`received`, `input`, stack traces, or PII).
 */

export interface ApiFieldIssue {
	readonly path: string;
	readonly code: string;
	readonly message: string;
}

export interface SanitizedValidationErrorsResult {
	readonly fieldErrors: Readonly<Record<string, string>>;
	readonly issues: readonly ApiFieldIssue[];
}

const FORBIDDEN_PATH_SEGMENTS = new Set(["__proto__", "constructor", "prototype"]);
const TECHNICAL_LEAK_RE =
	/\b(?:TypeError|SyntaxError|ReferenceError|SQLSTATE|ENOENT|EACCES|ERR_[A-Z0-9_]+|DENTAL_[A-Z0-9_]+|DENTE_[A-Z0-9_]+)\b|[A-Za-z]:\\|\/(?:Users|home|var|tmp)\/|\n\s+at\s+/i;

const DEFAULT_MESSAGE_BY_CODE: Readonly<Record<string, string>> = {
	invalid_type: "Некорректный тип или пустое значение поля.",
	invalid_literal: "Недопустимое значение поля.",
	invalid_enum_value: "Выберите допустимое значение из списка.",
	invalid_string: "Некорректный формат поля.",
	too_small: "Значение меньше допустимого.",
	too_big: "Значение превышает допустимый предел.",
	invalid_date: "Укажите корректную дату.",
	unrecognized_keys: "Переданы лишние поля формы.",
	custom: "Проверьте корректность заполнения поля.",
};

function sanitizeIssuePath(rawPath: unknown): string {
	if (!Array.isArray(rawPath) || rawPath.length === 0) {
		return "_root";
	}
	const safeSegments: string[] = [];
	for (const segment of rawPath) {
		if (typeof segment === "string" || typeof segment === "number") {
			const text = String(segment).trim();
			if (text.length > 0 && !FORBIDDEN_PATH_SEGMENTS.has(text)) {
				safeSegments.push(text.slice(0, 64));
			}
		}
	}
	return safeSegments.length > 0 ? safeSegments.join(".") : "_root";
}

function sanitizeIssueCode(rawCode: unknown): string {
	if (typeof rawCode !== "string") return "custom";
	const trimmed = rawCode.trim();
	return /^[a-z0-9_]{1,64}$/i.test(trimmed) ? trimmed : "custom";
}

function sanitizeIssueMessage(rawMessage: unknown, code: string): string {
	const fallback = DEFAULT_MESSAGE_BY_CODE[code] ?? DEFAULT_MESSAGE_BY_CODE.custom ?? "Некорректное значение поля.";
	if (typeof rawMessage !== "string") return fallback;

	// Strip any `received ...` suffix where Zod embeds user input (152-ФЗ PII protection)
	const withoutReceived = rawMessage
		.replace(/,?\s*received\b[\s\S]*$/i, "")
		.replace(/\s+/g, " ")
		.trim();

	if (!withoutReceived || TECHNICAL_LEAK_RE.test(withoutReceived)) {
		return fallback;
	}

	if (/^Required$/i.test(withoutReceived)) {
		return "Обязательное поле.";
	}
	if (/^Invalid input$/i.test(withoutReceived)) {
		return "Некорректное значение поля.";
	}
	if (/^Invalid enum value/i.test(withoutReceived)) {
		return DEFAULT_MESSAGE_BY_CODE.invalid_enum_value ?? fallback;
	}
	if (/^Invalid literal value/i.test(withoutReceived)) {
		return DEFAULT_MESSAGE_BY_CODE.invalid_literal ?? fallback;
	}
	if (/^Expected\s+/i.test(withoutReceived)) {
		return DEFAULT_MESSAGE_BY_CODE.invalid_type ?? fallback;
	}

	return withoutReceived.slice(0, 240);
}

/**
 * Checks whether an unknown error looks like a ZodError (instance or duck-typed).
 */
export function isZodErrorLike(error: unknown): error is { readonly issues: readonly unknown[] } {
	if (!error || typeof error !== "object") return false;
	const issues = Reflect.get(error, "issues");
	if (!Array.isArray(issues)) return false;
	const name = Reflect.get(error, "name");
	return name === "ZodError" || error.constructor?.name === "ZodError";
}

/**
 * Converts a ZodError (or ZodError-like object) into 152-ФЗ safe fieldErrors map and issues list.
 */
export function sanitizeZodIssuesToFieldErrors(error: unknown): SanitizedValidationErrorsResult {
	if (!error || typeof error !== "object") {
		return { fieldErrors: {}, issues: [] };
	}

	const rawIssues = Reflect.get(error, "issues");
	if (!Array.isArray(rawIssues)) {
		return { fieldErrors: {}, issues: [] };
	}

	const issues: ApiFieldIssue[] = [];
	const fieldErrors: Record<string, string> = {};

	for (const rawIssue of rawIssues) {
		if (!rawIssue || typeof rawIssue !== "object") continue;
		const path = sanitizeIssuePath(Reflect.get(rawIssue, "path"));
		const code = sanitizeIssueCode(Reflect.get(rawIssue, "code"));
		const message = sanitizeIssueMessage(Reflect.get(rawIssue, "message"), code);

		issues.push({ path, code, message });
		if (!Object.prototype.hasOwnProperty.call(fieldErrors, path)) {
			fieldErrors[path] = message;
		}
	}

	return { fieldErrors, issues };
}

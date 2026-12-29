/**
 * DENTE CRM — 152-ФЗ Personal Data & Credentials Sanitizer
 *
 * Маскирует и санитизирует персональные данные, токены, пароли и реквизиты
 * платежей в строках, объектах и телах сетевых запросов.
 */

import { transliterateRuToLatin } from "../utils/strings.js";

const SENSITIVE_KEY_PATTERNS: readonly RegExp[] = [
	/pass(word)?|pwd|passphrase/i,
	/pin(code)?|otp|mfa|verification[_\-]?code|sms[_\-]?code/i,
	/token|jwt|bearer/i,
	/secret|private[_\-]?key|api[_\-]?key|client[_\-]?secret|shared[_\-]?secret|encryption[_\-]?key|signing[_\-]?key/i,
	/auth(orization)?|cookie|session/i,
	/card(_?num(ber)?|_?pan)?|cvv|cvc|pan|bank_?account|iban|account_?num(ber)?/i,
	/passport|snils|oms|polis/i,
	// S16-F02: ПДн пациента — контакты, ФИО, дата рождения
	/phone|telephone|mobile|msisdn/i,
	/fio|full[_\-]?name/i,
	/birth[_\-]?date|date[_\-]?of[_\-]?birth|\bdob\b|birthday/i,
	/certificate|signature|sig[_\-]?value|ecp|eds|salt|argon2|bcrypt/i,
	/diagnosis|diagnoses|mkb10|icd10|clinical[_\-]?notes?|anamnesis|complaints/i,
	/tooth[_\-]?formula|odontogram|treatment[_\-]?plan|emr[_\-]?records?/i,
	/tooth(_?number)?|teeth|tooth_?states?|surface(s)?/i,
	/диагноз|мкб10|анамнез|жалобы|зубная[_\-]?формула|план[_\-]?лечения|одонтограмма/i,
	/номер_?зуба|зуб[ыа]?|поверхност(ь|и)/i,
	/пароль|пинкод|токен|секрет|паспорт|снилс|полис|номер_карты|код_подтверждения|эцп|подпись|ключ/i,
];

const JWT_PATTERN = /ey[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g;
const BEARER_PATTERN = /Bearer\s+([A-Za-z0-9\-_.~+/]+=*)/gi;
const BASIC_AUTH_PATTERN = /Basic\s+([A-Za-z0-9+/=]+)/gi;
const PROVIDER_API_KEY_PATTERN =
	/(?<![A-Za-z0-9_-])(?:sk-mod-o-[A-Za-z0-9]+-[A-Fa-f0-9]+|clop_vk_[A-Za-z0-9_-]{10,}|dl_sk_[A-Za-z0-9_-]{10,}|keen_[A-Za-z0-9_-]{10,}|AQ\.[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{25,}|gsk_[A-Za-z0-9_-]{15,}|tvly-[A-Za-z0-9_-]{10,}|sk-[A-Za-z0-9_-]{20,})/g;
const CARD_NUMBER_PATTERN = /\b(?:\d{4}[ -]?){3}\d{4}\b/g;
const SNILS_PATTERN = /\b\d{3}[-\s]?\d{3}[-\s]?\d{3}[-\s]?\d{2}\b/g;
const PASSPORT_PATTERN = /\b\d{2}\s*\d{2}\s*\d{6}\b/g;
// S16-F02: телефоны РФ (+7/8, группы 3-3-2-2) и E.164 (международные, 9–15 цифр).
// Границы (?<!\d)/(?!\d) не дают маске съесть часть СНИЛС/паспорта/карты.
const RF_PHONE_PATTERN = /(?<!\d)(?:\+7|8)[\s\-()]?\(?\d{3}\)?[\s\-]?\d{3}[\s\-]?\d{2}[\s\-]?\d{2}(?!\d)/g;
const E164_PHONE_PATTERN = /(?<!\d)\+\d{9,15}(?!\d)/g;
const SENSITIVE_URL_PARAM_PATTERN = /([?&](?:token|password|pass|secret|api[_\-]?key|auth[_\-]?token|session|sessionId|bearer|pin|snils|passport|dente_session_secret|diagnosis|diagnoses|mkb10|icd10|tooth|teeth|toothNumber|tooth_number|anamnesis|complaints|treatment_?plan)=)[^&#\s]+/gi;
// 152-ФЗ: адреса электронной почты (включая кириллицу в local-part и домене).
const EMAIL_PATTERN = /(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}(?![\p{L}\p{N}.-])/gu;
// 152-ФЗ: локальные пути ФС (Windows C:\..., UNC \\server\share\..., POSIX /Users/..., /home/..., /Volumes/..., /mnt/..., /media/..., file:///..., ~/...).
// Закавыченные пути допускают произвольные пробелы; незакавыченные допускают пробелы только в сегментах каталогов (до 3 пробелов на сегмент).
const QUOTED_WINDOWS_PATH_PATTERN = /(["'])(?<![A-Za-z0-9_])(?:[A-Za-z]:[\\/]|\\\\[^\\/\s"'<>|]+[\\/][^\\/\s"'<>|]+[\\/])[^"'<>|\r\n:*?]+\1/g;
const WINDOWS_PATH_PATTERN = /(?<![A-Za-z0-9_])(?:[A-Za-z]:[\\/]|\\\\[^\\/\s"'<>|]+[\\/][^\\/\s"'<>|]+[\\/])(?:[^\s"'<>|,;()\\:*?\/]+(?: [^\s"'<>|,;()\\:*?\/]+){0,3}[\\/])*[^\s"'<>|,;()\\:*?\/]+/g;
const QUOTED_POSIX_PATH_PATTERN = /(["'])(?:file:\/\/\/|\/(?:Users|home|Volumes|mnt|media)\/|~\/)[^"'<>|\r\n]+\1/g;
const POSIX_PATH_PATTERN = /(?<![A-Za-z0-9_./:-])(?:file:\/\/\/|\/(?:Users|home|Volumes|mnt|media)\/|~\/)(?:[^\s"'<>|,;()\\\/]+(?: [^\s"'<>|,;()\\\/]+){0,2}\/)*[^\s"'<>|,;()\\\/]+/g;
const SENSITIVE_FILE_EXT_PATTERN = /\.(?:dcm|dicom|nii\.gz|nii|nrrd|mhd|mha|oxct|stl|ply|zip|rar|7z|pdf|jpe?g|png|bmp|tiff?)(?=$|[\s"'<>|,;():!?.])/i;
const QUOTED_POSIX_SENSITIVE_EXT_PATH_PATTERN = /(["'])\/(?:[^\s"'<>|\\/]+(?: [^\s"'<>|\\/]+){0,3}\/)+[^"'<>|\r\n\\/]*\.(?:dcm|dicom|nii\.gz|nii|nrrd|mhd|mha|oxct|stl|ply|zip|rar|7z|pdf|jpe?g|png|bmp|tiff?)\1/gi;
const POSIX_SENSITIVE_EXT_PATH_PATTERN = /(?<![A-Za-z0-9_./:-])\/(?:[^\s"'<>|,;()\\\/]+(?: [^\s"'<>|,;()\\\/]+){0,2}\/)+[^\s"'<>|,;()\\\/]+\.(?:dcm|dicom|nii\.gz|nii|nrrd|mhd|mha|oxct|stl|ply|zip|rar|7z|pdf|jpe?g|png|bmp|tiff?)(?=$|[\s"'<>|,;()])/gi;
const TRAILING_PATH_PUNCT_PATTERN = /[.,;:!?]+$/;
const FILE_EXTENSION_PATTERN = /(\.nii\.gz|\.[A-Za-z0-9]{1,8})$/i;
const LOCAL_PATH_HINT_PATTERN = /:\\|:\/|\\\\|\/(?:Users|home|Volumes|mnt|media)\/|file:\/\/\/|~\//;

// 152-ФЗ (oxreport parity): динамическое обезличивание известных токенов пациента (ФИО, транслит, 5 форматов ДР, номер карты).
export interface KnownPatientScrubInput {
	readonly fullName?: string | null | undefined;
	readonly firstName?: string | null | undefined;
	readonly lastName?: string | null | undefined;
	readonly middleName?: string | null | undefined;
	readonly birthDate?: string | null | undefined;
	readonly cardNumber?: string | null | undefined;
	readonly extraTokens?: readonly string[] | undefined;
}

const KNOWN_PATIENT_PLACEHOLDER = "[ПАЦИЕНТ_СКРЫТ]";
const KNOWN_PATIENT_STOP_WORDS: ReadonlySet<string> = new Set([
	"demo",
	"oraxis",
	"condylo",
	"viewer",
	"patient",
	"unknown",
]);
const PATIENT_WORD_PATTERN = /[\p{L}]{3,}(?:-[\p{L}]{2,})?/gu;
const CYRILLIC_CHAR_PATTERN = /[а-яё]/i;
const ISO_DATE_PREFIX_PATTERN = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:$|T|\s)/;
const DMY_DATE_PATTERN = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/;
const COMPACT_YMD_DATE_PATTERN = /^(\d{4})(\d{2})(\d{2})$/;
const MAX_KNOWN_PATIENT_SCOPES = 50;
const MAX_KNOWN_PATIENT_TOKENS = 500;

const registeredPatientScrubScopes = new Map<string, readonly string[]>();
let compiledKnownPatientRegex: RegExp | null = null;

function escapeRegExpLiteral(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeTokenKey(token: string): string {
	return token.trim().toLowerCase().replace(/ё/g, "е");
}

function isStopWord(token: string): boolean {
	return KNOWN_PATIENT_STOP_WORDS.has(normalizeTokenKey(token));
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
	if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
		return false;
	}
	const dt = new Date(Date.UTC(year, month - 1, day));
	return (
		dt.getUTCFullYear() === year &&
		dt.getUTCMonth() === month - 1 &&
		dt.getUTCDate() === day
	);
}

function extractBirthDateScrubVariants(raw: string): string[] {
	const trimmed = raw.trim();
	if (!trimmed) return [];
	let year: number;
	let month: number;
	let day: number;

	const isoMatch = ISO_DATE_PREFIX_PATTERN.exec(trimmed);
	const dmyMatch = isoMatch ? null : DMY_DATE_PATTERN.exec(trimmed);
	const compactMatch = isoMatch || dmyMatch ? null : COMPACT_YMD_DATE_PATTERN.exec(trimmed);

	if (isoMatch) {
		year = Number(isoMatch[1]);
		month = Number(isoMatch[2]);
		day = Number(isoMatch[3]);
	} else if (dmyMatch) {
		day = Number(dmyMatch[1]);
		month = Number(dmyMatch[2]);
		year = Number(dmyMatch[3]);
	} else if (compactMatch) {
		year = Number(compactMatch[1]);
		month = Number(compactMatch[2]);
		day = Number(compactMatch[3]);
	} else {
		return [];
	}

	if (!isValidCalendarDate(year, month, day)) {
		return [];
	}
	const yyyy = String(year);
	const mm = String(month).padStart(2, "0");
	const dd = String(day).padStart(2, "0");
	return [
		`${dd}.${mm}.${yyyy}`,
		`${dd}-${mm}-${yyyy}`,
		`${dd}/${mm}/${yyyy}`,
		`${yyyy}-${mm}-${dd}`,
		`${yyyy}${mm}${dd}`,
	];
}

function addTokenCandidate(target: Map<string, string>, raw: string, minLength: number): void {
	const normalized = raw.replace(/[\^_]+/g, " ").replace(/\s+/g, " ").trim();
	if (normalized.length < minLength || isStopWord(normalized)) return;
	const key = normalizeTokenKey(normalized);
	if (!target.has(key)) {
		target.set(key, normalized);
	}
}

function collectNameTextTokens(target: Map<string, string>, raw: string): void {
	const cleaned = raw.replace(/[\^_]+/g, " ").replace(/\s+/g, " ").trim();
	if (!cleaned) return;

	for (const dateVariant of extractBirthDateScrubVariants(cleaned)) {
		addTokenCandidate(target, dateVariant, 8);
	}

	const words = cleaned.match(PATIENT_WORD_PATTERN) ?? [];
	const meaningfulWords: string[] = [];
	for (const word of words) {
		if (isStopWord(word)) continue;
		meaningfulWords.push(word);
		addTokenCandidate(target, word, 3);
		if (CYRILLIC_CHAR_PATTERN.test(word)) {
			const latin = transliterateRuToLatin(word);
			addTokenCandidate(target, latin, 3);
		}
	}

	if (meaningfulWords.length >= 2) {
		const phrase = meaningfulWords.join(" ");
		addTokenCandidate(target, phrase, 3);
		if (CYRILLIC_CHAR_PATTERN.test(phrase)) {
			addTokenCandidate(target, transliterateRuToLatin(phrase), 3);
		}
	}
}

/**
 * Extracts normalized, deduplicated, length-descending patient scrub tokens
 * (full name, individual words, Cyrillic→Latin translit, 5 birth date formats, card number).
 * Filters stop-words ("demo", "oraxis", "condylo", "viewer", "patient", "unknown").
 */
export function extractKnownPatientScrubTokens(
	input: KnownPatientScrubInput | readonly string[],
): string[] {
	const collected = new Map<string, string>();
	if (Array.isArray(input)) {
		for (const item of input) {
			if (typeof item === "string") {
				collectNameTextTokens(collected, item);
				// Also preserve explicit card/id tokens >= 4 chars containing digits (not pure dates already added)
				const trimmed = item.trim();
				if (trimmed.length >= 4 && /\d/.test(trimmed) && !extractBirthDateScrubVariants(trimmed).length) {
					addTokenCandidate(collected, trimmed, 4);
				}
			}
		}
	} else {
		const structured = input as KnownPatientScrubInput;
		const nameFields = [
			structured.fullName,
			structured.lastName,
			structured.firstName,
			structured.middleName,
		];
		for (const field of nameFields) {
			if (typeof field === "string") {
				collectNameTextTokens(collected, field);
			}
		}
		if (typeof structured.birthDate === "string") {
			for (const variant of extractBirthDateScrubVariants(structured.birthDate)) {
				addTokenCandidate(collected, variant, 8);
			}
		}
		if (typeof structured.cardNumber === "string") {
			addTokenCandidate(collected, structured.cardNumber, 4);
		}
		if (structured.extraTokens) {
			for (const token of structured.extraTokens) {
				if (typeof token === "string") {
					collectNameTextTokens(collected, token);
					const trimmed = token.trim();
					if (trimmed.length >= 4 && /\d/.test(trimmed) && !extractBirthDateScrubVariants(trimmed).length) {
						addTokenCandidate(collected, trimmed, 4);
					}
				}
			}
		}
	}

	return Array.from(collected.values())
		.sort((a, b) => b.length - a.length || a.localeCompare(b))
		.slice(0, MAX_KNOWN_PATIENT_TOKENS);
}

function compileKnownPatientRegex(tokens: readonly string[]): RegExp | null {
	if (tokens.length === 0) return null;
	const sorted = [...tokens].sort((a, b) => b.length - a.length || a.localeCompare(b));
	const alternatives = sorted.map((token) =>
		escapeRegExpLiteral(token).replace(/[еёЕЁ]/g, "[её]"),
	);
	return new RegExp(
		`(?<![\\p{L}\\p{N}_])(?:${alternatives.join("|")})(?![\\p{L}\\p{N}_])`,
		"giu",
	);
}

function rebuildRegisteredPatientRegex(): void {
	const merged = new Map<string, string>();
	for (const scopeTokens of registeredPatientScrubScopes.values()) {
		for (const token of scopeTokens) {
			const key = normalizeTokenKey(token);
			if (!merged.has(key)) {
				merged.set(key, token);
			}
		}
	}
	const capped = Array.from(merged.values())
		.sort((a, b) => b.length - a.length || a.localeCompare(b))
		.slice(0, MAX_KNOWN_PATIENT_TOKENS);
	compiledKnownPatientRegex = compileKnownPatientRegex(capped);
}

/**
 * Registers known patient PII tokens for single-user client/desktop sessions (Web/Electron).
 * Do NOT call with patient data in multi-tenant API servers — pass explicit tokens to
 * `scrubKnownPatientText(text, tokens)` instead to prevent cross-tenant state sharing.
 *
 * Returns an idempotent cleanup callback safe for React effect teardown.
 */
export function registerKnownPatientScrubTokens(
	input: KnownPatientScrubInput | readonly string[],
	scopeId = "default",
): () => void {
	const tokens = extractKnownPatientScrubTokens(input);
	if (tokens.length === 0) {
		if (registeredPatientScrubScopes.delete(scopeId)) {
			rebuildRegisteredPatientRegex();
		}
		return () => {};
	}

	if (!registeredPatientScrubScopes.has(scopeId) && registeredPatientScrubScopes.size >= MAX_KNOWN_PATIENT_SCOPES) {
		const oldestKey = registeredPatientScrubScopes.keys().next().value;
		if (oldestKey !== undefined) {
			registeredPatientScrubScopes.delete(oldestKey);
		}
	}
	registeredPatientScrubScopes.delete(scopeId);
	registeredPatientScrubScopes.set(scopeId, tokens);
	rebuildRegisteredPatientRegex();

	return () => {
		if (registeredPatientScrubScopes.get(scopeId) === tokens) {
			registeredPatientScrubScopes.delete(scopeId);
			rebuildRegisteredPatientRegex();
		}
	};
}

/**
 * Clears registered patient scrub tokens for one scope, or all scopes if omitted.
 */
export function clearKnownPatientScrubTokens(scopeId?: string): void {
	if (scopeId !== undefined) {
		if (registeredPatientScrubScopes.delete(scopeId)) {
			rebuildRegisteredPatientRegex();
		}
		return;
	}
	if (registeredPatientScrubScopes.size > 0) {
		registeredPatientScrubScopes.clear();
		compiledKnownPatientRegex = null;
	}
}

/**
 * Masks known patient PII tokens (names, translit, 5 DOB formats, card number) in freeform text.
 * Pure when `tokensOrInput` is provided; uses registered session tokens when omitted.
 */
export function scrubKnownPatientText(
	text: string,
	tokensOrInput?: KnownPatientScrubInput | readonly string[],
): string {
	if (!text || typeof text !== "string") return text;
	const rx =
		tokensOrInput !== undefined
			? compileKnownPatientRegex(extractKnownPatientScrubTokens(tokensOrInput))
			: compiledKnownPatientRegex;
	if (!rx) return text;
	return text.replace(rx, KNOWN_PATIENT_PLACEHOLDER);
}

function maskFilePathPreservingExtension(rawPath: string): string {
	const punctMatch = TRAILING_PATH_PUNCT_PATTERN.exec(rawPath);
	const trailingPunct = punctMatch ? punctMatch[0] : "";
	const core = trailingPunct ? rawPath.slice(0, -trailingPunct.length) : rawPath;
	const lastSep = Math.max(core.lastIndexOf("\\"), core.lastIndexOf("/"));
	const baseName = lastSep >= 0 ? core.slice(lastSep + 1) : core;
	const extMatch = FILE_EXTENSION_PATTERN.exec(baseName);
	const ext = extMatch ? extMatch[1] ?? "" : "";
	return `[ПУТЬ_СКРЫТ]${ext}${trailingPunct}`;
}

function maskLocalFilePaths(value: string): string {
	const hasLocalHint = LOCAL_PATH_HINT_PATTERN.test(value);
	const hasSensitivePosixPath = value.includes("/") && SENSITIVE_FILE_EXT_PATTERN.test(value);
	if (!hasLocalHint && !hasSensitivePosixPath) {
		return value;
	}
	let result = value;
	if (hasLocalHint) {
		result = result.replace(QUOTED_WINDOWS_PATH_PATTERN, (match, quote: string) => {
			const inner = match.slice(1, -1);
			return `${quote}${maskFilePathPreservingExtension(inner)}${quote}`;
		});
		result = result.replace(QUOTED_POSIX_PATH_PATTERN, (match, quote: string) => {
			const inner = match.slice(1, -1);
			return `${quote}${maskFilePathPreservingExtension(inner)}${quote}`;
		});
		result = result.replace(WINDOWS_PATH_PATTERN, maskFilePathPreservingExtension);
		result = result.replace(POSIX_PATH_PATTERN, maskFilePathPreservingExtension);
	}
	if (hasSensitivePosixPath) {
		result = result.replace(QUOTED_POSIX_SENSITIVE_EXT_PATH_PATTERN, (match, quote: string) => {
			const inner = match.slice(1, -1);
			return `${quote}${maskFilePathPreservingExtension(inner)}${quote}`;
		});
		result = result.replace(POSIX_SENSITIVE_EXT_PATH_PATTERN, maskFilePathPreservingExtension);
	}
	return result;
}

/**
 * Проверяет, является ли имя свойства чувствительным ключом (пароль, токен, карта, и т.д.)
 */
export function isSensitiveKey(key: string): boolean {
	if (!key || typeof key !== "string") return false;
	const trimmed = key.trim();
	return SENSITIVE_KEY_PATTERNS.some((pattern) => pattern.test(trimmed));
}

/**
 * Маскирует строковые данные (JWT, Bearer-токены, номера карт, СНИЛС, паспорта, URL-параметры).
 */
export function sanitizeString(value: string): string {
	if (!value || typeof value !== "string") return value;

	let result = value;

	// 1. Mask JWT tokens
	result = result.replace(JWT_PATTERN, "[JWT_ТОКЕН_СКРЫТ]");

	// 2. Mask Bearer authorization headers
	result = result.replace(BEARER_PATTERN, "Bearer [ТОКЕН_СКРЫТ]");

	// 3. Mask Basic authorization headers
	result = result.replace(BASIC_AUTH_PATTERN, "Basic [ТОКЕН_СКРЫТ]");

	// 3.5. Mask raw AI/search provider API keys before numeric/ICD patterns can fragment them
	result = result.replace(PROVIDER_API_KEY_PATTERN, "[API_КЛЮЧ_СКРЫТ]");

	// 4. Mask credit card numbers (keep first 4 and last 4 digits)
	result = result.replace(CARD_NUMBER_PATTERN, (match) => {
		const digits = match.replace(/\D/g, "");
		if (digits.length === 16) {
			return `${digits.slice(0, 4)} **** **** ${digits.slice(12)}`;
		}
		return "[НОМЕР_КАРТЫ_СКРЫТ]";
	});

	// 5. Mask SNILS (keep last 2 check digits)
	result = result.replace(SNILS_PATTERN, (match) => {
		const digits = match.replace(/\D/g, "");
		if (digits.length === 11) {
			return `***-***-*** ${digits.slice(9)}`;
		}
		return "[СНИЛС_СКРЫТ]";
	});

	// 6. Mask Russian Passports
	result = result.replace(PASSPORT_PATTERN, (match) => {
		const digits = match.replace(/\D/g, "");
		if (digits.length === 10) {
			return `** ** ******${digits.slice(8)}`;
		}
		return "[ПАСПОРТ_СКРЫТ]";
	});

	// 7. Mask phones (RF +7/8 formats and international E.164) — after card/SNILS/passport
	// masks so the phone match boundaries cannot clip their digits.
	result = result.replace(RF_PHONE_PATTERN, "[ТЕЛЕФОН_СКРЫТ]");
	result = result.replace(E164_PHONE_PATTERN, "[ТЕЛЕФОН_СКРЫТ]");

	// 8. Mask Sensitive URL query parameters
	result = result.replace(SENSITIVE_URL_PARAM_PATTERN, "$1[СКРЫТО]");

	// 9. Mask ICD-10 / MKB-10 medical diagnoses in freeform strings and error messages
	result = result.replace(/\b[A-Z]\d{2}(?:\.\d{1,2})?\b/g, (match) => {
		if (/^[A-TV-Z]\d{2}(?:\.\d{1,2})?$/.test(match)) {
			return "[МКБ_СКРЫТ]";
		}
		return match;
	});

	// 10. Mask Tooth references in clinical text (e.g. "зуб 46", "зуба 36", "tooth 46", "tooth #11")
	result = result.replace(/(?:зуб[а-я]*|tooth)\s*#?\s*([1-4][1-8]|[5-8][1-5]|\d{1,2})/gi, "[ЗУБ_СКРЫТ]");

	// 11. Mask local filesystem paths (preserving file extension for debugging without leaking patient FIO)
	result = maskLocalFilePaths(result);

	// 12. Mask email addresses (including Cyrillic local parts and IDN domains)
	if (result.includes("@")) {
		result = result.replace(EMAIL_PATTERN, "[ПОЧТА_СКРЫТА]");
	}

	// 13. Mask registered known patient PII tokens (O(1) no-op when registry is empty)
	if (compiledKnownPatientRegex !== null) {
		result = result.replace(compiledKnownPatientRegex, KNOWN_PATIENT_PLACEHOLDER);
	}

	return result;
}

/**
 * Рекурсивно санитизирует любые структуры данных (объекты, массивы, примитивы, ошибки, Map, Set).
 * Защищен от циклических ссылок, глубокой рекурсии, выбрасывающих геттеров и несериализуемых типов (BigInt).
 */
export function sanitizePayload(
	payload: Record<string, unknown>,
	maxDepth?: number,
	seen?: WeakSet<object>,
	isParentSensitive?: boolean,
): Record<string, unknown>;
export function sanitizePayload(
	payload: unknown,
	maxDepth?: number,
	seen?: WeakSet<object>,
	isParentSensitive?: boolean,
): unknown;
export function sanitizePayload(
	payload: unknown,
	maxDepth = 6,
	seen: WeakSet<object> = new WeakSet(),
	isParentSensitive = false,
): unknown {
	return sanitizePayloadInternal(payload, maxDepth, seen, isParentSensitive);
}

function sanitizePayloadInternal(
	payload: unknown,
	maxDepth = 6,
	seen: WeakSet<object> = new WeakSet(),
	isParentSensitive = false,
): unknown {
	if (payload === null || payload === undefined) {
		return payload;
	}

	if (typeof payload === "string") {
		if (isParentSensitive) {
			return payload.length > 0 ? "[СКРЫТО]" : "";
		}
		return sanitizeString(payload);
	}

	if (typeof payload === "number" || typeof payload === "boolean") {
		if (isParentSensitive) {
			return "[СКРЫТО]";
		}
		return payload;
	}

	if (typeof payload === "bigint") {
		if (isParentSensitive) {
			return "[СКРЫТО]";
		}
		return `${payload.toString()}n`;
	}

	if (typeof payload === "symbol") {
		return payload.toString();
	}

	if (typeof payload === "function") {
		return `[Function: ${payload.name || "anonymous"}]`;
	}

	if (typeof payload !== "object") {
		return payload;
	}

	// DoS prevention: Handle Binary Buffers and TypedArrays without iterating millions of index keys
	if (typeof ArrayBuffer !== "undefined") {
		if (payload instanceof ArrayBuffer) {
			return `[Binary Data: ${payload.byteLength} bytes]`;
		}
		if (ArrayBuffer.isView(payload)) {
			return `[Binary Data: ${payload.byteLength} bytes]`;
		}
	}

	// Handle Date objects
	if (payload instanceof Date) {
		if (isParentSensitive) {
			return "[СКРЫТО]";
		}
		return isNaN(payload.getTime()) ? "[Invalid Date]" : payload.toISOString();
	}

	// Handle RegExp objects
	if (payload instanceof RegExp) {
		return payload.toString();
	}

	// Check recursion depth limit
	if (maxDepth <= 0) {
		return "[MAX_DEPTH_REACHED]";
	}

	// Check circular reference
	if (seen.has(payload)) {
		return "[CIRCULAR_REFERENCE]";
	}

	seen.add(payload);

	// Handle Error instances
	if (payload instanceof Error) {
		const errRecord: Record<string, unknown> = {
			name: payload.name,
			message: sanitizeString(payload.message),
		};
		if (payload.stack) {
			errRecord.stack = sanitizeString(payload.stack);
		}
		// Capture custom enumerable properties attached to Error
		for (const key of Object.keys(payload)) {
			try {
				const val: unknown = Reflect.get(payload, key);
				errRecord[key] = sanitizePayloadInternal(val, maxDepth - 1, seen, isSensitiveKey(key));
			} catch (err: unknown) {
				console.warn("[logging/sanitizer] Unreadable error property:", key, err);
				errRecord[key] = "[UNREADABLE_PROPERTY]";
			}
		}
		return errRecord;
	}

	// Handle Map instances
	if (payload instanceof Map) {
		const mapObj: Record<string, unknown> = {};
		for (const [k, v] of payload.entries()) {
			const strKey = String(k);
			const childSensitive = isSensitiveKey(strKey) || isParentSensitive;
			mapObj[strKey] = sanitizePayloadInternal(v, maxDepth - 1, seen, childSensitive);
		}
		return mapObj;
	}

	// Handle Set instances
	if (payload instanceof Set) {
		return Array.from(payload).map((item) =>
			sanitizePayloadInternal(item, maxDepth - 1, seen, isParentSensitive),
		);
	}

	// Handle Arrays
	if (Array.isArray(payload)) {
		return payload.map((item) =>
			sanitizePayloadInternal(item, maxDepth - 1, seen, isParentSensitive),
		);
	}

	// Handle Standard Objects
	const result: Record<string, unknown> = {};

	for (const key of Object.keys(payload)) {
		let value: unknown;
		try {
			value = Reflect.get(payload, key);
		} catch (err: unknown) {
			console.warn("[logging/sanitizer] Unreadable object property:", key, err);
			result[key] = "[UNREADABLE_PROPERTY]";
			continue;
		}

		const keyIsSensitive = isSensitiveKey(key) || isParentSensitive;

		if (keyIsSensitive) {
			if (value === null || value === undefined) {
				result[key] = value;
				continue;
			}
			if (typeof value === "object") {
				result[key] = sanitizePayloadInternal(value, maxDepth - 1, seen, true);
				continue;
			}
			if (typeof value === "string") {
				result[key] = value.length > 0 ? "[СКРЫТО]" : "";
				continue;
			}
			result[key] = "[СКРЫТО]";
			continue;
		}

		result[key] = sanitizePayloadInternal(value, maxDepth - 1, seen, false);
	}

	return result;
}

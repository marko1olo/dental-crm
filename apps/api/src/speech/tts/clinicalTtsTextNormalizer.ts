/**
 * clinicalTtsTextNormalizer.ts — Calm Russian clinical speech normalizer for DENTE AI Assistant TTS.
 * Reuses `@dental/shared` `stripReasoning` and `integerToWordsRu`/`RUBLE_FORMS` (SSOT 8bs)
 * plus `AiPrivacySession` for Zero-PHI cache eligibility detection.
 */

import {
	getDeclension,
	integerToWordsRu,
	parseStrictInteger,
	RUBLE_FORMS,
	stripReasoning,
	type WordDeclension,
} from "@dental/shared";
import { AiPrivacySession } from "../../ai/privacy/aiPrivacyFirewall.js";

const PERCENT_FORMS: WordDeclension = ["процент", "процента", "процентов"];
const MILLIMETER_FORMS: WordDeclension = ["миллиметр", "миллиметра", "миллиметров"];
const MILLILITER_FORMS: WordDeclension = ["миллилитр", "миллилитра", "миллилитров"];
const MILLIGRAM_FORMS: WordDeclension = ["миллиграмм", "миллиграмма", "миллиграммов"];

const FDI_ORDINAL_NOMINATIVE_RU: Readonly<Record<string, string>> = Object.freeze({
	"11": "одиннадцатый",
	"12": "двенадцатый",
	"13": "тринадцатый",
	"14": "четырнадцатый",
	"15": "пятнадцатый",
	"16": "шестнадцатый",
	"17": "семнадцатый",
	"18": "восемнадцатый",
	"21": "двадцать первый",
	"22": "двадцать второй",
	"23": "двадцать третий",
	"24": "двадцать четвёртый",
	"25": "двадцать пятый",
	"26": "двадцать шестой",
	"27": "двадцать седьмой",
	"28": "двадцать восьмой",
	"31": "тридцать первый",
	"32": "тридцать второй",
	"33": "тридцать третий",
	"34": "тридцать четвёртый",
	"35": "тридцать пятый",
	"36": "тридцать шестой",
	"37": "тридцать седьмой",
	"38": "тридцать восьмой",
	"41": "сорок первый",
	"42": "сорок второй",
	"43": "сорок третий",
	"44": "сорок четвёртый",
	"45": "сорок пятый",
	"46": "сорок шестой",
	"47": "сорок седьмой",
	"48": "сорок восьмой",
	"51": "пятьдесят первый",
	"52": "пятьдесят второй",
	"53": "пятьдесят третий",
	"54": "пятьдесят четвёртый",
	"55": "пятьдесят пятый",
	"61": "шестьдесят первый",
	"62": "шестьдесят второй",
	"63": "шестьдесят третий",
	"64": "шестьдесят четвёртый",
	"65": "шестьдесят пятый",
	"71": "семьдесят первый",
	"72": "семьдесят второй",
	"73": "семьдесят третий",
	"74": "семьдесят четвёртый",
	"75": "семьдесят пятый",
	"81": "восемьдесят первый",
	"82": "восемьдесят второй",
	"83": "восемьдесят третий",
	"84": "восемьдесят четвёртый",
	"85": "восемьдесят пятый",
});

const UUID_RE =
	/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const LONG_TECH_ID_RE =
	/(?:^|[\s(])(?:id|uid|uuid|session_?id|patient_?id|visit_?id|invoice_?id)\s*[:=#]\s*[A-Za-z0-9_-]{6,}\b/gi;
const SHORT_HEX_REF_RE = /#[0-9a-f]{6,}\b/gi;
const SPEAKABLE_CHAR_RE = /[а-яА-ЯёЁa-zA-Z0-9]/g;
const PROTECTED_ABBREV_RE = /(?:^|[\s(])(?:т\.д|т\.е|т\.п|см|др|пр|ул|г|руб|коп|им|стр|кв|д)\.$/i;

function unescapeJsonSpeechString(raw: string): string {
	return raw.replace(/\\(["\\/bfnrt])/g, (_match, ch: string) => {
		switch (ch) {
			case "n":
				return "\n";
			case "r":
				return " ";
			case "t":
				return " ";
			case '"':
				return '"';
			case "\\":
				return "\\";
			case "/":
				return "/";
			default:
				return "";
		}
	});
}

function extractLeakedJsonTextField(input: string): string {
	const trimmed = input.trim();
	if (!trimmed.includes('"text"')) return trimmed;
	const exact = trimmed.match(/"text"\s*:\s*"((?:[^"\\]|\\.)*)"/s);
	if (exact?.[1]) {
		return unescapeJsonSpeechString(exact[1]).trim();
	}
	return trimmed;
}

function parseGroupedRubles(rawIntPart: string): number | null {
	const digits = rawIntPart.replace(/[\s\u00a0\u202f]/g, "");
	if (!/^\d{1,12}$/.test(digits)) return null;
	const parsed = parseStrictInteger(digits, 10);
	return parsed !== null && Number.isSafeInteger(parsed) ? parsed : null;
}

function formatNumberUnitRu(rawNum: string, forms: WordDeclension): string {
	const normalized = rawNum.replace(",", ".");
	const isFractional = normalized.includes(".");
	if (isFractional) {
		return `${rawNum} ${forms[1]}`;
	}
	const parsed = parseStrictInteger(normalized, 10);
	if (parsed === null) {
		return `${rawNum} ${forms[2]}`;
	}
	return `${rawNum} ${getDeclension(parsed, forms)}`;
}

function expandRublesAmount(rawAmount: string): string {
	const cleaned = rawAmount.trim();
	const match = /^(\d{1,3}(?:[\s\u00a0\u202f]\d{3})+|\d+)(?:[.,](\d{1,2}))?$/.exec(cleaned);
	if (!match?.[1]) return cleaned;
	const rubles = parseGroupedRubles(match[1]);
	if (rubles === null) return cleaned;
	const rublesWords = integerToWordsRu(rubles, RUBLE_FORMS, false);
	if (match[2]) {
		const padded = match[2].padEnd(2, "0");
		const parsedKop = parseStrictInteger(padded, 10);
		if (parsedKop !== null && parsedKop > 0) {
			return `${rublesWords} ${parsedKop} копеек`;
		}
	}
	return rublesWords;
}

function expandFdiToothMention(
	match: string,
	rawPrefix: string,
	q: string,
	t: string,
): string {
	const code = `${q}${t}`;
	const ordinal = FDI_ORDINAL_NOMINATIVE_RU[code];
	if (!ordinal) return match;
	const lowerPrefix = rawPrefix.toLowerCase();
	if (lowerPrefix.startsWith("зуба")) return `${ordinal} зуб`;
	if (lowerPrefix.startsWith("зубе")) return `${ordinal} зубе`;
	return `${ordinal} зуб`;
}

function stripMarkdownTablesAndCode(input: string): string {
	let out = input;
	// Remove fenced code blocks completely
	out = out.replace(/```[\s\S]*?```/g, " ");
	// Remove inline code ticks while keeping readable clinical text if not technical JSON/code
	out = out.replace(/`([^`]{1,80})`/g, (_m, inner: string) => {
		if (/[{}[\]=<>/:;]/.test(inner)) return " ";
		return ` ${inner} `;
	});
	// Convert markdown links [label](url) -> label
	out = out.replace(/\[([^\]]{1,120})\]\((?:https?:\/\/|\/)[^)]+\)/g, "$1");
	// Strip markdown table separator rows and pipes
	out = out.replace(/^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?\s*$/gm, " ");
	out = out.replace(/\|/g, ", ");
	return out;
}

function splitIntoCleanSentences(text: string): string[] {
	const sentences: string[] = [];
	let current = "";
	const tokens = text.split(/\s+/).filter(Boolean);

	for (const token of tokens) {
		current = current ? `${current} ${token}` : token;
		const endsSentence = /[.!?]$/.test(token) && !PROTECTED_ABBREV_RE.test(current);
		if (endsSentence) {
			sentences.push(current.trim());
			current = "";
		}
	}
	if (current.trim()) {
		sentences.push(current.trim());
	}
	return sentences;
}

function trimToSentenceBudget(text: string, maxChars: number): string {
	if (maxChars <= 0 || text.length <= maxChars) return text;
	const sentences = splitIntoCleanSentences(text);
	let acc = "";
	for (const sentence of sentences) {
		const candidate = acc ? `${acc} ${sentence}` : sentence;
		if (candidate.length <= maxChars) {
			acc = candidate;
		} else {
			break;
		}
	}
	if (acc.length > 0) {
		return acc;
	}

	// Single first sentence exceeds maxChars: cut cleanly on word boundary without trailing punctuation
	const safeLimit = Math.max(16, maxChars - 1);
	let cut = text.slice(0, safeLimit);
	const lastSpace = cut.lastIndexOf(" ");
	if (lastSpace >= Math.floor(safeLimit * 0.45)) {
		cut = cut.slice(0, lastSpace);
	}
	cut = cut.replace(/[,;:\-—–\s]+$/g, "").trim();
	if (!cut) {
		cut = text.slice(0, safeLimit).trim();
	}
	return /[.!?]$/.test(cut) ? cut : `${cut}.`;
}

/**
 * Checks whether cleaned text contains at least 2 speakable alphanumeric characters.
 */
export function isSpeakableTtsText(text: string | null | undefined): boolean {
	if (!text) return false;
	const matches = text.match(SPEAKABLE_CHAR_RE);
	return Boolean(matches && matches.length >= 2);
}

/**
 * Converts an assistant reply into a calm, concise spoken Russian clinical summary
 * suitable for chairside TTS playback (strips reasoning, markdown, tables, URLs, UUIDs;
 * expands FDI tooth codes, ruble amounts, №, units, dental acronyms, and prosody pauses).
 */
export function buildSpokenSummaryRu(rawText: string, maxChars = 260): string {
	if (!rawText || typeof rawText !== "string") return "";

	let clean = stripReasoning(rawText);
	clean = clean.replace(/<<<TURN_SUMMARY:[\s\S]*?(?:>>>|$)/gi, " ");
	clean = clean.replace(/<<<SUGGESTIONS:[\s\S]*?(?:>>>|$)/gi, " ");
	clean = extractLeakedJsonTextField(clean);

	// Remove leaked structured JSON key-value pairs
	clean = clean.replace(
		/["']?(?:thought|reply|tool_calls|toolName|sessionId|runId|undoBatchId)["']?\s*:\s*(?:"[^"]*"|'[^']*'|true|false|null|\d+),?/gi,
		" ",
	);

	clean = stripMarkdownTablesAndCode(clean);

	// Remove HTML tags, URLs, UUIDs, and technical IDs
	clean = clean.replace(/<[^>]+>/g, " ");
	clean = clean.replace(/https?:\/\/\S+/gi, " ");
	clean = clean.replace(UUID_RE, " ");
	clean = clean.replace(LONG_TECH_ID_RE, " ");
	clean = clean.replace(SHORT_HEX_REF_RE, " ");

	// Remove markdown list markers, headings, and formatting symbols
	clean = clean.replace(/^\s{0,3}(?:#{1,6}\s+|[-*•]\s+|\d+\)\s+)/gm, "");
	clean = clean.replace(/[*_~>`{}[\]]/g, " ");
	clean = clean.replace(/\r?\n+/g, ". ");

	// Dental clinical acronyms (RU phonetics)
	clean = clean.replace(/(?<![а-яА-ЯёЁa-zA-Z0-9])NaOCl(?![а-яА-ЯёЁa-zA-Z0-9])/gi, "гипохлорит натрия");
	clean = clean.replace(/(?<![а-яА-ЯёЁa-zA-Z0-9])EDTA(?![а-яА-ЯёЁa-zA-Z0-9])/gi, "ЭДТА");
	clean = clean.replace(/(?<![а-яА-ЯёЁa-zA-Z0-9])КЛКТ(?![а-яА-ЯёЁa-zA-Z0-9])/gi, "ка-эл-ка-тэ");
	clean = clean.replace(/(?<![а-яА-ЯёЁa-zA-Z0-9])ОПТГ(?![а-яА-ЯёЁa-zA-Z0-9])/gi, "о-пэ-тэ-гэ");
	clean = clean.replace(/(?<![а-яА-ЯёЁa-zA-Z0-9])МТА(?![а-яА-ЯёЁa-zA-Z0-9])/gi, "эм-тэ-а");

	// FDI tooth references ("зуб 16", "зуб 1.6", "#36")
	clean = clean.replace(
		/(?<![а-яА-ЯёЁ0-9])(зуб(?:а|е|у|ом)?\s*#?|#)([1-8])\.?([1-8])(?![0-9])/gi,
		(match, prefix: string, q: string, t: string) =>
			expandFdiToothMention(match, prefix, q, t),
	);

	// Currency amounts ("12 500 ₽", "4500 руб.", "1 200,50 ₽")
	clean = clean.replace(
		/(\d{1,3}(?:[\s\u00a0\u202f]\d{3})+|\d+)(?:([.,]\d{1,2}))?\s*(?:₽|руб\.?(?![а-яА-ЯёЁa-zA-Z]))/gi,
		(_m, intPart: string, fracPart?: string) =>
			expandRublesAmount(fracPart ? `${intPart}${fracPart}` : intPart),
	);
	clean = clean.replace(/₽/g, " рублей ");

	// Number sign "№"
	clean = clean.replace(/№\s*(\d+)/g, "номер $1");
	clean = clean.replace(/№/g, "номер ");

	// Percentages and clinical measurement units
	clean = clean.replace(/(\d+(?:[.,]\d+)?)\s*%/g, (_m, n: string) =>
		formatNumberUnitRu(n, PERCENT_FORMS),
	);
	clean = clean.replace(
		/(\d+(?:[.,]\d+)?)\s*Н\s*[·*]\s*см(?![а-яА-ЯёЁa-zA-Z])/gi,
		"$1 ньютон-сантиметров",
	);
	clean = clean.replace(
		/(\d+(?:[.,]\d+)?)\s*мм(?![а-яА-ЯёЁa-zA-Z])/gi,
		(_m, n: string) => formatNumberUnitRu(n, MILLIMETER_FORMS),
	);
	clean = clean.replace(
		/(\d+(?:[.,]\d+)?)\s*мл(?![а-яА-ЯёЁa-zA-Z])/gi,
		(_m, n: string) => formatNumberUnitRu(n, MILLILITER_FORMS),
	);
	clean = clean.replace(
		/(\d+(?:[.,]\d+)?)\s*мг(?![а-яА-ЯёЁa-zA-Z])/gi,
		(_m, n: string) => formatNumberUnitRu(n, MILLIGRAM_FORMS),
	);

	// Strip emojis, zero-width chars, and unpronounceable symbols
	clean = clean.replace(
		/[\u{10000}-\u{10FFFF}\u2600-\u27BF\u2300-\u23FF\u2B50\u2B55\u200B-\u200F\uFEFF\u00AD\uFE0E\uFE0F\u200D\u20E3]/gu,
		" ",
	);
	clean = clean.replace(/[@^\\+=]/g, " ");

	// Natural prosody pauses (lesson from espeak-ng / Gemini TTS)
	clean = clean.replace(/\(([^()]{1,120})\)/g, ", $1, ");
	clean = clean.replace(/[()]/g, " ");
	clean = clean.replace(/\s*[—–]\s*/g, ", ");
	clean = clean.replace(/…/g, "...");
	clean = clean.replace(/\.{4,}/g, "...");
	clean = clean.replace(/\.{3}(?=\s+[а-яёa-z])/g, ", ");
	clean = clean.replace(/\.{3}/g, ". ");

	// Collapse punctuation and whitespace artifacts
	clean = clean.replace(/\s+([,.?!;:])/g, "$1");
	clean = clean.replace(/([.?!])\s*[.?!]+/g, "$1");
	clean = clean.replace(/(?:,\s*){2,}/g, ", ");
	clean = clean.replace(/,\s*([.?!])/g, "$1");
	clean = clean.replace(/([.?!])\s*,/g, "$1");
	clean = clean.replace(/\s+/g, " ").trim();
	clean = clean.replace(/^[,;:.!?\s]+/, "").trim();
	clean = clean.replace(/[,;:\s]+$/, "").trim();

	if (!isSpeakableTtsText(clean)) {
		return "";
	}

	const boundedMax = Number.isFinite(maxChars) ? Math.max(40, Math.min(600, Math.floor(maxChars))) : 260;
	return trimToSentenceBudget(clean, boundedMax);
}

/**
 * Alias matching 08S specification (`cleanClinicalTtsText`).
 */
export const cleanClinicalTtsText = buildSpokenSummaryRu;

/**
 * Detects whether a phrase contains likely patient PII/PHI (names, phones, birth dates,
 * emails, SNILS, passports, addresses, or UUIDs) so TTS server cache NEVER stores
 * patient-identifying audio clips (152-FZ + 08S §5.2 rule #5).
 */
export function hasLikelyPhiForTtsCache(text: string): boolean {
	if (!text || !text.trim()) return false;
	if (UUID_RE.test(text)) {
		UUID_RE.lastIndex = 0;
		return true;
	}
	UUID_RE.lastIndex = 0;
	// Standalone DD.MM.YYYY or YYYY-MM-DD dates in spoken replies are patient/appointment specific — skip cache
	if (/\b(?:\d{2}\.\d{2}\.\d{4}|\d{4}-\d{2}-\d{2})\b/.test(text)) {
		return true;
	}
	// Patient-specific monetary totals ("12 500 ₽", "4500 руб.", "пять тысяч рублей") must never be shared across sessions
	if (
		/(?:\d[\d\s\u00a0\u202f.,]*\s*(?:₽|руб(?:\.|л[яейью])?)|(?<![а-яА-ЯёЁ])рубл(?:ь|я|ей)(?![а-яА-ЯёЁ]))/i.test(
			text,
		)
	) {
		return true;
	}
	const session = new AiPrivacySession("anonymized_cloud", true);
	session.sanitizeText(text);
	return session.replacementCount > 0;
}

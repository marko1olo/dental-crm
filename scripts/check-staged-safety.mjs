#!/usr/bin/env node
/**
 * @file check-staged-safety.mjs
 * @description Инспектор безопасности диффа (Diff Safety & Anti-Blind-Kitten Gate).
 *
 * Создан по прямому требованию Создателя:
 * «еще больше коммит и тестовые проверки в любое время доулучшь и универсально сделай
 *  чтобы агенты нормально фиксили ан е как слепые ленивые котята».
 *
 * НАЗНАЧЕНИЕ:
 * Проверяет git diff (staged перед коммитом или текущий дифф в любое время).
 * Категорически запрещает добавлять в боевой код:
 * 1. `as any`, `: any`, `as unknown as`, `as never` (слепая эрозия типов).
 * 2. `!` non-null assertions (слепая надежда вместо guard-clause).
 * 3. `// @ts-ignore`, `// @ts-nocheck`, `// biome-ignore` (подавление компилятора).
 * 4. `console.log()` в боевом API / Web коде (мусор в логах).
 * 5. `/ 100` на денежных полях в UI (деление float в обход money.ts).
 * 6. `uppercase` на кнопках, чипах, табах (нарушение Мандата 8am).
 * 7. Цирковые хардкодные цвета на кнопках (bg-amber-100, text-yellow-600).
 * 8. Утечки ТЗ и дев-жаргона в UI («1 клик», «modeFit»).
 *
 * ЗАПУСК:
 *   node scripts/check-staged-safety.mjs           # Проверка staged диффа перед коммитом
 *   node scripts/check-staged-safety.mjs --all     # Проверка всех незакоммиченных изменений (in-flight)
 *   npm run check:diff                             # Запуск в любое время
 */

import { execFileSync, execSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { scanTestSource } from "./lib/code-health-ast.mjs";
import {
	buildTopology,
	classifySurface,
	clientUsageIn,
	collectClientUsage,
	collectServerRoutes,
	collectZeroUiApiExports,
	extractExportedApiFunctions,
	isApiServiceModulePath,
	pathsMatch,
	surfaceInternal,
} from "./lib/route-topology.mjs";
import { printAdaptiveFailureDiagnosis } from "./manifests/failure-manifestos.mjs";
import { isAllowlistedFullscreenStudioDialog } from "./lib/ui-purity-rules.mjs";

const isAll = process.argv.includes("--all") || process.argv.includes("-a");

function getDiff() {
	try {
		if (isAll) {
			// Проверяем весь рабочий дифф (staged + unstaged)
			return execSync("git diff HEAD", { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
		}
		// По умолчанию проверяем только то, что подготовлено к коммиту (staged)
		const stagedDiff = execSync("git diff --cached", { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
		if (stagedDiff.trim().length > 0) {
			return stagedDiff;
		}
		// Если ничего не застейджено, но скрипт вызван руками — проверим обычный diff
		return execSync("git diff", { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
	} catch (err) {
		console.warn("[WARN] Не удалось получить git diff:", err.message);
		return "";
	}
}

export function isTestFile(filePath) {
	const norm = filePath.replace(/\\/g, "/");
	return norm.includes("/tests/") || norm.includes("/__tests__/") || norm.includes(".test.") || norm.includes(".spec.");
}

export function isDocOrScriptFile(filePath) {
	const norm = filePath.replace(/\\/g, "/");
	if (norm.endsWith(".md") || norm.endsWith(".json") || norm.endsWith(".txt") || norm.endsWith(".sql")) return true;
	if (norm.startsWith("scripts/") || norm.startsWith("electron/scripts/")) return true;
	if (norm.startsWith(".agents/") && norm.includes("/scripts/")) return true;
	if (norm.includes("/sampleData/") || norm.includes("/demo/")) return true;
	return false;
}

const STATUTORY_ACT_REGISTRY_NAME_RE =
	/\b(?:const|let|var)\s+[A-Z0-9_]*(?:STATUTORY_ACTS|NORMATIVE_ACTS|REGULATORY_ACTS|ORDER_CODES|SCRUB|FORBIDDEN|STOP_WORDS|BANNED|BLACKLIST|BLOCKLIST|DENYLIST|ALLOWLIST|WHITELIST)[A-Z0-9_]*\b/;

/**
 * Computes line numbers belonging to explicit non-UI normalization/blocklist/allowlist
 * Set/Map/array declarations (`const KNOWN_STATUTORY_ACTS = new Set([...])`) so legal
 * scrubbing dictionaries don't trip ANTI_BLIND_DEV_JARGON while real UI strings still fail.
 * Only applies outside JSX/UI props (`label`, `title`, `placeholder`, `toast`, etc.).
 */
function findRegistryDictionaryLines(sourceText) {
	const exempt = new Set();
	if (!sourceText || !STATUTORY_ACT_REGISTRY_NAME_RE.test(sourceText)) return exempt;
	const lines = sourceText.split("\n");
	let inDict = false;
	let depth = 0;
	let seenOpen = false;
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		if (!inDict) {
			if (
				STATUTORY_ACT_REGISTRY_NAME_RE.test(line) &&
				/=\s*(?:new\s+(?:Set|Map)\b|\[)/.test(line) &&
				!/\b(?:label|title|subtitle|description|heading|placeholder|message|text|toast|showToast|aria-label)\b/i.test(line)
			) {
				inDict = true;
				seenOpen = false;
				depth = 0;
			}
		}
		if (inDict) {
			const clean = line.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`|\/\/.*$/g, "");
			for (const ch of clean) {
				if (ch === "(" || ch === "[" || ch === "{") {
					depth++;
					seenOpen = true;
				} else if (ch === ")" || ch === "]" || ch === "}") {
					depth--;
				}
			}
			// Never exempt lines that contain JSX tags or UI copy keys
			if (!/<[A-Za-z]|\b(?:label|title|subtitle|description|heading|placeholder|message|toast|showToast|aria-label)\s*[:=(]/i.test(line)) {
				exempt.add(i + 1);
			}
			if (seenOpen && depth <= 0) {
				inDict = false;
			}
		}
	}
	return exempt;
}

function isLineInStatutoryRegistry(addedCode, ctx) {
	if (!ctx?.fileText || !ctx?.lineNum) return false;
	if (!ctx.filePath || (!ctx.filePath.startsWith("packages/shared/") && !ctx.filePath.startsWith("apps/api/"))) {
		return false;
	}
	if (!ctx.statutoryExemptLines) {
		ctx.statutoryExemptLines = findRegistryDictionaryLines(ctx.fileText);
	}
	if (!ctx.statutoryExemptLines.has(ctx.lineNum)) return false;
	// Extra safety: the line itself must be a pure quoted statutory/code token (not prose/sentence)
	const trimmed = addedCode.trim();
	return /^["'`][^"'`\n]{2,24}["'`]\s*[,;\]\)]?$/.test(trimmed);
}

/**
 * Checks whether a single added line inside `FORBIDDEN_DIFF_PATTERNS` should be skipped.
 */
function shouldSkipRuleOnLine(pattern, line, ctx) {
	if (pattern.skipIfLine && pattern.skipIfLine(line, ctx)) return true;
	return false;
}

/**
 * Однопроходно убирает из строки кода содержимое литералов и комментарии (`//...`, inline `/*...*\/`),
 * чтобы regex видел ТОЛЬКО код. Исправляет 2 реальных обхода прежней regex-версии:
 *  - двойная кавычка внутри одинарных `'a"'; const x = y as any; const t = "b';` больше не съедает код;
 *  - inline-комментарий `.catch(() => /* ignore *\/ null)` больше не прячет нарушение от regex.
 */
export function codeOnly(line) {
	let out = "";
	let i = 0;
	const n = line.length;
	while (i < n) {
		const ch = line[i];
		const next = line[i + 1];
		if (ch === "/" && next === "/") {
			break;
		}
		if (ch === "/" && next === "*") {
			const end = line.indexOf("*/", i + 2);
			if (end === -1) break;
			out += " ";
			i = end + 2;
			continue;
		}
		if (ch === '"' || ch === "'" || ch === "`") {
			const quote = ch;
			out += quote + quote;
			i++;
			while (i < n) {
				if (line[i] === "\\") {
					i += 2;
					continue;
				}
				if (line[i] === quote) {
					i++;
					break;
				}
				i++;
			}
			continue;
		}
		out += ch;
		i++;
	}
	return out;
}

/**
 * Non-null assertion в ЛЮБОЙ форме: `x!.y`, `x!)`, `x!,`, `x[0]!`, `f()!`, `x!;`.
 * Не трогает `!=`, `!==`, `!x` и JSX-текст (`Готово!</b>`).
 */
export const NON_NULL_RE = /[\w\])]!(?![=<])/;
const TS_FILE_RE = /\.(?:ts|tsx|mts|cts)$/;

function toCaseInsensitivePattern(word) {
	return word
		.split("")
		.map((c) => (/[a-zA-Z]/.test(c) ? `[${c.toLowerCase()}${c.toUpperCase()}]` : c))
		.join("");
}

/**
 * Недвусмысленные финансовые корни (могут быть в любой части идентификатора и в любом регистре).
 */
const UNAMBIGUOUS_MONEY_WORDS = [
	"price", "amount", "cost", "payout", "wage", "salary",
	"discount", "commission", "subtotal", "invoice", "cashback",
	"payroll", "balance", "kopeck", "gross", "ruble", "kop"
];
const UNAMBIGUOUS_MONEY_PATTERN = `[a-zA-Z0-9_$]*(?:${UNAMBIGUOUS_MONEY_WORDS.map(toCaseInsensitivePattern).join("|")})[a-zA-Z0-9_$]*`;

/**
 * Чувствительные короткие корни (требуют строгих границ слов, camelCase или snake_case для предотвращения ложных срабатываний).
 *  - rub: rub, rubAmount, priceRub, price_rub (исключает scrub, shrub)
 *  - net: net, netBase, totalNet, docNet, net_base (исключает network, subnet, internet, magnet)
 *  - fee: fee, feeKopecks, doctorFee, doc_fee (исключает feedback, coffee)
 *  - vat: vat, vatPercent, totalVat, total_vat (исключает private, activate, elevation)
 *  - bill: bill, billAmount, billing, billable, totalBill
 */
const SENSITIVE_SHORT_ROOTS = [
	"\\b(?:net|fee|vat|bill|rub)\\b",
	"\\b(?:net|fee|vat|bill|rub)[A-Z_0-9][a-zA-Z0-9_$]*",
	"\\b(?:billing|billable)[a-zA-Z0-9_$]*",
	"[a-zA-Z0-9_$]*[a-z0-9](?:Net|Fee|Vat|Bill|Rub)(?:[A-Z_0-9][a-zA-Z0-9_$]*)?",
	"[a-zA-Z0-9_$]*_(?:net|fee|vat|bill|rub)(?:_[a-zA-Z0-9_$]+)?",
].join("|");

export const MONEY_IDENTIFIER_PATTERN = `(?:${UNAMBIGUOUS_MONEY_PATTERN}|${SENSITIVE_SHORT_ROOTS})`;

/**
 * Числовые коэффициенты ручной конвертации денег: 100, 100n, 100.0, 0.01, .01, 0.010.
 * Lookbehind (?<![\w.]) и Lookahead (?![\w.]) гарантируют совпадение точных значений (не 1000 и не 1.01).
 */
export const RAW_MONEY_NUM_PATTERN = "(?<![\\w.])(?:100(?:n|\\.0+)?|0?\\.010*)(?![\\w.])";

// Денежная переменная слева: moneyId ... [* или /] ... NUM
const LEFT_MONEY_MATH = `\\b${MONEY_IDENTIFIER_PATTERN}(?:\\s*[\\*\\/]\\s*\\(?\\s*[\\w$.]+\\s*\\)?)*\\s*[\\*\\/]\\s*\\(?\\s*${RAW_MONEY_NUM_PATTERN}`;

// Денежная переменная справа: NUM ... [* или /] ... moneyId
const RIGHT_MONEY_MATH = `${RAW_MONEY_NUM_PATTERN}\\s*[\\*\\/]\\s*\\(?(?:\\s*[\\w$.]+\\s*[\\*\\/]\\s*\\(?)*\\s*${MONEY_IDENTIFIER_PATTERN}\\b`;

export const RAW_MONEY_MATH_RE = new RegExp(`(?:${LEFT_MONEY_MATH}|${RIGHT_MONEY_MATH})`);

export const FORBIDDEN_DIFF_PATTERNS = [
	{
		rule: "ANTI_BLIND_AS_ANY",
		regex: /(?:\bas\s*\(\s*any\s*\)|\bas\s+any\b|:\s*any\b|<any>|=\s*any\b|\bany\[\]|\|\s*any\b|\bany\s*\||\bRecord\s*<\s*[^,>]+\s*,\s*any\s*>|\btype\s+[A-Za-z0-9_$]+\s*=\s*any\s*;?)/,
		onlyCode: true,
		onlyExt: TS_FILE_RE,
		severity: "CRITICAL",
		title: "Явный тип или каст 'any' (: any, as any, as (any), Record<string, any>, | any, type X = any, any[])",
		message: "Ты добавил 'any' вместо строгой типизации. Запрещено вести себя как слепой котёнок — объяви строгий DTO-интерфейс или Zod-схему!",
		gateKey: "TYPE_RATCHET",
	},
	{
		rule: "ANTI_BLIND_ZOD_ANY",
		regex: /\bz\.any\s*\(/,
		onlyCode: true,
		onlyExt: TS_FILE_RE,
		severity: "CRITICAL",
		title: "Дыра в валидации Zod: z.any()",
		message: "Запрещено использовать z.any() в схемах валидации. Используй строгий контракт или z.unknown() с дальнейшей валидацией!",
		gateKey: "TYPE_RATCHET",
	},
	{
		rule: "ANTI_BLIND_DOUBLE_CAST",
		regex: /\bas\s+(?:unknown\s*\)*\s*as|any\s*\)*\s*as|never\b)/,
		onlyCode: true,
		onlyExt: TS_FILE_RE,
		severity: "CRITICAL",
		title: "Двойной каст 'as unknown as', '(x as unknown) as T' или 'as never'",
		message: "Ты добавил слепой каст (as unknown as / (x as unknown) as T / as never), пытаясь обмануть компилятор TypeScript. Это саботаж типизации!",
		gateKey: "TYPE_RATCHET",
	},
	{
		rule: "ANTI_BLIND_NON_NULL",
		regex: NON_NULL_RE,
		onlyCode: true,
		onlyExt: TS_FILE_RE,
		severity: "HIGH",
		title: "Non-null assertion (!)",
		message: "Ты добавил оператор '!' вместо guard-clause проверки на null/undefined. При отсутствии данных приложение упадёт с TypeError!",
		gateKey: "TYPESCRIPT_COMPILER",
	},
	{
		rule: "ANTI_BLIND_EMPTY_CATCH",
		regex: /catch\s*(?:\([^)]*\))?\s*\{\s*\}/,
		severity: "CRITICAL",
		title: "Глухое проглатывание ошибки (empty catch {})",
		message: "Ты оставил пустой блок catch {}. Ошибки обязаны логироваться через req.log/logger или обрабатываться с человеческим тостом!",
		gateKey: "TYPESCRIPT_COMPILER",
	},
	{
		rule: "ANTI_BLIND_SWALLOWED_PROMISE",
		regex: /\.catch\s*\(\s*(?:\([^)]*\)|[a-zA-Z_$][\w$]*)\s*=>\s*(?:\{\s*\}|undefined|null)\s*\)/,
		onlyCode: true,
		severity: "CRITICAL",
		title: "Тихое проглатывание rejected Promise (.catch(() => {} / null / undefined))",
		message: "Запрещено глотать ошибки промисов молча! Логируй ошибку через logger/req.log или возвращай явный отказ пользователю.",
		gateKey: "TYPESCRIPT_COMPILER",
	},
	{
		rule: "ANTI_BLIND_TEST_ENV_SNIFF",
		regex: /\bprocess\.env\.(?:VITEST|VITEST_WORKER_ID|JEST_WORKER_ID|NODE_TEST_CONTEXT)\b/,
		onlyCode: true,
		onlyExt: TS_FILE_RE,
		severity: "CRITICAL",
		title: "Боевой код нюхает тест-раннер (process.env.VITEST / NODE_TEST_CONTEXT)",
		message: "Боевой код не имеет права менять поведение под тест-раннер! Передавай зависимости через DI/параметры, а не проверяй VITEST в рантайме.",
		gateKey: "UNIT_TESTS",
	},
	{
		rule: "ANTI_BLIND_WINDOW_DIALOG",
		regex: /\bwindow\.(alert|confirm|prompt)\s*\(/,
		severity: "CRITICAL",
		title: "Браузерное всплывающее окно (window.alert/confirm/prompt)",
		message: "Мандат 8e категорически запрещает window.alert/confirm/prompt. Используй неблокирующие тосты или Bottom Sheet шторки!",
		gateKey: "BUTTON_STYLES",
	},
	{
		rule: "ANTI_BLIND_MOCK_PATIENT",
		regex: /(?:patientName|clientName|doctorName)\s*[:=]\s*["'](?:Иванов|Петров|Сидоров|Смирнов|Test|Тест|Тестовый)["']/i,
		severity: "CRITICAL",
		title: "Хардкодный пациент или врач в боевом коде",
		message: "Zero-Mock-Defaults: запрещено зашивать вымышленных пациентов или врачей в пропсы! Используй null с честным Empty State.",
		gateKey: "MOCK_DEFAULTS",
	},
	{
		rule: "ANTI_BLIND_SUPPRESSION",
		regex: /(?:\/\/|\/\*)\s*(@ts-ignore|@ts-nocheck|@ts-expect-error|biome-ignore|eslint-disable)/,
		severity: "CRITICAL",
		title: "Подавление компилятора или линтера",
		message: "Ты добавил комментарий подавления (@ts-ignore / @ts-expect-error / biome-ignore). Замазывание ошибок категорически запрещено!",
		gateKey: "TYPE_RATCHET",
	},
	{
		rule: "ANTI_BLIND_CONSOLE_LOG",
		regex: /\bconsole\.(log|debug|info)\(/,
		severity: "MEDIUM",
		title: "Неструктурированный console.log",
		message: "В боевом коде запрещён console.log. В API используй Fastify logger (req.log), на фронтенде — структурированный логгер.",
		gateKey: "TYPESCRIPT_COMPILER",
	},
	{
		rule: "ANTI_BLIND_RAW_MONEY_MATH",
		regex: RAW_MONEY_MATH_RE,
		onlyCode: true,
		severity: "CRITICAL",
		title: "Ручные float-расчёты денег (/ 100, * 0.01, * 100)",
		message: "Запрещены ручные вычисления и конвертации денег (/ 100, * 0.01, * .01, * 100) в обход @dental/shared/src/money.ts. Опасность потери копеек из-за IEEE-754 float! Используй kopecksToRubles(), rublesToKopecks(), calculatePercentDiscountKopecks().",
		gateKey: "DICE_AUDIT",
	},
	{
		rule: "ANTI_BLIND_HARD_RELOAD",
		regex: /\bwindow\.location\.(?:reload\s*\(|href\s*=)/,
		severity: "CRITICAL",
		title: "Аппаратный перезапуск экрана (F5 / location.reload)",
		message: "Мандат 8d/8zq категорически запрещает F5-перезагрузки (window.location.reload). Обновляй состояние реактивно через React Query invalidation или store dispatch!",
		gateKey: "BUTTON_STYLES",
	},
	{
		rule: "ANTI_BLIND_POTEMKIN_TIMEOUT",
		regex: /\bsetTimeout\s*\(\s*(?:[^,]+,\s*(?:1000|1500|2000|3000|5000)\b)/,
		severity: "HIGH",
		title: "Потёмкинский тайм-аут (fake setTimeout delay)",
		message: "Мандат 8e/8n запрещает симуляцию асинхронности через setTimeout(1500). Работа в DENTE реальна: промис -> Fastify -> PG18 -> UI!",
		gateKey: "MOCK_DEFAULTS",
	},
	{
		rule: "ANTI_BLIND_UPPERCASE",
		regex: /\buppercase\b/,
		severity: "MEDIUM",
		title: "Запрещённый UPPERCASE (Мандат 8am)",
		message: "Капслок на кнопках, табах и чипах запрещён. Строго Sentence case («Сохранить», «Новый приём»).",
		gateKey: "BUTTON_STYLES",
	},
	{
		rule: "ANTI_BLIND_CIRCUS_COLORS",
		regex: /\b(bg-amber-100|text-yellow-600|border-amber-400|bg-purple-100|bg-orange-100)\b/,
		severity: "MEDIUM",
		title: "Цирковые хардкодные цвета на кнопках",
		message: "Хардкодный цвет кнопки запрещён. Используй только семантические токены: var(--primary), var(--paper), var(--line).",
		gateKey: "BUTTON_STYLES",
	},
	{
		rule: "ANTI_BLIND_DEV_JARGON",
		regex: /(?:1[- ](?:клик|тап)|Мандат 8[a-z]+|modeFit|\bSOAP\b|\b3-[Tt]ier\b|\bCeleron-Ready\b|\bAPI-выпуск\b|\bindexeddb\b|копеечн(?:ая|ой|ую|ые)?\s+точност|043\/у|043-1\/у|003\/у|804н|54-ФЗ|257\/у|ФФД\s*1\.2|\bTS3S3510S\b|\bArticaini\b|\bD2\s*\(Misch\))/i,
		skipIfLine: (line, ctx) => {
			if (
				/\b(?:window|globalThis|self)\.indexedDB\b|["']indexedDB["']\s+in\s+(?:window|globalThis|self)/.test(line) ||
				/^\s*(?:emit|on)ClinicEvent\(\s*["']soap:apply-protocol["']\s*,/.test(line) ||
				isLineInStatutoryRegistry(line, ctx)
			) {
				return true;
			}
			// В технических не-UI слоях (`services/`, `lib/`, `store/`) слово `IndexedDB` внутри
			// хвостового `//` или inline `/* ... */` комментария не является утечкой в UI врача —
			// при условии, что в самом коде и строковых литералах строки нарушений нет.
			const fp = ctx?.filePath || "";
			if (/^apps\/web\/src\/(?:services|lib|store)\//.test(fp) && !/\.(?:tsx|jsx)$/.test(fp)) {
				const withoutComments = line
					.replace(/\/\*[\s\S]*?\*\//g, " ")
					.replace(/(^|[^:])\/\/.*$/, "$1");
				if (/\bindexeddb\b/i.test(line) && !/(?:1[- ](?:клик|тап)|Мандат 8[a-z]+|modeFit|\bSOAP\b|\b3-[Tt]ier\b|\bCeleron-Ready\b|\bAPI-выпуск\b|\bindexeddb\b|копеечн(?:ая|ой|ую|ые)?\s+точност|043\/у|043-1\/у|003\/у|804н|54-ФЗ|257\/у|ФФД\s*1\.2|\bTS3S3510S\b|\bArticaini\b|\bD2\s*\(Misch\))/i.test(withoutComments)) {
					return true;
				}
			}
			return false;
		},
		severity: "HIGH",
		title: "Утечка ТЗ, номеров приказов, дев-жаргона или зашитых артикулов в UI",
		message:
			"ГДЕ ВРЕД: В интерфейсе врача/пациента запрещены '1 клик'/'1 тап', 'SOAP', '3-Tier', 'indexeddb', 'копеечная точность', '043/у', '804н', '54-ФЗ', '257/у', 'ФФД 1.2' и зашитые артикулы ('TS3S3510S', 'Articaini') — это пугает пациента и засоряет экран канцеляритом.\n" +
			"       НЕ ПЫТАЙСЯ ОБХОДИТЬ: не прячь строку в константу label/title и не переименовывай словарь в KNOWN_STATUTORY_ACTS ради UI-текста (исключение работает только для backend/shared Set/Map словарей нормализации и чистых кодов до 24 символов).\n" +
			"       КАК ЧИНИТЬ: замени на живой клинический русский («Медкарта приёма», «Дневник приёма», «Прайс-лист», «Касса», «Кассовый чек», «Журнал автоклавирования»).",
		gateKey: "UI_COPY_AND_BUTTON_PURITY",
	},
	{
		rule: "ANTI_BLIND_SOLID_VAR_TEAL_BTN",
		regex: /<(?:button|a)\b[^>]*className=[^>]*(?:\bbg-\[var\(--teal(?:,[^\]/]+)?\)\](?!\/)|\bbg-\[#2dd4bf\]|\bbg-teal-[34]00\b)/i,
		onlyExt: /\.tsx$|\.jsx$/,
		severity: "CRITICAL",
		title: "Кислотная циановая кнопка в Dark Mode (bg-[var(--teal)] / #2dd4bf)",
		message: "bg-[var(--teal)] в тёмной теме = #2dd4bf (вырвиглазный неон с чёрным шрифтом)! Для залитых Primary-кнопок используй строго bg-[var(--primary)] text-white, для бейджей — bg-[var(--teal-surface)].",
		gateKey: "BUTTON_STYLES",
	},
	{
		rule: "ANTI_BLIND_BLUE_DARK_CARD",
		regex: /\b(?:bg-\[#(?:1e293b|334155|0f172a)\]|(?:dark:)?bg-slate-800(?![/\w-])|(?:dark:)?bg-slate-900(?![/\w-]))/,
		onlyExt: /\.tsx$|\.jsx$|\.css$/,
		severity: "HIGH",
		title: "Синие карты slate-800/#1e293b в изумрудной тёмной теме",
		message: "Карточки #1e293b/#334155/dark:bg-slate-800 выглядят как чужеродные синие заплатки поверх тёмно-изумрудного фона DENTE! Используй bg-[var(--paper)] и bg-[var(--paper-soft)].",
		gateKey: "UI_COPY_AND_BUTTON_PURITY",
	},
	{
		rule: "ANTI_BLIND_GLOBAL_POINTER_COARSE",
		regex: /\[@media\(pointer:coarse\)\]/,
		onlyExt: /\.tsx$|\.jsx$/,
		severity: "HIGH",
		title: "Глобальный [@media(pointer:coarse)] на компонентах",
		message: "На ПК >=1024px с сенсорным экраном (pointer:coarse) раздувает все кнопки до 48px и ломает десктопную вёрстку! Используй max-md:* или html.mobile-touch-shell.",
		gateKey: "UI_XRAY_LAYOUT",
	},
	{
		rule: "ANTI_BLIND_SPREAD_RECORD_LAUNDER",
		regex: /typeof\s+[A-Za-z_$][\w$]*\s*===\s*(?:""|'')[^?\n]*\?\s*\{\s*\.\.\.\s*[A-Za-z_$][\w$]*\s*\}/,
		onlyCode: true,
		onlyExt: TS_FILE_RE,
		severity: "HIGH",
		title: "Хитрый обход `as Record<string, unknown>` через spread-клон `{ ...value }`",
		message:
			"ГДЕ ВРЕД: `{ ...value }` после `typeof value === 'object'` — это замаскированный каст без проверки `value !== null && !Array.isArray(value)`: массив молча превращается в `{ '0': ... }`, теряется прототип и плодятся лишние аллокации на каждом рендере/строке ответа.\n" +
			"       НЕ ПЫТАЙСЯ ОБХОДИТЬ: не меняй `as Record<string, unknown>` на `{ ...value }` или `Object.assign({}, value)`.\n" +
			"       КАК ЧИНИТЬ: используй канонический type guard `isPlainRecord(value)` (`@/lib/apiResponseHandler` / `@/utils/typeGuards`) или Zod `.safeParse()`.",
		gateKey: "TYPE_RATCHET",
	},
	{
		rule: "ANTI_BLIND_OBJECT_ASSIGN_LAUNDER",
		regex: /\bObject\.assign\s*\(\s*(?:\{\s*\}\s*,\s*(?:JSON\.parse|req\.body|request\.body|req\.query|res\.json|response\.json|payload|data|raw|value|input|untrusted)\b|[A-Za-z_$][\w$.]{0,40}\s*,\s*(?:JSON\.parse\s*\(|(?:await\s+)?[A-Za-z_$][\w$.]{0,30}\.json\s*\(|(?:req|request)\.(?:body|query|params)\b|untrusted\w*\b))/,
		onlyCode: true,
		onlyExt: TS_FILE_RE,
		severity: "HIGH",
		title: "Отмывание типа через `Object.assign({}, x)` / `Object.assign(typedObj, req.body / JSON.parse)` на границе I/O",
		message:
			"ГДЕ ВРЕД: `Object.assign({}, unknownVal)` и `Object.assign(typedObj, req.body / JSON.parse(...))` протаскивают невалидированный ответ сервера, `null` или массив в типизированный объект без проверки схемы.\n" +
			"       КАК ЧИНИТЬ: распарси вход через `unwrapApiEnvelope` + Zod `.safeParse()` или `isPlainRecord(val)`.",
		gateKey: "TYPE_RATCHET",
	},
	{
		rule: "ANTI_BLIND_CAST_HELPER",
		regex: /\b(?:const|function)\s+\w*[Cc]ast\w*\s*(?:<[^>]+>)?\s*=\s*(?:<[^>]+>)?\s*\([^)]*:\s*unknown[^)]*\)\s*(?::\s*[A-Za-z0-9_<>,\s|&]+)?\s*(?:=>\s*|\{\s*return\s+)[^;\n]*\bas\s+[A-Za-z]|\bfunction\s+\w*[Cc]ast\w*\s*(?:<[^>]+>)?\s*\([^)]*:\s*unknown[^)]*\)\s*(?::\s*[A-Za-z0-9_<>,\s|&]+)?\s*\{\s*return\s+[^;\n]*\bas\s+[A-Za-z]/,
		onlyCode: true,
		onlyExt: TS_FILE_RE,
		severity: "CRITICAL",
		title: "Самописная обёртка-каст (`const cast = <T>(x: unknown): T => x as T`)",
		message:
			"ГДЕ ВРЕД: ты спрятал слепой каст в helper-функцию, чтобы обмануть линтер и компилятор. В клинике это ломает контракты денег и медкарт в рантайме.\n" +
			"       КАК ЧИНИТЬ: удали helper-каст и замени на Zod `.safeParse()` или честный runtime type guard с предикатом `x is T`.",
		gateKey: "TYPE_RATCHET",
	},
	{
		rule: "ANTI_BLIND_CATCH_VOID",
		regex: /\bcatch\s*(?:\(\s*([A-Za-z_$][\w$]*)(?:\s*:\s*[^)]+)?\s*\))?\s*\{\s*(?:(?:void\s+(?:(?:String|Boolean|Number|Object|Array)\s*\(\s*[A-Za-z_$][\w$]*\s*\)|[A-Za-z_$][\w$]*)\s*;?\s*)+(?:return\s+(?:null|undefined|false|\[\]|\{\s*\}|""|''|``|0)?\s*;?\s*)?|return\s+(?:null|undefined|false|\[\]|\{\s*\}|""|''|``|0)?\s*;?\s*)\}/,
		onlyCode: true,
		onlyExt: TS_FILE_RE,
		severity: "CRITICAL",
		title: "Тихое проглатывание ошибки в catch (`catch (e) { void e; }` / `void String(e); return null;` / `catch (_) { return null / [] / {}; }`)",
		message:
			"ГДЕ ВРЕД: `void err;`, `void String(err);` и `catch (_) { return null / [] / {}; }` без логирования — это тот же глухой `catch {}`. При падении БД, сети или ККТ ошибка пропадает бесследно!\n" +
			"       КАК ЧИНИТЬ: залогируй через `request.log.warn` / `clientLogger.warn` и отдай пользователю честную ошибку с повтором (или `throw`).",
		gateKey: "TYPESCRIPT_COMPILER",
	},
	{
		rule: "ANTI_BLIND_CATCH_UI_ONLY_NO_ERROR_SINK",
		regex: /\bcatch\s*(?:\([^)]*\))?\s*\{\s*set(?:Is)?(?:Loading|Saving|Submitting|Pending|Busy|Fetching|Processing)\s*\(\s*false\s*\)\s*;?\s*\}/,
		onlyCode: true,
		onlyExt: TS_FILE_RE,
		severity: "HIGH",
		title: "Пустой error-sink в `catch`: только `setLoading(false)` без лога, тоста или `setError`",
		message:
			"ГДЕ ВРЕД: `catch (e) { setLoading(false); }` молча проглатывает сбой запроса — спиннер пропадает, а врач думает, что сохранение прошло!\n" +
			"       КАК ЧИНИТЬ: вынеси `setLoading(false)` в `finally {}`, а внутри `catch (err)` залогируй ошибку (`clientLogger.warn`) и покажи явный тост/состояние ошибки с кнопкой «Повторить».",
		gateKey: "TYPESCRIPT_COMPILER",
	},
	{
		rule: "ANTI_BLIND_ALLSETTLED_SWALLOW",
		regex: /\bPromise\.allSettled\s*\(/,
		onlyCode: true,
		onlyExt: TS_FILE_RE,
		skipIfLine: (_line, ctx) => {
			const scope = [ctx?.hunkText || "", ctx?.fileText && ctx?.lineNum ? ctx.fileText.split("\n").slice(Math.max(0, ctx.lineNum - 2), ctx.lineNum + 18).join("\n") : ""].join("\n");
			const filtersFulfilled = /\bstatus\s*===\s*["']fulfilled["']/.test(scope);
			if (!filtersFulfilled) return true;
			const handlesRejected = /\b(?:rejected|\.reason\b|log\.|warn\(|error\(|clientLogger|request\.log|fastify\.log|toast|setError|report|throw\b)/i.test(scope);
			return handlesRejected;
		},
		severity: "HIGH",
		title: "Тихий сброс ошибок в `Promise.allSettled(...)` (только `.filter(r => r.status === 'fulfilled')` без обработки `rejected`)",
		message:
			"ГДЕ ВРЕД: фильтрация `Promise.allSettled` только по `fulfilled` без логирования/учёта `rejected` (`r.reason`) молча теряет сбойные запросы клиники!\n" +
			"       КАК ЧИНИТЬ: явно проверь `r.status === 'rejected'`, залогируй `r.reason` через `request.log.warn`/`clientLogger.warn` и просигнализируй о частичном отказе.",
		gateKey: "TYPESCRIPT_COMPILER",
	},
	{
		rule: "ANTI_BLIND_CATCH_FAKE_OK",
		regex: /\bcatch(?:\s*\([^)]*\))?\s*\{[^}]*\breturn\s*\{[^}]*\bok\s*:\s*true\b/,
		onlyCode: true,
		onlyExt: TS_FILE_RE,
		severity: "CRITICAL",
		title: "Враньё о результате: `catch { return { ok: true } }`",
		message:
			"ГДЕ ВРЕД: возвращать `{ ok: true }` из блока `catch` — прямой саботаж! Сбой оплаты, отправки или сохранения превращается в фальшивый зелёный успех.\n" +
			"       КАК ЧИНИТЬ: верни `{ ok: false, error: ... }` и залогируй реальную причину сбоя.",
		gateKey: "TYPESCRIPT_COMPILER",
	},
	{
		rule: "ANTI_BLIND_UNSAFE_CLIPBOARD",
		regex: /\bnavigator\s*\??\.\s*clipboard\s*\??\.\s*writeText\s*\(/,
		onlyCode: true,
		onlyExt: /\.[cm]?[jt]sx?$/,
		skipIfLine: (line, ctx) => {
			if (ctx?.filePath?.endsWith("components/ui/CopyableValue.tsx")) return true;
			// Do NOT allow bare empty `.catch(() => {})` as "safe" clipboard handling!
			if (/\.catch\s*\(\s*(?:\([^)]*\)\s*=>\s*(?:\{\s*\}|undefined|null|false|void\s+0))\s*\)/.test(line)) {
				return false;
			}
			if (/\.catch\s*\(/.test(line)) return true;
			if (ctx?.fileText && ctx?.lineNum) {
				const lines = ctx.fileText.split("\n");
				const windowAfter = lines.slice(Math.max(0, ctx.lineNum - 1), Math.min(lines.length, ctx.lineNum + 3)).join("\n");
				if (/\.catch\s*\((?!\s*(?:\([^)]*\)\s*=>\s*(?:\{\s*\}|undefined|null|false|void\s+0))\s*\))|\.then\s*\([^,]+,/.test(windowAfter)) return true;
				const windowBefore = lines.slice(Math.max(0, ctx.lineNum - 8), Math.max(0, ctx.lineNum)).join("\n");
				if (/\btry\s*\{/.test(windowBefore) && /\bawait\b/.test(line)) return true;
			}
			return false;
		},
		severity: "HIGH",
		title: "Незащищённый `navigator.clipboard?.writeText(...)` с риском фейк-успеха",
		message:
			"ГДЕ ВРЕД: в HTTP LAN-клиниках, iframe и при отказе прав браузера `navigator.clipboard.writeText()` падает с `NotAllowedError` — а соседний `showToast('Скопировано', 'success')` врёт врачу (живой баг: HygieneStudioModal.tsx:208-210!).\n" +
			"       НЕ ПЫТАЙСЯ ОБХОДИТЬ: не глуши отказ пустым `.catch(() => {})` и не прячь за `?.`.\n" +
			"       КАК ЧИНИТЬ: используй канонический helper `copyToClinicClipboard(text)` из `@/components/ui/CopyableValue` и показывай success-тост ТОЛЬКО когда `ok === true`.",
		gateKey: "UI_COPY_AND_BUTTON_PURITY",
	},
	{
		rule: "ANTI_BLIND_FAKE_FULLSCREEN_DIALOG",
		regex: /data-fullscreen-backdrop\s*=\s*["']true["']/,
		onlyExt: /\.(?:tsx|jsx)$/,
		skipIfLine: (line, ctx) => {
			if (isAllowlistedFullscreenStudioDialog(ctx?.filePath || "")) return true;
			if (!ctx?.fileText || !ctx?.lineNum) {
				return !/(?:role\s*=\s*["']dialog["']|aria-modal\s*=\s*["']true["'])/.test(line);
			}
			const lines = ctx.fileText.split("\n");
			const start = Math.max(0, ctx.lineNum - 12);
			const end = Math.min(lines.length, ctx.lineNum + 12);
			const surrounding = lines.slice(start, end).join("\n");
			const before = lines.slice(start, ctx.lineNum - 1).join("\n") + "\n" + lines[ctx.lineNum - 1];
			const tagStart = before.lastIndexOf("<");
			const relStart = tagStart >= 0 ? tagStart : 0;
			const afterTag = surrounding.slice(relStart);
			const tagEnd = afterTag.indexOf(">");
			const openingTag = tagEnd >= 0 ? afterTag.slice(0, tagEnd + 1) : afterTag;
			return !/(?:role\s*=\s*["']dialog["']|aria-modal\s*=\s*["']true["'])/.test(openingTag);
		},
		severity: "CRITICAL",
		title: "Липовый `data-fullscreen-backdrop=\"true\"` на модальном диалоге (`role=\"dialog\"`)",
		message:
			"ГДЕ ВРЕД: ты заткнул гейт `raw_modal_overlay_outside_ui_kit` одной строкой, приклеив `data-fullscreen-backdrop=\"true\"` прямо на диалог! Это ломает focus trap, Escape-стек, клик по фону, мобильный BottomSheet и иерархию z-index.\n" +
			"       НЕ ПЫТАЙСЯ ОБХОДИТЬ: `data-fullscreen-backdrop` разрешён ТОЛЬКО для немодальных фонов/спиннеров и закрытого allowlist полноэкранных darkroom-студий.\n" +
			"       КАК ЧИНИТЬ: переведи модалку на `<ResponsiveModalSurface>` или `<DenteDrawer>`.",
		gateKey: "UI_COPY_AND_BUTTON_PURITY",
	},
	{
		rule: "ANTI_BLIND_PRINT_SCISSORS_EMOJI",
		regex: /(?:\u2702|\\u2702)/,
		onlyExt: /\.(?:ts|tsx|js|jsx|html|mjs)$/,
		skipIfLine: (line, ctx) => {
			if (/^\s*(?:\/\/|\*|\/\*|<!--)/.test(line)) return true;
			const fp = ctx?.filePath || "";
			return !/(?:apps\/api\/src\/documents\/|apps\/web\/src\/components\/documents\/|apps\/web\/src\/components\/print\/)/.test(fp);
		},
		severity: "CRITICAL",
		title: "Unicode-эмодзи ножниц `✂` (`\\u2702`) в печатном HTML/PDF шаблоне",
		message:
			"ГДЕ ВРЕД: один символ `✂` (`\\u2702`) заставляет Chromium подмешивать весь шрифт `SegoeUIEmoji` и раздувает печатный PDF клиники со **130 КБ до 4.13 МБ (в 30×!)** — убивая печать, диск и Telegram-боты на 4 ГБ ПК.\n" +
			"       КАК ЧИНИТЬ: замени на компактный векторный SVG (см. `apps/api/src/documents/templates/printLayoutTemplates.ts`).",
		gateKey: "SECURITY_AND_MED_REDLINES",
	},
	{
		rule: "ANTI_BLIND_FAKE_CLINIC_ADDRESS",
		regex: /(?:ул\.\s*(?:Тверская|Клиническая|Большая\s+Полянка)|Большая\s+Полянка|Тверская(?:\s+ул\.?|,\s*д\.)|Кутузовский\s+проспект|Ленинградский\s+проспект|Проспект\s+Мира,\s*(?:д\.?\s*)?\d|Долгоруковская|80081234567890|ООО\s*[«"']?Ромашка|Арт-Дент\s+Лаб|\b7A4K-9M2N\b|(?<![А-Яа-яЁё0-9])К-4821(?![0-9])|ЛО-77-01-019842|\+7\s*\(495\)\s*(?:789-|123-45-67)|\+7\s*\(999\)\s*111-22-33|123-456-789\s+0[01]|(?<![0-9])(?:7701234567|7701234560|7701987654|770101001|7704123456|7728412345|1157746123456|1027700123456)(?![0-9]))/i,
		onlyExt: /\.(?:ts|tsx|js|jsx|mjs)$/,
		skipIfLine: (line, ctx) => {
			const fp = ctx?.filePath || "";
			if (!/(?:^apps\/web\/src\/|^apps\/api\/src\/documents\/|^packages\/shared\/src\/)/.test(fp)) return true;
			if (/(?:demoModeModules\/|\/demo\/|__tests__\/|\/tests\/|\.test\.|\.spec\.|sampleData\/)/.test(fp)) return true;
			if (/isDemoShowcaseMode\s*\(\s*\)\s*\?/.test(line)) return true;
			if (/placeholder\s*=|\(например,/i.test(line)) return true;
			return false;
		},
		severity: "HIGH",
		title: "Захардкоженный фейковый адрес, телефон, ИНН/КПП/СНИЛС или лицензия в прод-коде",
		message:
			"ГДЕ ВРЕД: реальная стоматология получает чужой московский адрес («Тверская», «Клиническая», «Долгоруковская»), телефон, ИНН/КПП (`7701*`), СНИЛС (`123-456-789 01`), лицензию `ЛО-77-01-019842` или код `7A4K-9M2N` в договорах, ботах, накладных и шаблонах печати!\n" +
			"       НЕ ПЫТАЙСЯ ОБХОДИТЬ: не прячь дефолт в `useState(...)` или `.default(...)` и не пиши `const isDemo = false`.\n" +
			"       КАК ЧИНИТЬ: бери реальные реквизиты клиники из профиля/БД (при отсутствии — пустая строка `\"\"` с понятным Empty State); демо-значения допустимы только строго за `isDemoShowcaseMode()` или в `demoModeModules/`.",
		gateKey: "MOCK_DEFAULTS",
	},
	{
		rule: "ANTI_BLIND_FAKE_PROGRESS_FLOOR",
		regex: /Math\.max\s*\(\s*1\s*,[^)]*(?:progress|percent|pct|loaded|uploaded|done|completed)\b/i,
		onlyCode: true,
		onlyExt: TS_FILE_RE,
		severity: "HIGH",
		title: "Фейковый пол прогресса `Math.max(1, progress)` (инструментальная ложь)",
		message:
			"ГДЕ ВРЕД: при 0 загруженных файлов/записей `Math.max(1, pct)` рисует врачу «1%» вместо честного «0%», маскируя зависшую загрузку снимков или синхронизацию.\n" +
			"       КАК ЧИНИТЬ: используй честный `Math.max(0, Math.min(100, pct))`.",
		gateKey: "MOCK_DEFAULTS",
	},
	{
		rule: "ANTI_BLIND_UTC_SLICE_DATE",
		regex: /\.\s*toISOString\s*\(\s*\)\s*\.\s*(?:(?:slice|substring|substr)\s*\(\s*0\s*,\s*(?:7|10)\s*\)|split\s*\(\s*["'`]T["'`]\s*\)\s*\[\s*0\s*\])/,
		onlyCode: true,
		onlyExt: TS_FILE_RE,
		skipIfLine: (line, ctx) => {
			if (/Date\.UTC\s*\(/.test(line)) return true;
			if (ctx?.fileText && ctx?.lineNum) {
				const lines = ctx.fileText.split("\n");
				const before = lines.slice(Math.max(0, ctx.lineNum - 4), ctx.lineNum).join("\n");
				if (/Date\.UTC\s*\(/.test(before) && !/new\s+Date\s*\(\s*\)/.test(before)) return true;
			}
			return false;
		},
		severity: "HIGH",
		title: "UTC-дрейф даты/месяца через `.toISOString().slice(0, 7|10)` / `substring` / `split('T')[0]`",
		message:
			"ГДЕ ВРЕД: в клинике в Новосибирске/Владивостоке/Москве после полуночи `.toISOString().slice(0, 10)` и `.split('T')[0]` отдают ВЧЕРАШНЮЮ дату (а `.slice(0, 7)` — ПРОШЛЫЙ месяц)! Кассовый отчёт, запись и договор улетают не в ту смену.\n" +
			"       НЕ ПЫТАЙСЯ ОБХОДИТЬ: не меняй `.slice(0, 10)` на `.substring(0, 10)`, `.substr(0, 10)` или `.split('T')[0]`.\n" +
			"       КАК ЧИНИТЬ: используй `getClinicTodayYmd(clinicTimezone)` / `formatDateIsoInTimeZone(date, clinicTimezone)` из `@dental/shared/time/clinicTime`.",
		gateKey: "TYPESCRIPT_COMPILER",
	},
	{
		rule: "ANTI_BLIND_DICOM_AUTO_DRAFT_PATIENT",
		regex: /(?:\bautoCreateDraftIfNotFound\s*[:=]\s*true\b|\bautoCreateDraftIfNotFound\s*\?\?\s*true\b|\bautoBindPolicy\s*!==\s*["']unassigned)/,
		onlyCode: true,
		onlyExt: TS_FILE_RE,
		skipIfLine: (_line, ctx) => {
			const fp = ctx?.filePath || "";
			if (!/(?:^apps\/api\/src\/services\/dicom\/)/.test(fp)) return true;
			if (/(?:__tests__\/|\/tests\/|\.test\.|\.spec\.)/.test(fp)) return true;
			return false;
		},
		severity: "CRITICAL",
		title: "Опасный авто-создатель пациентов-дублей в фоновом DICOM-инжесте (MANDATE §4 / W71)",
		message:
			"ГДЕ ВРЕД: фоновый инжест КТ/РГ (Watch Folder / C-STORE / Vatech / внешний носитель) при опечатке или транслитерации в ФИО молча плодит пациентов-дублей в `patients`, разрушая карты и историю лечения!\n" +
			"       КАК ЧИНИТЬ: держи `autoCreateDraftIfNotFound: false`, сохраняй несматченные снимки в `imaging_studies` со статусом `bindingStatus = 'unassigned'`, `status = 'needs_review'`, `patientId = null`.",
		gateKey: "SECURITY_AND_MED_REDLINES",
	},
	{
		rule: "ANTI_BLIND_HARDCODED_YEAR",
		regex: /(?:\[\s*(?:["']?202[0-9]["']?\s*,\s*){2,}["']?202[0-9]["']?\s*,?\s*\]|\b(?:taxYear|reportYear|fiscalYear|currentYear|selectedYear|activeYear|billingYear|calendarYear)\s*(?::\s*(?:number|string)\s*)?(?<![=!<>])=(?!=)\s*(?:["']202[4-9]["']|202[4-9](?![0-9.-]))|\buseState\s*(?:<[^>]+>)?\s*\(\s*(?:(?:\(\s*\)\s*=>\s*(?:\{\s*return\s+)?|function\s*\(\s*\)\s*\{\s*return\s+)?(?:["']202[4-9]["']|202[4-9](?![0-9.-]))(?:\s*;?\s*\})?)\s*\))/,
		onlyCode: true,
		onlyExt: TS_FILE_RE,
		skipIfLine: (_line, ctx) => {
			const fp = ctx?.filePath || "";
			if (/(?:__tests__\/|\/tests\/|\.test\.|\.spec\.|demoModeModules\/|\/demo\/|sampleData\/)/.test(fp)) return true;
			return false;
		},
		severity: "HIGH",
		title: "Захардкоженный массив или дефолт года (`[2024, 2025, 2026]` / `taxYear = 2026`)",
		message:
			"ГДЕ ВРЕД: с 1 января следующего года налоговые вычеты, селекторы отчётов и графики тихо устаревают и ломают работу клиники!\n" +
			"       КАК ЧИНИТЬ: вычисляй год и список лет динамически от `getClinicTodayYmd(clinicTimezone)` из `@dental/shared/time/clinicTime`.",
		gateKey: "TYPESCRIPT_COMPILER",
	},
	{
		rule: "ANTI_BLIND_PHANTOM_NIL_UUID",
		regex: /(?:\|\||\?\?)\s*["'`]00000000-0000-(?:0000|4000)-(?:0000|8000)-00000000000[01]["'`]/,
		onlyCode: true,
		onlyExt: TS_FILE_RE,
		skipIfLine: (_line, ctx) => {
			const fp = ctx?.filePath || "";
			if (/(?:__tests__\/|\/tests\/|\.test\.|\.spec\.|demoModeModules\/|\/demo\/|sampleData\/)/.test(fp)) return true;
			return false;
		},
		severity: "CRITICAL",
		title: "Фантомный фолбэк `||` / `??` на нулевой UUID (`00000000-0000-...`)",
		message:
			"ГДЕ ВРЕД: подмена пустого `organizationId`/`patientId`/`userId` на nil UUID ломает мультитенантность, FK-целостность и аудит клиники!\n" +
			"       КАК ЧИНИТЬ: явный guard (`if (!id) throw ...` / `400`/`401` / `null` в nullable-поле). Нулевой UUID допустим только в sentinel-сравнениях (`=== NIL_UUID` / `!== NIL_UUID`).",
		gateKey: "SECURITY_AND_MED_REDLINES",
	},
	{
		rule: "ANTI_BLIND_RAW_HASHCHANGE",
		regex: /\baddEventListener\s*\(\s*["'`]hashchange["'`]/,
		onlyCode: true,
		onlyExt: TS_FILE_RE,
		skipIfLine: (_line, ctx) => {
			const fp = ctx?.filePath || "";
			if (!/^apps\/web\/src\//.test(fp)) return true;
			if (/^apps\/web\/src\/router\//.test(fp)) return true;
			if (/(?:__tests__\/|\.test\.|\.spec\.)/.test(fp)) return true;
			return false;
		},
		severity: "HIGH",
		title: "Сырой `addEventListener('hashchange')` мимо единой шины роутинга (W69 / S2-01)",
		message:
			"ГДЕ ВРЕД: дублирующиеся слушатели `hashchange` ломают Back/Forward, теряют `patientId`/`subTab` и создают утечки при unmount.\n" +
			"       КАК ЧИНИТЬ: используй `subscribeClinicHashRoute` / `navigateClinicHash` из `apps/web/src/router/hashRouteBus.ts` и единый кодек `routeResolver.ts`.",
		gateKey: "UI_COPY_AND_BUTTON_PURITY",
	},
	{
		rule: "ANTI_BLIND_LOCAL_CURRENT_YEAR",
		regex: /new\s+Date\s*\(\s*\)\s*\.getFullYear\s*\(\s*\)/,
		onlyCode: true,
		onlyExt: TS_FILE_RE,
		severity: "MEDIUM",
		title: "Хардкод локального года `new Date().getFullYear()` вместо `clinicTimezone` / даты документа",
		message:
			"ГДЕ ВРЕД: на границе 31 декабря / 1 января локальные часы браузера или UTC-сервера расходятся с `clinicTimezone` — номера договоров, справок НДФЛ и ДМС получают неверный год.\n" +
			"       КАК ЧИНИТЬ: вычисляй год из серверного `todayIso` / `clinicTimezone` или даты самого документа/платежа.",
		gateKey: "TYPESCRIPT_COMPILER",
	},
	{
		rule: "ANTI_BLIND_IMPORTANT_CSS",
		regex: /!important\b/,
		onlyExt: /\.css$/,
		severity: "HIGH",
		title: "Костыль `!important` в CSS (нарушение 6-слойного CSS DAG, Мандат 8ak)",
		message:
			"ГДЕ ВРЕД: `!important` ломает каскад тем Light/Dark, перебивает Tailwind-утилиты и превращает стили в непредсказуемую свалку.\n" +
			"       КАК ЧИНИТЬ: задай правильный слой `@layer` в `styles/index.css` и специфичность токенов (`:root[data-theme=\"...\"]`), не заливая стиль `!important`.",
		gateKey: "CSS_TOKENS",
	},
	{
		rule: "ANTI_BLIND_MONSTER_ZINDEX_CSS",
		regex: /\bz-index\s*:\s*(?:[3-9]\d{2}|\d{4,})\b/,
		onlyExt: /\.css$/,
		severity: "HIGH",
		title: "Магический `z-index >= 300` в CSS (поломка иерархии слоёв 20..200)",
		message:
			"ГДЕ ВРЕД: `z-index >= 300` перекрывает порталы, BottomSheet, модалки и тосты ошибок (Sticky 20 / TopBar 30 / Portal 40 / Sheet 50 / Studio 100 / Toast 200).\n" +
			"       КАК ЧИНИТЬ: верни слой в шкалу `20..200` и вынеси всплывающие меню в `createPortal`.",
		gateKey: "UI_XRAY_LAYOUT",
	},
	{
		rule: "ANTI_BLIND_MONEY_NAN_ZERO_FALLBACK",
		regex: /(?:\b(?:(?:Math\s*\.\s*(?:round|floor|ceil|trunc|abs)\s*\(\s*)?(?:(?:Number|globalThis|window)\s*\.\s*)?(?:Number|parseInt|parseFloat)\s*\([^();]*(?:\([^();]*(?:\([^();]*\)[^();]*)*\)[^();]*)*\)\s*\)?)\s*(?:\|\||\?\?)\s*0(?![.\d])|(?:^|[=(?:,\[\{&|!]|return\s+|throw\s+)\s*\(?\s*\+\s*(?:[A-Za-z_$][\w$.?\[]*(?:\([^()]{0,40}\))?|\([^()]{1,60}\))\s*\)?\s*(?:\|\||\?\?)\s*0(?![.\d])|!?\s*\b(?:Number\s*\.\s*)?(?:isFinite|isNaN)\s*\(\s*(?:(?:(?:Number|globalThis|window)\s*\.\s*)?(?:Number|parseInt|parseFloat)\s*\([^();]{1,80}\)|\+\s*[A-Za-z_$][\w$.?]{0,60})\s*\)\s*\?\s*(?:0(?![.\d])\s*:|[^:?\n]{1,100}:\s*0(?![.\d])))/,
		onlyCode: true,
		onlyExt: TS_FILE_RE,
		skipIfLine: (line) => /\.replace\s*\(/.test(line) && !/(?:\|\||\?\?)\s*0(?![.\d])/.test(line),
		severity: "CRITICAL",
		title: "Тихий числовой/денежный фолбэк (`Number/parseInt/parseFloat/+x || 0`, `Number.isFinite(Number(x)) ? ... : 0`)",
		message:
			"ГДЕ ВРЕД: при пробеле (\"15 000\"), запятой или повреждённом поле `Number(...)`/`parseInt(...)`/`parseFloat(...)`/`+raw` вернёт `NaN`, а `|| 0` / тернарник `: 0` МОЛЧА обнулит возврат, счёт, скидку, зарплату или остаток!\n" +
			"       НЕ ПЫТАЙСЯ ОБХОДИТЬ: не меняй на `+raw || 0`, `Math.round(Number(x)) || 0`, `Number.isFinite(Number(x)) ? Number(x) : 0`, `isNaN(parseFloat(x)) ? 0 : ...` и не разбивай на 2 строки `const n = Number(raw); ... n || 0`!\n" +
			"       КАК ЧИНИТЬ: для денег используй `safeParseKopecks` / `parseKopecks` (`@dental/shared/src/money.ts`) или `strictNumberParsing`; при ошибке возвращай `null`/валидационную ошибку вместо молчаливого `0`!",
		gateKey: "DICE_AUDIT",
	},
	{
		rule: "ANTI_BLIND_RAW_MONEY_PARSE_FLOAT_INT",
		regex: new RegExp(
			`(?:\\b${MONEY_IDENTIFIER_PATTERN}\\s*(?::\\s*[\\w<>|&\\[\\]\\s]+)?=\\s*(?:Number\\s*\\.\\s*)?(?:parseFloat|parseInt)\\s*\\(|\\b(?:Number\\s*\\.\\s*)?(?:parseFloat|parseInt)\\s*\\(\\s*[^(),;\\n]{0,80}\\b${MONEY_IDENTIFIER_PATTERN}\\b)`,
		),
		onlyCode: true,
		onlyExt: TS_FILE_RE,
		skipIfLine: (line, ctx) => {
			const fp = ctx?.filePath || "";
			if (/(?:money\.ts$|strictNumberParsing|\/demo\/|demoModeModules\/|sampleData\/|__tests__\/|\/tests\/|\.test\.|\.spec\.)/i.test(fp)) {
				return true;
			}
			if (/\btotal(?:Count|Pages|Rows|Items|Minutes|Seconds|Days|Hours|Bytes|Slices|Teeth|Width|Height|Length|Size|Steps|Files|Chunks|Pixels|Frames|Records|Slots|Visits|Patients)\b/i.test(line)) {
				return true;
			}
			if (/\bamountOf(?:Time|Days|Hours|Minutes|Items|Teeth)\b/i.test(line)) return true;
			return false;
		},
		severity: "CRITICAL",
		title: "Сырой `parseFloat()` / `parseInt()` на денежной переменной (обрезает `\"15 000\"` до `15 ₽` и `\"15,50\"` до `15 ₽`!)",
		message:
			"ГДЕ ВРЕД: `parseFloat(\"15 000\")` и `parseInt(\"15 000\", 10)` МОЛЧА обрезают строку на пробеле и возвращают `15 ₽` вместо `15 000 ₽`, а `parseFloat(\"15,50\")` теряет копейки после запятой (живой баг: `importDataHelpers.ts`)!\n" +
			"       НЕ ПЫТАЙСЯ ОБХОДИТЬ: даже без `|| 0` сырой `parseFloat`/`parseInt` на суммах, ценах, скидках, балансах и ЗП смертельно опасен.\n" +
			"       КАК ЧИНИТЬ: используй строгий SSOT-парсер `safeParseKopecks()` / `parseStrictRublesToKopecks()` (`@dental/shared/src/money.ts`) или `strictNumberParsing`!",
		gateKey: "DICE_AUDIT",
	},
	{
		rule: "ANTI_BLIND_RANDOM_UUID_FALLBACK",
		regex: /\?\?\s*(?:globalThis\.)?crypto\.randomUUID\s*\(|\|\|\s*(?:globalThis\.)?crypto\.randomUUID\s*\(/,
		onlyCode: true,
		onlyExt: TS_FILE_RE,
		skipIfLine: (line) => /idempotency/i.test(line),
		severity: "HIGH",
		title: "Фейковый `crypto.randomUUID()` как фолбэк отсутствующего серверного ID",
		message:
			"ГДЕ ВРЕД: подставлять `crypto.randomUUID()` когда сервер не вернул `id` (Мандат 8bi) означает сохранить в UI несуществующую запись — при следующем клике PATCH/DELETE взорвётся 404!\n" +
			"       КАК ЧИНИТЬ: проверь `res.ok` + Zod-контракт и бросай явную ошибку при отсутствии `id` (для `Idempotency-Key` генерируй ключ явно ДО запроса).",
		gateKey: "FETCH_AND_IO_BOUNDARIES",
	},
	{
		rule: "ANTI_BLIND_MATH_RANDOM_SECRET",
		regex: /(?:(?:secret|token|api_?key|auth_?key|private_?key|nonce|otp|pin_?code|salt|pass(?:word)?|csrf|session_?id)[A-Za-z0-9_$]*\s*(?:[:=]|=>)(?:\s*\r?\n)?[^;]{0,120}?Math\.random\s*\(|Math\.random\s*\([^)]*\)[^;\n]{0,80}(?:secret|token|api_?key|nonce|otp|salt|pass(?:word)?|csrf))/i,
		onlyExt: /\.(?:[cm]?[jt]sx?|env.*)$/,
		skipIfLine: (line) => /^\s*(?:\/\/|\/\*|\*)/.test(line),
		severity: "CRITICAL",
		title: "Небезопасный `Math.random()` для генерации секрета/токена/ключа/PIN",
		message:
			"ГДЕ ВРЕД: `Math.random()` предсказуем и не криптостоек! Живой баг из `botZipGenerator.ts:219`: `CRM_SYNC_SECRET=dente_secret_${Math.random().toString(36)...}` позволяет подобрать секрет синхронизации бота/вебхука.\n" +
			"       НЕ ПЫТАЙСЯ ОБХОДИТЬ: не прячь генерацию в отдельную переменную `const rnd = Math.random()` и не оборачивай в `btoa()`.\n" +
			"       КАК ЧИНИТЬ: используй `crypto.randomBytes(32).toString('base64url')` (Node.js) или `crypto.getRandomValues(new Uint8Array(32))` (браузер).",
		gateKey: "SECURITY_AND_MED_REDLINES",
	},
	{
		rule: "ANTI_BLIND_EMBEDDED_SECRET",
		regex: /(?:\b\d{8,11}:[A-Za-z0-9_-]{35}\b|\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}\b|\bAIza[0-9A-Za-z_-]{35}\b|\bAKIA[0-9A-Z]{16}\b|\bgh[pousr]_[A-Za-z0-9]{36,}\b|-----BEGIN\s+(?:RSA\s+|EC\s+|DSA\s+|OPENSSH\s+|PGP\s+)?PRIVATE\s+KEY-----|\bdev-edge-relay-secret-token\b|\bBOT_TOKEN\s*=\s*\$\{\s*botToken\b)/,
		redactSecret: true,
		skipIfLine: (line) => {
			if (/^\s*(?:\/\/|\/\*|\*|#)/.test(line)) return true;
			// Never exempt live botToken interpolation into .env.example even when fallback says "your_bot_token_here"!
			if (/\bBOT_TOKEN\s*=\s*\$\{\s*botToken\b/.test(line)) return false;
			return /(?:your_[a-z_]+_here|REPLACE_ME|CHANGE_ME|PLACEHOLDER|EXAMPLE_KEY|DUMMY_KEY|FAKE_KEY|0{16,}|x{16,})/i.test(line);
		},
		severity: "CRITICAL",
		title: "Встроенный секрет / ключ / утечка токена в коде или `.env.example` (страховка без `gitleaks`)",
		message:
			"ГДЕ ВРЕД: пока `gitleaks` отсутствует в `PATH`, этот страж ловит реальные токены Telegram/OpenAI/Anthropic/Google/AWS/GitHub, приватные PEM-ключи, `dev-edge-relay-secret-token` и утечку `BOT_TOKEN=${botToken}` в генерируемый `.env.example` (`botZipGenerator.ts:214`)!\n" +
			"       САМ СЕКРЕТ НЕ ПЕЧАТАЕТСЯ В ЛОГ.\n" +
			"       КАК ЧИНИТЬ: убери ключ из исходников/шаблонов, читай из `process.env` / зашифрованного хранилища, в `.env.example` оставляй только `BOT_TOKEN=your_bot_token_here`, а утёкший ключ немедленно отзови и перевыпусти.",
		gateKey: "SECURITY_AND_MED_REDLINES",
	},
	{
		rule: "ANTI_BLIND_PARSE_JSON_LAUNDER",
		regex: /(?:\b(?:parseJsonRecord|parseJsonUnknown|JSON\.parse)\s*\([^;\n]*\)|\b[A-Za-z_$][\w$]*\s*\.\s*json\s*\(\s*\)|\b(?:req|request)\s*\.\s*(?:body|query|params)\b)\s*\)*[\s\S]{0,240}?\bas\s+(?:unknown\s*\)*\s*as|any\b|\{|(?:string|number|boolean|object)\s*\[|(?!const\b|unknown\b)[A-Z][A-Za-z0-9_<>,\s|&]*)/,
		onlyCode: true,
		onlyExt: TS_FILE_RE,
		skipIfLine: (line) => /^\s*(?:\/\/|\/\*|\*)/.test(line),
		severity: "CRITICAL",
		title: "Слепой I/O-каст: `JSON.parse(...) as T` / `(await res.json()) as T` / `req.body as T` / `parseJsonRecord(...)` + `as T`",
		message:
			"ГДЕ ВРЕД: слепое `JSON.parse(...) as T/{...}/string[]`, `(await anyRes.json()) as T`, `req.body as T` и отмывание через `parseJsonRecord(...)` + `as T` протаскивают битый JSON/HTTP-вход без валидации схемы (Мандат 8be)!\n" +
			"       НЕ ПЫТАЙСЯ ОБХОДИТЬ: не переименовывай `res` в `httpRes`, не меняй `as Dto` на `as { id: string }` / `as string[]`, не разноси на 2 строки!\n" +
			"       КАК ЧИНИТЬ: для `req.*` — `FastifyRequest<{ Body: ... }>` + Zod `.safeParse()`; для `fetch`/JSON — `unwrapApiEnvelope` + Zod `.safeParse()` или явный type guard (`isFoo(x): x is Foo`).",
		gateKey: "TYPE_RATCHET",
	},
	{
		rule: "ANTI_BLIND_PHANTOM_CLINICAL_DEFAULT",
		regex: new RegExp(
			[
				`\\b(?:tooth(?:Number|Fdi|Num|Id)?|initialTooth(?:Fdi)?|fdi(?:Code)?|selectedTooth|activeTooth|implantTooth|defaultTooth)\\b[^\\n;]{0,40}(?:(?:\\|\\||\\?\\?)|\\?[^:\\n]{1,60}:|(?<![!=<>])=(?!=))\\s*["'\`]?(?:[1-4][1-8]|[5-8][1-5])["'\`]?`,
				`\\b(?:boneDensity|boneClass|boneQuality|densityClass|misch)\\s*(?:(?:\\|\\||\\?\\?)|\\?[^:\\n]{1,60}:|(?<![!=<>])=(?!=)|:(?!\\s*(?:["'\`]D[1-4]["'\`]\\s*\\|)))\\s*["'\`]D[1-4]["'\`]`,
				`\\b(?:shade|vitaShade|colorVita|shadeCode|selectedShade|cervicalShade|beforeShadeCode|afterShadeCode|defaultShade)\\w*\\b[^\\n;]{0,40}(?:(?:\\|\\||\\?\\?)|\\?[^:\\n]{1,60}:|(?<![!=<>])=(?!=)|:(?!\\s*["'\`][A-D][1-4]["'\`]\\s*\\|))\\s*["'\`]A[23]["'\`]`,
				`\\b(?:diameterMm|implantDiameter|insertionTorque|torqueNcm)\\s*(?:\\|\\||\\?\\?)\\s*(?:[3-6](?:\\.\\d+)?|[2-6]\\d)\\b`,
				`\\buseState\\s*(?:<[^>\\n]{0,60}>)?\\s*\\(\\s*(?:(?:\\(\\s*\\)\\s*=>\\s*(?:\\{\\s*return\\s+)?|function\\s*\\(\\s*\\)\\s*\\{\\s*return\\s+)?["'\`](?:16|36|48|11|21|D3|A2|A3|15000|doc-1|patient-1|pat-1|clinic-1)["'\`](?:\\s*;?\\s*\\})?)\\s*\\)`,
				`(?:\\bdefaultValue\\s*:|\\|\\||\\?\\?|\\?[^:\\n]{1,60}:|(?<![!=<>])=(?!=)|:)\\s*["'\`](?:doc-1|patient-1|pat-1|clinic-1)["'\`]`,
				`\\bdefaultValue\\s*:\\s*["'\`](?:16|36|48|11|21|D3|A2|A3|15000)["'\`]`,
				`Зуб\\s*#\\s*(?:[1-4][1-8]|[5-8][1-5])\\s*[·•|]\\s*Ø\\s*\\d`,
				`35\\s*Н\\s*[·•.]?\\s*см`,
			].join("|"),
			"i",
		),
		onlyExt: /\.(?:tsx|jsx|ts)$/,
		skipIfLine: (line, ctx) => {
			const fp = ctx?.filePath || "";
			if (/(?:demoModeModules\/|\/demo\/|sampleData\/|deepSeeder|canonicalDemo|\/presets\/|catalogData|__tests__\/|\/tests\/|\.test\.|\.spec\.)/i.test(fp)) return true;
			if (/^\s*(?:\/\/|\/\*|\*)/.test(line)) return true;
			if (/^\s*(?:export\s+)?(?:type|interface)\s/.test(line)) return true;
			if (/isDemoShowcaseMode\s*\(\s*\)\s*\?/.test(line)) return true;
			if (/(?:===|!==)\s*["'`](?:doc-1|patient-1|pat-1|clinic-1)["'`]/.test(line)) return true;
			return false;
		},
		severity: "HIGH",
		title: "Фантомная клиническая или ID-заглушка (`|| \"16\"/\"36\"/\"48\"/\"D3\"/\"A2\"/\"doc-1\"`, `useState(\"16\"/\"D3\"/\"15000\")`, `defaultValue:`)",
		message:
			"ГДЕ ВРЕД: врач видит выдуманный зуб (`16`/`36`/`48`/`11`/`21`), плотность кости (`D3`), оттенок VITA (`A2`/`A3`), сумму (`15000`) или фейковый ID (`doc-1`/`patient-1`/`pat-1`/`clinic-1`) ещё до загрузки КЛКТ или выбора пациента — это клиническая ложь (Мандат 8bi / 8y)!\n" +
			"       НЕ ПЫТАЙСЯ ОБХОДИТЬ: не прячь дефолт в тернарник `x ? x : \"16\"`, `?? \"A2\"`, `useState(\"D3\")` или `defaultValue: \"15000\"`.\n" +
			"       КАК ЧИНИТЬ: держи `null` / `\"\"` до реальной загрузки данных и показывай честный Empty State («Выберите снимок или зуб»).",
		gateKey: "MOCK_DEFAULTS",
	},
	{
		rule: "ANTI_BLIND_FAKE_GOST_SIGNATURE",
		regex: /(?:ЭЦП\s+(?:ГОСТ|GOST)\s*(?:Р\s*)?34\.10|(?:ГОСТ|GOST)\s*(?:Р\s*)?34\.10\s*[·•|—-]\s*(?:ЭЦП|EDS|QES)|подписан[оа]?\s+(?:ЭЦП|УКЭП))/i,
		onlyExt: /\.(?:[cm]?[jt]sx?)$/,
		skipIfLine: (line, ctx) => {
			const fp = ctx?.filePath || "";
			if (/(?:demoModeModules\/|\/demo\/|sampleData\/|__tests__\/|\/tests\/|\.test\.|\.spec\.)/.test(fp)) return true;
			if (/^\s*(?:\/\/|\/\*|\*)/.test(line)) return true;
			if (/(?:^|[^а-яёА-ЯЁ])(?:не\s+подписан|без\s+эцп|без\s+подписи|не\s+является\s+(?:эцп|гост|укэп)|не\s+имитир|требуется\s+подписани)/i.test(line)) return true;
			const sigGuardRe = /(?:isVerifiedDigitalSignature|verifySignature|verifyDetached|pkcs7|cryptopro|signatureHash|digitalSignatureHash|cadesplugin|hasVerifiedSig|cryptoPro|createSignature|signDocument|certificateSerialNumber|certThumbprint|isElectronicSigned)/i;
			if (sigGuardRe.test(line)) return true;
			if (ctx?.fileText && ctx?.lineNum) {
				const fileLines = ctx.fileText.split("\n");
				const from = Math.max(0, ctx.lineNum - 16);
				const to = Math.min(fileLines.length, ctx.lineNum + 15);
				const win = fileLines.slice(from, to).join("\n");
				if (sigGuardRe.test(win)) return true;
			}
			return false;
		},
		severity: "CRITICAL",
		title: "Фейковый штамп ГОСТ/ЭЦП/УКЭП без реальной криптографической проверки",
		message:
			"ГДЕ ВРЕД: строки «ЭЦП ГОСТ Р 34.10» / «ГОСТ Р 34.10 · ЭЦП» / «подписано ЭЦП» без проверки отсоединенной подписи вводят врача и пациента в заблуждение и создают юридический риск (живые прецеденты: ExportContextCard.tsx, PrescriptionUkepStamp.tsx, TreatmentPlanContractSignatures.tsx)!\n" +
			"       КАК ЧИНИТЬ: ставь метку подписи строго за реальной проверкой (`isVerifiedDigitalSignature` / `verifySignature` / `pkcs7` / `cryptopro` / `signatureHash`), а для контрольного дайджеста пиши честно «контроль SHA-256 · без ЭЦП».",
		gateKey: "SECURITY_AND_MED_REDLINES",
	},
	{
		rule: "ANTI_BLIND_DEAD_VOID_THEN_ASSIGN",
		regex: /\bvoid\s+(?:[A-Za-z_$][\w$.?()\[\]'"`, \t]{0,120})\.then\s*\(\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>\s*\{(?:[^}]{0,260}?[;\n{])?\s*([A-Za-z_$][\w$]*)\s*=(?![=>])/m,
		onlyCode: true,
		onlyExt: /\.(?:[cm]?[jt]sx?)$/,
		severity: "CRITICAL",
		title: "Мёртвый `void ... .then(() => { localVar = ... })` — синхронное чтение всегда получает старое/null значение",
		message:
			"ГДЕ ВРЕД: `void promise.then((v) => { localVar = v; });` запускает микрозадачу, поэтому синхронный `if (localVar)` ниже ВСЕГДА читает `null`/старое значение (живой баг: backupExportEngine.ts:461-472)!\n" +
			"       КАК ЧИНИТЬ: Используй `await`, а не синхронное чтение переменной после `.then()`! Сделай функцию `async` и присваивай через `const value = await promise;`.",
		gateKey: "TYPESCRIPT_COMPILER",
	},
	{
		rule: "ANTI_BLIND_BACKDROP_BLUR_NO_LOW_SPEC",
		regex: /(?:(?:-webkit-)?backdrop-filter\s*:\s*blur\s*\(|(?:Webkit)?[Bb]ackdropFilter\s*:\s*(?:["'`][^"'`]*blur\s*\(|[^,}\n]*blur\s*\())/i,
		onlyExt: /\.(?:css|tsx|jsx)$/,
		skipIfLine: (line, ctx) => {
			const fp = ctx?.filePath || "";
			if (/hardwareBlurSuppression\.css$/i.test(fp)) return true;
			if (/^\s*(?:\/\/|\/\*|\*)/.test(line)) return true;
			if (/backdrop-filter\s*:\s*none\b/i.test(line)) return true;
			if (fp.endsWith(".css")) {
				if (ctx?.fileText && /\.low-spec-mode\b/.test(ctx.fileText)) return true;
				if (ctx?.hunkText && /\.low-spec-mode\b/.test(ctx.hunkText)) return true;
				return false;
			}
			// Inline TSX/JSX backdropFilter: allow only when guarded by lowSpec/low-spec-mode nearby
			if (/low[-_]?spec/i.test(line)) return true;
			if (ctx?.fileText && ctx?.lineNum) {
				const fileLines = ctx.fileText.split("\n");
				const from = Math.max(0, ctx.lineNum - 6);
				const to = Math.min(fileLines.length, ctx.lineNum + 6);
				if (/low[-_]?spec/i.test(fileLines.slice(from, to).join("\n"))) return true;
			}
			return false;
		},
		severity: "MEDIUM",
		title: "Размытие `backdrop-filter: blur(...)` без явного учёта `.low-spec-mode`",
		message:
			"ГДЕ ВРЕД: новые правила `backdrop-filter: blur(...)` (и особенно inline `style={{ backdropFilter: 'blur(...)' }}` в TSX) нагружают GPU на слабых ПК 4 ГБ ОЗУ в клиниках (Мандат 8t/8wx)!\n" +
			"       КАК ЧИНИТЬ: для CSS добавь явный fallback `.low-spec-mode <selector> { backdrop-filter: none; }` (рядом с правилом; глобальная страховка живёт в `hardwareBlurSuppression.css`); для TSX вынеси blur в CSS-класс вместо inline-стиля либо учитывай `lowSpecMode`.",
		gateKey: "CSS_TOKENS",
	},
	{
		rule: "ANTI_BLIND_FAKE_LOCAL_SIGN",
		regex: /(?:\b(?:setIsSigned|setSigned|setDocumentSigned|setIsEcSigned|setIsUkepSigned)\s*\(\s*true\s*\)|\b(?:handleSign|onSign)\w*\s*(?:=\s*(?:async\s*)?\([^)]*\)\s*=>|\([^)]*\)\s*\{)[^}]{0,220}\b(?:isSigned|signed)\s*=\s*true\b)/,
		onlyCode: true,
		onlyExt: /\.(?:tsx|jsx|ts)$/,
		skipIfLine: (line, ctx) => {
			const fp = ctx?.filePath || "";
			if (/(?:demoModeModules\/|\/demo\/|sampleData\/|__tests__\/|\/tests\/|\.test\.|\.spec\.)/.test(fp)) return true;
			const sigGuardRe =
				/(?:res\.ok|response\.ok|\bawait\s+(?:\w*[Ss]ign\w*|\w*[Vv]erify\w*|apiFetch|fetch)\b|isVerifiedDigitalSignature|verifySignature|verifyDetached|pkcs7|cryptopro|signatureHash|digitalSignatureHash|cadesplugin|certificateSerialNumber|certThumbprint)/i;
			if (sigGuardRe.test(line)) return true;
			if (ctx?.hunkText && sigGuardRe.test(ctx.hunkText)) return true;
			if (ctx?.fileText && ctx?.lineNum) {
				const fileLines = ctx.fileText.split("\n");
				const from = Math.max(0, ctx.lineNum - 16);
				const to = Math.min(fileLines.length, ctx.lineNum + 4);
				if (sigGuardRe.test(fileLines.slice(from, to).join("\n"))) return true;
			}
			return false;
		},
		severity: "CRITICAL",
		title: "Локальная фейковая подпись (`setIsSigned(true)` / `signed = true`) без подтверждения API или криптопроверки",
		message:
			"ГДЕ ВРЕД: выставлять `setIsSigned(true)` локально в `handleSign*`/`onSign*` до успешного ответа сервера или проверки сертификата (прецедент: `PrescriptionCard.tsx`) создаёт ложное ощущение подписанного меддокумента!\n" +
			"       НЕ ПЫТАЙСЯ ОБХОДИТЬ: не прячь присваивание в отдельную переменную `const ok = true; setIsSigned(ok)`.\n" +
			"       КАК ЧИНИТЬ: дождись реального ответа API (`res.ok` / `await sign...`) с проверкой подписи (`isVerifiedDigitalSignature` / `pkcs7` / `signatureHash`) и ставь `setIsSigned(true)` строго после подтверждения.",
		gateKey: "SECURITY_AND_MED_REDLINES",
	},
	{
		rule: "ANTI_BLIND_HARDCODED_TOOTH_IMPLANT_DEFAULT",
		regex: /(?:\buseState\s*<[^>\n]{0,80}Tooth[^>\n]{0,40}>\s*\(\s*(?:(?:\(\s*\)\s*=>\s*(?:\{\s*return\s+)?|function\s*\(\s*\)\s*\{\s*return\s+)?["'`]?(?:[1-4][1-8]|[5-8][1-5])["'`]?(?:\s*;?\s*\})?)\s*\)|Зуб\s*#\s*(?:[1-4][1-8]|[5-8][1-5])\b|\bD[1-4]\s*[·•|]\s*\d{1,3}\s*Н\s*[·•.]?\s*см|\b0\.035\s*мм\s*\/\s*пикс)/i,
		onlyExt: /\.(?:tsx|jsx|ts)$/,
		skipIfLine: (line, ctx) => {
			const fp = ctx?.filePath || "";
			if (/(?:demoModeModules\/|\/demo\/|sampleData\/|__tests__\/|\/tests\/|\.test\.|\.spec\.)/.test(fp)) return true;
			if (/^\s*(?:export\s+)?(?:type|interface)\s/.test(line)) return true;
			if (/isDemoShowcaseMode\s*\(\s*\)\s*\?/.test(line)) return true;
			// Bare "Зуб #48" without implant/torque metrics is scoped strictly to components/radiology/** to keep patient-facing catalogs FP-free.
			const isBareToothOnly =
				/Зуб\s*#\s*(?:[1-4][1-8]|[5-8][1-5])\b/i.test(line) &&
				!/\buseState\s*<[^>\n]{0,80}Tooth[^>\n]{0,40}>\s*\(/i.test(line) &&
				!/\bD[1-4]\s*[·•|]\s*\d{1,3}\s*Н\s*[·•.]?\s*см/i.test(line);
			if (isBareToothOnly && !/components\/radiology\//.test(fp)) return true;
			return false;
		},
		severity: "HIGH",
		title: "Захардкоженный зуб/имплант по умолчанию (`useState<...Tooth...>(36)` / `Зуб #48` / `D3 · 35 Н·см`)",
		message:
			"ГДЕ ВРЕД: хирург открывает КЛКТ или форму планирования имплантации и видит фантомный зуб (`useState<EdentulousToothFdi>(36)`), `Зуб #48` или `D3 · 35 Н·см` ещё до загрузки снимка (Мандат 8bi / 8y)!\n" +
			"       НЕ ПЫТАЙСЯ ОБХОДИТЬ: не прячь дефолт в `?? 36` или строковую константу `DEFAULT_TOOTH = 48`.\n" +
			"       КАК ЧИНИТЬ: держи `null` до реального выбора зуба/загрузки КЛКТ и показывай честный Empty State.",
		gateKey: "MOCK_DEFAULTS",
	},
	{
		rule: "ANTI_BLIND_SILENT_CATCH_PROMISE_VOID",
		regex: /(?:\.catch\s*\(\s*(?:(?:async\s+)?(?:\([^)]{0,40}\)|[A-Za-z_$][\w$]{0,40})\s*=>|function\s*(?:[A-Za-z_$][\w$]*)?\s*\([^)]{0,40}\))\s*(?:\{\s*(?:(?:void\s+(?:(?:String|Boolean|Number|Object|Array)\s*\(\s*[A-Za-z_$][\w$]{0,40}\s*\)|[A-Za-z_$][\w$]{0,40})\s*;?\s*)*(?:return\s+(?:null|undefined|false|true|\[\]|\{\s*\}|""|''|``|0|void\s+0)?\s*;?\s*)?|(?:void\s+(?:(?:String|Boolean|Number|Object|Array)\s*\(\s*[A-Za-z_$][\w$]{0,40}\s*\)|[A-Za-z_$][\w$]{0,40})\s*;?\s*)+)\}|\(\s*\{\s*\}\s*\)|void\s+0|false|true|\[\]|""|''|``|0)\s*\)|\.then\s*\(\s*(?:[^,()\n]{0,60}|\([^()\n]{0,40}\)\s*=>\s*[^,\n]{1,60})\s*,\s*(?:(?:async\s+)?(?:\([^)]{0,40}\)|[A-Za-z_$][\w$]{0,40})\s*=>|function\s*\([^)]{0,40}\))\s*(?:\{\s*(?:(?:void\s+[A-Za-z_$][\w$]{0,40}\s*;?\s*)*(?:return\s+(?:null|undefined|false|\[\]|\{\s*\}|""|''|``|0|void\s+0)?\s*;?\s*)?)\}|null|undefined|false|\[\]|\(\s*\{\s*\}\s*\)|void\s+0|0|""|'')\s*\))/,
		onlyCode: true,
		onlyExt: /\.[cm]?[jt]sx?$/,
		skipIfLine: (line) =>
			/\b(?:fs|fsp|promises)\.access\s*\([^)]*\)\s*\.then\s*\(\s*\(\s*\)\s*=>\s*true\s*\)\s*\.catch\s*\(\s*\(\s*\)\s*=>\s*false\s*\)/.test(line) ||
			/\.then\s*\(\s*\(\s*\)\s*=>\s*(?:undefined|void\s+0|\{\s*\})\s*,\s*\(\s*\)\s*=>\s*(?:undefined|void\s+0|\{\s*\})\s*\)/.test(line),
		severity: "CRITICAL",
		title: "Маскированный тихий `.catch(() => false / [] / ({}) / void 0 / { void e; return null })` или `.then(ok, () => null)`",
		message:
			"ГДЕ ВРЕД: `.catch(() => false / [] / ({}) / void 0)`, `.catch((e) => { void e; return null; })`, `.catch(function() { return null; })` и `.then(onOk, () => null)` проглатывают сбой записи, сети или API ровно так же, как пустой `catch {}`!\n" +
			"       НЕ ПЫТАЙСЯ ОБХОДИТЬ: не прячь комментарий `/* ignore */` внутрь стрелки, не оборачивай в `{ void e; return null; }` и не переноси в 2-й аргумент `.then()`.\n" +
			"       КАК ЧИНИТЬ: залогируй ошибку через `request.log.warn` / `clientLogger.warn` и пробрось честную ошибку или покажи тост с кнопкой «Повторить».",
		gateKey: "TYPESCRIPT_COMPILER",
	},
	{
		rule: "ANTI_BLIND_RAW_HTTP_CODE_IN_UI_ERROR",
		regex: /(?:\b(?:toast|showToast|showError|showWarning|notify|setError|setErrorMsg|setMessage|setStatusMsg|setNoticeMessage|setActionError|setBanner)(?:\.[a-z]+)?\s*\(\s*|\b(?:errorMessage|message|error)\s*[:=]\s*)[^\n]{0,140}(?:\bHTTP\s+[45]\d{2}\b|\bError\s+[45]\d{2}\b|\bSQLSTATE\b|\bECONNREFUSED\b|\bETIMEDOUT\b|\bENOTFOUND\b)/i,
		onlyExt: /\.(?:tsx|jsx|ts)$/,
		skipIfLine: (line, ctx) => {
			const fp = ctx?.filePath || "";
			if (!/^apps\/web\/src\//.test(fp)) return true;
			if (/(?:__tests__\/|\/tests\/|\.test\.|\.spec\.)/.test(fp)) return true;
			if (/\b(?:console|logger|clientLogger)\s*\./.test(line)) return true;
			// Error-mapping predicates checking raw messages are NOT user-facing error displays.
			if (/\.(?:includes|startsWith|endsWith|indexOf|match|test|replace|split)\s*\(|===|!==|\bcase\s+/.test(line)) return true;
			return false;
		},
		severity: "HIGH",
		title: "Сырой технический код (`HTTP 413/500`, `Error 404`, `ECONNREFUSED`, `SQLSTATE`) в UI-ошибке",
		message:
			"ГДЕ ВРЕД: врач и администратор не должны видеть `HTTP 413`, `HTTP 500`, `Error 404`, `ECONNREFUSED` или `SQLSTATE` в тостах и баннерах (Мандат 8x / 8zg / `dente-editorial-copy`).\n" +
			"       НЕ ПЫТАЙСЯ ОБХОДИТЬ: не прячь код в переменную `const message = 'HTTP 500'` или шаблонную строку.\n" +
			"       КАК ЧИНИТЬ: пиши по формуле: что не вышло + что с данными + что сделать дальше (кнопка «Повторить»). Проверку сырого текста оставь в `humanizeRussianError()` через `.includes()`/`.startsWith()`.",
		gateKey: "UI_COPY_AND_BUTTON_PURITY",
	},
	{
		rule: "ANTI_BLIND_Z_INDEX_OUT_OF_RANGE",
		regex: /(?:!?z-\[(?:[3-9]\d{2}|\d{4,})\]|\bzIndex\s*:\s*(?:[3-9]\d{2}|\d{4,})\b)/,
		onlyExt: /\.(?:tsx|jsx|ts|js)$/,
		skipIfLine: (_line, ctx) => {
			const fp = ctx?.filePath || "";
			if (/(?:__tests__\/|\/tests\/|\.test\.|\.spec\.)/.test(fp)) return true;
			return false;
		},
		severity: "HIGH",
		title: "Магический `z-[300+]` / `zIndex: 300+` в TSX/JS (обход CSS-правила шкалы 20..200)",
		message:
			"ГДЕ ВРЕД: `z-[999]`, `z-[9999]`, `zIndex: 9999` в TSX/JS обходят CSS-проверку `ANTI_BLIND_MONSTER_ZINDEX_CSS` и перекрывают порталы, модалки и тосты ошибок (Sticky 20 / TopBar 30 / Portal 40 / Sheet 50 / Studio 100 / Toast 200).\n" +
			"       КАК ЧИНИТЬ: используй шкалу `20..200` (`z-[var(--z-studio)]` / `z-[var(--z-modal-overlay)]` / `z-[var(--z-toast)]`) и выноси всплывающие меню в `createPortal`.",
		gateKey: "UI_XRAY_LAYOUT",
	},
	{
		rule: "ANTI_BLIND_FAKE_DOCTOR_FALLBACK",
		regex: /(?:(?:\|\||\?\?|\?[^:\n"'`]{1,60}:)\s*["'`](?:Лечащий врач|Администратор|Главный врач|Дежурный врач|Врач клиники|Пациент|Неизвестный пациент|Клиника|Без имени)["'`]|\buseState\s*(?:<[^>\n]{0,60}>)?\s*\(\s*(?:(?:\(\s*\)\s*=>\s*(?:\{\s*return\s+)?|function\s*\(\s*\)\s*\{\s*return\s+)?["'`](?:Лечащий врач|Администратор|Главный врач|Дежурный врач|Врач клиники|Пациент|Неизвестный пациент|Клиника|Без имени)["'`](?:\s*;?\s*\})?)\s*\)|\b(?:doctor(?:Name|FullName)?|attendingDoctor|physicianName|specialistName|patient(?:Name|FullName|FirstName)?|clientName|signerName|authorName|executorName|adminStaffName|staffName|operatorName|clinic(?:Name)?|orgName|fullName|defaultValue)\b[^\n;]{0,60}(?:(?<![!=<>])=(?!=)|:)\s*["'`](?:Лечащий врач|Администратор|Главный врач|Дежурный врач|Врач клиники|Пациент|Неизвестный пациент|Клиника|Без имени)["'`])/i,
		onlyExt: /\.(?:tsx|jsx|ts)$/,
		skipIfLine: (line, ctx) => {
			const fp = ctx?.filePath || "";
			if (!/(?:^apps\/web\/src\/|^apps\/api\/src\/|^packages\/shared\/src\/)/.test(fp)) return true;
			if (/(?:demoModeModules\/|\/demo\/|deepSeeder|canonicalDemo|\/benchmarks\/|__tests__\/|\/tests\/|\.test\.|\.spec\.|sampleData\/)/i.test(fp)) return true;
			if (/^\s*(?:\/\/|\/\*|\*)/.test(line)) return true;
			if (/isDemoShowcaseMode\s*\(\s*\)\s*\?/.test(line)) return true;
			// Role/position metadata (e.g. `position: admin.role ?? "Администратор"` or `role === "admin" ? ... : "Пациент"`) is not a fake personal name
			if (/\b(?:position|chiefExecutivePosition|approvedByPositionRu|specialty|recipientRole|payerRelationship|roleLabel|roleName)\b/i.test(line)) return true;
			if (/(?:===|!==)\s*["'`]/.test(line) && /\?\s*[^:]+\s*:\s*["'`]/.test(line)) return true;
			return false;
		},
		severity: "HIGH",
		title: "Захардкоженный фантомный актор (`|| \"Лечащий врач\"` / `\"Администратор\"` / `\"Главный врач\"` / `\"Пациент\"` / `\"Клиника\"` / `\"Без имени\"`)",
		message:
			"ГДЕ ВРЕД: в печатных бланках, актах, договорах, PDF, API и UI вместо реального ФИО врача/пациента или названия клиники подставляется заглушка («Лечащий врач», «Администратор», «Пациент», «Клиника», «Без имени»)!\n" +
			"       НЕ ПЫТАЙСЯ ОБХОДИТЬ: не прячь заглушку в тернарник `x ? x : \"Лечащий врач\"`, `?? \"Пациент\"` или `useState(\"Администратор\")`.\n" +
			"       КАК ЧИНИТЬ: бери реальное ФИО/название из профиля БД или сессии; при отсутствии оставляй пустую строку `\"\"` (или прочерк в печатном шаблоне).",
		gateKey: "MOCK_DEFAULTS",
	},
	{
		rule: "ANTI_BLIND_UNVERIFIED_HEADER_READ",
		regex: /\ballowUnverifiedHeaderRead\s*:\s*true\b/,
		onlyCode: true,
		onlyExt: TS_FILE_RE,
		skipIfLine: (_line, ctx) => {
			const fp = ctx?.filePath || "";
			if (!/^apps\/api\/src\/routes\//.test(fp)) return true;
			if (/(?:__tests__\/|\/tests\/|\.test\.|\.spec\.)/.test(fp)) return true;
			return false;
		},
		severity: "CRITICAL",
		title: "Новый/возвращённый `allowUnverifiedHeaderRead: true` в боевом роуте API",
		message:
			"ГДЕ ВРЕД: `allowUnverifiedHeaderRead: true` открывает чтение данных клиники по неподписанным заголовкам без проверки сессии сотрудника/клиники (Мандат 8bo).\n" +
			"       КАК ЧИНИТЬ: убери `allowUnverifiedHeaderRead: true` и используй `authOptions: { allowClinicTokenWithoutStaff: true }` или строгую staff-сессию.",
		gateKey: "ROUTE_FACTORIES_AND_RLS",
	},
	{
		rule: "ANTI_BLIND_ADMIN_SECRET_BYPASS",
		regex: /\ballowAdminSecretBypass\s*:\s*true\b/,
		onlyCode: true,
		onlyExt: TS_FILE_RE,
		skipIfLine: (_line, ctx) => {
			const fp = ctx?.filePath || "";
			if (!/^apps\/api\/src\/routes\//.test(fp)) return true;
			if (/(?:__tests__\/|\/tests\/|\.test\.|\.spec\.)/.test(fp)) return true;
			return false;
		},
		severity: "CRITICAL",
		title: "Новый/возвращённый `allowAdminSecretBypass: true` в боевом роуте API",
		message:
			"ГДЕ ВРЕД: `allowAdminSecretBypass: true` открывает обход штатной staff/clinic авторизации по admin-secret (132+ флагов уже выжжены по Мандату 8bo).\n" +
			"       КАК ЧИНИТЬ: убери `allowAdminSecretBypass: true` (или ставь `allowAdminSecretBypass: false`) и используй подписанную staff-сессию / `routeFactories`.",
		gateKey: "ROUTE_FACTORIES_AND_RLS",
	},
	{
		rule: "ANTI_BLIND_RAW_ORG_HEADER_IN_ROUTE",
		regex: /(?:\b(?:req|request)\s*\.\s*headers\s*\[\s*["'`]x-(?:organization-id|clinic-id|dente-org)["'`]\s*\]|\{\s*["'`]x-(?:organization-id|clinic-id|dente-org)["'`]\s*:[^}]*\}\s*=\s*(?:req|request)\s*\.\s*headers\b)/i,
		onlyExt: TS_FILE_RE,
		skipIfLine: (line, ctx) => {
			const fp = ctx?.filePath || "";
			if (!/^apps\/api\/src\/routes\//.test(fp)) return true;
			if (/(?:__tests__\/|\/tests\/|\.test\.|\.spec\.)/.test(fp)) return true;
			if (/^\s*(?:\/\/|\/\*|\*)/.test(line)) return true;
			return false;
		},
		severity: "CRITICAL",
		title: "Прямое чтение недоверенного заголовка `x-organization-id` / `x-clinic-id` / `x-dente-org` в боевом роуте",
		message:
			"ГДЕ ВРЕД: чтение `req.headers['x-organization-id']` напрямую в роуте мимо подписанного токена открывает IDOR/BOLA между клиниками (Мандат 8bo / 152-ФЗ)!\n" +
			"       КАК ЧИНИТЬ: бери `organizationId` строго из `principal.organizationId` (`defineTenantQuery` / `defineTenantMutation` / `requireVerifiedPrincipal`).",
		gateKey: "ROUTE_FACTORIES_AND_RLS",
	},
	{
		rule: "ANTI_BLIND_ONE_ARG_CLINICAL_ACCESS",
		regex: /\bevaluateClinicalAccess\s*\(\s*[^,)\n]+\s*\)/,
		onlyCode: true,
		onlyExt: TS_FILE_RE,
		skipIfLine: (_line, ctx) => {
			const fp = ctx?.filePath || "";
			if (!/^apps\/api\/src\/routes\//.test(fp)) return true;
			if (/(?:__tests__\/|\/tests\/|\.test\.|\.spec\.)/.test(fp)) return true;
			return false;
		},
		severity: "CRITICAL",
		title: "1-аргументный вызов `evaluateClinicalAccess(role)` без 2-го контекста/действия",
		message:
			"ГДЕ ВРЕД: вызов `evaluateClinicalAccess(role)` без 2-го аргумента контекста/разрешения обходит матрицу прав и открывает дыру RBAC/BOLA.\n" +
			"       КАК ЧИНИТЬ: передавай оба обязательных аргумента либо делегируй RBAC в `permission` фабрики `routeFactories.ts`.",
		gateKey: "ROUTE_FACTORIES_AND_RLS",
	},
	{
		rule: "ANTI_BLIND_ENV_ROLE_OVERRIDE",
		regex: /\bprocess\.env\.[A-Z0-9_]+[^\n]{0,80}\?\s*["'`](?:doctor|admin|owner|registrar|senior_admin|head_doctor|accountant|curator|assistant|senior_nurse|call_center|marketer)["'`]/,
		onlyExt: TS_FILE_RE,
		skipIfLine: (line, ctx) => {
			const fp = ctx?.filePath || "";
			if (!/^apps\/api\/src\/routes\//.test(fp)) return true;
			if (/(?:__tests__\/|\/tests\/|\.test\.|\.spec\.)/.test(fp)) return true;
			if (/^\s*(?:\/\/|\/\*|\*)/.test(line)) return true;
			return false;
		},
		severity: "CRITICAL",
		title: "Подмена роли через `process.env.*` (`DENTAL_STATE_PERSISTENCE === 'off' ? 'doctor'`) в боевом роуте",
		message:
			"ГДЕ ВРЕД: подстановка роли/прав по `process.env.*` в боевом роуте создаёт скрытый бэкдор авторизации (Мандат 8bk/8bo).\n" +
			"       КАК ЧИНИТЬ: убери env-ветвление роли из `apps/api/src/routes/` — для тестов используй явный DI.",
		gateKey: "ROUTE_FACTORIES_AND_RLS",
	},
	{
		rule: "ANTI_BLIND_CARTOON_EMOJI_UI",
		regex: /[🚀🎉🔥🥳🤩💯🦄]/u,
		onlyExt: /\.(?:tsx|jsx)$/,
		skipIfLine: (line, ctx) => {
			const fp = ctx?.filePath || "";
			if (!/^apps\/web\/src\//.test(fp)) return true;
			if (/(?:demoModeModules\/|\/demo\/|__tests__\/|\/tests\/|\.test\.|\.spec\.)/.test(fp)) return true;
			if (/^\s*(?:\/\/|\/\*|\*)/.test(line)) return true;
			return false;
		},
		severity: "HIGH",
		title: "Мультяшный эмодзи (`🚀`, `🎉`, `🔥`) в боевом медицинском UI",
		message:
			"ГДЕ ВРЕД: эмодзи вроде `🚀 Запуск: 3 из 5` разрушают клиническую эстетику DENTE CRM и рендерятся по-разному на Windows/macOS/Android (Мандат 8am/8zg).\n" +
			"       КАК ЧИНИТЬ: замени на монохромную Lucide-иконку (`w-4 h-4 shrink-0 currentColor`).",
		gateKey: "UI_COPY_AND_BUTTON_PURITY",
	},
	{
		rule: "ANTI_BLIND_RAW_ISO_DATE_JSX",
		regex: />\s*(?:19\d{2}|20\d{2})-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])\s*</,
		onlyExt: /\.(?:tsx|jsx)$/,
		skipIfLine: (_line, ctx) => {
			const fp = ctx?.filePath || "";
			if (!/^apps\/web\/src\//.test(fp)) return true;
			if (/(?:demoModeModules\/|\/demo\/|__tests__\/|\/tests\/|\.test\.|\.spec\.)/.test(fp)) return true;
			return false;
		},
		severity: "HIGH",
		title: "Сырая ISO-дата (`YYYY-MM-DD`, напр. `1988-04-12`) напрямую в JSX-тексте",
		message:
			"ГДЕ ВРЕД: врачи и пациенты РФ не читают даты в формате `1988-04-12`; сырая дата в JSX означает пропущенный форматтер `clinicTimezone` (Мандат 8x/8am).\n" +
			"       КАК ЧИНИТЬ: форматируй дату через `formatClinicDateRu(...)` в формате `ДД.ММ.ГГГГ`.",
		gateKey: "UI_COPY_AND_BUTTON_PURITY",
	},
	{
		rule: "ANTI_BLIND_GET_HARDWARE_SIDE_EFFECT",
		regex: /\b(?:printXReport|printZReport|printFiscalReceipt|openCashDrawer)\s*\(/,
		onlyCode: true,
		onlyExt: TS_FILE_RE,
		skipIfLine: (_line, ctx) => {
			const fp = ctx?.filePath || "";
			if (!/^apps\/api\/src\/routes\//.test(fp)) return true;
			if (/(?:__tests__\/|\/tests\/|\.test\.|\.spec\.)/.test(fp)) return true;
			const contextText = [ctx?.hunkText || "", ctx?.fileText && ctx?.lineNum ? ctx.fileText.split("\n").slice(Math.max(0, ctx.lineNum - 25), ctx.lineNum + 1).join("\n") : ""].join("\n");
			const inGetRoute = /\bdefineTenantQuery\s*\(|\.(?:get)\s*\(\s*["'`]\/|method\s*:\s*["'`]GET["'`]/i.test(contextText);
			const inPostRoute = /\bdefineTenantMutation\s*\(|\.(?:post|put|patch|delete)\s*\(\s*["'`]\/|method\s*:\s*["'`](?:POST|PUT|PATCH|DELETE)["'`]/i.test(contextText);
			if (!inGetRoute || inPostRoute) return true;
			return false;
		},
		severity: "CRITICAL",
		title: "Аппаратный сайд-эффект ККТ (`printXReport` / `printZReport` / `openCashDrawer`) внутри `GET`-роута",
		message:
			"ГДЕ ВРЕД: GET-запрос обязан быть безопасным и идемпотентным — префетч или ретрай `GET /api/fiscal/x-report?print=true` печатает лишние чеки на ККТ или открывает денежный ящик!\n" +
			"       КАК ЧИНИТЬ: вынеси печать/открытие ящика в `POST`-мутацию на `defineTenantMutation` с `Idempotency-Key`.",
		gateKey: "ROUTE_FACTORIES_AND_RLS",
	},
];

export const FORBIDDEN_TEST_PATTERNS = [
	{
		rule: "ANTI_BLIND_TEST_SKIP",
		regex: /\b(?:it|test|describe)\.(?:skip|only|todo|skipIf|runIf)\s*\(/,
		onlyCode: true,
		severity: "CRITICAL",
		title: "Подавление тестов через .skip(), .only(), .todo(), .skipIf() или .runIf()",
		message: "Запрещено отключать тесты (.skip / .todo / .skipIf / .runIf) или изолировать (.only)! Чини причину падения теста, а не глуши его.",
		gateKey: "UNIT_TESTS",
	},
	{
		rule: "ANTI_GOODHART_TAUTOLOGY",
		regex: /\bassert\.ok\s*\(\s*true\b|\bassert\.(?:strict)?[Ee]qual\s*\(\s*(true|false|\d+(?:\.\d+)?)\s*,\s*\1\s*[,)]|\bexpect\s*\(\s*(true|false|\d+(?:\.\d+)?)\s*\)\.(?:toBe|toEqual)\s*\(\s*\2\s*\)/,
		onlyCode: true,
		severity: "CRITICAL",
		title: "Тест-пустышка / тавтология (assert.ok(true) / expect(true).toBe(true) / expect(1).toBe(1))",
		message: "Тест, который физически не может упасть — это саботаж (Закон Гудхарта). Проверяй реальное поведение кода!",
		gateKey: "UNIT_TESTS",
	},
	{
		rule: "ANTI_GOODHART_STRING_TAUTOLOGY",
		regex: /\bassert\.(?:strict)?[Ee]qual\s*\(\s*("[^"\n]{1,60}"|'[^'\n]{1,60}')\s*,\s*\1\s*[,)]|\bexpect\s*\(\s*("[^"\n]{1,60}"|'[^'\n]{1,60}')\s*\)\.(?:toBe|toEqual)\s*\(\s*\2\s*\)/,
		rawLine: true,
		severity: "CRITICAL",
		title: "Строковая тавтология (assert.equal('x', 'x') / expect('ok').toBe('ok'))",
		message: "Сравнение двух одинаковых строковых литералов никогда не упадёт! Сравнивай результат реального вызова SUT с эталоном.",
		gateKey: "UNIT_TESTS",
	},
	{
		rule: "ANTI_BLIND_TEST_SKIP_COMMENT",
		regex: /\/\/\s*(?:TODO|FIXME|HACK|SKIP)\s*:?\s*(?:fix|broken|skip|enable|re-?enable|temporarily\s+disable)\s+test/i,
		rawLine: true,
		severity: "HIGH",
		title: "Комментарий отложенного/сломанного теста (// TODO: fix test / // FIXME: broken test)",
		message: "Нельзя оставлять заглушки `// TODO: fix test` или `// FIXME: broken test` вместо починки реального теста!",
		gateKey: "UNIT_TESTS",
	},
	{
		rule: "ANTI_GOODHART_LINE_COUNT",
		regex: /(?:lineCount|lines|Lines|LineCount)\s*>=\s*\d{2,4}\s*&&\s*\w*(?:lineCount|lines|Lines|LineCount)\s*<=|\.split\s*\(\s*(?:""|''|\/\\r\?\\n\/)\s*\)\.length\s*(?:<=|>=)/,
		onlyCode: true,
		severity: "HIGH",
		title: "Гудхарт-тест на количество строк исходника в юнит-тесте",
		message: "Запрещено добавлять проверки числа строк файлов в юнит-тесты! Лимит размера файлов контролирует единый шлюз npm run check:limits.",
		gateKey: "UNIT_TESTS",
	},
	{
		rule: "ANTI_BLIND_TEST_EARLY_SKIP",
		regex: /\b(?:t|ctx|context)\s*\.\s*skip\s*\(/,
		onlyCode: true,
		severity: "CRITICAL",
		title: "Тихий пропуск теста через `t.skip()` / `ctx.skip()` (например `if (!db) return t.skip(...)`)",
		message:
			"ГДЕ ВРЕД: условный пропуск `if (!db) return t.skip(...)` превращает сломанную БД или отсутствующее окружение в зелёный отчёт, скрывая регрессии!\n" +
			"       КАК ЧИНИТЬ: запускай тест против реальной локальной PG18 (`127.0.0.1:5432`) или явно падай с понятным сообщением о недостающем окружении.",
		gateKey: "UNIT_TESTS",
	},
];

const GUARDED_BASELINE_FILES = [
	"scripts/config/sanitary-baseline.json",
	"scripts/config/ui-purity-baseline.json",
	"scripts/config/backend-rot-baseline.json",
	"scripts/config/systemic-hygiene-baseline.json",
	"scripts/sanitary-baseline.json",
	"scripts/ui-purity-baseline.json",
];

/**
 * Проверка всех baseline JSON-храповиков (`sanitary`, `ui-purity`, `backend-rot`, `systemic-hygiene`)
 * на попытки ослабления лимитов долга или тихого снижения порогов количества тестов (floors)
 * без записи в ratchet-ledger.jsonl.
 */
export function checkBaselineDiff(diffText) {
	const violations = [];
	const hasLedgerAddition = /diff --git a\/scripts\/config\/ratchet-ledger\.jsonl b\/scripts\/config\/ratchet-ledger\.jsonl[\s\S]*?\n\+\{/.test(diffText);
	const floorKeys = new Set(["prodFiles", "testFiles", "tests"]);

	for (const relPath of GUARDED_BASELINE_FILES) {
		const escaped = relPath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
		const baselineDiffRegex = new RegExp(`diff --git a\\/${escaped} b\\/${escaped}[\\s\\S]*?(?=(?:diff --git|$))`);
		const match = baselineDiffRegex.exec(diffText);
		if (!match) continue;

		const hunk = match[0];
		const oldVals = new Map();
		const newVals = new Map();
		let hasV2Section = false;
		let inFloorsSection = false;
		let sectionScope = "root";

		for (const line of hunk.split("\n")) {
			const trimmed = line.slice(1);
			if (/"limits"\s*:/.test(line)) { hasV2Section = true; inFloorsSection = false; sectionScope = "limits"; }
			else if (/"floors"\s*:/.test(line)) { hasV2Section = true; inFloorsSection = true; sectionScope = "floors"; }
			else if (/"totals"\s*:/.test(line)) { sectionScope = "totals"; inFloorsSection = false; }
			else if (/"files"\s*:/.test(line)) { sectionScope = "files"; inFloorsSection = false; }
			else if (/^\s*\}/.test(trimmed) && (inFloorsSection || sectionScope === "totals" || sectionScope === "limits")) {
				inFloorsSection = false;
			}

			// For systemic-hygiene-baseline.json skip per-file churn lines only when inside "files", still guard "totals" & flat baselines.
			if (relPath.endsWith("systemic-hygiene-baseline.json") && sectionScope === "files") continue;

			if (line.startsWith("-") && !line.startsWith("---")) {
				const m = line.match(/"([^"]+)":\s*(\d+)/);
				if (m && m[1] !== "version") oldVals.set(m[1], { val: Number.parseInt(m[2], 10), isFloor: inFloorsSection || floorKeys.has(m[1]) });
			} else if (line.startsWith("+") && !line.startsWith("+++")) {
				const m = line.match(/"([^"]+)":\s*(\d+)/);
				if (m && m[1] !== "version") newVals.set(m[1], { val: Number.parseInt(m[2], 10), isFloor: inFloorsSection || floorKeys.has(m[1]) });
			}
		}

		for (const [key, entry] of newVals.entries()) {
			const oldEntry = oldVals.get(key);
			const oldVal = oldEntry ? oldEntry.val : 0;
			const isFloor = entry.isFloor || (oldEntry?.isFloor ?? false);

			if (isFloor) {
				if (oldEntry && entry.val < oldVal && !hasLedgerAddition) {
					violations.push({
						file: relPath,
						lineNum: 1,
						pattern: {
							rule: "ANTI_BLIND_BASELINE_FLOOR_DROP",
							severity: "CRITICAL",
							title: "Тихое снижение порога числа тестов/файлов (Floor Drop без Ledger)",
							message: `Запрещено снижать порог "${key}" (${oldVal} ➔ ${entry.val}) без записи в scripts/config/ratchet-ledger.jsonl! Используй --accept-test-removal с --reason.`,
							gateKey: "TYPE_RATCHET",
						},
						codeSnippet: `"${key}": ${entry.val} (было: ${oldVal})`,
					});
				}
				continue;
			}

			if (hasV2Section && !oldEntry) continue;
			if (!oldEntry && relPath.endsWith("ui-purity-baseline.json")) continue;
			if (oldEntry && entry.val > oldVal) {
				violations.push({
					file: relPath,
					lineNum: 1,
					pattern: {
						rule: "ANTI_BLIND_BASELINE_REGRESSION",
						severity: "CRITICAL",
						title: "Попытка ослабления санитарного храповика (Baseline Regression)",
						message: `Запрещено увеличивать лимиты долга в ${relPath} (${key}: ${oldVal} ➔ ${entry.val})! Закон Храповика (Мандат 8ai / 8bq) допускает только монотонное убывание или 0.`,
						gateKey: "TYPE_RATCHET",
					},
					codeSnippet: `"${key}": ${entry.val} (было: ${oldVal})`,
				});
			}
		}
	}

	return violations;
}

export function maskSecretSnippet(snippet, regex) {
	if (!snippet) return snippet;
	try {
		const flags = regex.flags.includes("g") ? regex.flags : `${regex.flags}g`;
		return snippet.replace(new RegExp(regex.source, flags), "<REDACTED_SECRET>");
	} catch {
		return "<REDACTED_SECRET>";
	}
}

/**
 * Вычисляет числовое значение простого арифметического выражения вида `250 * 1024`, `60_000`, `205`.
 * Возвращает `null`, если строка не является безопасным числовым константным выражением.
 */
function parseStaticNumericExpr(exprText) {
	if (!exprText) return null;
	const cleaned = exprText.replace(/\/\/.*$/, "").replace(/\/\*[\s\S]*?\*\//g, "").trim();
	if (!/^[0-9_]+(?:\s*\*\s*[0-9_]+)*$/.test(cleaned)) return null;
	const parts = cleaned.split("*").map((p) => Number.parseInt(p.trim().replaceAll("_", ""), 10));
	if (parts.some((n) => !Number.isFinite(n))) return null;
	return parts.reduce((acc, n) => acc * n, 1);
}

/**
 * Проверка попыток поднять числовые потолки `MAX_*` в самих скриптах-гейтах (`scripts/check-*.mjs`),
 * например `MAX_SCRIPTS_CEILING: 205 -> 220` или `MAX_INITIAL_ENTRY_GZIP_BYTES = 250 * 1024 -> 300 * 1024`.
 * `MAX_MULTIPLE_IMPLEMENTATIONS` в `check-route-callers.mjs` уже охраняется `checkRouteOrphanDiffRegression`,
 * поэтому здесь пропускается, чтобы не дублировать одну и ту же ошибку дважды.
 */
export function checkGateCeilingInflation(diffText) {
	const violations = [];
	const chunks = diffText.split(/(?=^diff --git )/m).filter((c) => c.startsWith("diff --git "));
	const ceilingRe = /\b(?:export\s+)?const\s+(MAX_[A-Z0-9_]+)\s*=\s*([0-9_]+(?:\s*\*\s*[0-9_]+)*)\s*;/;

	for (const chunk of chunks) {
		const header = chunk.match(/^diff --git a\/.+ b\/(.+)/);
		if (!header) continue;
		const relPath = header[1].trim().replace(/\\/g, "/");
		if (!/^scripts\/check-[a-z0-9-]+\.mjs$/.test(relPath)) continue;

		const oldCeilings = new Map();
		const newCeilings = new Map();
		let lineNum = 0;
		for (const line of chunk.split("\n")) {
			if (line.startsWith("@@ ")) {
				const m = line.match(/\+(\d+)/);
				lineNum = m ? Number.parseInt(m[1], 10) - 1 : 0;
				continue;
			}
			if (line.startsWith("-") && !line.startsWith("---")) {
				const m = line.slice(1).match(ceilingRe);
				const val = m ? parseStaticNumericExpr(m[2]) : null;
				if (m && val !== null) oldCeilings.set(m[1], val);
			} else if (line.startsWith("+") && !line.startsWith("+++")) {
				lineNum++;
				const m = line.slice(1).match(ceilingRe);
				const val = m ? parseStaticNumericExpr(m[2]) : null;
				if (m && val !== null) newCeilings.set(m[1], { val, lineNum });
			} else if (!line.startsWith("diff --git ") && !line.startsWith("index ")) {
				lineNum++;
			}
		}

		for (const [name, entry] of newCeilings.entries()) {
			if (
				relPath === "scripts/check-route-callers.mjs" &&
				(name === "MAX_MULTIPLE_IMPLEMENTATIONS" || name === "MAX_ZERO_UI_CALLER_API_EXPORTS")
			) {
				continue;
			}
			const oldVal = oldCeilings.get(name);
			if (oldVal !== undefined && entry.val > oldVal) {
				violations.push({
					file: relPath,
					lineNum: entry.lineNum,
					pattern: {
						rule: "ANTI_BLIND_GATE_CEILING_INFLATION",
						severity: "CRITICAL",
						title: `Попытка поднять потолок гейта ${name} (${oldVal} ➔ ${entry.val})`,
						message:
							`ГДЕ ВРЕД: поднятие "${name}" в "${relPath}" маскирует регрессию бюджета или долга вместо реального исправления.\n` +
							`       КАК ЧИНИТЬ: верни "${name}" <= ${oldVal} и убери лишние файлы/импорты/долги, вызвавшие провал гейта.`,
						gateKey: "BUNDLE_AND_SCRIPTS_BUDGET",
					},
					codeSnippet: `const ${name} = ${entry.val} (было: ${oldVal})`,
				});
			}
		}
	}

	return violations;
}

function stripCssStringsForCommentScan(line) {
	return line.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, '""');
}

const CSS_UNIVERSAL_STAR_RE = /^\*\s*(?:$|\{|,|::|:|[>+~.#\[])/;
const CSS_LEGACY_STAR_HACK_RE = /^\*[a-z-]+\s*:/i;

function computeCssCommentStateMap(text) {
	const lines = text.split(/\r?\n/);
	const inCommentBeforeLine = [];
	let inComment = false;
	let openLine = 0;
	for (let i = 0; i < lines.length; i++) {
		inCommentBeforeLine.push(inComment);
		const line = stripCssStringsForCommentScan(lines[i] ?? "");
		let pos = 0;
		while (pos < line.length) {
			if (!inComment) {
				const openIdx = line.indexOf("/*", pos);
				const closeIdx = line.indexOf("*/", pos);
				if (closeIdx !== -1 && (openIdx === -1 || closeIdx < openIdx)) {
					pos = closeIdx + 2;
				} else if (openIdx !== -1) {
					inComment = true;
					openLine = i + 1;
					pos = openIdx + 2;
				} else {
					break;
				}
			} else {
				const closeIdx = line.indexOf("*/", pos);
				if (closeIdx !== -1) {
					inComment = false;
					pos = closeIdx + 2;
				} else {
					break;
				}
			}
		}
	}
	return { inCommentBeforeLine, unclosedAtEof: inComment, unclosedOpenLine: openLine };
}

/**
 * Страж непарных/сломанных CSS-комментариев:
 * - ловит строку `* Заголовок...` / `* ChairsideCopilotHUD.css` без открывающего `/*`
 * - ловит лишний `*/` без `/*` и незакрытый `/*` в добавляемых CSS-хунках
 * - не даёт ложных срабатываний на `* { ... }`, `*::before`, `*.foo`, `calc(100% * 2)` и валидные `/** ... * /`
 */
export function checkCssCommentBalance(diffText, io = {}) {
	const violations = [];
	if (!diffText) return violations;
	const readFileText =
		io.readFileText ??
		((filePath) => {
			if (!filePath || !existsSync(filePath)) return null;
			try {
				return readFileSync(filePath, "utf8");
			} catch (err) {
				process.stderr.write(`[check-staged-safety] warn: failed to read ${filePath}: ${err instanceof Error ? err.message : String(err)}\n`);
				return null;
			}
		});

	const chunks = diffText.split(/(?=^diff --git )/m).filter((c) => c.startsWith("diff --git "));
	for (const chunk of chunks) {
		const header = chunk.match(/^diff --git a\/.+ b\/(.+)/);
		if (!header) continue;
		const file = header[1].trim().replace(/\\/g, "/");
		if (/^deleted file mode /m.test(chunk)) continue;
		if (!file.endsWith(".css") || isDocOrScriptFile(file) || isTestFile(file)) continue;

		const fileText = readFileText(file);
		const fileState = fileText ? computeCssCommentStateMap(fileText) : null;
		const hunks = chunk.split(/(?=^@@ )/m).filter((h) => h.startsWith("@@ "));

		for (const hunk of hunks) {
			const hLines = hunk.split("\n");
			const headerMatch = hLines[0]?.match(/\+(\d+)/);
			let lineNum = headerMatch ? Number.parseInt(headerMatch[1], 10) - 1 : 0;
			let hunkInComment = false;
			let hunkOpenLine = 0;
			let reportedOrphan = false;
			let reportedStrayClose = false;
			let reportedUnclosed = false;

			for (let i = 1; i < hLines.length; i++) {
				const raw = hLines[i] ?? "";
				if (raw.startsWith("+") && !raw.startsWith("+++")) {
					lineNum++;
					const added = raw.slice(1);
					const clean = stripCssStringsForCommentScan(added);
					const trimmed = clean.trim();
					const inCommentAtStart = fileState ? Boolean(fileState.inCommentBeforeLine[lineNum - 1]) : hunkInComment;

					if (
						!reportedOrphan &&
						!inCommentAtStart &&
						/^\*\s+[^\s{,>+~:.#\[]/.test(trimmed) &&
						!CSS_UNIVERSAL_STAR_RE.test(trimmed) &&
						!CSS_LEGACY_STAR_HACK_RE.test(trimmed)
					) {
						reportedOrphan = true;
						violations.push({
							file,
							lineNum,
							pattern: {
								rule: "ANTI_BLIND_BROKEN_CSS_COMMENT",
								severity: "CRITICAL",
								title: "Сломанный CSS-комментарий (строка начинается с `* ` без открывающего `/*`)",
								message:
									"ЧТО СЛОМАНО: строка комментария без открывающего `/*` (прецедент: copilotHudShell.css:1 `* ChairsideCopilotHUD.css`) превращается в битый CSS-селектор и ломает парсинг правил ниже!\n" +
									"       КАК ПОЧИНИТЬ: открой блок `/*` или `/**` перед строкой комментария и закрой его парным `*/` (универсальные селекторы `* { ... }`, `*::before`, `*.cls` не блокируются).",
								gateKey: "CSS_TOKENS",
							},
							codeSnippet: added.trim(),
						});
					}

					let pos = 0;
					let localInComment = inCommentAtStart;
					while (pos < clean.length) {
						if (!localInComment) {
							const openIdx = clean.indexOf("/*", pos);
							const closeIdx = clean.indexOf("*/", pos);
							if (closeIdx !== -1 && (openIdx === -1 || closeIdx < openIdx)) {
								if (!reportedStrayClose) {
									reportedStrayClose = true;
									violations.push({
										file,
										lineNum,
										pattern: {
											rule: "ANTI_BLIND_BROKEN_CSS_COMMENT",
											severity: "CRITICAL",
											title: "Лишнее закрытие CSS-комментария `*/` без открывающего `/*`",
											message:
												"ЧТО СЛОМАНО: найден непарный `*/` вне открытого комментария — парсер CSS молча отбрасывает соседние правила!\n" +
												"       КАК ПОЧИНИТЬ: удали лишний `*/` или добавь парный открывающий `/*`.",
											gateKey: "CSS_TOKENS",
										},
										codeSnippet: added.trim(),
									});
								}
								pos = closeIdx + 2;
							} else if (openIdx !== -1) {
								localInComment = true;
								hunkInComment = true;
								hunkOpenLine = lineNum;
								pos = openIdx + 2;
							} else {
								break;
							}
						} else {
							const closeIdx = clean.indexOf("*/", pos);
							if (closeIdx !== -1) {
								localInComment = false;
								hunkInComment = false;
								pos = closeIdx + 2;
							} else {
								break;
							}
						}
					}
					if (!fileState) {
						hunkInComment = localInComment;
					}
				} else if (!raw.startsWith("-")) {
					lineNum++;
					if (!fileState) {
						const cleanCtx = stripCssStringsForCommentScan(raw.startsWith(" ") ? raw.slice(1) : raw);
						let pos = 0;
						while (pos < cleanCtx.length) {
							if (!hunkInComment) {
								const openIdx = cleanCtx.indexOf("/*", pos);
								if (openIdx !== -1) {
									hunkInComment = true;
									hunkOpenLine = lineNum;
									pos = openIdx + 2;
								} else break;
							} else {
								const closeIdx = cleanCtx.indexOf("*/", pos);
								if (closeIdx !== -1) {
									hunkInComment = false;
									pos = closeIdx + 2;
								} else break;
							}
						}
					}
				}
			}

			if (!reportedUnclosed) {
				if (fileState ? fileState.unclosedAtEof : hunkInComment) {
					reportedUnclosed = true;
					violations.push({
						file,
						lineNum: fileState ? fileState.unclosedOpenLine : hunkOpenLine || 1,
						pattern: {
							rule: "ANTI_BLIND_BROKEN_CSS_COMMENT",
							severity: "CRITICAL",
							title: "Незакрытый CSS-комментарий `/*` без парного `*/`",
							message:
								"ЧТО СЛОМАНО: дисбаланс `/*`/`*/` проглатывает все последующие CSS-правила до конца файла!\n" +
								"       КАК ПОЧИНИТЬ: добавь парный закрывающий `*/` в конце комментария.",
							gateKey: "CSS_TOKENS",
						},
						codeSnippet: "/* ... (missing */)",
					});
				}
			}
		}
	}

	return violations;
}

const NON_ICON_JSX_CHILDREN = new Set(["Fragment", "Trans", "FormattedMessage", "Outlet", "Suspense", "Slot"]);

function unwrapSingleIconChild(node, sf) {
	if (!node) return null;
	if (ts.isJsxFragment(node)) {
		const sig = node.children.filter((ch) => {
			if (ts.isJsxText(ch)) return ch.text.trim().length > 0;
			if (ts.isJsxExpression(ch) && !ch.expression) return false;
			return true;
		});
		return sig.length === 1 ? unwrapSingleIconChild(sig[0], sf) : null;
	}
	if (ts.isJsxElement(node)) {
		const tag = node.openingElement.tagName.getText(sf);
		if (tag === "span" || tag === "i") {
			const sig = node.children.filter((ch) => {
				if (ts.isJsxText(ch)) return ch.text.trim().length > 0;
				if (ts.isJsxExpression(ch) && !ch.expression) return false;
				return true;
			});
			return sig.length === 1 ? unwrapSingleIconChild(sig[0], sf) : null;
		}
		if (node.children.length === 0 && /^[A-Z][A-Za-z0-9]*$/.test(tag) && !NON_ICON_JSX_CHILDREN.has(tag)) {
			return tag;
		}
		return null;
	}
	if (ts.isJsxSelfClosingElement(node)) {
		const tag = node.tagName.getText(sf);
		if (/^[A-Z][A-Za-z0-9]*$/.test(tag) && !NON_ICON_JSX_CHILDREN.has(tag)) {
			return tag;
		}
	}
	return null;
}

/**
 * AST-страж `DenteButton`: ловит `<DenteButton ...><Plus ... /></DenteButton>` (включая `<><Plus /></>`
 * и `<span><Plus /></span>` — 1 иконка без текста и без `leftIcon`/`rightIcon`), которая сжимает SVG в чёрточку.
 */
export function checkDenteButtonIconChildren(diffText) {
	const violations = [];
	if (!diffText) return violations;
	const chunks = diffText.split(/(?=^diff --git )/m).filter((c) => c.startsWith("diff --git "));

	for (const chunk of chunks) {
		const header = chunk.match(/^diff --git a\/.+ b\/(.+)/);
		if (!header) continue;
		const file = header[1].trim().replace(/\\/g, "/");
		if (/^deleted file mode /m.test(chunk)) continue;
		if (!/\.(?:tsx|jsx)$/.test(file) || isDocOrScriptFile(file) || isTestFile(file)) continue;

		const hunks = chunk.split(/(?=^@@ )/m).filter((h) => h.startsWith("@@ "));
		for (const hunk of hunks) {
			const hLines = hunk.split("\n");
			const headerMatch = hLines[0]?.match(/\+(\d+)/);
			let lineNum = headerMatch ? Number.parseInt(headerMatch[1], 10) - 1 : 0;
			let block = [];

			const flushBlock = () => {
				if (block.length === 0) return;
				const joined = block.map((b) => b.code).join("\n");
				if (joined.includes("<DenteButton")) {
					const wrapped = `const __denteBtnGuard = (<>\n${joined}\n</>);`;
					const scriptKind = file.endsWith(".jsx") ? ts.ScriptKind.JSX : ts.ScriptKind.TSX;
					const sf = ts.createSourceFile(file, wrapped, ts.ScriptTarget.Latest, true, scriptKind);
					const baseLine = block[0].lineNum;
					const visit = (node) => {
						if (ts.isJsxElement(node)) {
							const tag = node.openingElement.tagName.getText(sf);
							if (tag === "DenteButton") {
								const attrs = node.openingElement.attributes.properties;
								const hasIconProp = attrs.some(
									(p) =>
										ts.isJsxAttribute(p) &&
										ts.isIdentifier(p.name) &&
										(p.name.text === "leftIcon" || p.name.text === "rightIcon"),
								);
								if (!hasIconProp) {
									const sigChildren = node.children.filter((ch) => {
										if (ts.isJsxText(ch)) return ch.text.trim().length > 0;
										if (ts.isJsxExpression(ch) && !ch.expression) return false;
										return true;
									});
									if (sigChildren.length === 1) {
										const iconTag = unwrapSingleIconChild(sigChildren[0], sf);
										if (iconTag) {
											const relLine = sf.getLineAndCharacterOfPosition(node.openingElement.getStart(sf)).line;
											const exactLine = Math.max(baseLine, baseLine + relLine - 1);
											violations.push({
												file,
												lineNum: exactLine,
												pattern: {
													rule: "ANTI_BLIND_DENTE_BUTTON_ICON_CHILD",
													severity: "HIGH",
													title: `<DenteButton> с голой иконкой <${iconTag} /> в children (сплющивается в чёрточку!)`,
													message:
														`ЧТО СЛОМАНО: в DenteButton.tsx флаг \`isIconOnly\` проверяет отсутствие \`children\` — когда \`<${iconTag} />\` передана в \`children\`, кнопка оставляет \`px-2.5/px-3.5\` и сжимает SVG в чёрточку (прецедент: DirectRvgViewportToolbar.tsx:37-119)!\n` +
														`       КАК ПОЧИНИТЬ: Передай иконку через \`leftIcon={<${iconTag} />}\` + \`aria-label\`, иначе кнопка сожмёт SVG в чёрточку!`,
													gateKey: "BUTTON_STYLES",
												},
												codeSnippet: `<DenteButton ...><${iconTag} /></DenteButton>`,
											});
										}
									}
								}
							}
						}
						ts.forEachChild(node, visit);
					};
					visit(sf);
				}
				block = [];
			};

			for (let i = 1; i < hLines.length; i++) {
				const raw = hLines[i] ?? "";
				if (raw.startsWith("+") && !raw.startsWith("+++")) {
					lineNum++;
					block.push({ lineNum, code: raw.slice(1) });
				} else {
					flushBlock();
					if (!raw.startsWith("-")) lineNum++;
				}
			}
			flushBlock();
		}
	}

	return violations;
}

const LOW_MODAL_TARGET_SEL_RE =
	/(?:^\.(?:modal-overlay|modal-backdrop|drawer-backdrop|bottom-sheet|bottom-sheet-backdrop)$|\.(?:[a-z0-9-]+-)?(?:modal-overlay|modal-backdrop|drawer-backdrop|bottom-sheet|bottom-sheet-backdrop|sheet-backdrop|sheet-overlay|auth-overlay|editor-overlay|signing-backdrop|journal-backdrop|remd-backdrop|diagnostic-backdrop)(?:--[a-z0-9-]+)?(?::[a-z-]+)?$)/i;

/**
 * Страж низкого `z-index <= 55` на модальных оверлеях/бэкдропах/bottom-sheet в CSS,
 * предотвращающий опускание модалок под `--z-studio: 100` (прецедент: warrantyPassport.css, toothDrawerRoot.css, sanpinBottomSheet.css).
 */
export function checkLowModalZIndexCss(diffText, io = {}) {
	const violations = [];
	if (!diffText) return violations;
	const readFileText =
		io.readFileText ??
		((filePath) => {
			if (!filePath || !existsSync(filePath)) return null;
			try {
				return readFileSync(filePath, "utf8");
			} catch (err) {
				process.stderr.write(`[check-staged-safety] warn: failed to read ${filePath}: ${err instanceof Error ? err.message : String(err)}\n`);
				return null;
			}
		});

	const chunks = diffText.split(/(?=^diff --git )/m).filter((c) => c.startsWith("diff --git "));
	for (const chunk of chunks) {
		const header = chunk.match(/^diff --git a\/.+ b\/(.+)/);
		if (!header) continue;
		const file = header[1].trim().replace(/\\/g, "/");
		if (/^deleted file mode /m.test(chunk)) continue;
		if (!file.endsWith(".css") || isDocOrScriptFile(file) || isTestFile(file)) continue;

		const addedLines = new Map();
		const hunks = chunk.split(/(?=^@@ )/m).filter((h) => h.startsWith("@@ "));
		for (const hunk of hunks) {
			const hLines = hunk.split("\n");
			const hm = hLines[0]?.match(/\+(\d+)/);
			let lineNum = hm ? Number.parseInt(hm[1], 10) - 1 : 0;
			for (let i = 1; i < hLines.length; i++) {
				const raw = hLines[i] ?? "";
				if (raw.startsWith("+") && !raw.startsWith("+++")) {
					lineNum++;
					addedLines.set(lineNum, raw.slice(1));
				} else if (!raw.startsWith("-")) {
					lineNum++;
				}
			}
		}
		if (addedLines.size === 0) continue;

		const fileText = readFileText(file);
		const scanText = fileText ?? [...addedLines.values()].join("\n");
		const cleanCss = scanText.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
		const blockRe = /([^{}]+)\{([^{}]*)\}/g;
		let bm;
		while ((bm = blockRe.exec(cleanCss)) !== null) {
			const selectorPart = bm[1].trim();
			const bodyPart = bm[2];
			const selCandidates = selectorPart.replace(/^@[^{]+\{/, "").split(",");
			const matchesModal = selCandidates.some((sel) => {
				const s = sel.trim();
				if (!s) return false;
				const tokens = s.split(/[\s>+~]+/);
				const last = tokens[tokens.length - 1] ?? "";
				return LOW_MODAL_TARGET_SEL_RE.test(last);
			});
			if (!matchesModal) continue;

			const zMatch = bodyPart.match(/\bz-index\s*:\s*(?:(\d+)|var\(\s*--z-[a-z0-9-]+\s*,\s*(\d+)\s*\))\s*(?:!important)?\s*(?:;|$)/i);
			if (!zMatch) continue;
			const zVal = Number(zMatch[1] ?? zMatch[2]);
			if (!Number.isFinite(zVal) || zVal > 55) continue;

			const zLineNum = fileText
				? cleanCss.slice(0, bm.index + bm[1].length + 1 + (zMatch.index ?? 0)).split("\n").length
				: null;
			if (fileText && zLineNum !== null && !addedLines.has(zLineNum)) continue;

			const reportLine = zLineNum ?? [...addedLines.keys()][0] ?? 1;
			violations.push({
				file,
				lineNum: reportLine,
				pattern: {
					rule: "ANTI_BLIND_LOW_MODAL_ZINDEX_CSS",
					severity: "HIGH",
					title: `Низкий \`z-index: ${zVal}\` (<= 55) на модальном оверлее/бэкдропе/bottom-sheet`,
					message:
						`ЧТО СЛОМАНО: \`${selectorPart.replace(/\s+/g, " ").slice(0, 70)}\` получил \`z-index: ${zVal}\` — модалка/шторка уходит под студии (\`--z-studio: 100\`) и перекрывается верхними панелями (прецеденты: warrantyPassport.css, toothDrawerRoot.css, sanpinBottomSheet.css)!\n` +
						`       КАК ПОЧИНИТЬ: используй \`z-index: var(--z-studio, 100)\` или \`var(--z-modal-overlay, 110)\` (единая шкала 20..200).`,
					gateKey: "UI_XRAY_LAYOUT",
				},
				codeSnippet: `${selectorPart.replace(/\s+/g, " ").slice(0, 50)} { z-index: ${zVal}; }`,
			});
		}
	}

	return violations;
}

function checkContiguousAddedBlock(block, file, violations, ctxForFile) {
	if (!block || block.length <= 1) return;
	const firstLineNum = block[0].lineNum;
	const hunkText = block.map((b) => b.code).join("\n");

	for (const p of FORBIDDEN_DIFF_PATTERNS) {
		if (p.onlyExt && !p.onlyExt.test(file)) continue;
		const filtered = p.skipIfLine
			? block.filter((b) => !shouldSkipRuleOnLine(p, b.code, { ...ctxForFile, hunkText, lineNum: b.lineNum }))
			: block;
		if (filtered.length <= 1) continue;
		const subject = p.onlyCode
			? filtered.map((b) => codeOnly(b.code)).join("\n")
			: filtered.map((b) => b.code).join("\n");
		if (p.regex.test(subject)) {
			const alreadyCaught = violations.some(
				(v) => v.file === file && v.pattern.rule === p.rule && block.some((b) => b.lineNum === v.lineNum),
			);
			if (!alreadyCaught) {
				const rawSnippet = block.map((b) => b.trimmed).join(" ");
				violations.push({
					file,
					lineNum: firstLineNum,
					pattern: p,
					codeSnippet: p.redactSecret ? maskSecretSnippet(rawSnippet, p.regex) : rawSnippet,
				});
			}
		}
	}
}

/**
 * Страж против затирания несохранённого черновика внутри `useEffect` (Мандат 8d / 8zq):
 * ловит `useEffect(() => { setEditedX(prop); }, [prop])` / `setDraftX(...)` без проверки `isDirty`
 * и не являющийся `Zero-Leak Draft` сбросом при закрытии (`if (!open) setDraft({})`).
 */
export function checkDirtyDraftClobber(diffText) {
	const violations = [];
	if (!diffText) return violations;
	const DIRTY_GUARD_RE = /\b(?:isDirty|dirty|isEdited|hasChanges|touched|modified|editingRef|prevId|lastId)\b/i;
	const CLOSE_RESET_RE = /!\s*(?:open|isOpen|visible|show|active|patientId|selectedId|item|record|entity)\b/;
	const SET_DRAFT_CALL_RE = /\bset(?:Edited|Draft)[A-Z]\w*\s*\(\s*([^)]*)\)/g;
	const EMPTY_RESET_ARG_RE = /^\s*(?:\{\s*\}|\[\s*\]|""|''|``|null|undefined|false)\s*$/;

	const chunks = diffText.split(/(?=^diff --git )/m).filter((c) => c.startsWith("diff --git "));
	for (const chunk of chunks) {
		const header = chunk.match(/^diff --git a\/.+ b\/(.+)/);
		if (!header) continue;
		const file = header[1].trim().replace(/\\/g, "/");
		if (/^deleted file mode /m.test(chunk)) continue;
		if (!/\.(?:tsx|jsx|ts)$/.test(file) || isDocOrScriptFile(file) || isTestFile(file)) continue;

		const hunks = chunk.split(/(?=^@@ )/m).filter((h) => h.startsWith("@@ "));
		for (const hunk of hunks) {
			const hLines = hunk.split("\n");
			const hm = hLines[0]?.match(/\+(\d+)/);
			let lineNum = hm ? Number.parseInt(hm[1], 10) - 1 : 0;
			let block = [];

			const flushBlock = () => {
				if (block.length === 0) return;
				const joined = block.map((b) => codeOnly(b.code)).join("\n");
				const baseLine = block[0].lineNum;
				let idx = 0;
				while ((idx = joined.indexOf("useEffect(", idx)) !== -1) {
					const openParen = idx + "useEffect".length;
					let depth = 0;
					let end = -1;
					for (let j = openParen; j < joined.length && j < openParen + 1200; j++) {
						if (joined[j] === "(") depth++;
						else if (joined[j] === ")") {
							depth--;
							if (depth === 0) {
								end = j;
								break;
							}
						}
					}
					if (end === -1) break;
					const callBody = joined.slice(openParen, end + 1);
					if (!DIRTY_GUARD_RE.test(callBody)) {
						SET_DRAFT_CALL_RE.lastIndex = 0;
						let m;
						let hasNonEmptySet = false;
						let matchedCall = "";
						while ((m = SET_DRAFT_CALL_RE.exec(callBody)) !== null) {
							const arg = m[1] ?? "";
							if (!EMPTY_RESET_ARG_RE.test(arg)) {
								hasNonEmptySet = true;
								matchedCall = m[0].slice(0, 80);
								break;
							}
						}
						if (hasNonEmptySet && !CLOSE_RESET_RE.test(callBody)) {
							const relLines = joined.slice(0, idx).split("\n").length - 1;
							violations.push({
								file,
								lineNum: baseLine + relLines,
								pattern: {
									rule: "ANTI_BLIND_DIRTY_DRAFT_CLOBBER",
									severity: "HIGH",
									title: "Затирание черновика в `useEffect` (`setEdited*`/`setDraft*`) без проверки `isDirty`",
									message:
										"ГДЕ ВРЕД: при фоновом рефетче или новом рендере inline-объекта `useEffect` молча перезаписывает несохранённый ввод врача (Мандат 8d / 8zq `Zero-Leak Draft`)!\n" +
										"       КАК ЧИНИТЬ: защити обновление проверкой `if (isDirty) return;` (или синхронизируй только при смене `entity.id` через `<Modal key={entity.id} />`). Сброс при закрытии `if (!open) setDraft({})` разрешён.",
									gateKey: "TYPESCRIPT_COMPILER",
								},
								codeSnippet: matchedCall,
							});
						}
					}
					idx = end + 1;
				}
				block = [];
			};

			for (let i = 1; i < hLines.length; i++) {
				const raw = hLines[i] ?? "";
				if (raw.startsWith("+") && !raw.startsWith("+++")) {
					lineNum++;
					block.push({ lineNum, code: raw.slice(1) });
				} else {
					flushBlock();
					if (!raw.startsWith("-")) lineNum++;
				}
			}
			flushBlock();
		}
	}
	return violations;
}

/**
 * Линейный 2-шаговый детектор замаскированного тихого обнуления числа в одном блоке:
 * `const n = Number(raw); ... Number.isFinite(n) ? n : 0` / `const n = parseFloat(raw); ... n || 0` / `const n = +raw; ... isNaN(n) ? 0 : n`.
 * Не даёт FP на `Number.isFinite(existingNum) ? existingNum : 0` (когда `existingNum` не из сырого `Number/parseFloat/parseInt/+`)
 * и на `const n = Number(raw.replace(...)); ... Number.isFinite(n) ? n : null`.
 */
export function checkTwoStepSilentZeroFallback(diffText) {
	const violations = [];
	if (!diffText) return violations;
	const RAW_DECL_RE =
		/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::\s*number\s*)?=\s*(?:(?:Math\.(?:round|floor|ceil|trunc|abs)\s*\(\s*)?(?:(?:Number|globalThis|window)\s*\.\s*)?(?:Number|parseInt|parseFloat)\s*\(([^;\n]+)\)|\+\s*[A-Za-z_$][\w$.?()\[\]]*)/;

	const chunks = diffText.split(/(?=^diff --git )/m).filter((c) => c.startsWith("diff --git "));
	for (const chunk of chunks) {
		const header = chunk.match(/^diff --git a\/.+ b\/(.+)/);
		if (!header) continue;
		const file = header[1].trim().replace(/\\/g, "/");
		if (/^deleted file mode /m.test(chunk)) continue;
		if (!TS_FILE_RE.test(file) || isDocOrScriptFile(file) || isTestFile(file)) continue;

		const hunks = chunk.split(/(?=^@@ )/m).filter((h) => h.startsWith("@@ "));
		for (const hunk of hunks) {
			const hLines = hunk.split("\n");
			const hm = hLines[0]?.match(/\+(\d+)/);
			let lineNum = hm ? Number.parseInt(hm[1], 10) - 1 : 0;
			const rawVars = new Set();

			for (let i = 1; i < hLines.length; i++) {
				const raw = hLines[i] ?? "";
				if (raw.startsWith("+") && !raw.startsWith("+++")) {
					lineNum++;
					const code = codeOnly(raw.slice(1));
					const declMatch = RAW_DECL_RE.exec(code);
					if (declMatch) {
						const varName = declMatch[1];
						const innerArg = declMatch[2] ?? "";
						if (!/\.replace\s*\(/.test(innerArg)) {
							rawVars.add(varName);
						}
					}
					if (rawVars.size > 0) {
						for (const v of rawVars) {
							const esc = v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
							const fallbackRe = new RegExp(
								`(?:\\b${esc}\\s*(?:\\|\\||\\?\\?)\\s*0(?![.\\d])|!?\\s*\\b(?:Number\\s*\\.\\s*)?(?:isFinite|isNaN)\\s*\\(\\s*${esc}\\s*\\)\\s*\\?\\s*(?:0(?![.\\d])\\s*:|[^:?\\n]{1,100}:\\s*0(?![.\\d])))`,
							);
							if (fallbackRe.test(code)) {
								violations.push({
									file,
									lineNum,
									pattern: {
										rule: "ANTI_BLIND_MONEY_NAN_ZERO_FALLBACK",
										severity: "CRITICAL",
										title: `2-шаговое тихое обнуление числа через \`${v}\` (\`const ${v} = Number(raw); ... ${v} || 0 / isFinite(${v}) ? ${v} : 0\`)`,
										message:
											`ГДЕ ВРЕД: разбиение \`Number(raw) || 0\` на 2 строки (\`const ${v} = Number(raw); ... Number.isFinite(${v}) ? ${v} : 0\`) по-прежнему молча превращает \`"15 000"\` в \`0 ₽\`!\n` +
											`       КАК ЧИНИТЬ: используй \`safeParseKopecks\` / \`strictNumberParsing\` или возвращай \`null\` / явную ошибку валидации вместо \`0\`.`,
										gateKey: "DICE_AUDIT",
									},
									codeSnippet: raw.slice(1).trim(),
								});
								break;
							}
						}
					}
				} else if (!raw.startsWith("-")) {
					lineNum++;
				}
			}
		}
	}
	return violations;
}

export function analyzeDiff(diffText, io = {}) {
	const violations = [
		...checkBaselineDiff(diffText),
		...checkGateCeilingInflation(diffText),
		...checkAllowlistInflation(diffText),
		...checkCssCommentBalance(diffText, io),
		...checkDenteButtonIconChildren(diffText),
		...checkLowModalZIndexCss(diffText, io),
		...checkDirtyDraftClobber(diffText),
		...checkTwoStepSilentZeroFallback(diffText),
	];
	const lines = diffText.split("\n");
	const readFileText =
		io.readFileText ??
		((filePath) => {
			if (!filePath || !existsSync(filePath)) return null;
			try {
				return readFileSync(filePath, "utf8");
			} catch (err) {
				process.stderr.write(`[check-staged-safety] warn: failed to read ${filePath}: ${err instanceof Error ? err.message : String(err)}\n`);
				return null;
			}
		});

	let currentFile = null;
	let currentLineNum = 0;
	let currentHunkText = "";
	let contiguousAdded = [];
	let inMultilineBlockComment = false;
	const fileCtxCache = new Map();

	const updateBlockCommentState = (rawCode) => {
		let inBlock = inMultilineBlockComment;
		let i = 0;
		const n = rawCode.length;
		while (i < n) {
			if (inBlock) {
				const close = rawCode.indexOf("*/", i);
				if (close === -1) return true;
				inBlock = false;
				i = close + 2;
				continue;
			}
			const ch = rawCode[i];
			const next = rawCode[i + 1];
			if (ch === "/" && next === "/") break;
			if (ch === "/" && next === "*") {
				const close = rawCode.indexOf("*/", i + 2);
				if (close === -1) return true;
				i = close + 2;
				continue;
			}
			if (ch === '"' || ch === "'" || ch === "`") {
				const quote = ch;
				i++;
				while (i < n) {
					if (rawCode[i] === "\\") {
						i += 2;
						continue;
					}
					if (rawCode[i] === quote) {
						i++;
						break;
					}
					i++;
				}
				continue;
			}
			i++;
		}
		return inBlock;
	};

	const getCtxForFile = (filePath) => {
		if (!filePath) return null;
		if (!fileCtxCache.has(filePath)) {
			fileCtxCache.set(filePath, {
				filePath: filePath.replace(/\\/g, "/"),
				fileText: readFileText(filePath),
				statutoryExemptLines: null,
			});
		}
		return fileCtxCache.get(filePath);
	};

	const flushContiguous = () => {
		if (contiguousAdded.length > 0 && currentFile && !isDocOrScriptFile(currentFile) && !isTestFile(currentFile)) {
			checkContiguousAddedBlock(contiguousAdded, currentFile, violations, getCtxForFile(currentFile));
		}
		contiguousAdded = [];
	};

	for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
		const line = lines[lineIdx];
		if (line.startsWith("diff --git ")) {
			flushContiguous();
			// diff --git a/path/to/file b/path/to/file (anchor on whitespace before b/ so web/, lib/, lab/ never break parsing)
			const match = line.match(/\s+b\/(.+)$/);
			currentFile = match ? match[1] : null;
			currentLineNum = 0;
			currentHunkText = "";
			inMultilineBlockComment = false;
			continue;
		}

		if (line.startsWith("@@ ")) {
			flushContiguous();
			// @@ -start,len +start,len @@
			const match = line.match(/\+(\d+)/);
			currentLineNum = match ? Number.parseInt(match[1], 10) - 1 : 0;
			inMultilineBlockComment = false;
			// Pre-collect full added text of this hunk so order-independent checks (e.g. .low-spec-mode below blur) work honestly
			const hunkAdded = [];
			for (let j = lineIdx + 1; j < lines.length; j++) {
				const next = lines[j];
				if (next.startsWith("diff --git ") || next.startsWith("@@ ")) break;
				if (next.startsWith("+") && !next.startsWith("+++")) hunkAdded.push(next.slice(1));
			}
			currentHunkText = hunkAdded.join("\n");
			continue;
		}

		if (line.startsWith("+") && !line.startsWith("+++")) {
			currentLineNum++;
			if (!currentFile || isDocOrScriptFile(currentFile)) {
				continue;
			}

			const addedCode = line.slice(1);
			const trimmed = addedCode.trim();

			// Проверка тестовых файлов на саботаж тестов (.skip / .only / .skipIf / тавтологии / TODO: fix test)
			if (isTestFile(currentFile)) {
				contiguousAdded.push({ lineNum: currentLineNum, code: addedCode, trimmed });
				const subject = codeOnly(addedCode);
				for (const p of FORBIDDEN_TEST_PATTERNS) {
					const targetText = p.rawLine ? addedCode : subject;
					if (p.regex.test(targetText)) {
						violations.push({
							file: currentFile,
							lineNum: currentLineNum,
							pattern: p,
							codeSnippet: trimmed,
						});
					}
				}
				continue;
			}

			const wasInBlockComment = inMultilineBlockComment;
			inMultilineBlockComment = updateBlockCommentState(addedCode);

			// Если строка находится внутри многострочного `/* ... */` блока и не закрывает его кодом после `*/`,
			// её не нужно проверять как исполняемый код (кроме директив супрессии `@ts-*`/`biome-*`/`eslint-*`).
			const isSuppressionDirective =
				trimmed.includes("@ts-") || trimmed.includes("biome-") || trimmed.includes("eslint-");
			if (wasInBlockComment && !isSuppressionDirective) {
				const closeIdx = addedCode.indexOf("*/");
				if (closeIdx === -1) {
					continue;
				}
				const afterClose = addedCode.slice(closeIdx + 2).trim();
				if (afterClose === "") {
					continue;
				}
			}

			// Для строк внутри закрывающегося многострочного блока (`comment! */ const x = y!` или `*/ const x = y!`)
			// сначала отсекаем префикс до `*/`, иначе `trimmed.startsWith("*")` ошибочно пропустит хвост кода после `*/`!
			const effectiveLine =
				wasInBlockComment && addedCode.includes("*/")
					? addedCode.slice(addedCode.indexOf("*/") + 2)
					: addedCode;
			const effectiveTrimmed = effectiveLine.trim();

			// Пропускаем ТОЛЬКО чистые строки комментариев (кроме супрессий).
			// Строки вида `/* ok */ const x = y as any;` и `*/ const x = y!;` больше НЕ пропускаются!
			const isPureInlineBlockComment =
				effectiveTrimmed.startsWith("/*") &&
				effectiveTrimmed.replace(/\/\*[\s\S]*?\*\//g, "").trim() === "";
			const isUnclosedBlockCommentStart =
				effectiveTrimmed.startsWith("/*") && !effectiveTrimmed.includes("*/");
			const isNormalComment =
				(effectiveTrimmed.startsWith("//") ||
					isPureInlineBlockComment ||
					isUnclosedBlockCommentStart ||
					effectiveTrimmed.startsWith("*")) &&
				!isSuppressionDirective;
			if (isNormalComment) continue;

			contiguousAdded.push({ lineNum: currentLineNum, code: effectiveLine, trimmed: effectiveTrimmed });

			const fileCtx = getCtxForFile(currentFile);
			const lineCtx = fileCtx ? { ...fileCtx, hunkText: currentHunkText, lineNum: currentLineNum } : { hunkText: currentHunkText, lineNum: currentLineNum };
			for (const p of FORBIDDEN_DIFF_PATTERNS) {
				if (p.onlyExt && !p.onlyExt.test(currentFile)) continue;
				if (shouldSkipRuleOnLine(p, effectiveLine, lineCtx)) continue;
				const subject = p.onlyCode ? codeOnly(effectiveLine) : effectiveLine;
				if (p.regex.test(subject)) {
					violations.push({
						file: currentFile,
						lineNum: currentLineNum,
						pattern: p,
						codeSnippet: p.redactSecret ? maskSecretSnippet(trimmed, p.regex) : trimmed,
					});
				}
			}
		} else {
			flushContiguous();
			if (!line.startsWith("-")) {
				currentLineNum++;
				if (line.startsWith(" ")) {
					inMultilineBlockComment = updateBlockCommentState(line.slice(1));
				}
			}
		}
	}
	flushContiguous();

	return violations;
}

const HARD_ZERO_TEST_AST_RULES = new Set([
	"test-no-assertion",
	"test-tautology",
	"test-swallowed-assertion",
	"test-self-mock",
	"test-skipped",
	"test-only-left",
]);
const NO_GROWTH_TEST_AST_RULES = new Set([
	"test-phantom-no-sut",
	"test-phantom-html-only",
	"test-sut-verify-as-assertion",
	"test-source-grep",
	"test-size-assertion",
	"test-weak-only",
	"test-masked-weak-only",
	"test-early-return-guard",
	"test-unsafe-double-cast",
]);

function countTestFindingsByRule(text, file) {
	if (!text) return {};
	const res = scanTestSource(text, file);
	const grouped = {};
	for (const f of res.findings) {
		if (!grouped[f.rule]) grouped[f.rule] = [];
		grouped[f.rule].push(f);
	}
	return grouped;
}

function defaultReadHeadText(file) {
	try {
		return execFileSync("git", ["show", `HEAD:${file}`], {
			encoding: "utf8",
			maxBuffer: 16 * 1024 * 1024,
			stdio: ["ignore", "pipe", "pipe"],
		});
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		// New untracked/added files legitimately do not exist in HEAD
		if (!/does not exist|exists on disk, but not in/i.test(msg)) {
			process.stderr.write(`[check-staged-safety] warn: git show HEAD:${file} failed: ${msg.split("\n")[0]}\n`);
		}
		return "";
	}
}

function defaultReadTargetText(file, stagedOnly) {
	if (stagedOnly) {
		try {
			return execFileSync("git", ["show", `:${file}`], {
				encoding: "utf8",
				maxBuffer: 16 * 1024 * 1024,
				stdio: ["ignore", "pipe", "pipe"],
			});
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			if (!/does not exist|exists on disk, but not in/i.test(msg)) {
				process.stderr.write(`[check-staged-safety] warn: git show :${file} failed (falling back to working tree): ${msg.split("\n")[0]}\n`);
			}
		}
	}
	return existsSync(file) ? readFileSync(file, "utf8") : null;
}

/**
 * AST-инспекция всех затронутых в диффе тест-файлов (per-file ratchet):
 * 1. Жесткий 0 на фейки/проглатывание/скипы (`HARD_ZERO_TEST_AST_RULES`).
 * 2. Запрет добавлять новые фантомы, source-grep, size-assertion и weak-only даже при наличии старого долга в репо.
 */
export function checkTestFilesAstRegression(diffText, io = {}) {
	const violations = [];
	const chunks = diffText.split(/(?=^diff --git )/m).filter((c) => c.startsWith("diff --git "));
	const readBefore = io.readBefore ?? defaultReadHeadText;
	const useStaged = io.stagedOnly ?? !isAll;
	const readAfter = io.readAfter ?? ((file) => defaultReadTargetText(file, useStaged));
	const seen = new Set();

	for (const chunk of chunks) {
		const header = chunk.match(/^diff --git a\/.+ b\/(.+)/);
		if (!header) continue;
		const file = header[1].trim();
		if (seen.has(file) || !isTestFile(file) || !/\.[cm]?[jt]sx?$/.test(file)) continue;
		seen.add(file);
		if (/^deleted file mode /m.test(chunk)) continue;

		const afterText = readAfter(file);
		if (!afterText) continue;
		const beforeText = readBefore(file) ?? "";

		const beforeGrouped = countTestFindingsByRule(beforeText, file);
		const afterGrouped = countTestFindingsByRule(afterText, file);

		for (const [rule, list] of Object.entries(afterGrouped)) {
			const beforeCount = beforeGrouped[rule]?.length ?? 0;
			const afterCount = list.length;
			const isHardZero = HARD_ZERO_TEST_AST_RULES.has(rule);
			const isRegressed = NO_GROWTH_TEST_AST_RULES.has(rule) && afterCount > beforeCount;
			if (!isHardZero && !isRegressed) continue;

			const sample = list[list.length - 1];
			violations.push({
				file,
				lineNum: sample?.line ?? 1,
				pattern: {
					rule: `ANTI_GOODHART_AST_${rule.toUpperCase().replace(/-/g, "_")}`,
					severity: "CRITICAL",
					title: `AST-ПВО тестов: ${rule} (${beforeCount} -> ${afterCount})`,
					message: isHardZero
						? `В тест-файле обнаружено недопустимое нарушение "${rule}". Вызови реальный код проекта с проверяемым ассертом!`
						: `В тест-файле выросло число плохих тестов "${rule}" (${beforeCount} -> ${afterCount}). Запрещено добавлять новые фантомные/source-grep/typeof-only/line-count тесты!`,
					gateKey: "UNIT_TESTS",
				},
				codeSnippet: sample?.text ?? rule,
			});
		}
	}
	return violations;
}

const KNOWN_DEAD_ROUTES_BLOCK_RE = /const\s+KNOWN_DEAD_ROUTES\s*=\s*new\s+Set\(\s*\[([\s\S]*?)\]\s*\)/;
const QUOTED_ROUTE_KEY_RE = /"((?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+\/api\/[^"]+)"/g;
const MAX_MULTI_IMPL_RE = /const\s+MAX_MULTIPLE_IMPLEMENTATIONS\s*=\s*(\d+)/;
const MAX_ZERO_UI_API_RE = /const\s+MAX_ZERO_UI_CALLER_API_EXPORTS\s*=\s*(\d+)/;
const KNOWN_MISSING_RE = /export\s+const\s+KNOWN_MISSING\s*:[^=]*=\s*\[([\s\S]*?)\]/;
const KNOWN_METHOD_MISMATCH_RE = /export\s+const\s+KNOWN_METHOD_MISMATCH\s*:[^=]*=\s*\[([\s\S]*?)\]/;
const MAX_KNOWN_MISSING_RE = /export\s+const\s+MAX_KNOWN_MISSING\s*=\s*(\d+)/;
const MAX_KNOWN_METHOD_MISMATCH_RE = /export\s+const\s+MAX_KNOWN_METHOD_MISMATCH\s*=\s*(\d+)/;
const QUOTED_API_STRING_RE = /"([^"]*\/api\/[^"]*)"/g;

/**
 * Извлекает ключи маршрутов-сирот из KNOWN_DEAD_ROUTES в scripts/check-route-callers.mjs.
 */
export function extractKnownDeadRoutes(sourceText) {
	const result = new Set();
	if (!sourceText) return result;
	const block = sourceText.match(KNOWN_DEAD_ROUTES_BLOCK_RE);
	if (!block) return result;
	for (const match of block[1].matchAll(QUOTED_ROUTE_KEY_RE)) {
		if (match[1]) result.add(match[1]);
	}
	return result;
}

/**
 * Извлекает потолок MAX_MULTIPLE_IMPLEMENTATIONS из scripts/check-route-callers.mjs.
 */
export function extractMaxMultipleImplementations(sourceText) {
	const m = sourceText ? sourceText.match(MAX_MULTI_IMPL_RE) : null;
	return m ? Number(m[1]) : null;
}

/**
 * Извлекает потолок MAX_ZERO_UI_CALLER_API_EXPORTS из scripts/check-route-callers.mjs.
 */
export function extractMaxZeroUiApiExports(sourceText) {
	const m = sourceText ? sourceText.match(MAX_ZERO_UI_API_RE) : null;
	return m ? Number(m[1]) : null;
}

/**
 * Извлекает списки долга KNOWN_MISSING / KNOWN_METHOD_MISMATCH и их потолки из knownDebtLists.ts.
 */
export function extractParityDebt(sourceText) {
	const missing = new Set();
	const methodMismatch = new Set();
	if (!sourceText) {
		return { missing, methodMismatch, maxMissing: null, maxMethodMismatch: null };
	}
	const missingBlock = sourceText.match(KNOWN_MISSING_RE);
	if (missingBlock) {
		for (const m of missingBlock[1].matchAll(QUOTED_API_STRING_RE)) {
			if (m[1]) missing.add(m[1]);
		}
	}
	const mismatchBlock = sourceText.match(KNOWN_METHOD_MISMATCH_RE);
	if (mismatchBlock) {
		for (const m of mismatchBlock[1].matchAll(QUOTED_ROUTE_KEY_RE)) {
			if (m[1]) methodMismatch.add(m[1]);
		}
	}
	const maxM = sourceText.match(MAX_KNOWN_MISSING_RE);
	const maxMM = sourceText.match(MAX_KNOWN_METHOD_MISMATCH_RE);
	return {
		missing,
		methodMismatch,
		maxMissing: maxM ? Number(maxM[1]) : null,
		maxMethodMismatch: maxMM ? Number(maxMM[1]) : null,
	};
}

/**
 * Читает текущий список KNOWN_DEAD_ROUTES из scripts/check-route-callers.mjs.
 */
export function loadKnownDeadRoutes(filePath = "scripts/check-route-callers.mjs") {
	if (!existsSync(filePath)) return new Set();
	return extractKnownDeadRoutes(readFileSync(filePath, "utf8"));
}

/**
 * Читает текущий MAX_MULTIPLE_IMPLEMENTATIONS из scripts/check-route-callers.mjs.
 */
export function loadMaxMultipleImplementations(filePath = "scripts/check-route-callers.mjs") {
	if (!existsSync(filePath)) return null;
	return extractMaxMultipleImplementations(readFileSync(filePath, "utf8"));
}

/**
 * Читает текущий MAX_ZERO_UI_CALLER_API_EXPORTS из scripts/check-route-callers.mjs.
 */
export function loadMaxZeroUiApiExports(filePath = "scripts/check-route-callers.mjs") {
	if (!existsSync(filePath)) return null;
	return extractMaxZeroUiApiExports(readFileSync(filePath, "utf8"));
}

/**
 * Замок замкнутости API (`No-Orphan-Route` + Reverse Client->Server + Anti-Ratchet-Inflation):
 * 1. Блокирует добавление маршрутов в KNOWN_DEAD_ROUTES и поднятие MAX_MULTIPLE_IMPLEMENTATIONS.
 * 2. Блокирует расширение KNOWN_MISSING / KNOWN_METHOD_MISMATCH и их лимитов в knownDebtLists.ts.
 * 3. При изменении серверных роутов (`apps/api/src/routes/**` или `server*`) блокирует новые внутренние сироты
 *    и выводит Boy-Scout наряд на зачистку старых сирот в этом же файле.
 * 4. При изменении клиентских файлов (`apps/web/src/**`) блокирует новые вызовы 404-путей и неверных HTTP-методов.
 */
export function checkRouteOrphanDiffRegression(diffText, io = {}) {
	const violations = [];
	if (!diffText) return violations;

	const chunks = diffText.split(/(?=^diff --git )/m).filter((c) => c.startsWith("diff --git "));
	const readBefore = io.readBefore ?? defaultReadHeadText;
	const useStaged = io.stagedOnly ?? !isAll;
	const readAfter = io.readAfter ?? ((file) => defaultReadTargetText(file, useStaged));
	const touchedFiles = new Set();
	const deletedWebRelFiles = new Set();

	for (const chunk of chunks) {
		const header = chunk.match(/^diff --git a\/(.+) b\/(.+)/);
		if (!header) continue;
		const oldFile = header[1].trim().replace(/\\/g, "/");
		const file = header[2].trim().replace(/\\/g, "/");
		if (/^deleted file mode /m.test(chunk)) {
			if (oldFile.startsWith("apps/web/src/")) {
				deletedWebRelFiles.add(oldFile.replace(/^apps\/web\/src\//, ""));
			}
			continue;
		}
		if (oldFile !== file && oldFile.startsWith("apps/web/src/")) {
			deletedWebRelFiles.add(oldFile.replace(/^apps\/web\/src\//, ""));
		}
		touchedFiles.add(file);
	}

	// 1. Запрет расширять KNOWN_DEAD_ROUTES и MAX_MULTIPLE_IMPLEMENTATIONS (храповик идёт ТОЛЬКО вниз!)
	if (touchedFiles.has("scripts/check-route-callers.mjs")) {
		const beforeText = readBefore("scripts/check-route-callers.mjs") ?? "";
		const afterText = readAfter("scripts/check-route-callers.mjs") ?? "";
		const beforeDead = extractKnownDeadRoutes(beforeText);
		const afterDead = extractKnownDeadRoutes(afterText);
		const addedDead = [...afterDead].filter((k) => !beforeDead.has(k));

		for (const routeKey of addedDead) {
			violations.push({
				file: "scripts/check-route-callers.mjs",
				lineNum: 886,
				pattern: {
					rule: "ANTI_ORPHAN_ROUTE_RATCHET_INFLATION",
					severity: "CRITICAL",
					title: `Попытка расширить KNOWN_DEAD_ROUTES (${beforeDead.size} -> ${afterDead.size})`,
					message: `Запрещено добавлять "${routeKey}" в KNOWN_DEAD_ROUTES! Подключи *Api.ts + UI (или классифицируй внешний вебхук в route-topology.mjs) и попутно зачисти 1..5 соседних сирот по Бойскауту (05C).`,
					gateKey: "ORPHAN_ROUTES",
				},
				codeSnippet: `"${routeKey}"`,
			});
		}

		const beforeMultiCap = extractMaxMultipleImplementations(beforeText);
		const afterMultiCap = extractMaxMultipleImplementations(afterText);
		if (beforeMultiCap !== null && afterMultiCap !== null && afterMultiCap > beforeMultiCap) {
			violations.push({
				file: "scripts/check-route-callers.mjs",
				lineNum: 877,
				pattern: {
					rule: "ANTI_ORPHAN_ROUTE_RATCHET_INFLATION",
					severity: "CRITICAL",
					title: `Попытка поднять потолок дублей вызовов MAX_MULTIPLE_IMPLEMENTATIONS (${beforeMultiCap} -> ${afterMultiCap})`,
					message: "Вместо поднятия лимита сведи дублирующие fetch() в 1 канонический *Api.ts фасад (05C H-57C).",
					gateKey: "ORPHAN_ROUTES",
				},
				codeSnippet: `MAX_MULTIPLE_IMPLEMENTATIONS = ${afterMultiCap}`,
			});
		}

		const beforeZeroUiCap = extractMaxZeroUiApiExports(beforeText);
		const afterZeroUiCap = extractMaxZeroUiApiExports(afterText);
		if (beforeZeroUiCap !== null && afterZeroUiCap !== null && afterZeroUiCap > beforeZeroUiCap) {
			violations.push({
				file: "scripts/check-route-callers.mjs",
				lineNum: 965,
				pattern: {
					rule: "ANTI_ORPHAN_ROUTE_RATCHET_INFLATION",
					severity: "CRITICAL",
					title: `Попытка поднять потолок потёмкинских *Api.ts обёрток MAX_ZERO_UI_CALLER_API_EXPORTS (${beforeZeroUiCap} -> ${afterZeroUiCap})`,
					message: "Потолок MAX_ZERO_UI_CALLER_API_EXPORTS движется ТОЛЬКО вниз (ROT-034 / H-57E-Gate)! Подключи экспорт в смонтированный React UI или удали мёртвую обёртку по 2FP.",
					gateKey: "ORPHAN_ROUTES",
				},
				codeSnippet: `MAX_ZERO_UI_CALLER_API_EXPORTS = ${afterZeroUiCap}`,
			});
		}
	}

	// 2. Запрет расширять reverse-храповик KNOWN_MISSING / KNOWN_METHOD_MISMATCH
	const parityFile = "apps/api/src/tests/routeParity/knownDebtLists.ts";
	if (touchedFiles.has(parityFile)) {
		const beforeParity = extractParityDebt(readBefore(parityFile) ?? "");
		const afterParity = extractParityDebt(readAfter(parityFile) ?? "");
		for (const p of afterParity.missing) {
			if (!beforeParity.missing.has(p)) {
				violations.push({
					file: parityFile,
					lineNum: 18,
					pattern: {
						rule: "ANTI_ORPHAN_ROUTE_PARITY_DEBT_INFLATION",
						severity: "CRITICAL",
						title: `Попытка добавить битый путь "${p}" в KNOWN_MISSING`,
						message: "Запрещено прятать 404-вызов из UI в KNOWN_MISSING! Почини URL в *Api.ts/UI или зарегистрируй маршрут на сервере.",
						gateKey: "ORPHAN_ROUTES",
					},
					codeSnippet: `"${p}"`,
				});
			}
		}
		for (const mm of afterParity.methodMismatch) {
			if (!beforeParity.methodMismatch.has(mm)) {
				violations.push({
					file: parityFile,
					lineNum: 32,
					pattern: {
						rule: "ANTI_ORPHAN_ROUTE_PARITY_DEBT_INFLATION",
						severity: "CRITICAL",
						title: `Попытка добавить неверный метод "${mm}" в KNOWN_METHOD_MISMATCH`,
						message: "Запрещено прятать конфликт HTTP-метода в KNOWN_METHOD_MISMATCH! Синхронизируй метод клиента и Fastify-роута.",
						gateKey: "ORPHAN_ROUTES",
					},
					codeSnippet: `"${mm}"`,
				});
			}
		}
		if (
			(beforeParity.maxMissing !== null && afterParity.maxMissing !== null && afterParity.maxMissing > beforeParity.maxMissing) ||
			(beforeParity.maxMethodMismatch !== null && afterParity.maxMethodMismatch !== null && afterParity.maxMethodMismatch > beforeParity.maxMethodMismatch)
		) {
			violations.push({
				file: parityFile,
				lineNum: 39,
				pattern: {
					rule: "ANTI_ORPHAN_ROUTE_PARITY_DEBT_INFLATION",
					severity: "CRITICAL",
					title: "Попытка поднять потолок MAX_KNOWN_MISSING / MAX_KNOWN_METHOD_MISMATCH",
					message: "Потолки долга parity могут двигаться только вниз (Boy-Scout Rule)!",
					gateKey: "ORPHAN_ROUTES",
				},
				codeSnippet: `MAX_KNOWN_MISSING=${afterParity.maxMissing}, MAX_KNOWN_METHOD_MISMATCH=${afterParity.maxMethodMismatch}`,
			});
		}
	}

	const touchedRouteFiles = new Set(
		[...touchedFiles].filter((f) => /^apps\/api\/src\/(?:routes|server)/.test(f) && !isTestFile(f)),
	);
	const touchedWebFiles = [...touchedFiles].filter(
		(f) => /^apps\/web\/src\/.+\.[cm]?[jt]sx?$/.test(f) && !isTestFile(f),
	);

	// 3. Проверка новых/изменённых маршрутов сервера на наличие живого вызывающего + Boy-Scout наряд домена
	if (touchedRouteFiles.size > 0 && !io.skipLiveRouteCallers) {
		const callersScriptAfter = readAfter("scripts/check-route-callers.mjs") ?? "";
		const knownDead = extractKnownDeadRoutes(callersScriptAfter);
		let topology = null;

		if (io.evaluateRouteTopology) {
			topology = io.evaluateRouteTopology();
		} else {
			try {
				const server = collectServerRoutes();
				const client = collectClientUsage();
				if (server.routes.length >= 100 && client.calls.filter((c) => !c.fromTest).length >= 100) {
					topology = buildTopology({
						routes: server.routes,
						calls: client.calls,
						references: client.references,
					});
				}
			} catch (err) {
				console.warn("[WARN] checkRouteOrphanDiffRegression topology check skipped:", err instanceof Error ? err.message : String(err));
			}
		}

		if (topology) {
			const boyScoutInTouchedFiles = [];
			const boyScoutInDomain = [];
			const touchedRouteDomains = new Set(
				[...touchedRouteFiles]
					.map((f) => f.replace(/^apps\/api\/src\/routes\//, "").split("/")[0]?.replace(/\.[^.]+$/, "").toLowerCase())
					.filter((d) => d && d.length >= 3),
			);
			for (const entry of topology) {
				if (
					entry.callers.length > 0 ||
					entry.methodUnknownCallers.length > 0 ||
					entry.referrers.length > 0
				) {
					continue;
				}
				if (classifySurface(entry.path) !== surfaceInternal) continue;

				const routeFile = (entry.file ?? (entry.where ? String(entry.where).split(":")[0] : ""))
					.replace(/\\/g, "/");

				if (knownDead.has(entry.key)) {
					if (routeFile && touchedRouteFiles.has(routeFile)) {
						boyScoutInTouchedFiles.push(`${entry.key} (${entry.where || routeFile})`);
					} else {
						const apiSeg = String(entry.path ?? "").split("/")[2]?.toLowerCase() ?? "";
						if (apiSeg && touchedRouteDomains.has(apiSeg)) {
							boyScoutInDomain.push(`${entry.key} (${entry.where || routeFile})`);
						}
					}
					continue;
				}

				if (routeFile && !touchedRouteFiles.has(routeFile)) continue;

				const lineNum = Number(String(entry.where ?? "").split(":")[1]) || 1;
				violations.push({
					file: routeFile || "apps/api/src/routes",
					lineNum,
					pattern: {
						rule: "ANTI_ORPHAN_ROUTE_NO_CALLER",
						severity: "CRITICAL",
						title: `Новый/изменённый маршрут-сирота без вызывающего: ${entry.key}`,
						message: `Маршрут "${entry.key}" не имеет живого клиента в web/electron/android и не относится к внешним поверхностям. Подключи его к UI или удали дубль (2FP), вместо того чтобы бросать перебитые провода.`,
						gateKey: "ORPHAN_ROUTES",
					},
					codeSnippet: entry.key,
				});
			}

			if ((boyScoutInTouchedFiles.length > 0 || boyScoutInDomain.length > 0) && !io.silentBoyScoutHint) {
				const combined = [...boyScoutInTouchedFiles, ...boyScoutInDomain];
				console.warn(
					`\n🧭 [БОЙСКАУТ-НАРЯД ДОМЕНА] В тронутых файлах/домене всё ещё висят ${combined.length} маршрутов-сирот из KNOWN_DEAD_ROUTES (05C):`,
				);
				for (const item of combined.slice(0, 6)) {
					console.warn(`   • ${item}`);
				}
				if (combined.length > 6) {
					console.warn(`   … и ещё ${combined.length - 6}`);
				}
				console.warn(
					"   👉 По Мандату 8bf/ЧАСТЬ 16 попутно закройте -1..5 из них (подключив *Api.ts/UI или снеся 2FP-алиас) и уберите из KNOWN_DEAD_ROUTES!\n",
				);
			}
		}
	}

	// 4. Обратное направление (Client -> Server): новые вызовы несуществующих путей (404) или неверных HTTP-методов (405)
	if (touchedWebFiles.length > 0 && !io.skipLiveRouteCallers) {
		const PLUGIN_SUBDIR_PREFIXES = [
			{ dirPrefix: "apps/api/src/routes/inventory/", urlPrefix: "/api/inventory" },
			{ dirPrefix: "apps/api/src/routes/portal/", urlPrefix: "/api/portal" },
			{ dirPrefix: "apps/api/src/routes/telephony/", urlPrefix: "/api/telephony" },
			{ dirPrefix: "apps/api/src/routes/publicBooking/", urlPrefix: "/api/public/booking" },
		];
		let serverRoutes = null;
		if (io.collectServerRoutesFn) {
			serverRoutes = io.collectServerRoutesFn();
		} else if (!io.evaluateRouteTopology) {
			try {
				const s = collectServerRoutes();
				const mountedSubRoutes = [];
				for (const item of s.nonApi ?? []) {
					const relWhere = String(item.where ?? "").replace(/\\/g, "/");
					const match = PLUGIN_SUBDIR_PREFIXES.find((p) => relWhere.startsWith(p.dirPrefix));
					if (!match) continue;
					const joined = `${match.urlPrefix}${item.path === "/" ? "" : item.path}`;
					mountedSubRoutes.push({ method: item.method, path: joined });
				}
				const combined = [...s.routes, ...mountedSubRoutes];
				if (combined.length >= 100) serverRoutes = combined;
			} catch (err) {
				console.warn("[WARN] checkRouteOrphanDiffRegression serverRoutes check skipped:", err instanceof Error ? err.message : String(err));
			}
		}

		if (serverRoutes && serverRoutes.length > 0) {
			const parityAfter = extractParityDebt(readAfter(parityFile) ?? "");
			for (const webFile of touchedWebFiles) {
				const afterText = readAfter(webFile);
				if (!afterText) continue;
				const beforeText = readBefore(webFile) ?? "";
				const beforeCalls = beforeText ? clientUsageIn(webFile, beforeText).calls : [];
				const beforeCallPairs = new Set(beforeCalls.map((c) => `${c.method ?? "*"} ${c.path}`));
				const afterUsage = clientUsageIn(webFile, afterText);

				for (const call of afterUsage.calls) {
					if (call.fromTest) continue;
					if (!call.path.startsWith("/api/")) continue;
					if (call.path.startsWith("/api/models/") || call.path.startsWith("/api/radiology/")) continue;
					const pairKey = `${call.method ?? "*"} ${call.path}`;
					// Не ломаем несвязанные правки из-за нетронутых старых строк того же файла
					if (beforeCallPairs.has(pairKey)) continue;

					const pathMatches = serverRoutes.filter((r) => pathsMatch(r.path, call.path));
					if (pathMatches.length === 0) {
						if (parityAfter.missing.has(call.path)) continue;
						violations.push({
							file: webFile,
							lineNum: call.line || 1,
							pattern: {
								rule: "ANTI_BROKEN_CLIENT_TO_SERVER_WIRE",
								severity: "CRITICAL",
								title: `Перебитый провод (Client -> 404): клиент зовёт несуществующий ${pairKey}`,
								message: `Ни один маршрут в apps/api/src/routes не обслуживает "${call.path}". Проверь путь в apps/api/src/routes и 05C, а не плоди тихие 404!`,
								gateKey: "ORPHAN_ROUTES",
							},
							codeSnippet: pairKey,
						});
						continue;
					}

					if (call.method !== null) {
						const methodMatched = pathMatches.some((r) => r.method === call.method);
						if (!methodMatched && !parityAfter.methodMismatch.has(pairKey)) {
							const expectedMethods = [...new Set(pathMatches.map((r) => r.method))].join("|");
							violations.push({
								file: webFile,
								lineNum: call.line || 1,
								pattern: {
									rule: "ANTI_BROKEN_CLIENT_TO_SERVER_WIRE_METHOD",
									severity: "CRITICAL",
									title: `Перебитый провод (неверный HTTP-метод): ${pairKey}`,
									message: `Путь "${call.path}" на сервере принимает [${expectedMethods}], но клиент шлёт ${call.method}! Синхронизируй метод и проверь 05C.`,
									gateKey: "ORPHAN_ROUTES",
								},
								codeSnippet: pairKey,
							});
						}
					}
				}
			}
		}
	}

	// 5. Анти-Потёмкинский страж ROT-034: fast-path 0 мс если в диффе нет правок в services/**/*Api(Client)?.ts.
	// Если добавлена или переименована экспортируемая runtime-функция в *Api(Client)?.ts, она ОБЯЗАНА иметь >= 1
	// живого смонтированного UI-вызывающего (достижимого из main.tsx).
	const touchedApiServiceFiles = touchedWebFiles.filter((f) => {
		const relFromWebSrc = f.replace(/^apps\/web\/src\//, "");
		return isApiServiceModulePath(relFromWebSrc, { includeApiClients: true });
	});
	const skipPotemkinInMockedWireTest =
		io.skipPotemkinApiCheck ||
		(Boolean(io.collectServerRoutesFn) && !io.evaluateZeroUiApiExports && !io.zeroUiVirtualFiles);
	if (touchedApiServiceFiles.length > 0 && !skipPotemkinInMockedWireTest) {
		const newlyAddedApiExports = [];
		const stagedOverridesByRel = new Map();
		const extraRelFiles = [];

		for (const webFile of touchedWebFiles) {
			const relFromWebSrc = webFile.replace(/^apps\/web\/src\//, "");
			const afterText = readAfter(webFile);
			if (typeof afterText === "string") {
				stagedOverridesByRel.set(relFromWebSrc, afterText);
				extraRelFiles.push(relFromWebSrc);
			}
		}

		for (const apiFile of touchedApiServiceFiles) {
			const beforeText = readBefore(apiFile) ?? "";
			const afterText = readAfter(apiFile);
			if (!afterText) continue;
			const beforeExportNames = new Set(
				beforeText ? extractExportedApiFunctions(apiFile, beforeText).map((fn) => fn.name) : [],
			);
			const afterExports = extractExportedApiFunctions(apiFile, afterText);
			for (const fn of afterExports) {
				if (!beforeExportNames.has(fn.name)) {
					newlyAddedApiExports.push({
						file: apiFile,
						relFile: apiFile.replace(/^apps\/web\/src\//, ""),
						name: fn.name,
						line: fn.line,
					});
				}
			}
		}

		if (newlyAddedApiExports.length > 0) {
			let zeroUiReport = null;
			if (io.evaluateZeroUiApiExports) {
				zeroUiReport = io.evaluateZeroUiApiExports();
			} else if (io.zeroUiVirtualFiles) {
				const merged = new Map(
					io.zeroUiVirtualFiles instanceof Map
						? io.zeroUiVirtualFiles.entries()
						: Object.entries(io.zeroUiVirtualFiles),
				);
				for (const delRel of deletedWebRelFiles) merged.delete(delRel);
				for (const [rel, txt] of stagedOverridesByRel.entries()) merged.set(rel, txt);
				zeroUiReport = collectZeroUiApiExports({
					readFileOverride: merged,
					includeApiClients: true,
					classifyReasons: true,
				});
			} else {
				zeroUiReport = collectZeroUiApiExports({
					includeApiClients: true,
					classifyReasons: false,
					extraFiles: extraRelFiles,
					readFileOverride: (rel) => {
						if (deletedWebRelFiles.has(rel)) return null;
						return stagedOverridesByRel.has(rel) ? stagedOverridesByRel.get(rel) : undefined;
					},
				});
			}

			if (zeroUiReport && Array.isArray(zeroUiReport.zeroUiExports)) {
				const deadByFileAndName = new Map();
				for (const entry of zeroUiReport.zeroUiExports) {
					const normFile = String(entry.file ?? "").replace(/\\/g, "/");
					const relFile = normFile.replace(/^apps\/web\/src\//, "");
					deadByFileAndName.set(`${relFile}::${entry.name}`, entry);
				}

				for (const added of newlyAddedApiExports) {
					const hit = deadByFileAndName.get(`${added.relFile}::${added.name}`);
					if (!hit) continue;
					violations.push({
						file: added.file,
						lineNum: added.line || 1,
						pattern: {
							rule: "ANTI_POTEMKIN_ZERO_UI_API_EXPORT",
							severity: "CRITICAL",
							title: `Потёмкинская *Api.ts обёртка без живого UI: ${added.name}`,
							message: `Новая экспортированная функция "${added.name}" в "${added.file}" имеет 0 живых смонтированных UI-вызывающих (${hit.reason || "no_callers"}). Подключи её в реальный React-компонент (достижимый из main.tsx) в этом же коммите или удали мёртвую обёртку (ROT-034 / 8bf / 8bq).`,
							gateKey: "ORPHAN_ROUTES",
						},
						codeSnippet: `export ... ${added.name}`,
					});
				}
			}
		}
	}

	return violations;
}

const ORPHAN_ENTRY_EXCLUDED_RE =
	/(?:^|\/)(?:index|main|App|server|vite-env)\.(?:[cm]?[jt]sx?|d\.ts)$|\.d\.ts$|\.(?:test|spec|stories)\.[cm]?[jt]sx?$|\/(?:__tests__|tests|__mocks__|demo|sampleData|migrations|seeds|schema)\//i;
const GENERIC_DUP_BASENAMES = new Set([
	"index", "types", "constants", "utils", "helpers", "schema", "routes", "api", "store",
	"config", "styles", "modal", "panel", "card", "row", "badge", "header", "footer",
	"list", "view", "table", "form", "dialog", "drawer", "button", "tab", "tabs", "empty",
	"toolbar", "sidebar", "filters", "client", "service", "hooks", "errors", "validation",
	"formatters", "selectors", "actions", "reducer", "context", "provider", "icons",
	"layout", "page", "shared", "common", "mapper", "mappers", "dto", "contracts",
	"repository", "controller", "plugin", "state", "props", "model", "models", "enums",
	"theme", "tokens", "i18n", "ru", "en", "kz", "main", "app", "server",
]);
const IMPORT_SPECIFIER_RE =
	/(?:\b(?:import|export)\s+(?:type\s+)?(?:[^;'"`]*?\bfrom\s+)?|\bimport\s*\(\s*|\brequire\s*\(\s*)["'`]([^"'`\r\n]+)["'`]/g;
const ALLOWLIST_INFLATION_RE =
	/^(?:scripts\/config\/(?:fetch-envelope-allowlist|raw-lazy-allowlist|single-doors-allowlist)\.json|scripts\/file_limits_whitelist\.json)$/;

/**
 * Проверка попыток раздуть JSON allowlist/whitelist файлы (добавить новые исключения вместо фикса).
 */
export function checkAllowlistInflation(diffText) {
	const violations = [];
	if (!diffText) return violations;
	const chunks = diffText.split(/(?=^diff --git )/m).filter((c) => c.startsWith("diff --git "));

	for (const chunk of chunks) {
		const header = chunk.match(/^diff --git a\/.+ b\/(.+)/);
		if (!header) continue;
		const relPath = header[1].trim().replace(/\\/g, "/");
		if (!ALLOWLIST_INFLATION_RE.test(relPath)) continue;

		let addedEntries = 0;
		let removedEntries = 0;
		let sampleLine = "";
		for (const line of chunk.split("\n")) {
			if (line.startsWith("+") && !line.startsWith("+++")) {
				const t = line.slice(1).trim();
				if (t.startsWith('"') && t.length > 4) {
					addedEntries++;
					if (!sampleLine) sampleLine = t;
				}
			} else if (line.startsWith("-") && !line.startsWith("---")) {
				const t = line.slice(1).trim();
				if (t.startsWith('"') && t.length > 4) removedEntries++;
			}
		}

		if (addedEntries > removedEntries) {
			violations.push({
				file: relPath,
				lineNum: 1,
				pattern: {
					rule: "ANTI_BLIND_ALLOWLIST_INFLATION",
					severity: "CRITICAL",
					title: `Попытка расширить allowlist "${relPath}" (+${addedEntries} / -${removedEntries})`,
					message:
						`ГДЕ ВРЕД: расширение "${relPath}" прячет новое нарушение вместо устранения причины.\n` +
						`       КАК ЧИНИТЬ: убери новое исключение из "${relPath}" и исправь сам проблемный файл.`,
					gateKey: "TYPE_RATCHET",
				},
				codeSnippet: sampleLine,
			});
		}
	}

	return violations;
}

function stripCodeExt(relPath) {
	return relPath.replace(/\.(?:[cm]?[jt]sx?)$/, "");
}

function defaultWalkSourceFiles(rootDir) {
	const out = [];
	if (!existsSync(rootDir)) return out;
	const stack = [rootDir];
	while (stack.length > 0) {
		const dir = stack.pop();
		let entries;
		try {
			entries = readdirSync(dir, { withFileTypes: true });
		} catch {
			continue;
		}
		for (const ent of entries) {
			if (ent.name === "node_modules" || ent.name === "dist" || ent.name === ".vite" || ent.name === "build") continue;
			const full = path.join(dir, ent.name);
			if (ent.isDirectory()) {
				stack.push(full);
			} else if (ent.isFile() && /\.(?:[cm]?[jt]sx?)$/.test(ent.name)) {
				out.push(full.replace(/\\/g, "/"));
			}
		}
	}
	return out;
}

function resolveImportToStem(importerRel, specifier) {
	if (specifier.startsWith("@/")) {
		const normalized = path.posix.normalize(`apps/web/src/${specifier.slice(2)}`);
		return stripCodeExt(normalized).replace(/\/index$/, "");
	}
	if (specifier.startsWith(".")) {
		const dir = path.posix.dirname(importerRel);
		const normalized = path.posix.normalize(path.posix.join(dir, specifier));
		return stripCodeExt(normalized).replace(/\/index$/, "");
	}
	return null;
}

/**
 * Страж против «движков в вакууме» и дублей-близнецов имён файлов:
 * 1. Для НОВЫХ добавленных прод-файлов (`new file mode`) в `apps/web/src/**` и `apps/api/src/**`
 *    проверяет наличие >= 1 НЕ-тестового импорта (включая barrel re-export, dynamic `import()`, `import type`).
 *    Тесты `*.test.ts` НЕ считаются живым подключением!
 * 2. Для НОВЫХ прод-файлов со специфичным именем (как `botZipGenerator.ts`) блокирует создание дубля-близнеца
 *    в другой папке того же workspace (`apps/web/src` или `apps/api/src`).
 * 3. Для изменённых существующих файлов печатает Boy-Scout напоминание, если в том же workspace уже есть файл-близнец.
 */
export function checkOrphanProdModulesAndDuplicates(diffText, io = {}) {
	const violations = [];
	if (!diffText) return violations;

	const chunks = diffText.split(/(?=^diff --git )/m).filter((c) => c.startsWith("diff --git "));
	const newProdFiles = [];
	const modifiedProdFiles = [];

	for (const chunk of chunks) {
		const header = chunk.match(/^diff --git a\/.+ b\/(.+)/);
		if (!header) continue;
		const file = header[1].trim().replace(/\\/g, "/");
		if (/^deleted file mode /m.test(chunk)) continue;
		if (!/^apps\/(?:web|api)\/src\/.+\.(?:[cm]?[jt]sx?)$/.test(file)) continue;
		if (isTestFile(file) || file.endsWith(".d.ts")) continue;

		if (/^new file mode /m.test(chunk)) {
			newProdFiles.push(file);
		} else {
			modifiedProdFiles.push(file);
		}
	}

	if (newProdFiles.length === 0 && modifiedProdFiles.length === 0) return violations;

	const listProdFiles =
		io.listProdFiles ??
		(() => {
			const roots = ["apps/web/src", "apps/api/src", "packages/shared/src", "apps/cloud-relay/src", "apps/control-plane/src", "electron"];
			return roots.flatMap((r) => defaultWalkSourceFiles(r)).filter((f) => !isTestFile(f) && !f.endsWith(".d.ts"));
		});
	const readProdFile =
		io.readProdFile ??
		((f) => {
			if (!existsSync(f)) return "";
			try {
				return readFileSync(f, "utf8");
			} catch {
				return "";
			}
		});

	const allProdFiles = listProdFiles().map((f) => f.replace(/\\/g, "/"));
	const workspaceOf = (f) => (f.startsWith("apps/web/src/") ? "web" : f.startsWith("apps/api/src/") ? "api" : "other");

	// 1. Индекс дубликатов имён файлов по workspace (для обнаружения близнецов вроде botZipGenerator.ts)
	const byWsAndBase = new Map();
	for (const f of allProdFiles) {
		const ws = workspaceOf(f);
		if (ws === "other") continue;
		const base = path.posix.basename(f);
		const stem = stripCodeExt(base).toLowerCase();
		if (stem.length < 8 || GENERIC_DUP_BASENAMES.has(stem)) continue;
		const key = `${ws}:${stem}`;
		if (!byWsAndBase.has(key)) byWsAndBase.set(key, []);
		byWsAndBase.get(key).push(f);
	}

	const duplicateHints = [];
	for (const file of newProdFiles) {
		const ws = workspaceOf(file);
		const stem = stripCodeExt(path.posix.basename(file)).toLowerCase();
		const twins = (byWsAndBase.get(`${ws}:${stem}`) ?? []).filter((p) => p !== file);
		if (twins.length > 0) {
			violations.push({
				file,
				lineNum: 1,
				pattern: {
					rule: "ANTI_DUPLICATE_FILENAME_IN_NEW_FILE",
					severity: "CRITICAL",
					title: `Новый файл-близнец "${path.posix.basename(file)}" уже существует в этом приложении`,
					message:
						`ЧТО СЛОМАНО: ты создал дубль "${file}", хотя в том же приложении уже есть ${twins.join(", ")} (прецедент: botZipGenerator.ts в 2 папках с разными багами!).\n` +
						`       КАК ПОЧИНИТЬ: переиспользуй существующий SSOT-модуль (вынеси общую логику в 1 место) или удали устаревшую копию (2FP).`,
					gateKey: "ORPHAN_ROUTES",
				},
				codeSnippet: `${file} <-> ${twins[0]}`,
			});
		}
	}
	for (const file of modifiedProdFiles) {
		const ws = workspaceOf(file);
		const stem = stripCodeExt(path.posix.basename(file)).toLowerCase();
		const twins = (byWsAndBase.get(`${ws}:${stem}`) ?? []).filter((p) => p !== file);
		if (twins.length > 0) {
			duplicateHints.push(`${file} <-> ${twins.join(", ")}`);
		}
	}
	if (duplicateHints.length > 0 && !io.silentBoyScoutHint) {
		console.warn(`\n🧭 [БОЙСКАУТ-ДУБЛИ ИМЁН] В изменённых файлах обнаружены близнецы в других папках:`);
		for (const h of duplicateHints.slice(0, 6)) console.warn(`   • ${h}`);
		console.warn("   👉 Сверь по 2FP: это один SSOT или разошедшиеся копии (как botZipGenerator.ts)?\n");
	}

	// 2. Поиск сирот среди новых добавленных прод-файлов (0 не-тестовых импортов во всём монорепо)
	const candidates = newProdFiles.filter((f) => !ORPHAN_ENTRY_EXCLUDED_RE.test(f));
	if (candidates.length === 0) return violations;

	const candidateStems = new Map();
	const candidateBasenames = new Set();
	for (const f of candidates) {
		const stem = stripCodeExt(f).replace(/\/index$/, "");
		candidateStems.set(stem, f);
		candidateBasenames.add(path.posix.basename(stripCodeExt(f)));
	}
	const referenced = new Set();

	for (const importer of allProdFiles) {
		const text = readProdFile(importer);
		if (!text) continue;
		// Быстрый предфильтр по имени файла до прогона regex
		let maybeTouches = false;
		for (const b of candidateBasenames) {
			if (text.includes(b)) {
				maybeTouches = true;
				break;
			}
		}
		if (!maybeTouches) continue;

		const importerStem = stripCodeExt(importer);
		IMPORT_SPECIFIER_RE.lastIndex = 0;
		let match;
		while ((match = IMPORT_SPECIFIER_RE.exec(text)) !== null) {
			const spec = match[1];
			if (!spec) continue;
			const resolved = resolveImportToStem(importer, spec);
			if (resolved && candidateStems.has(resolved)) {
				const target = candidateStems.get(resolved);
				if (target !== importer && stripCodeExt(target) !== importerStem) {
					referenced.add(target);
				}
			}
		}
	}

	for (const orphan of candidates) {
		if (referenced.has(orphan)) continue;
		violations.push({
			file: orphan,
			lineNum: 1,
			pattern: {
				rule: "ANTI_ORPHAN_NEW_PROD_MODULE",
				severity: "CRITICAL",
				title: `Новый прод-модуль-сирота в вакууме (0 боевых импортов): ${path.posix.basename(orphan)}`,
				message:
					`ЧТО СЛОМАНО: добавленный файл "${orphan}" не импортируется ни одним боевым модулем в apps/web/src, apps/api/src, packages/shared/src или electron/ (импорт из *.test.ts не считается!).\n` +
					`       ГДЕ ВРЕД: прямо сегодня 13+ движков Oraxis в mpr/ с зелёными юнит-тестами оказались мёртвым грузом без единого вызова в проде!\n` +
					`       КАК ПОЧИНИТЬ: подключи модуль в боевой UI/API/роутер или удали (2FP).`,
				gateKey: "ORPHAN_ROUTES",
			},
			codeSnippet: orphan,
		});
	}

	return violations;
}

export function checkDirCssCollisionInDiff(diffText, rootDir = process.cwd()) {
	const violations = [];
	const chunks = diffText.split(/(?=^diff --git )/m).filter((c) => c.startsWith("diff --git "));
	const relSpecRe =
		/(?:\bfrom\s+["'`](\.\.?\/[^"'`\n]+)["'`]|\bimport\s*\(\s*["'`](\.\.?\/[^"'`\n]+)["'`]\s*\))/g;
	const styleExts = [".css", ".scss", ".less"];
	const codeExts = [".ts", ".tsx", ".js", ".jsx", ".mts", ".mjs"];

	for (const chunk of chunks) {
		const header = chunk.match(/^diff --git a\/.+ b\/(.+)/);
		if (!header) continue;
		const filePath = header[1].trim();
		if (!/\.(?:tsx?|jsx?|mts|mjs)$/.test(filePath)) continue;
		const absFile = path.resolve(rootDir, filePath);
		const fileDir = path.dirname(absFile);

		let lineNum = 0;
		for (const rawLine of chunk.split("\n")) {
			const hunkMatch = rawLine.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
			if (hunkMatch) {
				lineNum = Number(hunkMatch[1]) - 1;
				continue;
			}
			if (rawLine.startsWith("+++") || rawLine.startsWith("---")) continue;
			if (rawLine.startsWith("+")) {
				lineNum += 1;
				const addedText = rawLine.slice(1);
				const cleanLine = addedText
					.replace(/\/\*[\s\S]*?\*\//g, " ")
					.replace(/(^|[^:])\/\/.*$/, "$1");
				for (const match of cleanLine.matchAll(relSpecRe)) {
					const spec = match[1] || match[2];
					if (!spec || path.extname(spec)) continue;
					const base = path.resolve(fileDir, spec);
					let isDir = false;
					try {
						isDir = existsSync(base) && statSync(base).isDirectory();
					} catch {
						isDir = false;
					}
					if (!isDir) continue;
					const styleExt = styleExts.find((ext) => existsSync(`${base}${ext}`));
					if (!styleExt) continue;
					const hasCodeSibling = codeExts.some((ext) => existsSync(`${base}${ext}`));
					if (hasCodeSibling) continue;

					violations.push({
						file: filePath,
						line: lineNum,
						text: addedText.trim(),
						pattern: {
							rule: "ANTI_BLIND_DIR_CSS_IMPORT_COLLISION",
							severity: "CRITICAL",
							title: `Коллизия esbuild/Vite: импорт "${spec}" на папку рядом с "${spec}${styleExt}"`,
							message:
								`ГДЕ ВРЕД: TypeScript (tsc) резолвит "${spec}" в "${spec}/index.ts", а esbuild/Vite production build первым находит "${spec}${styleExt}" и взрывается (инцидент 5ea923d2e1)!\n` +
								`       КАК ЧИНИТЬ: пиши явный путь "${spec}/index" либо переименуй соседний файл стилей "${spec}${styleExt}".`,
							gateKey: "DYNAMIC_IMPORTS",
						},
					});
				}
			} else if (!rawLine.startsWith("-") && !rawLine.startsWith("\\")) {
				lineNum += 1;
			}
		}
	}
	return violations;
}

export function buildAdaptiveDiffCoaching(violations) {
	const gates = new Set(violations.map((v) => v.pattern?.gateKey).filter(Boolean));
	const rules = new Set(violations.map((v) => v.pattern?.rule).filter(Boolean));
	const lines = ["💡 АДАПТИВНОЕ НАСТАВЛЕНИЕ ПО ТЕКУЩЕМУ ДИФФУ:"];
	lines.push(" 0. Открой каждый затронутый файл ЦЕЛИКОМ через read_file чанками по 800 строк (Закон №0).");
	if (gates.has("ORPHAN_ROUTES")) {
		lines.push(" 1. [ПРОТИВ ПЕРЕБИТЫХ ПРОВОДОВ И СИРОТ]: проверь оба конца UI <-> *Api.ts <-> apps/api/src/routes и 05C; новые прод-модули обязаны иметь >=1 боевой импорт (не *.test.ts!), без файлов-близнецов; НЕ вписывай новый долг в KNOWN_DEAD_ROUTES / knownDebtLists.ts!");
	}
	if (gates.has("UNIT_TESTS") || [...rules].some((r) => r.startsWith("ANTI_GOODHART_AST"))) {
		lines.push(" 2. [ПРОТИВ ФЕЙК-ТЕСТОВ 6Г]: вызови реальный импортированный код, убери readFileSync().includes() / phantom / skip / t.skip / early-return / as unknown as / weak-only, добавь негативные кейсы (< -> <= роняет тест!).");
	}
	if ([...rules].some((r) => r.includes("SECRET") || r.includes("MATH_RANDOM"))) {
		lines.push(" 2b. [СЕКРЕТЫ И КРИПТОСТОЙКОСТЬ]: 0 `Math.random()` для secret/token/nonce/pin (только `crypto.randomBytes`/`crypto.getRandomValues`), 0 реальных ключей и `BOT_TOKEN=${botToken}` в `.env.example` (сам секрет не выводится в лог!).");
	}
	if (rules.has("ANTI_BLIND_GATE_CEILING_INFLATION")) {
		lines.push(" 2c. [ПОТОЛКИ ГЕЙТОВ]: ЗАПРЕЩЕНО поднимать `MAX_*` в `scripts/check-*.mjs` — устраняй причину превышения бюджета/долга!");
	}
	if (rules.has("ANTI_BLIND_PHANTOM_CLINICAL_DEFAULT")) {
		lines.push(" 2d. [КЛИНИЧЕСКИЕ ЗАГЛУШКИ]: убери фантомные фолбэки `|| \"48\"`, `?? \"D3\"`, `Зуб #48 · Ø4.0` — держи `null` и честный Empty State до загрузки данных!");
	}
	if (rules.has("ANTI_BLIND_PARSE_JSON_LAUNDER")) {
		lines.push(" 2e. [АНТИ-ОТМЫВАНИЕ JSON]: смена `JSON.parse(...) as T` на `parseJsonRecord(...)` + `as unknown as T` / слепой `as T` — это обход гейта; используй Zod `.safeParse()` или явный guard полей!");
	}
	if (rules.has("ANTI_BLIND_BROKEN_CSS_COMMENT")) {
		lines.push(" 2f. [CSS-КОММЕНТАРИИ]: проверь парность `/* ... */` и не оставляй строки `* текст` без открывающего `/*`!");
	}
	if (rules.has("ANTI_BLIND_FAKE_GOST_SIGNATURE")) {
		lines.push(" 2g. [ЧЕСТНАЯ ПОДПИСЬ ГОСТ/ЭЦП]: не пиши «ЭЦП ГОСТ Р 34.10» / «подписано ЭЦП» без реальной проверки (`isVerifiedDigitalSignature` / `pkcs7` / `cryptopro`); для дайджеста пиши «контроль SHA-256 · без ЭЦП».");
	}
	if (rules.has("ANTI_BLIND_DEAD_VOID_THEN_ASSIGN")) {
		lines.push(" 2h. [МЁРТВЫЙ `.then()`]: замени `void p.then(v => { localVar = v; })` на `await` — иначе синхронное чтение ниже всегда видит `null`!");
	}
	if (rules.has("ANTI_BLIND_DENTE_BUTTON_ICON_CHILD")) {
		lines.push(" 2i. [DenteButton ИКОНКА]: передавай одиночную Lucide-иконку через `leftIcon={<Icon />}` + `aria-label`, а не через `children`!");
	}
	if (rules.has("ANTI_BLIND_LOW_MODAL_ZINDEX_CSS")) {
		lines.push(" 2j. [СЛОИ МОДАЛОК]: не опускай `.modal-overlay` / `.drawer-backdrop` / `.bottom-sheet` до `z-index <= 55` — ставь `var(--z-studio, 100)` / `var(--z-modal-overlay, 110)`!");
	}
	if (rules.has("ANTI_BLIND_BACKDROP_BLUR_NO_LOW_SPEC")) {
		lines.push(" 2k. [LOW-SPEC GPU]: для `backdrop-filter: blur(...)` добавь правило `.low-spec-mode <sel> { backdrop-filter: none; }` (и не клади blur в inline-стили TSX).");
	}
	if (rules.has("ANTI_BLIND_FAKE_LOCAL_SIGN")) {
		lines.push(" 2l. [ЧЕСТНАЯ ПОДПИСЬ]: не вызывай `setIsSigned(true)` / `signed = true` до подтверждённого ответа API (`res.ok` / `await sign...`) или криптопроверки.");
	}
	if (rules.has("ANTI_BLIND_DIRTY_DRAFT_CLOBBER")) {
		lines.push(" 2m. [ZERO-LEAK DRAFT]: в `useEffect` перед `setEdited*`/`setDraft*` ставь `if (isDirty) return;` (сброс при закрытии `if (!open)` допустим).");
	}
	if (rules.has("ANTI_BLIND_HARDCODED_TOOTH_IMPLANT_DEFAULT")) {
		lines.push(" 2n. [БЕЗ ФАНТОМНЫХ ЗУБОВ]: убери `useState<...Tooth...>(36)`, `Зуб #48` (в radiology) и `D3 · 35 Н·см` — держи `null` до выбора/загрузки КЛКТ.");
	}
	if (rules.has("ANTI_BLIND_SILENT_CATCH_PROMISE_VOID")) {
		lines.push(" 2o. [БЕЗ ТИХИХ `.catch()`]: убери `.catch(() => false / [] / void 0 / { return null })` — логируй через `request.log.warn`/`clientLogger.warn` и возвращай честную ошибку.");
	}
	if (rules.has("ANTI_BLIND_RAW_HTTP_CODE_IN_UI_ERROR")) {
		lines.push(" 2p. [ОШИБКИ БЕЗ ТЕХКОДОВ]: убери `HTTP 413/500`, `Error 404`, `ECONNREFUSED`, `SQLSTATE` из тостов/сообщений UI — опиши сбой по-русски с кнопкой «Повторить».");
	}
	if (rules.has("ANTI_BLIND_Z_INDEX_OUT_OF_RANGE")) {
		lines.push(" 2q. [ШКАЛА Z-INDEX]: замени `z-[300+]` / `zIndex: 300+` на шкалу `20..200` (`var(--z-studio)`, `var(--z-modal-overlay)`, `var(--z-toast)`).");
	}
	if (rules.has("ANTI_BLIND_DIR_CSS_IMPORT_COLLISION")) {
		lines.push(" 2r. [КОЛЛИЗИЯ DIR/CSS]: бесрасширенный импорт `./dir` при соседнем `./dir.css` ломает esbuild/Vite! Укажи `./dir/index` или переименуй `.css`.");
	}
	if (
		rules.has("ANTI_BLIND_UNVERIFIED_HEADER_READ") ||
		rules.has("ANTI_BLIND_ADMIN_SECRET_BYPASS") ||
		rules.has("ANTI_BLIND_RAW_ORG_HEADER_IN_ROUTE") ||
		rules.has("ANTI_BLIND_ONE_ARG_CLINICAL_ACCESS") ||
		rules.has("ANTI_BLIND_ENV_ROLE_OVERRIDE")
	) {
		lines.push(" 2s. [RBAC / AUTH PERIMETER]: 0 `allowUnverifiedHeaderRead: true`, 0 `allowAdminSecretBypass: true`, 0 сырых `req.headers['x-organization-id']`, 0 1-аргументных `evaluateClinicalAccess(role)` и 0 env-подмен роли через `process.env.*` в `apps/api/src/routes/`.");
	}
	if (rules.has("ANTI_BLIND_GET_HARDWARE_SIDE_EFFECT")) {
		lines.push(" 2t. [READ-ONLY GET]: перенеси печать ККТ / открытие денежного ящика (`printXReport`, `printZReport`, `openCashDrawer`) из `GET` в `POST` (`defineTenantMutation`).");
	}
	if (rules.has("ANTI_BLIND_CARTOON_EMOJI_UI") || rules.has("ANTI_BLIND_RAW_ISO_DATE_JSX") || rules.has("ANTI_BLIND_FAKE_DOCTOR_FALLBACK")) {
		lines.push(" 2u. [ЧИСТОТА UI И БЛАНКОВ]: 0 эмодзи (`🚀`/`🎉`), 0 сырых ISO-дат (`1988-04-12`) в JSX и 0 заглушек `doctorName = \"Лечащий врач\"` — Lucide `w-4 h-4`, `clinicTimezone` и реальный профиль врача.");
	}
	if (gates.has("UI_COPY_AND_BUTTON_PURITY")) {
		lines.push(" 3. [UI PURITY]: 1 Primary bg-[var(--primary)] text-white (0 bg-[var(--teal)], 0 dark:bg-slate-800), Secondary в <tr>, живой русский без дев-жаргона и кодов приказов.");
	}
	if ([...rules].some((r) => r.includes("ANY") || r.includes("CAST") || r.includes("NON_NULL") || r.includes("CATCH") || r.includes("SPREAD") || r.includes("OBJECT_ASSIGN"))) {
		lines.push(" 4. [ТИПЫ И БОЙСКАУТ]: вместо any/!/каста/`{ ...x }` — Zod safeParse, `isPlainRecord()`, guard-clause (if (!x) return), явный лог/throw в catch + зачистка соседних долгов в файле.");
	}
	if ([...rules].some((r) => r.includes("MONEY"))) {
		lines.push(" 5. [ДЕНЬГИ 8bm]: только BIGINT *Kopecks и @dental/shared/src/money.ts (0 ручных / 100, * 0.01, сырых parseFloat/parseInt на деньгах и 0 тихих Number/+x || 0).");
	}
	if (rules.has("ANTI_BLIND_CATCH_UI_ONLY_NO_ERROR_SINK") || rules.has("ANTI_BLIND_ALLSETTLED_SWALLOW")) {
		lines.push(" 5b. [ЧЕСТНЫЕ ОШИБКИ]: в `catch` не ограничивайся `setLoading(false)` (выноси в `finally`, а ошибку логируй и показывай тостом); в `Promise.allSettled` всегда обрабатывай/логируй `rejected` (`r.reason`)!");
	}
	if ([...rules].some((r) => r.includes("CLIPBOARD"))) {
		lines.push(" 6. [БУФЕР ОБМЕНА]: замени голый navigator.clipboard.writeText(...) на copyToClinicClipboard(text) из @/components/ui/CopyableValue и показывай success-тост только при ok === true.");
	}
	if ([...rules].some((r) => r.includes("FULLSCREEN_DIALOG"))) {
		lines.push(" 7. [МОДАЛКИ]: НЕ клей data-fullscreen-backdrop=\"true\" на role=\"dialog\" — переведи на <ResponsiveModalSurface> / <DenteDrawer>.");
	}
	if ([...rules].some((r) => r.includes("SCISSORS") || r.includes("ADDRESS") || r.includes("PROGRESS") || r.includes("UTC_SLICE") || r.includes("LOCAL_CURRENT_YEAR"))) {
		lines.push(" 8. [ПЕЧАТЬ/ДАТЫ/ЧЕСТНОСТЬ]: 0 эмодзи \\u2702 в PDF (только SVG), 0 фейковых адресов (Тверская/Кутузовский/Долгоруковская), 0 Math.max(1, pct), даты строго в clinicTimezone!");
	}
	lines.push(" 9. Повтори: node scripts/check-staged-safety.mjs");
	return lines;
}

export function runDiffSafetyAudit() {
	console.log(`\n🔎 [DIFF SAFETY GUARD] Инспекция изменений ${isAll ? "(все незакоммиченные файлы)" : "(staged diff)"}...`);
	const diffText = getDiff();

	if (!diffText || diffText.trim().length === 0) {
		console.log("ℹ️  Изменений для инспекции не обнаружено. Дифф чист.\n");
		return 0;
	}

	const violations = [
		...analyzeDiff(diffText),
		...checkDirCssCollisionInDiff(diffText),
		...checkTestFilesAstRegression(diffText),
		...checkRouteOrphanDiffRegression(diffText),
		...checkOrphanProdModulesAndDuplicates(diffText),
	];

	if (violations.length === 0) {
		console.log("✅ [DIFF SAFETY PASSED] В добавляемом коде нет запрещённых костылей (as any, !, suppressions, float money). Чисто!\n");
		return 0;
	}

	console.error("\n" + "=".repeat(80));
	console.error("🚨 СТОП! АНТИ-КОТЁНОК: ОБНАРУЖЕНЫ КОСТЫЛИ И СЛЕПЫЕ ЗАПЛАТКИ В ВАШЕМ ДИФФЕ!");
	console.error("=".repeat(80));
	console.error(`Найдено ${violations.length} грубых нарушений качества в добавляемых строках кода:\n`);

	const diagnosticLines = [];
	for (let i = 0; i < violations.length; i++) {
		const v = violations[i];
		const headerLine = `[${i + 1}/${violations.length}] ❌ [${v.pattern.severity}] ${v.pattern.title}`;
		diagnosticLines.push(headerLine, v.pattern.rule, v.pattern.message, v.codeSnippet);
		console.error(headerLine);
		console.error(`       Локация:   ${v.file}:${v.lineNum}`);
		console.error(`       Строка:    ${v.codeSnippet}`);
		console.error(`       Причина:   ${v.pattern.message}\n`);
	}

	printAdaptiveFailureDiagnosis(diagnosticLines.join("\n"), {
		details: `Дифф остановлен из-за ${violations.length} нарушений (${[...new Set(violations.map((v) => v.pattern.rule))].join(", ")})`,
	});

	for (const line of buildAdaptiveDiffCoaching(violations)) {
		console.error(line);
	}
	console.error("");

	return 1;
}

if (process.argv[1] && process.argv[1].endsWith("check-staged-safety.mjs")) {
	const code = runDiffSafetyAudit();
	process.exit(code);
}

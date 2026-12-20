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
import { existsSync, readFileSync } from "node:fs";
import { scanTestSource } from "./lib/code-health-ast.mjs";
import { buildTopology, classifySurface, clientUsageIn, collectClientUsage, collectServerRoutes, pathsMatch, surfaceInternal } from "./lib/route-topology.mjs";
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
 * Убирает из строки кода литералы и хвостовой комментарий, чтобы regex видел ТОЛЬКО код.
 * Без этого "Готово!" в строке или `// ок!` в комментарии давали бы ложные срабатывания.
 */
export function codeOnly(line) {
	return line
		.replace(/"(?:[^"\\]|\\.)*"/g, '""')
		.replace(/'(?:[^'\\]|\\.)*'/g, "''")
		.replace(/`(?:[^`\\]|\\.)*`/g, "``")
		.replace(/\/\/.*$/, "");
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
		regex: /\bas\s+(?:unknown\s+as|any\s+as|never\b)/,
		severity: "CRITICAL",
		title: "Двойной каст 'as unknown as' или 'as never'",
		message: "Ты добавил слепой каст (as unknown as / as never), пытаясь обмануть компилятор TypeScript. Это саботаж типизации!",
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
		regex: /(?:1[- ]клик|Мандат 8[a-z]+|modeFit|\bindexeddb\b|копеечн(?:ая|ой|ую|ые)?\s+точност|043\/у|804н|54-ФЗ|257\/у|ФФД\s*1\.2|\bTS3S3510S\b|\bArticaini\b|\bD2\s*\(Misch\))/i,
		skipIfLine: (line, ctx) =>
			/\b(?:window|globalThis|self)\.indexedDB\b|["']indexedDB["']\s+in\s+(?:window|globalThis|self)/.test(line) ||
			isLineInStatutoryRegistry(line, ctx),
		severity: "HIGH",
		title: "Утечка ТЗ, номеров приказов, дев-жаргона или зашитых артикулов в UI",
		message:
			"ГДЕ ВРЕД: В интерфейсе врача/пациента запрещены '1 клик', 'indexeddb', 'копеечная точность', '043/у', '804н', '54-ФЗ', '257/у', 'ФФД 1.2' и зашитые артикулы ('TS3S3510S', 'Articaini') — это пугает пациента и засоряет экран канцеляритом.\n" +
			"       НЕ ПЫТАЙСЯ ОБХОДИТЬ: не прячь строку в константу label/title и не переименовывай словарь в KNOWN_STATUTORY_ACTS ради UI-текста (исключение работает только для backend/shared Set/Map словарей нормализации и чистых кодов до 24 символов).\n" +
			"       КАК ЧИНИТЬ: замени на живой клинический русский («Медкарта приёма», «Прайс-лист», «Касса», «Кассовый чек», «Журнал автоклавирования»).",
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
		regex: /\bObject\.assign\s*\(\s*\{\s*\}\s*,\s*(?:JSON\.parse|req\.body|res\.json|payload|data|raw|value|input)\b/,
		onlyCode: true,
		onlyExt: TS_FILE_RE,
		severity: "HIGH",
		title: "Отмывание типа через `Object.assign({}, x)` на границе I/O",
		message:
			"ГДЕ ВРЕД: `Object.assign({}, unknownVal)` протаскивает невалидированный ответ сервера, `null` или массив в объект без единой проверки схемы.\n" +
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
		regex: /\bcatch\s*\(\s*([A-Za-z_$][\w$]*)\s*\)\s*\{\s*void\s+\1\s*;?\s*\}/,
		onlyCode: true,
		onlyExt: TS_FILE_RE,
		severity: "CRITICAL",
		title: "Тихий обход пустого catch через `catch (e) { void e; }`",
		message:
			"ГДЕ ВРЕД: `void err;` — это ровно тот же пустой `catch {}`, только замаскированный под «использованную переменную». При падении БД, сети или ККТ врач думает, что запись сохранена.\n" +
			"       КАК ЧИНИТЬ: залогируй через `request.log.warn` / `clientLogger` и отдай пользователю честную ошибку с повтором (или `throw`).",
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
		regex: /(?:ул\.\s*(?:Тверская|Клиническая)|Тверская(?:\s+ул\.?|,\s*д\.)|Кутузовский\s+проспект|Ленинградский\s+проспект|Проспект\s+Мира,\s*(?:д\.?\s*)?\d|Долгоруковская|80081234567890|ООО\s*[«"']?Ромашка|Арт-Дент\s+Лаб|\b7A4K-9M2N\b|ЛО-77-01-019842|\+7\s*\(495\)\s*(?:789-|123-45-67)|\+7\s*\(999\)\s*111-22-33|123-456-789\s+0[01]|(?<![0-9])(?:7701234567|7701234560|7701987654|770101001|7704123456|7728412345)(?![0-9]))/i,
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
		regex: /(?:\[\s*(?:["']?202[0-9]["']?\s*,\s*){2,}["']?202[0-9]["']?\s*,?\s*\]|\b(?:taxYear|reportYear|fiscalYear|currentYear|selectedYear|activeYear|billingYear|calendarYear)\s*(?::\s*(?:number|string)\s*)?(?<![=!<>])=(?!=)\s*(?:["']202[4-9]["']|202[4-9](?![0-9.-]))|\buseState\s*(?:<[^>]+>)?\s*\(\s*(?:["']202[4-9]["']|202[4-9](?![0-9.-]))\s*\))/,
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
		rule: "ANTI_BLIND_MONEY_NAN_ZERO_FALLBACK",
		regex: /(?:rublesToKopecks\s*\([^)]*(?:Number|parseFloat|parseInt)\s*\([^)]*\)\s*(?:\|\||\?\?)\s*0|(?:Number\.parseFloat|parseFloat|Number)\s*\([^)]*\.replace\s*\([^)]*\)\s*\)\s*(?:\|\||\?\?)\s*0|(?:\b\w*(?:refund|amount|price|cost|paid|total|salary|wage|payout|bonus|discount|fee|vat|bill|kopecks|kop)\w*\s*[:=][^;\n]*(?:Number|parseFloat)\s*\([^)]*\)\s*(?:\|\||\?\?)\s*0))/i,
		onlyCode: true,
		onlyExt: TS_FILE_RE,
		severity: "CRITICAL",
		title: "Тихий денежный фолбэк `Number(...) || 0` — \"15 000\" превращается в 0 ₽!",
		message:
			"ГДЕ ВРЕД: если врач или администратор введёт сумму с пробелом (\"15 000\"), \"15000 руб\" или запятую при `.replace(',', '.')` (только первую!), `Number(...)` вернёт `NaN`, а `|| 0` МОЛЧА обнулит возврат/счёт/зарплату (живой баг: ReclamationMedLegalActions.tsx:196!).\n" +
			"       НЕ ПЫТАЙСЯ ОБХОДИТЬ: не заменяй `|| 0` на `?? 0` и не оборачивай в `Math.max(0, Number(x) || 0)`.\n" +
			"       КАК ЧИНИТЬ: парси сумму через строгий парсер (`parseRublesToKopecks` / удаление всех пробелов `/\\s+/g` + проверка `Number.isFinite(parsed) && parsed >= 0`), и при невалидном вводе показывай честную ошибку валидации вместо молчаливого `0 ₽`!",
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
];

export const FORBIDDEN_TEST_PATTERNS = [
	{
		rule: "ANTI_BLIND_TEST_SKIP",
		regex: /\b(?:it|test|describe)\.(?:skip|only|todo)\s*\(/,
		onlyCode: true,
		severity: "CRITICAL",
		title: "Подавление тестов через .skip(), .only() или .todo()",
		message: "Запрещено отключать тесты (.skip / .todo) или изолировать (.only)! Чини причину падения теста, а не глуши его.",
		gateKey: "UNIT_TESTS",
	},
	{
		rule: "ANTI_GOODHART_TAUTOLOGY",
		regex: /\bassert\.ok\s*\(\s*true\b|\bassert\.(?:strict)?[Ee]qual\s*\(\s*(true|false)\s*,\s*\1\b|\bexpect\s*\(\s*(true|false)\s*\)\.(?:toBe|toEqual)\s*\(\s*\2\s*\)/,
		onlyCode: true,
		severity: "CRITICAL",
		title: "Тест-пустышка / тавтология (assert.ok(true) / expect(true).toBe(true))",
		message: "Тест, который физически не может упасть — это саботаж (Закон Гудхарта). Проверяй реальное поведение кода!",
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
];

/**
 * Проверка файла scripts/config/sanitary-baseline.json на попытки ослабления лимитов долга
 * или тихого снижения порогов количества тестов (floors) без записи в ratchet-ledger.jsonl.
 * Поддерживает как плоский v1 формат, так и структурированный v2 ({ limits, floors }).
 */
export function checkBaselineDiff(diffText) {
	const violations = [];
	const baselineDiffRegex = /diff --git a\/scripts\/config\/sanitary-baseline\.json b\/scripts\/config\/sanitary-baseline\.json[\s\S]*?(?=(?:diff --git|$))/;
	const match = baselineDiffRegex.exec(diffText);
	if (!match) return violations;

	const hunk = match[0];
	const floorKeys = new Set(["prodFiles", "testFiles", "tests"]);
	const oldVals = {};
	const newVals = {};
	let hasV2Section = false;
	let inFloorsSection = false;

	for (const line of hunk.split("\n")) {
		if (/"limits"\s*:/.test(line)) { hasV2Section = true; inFloorsSection = false; }
		else if (/"floors"\s*:/.test(line)) { hasV2Section = true; inFloorsSection = true; }
		else if (/^\s*\}/.test(line.slice(1))) { inFloorsSection = false; }

		if (line.startsWith("-") && !line.startsWith("---")) {
			const m = line.match(/"([^"]+)":\s*(\d+)/);
			if (m && m[1] !== "version") oldVals[m[1]] = { val: Number.parseInt(m[2], 10), isFloor: inFloorsSection || floorKeys.has(m[1]) };
		} else if (line.startsWith("+") && !line.startsWith("+++")) {
			const m = line.match(/"([^"]+)":\s*(\d+)/);
			if (m && m[1] !== "version") newVals[m[1]] = { val: Number.parseInt(m[2], 10), isFloor: inFloorsSection || floorKeys.has(m[1]) };
		}
	}

	const hasLedgerAddition = /diff --git a\/scripts\/config\/ratchet-ledger\.jsonl b\/scripts\/config\/ratchet-ledger\.jsonl[\s\S]*?\n\+\{/.test(diffText);

	for (const [key, entry] of Object.entries(newVals)) {
		const oldEntry = oldVals[key];
		const oldVal = oldEntry ? oldEntry.val : 0;
		const isFloor = entry.isFloor || (oldEntry?.isFloor ?? false);

		if (isFloor) {
			if (oldEntry && entry.val < oldVal && !hasLedgerAddition) {
				violations.push({
					file: "scripts/config/sanitary-baseline.json",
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
		if (entry.val > oldVal) {
			violations.push({
				file: "scripts/config/sanitary-baseline.json",
				lineNum: 1,
				pattern: {
					rule: "ANTI_BLIND_BASELINE_REGRESSION",
					severity: "CRITICAL",
					title: "Попытка ослабления санитарного храповика (Sanitary Baseline Regression)",
					message: `Запрещено увеличивать лимиты долга в sanitary-baseline.json (${key}: ${oldVal} ➔ ${entry.val})! Закон Храповика (Мандат 8ai / 8bq) допускает только монотонное убывание или 0.`,
					gateKey: "TYPE_RATCHET",
				},
				codeSnippet: `"${key}": ${entry.val} (было: ${oldVal})`,
			});
		}
	}

	return violations;
}

function checkContiguousAddedBlock(block, file, violations, ctxForFile) {
	if (!block || block.length <= 1) return;
	const firstLineNum = block[0].lineNum;

	for (const p of FORBIDDEN_DIFF_PATTERNS) {
		if (p.onlyExt && !p.onlyExt.test(file)) continue;
		const filtered = p.skipIfLine
			? block.filter((b) => !shouldSkipRuleOnLine(p, b.code, { ...ctxForFile, lineNum: b.lineNum }))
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
				violations.push({
					file,
					lineNum: firstLineNum,
					pattern: p,
					codeSnippet: block.map((b) => b.trimmed).join(" "),
				});
			}
		}
	}
}

export function analyzeDiff(diffText, io = {}) {
	const violations = [...checkBaselineDiff(diffText)];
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
	let contiguousAdded = [];
	const fileCtxCache = new Map();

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

	for (const line of lines) {
		if (line.startsWith("diff --git ")) {
			flushContiguous();
			// diff --git a/path/to/file b/path/to/file (anchor on whitespace before b/ so web/, lib/, lab/ never break parsing)
			const match = line.match(/\s+b\/(.+)$/);
			currentFile = match ? match[1] : null;
			currentLineNum = 0;
			continue;
		}

		if (line.startsWith("@@ ")) {
			flushContiguous();
			// @@ -start,len +start,len @@
			const match = line.match(/\+(\d+)/);
			currentLineNum = match ? Number.parseInt(match[1], 10) - 1 : 0;
			continue;
		}

		if (line.startsWith("+") && !line.startsWith("+++")) {
			currentLineNum++;
			if (!currentFile || isDocOrScriptFile(currentFile)) {
				continue;
			}

			const addedCode = line.slice(1);
			const trimmed = addedCode.trim();

			contiguousAdded.push({ lineNum: currentLineNum, code: addedCode, trimmed });

			// Проверка тестовых файлов на саботаж тестов (.skip / .only)
			if (isTestFile(currentFile)) {
				const subject = codeOnly(addedCode);
				for (const p of FORBIDDEN_TEST_PATTERNS) {
					if (p.regex.test(subject)) {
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

			// Пропускаем строки комментариев (кроме супрессий)
			const isNormalComment = (trimmed.startsWith("//") || trimmed.startsWith("/*") || trimmed.startsWith("*")) &&
				!trimmed.includes("@ts-") && !trimmed.includes("biome-") && !trimmed.includes("eslint-");
			if (isNormalComment) continue;

			const fileCtx = getCtxForFile(currentFile);
			const lineCtx = fileCtx ? { ...fileCtx, lineNum: currentLineNum } : null;
			for (const p of FORBIDDEN_DIFF_PATTERNS) {
				if (p.onlyExt && !p.onlyExt.test(currentFile)) continue;
				if (shouldSkipRuleOnLine(p, addedCode, lineCtx)) continue;
				const subject = p.onlyCode ? codeOnly(addedCode) : addedCode;
				if (p.regex.test(subject)) {
					violations.push({
						file: currentFile,
						lineNum: currentLineNum,
						pattern: p,
						codeSnippet: trimmed,
					});
				}
			}
		} else {
			flushContiguous();
			if (!line.startsWith("-")) {
				currentLineNum++;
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
	"test-source-grep",
	"test-size-assertion",
	"test-weak-only",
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

	for (const chunk of chunks) {
		const header = chunk.match(/^diff --git a\/.+ b\/(.+)/);
		if (!header) continue;
		const file = header[1].trim().replace(/\\/g, "/");
		if (/^deleted file mode /m.test(chunk)) continue;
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

			if (boyScoutInTouchedFiles.length > 0 && !io.silentBoyScoutHint) {
				console.warn(
					`\n🧭 [БОЙСКАУТ-НАРЯД ДОМЕНА] В тронутых файлах роутов всё ещё висят ${boyScoutInTouchedFiles.length} маршрутов-сирот из KNOWN_DEAD_ROUTES (05C):`,
				);
				for (const item of boyScoutInTouchedFiles.slice(0, 8)) {
					console.warn(`   • ${item}`);
				}
				if (boyScoutInTouchedFiles.length > 8) {
					console.warn(`   … и ещё ${boyScoutInTouchedFiles.length - 8}`);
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

	return violations;
}

export function buildAdaptiveDiffCoaching(violations) {
	const gates = new Set(violations.map((v) => v.pattern?.gateKey).filter(Boolean));
	const rules = new Set(violations.map((v) => v.pattern?.rule).filter(Boolean));
	const lines = ["💡 АДАПТИВНОЕ НАСТАВЛЕНИЕ ПО ТЕКУЩЕМУ ДИФФУ:"];
	lines.push(" 0. Открой каждый затронутый файл ЦЕЛИКОМ через read_file чанками по 800 строк (Закон №0).");
	if (gates.has("ORPHAN_ROUTES")) {
		lines.push(" 1. [ПРОТИВ ПЕРЕБИТЫХ ПРОВОДОВ]: проверь оба конца UI <-> *Api.ts <-> apps/api/src/routes и 05C; НЕ вписывай новый долг в KNOWN_DEAD_ROUTES / knownDebtLists.ts — свяжи роут или удали дубль (2FP)!");
	}
	if (gates.has("UNIT_TESTS") || [...rules].some((r) => r.startsWith("ANTI_GOODHART_AST"))) {
		lines.push(" 2. [ПРОТИВ ФЕЙК-ТЕСТОВ 6Г]: вызови реальный импортированный код, убери readFileSync().includes() / phantom / skip / weak-only, добавь негативные кейсы (< -> <= роняет тест!).");
	}
	if (gates.has("UI_COPY_AND_BUTTON_PURITY")) {
		lines.push(" 3. [UI PURITY]: 1 Primary bg-[var(--primary)] text-white (0 bg-[var(--teal)], 0 dark:bg-slate-800), Secondary в <tr>, живой русский без дев-жаргона и кодов приказов.");
	}
	if ([...rules].some((r) => r.includes("ANY") || r.includes("CAST") || r.includes("NON_NULL") || r.includes("CATCH") || r.includes("SPREAD") || r.includes("OBJECT_ASSIGN"))) {
		lines.push(" 4. [ТИПЫ И БОЙСКАУТ]: вместо any/!/каста/`{ ...x }` — Zod safeParse, `isPlainRecord()`, guard-clause (if (!x) return), явный лог/throw в catch + зачистка соседних долгов в файле.");
	}
	if ([...rules].some((r) => r.includes("MONEY"))) {
		lines.push(" 5. [ДЕНЬГИ 8bm]: только BIGINT *Kopecks и @dental/shared/src/money.ts (0 ручных / 100 и * 0.01).");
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
		...checkTestFilesAstRegression(diffText),
		...checkRouteOrphanDiffRegression(diffText),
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

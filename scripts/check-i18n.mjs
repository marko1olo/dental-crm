#!/usr/bin/env node
/**
 * scripts/check-i18n.mjs
 *
 * CI Gate for Horizon-I2 i18n Dictionaries:
 *   1. Key Parity relative to canonical `ru-RU` across all supported locales & namespaces.
 *   2. ICU Placeholder Parity (`extractIcuVariables`) across all translations.
 *   3. Zero Mandate 8x / 8zg banned dev-jargon & regulatory codes (`043/у`, `804н`, `UUID`, `indexeddb`, `1 клик`, etc.).
 *   4. ICU MessageFormat syntax & plural evaluation for count = 0, 1, 2, 5, 11, 21.
 *
 * Exit code 0 if clean, 1 if any defect is detected.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { printFailureManifesto } from "./manifests/failure-manifestos.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const repoRoot = resolve(__dirname, "..");

export const DEFAULT_DICTIONARIES_DIR = join(
	repoRoot,
	"apps",
	"web",
	"src",
	"i18n",
	"dictionaries",
);

export const CANONICAL_LOCALE = "ru-RU";
export const REQUIRED_LOCALES = [
	"ru-RU",
	"en-US",
	"kk-KZ",
	"uz-Latn-UZ",
	"de-DE",
	"ar-AE",
];
export const REQUIRED_NAMESPACES = [
	"common",
	"nav",
	"auth",
	"schedule",
	"patients",
	"clinical",
	"billing",
	"portal",
	"print",
	"settings",
];

export const ICU_TEST_COUNTS = [0, 1, 2, 5, 11, 21];

export const FORBIDDEN_CLINICAL_UI_PATTERNS = [
	{
		id: "reg_code_043u",
		regex: /(?:043\/у|043-1\/у|003\/у|804н|54-ФЗ|257\/у|ФФД\s*1\.2|(?<![а-яё])ПСО(?![а-яё]))/i,
		reason: "Запрещённый ведомственный шифр (043/у, 804н, 54-ФЗ, 257/у, ФФД 1.2, ПСО) в UI-словаре (Мандат 8x)",
	},
	{
		id: "dev_jargon_1click",
		regex: /(?:в\s*1\s*(?:клик|тап)|1-(?:клик|тап)|\b1\s*(?:клик|тап)(?![а-яё])|\bmodeFit\b|\b3-Tier\b|\bSOAP\b)/i,
		reason: "Запрещённый дев-жаргон ('1 клик'/'1 тап', modeFit, 3-Tier, SOAP) в UI-словаре (Мандат 8zg)",
	},
	{
		id: "hostile_patient_tone",
		regex: /уважаем(?:ый|ая)\s+(?:клиент|пациент|пользователь)(?![а-яё])/i,
		reason: "Штамп «Уважаемый клиент/пациент» в UI-словаре — обращайся спокойно и по имени",
	},
	{
		id: "dev_jargon_tech",
		regex: /(?:\bindexeddb\b|\bUUID\b|\bAPI\b|\bLLM\b|\bRAG\b|\bReAct\b|\bBiDi\b|\bWebSocket\b|\bGemini\b|<50\s*мс|<300\s*мс|копеечн(?:ая|ой|ую|ые)?\s+точност|идемпотентност)/i,
		reason: "Запрещённая техническая внутрянка (UUID, indexeddb, API, LLM, BiDi, <50мс, Gemini) в UI-словаре (Мандат 8zg)",
	},
	{
		id: "hardcoded_implant_brand",
		regex: /(?:\bOsstem\b|\bStraumann\b|\bBio-Oss\b|\bArticaini\b|\bKatana\s*ML\b)/i,
		reason: "Запрещённый зашитый бренд импланта/материала в словаре UI",
	},
	{
		id: "cyrillic_ampersand",
		regex: /[А-Яа-яЁё]+\s+&\s+[А-Яа-яЁё]+/,
		reason: "Запрещённый англицизм '&' вместо русского союза «и»",
	},
	{
		id: "ascii_arrow",
		regex: /(?:^|\s)(?:->|=>)(?:\s|$)/,
		reason: "Запрещённая ASCII-стрелка '->' / '=>' в видимом UI-тексте",
	},
];

async function loadIcuEngine() {
	const distEnginePath = join(
		repoRoot,
		"packages",
		"shared",
		"dist",
		"intl",
		"icuMessageEngine.js",
	);
	if (existsSync(distEnginePath)) {
		return await import(pathToFileURL(distEnginePath).href);
	}
	throw new Error(
		`Cannot find compiled ICU engine at ${distEnginePath}. Run "npm run build -w @dental/shared" first.`,
	);
}

function unwrapTsExpr(expr) {
	let cur = expr;
	while (cur) {
		if (ts.isParenthesizedExpression(cur) || ts.isAsExpression(cur) || ts.isSatisfiesExpression(cur)) {
			cur = cur.expression;
			continue;
		}
		break;
	}
	return cur;
}

function extractStaticString(node) {
	const unwrapped = unwrapTsExpr(node);
	if (!unwrapped) return null;
	if (ts.isStringLiteral(unwrapped) || ts.isNoSubstitutionTemplateLiteral(unwrapped)) {
		return unwrapped.text;
	}
	return null;
}

/**
 * Extracts key->string dictionary entries from a TypeScript namespace file using TS AST.
 */
export function extractDictionaryFromTsSource(filePath, sourceText) {
	const sf = ts.createSourceFile(filePath, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
	const entries = {};
	let foundObject = false;

	const visit = (node) => {
		if (foundObject) return;
		if (ts.isVariableDeclaration(node) && node.initializer) {
			const expr = unwrapTsExpr(node.initializer);
			if (expr && ts.isObjectLiteralExpression(expr)) {
				foundObject = true;
				for (const prop of expr.properties) {
					if (!ts.isPropertyAssignment(prop)) continue;
					const key = ts.isIdentifier(prop.name)
						? prop.name.text
						: ts.isStringLiteral(prop.name)
							? prop.name.text
							: null;
					if (!key) continue;
					const val = extractStaticString(prop.initializer);
					if (val !== null) {
						entries[key] = val;
					} else {
						entries[key] = undefined;
					}
				}
				return;
			}
		}
		ts.forEachChild(node, visit);
	};

	visit(sf);
	return { foundObject, entries };
}

/**
 * Loads all locale/namespace dictionaries from a directory tree (`<dir>/<locale>/<namespace>.ts`).
 */
export function loadDictionariesFromDirectory(dictionariesDir = DEFAULT_DICTIONARIES_DIR) {
	const result = {};
	if (!existsSync(dictionariesDir)) {
		return result;
	}
	const localeEntries = readdirSync(dictionariesDir, { withFileTypes: true });
	for (const entry of localeEntries) {
		if (!entry.isDirectory()) continue;
		const locale = entry.name;
		const localeDir = join(dictionariesDir, locale);
		const nsFiles = readdirSync(localeDir, { withFileTypes: true });
		result[locale] = {};
		for (const fileEntry of nsFiles) {
			if (!fileEntry.isFile() || !fileEntry.name.endsWith(".ts")) continue;
			if (fileEntry.name === "index.ts") continue;
			const ns = fileEntry.name.slice(0, -3);
			const fullPath = join(localeDir, fileEntry.name);
			const src = readFileSync(fullPath, "utf8");
			const parsed = extractDictionaryFromTsSource(fullPath, src);
			if (parsed.foundObject) {
				result[locale][ns] = parsed.entries;
			}
		}
	}
	return result;
}

function buildSampleParams(variables, countValue) {
	const params = {};
	for (const name of variables) {
		if (name === "count") {
			params[name] = countValue;
		} else if (name === "amount") {
			params[name] = "14 850 ₽";
		} else if (name === "date") {
			params[name] = "08.12.2026";
		} else if (name === "time") {
			params[name] = "14:30";
		} else if (name === "phone") {
			params[name] = "+971501234567";
		} else {
			params[name] = `sample_${name}`;
		}
	}
	return params;
}

/**
 * Audits in-memory or disk-loaded dictionaries for parity, ICU placeholder parity,
 * ICU syntax validity across plural counts [0, 1, 2, 5, 11, 21], and Mandate 8x/8zg copy bans.
 */
export async function auditI18nDictionaries(
	dictionaries,
	options = {},
) {
	const canonicalLocale = options.canonicalLocale ?? CANONICAL_LOCALE;
	const requiredLocales = options.requiredLocales ?? REQUIRED_LOCALES;
	const requiredNamespaces = options.requiredNamespaces ?? REQUIRED_NAMESPACES;
	const icuEngine = options.icuEngine ?? (await loadIcuEngine());
	const { compileIcuMessage, extractIcuVariables, formatIcuMessage } = icuEngine;

	const errors = [];
	const stats = {
		localesChecked: 0,
		namespacesChecked: 0,
		keysChecked: 0,
		icuChecksExecuted: 0,
	};

	const canonicalDict = dictionaries[canonicalLocale];
	if (!canonicalDict) {
		errors.push({
			code: "MISSING_CANONICAL_LOCALE",
			locale: canonicalLocale,
			key: "*",
			message: `Отсутствует эталонный словарь "${canonicalLocale}".`,
		});
		return { ok: false, errors, stats };
	}

	for (const ns of requiredNamespaces) {
		if (!canonicalDict[ns] || Object.keys(canonicalDict[ns]).length === 0) {
			errors.push({
				code: "MISSING_CANONICAL_NAMESPACE",
				locale: canonicalLocale,
				key: `${ns}.*`,
				message: `В эталонном словаре "${canonicalLocale}" отсутствует или пуст namespace "${ns}".`,
			});
		}
	}

	// Build canonical key -> variables map
	const canonicalVarMap = new Map();
	for (const [ns, nsObj] of Object.entries(canonicalDict)) {
		for (const [itemKey, template] of Object.entries(nsObj)) {
			const fullKey = `${ns}.${itemKey}`;
			if (typeof template !== "string" || template.trim().length === 0) {
				errors.push({
					code: "EMPTY_OR_NON_STRING_VALUE",
					locale: canonicalLocale,
					key: fullKey,
					message: `Ключ ${fullKey} в "${canonicalLocale}" должен быть непустой строкой.`,
				});
				continue;
			}
			try {
				const vars = extractIcuVariables(template);
				canonicalVarMap.set(fullKey, vars);
			} catch (err) {
				errors.push({
					code: "INVALID_ICU_SYNTAX",
					locale: canonicalLocale,
					key: fullKey,
					message: `Ошибка ICU-синтаксиса в ${canonicalLocale}:${fullKey}: ${err instanceof Error ? err.message : String(err)}`,
				});
			}
		}
	}

	const localesToInspect = new Set([...requiredLocales, ...Object.keys(dictionaries)]);

	for (const locale of localesToInspect) {
		stats.localesChecked += 1;
		const dict = dictionaries[locale];
		if (!dict) {
			errors.push({
				code: "MISSING_LOCALE",
				locale,
				key: "*",
				message: `Отсутствует словарь для локали "${locale}".`,
			});
			continue;
		}

		for (const ns of requiredNamespaces) {
			stats.namespacesChecked += 1;
			const nsObj = dict[ns];
			const canonicalNsObj = canonicalDict[ns] ?? {};
			if (!nsObj) {
				errors.push({
					code: "MISSING_NAMESPACE",
					locale,
					key: `${ns}.*`,
					message: `В локали "${locale}" отсутствует namespace "${ns}".`,
				});
				continue;
			}

			// 1. Key Parity: missing keys
			for (const canonicalKey of Object.keys(canonicalNsObj)) {
				const fullKey = `${ns}.${canonicalKey}`;
				if (!(canonicalKey in nsObj)) {
					errors.push({
						code: "MISSING_TRANSLATION_KEY",
						locale,
						key: fullKey,
						message: `Отсутствует перевод ключа "${fullKey}" в локали "${locale}".`,
					});
					continue;
				}

				const value = nsObj[canonicalKey];
				if (typeof value !== "string" || value.trim().length === 0) {
					errors.push({
						code: "EMPTY_OR_NON_STRING_VALUE",
						locale,
						key: fullKey,
						message: `Пустое или нестроковое значение "${fullKey}" в локали "${locale}".`,
					});
					continue;
				}

				stats.keysChecked += 1;

				// 2. Mandate 8x / 8zg banned text check
				for (const banned of FORBIDDEN_CLINICAL_UI_PATTERNS) {
					if (banned.regex.test(value)) {
						errors.push({
							code: "FORBIDDEN_CLINICAL_COPY",
							locale,
							key: fullKey,
							message: `[${banned.id}] ${locale}:${fullKey} -> "${value}": ${banned.reason}`,
						});
					}
				}

				// 3. ICU Syntax & Placeholder Parity & Plural evaluation
				try {
					const compiled = compileIcuMessage(value, locale);
					const expectedVars = canonicalVarMap.get(fullKey) ?? [];
					const actualVars = compiled.variables;
					if (
						expectedVars.length !== actualVars.length ||
						expectedVars.some((v, idx) => actualVars[idx] !== v)
					) {
						errors.push({
							code: "ICU_PLACEHOLDER_MISMATCH",
							locale,
							key: fullKey,
							message: `Рассинхрон ICU-плейсхолдеров в ${locale}:${fullKey}: ожидались [${expectedVars.join(", ")}], найдены [${actualVars.join(", ")}].`,
						});
					}

					const hasCount = actualVars.includes("count") || /,\s*plural\s*,/.test(value);
					const countsToTest = hasCount ? ICU_TEST_COUNTS : [1];
					for (const testCount of countsToTest) {
						const sampleParams = buildSampleParams(actualVars, testCount);
						const rendered = formatIcuMessage(value, sampleParams, locale);
						stats.icuChecksExecuted += 1;
						if (!rendered || rendered.trim().length === 0) {
							errors.push({
								code: "EMPTY_ICU_OUTPUT",
								locale,
								key: fullKey,
								message: `Пустой результат ICU-рендера для ${locale}:${fullKey} (count=${testCount}).`,
							});
						}
						for (const v of actualVars) {
							if (rendered.includes(`{${v}}`)) {
								errors.push({
									code: "UNREPLACED_ICU_PLACEHOLDER",
									locale,
									key: fullKey,
									message: `Незаменённый плейсхолдер "{${v}}" после форматирования ${locale}:${fullKey}.`,
								});
							}
						}
					}
				} catch (err) {
					errors.push({
						code: "INVALID_ICU_SYNTAX",
						locale,
						key: fullKey,
						message: `Ошибка ICU-шаблона ${locale}:${fullKey}: ${err instanceof Error ? err.message : String(err)}`,
					});
				}
			}

			// 4. Orphan extra keys check
			for (const extraKey of Object.keys(nsObj)) {
				if (!(extraKey in canonicalNsObj)) {
					errors.push({
						code: "ORPHAN_TRANSLATION_KEY",
						locale,
						key: `${ns}.${extraKey}`,
						message: `Лишний ключ "${ns}.${extraKey}" в локали "${locale}", отсутствующий в "${canonicalLocale}".`,
					});
				}
			}
		}
	}

	return {
		ok: errors.length === 0,
		errors,
		stats,
	};
}

async function main() {
	const startMs = Date.now();
	const dictionaries = loadDictionariesFromDirectory(DEFAULT_DICTIONARIES_DIR);
	const report = await auditI18nDictionaries(dictionaries);
	const elapsedSec = ((Date.now() - startMs) / 1000).toFixed(2);

	console.log("================================================================");
	console.log("DENTE CRM — I18N DICTIONARY PARITY, ICU & 8x/8zg GATE");
	console.log("================================================================");
	console.log(`Locales checked:    ${report.stats.localesChecked}`);
	console.log(`Namespaces checked: ${report.stats.namespacesChecked}`);
	console.log(`Keys checked:       ${report.stats.keysChecked}`);
	console.log(`ICU checks run:     ${report.stats.icuChecksExecuted}`);
	console.log(`Elapsed:            ${elapsedSec}s`);
	console.log("================================================================");

	if (!report.ok) {
		console.error(`\n❌ FAILED: ${report.errors.length} i18n violation(s):\n`);
		for (const err of report.errors) {
			console.error(`  - [${err.code}] ${err.locale} | ${err.key}`);
			console.error(`    ${err.message}\n`);
		}
		printFailureManifesto("I18N_PARITY", {
			details: `Нарушения словарей i18n/ICU/8zg: ${report.errors.length} (локалей: ${report.stats.localesChecked}).`,
		});
		process.exit(1);
	}

	console.log("\n✅ [check:i18n OK] 100% key parity, ICU placeholder parity, and clean clinical copy.");
	process.exit(0);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(__filename)) {
	await main();
}

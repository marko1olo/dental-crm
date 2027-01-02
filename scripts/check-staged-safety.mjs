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
import {
	scanLocalBrandPresetCloneOutsideShared,
	scanMetaGraphApiSunsetV21,
	scanOrder804nSemanticErrors,
	scanSilentDbEarlyReturns,
	scanTestGlobalMutationNoCleanup,
	scanTestHttpStatusBroadRange,
	scanTestSource,
	scanUnsupportedClinicTzFormat,
} from "./lib/code-health-ast.mjs";
import {
	scanAcquiringAmountSilentZeroFallback,
	scanApiErrorLeakStackOrSql,
	scanApiRawMoneyDiv100,
	scanClinicDogmaAndPresetRot,
	scanCrptMdlpBearerAuth,
	scanCyrillicAsciiWordBoundary,
	scanCyrillicFollowedByAsciiWordClass,
	scanDrizzleUnaliasedCorrelatedSubquery,
	scanEqUuidColUnvalidatedNonUuid,
	scanFetchManualContentLengthWithoutDuplex,
	scanGuessedBigintUnitMultiplier,
	scanHardcodedFiscalOwnerOrTaxSystem,
	scanPgTxConcurrentPromiseAll,
	scanPgTxExternalIo,
	scanPhoneSliceLast10Truncation,
	scanRawSqlInterpolation,
	scanStrictRfc4122UuidRegex,
	scanTenantMutationReturns4xxOrCatches,
	scanUnboundedHotTableSelect,
	scanUnboundedModuleCache,
	scanVaultSecretKeySplitBrain,
} from "./lib/backend-rot-rules.mjs";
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
import {
	isAllowlistedFullscreenStudioDialog,
	scanApiDtoZeroFallbackMissingField,
	scanClinicDogmaPresetUi,
	scanCockpitPatientPropMismatch,
	scanCssNavAnimationBoth,
	scanCssTealDarkTextWithoutDarkOverride,
	scanDarkWatermarkOverrideCss,
	scanDeadTailwindRtlVariant,
	scanDenteButtonGhostWithBg,
	scanDenteButtonHAutoWithoutMultiline,
	scanDenteButtonMaxMdOverrideTrap,
	scanDuplicateResponsiveSpanText,
	scanExtendedHardcodedBrandUi,
	scanHardcodedRuPluralNoun,
	scanHookInlineArrowFallbackInDeps,
	scanJsxColonMissingSpace,
	scanMobileBreakpoint768TrapCss,
	scanMobileBreakpoint768TrapTs,
	scanMobileMultilineButtonMissingFlexCol,
	scanMobileTableMinWidthCss,
	scanModalHeaderActionsNoMobileWrap,
	scanNativeInputTime,
	scanNon404LegacyFetchFallback,
	scanOverflowHiddenWrapsSticky,
	scanPopoverBottomEdgeClamp,
	scanPrintRawToothStateAndMinusZero,
	scanProdConsoleLog,
	scanQrDarkMissingPreserveWhite,
	scanRawHashchangeOutsideRouter,
	scanRtlBidiMoneyPrefix,
	scanScrollIntoViewBlockStart,
	scanSilentNumberNonzeroFallback,
	scanSvgStaticIdsChartsAndPrint,
	scanTabFilterPrimaryVariant,
	scanTailwindMax768Trap,
	scanTailwindVarOpacityWebsite,
	scanUiRoleSwitcherGatesApi,
	scanUnscopedDenteLocalStorageKey,
	scanUnsafeDangerouslySetInnerHtml,
	scanVisible804nCodeInJsx,
	scanVisibleFunctionKeyShortcut,
	scanVisibleGpuOrBase64Jargon,
	scanVisibleMandateOrTrackerLeak,
	scanWcagDarkContrastAndMutedOpacity,
	scanWebTimezoneAndIsoDateAst,
	scanZodSafeParseSilentEmptyFallback,
} from "./lib/ui-purity-rules.mjs";
import { checkShowcaseSync, isJsonCatalogScanTarget, scanBrandClassB, scanUiAst } from "./check-copy-slop.mjs";

export function resolveDiffModeFlags(argv = process.argv.slice(2)) {
	const isWorktree = argv.includes("--worktree");
	const includeUntracked = isWorktree || argv.includes("--include-untracked");
	const isAllFlag = argv.includes("--all") || argv.includes("-a") || isWorktree;
	return {
		isAll: isAllFlag,
		isWorktree,
		includeUntracked,
		explicitFiles: parseExplicitFilesArg(argv),
	};
}

const { isAll, isWorktree, includeUntracked, explicitFiles } = resolveDiffModeFlags();
const checkCleanClone = process.argv.slice(2).includes("--check-clean-clone");

function parseExplicitFilesArg(argv = process.argv.slice(2)) {
	const files = [];
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a.startsWith("--files=")) {
			const val = a.slice("--files=".length);
			if (val.length > 0) files.push(val.replace(/\\/g, "/"));
			continue;
		}
		if (a === "--files") {
			for (let j = i + 1; j < argv.length; j++) {
				const next = argv[j];
				if (next.startsWith("-")) break;
				files.push(next.replace(/\\/g, "/"));
				i = j;
			}
		}
	}
	return files;
}

export function hasEmptyFilesFlag(argv = process.argv.slice(2)) {
	const hasFlag = argv.some((a) => a === "--files" || a.startsWith("--files="));
	return hasFlag && parseExplicitFilesArg(argv).length === 0;
}

export function collectHeadDiffPaths(rootDir = process.cwd()) {
	try {
		const out = execFileSync("git", ["-c", "core.quotepath=false", "diff", "--name-only", "HEAD", "-z"], {
			cwd: path.resolve(rootDir),
			encoding: "utf8",
			maxBuffer: 32 * 1024 * 1024,
		});
		return new Set(
			out
				.split("\0")
				.filter(Boolean)
				.map((p) => p.replace(/\\/g, "/").replace(/^\.\//, "")),
		);
	} catch (err) {
		process.stderr.write(
			`[check-staged-safety] warn: git diff --name-only HEAD failed: ${err instanceof Error ? err.message : String(err)}\n`,
		);
		return new Set();
	}
}

export function validateExplicitFiles(filesArg, options = {}) {
	const rootDir = path.resolve(options.rootDir ?? process.cwd());
	let headDiffPaths = options.headDiffPaths ?? null;
	const missing = [];
	for (const raw of filesArg) {
		const normalizedRaw = String(raw ?? "").replace(/\\/g, "/");
		const absPath = path.resolve(rootDir, normalizedRaw);
		if (existsSync(absPath)) continue;
		const relNorm = path.isAbsolute(normalizedRaw)
			? path.relative(rootDir, absPath).replace(/\\/g, "/").replace(/^\.\//, "")
			: normalizedRaw.replace(/^\.\//, "");
		if (headDiffPaths === null) {
			headDiffPaths = collectHeadDiffPaths(rootDir);
		}
		if (headDiffPaths.has(relNorm)) continue;
		missing.push({
			raw: normalizedRaw,
			relNorm,
			hasComma: normalizedRaw.includes(","),
		});
	}
	return { ok: missing.length === 0, missing };
}

/**
 * Resolves whether `readAfter` should read the git index (`git show :file`) or the working tree.
 * Explicit `--files`, `--all`, and `--worktree` always diff HEAD against the working tree, so reading the stale
 * staged index in those modes falsely flags unstaged UI callers (`ef4d40b8`).
 */
export function resolveUseStagedMode(stagedOnly, isAllFlag = isAll, explicitFilesList = explicitFiles) {
	if (typeof stagedOnly === "boolean") return stagedOnly;
	return !isAllFlag && explicitFilesList.length === 0;
}

const UNTRACKED_CODE_EXT_RE = /\.(?:tsx?|mts|cts|jsx?|mjs|cjs|css|html)$/i;
const UNTRACKED_EXCLUDED_PATH_RE =
	/(?:^|\/)(?:scratch|node_modules|dist|build|coverage|\.git)(?:\/|$)|(?:^|\/)scratch_[^/]*$|^docs\/(?:proofs|screenshots|archive)\/|^research\//i;

export function filterUntrackedCodeFiles(relPaths) {
	const out = [];
	const seen = new Set();
	for (const rawPath of relPaths) {
		const norm = String(rawPath ?? "").trim().replace(/\\/g, "/").replace(/^\.\//, "");
		if (!norm || seen.has(norm)) continue;
		if (UNTRACKED_EXCLUDED_PATH_RE.test(norm)) continue;
		if (!UNTRACKED_CODE_EXT_RE.test(norm)) continue;
		seen.add(norm);
		out.push(norm);
	}
	out.sort();
	return out;
}

export function collectUntrackedCodeFiles(io = {}) {
	const rootDir = path.resolve(io.rootDir ?? process.cwd());
	const raw = execFileSync("git", ["ls-files", "--others", "--exclude-standard", "-z"], {
		cwd: rootDir,
		encoding: "utf8",
		maxBuffer: 32 * 1024 * 1024,
	});
	return filterUntrackedCodeFiles(raw.split("\0").filter(Boolean));
}

export function buildSyntheticDiffForFile(relPath, options = {}) {
	const rootDir = path.resolve(options.rootDir ?? process.cwd());
	const isNewFile = options.isNewFile ?? true;
	const maxBytes = options.maxBytes ?? 1_000_000;
	const norm = relPath.replace(/\\/g, "/");
	const absPath = path.resolve(rootDir, norm);
	if (!existsSync(absPath)) return "";
	let st;
	try {
		st = statSync(absPath);
	} catch {
		return "";
	}
	if (!st.isFile() || st.size > maxBytes) return "";
	const raw = readFileSync(absPath, "utf8");
	const lines = raw.split(/\r?\n/);
	return [
		`diff --git a/${norm} b/${norm}`,
		...(isNewFile ? ["new file mode 100644", "--- /dev/null"] : [`--- a/${norm}`]),
		`+++ b/${norm}`,
		`@@ -1,0 +1,${lines.length} @@`,
		...lines.map((l) => `+${l}`),
		"",
	].join("\n");
}

function isTrackedFile(relPath, rootDir) {
	try {
		execFileSync("git", ["ls-files", "--error-unmatch", "--", relPath], {
			cwd: rootDir,
			stdio: ["ignore", "ignore", "ignore"],
		});
		return true;
	} catch {
		return false;
	}
}

function extractDiffedFilePaths(diffText) {
	const paths = new Set();
	for (const m of diffText.matchAll(/^diff --git a\/.+ b\/(.+)$/gm)) {
		paths.add(m[1].trim().replace(/\\/g, "/"));
	}
	return paths;
}

export function getDiff(options = {}) {
	const rootDir = path.resolve(options.rootDir ?? process.cwd());
	const filesArg = options.explicitFiles ?? explicitFiles;
	const allArg = options.isAll ?? isAll;
	const untrackedArg = options.includeUntracked ?? includeUntracked;
	try {
		if (filesArg.length > 0) {
			const parts = [];
			const gitDiff = execFileSync("git", ["diff", "HEAD", "--", ...filesArg], {
				cwd: rootDir,
				encoding: "utf8",
				maxBuffer: 32 * 1024 * 1024,
			});
			const seen = extractDiffedFilePaths(gitDiff);
			if (gitDiff.trim().length > 0) parts.push(gitDiff);
			for (const f of filesArg) {
				const rawNorm = f.replace(/\\/g, "/");
				const relNorm = path.isAbsolute(rawNorm)
					? path.relative(rootDir, path.resolve(rootDir, rawNorm)).replace(/\\/g, "/").replace(/^\.\//, "")
					: rawNorm.replace(/^\.\//, "");
				if (!seen.has(relNorm)) {
					const syn = buildSyntheticDiffForFile(relNorm, {
						rootDir,
						isNewFile: !isTrackedFile(relNorm, rootDir),
					});
					if (syn) parts.push(syn);
				}
			}
			return parts.join("\n");
		}
		if (allArg) {
			// Проверяем весь рабочий дифф (staged + unstaged), а в режиме --worktree / --include-untracked — ещё и новые untracked-файлы кода.
			const parts = [];
			const gitDiff = execFileSync("git", ["diff", "HEAD"], {
				cwd: rootDir,
				encoding: "utf8",
				maxBuffer: 32 * 1024 * 1024,
			});
			const seen = extractDiffedFilePaths(gitDiff);
			if (gitDiff.trim().length > 0) parts.push(gitDiff);
			if (untrackedArg) {
				const untrackedFiles = collectUntrackedCodeFiles({ rootDir });
				for (const f of untrackedFiles) {
					if (seen.has(f)) continue;
					const syn = buildSyntheticDiffForFile(f, { rootDir, isNewFile: true });
					if (syn) parts.push(syn);
				}
			}
			return parts.join("\n");
		}
		// По умолчанию проверяем только то, что подготовлено к коммиту (staged)
		const stagedDiff = execSync("git diff --cached", { cwd: rootDir, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
		if (stagedDiff.trim().length > 0) {
			return stagedDiff;
		}
		// Если ничего не застейджено, но скрипт вызван руками — проверим обычный diff
		return execSync("git diff", { cwd: rootDir, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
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

const DEV_JARGON_RE = /(?:1[- ](?:клик|тап)|Мандат 8[a-z]+|modeFit|\bSOAP\b|\b3-[Tt]ier\b|\bCeleron-Ready\b|\bAPI-выпуск\b|\bindexeddb\b|копеечн(?:ая|ой|ую|ые)?\s+точност|043\/у|043-1\/у|003\/у|804н|54-ФЗ|257\/у|ФФД\s*1\.2|\bTS3S3510S\b|\bArticaini\b|\bD2\s*\(Misch\))/i;

/**
 * Masks regex-literal pattern bodies passed as the 1st argument of `.replace(/pattern/flags, replacement)`
 * so sanitizer/normalizer regexes that *strip* banned codes/jargon (e.g. `.replace(/804н/giu, "Прейскурант")`,
 * `.replace(/(...|soap|...)/giu, " ")`) do not false-positive in ANTI_BLIND_DEV_JARGON.
 * Leaves string literals, replacement arguments, echo replacements (`$&`), and surrounding JSX untouched.
 */
function maskSanitizerReplaceRegexPatterns(line) {
	const chars = line.split("");
	const n = line.length;
	let i = 0;
	let changed = false;
	while (i < n) {
		const ch = line[i];
		const next = line[i + 1];
		if (ch === "/" && next === "/") break;
		if (ch === "/" && next === "*") {
			const end = line.indexOf("*/", i + 2);
			if (end === -1) break;
			i = end + 2;
			continue;
		}
		if (ch === '"' || ch === "'" || ch === "`") {
			const quote = ch;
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
		if (ch === "." && line.startsWith(".replace", i)) {
			let j = i + 8;
			while (j < n && /\s/.test(line[j])) j++;
			if (line[j] !== "(") {
				i += 8;
				continue;
			}
			j++;
			while (j < n && /\s/.test(line[j])) j++;
			if (line[j] === "/" && line[j + 1] !== "/" && line[j + 1] !== "*") {
				const patternStart = j + 1;
				let k = patternStart;
				let inCharClass = false;
				let closed = false;
				while (k < n) {
					const rc = line[k];
					if (rc === "\\") {
						k += 2;
						continue;
					}
					if (rc === "[") inCharClass = true;
					else if (rc === "]") inCharClass = false;
					else if (rc === "/" && !inCharClass) {
						closed = true;
						break;
					}
					k++;
				}
				if (closed) {
					const patternEnd = k;
					let m = k + 1;
					while (m < n && /[dgimsuvy]/.test(line[m])) m++;
					while (m < n && /\s/.test(line[m])) m++;
					if (line[m] === ",") {
						const rest = line.slice(m + 1);
						// Do not exempt echo replacements that re-emit the matched banned token verbatim.
						const firstArgEcho = /^\s*["'`]\$&["'`]/.test(rest);
						if (!firstArgEcho) {
							for (let p = patternStart; p < patternEnd; p++) chars[p] = " ";
							changed = true;
						}
						i = m + 1;
						continue;
					}
				}
			}
		}
		i++;
	}
	return changed ? chars.join("") : null;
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

export const ZOD_BRAND_DEFAULT_RE =
	/\.default\s*\(\s*["'`][^"'`]*(?:\b(?:Osstem|Straumann|Nobel|Dentium|Implantium|MegaGen|AnyRidge|Bio-?Oss|Geistlich|Filtek|Estelite|Prettau|Katana|Variolink|Protemp|Spark|Damon|Ultracain|Septanest|Melag|Euronda|Pozis|Air-?Flow|Invisalign|Fuji\s*IX|Twinky\s*Star|Ketac|OptiBond|Biodentine|Pulpotec|Fissurit|Helioseal|Clinpro|Ankylos|Alpha-?Bio|Bicon|Zimmer)\b|(?<![.\w])e[.\-]max(?!\w)|Ультракаин|Септанест|Убистезин|Дезар|W&H)[^"'`]*["'`]/i;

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
		regex: /\b(?:window\s*\.\s*)?location\s*\.\s*(?:reload\s*\(|href\s*=)/,
		skipIfLine: (_line, ctx) => {
			const fp = ctx?.filePath || "";
			if (/(?:ErrorBoundary|BootRecovery|pwaUpdate|offlineRecovery)/i.test(fp)) return true;
			return false;
		},
		severity: "CRITICAL",
		title: "Аппаратный перезапуск экрана (F5 / location.reload)",
		message: "Мандат 8d/8zq категорически запрещает F5-перезагрузки (window.location.reload / location.reload). Обновляй состояние реактивно через React Query invalidation или store dispatch!",
		gateKey: "BUTTON_STYLES",
	},
	{
		rule: "ANTI_BLIND_POTEMKIN_TIMEOUT",
		regex: /\bsetTimeout\s*\(\s*(?:[^,]+,\s*(?:1000|1500|2000|3000|5000)\b)/,
		skipIfLine: (line) => /\b(?:setCopied|setJustCopied|setSaved|setHighlight|setFlash|abort\s*\(|AbortController|clearToast|dismissToast|setShowCopied)\b/i.test(line),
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
		regex: DEV_JARGON_RE,
		skipIfLine: (line, ctx) => {
			if (
				/\b(?:window|globalThis|self)\.indexedDB\b|["']indexedDB["']\s+in\s+(?:window|globalThis|self)/.test(line) ||
				/^\s*(?:emit|on)ClinicEvent\(\s*["']soap:apply-protocol["']\s*,/.test(line) ||
				isLineInStatutoryRegistry(line, ctx)
			) {
				return true;
			}
			// Typed DTO property access `shiftIntelligence?.modeFit` (packages/shared clinicSettingsSchemas.ts:112)
			// is never rendered as UI text; strip only this exact property token and re-test the rest of the line.
			const withoutModeFitDtoProp = line.replace(/shiftIntelligence\??\.modeFit\b/g, "");
			if (withoutModeFitDtoProp !== line && !DEV_JARGON_RE.test(withoutModeFitDtoProp)) {
				return true;
			}
			// Санитайзер/нормализатор `.replace(/.../flags, "безопасная замена")`: маскируем только
			// regex-паттерн первого аргумента и заново проверяем всю оставшуюся строку (замену, JSX, склейки).
			const masked = maskSanitizerReplaceRegexPatterns(line);
			if (masked !== null && !DEV_JARGON_RE.test(masked)) {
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
				if (/\bindexeddb\b/i.test(line) && !DEV_JARGON_RE.test(withoutComments)) {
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
		regex: /\b(?:bg-\[#(?:1e293b|334155|0f172a)\]|border-\[#(?:334155|475569)\]|(?:dark:)?bg-slate-800(?![/\w-])|(?:dark:)?bg-slate-900(?![/\w-]))/,
		onlyExt: /\.tsx$|\.jsx$|\.css$/,
		severity: "HIGH",
		title: "Синие карты/бордеры slate-800/#1e293b/#334155/#475569 в изумрудной тёмной теме",
		message: "Карточки и бордеры #1e293b/#334155/#475569/dark:bg-slate-800 выглядят как чужеродные синие заплатки поверх тёмно-изумрудного фона DENTE! Используй bg-[var(--paper)], bg-[var(--paper-soft)] и border-[var(--line)].",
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
			if (!/(?:^apps\/web\/src\/|^apps\/api\/src\/|^packages\/shared\/src\/)/.test(fp)) return true;
			if (/(?:demoModeModules\/|\/demo\/|deepSeeder|canonicalDemo|__tests__\/|\/tests\/|\.test\.|\.spec\.|sampleData\/|\/seeds\/)/i.test(fp)) return true;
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
		regex: /\.\s*(?:toISOString|toJSON)\s*\(\s*\)\s*\.\s*(?:(?:slice|substring|substr)\s*\(\s*0\s*,\s*(?:7|10)\s*\)|split\s*\(\s*["'`]T["'`]\s*(?:,\s*\d+\s*)?\)\s*(?:\[\s*0\s*\]|\.\s*(?:shift\s*\(\s*\)|at\s*\(\s*0\s*\))))/,
		onlyExt: TS_FILE_RE,
		skipIfLine: (line, ctx) => {
			if (/^\s*(?:\/\/|\/\*|\*)/.test(line)) return true;
			const fp = ctx?.filePath || "";
			if (/(?:packages\/shared\/src\/time\/clinicTime\.ts|__tests__\/|\/tests\/|\.test\.|\.spec\.|demoModeModules\/|\/demo\/)/.test(fp)) return true;
			if (/Date\.UTC\s*\(/.test(line)) return true;
			// Allow purely cosmetic download export filenames like `export-${new Date().toISOString().slice(0,10)}.csv`
			if (/(?:\.(?:download|filename)\s*=|Content-Disposition|["'`][^"'`\n]*\.(?:csv|xlsx|zip|pdf|json|xml|txt)["'`])/i.test(line) && !/\b(?:visitDate|appointmentDate|dateYmd|todayYmd|paidAt|journalDate|shiftDate|birthDate)\b/i.test(line)) {
				return true;
			}
			if (ctx?.fileText && ctx?.lineNum) {
				const lines = ctx.fileText.split("\n");
				const before = lines.slice(Math.max(0, ctx.lineNum - 4), ctx.lineNum).join("\n");
				if (/Date\.UTC\s*\(/.test(before) && !/new\s+Date\s*\(\s*\)/.test(before)) return true;
			}
			return false;
		},
		severity: "HIGH",
		title: "UTC-дрейф даты/месяца через `.toISOString()/.toJSON()` + `.slice(0, 7|10)` / `split('T')[0]` / `at(0)`",
		message:
			"ГДЕ ВРЕД: в клинике в Новосибирске/Владивостоке/Москве после полуночи `.toISOString().slice(0, 10)` и `.split('T')[0]` отдают ВЧЕРАШНЮЮ дату (а `.slice(0, 7)` — ПРОШЛЫЙ месяц)! Кассовый отчёт, запись и договор улетают не в ту смену.\n" +
			"       НЕ ПЫТАЙСЯ ОБХОДИТЬ: не меняй `.slice(0, 10)` на `.substring(0, 10)`, `.substr(0, 10)`, `.split('T')[0]`, `.split('T').at(0)` или `.toJSON()`.\n" +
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
		regex: /(?:(?:\|\||\?\?|\?[^:\n"'`]{1,60}:)\s*["'`](?:Лечащий врач|Администратор|Главный врач|Дежурный врач|Врач клиники|Пациент|Неизвестный пациент|Клиника|Без имени)["'`]|\buseState\s*(?:<[^>\n]{0,60}>)?\s*\(\s*(?:(?:\(\s*\)\s*=>\s*(?:\{\s*return\s+)?|function\s*\(\s*\)\s*\{\s*return\s+)?["'`](?:Лечащий врач|Администратор|Главный врач|Дежурный врач|Врач клиники|Пациент|Неизвестный пациент|Клиника|Без имени)["'`](?:\s*;?\s*\})?)\s*\)|\b(?:doctor(?:Name|FullName)?|attendingDoctor|physicianName|specialistName|patient(?:Name|FullName|FirstName)?|clientName|signerName|authorName|executorName|adminStaffName|staffName|operatorName|clinic(?:Name)?|orgName|fullName|defaultValue)\b[^\n;,]{0,60}(?:(?<![!=<>])=(?!=)|:)\s*["'`](?:Лечащий врач|Администратор|Главный врач|Дежурный врач|Врач клиники|Пациент|Неизвестный пациент|Клиника|Без имени)["'`])/i,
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
		regex: /[🚀🎉🔥🥳🤩💯🦄🚨]/u,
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
	{
		rule: "ANTI_BLIND_PROFILE_AS_STAFF_NAME",
		regex: /\b(?:operatorName|doctorName|doctorFullName|nurseName|cashierName|technicianName|responsibleStaffName|responsibleName|staffName|executorName|signerName)\s*[:=]\s*[^\n;]{0,120}\b(?:activeProfile\s*\??\.\s*(?:title|name|label)|activeWorkspaceProfile(?:\s*\??\.\s*(?:title|name|label))?|clinicMode|cabinetName)\b/,
		onlyCode: true,
		onlyExt: TS_FILE_RE,
		skipIfLine: (_line, ctx) => {
			const fp = ctx?.filePath || "";
			if (/(?:demoModeModules\/|\/demo\/|sampleData\/|__tests__\/|\/tests\/|\.test\.|\.spec\.)/i.test(fp)) return true;
			return false;
		},
		severity: "CRITICAL",
		title: "Проброс профиля/режима клиники (`activeProfile.title` / `clinicMode` / `cabinetName`) в ФИО сотрудника",
		message:
			"ГДЕ ВРЕД: в журнале стерилизации/кассе/бланке появляется «Ответственная медсестра: Один кабинет / Малая клиника» вместо реального ФИО сотрудника!\n" +
			"       КАК ЧИНИТЬ: бери реальное ФИО сотрудника из `activeStaff?.fullName` / профиля БД; при отсутствии оставляй `\"\"` с выбором сотрудника.",
		gateKey: "MOCK_DEFAULTS",
	},
	{
		rule: "ANTI_BLIND_FAKE_SERIAL_OR_REQUISITE",
		regex: /(?:\b(?:MEL|EUR|DAC|DZR|PZS|VIT2|DZ|ML|WH|ER|DS)-\d{4}-\d+\b|\b9960440302145896\b|ЛО41-01137-77|\bPOS-TERM-01\b|\b0000000000000000\b|ООО\s*[«"']?Стоматологическая\s+клиника\s+ДЕНТЕ|Центральная\s+CAD\/CAM\s+ЗТЛ|Центральная\s+зуботехническая\s+лаборатория|\bcity\s*:\s*["'`]г\.\s*Москва["'`]|Иванов\s+Иван\s+Иванович|Петров\s+П[её]тр\s+Петрович|Сидоров\s+Сидор\s+Сидорович)/i,
		onlyExt: /\.(?:ts|tsx|js|jsx|mjs)$/,
		skipIfLine: (line, ctx) => {
			const fp = ctx?.filePath || "";
			if (!/(?:^apps\/web\/src\/|^apps\/api\/src\/|^packages\/shared\/src\/)/.test(fp)) return true;
			if (/(?:demoModeModules\/|\/demo\/|deepSeeder|canonicalDemo|sampleData\/|\/seeds\/|__tests__\/|\/tests\/|\.test\.|\.spec\.)/i.test(fp)) return true;
			if (/^\s*(?:\/\/|\/\*|\*)/.test(line)) return true;
			if (/isDemoShowcaseMode\s*\(\s*\)\s*\?/.test(line)) return true;
			if (/placeholder\s*=|\(например,/i.test(line)) return true;
			// Allow equality/sentinel checks against 16-zero FN placeholder (`fnNumber === "0000000000000000"`)
			if (/0000000000000000/.test(line) && /(?:===|!==|\.test\s*\(|\bSENTINEL|FORBIDDEN|INVALID|PLACEHOLDER)/i.test(line)) return true;
			return false;
		},
		severity: "CRITICAL",
		title: "Захардкоженный фейковый серийник, ФН/лицензия, реквизит ЗТЛ/клиники или демо-ФИО в прод-коде",
		message:
			"ГДЕ ВРЕД: в боевую клинику утекают выдуманные серийники (`MEL-2024-*`, `POS-TERM-01`), фейковый ФН (`9960440302145896`), лицензия (`ЛО41-01137-77`), `ООО «Стоматологическая клиника ДЕНТЕ»`, `Центральная CAD/CAM ЗТЛ`, `city: 'г. Москва'` или `Иванов Иван Иванович`!\n" +
			"       КАК ЧИНИТЬ: читай реальные данные из БД/профиля клиники; при отсутствии показывай пустое значение и понятный Empty State. Демо-данные — строго за `isDemoShowcaseMode()` или в `demoModeModules/`.",
		gateKey: "MOCK_DEFAULTS",
	},
	{
		rule: "ANTI_BLIND_LOCALE_DATE_NO_TIMEZONE",
		regex: /\.\s*toLocale(?:Date|Time)String\s*\(/,
		onlyExt: TS_FILE_RE,
		skipIfLine: (line, ctx) => {
			const fp = ctx?.filePath || "";
			if (!/(?:^apps\/web\/src\/|^apps\/api\/src\/)/.test(fp)) return true;
			if (/(?:clinicTime\.ts|demoModeModules\/|\/demo\/|__tests__\/|\/tests\/|\.test\.|\.spec\.)/i.test(fp)) return true;
			if (/^\s*(?:\/\/|\/\*|\*)/.test(line)) return true;
			// Extract balanced argument list of `.toLocaleDateString(...)` / `.toLocaleTimeString(...)` across up to 8 lines
			const collectCallArgs = (source, startOffset) => {
				const openIdx = source.indexOf("(", startOffset);
				if (openIdx === -1) return "";
				let depth = 0;
				const limit = Math.min(source.length, openIdx + 420);
				for (let i = openIdx; i < limit; i++) {
					const ch = source[i];
					if (ch === "(") depth++;
					else if (ch === ")") {
						depth--;
						if (depth === 0) return source.slice(openIdx, i + 1);
					}
				}
				return source.slice(openIdx, limit);
			};
			const m = /\.\s*toLocale(?:Date|Time)String\s*\(/.exec(line);
			if (m) {
				const inlineArgs = collectCallArgs(line, m.index);
				if (/\btimeZone\b/.test(inlineArgs)) return true;
				if (!inlineArgs.endsWith(")")) {
					const searchPool = ctx?.fileText && ctx?.lineNum
						? ctx.fileText.split("\n").slice(Math.max(0, ctx.lineNum - 1), ctx.lineNum + 8).join("\n")
						: (ctx?.hunkText || "");
					const poolMatch = /\.\s*toLocale(?:Date|Time)String\s*\(/.exec(searchPool);
					if (poolMatch && /\btimeZone\b/.test(collectCallArgs(searchPool, poolMatch.index))) return true;
				}
			}
			return false;
		},
		severity: "HIGH",
		title: "Вызов `.toLocaleDateString()` / `.toLocaleTimeString()` без `{ timeZone: clinicTimezone }`",
		message:
			"ГДЕ ВРЕД: на UTC-сервере или планшете в другом поясе `toLocaleDateString('ru-RU')` без `timeZone` сдвигает дату визита, наряда ЗТЛ и графика на сутки (реальный баг в 8 файлах ЗТЛ и графике смен)!\n" +
			"       КАК ЧИНИТЬ: передай `{ timeZone: clinicTimezone, ... }` либо используй `formatClinicDateRu` / `formatClinicTimeRu` из `@dental/shared/time/clinicTime`.",
		gateKey: "TYPESCRIPT_COMPILER",
	},
	{
		rule: "ANTI_BLIND_LOCAL_GET_DAY_ON_YMD",
		regex: /\bnew\s+Date\s*\(([^)\n]{1,120})\)\s*\.\s*getDay\s*\(/,
		onlyCode: true,
		onlyExt: TS_FILE_RE,
		skipIfLine: (line, ctx) => {
			const fp = ctx?.filePath || "";
			if (/(?:clinicTime\.ts|__tests__\/|\/tests\/|\.test\.|\.spec\.|demoModeModules\/|\/demo\/)/i.test(fp)) return true;
			if (/(?:Date\.UTC\s*\(|T(?:00|12):00:00Z|Z["'`]\s*\))/.test(line)) return true;
			return false;
		},
		severity: "HIGH",
		title: "Локальный `new Date(isoYmd).getDay()` без UTC-якоря (`T00:00:00Z` / `Date.UTC` / `getUTCDay()`)",
		message:
			"ГДЕ ВРЕД: `new Date('2026-12-26').getDay()` парсится как UTC полночь, а `.getDay()` читается в локальной TZ ОС — в западных поясах день недели уезжает на предыдущий день!\n" +
			"       КАК ЧИНИТЬ: используй `new Date(\`\${isoYmd}T12:00:00Z\`).getUTCDay()` или helper из `@dental/shared/time/clinicTime`.",
		gateKey: "TYPESCRIPT_COMPILER",
	},
	{
		rule: "ANTI_BLIND_5XX_RAW_ERROR_LEAK",
		regex: /(?:\breply\s*\.\s*(?:status|code)\s*\(\s*5\d\d\s*\)\s*\.\s*send\s*\([\s\S]{0,260}?\b(?:(?:err|error|e|ex)\s*\.\s*(?:message|stack|detail|hint|query)|String\s*\(\s*(?:err|error|e|ex)\s*\))|\breply\s*\.\s*(?:status|code)\s*\(\s*[45]\d\d\s*\)\s*\.\s*send\s*\([\s\S]{0,220}?\b(?:err|error|e|ex)\s*\.\s*stack\b)/,
		onlyCode: true,
		onlyExt: TS_FILE_RE,
		skipIfLine: (_line, ctx) => {
			const fp = ctx?.filePath || "";
			if (!/^apps\/api\/src\/routes\//.test(fp)) return true;
			if (/(?:__tests__\/|\/tests\/|\.test\.|\.spec\.)/.test(fp)) return true;
			return false;
		},
		severity: "CRITICAL",
		title: "Утечка сырого `err.message` / `String(err)` / `err.stack` / SQL в HTTP 5xx ответе Fastify",
		message:
			"ГДЕ ВРЕД: отдача `err.message` / `String(err)` / `err.stack` клиенту на 5xx (прецедент `stornoOperationHandlers.ts:288`) раскрывает SQL-запросы, имена таблиц, стек и внутренние пути (152-ФЗ / OWASP)!\n" +
			"       КАК ЧИНИТЬ: пиши детали в `request.log.error({ err }, '...')`, а в `reply.status(500).send({ error: '...' })` отдавай только безопасное русское сообщение.",
		gateKey: "SECURITY_AND_MED_REDLINES",
	},
	{
		rule: "ANTI_BLIND_BICYCLE_SSOT_HELPER",
		regex: /\b(?:function\s+(?:escapeHtml|escapeCsvCell|formatKopecksToRub)\s*\(|(?:const|let|var)\s+(?:escapeHtml|escapeCsvCell|formatKopecksToRub)\s*(?::[^=\n]+)?=\s*(?:(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>|function\b))/,
		onlyCode: true,
		onlyExt: TS_FILE_RE,
		skipIfLine: (line, ctx) => {
			const fp = ctx?.filePath || "";
			if (/^packages\/shared\/src\//.test(fp)) return true;
			if (/(?:__tests__\/|\/tests\/|\.test\.|\.spec\.)/.test(fp)) return true;
			if (/^\s*export\s+\{/.test(line)) return true;
			return false;
		},
		severity: "CRITICAL",
		title: "Локальный велосипед-клон SSOT (`escapeHtml` / `escapeCsvCell` / `formatKopecksToRub`) вне `packages/shared/src`",
		message:
			"ГДЕ ВРЕД: локальные копии `escapeHtml`, `escapeCsvCell` и `formatKopecksToRub` расходятся по экранированию кавычек/формул Excel и форматированию копеек (Мандат 8bs / 8bf).\n" +
			"       КАК ЧИНИТЬ: импортируй канонический SSOT из `@dental/shared` (`@dental/shared/src/utils/strings`, `@dental/shared/src/money`).",
		gateKey: "DICE_AUDIT",
	},
	{
		rule: "ANTI_BLIND_DIRECT_INNER_HTML",
		regex: /\.\s*(?:innerHTML|outerHTML)\s*(?:\+?=)\s*(?!\s*(?:""|''|``)\s*(?:;|$))/,
		onlyExt: /\.(?:tsx?|jsx?|mjs|cjs|html)$/,
		skipIfLine: (line, ctx) => {
			const fp = ctx?.filePath || "";
			if (/(?:__tests__\/|\/tests\/|\.test\.|\.spec\.)/.test(fp)) return true;
			if (/^\s*(?:\/\/|\/\*|\*|<!--)/.test(line)) return true;
			return false;
		},
		severity: "CRITICAL",
		title: "Прямая запись `.innerHTML =` / `.outerHTML =` / `+=` (вектор DOM XSS)",
		message:
			"ГДЕ ВРЕД: присваивание `.innerHTML =` / `.outerHTML =` (включая `deploy/services/**/public/*.html` и `apps/web/src`) открывает DOM XSS через ФИО пациента, комментарии или ответы оборудования!\n" +
			"       КАК ЧИНИТЬ: используй `textContent`, DOM API (`createElement`/`appendChild`), `DOMParser` + санитизацию или декларативный JSX.",
		gateKey: "SECURITY_AND_MED_REDLINES",
	},
	{
		rule: "ANTI_BLIND_RAW_DOCUMENT_WRITE",
		regex: /\bdocument\s*\.\s*write(?:ln)?\s*\(/,
		onlyCode: true,
		onlyExt: /\.(?:tsx?|jsx?|mjs|html)$/,
		skipIfLine: (line, ctx) => {
			const fp = ctx?.filePath || "";
			if (/(?:__tests__\/|\/tests\/|\.test\.|\.spec\.)/.test(fp)) return true;
			const scope = [line, ctx?.hunkText || "", ctx?.fileText || ""].join("\n");
			if (/\b(?:stripExecutablePrintScripts|escapeHtml|sanitizePrintHtml)\b/.test(scope)) return true;
			return false;
		},
		severity: "CRITICAL",
		title: "Сырой `document.write(...)` без санитизации `stripExecutablePrintScripts` / `escapeHtml`",
		message:
			"ГДЕ ВРЕД: `win.document.write(html)` без `stripExecutablePrintScripts` и `escapeHtml` исполняет инъекцию `<script>` в окне печати с правами origin CRM (Print XSS / Spooler Injection)!\n" +
			"       КАК ЧИНИТЬ: пропускай HTML через `stripExecutablePrintScripts(...)` и экранируй все динамические поля через `escapeHtml(...)` из `@dental/shared`.",
		gateKey: "SECURITY_AND_MED_REDLINES",
	},
	{
		rule: "ANTI_BLIND_8AA_CRAFT_PACKET_REGRESSION",
		regex: /\/sterilization\/(?:scan|link|unseal|generate-barcode)\b/i,
		onlyExt: TS_FILE_RE,
		skipIfLine: (line, ctx) => {
			const fp = ctx?.filePath || "";
			if (/(?:__tests__\/|\/tests\/|\.test\.|\.spec\.)/.test(fp)) return true;
			if (/^\s*(?:\/\/|\/\*|\*)/.test(line)) return true;
			return false;
		},
		severity: "CRITICAL",
		title: "Возврат снесённых поштучных крафт-пакет роутов `/sterilization/{scan|link|unseal|generate-barcode}` (Мандат 8aa)",
		message:
			"ГДЕ ВРЕД: поштучный трекинг крафт-пакетов и сканирование штрихкодов пакетов запрещены Конституцией (Мандат 8aa / Часть 3.4) — стерилизация ведётся ТОЛЬКО пакетными циклами автоклава в тихом бэк-офисе!\n" +
			"       КАК ЧИНИТЬ: удали поштучный роут/вызов и используй пакетный журнал автоклавирования.",
		gateKey: "SECURITY_AND_MED_REDLINES",
	},
	{
		rule: "ANTI_BLIND_8Y_ANESTHESIA_TOXICITY_REGRESSION",
		regex: /\b(?:maxDoseMgKg|anesthesiaToxicity|calculateAnestheticToxicity|computeAnestheticToxicity)\b/i,
		onlyCode: true,
		onlyExt: TS_FILE_RE,
		skipIfLine: (_line, ctx) => {
			const fp = ctx?.filePath || "";
			if (/(?:__tests__\/|\/tests\/|\.test\.|\.spec\.)/.test(fp)) return true;
			return false;
		},
		severity: "CRITICAL",
		title: "Возврат запрещённого калькулятора токсичности анестезии (Мандат 8y)",
		message:
			"ГДЕ ВРЕД: калькуляторы токсичности анестетика (`maxDoseMgKg`, `anesthesiaToxicity`, `calculateAnestheticToxicity`) категорически запрещены Мандатом 8y (ноль фарм-паранойи и мед-аутизма)!\n" +
			"       КАК ЧИНИТЬ: удали этот код — в дневнике фиксируется только факт проведённой анестезии.",
		gateKey: "SECURITY_AND_MED_REDLINES",
	},
	{
		rule: "ANTI_BLIND_FAKE_SIMULATOR_TIMEOUT",
		regex: /(?:\bnew\s+Promise\s*(?:<[^>]+>)?\s*\(\s*(?:\(\s*resolve\s*\)|resolve)\s*=>\s*setTimeout\s*\(\s*resolve\s*,\s*(?:1\d{3}|[2-9]\d{3}|[1-9]\d{4,})\s*\)\s*\)|\bsetTimeout\s*\([\s\S]{0,180}?,\s*(?:1\d{3}|[2-9]\d{3}|[1-9]\d{4,})\s*\))/,
		onlyCode: true,
		onlyExt: TS_FILE_RE,
		skipIfLine: (line, ctx) => {
			const fp = ctx?.filePath || "";
			if (/(?:__tests__\/|\/tests\/|\.test\.|\.spec\.|demoModeModules\/|\/demo\/)/i.test(fp)) return true;
			// Sleep-promise inside any UI component is always a fake simulator delay
			const isSleepPromise = /\bnew\s+Promise\s*(?:<[^>]+>)?\s*\(\s*(?:\(\s*resolve\s*\)|resolve)\s*=>\s*setTimeout\s*\(/.test(line);
			if (isSleepPromise) {
				return !/^apps\/web\/src\/components\//.test(fp);
			}
			// Direct setTimeout >= 1000ms: enforce strictly inside copilot / radiology / sanpin UI components
			if (!/^apps\/web\/src\/components\/(?:copilot|radiology|sanpin)\//.test(fp)) return true;
			// Exempt pure ephemeral UI feedback resets & AbortController request timeouts
			if (/\b(?:setCopied|setJustCopied|setSaved|setHighlight|setFlash|abort\s*\(|AbortController|clearToast|dismissToast|setShowCopied)\b/i.test(line)) return true;
			return false;
		},
		severity: "CRITICAL",
		title: "Фейковая `setTimeout(..., >=1000ms)` симуляция ИИ/сканера/стерилизации в UI (Мандат 8e / 8k / 8y)",
		message:
			"ГДЕ ВРЕД: имитация работы ИИ, рентген-сканера или автоклава через `setTimeout(..., 1500)` / `new Promise(r => setTimeout(r, 2000))` — это обман врача и запрещённый симулятор!\n" +
			"       КАК ЧИНИТЬ: подключи реальный Fastify API / WebSocket / `AbortController` или убери фейковую задержку.",
		gateKey: "MOCK_DEFAULTS",
	},
	{
		rule: "ANTI_BLIND_READFILESYNC_DICOM_OR_ARCHIVE",
		regex: /\b(?:readFileSync|fs\.promises\.readFile|fsp\.readFile)\s*\(/,
		onlyCode: true,
		onlyExt: /\.(?:[cm]?[jt]s)$/,
		skipIfLine: (line, ctx) => {
			const fp = ctx?.filePath || "";
			if (!/(?:^apps\/api\/src\/|^electron\/)/.test(fp)) return true;
			if (/(?:__tests__\/|\/tests\/|\.test\.|\.spec\.)/.test(fp)) return true;
			// Exempt tiny JSON/text/cert config reads
			if (/\.(?:json|txt|xml|pem|crt|key|sql|html|css|env)\b|package\.json|config/i.test(line)) return true;
			const heavyArg = /\.(?:dcm|dicom|zip|7z|rar|tar|gz|dentetb2|nii|pdf|xlsx|xls|csv)\b|(?:dicom|archive|backup|study|bundle|volume|ctFile|rawDcm|zipPath|tarPath|pdfPath|xlsxPath|csvPath)/i.test(line);
			const heavyDir = /(?:services\/dicom\/|services\/backup\/|\/dicom\/|\/backup\/|watchFolder|dentetb2)/i.test(fp);
			return !heavyArg && !heavyDir;
		},
		severity: "CRITICAL",
		title: "Синхронное/полное чтение `readFileSync` / `readFile` на DICOM/архиве/бэкапе (OOM на 4 ГБ ОЗУ, Мандат 8bg)",
		message:
			"ГДЕ ВРЕД: чтение КТ/DICOM/ZIP/7z/DENTETB2 целиком в память убивает Node.js (OOM) на 4 ГБ ПК клиники и блокирует event loop (Мандат 8bg / MANDATE §4)!\n" +
			"       КАК ЧИНИТЬ: используй потоковое чтение (`createReadStream`, `yauzl`, `fs.open` с чанками/backpressure).",
		gateKey: "SECURITY_AND_MED_REDLINES",
	},
	{
		rule: "ANTI_BLIND_BUTTON_CHIP_TRUNCATE",
		regex: /(?:<(?:DenteButton|button)\b[^>]*className\s*=[^>]*\btruncate\b|className\s*=[^>]*(?:\b(?:pill|chip|tab)\b[^"'`\n]*\btruncate\b|\btruncate\b[^"'`\n]*\b(?:pill|chip|tab)\b))/i,
		onlyExt: /\.(?:tsx|jsx)$/,
		skipIfLine: (_line, ctx) => {
			const fp = ctx?.filePath || "";
			if (!/^apps\/web\/src\//.test(fp)) return true;
			if (/(?:^apps\/web\/src\/components\/ui\/|__tests__\/|\/tests\/|\.test\.|\.spec\.)/.test(fp)) return true;
			return false;
		},
		severity: "HIGH",
		title: "Обрезка `truncate` (`...`) на кнопке/чипе/табе (Ось 1 UI — 0 `...` на контролах!)",
		message:
			"ГДЕ ВРЕД: класс `truncate` на `<DenteButton>` / `<button>` / `pill` / `chip` / `tab` рождает уродливые обрубки «30 м...», «ФДМ (формирователь...», «Lazy (по требов...»!\n" +
			"       КАК ЧИНИТЬ: сократи текст метки по смыслу и используй `whitespace-nowrap` / `flex-wrap` / горизонтальный скролл контейнера без `truncate`.",
		gateKey: "BUTTON_STYLES",
	},
	{
		rule: "ANTI_BLIND_FIXED_BOTTOM_OVERLAPS_TABBAR",
		regex: /(?:\bfixed\b[^"'`\n]*\bbottom-[0-6]\b|\bbottom-[0-6]\b[^"'`\n]*\bfixed\b)/,
		onlyExt: /\.(?:tsx|jsx)$/,
		skipIfLine: (line, ctx) => {
			const fp = ctx?.filePath || "";
			if (!/^apps\/web\/src\/components\//.test(fp)) return true;
			if (/(?:^apps\/web\/src\/components\/(?:ui|layout)\/|MobileTabBar|BottomSheet|Modal|Drawer|Toast|Overlay|Backdrop|Portal|Lightbox|__tests__\/|\/tests\/|\.test\.|\.spec\.)/i.test(fp)) return true;
			if (/\binset-0\b/.test(line)) return true;
			if (/(?:sm|md|lg|xl):bottom-|max-(?:sm|md):bottom-(?:16|20|24|\[)/.test(line)) return true;
			return false;
		},
		severity: "HIGH",
		title: "Плавающий `fixed bottom-0..6` в экранном компоненте перекрывается `MobileTabBar` на `390x844`",
		message:
			"ГДЕ ВРЕД: кнопка/панель с `fixed bottom-4` уходит ровно под нижний `MobileTabBar` (`~72px + safe-area`) на телефоне `390x844` (прецедент: кнопка «+ Запустить цикл стерилизации»)!\n" +
			"       КАК ЧИНИТЬ: ставь `bottom-20 md:bottom-6` (или `bottom-[calc(4.75rem+env(safe-area-inset-bottom))] md:bottom-6`) либо переноси CTA внутрь `BottomSheetSurface`.",
		gateKey: "UI_XRAY_LAYOUT",
	},
	{
		rule: "ANTI_BLIND_NATIVE_INPUT_MONTH",
		regex: /<input\b[^>]*\btype\s*=\s*(?:\{\s*)?["']month["']/i,
		onlyExt: /\.(?:tsx|jsx)$/,
		skipIfLine: (_line, ctx) => {
			const fp = ctx?.filePath || "";
			if (!/^apps\/web\/src\//.test(fp)) return true;
			if (/(?:__tests__\/|\/tests\/|\.test\.|\.spec\.)/.test(fp)) return true;
			return false;
		},
		severity: "HIGH",
		title: "Нативный `<input type=\"month\">` (рисует `December 2026` на EN-Chromium в русской CRM!)",
		message:
			"ГДЕ ВРЕД: системный `<input type=\"month\">` зависит от локали ОС/Chromium и рисует английский «December 2026» поверх русского интерфейса (поймано на живых PNG `2b433396`)!\n" +
			"       КАК ЧИНИТЬ: замени на `<DenteSelect>` со списком месяцев, отформатированным через `Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric', timeZone: clinicTimezone })`.",
		gateKey: "UI_COPY_AND_BUTTON_PURITY",
	},
	{
		rule: "ANTI_BLIND_API_UNREF_INTERVAL",
		regex: /\bsetInterval\s*\(/,
		onlyCode: true,
		onlyExt: /\.(?:[cm]?[jt]s)$/,
		skipIfLine: (line, ctx) => {
			const fp = ctx?.filePath || "";
			if (!/^apps\/api\/src\//.test(fp)) return true;
			if (/(?:__tests__\/|\/tests\/|\.test\.|\.spec\.)/.test(fp)) return true;
			if (/\.unref\s*\(/.test(line)) return true;
			const windowLines = ctx?.fileText && ctx?.lineNum
				? ctx.fileText.split("\n").slice(Math.max(0, ctx.lineNum - 1), ctx.lineNum + 7).join("\n")
				: (ctx?.hunkText || "");
			if (/\.unref\s*\(/.test(windowLines)) return true;
			return false;
		},
		severity: "HIGH",
		title: "Неосвобождаемый `setInterval(...)` без `.unref()` в `apps/api/src/**`",
		message:
			"ГДЕ ВРЕД: `setInterval(...)` без `.unref()` удерживает event loop Node.js открытым, вызывает зависание тестов и утечки таймеров при graceful shutdown на 4 ГБ ОЗУ!\n" +
			"       КАК ЧИНИТЬ: вызывай `timer.unref()` (или `setInterval(...).unref()`) и очищай интервал в `onClose` / `shutdown`.",
		gateKey: "TYPESCRIPT_COMPILER",
	},
	{
		rule: "ANTI_BLIND_ODONTOGRAM_STATIC_SVG_ID",
		regex: /(?:<(?:linearGradient|radialGradient|clipPath|mask|filter|pattern)\b[^>]*\bid\s*=\s*["'][A-Za-z0-9_-]+["']|\bid\s*=\s*["'](?:tooth|enamel|dentin|root|crown|pulp|implant|arch|gum|gingiva|shadow|grad|clip|mask|filter|spec|gloss|shine)[-_][A-Za-z0-9_-]+["']|["']url\(#[A-Za-z0-9_-]+\)["'])/,
		onlyExt: /\.(?:tsx|jsx)$/,
		skipIfLine: (line, ctx) => {
			const fp = ctx?.filePath || "";
			if (!/^apps\/web\/src\//.test(fp)) return true;
			if (/(?:__tests__\/|\/tests\/|\.test\.|\.spec\.)/.test(fp)) return true;
			if (!/(?:\/odontogram\/|(?:Tooth|Odontogram|DentalArch|TeethChart)[^/]*\.tsx$)/i.test(fp)) return true;
			if (/^\s*(?:\/\/|\/\*|\*)/.test(line)) return true;
			return false;
		},
		severity: "CRITICAL",
		title: "Статический SVG `id=\"...\"` / `url(#...)` без `idPrefix`/`useId()` в одонтограмме Wheeler 2.5D (Мандат 8ar/8as)",
		message:
			"ГДЕ ВРЕД: при одновременном монтировании двух одонтограмм/дуг статические SVG `#id` конфликтуют в DOM — **31 зуб визуально исчезает** (живой P0-инцидент в `PatientsView`)!\n" +
			"       КАК ЧИНИТЬ: генерируй уникальный префикс `const archUid = useId().replace(/:/g, \"\")` (`idPrefix`) и интерполируй ВСЕ `id={\`\${idPrefix}-...\`}` и `url(#\${idPrefix}-...)`.",
		gateKey: "UI_XRAY_LAYOUT",
	},
	{
		rule: "ANTI_BLIND_UUIDV7_PREFIX_SLICE",
		regex: /(?:(?:invoice|receipt|order|contract|act|check|doc|payment|bill|visit|patient)(?:Number|Num|No|Code)\s*[:=][^;\n]*\b(?:id|uuid|invoiceId|paymentId|orderId|visitId|patientId)\s*\.\s*(?:slice|substring|substr)\s*\(\s*0\s*,\s*[4-8]\s*\)|(?:СЧ|АКТ|ДОГ|ЧЕК|НАР|ЗТЛ|INV|DOC|ORD|PAY)-[^`\n]{0,40}\$\{[^}\n]*\b(?:id|uuid|invoiceId|paymentId|orderId|visitId|patientId)\s*\.\s*(?:slice|substring|substr)\s*\(\s*0\s*,\s*[4-8]\s*\))/i,
		onlyExt: TS_FILE_RE,
		skipIfLine: (line, ctx) => {
			if (/^\s*(?:\/\/|\/\*|\*)/.test(line)) return true;
			const fp = ctx?.filePath || "";
			if (/(?:__tests__\/|\/tests\/|\.test\.|\.spec\.|demoModeModules\/|\/demo\/)/i.test(fp)) return true;
			return false;
		},
		severity: "HIGH",
		title: "Обрезка префикса UUIDv7 `.slice(0, 4..8)` для номера счёта/документа (коллизия `СЧ-2026-01A000`!)",
		message:
			"ГДЕ ВРЕД: первые 8 hex-символов UUIDv7 — это общий timestamp! Два разных пациента получают ОДИНАКОВЫЙ номер счёта `СЧ-2026-01A000` (живой баг на PNG `1ec81014`)!\n" +
			"       КАК ЧИНИТЬ: используй серверный сквозной счётчик (sequence) либо случайный ХВОСТ UUID (`.slice(-8)`), но никогда не префикс `.slice(0, 6)`.",
		gateKey: "DICE_AUDIT",
	},
	{
		rule: "ANTI_BLIND_MATH_RANDOM_ID_OR_RECEIPT",
		regex: /(?:\b(?:invoice|receipt|order|contract|act|check|doc|ticket|barcode|serial|number|num|code|uid|uuid|ref|id|random_id|virtualId|workerId)[A-Za-z0-9_$]*\s*[:=][^;\n]{0,120}Math\.random\s*\(|\b[A-Za-z0-9_$]*(?:Id|ID|_id)\s*[:=][^;\n]{0,120}Math\.random\s*\(|\.tmp_[^;\n]{0,80}Math\.random\s*\(|(?:СЧ|АКТ|ДОГ|ЧЕК|INV|DOC|ORD|REC|BC)-[^`\n]{0,60}Math\.random\s*\()/i,
		onlyExt: TS_FILE_RE,
		skipIfLine: (line, ctx) => {
			if (/^\s*(?:\/\/|\/\*|\*)/.test(line)) return true;
			const fp = ctx?.filePath || "";
			if (!/(?:^apps\/api\/src\/|^apps\/web\/src\/)/.test(fp)) return true;
			if (/(?:__tests__\/|\/tests\/|\.test\.|\.spec\.|demoModeModules\/|\/demo\/)/i.test(fp)) return true;
			if (/(?:jitter|backoff|delayMs|animation|particle|sparkle|confetti)/i.test(line)) return true;
			return false;
		},
		severity: "CRITICAL",
		title: "Небезопасный `Math.random()` в генерации ID / `workerId` / `random_id` / `.tmp_*` / номера чека",
		message:
			"ГДЕ ВРЕД: `Math.random()` даёт коллизии номеров счетов, чеков, `random_id`, `.tmp_*` и ID на конкурентных запросах и предсказуем криптографически!\n" +
			"       КАК ЧИНИТЬ: используй `crypto.randomUUID()` / `crypto.randomInt(...)` / `crypto.randomBytes(...)` / UUIDv7 или последовательный счётчик БД.",
		gateKey: "SECURITY_AND_MED_REDLINES",
	},
	{
		rule: "ANTI_BLIND_PHANTOM_ICD10_AND_DEV_URL",
		regex: /(?:(?:\|\||\?\?)\s*["'`](?:K02\.1|K04\.0)["'`]|https?:\/\/(?:127\.0\.0\.1|localhost):5173\b|(?<![А-Яа-яЁё])до\s+Бессрочно(?![а-яё]))/,
		onlyExt: TS_FILE_RE,
		skipIfLine: (line, ctx) => {
			const fp = ctx?.filePath || "";
			if (!/^apps\/web\/src\//.test(fp)) return true;
			if (/(?:demoModeModules\/|\/demo\/|__tests__\/|\/tests\/|\.test\.|\.spec\.)/i.test(fp)) return true;
			if (/^\s*(?:\/\/|\/\*|\*)/.test(line)) return true;
			if (/(?:127\.0\.0\.1|localhost):5173/.test(line) && !/^apps\/web\/src\/components\//.test(fp)) return true;
			return false;
		},
		severity: "HIGH",
		title: "Фантомный МКБ-10 фолбэк (`|| 'K02.1'` / `'K04.0'`), dev-URL `127.0.0.1:5173` или «до Бессрочно» в UI",
		message:
			"ГДЕ ВРЕД: фолбэк `|| 'K02.1'` подставляет пациенту выдуманный кариес, `http://127.0.0.1:5173/#booking` улетает пациентам в SMS/промо, а «до Бессрочно» ломает русский UI (поймано на 76 PNG `5f33410d`)!\n" +
			"       КАК ЧИНИТЬ: оставляй `\"\"` до выбора диагноза, читай публичный URL клиники из настроек и пиши «Бессрочно» без предлога «до».",
		gateKey: "MOCK_DEFAULTS",
	},
	{
		rule: "ANTI_BLIND_JS_SLICE_ELLIPSIS",
		regex: /\.slice\s*\(\s*0\s*,\s*\d+\s*\)\s*(?:\+\s*(?:["'`][^"'`\n]*(?:\.{3}|…))|\}\s*(?:\.{3}|…))/,
		onlyExt: /\.(?:tsx?|jsx?)$/,
		skipIfLine: (line, ctx) => {
			const fp = ctx?.filePath || "";
			if (!/^apps\/web\/src\//.test(fp)) return true;
			if (/(?:__tests__\/|\/tests\/|\.test\.|\.spec\.)/i.test(fp)) return true;
			if (/^\s*(?:\/\/|\/\*|\*|\{\s*\/\*[\s\S]*?\*\/\s*\})/.test(line)) return true;
			if (/SAFE HASH TRUNCATE:/i.test(line)) return true;
			// Allow honest middle-truncation (`hash.slice(0, 12)...hash.slice(-6)`)
			if (/\.slice\s*\(\s*0\s*,\s*\d+\s*\)[^\n]*\.slice\s*\(\s*-\d+\s*\)/.test(line)) return true;
			if (ctx?.fileText && ctx?.lineNum) {
				const prev = ctx.fileText.split("\n")[ctx.lineNum - 2] ?? "";
				if (/SAFE HASH TRUNCATE:/i.test(prev)) return true;
			}
			return false;
		},
		severity: "HIGH",
		title: "JS-обрезка текста `.slice(0, N) + \"...\" / \"…\"` вместо CSS/переноса или middle-truncate (ROT-044)",
		message:
			"ГДЕ ВРЕД: `.slice(0, N) + '…'` в JS режет аллергены, диагнозы, названия услуг и UUIDv7 без CSS-адаптации и полного текста (поймано на живых PNG `ROT-044`)!\n" +
			"       КАК ЧИНИТЬ: убери JS-обрезку и дай перенос строк (`break-words` / `line-clamp-2`). Для SHA-256 хэшей используй middle-truncate (`slice(0, 10)...slice(-6)`) либо явный комментарий `// SAFE HASH TRUNCATE:`.",
		gateKey: "UI_COPY_AND_BUTTON_PURITY",
	},
	{
		rule: "ANTI_BLIND_SANPIN_BRAND_AND_PHANTOM_ACTOR",
		regex: /(?:Смирнова\s+А\.В\.|Melag\s+Vacuklav|Euronda\s+E9|W&H\s+Lisa|Дезар-|Pozis\s+ХФ|100%\s+[Нн]орма|DENTE-CSO-|ЭЦП-ЦСО-|SN-E9N-2025-8841|Osstem\/Dentium|Osstem\s+TS\s+III|\bEstelite\b|\bFiltek\b|\bStraumann\b|\bFuji\s+IX\b|\bTwinky\s+Star\b|\bKetac(?:\s+Molar)?\b|\bOptiBond\s+FL\b|\bDamon\s+Q\b|Элайнеры\s+Spark|\bFissurit\s+FX\b|\bHelioseal\s+F\b|\bClinpro\s+Sealant\b|\bPulpotec\b|\bBiodentine\b|Ультракаин\s*Д-?С|Септанест|Убистезин|головк[аи]\s+Enhance)/,
		onlyExt: /\.(?:tsx?|jsx?|mjs)$/,
		skipIfLine: (line, ctx) => {
			const fp = ctx?.filePath || "";
			if (!/(?:^apps\/web\/src\/|^apps\/api\/src\/|^packages\/shared\/src\/)/.test(fp)) return true;
			if (/(?:__tests__\/|\/tests\/|\.test\.|\.spec\.|dentalSpeech.*\.ts$|dentalStyles.*\.ts$|dentalPrompt\.ts$)/i.test(fp)) return true;
			if (/^\s*(?:\/\/|\/\*|\*|\{\s*\/\*[\s\S]*?\*\/\s*\})/.test(line)) return true;
			// Ignore trailing single-line comments like `const ok = true; // [POR-06] Straumann`
			const withoutInlineComment = line.replace(/(?<!:)\/\/.*$/, "");
			const brandRe =
				/(?:Смирнова\s+А\.В\.|Melag\s+Vacuklav|Euronda\s+E9|W&H\s+Lisa|Дезар-|Pozis\s+ХФ|100%\s+[Нн]орма|DENTE-CSO-|ЭЦП-ЦСО-|SN-E9N-2025-8841|Osstem\/Dentium|Osstem\s+TS\s+III|\bEstelite\b|\bFiltek\b|\bStraumann\b|\bFuji\s+IX\b|\bTwinky\s+Star\b|\bKetac(?:\s+Molar)?\b|\bOptiBond\s+FL\b|\bDamon\s+Q\b|Элайнеры\s+Spark|\bFissurit\s+FX\b|\bHelioseal\s+F\b|\bClinpro\s+Sealant\b|\bPulpotec\b|\bBiodentine\b|Ультракаин\s*Д-?С|Септанест|Убистезин|головк[аи]\s+Enhance)/;
			if (!brandRe.test(withoutInlineComment)) return true;
			// Allow sanitization `.replace(/brand/gi, "neutral")` stripping legacy brands cleanly
			if (/\.replace\s*\(\s*\/[^/]+\/[gimsuy]*\s*,/.test(withoutInlineComment)) return true;
			// Legitimate implant passport manufacturer catalog (surgeon records actual placed implant system)
			if (/components\/implants\/implant(?:BrandTypes|CatalogData|ClinicalGeometry|TorqueSpecs)\.ts$/.test(fp)) {
				if (!/(?:Смирнова\s+А\.В\.|Melag\s+Vacuklav|Euronda\s+E9|W&H\s+Lisa|Дезар-|Pozis\s+ХФ|100%\s+[Нн]орма|DENTE-CSO-|ЭЦП-ЦСО-|SN-E9N-2025-8841|Osstem\/Dentium)/.test(withoutInlineComment)) {
					return true;
				}
			}
			// Exact Class A market-catalog / MDLP GTIN lookup files synced with check-copy-slop CLASS_A_BRAND_ALLOWLIST
			// (never widen to clinical/materials/**; phantom actors & SanPiN brands stay strictly blocked inside them).
			if (
				fp === "packages/shared/src/fiscal/markingValidation.ts" ||
				fp === "packages/shared/src/clinical/materials/implantAndBoneMaterialsData.ts"
			) {
				if (!/(?:Смирнова\s+А\.В\.|Melag\s+Vacuklav|Euronda\s+E9|W&H\s+Lisa|Дезар-|Pozis\s+ХФ|100%\s+[Нн]орма|DENTE-CSO-|ЭЦП-ЦСО-|SN-E9N-2025-8841|Osstem\/Dentium)/.test(withoutInlineComment)) {
					return true;
				}
			}
			return false;
		},
		severity: "CRITICAL",
		title: "Коммерческий бренд / фантом СанПиН / «100% Норма» / `Смирнова А.В.` в прод-коде (ROT-050/054/067)",
		message:
			"ГДЕ ВРЕД: в интерфейсе, схемах БД, пресетах и сидах запрещены выдуманный сотрудник «Смирнова А.В.», марки «Melag Vacuklav» / «Euronda E9» / «W&H Lisa» / «Дезар-» / «Pozis ХФ» / «Estelite» / «Filtek» / «Straumann» / «Osstem TS III» / «Osstem/Dentium» / «Fuji IX» / «Twinky Star» / «Ketac» / «OptiBond FL» / «Damon Q» / «Элайнеры Spark» / «Ультракаин Д-С» / «Септанест» / «Убистезин» / «головка Enhance», фейк-серийник `SN-E9N-2025-8841`, префиксы `DENTE-CSO-` / `ЭЦП-ЦСО-` и презумпция «100% Норма»!\n" +
			"       КАК ЧИНИТЬ: бери реальное ФИО/оборудование из профиля клиники, используй нейтральные названия («Автоклав», «Артикаин 4%», «Светоотверждаемый нанокомпозит», «Стерилизационная») и честный статус проверки.",
		gateKey: "MOCK_DEFAULTS",
	},
	{
		rule: "ANTI_BLIND_ZOD_BRAND_DEFAULT",
		regex: ZOD_BRAND_DEFAULT_RE,
		onlyExt: /\.(?:tsx?|jsx?|mjs)$/,
		skipIfLine: (line, ctx) => {
			const fp = ctx?.filePath || "";
			if (!/(?:^packages\/|^apps\/)/.test(fp)) return true;
			if (/(?:__tests__\/|\/tests\/|\.test\.|\.spec\.)/i.test(fp)) return true;
			if (/^\s*(?:\/\/|\/\*|\*)/.test(line)) return true;
			const withoutInlineComment = line.replace(/(?<!:)\/\/.*$/, "");
			if (/^\s*$/.test(withoutInlineComment)) return true;
			// On single-line hits, reject matches that live only in a trailing `//` comment;
			// on multiline `.default(\n  "brand"\n)` hunks, keep non-comment lines for flushContiguous.
			if (ZOD_BRAND_DEFAULT_RE.test(line)) return !ZOD_BRAND_DEFAULT_RE.test(withoutInlineComment);
			return false;
		},
		severity: "CRITICAL",
		title: "Коммерческий бренд в Zod `.default(\"...\")` (Мандат 8x/8ap / Guard-Hardener V19–V20)",
		message:
			"ГДЕ ВРЕД: схема Zod молча подставляет коммерческий бренд (например `Osstem`, `Straumann`, `Nobel`, `Dentium`, `E.max`/`E-max`, `Ультракаин Д-С`, `Fuji IX`, `Invisalign`) в пустой запрос/запись (прецеденты `v33dContracts.ts:66`, `dsdGeometry.ts:322`, `imagingSessionAndAnesthesiaSchemas.ts:919`)!\n" +
			"       КАК ЧИНИТЬ: убери бренд из `.default(...)` — сделай поле `.optional()` / `.nullable()` или задай нейтральное клиническое значение (без марки производителя).",
		gateKey: "MOCK_DEFAULTS",
	},
	{
		rule: "ANTI_BLIND_BALANCE_KOPECKS_SHADOWS_LEGACY",
		regex: /\bbalanceKopecks\s*(?:!=|!==)\s*null\s*\?[^:\n]+:\s*(?:\([^)\n]*\?\s*)?(?:parseKopecks|rublesToKopecks)\s*\([^)\n]*\.balance\b/,
		onlyCode: true,
		onlyExt: /\.(?:tsx?|jsx?)$/,
		skipIfLine: (_line, ctx) => {
			const fp = ctx?.filePath || "";
			if (!/(?:^apps\/api\/src\/|^apps\/web\/src\/)/.test(fp)) return true;
			if (/(?:__tests__\/|\/tests\/|\.test\.|\.spec\.)/i.test(fp)) return true;
			return false;
		},
		severity: "CRITICAL",
		title: "`balanceKopecks != null ? ... : parseKopecks(*.balance)` затеняет legacy-баланс (ROT-043 W2)",
		message:
			"ГДЕ ВРЕД: колонка `balance_kopecks` имеет `DEFAULT 0 NOT NULL`, поэтому тернарник `x.balanceKopecks != null ? x.balanceKopecks : parseKopecks(x.balance)` ВСЕГДА возвращает `0n` и молча сжигает legacy `balance` (например `3 500,50 ₽ → 0 ₽`, живые баги в `familyGroupWriteRoutes.ts:957`, `familyRefundOperation.ts:82`, `familyWalletFacade.ts:124`)!\n" +
			"       КАК ЧИНИТЬ: проверяй `BigInt(x.balanceKopecks) !== 0n || !x.balance || parseKopecks(x.balance) === 0` либо используй единый `resolveFamilyBalanceKopecks(family)`.",
		gateKey: "DICE_AUDIT",
	},
	{
		rule: "ANTI_BLIND_PHANTOM_804N_FALLBACK",
		regex: /(?:\|\||\?\?)\s*["'`][ABАВ]\d{2}\.\d{2,3}\.\d{3}(?:\.\d{3})?["'`]/i,
		onlyExt: /\.(?:tsx?|jsx?)$/,
		skipIfLine: (line, ctx) => {
			const fp = ctx?.filePath || "";
			if (!/(?:^apps\/web\/src\/|^apps\/api\/src\/)/.test(fp)) return true;
			if (/(?:__tests__\/|\/tests\/|\.test\.|\.spec\.|\/demo\/|\/sampleData\/)/i.test(fp)) return true;
			if (/^\s*(?:\/\/|\/\*|\*|\{\s*\/\*[\s\S]*?\*\/\s*\})/.test(line)) return true;
			if (/\bplaceholder\s*=/.test(line)) return true;
			return false;
		},
		severity: "HIGH",
		title: "Тихий фантомный фолбэк кода 804н (`|| \"A16.07.002\"` / `?? \"A16.07.001\"` — ROT-067)",
		message:
			"ГДЕ ВРЕД: подстановка выдуманного кода `A16.07.002` / `A16.07.001` при отсутствии кода услуги (прецедент `invoicesPrintHelpers.ts:152,229`) искажает счета, акты, чеки, возвраты и реестры ДМС!\n" +
			"       КАК ЧИНИТЬ: оставляй пустую строку `\"\"` / `\"—\"` или `null`, когда код услуги не задан в прейскуранте.",
		gateKey: "MOCK_DEFAULTS",
	},
	{
		rule: "ANTI_BLIND_RAW_HTML_DATE_INPUT",
		regex: /(?:<input\b[^>]*\btype\s*=\s*(?:\{\s*)?["']date["']|<DenteInput\b[^>]*\btype\s*=\s*(?:\{\s*)?["'](?:date|month)["'])/i,
		onlyExt: /\.(?:tsx|jsx)$/,
		skipIfLine: (line, ctx) => {
			const fp = ctx?.filePath || "";
			if (!/^apps\/web\/src\//.test(fp)) return true;
			if (/(?:DenteDateInput\.tsx$|__tests__\/|\/tests\/|\.test\.|\.spec\.)/i.test(fp)) return true;
			if (/^\s*(?:\/\/|\/\*|\*|\{\s*\/\*[\s\S]*?\*\/\s*\})/.test(line)) return true;
			return false;
		},
		severity: "HIGH",
		title: "Сырой `<input type=\"date\">` / `<DenteInput type=\"date|month\">` вместо `<DenteDateInput>` (ROT-050)",
		message:
			"ГДЕ ВРЕД: нативный date/month пикер зависит от локали браузера/ОС и рисует `mm/dd/yyyy` или `December 2026` поверх русской CRM!\n" +
			"       КАК ЧИНИТЬ: используй канонический `<DenteDateInput>` (или `<DenteSelect>` для месяцев) в часовом поясе `clinicTimezone`.",
		gateKey: "UI_COPY_AND_BUTTON_PURITY",
	},
	{
		rule: "ANTI_BLIND_STALE_WAREHOUSE_URL",
		regex: /\/api\/warehouse\//,
		onlyExt: /\.(?:tsx?|jsx?|mjs)$/,
		skipIfLine: (line, ctx) => {
			const fp = ctx?.filePath || "";
			if (!/(?:^apps\/api\/src\/tests\/|^apps\/web\/src\/)/.test(fp)) return true;
			if (/^\s*(?:\/\/|\/\*|\*)/.test(line)) return true;
			return false;
		},
		severity: "CRITICAL",
		title: "Устаревший URL `/api/warehouse/` (на сервере смонтирован ТОЛЬКО `/api/inventory`! — ROT-045)",
		message:
			"ГДЕ ВРЕД: `serverModules/routeRegistrar.ts:290` монтирует `inventoryRoutes` строго на `/api/inventory`. Новые запросы на `/api/warehouse/...` падают `404 Not Found` в бою!\n" +
			"       КАК ЧИНИТЬ: замени `/api/warehouse/` на канонический `/api/inventory/`.",
		gateKey: "ORPHAN_ROUTES",
	},
	{
		rule: "ANTI_BLIND_MODAL_HEIGHT_OVER_88DVH",
		regex: /(?:max-h-\[(?:9[0-9]|100)d?vh\]|max-height\s*:\s*(?:9[0-9]d?vh|calc\(\s*100d?vh\s*-\s*(?:[0-3]?\d)px\s*\)))/i,
		onlyExt: /\.(?:tsx?|jsx?|css)$/,
		skipIfLine: (line, ctx) => {
			const fp = ctx?.filePath || "";
			if (!/^apps\/web\/src\//.test(fp)) return true;
			if (/(?:__tests__\/|\/tests\/|\.test\.|\.spec\.)/i.test(fp)) return true;
			if (/^\s*(?:\/\/|\/\*|\*)/.test(line)) return true;
			// Allow full-screen viewport container in ResponsiveModalSurface size="full"
			if (/ResponsiveModalSurface\.tsx$/.test(fp) && /h-\[100dvh\]\s+max-h-\[100dvh\]/.test(line)) return true;
			// Allow mobile bottom-sheet <= 90dvh per mobile_hig.md §2.2
			if (/(?:BottomSheetSurface|DenteDrawer|DentaAssistantDrawer)/.test(fp) && /max-md:max-h-\[90dvh\]/.test(line)) return true;
			return false;
		},
		severity: "HIGH",
		title: "Высота модалки выше `88dvh` (`max-h-[90..100dvh]` / `calc(100vh - <40px)`) — ROT-048",
		message:
			"ГДЕ ВРЕД: модалки выше `88dvh` упираются в верхнюю/нижнюю кромку экрана и перекрываются `GlobalToast` / адресной строкой браузера (стандарт DENTE: `max-h-[88dvh]`, для mobile `BottomSheetSurface` допустимо `90dvh`).\n" +
			"       КАК ЧИНИТЬ: замени на `max-h-[88dvh]` (в CSS — `max-height: 88dvh;`).",
		gateKey: "UI_XRAY_LAYOUT",
	},
	{
		rule: "ANTI_BLIND_TOAST_AND_TERM_SLOP",
		regex: /(?:(?<![а-яё])успешно\s+(?:подготовлен|обновлены|заполнен|зафиксирована|проведен|проведён)(?:а|о|ы)?(?![а-яё])|(?<![а-яё])зеленая\s+зона(?![а-яё])|(?<![а-яё])мягк(?:ий|ого|ому|им|ом)\s+овердрафт[а-яё]*(?![а-яё])|(?<![а-яё])уважаем(?:ый|ая)\s*\(\s*(?:ая|ый)\s*\)|(?<![а-яё])с\s+уважением,\s*команда(?![а-яё])|(?<![а-яё])здоровье\s+каналов(?![а-яё])|\bAir-?Flow\b|<(?:button|DenteButton)\b[^>]*>[^<]{0,60}(?<![А-Яа-яЁё])ЭМК(?![А-Яа-яЁё]))/i,
		onlyExt: /\.(?:tsx?|jsx?)$/,
		skipIfLine: (line, ctx) => {
			const fp = ctx?.filePath || "";
			if (!/(?:^apps\/web\/src\/|^packages\/shared\/src\/|^apps\/website\/src\/)/.test(fp)) return true;
			if (/(?:__tests__\/|\/tests\/|\.test\.|\.spec\.|dentalSpeechPostProcessor|dentalStylesAndPhonetics)/i.test(fp)) return true;
			if (/^\s*(?:\/\/|\/\*|\*|\{\s*\/\*[\s\S]*?\*\/\s*\})/.test(line)) return true;
			return false;
		},
		severity: "HIGH",
		title: "ИИ-слоп тоста / бренд Air-Flow / «Уважаемый(ая)» / «Здоровье каналов» / «ЭМК» на кнопке (`dente-editorial-copy` / ROT-058)",
		message:
			"ГДЕ ВРЕД: фразы «успешно подготовлен/обновлены/заполнен/зафиксирована», «зеленая зона», «Мягкий овердрафт», «Уважаемый(ая)», «С уважением, Команда», «Здоровье каналов», бренд «Air-Flow» и «ЭМК» на кнопке нарушают живой клинический русский язык!\n" +
			"       КАК ЧИНИТЬ: пиши прямое действие без «успешно», «Зелёная зона», «Воздушно-абразивная чистка», «Здравствуйте, {Имя}», «Статус каналов», «Медкарта».",
		gateKey: "UI_COPY_AND_BUTTON_PURITY",
	},
];

export const FORBIDDEN_TEST_PATTERNS = [
	{
		rule: "ANTI_BLIND_TEST_SKIP",
		regex: /(?:\b(?:it|test|describe)\.(?:skip|only|todo|skipIf|runIf)\s*\(|\b(?:it|test|describe)\s*\([^,\n]+,\s*\{[^}\n]*\b(?:skip|todo|only)\b(?!\s*:\s*false\b))/,
		onlyCode: true,
		severity: "CRITICAL",
		title: "Подавление тестов через .skip(), .only(), .todo(), .skipIf(), .runIf() или опцию { skip / todo / only }",
		message: "Запрещено отключать тесты (.skip / .todo / .skipIf / .runIf / { skip: true }) или изолировать (.only / { only: true })! Чини причину падения теста, а не глуши его.",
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
		regex: /\b(?:t|ctx|context|tc|testCtx)\s*\.\s*(?:skip|todo)\s*\(/,
		onlyCode: true,
		severity: "CRITICAL",
		title: "Тихий пропуск теста через `t.skip()` / `ctx.skip()` / `t.todo()` (например `if (!db) return t.skip(...)`)",
		message:
			"ГДЕ ВРЕД: условный пропуск `if (!db) return t.skip(...)` или `t.todo(...)` превращает сломанную БД или неготовый тест в зелёный отчёт, скрывая регрессии!\n" +
			"       КАК ЧИНИТЬ: запускай тест против реальной локальной PG18 (`127.0.0.1:5432`) или явно падай с понятным сообщением о недостающем окружении.",
		gateKey: "UNIT_TESTS",
	},
	{
		rule: "ANTI_BLIND_STALE_WAREHOUSE_URL",
		regex: /\/api\/warehouse\//,
		rawLine: true,
		severity: "CRITICAL",
		title: "Устаревший URL `/api/warehouse/` в тесте (на сервере смонтирован ТОЛЬКО `/api/inventory`! — ROT-045)",
		message:
			"ГДЕ ВРЕД: `serverModules/routeRegistrar.ts:290` монтирует `inventoryRoutes` строго на `/api/inventory`. Новые запросы на `/api/warehouse/...` падают `404 Not Found`!\n" +
			"       КАК ЧИНИТЬ: замени `/api/warehouse/` на канонический `/api/inventory/`.",
		gateKey: "ORPHAN_ROUTES",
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
	let rawJoined = null;
	let codeLines = null;
	let codeJoined = null;

	for (const p of FORBIDDEN_DIFF_PATTERNS) {
		if (p.onlyExt && !p.onlyExt.test(file)) continue;
		// Fast-path: test the full block before invoking per-line skipIfLine checks.
		const preSubject = p.onlyCode
			? (codeJoined ?? (codeJoined = (codeLines ?? (codeLines = block.map((b) => codeOnly(b.code)))).join("\n")))
			: (rawJoined ?? (rawJoined = hunkText));
		if (!p.regex.test(preSubject)) continue;

		const filtered = p.skipIfLine
			? block.filter((b) => !shouldSkipRuleOnLine(p, b.code, { ...ctxForFile, hunkText, lineNum: b.lineNum }))
			: block;
		if (filtered.length <= 1) continue;
		const subject = !p.skipIfLine
			? preSubject
			: p.onlyCode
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

/**
 * Страж HTML-шаблонов печати (`<!DOCTYPE html>` с интерполяцией `${...}`):
 * если в добавляемом коде появляется печатный HTML-шаблон с динамической подстановкой `${...}`,
 * а в файле/хунке не импортируется и не используется `escapeHtml` / `sanitizePrintHtml` / `stripExecutablePrintScripts` —
 * это прямой риск Print XSS (Block 5).
 */
export function checkPrintHtmlTemplateSafety(diffText, io = {}) {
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
		if (!TS_FILE_RE.test(file) || isDocOrScriptFile(file) || isTestFile(file)) continue;

		const addedLines = [];
		const hunks = chunk.split(/(?=^@@ )/m).filter((h) => h.startsWith("@@ "));
		for (const hunk of hunks) {
			const hLines = hunk.split("\n");
			const hm = hLines[0]?.match(/\+(\d+)/);
			let lineNum = hm ? Number.parseInt(hm[1], 10) - 1 : 0;
			for (let i = 1; i < hLines.length; i++) {
				const raw = hLines[i] ?? "";
				if (raw.startsWith("+") && !raw.startsWith("+++")) {
					lineNum++;
					addedLines.push({ lineNum, code: raw.slice(1) });
				} else if (!raw.startsWith("-")) {
					lineNum++;
				}
			}
		}
		if (addedLines.length === 0) continue;
		const joinedAdded = addedLines.map((l) => l.code).join("\n");
		const doctypeIdx = joinedAdded.search(/<!DOCTYPE\s+html>/i);
		if (doctypeIdx === -1) continue;
		// Check whether template interpolation `${...}` appears in the added HTML block
		const afterDoctype = joinedAdded.slice(doctypeIdx);
		if (!/\$\{[^}\n]+\}/.test(afterDoctype)) continue;

		const fileText = readFileText(file) ?? "";
		const fullScope = `${fileText}\n${joinedAdded}`;
		if (/\b(?:escapeHtml|sanitizePrintHtml|stripExecutablePrintScripts)\b/.test(fullScope)) continue;

		const doctypeLine = addedLines.find((l) => /<!DOCTYPE\s+html>/i.test(l.code))?.lineNum ?? addedLines[0].lineNum;
		violations.push({
			file,
			lineNum: doctypeLine,
			pattern: {
				rule: "ANTI_BLIND_UNESCAPED_PRINT_HTML_TEMPLATE",
				severity: "CRITICAL",
				title: "Новый печатный HTML-шаблон `<!DOCTYPE html>` с интерполяцией `${...}` без импорта `escapeHtml`",
				message:
					"ГДЕ ВРЕД: вставка ФИО пациента, диагноза или названия услуги в `<!DOCTYPE html>...${value}...` без `escapeHtml` из `@dental/shared` открывает Print XSS и ломает верстку спецсимволами `<`/`&`!\n" +
					"       КАК ЧИНИТЬ: импортируй `escapeHtml` из `@dental/shared/src/utils/strings` (или `@dental/shared`) и экранируй каждое динамическое поле.",
				gateKey: "SECURITY_AND_MED_REDLINES",
			},
			codeSnippet: "<!DOCTYPE html> ... ${...} (no escapeHtml)",
		});
	}
	return violations;
}

function getJsxAttrStringValue(openingEl, attrName) {
	for (const p of openingEl.attributes.properties) {
		if (!ts.isJsxAttribute(p) || !ts.isIdentifier(p.name) || p.name.text !== attrName || !p.initializer) continue;
		if (ts.isStringLiteral(p.initializer)) return p.initializer.text;
		if (ts.isJsxExpression(p.initializer) && p.initializer.expression) {
			const ex = p.initializer.expression;
			if (ts.isStringLiteral(ex) || ts.isNoSubstitutionTemplateLiteral(ex)) return ex.text;
			if (ts.isTemplateExpression(ex)) {
				return [ex.head.text, ...ex.templateSpans.map((s) => s.literal.text)].join(" ");
			}
		}
	}
	return null;
}

/**
 * AST-страж JSX-контролов в диффе (Block 7 + L1 PNG `2b433396`):
 * 1) Длинные литеральные опции `label` (> 42 символов) внутри `<DenteSelect options={[...]} />`
 * 2) Голый мобильный `grid-cols-4..9` (без `sm:`/`md:`/`lg:`) с текстовым `<DenteButton>` внутри (сдавливает текст в «30 м...»)
 * 3) Многострочный `<DenteButton className="... truncate ...">` (где `<DenteButton` и `className` на разных строках)
 */
export function checkDenteSelectAndGridButtons(diffText) {
	const violations = [];
	if (!diffText) return violations;
	const MAX_SELECT_OPTION_LABEL_LEN = 42;
	const chunks = diffText.split(/(?=^diff --git )/m).filter((c) => c.startsWith("diff --git "));

	for (const chunk of chunks) {
		const header = chunk.match(/^diff --git a\/.+ b\/(.+)/);
		if (!header) continue;
		const file = header[1].trim().replace(/\\/g, "/");
		if (/^deleted file mode /m.test(chunk)) continue;
		if (!/\.(?:tsx|jsx)$/.test(file) || !/^apps\/web\/src\//.test(file) || isDocOrScriptFile(file) || isTestFile(file)) continue;
		if (/^apps\/web\/src\/components\/ui\//.test(file)) continue;

		const hunks = chunk.split(/(?=^@@ )/m).filter((h) => h.startsWith("@@ "));
		for (const hunk of hunks) {
			const hLines = hunk.split("\n");
			const hm = hLines[0]?.match(/\+(\d+)/);
			let lineNum = hm ? Number.parseInt(hm[1], 10) - 1 : 0;
			let block = [];

			const flushBlock = () => {
				if (block.length === 0) return;
				const joined = block.map((b) => b.code).join("\n");
				if (joined.includes("<DenteSelect") || joined.includes("<DenteButton") || joined.includes("grid-cols-")) {
					const wrapped = `const __uiGuard = (<>\n${joined}\n</>);`;
					const scriptKind = file.endsWith(".jsx") ? ts.ScriptKind.JSX : ts.ScriptKind.TSX;
					const sf = ts.createSourceFile(file, wrapped, ts.ScriptTarget.Latest, true, scriptKind);
					const baseLine = block[0].lineNum;
					const exactLineOf = (node) => Math.max(baseLine, baseLine + sf.getLineAndCharacterOfPosition(node.getStart(sf)).line - 1);

					const visit = (node) => {
						// 1. <DenteSelect options={[{ label: "very long..." }]} />
						if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
							const tag = node.tagName.getText(sf);
							if (tag === "DenteSelect") {
								for (const p of node.attributes.properties) {
									if (!ts.isJsxAttribute(p) || !ts.isIdentifier(p.name) || p.name.text !== "options") continue;
									if (!p.initializer || !ts.isJsxExpression(p.initializer) || !p.initializer.expression) continue;
									const scanOpts = (optNode) => {
										if (ts.isPropertyAssignment(optNode)) {
											const keyName = optNode.name.getText(sf).replace(/^["']|["']$/g, "");
											if (keyName === "label" && (ts.isStringLiteral(optNode.initializer) || ts.isNoSubstitutionTemplateLiteral(optNode.initializer))) {
												const text = optNode.initializer.text.trim();
												if (text.length > MAX_SELECT_OPTION_LABEL_LEN) {
													violations.push({
														file,
														lineNum: exactLineOf(optNode),
														pattern: {
															rule: "ANTI_BLIND_DENTE_SELECT_LONG_OPTION",
															severity: "HIGH",
															title: `Слишком длинная опция \`<DenteSelect>\` (${text.length} > ${MAX_SELECT_OPTION_LABEL_LEN} симв.)`,
															message:
																`ГДЕ ВРЕД: опция "${text.slice(0, 48)}..." (${text.length} симв.) обрезается многоточием в селекте на ПК и мобильных (поймано на живых PNG \`2b433396\`)!\n` +
																`       КАК ЧИНИТЬ: уложи \`label\` в <= ${MAX_SELECT_OPTION_LABEL_LEN} символов (подробности вынеси в \`description\` / подсказку под полем).`,
															gateKey: "UI_COPY_AND_BUTTON_PURITY",
														},
														codeSnippet: `label: "${text.slice(0, 60)}"`,
													});
												}
											}
										}
										ts.forEachChild(optNode, scanOpts);
									};
									scanOpts(p.initializer.expression);
								}
							}

							// 3. Multiline <DenteButton className="... truncate ...">
							if (tag === "DenteButton") {
								const cls = getJsxAttrStringValue(node, "className");
								if (cls && /\btruncate\b/.test(cls)) {
									const startL = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line;
									const endL = sf.getLineAndCharacterOfPosition(node.getEnd()).line;
									// Only emit here if multiline (single-line is already caught by FORBIDDEN_DIFF_PATTERNS)
									if (endL > startL) {
										violations.push({
											file,
											lineNum: exactLineOf(node),
											pattern: {
												rule: "ANTI_BLIND_BUTTON_CHIP_TRUNCATE",
												severity: "HIGH",
												title: "Обрезка `truncate` (`...`) на многострочном `<DenteButton>` (Ось 1 UI)",
												message:
													"ГДЕ ВРЕД: `truncate` на `<DenteButton>` обрезает подпись кнопки многоточием!\n" +
													"       КАК ЧИНИТЬ: сократи текст кнопки по смыслу и убери `truncate`.",
												gateKey: "BUTTON_STYLES",
											},
											codeSnippet: `<DenteButton className="${cls.slice(0, 60)}" />`,
										});
									}
								}
							}
						}

						// 2. Bare mobile `grid-cols-4..9` containing text <DenteButton>
						if (ts.isJsxElement(node)) {
							const cls = getJsxAttrStringValue(node.openingElement, "className");
							if (cls && /(?:^|\s)grid-cols-(?:[4-9]|1[0-2])(?:\s|$)/.test(cls)) {
								let crushedBtn = null;
								const findTextBtn = (child) => {
									if (crushedBtn) return;
									if (ts.isJsxElement(child) && child.openingElement.tagName.getText(sf) === "DenteButton") {
										const hasText = child.children.some((c) => ts.isJsxText(c) && c.text.trim().length >= 3);
										if (hasText) {
											crushedBtn = child;
											return;
										}
									}
									ts.forEachChild(child, findTextBtn);
								};
								for (const ch of node.children) findTextBtn(ch);
								if (crushedBtn) {
									violations.push({
										file,
										lineNum: exactLineOf(node.openingElement),
										pattern: {
											rule: "ANTI_BLIND_MOBILE_GRID_BUTTON_CRUSH",
											severity: "HIGH",
											title: "Текстовый `<DenteButton>` внутри неадаптивной сетки `grid-cols-4..12` (сдавливает текст на мобильном!)",
											message:
												"ГДЕ ВРЕД: голый `grid-cols-4` / `grid-cols-6` без мобильного брейкпоинта (`grid-cols-2 sm:grid-cols-4`) сдавливает текстовые `<DenteButton>` в обрубки «30 м...» (поймано на живых PNG `2b433396`)!\n" +
												"       КАК ЧИНИТЬ: ставь `grid-cols-2 sm:grid-cols-4` либо `flex flex-wrap gap-2`.",
											gateKey: "UI_XRAY_LAYOUT",
										},
										codeSnippet: `className="${cls.slice(0, 60)}" + <DenteButton>`,
									});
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

const LIGHT_CREAM_BG_RE = /#(?:faf7f1|fdfbf7|fffaf0|f8f5ef|fbfefd|fffdf9|fff8ef)\b/i;

/**
 * Страж захардкоженных светлых кремовых фонов в `apps/web/src/**\/*.css` (ROT-048/053):
 * - игнорирует `layers/01-tokens.css`, комментарии и безопасные fallback внутри `var(--token, #hex)`
 * - проверяет наличие парного dark-mode override (`[data-theme="dark"]` / `.dark`) для ТОГО ЖЕ селектора в файле!
 */
export function checkHardcodedLightBgCss(diffText, io = {}) {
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
		if (!/^apps\/web\/src\/.+\.css$/.test(file) || /(?:^|\/)01-tokens\.css$/.test(file) || isDocOrScriptFile(file)) continue;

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

		// Collect all dark-mode selector blocks in the same file
		const darkSelectors = [];
		const blockRe = /([^{}]+)\{([^{}]*)\}/g;
		let bm;
		while ((bm = blockRe.exec(cleanCss)) !== null) {
			const sel = bm[1].trim();
			if (/\[data-theme=["']dark["']\]|\.dark\b/.test(sel)) {
				darkSelectors.push(sel.replace(/\s+/g, " "));
			}
		}

		blockRe.lastIndex = 0;
		while ((bm = blockRe.exec(cleanCss)) !== null) {
			const rawSel = bm[1].trim();
			if (/\[data-theme=["']dark["']\]|\.dark\b/.test(rawSel)) continue;
			const bodyStart = bm.index + bm[1].length + 1;
			const bodyPart = bm[2];
			const bodyLines = bodyPart.split("\n");
			const startLine = cleanCss.slice(0, bodyStart).split("\n").length;

			for (let li = 0; li < bodyLines.length; li++) {
				const bLine = bodyLines[li] ?? "";
				const absLine = startLine + li;
				if (fileText && !addedLines.has(absLine)) continue;
				if (!LIGHT_CREAM_BG_RE.test(bLine)) continue;
				if (/var\(\s*--[^)]*#(?:faf7f1|fdfbf7|fffaf0|f8f5ef|fbfefd|fffdf9|fff8ef)/i.test(bLine)) continue;

				const leafTokens = rawSel
					.split(",")
					.map((s) => s.trim().split(/[\s>+~]+/).pop() ?? "")
					.filter((t) => /^[.#][A-Za-z0-9_-]+/.test(t));
				const hasMatchingDark =
					leafTokens.length > 0 &&
					leafTokens.every((tok) => darkSelectors.some((ds) => ds.includes(tok)));
				if (hasMatchingDark) continue;

				violations.push({
					file,
					lineNum: fileText ? absLine : ([...addedLines.keys()][0] ?? 1),
					pattern: {
						rule: "ANTI_BLIND_HARDCODED_LIGHT_BG_CSS",
						severity: "HIGH",
						title: "Светлый кремовый фон `#faf7f1/#fff8ef/#fbfefd` в CSS без dark-mode override (ROT-048/053)",
						message:
							`ЧТО СЛОМАНО: селектор \`${rawSel.replace(/\s+/g, " ").slice(0, 70)}\` задаёт жёсткий светлый фон без парного \`[data-theme="dark"]\` / \`.dark\` override — в Dark Mode появляется слепящее кремовое пятно!\n` +
							`       КАК ПОЧИНИТЬ: замени цвет на \`var(--paper)\` / \`var(--paper-soft)\` либо добавь парный \`[data-theme="dark"]\` override для того же селектора.`,
						gateKey: "CSS_TOKENS",
					},
					codeSnippet: `${rawSel.replace(/\s+/g, " ").slice(0, 45)} { ${bLine.trim()} }`,
				});
			}
		}
	}
	return violations;
}

const MOBILE_HIDDEN_CLASS_RE =
	/(?:!hidden\s+(?:sm|md|lg):!(?:block|inline-flex|flex)|(?<!\S)hidden\s+(?:sm|md|lg):(?:block|inline-flex|flex)(?!\S))/;

/**
 * AST-страж скрытых на мобильных (`<=768px`) критических контролов (ROT-048/053):
 * проверяет `<button>`, `<DenteButton>`, `<a>` и элементы с `onClick`/`data-testid` в
 * `apps/web/src/components/**\/*.{tsx,jsx}` — иконки и подписи без обработчиков не трогает!
 */
export function checkMobileHiddenCriticalControls(diffText, io = {}) {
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
		if (!/^apps\/web\/src\/components\/.+\.(?:tsx|jsx)$/.test(file) || isDocOrScriptFile(file) || isTestFile(file)) continue;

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
		const addedJoined = [...addedLines.values()].join("\n");
		if (!MOBILE_HIDDEN_CLASS_RE.test(addedJoined)) continue;

		const fileText = readFileText(file);
		const wrapped = fileText ?? `const __mhc = (<>\n${addedJoined}\n</>);`;
		const baseOffset = fileText ? 0 : 1;
		const sf = ts.createSourceFile(file, wrapped, ts.ScriptTarget.Latest, true, scriptKindForPath(file));
		const srcLines = wrapped.split(/\r?\n/);

		const visit = (node) => {
			if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
				const tag = node.tagName.getText(sf);
				const isBtnTag = tag === "DenteButton" || tag === "button" || tag === "a";
				let clsText = "";
				let isConditionalCls = false;
				let hasCriticalAttr = false;
				for (const prop of node.attributes.properties) {
					if (!ts.isJsxAttribute(prop) || !ts.isIdentifier(prop.name)) continue;
					const nm = prop.name.text;
					if (nm === "onClick" || nm === "data-testid") hasCriticalAttr = true;
					if (nm === "className" && prop.initializer) {
						clsText = prop.initializer.getText(sf);
						if (ts.isJsxExpression(prop.initializer) && prop.initializer.expression) {
							let ex = prop.initializer.expression;
							if (ts.isTemplateExpression(ex)) {
								isConditionalCls = ex.templateSpans.some((sp) => ts.isConditionalExpression(sp.expression));
							} else if (ts.isConditionalExpression(ex)) {
								isConditionalCls = true;
							}
						}
					}
				}
				if ((isBtnTag || hasCriticalAttr) && !isConditionalCls && MOBILE_HIDDEN_CLASS_RE.test(clsText)) {
					const rawLine = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
					const mappedLine = fileText ? rawLine : ([...addedLines.keys()][0] ?? 1) + Math.max(0, rawLine - 1 - baseOffset);
					if (!fileText || addedLines.has(mappedLine)) {
						const win = srcLines.slice(Math.max(0, rawLine - 4), Math.min(srcLines.length, rawLine + 1)).join("\n");
						if (!/MOBILE ALTERNATIVE:/i.test(win)) {
							violations.push({
								file,
								lineNum: mappedLine,
								pattern: {
									rule: "ANTI_BLIND_MOBILE_HIDDEN_CRITICAL_CONTROL",
									severity: "HIGH",
									title: `Скрытый на мобильном критический контрол \`<${tag}>\` (\`hidden sm/md/lg:*\`) — ROT-048/053`,
									message:
										`ЧТО СЛОМАНО: \`<${tag}>\` скрыт на \`<=768px\` (\`${clsText.slice(0, 60)}\`) без \`// MOBILE ALTERNATIVE:\` — функция (скидка, пакеты, подпись) исчезает со смартфона!\n` +
										`       КАК ЧИНИТЬ: добавь мобильный вход (меню «Ещё» / нижняя шторка / отдельный таб) и явно отметь комментарием \`// MOBILE ALTERNATIVE: <где доступно>\`.`,
									gateKey: "UI_XRAY_LAYOUT",
								},
								codeSnippet: `<${tag} className=${clsText.slice(0, 70)}>`,
							});
						}
					}
				}
			}
			ts.forEachChild(node, visit);
		};
		visit(sf);
	}
	return violations;
}

/**
 * AST-страж нестабильных зависимостей `useEffect`/`useCallback` (`auth` и `initial* ?? []`),
 * вызывающих цикличные рефетч-штормы `162× HTTP 429` (ROT-050/051).
 */
export function checkUnstableAuthEffectDeps(diffText, io = {}) {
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
		if (!/^apps\/web\/src\/.+\.(?:tsx?|jsx?)$/.test(file) || isDocOrScriptFile(file) || isTestFile(file)) continue;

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
		const addedJoined = [...addedLines.values()].join("\n");
		if (!/\b(?:auth|initial[A-Z]\w*)\b/.test(addedJoined)) continue;

		const fileText = readFileText(file);
		const scanText = fileText ?? addedJoined;
		const sf = ts.createSourceFile(file, scanText, ts.ScriptTarget.Latest, true, scriptKindForPath(file));

		const unstableInitialVars = new Set();
		const collectUnstableVars = (n) => {
			if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
				const initText = n.initializer.getText(sf);
				if (/\binitial[A-Z]\w*\s*\?\?\s*\[\s*\]/.test(initText) && !/\buse(?:State|Memo|Ref)\b/.test(initText)) {
					unstableInitialVars.add(n.name.text);
				}
			}
			if (
				ts.isParameter(n) &&
				ts.isIdentifier(n.name) &&
				/^initial[A-Z]/.test(n.name.text) &&
				n.initializer &&
				ts.isArrayLiteralExpression(n.initializer) &&
				n.initializer.elements.length === 0
			) {
				unstableInitialVars.add(n.name.text);
			}
			ts.forEachChild(n, collectUnstableVars);
		};
		collectUnstableVars(sf);

		const visit = (n) => {
			if (
				ts.isCallExpression(n) &&
				ts.isIdentifier(n.expression) &&
				(n.expression.text === "useEffect" || n.expression.text === "useCallback") &&
				n.arguments.length >= 2 &&
				ts.isArrayLiteralExpression(n.arguments[1])
			) {
				const deps = n.arguments[1];
				for (const el of deps.elements) {
					const isBareAuth = ts.isIdentifier(el) && el.text === "auth";
					const isUnstableInitVar = ts.isIdentifier(el) && unstableInitialVars.has(el.text);
					const isInlineEmptyFallback =
						ts.isBinaryExpression(el) &&
						el.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken &&
						ts.isArrayLiteralExpression(el.right) &&
						el.right.elements.length === 0 &&
						/^initial[A-Z]/.test(el.left.getText(sf));
					if (!isBareAuth && !isUnstableInitVar && !isInlineEmptyFallback) continue;

					const rawLine = sf.getLineAndCharacterOfPosition(el.getStart(sf)).line + 1;
					const mappedLine = fileText ? rawLine : ([...addedLines.keys()][0] ?? 1) + rawLine - 1;
					if (fileText && !addedLines.has(mappedLine)) continue;

					violations.push({
						file,
						lineNum: mappedLine,
						pattern: {
							rule: "ANTI_BLIND_UNSTABLE_AUTH_EFFECT_DEP",
							severity: "CRITICAL",
							title: `Нестабильная зависимость \`${el.getText(sf)}\` в \`${n.expression.text}\` (риск 429-шторма! — ROT-050/051)`,
							message:
								`ЧТО СЛОМАНО: передача голого объекта \`auth\` или \`initial* ?? []\` в массив зависимостей \`${n.expression.text}\` создаёт бесконечный цикл рефетчей (\`162× HTTP 429\`, прецедент \`useRecallHubState.ts:111\`)!\n` +
								`       КАК ЧИНИТЬ: выноси примитивы (\`auth.token\`, \`auth.organizationId\`) либо стабильную константу \`const EMPTY: T[] = []\` / \`useMemo\`.`,
							gateKey: "REACT_HOOKS",
						},
						codeSnippet: `${n.expression.text}(..., [..., ${el.getText(sf)}, ...])`,
					});
				}
			}
			ts.forEachChild(n, visit);
		};
		visit(sf);
	}
	return violations;
}

/**
 * Сторож от регрессии `formatPatientInitials` (ROT-051): не даёт снова вырезать `/\p{L}/gu` фильтр,
 * из-за которого телефоны превращаются в аватар `"+("`.
 */
export function checkFormatPatientInitialsGuard(diffText, io = {}) {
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
		if (!/patientUiFormatters\.ts$/.test(file) && !chunk.includes("formatPatientInitials")) continue;
		if (isTestFile(file) || isDocOrScriptFile(file)) continue;
		const fileText = readFileText(file) ?? chunk;
		const match = /function\s+formatPatientInitials\s*\([^)]*\)[^{]*\{([\s\S]{0,900}?\n\})/.exec(fileText);
		if (!match) continue;
		const fnBody = match[1] ?? "";
		if (!/\\p\{L\}/.test(fnBody)) {
			violations.push({
				file,
				lineNum: 1,
				pattern: {
					rule: "ANTI_BLIND_INITIALS_NO_LETTER_FILTER",
					severity: "HIGH",
					title: "`formatPatientInitials` без Unicode-фильтра букв `/\\p{L}/gu` (риск аватара `\"+(\"` — ROT-051)",
					message:
						"ЧТО СЛОМАНО: без фильтра `/\\p{L}/gu` телефон `+7 (999) ...` превращается в аватар `\"+(\"`!\n" +
						"       КАК ЧИНИТЬ: сохрани нормализацию `(part.match(/\\p{L}/gu) ?? []).join(\"\")` и возвращай `\"??\"` для строк без букв.",
					gateKey: "UI_COPY_AND_BUTTON_PURITY",
				},
				codeSnippet: "function formatPatientInitials(...) without /\\p{L}/gu",
			});
		}
	}
	return violations;
}

/**
 * AST-страж `double-opacity` на отключаемых контролах (L1 `e2c60476`):
 * ловит `opacity-40/50/60` на родителе + `disabled:opacity-*` на самом контроле или вложенном
 * `<DenteSwitch>`/`<button>` (`0.60 * 0.45 = 0.27` — тумблер становится почти невидимым!).
 */
export function checkDoubleOpacityControls(diffText) {
	const violations = [];
	if (!diffText) return violations;
	const LOW_PARENT_OPACITY_RE = /(?<![:\w-])opacity-(?:[1-6]0|\[0?\.[1-6]\d*\])(?![\w-])/;
	const DISABLED_OPACITY_RE = /\b(?:disabled|aria-disabled):opacity-(?:[1-7]0|45|55|65|\[0?\.[1-7]\d*\])/;
	const chunks = diffText.split(/(?=^diff --git )/m).filter((c) => c.startsWith("diff --git "));
	for (const chunk of chunks) {
		const header = chunk.match(/^diff --git a\/.+ b\/(.+)/);
		if (!header) continue;
		const file = header[1].trim().replace(/\\/g, "/");
		if (/^deleted file mode /m.test(chunk)) continue;
		if (!/^apps\/web\/src\/.+\.(?:tsx|jsx)$/.test(file) || isDocOrScriptFile(file) || isTestFile(file)) continue;

		const hunks = chunk.split(/(?=^@@ )/m).filter((h) => h.startsWith("@@ "));
		for (const hunk of hunks) {
			const hLines = hunk.split("\n");
			const hm = hLines[0]?.match(/\+(\d+)/);
			let lineNum = hm ? Number.parseInt(hm[1], 10) - 1 : 0;
			let block = [];
			const flush = () => {
				if (block.length === 0) return;
				const joined = block.map((b) => b.code).join("\n");
				if (LOW_PARENT_OPACITY_RE.test(joined) && (DISABLED_OPACITY_RE.test(joined) || /<DenteSwitch\b/.test(joined))) {
					const wrapped = `const __op = (<>\n${joined}\n</>);`;
					const sf = ts.createSourceFile(file, wrapped, ts.ScriptTarget.Latest, true, scriptKindForPath(file));
					const baseLine = block[0].lineNum;
					const lineOfNode = (n) => Math.max(baseLine, baseLine + sf.getLineAndCharacterOfPosition(n.getStart(sf)).line - 1);
					const inspect = (n, hasLowParentOpacity) => {
						if (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n)) {
							const op = ts.isJsxElement(n) ? n.openingElement : n;
							const tag = op.tagName.getText(sf);
							const cls = getJsxAttrStringValue(op, "className") ?? "";
							const ownLow = LOW_PARENT_OPACITY_RE.test(cls);
							const ownDisabledOp = DISABLED_OPACITY_RE.test(cls);
							if (ownLow && ownDisabledOp) {
								violations.push({
									file,
									lineNum: lineOfNode(op),
									pattern: {
										rule: "ANTI_BLIND_DOUBLE_OPACITY_CONTROL",
										severity: "HIGH",
										title: `Двойная прозрачность \`opacity-<=60\` + \`disabled:opacity-*\` на \`<${tag}>\` (L1 \`e2c60476\`)`,
										message:
											"ГДЕ ВРЕД: перемножение `opacity-60` × `disabled:opacity-45` даёт `0.27` — тумблер или кнопка почти исчезают в Light/Dark Mode!\n" +
											"       КАК ЧИНИТЬ: убери `opacity-*` с обёртки и задавай прозрачность или приглушённые токены (`--ink-muted`) в одном месте.",
										gateKey: "UI_XRAY_LAYOUT",
									},
									codeSnippet: `<${tag} className="${cls.slice(0, 70)}">`,
								});
							} else if (hasLowParentOpacity && (ownDisabledOp || tag === "DenteSwitch")) {
								violations.push({
									file,
									lineNum: lineOfNode(op),
									pattern: {
										rule: "ANTI_BLIND_DOUBLE_OPACITY_CONTROL",
										severity: "HIGH",
										title: `Двойная прозрачность: родитель \`opacity-<=60\` поверх \`<${tag}>\` (L1 \`e2c60476\`)`,
										message:
											"ГДЕ ВРЕД: `opacity-60` на родителе перемножается с disabled-стилем `DenteSwitch` / кнопки (`~0.27`), делая контрол нечитаемым!\n" +
											"       КАК ЧИНИТЬ: сними `opacity-*` с контейнера — `DenteSwitch` сам приглушает подпись и ползунок.",
										gateKey: "UI_XRAY_LAYOUT",
									},
									codeSnippet: `<parent opacity-<=60> -> <${tag}>`,
								});
							}
							if (ts.isJsxElement(n)) {
								for (const ch of n.children) inspect(ch, hasLowParentOpacity || ownLow);
							}
							return;
						}
						ts.forEachChild(n, (c) => inspect(c, hasLowParentOpacity));
					};
					inspect(sf, false);
				}
				block = [];
			};
			for (let i = 1; i < hLines.length; i++) {
				const raw = hLines[i] ?? "";
				if (raw.startsWith("+") && !raw.startsWith("+++")) {
					lineNum++;
					block.push({ lineNum, code: raw.slice(1) });
				} else {
					flush();
					if (!raw.startsWith("-")) lineNum++;
				}
			}
			flush();
		}
	}
	return violations;
}

/**
 * AST-страж приоритета ключей envelope при разборе ответов API (L1 `useInvoicesQuery.ts:57-67`):
 * запрещает проверять `payload.items` РАНЬШЕ доменного массива (`invoices`, `patients`, `appointments`,
 * `payments`, `orders`, `visits`, `tasks`, `data`).
 */
export function checkEnvelopeItemsPrecedence(diffText, io = {}) {
	const violations = [];
	if (!diffText) return violations;
	const DOMAIN_KEYS = new Set(["invoices", "patients", "appointments", "payments", "orders", "visits", "tasks", "records", "data"]);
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
		if (!/^apps\/web\/src\/.+\.(?:tsx?|jsx?)$/.test(file) || isDocOrScriptFile(file) || isTestFile(file)) continue;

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
				} else if (!raw.startsWith("-")) lineNum++;
			}
		}
		if (addedLines.size === 0 || ![...addedLines.values()].join("\n").includes(".items")) continue;

		const fileText = readFileText(file);
		const scanText = fileText ?? [...addedLines.values()].join("\n");
		const sf = ts.createSourceFile(file, scanText, ts.ScriptTarget.Latest, true, scriptKindForPath(file));
		const getArrCheckedProp = (ifStmt) => {
			let found = null;
			const walkCond = (n) => {
				if (found) return;
				if (
					ts.isCallExpression(n) &&
					ts.isPropertyAccessExpression(n.expression) &&
					n.expression.expression.getText(sf) === "Array" &&
					n.expression.name.text === "isArray" &&
					n.arguments.length === 1 &&
					ts.isPropertyAccessExpression(n.arguments[0])
				) {
					found = n.arguments[0].name.text;
					return;
				}
				ts.forEachChild(n, walkCond);
			};
			walkCond(ifStmt.expression);
			return found;
		};
		const visitBlock = (n) => {
			if (ts.isBlock(n)) {
				let itemsLine = null;
				for (const stmt of n.statements) {
					if (!ts.isIfStatement(stmt)) continue;
					const prop = getArrCheckedProp(stmt);
					if (prop === "items" && itemsLine === null) {
						itemsLine = sf.getLineAndCharacterOfPosition(stmt.getStart(sf)).line + 1;
					} else if (prop && DOMAIN_KEYS.has(prop) && itemsLine !== null) {
						const mappedItemsLine = fileText ? itemsLine : ([...addedLines.keys()][0] ?? 1) + itemsLine - 1;
						if (!fileText || addedLines.has(mappedItemsLine)) {
							violations.push({
								file,
								lineNum: mappedItemsLine,
								pattern: {
									rule: "ANTI_BLIND_ENVELOPE_ITEMS_PRECEDENCE",
									severity: "CRITICAL",
									title: `\`payload.items\` проверяется раньше \`payload.${prop}\` (риск подмены списка! — L1 \`useInvoicesQuery.ts\`)`,
									message:
										`ГДЕ ВРЕД: в ответе API \`payload.items\` может оказаться вложенным массивом позиций, подменяя список \`${prop}\` (живой баг \`useInvoicesQuery.ts:57-67\`)!\n` +
										`       КАК ЧИНИТЬ: сначала проверяй явный доменный ключ (\`payload.${prop}\`), затем \`payload.data\`, и лишь в последнюю очередь \`payload.items\`.`,
									gateKey: "FETCH_AND_IO_BOUNDARIES",
								},
								codeSnippet: `Array.isArray(x.items) before Array.isArray(x.${prop})`,
							});
						}
						break;
					}
				}
			}
			ts.forEachChild(n, visitBlock);
		};
		visitBlock(sf);
	}
	return violations;
}

/**
 * Страж `flex-col` + `max-h-*` + `overflow-y-auto` без `shrink-0` на детях (P0 `d603798f`, `b5_shift_pc_light.png`):
 * - CSS: правило с `flex-direction: column` + `max-height:` + `overflow-y: auto|scroll` должно задавать `flex-shrink: 0` детям.
 * - TSX: `<div className="flex flex-col max-h-... overflow-y-auto">` с дочерними элементами без `shrink-0`.
 */
export function checkFlexScrollChildrenShrink(diffText, io = {}) {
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
		if (!/^apps\/web\/src\//.test(file) || isDocOrScriptFile(file) || isTestFile(file)) continue;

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
				} else if (!raw.startsWith("-")) lineNum++;
			}
		}
		if (addedLines.size === 0) continue;

		if (file.endsWith(".css")) {
			const fileText = readFileText(file);
			const scanText = fileText ?? [...addedLines.values()].join("\n");
			const cleanCss = scanText.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
			const hasChildShrinkZero = /flex-shrink\s*:\s*0\b|flex\s*:\s*0\s+0\b/.test(cleanCss);
			if (hasChildShrinkZero) continue;
			const blockRe = /([^{}]+)\{([^{}]*)\}/g;
			let bm;
			while ((bm = blockRe.exec(cleanCss)) !== null) {
				const sel = bm[1].trim();
				const body = bm[2];
				if (
					/display\s*:\s*flex\b/i.test(body) &&
					/flex-direction\s*:\s*column\b/i.test(body) &&
					/max-height\s*:/i.test(body) &&
					/overflow-y\s*:\s*(?:auto|scroll)\b/i.test(body)
				) {
					const startLine = cleanCss.slice(0, bm.index).split("\n").length;
					if (fileText && ![...addedLines.keys()].some((ln) => ln >= startLine && ln <= startLine + body.split("\n").length)) continue;
					violations.push({
						file,
						lineNum: fileText ? startLine : ([...addedLines.keys()][0] ?? 1),
						pattern: {
							rule: "ANTI_BLIND_FLEX_SCROLL_NO_SHRINK0",
							severity: "HIGH",
							title: `CSS \`flex-direction: column\` + \`max-height\` + \`overflow-y: auto\` без \`flex-shrink: 0\` (P0 \`d603798f\`)`,
							message:
								`ГДЕ ВРЕД: Flexbox сжимает карточки внутри \`${sel.slice(0, 50)}\` до минимальной высоты и текст соседних карточек наезжает друг на друга (живой P0 \`b5_shift_pc_light.png\`)!\n` +
								"       КАК ЧИНИТЬ: добавь `> * { flex-shrink: 0; }` для детей контейнера (или `flex-shrink: 0;` на карточке элемента).",
							gateKey: "UI_XRAY_LAYOUT",
						},
						codeSnippet: sel.replace(/\s+/g, " ").slice(0, 70),
					});
				}
			}
			continue;
		}

		if (/\.(?:tsx|jsx)$/.test(file)) {
			const addedJoined = [...addedLines.values()].join("\n");
			if (!addedJoined.includes("flex-col") || !addedJoined.includes("overflow-y-auto") || !addedJoined.includes("max-h-")) continue;
			const wrapped = `const __fx = (<>\n${addedJoined}\n</>);`;
			const sf = ts.createSourceFile(file, wrapped, ts.ScriptTarget.Latest, true, scriptKindForPath(file));
			const baseLine = [...addedLines.keys()][0] ?? 1;
			const visit = (n) => {
				if (ts.isJsxElement(n)) {
					const cls = getJsxAttrStringValue(n.openingElement, "className") ?? "";
					const allowShrink = n.openingElement.attributes.properties.some(
						(p) => ts.isJsxAttribute(p) && ts.isIdentifier(p.name) && p.name.text === "data-scroll-allow-shrink",
					);
					if (!allowShrink && /\bflex-col\b/.test(cls) && /\bmax-h-/.test(cls) && /\boverflow-y-(?:auto|scroll)\b/.test(cls)) {
						const hasShrinkableChild = n.children.some((ch) => {
							if (ts.isJsxElement(ch) || ts.isJsxSelfClosingElement(ch)) {
								const op = ts.isJsxElement(ch) ? ch.openingElement : ch;
								const chTag = op.tagName.getText(sf);
								if (/^DenteVirtual/.test(chTag)) return false;
								const chCls = getJsxAttrStringValue(op, "className") ?? "";
								return !/\b(?:shrink-0|flex-shrink-0)\b/.test(chCls);
							}
							return false;
						});
						if (hasShrinkableChild) {
							const relLine = sf.getLineAndCharacterOfPosition(n.openingElement.getStart(sf)).line;
							violations.push({
								file,
								lineNum: Math.max(baseLine, baseLine + relLine - 1),
								pattern: {
									rule: "ANTI_BLIND_FLEX_SCROLL_NO_SHRINK0",
									severity: "HIGH",
									title: "TSX `flex-col max-h-* overflow-y-auto` с ребёнком без `shrink-0` (P0 `d603798f`)",
									message:
										"ГДЕ ВРЕД: Flexbox сжимает карточки внутри ограниченного по высоте списка и вызывает наезд текста!\n" +
										"       КАК ЧИНИТЬ: добавь `shrink-0` на каждый дочерний элемент (или переведи контейнер на обычный block `space-y-2`).",
									gateKey: "UI_XRAY_LAYOUT",
								},
								codeSnippet: `className="${cls.slice(0, 70)}"`,
							});
						}
					}
				}
				ts.forEachChild(n, visit);
			};
			visit(sf);
		}
	}
	return violations;
}

/**
 * AST-страж React duplicate-key антипаттерна (`key={item.status ?? "unknown"}` — L1 `AutopilotActionFeed.tsx:804`):
 * ловит `key` с не-уникальным полем (`status`/`type`/`category`/`severity`/`kind`) и строковым фолбэком `??`/`||`.
 */
export function checkReactDuplicateKeyStatus(diffText) {
	const violations = [];
	if (!diffText) return violations;
	const chunks = diffText.split(/(?=^diff --git )/m).filter((c) => c.startsWith("diff --git "));
	for (const chunk of chunks) {
		const header = chunk.match(/^diff --git a\/.+ b\/(.+)/);
		if (!header) continue;
		const file = header[1].trim().replace(/\\/g, "/");
		if (/^deleted file mode /m.test(chunk)) continue;
		if (!/^apps\/web\/src\/.+\.(?:tsx|jsx)$/.test(file) || isDocOrScriptFile(file) || isTestFile(file)) continue;

		const hunks = chunk.split(/(?=^@@ )/m).filter((h) => h.startsWith("@@ "));
		for (const hunk of hunks) {
			const hLines = hunk.split("\n");
			const hm = hLines[0]?.match(/\+(\d+)/);
			let lineNum = hm ? Number.parseInt(hm[1], 10) - 1 : 0;
			let block = [];
			const flush = () => {
				if (block.length === 0) return;
				const joined = block.map((b) => b.code).join("\n");
				if (/\bkey\s*=/.test(joined)) {
					const wrapped = `const __rk = (<>\n${joined}\n</>);`;
					const sf = ts.createSourceFile(file, wrapped, ts.ScriptTarget.Latest, true, scriptKindForPath(file));
					const baseLine = block[0].lineNum;
					const visit = (n) => {
						if (ts.isJsxAttribute(n) && ts.isIdentifier(n.name) && n.name.text === "key" && n.initializer && ts.isJsxExpression(n.initializer) && n.initializer.expression) {
							const expr = n.initializer.expression;
							const exprText = expr.getText(sf);
							if (
								ts.isBinaryExpression(expr) &&
								(expr.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken || expr.operatorToken.kind === ts.SyntaxKind.BarBarToken) &&
								ts.isPropertyAccessExpression(expr.left) &&
								/^(?:status|type|category|severity|kind)$/.test(expr.left.name.text)
							) {
								const relLine = sf.getLineAndCharacterOfPosition(n.getStart(sf)).line;
								violations.push({
									file,
									lineNum: Math.max(baseLine, baseLine + relLine - 1),
									pattern: {
										rule: "ANTI_BLIND_REACT_DUPLICATE_KEY_STATUS",
										severity: "HIGH",
										title: `Неуникальный React \`key={${exprText}}\` (дублирующиеся ключи! — L1 \`AutopilotActionFeed.tsx:804\`)`,
										message:
											`ГДЕ ВРЕД: две записи с пустым или одинаковым \`${expr.left.name.text}\` получат одинаковый \`key\`, что ломает reconciliation и мигание списков React!\n` +
											"       КАК ЧИНИТЬ: используй уникальный `item.id` либо составной ключ `` `${item.status ?? \"unknown\"}-${index}` ``.",
										gateKey: "REACT_HOOKS",
									},
									codeSnippet: `key={${exprText}}`,
								});
							}
						}
						ts.forEachChild(n, visit);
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
					flush();
					if (!raw.startsWith("-")) lineNum++;
				}
			}
			flush();
		}
	}
	return violations;
}

/**
 * Единый diff-scoped AST-оркестратор ROT-058 (делегирует тяжёлый AST-анализ в scripts/lib/*.mjs):
 * - api_raw_money_div100 & unbounded_hot_table_select (backend-rot-rules.mjs)
 * - cockpit_patient_prop_mismatch, ui_role_switcher_gates_api, web_locale_time_missing_tz,
 *   web_iso_date_slice, svg_static_id_charts_print, dark_teal_low_contrast,
 *   dark_primary_soft_low_contrast, wcag_disabled_muted_opacity, hardcoded_ru_plural_noun,
 *   mobile_table_min_width_css (ui-purity-rules.mjs)
 * - showcase sync invariant (assets/readme-architecture.svg === docs/assets/readme-architecture.svg, ./favicon.svg)
 */
const ROT058_RULE_META = {
	api_raw_money_div100: { rule: "ANTI_BLIND_API_RAW_MONEY_DIV100", severity: "CRITICAL", gateKey: "TYPESCRIPT_COMPILER" },
	unbounded_hot_table_select: { rule: "ANTI_BLIND_UNBOUNDED_HOT_TABLE_SELECT", severity: "HIGH", gateKey: "BACKEND_ROT_INQUISITION" },
	cockpit_patient_prop_mismatch: { rule: "ANTI_BLIND_COCKPIT_PATIENT_PROP_MISMATCH", severity: "CRITICAL", gateKey: "SECURITY_AND_MED_REDLINES" },
	ui_role_switcher_gates_api: { rule: "ANTI_BLIND_UI_ROLE_SWITCHER_GATES_API", severity: "CRITICAL", gateKey: "SECURITY_AND_MED_REDLINES" },
	web_locale_time_missing_tz: { rule: "ANTI_BLIND_WEB_LOCALE_TIME_MISSING_TZ", severity: "HIGH", gateKey: "TYPESCRIPT_COMPILER" },
	web_iso_date_slice: { rule: "ANTI_BLIND_WEB_ISO_DATE_SLICE", severity: "HIGH", gateKey: "TYPESCRIPT_COMPILER" },
	svg_static_id_charts_print: { rule: "ANTI_BLIND_SVG_STATIC_ID_CHARTS_PRINT", severity: "CRITICAL", gateKey: "UI_XRAY_LAYOUT" },
	dark_teal_low_contrast: { rule: "ANTI_BLIND_DARK_TEAL_LOW_CONTRAST", severity: "HIGH", gateKey: "UI_COPY_AND_BUTTON_PURITY" },
	dark_primary_soft_low_contrast: { rule: "ANTI_BLIND_DARK_PRIMARY_SOFT_LOW_CONTRAST", severity: "HIGH", gateKey: "UI_COPY_AND_BUTTON_PURITY" },
	wcag_disabled_muted_opacity: { rule: "ANTI_BLIND_WCAG_DISABLED_MUTED_OPACITY", severity: "HIGH", gateKey: "UI_COPY_AND_BUTTON_PURITY" },
	hardcoded_ru_plural_noun: { rule: "ANTI_BLIND_HARDCODED_RU_PLURAL_NOUN", severity: "HIGH", gateKey: "UI_COPY_AND_BUTTON_PURITY" },
	mobile_table_min_width_css: { rule: "ANTI_BLIND_MOBILE_TABLE_MIN_WIDTH_CSS", severity: "HIGH", gateKey: "UI_XRAY_LAYOUT" },
	strict_rfc4122_uuid_regex: { rule: "ANTI_BLIND_STRICT_RFC4122_UUID_REGEX", severity: "HIGH", gateKey: "BACKEND_ROT_INQUISITION" },
	popover_bottom_edge_clamp: { rule: "ANTI_BLIND_POPOVER_BOTTOM_EDGE_CLAMP", severity: "HIGH", gateKey: "UI_XRAY_LAYOUT" },
	showcase_svg_sync_mismatch: { rule: "ANTI_BLIND_SHOWCASE_SYNC_MISMATCH", severity: "CRITICAL", gateKey: "UI_COPY_AND_BUTTON_PURITY" },
	showcase_favicon_not_relative: { rule: "ANTI_BLIND_SHOWCASE_FAVICON_NOT_RELATIVE", severity: "CRITICAL", gateKey: "UI_COPY_AND_BUTTON_PURITY" },
	// ROT-062 V4 AST Rules
	dente_button_h_auto_without_multiline: { rule: "ANTI_BLIND_DENTE_BUTTON_H_AUTO_NO_MULTILINE", severity: "HIGH", gateKey: "UI_COPY_AND_BUTTON_PURITY" },
	mobile_multiline_button_missing_flex_col: { rule: "ANTI_BLIND_MOBILE_MULTILINE_BUTTON_NO_FLEX_COL", severity: "HIGH", gateKey: "UI_XRAY_LAYOUT" },
	print_raw_tooth_state_and_minus_zero: { rule: "ANTI_BLIND_PRINT_RAW_TOOTH_STATE_OR_MINUS_ZERO", severity: "HIGH", gateKey: "UI_COPY_AND_BUTTON_PURITY" },
	tailwind_var_opacity_website: { rule: "ANTI_BLIND_TAILWIND_VAR_OPACITY_WEBSITE", severity: "HIGH", gateKey: "UI_XRAY_LAYOUT" },
	dark_watermark_override_missing_not: { rule: "ANTI_BLIND_DARK_WATERMARK_OVERRIDE_NO_NOT", severity: "HIGH", gateKey: "UI_XRAY_LAYOUT" },
	tab_filter_primary_variant: { rule: "ANTI_BLIND_TAB_FILTER_PRIMARY_VARIANT", severity: "HIGH", gateKey: "UI_COPY_AND_BUTTON_PURITY" },
	modal_header_actions_no_mobile_wrap: { rule: "ANTI_BLIND_MODAL_HEADER_ACTIONS_NO_WRAP", severity: "HIGH", gateKey: "UI_XRAY_LAYOUT" },
	raw_hashchange_outside_router: { rule: "ANTI_BLIND_RAW_HASHCHANGE_OUTSIDE_ROUTER", severity: "CRITICAL", gateKey: "ORPHAN_ROUTES" },
	api_dto_zero_fallback_missing_field: { rule: "ANTI_BLIND_API_DTO_ZERO_FALLBACK", severity: "HIGH", gateKey: "TYPESCRIPT_COMPILER" },
	drizzle_unaliased_correlated_subquery: { rule: "ANTI_BLIND_DRIZZLE_CORRELATED_SUBQUERY", severity: "CRITICAL", gateKey: "BACKEND_ROT_INQUISITION" },
	pg_tx_concurrent_promise_all: { rule: "ANTI_BLIND_PG_TX_CONCURRENT_PROMISE_ALL", severity: "CRITICAL", gateKey: "BACKEND_ROT_INQUISITION" },
	raw_sql_string_interpolation: { rule: "ANTI_BLIND_RAW_SQL_INTERPOLATION", severity: "CRITICAL", gateKey: "BACKEND_ROT_INQUISITION" },
	api_error_leak_stack_or_sql: { rule: "ANTI_BLIND_API_ERROR_LEAK_STACK_OR_SQL", severity: "CRITICAL", gateKey: "BACKEND_ROT_INQUISITION" },
	rot062_editorial_ui_block: { rule: "ANTI_BLIND_ROT062_EDITORIAL_COPY", severity: "HIGH", gateKey: "UI_COPY_AND_BUTTON_PURITY" },
	rot062_editorial_tech_jargon_warn: { rule: "ANTI_BLIND_ROT062_EDITORIAL_TECH_JARGON", severity: "HIGH", gateKey: "UI_COPY_AND_BUTTON_PURITY" },
	rot067_editorial_slop_warn: { rule: "ANTI_BLIND_ROT067_EDITORIAL_SLOP", severity: "HIGH", gateKey: "UI_COPY_AND_BUTTON_PURITY" },
	visible_804n_code_in_jsx: { rule: "ANTI_BLIND_VISIBLE_804N_CODE_IN_JSX", severity: "HIGH", gateKey: "UI_COPY_AND_BUTTON_PURITY" },
	silent_number_nonzero_fallback: { rule: "ANTI_BLIND_SILENT_NUMBER_NONZERO_FALLBACK", severity: "HIGH", gateKey: "MOCK_DEFAULTS" },
	prod_console_log: { rule: "ANTI_BLIND_PROD_CONSOLE_LOG", severity: "HIGH", gateKey: "TYPESCRIPT_COMPILER" },
	// ROT-067 V6 AST Rules
	visible_mandate_or_tracker_leak: { rule: "ANTI_BLIND_VISIBLE_MANDATE_OR_TRACKER", severity: "HIGH", gateKey: "UI_COPY_AND_BUTTON_PURITY" },
	visible_gpu_or_base64_jargon: { rule: "ANTI_BLIND_VISIBLE_GPU_OR_BASE64_JARGON", severity: "HIGH", gateKey: "UI_COPY_AND_BUTTON_PURITY" },
	visible_function_key_shortcut: { rule: "ANTI_BLIND_VISIBLE_FKEY_SHORTCUT", severity: "HIGH", gateKey: "UI_COPY_AND_BUTTON_PURITY" },
	native_input_time: { rule: "ANTI_BLIND_NATIVE_INPUT_TIME", severity: "HIGH", gateKey: "UI_COPY_AND_BUTTON_PURITY" },
	jsx_colon_missing_space: { rule: "ANTI_BLIND_JSX_COLON_MISSING_SPACE", severity: "HIGH", gateKey: "UI_COPY_AND_BUTTON_PURITY" },
	rtl_bidi_money_prefix: { rule: "ANTI_BLIND_RTL_BIDI_MONEY_PREFIX", severity: "HIGH", gateKey: "UI_XRAY_LAYOUT" },
	unsafe_dangerously_set_inner_html: { rule: "ANTI_BLIND_UNSAFE_DANGEROUS_HTML", severity: "CRITICAL", gateKey: "SECURITY_AND_MED_REDLINES" },
	hook_inline_arrow_fallback_in_deps: { rule: "ANTI_BLIND_HOOK_INLINE_ARROW_DEP", severity: "HIGH", gateKey: "TYPESCRIPT_COMPILER" },
	cyrillic_x_in_dimension: { rule: "ANTI_BLIND_CYRILLIC_X_DIMENSION", severity: "HIGH", gateKey: "UI_COPY_AND_BUTTON_PURITY" },
	cyrillic_mkb_k: { rule: "ANTI_BLIND_CYRILLIC_MKB_K", severity: "HIGH", gateKey: "UI_COPY_AND_BUTTON_PURITY" },
	detox_e_audio_dev_jargon: { rule: "ANTI_BLIND_DETOX_E_DEV_JARGON", severity: "HIGH", gateKey: "UI_COPY_AND_BUTTON_PURITY" },
	pg_tx_external_io_inside_transaction: { rule: "ANTI_BLIND_PG_TX_EXTERNAL_IO", severity: "CRITICAL", gateKey: "BACKEND_ROT_INQUISITION" },
	unbounded_module_cache: { rule: "ANTI_BLIND_UNBOUNDED_MODULE_CACHE", severity: "HIGH", gateKey: "BACKEND_ROT_INQUISITION" },
	cyrillic_ascii_word_boundary: { rule: "ANTI_BLIND_CYRILLIC_ASCII_WORD_BOUNDARY", severity: "HIGH", gateKey: "SECURITY_AND_MED_REDLINES" },
	cyrillic_followed_by_ascii_word_class: { rule: "ANTI_BLIND_CYRILLIC_ASCII_WORD_CLASS", severity: "HIGH", gateKey: "SECURITY_AND_MED_REDLINES" },
	fetch_manual_content_length_without_duplex: { rule: "ANTI_BLIND_FETCH_MANUAL_CONTENT_LENGTH_WITHOUT_DUPLEX", severity: "CRITICAL", gateKey: "BACKEND_ROT_INQUISITION" },
	css_teal_dark_text_without_dark_override: { rule: "ANTI_BLIND_CSS_TEAL_DARK_NO_DARK_OVERRIDE", severity: "HIGH", gateKey: "UI_XRAY_LAYOUT" },
	dente_button_ghost_with_bg: { rule: "ANTI_BLIND_DENTE_BUTTON_GHOST_WITH_BG", severity: "HIGH", gateKey: "UI_COPY_AND_BUTTON_PURITY" },
	meta_graph_api_sunset_v21: { rule: "ANTI_BLIND_META_GRAPH_API_SUNSET", severity: "HIGH", gateKey: "BACKEND_ROT_INQUISITION" },
	qr_dark_missing_preserve_white: { rule: "ANTI_BLIND_QR_DARK_MISSING_PRESERVE_WHITE", severity: "HIGH", gateKey: "UI_XRAY_LAYOUT" },
	scroll_into_view_block_start: { rule: "ANTI_BLIND_SCROLL_INTO_VIEW_BLOCK_START", severity: "MEDIUM", gateKey: "UI_XRAY_LAYOUT" },
	// Guard-Hardener V12 AST Rules
	vault_secret_key_split_brain: { rule: "ANTI_BLIND_VAULT_SECRET_KEY_SPLIT_BRAIN", severity: "HIGH", gateKey: "BACKEND_ROT_INQUISITION" },
	zod_safeparse_silent_empty_fallback: { rule: "ANTI_BLIND_ZOD_SAFEPARSE_SILENT_EMPTY_FALLBACK", severity: "HIGH", gateKey: "UI_COPY_AND_BUTTON_PURITY" },
	unscoped_dente_localstorage_key: { rule: "ANTI_BLIND_UNSCOPED_DENTE_LOCALSTORAGE_KEY", severity: "HIGH", gateKey: "SECURITY_AND_MED_REDLINES" },
	hardcoded_fiscal_owner_or_tax_system: { rule: "ANTI_BLIND_HARDCODED_FISCAL_OWNER_OR_TAX_SYSTEM", severity: "HIGH", gateKey: "BACKEND_ROT_INQUISITION" },
	local_brand_preset_clone_outside_shared: { rule: "ANTI_BLIND_LOCAL_BRAND_PRESET_CLONE", severity: "HIGH", gateKey: "UI_COPY_AND_BUTTON_PURITY" },
	ui_hardcoded_brand_extended: { rule: "ANTI_BLIND_HARDCODED_BRAND_UI", severity: "HIGH", gateKey: "UI_COPY_AND_BUTTON_PURITY" },
	brand_class_b_leak: { rule: "ANTI_BLIND_CLASS_B_BRAND_LEAK", severity: "HIGH", gateKey: "UI_COPY_AND_BUTTON_PURITY" },
	acquiring_amount_silent_zero_fallback: { rule: "ANTI_BLIND_ACQUIRING_AMOUNT_ZERO_FALLBACK", severity: "CRITICAL", gateKey: "BACKEND_ROT_INQUISITION" },
	mobile_breakpoint_768_1px_trap: { rule: "ANTI_BLIND_MOBILE_BREAKPOINT_768_TRAP", severity: "HIGH", gateKey: "UI_XRAY_LAYOUT" },
	// Guard-Hardener Wave 9 Order 804n Semantic Rules
	order_804n_fake_subcode: { rule: "ANTI_BLIND_ORDER_804N_FAKE_SUBCODE", severity: "CRITICAL", gateKey: "MOCK_DEFAULTS" },
	order_804n_semantic_mismatch: { rule: "ANTI_BLIND_ORDER_804N_SEMANTIC_MISMATCH", severity: "HIGH", gateKey: "MOCK_DEFAULTS" },
	// Guard-Hardener V17 AST Rules
	unsupported_clinic_tz_format: { rule: "ANTI_BLIND_UNSUPPORTED_CLINIC_TZ_FORMAT", severity: "CRITICAL", gateKey: "TYPESCRIPT_COMPILER" },
	crpt_mdlp_bearer_auth: { rule: "ANTI_BLIND_CRPT_MDLP_BEARER_AUTH", severity: "CRITICAL", gateKey: "BACKEND_ROT_INQUISITION" },
	overflow_hidden_wraps_sticky: { rule: "ANTI_BLIND_OVERFLOW_HIDDEN_WRAPS_STICKY", severity: "HIGH", gateKey: "UI_XRAY_LAYOUT" },
	// Guard-Hardener V20 AST Rules
	web_tailwind_max_768_trap: { rule: "ANTI_BLIND_TAILWIND_MAX_768_TRAP", severity: "HIGH", gateKey: "UI_XRAY_LAYOUT" },
	web_dead_tailwind_rtl_variant: { rule: "ANTI_BLIND_RTL_TRANSFORM_VARIANT", severity: "HIGH", gateKey: "UI_COPY_AND_BUTTON_PURITY" },
	// Guard-Hardener V22 Rules
	css_nav_animation_both: { rule: "ANTI_BLIND_CSS_NAV_ANIMATION_BOTH", severity: "CRITICAL", gateKey: "UI_XRAY_LAYOUT" },
	case_collision_filename: { rule: "ANTI_BLIND_CASE_COLLISION_FILENAME", severity: "CRITICAL", gateKey: "DYNAMIC_IMPORTS" },
	// Guard-Hardener V26 Rules
	non_404_legacy_fetch_fallback: { rule: "ANTI_BLIND_NON_404_LEGACY_FETCH_FALLBACK", severity: "HIGH", gateKey: "FETCH_AND_IO_BOUNDARIES" },
	// Guard-Hardener V31 Rules
	tenant_mutation_returns_4xx_or_catches: { rule: "ANTI_BLIND_TENANT_MUTATION_TX_REPLY", severity: "CRITICAL", gateKey: "BACKEND_ROT_INQUISITION" },
	// Zero Baked-In Dogma Guards (08U / Audit37-RO)
	unused_destructive_confirm_param: { rule: "ANTI_BLIND_UNUSED_CONFIRM_PARAM", severity: "CRITICAL", gateKey: "BACKEND_ROT_INQUISITION" },
	phantom_chairs_floor_one: { rule: "ANTI_BLIND_PHANTOM_CHAIRS_FLOOR_ONE", severity: "HIGH", gateKey: "MOCK_DEFAULTS" },
	baked_expiry_default_years: { rule: "ANTI_BLIND_BAKED_EXPIRY_DEFAULT", severity: "HIGH", gateKey: "MOCK_DEFAULTS" },
	family_payer_conflated_with_wallet: { rule: "ANTI_BLIND_FAMILY_PAYER_WALLET_CONFLATION", severity: "CRITICAL", gateKey: "SECURITY_AND_MED_REDLINES" },
	alert_persist_missing_target_roles: { rule: "ANTI_BLIND_ALERT_MISSING_TARGET_ROLES", severity: "CRITICAL", gateKey: "SECURITY_AND_MED_REDLINES" },
	hardcoded_clinic_dogma_or_rf_default: { rule: "ANTI_BLIND_CLINIC_DOGMA_OR_RF_DEFAULT", severity: "HIGH", gateKey: "MOCK_DEFAULTS" },
	clinic_dogma_rigid_preset_ui: { rule: "ANTI_BLIND_CLINIC_DOGMA_PRESET_UI", severity: "HIGH", gateKey: "UI_COPY_AND_BUTTON_PURITY" },
	// Guard-Hardener Batch568 Rules (Audit42-44 / WaveB R5)
	phone_slice_last_10_truncation: { rule: "ANTI_BLIND_PHONE_SLICE_LAST_10", severity: "HIGH", gateKey: "MOCK_DEFAULTS" },
	guessed_bigint_unit_multiplier: { rule: "ANTI_BLIND_GUESSED_BIGINT_UNIT_MULTIPLIER", severity: "CRITICAL", gateKey: "DICE_AUDIT" },
	dente_button_max_md_override_trap: { rule: "ANTI_BLIND_DENTE_BUTTON_MAX_MD_OVERRIDE", severity: "HIGH", gateKey: "UI_XRAY_LAYOUT" },
};

const FORBIDDEN_SIMULATOR_NEW_FILE_PATTERNS = [
	{ re: /(?:^|\/)components\/sanpin\/(?:disinfection|kraft|waste|pso|bactericidal)\//i, label: "СанПиН поштучные симуляторы (disinfection/kraft/waste/pso/bactericidal)" },
	{ re: /(?:^|\/)components\/anesthesia\//i, label: "UI-симуляторы токсичности/ПКУ анестезии (Mandate 8y)" },
	{ re: /(?:^|\/)anesthesia\/(?:mrd|toxicity|pku|safetyModules)(?:\/|\.)/i, label: "Калькуляторы MRD/токсичности/ПКУ анестезии (ROT-061 / 8y)" },
	{ re: /(?:^|\/)shared\/src\/anesthesia\//i, label: "Shared-калькуляторы анестезии (Mandate 8y)" },
	{ re: /(?:^|\/)shared\/src\/clinical\/ddi\//i, label: "Фарм-паранойя DDI-симуляторы (Mandate 8y)" },
	{ re: /(?:^|\/)(?:inventory\/deductionModules\/)?classBWaste/i, label: "Поштучный учёт отходов класса Б (Mandate 8aa)" },
	{ re: /(?:^|\/)somaticAlert\//i, label: "Навязчивые соматические алерты (ROT-061 / 8y)" },
	{ re: /(?:^|\/)somaticRadar\//i, label: "Соматический радар / 50-польные анкеты (ROT-061 / 8y)" },
	{ re: /(?:^|\/)foolproofDangerGuard/i, label: "Блокирующие foolproof-гарды (ROT-061 / 8e)" },
	{ re: /(?:^|\/)seniorNurseAct\//i, label: "Симулятор актов старшей медсестры (ROT-061 / 8aa)" },
	{ re: /(?:^|\/)egiszCryptoProEngine/i, label: "Мёртвый симулятор CryptoPro ЕГИСЗ (ROT-061)" },
	{ re: /(?:^|\/)MdlpQueueService/i, label: "Театральная очередь МДЛП (ROT-061 W2)" },
	{ re: /(?:^|\/)SeniorNurseDisposalActModal/i, label: "Модалка актов утилизации старшей медсестры (ROT-061 W2)" },
	{ re: /(?:^|\/)carpuleQueue/i, label: "Поштучная очередь карпул (ROT-061 W2)" },
	{ re: /(?:^|\/)nurseDisposalAct/i, label: "Симулятор актов утилизации (ROT-061 W2)" },
];

/**
 * ROT-062 Rule #9 (`ban-new-simulator-files`, ROT-059/061 immunity):
 * Strictly blocks adding NEW files (`new file mode`) into purged physical-world simulator /
 * medical-autism directories so they can never sneak back into the repository.
 */
export function checkBanNewSimulatorFiles(diffText) {
	const violations = [];
	if (!diffText) return violations;
	const chunks = diffText.split(/(?=^diff --git )/m).filter((c) => c.startsWith("diff --git "));
	for (const chunk of chunks) {
		if (!/^new file mode /m.test(chunk)) continue;
		const header = chunk.match(/^diff --git a\/.+ b\/(.+)/);
		if (!header) continue;
		const file = header[1].trim().replace(/\\/g, "/");
		for (const p of FORBIDDEN_SIMULATOR_NEW_FILE_PATTERNS) {
			if (p.re.test(file)) {
				violations.push({
					file,
					lineNum: 1,
					pattern: {
						rule: "ANTI_BLIND_BAN_NEW_SIMULATOR_FILE",
						severity: "CRITICAL",
						title: "Иммунитет ROT-059/061: запрещено возвращать файлы симуляторов реальности",
						message: `Добавление нового файла \`${file}\` в вычищенный каталог (${p.label}) запрещено Мандатами 8y/8aa/ROT-061!`,
						gateKey: "UI_COPY_AND_BUTTON_PURITY",
					},
					codeSnippet: `new file: ${file}`,
				});
				break;
			}
		}
	}
	return violations;
}

export function checkRot058AstDiffGuards(diffText, io = {}) {
	const violations = [];
	if (!diffText) return violations;
	const rootDir = path.resolve(io.rootDir ?? process.cwd());
	const readFileText =
		io.readFileText ??
		((filePath) => {
			const abs = path.resolve(rootDir, filePath);
			if (!existsSync(abs)) return null;
			try {
				return readFileSync(abs, "utf8");
			} catch {
				return null;
			}
		});
	const readHeadText =
		io.readHeadText ??
		((filePath) => {
			try {
				return execFileSync("git", ["show", `HEAD:${filePath}`], {
					cwd: rootDir,
					encoding: "utf8",
					maxBuffer: 16 * 1024 * 1024,
					stdio: ["ignore", "pipe", "ignore"],
				});
			} catch {
				return null;
			}
		});

	const chunks = diffText.split(/(?=^diff --git )/m).filter((c) => c.startsWith("diff --git "));
	let touchedShowcaseSync = false;
	let cachedVaultContext = io.vaultContext ?? null;
	const loadVaultContext = () => {
		if (cachedVaultContext) return cachedVaultContext;
		const registryKeys = new Set();
		const apiReaderKeys = new Set();
		const walkTs = (dir, out = []) => {
			if (!existsSync(dir)) return out;
			for (const ent of readdirSync(dir, { withFileTypes: true })) {
				if (ent.name === "node_modules" || ent.name === "dist" || ent.name === "__tests__" || ent.name === "tests") continue;
				const full = path.join(dir, ent.name);
				if (ent.isDirectory()) walkTs(full, out);
				else if (/\.(?:ts|js|mjs)$/.test(ent.name) && !/\.(?:test|spec|d)\.[cm]?[jt]s$/.test(ent.name)) out.push(full);
			}
			return out;
		};
		const regDir = path.join(rootDir, "packages", "shared", "src", "settings", "domains");
		for (const f of walkTs(regDir)) {
			const txt = readFileSync(f, "utf8");
			for (const m of txt.matchAll(/\bkey\s*:\s*["']([^"']+)["']/g)) registryKeys.add(m[1]);
		}
		const apiDir = path.join(rootDir, "apps", "api", "src");
		for (const f of walkTs(apiDir)) {
			const txt = readFileSync(f, "utf8");
			if (!/(?:resolveOperationalVaultSecret|safeVaultSecretWithFallback|secretKeys|_VAULT_KEYS|vault)/.test(txt)) continue;
			for (const m of txt.matchAll(/["']([a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+|[a-z][a-z0-9_]*(?:_api_key|_api_token|_token|_secret|_password|_client_id|_private_key))["']/g)) {
				apiReaderKeys.add(m[1]);
			}
		}
		cachedVaultContext = { registryKeys, apiReaderKeys };
		return cachedVaultContext;
	};

	const pushFinding = (f, file, mappedLine) => {
		const meta = ROT058_RULE_META[f.rule] ?? { rule: `ANTI_BLIND_${f.rule.toUpperCase()}`, severity: "HIGH", gateKey: "TYPESCRIPT_COMPILER" };
		violations.push({
			file,
			lineNum: mappedLine ?? f.line ?? 1,
			pattern: {
				rule: meta.rule,
				severity: meta.severity,
				title: `ROT-058 AST-страж: ${f.rule}`,
				message: f.message ?? f.fix ?? f.rule,
				gateKey: meta.gateKey,
			},
			codeSnippet: f.snippet ?? f.rule,
		});
	};

	const findingTouchesAddedLines = (f, addedLineNums) => {
		const start = f.line ?? 1;
		const end = f.endLine ?? start;
		for (let ln = start; ln <= end; ln++) {
			if (addedLineNums.has(ln)) return true;
		}
		return false;
	};

	for (const chunk of chunks) {
		const header = chunk.match(/^diff --git a\/.+ b\/(.+)/);
		if (!header) continue;
		const file = header[1].trim().replace(/\\/g, "/");
		if (/^deleted file mode /m.test(chunk)) continue;

		if (
			file === "docs/index.html" ||
			file === "assets/readme-architecture.svg" ||
			file === "docs/assets/readme-architecture.svg"
		) {
			touchedShowcaseSync = true;
		}

		const isJsonBrandTarget = !isTestFile(file) && isJsonCatalogScanTarget(file);
		const isExternalCyrillicScope =
			!isTestFile(file) &&
			/^(?:scripts|electron\/src|apps\/website|apps\/control-plane\/src|apps\/cloud-relay\/src)\//.test(file) &&
			/\.(?:tsx?|jsx?|mjs|js|cjs)$/.test(file);
		if ((isDocOrScriptFile(file) && !isExternalCyrillicScope && !isJsonBrandTarget) || isTestFile(file)) continue;

		const addedLineNums = new Set();
		const addedLines = [];
		const hunks = chunk.split(/(?=^@@ )/m).filter((h) => h.startsWith("@@ "));
		for (const hunk of hunks) {
			const hLines = hunk.split("\n");
			const hm = hLines[0]?.match(/\+(\d+)/);
			let lineNum = hm ? Number.parseInt(hm[1], 10) - 1 : 0;
			for (let i = 1; i < hLines.length; i++) {
				const raw = hLines[i] ?? "";
				if (raw.startsWith("+") && !raw.startsWith("+++")) {
					lineNum++;
					addedLineNums.add(lineNum);
					addedLines.push({ lineNum, code: raw.slice(1) });
				} else if (!raw.startsWith("-") && !raw.startsWith("\\")) {
					lineNum++;
				}
			}
		}
		if (addedLineNums.size === 0) continue;

		const diskText = readFileText(file);
		const isSynthetic = diskText === null;
		const scanText = isSynthetic ? addedLines.map((l) => l.code).join("\n") : diskText;
		const mapLine = (ln) => (isSynthetic ? (addedLines[Math.max(0, ln - 1)]?.lineNum ?? ln) : ln);

		const rawFindings = [];
		if (isJsonBrandTarget) {
			rawFindings.push(...scanBrandClassB(file, scanText));
		}
		if (isExternalCyrillicScope) {
			rawFindings.push(...scanCyrillicAsciiWordBoundary(file, scanText));
		}
		if (
			/\.(?:ts|js|mjs)$/.test(file) &&
			(file.startsWith("apps/control-plane/src/") || file.startsWith("apps/cloud-relay/src/"))
		) {
			rawFindings.push(...scanClinicDogmaAndPresetRot(file, scanText));
		}
		if (/\.(?:ts|js|mjs)$/.test(file) && (file.startsWith("apps/api/src/") || file.startsWith("packages/shared/src/"))) {
			rawFindings.push(...scanApiRawMoneyDiv100(file, scanText));
			rawFindings.push(...scanClinicDogmaAndPresetRot(file, scanText));
			const phoneSliceHits = scanPhoneSliceLast10Truncation(file, scanText);
			if (phoneSliceHits.length > 0) {
				// Delta/ratchet guard (keeps parallel B561 refactors unblocked while blocking any net-new .slice(-10))
				const headText = isSynthetic ? null : readHeadText(file);
				const headPhoneSliceCount =
					headText === null ? 0 : scanPhoneSliceLast10Truncation(file, headText).length;
				if (phoneSliceHits.length > headPhoneSliceCount) {
					rawFindings.push(...phoneSliceHits);
				}
			}
			rawFindings.push(...scanGuessedBigintUnitMultiplier(file, scanText));
			rawFindings.push(...scanStrictRfc4122UuidRegex(file, scanText));
			rawFindings.push(...scanRawSqlInterpolation(file, scanText));
			rawFindings.push(...scanCyrillicAsciiWordBoundary(file, scanText));
			rawFindings.push(...scanCyrillicFollowedByAsciiWordClass(file, scanText));
			rawFindings.push(...scanFetchManualContentLengthWithoutDuplex(file, scanText));
			rawFindings.push(...scanMetaGraphApiSunsetV21(scanText, file));
			rawFindings.push(...scanOrder804nSemanticErrors(scanText, file));
			rawFindings.push(...scanUnsupportedClinicTzFormat(file, scanText));
			if (file.startsWith("packages/shared/src/")) {
				rawFindings.push(...scanExtendedHardcodedBrandUi(file, scanText));
				rawFindings.push(...scanBrandClassB(file, scanText));
			}
			if (file.startsWith("apps/api/src/")) {
				rawFindings.push(...scanCrptMdlpBearerAuth(file, scanText));
				rawFindings.push(...scanEqUuidColUnvalidatedNonUuid(file, scanText));
				rawFindings.push(...scanTenantMutationReturns4xxOrCatches(file, scanText));
				rawFindings.push(...scanUnboundedHotTableSelect(file, scanText));
				rawFindings.push(...scanDrizzleUnaliasedCorrelatedSubquery(file, scanText));
				rawFindings.push(...scanPgTxConcurrentPromiseAll(file, scanText));
				rawFindings.push(...scanPgTxExternalIo(file, scanText));
				rawFindings.push(...scanUnboundedModuleCache(file, scanText));
				rawFindings.push(...scanHardcodedFiscalOwnerOrTaxSystem(file, scanText));
				rawFindings.push(...scanLocalBrandPresetCloneOutsideShared(scanText, file));
				rawFindings.push(...scanBrandClassB(file, scanText));
				if (file.startsWith("apps/api/src/services/acquiring/")) {
					rawFindings.push(...scanAcquiringAmountSilentZeroFallback(file, scanText));
				}
				if (scanText.includes("resolveOperationalVaultSecret")) {
					rawFindings.push(...scanVaultSecretKeySplitBrain(file, scanText, loadVaultContext()));
				}
				if (file.startsWith("apps/api/src/routes/")) {
					rawFindings.push(...scanApiErrorLeakStackOrSql(file, scanText));
				}
			}
		}
		if (/\.(?:tsx?|jsx?|mjs|cjs)$/.test(file) && file.startsWith("electron/")) {
			rawFindings.push(...scanUnsupportedClinicTzFormat(file, scanText));
		}
		if (/\.(?:tsx?|jsx?)$/.test(file) && (file.startsWith("apps/web/src/") || file.startsWith("apps/website/src/"))) {
			rawFindings.push(...scanClinicDogmaPresetUi(file, scanText));
			rawFindings.push(...scanUnsupportedClinicTzFormat(file, scanText));
			rawFindings.push(...scanOverflowHiddenWrapsSticky(file, scanText));
			rawFindings.push(...scanTailwindMax768Trap(file, scanText));
			rawFindings.push(...scanDeadTailwindRtlVariant(file, scanText));
			rawFindings.push(...scanDuplicateResponsiveSpanText(file, scanText));
			if (file.startsWith("apps/web/src/")) {
				rawFindings.push(...scanGuessedBigintUnitMultiplier(file, scanText));
				rawFindings.push(...scanDenteButtonMaxMdOverrideTrap(file, scanText));
				rawFindings.push(...scanCockpitPatientPropMismatch(file, scanText));
				rawFindings.push(...scanUiRoleSwitcherGatesApi(file, scanText));
				rawFindings.push(...scanWebTimezoneAndIsoDateAst(file, scanText));
				rawFindings.push(...scanSvgStaticIdsChartsAndPrint(file, scanText));
				rawFindings.push(...scanWcagDarkContrastAndMutedOpacity(file, scanText));
				rawFindings.push(...scanPopoverBottomEdgeClamp(file, scanText));
				rawFindings.push(...scanDenteButtonHAutoWithoutMultiline(file, scanText));
				rawFindings.push(...scanPrintRawToothStateAndMinusZero(file, scanText));
				rawFindings.push(...scanTabFilterPrimaryVariant(file, scanText));
				rawFindings.push(...scanModalHeaderActionsNoMobileWrap(file, scanText));
				rawFindings.push(...scanRawHashchangeOutsideRouter(file, scanText));
				rawFindings.push(...scanApiDtoZeroFallbackMissingField(file, scanText));
				rawFindings.push(...scanVisible804nCodeInJsx(file, scanText));
				rawFindings.push(...scanSilentNumberNonzeroFallback(file, scanText));
				rawFindings.push(...scanProdConsoleLog(file, scanText));
				rawFindings.push(...scanVisibleMandateOrTrackerLeak(file, scanText));
				rawFindings.push(...scanVisibleGpuOrBase64Jargon(file, scanText));
				rawFindings.push(...scanVisibleFunctionKeyShortcut(file, scanText));
				rawFindings.push(...scanNativeInputTime(file, scanText));
				rawFindings.push(...scanJsxColonMissingSpace(file, scanText));
				rawFindings.push(...scanRtlBidiMoneyPrefix(file, scanText));
				rawFindings.push(...scanUnsafeDangerouslySetInnerHtml(file, scanText));
				rawFindings.push(...scanHookInlineArrowFallbackInDeps(file, scanText));
				rawFindings.push(...scanCyrillicAsciiWordBoundary(file, scanText));
				rawFindings.push(...scanCyrillicFollowedByAsciiWordClass(file, scanText));
				rawFindings.push(...scanFetchManualContentLengthWithoutDuplex(file, scanText));
				rawFindings.push(...scanDenteButtonGhostWithBg(file, scanText));
				rawFindings.push(...scanQrDarkMissingPreserveWhite(file, scanText));
				rawFindings.push(...scanZodSafeParseSilentEmptyFallback(file, scanText));
				rawFindings.push(...scanUnscopedDenteLocalStorageKey(file, scanText));
				rawFindings.push(...scanLocalBrandPresetCloneOutsideShared(scanText, file));
				rawFindings.push(...scanExtendedHardcodedBrandUi(file, scanText));
				rawFindings.push(...scanBrandClassB(file, scanText));
				rawFindings.push(...scanNon404LegacyFetchFallback(file, scanText));
				rawFindings.push(...scanMobileBreakpoint768TrapTs(file, scanText));
				rawFindings.push(...scanOrder804nSemanticErrors(scanText, file));
				if (scanText.includes("secretKey") || scanText.includes("settingKey")) {
					rawFindings.push(...scanVaultSecretKeySplitBrain(file, scanText, loadVaultContext()));
				}
			}
			if (file.startsWith("apps/website/src/")) {
				rawFindings.push(...scanTailwindVarOpacityWebsite(file, scanText));
				rawFindings.push(...scanVisibleMandateOrTrackerLeak(file, scanText));
				rawFindings.push(...scanVisibleGpuOrBase64Jargon(file, scanText));
				rawFindings.push(...scanJsxColonMissingSpace(file, scanText));
				rawFindings.push(...scanQrDarkMissingPreserveWhite(file, scanText));
			}
			rawFindings.push(...scanScrollIntoViewBlockStart(file, scanText));
			rawFindings.push(...scanMobileMultilineButtonMissingFlexCol(file, scanText));
			rawFindings.push(...scanHardcodedRuPluralNoun(file, scanText));
			// Diff-scoped AST check for ROT-062/067 editorial copy-slop (blocks newly added tech jargon/caps/slop on commits)
			const rot062CopyHits = scanUiAst(file, scanText).filter(
				(h) =>
					h.rule === "rot062_editorial_ui_block" ||
					h.rule === "rot062_editorial_tech_jargon_warn" ||
					h.rule === "rot067_editorial_slop_warn" ||
					h.rule === "cyrillic_x_in_dimension" ||
					h.rule === "cyrillic_mkb_k" ||
					h.rule === "detox_e_audio_dev_jargon",
			);
			rawFindings.push(...rot062CopyHits);
		}
		if ((file.startsWith("apps/web/src/") || file.startsWith("apps/website/src/")) && file.endsWith(".css")) {
			rawFindings.push(...scanCssNavAnimationBoth(file, scanText));
			if (file.startsWith("apps/web/src/")) {
				rawFindings.push(...scanDarkWatermarkOverrideCss(file, scanText));
				rawFindings.push(...scanCssTealDarkTextWithoutDarkOverride(file, scanText));
				rawFindings.push(...scanMobileBreakpoint768TrapCss(file, scanText));
			}
		}
		if ((file.startsWith("docs/") || file.startsWith("apps/website/src/")) && /\.(?:css|html)$/.test(file)) {
			rawFindings.push(...scanMobileTableMinWidthCss(file, scanText));
		}

		for (const f of rawFindings) {
			if (isSynthetic || findingTouchesAddedLines(f, addedLineNums)) {
				pushFinding(f, file, mapLine(f.line));
			}
		}
	}

	if (touchedShowcaseSync) {
		const syncFindings = (io.checkShowcaseSync ?? checkShowcaseSync)(rootDir);
		for (const sf of syncFindings) {
			pushFinding(sf, sf.file, sf.line);
		}
	}

	return violations;
}

/**
 * Batch339 Guard-Hardener (diff-only, 3 proven P0/P1 classes):
 *  - Class A (P0 Host-Header Poisoning): `webcal://...` or `http(s)://`/`ws(s)://` template URL
 *    interpolating `headers.host`, `x-forwarded-host`, `req.hostname`, or `reqHost`/`rawHost`
 *    (missed in `calendarSyncRoutes.ts` B303, `yandexCalendar.ts` + `vk/botRoutes.ts` B318).
 *  - Class B (P1 BigInt precision loss): single-line OR multiline
 *    `kopecksToNumericString(Number(...))` / `kopecksToRubles(Number(...))`
 *    (missed across 5 waves incl. multiline `giftCertificateStage.ts:156-157`).
 *  - Class C (P1 Ghost CSS token masked by `#hex` fallback): `var(--ghost, #hex)` across
 *    `.css`/`.ts`/`.tsx`/`.js`/`.jsx` where `--ghost` is not declared in `01-tokens.css` or any CSS/JS
 *    declaration (missed across 5 waves: `--rose-surface`, `--warning-strong`, `--info`,
 *    `--amber-surface`, `--emerald-surface`).
 */
const HOST_HEADER_POISON_RE =
	/(?:webcal:\/\/\$\{[^}]*(?:host|Host|headers|origin|hostname)[^}]*\}|(?:https?|wss?):\/\/\$\{[^}]*(?:\bheaders\s*(?:\??\.\s*(?:host|Host)|\[\s*["'`](?:x-forwarded-host|host)["'`]\s*\])|\b(?:req|request)\s*\.\s*hostname\b|\b(?:reqHost|rawHost|forwardedHost)\b)[^}]*\})/i;
const KOPECKS_NUMBER_WRAP_RE = /\bkopecksTo(?:NumericString|Rubles)\s*\(\s*Number\s*\(/m;
const GHOST_CSS_VAR_HEX_RE = /var\(\s*(--[\w-]+)\s*,\s*#[0-9a-fA-F]{3,8}\s*\)/g;
const CSS_DECL_EXTRACT_RE = /(?:^|[{;}])\s*(--[\w-]+)\s*:/g;
const CSS_AT_PROP_EXTRACT_RE = /@property\s+(--[\w-]+)/g;
const JS_CUSTOM_PROP_DECL_RE = /setProperty\(\s*["'`](--[\w-]+)["'`]|["'`](--[\w-]+)["'`]\s*:/g;

function stripCommentsPreserveLines(src) {
	return src
		.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
		.replace(/(^|[^:\\])\/\/.*$/gm, "$1");
}

function defaultCollectKnownCssTokens(rootDir) {
	const tokens = new Set();
	const webSrc = path.resolve(rootDir, "apps/web/src");
	if (!existsSync(webSrc)) return tokens;
	const stack = [webSrc];
	while (stack.length > 0) {
		const dir = stack.pop();
		let entries;
		try {
			entries = readdirSync(dir, { withFileTypes: true });
		} catch {
			continue;
		}
		for (const ent of entries) {
			if (ent.name === "node_modules" || ent.name === "dist" || ent.name === "build" || ent.name === ".vite") continue;
			const full = path.join(dir, ent.name);
			if (ent.isDirectory()) {
				stack.push(full);
				continue;
			}
			if (!ent.isFile()) continue;
			if (ent.name.endsWith(".css")) {
				const clean = stripCommentsPreserveLines(readFileSync(full, "utf8"));
				for (const m of clean.matchAll(CSS_DECL_EXTRACT_RE)) tokens.add(m[1]);
				for (const m of clean.matchAll(CSS_AT_PROP_EXTRACT_RE)) tokens.add(m[1]);
			} else if (/\.(?:tsx?|jsx?)$/.test(ent.name) && !isTestFile(full)) {
				const raw = readFileSync(full, "utf8");
				if (!raw.includes("--")) continue;
				const clean = stripCommentsPreserveLines(raw);
				for (const m of clean.matchAll(JS_CUSTOM_PROP_DECL_RE)) {
					const name = m[1] || m[2];
					if (name) tokens.add(name);
				}
			}
		}
	}
	return tokens;
}

export function checkBatch339DiffGuards(diffText, io = {}) {
	const violations = [];
	if (!diffText) return violations;
	const rootDir = path.resolve(io.rootDir ?? process.cwd());
	let cachedKnownTokens = io.knownCssTokens ?? null;
	const getKnownTokens = () => {
		if (cachedKnownTokens === null) cachedKnownTokens = defaultCollectKnownCssTokens(rootDir);
		return cachedKnownTokens;
	};

	const chunks = diffText.split(/(?=^diff --git )/m).filter((c) => c.startsWith("diff --git "));
	for (const chunk of chunks) {
		if (/^deleted file mode /m.test(chunk)) continue;
		const header = chunk.match(/^diff --git a\/.+ b\/(.+)/);
		if (!header) continue;
		const file = header[1].trim().replace(/\\/g, "/");
		if (isTestFile(file) || isDocOrScriptFile(file)) continue;

		const isJsTs = /\.(?:[cm]?[jt]sx?)$/.test(file);
		const isCss = file.endsWith(".css");
		const isPublicOriginSsot = file === "apps/api/src/lib/publicOrigin.ts";
		const isMoneySsot = file === "packages/shared/src/money.ts";
		const isWebTokenTarget = (file.startsWith("apps/web/src/") || file.startsWith("apps/website/src/")) && (isCss || isJsTs);
		if (!isJsTs && !isWebTokenTarget) continue;

		const hunks = chunk.split(/(?=^@@ )/m).filter((h) => h.startsWith("@@ "));
		for (const hunk of hunks) {
			const hLines = hunk.split("\n");
			const hm = hLines[0]?.match(/\+(\d+)/);
			let lineNum = hm ? Number.parseInt(hm[1], 10) - 1 : 0;
			let block = [];
			let inBlockComment = false;

			const flushBlock = () => {
				if (block.length === 0) return;
				const addedCleanLines = block.map((b) => b.clean);
				const joined = addedCleanLines.join("\n");
				const baseLine = block[0].lineNum;

				// Class A: P0 Host-Header Poisoning (diff-only; exempt publicOrigin.ts SSOT & comments)
				if (isJsTs && !isPublicOriginSsot) {
					for (const b of block) {
						if (!b.clean.includes("://") || !b.clean.includes("${")) continue;
						const mA = HOST_HEADER_POISON_RE.exec(b.clean);
						if (mA) {
							violations.push({
								file,
								lineNum: b.lineNum,
								pattern: {
									rule: "ANTI_BLIND_HOST_HEADER_POISONING",
									severity: "CRITICAL",
									title: "P0 Host-Header Poisoning: URL собирается из сырого `Host` / `X-Forwarded-Host` / `hostname`",
									message:
										"ГДЕ ВРЕД: подменённый заголовок `Host` / `X-Forwarded-Host` отравляет `webcal://`, webhook URL и ссылки на оплату/портал (прецеденты `calendarSyncRoutes.ts` B303, `yandexCalendar.ts` + `vk/botRoutes.ts` B318)!\n" +
										"       КАК ЧИНИТЬ: получай origin строго через `resolveSafePublicOrigin(request, { allowLocalhostFallback: false })` из `apps/api/src/lib/publicOrigin.ts` и возвращай `null` (fail-closed) если origin не доверен.",
									gateKey: "SECURITY_AND_MED_REDLINES",
								},
								codeSnippet: mA[0].trim().slice(0, 140),
							});
						}
					}
				}

				// Class B: P1 BigInt precision loss via kopecksToNumericString(Number(...)) / kopecksToRubles(Number(...))
				// Checks contiguous added block so multiline `kopecksToNumericString(\n  Number(x)\n)` is caught!
				if (isJsTs && !isMoneySsot && joined.includes("kopecksTo")) {
					const mB = KOPECKS_NUMBER_WRAP_RE.exec(joined);
					if (mB) {
						const relLine = joined.slice(0, mB.index).split("\n").length - 1;
						const hitLine = block[relLine]?.lineNum ?? baseLine;
						violations.push({
							file,
							lineNum: hitLine,
							pattern: {
								rule: "ANTI_BLIND_KOPECKS_NUMBER_PRECISION_LOSS",
								severity: "HIGH",
								title: "Потеря точности BigInt: `kopecksToNumericString(Number(...))` / `kopecksToRubles(Number(...))`",
								message:
									"ГДЕ ВРЕД: обёртка `Number(...)` перед `kopecksToNumericString` / `kopecksToRubles` теряет точность `BIGINT > 2^53` и ломает денежный леджер (5 волн: B277/B297/B312/B320/B332, в т.ч. многострочный `giftCertificateStage.ts:156-157`)!\n" +
									"       КАК ЧИНИТЬ: передавай `bigint` напрямую в `kopecksToNumericString(amountKopecks)` / `formatKopecksToRubles(amountKopecks)` без промежуточного `Number(...)`.",
								gateKey: "DICE_AUDIT",
							},
							codeSnippet: joined.slice(mB.index, mB.index + 80).replace(/\s+/g, " ").trim(),
						});
					}
				}

				// Class C: P1 Ghost CSS token masked by `#hex` fallback (diff-only; checks 01-tokens.css + all CSS/JS custom props)
				if (isWebTokenTarget && joined.includes("var(")) {
					const knownTokens = getKnownTokens();
					for (const b of block) {
						if (!b.clean.includes("var(")) continue;
						GHOST_CSS_VAR_HEX_RE.lastIndex = 0;
						let mC;
						while ((mC = GHOST_CSS_VAR_HEX_RE.exec(b.clean)) !== null) {
							const tokenName = mC[1];
							if (knownTokens.has(tokenName)) continue;
							violations.push({
								file,
								lineNum: b.lineNum,
								pattern: {
									rule: "ANTI_BLIND_GHOST_CSS_TOKEN_HEX_FALLBACK",
									severity: "HIGH",
									title: `Фантомный CSS-токен \`${tokenName}\`, замаскированный \`#hex\` fallback`,
									message:
										`ГДЕ ВРЕД: \`${tokenName}\` не объявлен ни в \`01-tokens.css\`, ни в одном CSS/JS-файле — fallback \`#hex\` рисуется во ВСЕХ темах Light/Dark/Ocean/Night и ломает контраст (5 волн: B300/B310/B313/B323/B336: \`--rose-surface\`, \`--warning-strong\`, \`--info\`, \`--amber-surface\`, \`--emerald-surface\`)!\n` +
										"       КАК ЧИНИТЬ: замени на канонический токен из `apps/web/src/styles/layers/01-tokens.css` (`--ok-bg`, `--ok-fg`, `--warn-bg`, `--warn-fg`, `--bad-bg`, `--bad-fg`, `--info-bg`, `--info-fg`, `--paper`, `--line`) либо объяви токен во всех темах.",
								gateKey: "CSS_TOKENS",
								},
								codeSnippet: mC[0],
							});
						}
					}
				}

				block = [];
			};

			for (let i = 1; i < hLines.length; i++) {
				const raw = hLines[i] ?? "";
				if (raw.startsWith("+") && !raw.startsWith("+++")) {
					lineNum++;
					const added = raw.slice(1);
					const stripped = stripCommentsKeepStrings(added, inBlockComment);
					inBlockComment = stripped.inBlock;
					const trimmed = added.trimStart();
					const isCommentOnly = trimmed.startsWith("//") || trimmed.startsWith("* ") || trimmed === "*";
					if (!isCommentOnly && stripped.code.trim().length > 0) {
						block.push({ lineNum, clean: stripped.code });
					} else {
						flushBlock();
					}
				} else {
					flushBlock();
					if (!raw.startsWith("-") && !raw.startsWith("\\")) {
						lineNum++;
						if (raw.startsWith(" ")) {
							inBlockComment = stripCommentsKeepStrings(raw.slice(1), inBlockComment).inBlock;
						}
					}
				}
			}
			flushBlock();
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
		...checkDenteSelectAndGridButtons(diffText),
		...checkPrintHtmlTemplateSafety(diffText, io),
		...checkLowModalZIndexCss(diffText, io),
		...checkDirtyDraftClobber(diffText),
		...checkTwoStepSilentZeroFallback(diffText),
		...checkHardcodedLightBgCss(diffText, io),
		...checkMobileHiddenCriticalControls(diffText, io),
		...checkUnstableAuthEffectDeps(diffText, io),
		...checkFormatPatientInitialsGuard(diffText, io),
		...checkDoubleOpacityControls(diffText),
		...checkEnvelopeItemsPrecedence(diffText, io),
		...checkFlexScrollChildrenShrink(diffText, io),
		...checkReactDuplicateKeyStatus(diffText),
		...checkBanNewSimulatorFiles(diffText),
		...checkBatch339DiffGuards(diffText, io),
		...checkRot058AstDiffGuards(diffText, io),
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
					if (p.regex.test(targetText) && (p.rule !== "ANTI_BLIND_STALE_WAREHOUSE_URL" || !/^\s*(?:\/\/|\/\*|\*)/.test(addedCode))) {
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
			let cachedCodeOnly = null;
			for (const p of FORBIDDEN_DIFF_PATTERNS) {
				if (p.onlyExt && !p.onlyExt.test(currentFile)) continue;
				const subject = p.onlyCode
					? (cachedCodeOnly ?? (cachedCodeOnly = codeOnly(effectiveLine)))
					: effectiveLine;
				if (!p.regex.test(subject)) continue;
				if (shouldSkipRuleOnLine(p, effectiveLine, lineCtx)) continue;
				violations.push({
					file: currentFile,
					lineNum: currentLineNum,
					pattern: p,
					codeSnippet: p.redactSecret ? maskSecretSnippet(trimmed, p.regex) : trimmed,
				});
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
	"test-length-nonneg-tautology",
	"test-unreached-catch-pass",
	"test-unawaited-rejects",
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
	"test-global-mutation-no-cleanup",
	"test-http-status-broad-range",
	"test-silent-db-early-return",
]);

function countTestFindingsByRule(text, file) {
	if (!text) return {};
	const res = scanTestSource(text, file);
	const grouped = {};
	for (const f of [
		...res.findings,
		...scanTestGlobalMutationNoCleanup(text, file),
		...scanTestHttpStatusBroadRange(text, file),
		...scanSilentDbEarlyReturns(text, file),
	]) {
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
	const useStaged = resolveUseStagedMode(io.stagedOnly, isAll, explicitFiles);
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
const KNOWN_OUTSIDE_ZERO_UI_BLOCK_RE =
	/const\s+KNOWN_OUTSIDE_SERVICES_ZERO_UI_EXPORTS\s*=\s*new\s+Set\(\s*\[([\s\S]*?)\]\s*\)/;
const QUOTED_EXPORT_KEY_RE = /"([^"\r\n]+::[^"\r\n]+)"/g;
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
 * Извлекает поимённый храповик KNOWN_OUTSIDE_SERVICES_ZERO_UI_EXPORTS (ROT-034 v2).
 */
export function extractKnownOutsideZeroUiApiExports(sourceText) {
	const result = new Set();
	if (!sourceText) return result;
	const block = sourceText.match(KNOWN_OUTSIDE_ZERO_UI_BLOCK_RE);
	if (!block) return result;
	for (const match of block[1].matchAll(QUOTED_EXPORT_KEY_RE)) {
		if (match[1]) result.add(match[1]);
	}
	return result;
}

function hasKnownOutsideZeroUiSet(sourceText) {
	return Boolean(sourceText && KNOWN_OUTSIDE_ZERO_UI_BLOCK_RE.test(sourceText));
}

function isExpandedScopeBootstrap(beforeText, afterText) {
	if (!beforeText || !afterText) return false;
	if (hasKnownOutsideZeroUiSet(beforeText) || !hasKnownOutsideZeroUiSet(afterText)) return false;
	// Allow one-time bootstrap ONLY when HEAD ran collectZeroUiApiExports in default services-only scope
	// and had not yet declared KNOWN_OUTSIDE_SERVICES_ZERO_UI_EXPORTS or `scope: "all"`.
	const hadZeroUiCall = /\bcollectZeroUiApiExports\s*\(/.test(beforeText);
	const hadAllScope = /\bscope\s*:\s*["']all["']/.test(beforeText);
	const nowHasAllScope = /\bscope\s*:\s*["']all["']/.test(afterText);
	return hadZeroUiCall && !hadAllScope && nowHasAllScope;
}

function findLineNumberOf(sourceText, needleOrRegex, fallbackLine = 1) {
	if (!sourceText) return fallbackLine;
	const idx =
		typeof needleOrRegex === "string"
			? sourceText.indexOf(needleOrRegex)
			: sourceText.search(needleOrRegex);
	if (idx < 0) return fallbackLine;
	return sourceText.slice(0, idx).split("\n").length;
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
 * Читает текущий KNOWN_OUTSIDE_SERVICES_ZERO_UI_EXPORTS из scripts/check-route-callers.mjs.
 */
export function loadKnownOutsideZeroUiApiExports(filePath = "scripts/check-route-callers.mjs") {
	if (!existsSync(filePath)) return new Set();
	return extractKnownOutsideZeroUiApiExports(readFileSync(filePath, "utf8"));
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
	const useStaged = resolveUseStagedMode(io.stagedOnly, isAll, explicitFiles);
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
				lineNum: findLineNumberOf(afterText, `"${routeKey}"`, findLineNumberOf(afterText, KNOWN_DEAD_ROUTES_BLOCK_RE, 1)),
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
				lineNum: findLineNumberOf(afterText, MAX_MULTI_IMPL_RE, 1),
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
				lineNum: findLineNumberOf(afterText, MAX_ZERO_UI_API_RE, 1),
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

		const beforeHasOutsideZeroSet = hasKnownOutsideZeroUiSet(beforeText);
		const afterHasOutsideZeroSet = hasKnownOutsideZeroUiSet(afterText);
		const beforeOutsideZero = extractKnownOutsideZeroUiApiExports(beforeText);
		const afterOutsideZero = extractKnownOutsideZeroUiApiExports(afterText);
		const allowOutsideBootstrap = isExpandedScopeBootstrap(beforeText, afterText);
		if (beforeHasOutsideZeroSet && !afterHasOutsideZeroSet) {
			violations.push({
				file: "scripts/check-route-callers.mjs",
				lineNum: findLineNumberOf(beforeText, KNOWN_OUTSIDE_ZERO_UI_BLOCK_RE, 1),
				pattern: {
					rule: "ANTI_ORPHAN_ROUTE_RATCHET_INFLATION",
					severity: "CRITICAL",
					title: "Попытка удалить поимённый храповик KNOWN_OUTSIDE_SERVICES_ZERO_UI_EXPORTS",
					message: "Удаление KNOWN_OUTSIDE_SERVICES_ZERO_UI_EXPORTS сбрасывает храповик ROT-034 v2! Закрывай записи по одной по мере подключения UI или 2FP-сноса.",
					gateKey: "ORPHAN_ROUTES",
				},
				codeSnippet: "KNOWN_OUTSIDE_SERVICES_ZERO_UI_EXPORTS (removed)",
			});
		}
		for (const exportKey of afterOutsideZero) {
			const isServicesSmuggle = exportKey.startsWith("apps/web/src/services/");
			if (beforeOutsideZero.has(exportKey)) continue;
			if (allowOutsideBootstrap && !isServicesSmuggle) continue;
			violations.push({
				file: "scripts/check-route-callers.mjs",
				lineNum: findLineNumberOf(afterText, `"${exportKey}"`, findLineNumberOf(afterText, KNOWN_OUTSIDE_ZERO_UI_BLOCK_RE, 1)),
				pattern: {
					rule: "ANTI_ORPHAN_ROUTE_RATCHET_INFLATION",
					severity: "CRITICAL",
					title: isServicesSmuggle
						? `Попытка спрятать services/ экспорт в KNOWN_OUTSIDE_SERVICES_ZERO_UI_EXPORTS`
						: `Попытка расширить KNOWN_OUTSIDE_SERVICES_ZERO_UI_EXPORTS (${beforeOutsideZero.size} -> ${afterOutsideZero.size})`,
					message: isServicesSmuggle
						? `Экспорт "${exportKey}" относится к apps/web/src/services/, где потолок строго 0 (MAX_ZERO_UI_CALLER_API_EXPORTS)!`
						: `Запрещено добавлять "${exportKey}" в KNOWN_OUTSIDE_SERVICES_ZERO_UI_EXPORTS! Подключи экспорт в смонтированный React UI или удали мёртвую обёртку по 2FP (ROT-034 v2).`,
					gateKey: "ORPHAN_ROUTES",
				},
				codeSnippet: `"${exportKey}"`,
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

	// Fast-path: check whether the *changed* lines of touched route files actually touch any route
	// registration, path, method, or prefix (or if a route file is new/renamed/deleted) so editing a
	// non-route line inside `routes/*.ts` skips the 50-70s full-repo client-usage scan while keeping
	// 100% enforcement whenever routes or `/api/` declarations change!
	const ROUTE_DECL_DIFF_RE =
		/\b(?:defineTenant(?:Query|Mutation|Stream|Read|Write)|definePublicRoute|defineWebhookRoute|defineStreamRoute)\s*\(|\b(?:app|fastify|server|instance|router|\w+App|\w+Scope)\.(?:get|post|put|patch|delete|head|options|route|all)\s*\(|\b(?:path|url|prefix|method)\s*:|["'`]\/api\//;
	const touchedRouteFilesDeclaringRoutes = new Set();
	for (const chunk of chunks) {
		const header = chunk.match(/^diff --git a\/(.+) b\/(.+)/);
		if (!header) continue;
		const oldFile = header[1].trim().replace(/\\/g, "/");
		const file = header[2].trim().replace(/\\/g, "/");
		if (!touchedRouteFiles.has(file)) continue;
		if (/^new file mode /m.test(chunk) || oldFile !== file) {
			touchedRouteFilesDeclaringRoutes.add(file);
			continue;
		}
		for (const rawLine of chunk.split("\n")) {
			if ((rawLine.startsWith("+") && !rawLine.startsWith("+++")) || (rawLine.startsWith("-") && !rawLine.startsWith("---"))) {
				if (ROUTE_DECL_DIFF_RE.test(rawLine.slice(1))) {
					touchedRouteFilesDeclaringRoutes.add(file);
					break;
				}
			}
		}
	}

	let cachedServerRoutesResult = null;
	const getServerRoutesOnce = () => {
		if (!cachedServerRoutesResult) cachedServerRoutesResult = collectServerRoutes();
		return cachedServerRoutesResult;
	};

	// 3. Проверка новых/изменённых маршрутов сервера на наличие живого вызывающего + Boy-Scout наряд домена
	if (touchedRouteFiles.size > 0 && !io.skipLiveRouteCallers) {
		const callersScriptAfter = readAfter("scripts/check-route-callers.mjs") ?? "";
		const knownDead = extractKnownDeadRoutes(callersScriptAfter);
		let topology = null;

		if (io.evaluateRouteTopology) {
			topology = io.evaluateRouteTopology();
		} else if (touchedRouteFilesDeclaringRoutes.size > 0) {
			try {
				const server = getServerRoutesOnce();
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
				if (classifySurface(entry.path, entry) !== surfaceInternal) continue;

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
	const touchedWebFilesWithApi = touchedWebFiles.filter((f) => {
		const txt = readAfter(f) ?? "";
		return txt.includes("/api/");
	});
	if ((touchedWebFilesWithApi.length > 0 || (io.collectServerRoutesFn && touchedWebFiles.length > 0)) && !io.skipLiveRouteCallers) {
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
				const s = getServerRoutesOnce();
				const mountedSubRoutes = [];
				for (const item of s.nonApi ?? []) {
					const relWhere = String(item.where ?? "").replace(/\\/g, "/");
					const match = PLUGIN_SUBDIR_PREFIXES.find((p) => relWhere.startsWith(p.dirPrefix));
					if (!match) continue;
					const joined = `${match.urlPrefix}${item.path === "/" ? "" : item.path}`;
					mountedSubRoutes.push({ method: item.method, path: joined });
				}
				const hwAgentRoutes = [];
				const hwAgentPath = path.resolve(process.cwd(), "electron/src/denteHwAgentServer.cjs");
				if (existsSync(hwAgentPath)) {
					const hwText = readFileSync(hwAgentPath, "utf8");
					for (const line of hwText.split(/\r?\n/)) {
						const pathMatches = [...line.matchAll(/reqPath\s*===\s*["'](\/api\/(?:hw|os)\/[a-zA-Z0-9/_-]+)["']/g)];
						if (pathMatches.length === 0) continue;
						const methods = [...line.matchAll(/req\.method\s*===\s*["'](GET|POST|PUT|PATCH|DELETE)["']/g)].map((m) => m[1]);
						if (methods.length === 0) continue;
						for (const pm of pathMatches) {
							for (const method of methods) {
								hwAgentRoutes.push({ method, path: pm[1] });
							}
						}
					}
				}
				const combined = [...s.routes, ...mountedSubRoutes, ...hwAgentRoutes];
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

	// 5. Анти-Потёмкинский страж ROT-034 v2: fast-path 0 мс если в диффе нет правок в **/*Api(Client)?.ts.
	// Если добавлена или переименована экспортируемая runtime-функция в *Api(Client)?.ts, она ОБЯЗАНА иметь >= 1
	// живого смонтированного UI-вызывающего (достижимого из main.tsx).
	const touchedApiServiceFiles = touchedWebFiles.filter((f) => {
		const relFromWebSrc = f.replace(/^apps\/web\/src\//, "");
		return isApiServiceModulePath(relFromWebSrc, { includeApiClients: true, scope: "all" });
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
					scope: "all",
					classifyReasons: true,
				});
			} else {
				zeroUiReport = collectZeroUiApiExports({
					includeApiClients: true,
					scope: "all",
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
	if (specifier.startsWith("@dental/shared/")) {
		const normalized = path.posix.normalize(`packages/shared/src/${specifier.slice("@dental/shared/".length)}`);
		return stripCodeExt(normalized).replace(/\/index$/, "");
	}
	if (specifier.startsWith(".")) {
		const dir = path.posix.dirname(importerRel);
		const normalized = path.posix.normalize(path.posix.join(dir, specifier));
		return stripCodeExt(normalized).replace(/\/index$/, "");
	}
	return null;
}

const CLEAN_CLONE_PROD_PATH_RE = /^(?:apps|packages)\/[^/]+\/src\/.+\.(?:[cm]?[jt]sx?)$/;
const CLEAN_CLONE_EXCLUDED_RE =
	/(?:^|\/)(?:scratch|node_modules|dist|build|coverage|\.git)(?:\/|$)|^docs\/(?:proofs|screenshots|archive)\//i;

function isCleanCloneProdFile(relPath) {
	const norm = String(relPath ?? "").trim().replace(/\\/g, "/").replace(/^\.\//, "");
	if (!norm || norm.endsWith(".d.ts")) return false;
	if (CLEAN_CLONE_EXCLUDED_RE.test(norm) || isTestFile(norm)) return false;
	return CLEAN_CLONE_PROD_PATH_RE.test(norm);
}

function listGitPaths(args, rootDir) {
	try {
		const raw = execFileSync("git", ["-c", "core.quotepath=false", ...args], {
			cwd: rootDir,
			encoding: "utf8",
			maxBuffer: 64 * 1024 * 1024,
		});
		return raw.split("\0").filter(Boolean).map((p) => p.replace(/\\/g, "/").replace(/^\.\//, ""));
	} catch (err) {
		process.stderr.write(
			`[check-staged-safety] warn: git ${args.join(" ")} failed: ${err instanceof Error ? err.message : String(err)}\n`,
		);
		return [];
	}
}

function extractStagedNewProdFiles(diffText) {
	const out = new Set();
	if (!diffText) return out;
	const chunks = diffText.split(/(?=^diff --git )/m).filter((c) => c.startsWith("diff --git "));
	for (const chunk of chunks) {
		if (!/^new file mode /m.test(chunk)) continue;
		const header = chunk.match(/^diff --git a\/.+ b\/(.+)/);
		if (!header) continue;
		const file = header[1].trim().replace(/\\/g, "/");
		if (isCleanCloneProdFile(file)) out.add(file);
	}
	return out;
}

/**
 * Guard-Hardener V29 (`UNTRACKED_IMPORTED_BY_TRACKED`):
 * Detects untracked production files inside `apps/*\/src` and `packages/*\/src`
 * (excluding `__tests__`, `*.test.*`, `*.spec.*`, `scratch/`, `docs/proofs/`) that are
 * actively imported by tracked code — the exact P0 clean-clone break that hit 7 modules on `main`.
 *
 * Modes:
 * - `"clean-clone"` (CLI `--check-clean-clone`): scans ALL tracked working-tree prod files and returns
 *   blocking `CRITICAL` violations (Exit 1).
 * - `"staged"` (default `pre-commit --iron-gate`): blocks ONLY when a newly added `+` import line
 *   in the staged diff points to an untracked file NOT staged in this commit (so active parallel
 *   workers with in-flight untracked files never block unrelated `--only` commits!), while returning
 *   working-tree matches in `warnings` (non-blocking).
 * - `"warn"`: returns all working-tree matches in `warnings`, `violations: []`.
 */
export function checkUntrackedImportedByTracked(options = {}) {
	const rootDir = path.resolve(options.rootDir ?? process.cwd());
	const mode = options.mode ?? "warn";
	const diffText = options.diffText ?? "";
	const io = options.io ?? {};

	const rawUntracked = Array.isArray(io.untrackedFiles)
		? io.untrackedFiles
		: listGitPaths(["ls-files", "--others", "--exclude-standard", "-z"], rootDir);
	const untrackedProd = Array.from(new Set(rawUntracked.map((p) => String(p).replace(/\\/g, "/").replace(/^\.\//, "")).filter(isCleanCloneProdFile))).sort();
	if (untrackedProd.length === 0) return { warnings: [], violations: [] };

	const stagedNewFiles =
		io.stagedNewFiles instanceof Set
			? io.stagedNewFiles
			: Array.isArray(io.stagedNewFiles)
				? new Set(io.stagedNewFiles.map((p) => String(p).replace(/\\/g, "/").replace(/^\.\//, "")))
				: extractStagedNewProdFiles(diffText);

	const untrackedByStem = new Map();
	const prefilterTokens = new Set();
	for (const f of untrackedProd) {
		const stem = stripCodeExt(f).replace(/\/index$/, "");
		untrackedByStem.set(stem, f);
		const fileBase = path.posix.basename(stripCodeExt(f));
		if (fileBase.toLowerCase() === "index") {
			const parentDir = path.posix.basename(path.posix.dirname(f));
			if (parentDir) prefilterTokens.add(parentDir);
			prefilterTokens.add("index");
		} else if (fileBase) {
			prefilterTokens.add(fileBase);
		}
	}

	const buildFinding = (importer, lineNum, target, specifier, severity) => ({
		file: importer,
		lineNum,
		target,
		specifier,
		pattern: {
			rule: "UNTRACKED_IMPORTED_BY_TRACKED",
			severity,
			title: `Отслеживаемый файл импортирует untracked прод-модуль (${path.posix.basename(target)})`,
			message:
				`ЧТО СЛОМАНО: "${importer}:${lineNum}" импортирует "${specifier}" → "${target}", но "${target}" не отслеживается в git (untracked).\n` +
				`       ГДЕ ВРЕД: clean-clone сборка/тесты на CI и у коллег упадут с ERR_MODULE_NOT_FOUND / Could not resolve (сегодня поймано 7 таких модулей на main!).\n` +
				`       КАК ПОЧИНИТЬ: добавь "${target}" в этот же коммит (\`git add "${target}"\`) или убери импорт.`,
			gateKey: "ORPHAN_ROUTES",
		},
		codeSnippet: `${specifier} -> ${target} (untracked)`,
	});

	const warnings = [];
	const violations = [];
	const seenWarnings = new Set();
	const seenViolations = new Set();

	const scanLineForUntracked = (importer, lineText, lineNum, targetBucket, seenBucket, severity, skipStagedNew) => {
		let maybeTouches = false;
		for (const tok of prefilterTokens) {
			if (lineText.includes(tok)) {
				maybeTouches = true;
				break;
			}
		}
		if (!maybeTouches) return;
		IMPORT_SPECIFIER_RE.lastIndex = 0;
		let match;
		while ((match = IMPORT_SPECIFIER_RE.exec(lineText)) !== null) {
			const spec = match[1];
			if (!spec) continue;
			const resolved = resolveImportToStem(importer, spec);
			if (!resolved || !untrackedByStem.has(resolved)) continue;
			const target = untrackedByStem.get(resolved);
			if (target === importer) continue;
			if (skipStagedNew && stagedNewFiles.has(target)) continue;
			const key = `${importer}:${target}`;
			if (seenBucket.has(key)) continue;
			seenBucket.add(key);
			targetBucket.push(buildFinding(importer, lineNum, target, spec, severity));
		}
	};

	if (mode === "staged" && diffText) {
		const chunks = diffText.split(/(?=^diff --git )/m).filter((c) => c.startsWith("diff --git "));
		for (const chunk of chunks) {
			if (/^deleted file mode /m.test(chunk)) continue;
			const header = chunk.match(/^diff --git a\/.+ b\/(.+)/);
			if (!header) continue;
			const importer = header[1].trim().replace(/\\/g, "/");
			if (!isCleanCloneProdFile(importer)) continue;
			const hunks = chunk.split(/(?=^@@ )/m).filter((h) => h.startsWith("@@ "));
			for (const hunk of hunks) {
				const hLines = hunk.split("\n");
				const hm = hLines[0]?.match(/\+(\d+)/);
				let lineNum = hm ? Number.parseInt(hm[1], 10) - 1 : 0;
				for (let i = 1; i < hLines.length; i++) {
					const raw = hLines[i] ?? "";
					if (raw.startsWith("+") && !raw.startsWith("+++")) {
						lineNum++;
						const addedCode = stripCommentsKeepStrings(raw.slice(1)).code;
						if (addedCode) {
							scanLineForUntracked(importer, addedCode, lineNum, violations, seenViolations, "CRITICAL", true);
						}
					} else if (!raw.startsWith("-") && !raw.startsWith("\\")) {
						lineNum++;
					}
				}
			}
		}
	}

	const rawTracked = Array.isArray(io.trackedFiles)
		? io.trackedFiles
		: listGitPaths(["ls-files", "--cached", "-z"], rootDir);
	const trackedProd = rawTracked.map((p) => String(p).replace(/\\/g, "/").replace(/^\.\//, "")).filter(isCleanCloneProdFile);
	const readText =
		io.readFileText ??
		((rel) => {
			const abs = path.resolve(rootDir, rel);
			if (!existsSync(abs)) return "";
			try {
				return readFileSync(abs, "utf8");
			} catch {
				return "";
			}
		});

	const tokenArr = Array.from(prefilterTokens);
	for (const importer of trackedProd) {
		const text = readText(importer);
		if (!text) continue;
		let maybeTouches = false;
		for (const tok of tokenArr) {
			if (text.includes(tok)) {
				maybeTouches = true;
				break;
			}
		}
		if (!maybeTouches) continue;
		IMPORT_SPECIFIER_RE.lastIndex = 0;
		let match;
		while ((match = IMPORT_SPECIFIER_RE.exec(text)) !== null) {
			const spec = match[1];
			if (!spec) continue;
			const resolved = resolveImportToStem(importer, spec);
			if (!resolved || !untrackedByStem.has(resolved)) continue;
			const target = untrackedByStem.get(resolved);
			if (target === importer) continue;
			const key = `${importer}:${target}`;
			const lineNum = text.slice(0, match.index).split("\n").length;
			if (mode === "clean-clone") {
				if (seenViolations.has(key)) continue;
				seenViolations.add(key);
				violations.push(buildFinding(importer, lineNum, target, spec, "CRITICAL"));
			} else {
				if (seenViolations.has(key) || seenWarnings.has(key) || stagedNewFiles.has(target)) continue;
				seenWarnings.add(key);
				warnings.push(buildFinding(importer, lineNum, target, spec, "WARN"));
			}
		}
	}

	return { warnings, violations };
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

	const isI18nLocaleDictFile = (f) => /^apps\/web\/src\/i18n\/dictionaries\/[a-z]{2,3}(?:-[A-Za-z0-9]+)*\/[a-z][a-z0-9_-]*\.ts$/.test(f);
	const duplicateHints = [];
	for (const file of newProdFiles) {
		const ws = workspaceOf(file);
		const stem = stripCodeExt(path.posix.basename(file)).toLowerCase();
		const isDict = isI18nLocaleDictFile(file);
		const twins = (byWsAndBase.get(`${ws}:${stem}`) ?? []).filter((p) => p !== file && !(isDict && isI18nLocaleDictFile(p)));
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

/**
 * Guard-Hardener V22 (`case_collision_filename`):
 * Fast O(N) Map check catching Linux/Docker case-colliding file paths (e.g. `Foo.ts` vs `foo.ts`
 * in the same directory) across tracked/untracked project files plus newly added/renamed diff entries.
 * Correctly handles intentional git case-only renames (`rename from` / `deleted file mode`).
 */
export function checkCaseCollisionFilenames(diffText = "", io = {}) {
	const rootDir = path.resolve(io.rootDir ?? process.cwd());
	let baseFiles = io.existingFiles;
	if (!Array.isArray(baseFiles)) {
		try {
			const raw = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], {
				cwd: rootDir,
				encoding: "utf8",
				maxBuffer: 64 * 1024 * 1024,
			});
			baseFiles = raw.split("\0").filter(Boolean);
		} catch {
			return [];
		}
	}

	const live = new Set(baseFiles.map((f) => String(f).trim().replace(/\\/g, "/")).filter(Boolean));
	const touched = new Set();
	if (diffText) {
		const chunks = diffText.split(/(?=^diff --git )/m).filter((c) => c.startsWith("diff --git "));
		for (const chunk of chunks) {
			const header = chunk.match(/^diff --git a\/(.+) b\/(.+)/);
			if (!header) continue;
			const oldPath = header[1].trim().replace(/\\/g, "/");
			const newPath = header[2].trim().replace(/\\/g, "/");
			const renameFrom = chunk.match(/^rename from (.+)$/m)?.[1]?.trim().replace(/\\/g, "/");
			if (/^deleted file mode /m.test(chunk)) {
				live.delete(oldPath);
				live.delete(newPath);
				continue;
			}
			if (renameFrom && renameFrom !== newPath) {
				live.delete(renameFrom);
			}
			live.add(newPath);
			touched.add(newPath);
		}
	}

	const byLower = new Map();
	for (const p of live) {
		const key = p.toLowerCase();
		const list = byLower.get(key);
		if (list) list.push(p);
		else byLower.set(key, [p]);
	}

	const violations = [];
	for (const group of byLower.values()) {
		if (group.length < 2) continue;
		const sorted = [...group].sort();
		const touchesDiff = io.checkAll === true || sorted.some((p) => touched.has(p));
		if (!touchesDiff) continue;
		const primary = sorted.find((p) => touched.has(p)) ?? sorted[0];
		violations.push({
			file: primary,
			lineNum: 1,
			pattern: {
				rule: "ANTI_BLIND_CASE_COLLISION_FILENAME",
				severity: "CRITICAL",
				title: "Коллизия имён файлов по регистру (Linux/Docker bomb)",
				message:
					`Файлы совпадают после \`.toLowerCase()\`: ${sorted.join(" ↔ ")}. На Windows/macOS они сливаются, а на Linux/Docker сборка и git ломаются! Переименуй один из файлов в уникальное имя.`,
				gateKey: "DYNAMIC_IMPORTS",
			},
			codeSnippet: sorted.join(" ↔ "),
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

const STATIC_IMPORT_SKIP_ASSET_RE =
	/(?:\?(?:raw|url|inline|worker|sharedworker)|(?:\.(?:css|scss|less|sass|svg|png|jpe?g|gif|webp|ico|woff2?|ttf|eot|json|wasm|txt|md|html|mp3|wav|ogg|dcm)))$/i;
const STATIC_IMPORT_RESOLVE_EXTS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];

function collectBindingIdentifiers(nameNode, outSet) {
	if (!nameNode) return;
	if (ts.isIdentifier(nameNode)) {
		outSet.add(nameNode.text);
		return;
	}
	if (ts.isObjectBindingPattern(nameNode) || ts.isArrayBindingPattern(nameNode)) {
		for (const el of nameNode.elements) {
			if (ts.isBindingElement(el)) collectBindingIdentifiers(el.name, outSet);
		}
	}
}

function resolveStaticImportTarget(importerAbs, spec, rootDir, existsFn, isFileFn) {
	if (!spec || STATIC_IMPORT_SKIP_ASSET_RE.test(spec)) return null;
	let candidateBase = null;
	const normImporter = importerAbs.replace(/\\/g, "/");
	const normRoot = rootDir.replace(/\\/g, "/");

	if (spec.startsWith("./") || spec.startsWith("../")) {
		candidateBase = path.resolve(path.dirname(importerAbs), spec);
	} else if (spec.startsWith("@/")) {
		const webSrc = path.resolve(rootDir, "apps/web/src");
		if (!normImporter.includes("/apps/web/")) return null;
		candidateBase = path.resolve(webSrc, spec.slice(2));
	} else if (spec === "@dental/shared") {
		candidateBase = path.resolve(rootDir, "packages/shared/src/index");
	} else if (spec.startsWith("@dental/shared/")) {
		const rest = spec.slice("@dental/shared/".length);
		const firstTry = rest.startsWith("src/")
			? path.resolve(rootDir, "packages/shared", rest)
			: path.resolve(rootDir, "packages/shared/src", rest);
		const foundFirst = resolveCandidateFile(firstTry, existsFn, isFileFn);
		if (foundFirst) return foundFirst;
		if (!rest.startsWith("src/")) {
			return resolveCandidateFile(path.resolve(rootDir, "packages/shared", rest), existsFn, isFileFn);
		}
		return null;
	} else {
		// External npm package or node: builtin
		return null;
	}

	if (!candidateBase || !candidateBase.replace(/\\/g, "/").startsWith(normRoot)) {
		return resolveCandidateFile(candidateBase, existsFn, isFileFn);
	}
	return resolveCandidateFile(candidateBase, existsFn, isFileFn);
}

function resolveCandidateFile(basePath, existsFn, isFileFn) {
	if (!basePath) return null;
	// 1. NodeNext ESM convention: `./foo.js` -> `./foo.ts` / `./foo.tsx` (and `.mjs -> .mts`, `.cjs -> .cts`, `.jsx -> .tsx`)
	const jsExtMatch = basePath.match(/\.(js|jsx|mjs|cjs)$/i);
	if (jsExtMatch) {
		const stem = basePath.slice(0, -jsExtMatch[0].length);
		const ext = jsExtMatch[1].toLowerCase();
		const tsPriority =
			ext === "mjs"
				? [".mts", ".ts", ".mjs", ".js"]
				: ext === "cjs"
					? [".cts", ".ts", ".cjs", ".js"]
					: ext === "jsx"
						? [".tsx", ".ts", ".jsx", ".js"]
						: [".ts", ".tsx", ".mts", ".js", ".jsx"];
		for (const candExt of tsPriority) {
			const cand = `${stem}${candExt}`;
			if (existsFn(cand) && isFileFn(cand)) return cand;
		}
		// Directory index fallback when someone writes `./dir.js`? No, skip.
		return null;
	}

	// 2. Exact file path (e.g., `./foo.ts` or `./foo.tsx`)
	if (existsFn(basePath) && isFileFn(basePath)) return basePath;

	// 3. Extensionless file (`./foo` -> `./foo.ts`, `./foo.tsx`, ...)
	for (const ext of STATIC_IMPORT_RESOLVE_EXTS) {
		const cand = `${basePath}${ext}`;
		if (existsFn(cand) && isFileFn(cand)) return cand;
	}

	// 4. Directory barrel (`./dir` -> `./dir/index.ts`, `./dir/index.tsx`, ...)
	for (const ext of STATIC_IMPORT_RESOLVE_EXTS) {
		const cand = path.join(basePath, `index${ext}`);
		if (existsFn(cand) && isFileFn(cand)) return cand;
	}
	return null;
}

function scriptKindForPath(filePath) {
	const lower = filePath.toLowerCase();
	if (lower.endsWith(".tsx")) return ts.ScriptKind.TSX;
	if (lower.endsWith(".jsx")) return ts.ScriptKind.JSX;
	if (lower.endsWith(".js") || lower.endsWith(".mjs") || lower.endsWith(".cjs")) return ts.ScriptKind.JS;
	return ts.ScriptKind.TS;
}

function collectModuleExports(absPath, cache, visited, ioCtx, depth = 0) {
	const normKey = absPath.replace(/\\/g, "/");
	if (cache.has(normKey)) return cache.get(normKey);
	if (visited.has(normKey)) {
		return { names: new Set(), hasDefault: false, opaque: false };
	}
	if (depth > 10) {
		return { names: new Set(), hasDefault: false, opaque: true };
	}
	visited.add(normKey);

	const sourceText = ioCtx.readText(absPath);
	if (sourceText === null || sourceText === undefined) {
		visited.delete(normKey);
		return { names: new Set(), hasDefault: false, opaque: true };
	}

	const sf = ts.createSourceFile(normKey, sourceText, ts.ScriptTarget.Latest, true, scriptKindForPath(normKey));
	const names = new Set();
	let hasDefault = false;
	let opaque = false;

	const hasModifier = (node, kind) => Boolean(node.modifiers?.some((m) => m.kind === kind));

	for (const stmt of sf.statements) {
		if (ts.isExportAssignment(stmt)) {
			if (stmt.isExportEquals) {
				opaque = true;
			} else {
				hasDefault = true;
				names.add("default");
			}
			continue;
		}
		if (ts.isExportDeclaration(stmt)) {
			if (stmt.exportClause) {
				if (ts.isNamedExports(stmt.exportClause)) {
					for (const el of stmt.exportClause.elements) {
						const exportedName = el.name.text;
						names.add(exportedName);
						if (exportedName === "default") hasDefault = true;
					}
				} else if (ts.isNamespaceExport(stmt.exportClause)) {
					names.add(stmt.exportClause.name.text);
				}
			} else if (stmt.moduleSpecifier && ts.isStringLiteral(stmt.moduleSpecifier)) {
				// `export * from "./sub"`
				const reSpec = stmt.moduleSpecifier.text;
				const targetAbs = resolveStaticImportTarget(absPath, reSpec, ioCtx.rootDir, ioCtx.existsFn, ioCtx.isFileFn);
				if (!targetAbs) {
					// External package `export * from "pkg"` -> cannot statically prove absence
					opaque = true;
				} else {
					const sub = collectModuleExports(targetAbs, cache, visited, ioCtx, depth + 1);
					for (const n of sub.names) {
						if (n !== "default") names.add(n);
					}
					if (sub.opaque) opaque = true;
				}
			}
			continue;
		}

		const isExported = hasModifier(stmt, ts.SyntaxKind.ExportKeyword);
		const isDefault = hasModifier(stmt, ts.SyntaxKind.DefaultKeyword);
		if (isDefault) {
			hasDefault = true;
			names.add("default");
		}
		if (isExported) {
			if (
				(ts.isFunctionDeclaration(stmt) ||
					ts.isClassDeclaration(stmt) ||
					ts.isInterfaceDeclaration(stmt) ||
					ts.isTypeAliasDeclaration(stmt) ||
					ts.isEnumDeclaration(stmt)) &&
				stmt.name
			) {
				names.add(stmt.name.text);
			} else if (ts.isModuleDeclaration(stmt) && ts.isIdentifier(stmt.name)) {
				names.add(stmt.name.text);
			} else if (ts.isVariableStatement(stmt)) {
				for (const decl of stmt.declarationList.declarations) {
					collectBindingIdentifiers(decl.name, names);
				}
			}
		}

		// CommonJS fallback: `module.exports = ...` -> mark opaque to prevent FP
		if (
			ts.isExpressionStatement(stmt) &&
			ts.isBinaryExpression(stmt.expression) &&
			stmt.expression.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
			/^module\.exports\b|^exports\./.test(stmt.expression.left.getText(sf))
		) {
			opaque = true;
		}
	}

	visited.delete(normKey);
	const result = { names, hasDefault, opaque };
	cache.set(normKey, result);
	return result;
}

function suggestClosestExports(missingName, exportNames) {
	const needle = missingName.toLowerCase();
	const scored = [];
	for (const candidate of exportNames) {
		if (candidate === "default") continue;
		const low = candidate.toLowerCase();
		let score = 0;
		if (low.includes(needle) || needle.includes(low)) score += 3;
		if (low.slice(0, 4) === needle.slice(0, 4)) score += 2;
		const lenDiff = Math.abs(low.length - needle.length);
		if (lenDiff <= 4) score += 1;
		if (score > 0) scored.push({ candidate, score, lenDiff });
	}
	scored.sort((a, b) => b.score - a.score || a.lenDiff - b.lenDiff || a.candidate.localeCompare(b.candidate));
	return scored.slice(0, 3).map((s) => s.candidate);
}

/**
 * Быстрый AST-страж битых статических именованных импортов в диффе (Block 1):
 * ловит угаданные имена вроде `import { parseViewFromHash } from "../../../utils/routeUtils"`
 * до того, как Vite ляжет в `BootErrorBoundary`!
 * Поддерживает NodeNext `.js -> .ts/.tsx`, `/index.ts`, `@/`, `@dental/shared/*`,
 * `export * from` (до глубины 4), `export { a as b } from`, `export type`, `import type`, `export default`
 * с in-memory кэшем по файлам (`< 2с` на коммит, не сканирует весь монорепо!).
 */
export function checkBrokenStaticNamedImports(diffText, io = {}) {
	const violations = [];
	if (!diffText) return violations;
	const rootDir = path.resolve(io.rootDir ?? process.cwd());
	const readText =
		io.readFileText ??
		((absPath) => {
			if (!absPath || !existsSync(absPath)) return null;
			try {
				return readFileSync(absPath, "utf8");
			} catch (err) {
				process.stderr.write(`[check-staged-safety] warn: failed to read ${absPath}: ${err instanceof Error ? err.message : String(err)}\n`);
				return null;
			}
		});
	const existsFn = io.existsSync ?? ((p) => Boolean(p && existsSync(p)));
	const isFileFn =
		io.isFileSync ??
		((p) => {
			try {
				return statSync(p).isFile();
			} catch {
				return false;
			}
		});

	const exportCache = new Map();
	const ioCtx = { rootDir, readText, existsFn, isFileFn };
	const chunks = diffText.split(/(?=^diff --git )/m).filter((c) => c.startsWith("diff --git "));

	for (const chunk of chunks) {
		const header = chunk.match(/^diff --git a\/.+ b\/(.+)/);
		if (!header) continue;
		const relFile = header[1].trim().replace(/\\/g, "/");
		if (/^deleted file mode /m.test(chunk)) continue;
		if (!/\.(?:tsx?|mts|cts|jsx?|mjs|cjs)$/.test(relFile)) continue;
		if (isDocOrScriptFile(relFile)) continue;

		const addedLineNums = new Set();
		const addedLinesRaw = [];
		const hunks = chunk.split(/(?=^@@ )/m).filter((h) => h.startsWith("@@ "));
		for (const hunk of hunks) {
			const hLines = hunk.split("\n");
			const hm = hLines[0]?.match(/\+(\d+)/);
			let lineNum = hm ? Number.parseInt(hm[1], 10) - 1 : 0;
			for (let i = 1; i < hLines.length; i++) {
				const raw = hLines[i] ?? "";
				if (raw.startsWith("+") && !raw.startsWith("+++")) {
					lineNum++;
					addedLineNums.add(lineNum);
					addedLinesRaw.push({ lineNum, code: raw.slice(1) });
				} else if (!raw.startsWith("-") && !raw.startsWith("\\")) {
					lineNum++;
				}
			}
		}
		if (addedLineNums.size === 0) continue;
		// Quick prefilter: skip files whose added lines contain no `import` / `from` keyword
		const addedJoined = addedLinesRaw.map((l) => l.code).join("\n");
		if (!/\b(?:import|from)\b/.test(addedJoined)) continue;

		const absImporter = path.resolve(rootDir, relFile);
		const importerText = readText(absImporter);
		if (!importerText) continue;

		const sf = ts.createSourceFile(relFile, importerText, ts.ScriptTarget.Latest, true, scriptKindForPath(relFile));
		for (const stmt of sf.statements) {
			if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
			const clause = stmt.importClause;
			if (!clause) continue; // side-effect import `import "./x"`

			const startLine = sf.getLineAndCharacterOfPosition(stmt.getStart(sf)).line + 1;
			const endLine = sf.getLineAndCharacterOfPosition(stmt.getEnd()).line + 1;
			let touchesAdded = false;
			for (let ln = startLine; ln <= endLine; ln++) {
				if (addedLineNums.has(ln)) {
					touchesAdded = true;
					break;
				}
			}
			if (!touchesAdded) continue;

			const spec = stmt.moduleSpecifier.text;
			const targetAbs = resolveStaticImportTarget(absImporter, spec, rootDir, existsFn, isFileFn);
			if (!targetAbs) continue;

			const exportsInfo = collectModuleExports(targetAbs, exportCache, new Set(), ioCtx, 0);
			if (exportsInfo.opaque) continue;

			const targetRel = path.relative(rootDir, targetAbs).replace(/\\/g, "/");

			// Check default import (`import Foo from "./bar"`)
			if (clause.name && !exportsInfo.hasDefault) {
				const defLine = sf.getLineAndCharacterOfPosition(clause.name.getStart(sf)).line + 1;
				violations.push({
					file: relFile,
					lineNum: defLine,
					pattern: {
						rule: "ANTI_BROKEN_STATIC_NAMED_IMPORT",
						severity: "CRITICAL",
						title: `Битый default-импорт \`${clause.name.text}\` из "${spec}" (в ${targetRel} нет export default!)`,
						message:
							`ЧТО СЛОМАНО: модуль "${targetRel}" НЕ имеет \`export default\`, но "${relFile}:${defLine}" импортирует его по умолчанию — Vite упадёт при загрузке!\n` +
							`       КАК ЧИНИТЬ: прочитай "${targetRel}" через \`read_file\` и используй реальный именованный экспорт.`,
						gateKey: "DYNAMIC_IMPORTS",
					},
					codeSnippet: stmt.getText(sf).replace(/\s+/g, " ").slice(0, 140),
				});
			}

			// Check named imports (`import { a, b as c } from "./bar"` and `import type { T } from "./bar"`)
			if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
				for (const el of clause.namedBindings.elements) {
					const importedName = el.propertyName ? el.propertyName.text : el.name.text;
					if (exportsInfo.names.has(importedName)) continue;
					const elLine = sf.getLineAndCharacterOfPosition(el.getStart(sf)).line + 1;
					const suggestions = suggestClosestExports(importedName, exportsInfo.names);
					const hint = suggestions.length > 0 ? ` Похожие экспорты: ${suggestions.join(", ")}.` : "";
					violations.push({
						file: relFile,
						lineNum: elLine,
						pattern: {
							rule: "ANTI_BROKEN_STATIC_NAMED_IMPORT",
							severity: "CRITICAL",
							title: `Битый статический импорт \`${importedName}\` из "${spec}" (нет такого экспорта в ${targetRel}!)`,
							message:
								`ЧТО СЛОМАНО: символ \`${importedName}\` отсутствует среди экспортов "${targetRel}"! Угаданный импорт (прецедент: \`parseViewFromHash\` вместо \`viewFromHash\`) роняет весь Vite в BootErrorBoundary.${hint}\n` +
								`       КАК ЧИНИТЬ: открой "${targetRel}" через \`read_file\` / \`quick_outline\` и исправь имя импорта.`,
							gateKey: "DYNAMIC_IMPORTS",
						},
						codeSnippet: `import { ${importedName} } from "${spec}"`,
					});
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
	if (rules.has("ANTI_BROKEN_STATIC_NAMED_IMPORT")) {
		lines.push(" 2v. [БИТЫЙ ИМПОРТ]: никогда не угадывай имена экспортов — открой целевой файл через `read_file`/`quick_outline` и исправь `import { ... }`!");
	}
	if (rules.has("ANTI_BLIND_UNSUPPORTED_CLINIC_TZ_FORMAT") || rules.has("ANTI_BLIND_CRPT_MDLP_BEARER_AUTH") || rules.has("ANTI_BLIND_OVERFLOW_HIDDEN_WRAPS_STICKY")) {
		lines.push(" 2ad. [V17 GUARDS]: `formatInClinicTz` принимает только 7 шаблонов `ClinicDateFormatPattern` (без `\"DD.MM HH:mm\"` -> `undefined`), облако ЦРПТ МДЛП требует `Authorization: token ...` (не `Bearer`), а оболочки со `sticky` требуют `overflow-clip` вместо `overflow-hidden`/`!overflow-hidden`!");
	}
	if (rules.has("ANTI_BLIND_5XX_RAW_ERROR_LEAK") || rules.has("ANTI_BLIND_DIRECT_INNER_HTML") || rules.has("ANTI_BLIND_RAW_DOCUMENT_WRITE") || rules.has("ANTI_BLIND_UNESCAPED_PRINT_HTML_TEMPLATE")) {
		lines.push(" 2w. [XSS / 5XX БЕЗОПАСНОСТЬ]: на HTTP 5xx отдавай безопасный русский текст (детали в `request.log.error`); в печати и DOM 0 `.innerHTML =`, `document.write` и `<!DOCTYPE html>` только с `escapeHtml`/`stripExecutablePrintScripts`!");
	}
	if (rules.has("ANTI_BLIND_ODONTOGRAM_STATIC_SVG_ID") || rules.has("ANTI_BLIND_UUIDV7_PREFIX_SLICE") || rules.has("ANTI_BLIND_API_UNREF_INTERVAL") || rules.has("ANTI_BLIND_READFILESYNC_DICOM_OR_ARCHIVE")) {
		lines.push(" 2x. [WHEELER SVG / UUIDv7 / 4GB RAM]: в одонтограмме все SVG `#id`/`url(#...)` строго с `${idPrefix}`; для номеров счетов 0 `.slice(0, 6)` на UUIDv7; на `setInterval` в API ставь `.unref()`; DICOM/архивы только потоково!");
	}
	if (rules.has("ANTI_BLIND_BUTTON_CHIP_TRUNCATE") || rules.has("ANTI_BLIND_FIXED_BOTTOM_OVERLAPS_TABBAR") || rules.has("ANTI_BLIND_NATIVE_INPUT_MONTH") || rules.has("ANTI_BLIND_DENTE_SELECT_LONG_OPTION") || rules.has("ANTI_BLIND_MOBILE_GRID_BUTTON_CRUSH") || rules.has("ANTI_BLIND_HARD_RELOAD")) {
		lines.push(" 2y. [МОБИЛЬНЫЙ UI И КОНТРОЛЫ]: 0 `truncate` на кнопках/чипах, 0 `<input type=\"month\">`, опции `<DenteSelect>` <= 42 симв., `grid-cols-2 sm:grid-cols-4`, `bottom-20 md:bottom-6` над `MobileTabBar`, 0 `window.location.reload()`!");
	}
	if (rules.has("ANTI_BLIND_PROFILE_AS_STAFF_NAME") || rules.has("ANTI_BLIND_FAKE_SERIAL_OR_REQUISITE") || rules.has("ANTI_BLIND_BICYCLE_SSOT_HELPER") || rules.has("ANTI_BLIND_8AA_CRAFT_PACKET_REGRESSION") || rules.has("ANTI_BLIND_8Y_ANESTHESIA_TOXICITY_REGRESSION") || rules.has("ANTI_BLIND_FAKE_SIMULATOR_TIMEOUT") || rules.has("ANTI_BLIND_SANPIN_BRAND_AND_PHANTOM_ACTOR")) {
		lines.push(" 2z. [АНТИ-ФЕЙКИ / 8y / 8aa / SSOT]: 0 `activeProfile.title` в ФИО, 0 фейковых серийников/лицензий/демо-ФИО/брендов СанПиН (`Смирнова А.В.`, `Melag Vacuklav`, `100% Норма`, `DENTE-CSO-`), 0 велосипедов `escapeHtml`/`formatKopecksToRub`, 0 поштучных крафт-пакетов/токсичности анестезии/`setTimeout` симуляторов!");
	}
	if (rules.has("ANTI_BLIND_JS_SLICE_ELLIPSIS") || rules.has("ANTI_BLIND_TOAST_AND_TERM_SLOP") || rules.has("ANTI_BLIND_RAW_HTML_DATE_INPUT") || rules.has("ANTI_BLIND_INITIALS_NO_LETTER_FILTER")) {
		lines.push(" 2aa. [UI/КОПИРАЙТ `ROT-044/050/051`]: убери JS `slice(0, N) + '...'` (`break-words`/`middle-truncate`), `<input>/<DenteInput type='date'>` -> `<DenteDateInput>`, «успешно подготовлен» / «зеленая зона» / «Мягкий овердрафт», и держи `/\\p{L}/gu` в `formatPatientInitials`!");
	}
	if (rules.has("ANTI_BLIND_HARDCODED_LIGHT_BG_CSS") || rules.has("ANTI_BLIND_MOBILE_HIDDEN_CRITICAL_CONTROL") || rules.has("ANTI_BLIND_MODAL_HEIGHT_OVER_88DVH") || rules.has("ANTI_BLIND_UNSTABLE_AUTH_EFFECT_DEP") || rules.has("ANTI_BLIND_STALE_WAREHOUSE_URL")) {
		lines.push(" 2ab. [DARK/MOBILE/429/WAREHOUSE `ROT-045/048/050/053`]: замени `#faf7f1/#fff8ef/#fbfefd` на `var(--paper*)` или добавь `[data-theme='dark']`, дай мобильный вход для `hidden sm/md:*`, `max-h-[88dvh]`, вместо `[auth]`/`initial* ?? []` ставь примитивы/константы, `/api/warehouse/` -> `/api/inventory/`!");
	}
	if (rules.has("ANTI_BLIND_DOUBLE_OPACITY_CONTROL") || rules.has("ANTI_BLIND_ENVELOPE_ITEMS_PRECEDENCE") || rules.has("ANTI_BLIND_FLEX_SCROLL_NO_SHRINK0") || rules.has("ANTI_BLIND_REACT_DUPLICATE_KEY_STATUS")) {
		lines.push(" 2ac. [OPACITY/ENVELOPE/FLEX/KEY L1]: убери двойной `opacity-<=60` + `disabled:opacity-*`, проверяй `payload.<domain>` раньше `payload.items`, добавляй `shrink-0` детям в `flex-col max-h-* overflow-y-auto`, заменяй `key={item.status ?? 'unknown'}` на уникальный ID/индекс!");
	}
	if ([...rules].some((r) => /API_RAW_MONEY_DIV100|UNBOUNDED_HOT_TABLE_SELECT|COCKPIT_PATIENT_PROP|UI_ROLE_SWITCHER|SVG_STATIC_ID_CHARTS|DARK_TEAL_LOW_CONTRAST|DARK_PRIMARY_SOFT|WCAG_DISABLED_MUTED|HARDCODED_RU_PLURAL|MOBILE_TABLE_MIN_WIDTH|SHOWCASE_/.test(r))) {
		lines.push(" 2ad. [ROT-058 AST]: деньги строго через `money.ts`, hot-таблицы с `.limit()`/SQL-агрегатом, скоупинг пропов кокпита, RBAC из сессии (не `selectedWorkspaceRole`), `useId()` в SVG графиков/планов, `text-[var(--primary-text)]` в Dark Mode, `formatPlural(...)`, и синхронность `docs/` <-> `assets/`!");
	}
	if ([...rules].some((r) => /DENTE_BUTTON_H_AUTO|MOBILE_MULTILINE_BUTTON|PRINT_RAW_TOOTH|TAILWIND_VAR_OPACITY|DARK_WATERMARK|TAB_FILTER_PRIMARY|MODAL_HEADER_ACTIONS|RAW_HASHCHANGE|API_DTO_ZERO|DRIZZLE_CORRELATED|PG_TX_CONCURRENT|RAW_SQL_INTERPOLATION|API_ERROR_LEAK|BAN_NEW_SIMULATOR|ROT062_EDITORIAL|HTTP_STATUS_BROAD_RANGE/.test(r))) {
		lines.push(" 2ae. [ROT-062 V4 AST]: `DenteButton multiline` на `h-auto`, `flex-col` на многострочных `<button>`, перевод `tooth.state` и `> 0` перед `-₽` в печати, явные CSS-токены в website, `:not(.doc-watermark)` в print CSS, без `variant=primary` на табах/фильтрах, `flex-wrap` в шапках модалок, `hashchange` только в `router/`, `null` вместо `?? 0` в KPI DTO, в Drizzle correlated subquery только `alias(tbl,'a1')` + литерал `\"a1\".\"id\"`, последовательные `await tx.*` без `Promise.all`, 0 `sql.raw` интерполяций и утечек `err.stack`/`5xx err.message`, бан возврата симуляторов и broad HTTP status в тестах!");
	}
	if ([...rules].some((r) => /VISIBLE_MANDATE_OR_TRACKER|VISIBLE_GPU_OR_BASE64|VISIBLE_FKEY_SHORTCUT|NATIVE_INPUT_TIME|JSX_COLON_MISSING_SPACE|RTL_BIDI_MONEY_PREFIX|UNSAFE_DANGEROUS_HTML|PG_TX_EXTERNAL_IO|UNBOUNDED_MODULE_CACHE/.test(r))) {
		lines.push(" 2af. [ROT-067 V6 AST]: 0 мандатов/ROT в UI, 0 GPU/SwiftShader/base64-placeholder, 0 (F1)/(F8) на кнопках, 0 <input type='time'> (24h DenteSelect), пробел после ':' в JSX, очистка \\u200F перед +formatMoney в <bdi>, санитайзер на dangerouslySetInnerHTML, 0 fetch/http/axios/readFileSync внутри PG TX и 0 неограниченных new Map()/Set() (BoundedTtlMap)!");
	}
	if (rules.has("UNTRACKED_IMPORTED_BY_TRACKED")) {
		lines.push(" 1b. [CLEAN-CLONE]: отслеживаемый код импортирует untracked файл — добавь этот файл через `git add <file>` в тот же коммит (или проверь `node scripts/check-staged-safety.mjs --check-clean-clone`)!");
	}
	if (rules.has("ANTI_BLIND_ORDER_804N_FAKE_SUBCODE") || rules.has("ANTI_BLIND_ORDER_804N_SEMANTIC_MISMATCH")) {
		lines.push(" 2ag. [СЕМАНТИКА 804н]: не выдумывай подкоды (`A16.07.030.004/.005`, `A16.07.008.004/.005`, `A16.07.011.001`, `A16.07.002.099`) и сверяй код↔название по Номенклатуре 804н (ОПТГ `A06.07.004` ≠ КЛКТ `A06.07.013`, фторирование `A11.07.012` ≠ анестезия `B01.003.004.*`, отбеливание `A16.07.050` ≠ гигиена `A16.07.051`, снятие пломбы `A16.07.091` ≠ лекарство в канал `A16.07.030.003`)!");
	}
	if (rules.has("ANTI_BLIND_HOST_HEADER_POISONING") || rules.has("ANTI_BLIND_KOPECKS_NUMBER_PRECISION_LOSS") || rules.has("ANTI_BLIND_GHOST_CSS_TOKEN_HEX_FALLBACK")) {
		lines.push(" 2ah. [BATCH339 P0/P1]: (A) не собирай URL из сырого `Host`/`X-Forwarded-Host` — только `resolveSafePublicOrigin(request, { allowLocalhostFallback: false })`; (B) передавай `bigint` напрямую в `kopecksToNumericString`/`formatKopecksToRubles` без `Number(...)`; (C) не маскируй необъявленные CSS-токены через `var(--ghost, #hex)` — бери токен из `01-tokens.css`!");
	}
	if (
		rules.has("ANTI_BLIND_UNUSED_CONFIRM_PARAM") ||
		rules.has("ANTI_BLIND_PHANTOM_CHAIRS_FLOOR_ONE") ||
		rules.has("ANTI_BLIND_BAKED_EXPIRY_DEFAULT") ||
		rules.has("ANTI_BLIND_FAMILY_PAYER_WALLET_CONFLATION") ||
		rules.has("ANTI_BLIND_ALERT_MISSING_TARGET_ROLES") ||
		rules.has("ANTI_BLIND_CLINIC_DOGMA_OR_RF_DEFAULT") ||
		rules.has("ANTI_BLIND_CLINIC_DOGMA_PRESET_UI")
	) {
		lines.push(" 2ai. [ZERO-DOGMA 08U / Часть 22]: [ПОЧЕМУ] вшитые РФ-догмы, проглоченные `_confirm*`, `Math.max(1, chairs)`, сроки `+2/3/5 лет`, `wallet=payer`, `targetRoles: []/null` и `\"Europe/Moscow\"` ломают реальные клиники и 323-ФЗ! [КАК ЧИНИТЬ] `409 ExtraChairsConfirmRequired`, `null`/Empty State, `expirationUnknown: true`, раздельные флаги `patient_relationships`, явный `targetRoles`, `DEFAULT_CLINIC_TIMEZONE` и opt-in `jurisdiction: \"RU\"`. [НЕ ЛЕЧИТЬ КОСТЫЛЁМ] 0 `as any`, `// eslint-disable`, `?? 0`, ослабления тестов и фиктивных `dente-allow-*`.");
	}
	if (
		rules.has("ANTI_BLIND_PHONE_SLICE_LAST_10") ||
		rules.has("ANTI_BLIND_GUESSED_BIGINT_UNIT_MULTIPLIER") ||
		rules.has("ANTI_BLIND_DENTE_BUTTON_MAX_MD_OVERRIDE")
	) {
		lines.push(" 2aj. [GUARD-HARDENER BATCH568/BATCH608]: (A) `.slice(-10)` на телефонах сталкивает страны — используй полный E.164 (`normalizePhone`); (B) не умножай `typeof x === 'bigint'` или `x <= 100n` на `100n` — передавай `*Kopecks`/`*Bps` явно; (C) после B599 размеры `<DenteButton>` живут в `:where(.dente-ui-btn[data-size=...])` — не сжимай мобильные кнопки ниже `44px`/`52px`, а `max-md:px-*`/`rounded-*`/`text-*` пиши чистым Tailwind без `[&.dente-ui-btn]:`.");
	}
	lines.push(" 9. Повтори: node scripts/check-staged-safety.mjs");
	return lines;
}

export function runSelfTest() {
	const mkDiff = (file, bodyLines) =>
		[
			`diff --git a/${file} b/${file}`,
			`--- a/${file}`,
			`+++ b/${file}`,
			`@@ -1,0 +1,${bodyLines.length} @@`,
			...bodyLines.map((l) => `+${l}`),
		].join("\n");
	const noDiskIo = { readFileText: () => null };
	const checks = [
		["api_raw_money_div100 pos", checkRot058AstDiffGuards(mkDiff("apps/api/src/services/reorder.ts", ["const r = Number(resolvedCostKop) / 100;"]), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_API_RAW_MONEY_DIV100")],
		["api_raw_money_div100 neg", checkRot058AstDiffGuards(mkDiff("apps/api/src/services/reorder.ts", ["const pct = discountPct / 100;"]), noDiskIo).length === 0],
		["unbounded_hot_table_select pos", checkRot058AstDiffGuards(mkDiff("apps/api/src/services/reorder.ts", ["const rows = await tx.select().from(inventoryTransactions).where(eq(inventoryTransactions.organizationId, orgId));"]), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_UNBOUNDED_HOT_TABLE_SELECT")],
		["unbounded_hot_table_select neg", checkRot058AstDiffGuards(mkDiff("apps/api/src/services/reorder.ts", ["const rows = await tx.select().from(inventoryTransactions).where(eq(inventoryTransactions.organizationId, orgId)).limit(200);"]), noDiskIo).length === 0],
		["cockpit_patient_prop_mismatch pos", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/layout/Router.tsx", ["const p = activeVisitPatient || activePatient;", "export const R = () => <PatientCockpit activePatient={p} activeCommunicationTasks={activeCommunicationTasks} />;"]), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_COCKPIT_PATIENT_PROP_MISMATCH")],
		["ui_role_switcher_gates_api pos", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/settings/Card.tsx", ["useEffect(() => { if (selectedWorkspaceRole === 'owner') void loadLicenseApi(); }, [selectedWorkspaceRole]);"]), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_UI_ROLE_SWITCHER_GATES_API")],
		["svg_static_id_charts_print pos", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/ui/charts/Chart.tsx", ['export const C = () => <svg><defs><linearGradient id="area-grad" /></defs><path fill="url(#area-grad)" /></svg>;']), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_SVG_STATIC_ID_CHARTS_PRINT")],
		["dark_primary_soft_low_contrast pos", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/recalls/Badge.tsx", ['export const B = () => <span className="bg-[var(--primary-soft)] text-[var(--primary)]">ok</span>;']), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_DARK_PRIMARY_SOFT_LOW_CONTRAST")],
		["wcag_disabled_muted_opacity pos", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/ui/Sw.tsx", ['export const S = () => <label className="opacity-60"><span className="text-[var(--muted)]">X</span></label>;']), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_WCAG_DISABLED_MUTED_OPACITY")],
		["hardcoded_ru_plural_noun pos", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/settings/Chairs.tsx", ["export const C = ({ n }: { n: number }) => <span>{n} кресел</span>;"]), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_HARDCODED_RU_PLURAL_NOUN")],
		["mobile_table_min_width_css pos", checkRot058AstDiffGuards(mkDiff("docs/styles/t.css", [".cmp-table { min-width: 720px; }"]), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_MOBILE_TABLE_MIN_WIDTH_CSS")],
		["strict_rfc4122_uuid_regex pos", checkRot058AstDiffGuards(mkDiff("apps/api/src/routes/agent/s.ts", ["const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;"]), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_STRICT_RFC4122_UUID_REGEX")],
		["popover_bottom_edge_clamp pos", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/ui/Pop.tsx", ["const top = Math.min(window.innerHeight - 16, rect.bottom + 6);"]), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_POPOVER_BOTTOM_EDGE_CLAMP")],
		["test skip option + t.todo pos", analyzeDiff(mkDiff("apps/api/src/tests/x.test.ts", ['test("x", { skip: true }, () => {});', 'test("y", (t) => { t.todo("later"); });']), noDiskIo).length >= 2],
		// ROT-062 V4 AST self-test checks
		["dente_button_h_auto_without_multiline pos", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/booking/DocCard.tsx", ['export const C = () => <DenteButton className="h-auto w-full p-3"><div>A</div><div>B</div></DenteButton>;']), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_DENTE_BUTTON_H_AUTO_NO_MULTILINE")],
		["dente_button_h_auto_without_multiline neg", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/booking/DocCard.tsx", ['export const C = () => <DenteButton multiline className="h-auto w-full p-3"><div>A</div><div>B</div></DenteButton>;', 'export const L = () => <DenteButton variant="ghost" className="h-auto min-h-0 p-0 text-xs">Скрыть</DenteButton>;']), noDiskIo).length === 0],
		["mobile_multiline_button_missing_flex_col pos", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/ui/Flow.tsx", ['export const F = () => <button className="w-full space-y-1 text-left"><div>A</div><div>B</div></button>;']), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_MOBILE_MULTILINE_BUTTON_NO_FLEX_COL")],
		["print_raw_tooth_state_and_minus_zero pos", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/print/ToothPrintSheet.tsx", ['export const P = ({ tooth, fee }: any) => <div>{tooth.state} -{fee} ₽</div>;']), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_PRINT_RAW_TOOTH_STATE_OR_MINUS_ZERO")],
		["tailwind_var_opacity_website pos", checkRot058AstDiffGuards(mkDiff("apps/website/src/components/Card.tsx", ['export const C = () => <div className="border-[var(--primary)]/30" />;']), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_TAILWIND_VAR_OPACITY_WEBSITE")],
		["dark_watermark_override_missing_not pos", checkRot058AstDiffGuards(mkDiff("apps/web/src/styles/print.css", [".pro-a4-physical-sheet * { color: #000 !important; }"]), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_DARK_WATERMARK_OVERRIDE_NO_NOT")],
		["tab_filter_primary_variant pos", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/booking/BookingDaysRibbon.tsx", ['export const R = ({ a }: any) => <DenteButton variant={a ? "primary" : "secondary"}>Пн</DenteButton>;']), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_TAB_FILTER_PRIMARY_VARIANT")],
		["modal_header_actions_no_mobile_wrap pos", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/ui/DemoModal.tsx", ['export const M = ({ headerActions }: any) => <div className="flex items-center gap-2">{headerActions}</div>;']), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_MODAL_HEADER_ACTIONS_NO_WRAP")],
		["raw_hashchange_outside_router pos", checkRot058AstDiffGuards(mkDiff("apps/web/src/main.tsx", ['window.addEventListener("hashchange", onHash);']), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_RAW_HASHCHANGE_OUTSIDE_ROUTER")],
		["api_dto_zero_fallback_missing_field pos", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/analytics/Catalog.ts", ['const r = readNumProp(d, "rebookingPercent") ?? 0;']), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_API_DTO_ZERO_FALLBACK")],
		["drizzle_unaliased_correlated_subquery pos", checkRot058AstDiffGuards(mkDiff("apps/api/src/routes/analytics/q.ts", ['import { appointments } from "../db/schema";', 'const a1 = alias(appointments, "a1");', 'const cond = sql<boolean>`exists (select 1 from appointments a2 where a2.id <> ${a1.id})`;']), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_DRIZZLE_CORRELATED_SUBQUERY")],
		["pg_tx_concurrent_promise_all pos", checkRot058AstDiffGuards(mkDiff("apps/api/src/routes/rx.ts", ['const [a, b] = await Promise.all([tx.select().from(patients), tx.select().from(visits)]);']), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_PG_TX_CONCURRENT_PROMISE_ALL")],
		["raw_sql_string_interpolation pos", checkRot058AstDiffGuards(mkDiff("apps/api/src/routes/search.ts", ['await tx.execute(sql.raw(`SELECT * FROM patients WHERE id = ${id}`));']), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_RAW_SQL_INTERPOLATION")],
		["api_error_leak_stack_or_sql pos", checkRot058AstDiffGuards(mkDiff("apps/api/src/routes/pay.ts", ['return reply.code(500).send({ error: err.message });']), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_API_ERROR_LEAK_STACK_OR_SQL")],
		["ban_new_simulator_files pos", checkBanNewSimulatorFiles(["diff --git a/apps/web/src/components/sanpin/kraft/Tracker.tsx b/apps/web/src/components/sanpin/kraft/Tracker.tsx", "new file mode 100644", "--- /dev/null", "+++ b/apps/web/src/components/sanpin/kraft/Tracker.tsx", "@@ -0,0 +1,1 @@", "+export const x = 1;"].join("\n")).length === 1],
		["rot062_editorial_ui_block pos", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/cashbox/Refund.tsx", ['export const R = () => <p>Возврат откатывает оплату</p>;']), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_ROT062_EDITORIAL_COPY")],
		// V5 self-test checks
		["resolveUseStagedMode --files", resolveUseStagedMode(undefined, false, ["apps/web/src/App.tsx"]) === false && resolveUseStagedMode(undefined, false, []) === true && resolveUseStagedMode(true, false, ["a.ts"]) === true],
		["pg_tx_concurrent_promise_all V5 scopedTx helper", checkRot058AstDiffGuards(mkDiff("apps/api/src/routes/reports/r.ts", ["const [a, b] = await Promise.all([revenueTimeline(scope, 'day', scopedTx), doctorPerformance(scope, scopedTx)]);"]), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_PG_TX_CONCURRENT_PROMISE_ALL")],
		["visible_804n_code_in_jsx pos", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/orthodontics/A.tsx", ["export const A = () => <span>A16.07.025.001</span>;"]), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_VISIBLE_804N_CODE_IN_JSX")],
		["silent_number_nonzero_fallback pos", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/orthodontics/A.tsx", ["const v = parseFloat(rawVal) || 0.2;"]), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_SILENT_NUMBER_NONZERO_FALLBACK")],
		["prod_console_log warn pos", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/ui/X.tsx", ["console.warn('oops');"]), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_PROD_CONSOLE_LOG")],
		["ban_new_simulator_files W2 MdlpQueueService", checkBanNewSimulatorFiles(["diff --git a/apps/api/src/services/mdlp/MdlpQueueService.ts b/apps/api/src/services/mdlp/MdlpQueueService.ts", "new file mode 100644", "--- /dev/null", "+++ b/apps/api/src/services/mdlp/MdlpQueueService.ts", "@@ -0,0 +1,1 @@", "+export class MdlpQueueService {}"].join("\n")).length === 1],
		["phantom_804n_fallback pos", analyzeDiff(mkDiff("apps/web/src/components/billing/invoicesPrintHelpers.ts", ['const c = it.code || "A16.07.002";']), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_PHANTOM_804N_FALLBACK")],
		["balance_kopecks_shadows_legacy pos", analyzeDiff(mkDiff("apps/api/src/routes/family/familyGroupWriteRoutes.ts", ["const b = Number(family.balanceKopecks != null ? family.balanceKopecks : parseKopecks(family.balance));"]), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_BALANCE_KOPECKS_SHADOWS_LEGACY")],
		// V6 self-test checks
		["visible_mandate_or_tracker_leak pos", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/settings/Brand.tsx", ["export const B = () => <p>Настройки (Мандаты 8e и 8n) ROT-067</p>;"]), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_VISIBLE_MANDATE_OR_TRACKER")],
		["visible_gpu_or_base64_jargon pos", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/settings/Cbct.tsx", ['export const C = () => <input placeholder="data:image/png;base64,iVBOR..." />;']), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_VISIBLE_GPU_OR_BASE64_JARGON")],
		["visible_function_key_shortcut pos", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/inventory/Bar.tsx", ["export const B = () => <button>Подробнее (F1)</button>;"]), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_VISIBLE_FKEY_SHORTCUT")],
		["native_input_time pos", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/settings/Hours.tsx", ['export const H = () => <input type="time" />;']), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_NATIVE_INPUT_TIME")],
		["jsx_colon_missing_space pos", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/inventory/Fefo.tsx", ["export const F = ({ n }: { n: number }) => <span>Все партии:{n}</span>;"]), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_JSX_COLON_MISSING_SPACE")],
		["rtl_bidi_money_prefix pos", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/billing/Bal.tsx", ['export const B = ({ n }: { n: number }) => <bdi dir="ltr">{`+${formatMoney(n)}`}</bdi>;']), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_RTL_BIDI_MONEY_PREFIX")],
		["unsafe_dangerously_set_inner_html pos", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/print/Qr.tsx", ["export const Q = ({ svg }: { svg: string }) => <div dangerouslySetInnerHTML={{ __html: svg }} />;"]), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_UNSAFE_DANGEROUS_HTML")],
		["pg_tx_external_io pos", checkRot058AstDiffGuards(mkDiff("apps/api/src/services/pay.ts", ["await db.transaction(async (tx) => { await http.request('https://x'); });"]), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_PG_TX_EXTERNAL_IO")],
		["unbounded_module_cache pos", checkRot058AstDiffGuards(mkDiff("apps/api/src/services/cache.ts", ["const localCache = new Map();"]), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_UNBOUNDED_MODULE_CACHE")],
		// V7 self-test checks
		["unsafe_inner_html_assign pos", checkRot058AstDiffGuards(mkDiff("apps/web/src/lib/render.ts", ["export const r = (el: HTMLElement, s: string) => { el.innerHTML = s; };"]), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_UNSAFE_DANGEROUS_HTML")],
		["hook_inline_arrow_fallback_in_deps pos", checkRot058AstDiffGuards(mkDiff("apps/web/src/hooks/useX.ts", ["export function useX(opts?: { cb?: () => void }) { const cb = opts?.cb ?? (() => {}); return useCallback(() => cb(), [cb]); }"]), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_HOOK_INLINE_ARROW_DEP")],
		["cyrillic_x_in_dimension pos", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/radiology/Preset.ts", ['export const p = { nameRu: "КЛКТ сегмента 5х5 см" };']), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_CYRILLIC_X_DIMENSION")],
		["test_silent_db_early_return pos", checkTestFilesAstRegression(mkDiff("apps/api/src/tests/sample.test.ts", ["if (!dbAvailable) return;"]), { readBefore: () => "", readAfter: () => "if (!dbAvailable) return;" }).some((v) => v.pattern.rule === "ANTI_GOODHART_AST_TEST_SILENT_DB_EARLY_RETURN")],
		// V8 self-test checks
		["cyrillic_mkb_k pos", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/settings/Dx.tsx", ['export const D = () => <span>К02.1 Кариес</span>;']), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_CYRILLIC_MKB_K")],
		["cyrillic_mkb_k neg latin & stt", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/settings/Dx.tsx", ['export const D = () => <span>K02.1 Кариес</span>;']), noDiskIo).length === 0 && checkRot058AstDiffGuards(mkDiff("apps/api/src/speech/geminiBidi/dentalVocabulary.ts", ['export const V = ["К02.1"];']), noDiskIo).length === 0],
		["detox_e_audio_dev_jargon pos", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/settings/hardware/audio/Card.tsx", ['export const C = () => <span>ADSR · Готов к синтезу · 0 ms задержки · в памяти браузера</span>;']), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_DETOX_E_DEV_JARGON")],
		["detox_e_audio_dev_jargon neg barcode", checkRot058AstDiffGuards(mkDiff("apps/web/src/services/hardware/usbBarcodeScanner.ts", ['export const L = { label: "GS1 DataMatrix" };']), noDiskIo).length === 0],
		// V9 self-test checks
		["cyrillic_ascii_word_boundary pos", checkRot058AstDiffGuards(mkDiff("apps/api/src/security/mask.ts", ["const R = /\\b(?:ВИЧ|СПИД)\\b/gi;"]), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_CYRILLIC_ASCII_WORD_BOUNDARY")],
		["cyrillic_ascii_word_boundary neg", checkRot058AstDiffGuards(mkDiff("apps/api/src/security/mask.ts", ["const R = /(?<![А-Яа-яЁё])(?:ВИЧ|СПИД)(?![А-Яа-яЁё])/gi; const A = /\\bUUID\\b/i;"]), noDiskIo).length === 0],
		// V10 self-test checks
		["fetch_manual_content_length_without_duplex pos", checkRot058AstDiffGuards(mkDiff("apps/api/src/services/s3.ts", ['await fetch(url, { method: "PUT", headers: { "Content-Length": String(buf.length) }, body: buf });']), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_FETCH_MANUAL_CONTENT_LENGTH_WITHOUT_DUPLEX")],
		["fetch_manual_content_length_without_duplex neg", checkRot058AstDiffGuards(mkDiff("apps/api/src/services/s3.ts", ['await fetch(url, { method: "PUT", headers: { "Content-Length": String(n) }, body: s, duplex: "half" }); reply.header("content-length", "1"); const l = res.headers.get("content-length");']), noDiskIo).length === 0],
		["cyrillic_followed_by_ascii_word_class pos", checkRot058AstDiffGuards(mkDiff("apps/api/src/services/mask.ts", ["const R = /сним\\w*/i;"]), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_CYRILLIC_ASCII_WORD_CLASS")],
		["cyrillic_followed_by_ascii_word_class neg", checkRot058AstDiffGuards(mkDiff("apps/api/src/services/mask.ts", ["const R = /сним\\p{L}*/iu; const U = /[\\wа-яё-]+/gi;"]), noDiskIo).length === 0],
		["css_teal_dark_text_without_dark_override pos", checkRot058AstDiffGuards(mkDiff("apps/web/src/styles/chip.css", [".chip { color: var(--teal-dark); }"]), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_CSS_TEAL_DARK_NO_DARK_OVERRIDE")],
		["css_teal_dark_text_without_dark_override neg", checkRot058AstDiffGuards(mkDiff("apps/web/src/styles/chip.css", ['.chip { color: var(--teal-dark); } :root[data-theme="dark"] .chip { color: var(--primary-text); }']), noDiskIo).length === 0],
		["dente_button_ghost_with_bg pos", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/settings/Switch.tsx", ['export const S = () => <DenteButton variant="ghost" className="rounded-full bg-[var(--paper-soft)]">On</DenteButton>;']), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_DENTE_BUTTON_GHOST_WITH_BG")],
		["dente_button_ghost_with_bg neg", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/settings/Switch.tsx", ['export const S = () => <DenteButton variant="ghost" className="rounded-full hover:bg-[var(--paper-soft)]">On</DenteButton>;']), noDiskIo).length === 0],
		// V12 self-test checks
		["vault_secret_key_split_brain pos", checkRot058AstDiffGuards(mkDiff("apps/web/src/features/settings-onboarding/sections/Test.tsx", ['export const T = () => <ClinicSecretVaultInput secretKey="integrations.ghost.token" />;']), { ...noDiskIo, vaultContext: { registryKeys: new Set(["integrations.telegram.bot_token"]), apiReaderKeys: new Set(["integrations.telegram.bot_token"]) } }).some((v) => v.pattern.rule === "ANTI_BLIND_VAULT_SECRET_KEY_SPLIT_BRAIN")],
		["vault_secret_key_split_brain neg", checkRot058AstDiffGuards(mkDiff("apps/web/src/features/settings-onboarding/sections/Test.tsx", ['export const T = () => <ClinicSecretVaultInput secretKey="integrations.telegram.bot_token" />;']), { ...noDiskIo, vaultContext: { registryKeys: new Set(["integrations.telegram.bot_token"]), apiReaderKeys: new Set(["integrations.telegram.bot_token"]) } }).length === 0],
		["zod_safeparse_silent_empty_fallback pos", checkRot058AstDiffGuards(mkDiff("apps/web/src/services/fooApi.ts", ["const parsed = s.safeParse(x); if (!parsed.success) return [];"]), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_ZOD_SAFEPARSE_SILENT_EMPTY_FALLBACK")],
		["zod_safeparse_silent_empty_fallback neg", checkRot058AstDiffGuards(mkDiff("apps/web/src/services/fooApi.ts", ["const parsed = s.safeParse(x); if (!parsed.success) { clientLogger.warn(parsed.error); throw new Error('bad'); }"]), noDiskIo).length === 0],
		["unscoped_dente_localstorage_key pos", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/visit/Draft.ts", ['localStorage.setItem("dente_pending_checkout", "{}");']), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_UNSCOPED_DENTE_LOCALSTORAGE_KEY")],
		["unscoped_dente_localstorage_key neg", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/visit/Draft.ts", ['localStorage.setItem("dente_theme", "dark");']), noDiskIo).length === 0],
		["hardcoded_fiscal_owner_or_tax_system pos", checkRot058AstDiffGuards(mkDiff("apps/api/src/services/pay.ts", ['export const cfg = { fiscalizationOwner: "local_kkt", taxSystem: "usn_income" };']), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_HARDCODED_FISCAL_OWNER_OR_TAX_SYSTEM")],
		["hardcoded_fiscal_owner_or_tax_system neg", checkRot058AstDiffGuards(mkDiff("apps/api/src/services/pay.ts", ['export const cfg = { fiscalizationOwner: resolved.owner, taxSystem: resolved.taxSystem };']), noDiskIo).length === 0],
		["local_brand_preset_clone_outside_shared pos", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/visit/Preset.ts", ['export const P = { name: "Имплантат Osstem TS III" };']), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_LOCAL_BRAND_PRESET_CLONE")],
		["local_brand_preset_clone_outside_shared neg", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/visit/Preset.ts", ['export const P = { name: "Имплантат титановый SLA" };']), noDiskIo).length === 0],
		// Guard-Hardener V16 self-test checks
		["ui_hardcoded_brand_extended pos", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/lab/NewCard.tsx", ['export const C = () => <span>Коронка Prettau e.max</span>;']), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_HARDCODED_BRAND_UI")],
		["ui_hardcoded_brand_extended neg", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/lab/NewCard.tsx", ['export const C = (s: { maxIsq: number; raw: string }) => s.raw.includes("e.max") ? <span>{s.maxIsq}</span> : null;']), noDiskIo).length === 0],
		// Wave 9 Order 804n self-test checks
		["order_804n_fake_subcode pos", checkRot058AstDiffGuards(mkDiff("apps/api/src/services/inventory/bomSeeds/bad.ts", ['export const B = { serviceCode: "A16.07.030.004" };']), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_ORDER_804N_FAKE_SUBCODE")],
		["order_804n_semantic_mismatch pos", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/visit/Bad.ts", ['export const S = { code: "A11.07.012", title: "Анестезия инфильтрационная" };']), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_ORDER_804N_SEMANTIC_MISMATCH")],
		["order_804n_semantic_mismatch neg cement", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/visit/Ok.ts", ['export const S = { code: "A16.07.002.001", title: "Пломба из стоматологического цемента" };']), noDiskIo).length === 0],
		["order_804n_startswith_mismatch pos", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/visit/Bad.ts", ['export const f = (t: string, c?: string) => { if (t.includes("анестези") || c?.startsWith("A11.07.012")) return 1; return 0; };']), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_ORDER_804N_SEMANTIC_MISMATCH")],
		["order_804n_startswith_fake pos", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/visit/Bad.ts", ['export const f = (c?: string) => { if (c?.startsWith("A16.07.030.004")) return 1; return 0; };']), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_ORDER_804N_FAKE_SUBCODE")],
		["order_804n_startswith_mismatch neg", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/visit/Ok.ts", ['export const f = (t: string, c?: string) => { if (t.includes("анестези") || c?.startsWith("B01.003.004")) return 1; return 0; };']), noDiskIo).length === 0],
		// Guard-Hardener V15 self-test checks
		["v15 resolveDiffModeFlags --worktree", (() => { const f = resolveDiffModeFlags(["--worktree"]); return f.isWorktree && f.isAll && f.includeUntracked; })()],
		["v15 filterUntrackedCodeFiles ignores scratch/proofs", JSON.stringify(filterUntrackedCodeFiles(["scratch/junk.ts", "docs/proofs/a/b.ts", "apps/api/src/a.ts", "docs/readme.md"])) === '["apps/api/src/a.ts"]'],
		["v15 timeless warning pos", checkTimelessModelHardcodeWarnings(mkDiff("apps/web/src/components/copilot/NewUi.tsx", ['const m = "gemini-3.6-flash";'])).length === 1],
		["v15 timeless warning neg allowlist+comment+test", checkTimelessModelHardcodeWarnings([mkDiff("apps/api/src/ai/modelManifestV2.ts", ['const m = "gemini-3.6-flash";']), mkDiff("apps/api/src/ai/harness/discovery/domainCatalog.ts", ["// 18 доменов CRM"]), mkDiff("apps/web/src/components/copilot/__tests__/x.test.tsx", ['const m = "gpt-4o";'])].join("\n")).length === 0],
		// Guard-Hardener V18 self-test checks
		["v18 acquiring_amount_silent_zero_fallback pos", checkRot058AstDiffGuards(mkDiff("apps/api/src/services/acquiring/newAdapter.ts", ['const amt = readBigIntProp(data, "amount") ?? 0n;']), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_ACQUIRING_AMOUNT_ZERO_FALLBACK")],
		["v18 acquiring_amount_silent_zero_fallback neg", checkRot058AstDiffGuards(mkDiff("apps/api/src/services/acquiring/newAdapter.ts", ["const amt = params.amountKopecks ?? 0n;"]), noDiskIo).length === 0],
		["v18 mobile_breakpoint_768_1px_trap css pos+neg", checkRot058AstDiffGuards(mkDiff("apps/web/src/styles/x.css", ["@media (max-width: 768px) { .a { display: none; } }"]), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_MOBILE_BREAKPOINT_768_TRAP") && checkRot058AstDiffGuards(mkDiff("apps/web/src/styles/x.css", ["@media (max-width: 767.98px) { .a { display: none; } }"]), noDiskIo).length === 0],
		["v18 mobile_breakpoint_768_1px_trap ts pos+neg", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/X.tsx", ["const m = window.innerWidth <= 768;"]), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_MOBILE_BREAKPOINT_768_TRAP") && checkRot058AstDiffGuards(mkDiff("apps/web/src/components/X.tsx", ["const m = window.innerWidth < 768;"]), noDiskIo).length === 0],
		// Guard-Hardener V20 self-test checks
		["v20 web_tailwind_max_768_trap pos+neg", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/X.tsx", ['export const X = () => <div className="max-[768px]:min-h-[44px]" />;']), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_TAILWIND_MAX_768_TRAP") && checkRot058AstDiffGuards(mkDiff("apps/web/src/components/X.tsx", ['export const X = () => <div className="max-[767.98px]:min-h-[44px] max-md:h-11" />;']), noDiskIo).length === 0],
		["v20 web_dead_tailwind_rtl_variant pos+neg", checkRot058AstDiffGuards(mkDiff("apps/web/src/components/X.tsx", ['export const X = () => <span className="rtl:rotate-180" />;']), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_RTL_TRANSFORM_VARIANT") && checkRot058AstDiffGuards(mkDiff("apps/web/src/components/X.tsx", ['export const X = () => <span className="dente-rtl-mirror-icon rtl:space-x-reverse" />;']), noDiskIo).length === 0],
		["v20 ZOD_BRAND_DEFAULT e-max pos + file.max/Sparkline neg", analyzeDiff(mkDiff("packages/shared/src/a.ts", ['material: z.string().default("Винир E-max"),']), { readFileText: () => null }).some((v) => v.pattern.rule === "ANTI_BLIND_ZOD_BRAND_DEFAULT") && analyzeDiff(mkDiff("packages/shared/src/a.ts", ['ext: z.string().default("file.max"),', 'chart: z.string().default("Sparkline"),']), { readFileText: () => null }).filter((v) => v.pattern.rule === "ANTI_BLIND_ZOD_BRAND_DEFAULT").length === 0],
		// Guard-Hardener V22 self-test checks
		["v22 css_nav_animation_both pos+neg", checkRot058AstDiffGuards(mkDiff("apps/web/src/styles/nav.css", ["@media (min-width: 768px) { .sidebar .nav-item { animation: fade-up 0.2s both; } }"]), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_CSS_NAV_ANIMATION_BOTH") && checkRot058AstDiffGuards(mkDiff("apps/web/src/styles/nav.css", [".sidebar .nav-item { animation: fade-up 0.2s forwards; }"]), noDiskIo).length === 0],
		["v22 cyrillic_word_boundary scripts pos+neg", checkRot058AstDiffGuards(mkDiff("scripts/capture_sample.mjs", ["const re = /\\bГарантия\\b/i;"]), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_CYRILLIC_ASCII_WORD_BOUNDARY") && checkRot058AstDiffGuards(mkDiff("scripts/capture_sample.mjs", ["const re = /(?<![\\p{L}])Гарантия(?![\\p{L}])/iu;"]), noDiskIo).length === 0],
		["v22 case_collision_filename pos+neg", checkCaseCollisionFilenames(mkDiff("apps/web/src/components/Foo.ts", ["export const x = 1;"]), { existingFiles: ["apps/web/src/components/foo.ts"] }).some((v) => v.pattern.rule === "ANTI_BLIND_CASE_COLLISION_FILENAME") && checkCaseCollisionFilenames(mkDiff("apps/web/src/components/Bar.ts", ["export const x = 1;"]), { existingFiles: ["apps/web/src/components/foo.ts"] }).length === 0],
		// Guard-Hardener V26 self-test checks
		["v26 non_404_legacy_fetch_fallback pos+neg", checkRot058AstDiffGuards(mkDiff("apps/web/src/services/xApi.ts", ["export async function f() { const r = await fetch('/a'); if (r.ok) return r.json(); return (await fetch('/b')).json(); }"]), noDiskIo).some((v) => v.pattern.rule === "ANTI_BLIND_NON_404_LEGACY_FETCH_FALLBACK") && checkRot058AstDiffGuards(mkDiff("apps/web/src/services/xApi.ts", ["export async function f() { const r = await fetch('/a'); if (r.ok) return r.json(); if (r.status !== 404 && r.status !== 405 && r.status !== 501) throw new Error('err'); return (await fetch('/b')).json(); }"]), noDiskIo).length === 0],
		// Guard-Hardener V29 self-test checks
		["v29 clean_clone untracked_imported_by_tracked pos+neg", (() => {
			const hit = checkUntrackedImportedByTracked({
				mode: "clean-clone",
				io: {
					untrackedFiles: ["apps/web/src/components/inv/NewHelper.tsx"],
					trackedFiles: ["apps/web/src/components/inv/Panel.tsx"],
					readFileText: () => 'import { NewHelper } from "./NewHelper";',
				},
			});
			const clean = checkUntrackedImportedByTracked({
				mode: "staged",
				diffText: mkDiff("apps/web/src/components/other/Card.tsx", ["export const C = 1;"]),
				io: {
					untrackedFiles: ["apps/web/src/components/inv/NewHelper.tsx"],
					trackedFiles: ["apps/web/src/components/inv/Panel.tsx"],
					readFileText: () => 'import { NewHelper } from "./NewHelper";',
				},
			});
			return (
				hit.violations.length === 1 &&
				hit.violations[0].pattern.rule === "UNTRACKED_IMPORTED_BY_TRACKED" &&
				clean.violations.length === 0 &&
				clean.warnings.length === 1
			);
		})()],
		// Guard-Hardener V31 self-test checks
		["v31 tenant_mutation_returns_4xx_or_catches pos+neg", (() => {
			const hit = checkRot058AstDiffGuards(
				mkDiff("apps/api/src/routes/billing/bad.ts", [
					'defineTenantMutation(app, { method: "POST", path: "/api/x", permission: "x.write", handler: async ({ reply }) => {',
					'  return reply.code(400).send({ error: "Bad" });',
					"} });",
				]),
				noDiskIo,
			);
			const clean = checkRot058AstDiffGuards(
				mkDiff("apps/api/src/routes/billing/ok.ts", [
					'defineTenantMutation(app, { method: "POST", path: "/api/x", permission: "x.write", onHandlerError: async (_e, reply) => { await reply.code(400).send({}); return true; }, handler: async ({ tx, req }) => {',
					"  try { await withSavepoint(tx, async () => {}); } catch (err) { req.log.warn({ err }, 'sp'); }",
					"  return { ok: true };",
					"} });",
				]),
				noDiskIo,
			);
			return (
				hit.some((v) => v.pattern.rule === "ANTI_BLIND_TENANT_MUTATION_TX_REPLY") &&
				clean.length === 0
			);
		})()],
		// Batch339 Guard-Hardener self-test checks (diff-only Classes A/B/C)
		["b339 host_header_poisoning pos+neg", (() => {
			const hit1 = checkBatch339DiffGuards(mkDiff("apps/api/src/routes/cal.ts", ["const u = `webcal://${req.headers.host}/feed.ics`;"]));
			const hit2 = checkBatch339DiffGuards(mkDiff("apps/api/src/routes/vk.ts", ["const u = `https://${req.headers['x-forwarded-host']}/hook`;"]));
			const clean = [
				...checkBatch339DiffGuards(mkDiff("apps/api/src/lib/publicOrigin.ts", ["const u = `https://${candidateHost}`;"])),
				...checkBatch339DiffGuards(mkDiff("apps/api/src/routes/cal.ts", ["// webcal://${req.headers.host}/feed.ics"])),
				...checkBatch339DiffGuards(mkDiff("apps/api/src/routes/__tests__/cal.test.ts", ["const u = `webcal://${req.headers.host}/feed.ics`;"])),
				...checkBatch339DiffGuards(mkDiff("apps/api/src/routes/cal.ts", ["const u = `https://${safeOrigin}/feed.ics`;"])),
			];
			return hit1.length === 1 && hit2.length === 1 && clean.length === 0;
		})()],
		["b339 kopecks_number_wrap single+multiline pos+neg", (() => {
			const hitSingle = checkBatch339DiffGuards(mkDiff("apps/api/src/routes/pay.ts", ["const s = kopecksToNumericString(Number(balKop));"]));
			const hitRubles = checkBatch339DiffGuards(mkDiff("apps/api/src/routes/pay.ts", ["const r = kopecksToRubles(Number(balKop));"]));
			const hitMulti = checkBatch339DiffGuards(mkDiff("apps/api/src/routes/pay.ts", ["const s = kopecksToNumericString(", "  Number(balKop),", ");"]));
			const clean = checkBatch339DiffGuards(mkDiff("apps/api/src/routes/pay.ts", ["const s = kopecksToNumericString(balKop);"]));
			return hitSingle.length === 1 && hitRubles.length === 1 && hitMulti.length === 1 && clean.length === 0;
		})()],
		["b339 ghost_css_token_hex_fallback pos+neg", (() => {
			const tokens = new Set(["--ok-bg", "--paper"]);
			const hit = checkBatch339DiffGuards(mkDiff("apps/web/src/components/Card.tsx", ['style={{ background: "var(--amber-surface, #fffbeb)" }}']), { knownCssTokens: tokens });
			const hitCss = checkBatch339DiffGuards(mkDiff("apps/web/src/styles/x.css", [".chip { background: var(--rose-surface, #fff1f2); }"]), { knownCssTokens: tokens });
			const clean = [
				...checkBatch339DiffGuards(mkDiff("apps/web/src/components/Card.tsx", ['style={{ background: "var(--ok-bg, #dcfce7)" }}']), { knownCssTokens: tokens }),
				...checkBatch339DiffGuards(mkDiff("apps/web/src/styles/x.css", ["/* background: var(--amber-surface, #fffbeb); */"]), { knownCssTokens: tokens }),
				...checkBatch339DiffGuards(mkDiff("apps/web/src/components/__tests__/Card.test.tsx", ['style={{ background: "var(--amber-surface, #fffbeb)" }}']), { knownCssTokens: tokens }),
			];
			return hit.length === 1 && hitCss.length === 1 && clean.length === 0;
		})()],
	];
	const failed = checks.filter(([, ok]) => !ok);
	if (failed.length > 0) {
		console.error(`❌ [check-staged-safety --self-test] FAILED (${failed.map(([n]) => n).join(", ")})`);
		return 1;
	}
	console.log(`✅ [check-staged-safety --self-test] ${checks.length}/${checks.length} ROT-058/ROT-062 AST & diff checks passed.`);
	return 0;
}

export const TIMELESS_MODEL_HARDCODE_RE =
	/(?:(?<![A-Za-z0-9_])(?:gemini-\d[\w.-]*|claude-(?:\d|sonnet|opus|haiku)[\w.-]*|gpt-[45](?:\.\d+)?[\w-]*|deepseek-(?:r1|chat|reasoner|flash|v\d)[\w.-]*|whisper-(?:\d|large)[\w.-]*|gemini\s+\d+(?:\.\d+)?|claude\s+\d+(?:\.\d+)?|deepseek\s+r1)(?![\w-])|(?<![\p{L}\d])(?:[2-9]|\d{2,})\s+домен(?:ах|ов|ам|а|ы)?(?![\p{L}\d])|(?<![\p{L}\d])(?:1\d|[2-9]\d|\d{3,})\s+(?:базов\p{L}*\s+)?(?:веб-)?(?:инструмент\p{L}*|тул(?:ов|ах|ам|а|ы)?)(?![\p{L}\d]))/iu;

const TIMELESS_ALLOWLISTED_BASENAMES = new Set([
	"modelManifestV2.ts",
	"rfPolicyRouter.ts",
	"aiPrivacyFirewall.ts",
	"agentRouterCore.ts",
	"modelCapabilitiesRegistry.ts",
]);

/** Strips line and inline block comments while preserving string literals (needed to catch hardcoded model IDs). */
export function stripCommentsKeepStrings(line, initialInBlock = false) {
	let inBlock = initialInBlock;
	let out = "";
	let i = 0;
	const n = line.length;
	while (i < n) {
		if (inBlock) {
			const close = line.indexOf("*/", i);
			if (close === -1) return { code: out, inBlock: true };
			inBlock = false;
			i = close + 2;
			continue;
		}
		const ch = line[i];
		const next = line[i + 1];
		if (ch === "/" && next === "/") break;
		if (ch === "/" && next === "*") {
			const close = line.indexOf("*/", i + 2);
			if (close === -1) return { code: out, inBlock: true };
			i = close + 2;
			continue;
		}
		if (ch === '"' || ch === "'" || ch === "`") {
			const quote = ch;
			out += ch;
			i++;
			while (i < n) {
				const sc = line[i];
				out += sc;
				if (sc === "\\" && i + 1 < n) {
					i++;
					out += line[i];
				} else if (sc === quote) {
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
	return { code: out, inBlock };
}

/**
 * Non-blocking soft warning guard (Part 20 Timeless Server-Driven Runtime):
 * flags newly added hardcoded model IDs/versions or static CRM domain/tool counts
 * in `apps/web/src` UI and `apps/api/src/ai/harness` prompts/code.
 * Excludes tests, comments, and canonical registry/router files.
 */
export function checkTimelessModelHardcodeWarnings(diffText) {
	const warnings = [];
	if (!diffText) return warnings;
	const chunks = diffText.split(/(?=^diff --git )/m).filter((c) => c.startsWith("diff --git "));
	for (const chunk of chunks) {
		if (/^deleted file mode /m.test(chunk)) continue;
		const header = chunk.match(/^diff --git a\/.+ b\/(.+)/);
		if (!header) continue;
		const file = header[1].trim().replace(/\\/g, "/");
		if (!/\.(?:tsx?|jsx?)$/.test(file)) continue;
		if (!file.startsWith("apps/web/src/") && !file.startsWith("apps/api/src/ai/")) continue;
		if (isTestFile(file)) continue;
		if (TIMELESS_ALLOWLISTED_BASENAMES.has(path.posix.basename(file))) continue;

		const hunks = chunk.split(/(?=^@@ )/m).filter((h) => h.startsWith("@@ "));
		for (const hunk of hunks) {
			const hLines = hunk.split("\n");
			const hm = hLines[0]?.match(/\+(\d+)/);
			let lineNum = hm ? Number.parseInt(hm[1], 10) - 1 : 0;
			let inBlock = false;
			for (let i = 1; i < hLines.length; i++) {
				const raw = hLines[i] ?? "";
				if (raw.startsWith("+") && !raw.startsWith("+++")) {
					lineNum++;
					const addedCode = raw.slice(1);
					const stripped = stripCommentsKeepStrings(addedCode, inBlock);
					inBlock = stripped.inBlock;
					const trimmedAdded = addedCode.trimStart();
					if (trimmedAdded.startsWith("* ") || trimmedAdded === "*") continue;
					const match = stripped.code.match(TIMELESS_MODEL_HARDCODE_RE);
					if (match) {
						warnings.push({
							file,
							lineNum,
							rule: "WARN_TIMELESS_MODEL_HARDCODE",
							severity: "WARN",
							match: match[0],
							message:
								`[Timeless Часть 20] Добавлен хардкод модели/счётчика "${match[0]}". ` +
								`Подтягивай модели, лимиты и домены динамически с сервера (modelManifestV2 / GET /api/ai/model-manifest / crm_discover), сохраняя лишь вечные роли.`,
							codeSnippet: addedCode.trim().slice(0, 140),
						});
					}
				} else if (!raw.startsWith("-") && !raw.startsWith("\\")) {
					lineNum++;
					if (raw.startsWith(" ")) {
						inBlock = stripCommentsKeepStrings(raw.slice(1), inBlock).inBlock;
					}
				}
			}
		}
	}
	return warnings;
}

export function runDiffSafetyAudit(options = {}) {
	const rootDir = path.resolve(options.rootDir ?? process.cwd());
	const filesArg = options.explicitFiles ?? explicitFiles;
	const emptyFilesFlag = options.emptyFilesFlag ?? hasEmptyFilesFlag();
	if (emptyFilesFlag) {
		console.error(
			"\n❌ [DIFF SAFETY ERROR] Указан флаг --files без путей. Передайте один или несколько путей через пробел (не через запятую).\n",
		);
		return 2;
	}
	if (filesArg.length > 0) {
		const validation = validateExplicitFiles(filesArg, {
			rootDir,
			...(options.headDiffPaths !== undefined ? { headDiffPaths: options.headDiffPaths } : {}),
		});
		if (!validation.ok) {
			console.error("\n❌ [DIFF SAFETY ERROR] Переданы несуществующие пути в --files (и их нет в git diff HEAD):");
			for (const entry of validation.missing) {
				const commaHint = entry.hasComma ? " (похоже, пути склеены запятой — передавайте их через пробел!)" : "";
				console.error(`   - ${entry.raw}${commaHint}`);
			}
			console.error("Передайте существующие пути (или удалённые tracked-файлы из git diff HEAD) через пробел.\n");
			return 2;
		}
	}
	const cleanCloneMode = options.checkCleanClone ?? checkCleanClone;
	if (cleanCloneMode) {
		console.log("\n🔎 [CLEAN-CLONE GUARD] Проверка импортов tracked -> untracked в apps/*/src и packages/*/src...");
		const t0 = Date.now();
		const { violations: cleanCloneViolations } = checkUntrackedImportedByTracked({
			rootDir,
			mode: "clean-clone",
		});
		const elapsedMs = Date.now() - t0;
		if (cleanCloneViolations.length === 0) {
			console.log(`✅ [CLEAN-CLONE PASSED] 0 импортов tracked -> untracked (${elapsedMs} ms).\n`);
			return 0;
		}
		console.error("\n" + "=".repeat(80));
		console.error(`🚨 [CLEAN-CLONE FAILED] Найдено ${cleanCloneViolations.length} импортов untracked прод-файлов (${elapsedMs} ms)!`);
		console.error("=".repeat(80));
		for (let i = 0; i < cleanCloneViolations.length; i++) {
			const v = cleanCloneViolations[i];
			console.error(`[${i + 1}/${cleanCloneViolations.length}] ❌ ${v.file}:${v.lineNum} -> ${v.target}`);
			console.error(`       ${v.pattern.message}\n`);
		}
		for (const line of buildAdaptiveDiffCoaching(cleanCloneViolations)) {
			console.error(line);
		}
		return 1;
	}

	const modeLabel =
		filesArg.length > 0
			? `(--files: ${filesArg.length} шт.)`
			: isWorktree
				? "(worktree: tracked + untracked code)"
				: isAll
					? includeUntracked
						? "(все незакоммиченные + untracked code)"
						: "(все незакоммиченные файлы)"
					: "(staged diff)";
	console.log(`\n🔎 [DIFF SAFETY GUARD] Инспекция изменений ${modeLabel}...`);
	const diffText = getDiff({ rootDir, explicitFiles: filesArg });

	const cleanCloneScanMode = !isAll && filesArg.length === 0 ? "staged" : "warn";
	const cleanCloneResult = checkUntrackedImportedByTracked({
		rootDir,
		mode: cleanCloneScanMode,
		diffText,
	});
	if (cleanCloneResult.warnings.length > 0) {
		console.warn(
			`\n⚠️  [CLEAN-CLONE SOFT WARN] Найдено ${cleanCloneResult.warnings.length} working-tree импорт(ов) tracked -> untracked (НЕ блокирует чужие --only коммиты; строгий режим: --check-clean-clone):`,
		);
		for (const w of cleanCloneResult.warnings.slice(0, 10)) {
			console.warn(`   - ${w.file}:${w.lineNum} -> ${w.target}`);
		}
		if (cleanCloneResult.warnings.length > 10) {
			console.warn(`   ... и ещё ${cleanCloneResult.warnings.length - 10} шт.`);
		}
		console.warn("");
	}

	if (!diffText || diffText.trim().length === 0) {
		console.log("ℹ️  Изменений для инспекции не обнаружено. Дифф чист.\n");
		return 0;
	}

	const timelessWarnings = checkTimelessModelHardcodeWarnings(diffText);
	if (timelessWarnings.length > 0) {
		console.warn(`\n⚠️  [TIMELESS SOFT WARNING] Найдено ${timelessWarnings.length} новых упоминаний моделей/счётчиков (не блокирует коммит):`);
		for (const w of timelessWarnings.slice(0, 15)) {
			console.warn(`   - ${w.file}:${w.lineNum} -> "${w.match}" | ${w.codeSnippet}`);
		}
		if (timelessWarnings.length > 15) {
			console.warn(`   ... и ещё ${timelessWarnings.length - 15} шт.`);
		}
		console.warn(`   ↳ ${timelessWarnings[0].message}\n`);
	}

	const violations = [
		...analyzeDiff(diffText),
		...checkCaseCollisionFilenames(diffText),
		...checkDirCssCollisionInDiff(diffText),
		...checkBrokenStaticNamedImports(diffText),
		...checkTestFilesAstRegression(diffText),
		...checkRouteOrphanDiffRegression(diffText),
		...checkOrphanProdModulesAndDuplicates(diffText),
		...cleanCloneResult.violations,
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
	if (process.argv.includes("--self-test")) {
		process.exit(runSelfTest());
	}
	const code = runDiffSafetyAudit();
	process.exit(code);
}

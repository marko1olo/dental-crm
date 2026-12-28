#!/usr/bin/env node

/**
 * scripts/check-ui-purity.mjs
 *
 * AST-охранник чистоты UI, кнопок, палитры и русского языка фронтенда (DENTE CRM).
 * Аналог backend quality-ratchet.mjs для apps/web/src:
 *   - Разбирает TSX/JSX через официальный компилятор TypeScript AST (ts.createSourceFile),
 *     исключая комментарии, импорты, типы и тесты -> минимум ложных срабатываний.
 *   - Сверяет счётчики с scripts/config/ui-purity-baseline.json:
 *     любой рост долга или появление дефекта там, где потолок = 0, валит сборку с Exit Code 1
 *     и выводит UI_COPY_AND_BUTTON_PURITY манифест с координатами [ФАЙЛ:СТРОКА].
 *
 * Использование:
 *   node scripts/check-ui-purity.mjs                # Строгая проверка: любой оставшийся дефект (>0) даёт Exit Code 1!
 *   node scripts/check-ui-purity.mjs --ratchet      # Храповик (для pre-commit): падает на росте долга и правилах с порогом 0
 *   node scripts/check-ui-purity.mjs --list <rule>    # Показать точные строки [FILE:LINE] по правилу
 *   node scripts/check-ui-purity.mjs --write-baseline # Инициализация/затяжка потолков вниз
 */

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { printFailureManifesto } from "./manifests/failure-manifestos.mjs";
import {
	ALL_UI_PURITY_RULE_KEYS,
	EXTENDED_HARDCODED_BRAND_UI_RE,
	scanCssUiPurity,
	scanDuplicateResponsiveSpanText,
	scanExtendedHardcodedBrandUi,
	scanMobileBreakpoint768TrapCss,
	scanMobileBreakpoint768TrapTs,
	scanTsxUiPurity,
	scanUnsafeDangerouslySetInnerHtml,
	UI_KIT_MIGRATION_RULE_KEYS,
	UI_PURITY_GUIDANCE,
} from "./lib/ui-purity-rules.mjs";

const MIGRATION_RULE_SET = new Set(UI_KIT_MIGRATION_RULE_KEYS);
const TS_CLIENT_ALLOWED_RULES = new Set([
	"reverse_auth_token_order",
	"swallowed_fetch_or_json_fallback",
	"browser_blocking_dialog",
	"clinical_admin_secret_leak",
	"duplicate_format_kopecks_clone",
	"web_kopecks_div_100",
	"web_blind_json_parse_as",
	"inline_style_token_bypass",
	"web_tailwind_max_768_trap",
	"web_dead_tailwind_rtl_variant",
]);
const STAGED_WEB_UI_EXT_RE = /\.(?:tsx|jsx|ts|css)$/;

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const repoRoot = resolve(__dirname, "..");
const webSrcRoot = join(repoRoot, "apps", "web", "src");
const baselinePath = join(__dirname, "config", "ui-purity-baseline.json");

const SKIP_DIRS = new Set(["node_modules", "dist", ".vite", "__tests__", "tests", "scratch", "test-utils"]);

function collectUiFiles(dir, extensions) {
	const results = [];
	if (!existsSync(dir)) return results;
	const entries = readdirSync(dir, { withFileTypes: true });
	for (const entry of entries) {
		if (entry.isDirectory()) {
			if (!SKIP_DIRS.has(entry.name)) {
				results.push(...collectUiFiles(join(dir, entry.name), extensions));
			}
		} else if (entry.isFile()) {
			if (/\.(?:test|spec)\.[jt]sx?$/.test(entry.name)) continue;
			for (const ext of extensions) {
				if (entry.name.endsWith(ext)) {
					results.push(join(dir, entry.name));
					break;
				}
			}
		}
	}
	return results;
}

export function isStagedWebUiTarget(relPath) {
	const norm = String(relPath || "").replace(/\\/g, "/");
	if (!norm.startsWith("apps/web/src/")) return false;
	if (!STAGED_WEB_UI_EXT_RE.test(norm)) return false;
	if (/\.(?:test|spec)\.[jt]sx?$/.test(norm)) return false;
	const parts = norm.split("/");
	return !parts.some((seg) => SKIP_DIRS.has(seg));
}

export function scanSingleUiFile(rel, content) {
	if (rel.endsWith(".css")) {
		return scanCssUiPurity(rel, content);
	}
	if (rel.endsWith(".tsx") || rel.endsWith(".jsx")) {
		return [...scanTsxUiPurity(rel, content), ...scanUnsafeDangerouslySetInnerHtml(rel, content)];
	}
	if (rel.endsWith(".ts")) {
		return [
			...scanTsxUiPurity(rel, content).filter((f) => TS_CLIENT_ALLOWED_RULES.has(f.rule)),
			...scanUnsafeDangerouslySetInnerHtml(rel, content),
		];
	}
	return [];
}

function readGitBlobOrNull(revSpec, cwd = repoRoot) {
	try {
		return execFileSync("git", ["show", revSpec], {
			cwd,
			encoding: "utf8",
			maxBuffer: 16 * 1024 * 1024,
			stdio: ["ignore", "pipe", "ignore"],
		});
	} catch {
		return null;
	}
}

export function scanStagedUiFiles({
	stagedFiles,
	baseline,
	readIndexBlob = (rel) => readGitBlobOrNull(`:${rel}`),
	readHeadBlob = (rel) => readGitBlobOrNull(`HEAD:${rel}`),
} = {}) {
	const targets = (stagedFiles ?? []).map((f) => String(f).replace(/\\/g, "/")).filter(isStagedWebUiTarget);
	const regressions = [];
	const warnings = [];
	const limitOf = (rule) => baseline?.limits?.[rule] ?? 0;

	for (const rel of targets) {
		const afterText = readIndexBlob(rel);
		if (afterText === null) continue;
		const afterFindings = scanSingleUiFile(rel, afterText);
		if (afterFindings.length === 0) continue;

		const afterByRule = new Map();
		for (const f of afterFindings) {
			if (!afterByRule.has(f.rule)) afterByRule.set(f.rule, []);
			afterByRule.get(f.rule).push(f);
		}

		let beforeCounts = null;
		const getBeforeCount = (rule) => {
			if (beforeCounts === null) {
				beforeCounts = new Map();
				const beforeText = readHeadBlob(rel);
				if (beforeText !== null) {
					for (const f of scanSingleUiFile(rel, beforeText)) {
						beforeCounts.set(f.rule, (beforeCounts.get(f.rule) || 0) + 1);
					}
				}
			}
			return beforeCounts.get(rule) || 0;
		};

		for (const [rule, list] of afterByRule) {
			const limit = limitOf(rule);
			if (limit === 0) {
				regressions.push({ rule, file: rel, after: list.length, before: 0, limit, findings: list });
			} else {
				const before = getBeforeCount(rule);
				if (list.length > before) {
					regressions.push({ rule, file: rel, after: list.length, before, limit, findings: list });
				} else {
					warnings.push({ rule, file: rel, after: list.length, before, limit });
				}
			}
		}
	}

	return { scannedFiles: targets.length, regressions, warnings };
}

export function scanWebUiTree(targetWebRoot = webSrcRoot, baseRoot = repoRoot) {
	const tsxFiles = collectUiFiles(targetWebRoot, [".tsx", ".jsx"]);
	const tsClientFiles = collectUiFiles(targetWebRoot, [".ts"]);
	const cssFiles = collectUiFiles(targetWebRoot, [".css"]);

	const findings = [];
	const extendedBrandFindings = [];
	const mobileBreakpoint768Findings = [];
	const duplicateResponsiveSpanFindings = [];
	for (const file of tsxFiles) {
		const rel = relative(baseRoot, file).replace(/\\/g, "/");
		const content = readFileSync(file, "utf8");
		findings.push(...scanSingleUiFile(rel, content));
		if (EXTENDED_HARDCODED_BRAND_UI_RE.test(content)) {
			extendedBrandFindings.push(...scanExtendedHardcodedBrandUi(rel, content));
		}
		if (content.includes("768")) {
			mobileBreakpoint768Findings.push(...scanMobileBreakpoint768TrapTs(rel, content));
		}
		if (content.includes(":hidden") && content.includes("hidden")) {
			duplicateResponsiveSpanFindings.push(...scanDuplicateResponsiveSpanText(rel, content));
		}
	}
	for (const file of tsClientFiles) {
		const rel = relative(baseRoot, file).replace(/\\/g, "/");
		const content = readFileSync(file, "utf8");
		findings.push(...scanSingleUiFile(rel, content));
		if (EXTENDED_HARDCODED_BRAND_UI_RE.test(content)) {
			extendedBrandFindings.push(...scanExtendedHardcodedBrandUi(rel, content));
		}
		if (content.includes("768")) {
			mobileBreakpoint768Findings.push(...scanMobileBreakpoint768TrapTs(rel, content));
		}
	}
	for (const file of cssFiles) {
		const rel = relative(baseRoot, file).replace(/\\/g, "/");
		const content = readFileSync(file, "utf8");
		findings.push(...scanSingleUiFile(rel, content));
		if (content.includes("768")) {
			mobileBreakpoint768Findings.push(...scanMobileBreakpoint768TrapCss(rel, content));
		}
	}

	const counts = Object.fromEntries(ALL_UI_PURITY_RULE_KEYS.map((k) => [k, 0]));
	for (const item of findings) {
		counts[item.rule] = (counts[item.rule] || 0) + 1;
	}

	return {
		scannedTsx: tsxFiles.length + tsClientFiles.length,
		scannedCss: cssFiles.length,
		counts,
		findings,
		extendedBrandFindings,
		mobileBreakpoint768Findings,
		duplicateResponsiveSpanFindings,
	};
}

function main() {
	const args = process.argv.slice(2);
	const isStagedMode = args.includes("--staged");
	const isRatchetMode = args.includes("--ratchet");
	const isStrict = !isRatchetMode || args.includes("--strict");
	const isMigrationStrict = args.includes("--migration-strict");
	const writeBaseline = args.includes("--write-baseline");
	const noTighten = args.includes("--no-tighten");
	const listIdx = args.indexOf("--list");
	const listRule = listIdx >= 0 ? args[listIdx + 1] : null;

	let baseline = { limits: Object.fromEntries(ALL_UI_PURITY_RULE_KEYS.map((k) => [k, 0])) };
	if (existsSync(baselinePath)) {
		baseline = JSON.parse(readFileSync(baselinePath, "utf8"));
	}

	if (isStagedMode) {
		const start = Date.now();
		const stagedRaw = execFileSync("git", ["diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z"], {
			cwd: repoRoot,
			encoding: "utf8",
			maxBuffer: 32 * 1024 * 1024,
		});
		const stagedFiles = stagedRaw.split("\0").filter(Boolean);
		const res = scanStagedUiFiles({ stagedFiles, baseline });
		const elapsedMs = Date.now() - start;
		if (res.warnings.length > 0) {
			console.log(
				`⚠️ [UI PURITY STAGED] Легаси без роста (${res.warnings.map((w) => `${w.file}:${w.rule}=${w.after}/${w.before}`).join(", ")})`,
			);
		}
		if (res.regressions.length > 0) {
			console.error(`\n❌ [UI PURITY STAGED] Обнаружены регрессии в ${res.regressions.length} правилах/файлах (${elapsedMs}ms):`);
			for (const reg of res.regressions) {
				const reason = reg.limit === 0 ? `потолок 0, найдено ${reg.after}` : `рост в файле: ${reg.before} -> ${reg.after} (общий лимит ${reg.limit})`;
				console.error(`  ✗ ${reg.file} [${reg.rule}] (${reason})`);
				for (const f of reg.findings.slice(0, 5)) {
					console.error(`    - :${f.line} ${f.snippet}`);
					console.error(`      ${f.message}`);
				}
			}
			printFailureManifesto("UI_COPY_AND_BUTTON_PURITY", {
				details: res.regressions.map((r) => `${r.file} [${r.rule}]: ${r.before}->${r.after}`).join("; "),
			});
			process.exit(1);
		}
		console.log(`✅ [UI PURITY STAGED OK] проверено ${res.scannedFiles} staged UI-файлов из индекса (${elapsedMs}ms).`);
		return;
	}

	const start = Date.now();
	const scan = scanWebUiTree();
	const elapsedSec = ((Date.now() - start) / 1000).toFixed(2);

	if (writeBaseline) {
		mkdirSync(dirname(baselinePath), { recursive: true });
		const payload = {
			version: 1,
			description: "DENTE Frontend UI Purity & UI Kit Migration Ratchet (purity stays 0; UI Kit migration ceilings only fall).",
			updatedAt: new Date().toISOString(),
			limits: scan.counts,
		};
		writeFileSync(baselinePath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
		console.log(`✅ Baseline written to ${relative(repoRoot, baselinePath)} (${elapsedSec}s):`);
		console.log(scan.counts);
		return;
	}

	if (listRule) {
		const matching =
			listRule === "ui_hardcoded_brand_extended"
				? scan.extendedBrandFindings
				: listRule === "mobile_breakpoint_768_1px_trap"
					? scan.mobileBreakpoint768Findings
					: listRule === "duplicate_responsive_span_text"
						? scan.duplicateResponsiveSpanFindings
						: scan.findings.filter((f) => f.rule === listRule);
		console.log(`\n=== UI PURITY FINDINGS FOR RULE: ${listRule} (${matching.length}) ===`);
		if (UI_PURITY_GUIDANCE[listRule]) {
			console.log(`🏛️  АРХИТЕКТУРНЫЙ РАЗБОР: ${UI_PURITY_GUIDANCE[listRule]}\n`);
		}
		for (const f of matching.slice(0, 80)) {
			console.log(`  - ${f.file}:${f.line} (${f.element}): ${f.snippet}`);
			console.log(`    ${f.message}`);
		}
		return;
	}

	const regressions = [];
	const tightened = [];
	let totalDebt = 0;

	const ruleLimit = (rule) => {
		if (MIGRATION_RULE_SET.has(rule)) {
			return isMigrationStrict ? 0 : (baseline.limits?.[rule] ?? 0);
		}
		return isStrict ? 0 : (baseline.limits?.[rule] ?? 0);
	};

	for (const rule of ALL_UI_PURITY_RULE_KEYS) {
		const actual = scan.counts[rule] || 0;
		const limit = ruleLimit(rule);
		totalDebt += actual;
		if (actual > limit) {
			regressions.push({ rule, actual, limit });
		} else if (!isStrict && actual < limit && !noTighten) {
			baseline.limits[rule] = actual;
			tightened.push({ rule, prev: limit, actual });
		}
	}

	if (tightened.length > 0 && existsSync(baselinePath)) {
		baseline.updatedAt = new Date().toISOString();
		writeFileSync(baselinePath, `${JSON.stringify(baseline, null, 2)}\n`, "utf8");
	}

	console.log(`\n================================================================`);
	console.log(`DENTE CRM — FRONTEND AST UI PURITY & COPY RATCHET`);
	console.log(`================================================================`);
	console.log(`Scanned TSX/JSX: ${scan.scannedTsx} | CSS: ${scan.scannedCss} | Time: ${elapsedSec}s`);
	for (const rule of ALL_UI_PURITY_RULE_KEYS) {
		const actual = scan.counts[rule] || 0;
		const limit = ruleLimit(rule);
		const tag = actual > limit ? "❌ REGRESS" : actual === 0 ? "✅ 0" : `⚠️ ${actual}/${limit}`;
		console.log(`  ${rule.padEnd(26)} ${tag}`);
	}
	if (scan.extendedBrandFindings.length > 0) {
		console.log(
			`  ${"ui_hardcoded_brand_extended".padEnd(26)} ⚠️ ${scan.extendedBrandFindings.length} legacy (diff-blocked in check-staged-safety; --list ui_hardcoded_brand_extended)`,
		);
	}
	if (scan.mobileBreakpoint768Findings.length > 0) {
		const fileCount768 = new Set(scan.mobileBreakpoint768Findings.map((f) => f.file)).size;
		console.log(
			`  ${"mobile_breakpoint_768_1px_trap".padEnd(26)} ⚠️ ${scan.mobileBreakpoint768Findings.length} legacy in ${fileCount768} files (diff-blocked in check-staged-safety; --list mobile_breakpoint_768_1px_trap)`,
		);
	}
	if (scan.duplicateResponsiveSpanFindings.length > 0) {
		const fileCountSpan = new Set(scan.duplicateResponsiveSpanFindings.map((f) => f.file)).size;
		console.log(
			`  ${"duplicate_responsive_span_text".padEnd(26)} ⚠️ ${scan.duplicateResponsiveSpanFindings.length} legacy in ${fileCountSpan} files (diff-blocked in check-staged-safety; --list duplicate_responsive_span_text)`,
		);
	}
	console.log(`================================================================`);

	if (tightened.length > 0) {
		console.log(`🔒 UI Ratchet tightened (${tightened.map((t) => `${t.rule}: ${t.prev}->${t.actual}`).join(", ")})`);
	}

	if (regressions.length > 0) {
		const regRules = new Set(regressions.map((r) => r.rule));
		const allRegFindings = scan.findings.filter((f) => regRules.has(f.rule));
		const sampleFindings = allRegFindings.slice(0, 45);
		console.error(`\n❌ СТОП! ОБНАРУЖЕНО ${allRegFindings.length} ДЕФЕКТОВ ЧИСТОТЫ UI В ${regressions.length} ПРАВИЛАХ (КОД ВЫХОДА 1 — ХАЛТУРА НЕ ПРОЙДЁТ!):\n`);
		for (const f of sampleFindings) {
			console.error(`  ✗ ${f.file}:${f.line} [${f.rule}] (${f.element})`);
			console.error(`    ПОЧЕМУ ЭТО БРАК И КАК ЧИНИТЬ: ${f.message}`);
			console.error(`    Фрагмент: ${f.snippet}\n`);
		}
		if (allRegFindings.length > sampleFindings.length) {
			console.error(`  ... и ещё ${allRegFindings.length - sampleFindings.length} нарушений. Посмотри все по правилу: node scripts/check-ui-purity.mjs --list <rule>\n`);
		}
		printFailureManifesto("UI_COPY_AND_BUTTON_PURITY", {
			details: regressions.map((r) => `${r.rule}: ${r.actual} > допустимого лимита ${r.limit}`).join("; "),
		});
		process.exit(1);
	}

	if (totalDebt > 0) {
		console.log(`\n🧹 BOY-SCOUT FRONTEND MANDATE: остался UI Kit миграционный долг (${totalDebt} ед. — сырые контролы/модалки/заголовки).`);
		console.log(`   Переноси контролы и модалки на @/components/ui и закручивай потолок (--ratchet)!`);
		console.log(`   Детали по правилу: node scripts/check-ui-purity.mjs --list <rule>\n`);
	} else {
		console.log(`\n✅ [UI PURITY OK] 0 фронтенд-дефектов во всём дереве.\n`);
	}
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(__filename)) {
	main();
}

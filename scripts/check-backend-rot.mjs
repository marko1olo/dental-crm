#!/usr/bin/env node
/**
 * scripts/check-backend-rot.mjs
 *
 * AST-инквизитор скрытой гнили бэкенда (`apps/api/src`, `packages/shared/src`).
 * Ловит то, что компилятор `tsc` не видит:
 *   - строгие базовые правила (строго 0 дефектов: self-deadlock `db.*` в `tx`, I/O внутри TX,
 *     `session_replication_role`, `FOR UPDATE` без `ORDER BY`, UTC-сдвиг дат, `NODE_ENV==='test'`,
 *     безлимитные SELECT, SQLi интерполяция, `fetch` без `AbortSignal`, `setInterval` без `.unref()`,
 *     float `*100`/`/100`, `INNER JOIN` в деньгах, безлимитный `Map`/`Set`, ложный `200` после rollback,
 *     `ON DELETE CASCADE` в защищённых фин/клин схемах (W15), `text()` колонки дат в схемах БД (W16),
 *     клоны `formatKopecks*`/`escapeLikePattern`, 1-arg `evaluateClinicalAccess`, env-bypass,
 *     мутирующий GET, ручной `Content-Length` без `duplex`);
 *   - правила глубокого аудита (Ratchet через `scripts/config/backend-rot-baseline.json`: не растут вверх
 *     и монотонно выжигаются до 0: post-commit WS/SMS/TG/KKT внутри TX, прямое чтение `x-organization-id`/
 *     `x-clinic-id`, тихий `.limit(1)` автоподбор сущности, незапечатанные Zod-схемы без `.strict()`,
 *     `Math.max(0, ...)` на балансе/выплате, скрывающий перенос отрицательного долга, и др.).
 *
 * Использование:
 *   node scripts/check-backend-rot.mjs                  # Базовые = строго 0; миграционные <= baseline (ratchet)
 *   node scripts/check-backend-rot.mjs --strict         # Строгий 0 для ВСЕХ правил (base + migration)
 *   node scripts/check-backend-rot.mjs --ratchet        # Сверка + автоматическая затяжка потолков вниз
 *   node scripts/check-backend-rot.mjs --write-baseline # Зафиксировать актуальный срез потолков для 5 миграционных правил
 *   node scripts/check-backend-rot.mjs --list <rule>    # Все срабатывания [ФАЙЛ:СТРОКА] с подробным разбором
 *   node scripts/check-backend-rot.mjs --report-only    # Только сводка (без exit 1, для ручной разведки)
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
	BACKEND_ROT_BASE_RULE_KEYS,
	BACKEND_ROT_GUIDANCE,
	BACKEND_ROT_MIGRATION_RULE_KEYS,
	BACKEND_ROT_RULE_KEYS,
	scanAcquiringAmountSilentZeroFallback,
	scanBackendRotAst,
	scanEqUuidColUnvalidatedNonUuid,
	scanOneChairConflatedWithSoloDoctor,
	scanTenantMutationReturns4xxOrCatches,
} from "./lib/backend-rot-rules.mjs";
import { printFailureManifesto } from "./manifests/failure-manifestos.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const repoRoot = resolve(__dirname, "..");

const SCAN_DIRS = [join(repoRoot, "apps", "api", "src"), join(repoRoot, "packages", "shared", "src")];
const SKIP_DIRS = new Set(["node_modules", "dist", "__tests__", "tests", "scratch", "seeds", "migrations"]);
const BASELINE_PATH = join(__dirname, "config", "backend-rot-baseline.json");
const MIGRATION_RULE_SET = new Set(BACKEND_ROT_MIGRATION_RULE_KEYS);

function collectBackendFiles(dir) {
	const results = [];
	if (!existsSync(dir)) return results;
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (entry.isDirectory()) {
			if (!SKIP_DIRS.has(entry.name)) {
				results.push(...collectBackendFiles(join(dir, entry.name)));
			}
		} else if (entry.isFile() && /\.(?:ts|js|mjs)$/.test(entry.name) && !/\.(?:test|spec|d)\.[jt]s$/.test(entry.name)) {
			results.push(join(dir, entry.name));
		}
	}
	return results;
}

export function scanBackendRotTree(targetDirs = SCAN_DIRS, baseRoot = repoRoot) {
	const files = targetDirs.flatMap((d) => collectBackendFiles(d));
	const findings = [];
	const acquiringSilentZeroFindings = [];
	const eqUuidFindings = [];
	const tenantMutationReplyFindings = [];
	const oneChairConflatedFindings = [];
	for (const file of files) {
		const rel = relative(baseRoot, file).replace(/\\/g, "/");
		const content = readFileSync(file, "utf8");
		findings.push(...scanBackendRotAst(rel, content));
		if (rel.startsWith("apps/api/src/services/acquiring/")) {
			acquiringSilentZeroFindings.push(...scanAcquiringAmountSilentZeroFallback(rel, content));
		}
		if (rel.startsWith("apps/api/src/")) {
			eqUuidFindings.push(...scanEqUuidColUnvalidatedNonUuid(rel, content));
			tenantMutationReplyFindings.push(...scanTenantMutationReturns4xxOrCatches(rel, content));
			oneChairConflatedFindings.push(...scanOneChairConflatedWithSoloDoctor(rel, content));
		}
	}
	const counts = Object.fromEntries(BACKEND_ROT_RULE_KEYS.map((k) => [k, 0]));
	for (const f of findings) {
		counts[f.rule] = (counts[f.rule] || 0) + 1;
	}
	return { scannedFiles: files.length, counts, findings, acquiringSilentZeroFindings, eqUuidFindings, tenantMutationReplyFindings, oneChairConflatedFindings };
}

function buildBaselineLimits(counts) {
	const limits = {};
	for (const rule of BACKEND_ROT_BASE_RULE_KEYS) {
		limits[rule] = 0;
	}
	for (const rule of BACKEND_ROT_MIGRATION_RULE_KEYS) {
		limits[rule] = counts[rule] || 0;
	}
	return limits;
}

export function evaluateBackendRotRatchet(counts, baselineLimits, options = {}) {
	const isStrict = Boolean(options.isStrict);
	const isRatchetMode = Boolean(options.isRatchetMode);
	const noTighten = Boolean(options.noTighten);
	const nextLimits = { ...(baselineLimits || {}) };
	const regressions = [];
	const tightened = [];
	let baseDebt = 0;
	let migrationDebt = 0;

	const getRuleLimit = (rule) => {
		if (!MIGRATION_RULE_SET.has(rule)) return 0;
		return isStrict ? 0 : (baselineLimits?.[rule] ?? 0);
	};

	for (const rule of BACKEND_ROT_RULE_KEYS) {
		const actual = counts[rule] || 0;
		const limit = getRuleLimit(rule);
		if (MIGRATION_RULE_SET.has(rule)) {
			migrationDebt += actual;
		} else {
			baseDebt += actual;
		}

		if (actual > limit) {
			regressions.push({ rule, actual, limit });
		} else if (isRatchetMode && MIGRATION_RULE_SET.has(rule) && actual < limit && !noTighten) {
			nextLimits[rule] = actual;
			tightened.push({ rule, prev: limit, actual });
		}
	}

	return {
		ok: regressions.length === 0,
		regressions,
		tightened,
		nextLimits,
		baseDebt,
		migrationDebt,
		getRuleLimit,
	};
}

function main() {
	const args = process.argv.slice(2);
	const reportOnly = args.includes("--report-only");
	const isStrict = args.includes("--strict") || args.includes("--migration-strict");
	const isRatchetMode = args.includes("--ratchet");
	const writeBaseline = args.includes("--write-baseline");
	const noTighten = args.includes("--no-tighten");
	const listIdx = args.indexOf("--list");
	const listRule = listIdx >= 0 ? args[listIdx + 1] : null;

	const start = Date.now();
	const scan = scanBackendRotTree();
	const elapsedSec = ((Date.now() - start) / 1000).toFixed(2);

	if (listRule) {
		const matching =
			listRule === "acquiring_amount_silent_zero_fallback"
				? scan.acquiringSilentZeroFindings
				: listRule === "eq_uuid_col_unvalidated_non_uuid"
					? scan.eqUuidFindings
				: listRule === "tenant_mutation_returns_4xx_or_catches"
					? scan.tenantMutationReplyFindings
					: listRule === "one_chair_conflated_with_solo_doctor"
						? scan.oneChairConflatedFindings
						: scan.findings.filter((f) => f.rule === listRule);
		console.log(`\n=== BACKEND ROT FINDINGS: ${listRule} (${matching.length}) ===`);
		console.log(`РАЗБОР И РЕЦЕПТ ФИКСА: ${BACKEND_ROT_GUIDANCE[listRule] || ""}\n`);
		for (const f of matching) {
			console.log(`  - ${f.file}:${f.line} -> ${f.snippet}`);
		}
		return;
	}

	if (writeBaseline) {
		mkdirSync(dirname(BASELINE_PATH), { recursive: true });
		const payload = {
			version: 1,
			description:
				`DENTE Backend AST Rot Ratchet (${BACKEND_ROT_BASE_RULE_KEYS.length} base rules strictly 0; ${BACKEND_ROT_MIGRATION_RULE_KEYS.length} deep-audit migration rules only decrease toward 0).`,
			updatedAt: new Date().toISOString(),
			limits: buildBaselineLimits(scan.counts),
		};
		writeFileSync(BASELINE_PATH, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
		console.log(`✅ Baseline written to ${relative(repoRoot, BASELINE_PATH)} (${elapsedSec}s):`);
		console.log(payload.limits);
		return;
	}

	let baseline = { limits: Object.fromEntries(BACKEND_ROT_RULE_KEYS.map((k) => [k, 0])) };
	if (existsSync(BASELINE_PATH)) {
		baseline = JSON.parse(readFileSync(BASELINE_PATH, "utf8"));
	}

	const evaluation = evaluateBackendRotRatchet(scan.counts, baseline.limits, {
		isStrict,
		isRatchetMode,
		noTighten,
	});
	const { regressions, tightened, nextLimits, migrationDebt, getRuleLimit: ruleLimit } = evaluation;

	if (tightened.length > 0 && existsSync(BASELINE_PATH)) {
		baseline.limits = nextLimits;
		baseline.updatedAt = new Date().toISOString();
		writeFileSync(BASELINE_PATH, `${JSON.stringify(baseline, null, 2)}\n`, "utf8");
	}

	console.log(`\n================================================================`);
	console.log(`DENTE CRM — BACKEND AST ROT INQUISITION (PG18 / TX / AUTH / TZ)`);
	console.log(`================================================================`);
	console.log(`Scanned TypeScript files: ${scan.scannedFiles} | Time: ${elapsedSec}s`);
	for (const rule of BACKEND_ROT_RULE_KEYS) {
		const actual = scan.counts[rule] || 0;
		const limit = ruleLimit(rule);
		const tag =
			actual > limit
				? `❌ REGRESS (${actual}/${limit})`
				: actual === 0
					? "✅ 0"
					: `⚠️ ${actual}/${limit}`;
		console.log(`  ${rule.padEnd(36)} ${tag}`);
	}
	if (scan.acquiringSilentZeroFindings.length > 0) {
		console.log(
			`  ${"acquiring_amount_silent_zero_fallback".padEnd(36)} ⚠️ ${scan.acquiringSilentZeroFindings.length} legacy (diff-blocked in check-staged-safety; --list acquiring_amount_silent_zero_fallback)`,
		);
	}
	if (scan.eqUuidFindings.length > 0) {
		console.log(
			`  ${"eq_uuid_col_unvalidated_non_uuid".padEnd(36)} ⚠️ ${scan.eqUuidFindings.length} legacy (diff-blocked in check-staged-safety; --list eq_uuid_col_unvalidated_non_uuid)`,
		);
	}
	if (scan.tenantMutationReplyFindings.length > 0) {
		console.log(
			`  ${"tenant_mutation_returns_4xx_or_catches".padEnd(36)} ⚠️ ${scan.tenantMutationReplyFindings.length} legacy (diff-blocked in check-staged-safety; --list tenant_mutation_returns_4xx_or_catches)`,
		);
	}
	if (scan.oneChairConflatedFindings.length > 0) {
		console.log(
			`  ${"one_chair_conflated_with_solo_doctor".padEnd(36)} ⚠️ ${scan.oneChairConflatedFindings.length} legacy (report-only; --list one_chair_conflated_with_solo_doctor)`,
		);
	}
	console.log(`================================================================`);

	if (tightened.length > 0) {
		console.log(
			`🔒 Backend Rot Ratchet tightened (${tightened.map((t) => `${t.rule}: ${t.prev}->${t.actual}`).join(", ")})`,
		);
	}

	if (regressions.length > 0) {
		const regRules = new Set(regressions.map((r) => r.rule));
		const regFindings = scan.findings.filter((f) => regRules.has(f.rule));
		console.error(
			`\n🚨 СТОП! В БЭКЕНДЕ ПРОБИТ ПОТОЛОК ГНИЛИ: ${regFindings.length} СРАБАТЫВАНИЙ В ${regressions.length} ПРАВИЛАХ (${regressions.map((r) => `${r.rule}: ${r.actual}>${r.limit}`).join(", ")}):\n`,
		);
		for (const f of regFindings.slice(0, 40)) {
			console.error(`  ✗ ${f.file}:${f.line} [${f.rule}]`);
			console.error(`    ДИАГНОЗ И РЕЦЕПТ: ${f.message}`);
			console.error(`    Код: ${f.snippet}\n`);
		}
		if (regFindings.length > 40) {
			console.error(
				`  ... и ещё ${regFindings.length - 40} срабатываний. Смотри всё: node scripts/check-backend-rot.mjs --list <rule>\n`,
			);
		}
		printFailureManifesto("BACKEND_ROT_INQUISITION", {
			details: `Пробиты лимиты: ${regressions.map((r) => `${r.rule} (${r.actual} > ${r.limit})`).join("; ")} в ${scan.scannedFiles} файлах бэкенда. Запрещено подкручивать baseline вверх — чини корень!`,
		});
		if (!reportOnly) process.exit(1);
	} else if (migrationDebt > 0) {
		console.log(
			`\n🧹 BOY-SCOUT BACKEND MANDATE: ${BACKEND_ROT_BASE_RULE_KEYS.length} базовых правил = 0, но в легаси-коде остаётся ${migrationDebt} ед. долга по ${BACKEND_ROT_MIGRATION_RULE_KEYS.length} правилам глубокого аудита.`,
		);
		console.log(
			`   Смотри координаты [ФАЙЛ:СТРОКА]: node scripts/check-backend-rot.mjs --list <rule> и затягивай потолок (--ratchet)!\n`,
		);
	} else {
		console.log(
			`\n✅ [BACKEND ROT OK] Все ${scan.scannedFiles} файлов бэкенда прошли строгий AST-допрос чисто (0 базовых и 0 миграционных дефектов).\n`,
		);
	}
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(__filename)) {
	main();
}

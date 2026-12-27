/**
 * @file pre-commit.mjs
 * @description Железный автоматический pre-commit барьер DENTE CRM.
 *
 * Блокирует любой git commit, если:
 * 1. Есть файлы с некорректной кодировкой / UTF-8 BOM.
 * 2. Есть битые динамические импорты.
 * 3. Нарушен потолок храповика типов или санитарных норм (any / biome-ignore / /100 / uppercase).
 * 4. Захардкожены вымышленные пациенты в дефолтных пропсах UI.
 * 5. Нарушены красные линии медизделий (РЗН), лицензии моделей, паритет i18n, дрейф миграций,
 *    фабрики роутов / FORCE RLS, обход withSuperuserBypass, stub-переопределения, русский текст UI (copy-slop)
 *    или лимиты безопасности тестов.
 */

import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { printFailureManifesto } from "./manifests/failure-manifestos.mjs";

const __filename = fileURLToPath(import.meta.url);
const repoRoot = path.resolve(path.dirname(__filename), "..");
const DOC_ONLY_EXT_RE = /\.(?:md|txt)$/i;
export const I18N_STAGED_TRIGGER_RE = /^(?:apps\/web\/src\/i18n\/|packages\/shared\/src\/intl\/|scripts\/check-i18n\.mjs$)/;

export function buildEncodingArgs(fullEncoding = process.env.IRON_GATE_FULL_ENCODING === "1") {
	return fullEncoding
		? ["--max-old-space-size=2048", "scripts/check-encoding.mjs"]
		: ["--max-old-space-size=1024", "scripts/check-encoding.mjs", "--staged"];
}

export function createIronGateChecks(fullEncoding = process.env.IRON_GATE_FULL_ENCODING === "1") {
	return [
		{ id: "FETCH_AND_IO_BOUNDARIES", scriptName: "check:fetch-response", name: "Fetch Response & DTO Guard", codeOnly: true, args: ["--max-old-space-size=1536", "scripts/check-fetch-response-guard.mjs"] },
		{ id: "DYNAMIC_IMPORTS", scriptName: "check:dynamic-imports", name: "Dynamic Imports & lazyWithRetry", codeOnly: true, args: ["--max-old-space-size=1536", "scripts/check-dynamic-imports.mjs"] },
		{ id: "DIFF_SAFETY", scriptName: "check:diff", name: "Diff Safety Guard (Anti-Blind-Kitten Gate)", codeOnly: false, args: ["--max-old-space-size=1536", "scripts/check-staged-safety.mjs"] },
		{ id: "SINGLE_DOORS", scriptName: "check:stub-overrides", name: "AppLogic Stub Overrides", codeOnly: true, args: ["--max-old-space-size=1024", "scripts/check-applogic-stub-overrides.mjs"] },
		{ id: "UI_COPY_AND_BUTTON_PURITY", scriptName: "check:copy-slop", name: "Russian Copy-Slop AST Gate (staged)", codeOnly: true, args: ["--max-old-space-size=1024", "scripts/check-copy-slop.mjs", "--staged"] },
		{ id: "UI_COPY_AND_BUTTON_PURITY", scriptName: "check:ui-purity", name: "Frontend AST UI Purity (staged)", codeOnly: true, args: ["--max-old-space-size=1536", "scripts/check-ui-purity.mjs", "--staged"] },
		{ id: "I18N_PARITY", scriptName: "check:i18n", name: "I18N Key/ICU & Clinical Copy Parity", codeOnly: true, whenStagedMatches: I18N_STAGED_TRIGGER_RE, args: ["--max-old-space-size=1024", "scripts/check-i18n.mjs"] },
		{ id: "ENCODING_UTF8", scriptName: "check:encoding", name: fullEncoding ? "UTF-8 Encoding (full)" : "UTF-8 Encoding (staged)", codeOnly: false, args: buildEncodingArgs(fullEncoding) },
	];
}

export function createFullPreCommitChecks(fullEncoding = process.env.IRON_GATE_FULL_ENCODING === "1") {
	return [
		{ id: "DIFF_SAFETY", scriptName: "check:diff", name: "Diff Safety Guard (Anti-Blind-Kitten Gate)", codeOnly: false, args: ["--max-old-space-size=1536", "scripts/check-staged-safety.mjs"] },
		{ id: "ENCODING_UTF8", scriptName: "check:encoding", name: fullEncoding ? "UTF-8 Encoding (full)" : "UTF-8 Encoding (staged)", codeOnly: false, args: buildEncodingArgs(fullEncoding) },
		{ id: "DYNAMIC_IMPORTS", scriptName: "check:dynamic-imports", name: "Dynamic Imports", codeOnly: true, args: ["--max-old-space-size=1536", "scripts/check-dynamic-imports.mjs"] },
		{ id: "TYPE_RATCHET", scriptName: "check:type-ratchet", name: "Type Ratchet (Mandate 8bh)", codeOnly: true, args: ["--max-old-space-size=1536", "scripts/check-type-ratchet.mjs"] },
		{ id: "TYPE_RATCHET", scriptName: "check:ratchet", name: "Quality Ratchet v2 (AST: prod + tests + floors)", codeOnly: true, args: ["--max-old-space-size=1536", "scripts/quality-ratchet.mjs", "--no-tighten"] },
		{ id: "BUTTON_STYLES", scriptName: "check:buttons", name: "Canonical Button Styles", codeOnly: true, args: ["--max-old-space-size=1536", "scripts/check-button-styles.mjs"] },
		{ id: "UI_COPY_AND_BUTTON_PURITY", scriptName: "check:ui-purity", name: "Frontend AST UI Purity & Copy Ratchet", codeOnly: true, args: ["--max-old-space-size=1536", "scripts/check-ui-purity.mjs", "--ratchet", "--no-tighten"] },
		{ id: "UI_COPY_AND_BUTTON_PURITY", scriptName: "check:copy-slop", name: "Russian Copy-Slop AST Gate (staged)", codeOnly: true, args: ["--max-old-space-size=1024", "scripts/check-copy-slop.mjs", "--staged"] },
		{ id: "SINGLE_DOORS", scriptName: "check:doors", name: "Single-Door SSOT Guardian", codeOnly: true, args: ["--max-old-space-size=1536", "scripts/check-single-doors.mjs"] },
		{ id: "SINGLE_DOORS", scriptName: "check:stub-overrides", name: "AppLogic Stub Overrides", codeOnly: true, args: ["--max-old-space-size=1024", "scripts/check-applogic-stub-overrides.mjs"] },
		{ id: "SECURITY_AND_MED_REDLINES", scriptName: "check:med-device-redlines", name: "Med-Device RZN Redlines (MINE-10)", codeOnly: true, args: ["--max-old-space-size=1024", "scripts/check-med-device-redlines.mjs"] },
		{ id: "SECURITY_AND_MED_REDLINES", scriptName: "check:model-licenses", name: "ML Model Licenses (MINE-11)", codeOnly: true, args: ["--max-old-space-size=1024", "scripts/check-model-licenses.mjs"] },
		{ id: "I18N_PARITY", scriptName: "check:i18n", name: "I18N Key/ICU & Clinical Copy Parity", codeOnly: true, args: ["--max-old-space-size=1024", "scripts/check-i18n.mjs"] },
		{ id: "MIGRATION_DRIFT", scriptName: "check:migration-drift", name: "PG18 Schema & Drizzle Migration Drift", codeOnly: true, args: ["--max-old-space-size=1024", "scripts/check-migration-drift.mjs"] },
		{ id: "ROUTE_FACTORIES_AND_RLS", scriptName: "check:superuser-bypass", name: "Superuser Bypass Guard", codeOnly: true, args: ["--max-old-space-size=1024", "scripts/check-superuser-bypass.mjs"] },
		{ id: "ROUTE_FACTORIES_AND_RLS", scriptName: "check:route-factories", name: "Route Factories & FORCE RLS Guard", codeOnly: true, args: ["--max-old-space-size=1024", "scripts/check-route-factories.mjs"] },
		{ id: "TEST_SAFETY_AND_HOST_LIMITS", scriptName: "check:test-safety", name: "Test Safety & Host Memory Ceiling (Mandate 8wx)", codeOnly: true, args: ["--max-old-space-size=1536", "scripts/check-test-safety.mjs"] },
		{ id: "DICE_AUDIT", scriptName: "audit:dice", name: "Monte Carlo Dice Reality Audit (Кубик Тимаэрта)", codeOnly: true, args: ["--max-old-space-size=1536", "scripts/dice-audit.mjs"] },
	];
}

export function isDocOnlyPath(relPath) {
	if (typeof relPath !== "string") return false;
	const norm = relPath.replaceAll("\\", "/").trim();
	return norm.length > 0 && DOC_ONLY_EXT_RE.test(norm);
}

export function classifyStagedFiles(stagedFiles) {
	if (!Array.isArray(stagedFiles)) {
		return { total: 0, docFiles: [], codeFiles: [], isPureDocs: false };
	}
	const normalized = stagedFiles.map((f) => String(f).replaceAll("\\", "/").trim()).filter(Boolean);
	const docFiles = normalized.filter(isDocOnlyPath);
	const codeFiles = normalized.filter((f) => !isDocOnlyPath(f));
	return {
		total: normalized.length,
		docFiles,
		codeFiles,
		isPureDocs: normalized.length > 0 && codeFiles.length === 0,
	};
}

export function getStagedFiles(cwd = repoRoot) {
	const out = spawnSync("git", ["diff", "--cached", "--name-only", "-z"], {
		cwd,
		encoding: "buffer",
		maxBuffer: 32 * 1024 * 1024,
		windowsHide: true,
	});
	if (out.status !== 0) return null;
	return out.stdout.toString("utf8").split("\0").filter(Boolean);
}

function readPackageScripts(cwd) {
	const pkgPath = path.join(cwd, "package.json");
	if (!existsSync(pkgPath)) return null;
	try {
		const parsed = JSON.parse(readFileSync(pkgPath, "utf8"));
		return parsed && typeof parsed.scripts === "object" && parsed.scripts !== null ? parsed.scripts : null;
	} catch {
		return null;
	}
}

export function selectChecksForMode(
	checks,
	{ isPureDocs = false, stagedFiles = null, pkgScripts = null, enforcePackageScripts = false } = {},
) {
	const runnable = [];
	const skipped = [];
	const normalizedStaged = Array.isArray(stagedFiles)
		? stagedFiles.map((f) => String(f).replaceAll("\\", "/").trim()).filter(Boolean)
		: null;
	for (const check of checks) {
		if (enforcePackageScripts && check.scriptName && (!pkgScripts || !pkgScripts[check.scriptName])) {
			skipped.push({ check, reason: "не-объявлен-в-package.json" });
			continue;
		}
		if (isPureDocs && check.codeOnly) {
			skipped.push({ check, reason: "pure-docs-skip" });
			continue;
		}
		if (check.whenStagedMatches && normalizedStaged && normalizedStaged.length > 0) {
			if (!normalizedStaged.some((f) => check.whenStagedMatches.test(f))) {
				skipped.push({ check, reason: "no-i18n-staged" });
				continue;
			}
		}
		runnable.push(check);
	}
	return { runnable, skipped };
}

function runSingleCheck(check, { cwd, env, activeChildren, isAborted }) {
	return new Promise((resolve) => {
		const start = performance.now();
		if (isAborted()) {
			resolve({
				check,
				status: "aborted",
				exitCode: null,
				durationMs: 0,
				stdout: "",
				stderr: "",
			});
			return;
		}
		const bin = check.bin ?? process.execPath;
		const child = spawn(bin, check.args, {
			cwd,
			env,
			stdio: ["ignore", "pipe", "pipe"],
			windowsHide: true,
		});
		activeChildren.add(child);
		const stdoutChunks = [];
		const stderrChunks = [];
		let stdoutBytes = 0;
		let stderrBytes = 0;
		const MAX_CAPTURE_BYTES = 4 * 1024 * 1024;
		let settled = false;

		const finish = (payload) => {
			if (settled) return;
			settled = true;
			activeChildren.delete(child);
			resolve({
				check,
				durationMs: Math.round(performance.now() - start),
				stdout: Buffer.concat(stdoutChunks).toString("utf8"),
				stderr: Buffer.concat(stderrChunks).toString("utf8"),
				...payload,
			});
		};

		child.stdout?.on("data", (chunk) => {
			if (stdoutBytes < MAX_CAPTURE_BYTES) {
				stdoutChunks.push(chunk);
				stdoutBytes += chunk.length;
			}
		});
		child.stderr?.on("data", (chunk) => {
			if (stderrBytes < MAX_CAPTURE_BYTES) {
				stderrChunks.push(chunk);
				stderrBytes += chunk.length;
			}
		});
		child.on("error", (err) => {
			finish({
				status: "spawn_error",
				exitCode: 1,
				errorMessage: err instanceof Error ? err.message : String(err),
			});
		});
		child.on("close", (code, signal) => {
			if (isAborted() && (code === null || signal !== null)) {
				finish({ status: "aborted", exitCode: code });
				return;
			}
			finish({
				status: code === 0 ? "passed" : "failed",
				exitCode: code ?? 1,
			});
		});
	});
}

export async function runChecksPool(checks, options = {}) {
	const totalStart = performance.now();
	const rawConc = options.concurrency ?? Number(process.env.IRON_GATE_CONCURRENCY || 3);
	const concurrency = Math.max(1, Math.min(4, Number.isFinite(rawConc) ? Math.floor(rawConc) : 3));
	const failFast = options.failFast !== false;
	const cwd = options.cwd ?? repoRoot;
	const env = options.env ?? process.env;

	const results = new Array(checks.length);
	const activeChildren = new Set();
	let nextIndex = 0;
	let aborted = false;
	let failedResult = null;
	let killTimer = null;

	const triggerFailFast = (res) => {
		if (!failedResult) failedResult = res;
		if (!failFast || aborted) return;
		aborted = true;
		for (const child of activeChildren) {
			try {
				child.kill("SIGTERM");
			} catch {
				// Child may have already exited between checks
			}
		}
		if (activeChildren.size > 0 && !killTimer) {
			killTimer = setTimeout(() => {
				for (const child of activeChildren) {
					try {
						child.kill("SIGKILL");
					} catch {
						// Ignore already-closed child
					}
				}
			}, 1500);
			killTimer.unref?.();
		}
	};

	const worker = async () => {
		while (true) {
			if (aborted) break;
			const idx = nextIndex;
			if (idx >= checks.length) break;
			nextIndex += 1;
			const check = checks[idx];
			const res = await runSingleCheck(check, {
				cwd,
				env,
				activeChildren,
				isAborted: () => aborted,
			});
			results[idx] = res;
			if (res.status === "failed" || res.status === "spawn_error") {
				triggerFailFast(res);
			}
		}
	};

	const workerCount = Math.min(concurrency, checks.length);
	await Promise.all(Array.from({ length: workerCount }, () => worker()));
	if (killTimer) clearTimeout(killTimer);

	for (let i = 0; i < checks.length; i += 1) {
		if (!results[i]) {
			results[i] = {
				check: checks[i],
				status: "aborted",
				exitCode: null,
				durationMs: 0,
				stdout: "",
				stderr: "",
			};
		}
	}

	return {
		ok: failedResult === null,
		totalMs: Math.round(performance.now() - totalStart),
		failedCheck: failedResult ? failedResult.check : null,
		failedResult,
		results,
	};
}

function runGitleaksStep(cwd) {
	const start = performance.now();
	const out = spawnSync("gitleaks", ["protect", "-v", "--staged"], {
		cwd,
		encoding: "utf8",
		windowsHide: true,
	});
	const durationMs = Math.round(performance.now() - start);
	if (out.error && out.error.code === "ENOENT") {
		return { status: "skipped", reason: "бинарь-не-найден-в-PATH", durationMs, output: "" };
	}
	if (out.error) {
		return { status: "failed", exitCode: 1, durationMs, output: out.error.message };
	}
	if (out.status === 0) {
		return { status: "passed", durationMs, output: `${out.stdout || ""}${out.stderr || ""}` };
	}
	return { status: "failed", exitCode: out.status ?? 1, durationMs, output: `${out.stdout || ""}${out.stderr || ""}` };
}

function parseCliFlags(argv = process.argv.slice(2)) {
	const ironGate = argv.includes("--iron-gate");
	let gitleaksStatus = null;
	for (const arg of argv) {
		if (arg.startsWith("--gitleaks-status=")) {
			gitleaksStatus = arg.slice("--gitleaks-status=".length).trim().toLowerCase();
		}
	}
	return { ironGate, gitleaksStatus };
}

async function main() {
	const { ironGate, gitleaksStatus } = parseCliFlags();
	const gateStart = performance.now();
	const passedNames = [];
	const skippedNames = [];
	const failedNames = [];

	console.log(
		ironGate
			? "⚡ [IRON GATE] Параллельный pre-commit запуск..."
			: "🛡️ [PRE-COMMIT GATE] Запуск автоматических машинных замков...",
	);

	// Secrets check first (blocks immediately before any other scan runs).
	if (gitleaksStatus === "ok") {
		passedNames.push("gitleaks");
	} else if (gitleaksStatus === "skipped") {
		skippedNames.push("gitleaks(бинарь-не-найден-в-PATH)");
	} else {
		const gl = runGitleaksStep(repoRoot);
		if (gl.status === "failed") {
			console.error(`\n❌ [FAILED] gitleaks protect --staged (${gl.durationMs}ms, код ${gl.exitCode})`);
			if (gl.output) console.error(gl.output);
			console.error("==========================================");
			console.error(`BLOCKED: gitleaks нашёл потенциальные секреты (код ${gl.exitCode}).`);
			console.error("Коммит остановлен, чтобы секрет не попал в историю.");
			console.error("==========================================");
			process.exit(1);
		}
		if (gl.status === "passed") {
			passedNames.push("gitleaks");
			console.log(`  [PASS] gitleaks (${gl.durationMs}ms)`);
		} else {
			skippedNames.push(`gitleaks(${gl.reason})`);
			console.log(`  [SKIP] gitleaks (${gl.reason})`);
		}
	}

	const stagedFiles = getStagedFiles(repoRoot);
	const stagedSummary = classifyStagedFiles(stagedFiles ?? []);
	if (stagedSummary.isPureDocs) {
		console.log(`  [MODE] pure-docs (${stagedSummary.docFiles.length} *.md/*.txt) — чисто JS/TS-сканы пропущены, обязательны gitleaks + encoding --staged + diff`);
	} else if (stagedSummary.total === 0) {
		console.log("  [MODE] full (0 staged files / ручной запуск)");
	} else {
		console.log(`  [MODE] code (${stagedSummary.codeFiles.length} non-doc / ${stagedSummary.docFiles.length} doc staged)`);
	}

	const pkgScripts = ironGate ? readPackageScripts(repoRoot) : null;
	const rawChecks = ironGate ? createIronGateChecks() : createFullPreCommitChecks();
	const { runnable, skipped } = selectChecksForMode(rawChecks, {
		isPureDocs: stagedSummary.isPureDocs,
		stagedFiles: stagedSummary.codeFiles.length > 0 ? stagedFiles : null,
		pkgScripts,
		enforcePackageScripts: ironGate,
	});

	for (const entry of skipped) {
		const label = entry.check.scriptName || entry.check.name;
		skippedNames.push(`${label}(${entry.reason})`);
		console.log(`  [SKIP] ${label} — ${entry.reason}`);
	}

	const concurrency = 3;
	const pool = await runChecksPool(runnable, { cwd: repoRoot, concurrency, failFast: true });
	const wallMs = Math.round(performance.now() - gateStart);

	console.log("");
	for (const res of pool.results) {
		const label = res.check.scriptName ? `${res.check.scriptName} (${res.check.name})` : res.check.name;
		if (res.status === "passed") {
			passedNames.push(res.check.scriptName || res.check.name);
			console.log(`  [PASS] ${label} — ${res.durationMs}ms`);
		} else if (res.status === "aborted") {
			console.log(`  [ABORT] ${label} — отменено после первого сбоя`);
		} else {
			failedNames.push(res.check.scriptName || res.check.name);
			console.error(`  [FAIL] ${label} — ${res.durationMs}ms (код ${res.exitCode ?? 1})`);
		}
	}

	if (!pool.ok && pool.failedResult) {
		console.error("\n--- ВЫВОД УПАВШЕЙ ПРОВЕРКИ ---");
		if (pool.failedResult.errorMessage) console.error(pool.failedResult.errorMessage);
		if (pool.failedResult.stdout) process.stderr.write(pool.failedResult.stdout);
		if (pool.failedResult.stderr) process.stderr.write(pool.failedResult.stderr);
		console.error("==========================================");
		console.error(`BLOCKED: ${ironGate ? "Iron Gate" : "Pre-Commit"} остановил коммит (${wallMs}ms).`);
		console.error(`  Упали:      ${failedNames.join(" ")}`);
		if (skippedNames.length > 0) console.error(`  Пропущены:  ${skippedNames.join(" ")}`);
		if (passedNames.length > 0) console.error(`  Прошли:     ${passedNames.join(" ")}`);
		console.error("Координаты дефектов напечатаны выше. Чините код, а не гейт.");
		console.error("==========================================");
		printFailureManifesto(pool.failedResult.check.id, {
			details: `Провалился обязательный этап прекоммита: '${pool.failedResult.check.name}'.`,
		});
		process.exit(1);
	}

	console.log(`\n==========================================`);
	if (skippedNames.length > 0) {
		console.log(`PASSED WITH SKIPS — ВЫПОЛНЕНЫ НЕ ВСЕ ПРОВЕРКИ (${wallMs}ms).`);
		console.log(`  Прошли:     ${passedNames.join(" ")}`);
		console.log(`  ПРОПУЩЕНЫ:  ${skippedNames.join(" ")}`);
		console.log("Это НЕ «все проверки пройдены»: перечисленное не выполнялось.");
	} else {
		console.log(`All checks passed: ${passedNames.join(" ")} (${wallMs}ms)`);
	}
	console.log("==========================================\n");
	process.exit(0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
	main().catch((err) => {
		console.error("❌ [PRE-COMMIT ERROR]", err);
		process.exit(1);
	});
}

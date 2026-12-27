#!/usr/bin/env node

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
	DISPOSABLE_SCRIPT_RE,
	evaluateScriptsBudget,
	extractReferencedScriptPaths,
	MAX_SCRIPTS_CEILING,
} from "../check-scripts-budget.mjs";
import {
	classifyStagedFiles,
	createFullPreCommitChecks,
	createIronGateChecks,
	isDocOnlyPath,
	runChecksPool,
	selectChecksForMode,
} from "../pre-commit.mjs";
import { loadVisualPresets, resolveSelectedPresets } from "../visual-harness.mjs";

const __filename = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(__filename), "..", "..");

test("all scripts referenced by package.json and workflows exist on disk and meet H-2 budget", () => {
	const refs = extractReferencedScriptPaths(root);
	assert.ok(refs.length >= 25, `Expected >= 25 canonical script refs, got ${refs.length}`);

	for (const rel of refs) {
		assert.ok(
			fs.existsSync(path.join(root, rel)),
			`Referenced script missing on disk: ${rel}`,
		);
	}

	const summary = evaluateScriptsBudget(root);
	assert.equal(summary.maxCeiling, MAX_SCRIPTS_CEILING);
	assert.ok(MAX_SCRIPTS_CEILING <= 205, `Ceiling regressed above 205: ${MAX_SCRIPTS_CEILING}`);
	assert.deepEqual(summary.missingReferenced, [], `В package.json / CI остались ссылки на удалённые скрипты: ${summary.missingReferenced.join(", ")}. Почисти битые ссылки или восстанови канонический скрипт.`);
	assert.deepEqual(
		summary.disposableUnreferenced,
		[],
		`В scripts/ залезли одноразовые скрипты (${summary.disposableUnreferenced.join(", ")})! Перенеси временные пробы/скрины в scratch/ или оформи пресет в scripts/visual-harness.mjs (H-2 / 8au).`,
	);
	assert.ok(
		summary.totalScripts <= summary.maxCeiling,
		`scripts/ раздулся до ${summary.totalScripts} при потолке ${summary.maxCeiling}! Запрещено поднимать MAX_SCRIPTS_CEILING — вынеси временное в scratch/ или удали старый 2FP-скрипт.`,
	);
});

test("visual-harness presets load cleanly and disposable script blocker rejects regressions", () => {
	const presets = loadVisualPresets(path.join(root, "scripts", "visual-presets.json"));
	assert.ok(presets.length >= 20, `Expected >= 20 visual presets, got ${presets.length}`);
	const lifecycle = resolveSelectedPresets(presets, ["--group=lifecycle"]);
	assert.ok(lifecycle.length >= 10, `Expected >= 10 lifecycle presets, got ${lifecycle.length}`);

	const single = resolveSelectedPresets(presets, ["--preset=schedule,cbct_demo", "--no-xray"]);
	assert.equal(single.length, 2);
	assert.equal(single[0]?.enforceXray, false);

	const syntaxCheck = spawnSync(process.execPath, ["--check", path.join(root, "scripts", "visual-harness.mjs")], {
		encoding: "utf8",
	});
	assert.equal(syntaxCheck.status, 0, syntaxCheck.stderr);

	assert.equal(DISPOSABLE_SCRIPT_RE.test("scripts/capture-new-shot.mjs"), true);
	assert.equal(DISPOSABLE_SCRIPT_RE.test("scripts/smoke-foo-source.mjs"), true);
	assert.equal(DISPOSABLE_SCRIPT_RE.test("scripts/gate0/foo.mjs"), true);
	assert.equal(DISPOSABLE_SCRIPT_RE.test("scripts/visual-harness.mjs"), false);
});

test("Iron Gate pure-docs vs mixed vs empty classification and check selection", () => {
	assert.equal(isDocOnlyPath("README.md"), true);
	assert.equal(isDocOnlyPath("docs/отчёт.TXT"), true);
	assert.equal(isDocOnlyPath("docs/guide.mdx"), false);
	assert.equal(isDocOnlyPath("apps/web/src/App.tsx"), false);
	assert.equal(isDocOnlyPath(""), false);

	const pureDocs = classifyStagedFiles(["README.md", "docs/notes.txt", ".agents/AGENTS.MD"]);
	assert.equal(pureDocs.isPureDocs, true);
	assert.equal(pureDocs.docFiles.length, 3);
	assert.equal(pureDocs.codeFiles.length, 0);

	const mixed = classifyStagedFiles(["README.md", "apps/api/src/server.ts"]);
	assert.equal(mixed.isPureDocs, false);
	assert.equal(mixed.codeFiles.length, 1);

	const deletedCode = classifyStagedFiles(["docs/ok.md", "packages/shared/src/old.ts"]);
	assert.equal(deletedCode.isPureDocs, false);

	const mdxMixed = classifyStagedFiles(["docs/page.mdx"]);
	assert.equal(mdxMixed.isPureDocs, false);

	const emptyIndex = classifyStagedFiles([]);
	assert.equal(emptyIndex.isPureDocs, false);
	assert.equal(classifyStagedFiles(null).isPureDocs, false);

	const ironChecks = createIronGateChecks(false);
	const purePlan = selectChecksForMode(ironChecks, { isPureDocs: true });
	assert.deepEqual(
		purePlan.runnable.map((c) => c.scriptName).sort(),
		["check:diff", "check:encoding"],
	);
	assert.deepEqual(
		purePlan.skipped.map((s) => s.check.scriptName).sort(),
		[
			"check:copy-slop",
			"check:dynamic-imports",
			"check:fetch-response",
			"check:i18n",
			"check:stub-overrides",
			"check:ui-purity",
		],
	);
	assert.ok(purePlan.skipped.every((s) => s.reason === "pure-docs-skip"));

	// Iron Gate MUST wire check:copy-slop --staged, check:ui-purity --staged, and conditional check:i18n
	const copySlopCheck = ironChecks.find((c) => c.scriptName === "check:copy-slop");
	assert.ok(copySlopCheck?.args.includes("--staged"), "Iron Gate must include check:copy-slop --staged");
	const uiPurityCheck = ironChecks.find((c) => c.scriptName === "check:ui-purity");
	assert.ok(uiPurityCheck?.args.includes("--staged"), "Iron Gate must include check:ui-purity --staged");

	const mixedNoI18nPlan = selectChecksForMode(ironChecks, {
		isPureDocs: false,
		stagedFiles: ["apps/web/src/App.tsx"],
	});
	assert.equal(mixedNoI18nPlan.runnable.length, 7);
	assert.deepEqual(
		mixedNoI18nPlan.skipped.map((s) => `${s.check.scriptName}:${s.reason}`),
		["check:i18n:no-i18n-staged"],
	);

	const mixedWithI18nPlan = selectChecksForMode(ironChecks, {
		isPureDocs: false,
		stagedFiles: ["apps/web/src/i18n/ru-RU/common.json"],
	});
	assert.equal(mixedWithI18nPlan.runnable.length, 8);
	assert.equal(mixedWithI18nPlan.skipped.length, 0);

	const mixedWithIntlPlan = selectChecksForMode(ironChecks, {
		isPureDocs: false,
		stagedFiles: ["packages/shared/src/intl/index.ts"],
	});
	assert.equal(mixedWithIntlPlan.runnable.length, 8);

	const mixedPlan = selectChecksForMode(ironChecks, { isPureDocs: false });
	assert.equal(mixedPlan.runnable.length, 8);
	assert.equal(mixedPlan.skipped.length, 0);

	const missingScriptPlan = selectChecksForMode(ironChecks, {
		isPureDocs: false,
		enforcePackageScripts: true,
		pkgScripts: { "check:diff": "x", "check:encoding": "y" },
	});
	assert.equal(missingScriptPlan.runnable.length, 2);
	assert.equal(missingScriptPlan.skipped.length, 6);
	assert.ok(missingScriptPlan.skipped.every((s) => s.reason === "не-объявлен-в-package.json"));

	const fullChecks = createFullPreCommitChecks(false);
	assert.equal(fullChecks.length, 18);
	const fullPurePlan = selectChecksForMode(fullChecks, { isPureDocs: true });
	assert.deepEqual(
		fullPurePlan.runnable.map((c) => c.scriptName).sort(),
		["check:diff", "check:encoding"],
	);
});

test("Iron Gate runChecksPool enforces bounded concurrency and failFast child abort", async () => {
	const tmpDir = fs.mkdtempSync(path.join(root, "node_modules", ".cache", "iron-gate-pool-"));
	try {
		const activeDir = path.join(tmpDir, "active");
		fs.mkdirSync(activeDir, { recursive: true });

		// Atomic per-PID marker files avoid read-modify-write TOCTOU races between parallel children;
		// report peak concurrency via stdout so the test needs no readFileSync.
		const parallelWorkerScript = `
			const fs = require("node:fs");
			const path = require("node:path");
			const activeDir = process.argv[1];
			const ms = Number(process.argv[2]);
			const marker = path.join(activeDir, "pid-" + process.pid + "-" + Math.random().toString(36).slice(2));
			fs.writeFileSync(marker, "1", "utf8");
			const cur = fs.readdirSync(activeDir).length;
			console.log("PEAK=" + cur);
			setTimeout(() => {
				fs.rmSync(marker, { force: true });
				console.log("ok-" + ms);
			}, ms);
		`;
		const parallelRes = await runChecksPool(
			[1, 2, 3, 4].map((i) => ({
				id: "DIFF_SAFETY",
				scriptName: `w${i}`,
				name: `Worker ${i}`,
				codeOnly: false,
				args: ["-e", parallelWorkerScript, activeDir, "220"],
			})),
			{ cwd: tmpDir, concurrency: 2, failFast: true },
		);
		assert.equal(parallelRes.ok, true);
		assert.equal(parallelRes.results.every((r) => r.status === "passed"), true);
		const peakSeen = Math.max(
			0,
			...parallelRes.results.map((r) => {
				const m = /PEAK=(\d+)/.exec(r.stdout || "");
				return m ? Number(m[1]) : 0;
			}),
		);
		assert.ok(peakSeen >= 2, `Expected real parallelism (peak>=2), got ${peakSeen}`);
		assert.ok(peakSeen <= 2, `Expected bounded concurrency (peak<=2), got ${peakSeen}`);

		// failFast test: failing child must abort slow sibling and leave queued check aborted.
		const failRes = await runChecksPool(
			[
				{
					id: "DIFF_SAFETY",
					scriptName: "fail-fast",
					name: "Failing Check",
					codeOnly: false,
					args: ["-e", 'setTimeout(() => { console.error("BOOM_SENTINEL"); process.exit(2); }, 60);'],
				},
				{
					id: "FETCH_AND_IO_BOUNDARIES",
					scriptName: "slow-sibling",
					name: "Slow Sibling",
					codeOnly: true,
					args: ["-e", "setTimeout(() => { console.log('SHOULD_NOT_FINISH'); }, 8000);"],
				},
				{
					id: "DYNAMIC_IMPORTS",
					scriptName: "queued-check",
					name: "Queued Check",
					codeOnly: true,
					args: ["-e", "console.log('QUEUED_RAN');"],
				},
			],
			{ cwd: tmpDir, concurrency: 2, failFast: true },
		);
		assert.equal(failRes.ok, false);
		assert.equal(failRes.failedCheck?.scriptName, "fail-fast");
		assert.equal(failRes.failedResult?.exitCode, 2);
		assert.match(failRes.failedResult?.stderr || "", /BOOM_SENTINEL/);
		assert.equal(failRes.results[1]?.status, "aborted");
		assert.equal(failRes.results[2]?.status, "aborted");
		assert.ok(failRes.totalMs < 2500, `Expected failFast abort <2500ms, got ${failRes.totalMs}ms`);
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("check-encoding.mjs --staged reads exact Git index blobs (UTF-8, Cyrillic, BOM, U+FFFD, deleted) and hook executes cleanly", () => {
	const hookScript = path.join(root, "scripts", "hooks", "pre-commit");
	const gitSh = "C:\\Program Files\\Git\\bin\\sh.exe";
	if (fs.existsSync(gitSh)) {
		const shCheck = spawnSync(gitSh, ["-n", hookScript], { encoding: "utf8" });
		assert.equal(shCheck.status, 0, shCheck.stderr);
	}
	const tmpRepo = fs.mkdtempSync(path.join(root, "node_modules", ".cache", "enc-staged-"));
	const git = (args) => {
		const r = spawnSync("git", args, { cwd: tmpRepo, encoding: "utf8" });
		assert.equal(r.status, 0, `git ${args.join(" ")} failed: ${r.stderr}`);
		return r.stdout;
	};
	try {
		fs.mkdirSync(path.join(tmpRepo, "scripts", "manifests"), { recursive: true });
		fs.copyFileSync(path.join(root, "scripts", "check-encoding.mjs"), path.join(tmpRepo, "scripts", "check-encoding.mjs"));
		fs.copyFileSync(
			path.join(root, "scripts", "manifests", "failure-manifestos.mjs"),
			path.join(tmpRepo, "scripts", "manifests", "failure-manifestos.mjs"),
		);
		git(["init"]);
		git(["config", "user.email", "test@example.invalid"]);
		git(["config", "user.name", "Test"]);

		const cyrDoc = path.join(tmpRepo, "docs", "отчёт смены.md");
		fs.mkdirSync(path.dirname(cyrDoc), { recursive: true });
		fs.writeFileSync(cyrDoc, "# Отчёт\nЧистый UTF-8 текст.\n", "utf8");
		git(["add", "docs/отчёт смены.md"]);
		git(["commit", "-m", "chore: initial doc"]);

		// 1. Clean staged file + DIRTY unstaged BOM sibling -> MUST PASS
		const dirtyUnstaged = path.join(tmpRepo, "docs", "dirty.md");
		fs.writeFileSync(dirtyUnstaged, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("dirty", "utf8")]));
		fs.writeFileSync(cyrDoc, "# Отчёт\nОбновлён чисто.\n", "utf8");
		git(["add", "docs/отчёт смены.md"]);
		const runClean = spawnSync(process.execPath, [path.join(tmpRepo, "scripts", "check-encoding.mjs"), "--staged"], {
			cwd: tmpRepo,
			encoding: "utf8",
		});
		assert.equal(runClean.status, 0, runClean.stderr);
		assert.match(runClean.stdout, /проверено 1 файлов из индекса/);

		// 2. Staged BOM blob even after working tree is overwritten cleanly -> MUST FAIL (proves index read!)
		fs.writeFileSync(cyrDoc, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("# BOM\n", "utf8")]));
		git(["add", "docs/отчёт смены.md"]);
		fs.writeFileSync(cyrDoc, "# Clean worktree only\n", "utf8");
		const runBom = spawnSync(process.execPath, [path.join(tmpRepo, "scripts", "check-encoding.mjs"), "--staged"], {
			cwd: tmpRepo,
			encoding: "utf8",
		});
		assert.equal(runBom.status, 1, "Staged BOM must fail even when working tree is clean");
		assert.match(`${runBom.stdout}${runBom.stderr}`, /\[BOM\]/);

		// 3. Staged U+FFFD replacement char -> MUST FAIL
		fs.writeFileSync(cyrDoc, "# Потеря \uFFFD текста\n", "utf8");
		git(["add", "docs/отчёт смены.md"]);
		const runFffd = spawnSync(process.execPath, [path.join(tmpRepo, "scripts", "check-encoding.mjs"), "--staged"], {
			cwd: tmpRepo,
			encoding: "utf8",
		});
		assert.equal(runFffd.status, 1);
		assert.match(`${runFffd.stdout}${runFffd.stderr}`, /потерянный текст/);

		// 4. Staged deletion -> MUST PASS with 0 checked files (no ENOENT crash)
		git(["rm", "-f", "docs/отчёт смены.md"]);
		const runDel = spawnSync(process.execPath, [path.join(tmpRepo, "scripts", "check-encoding.mjs"), "--staged"], {
			cwd: tmpRepo,
			encoding: "utf8",
		});
		assert.equal(runDel.status, 0, runDel.stderr);
		assert.match(runDel.stdout, /проверено 0 файлов из индекса/);
	} finally {
		fs.rmSync(tmpRepo, { recursive: true, force: true });
	}
});

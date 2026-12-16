#!/usr/bin/env node

/**
 * quality-ratchet.test.mjs — tests for Quality Ratchet v2 (AST, production + tests + anti-gaming).
 *
 * Runs via:
 *   node --test scripts/tests/quality-ratchet.test.mjs
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { scanProductionSource, scanTestSource } from "../lib/code-health-ast.mjs";
import {
	buildBaselineFrom,
	checkBaselineIntegrity,
	DEBT_RULES,
	DEFAULT_BASELINE_PATH,
	evaluateRatchet,
	FLOOR_KEYS,
	getBaseline,
	HARD_ZERO_RULES,
	isTestFile,
	RULE_GUIDANCE,
	saveBaseline,
	scanUppercaseButtons,
} from "../quality-ratchet.mjs";
import { detectMatchingManifestoKeys } from "../manifests/failure-manifestos.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const repoRoot = join(__dirname, "..", "..");
const ratchetScriptPath = join(__dirname, "..", "quality-ratchet.mjs");

const rulesIn = (findings) => findings.map((f) => f.rule);

test("isTestFile: isolates tests/helpers/mocks from production files", () => {
	assert.equal(isTestFile("apps/web/src/components/Button.test.tsx"), true);
	assert.equal(isTestFile("packages/shared/src/money.spec.ts"), true);
	assert.equal(isTestFile("apps/api/src/routes/patientTestHelpers.ts"), true);
	assert.equal(isTestFile("apps/api/src/ai/__tests__/copilot.test.ts"), true);
	assert.equal(isTestFile("packages/shared/src/tests/clinicalPricelist.test.ts"), true);
	assert.equal(isTestFile("apps/api/src/services/__mocks__/storageMock.ts"), true);
	assert.equal(isTestFile("apps/web/src/testUtils.ts"), true);
	assert.equal(isTestFile("apps/web/src/setupTests.ts"), true);

	assert.equal(isTestFile("packages/shared/src/money.ts"), false);
	assert.equal(isTestFile("apps/api/src/routes/visits.ts"), false);
	assert.equal(isTestFile("apps/web/src/components/Button.tsx"), false);
});

test("scanProductionSource: catches every form of any, z.any(), double-cast, as-never, non-null", () => {
	const code = `
		import { z } from "zod";
		const company = "Dental Tech"; // must NOT trigger
		const a: any = 1;
		const b: any[] = [];
		const c: Record<string, any> = {};
		function f(x: string | any) { return x; }
		const d = (company as unknown as number);
		const e = (company as never);
		const g = z.object({ raw: z.any() });
		const h = (b[0]!).toString();
		const safeConst = ["a", "b"] as const; // must NOT trigger type-assertion
	`;
	const findings = scanProductionSource(code, "apps/api/src/sample.ts");
	const rules = rulesIn(findings);

	assert.equal(rules.filter((r) => r === "explicit-any").length, 4, `expected 4 explicit-any, got: ${JSON.stringify(findings)}`);
	assert.equal(rules.filter((r) => r === "z-any").length, 1);
	assert.equal(rules.filter((r) => r === "double-cast").length, 1);
	assert.equal(rules.filter((r) => r === "as-never").length, 1);
	assert.equal(rules.filter((r) => r === "non-null-assertion").length, 1);
	// `as const` must never be counted as a type assertion
	assert.ok(!findings.some((f) => f.text.includes("as const")));
});

test("scanProductionSource: catches suppressions, empty/silent catch, swallowed promises, console noise, test-env sniff", () => {
	const code = `
		import { helper } from "./__tests__/helpers";
		// @ts-expect-error legacy
		// biome-ignore lint/suspicious/noExplicitAny: old
		try { run(); } catch {}
		try { run(); } catch (e) { const x = 1; }
		try { run(); } catch { /* swallow-ok: browser optional wakeLock API unavailable */ }
		Promise.resolve().catch(() => {});
		Promise.resolve().catch(() => null);
		console.debug("noise");
		if (process.env.VITEST || process.env.NODE_ENV === "test") { run(); }
		const rub = priceKopecks / 100;
		const pct = progressPercent * 0.01; // non-money, must NOT trigger
	`;
	const findings = scanProductionSource(code, "apps/web/src/comp.ts", { isWeb: true });
	const rules = rulesIn(findings);

	assert.equal(rules.filter((r) => r === "prod-imports-test-code").length, 1);
	assert.equal(rules.filter((r) => r === "ts-suppression").length, 1);
	assert.equal(rules.filter((r) => r === "linter-suppression").length, 1);
	assert.equal(rules.filter((r) => r === "empty-catch").length, 1);
	assert.equal(rules.filter((r) => r === "silent-catch").length, 1);
	assert.equal(rules.filter((r) => r === "documented-swallow").length, 1);
	assert.equal(rules.filter((r) => r === "swallowed-promise").length, 2);
	assert.equal(rules.filter((r) => r === "console-noise").length, 1);
	assert.equal(rules.filter((r) => r === "test-env-sniff").length, 2);
	assert.equal(rules.filter((r) => r === "float-money-division").length, 1);
});

test("scanTestSource: catches test lies while NOT false-positiving on determinism checks or test.mock", () => {
	const code = `
		import assert from "node:assert/strict";
		import fs from "node:fs";
		import { describe, it, test } from "node:test";
		import { computeFee } from "../billing/fee";

		describe("suite", () => {
			test.mock.method(process, "cwd", () => "/tmp"); // NOT a test!

			it("honest determinism test", () => {
				assert.equal(computeFee(100), computeFee(100));
				assert.equal(computeFee(100), 15);
			});

			it("no assertion test", () => {
				computeFee(100);
			});

			it("tautology and phantom test", () => {
				const blocked = false;
				assert.equal(blocked, false);
				assert.ok(true);
			});

			it("weak-only test", () => {
				const out = computeFee(100);
				assert.ok(out);
			});

			it.skip("skipped test", () => {
				assert.equal(computeFee(1), 1);
			});

			it.only("focused test", () => {
				assert.equal(computeFee(1), 1);
			});

			it("size Goodhart test", () => {
				const lines = fs.readFileSync("apps/web/src/a.ts", "utf8").split("\\n").length;
				assert.ok(lines <= 300);
			});

			it("source grep test", () => {
				const src = fs.readFileSync("apps/web/src/a.ts", "utf8");
				assert.ok(src.includes("export function"));
			});

			it("swallowed assertion", () => {
				try {
					assert.equal(computeFee(100), 999);
				} catch {}
			});
		});
	`;
	const res = scanTestSource(code, "packages/shared/src/billing/fee.test.ts");
	const rules = rulesIn(res.findings);

	assert.equal(res.tests, 9, `expected 9 real tests (excluding test.mock.method), got ${res.tests}`);
	assert.equal(rules.filter((r) => r === "test-no-assertion").length, 1);
	assert.equal(rules.filter((r) => r === "test-tautology").length, 2, "must flag both local literal equality and assert.ok(true), NOT computeFee(100)===computeFee(100)");
	assert.equal(rules.filter((r) => r === "test-phantom-no-sut").length, 1);
	assert.equal(rules.filter((r) => r === "test-weak-only").length, 1);
	assert.equal(rules.filter((r) => r === "test-skipped").length, 1);
	assert.equal(rules.filter((r) => r === "test-only-left").length, 1);
	assert.equal(rules.filter((r) => r === "test-size-assertion").length, 1);
	assert.equal(rules.filter((r) => r === "test-source-grep").length, 1);
	assert.equal(rules.filter((r) => r === "test-swallowed-assertion").length, 1);
});

test("scanTestSource: detects vi.mock of the module under test (test-self-mock)", () => {
	const code = `
		import { describe, it, expect, vi } from "vitest";
		vi.mock("./splitPayment");
		import { splitPayment } from "./splitPayment";
		describe("self mock", () => {
			it("runs mock", () => { expect(splitPayment()).toBe(1); });
		});
	`;
	const res = scanTestSource(code, "packages/shared/src/billing/splitPayment.test.ts");
	assert.ok(rulesIn(res.findings).includes("test-self-mock"));
});

test("Hardened 6G test detectors: catch toBeTypeOf, fn.name, arr.length >= 0, status < 500, early return bailouts, and double-cast fake stubs (while sparing TS narrowing)", () => {
	const code = `
		import assert from "node:assert/strict";
		import { describe, it, expect } from "vitest";
		import { useVisitSave, runBilling } from "./visitSave";

		describe("hardened 6G suite", () => {
			it("weak typeOf and fn.name only", () => {
				expect(useVisitSave).toBeTypeOf("function");
				assert.equal(useVisitSave.name, "useVisitSave");
				assert.ok([].length >= 0);
				expect({ status: 404 }.status).toBeLessThan(500);
			});

			it("silent early return bailout without prior assertion", () => {
				const ready = false;
				if (!ready) return;
				assert.equal(runBilling(100), 100);
			});

			it("honest TS discriminated union narrowing after assert.equal is allowed", () => {
				const out: { ok: true; total: number } | { ok: false } = runBilling(100);
				assert.equal(out.ok, true);
				if (!out.ok) return;
				assert.equal(out.total, 100);
			});

			it("unsafe fake stub double cast", () => {
				const fakeCtx = { balanceRub: 100 } as unknown as { balanceKopecks: number };
				assert.equal(runBilling(fakeCtx.balanceKopecks), 100);
			});
		});
	`;
	const res = scanTestSource(code, "apps/web/src/tests/hardened6g.test.ts");
	const rules = rulesIn(res.findings);
	assert.equal(
		rules.filter((r) => r === "test-weak-only").length,
		1,
		`Must catch toBeTypeOf/fn.name/length>=0/status<500 weak-only test. Got: ${rules.join(", ")}`,
	);
	assert.equal(
		rules.filter((r) => r === "test-early-return-guard").length,
		1,
		`Must catch silent early return bailout once, WITHOUT false-positiving TS narrowing after assert.equal! Got: ${rules.join(", ")}`,
	);
	assert.equal(
		rules.filter((r) => r === "test-unsafe-double-cast").length,
		1,
		`Must catch fake stub 'as unknown as' in test files. Got: ${rules.join(", ")}`,
	);
});

test("scanUppercaseButtons: detects uppercase on buttons/chips/tabs in TSX and CSS", () => {
	const tempDir = mkdtempSync(join(repoRoot, "scratch", "ratchet-test-upper-"));
	try {
		const tsxFile = join(tempDir, "Buttons.tsx");
		writeFileSync(
			tsxFile,
			`export function Buttons() { return (<div><button className="dente-btn uppercase">Save</button><div role="button" className="pill uppercase">Pick</div><button className="dente-btn">Ok</button><label className="uppercase">Title</label></div>); }`,
			"utf8",
		);
		const cssFile = join(tempDir, "styles.css");
		writeFileSync(
			cssFile,
			`.status-pill { text-transform: uppercase; }\n.dente-btn-custom { text-transform: uppercase; }\n.my-table th { text-transform: uppercase; }\n`,
			"utf8",
		);
		const matches = scanUppercaseButtons([tsxFile], [cssFile], tempDir);
		assert.equal(matches.length, 4);
	} finally {
		rmSync(tempDir, { recursive: true, force: true });
	}
});

test("evaluateRatchet: enforces debt ceilings, hard-zero rules, and file/test floors", () => {
	const zeroCounts = Object.fromEntries(DEBT_RULES.map((r) => [r, 0]));
	const baseline = buildBaselineFrom({ ...zeroCounts, "explicit-any": 5 }, { prodFiles: 100, testFiles: 20, tests: 200 });

	const clean = evaluateRatchet({ ...zeroCounts, "explicit-any": 3 }, { prodFiles: 100, testFiles: 20, tests: 205 }, baseline);
	assert.equal(clean.ok, true);
	assert.equal(clean.improvements.length, 1);
	assert.equal(clean.improvements[0].rule, "explicit-any");

	const regressed = evaluateRatchet({ ...zeroCounts, "explicit-any": 6 }, { prodFiles: 100, testFiles: 20, tests: 200 }, baseline);
	assert.equal(regressed.ok, false);
	assert.equal(regressed.regressions[0].rule, "explicit-any");

	const floorDrop = evaluateRatchet({ ...zeroCounts, "explicit-any": 5 }, { prodFiles: 100, testFiles: 20, tests: 199 }, baseline);
	assert.equal(floorDrop.ok, false);
	assert.equal(floorDrop.floorBreaches[0].key, "tests");

	// Hard-zero rule cannot pass even if tampered in baseline
	const tampered = structuredClone(baseline);
	tampered.limits["test-skipped"] = 10;
	const skipped = evaluateRatchet({ ...zeroCounts, "test-skipped": 1 }, { prodFiles: 100, testFiles: 20, tests: 200 }, tampered);
	assert.equal(skipped.ok, false);
	assert.equal(skipped.regressions[0].rule, "test-skipped");
});

test("saveBaseline & checkBaselineIntegrity: forbid raising limits and forbid lowering floors without a ledger entry", () => {
	const tempDir = mkdtempSync(join(repoRoot, "scratch", "ratchet-test-io-"));
	try {
		const configPath = join(tempDir, "sanitary-baseline.json");
		const zeroCounts = Object.fromEntries(DEBT_RULES.map((r) => [r, 0]));
		const initial = buildBaselineFrom({ ...zeroCounts, "explicit-any": 10 }, { prodFiles: 100, testFiles: 20, tests: 200 });
		saveBaseline(configPath, initial);

		assert.deepEqual(getBaseline(configPath), initial);

		// Tightening limit and raising floor is allowed
		const tighter = structuredClone(initial);
		tighter.limits["explicit-any"] = 8;
		tighter.floors.tests = 210;
		saveBaseline(configPath, tighter);
		assert.equal(getBaseline(configPath).limits["explicit-any"], 8);

		// Raising a limit throws
		const looser = structuredClone(tighter);
		looser.limits["explicit-any"] = 9;
		assert.throws(() => saveBaseline(configPath, looser), /may not rise/);

		// Lowering a floor throws
		const fewerTests = structuredClone(tighter);
		fewerTests.floors.tests = 205;
		assert.throws(() => saveBaseline(configPath, fewerTests), /may not fall/);

		// Integrity check against git HEAD detects raised limits and unlogged floor drops
		assert.ok(checkBaselineIntegrity(looser, tighter).violations.length > 0);
		assert.ok(checkBaselineIntegrity(fewerTests, tighter, { workingLedger: "", committedLedger: "" }).violations.length > 0);
		assert.equal(
			checkBaselineIntegrity(fewerTests, tighter, { workingLedger: '{"kind":"test-removal"}\n', committedLedger: "" }).violations.length,
			0,
		);
	} finally {
		rmSync(tempDir, { recursive: true, force: true });
	}
});

test("buildBaselineFrom: floors do not self-raise from transient scans (S60 P2-5)", () => {
	const zeroCounts = Object.fromEntries(DEBT_RULES.map((r) => [r, 0]));
	const initial = buildBaselineFrom({ ...zeroCounts }, { prodFiles: 100, testFiles: 20, tests: 200 });
	// Транзитный всплеск (временные тесты/файлы) НЕ должен стать вечным полом.
	const transient = buildBaselineFrom({ ...zeroCounts }, { prodFiles: 130, testFiles: 40, tests: 260 }, initial);
	assert.equal(transient.floors.tests, 200);
	assert.equal(transient.floors.prodFiles, 100);
	assert.equal(transient.floors.testFiles, 20);
	// После снятия всплеска гейт не оказывается вечнокрасным.
	const back = buildBaselineFrom({ ...zeroCounts }, { prodFiles: 100, testFiles: 20, tests: 200 }, transient);
	assert.equal(back.floors.tests, 200);
});

test("checkBaselineIntegrity: ledger entry must match the floor kind it legitimizes (S60 P2-5)", () => {
	const zeroCounts = Object.fromEntries(DEBT_RULES.map((r) => [r, 0]));
	const committed = buildBaselineFrom({ ...zeroCounts, "explicit-any": 5 }, { prodFiles: 100, testFiles: 20, tests: 200 });
	const working = structuredClone(committed);
	working.floors.tests = 150;

	const wrongKindLedger = `${JSON.stringify({
		at: "2026-12-16T00:00:00Z",
		kind: "prod-files-removal",
		prodFilesFloorFrom: 100,
		prodFilesFloorTo: 99,
		reason: "unrelated prod files removal",
	})}\n`;
	assert.ok(
		checkBaselineIntegrity(working, committed, { workingLedger: wrongKindLedger, committedLedger: "" }).violations.length > 0,
		"prod-files-removal must NOT legitimize lowering the tests floor",
	);

	const rightKindLedger = `${JSON.stringify({
		at: "2026-12-16T00:00:00Z",
		kind: "test-removal",
		testsFloorFrom: 200,
		testsFloorTo: 150,
		reason: "real, reviewed test removal",
	})}\n`;
	assert.deepEqual(
		checkBaselineIntegrity(working, committed, { workingLedger: rightKindLedger, committedLedger: "" }).violations,
		[],
	);

	assert.ok(
		checkBaselineIntegrity(working, committed, { workingLedger: "not json at all\n", committedLedger: "" }).violations.length > 0,
		"garbage ledger lines must not legitimize anything",
	);
});

test("Current sanitary-baseline.json is valid v2 with all rules and floors", () => {
	const baseline = getBaseline(DEFAULT_BASELINE_PATH);
	assert.equal(baseline.version, 2);
	for (const rule of DEBT_RULES) {
		assert.ok(typeof baseline.limits[rule] === "number" && baseline.limits[rule] >= 0, `missing limit for ${rule}`);
	}
	for (const rule of HARD_ZERO_RULES) {
		assert.equal(baseline.limits[rule], 0, `hard-zero rule ${rule} must be 0`);
	}
	for (const key of FLOOR_KEYS) {
		assert.ok(typeof baseline.floors[key] === "number" && baseline.floors[key] > 0, `missing floor for ${key}`);
	}
});

test("CLI integration: quality-ratchet.mjs --no-tighten runs cleanly on repository baseline", () => {
	const res = spawnSync(process.execPath, [ratchetScriptPath, "--no-tighten"], {
		cwd: repoRoot,
		encoding: "utf8",
		env: { ...process.env, NODE_ENV: "test" },
	});
	assert.equal(res.status, 0, `Expected exit 0. Stderr:\n${res.stderr}\nStdout:\n${res.stdout}`);
	assert.match(res.stdout, /QUALITY RATCHET v2/);
});

test("CLI integration: default (no flags) does not rewrite sanitary-baseline.json (S60 P2-4)", () => {
	const before = readFileSync(DEFAULT_BASELINE_PATH, "utf8");
	const res = spawnSync(process.execPath, [ratchetScriptPath, "--json"], {
		cwd: repoRoot,
		encoding: "utf8",
		env: { ...process.env, NODE_ENV: "test" },
	});
	const after = readFileSync(DEFAULT_BASELINE_PATH, "utf8");
	// Гейт может быть красным на транзитном долге (это не цель теста); цель —
	// verify-прогон не мутирует git-tracked baseline.
	assert.equal(after, before, "verify run must not modify scripts/config/sanitary-baseline.json");
	assert.match(res.stdout, /"totalDebt"/, "--json mode must print the evaluation JSON");
});

test("scanTestSource: strictly flags silent guard bails, swallowed assertions, typeof-only checks, and source-grep cheats", () => {
	// БОЙСКАУТ-КОНТРАКТ (ЧАСТЬ 6Г / 8bk):
	// Если ты ослабил AST-детектор фейковых тестов — этот тест упадёт.
	// Любая попытка протащить `if (!x) return`, `assert` в глухом `catch {}`, `typeof fn` без вызова
	// или `readFileSync().includes()` обязана ловиться машиной с понятным диагнозом!
	const sneakyTests = `
		import assert from "node:assert/strict";
		import fs from "node:fs";
		import { test } from "node:test";
		import { realCalc } from "../billing";

		test("early return bail hides unverified code", () => {
			const maybeRow = undefined;
			if (!maybeRow) return;
			assert.equal(maybeRow, 1);
		});

		test("swallowed assertion never fails", () => {
			try {
				assert.equal(realCalc(1), 999);
			} catch {
				// silently ignored!
			}
		});

		test("typeof without execution proves nothing", () => {
			assert.equal(typeof realCalc, "function");
		});

		test("source grep instead of execution", () => {
			const txt = fs.readFileSync("apps/api/src/billing.ts", "utf8");
			assert.ok(txt.includes("realCalc"));
		});
	`;

	const { findings } = scanTestSource(sneakyTests, "apps/api/src/tests/sneaky6G.test.ts");
	const rules = new Set(findings.map((f) => f.rule));
	assert.ok(
		rules.has("test-early-return-guard"),
		`Детектор обязан ловить тихий bailout \`if (!x) return\` в тесте (ЧАСТЬ 6Г)! Найдено: ${[...rules].join(", ")}`,
	);
	assert.ok(
		rules.has("test-swallowed-assertion"),
		`Детектор обязан ловить \`assert\` внутри глухого \`try { ... } catch {}\`! Найдено: ${[...rules].join(", ")}`,
	);
	assert.ok(
		rules.has("test-weak-only") || rules.has("test-phantom-no-sut"),
		`Детектор обязан ловить \`typeof fn === "function"\` без вызова функции! Найдено: ${[...rules].join(", ")}`,
	);
	assert.ok(
		rules.has("test-source-grep"),
		`Детектор обязан ловить \`fs.readFileSync().includes()\` вместо живого импорта и вызова! Найдено: ${[...rules].join(", ")}`,
	);
});

test("RULE_GUIDANCE covers all DEBT_RULES and failures route adaptively to domain manifestos", () => {
	for (const rule of DEBT_RULES) {
		const guidance = RULE_GUIDANCE[rule];
		assert.ok(guidance, `Для правила '${rule}' в quality-ratchet.mjs отсутствует RULE_GUIDANCE (агент не получит ПОЧЕМУ ОПАСНО + КАК ЧИНИТЬ)!`);
		assert.ok(guidance.title && guidance.title.length >= 10, `${rule}: пустой title`);
		assert.ok(guidance.why && guidance.why.length >= 30, `${rule}: слишком сухое/короткое объяснение why`);
		assert.ok(guidance.fix && guidance.fix.length >= 30, `${rule}: слишком сухой алгоритм fix`);
	}

	assert.deepEqual(
		detectMatchingManifestoKeys("QUALITY RATCHET\ntest-source-grep: 1 > 0"),
		["FAKE_OR_WEAK_TESTS", "TYPE_RATCHET"],
		"Регрессия test-source-grep в quality-ratchet обязана активировать FAKE_OR_WEAK_TESTS + TYPE_RATCHET!",
	);
	assert.deepEqual(
		detectMatchingManifestoKeys("QUALITY RATCHET\nfloat-money-division: 1 > 0"),
		["FINANCE_MONEY_AND_LEDGER", "TYPE_RATCHET"],
		"Регрессия float-money-division в quality-ratchet обязана активировать FINANCE_MONEY_AND_LEDGER + TYPE_RATCHET!",
	);
});

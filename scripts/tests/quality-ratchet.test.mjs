#!/usr/bin/env node

/**
 * quality-ratchet.test.mjs — tests for Quality Ratchet v2 (AST, production + tests + anti-gaming).
 *
 * Runs via:
 *   node --test scripts/tests/quality-ratchet.test.mjs
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
	scanMetaGraphApiSunsetV21,
	scanProductionSource,
	scanTestGlobalMutationNoCleanup,
	scanTestHttpStatusBroadRange,
	scanTestSource,
} from "../lib/code-health-ast.mjs";
import { scanFileForHygiene } from "../check-systemic-hygiene.mjs";
import {
	ANTI_FAKE_TEST_CEILINGS,
	auditPackageJsonContent,
	GLOBAL_MUTATION_NO_CLEANUP_MAX_FILES,
	GLOBAL_MUTATION_NO_CLEANUP_MAX_HITS,
	HTTP_STATUS_BROAD_RANGE_MAX_FILES,
	HTTP_STATUS_BROAD_RANGE_MAX_HITS,
	runTestSafetyAudit,
	scanTestFileAst,
} from "../check-test-safety.mjs";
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

test("CLI integration: quality-ratchet.mjs --no-tighten runs cleanly on repository baseline and NEVER mutates sanitary-baseline.json", () => {
	const beforeBaseline = getBaseline(DEFAULT_BASELINE_PATH);
	const beforeStat = statSync(DEFAULT_BASELINE_PATH);
	const res = spawnSync(process.execPath, [ratchetScriptPath, "--no-tighten"], {
		cwd: repoRoot,
		encoding: "utf8",
		env: { ...process.env, NODE_ENV: "test" },
	});
	assert.equal(res.status, 0, `Expected exit 0. Stderr:\n${res.stderr}\nStdout:\n${res.stdout}`);
	assert.match(res.stdout, /QUALITY RATCHET v2/);
	const afterStat = statSync(DEFAULT_BASELINE_PATH);
	assert.equal(afterStat.size, beforeStat.size, "quality-ratchet --no-tighten MUST NEVER rewrite sanitary-baseline.json size");
	assert.equal(afterStat.mtimeMs, beforeStat.mtimeMs, "quality-ratchet --no-tighten MUST NEVER touch sanitary-baseline.json mtime");
	assert.deepEqual(getBaseline(DEFAULT_BASELINE_PATH), beforeBaseline, "quality-ratchet --no-tighten MUST NEVER mutate baseline content");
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

test("Gates Inquisition (B): systemic-hygiene catches Большая Полянка / 1157746123456 / К-4821 while sparing demo and clean blanks", () => {
	// Systemic hygiene catches PrescriptionStudioModal-class fake requisites in prod code
	const badBlank = `
		export const clinic = {
			address: "г. Москва, ул. Большая Полянка, д. 12",
			ogrn: "1157746123456",
			regNumber: "К-4821",
		};
	`;
	const badFindings = scanFileForHygiene("apps/web/src/components/prescriptions/PrescriptionPrintSheet.tsx", badBlank);
	const badRules = new Set(badFindings.map((f) => f.rule));
	assert.ok(badRules.has("fake_clinic_address_or_phone"), `Must catch Большая Полянка, got: ${JSON.stringify(badFindings)}`);
	assert.ok(badRules.has("fake_russian_inn_kpp_ogrn_snils"), `Must catch 1157746123456 / К-4821, got: ${JSON.stringify(badFindings)}`);
	assert.equal(badFindings.filter((f) => f.rule === "fake_russian_inn_kpp_ogrn_snils").length, 2);

	// Demo mode & tests must not false-positive
	const demoFindings = scanFileForHygiene(
		"apps/web/src/utils/demoModeModules/demoClinic.ts",
		badBlank,
	);
	assert.equal(demoFindings.length, 0);
	const cleanFindings = scanFileForHygiene(
		"apps/web/src/components/prescriptions/PrescriptionPrintSheet.tsx",
		'export const clinic = { address: "", ogrn: "", regNumber: "" };\n',
	);
	assert.equal(cleanFindings.length, 0);
});

test("Adversarial AST hardening (code-health-ast): catches t.assert tautologies, literal <= literal, aliased/async fs source-grep, and silent SUT try/catch while sparing data fixtures", () => {
	const adversarial = `
		import assert from "node:assert/strict";
		import fs, { readFileSync as rf } from "node:fs";
		import { readFile as rfAsync } from "node:fs/promises";
		import path from "node:path";
		import { test } from "node:test";
		import { expect } from "vitest";
		import { computeFee } from "../billing/fee";

		const targetSrc = path.resolve(__dirname, "../billing/fee.ts");

		test("t.assert and literal tautologies", (t) => {
			const val = computeFee(10);
			t.assert.strictEqual(val, val);
			assert.ok(true);
			assert.ok(1 === 1);
			assert.ok("always-truthy");
			assert.deepEqual({}, {});
			expect(true).toBe(true);
			expect(val).toEqual(val);
			expect(true).toBeTruthy();
		});

		test("aliased readFileSync source-grep", () => {
			const code = rf(targetSrc, "utf8");
			assert.ok(code.includes("computeFee"));
		});

		test("async promises.readFile source-grep", async () => {
			const readLocal = fs.readFileSync;
			const a = readLocal("apps/api/src/billing/fee.ts", "utf8");
			const b = await rfAsync("apps/api/src/billing/fee.ts", "utf8");
			assert.ok(a.includes("export") && b.match(/computeFee/));
		});

		test("dynamic import fs/promises source-grep", async () => {
			const { readFile: dynRead } = await import("node:fs/promises");
			const txt = await dynRead("apps/api/src/routes/cashbox.ts", "utf8");
			assert.ok(txt.includes("cashbox"));
		});

		test("silent try/catch swallowing SUT failure", async () => {
			try {
				await computeFee(100);
			} catch {
				// silently ignored!
			}
			assert.equal(computeFee(10), 10);
		});

		test("legitimate fixture reads (.json/.dcm/.sql/.csv/.png/.xml/.css) + env shim try/catch + real SUT are CLEAN", () => {
			try {
				Object.defineProperty(globalThis, "__denteTestProbe", { value: true, configurable: true });
			} catch {}
			const cfg = rf(path.join(__dirname, "fixtures/sample.json"), "utf8");
			const dcm = fs.readFileSync(path.join(__dirname, "fixtures/scan.dcm"));
			const sql = fs.readFileSync(path.join(__dirname, "fixtures/init.sql"), "utf8");
			const csv = fs.readFileSync(path.join(__dirname, "fixtures/prices.csv"), "utf8");
			const png = fs.readFileSync(path.join(__dirname, "fixtures/thumb.png"));
			const xml = fs.readFileSync(path.join(__dirname, "fixtures/export.xml"), "utf8");
			const css = fs.readFileSync(path.join(__dirname, "fixtures/theme.css"), "utf8");
			assert.equal(computeFee(100), 15);
			assert.ok(cfg.includes("ok") && sql.includes("SELECT") && csv.includes("A16") && xml.includes("<root>") && css.includes("--primary") && dcm.length > 0 && png.length > 0);
		});
	`;

	const res = scanTestSource(adversarial, "apps/api/src/tests/adversarialAntiFake.test.ts");
	const rules = rulesIn(res.findings);
	assert.equal(
		rules.filter((r) => r === "test-tautology").length,
		8,
		`Must catch all 8 tautology variants (t.assert.strictEqual(val,val), assert.ok(true), 1===1, non-empty string, deepEqual({}), expect(true).toBe(true), expect(val).toEqual(val), expect(true).toBeTruthy). Got: ${JSON.stringify(res.findings)}`,
	);
	assert.equal(
		rules.filter((r) => r === "test-source-grep").length,
		3,
		`Must catch all 3 aliased/async/dynamic fs source-grep tests while sparing .json/.css/.sql fixtures! Got: ${JSON.stringify(res.findings)}`,
	);
	assert.equal(
		rules.filter((r) => r === "test-swallowed-assertion").length,
		1,
		`Must catch silent try { await computeFee(100); } catch {} while sparing non-SUT Object.defineProperty shim! Got: ${JSON.stringify(res.findings)}`,
	);
});

test("Adversarial AST hardening (check-test-safety): blocks dynamic/call/Reflect createRoot evasions and Part 6G fake tests, while passing honest SUT tests", () => {
	const evasionCode = `
		import assert from "node:assert/strict";
		import { readFileSync as rf } from "node:fs";
		import { test } from "node:test";
		import * as ReactDOM from "react-dom/client";
		import { calcDiscount } from "../billing/discount";

		test("dynamic import createRoot bypass", async () => {
			const mod = await import("react-dom/client");
			mod.createRoot(document.body);
			(await import("react-dom/client")).createRoot(document.body);
			ReactDOM.createRoot.call(undefined, document.body);
			Reflect.apply(ReactDOM.createRoot, undefined, [document.body]);
			const r = Reflect.get(ReactDOM, "createRoot");
			r(document.body);
			assert.equal(calcDiscount(100), 10);
		});

		test("tautology inside check-test-safety", () => {
			assert.strictEqual(true, true);
		});

		test("zero-assertion test body", () => {
			calcDiscount(500);
		});

		test("silent swallow around SUT", () => {
			try {
				calcDiscount(-1);
			} catch {}
			assert.equal(calcDiscount(100), 10);
		});

		test("aliased source-grep inside check-test-safety", () => {
			const src = rf("apps/web/src/billing/discount.ts", "utf8");
			assert.ok(src.includes("calcDiscount"));
		});
	`;
	const hits = scanTestFileAst(evasionCode, "apps/web/src/tests/evasion.test.tsx");
	const kinds = hits.map((h) => h.kind);
	assert.ok(
		kinds.filter((k) => k === "createRoot").length >= 5,
		`Must catch all createRoot evasions (dynamic import, inline await import, .call, Reflect.apply(ReactDOM.createRoot), Reflect.get). Got: ${JSON.stringify(hits)}`,
	);
	assert.ok(kinds.includes("test-tautology"), `Must catch tautology: ${kinds.join(", ")}`);
	assert.ok(kinds.includes("test-no-assertion"), `Must catch zero-assertion test: ${kinds.join(", ")}`);
	assert.ok(kinds.includes("test-swallowed-assertion"), `Must catch silent try/catch around SUT: ${kinds.join(", ")}`);
	assert.ok(kinds.includes("test-source-grep"), `Must catch aliased source-grep: ${kinds.join(", ")}`);

	// Clean honest test must produce 0 findings
	const cleanCode = `
		import assert from "node:assert/strict";
		import { test } from "node:test";
		import { calcDiscount } from "../billing/discount";

		test("honest SUT test with edge cases", () => {
			assert.equal(calcDiscount(1000, 15), 150);
			assert.throws(() => calcDiscount(-1, 10), /invalid/i);
		});
	`;
	assert.deepEqual(scanTestFileAst(cleanCode, "apps/web/src/tests/clean.test.ts"), []);

	// Package.json timeout/heap checks
	const pkgBad = auditPackageJsonContent(
		"package.json",
		JSON.stringify({ scripts: { "test:bad": "node --test-timeout=0 --test foo.test.ts" } }),
	);
	assert.deepEqual(
		pkgBad.map((h) => h.kind).sort(),
		["pkg-missing-heap", "pkg-timeout-zero"],
	);

	// End-to-end runTestSafetyAudit on isolated synthetic repo dir (clean -> 0 violations; tautology -> blocked)
	const tmpDir = mkdtempSync(join(repoRoot, "scratch", "test-safety-e2e-"));
	try {
		const testSubDir = join(tmpDir, "apps", "api", "src", "tests");
		mkdirSync(testSubDir, { recursive: true });
		writeFileSync(
			join(tmpDir, "package.json"),
			JSON.stringify({ scripts: { test: "node --max-old-space-size=1024 --test-timeout=10000 --test" } }),
			"utf8",
		);
		writeFileSync(join(testSubDir, "clean.test.ts"), cleanCode, "utf8");
		assert.equal(ANTI_FAKE_TEST_CEILINGS["test-tautology"], 0);
		assert.equal(ANTI_FAKE_TEST_CEILINGS["test-no-assertion"], 0);
		assert.equal(ANTI_FAKE_TEST_CEILINGS["test-swallowed-assertion"], 0);
		assert.equal(ANTI_FAKE_TEST_CEILINGS["test-skipped"], 0);
		assert.equal(ANTI_FAKE_TEST_CEILINGS["test-only-left"], 0);

		const cleanRepoAudit = runTestSafetyAudit(tmpDir);
		assert.equal(cleanRepoAudit.totalTestFiles, 1);
		assert.equal(cleanRepoAudit.violations.length, 0);

		writeFileSync(join(testSubDir, "evasion.test.tsx"), evasionCode, "utf8");
		const badRepoAudit = runTestSafetyAudit(tmpDir);
		assert.equal(badRepoAudit.totalTestFiles, 2);
		const badKinds = new Set(badRepoAudit.violations.map((v) => v.kind));
		assert.ok(badKinds.has("createRoot"), `Expected createRoot violation, got: ${[...badKinds].join(", ")}`);
		assert.ok(badKinds.has("test-tautology"), `Expected test-tautology violation, got: ${[...badKinds].join(", ")}`);
		assert.ok(badKinds.has("test-no-assertion"), `Expected test-no-assertion violation, got: ${[...badKinds].join(", ")}`);
		assert.ok(badKinds.has("test-swallowed-assertion"), `Expected test-swallowed-assertion violation, got: ${[...badKinds].join(", ")}`);
	} finally {
		rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("Batch164: check-test-safety enforces hard-zero ceilings for global_mutation_no_cleanup_debt and http_status_broad_range_debt", () => {
	assert.equal(GLOBAL_MUTATION_NO_CLEANUP_MAX_HITS, 0);
	assert.equal(GLOBAL_MUTATION_NO_CLEANUP_MAX_FILES, 0);
	assert.equal(HTTP_STATUS_BROAD_RANGE_MAX_HITS, 0);
	assert.equal(HTTP_STATUS_BROAD_RANGE_MAX_FILES, 0);

	const tmpDir = mkdtempSync(join(repoRoot, "scratch", "test-safety-b164-"));
	try {
		const testSubDir = join(tmpDir, "apps", "api", "src", "tests");
		mkdirSync(testSubDir, { recursive: true });
		writeFileSync(
			join(tmpDir, "package.json"),
			JSON.stringify({ scripts: { test: "node --max-old-space-size=1024 --test-timeout=10000 --test" } }),
			"utf8",
		);
		const leakyTest = `
			import assert from "node:assert/strict";
			import { test } from "node:test";
			import { runBilling } from "../billing";
			test("leaks env", () => {
				process.env.B164_LEAK = "1";
				assert.equal(runBilling(1), 1);
			});
			test("broad status", () => {
				const res = runBilling(2);
				assert.ok(res.statusCode < 500);
			});
		`;
		writeFileSync(join(testSubDir, "leaky.test.ts"), leakyTest, "utf8");
		const audit = runTestSafetyAudit(tmpDir);
		const kinds = new Set(audit.violations.map((v) => v.kind));
		assert.equal(audit.globalMutationNoCleanupDebt.hits, 1);
		assert.equal(audit.httpStatusBroadRangeDebt.hits, 1);
		assert.ok(kinds.has("global-mutation-no-cleanup-ratchet"));
		assert.ok(kinds.has("http-status-broad-range-ratchet"));
	} finally {
		rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("scanProductionSource: catches phantom-clinical-default, phantom-actor-fallback, and silent-number-zero-fallback with 0 FP on legal code", () => {
	const badCode = `
		const t1 = activeTooth || "16";
		const t2 = toothNumber ? toothNumber : "48";
		const shade = selectedShade ?? "A2";
		const bone = boneDensity || "D3";
		const docId = input.doctorId || "doc-1";
		const [uTooth] = useState("36");
		const [uBone] = useState("D3");
		const [uPrice] = useState("15000");

		const docName = user?.fullName || "Лечащий врач";
		const patName = patient?.fullName ? patient.fullName : "Пациент";
		const clinicTitle = org?.name ?? "Клиника";
		const anon = row?.patientName || "Не указан";
		const [uDoc] = useState("Администратор");

		const carry = Math.max(0, Number(q.carryOver) || 0);
		const qty = Number.parseFloat(row.qty ?? "0") || 0;
		const cnt = parseInt(rawCount, 10) || 0;
	`;
	const findings = scanProductionSource(badCode, "apps/web/src/components/clinical/RealEditor.tsx", { isWeb: true });
	const rules = rulesIn(findings);

	assert.equal(rules.filter((r) => r === "phantom-clinical-default").length, 8, `Expected 8 phantom-clinical-default, got: ${JSON.stringify(findings)}`);
	assert.equal(rules.filter((r) => r === "phantom-actor-fallback").length, 5, `Expected 5 phantom-actor-fallback, got: ${JSON.stringify(findings)}`);
	assert.equal(rules.filter((r) => r === "silent-number-zero-fallback").length, 3, `Expected 3 silent-number-zero-fallback, got: ${JSON.stringify(findings)}`);

	const cleanCode = `
		const t1 = activeTooth ?? null;
		const paperSize = isWide ? "A3" : "A4";
		const workingLengthMm = getWorkingLength(toothNumber) || 21.0;
		const demoTooth = isDemoShowcaseMode() ? "16" : null;
		const position = adminUser.role ?? "Администратор";
		const roleLabel = role === "admin" ? "Администратор" : "Врач";
		const phoneText = patient.phone ?? "не указан";
		const parsed = Number(rawAmount.replace(/\s+/g, ""));
		const safeAmount = Number.isFinite(parsed) ? parsed : 0;
		const kop = safeParseKopecks(rawAmount) ?? 0;
	`;
	const cleanFindings = scanProductionSource(cleanCode, "apps/web/src/components/clinical/RealEditor.tsx", { isWeb: true });
	const cleanNewRules = cleanFindings.filter((f) =>
		["phantom-clinical-default", "phantom-actor-fallback", "silent-number-zero-fallback"].includes(f.rule),
	);
	assert.deepEqual(cleanNewRules, [], `False positives on clean code: ${JSON.stringify(cleanNewRules)}`);

	// Demo files exempt from phantom-clinical-default and phantom-actor-fallback
	const demoFindings = scanProductionSource(
		'const d = id || "doc-1"; const name = x || "Лечащий врач";',
		"apps/web/src/components/demo/demoModeModules/seeder.ts",
	);
	assert.deepEqual(demoFindings, []);
});

test("Anti-Bypass V2 (Holes 1-8): catches block .catch, destructuring defaults, lazy useState, unary +/ternary/2-step zero fallbacks, masked catch, HTML-only JSX, SUT verify* no-assert, and masked weak tests with 0 FP", () => {
	// Production anti-bypass positive cases
	const prodBypassCode = `
		// Hole #1: block .catch(() => { return null; }) / void e / .then(ok, () => null)
		saveInvoice().catch(() => { return null; });
		loadList().catch(() => { return []; });
		loadFlag().catch(() => { return false; });
		loadCnt().catch((e) => { void e; return 0; });
		loadVoid().catch((e) => { void String(e); return null; });
		fetchUser().then((u) => apply(u), () => null);

		// Hole #2: destructuring defaults (ts.isBindingElement)
		const { tooth = "16", shade = "A2", doctorName = "Лечащий врач", patientName = "Пациент" } = props;
		function renderHeader({ initialToothFdi = "36", signerName = "Главный врач" }: Props) { return initialToothFdi + signerName; }

		// Hole #3: lazy useState initializers
		const [lazyTooth] = useState(() => "16");
		const [lazyBone] = useState(() => "D3");
		const [lazyDoc] = useState(() => "Лечащий врач");
		const [lazyBlockTooth] = useState(() => { return "48"; });

		// Hole #4: unary +raw || 0, Math.round(Number(x)) || 0, disguised ternary, 2-step block fallback
		const u1 = +rawAmount || 0;
		const u2 = +rawQty ?? 0;
		const m1 = Math.round(Number(rawSum)) || 0;
		const t1 = Number.isFinite(Number(rawPrice)) ? Number(rawPrice) : 0;
		const t2 = Number.isNaN(Number(rawPrice)) ? 0 : Number(rawPrice);
		const t3 = isNaN(parseFloat(rawPrice)) ? 0 : parseFloat(rawPrice);
		function calcTwoStep(rawA: string, rawB: string) {
			const n = Number(rawA);
			const a = Number.isFinite(n) ? n : 0;
			const p = parseFloat(rawB);
			const b = p || 0;
			return a + b;
		}

		// Hole #7: masked silent catch via void String(e) / void Boolean(e)
		try { runTask(); } catch (e) { void String(e); return null; }
		try { runTask(); } catch (e) { void Boolean(e); }
	`;
	const prodFindings = scanProductionSource(prodBypassCode, "apps/web/src/components/billing/AdversarialBypass.tsx", { isWeb: true });
	const prodRules = rulesIn(prodFindings);

	assert.equal(prodRules.filter((r) => r === "swallowed-promise").length, 6, `Hole #1 must catch all 6 block/.then promise swallows: ${JSON.stringify(prodFindings)}`);
	assert.equal(prodRules.filter((r) => r === "phantom-clinical-default").length, 6, `Holes #2/#3 must catch 3 destructured + 3 lazy useState clinical defaults: ${JSON.stringify(prodFindings)}`);
	assert.equal(prodRules.filter((r) => r === "phantom-actor-fallback").length, 4, `Holes #2/#3 must catch 3 destructured + 1 lazy useState actor fallbacks: ${JSON.stringify(prodFindings)}`);
	assert.equal(prodRules.filter((r) => r === "silent-number-zero-fallback").length, 8, `Hole #4 must catch unary +, Math.round, 3 ternaries, and 2 two-step fallbacks: ${JSON.stringify(prodFindings)}`);
	assert.equal(prodRules.filter((r) => r === "masked-silent-catch").length, 2, `Hole #7 must catch both void String(e)/Boolean(e) masked catches: ${JSON.stringify(prodFindings)}`);

	// Production anti-bypass NEGATIVE cases (0 FP!)
	const prodCleanCode = `
		saveInvoice().catch((err) => { logger.warn("save failed", err); return null; });
		queueJob.then(() => undefined, () => undefined);
		const demoTooth = isDemoShowcaseMode() ? "16" : "";
		const { width = 16, height = 48 } = rect;
		const { roleLabel = "Администратор" } = meta;
		function safeFinite(existingNum: number, rawClean: string) {
			const x = Number.isFinite(existingNum) ? existingNum : 0;
			const cleaned = Number(rawClean.replace(/\\s+/g, ""));
			const y = Number.isFinite(cleaned) ? cleaned : null;
			return x + (y ?? 0);
		}
		try { runTask(); } catch (err) { setError(formatError(err)); return { ok: false, error: err }; }
		try { runTask(); } catch (err) { void clientLogger.warn("failed", err); }
	`;
	const prodCleanFindings = scanProductionSource(prodCleanCode, "apps/web/src/components/billing/CleanCase.tsx", { isWeb: true });
	assert.deepEqual(prodCleanFindings, [], `Zero FP expected on clean production code, got: ${JSON.stringify(prodCleanFindings)}`);

	// Test anti-bypass positive & negative cases (Holes #5, #6, #8)
	const testBypassCode = `
		import assert from "node:assert/strict";
		import { describe, it, expect } from "vitest";
		import { verifyActiveStaffSession, checkPermission } from "../security/auth";
		import { FamilyWalletModal } from "../components/FamilyWalletModal";

		function assertValidDto(dto: { ok: boolean }) {
			assert.equal(dto.ok, true);
		}

		describe("adversarial test bypasses", () => {
			// Hole #5: bare HTML <div /> must NOT count as SUT!
			it("phantom HTML-only JSX test", () => {
				const el = <div className="fake"><span>ok</span></div>;
				assert.equal(el.type, "div");
			});

			// Hole #6: calling imported SUT verify*/check* with 0 real assertions must be caught!
			it("calls SUT verify* without any assert", () => {
				verifyActiveStaffSession("tok-1");
			});
			it("calls SUT check* without any assert", () => {
				checkPermission("doctor");
			});

			// Hole #8: masked weak assertions (Boolean(x), not.toBe(undefined), not.toBe(null), typeof === "function")
			it("masked weak assert.ok(Boolean(x))", () => {
				const res = checkPermission("doctor");
				assert.ok(Boolean(res));
			});
			it("masked weak expect(x).not.toBe(undefined) and not.toBe(null)", () => {
				const res = checkPermission("doctor");
				expect(res).not.toBe(undefined);
				expect(res).not.toBe(null);
			});
			it("masked weak expect(typeof fn).toBe('function')", () => {
				expect(typeof checkPermission).toBe("function");
			});

			// Clean NEGATIVE cases (0 FP!): real SUT JSX, local assertValidDto helper, real boolean result check
			it("clean SUT JSX component test", () => {
				const el = <FamilyWalletModal open={true} />;
				assert.equal(el.props.open, true);
			});
			it("clean local assertValidDto helper", () => {
				const out = checkPermission("admin");
				assertValidDto(out);
			});
			it("clean strict boolean property check", () => {
				const out = checkPermission("admin");
				assert.equal(out.allowed, true);
			});
		});
	`;
	const testRes = scanTestSource(testBypassCode, "apps/web/src/tests/adversarialBypasses.test.tsx");
	const testRules = rulesIn(testRes.findings);

	assert.equal(testRules.filter((r) => r === "test-phantom-html-only").length, 1, `Hole #5 must catch HTML-only JSX test and spare <FamilyWalletModal />: ${JSON.stringify(testRes.findings)}`);
	assert.equal(testRules.filter((r) => r === "test-sut-verify-as-assertion").length, 2, `Hole #6 must catch SUT verify*/check* without real assert and spare local assertValidDto: ${JSON.stringify(testRes.findings)}`);
	assert.equal(testRules.filter((r) => r === "test-masked-weak-only").length, 2, `Hole #8 must catch assert.ok(Boolean(x)) and expect(x).not.toBe(null/undefined): ${JSON.stringify(testRes.findings)}`);
	assert.equal(testRules.filter((r) => r === "test-weak-only").length, 1, `Hole #8 must catch expect(typeof fn).toBe("function"): ${JSON.stringify(testRes.findings)}`);
	assert.equal(testRes.findings.length, 6, `Exactly 6 findings expected (0 FP on the 3 clean tests), got: ${JSON.stringify(testRes.findings)}`);
});

test("IronGate Block 2 AST: phantom-actor-fallback catches profile/mode leaked into staff names, and Misch HU classifier has 0 FP", () => {
	const badStaffCode = `
		export function buildLog(activeProfile: { title: string }, activeWorkspaceProfile: { label: string }, clinicMode: string, staff?: { fullName?: string }) {
			const nurseName = staff?.fullName || activeProfile?.title;
			const payload = {
				operatorName: activeWorkspaceProfile.label,
				responsibleStaffName: clinicMode,
			};
			let cashierName = "";
			cashierName = activeProfile.title;
			return { nurseName, payload, cashierName };
		}
	`;
	const badHits = scanProductionSource(badStaffCode, "apps/web/src/components/sanpin/Journal.tsx");
	assert.equal(
		badHits.filter((f) => f.rule === "phantom-actor-fallback").length,
		4,
		`Must catch all 4 profile-as-staff-name leaks, got: ${JSON.stringify(badHits)}`,
	);

	// Clean usage: activeProfile.title used for clinic workspace label (NOT staff name!) + real Misch HU classification return
	const cleanCode = `
		export function classifyHu(hu: number) {
			if (hu > 1500) {
				return { boneClass: "D1", nameRu: "Эмаль" };
			}
			return null;
		}
		export function header(activeProfile: { title: string }, staff?: { fullName?: string }) {
			const workspaceTitle = activeProfile.title;
			const nurseName = staff?.fullName ?? "";
			return { workspaceTitle, nurseName };
		}
	`;
	const cleanHits = scanProductionSource(cleanCode, "apps/web/src/components/radiology/boneDensityMischMath.ts");
	assert.equal(cleanHits.filter((f) => f.rule === "phantom-actor-fallback").length, 0);
	assert.equal(cleanHits.filter((f) => f.rule === "phantom-clinical-default").length, 0);

	// Phantom default boneDensity || "D2" and ICD-10 || "K02.1" / ?? "K04.0" MUST be caught!
	const badBoneHits = scanProductionSource(
		`export function x(boneDensity?: string, diagnosisIcd10?: string) { const d = boneDensity || "D2"; const icd = diagnosisIcd10 || "K02.1"; const mkb = diagnosisIcd10 ?? "K04.0"; return [d, icd, mkb]; }`,
		"apps/web/src/components/surgery/Hub.tsx",
	);
	assert.equal(badBoneHits.filter((f) => f.rule === "phantom-clinical-default").length, 3);
});

test("Guard-Hardener V10: phantom-actor-fallback exempts static TEMPLATE_PLACEHOLDER_CHIPS label dict without weakening real actor fallbacks", () => {
	const cleanChipsDict = `
		const TEMPLATE_PLACEHOLDER_CHIPS: Readonly<Record<string, string>> = {
			clinic_name: "Клиника",
			clinicname: "Клиника",
			clinic: "Клиника",
			patient: "Пациент",
			doctorname: "Врач",
		};
		export const getChip = (k: string) => TEMPLATE_PLACEHOLDER_CHIPS[k] ?? k;
	`;
	const cleanChipHits = scanProductionSource(
		cleanChipsDict,
		"apps/web/src/features/settings-onboarding/sections/integrations/MessageTemplatesPanel.tsx",
	);
	assert.deepEqual(
		cleanChipHits.filter((f) => f.rule === "phantom-actor-fallback"),
		[],
		`Static TEMPLATE_PLACEHOLDER_CHIPS label dict must NOT trigger phantom-actor-fallback, got: ${JSON.stringify(cleanChipHits)}`,
	);

	const badActorUses = `
		const a = rawOrg || "Клиника";
		const defaultPayload = { clinicName: "Клиника" };
		const TEMPLATE_PLACEHOLDER_CHIPS: Readonly<Record<string, string>> = { clinicName: rawOrg || "Клиника" };
		export function f({ doctorName = "Лечащий врач" }: { doctorName?: string }) {
			return { a, defaultPayload, TEMPLATE_PLACEHOLDER_CHIPS, doctorName };
		}
	`;
	const badHits = scanProductionSource(
		badActorUses,
		"apps/web/src/features/settings-onboarding/sections/integrations/MessageTemplatesPanel.tsx",
	).filter((f) => f.rule === "phantom-actor-fallback");
	assert.equal(badHits.length, 4, `Expected 4 real phantom-actor-fallback hits, got: ${JSON.stringify(badHits)}`);
});

test("ROT-058 Surface 1 + Red-Team: catches unreached-catch-pass, unawaited-rejects, length/size>=0 tautology, global env leak, { only: true }, shorthand { skip }, t.todo()", () => {
	const trickyTests = `
		import assert from "node:assert/strict";
		import { describe, it, test } from "node:test";
		import { computeFee } from "../billing/fee";

		test("unreached catch pass", () => {
			try { computeFee(-1); } catch (e) { assert.match(String(e), /neg/); }
		});
		test("unawaited assert.rejects and doesNotReject", async () => {
			assert.rejects(() => Promise.reject(new Error("x")));
			assert.doesNotReject(() => Promise.resolve(computeFee(1)));
		});
		test("length and size nonneg tautologies", () => {
			const res = computeFee(10);
			assert.ok(res.items.length >= 0);
			assert.ok(res.tags.size >= 0);
			expect(res.items.length).toBeGreaterThanOrEqual(0);
			assert.equal(res.ok, true);
		});
		test("opt only bypass", { only: true }, () => { assert.equal(computeFee(1), 1); });
		const skip = true;
		test("shorthand skip bypass", { skip }, () => { assert.equal(computeFee(1), 1); });
		it.skipIf(true)("skipIf bypass", () => { assert.equal(computeFee(1), 1); });
		test("t.todo and unconditional t.skip", (t) => { t.todo("wip"); t.skip("flaky"); assert.equal(computeFee(1), 1); });

		test("clean positive counterparts", async () => {
			await assert.rejects(() => Promise.reject(new Error("x")), /x/);
			const p = assert.doesNotReject(() => Promise.resolve(computeFee(1)));
			await p;
			try { computeFee(-1); assert.fail("expected"); } catch (e) { assert.match(String(e), /neg/); }
			let caught = false;
			try { computeFee(-1); } catch (e) { caught = true; assert.match(String(e), /neg/); }
			assert.equal(caught, true);
			assert.ok(computeFee(10).items.length > 0);
		});
	`;
	const { findings } = scanTestSource(trickyTests, "packages/shared/src/billing/fee.test.ts");
	const rules = rulesIn(findings);
	assert.equal(rules.filter((r) => r === "test-unreached-catch-pass").length, 1);
	assert.equal(rules.filter((r) => r === "test-unawaited-rejects").length, 2);
	assert.equal(rules.filter((r) => r === "test-length-nonneg-tautology").length, 3);
	assert.equal(rules.filter((r) => r === "test-only-left").length, 1);
	assert.equal(rules.filter((r) => r === "test-skipped").length, 4);

	const mutCode = `
		import assert from "node:assert/strict";
		import { test } from "node:test";
		test("leaks env", () => { process.env.X = "1"; assert.equal(1, 1); });
		test("cleans env in finally", () => {
			const prev = process.env.X;
			try { process.env.X = "1"; } finally { process.env.X = prev; }
		});
		test("cleans fetch via t.after", (t) => {
			const prev = globalThis.fetch;
			t.after(() => { globalThis.fetch = prev; });
			globalThis.fetch = (() => {}) as any;
		});
	`;
	const mutHits = scanTestGlobalMutationNoCleanup(mutCode, "apps/api/src/tests/mut.test.ts");
	assert.equal(mutHits.length, 1);
	assert.equal(mutHits[0]?.rule, "test-global-mutation-no-cleanup");
});

test("ROT-062 Rules #10 & #11: scanTestGlobalMutationNoCleanup (t.afterEach, nested after, anti-cheat) & scanTestHttpStatusBroadRange", () => {
	// 10. Proper t.afterEach, nested after(), helper restoreEnv MUST pass; empty/unrelated/wrong-root cleanup MUST FAIL
	const envCases = `
		import { test, before, after } from "node:test";
		function restoreEnv(orig: Record<string, string | undefined>) { process.env = { ...orig }; }

		test("valid suite t.afterEach restoring env", async (t) => {
			const orig = { ...process.env };
			t.afterEach(() => { process.env = { ...orig }; });
			await t.test("mutates env", () => { process.env.A = "1"; });
		});

		test("valid nested before+after restoring env", async () => {
			before(() => { process.env.B = "1"; });
			after(() => { delete process.env.B; });
		});

		test("valid t.after helper restoring env", (t) => {
			t.after(restoreEnv);
			process.env.C = "1";
		});

		test("cheat 1: empty t.afterEach MUST fail", async (t) => {
			t.afterEach(() => {});
			await t.test("leaks env", () => { process.env.LEAK1 = "1"; });
		});

		test("cheat 2: unrelated finally app.close() MUST fail", async () => {
			process.env.LEAK2 = "1";
			try { await work(); } finally { await app.close(); }
		});

		test("cheat 3: restoring fetch does NOT clean process.env", () => {
			const f = globalThis.fetch;
			try { process.env.LEAK3 = "1"; } finally { globalThis.fetch = f; }
		});
	`;
	const envLeaks = scanTestGlobalMutationNoCleanup(envCases, "apps/api/src/tests/envAudit.test.ts");
	assert.equal(envLeaks.length, 3, `Expected 3 cheat leaks, got: ${JSON.stringify(envLeaks)}`);

	// 11. test-http-status-broad-range: catches <500 and mixed 2xx+4xx/5xx arrays/Sets; spares exact & narrow 4xx/2xx
	const httpCases = `
		import assert from "node:assert/strict";
		import { test } from "node:test";
		const MIXED = new Set([201, 401]);
		test("bad <500", () => { assert.ok(res.statusCode < 500); });
		test("bad expect toBeLessThan 500", () => { expect(res.statusCode).toBeLessThan(500); });
		test("bad mixed includes", () => { assert.ok([200, 400, 401, 403, 404].includes(res.statusCode)); });
		test("bad mixed Set", () => { assert.ok(MIXED.has(res.statusCode)); });
		test("clean narrow 4xx", () => { assert.ok([400, 422].includes(res.statusCode)); });
		test("clean narrow 2xx", () => { assert.ok([200, 201].includes(res.statusCode)); });
		test("clean exact 200", () => { assert.equal(res.statusCode, 200); });
		test("clean 4xx band", () => { assert.ok(res.statusCode >= 400 && res.statusCode < 500); });
	`;
	const httpHits = scanTestHttpStatusBroadRange(httpCases, "apps/api/src/tests/http.test.ts");
	assert.equal(httpHits.length, 4, `Expected 4 broad HTTP status hits, got: ${JSON.stringify(httpHits)}`);
});

test("Guard-Hardener V11: test-phantom-no-sut recognizes createRequire(import.meta.url) local CJS/JS SUT without weakening phantom detection", () => {
	const cjsTest = `
		import assert from "node:assert/strict";
		import { createRequire as cr } from "node:module";
		import test from "node:test";
		const requireCjs = cr(import.meta.url);
		const { parseArcus } = requireCjs("../src/arcus2TerminalBridge.cjs");

		test("honest top-level createRequire SUT call", () => {
			assert.equal(parseArcus("000"), "ok");
		});

		test("honest inline createRequire property call", () => {
			assert.equal(requireCjs("../src/pcCommsDiscovery.cjs").discover(), true);
		});

		test("honest local createRequire bound var used in assert", () => {
			const mod = requireCjs("../src/main.cjs");
			assert.equal(mod.version, "1.0.0");
		});

		test("still catches real phantom ignoring top-level createRequire import", () => {
			assert.equal(1 + 1, 2);
		});

		test("still catches dead unused inline createRequire statement", () => {
			requireCjs("../src/unused.cjs");
			assert.equal(2 + 2, 4);
		});

		test("still catches json fixture createRequire without code SUT", () => {
			const pkg = requireCjs("../package.json");
			assert.equal(pkg.name, "dente");
		});
	`;
	const res = scanTestSource(cjsTest, "electron/__tests__/createRequireGuard.test.mjs");
	const phantoms = res.findings.filter((f) => f.rule === "test-phantom-no-sut");
	assert.equal(
		phantoms.length,
		3,
		`Expected 0 FP on 3 honest createRequire tests and 3 catches on phantom/unused/json tests, got: ${JSON.stringify(res.findings)}`,
	);
});

test("Guard-Hardener V11: scanMetaGraphApiSunsetV21 catches Graph API v10..v24 literals/templates/const-version and spares v25+, comments, and tests", () => {
	const badSrc = `
		const OLD_VER = "v20.0";
		export const u1 = "https://graph.facebook.com/v21.0/123/messages";
		export const u2 = \`https://graph.facebook.com/v24.0/\${id}?fields=id\`;
		export const u3 = \`https://graph.facebook.com/\${OLD_VER}/\${id}\`;
	`;
	const badHits = scanMetaGraphApiSunsetV21(badSrc, "apps/api/src/services/messaging/hub.ts");
	assert.equal(badHits.length, 3, `Expected 3 sunset Meta Graph API hits, got: ${JSON.stringify(badHits)}`);

	const cleanSrc = `
		// Meta v21.0 expires 2027-01-21 -> migrated to v25.0
		const CUR_VER = "v25.0";
		export const ok1 = "https://graph.facebook.com/v25.0/123/messages";
		export const ok2 = \`https://graph.facebook.com/\${CUR_VER}/\${id}/messages\`;
		export const ok3 = "https://example.org/v20.0/status";
	`;
	assert.deepEqual(
		scanMetaGraphApiSunsetV21(cleanSrc, "apps/api/src/services/messaging/hub.ts"),
		[],
	);
	assert.deepEqual(
		scanMetaGraphApiSunsetV21(badSrc, "apps/api/src/tests/whatsappConnectionHub.test.ts"),
		[],
	);
});

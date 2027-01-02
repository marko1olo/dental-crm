import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
	analyzeDiff,
	buildAdaptiveDiffCoaching,
	buildSyntheticDiffForFile,
	checkAllowlistInflation,
	checkBanNewSimulatorFiles,
	checkBaselineDiff,
	checkBrokenStaticNamedImports,
	checkCaseCollisionFilenames,
	checkCssCommentBalance,
	checkDenteButtonIconChildren,
	checkDenteSelectAndGridButtons,
	checkDirCssCollisionInDiff,
	checkDirtyDraftClobber,
	checkDoubleOpacityControls,
	checkEnvelopeItemsPrecedence,
	checkFlexScrollChildrenShrink,
	checkFormatPatientInitialsGuard,
	checkGateCeilingInflation,
	checkHardcodedLightBgCss,
	checkLowModalZIndexCss,
	checkMobileHiddenCriticalControls,
	checkOrphanProdModulesAndDuplicates,
	checkPrintHtmlTemplateSafety,
	checkReactDuplicateKeyStatus,
	checkRot058AstDiffGuards,
	checkRouteOrphanDiffRegression,
	checkTestFilesAstRegression,
	checkTimelessModelHardcodeWarnings,
	checkTwoStepSilentZeroFallback,
	checkUnstableAuthEffectDeps,
	checkUntrackedImportedByTracked,
	codeOnly,
	collectUntrackedCodeFiles,
	extractKnownDeadRoutes,
	extractParityDebt,
	filterUntrackedCodeFiles,
	FORBIDDEN_DIFF_PATTERNS,
	FORBIDDEN_TEST_PATTERNS,
	getDiff,
	hasEmptyFilesFlag,
	maskSecretSnippet,
	NON_NULL_RE,
	RAW_MONEY_MATH_RE,
	resolveDiffModeFlags,
	resolveUseStagedMode,
	runDiffSafetyAudit,
	stripCommentsKeepStrings,
	validateExplicitFiles,
} from "../check-staged-safety.mjs";
import { detectMatchingManifestoKeys } from "../manifests/failure-manifestos.mjs";
import { scanBackendRotAst } from "../lib/backend-rot-rules.mjs";
import {
	evaluateSuperuserBypassHits,
	scanSourceForSuperuserBypass,
	scanSqlForUnsafeRlsPolicies,
} from "../check-superuser-bypass.mjs";

/** Собирает минимальный unified diff с одной добавленной строкой. */
function diffWith(file, addedLine) {
	return [
		`diff --git a/${file} b/${file}`,
		`--- a/${file}`,
		`+++ b/${file}`,
		"@@ -1,0 +1,1 @@",
		`+${addedLine}`,
	].join("\n");
}

const hits = (file, line) => analyzeDiff(diffWith(file, line)).map((v) => v.pattern.rule);

test("non-null: ловит ВСЕ формы, а не только x!.y (ложные пропуски)", () => {
	for (const line of [
		"eq(users.id, identity.userId!),",
		"const version = buffer[0]!;",
		"return rows[0]!.id;",
		"const c = contract!.id;",
		"const x = getUser()!;",
		"foo(a!, b);",
	]) {
		assert.ok(hits("apps/api/src/a.ts", line).includes("ANTI_BLIND_NON_NULL"), `должен ловить: ${line}`);
	}
});

test("non-null: не даёт ложных срабатываний на легальном коде", () => {
	for (const line of [
		"if (a !== b) return;",
		"if (a != b) return;",
		"if (!user) return;",
		"const ok = !!value;",
		'const msg = "Готово!";',
		"const msg = `Сохранено!`;",
		"const t = 'Внимание!';",
		"const n = x; // важно!",
		"return <b>Готово!</b>;",
		"const a = b ?? c;",
	]) {
		assert.deepEqual(hits("apps/web/src/a.tsx", line), [], `ложное срабатывание: ${line}`);
	}
});

test("non-null: markdown, json и js не проверяются как TypeScript", () => {
	assert.deepEqual(hits("docs/a.md", "ура! x!.y"), []);
	assert.deepEqual(hits("apps/api/src/a.js", "x!.y"), []);
});

test("any: блокировка всех явных форм (: any, as any, as (any), Record<string, any>, type X = any, any[])", () => {
	assert.ok(hits("apps/api/src/a.ts", "const a = b as any;").includes("ANTI_BLIND_AS_ANY"));
	assert.ok(hits("apps/api/src/a.ts", "function run(payload: any) {").includes("ANTI_BLIND_AS_ANY"));
	assert.ok(hits("apps/api/src/a.ts", "const items: any[] = [];").includes("ANTI_BLIND_AS_ANY"));
	assert.ok(hits("apps/api/src/a.ts", "type Box = Promise<any>;").includes("ANTI_BLIND_AS_ANY"));
	assert.ok(hits("apps/web/src/comp.tsx", "const val = (target as any).prop;").includes("ANTI_BLIND_AS_ANY"));
	assert.ok(hits("apps/web/src/comp.tsx", "const fn = <T = any>() => {};").includes("ANTI_BLIND_AS_ANY"));
	assert.ok(hits("apps/web/src/comp.tsx", "const shielded = val as (any);").includes("ANTI_BLIND_AS_ANY"));
	assert.ok(hits("apps/api/src/a.ts", "const map: Record<string, any> = {};").includes("ANTI_BLIND_AS_ANY"));
	assert.ok(hits("apps/api/src/a.ts", "type LooseDto = any;").includes("ANTI_BLIND_AS_ANY"));
});

test("двойные касты: блокировка 'as unknown as', 'as never', 'as any as'", () => {
	assert.ok(hits("apps/api/src/a.ts", "const a = b as unknown as Target;").includes("ANTI_BLIND_DOUBLE_CAST"));
	assert.ok(hits("apps/api/src/a.ts", "const b = c as any as Target;").includes("ANTI_BLIND_DOUBLE_CAST"));
	assert.ok(hits("apps/api/src/a.ts", "const c = x as never;").includes("ANTI_BLIND_DOUBLE_CAST"));
});

test("супрессии: блокировка @ts-expect-error, @ts-ignore, @ts-nocheck, biome-ignore, eslint-disable", () => {
	assert.ok(hits("apps/api/src/a.ts", "// @ts-ignore").includes("ANTI_BLIND_SUPPRESSION"));
	assert.ok(hits("apps/api/src/a.ts", "// @ts-expect-error TS2322 fix later").includes("ANTI_BLIND_SUPPRESSION"));
	assert.ok(hits("apps/api/src/a.ts", "// @ts-nocheck").includes("ANTI_BLIND_SUPPRESSION"));
	assert.ok(hits("apps/api/src/a.ts", "/* biome-ignore lint/suspicious/noExplicitAny: suppressed */").includes("ANTI_BLIND_SUPPRESSION"));
	assert.ok(hits("apps/api/src/a.ts", "// eslint-disable-next-line @typescript-eslint/no-explicit-any").includes("ANTI_BLIND_SUPPRESSION"));
});

test("саботаж тестов: блокировка .skip(), .only(), .todo() в тестах", () => {
	assert.ok(hits("apps/api/src/a.test.ts", "it.skip('should pass', () => {});").includes("ANTI_BLIND_TEST_SKIP"));
	assert.ok(hits("apps/api/src/a.test.ts", "test.skip('skipped test', () => {});").includes("ANTI_BLIND_TEST_SKIP"));
	assert.ok(hits("apps/api/src/a.test.ts", "describe.skip('suite', () => {});").includes("ANTI_BLIND_TEST_SKIP"));
	assert.ok(hits("apps/web/src/b.spec.tsx", "it.only('focused', () => {});").includes("ANTI_BLIND_TEST_SKIP"));
	assert.ok(hits("apps/web/src/b.spec.tsx", "test.only('focused test', () => {});").includes("ANTI_BLIND_TEST_SKIP"));
	assert.ok(hits("apps/web/src/b.spec.tsx", "describe.only('focused suite', () => {});").includes("ANTI_BLIND_TEST_SKIP"));
	assert.ok(hits("apps/api/src/a.test.ts", "test.todo('unimplemented test');").includes("ANTI_BLIND_TEST_SKIP"));
	assert.ok(hits("apps/api/src/a.test.ts", "it.todo('stub');").includes("ANTI_BLIND_TEST_SKIP"));

	// Тестовые файлы исключены из правил для боевого кода (например, any в тестах)
	assert.deepEqual(hits("apps/api/src/a.test.ts", "const x: any = 1;"), []);
	assert.deepEqual(hits("scripts/a.mjs", "x as any"), []);
});

test("браузерные окна: блокировка window.alert, window.confirm, window.prompt", () => {
	assert.ok(hits("apps/web/src/a.tsx", "window.alert('Внимание!');").includes("ANTI_BLIND_WINDOW_DIALOG"));
	assert.ok(hits("apps/web/src/a.tsx", "if (window.confirm('Удалить?')) doDelete();").includes("ANTI_BLIND_WINDOW_DIALOG"));
	assert.ok(hits("apps/web/src/a.tsx", "const val = window.prompt('Введите скидку:');").includes("ANTI_BLIND_WINDOW_DIALOG"));
});

test("аппаратный перезапуск: блокировка window.location.reload() и href=", () => {
	assert.ok(hits("apps/web/src/a.tsx", "window.location.reload();").includes("ANTI_BLIND_HARD_RELOAD"));
	assert.ok(hits("apps/web/src/a.tsx", "window.location.href = '/login';").includes("ANTI_BLIND_HARD_RELOAD"));
});

test("потёмкинские тайм-ауты: блокировка setTimeout с захардкоженной задержкой", () => {
	assert.ok(hits("apps/web/src/a.tsx", "setTimeout(() => setDone(true), 1500);").includes("ANTI_BLIND_POTEMKIN_TIMEOUT"));
	assert.ok(hits("apps/api/src/b.ts", "setTimeout(resolve, 1000);").includes("ANTI_BLIND_POTEMKIN_TIMEOUT"));
	assert.ok(hits("apps/web/src/a.tsx", "setTimeout(cb, 2000);").includes("ANTI_BLIND_POTEMKIN_TIMEOUT"));
	assert.ok(hits("apps/web/src/a.tsx", "setTimeout(cb, 3000);").includes("ANTI_BLIND_POTEMKIN_TIMEOUT"));
	assert.ok(hits("apps/web/src/a.tsx", "setTimeout(cb, 5000);").includes("ANTI_BLIND_POTEMKIN_TIMEOUT"));
});

test("денежная математика: блокировка ручных float-расчётов денег (/ 100, * 0.01, * .01, * 100)", () => {
	const moneyViolations = [
		"const doctorBonus = doctorWageBaseKopecks * docPct * 0.01;",
		"const feeNet = lineSubtotalKopecks * rate * 0.01;",
		"const rub = priceRub * 100;",
		"const rubles = priceKopecks / 100;",
		"const disc = itemGrossKop * discountPercent * 0.01;",
		"const comm = netBase * commissionPct * 0.01;",
		"const totalDiscount = totalGross * (discountPercent * 0.01);",
		"const fee = amount * 0.01;",
		"const itemCost = price * .01;",
		"const scaledPrice = 0.01 * price;",
		"const altScaledPrice = .01 * price;",
		"const wage = doctorWageBaseKopecks * docPct * .01;",
		"const payout = (doctorWageBaseKopecks * docPct) / 100;",
		"const vat = totalVat * 0.01;",
		"const bill = billAmount * 0.01;",
		"const pay = doctorSalary * 0.01;",
		"const cb = cashback * 0.01;",
		"const roll = payroll * 0.01;",
		"const inv = invoiceKopecks / 100;",
		"const bal = patientBalance / 100;",
	];

	for (const line of moneyViolations) {
		assert.ok(
			hits("apps/api/src/payroll.ts", line).includes("ANTI_BLIND_RAW_MONEY_MATH"),
			`должен блокировать денежный расчёт: ${line}`
		);
	}
});

test("нулевой допуск к ложным срабатываниям: легальные выражения с 0.01 и 100 ПРОПУСКАЮТСЯ", () => {
	const legalLines = [
		// СанПиН 1% выборка контроля стерилизации
		"const sampleCount = batchItemCount * 0.01;",
		"const sampleTrays = traysCount * 0.01;",
		"const sampleCycles = cyclesCount * 20 * 0.01;",
		"const inspectionCount = batchSize * 0.01;",

		// Геометрия рентген-снимков и калиперов (X-Ray / DICOM)
		"const screenWidth = (p2.x - p1.x) * 0.01 * imageWidthPx;",
		"const dxOffset = dx * 0.01 * w;",
		"const normX = point.x * 0.01;",
		"const xRayScale = dx * 0.01 * imageWidthPx;",

		// UI анимации, SVG прогресс-бары, окружности
		"const strokeDashoffset = progressPercent * 0.01 * circumference;",
		"const circleProgress = progressPercent * 0.01;",

		// Графика и лабораторные растворы без денежных корней
		"const pixelScale = totalPixels * 0.01;",
		"const solutionLiters = totalSolutionMl * 0.01;",
		"const generalCount = totalCount * 0.01;",

		// Сетевые и системные параметры
		"const mbps = networkSpeed * 0.01;",
		"const rating = feedbackScore * 0.01;",
		"const privVal = privateValue * 0.01;",
		"const subVal = subnetMask * 0.01;",
		"const traffic = internetTraffic * 0.01;",
	];

	for (const line of legalLines) {
		assert.deepEqual(
			hits("apps/web/src/components/viewer.tsx", line),
			[],
			`ложное срабатывание на легальном выражении: ${line}`
		);
	}
});

test("пустые catch и console.log по-прежнему строго блокируются", () => {
	assert.ok(hits("apps/api/src/a.ts", "try { f(); } catch {}").includes("ANTI_BLIND_EMPTY_CATCH"));
	assert.ok(hits("apps/api/src/a.ts", "try { f(); } catch (err) {}").includes("ANTI_BLIND_EMPTY_CATCH"));
	assert.ok(hits("apps/api/src/a.ts", "console.log('debug');").includes("ANTI_BLIND_CONSOLE_LOG"));
});

test("UPPERCASE и цирковые цвета кнопок строго блокируются", () => {
	assert.ok(hits("apps/web/src/a.tsx", '<button className="uppercase">').includes("ANTI_BLIND_UPPERCASE"));
	assert.ok(hits("apps/web/src/a.tsx", '<button className="bg-amber-100">').includes("ANTI_BLIND_CIRCUS_COLORS"));
	assert.ok(hits("apps/web/src/a.tsx", '<button className="text-yellow-600">').includes("ANTI_BLIND_CIRCUS_COLORS"));
});

test("codeOnly вырезает строковые литералы и хвостовые комментарии", () => {
	assert.equal(codeOnly('const a = "x!"; // y!'), 'const a = ""; ');
	assert.equal(codeOnly("const b = 'price * 100'; // comment"), "const b = ''; ");
	assert.ok(NON_NULL_RE.test(codeOnly("foo(a!)")));
});

test("sanitary baseline: запрет на увеличение лимитов долга (монотонность)", () => {
	const regressionDiff = `
diff --git a/scripts/config/sanitary-baseline.json b/scripts/config/sanitary-baseline.json
--- a/scripts/config/sanitary-baseline.json
+++ b/scripts/config/sanitary-baseline.json
@@ -1,5 +1,5 @@
 {
-  "maxExplicitAny": 0,
+  "maxExplicitAny": 5,
   "maxLinterSuppressions": 0,
   "maxRawFloatDivisions": 0,
   "maxUppercaseButtons": 0
 }
`;
	const violations = analyzeDiff(regressionDiff);
	assert.equal(violations.length, 1);
	assert.equal(violations[0].pattern.rule, "ANTI_BLIND_BASELINE_REGRESSION");

	const cleanDiff = `
diff --git a/scripts/config/sanitary-baseline.json b/scripts/config/sanitary-baseline.json
--- a/scripts/config/sanitary-baseline.json
+++ b/scripts/config/sanitary-baseline.json
@@ -1,5 +1,5 @@
 {
-  "maxExplicitAny": 10,
+  "maxExplicitAny": 8,
   "maxLinterSuppressions": 0
 }
`;
	const cleanViolations = analyzeDiff(cleanDiff);
	assert.equal(cleanViolations.length, 0);
});

test("мультилинейные обходы: блокировка as any и empty catch, разбитых переносом строки", () => {
	const multilineCatchDiff = [
		"diff --git a/apps/api/src/service.ts b/apps/api/src/service.ts",
		"--- a/apps/api/src/service.ts",
		"+++ b/apps/api/src/service.ts",
		"@@ -1,0 +1,4 @@",
		"+try {",
		"+  save();",
		"+} catch (err) {",
		"+}",
	].join("\n");
	const catchHits = analyzeDiff(multilineCatchDiff).map((v) => v.pattern.rule);
	assert.ok(catchHits.includes("ANTI_BLIND_EMPTY_CATCH"), "мультилинейный empty catch обязан блокироваться");

	const multilineAnyDiff = [
		"diff --git a/apps/api/src/service.ts b/apps/api/src/service.ts",
		"--- a/apps/api/src/service.ts",
		"+++ b/apps/api/src/service.ts",
		"@@ -1,0 +1,2 @@",
		"+const x = payload as",
		"+any;",
	].join("\n");
	const anyHits = analyzeDiff(multilineAnyDiff).map((v) => v.pattern.rule);
	assert.ok(anyHits.includes("ANTI_BLIND_AS_ANY"), "мультилинейный 'as \\n any' обязан блокироваться");

	const multilineDoubleCastDiff = [
		"diff --git a/apps/api/src/service.ts b/apps/api/src/service.ts",
		"--- a/apps/api/src/service.ts",
		"+++ b/apps/api/src/service.ts",
		"@@ -1,0 +1,2 @@",
		"+const x = payload as",
		"+unknown as Target;",
	].join("\n");
	const doubleHits = analyzeDiff(multilineDoubleCastDiff).map((v) => v.pattern.rule);
	assert.ok(doubleHits.includes("ANTI_BLIND_DOUBLE_CAST"), "мультилинейный double cast обязан блокироваться");
});

test("v2 усиления: z.any(), | any, .catch(()=>{}), process.env.VITEST и Гудхарт-тесты строго блокируются", () => {
	assert.ok(hits("apps/api/src/a.ts", "const s = z.object({ raw: z.any() });").includes("ANTI_BLIND_ZOD_ANY"));
	assert.ok(hits("packages/shared/src/a.ts", "export function f(p: Foo | any) {}").includes("ANTI_BLIND_AS_ANY"));
	assert.ok(hits("apps/web/src/a.ts", "fetch('/api/x').catch(() => {});").includes("ANTI_BLIND_SWALLOWED_PROMISE"));
	assert.ok(hits("apps/web/src/a.ts", "fetch('/api/x').catch(() => null);").includes("ANTI_BLIND_SWALLOWED_PROMISE"));
	assert.ok(hits("apps/api/src/a.ts", "if (process.env.VITEST) return true;").includes("ANTI_BLIND_TEST_ENV_SNIFF"));

	// Анти-Гудхарт на входе в тестах
	assert.ok(hits("apps/api/src/a.test.ts", "assert.ok(true);").includes("ANTI_GOODHART_TAUTOLOGY"));
	assert.ok(hits("apps/api/src/a.test.ts", "expect(true).toBe(true);").includes("ANTI_GOODHART_TAUTOLOGY"));
	assert.ok(hits("apps/web/src/a.test.ts", "assert.ok(lineCount >= 200 && lineCount <= 350);").includes("ANTI_GOODHART_LINE_COUNT"));
});

test("sanitary baseline v2: запрет роста limits и запрет тихого падения floors без записи в ratchet-ledger.jsonl", () => {
	const v2FloorDropWithoutLedger = `
diff --git a/scripts/config/sanitary-baseline.json b/scripts/config/sanitary-baseline.json
--- a/scripts/config/sanitary-baseline.json
+++ b/scripts/config/sanitary-baseline.json
@@ -18,4 +18,4 @@
   "floors": {
     "prodFiles": 11400,
-    "tests": 20299
+    "tests": 20250
   }
`;
	const dropHits = analyzeDiff(v2FloorDropWithoutLedger).map((v) => v.pattern.rule);
	assert.ok(dropHits.includes("ANTI_BLIND_BASELINE_FLOOR_DROP"));

	const v2FloorDropWithLedger = `${v2FloorDropWithoutLedger}
diff --git a/scripts/config/ratchet-ledger.jsonl b/scripts/config/ratchet-ledger.jsonl
--- a/scripts/config/ratchet-ledger.jsonl
+++ b/scripts/config/ratchet-ledger.jsonl
@@ -0,0 +1,1 @@
+{"at":"2026-11-26T00:00:00Z","kind":"test-removal","testsFloorFrom":20299,"testsFloorTo":20250,"reason":"Purged 49 dead facade tautology tests"}
`;
	assert.deepEqual(analyzeDiff(v2FloorDropWithLedger), []);
});

test("checkTestFilesAstRegression: блокирует новые phantom/source-grep/typeof-only тесты и пропускает честные улучшения", () => {
	const diffPhantom = [
		"diff --git a/apps/api/src/tests/newFake.test.ts b/apps/api/src/tests/newFake.test.ts",
		"new file mode 100644",
		"--- /dev/null",
		"+++ b/apps/api/src/tests/newFake.test.ts",
	].join("\n");

	const phantomText = `
import assert from "node:assert/strict";
import { it } from "node:test";
it("fakes logic locally", () => {
  const sum = 10 + 20;
  assert.equal(sum, 30);
});
`;
	const phantomHits = checkTestFilesAstRegression(diffPhantom, {
		readBefore: () => "",
		readAfter: () => phantomText,
	}).map((v) => v.pattern.rule);
	assert.ok(phantomHits.includes("ANTI_GOODHART_AST_TEST_PHANTOM_NO_SUT"));

	const typeofText = `
import assert from "node:assert/strict";
import { it } from "node:test";
import { calcTotal } from "../billing.js";
it("checks typeof only", () => {
  assert.equal(typeof calcTotal, "function");
});
`;
	const typeofHits = checkTestFilesAstRegression(diffPhantom, {
		readBefore: () => "",
		readAfter: () => typeofText,
	}).map((v) => v.pattern.rule);
	assert.ok(typeofHits.includes("ANTI_GOODHART_AST_TEST_WEAK_ONLY"));

	const grepText = `
import assert from "node:assert/strict";
import { it } from "node:test";
import fs from "node:fs";
it("greps source instead of running", () => {
  const code = fs.readFileSync("src/billing.ts", "utf8");
  assert.equal(code.includes("calcTotal"), true);
});
`;
	const grepHits = checkTestFilesAstRegression(diffPhantom, {
		readBefore: () => "",
		readAfter: () => grepText,
	}).map((v) => v.pattern.rule);
	assert.ok(grepHits.includes("ANTI_GOODHART_AST_TEST_SOURCE_GREP"));

	const realText = `
import assert from "node:assert/strict";
import { it } from "node:test";
import { calcTotal } from "../billing.js";
it("executes real SUT", () => {
  assert.equal(calcTotal(100, 20), 120);
});
`;
	const cleanHits = checkTestFilesAstRegression(diffPhantom, {
		readBefore: () => "",
		readAfter: () => realText,
	});
	assert.deepEqual(cleanHits, []);

	// Existing file reducing phantoms (2 -> 1) passes; adding another phantom (1 -> 2) blocks!
	const diffMod = [
		"diff --git a/apps/api/src/tests/existing.test.ts b/apps/api/src/tests/existing.test.ts",
		"--- a/apps/api/src/tests/existing.test.ts",
		"+++ b/apps/api/src/tests/existing.test.ts",
	].join("\n");
	const twoPhantoms = `${phantomText}\nit("second fake", () => { const a = 2 + 3; assert.equal(a, 5); });\n`;
	const reducedHits = checkTestFilesAstRegression(diffMod, {
		readBefore: () => twoPhantoms,
		readAfter: () => `${phantomText}\n${realText}`,
	});
	assert.deepEqual(reducedHits, []);

	const grewHits = checkTestFilesAstRegression(diffMod, {
		readBefore: () => phantomText,
		readAfter: () => twoPhantoms,
	}).map((v) => v.pattern.rule);
	assert.ok(grewHits.includes("ANTI_GOODHART_AST_TEST_PHANTOM_NO_SUT"));
});

test("frontend UI purity diff guards catch solid var(--teal) buttons, slate-800 cards, reg codes, and global pointer:coarse", () => {
	assert.ok(
		hits("apps/web/src/components/Btn.tsx", `<button className="bg-[var(--teal,#0d9488)] text-white">Save</button>`).includes(
			"ANTI_BLIND_SOLID_VAR_TEAL_BTN",
		),
	);
	assert.deepEqual(
		hits("apps/web/src/components/Badge.tsx", `<span className="bg-[var(--teal)]/10 text-teal-600">OK</span>`),
		[],
	);
	assert.ok(hits("apps/web/src/components/Card.tsx", `<div className="bg-[#1e293b] p-4">`).includes("ANTI_BLIND_BLUE_DARK_CARD"));
	assert.ok(hits("apps/web/src/components/Card.tsx", `<div className="dark:bg-slate-800 p-4">`).includes("ANTI_BLIND_BLUE_DARK_CARD"));
	assert.ok(hits("apps/web/src/components/Doc.tsx", `<span>Форма 043/у в IndexedDB</span>`).includes("ANTI_BLIND_DEV_JARGON"));
	assert.deepEqual(
		hits("apps/web/src/lib/query/idbQueryPersister.ts", `if ("indexedDB" in globalThis && window.indexedDB) return globalThis.indexedDB;`),
		[],
	);
	assert.ok(hits("apps/web/src/components/Bar.tsx", `<button className="[@media(pointer:coarse)]:h-12">`).includes("ANTI_BLIND_GLOBAL_POINTER_COARSE"));
	assert.deepEqual(hits("scripts/lib/helper.mjs", `console.log("ok");`), []);
	assert.deepEqual(hits(".agents/skills/visual-audit-pipeline/scripts/probe.mjs", `const re = /043\\/у|indexeddb/;`), []);
});

test("checkRouteOrphanDiffRegression blocks KNOWN_DEAD_ROUTES inflation and unwired routes, while allowing Boy-Scout cleanup", () => {
	const beforeScript = [
		"const KNOWN_DEAD_ROUTES = new Set([",
		'  "GET /api/legacy/a",',
		'  "POST /api/legacy/b",',
		"]);",
	].join("\n");
	const inflatedScript = [
		"const KNOWN_DEAD_ROUTES = new Set([",
		'  "GET /api/legacy/a",',
		'  "POST /api/legacy/b",',
		'  "POST /api/new/orphan",',
		"]);",
	].join("\n");
	const shrunkScript = [
		"const KNOWN_DEAD_ROUTES = new Set([",
		'  "GET /api/legacy/a",',
		"]);",
	].join("\n");

	assert.deepEqual([...extractKnownDeadRoutes(beforeScript)], ["GET /api/legacy/a", "POST /api/legacy/b"]);

	const scriptDiff = diffWith("scripts/check-route-callers.mjs", '  "POST /api/new/orphan",');
	const inflationHits = checkRouteOrphanDiffRegression(scriptDiff, {
		readBefore: () => beforeScript,
		readAfter: () => inflatedScript,
	});
	assert.equal(inflationHits.length, 1);
	assert.equal(inflationHits[0]?.pattern.rule, "ANTI_ORPHAN_ROUTE_RATCHET_INFLATION");

	// Boy-Scout shrinking KNOWN_DEAD_ROUTES must pass cleanly!
	const shrunkHits = checkRouteOrphanDiffRegression(scriptDiff, {
		readBefore: () => beforeScript,
		readAfter: () => shrunkScript,
	});
	assert.deepEqual(shrunkHits, []);

	// Touching a route file with a new uncalled internal route MUST fail!
	const routeDiff = diffWith("apps/api/src/routes/patients.ts", 'app.post("/api/patients/dead-draft", handler);');
	const unwiredHits = checkRouteOrphanDiffRegression(routeDiff, {
		readAfter: () => beforeScript,
		evaluateRouteTopology: () => [
			{
				key: "POST /api/patients/dead-draft",
				method: "POST",
				path: "/api/patients/dead-draft",
				where: "apps/api/src/routes/patients.ts:42",
				callers: [],
				methodUnknownCallers: [],
				referrers: [],
			},
			// Pre-existing dead route in an untouched file must not block unrelated commits
			{
				key: "GET /api/unrelated/old",
				method: "GET",
				path: "/api/unrelated/old",
				where: "apps/api/src/routes/unrelated.ts:10",
				callers: [],
				methodUnknownCallers: [],
				referrers: [],
			},
			// External webhook without web callers is classified outside surfaceInternal
			{
				key: "POST /api/patients/webhook",
				method: "POST",
				path: "/api/patients/webhook",
				where: "apps/api/src/routes/patients.ts:99",
				callers: [],
				methodUnknownCallers: [],
				referrers: [],
			},
			// Properly wired internal route passes
			{
				key: "POST /api/patients/wired",
				method: "POST",
				path: "/api/patients/wired",
				where: "apps/api/src/routes/patients.ts:120",
				callers: [{ file: "apps/web/src/services/patientsApi.ts", line: 10 }],
				methodUnknownCallers: [],
				referrers: [],
			},
		],
	});
	assert.equal(unwiredHits.length, 1);
	assert.equal(unwiredHits[0]?.pattern.rule, "ANTI_ORPHAN_ROUTE_NO_CALLER");
	assert.equal(unwiredHits[0]?.codeSnippet, "POST /api/patients/dead-draft");

	// Inflating MAX_MULTIPLE_IMPLEMENTATIONS in check-route-callers.mjs MUST fail!
	const multiBefore = `${beforeScript}\nconst MAX_MULTIPLE_IMPLEMENTATIONS = 324;\n`;
	const multiAfter = `${beforeScript}\nconst MAX_MULTIPLE_IMPLEMENTATIONS = 330;\n`;
	const multiInflation = checkRouteOrphanDiffRegression(diffWith("scripts/check-route-callers.mjs", "const MAX_MULTIPLE_IMPLEMENTATIONS = 330;"), {
		readBefore: () => multiBefore,
		readAfter: () => multiAfter,
	});
	assert.equal(multiInflation.length, 1);
	assert.equal(multiInflation[0]?.pattern.rule, "ANTI_ORPHAN_ROUTE_RATCHET_INFLATION");

	// Inflating knownDebtLists.ts (KNOWN_MISSING / KNOWN_METHOD_MISMATCH / MAX_*) MUST fail!
	const parityBefore = `
export const KNOWN_MISSING: readonly string[] = ["/api/egisz/logs"];
export const KNOWN_METHOD_MISMATCH: readonly string[] = ["GET /api/settings/staff"];
export const MAX_KNOWN_MISSING = 1;
export const MAX_KNOWN_METHOD_MISMATCH = 1;
`;
	const parityAfter = `
export const KNOWN_MISSING: readonly string[] = ["/api/egisz/logs", "/api/new/404"];
export const KNOWN_METHOD_MISMATCH: readonly string[] = ["GET /api/settings/staff", "POST /api/patients"];
export const MAX_KNOWN_MISSING = 2;
export const MAX_KNOWN_METHOD_MISMATCH = 2;
`;
	const parityParsed = extractParityDebt(parityBefore);
	assert.equal(parityParsed.maxMissing, 1);
	assert.deepEqual([...parityParsed.missing], ["/api/egisz/logs"]);

	const parityDiff = diffWith("apps/api/src/tests/routeParity/knownDebtLists.ts", '"/api/new/404",');
	const parityHits = checkRouteOrphanDiffRegression(parityDiff, {
		readBefore: () => parityBefore,
		readAfter: () => parityAfter,
	});
	assert.equal(parityHits.length, 3);
	assert.ok(parityHits.every((h) => h.pattern.rule === "ANTI_ORPHAN_ROUTE_PARITY_DEBT_INFLATION"));

	// Reverse direction (Client -> Server): broken 404 call or wrong HTTP method in web MUST fail, while existing untouched calls or valid calls pass!
	const webDiff = diffWith("apps/web/src/services/brokenApi.ts", 'await fetch("/api/nonexistent/wire", { method: "POST" });');
	const brokenWireHits = checkRouteOrphanDiffRegression(webDiff, {
		readBefore: () => 'export async function oldLegacy() { await fetch("/api/legacy/untouched", { method: "GET" }); }',
		readAfter: () => [
			'export async function oldLegacy() { await fetch("/api/legacy/untouched", { method: "GET" }); }',
			'export async function validCall() { await fetch("/api/patients/123", { method: "GET" }); }',
			'export async function broken404() { await fetch("/api/nonexistent/wire", { method: "POST" }); }',
			'export async function brokenMethod() { await fetch("/api/patients/123", { method: "DELETE" }); }',
		].join("\n"),
		collectServerRoutesFn: () => [
			{ method: "GET", path: "/api/patients/:param" },
			{ method: "POST", path: "/api/patients" },
		],
	});
	assert.equal(brokenWireHits.length, 2);
	assert.deepEqual(
		brokenWireHits.map((h) => h.pattern.rule).sort(),
		["ANTI_BROKEN_CLIENT_TO_SERVER_WIRE", "ANTI_BROKEN_CLIENT_TO_SERVER_WIRE_METHOD"],
	);

	// Mounted plugin subdirectories (inventory, portal, etc.) must resolve valid canonical paths and still block genuine 404s.
	const pluginDiff = [
		diffWith("apps/web/src/services/inventoryProbe.ts", 'await fetch("/api/inventory/shift-summary");'),
		diffWith("apps/web/src/services/inventoryProbeBad.ts", 'await fetch("/api/inventory/nonexistent-404/deep/nested/probe");'),
	].join("\n");
	const pluginHits = checkRouteOrphanDiffRegression(pluginDiff, {
		readBefore: () => "",
		readAfter: (file) =>
			file.endsWith("Bad.ts")
				? 'export async function x() { await fetch("/api/inventory/nonexistent-404/deep/nested/probe", { method: "POST" }); }'
				: 'export async function y() { await fetch("/api/inventory/shift-summary", { method: "GET" }); }',
	});
	assert.equal(pluginHits.length, 1);
	assert.equal(pluginHits[0]?.file, "apps/web/src/services/inventoryProbeBad.ts");
	assert.equal(pluginHits[0]?.pattern.rule, "ANTI_BROKEN_CLIENT_TO_SERVER_WIRE");
});

test("detectMatchingManifestoKeys and buildAdaptiveDiffCoaching route failures to exact domain manifestos", () => {
	assert.deepEqual(
		detectMatchingManifestoKeys("ПЕРЕБИТЫЙ ПРОВОД (Client -> Server 404) /api/vk/callback"),
		["ORPHAN_ROUTES"],
		"Лог о 404/сиротах обязан адаптивно открывать манифест ORPHAN_ROUTES.",
	);
	assert.deepEqual(
		detectMatchingManifestoKeys("AST-ПВО тестов: test-phantom-no-sut (0 -> 1)"),
		["FAKE_OR_WEAK_TESTS"],
		"Лог о фейк-тестах 6Г обязан адаптивно открывать манифест FAKE_OR_WEAK_TESTS.",
	);
	assert.deepEqual(
		detectMatchingManifestoKeys("42501 FORCE RLS violation & db.transaction missing ORDER BY id ASC FOR UPDATE"),
		["BACKEND_ROT_INQUISITION"],
		"Лог о RLS/транзакциях обязан открывать BACKEND_ROT_INQUISITION.",
	);
	assert.deepEqual(
		detectMatchingManifestoKeys("totally unknown test assertion mismatch 123 !== 456"),
		["UNIT_TESTS"],
		"Неизвестный сбой корректно уходит в общий UNIT_TESTS без потери стека.",
	);

	const multiCoaching = buildAdaptiveDiffCoaching([
		{ pattern: { gateKey: "ORPHAN_ROUTES", rule: "ANTI_ORPHAN_ROUTE_NO_CALLER" } },
		{ pattern: { gateKey: "UNIT_TESTS", rule: "ANTI_GOODHART_AST_TEST_SOURCE_GREP" } },
		{ pattern: { gateKey: "DIFF_SAFETY", rule: "ANTI_BLIND_RAW_MONEY_MATH" } },
	]).join("\n");

	assert.match(multiCoaching, /ПРОТИВ ПЕРЕБИТЫХ ПРОВОДОВ/);
	assert.match(multiCoaching, /ПРОТИВ ФЕЙК-ТЕСТОВ 6Г/);
	assert.match(multiCoaching, /ДЕНЬГИ 8bm/);

	assert.deepEqual(
		detectMatchingManifestoKeys("OpenAPI or SDK artifacts are out of date"),
		["OPENAPI_CONTRACT_DRIFT"],
		"Дрифт OpenAPI обязан маршрутизироваться в OPENAPI_CONTRACT_DRIFT.",
	);
	assert.deepEqual(
		detectMatchingManifestoKeys("Ответ fetch не проверен до разбора тела / unwrapApiEnvelope"),
		["FETCH_AND_IO_BOUNDARIES"],
		"Сбой проверки fetch/envelope обязан маршрутизироваться в FETCH_AND_IO_BOUNDARIES.",
	);
	assert.deepEqual(
		detectMatchingManifestoKeys("check-route-factories rawHttpRoutes=2 withSuperuserBypass"),
		["ROUTE_FACTORIES_AND_RLS"],
		"Нарушения routeFactories/withSuperuserBypass обязаны открывать ROUTE_FACTORIES_AND_RLS.",
	);
	assert.deepEqual(
		detectMatchingManifestoKeys("MAX_INITIAL_ENTRY_GZIP_BYTES exceeded by recharts"),
		["BUNDLE_AND_SCRIPTS_BUDGET"],
		"Превышение бюджета бандла/скриптов обязано открывать BUNDLE_AND_SCRIPTS_BUDGET.",
	);
	assert.deepEqual(
		detectMatchingManifestoKeys("check:test-safety setupMockDom --test-timeout=0"),
		["TEST_SAFETY_AND_HOST_LIMITS"],
		"Нарушения check:test-safety обязаны открывать TEST_SAFETY_AND_HOST_LIMITS.",
	);
	assert.deepEqual(
		detectMatchingManifestoKeys("check:med-device-redlines EDENTULOUS_REFERENCE_PROFILES"),
		["SECURITY_AND_MED_REDLINES"],
		"Нарушения РЗН/лицензий обязаны открывать SECURITY_AND_MED_REDLINES.",
	);
	assert.deepEqual(
		detectMatchingManifestoKeys("check:i18n MISSING_TRANSLATION_KEY ICU_PLACEHOLDER"),
		["I18N_PARITY"],
		"Сбой словарей i18n обязан открывать I18N_PARITY.",
	);
});

test("ANTI_BLIND_DEV_JARGON: MUST-ALLOW backend KNOWN_STATUTORY_ACTS Set, MUST-CATCH UI leaks and disguised entries", () => {
	const registryFile = [
		"const KNOWN_STATUTORY_ACTS = new Set<string>([",
		'  "323-фз",',
		'  "54-фз",',
		'  "804н",',
		"]);",
	].join("\n");
	const registryDiff = diffWith("packages/shared/src/medlegal/clinicalGuidelinesRegistry.ts", '  "54-фз",').replace(
		"@@ -1,0 +1,1 @@",
		"@@ -3,0 +3,1 @@",
	);
	assert.deepEqual(
		analyzeDiff(registryDiff, { readFileText: () => registryFile }),
		[],
		"Backend/shared KNOWN_STATUTORY_ACTS Set with pure short statutory code must NOT false-positive",
	);

	// MUST-CATCH: same code inside UI TSX file even if disguised as KNOWN_STATUTORY_ACTS
	const uiDisguisedDiff = diffWith("apps/web/src/components/billing/Receipt.tsx", '  "54-фз",').replace(
		"@@ -1,0 +1,1 @@",
		"@@ -3,0 +3,1 @@",
	);
	assert.ok(
		analyzeDiff(uiDisguisedDiff, { readFileText: () => registryFile }).some((v) => v.pattern.rule === "ANTI_BLIND_DEV_JARGON"),
		"apps/web/src must NEVER bypass ANTI_BLIND_DEV_JARGON via KNOWN_STATUTORY_ACTS naming",
	);

	// MUST-CATCH: prose sentence or UI label inside shared registry MUST still fail
	const badSharedLabel = 'const KNOWN_STATUTORY_ACTS = [\n  label: "Чек по 54-ФЗ",\n  "Договор по приказу 804н для пациента",\n];';
	assert.ok(
		analyzeDiff(
			diffWith("packages/shared/src/medlegal/bad.ts", '  label: "Чек по 54-ФЗ",').replace("@@ -1,0 +1,1 @@", "@@ -2,0 +2,1 @@"),
			{ readFileText: () => badSharedLabel },
		).some((v) => v.pattern.rule === "ANTI_BLIND_DEV_JARGON"),
		"label: containing 54-ФЗ must be caught even inside a registry-named array",
	);
	assert.ok(
		analyzeDiff(
			diffWith("packages/shared/src/medlegal/bad.ts", '  "Договор по приказу 804н для пациента",').replace("@@ -1,0 +1,1 @@", "@@ -3,0 +3,1 @@"),
			{ readFileText: () => badSharedLabel },
		).some((v) => v.pattern.rule === "ANTI_BLIND_DEV_JARGON"),
		"Prose sentence (>24 chars) containing 804н must be caught",
	);

	// MUST-CATCH: ФФД 1.2 in UI copy
	assert.ok(
		hits("apps/web/src/components/cashbox/Footer.tsx", "<span>Формат чека ФФД 1.2</span>").includes("ANTI_BLIND_DEV_JARGON"),
	);
});

test("Hardened anti-cheat diff rules: spread launder, Object.assign, cast helper, catch void/fake ok, clipboard, fullscreen dialog, scissors, address, progress, dates, !important, uuid fallback", () => {
	// 1. Spread launder & Object.assign & cast helper
	assert.ok(
		hits("apps/web/src/components/settings/panel.ts", 'const rec = typeof value === "object" && value ? { ...value } : {};').includes(
			"ANTI_BLIND_SPREAD_RECORD_LAUNDER",
		),
	);
	assert.ok(
		hits("apps/api/src/routes/x.ts", "const dto = Object.assign({}, req.body);").includes("ANTI_BLIND_OBJECT_ASSIGN_LAUNDER"),
	);
	assert.ok(
		hits("apps/web/src/utils/x.ts", "const castDto = <T>(x: unknown): T => x as T;").includes("ANTI_BLIND_CAST_HELPER"),
	);
	assert.deepEqual(hits("apps/web/src/utils/x.ts", "if (!isPlainRecord(value)) return null;"), []);

	// 2. catch (e) { void e; } & catch { return { ok: true } }
	assert.ok(hits("apps/api/src/a.ts", "try { save(); } catch (err) { void err; }").includes("ANTI_BLIND_CATCH_VOID"));
	assert.ok(hits("apps/api/src/a.ts", "try { save(); } catch { return { ok: true }; }").includes("ANTI_BLIND_CATCH_FAKE_OK"));

	// 3. Unprotected navigator.clipboard.writeText vs safe forms
	assert.ok(
		hits("apps/web/src/components/hygiene/HygieneStudioModal.tsx", "void navigator.clipboard.writeText(text);").includes(
			"ANTI_BLIND_UNSAFE_CLIPBOARD",
		),
	);
	assert.deepEqual(
		hits("apps/web/src/components/hygiene/HygieneStudioModal.tsx", "navigator.clipboard.writeText(text).catch((err) => log(err));"),
		[],
	);
	assert.deepEqual(
		hits("apps/web/src/components/ui/CopyableValue.tsx", "await navigator.clipboard.writeText(text);"),
		[],
	);

	// 4. Fake data-fullscreen-backdrop="true" on role="dialog" outside studio allowlist
	const fakeDialog = `<div className="fixed inset-0" role="dialog" aria-modal="true" data-fullscreen-backdrop="true">`;
	assert.ok(
		analyzeDiff(diffWith("apps/web/src/components/billing/FakeModal.tsx", fakeDialog), { readFileText: () => fakeDialog }).some(
			(v) => v.pattern.rule === "ANTI_BLIND_FAKE_FULLSCREEN_DIALOG",
		),
	);
	const allowedStudio = `<div className="fixed inset-0" role="dialog" aria-modal="true" data-fullscreen-backdrop="true">`;
	assert.deepEqual(
		analyzeDiff(diffWith("apps/web/src/components/radiology/CbctMprImplantStudioModal.tsx", allowedStudio), {
			readFileText: () => allowedStudio,
		}).filter((v) => v.pattern.rule === "ANTI_BLIND_FAKE_FULLSCREEN_DIALOG"),
		[],
	);
	const realBg = `<div className="fixed inset-0 pointer-events-none" data-fullscreen-backdrop="true" aria-hidden="true">`;
	assert.deepEqual(
		analyzeDiff(diffWith("apps/web/src/pages/PublicBookingPage.tsx", realBg), { readFileText: () => realBg }).filter(
			(v) => v.pattern.rule === "ANTI_BLIND_FAKE_FULLSCREEN_DIALOG",
		),
		[],
	);

	// 5. Scissors emoji in print/documents templates
	assert.ok(
		hits("apps/api/src/documents/templates/cut.ts", 'const mark = "✂";').includes("ANTI_BLIND_PRINT_SCISSORS_EMOJI"),
	);
	assert.ok(
		hits("apps/web/src/components/documents/Ticket.tsx", 'const mark = "\\u2702";').includes("ANTI_BLIND_PRINT_SCISSORS_EMOJI"),
	);
	assert.deepEqual(
		hits("apps/api/src/documents/printLayouts.test.ts", 'assert.equal(html.includes("\\u2702"), false);'),
		[],
	);
	assert.deepEqual(
		hits("apps/api/src/documents/templates/printLayoutTemplates.ts", " * Vector SVG cut-lines replace Unicode emoji (\\u2702)"),
		[],
	);
	assert.deepEqual(
		analyzeDiff(
			"diff --git a/apps/api/src/documents/templates/cut.ts b/apps/api/src/documents/templates/cut.ts\n" +
				"+++ b/apps/api/src/documents/templates/cut.ts\n" +
				"@@ -0,0 +1,3 @@\n" +
				"+/**\n" +
				"+ * No emoji \\u2702 allowed here\n" +
				"+ */\n",
		).filter((v) => v.pattern.rule === "ANTI_BLIND_PRINT_SCISSORS_EMOJI"),
		[],
	);

	// 6. Hardcoded fake addresses in prod vs demo
	assert.ok(
		hits("apps/web/src/components/settings/telegram/botZipGenerator.ts", 'clinicAddress = "Кутузовский проспект, 24",').includes(
			"ANTI_BLIND_FAKE_CLINIC_ADDRESS",
		),
	);
	assert.ok(
		hits("apps/api/src/documents/contract.ts", 'const addr = "г. Москва, ул. Тверская, д. 12";').includes(
			"ANTI_BLIND_FAKE_CLINIC_ADDRESS",
		),
	);
	assert.ok(
		hits("apps/web/src/components/documents/Header.tsx", 'const org = "ООО Ромашка";').includes(
			"ANTI_BLIND_FAKE_CLINIC_ADDRESS",
		),
	);
	assert.deepEqual(
		hits("apps/web/src/components/demo/demoModeModules/clinic.ts", 'address: "ул. Тверская, д. 12"'),
		[],
	);
	assert.deepEqual(
		hits("apps/web/src/components/documents/Header.tsx", 'const addr = isDemoShowcaseMode() ? "ул. Тверская, д. 12" : "";'),
		[],
	);

	// 7. Fake progress floor, UTC slice date, local getFullYear, !important, crypto.randomUUID fallback
	assert.ok(hits("apps/web/src/components/upload.tsx", "const shown = Math.max(1, progress);").includes("ANTI_BLIND_FAKE_PROGRESS_FLOOR"));
	assert.deepEqual(hits("apps/web/src/components/upload.tsx", "const shown = Math.max(0, Math.min(100, progress));"), []);
	assert.ok(hits("apps/web/src/components/schedule.tsx", "const d = new Date().toISOString().slice(0, 10);").includes("ANTI_BLIND_UTC_SLICE_DATE"));
	assert.ok(hits("apps/web/src/components/doc.tsx", "const y = new Date().getFullYear();").includes("ANTI_BLIND_LOCAL_CURRENT_YEAR"));
	assert.ok(hits("apps/web/src/styles/custom.css", "color: red !important;").includes("ANTI_BLIND_IMPORTANT_CSS"));
	assert.ok(
		hits("apps/web/src/services/api.ts", "const id = payload.id ?? crypto.randomUUID();").includes("ANTI_BLIND_RANDOM_UUID_FALLBACK"),
	);
	assert.deepEqual(
		hits("apps/web/src/services/api.ts", "const idempotencyKey = opts.idempotencyKey ?? crypto.randomUUID();"),
		[],
	);

	// 8. Silent money NaN-to-zero fallback (real bug: ReclamationMedLegalActions.tsx:196)
	assert.ok(
		hits("apps/web/src/features/medlegal/patient/ReclamationMedLegalActions.tsx", 'const refund = rublesToKopecks(Number(refundRub.replace(",", ".")) || 0);').includes(
			"ANTI_BLIND_MONEY_NAN_ZERO_FALLBACK",
		),
	);
	assert.ok(
		hits("apps/web/src/components/billing/Pay.tsx", "const k = rublesToKopecks(parseFloat(raw) || 0);").includes(
			"ANTI_BLIND_MONEY_NAN_ZERO_FALLBACK",
		),
	);
	assert.ok(
		hits("apps/web/src/components/billing/Pay.tsx", "const price = Number(input.replace(',', '.')) || 0;").includes(
			"ANTI_BLIND_MONEY_NAN_ZERO_FALLBACK",
		),
	);
	assert.deepEqual(
		hits("apps/web/src/components/billing/Pay.tsx", "const parsed = parseStrictRublesToKopecks(refundRub);"),
		[],
	);
});

test("Hardened staged-safety guards ALL baseline JSON ratchets, CSS z-index >= 300, and SOAP/3-Tier/1-тап jargon", () => {
	// 1. ui-purity-baseline.json inflation blocked; brand new rule key allowed
	const uiInflatedDiff = [
		"diff --git a/scripts/config/ui-purity-baseline.json b/scripts/config/ui-purity-baseline.json",
		"--- a/scripts/config/ui-purity-baseline.json",
		"+++ b/scripts/config/ui-purity-baseline.json",
		"@@ -40,2 +40,3 @@",
		'-    "css_important": 4767,',
		'+    "css_important": 4800,',
		'+    "new_future_rule": 5',
	].join("\n");
	const uiHits = checkBaselineDiff(uiInflatedDiff);
	assert.equal(uiHits.length, 1, `Expected only css_important inflation, got: ${JSON.stringify(uiHits)}`);
	assert.equal(uiHits[0].pattern.rule, "ANTI_BLIND_BASELINE_REGRESSION");
	assert.equal(uiHits[0].file, "scripts/config/ui-purity-baseline.json");

	// 2. backend-rot-baseline.json inflation blocked
	const brInflatedDiff = [
		"diff --git a/scripts/config/backend-rot-baseline.json b/scripts/config/backend-rot-baseline.json",
		"--- a/scripts/config/backend-rot-baseline.json",
		"+++ b/scripts/config/backend-rot-baseline.json",
		"@@ -26,1 +26,1 @@",
		'-    "unsealed_mutation_zod_schema": 0,',
		'+    "unsealed_mutation_zod_schema": 2,',
	].join("\n");
	assert.equal(checkBaselineDiff(brInflatedDiff)[0]?.pattern?.rule, "ANTI_BLIND_BASELINE_REGRESSION");

	// 3. systemic-hygiene-baseline.json totals inflation blocked; totals shrink allowed
	const hygInflated = [
		"diff --git a/scripts/config/systemic-hygiene-baseline.json b/scripts/config/systemic-hygiene-baseline.json",
		"--- a/scripts/config/systemic-hygiene-baseline.json",
		"+++ b/scripts/config/systemic-hygiene-baseline.json",
		'   "totals": {',
		'-    "utc_date_slice": 124,',
		'+    "utc_date_slice": 125,',
	].join("\n");
	assert.equal(checkBaselineDiff(hygInflated)[0]?.pattern?.rule, "ANTI_BLIND_BASELINE_REGRESSION");

	const hygShrunk = hygInflated.replace("125", "120");
	assert.deepEqual(checkBaselineDiff(hygShrunk), []);

	// 4. CSS monster z-index >= 300 blocked; <= 200 allowed
	assert.ok(hits("apps/web/src/components/x/modal.css", ".m { z-index: 9999; }").includes("ANTI_BLIND_MONSTER_ZINDEX_CSS"));
	assert.deepEqual(hits("apps/web/src/components/x/modal.css", ".m { z-index: 200; }"), []);

	// 5. Newly covered jargon in UI diff
	assert.ok(hits("apps/web/src/components/visit/Note.tsx", "<span>Дневник приёма (SOAP)</span>").includes("ANTI_BLIND_DEV_JARGON"));
	assert.ok(hits("apps/web/src/components/visit/Note.tsx", "<span>Выберите в 1 тап</span>").includes("ANTI_BLIND_DEV_JARGON"));
	assert.ok(hits("apps/web/src/components/visit/Note.tsx", "<span>Celeron-Ready режим</span>").includes("ANTI_BLIND_DEV_JARGON"));
	assert.ok(hits("apps/web/src/components/visit/Note.tsx", "<span>3-Tier план</span>").includes("ANTI_BLIND_DEV_JARGON"));
});

test("Hardened GateHardener guards: Math.random secret, embedded secrets (redacted), t.skip, ceiling/allowlist inflation, phantom clinical defaults", () => {
	// 1. Math.random() in secret/token/nonce/pin (single-line + multiline)
	assert.ok(
		hits("apps/web/src/components/settings/telegram/botZipGenerator.ts", "CRM_SYNC_SECRET=dente_secret_${Math.random().toString(36).slice(2, 10)}").includes(
			"ANTI_BLIND_MATH_RANDOM_SECRET",
		),
	);
	const multilineSecretDiff = [
		"diff --git a/apps/api/src/auth/pin.ts b/apps/api/src/auth/pin.ts",
		"--- a/apps/api/src/auth/pin.ts",
		"+++ b/apps/api/src/auth/pin.ts",
		"@@ -1,0 +1,2 @@",
		"+const sessionToken =",
		"+  Math.random().toString(36).slice(2);",
	].join("\n");
	assert.ok(
		analyzeDiff(multilineSecretDiff).some((v) => v.pattern.rule === "ANTI_BLIND_MATH_RANDOM_SECRET"),
		"Multiline Math.random() for sessionToken must be caught",
	);
	assert.deepEqual(
		hits("apps/api/src/auth/pin.ts", "const sessionToken = crypto.randomBytes(32).toString('base64url');"),
		[],
	);
	assert.deepEqual(
		hits("apps/web/src/components/ui/Sparkline.tsx", "const jitterPx = Math.random() * 4;"),
		[],
	);

	// 2. Embedded secrets (redacted in output!) — synthetic fake values only (Mandate 8af)
	const fakeTgToken = ["123456789", ":", "A".repeat(35)].join("");
	const secretViolations = analyzeDiff(diffWith("apps/api/src/bot.ts", `const tg = "${fakeTgToken}";`));
	assert.equal(secretViolations.length, 1);
	assert.equal(secretViolations[0].pattern.rule, "ANTI_BLIND_EMBEDDED_SECRET");
	assert.equal(secretViolations[0].codeSnippet.includes(fakeTgToken), false, "Secret value must NEVER be printed in snippet");
	assert.match(secretViolations[0].codeSnippet, /<REDACTED_SECRET>/);

	const fakeOpenAi = ["sk-", "proj-", "z".repeat(24)].join("");
	assert.ok(hits("apps/api/src/ai.ts", `const k = "${fakeOpenAi}";`).includes("ANTI_BLIND_EMBEDDED_SECRET"));
	assert.ok(hits("apps/web/src/components/settings/telegram/botZipGenerator.ts", 'BOT_TOKEN=${botToken || "your_bot_token_here"}').includes("ANTI_BLIND_EMBEDDED_SECRET"));
	assert.deepEqual(hits("apps/web/src/components/settings/telegram/botZipGenerator.ts", "BOT_TOKEN=your_bot_token_here"), []);
	assert.ok(hits("apps/api/src/relay.ts", 'const s = "dev-edge-relay-secret-token";').includes("ANTI_BLIND_EMBEDDED_SECRET"));
	assert.equal(maskSecretSnippet(`token=${fakeTgToken}`, /\b\d{8,11}:[A-Za-z0-9_-]{35}\b/), "token=<REDACTED_SECRET>");

	// 3. t.skip() / ctx.skip() in tests
	assert.ok(hits("apps/api/src/tests/db.test.ts", "if (!db) return t.skip('no db');").includes("ANTI_BLIND_TEST_EARLY_SKIP"));
	assert.ok(hits("apps/api/src/tests/db.test.ts", "ctx.skip('skipping');").includes("ANTI_BLIND_TEST_EARLY_SKIP"));
	assert.deepEqual(hits("apps/api/src/tests/db.test.ts", "assert.equal(result.ok, true);"), []);

	// 4. Gate ceiling inflation (MAX_SCRIPTS_CEILING) & allowlist inflation
	const ceilingDiff = [
		"diff --git a/scripts/check-scripts-budget.mjs b/scripts/check-scripts-budget.mjs",
		"--- a/scripts/check-scripts-budget.mjs",
		"+++ b/scripts/check-scripts-budget.mjs",
		"@@ -29,1 +29,1 @@",
		"-export const MAX_SCRIPTS_CEILING = 205;",
		"+export const MAX_SCRIPTS_CEILING = 220;",
	].join("\n");
	assert.equal(checkGateCeilingInflation(ceilingDiff)[0]?.pattern?.rule, "ANTI_BLIND_GATE_CEILING_INFLATION");
	assert.deepEqual(
		checkGateCeilingInflation(ceilingDiff.replace("220", "200")),
		[],
		"Lowering MAX_SCRIPTS_CEILING must be allowed",
	);

	const allowlistDiff = [
		"diff --git a/scripts/config/raw-lazy-allowlist.json b/scripts/config/raw-lazy-allowlist.json",
		"--- a/scripts/config/raw-lazy-allowlist.json",
		"+++ b/scripts/config/raw-lazy-allowlist.json",
		"@@ -1,1 +1,2 @@",
		' "existing.tsx",',
		'+ "newBypass.tsx",',
	].join("\n");
	assert.equal(checkAllowlistInflation(allowlistDiff)[0]?.pattern?.rule, "ANTI_BLIND_ALLOWLIST_INFLATION");
	assert.deepEqual(
		checkAllowlistInflation(allowlistDiff.replace('+ "newBypass.tsx",', '- "existing.tsx",')),
		[],
		"Shrinking allowlist must be allowed",
	);

	// 5. Phantom clinical defaults (|| "48", ?? "D3", : "D3", 35 Н·см, Зуб #48 · Ø4.0)
	assert.ok(hits("apps/web/src/components/ImplantCard.tsx", 'const tooth = activeTooth || "48";').includes("ANTI_BLIND_PHANTOM_CLINICAL_DEFAULT"));
	assert.ok(hits("apps/web/src/components/ImplantCard.tsx", 'const d = boneDensity ?? "D3";').includes("ANTI_BLIND_PHANTOM_CLINICAL_DEFAULT"));
	assert.ok(hits("apps/web/src/components/ImplantCard.tsx", 'const summary = { boneClass: "D3" };').includes("ANTI_BLIND_PHANTOM_CLINICAL_DEFAULT"));
	assert.ok(hits("apps/web/src/components/ImplantCard.tsx", "<span>Зуб #48 · Ø4.0×10.0 · D3 · 35 Н·см</span>").includes("ANTI_BLIND_PHANTOM_CLINICAL_DEFAULT"));
	assert.deepEqual(hits("apps/web/src/components/ImplantCard.tsx", "type BoneDensity = 'D1' | 'D2' | 'D3' | 'D4';"), []);
	assert.deepEqual(hits("apps/web/src/components/ImplantCard.tsx", "const tooth = activeTooth ?? null;"), []);
	assert.deepEqual(hits("apps/web/src/components/demo/demoModeModules/implant.ts", 'const tooth = activeTooth || "48";'), []);
});

test("checkOrphanProdModulesAndDuplicates blocks unwired new engines (test-only import does NOT count!) and duplicate filenames", () => {
	const newEngineDiff = [
		"diff --git a/apps/web/src/components/radiology/mpr/cbctGhostEngine.ts b/apps/web/src/components/radiology/mpr/cbctGhostEngine.ts",
		"new file mode 100644",
		"--- /dev/null",
		"+++ b/apps/web/src/components/radiology/mpr/cbctGhostEngine.ts",
		"@@ -0,0 +1,2 @@",
		"+export function ghostCalc(x: number) { return x * 2; }",
	].join("\n");

	// Orphan: only referenced in a test file (NOT in listProdFiles) -> MUST FAIL!
	const orphanHits = checkOrphanProdModulesAndDuplicates(newEngineDiff, {
		silentBoyScoutHint: true,
		listProdFiles: () => [
			"apps/web/src/components/radiology/mpr/cbctGhostEngine.ts",
			"apps/web/src/components/radiology/CbctStudio.tsx",
		],
		readProdFile: () => "export function CbctStudio() { return null; }",
	});
	assert.equal(orphanHits.length, 1);
	assert.equal(orphanHits[0].pattern.rule, "ANTI_ORPHAN_NEW_PROD_MODULE");
	assert.match(orphanHits[0].pattern.message, /ЧТО СЛОМАНО/);
	assert.match(orphanHits[0].pattern.message, /КАК ПОЧИНИТЬ/);

	// Wired via @/ alias import in production file -> MUST PASS!
	const wiredHits = checkOrphanProdModulesAndDuplicates(newEngineDiff, {
		silentBoyScoutHint: true,
		listProdFiles: () => [
			"apps/web/src/components/radiology/mpr/cbctGhostEngine.ts",
			"apps/web/src/components/radiology/CbctStudio.tsx",
		],
		readProdFile: (f) =>
			f.endsWith("CbctStudio.tsx")
				? 'import { ghostCalc } from "@/components/radiology/mpr/cbctGhostEngine"; export const v = ghostCalc(2);'
				: "export function ghostCalc(x: number) { return x * 2; }",
	});
	assert.deepEqual(wiredHits, []);

	// Wired via relative dynamic import -> MUST PASS!
	const dynamicHits = checkOrphanProdModulesAndDuplicates(newEngineDiff, {
		silentBoyScoutHint: true,
		listProdFiles: () => [
			"apps/web/src/components/radiology/mpr/cbctGhostEngine.ts",
			"apps/web/src/components/radiology/CbctStudio.tsx",
		],
		readProdFile: (f) =>
			f.endsWith("CbctStudio.tsx")
				? 'export const load = () => import("./mpr/cbctGhostEngine");'
				: "",
	});
	assert.deepEqual(dynamicHits, []);

	// Duplicate filename twin (like botZipGenerator.ts in 2 dirs) -> MUST FAIL!
	const dupDiff = [
		"diff --git a/apps/web/src/features/settings/botZipGenerator.ts b/apps/web/src/features/settings/botZipGenerator.ts",
		"new file mode 100644",
		"--- /dev/null",
		"+++ b/apps/web/src/features/settings/botZipGenerator.ts",
		"@@ -0,0 +1,2 @@",
		"+export function buildZip() {}",
	].join("\n");
	const dupHits = checkOrphanProdModulesAndDuplicates(dupDiff, {
		silentBoyScoutHint: true,
		listProdFiles: () => [
			"apps/web/src/features/settings/botZipGenerator.ts",
			"apps/web/src/components/settings/telegram/botZipGenerator.ts",
			"apps/web/src/features/settings/Panel.tsx",
		],
		readProdFile: (f) =>
			f.endsWith("Panel.tsx") ? 'import { buildZip } from "./botZipGenerator"; export { buildZip };' : "",
	});
	assert.equal(dupHits.length, 1);
	assert.equal(dupHits[0].pattern.rule, "ANTI_DUPLICATE_FILENAME_IN_NEW_FILE");
	assert.match(dupHits[0].pattern.message, /botZipGenerator\.ts/);

	// Parallel i18n locale dictionaries (<locale>/<ns>.ts) are NOT duplicate twins -> MUST PASS!
	const i18nDictDiff = [
		"diff --git a/apps/web/src/i18n/dictionaries/es-ES/clinical.ts b/apps/web/src/i18n/dictionaries/es-ES/clinical.ts",
		"new file mode 100644",
		"--- /dev/null",
		"+++ b/apps/web/src/i18n/dictionaries/es-ES/clinical.ts",
		"@@ -0,0 +1,2 @@",
		'+export const clinicalDict = { title: "Clínico" };',
	].join("\n");
	const i18nDictHits = checkOrphanProdModulesAndDuplicates(i18nDictDiff, {
		silentBoyScoutHint: true,
		listProdFiles: () => [
			"apps/web/src/i18n/dictionaries/es-ES/clinical.ts",
			"apps/web/src/i18n/dictionaries/ru-RU/clinical.ts",
			"apps/web/src/i18n/loaders.ts",
		],
		readProdFile: (f) =>
			f.endsWith("loaders.ts") ? 'export const load = () => import("./dictionaries/es-ES/clinical");' : "",
	});
	assert.deepEqual(i18nDictHits, []);

	// Non-dict duplicate named clinical.ts outside dictionaries/<locale>/ MUST STILL FAIL!
	const nonDictTwinDiff = [
		"diff --git a/apps/web/src/features/demo/clinical.ts b/apps/web/src/features/demo/clinical.ts",
		"new file mode 100644",
		"--- /dev/null",
		"+++ b/apps/web/src/features/demo/clinical.ts",
		"@@ -0,0 +1,2 @@",
		"+export const clinical = {};",
	].join("\n");
	const nonDictTwinHits = checkOrphanProdModulesAndDuplicates(nonDictTwinDiff, {
		silentBoyScoutHint: true,
		listProdFiles: () => [
			"apps/web/src/features/demo/clinical.ts",
			"apps/web/src/i18n/dictionaries/ru-RU/clinical.ts",
			"apps/web/src/features/demo/Panel.tsx",
		],
		readProdFile: (f) =>
			f.endsWith("Panel.tsx") ? 'import { clinical } from "./clinical"; export { clinical };' : "",
	});
	assert.equal(nonDictTwinHits.length, 1);
	assert.equal(nonDictTwinHits[0].pattern.rule, "ANTI_DUPLICATE_FILENAME_IN_NEW_FILE");

	// Coaching routes new rules cleanly
	const coaching = buildAdaptiveDiffCoaching([
		{ pattern: { gateKey: "ORPHAN_ROUTES", rule: "ANTI_ORPHAN_NEW_PROD_MODULE" } },
		{ pattern: { gateKey: "SECURITY_AND_MED_REDLINES", rule: "ANTI_BLIND_EMBEDDED_SECRET" } },
		{ pattern: { gateKey: "BUNDLE_AND_SCRIPTS_BUDGET", rule: "ANTI_BLIND_GATE_CEILING_INFLATION" } },
		{ pattern: { gateKey: "MOCK_DEFAULTS", rule: "ANTI_BLIND_PHANTOM_CLINICAL_DEFAULT" } },
	]).join("\n");
	assert.match(coaching, /новые прод-модули обязаны иметь >=1 боевой импорт/);
	assert.match(coaching, /СЕКРЕТЫ И КРИПТОСТОЙКОСТЬ/);
	assert.match(coaching, /ПОТОЛКИ ГЕЙТОВ/);
	assert.match(coaching, /КЛИНИЧЕСКИЕ ЗАГЛУШКИ/);
});

test("ANTI_GOODHART_AST catches new test-early-return-guard and test-unsafe-double-cast regressions", () => {
	const diffNew = [
		"diff --git a/apps/api/src/tests/sneakyNew.test.ts b/apps/api/src/tests/sneakyNew.test.ts",
		"new file mode 100644",
		"--- /dev/null",
		"+++ b/apps/api/src/tests/sneakyNew.test.ts",
	].join("\n");
	const sneakyText = `
import assert from "node:assert/strict";
import { it } from "node:test";
import { calc } from "../calc.js";
it("bails out silently and casts stub", () => {
  const row = null as unknown as { v: number };
  if (!row) return;
  assert.equal(calc(row.v), 1);
});
`;
	const astRules = checkTestFilesAstRegression(diffNew, {
		readBefore: () => "",
		readAfter: () => sneakyText,
	}).map((v) => v.pattern.rule);
	assert.ok(astRules.includes("ANTI_GOODHART_AST_TEST_EARLY_RETURN_GUARD"));
	assert.ok(astRules.includes("ANTI_GOODHART_AST_TEST_UNSAFE_DOUBLE_CAST"));
});

test("ANTI_BLIND_PARSE_JSON_LAUNDER catches parseJsonRecord/parseJsonUnknown/JSON.parse followed by as unknown as or blind as T", () => {
	// Single-line blind cast after parseJsonRecord
	assert.ok(
		hits("apps/web/src/helpers/imagingHelpers.ts", "const parsed = parseJsonRecord(raw); return parsed as unknown as ImagingViewerLocalDraft;").includes(
			"ANTI_BLIND_PARSE_JSON_LAUNDER",
		),
	);
	// Multiline smuggling across lines in the same added block (actual peer bypass!)
	const multilineLaunder = [
		"diff --git a/apps/web/src/components/orthodontics/cephalometricPersistence.ts b/apps/web/src/components/orthodontics/cephalometricPersistence.ts",
		"--- a/apps/web/src/components/orthodontics/cephalometricPersistence.ts",
		"+++ b/apps/web/src/components/orthodontics/cephalometricPersistence.ts",
		"@@ -135,0 +135,3 @@",
		"+const parsed = parseJsonRecord(raw);",
		"+if (!parsed) return null;",
		"+return parsed as unknown as CephalometricSavedStudy;",
	].join("\n");
	const launderHits = analyzeDiff(multilineLaunder);
	assert.ok(
		launderHits.some((v) => v.pattern.rule === "ANTI_BLIND_PARSE_JSON_LAUNDER"),
		`Expected ANTI_BLIND_PARSE_JSON_LAUNDER on multiline parseJsonRecord -> as unknown as, got: ${JSON.stringify(launderHits.map((h) => h.pattern.rule))}`,
	);
	// Blind single `as ConcreteType` after parseJsonUnknown
	assert.ok(
		hits("apps/web/src/helpers/storageHelpers.ts", "const x = parseJsonUnknown(raw); return x as VisitLocalDraft;").includes(
			"ANTI_BLIND_PARSE_JSON_LAUNDER",
		),
	);
	// Safe Zod / guard usage MUST pass cleanly!
	assert.deepEqual(
		hits("apps/web/src/helpers/storageHelpers.ts", "const parsed = parseJsonUnknown(raw); const res = VisitDraftSchema.safeParse(parsed);"),
		[],
	);
	assert.deepEqual(
		hits("apps/web/src/helpers/storageHelpers.ts", "const parsed = JSON.parse(raw) as unknown; return isValidDraft(parsed) ? parsed : null;"),
		[],
	);
	// Coaching message mentions parseJsonRecord bypass
	const c = buildAdaptiveDiffCoaching([{ pattern: { gateKey: "TYPE_RATCHET", rule: "ANTI_BLIND_PARSE_JSON_LAUNDER" } }]).join("\n");
	assert.match(c, /АНТИ-ОТМЫВАНИЕ JSON/);
});

test("Wave 2 guard 1: ANTI_BLIND_BROKEN_CSS_COMMENT catches orphan '* ', stray '*/', unclosed '/*' with 0 FP on valid CSS", () => {
	// Negative: orphan '* ' comment line without opening '/*' (copilotHudShell.css:1 bug)
	const orphanHits = analyzeDiff(diffWith("apps/web/src/components/copilot/hud.css", " * ChairsideCopilotHUD.css — broken"));
	assert.ok(orphanHits.some((v) => v.pattern.rule === "ANTI_BLIND_BROKEN_CSS_COMMENT"));
	assert.match(orphanHits[0].pattern.message, /открывающего `\/\*`/);

	// Negative: stray '*/' without opening '/*'
	const strayHits = checkCssCommentBalance(diffWith("apps/web/src/a.css", " */"), { readFileText: () => null });
	assert.ok(strayHits.some((v) => v.pattern.rule === "ANTI_BLIND_BROKEN_CSS_COMMENT"));
	assert.match(strayHits[0].pattern.title, /Лишнее закрытие/);

	// Negative: unclosed '/*' in added CSS hunk
	const unclosedDiff = [
		"diff --git a/apps/web/src/a.css b/apps/web/src/a.css",
		"--- a/apps/web/src/a.css",
		"+++ b/apps/web/src/a.css",
		"@@ -1,0 +1,2 @@",
		"+/* opened comment",
		"+.btn { color: red; }",
	].join("\n");
	const unclosedHits = checkCssCommentBalance(unclosedDiff, { readFileText: () => null });
	assert.ok(unclosedHits.some((v) => v.pattern.rule === "ANTI_BLIND_BROKEN_CSS_COMMENT"));
	assert.match(unclosedHits[0].pattern.title, /Незакрытый CSS-комментарий/);

	// Positive: universal selectors, pseudo-elements, class wildcards, calc multiplication, valid block comment
	for (const okLine of [
		"* { box-sizing: border-box; }",
		"*::before, *::after { box-sizing: inherit; }",
		"*.active { color: var(--primary); }",
		"* > div { min-width: 0; }",
		".x { width: calc(100% * 2); }",
		"/* valid single-line comment */",
	]) {
		assert.deepEqual(
			checkCssCommentBalance(diffWith("apps/web/src/clean.css", okLine), { readFileText: () => null }),
			[],
			`False positive on valid CSS: ${okLine}`,
		);
	}

	// Positive: editing a valid closing '*/' whose opening '/*' lives in context above (real file text provided!)
	const fullCss = "/**\n * Header comment\n * Details\n */\n.btn { color: red; }\n";
	const validCloseDiff = [
		"diff --git a/apps/web/src/clean.css b/apps/web/src/clean.css",
		"--- a/apps/web/src/clean.css",
		"+++ b/apps/web/src/clean.css",
		"@@ -2,3 +2,3 @@",
		"  * Header comment",
		"  * Details",
		"+ */",
	].join("\n");
	assert.deepEqual(checkCssCommentBalance(validCloseDiff, { readFileText: () => fullCss }), []);

	// Mutation test: replacing valid '/**' with missing opening slash MUST fail immediately
	const mutatedCss = "\n * Header comment\n * Details\n */\n.btn { color: red; }\n";
	const mutatedHits = checkCssCommentBalance(
		validCloseDiff.replace("  * Header comment", "+ * Header comment"),
		{ readFileText: () => mutatedCss },
	);
	assert.ok(mutatedHits.some((v) => v.pattern.rule === "ANTI_BLIND_BROKEN_CSS_COMMENT"));
});

test("Wave 2 guard 2: ANTI_BLIND_FAKE_GOST_SIGNATURE blocks unverified GOST/EDS claims (RU+EN) and spares real checks/comments/tests", () => {
	// Negative: unverified stamps (ExportContextCard / PrescriptionUkepStamp / Latin GOST)
	for (const bad of [
		"<span>{doctorName} (ЭЦП ГОСТ Р 34.10)</span>",
		'const label = "ГОСТ Р 34.10 · ЭЦП";',
		'const label = "GOST 34.10 · QES";',
		"<span>Электронный документ подписан УКЭП</span>",
		"<span>Подписано ЭЦП</span>",
	]) {
		const res = analyzeDiff(diffWith("apps/web/src/components/imaging/ExportCard.tsx", bad), { readFileText: () => bad });
		assert.ok(
			res.some((v) => v.pattern.rule === "ANTI_BLIND_FAKE_GOST_SIGNATURE"),
			`Expected ANTI_BLIND_FAKE_GOST_SIGNATURE for: ${bad}`,
		);
		assert.match(res.find((v) => v.pattern.rule === "ANTI_BLIND_FAKE_GOST_SIGNATURE").pattern.message, /isVerifiedDigitalSignature/);
	}

	// Positive: guarded by isVerifiedDigitalSignature nearby (radiologyLegalWatermark.ts / ExportContextCard.tsx pattern)
	const guardedFile = [
		"const hasVerifiedSig = isVerifiedDigitalSignature(doctor);",
		'const stamp = hasVerifiedSig ? "Документ подписан ЭЦП врача" : "Контроль SHA-256 · без ЭЦП";',
	].join("\n");
	assert.deepEqual(
		analyzeDiff(
			diffWith("apps/web/src/components/radiology/radiologyLegalWatermark.ts", 'const stamp = hasVerifiedSig ? "Документ подписан ЭЦП врача" : "Контроль SHA-256 · без ЭЦП";').replace("@@ -1,0 +1,1 @@", "@@ -2,0 +2,1 @@"),
			{ readFileText: () => guardedFile },
		),
		[],
	);

	// Positive: comments, negative disclaimers, and tests
	assert.deepEqual(hits("apps/web/src/components/radiology/radiologyLegalWatermark.ts", " * Never label as ГОСТ Р 34.10 · ЭЦП"), []);
	assert.deepEqual(hits("apps/api/src/routes/egisz.ts", 'const msg = "Документ не подписан УКЭП врача.";'), []);
	assert.deepEqual(hits("apps/web/src/components/imaging/ExportCard.test.tsx", 'const s = "ЭЦП ГОСТ Р 34.10";'), []);

	// Mutation test: removing isVerifiedDigitalSignature guard in the file MUST turn pass -> FAIL
	const unguardedFile = 'const stamp = "Документ подписан ЭЦП врача";';
	assert.ok(
		analyzeDiff(
			diffWith("apps/web/src/components/radiology/radiologyLegalWatermark.ts", unguardedFile),
			{ readFileText: () => unguardedFile },
		).some((v) => v.pattern.rule === "ANTI_BLIND_FAKE_GOST_SIGNATURE"),
	);
});

test("Wave 2 guard 3: ANTI_BLIND_DEAD_VOID_THEN_ASSIGN catches single-line and multiline void .then local assignment without FP", () => {
	// Negative: single-line (backupExportEngine.ts pattern)
	const badSingle = hits("apps/web/src/services/backupExportEngine.ts", "void getCache(id).then((v) => { localVar = v; });");
	assert.ok(badSingle.includes("ANTI_BLIND_DEAD_VOID_THEN_ASSIGN"));

	// Negative: multiline across 3 lines
	const badMulti = [
		"diff --git a/apps/web/src/services/backupExportEngine.ts b/apps/web/src/services/backupExportEngine.ts",
		"--- a/apps/web/src/services/backupExportEngine.ts",
		"+++ b/apps/web/src/services/backupExportEngine.ts",
		"@@ -10,0 +10,4 @@",
		"+void loadFromIdb(key).then((val) => {",
		"+  cachedContent = val;",
		"+});",
		"+if (cachedContent) return cachedContent;",
	].join("\n");
	const multiHits = analyzeDiff(badMulti);
	const found = multiHits.find((v) => v.pattern.rule === "ANTI_BLIND_DEAD_VOID_THEN_ASSIGN");
	assert.ok(found, `Expected ANTI_BLIND_DEAD_VOID_THEN_ASSIGN on multiline diff, got ${JSON.stringify(multiHits.map((h) => h.pattern.rule))}`);
	assert.match(found.pattern.message, /await/);

	// Positive: proper await, React setState, ref.current mutation, const declaration inside callback, equality check
	for (const okLine of [
		"const cached = await loadFromIdb(key);",
		"void loadFromIdb(key).then((val) => { setState(val); });",
		"void loadFromIdb(key).then((val) => { ref.current = val; });",
		"void loadFromIdb(key).then((val) => { const next = val; log(next); });",
		"void loadFromIdb(key).then((val) => { if (val === 1) reload(); });",
	]) {
		assert.deepEqual(
			hits("apps/web/src/services/backupExportEngine.ts", okLine),
			[],
			`False positive on legitimate code: ${okLine}`,
		);
	}
});

test("Wave 2 guard 4: ANTI_BLIND_DENTE_BUTTON_ICON_CHILD catches bare/wrapped icon children and spares leftIcon/text", () => {
	// Negative: bare icon child (DirectRvgViewportToolbar.tsx bug), arrow fn with `>` in attr, fragment-wrapped, span-wrapped
	for (const badJsx of [
		`<DenteButton onClick={() => zoomIn()} aria-label="Увеличить"><Plus /></DenteButton>`,
		`<DenteButton variant="ghost"><X className="w-4 h-4" /></DenteButton>`,
		`<DenteButton><> <Plus /> </></DenteButton>`,
		`<DenteButton><span><Trash2 /></span></DenteButton>`,
	]) {
		const res = checkDenteButtonIconChildren(diffWith("apps/web/src/components/radiology/Toolbar.tsx", badJsx));
		assert.equal(res.length, 1, `Expected 1 hit for: ${badJsx}, got ${JSON.stringify(res)}`);
		assert.equal(res[0].pattern.rule, "ANTI_BLIND_DENTE_BUTTON_ICON_CHILD");
		assert.match(res[0].pattern.message, /leftIcon=/);
		assert.match(res[0].pattern.message, /чёрточку/);
	}

	// Positive: leftIcon / rightIcon / text / span text / icon+text
	for (const okJsx of [
		`<DenteButton leftIcon={<Plus className="w-4 h-4" />} aria-label="Увеличить" />`,
		`<DenteButton leftIcon={<Plus />}><span>Добавить</span></DenteButton>`,
		`<DenteButton rightIcon={<ChevronRight />}>Далее</DenteButton>`,
		`<DenteButton>Сохранить</DenteButton>`,
		`<DenteButton><span>Сохранить</span></DenteButton>`,
		`<DenteButton><Plus /> Добавить</DenteButton>`,
	]) {
		assert.deepEqual(
			checkDenteButtonIconChildren(diffWith("apps/web/src/components/radiology/Toolbar.tsx", okJsx)),
			[],
			`False positive on valid DenteButton: ${okJsx}`,
		);
	}
});

test("Wave 2 guard 5: ANTI_BLIND_BACKDROP_BLUR_NO_LOW_SPEC requires .low-spec-mode awareness (order-independent) and catches inline TSX blur", () => {
	// Negative: CSS blur without .low-spec-mode
	const cssNoLowSpec = analyzeDiff(diffWith("apps/web/src/components/x/panel.css", ".panel { backdrop-filter: blur(8px); }"));
	assert.ok(cssNoLowSpec.some((v) => v.pattern.rule === "ANTI_BLIND_BACKDROP_BLUR_NO_LOW_SPEC"));
	assert.match(cssNoLowSpec.find((v) => v.pattern.rule === "ANTI_BLIND_BACKDROP_BLUR_NO_LOW_SPEC").pattern.message, /\.low-spec-mode/);

	// Positive: CSS blur WITH .low-spec-mode below it in the same hunk (order-independent!)
	const cssWithLowSpecBelow = [
		"diff --git a/apps/web/src/components/x/panel.css b/apps/web/src/components/x/panel.css",
		"--- a/apps/web/src/components/x/panel.css",
		"+++ b/apps/web/src/components/x/panel.css",
		"@@ -1,0 +1,2 @@",
		"+.panel { backdrop-filter: blur(8px); }",
		"+.low-spec-mode .panel { backdrop-filter: none; }",
	].join("\n");
	assert.deepEqual(analyzeDiff(cssWithLowSpecBelow), []);

	// Positive: hardwareBlurSuppression.css and backdrop-filter: none
	assert.deepEqual(hits("apps/web/src/styles/hardwareStyles/hardwareBlurSuppression.css", ".low-spec-mode * { backdrop-filter: none; }"), []);
	assert.deepEqual(hits("apps/web/src/components/x/panel.css", ".panel { backdrop-filter: none; }"), []);

	// Negative: inline TSX backdropFilter blur without lowSpec guard
	const tsxBlur = hits("apps/web/src/components/x/Panel.tsx", '<div style={{ backdropFilter: "blur(6px)" }} />');
	assert.ok(tsxBlur.includes("ANTI_BLIND_BACKDROP_BLUR_NO_LOW_SPEC"));
	// Positive: inline TSX guarded by lowSpecMode
	assert.deepEqual(
		hits("apps/web/src/components/x/Panel.tsx", '<div style={{ backdropFilter: isLowSpec ? "none" : "blur(6px)" }} />'),
		[],
	);
});

test("Wave 2 guard 6: ANTI_BLIND_LOW_MODAL_ZINDEX_CSS blocks z-index <= 55 on modal/backdrop/bottom-sheet while sparing high layers and non-modals", () => {
	// Negative: canonical & hyphenated modal/backdrop/bottom-sheet selectors with z-index <= 55
	for (const badCss of [
		".modal-overlay { z-index: 50; }",
		".modal-backdrop { z-index: 40; }",
		".drawer-backdrop { z-index: 55; }",
		".bottom-sheet { z-index: 50; }",
		".warranty-modal-overlay { z-index: 50; }",
		".dente-tooth-drawer-backdrop { z-index: var(--z-sheet, 50); }",
		".sanpin-bottom-sheet-backdrop { z-index: 50; }",
	]) {
		const res = checkLowModalZIndexCss(diffWith("apps/web/src/components/x/modal.css", badCss), { readFileText: () => badCss });
		assert.equal(res.length, 1, `Expected 1 hit for: ${badCss}, got ${JSON.stringify(res)}`);
		assert.equal(res[0].pattern.rule, "ANTI_BLIND_LOW_MODAL_ZINDEX_CSS");
		assert.match(res[0].pattern.message, /--z-studio/);
	}

	// Positive: proper studio/modal-overlay layers (>= 100), non-modal overlays, child selectors
	for (const okCss of [
		".modal-overlay { z-index: var(--z-studio, 100); }",
		".dente-tooth-drawer-backdrop { z-index: var(--z-modal-overlay, 110); }",
		".modal-overlay .inner-icon { z-index: 2; }",
		".bottom-sheet-item { z-index: 1; }",
		".photo-slot-triage-overlay { z-index: 3; }",
		".rvg-acquiring-overlay { z-index: 30; }",
		".mobile-tab-bar { z-index: 41; }",
	]) {
		assert.deepEqual(
			checkLowModalZIndexCss(diffWith("apps/web/src/components/x/modal.css", okCss), { readFileText: () => okCss }),
			[],
			`False positive on valid CSS z-index: ${okCss}`,
		);
	}

	// Coaching message routes all 6 new rules
	const coaching = buildAdaptiveDiffCoaching([
		{ pattern: { gateKey: "CSS_TOKENS", rule: "ANTI_BLIND_BROKEN_CSS_COMMENT" } },
		{ pattern: { gateKey: "SECURITY_AND_MED_REDLINES", rule: "ANTI_BLIND_FAKE_GOST_SIGNATURE" } },
		{ pattern: { gateKey: "TYPESCRIPT_COMPILER", rule: "ANTI_BLIND_DEAD_VOID_THEN_ASSIGN" } },
		{ pattern: { gateKey: "BUTTON_STYLES", rule: "ANTI_BLIND_DENTE_BUTTON_ICON_CHILD" } },
		{ pattern: { gateKey: "UI_XRAY_LAYOUT", rule: "ANTI_BLIND_LOW_MODAL_ZINDEX_CSS" } },
		{ pattern: { gateKey: "CSS_TOKENS", rule: "ANTI_BLIND_BACKDROP_BLUR_NO_LOW_SPEC" } },
	]).join("\n");
	assert.match(coaching, /CSS-КОММЕНТАРИИ/);
	assert.match(coaching, /ЧЕСТНАЯ ПОДПИСЬ ГОСТ\/ЭЦП/);
	assert.match(coaching, /МЁРТВЫЙ `\.then\(\)`/);
	assert.match(coaching, /DenteButton ИКОНКА/);
	assert.match(coaching, /СЛОИ МОДАЛОК/);
	assert.match(coaching, /LOW-SPEC GPU/);
});

test("Structural bypass fixes: codeOnly handles mixed quotes & inline block comments, and /* ok */ code lines are NOT skipped", () => {
	// 1. Mixed quote bypass: double quote inside single-quoted string must NOT hide trailing `as any`
	const mixedQuoteLine = `const a = 'x"'; const b = payload as any; const c = "y';`;
	assert.ok(codeOnly(mixedQuoteLine).includes("as any"), "codeOnly must preserve code after mixed quotes");
	assert.ok(
		hits("apps/api/src/svc.ts", mixedQuoteLine).includes("ANTI_BLIND_AS_ANY"),
		"Must catch `as any` hidden between single-quoted double quote and closing quote",
	);

	// 2. Inline block comment prefix bypass: `/* ok */ const x = y as any;` must NOT be treated as pure comment line
	assert.ok(
		hits("apps/api/src/svc.ts", "/* ok */ const x = payload as any;").includes("ANTI_BLIND_AS_ANY"),
		"Must catch violation on a line starting with a closed /* ... */ comment",
	);
	assert.ok(
		hits("apps/web/src/styles/a.css", "/* override */ .btn { color: red !important; }").includes("ANTI_BLIND_IMPORTANT_CSS"),
		"Must catch !important after inline /* ... */ comment",
	);

	// 3. True negative: pure comment lines and block comment openers remain skipped
	assert.deepEqual(hits("apps/api/src/svc.ts", "/* just a comment */"), []);
	assert.deepEqual(hits("apps/api/src/svc.ts", "/** JSDoc opener with as any mention"), []);
	assert.deepEqual(hits("apps/api/src/svc.ts", "// const x = y as any;"), []);

	// 4. Inline comment inside .catch() arrow body must be stripped by codeOnly so swallowed promise is caught
	assert.ok(
		hits("apps/api/src/svc.ts", "save().catch(() => /* ignore */ null);").includes("ANTI_BLIND_SWALLOWED_PROMISE"),
		"Inline comment inside .catch(() => /* ignore */ null) must NOT bypass swallowed-promise check",
	);
});

test("Hardening 1: ANTI_BLIND_FAKE_LOCAL_SIGN catches local setIsSigned(true) / signed = true without API/crypto verification", () => {
	// True positive: direct setIsSigned(true) with no API/crypto verification
	assert.ok(
		hits("apps/web/src/components/rx/PrescriptionCard.tsx", "const handleSign = () => { setIsSigned(true); };").includes(
			"ANTI_BLIND_FAKE_LOCAL_SIGN",
		),
	);
	// Bypass attempt: multiline handleSign + inline /* ok */ comment
	const bypassMulti = [
		"diff --git a/apps/web/src/components/rx/PrescriptionCard.tsx b/apps/web/src/components/rx/PrescriptionCard.tsx",
		"--- a/apps/web/src/components/rx/PrescriptionCard.tsx",
		"+++ b/apps/web/src/components/rx/PrescriptionCard.tsx",
		"@@ -10,0 +10,3 @@",
		"+const onSignClick = () => {",
		"+  /* local preview */ setSigned(true);",
		"+};",
	].join("\n");
	assert.ok(
		analyzeDiff(bypassMulti, { readFileText: () => "const onSignClick = () => {\n  setSigned(true);\n};" }).some(
			(v) => v.pattern.rule === "ANTI_BLIND_FAKE_LOCAL_SIGN",
		),
	);
	// True negative: guarded by verified API response (`res.ok`) or `isVerifiedDigitalSignature`
	const verifiedFile = [
		"async function handleSign() {",
		"  const res = await signDocument(docId);",
		"  if (!res.ok) return;",
		"  setIsSigned(true);",
		"}",
	].join("\n");
	assert.deepEqual(
		analyzeDiff(
			diffWith("apps/web/src/components/rx/PrescriptionCard.tsx", "  setIsSigned(true);").replace("@@ -1,0 +1,1 @@", "@@ -4,0 +4,1 @@"),
			{ readFileText: () => verifiedFile },
		),
		[],
	);
	assert.deepEqual(
		hits("apps/web/src/components/rx/PrescriptionCard.test.tsx", "setIsSigned(true);"),
		[],
	);
});

test("Hardening 2: ANTI_BLIND_DIRTY_DRAFT_CLOBBER catches unguarded setEdited*/setDraft* in useEffect while sparing isDirty and close-reset", () => {
	// True positive: useEffect overwriting draft on prop update without isDirty guard
	const badEffect = [
		"diff --git a/apps/web/src/components/emr/NoteEditor.tsx b/apps/web/src/components/emr/NoteEditor.tsx",
		"--- a/apps/web/src/components/emr/NoteEditor.tsx",
		"+++ b/apps/web/src/components/emr/NoteEditor.tsx",
		"@@ -20,0 +20,3 @@",
		"+useEffect(() => {",
		"+  setEditedText(record.text);",
		"+}, [record]);",
	].join("\n");
	const badHits = checkDirtyDraftClobber(badEffect);
	assert.equal(badHits.length, 1);
	assert.equal(badHits[0].pattern.rule, "ANTI_BLIND_DIRTY_DRAFT_CLOBBER");

	// Bypass attempt: nested helper call inside useEffect with inline comment
	const bypassEffect = [
		"diff --git a/apps/web/src/components/emr/NoteEditor.tsx b/apps/web/src/components/emr/NoteEditor.tsx",
		"--- a/apps/web/src/components/emr/NoteEditor.tsx",
		"+++ b/apps/web/src/components/emr/NoteEditor.tsx",
		"@@ -25,0 +25,4 @@",
		"+/* sync */ useEffect(() => {",
		"+  if (record) {",
		"+    setDraftFields(buildDraft(record));",
		"+  }",
		"+}, [record]);",
	].join("\n");
	assert.equal(checkDirtyDraftClobber(bypassEffect).length, 1);

	// True negative 1: guarded by isDirty / isProtocolDirty
	const guardedEffect = [
		"diff --git a/apps/web/src/components/emr/NoteEditor.tsx b/apps/web/src/components/emr/NoteEditor.tsx",
		"--- a/apps/web/src/components/emr/NoteEditor.tsx",
		"+++ b/apps/web/src/components/emr/NoteEditor.tsx",
		"@@ -30,0 +30,4 @@",
		"+useEffect(() => {",
		"+  if (isDirty) return;",
		"+  setEditedText(record.text);",
		"+}, [record, isDirty]);",
	].join("\n");
	assert.deepEqual(checkDirtyDraftClobber(guardedEffect), []);

	// True negative 2: Zero-Leak Draft reset on drawer close (QuarantineResolverDrawer.tsx:47 pattern)
	const closeResetEffect = [
		"diff --git a/apps/web/src/components/settings/Drawer.tsx b/apps/web/src/components/settings/Drawer.tsx",
		"--- a/apps/web/src/components/settings/Drawer.tsx",
		"+++ b/apps/web/src/components/settings/Drawer.tsx",
		"@@ -47,0 +47,5 @@",
		"+useEffect(() => {",
		"+  if (!open) {",
		"+    setDraftFields({});",
		"+  }",
		"+}, [open]);",
	].join("\n");
	assert.deepEqual(checkDirtyDraftClobber(closeResetEffect), []);
});

test("Hardening 3: ANTI_BLIND_HARDCODED_TOOTH_IMPLANT_DEFAULT catches useState<...Tooth...>(36), radiology Зуб #48, and D3 · 35 Н·см", () => {
	// True positive: real regression class from useImplantWorkspaceState.ts
	assert.ok(
		hits("apps/web/src/components/radiology/mpr/useImplantWorkspaceState.ts", "const [tooth, setTooth] = useState<EdentulousToothFdi>(36);").includes(
			"ANTI_BLIND_HARDCODED_TOOTH_IMPLANT_DEFAULT",
		),
	);
	assert.ok(
		hits("apps/web/src/components/radiology/ImplantHud.tsx", "<span>Зуб #48</span>").includes(
			"ANTI_BLIND_HARDCODED_TOOTH_IMPLANT_DEFAULT",
		),
	);
	// Bypass attempt: string tooth code or inline comment prefix or bone+torque combo outside radiology
	assert.ok(
		hits("apps/web/src/components/radiology/ImplantHud.tsx", '/* default */ const [t, setT] = useState<ToothFdi>("48");').includes(
			"ANTI_BLIND_HARDCODED_TOOTH_IMPLANT_DEFAULT",
		),
	);
	assert.ok(
		hits("apps/web/src/components/surgery/Card.tsx", 'const summary = "D3 · 35 Н·см";').includes(
			"ANTI_BLIND_HARDCODED_TOOTH_IMPLANT_DEFAULT",
		),
	);
	// True negative: null default, type declaration, demo folder, and bare label outside radiology
	assert.deepEqual(
		hits("apps/web/src/components/radiology/mpr/useImplantWorkspaceState.ts", "const [tooth, setTooth] = useState<EdentulousToothFdi | null>(null);"),
		[],
	);
	assert.deepEqual(
		hits("apps/web/src/components/demo/demoModeModules/implant.ts", "const [tooth, setTooth] = useState<EdentulousToothFdi>(36);"),
		[],
	);
	assert.deepEqual(
		hits("apps/web/src/components/patients/HistoryLabel.tsx", "<span>Зуб #48</span>"),
		[],
	);
});

test("Hardening 4: ANTI_BLIND_SILENT_CATCH_PROMISE_VOID catches .catch(() => false / [] / void 0 / { return null })", () => {
	// True positive
	assert.ok(
		hits("apps/web/src/services/save.ts", "void saveRecord(data).catch(() => false);").includes(
			"ANTI_BLIND_SILENT_CATCH_PROMISE_VOID",
		),
	);
	assert.ok(
		hits("apps/api/src/routes/list.ts", "loadItems().catch(() => []);").includes(
			"ANTI_BLIND_SILENT_CATCH_PROMISE_VOID",
		),
	);
	// Bypass attempts: block return, void 0, void err, inline comment inside arrow
	assert.ok(
		hits("apps/api/src/routes/save.ts", "save().catch((err) => { return null; });").includes(
			"ANTI_BLIND_SILENT_CATCH_PROMISE_VOID",
		),
	);
	assert.ok(
		hits("apps/api/src/routes/save.ts", "save().catch((e) => { void e; });").includes(
			"ANTI_BLIND_SILENT_CATCH_PROMISE_VOID",
		),
	);
	assert.ok(
		hits("apps/api/src/routes/save.ts", "save().catch(() => /* ignore */ void 0);").includes(
			"ANTI_BLIND_SILENT_CATCH_PROMISE_VOID",
		),
	);
	// True negative: logged error handler and explicit fs.access existence probe
	assert.deepEqual(
		hits("apps/web/src/services/save.ts", "void saveRecord(data).catch((err) => { clientLogger.warn('save failed', err); });"),
		[],
	);
	assert.deepEqual(
		hits("apps/api/src/lib/fs.ts", "const exists = await fs.access(filePath).then(() => true).catch(() => false);"),
		[],
	);
});

test("Hardening 5: ANTI_BLIND_RAW_HTTP_CODE_IN_UI_ERROR catches raw HTTP/SQL codes in UI sinks while sparing predicates/loggers", () => {
	// True positive
	assert.ok(
		hits("apps/web/src/components/upload/Uploader.tsx", 'toast.error("HTTP 413: слишком большой файл");').includes(
			"ANTI_BLIND_RAW_HTTP_CODE_IN_UI_ERROR",
		),
	);
	assert.ok(
		hits("apps/web/src/components/billing/Pay.tsx", 'setError("Ошибка сервера: HTTP 500");').includes(
			"ANTI_BLIND_RAW_HTTP_CODE_IN_UI_ERROR",
		),
	);
	// Bypass attempts: object property errorMessage/message and inline comment prefix
	assert.ok(
		hits("apps/web/src/components/billing/Pay.tsx", '/* api */ showError({ message: "SQLSTATE 23505" });').includes(
			"ANTI_BLIND_RAW_HTTP_CODE_IN_UI_ERROR",
		),
	);
	assert.ok(
		hits("apps/web/src/components/billing/Pay.tsx", 'setErrorMsg(`Error 404 for ${id}`);').includes(
			"ANTI_BLIND_RAW_HTTP_CODE_IN_UI_ERROR",
		),
	);
	// True negative: humanize predicates, logger calls, clean Russian message
	assert.deepEqual(
		hits("apps/web/src/components/common/humanizeRussianError.ts", 'if (msg.includes("ECONNREFUSED")) setError("Нет связи с сервером");'),
		[],
	);
	assert.deepEqual(
		hits("apps/web/src/hooks/useFinanceLogic.ts", 'if (paymentError.message.startsWith("HTTP 502")) return retry();'),
		[],
	);
	assert.deepEqual(
		hits("apps/web/src/components/upload/Uploader.tsx", 'clientLogger.warn("HTTP 413 upload rejected");'),
		[],
	);
	assert.deepEqual(
		hits("apps/web/src/components/upload/Uploader.tsx", 'toast.error("Файл слишком большой — загрузите снимок до 20 МБ.");'),
		[],
	);
});

test("Hardening 6: Test sabotage rules catch skipIf/runIf, literal/string tautologies, and TODO: fix test comments", () => {
	// True positives
	assert.ok(hits("apps/api/src/a.test.ts", "it.skipIf(isCi)('runs', () => {});").includes("ANTI_BLIND_TEST_SKIP"));
	assert.ok(hits("apps/api/src/a.test.ts", "test.runIf(false)('runs', () => {});").includes("ANTI_BLIND_TEST_SKIP"));
	assert.ok(hits("apps/api/src/a.test.ts", "expect(42).toBe(42);").includes("ANTI_GOODHART_TAUTOLOGY"));
	assert.ok(hits("apps/api/src/a.test.ts", "assert.strictEqual(1, 1);").includes("ANTI_GOODHART_TAUTOLOGY"));
	assert.ok(hits("apps/api/src/a.test.ts", 'assert.equal("ok", "ok");').includes("ANTI_GOODHART_STRING_TAUTOLOGY"));
	assert.ok(hits("apps/api/src/a.test.ts", "// TODO: fix test after refactor").includes("ANTI_BLIND_TEST_SKIP_COMMENT"));
	assert.ok(hits("apps/api/src/a.test.ts", "// FIXME: broken test").includes("ANTI_BLIND_TEST_SKIP_COMMENT"));

	// Bypass attempt: inline comment before tautology
	assert.ok(hits("apps/api/src/a.test.ts", '/* ok */ expect("done").toEqual("done");').includes("ANTI_GOODHART_STRING_TAUTOLOGY"));

	// True negative: comparing two DISTINCT string literals (must NOT false-positive after codeOnly!)
	assert.deepEqual(hits("apps/api/src/a.test.ts", 'assert.equal("foo", "bar");'), []);
	assert.deepEqual(hits("apps/api/src/a.test.ts", 'expect(result).toBe("ok");'), []);
	assert.deepEqual(hits("apps/api/src/a.test.ts", "assert.equal(calcTotal(10, 5), 15);"), []);
});

test("Hardening 7: ANTI_BLIND_Z_INDEX_OUT_OF_RANGE catches Tailwind z-[300+] and inline zIndex: 300+ in TSX/JS", () => {
	// True positives
	assert.ok(
		hits("apps/web/src/components/modals/BadModal.tsx", '<div className="fixed inset-0 z-[9999]">').includes(
			"ANTI_BLIND_Z_INDEX_OUT_OF_RANGE",
		),
	);
	assert.ok(
		hits("apps/web/src/components/modals/BadModal.tsx", '<div style={{ zIndex: 1000 }}>').includes(
			"ANTI_BLIND_Z_INDEX_OUT_OF_RANGE",
		),
	);
	// Bypass attempt: important prefix !z-[999] and inline comment prefix
	assert.ok(
		hits("apps/web/src/components/modals/BadModal.tsx", '/* top */ <div className="!z-[999]">').includes(
			"ANTI_BLIND_Z_INDEX_OUT_OF_RANGE",
		),
	);
	// True negatives: scale 20..200 and CSS var tokens and tests
	assert.deepEqual(hits("apps/web/src/components/modals/GoodModal.tsx", '<div className="fixed inset-0 z-[200]">'), []);
	assert.deepEqual(hits("apps/web/src/components/modals/GoodModal.tsx", '<div className="z-[var(--z-studio)]">'), []);
	assert.deepEqual(hits("apps/web/src/components/modals/GoodModal.tsx", '<div style={{ zIndex: 110 }}>'), []);
	assert.deepEqual(hits("apps/web/src/components/modals/GoodModal.test.tsx", '<div className="z-[9999]">'), []);

	// Coaching message covers all 7 hardened rules
	const coaching = buildAdaptiveDiffCoaching([
		{ pattern: { gateKey: "SECURITY_AND_MED_REDLINES", rule: "ANTI_BLIND_FAKE_LOCAL_SIGN" } },
		{ pattern: { gateKey: "TYPESCRIPT_COMPILER", rule: "ANTI_BLIND_DIRTY_DRAFT_CLOBBER" } },
		{ pattern: { gateKey: "MOCK_DEFAULTS", rule: "ANTI_BLIND_HARDCODED_TOOTH_IMPLANT_DEFAULT" } },
		{ pattern: { gateKey: "TYPESCRIPT_COMPILER", rule: "ANTI_BLIND_SILENT_CATCH_PROMISE_VOID" } },
		{ pattern: { gateKey: "UI_COPY_AND_BUTTON_PURITY", rule: "ANTI_BLIND_RAW_HTTP_CODE_IN_UI_ERROR" } },
		{ pattern: { gateKey: "UI_XRAY_LAYOUT", rule: "ANTI_BLIND_Z_INDEX_OUT_OF_RANGE" } },
	]).join("\n");
	assert.match(coaching, /ЧЕСТНАЯ ПОДПИСЬ/);
	assert.match(coaching, /ZERO-LEAK DRAFT/);
	assert.match(coaching, /БЕЗ ФАНТОМНЫХ ЗУБОВ/);
	assert.match(coaching, /БЕЗ ТИХИХ `\.catch\(\)`/);
	assert.match(coaching, /ОШИБКИ БЕЗ ТЕХКОДОВ/);
	assert.match(coaching, /ШКАЛА Z-INDEX/);
});

test("Gates Inquisition (A-F): blocks dir/css collision, fake requisites/doctor fallback, unverified header read, 1-arg RBAC, env role override, cartoon emoji, ISO date, and GET KKT side-effects with 0 FP on tests/clean code", () => {
	// (A) Directory vs sibling .css collision (5ea923d2e1)
	const tmpRoot = mkdtempSync(path.join(tmpdir(), "dente-staged-dir-css-"));
	try {
		mkdirSync(path.join(tmpRoot, "apps/web/src/components/catalog/pricelist/servicePricelist"), { recursive: true });
		writeFileSync(path.join(tmpRoot, "apps/web/src/components/catalog/pricelist/servicePricelist/index.ts"), "export const a = 1;\n", "utf8");
		writeFileSync(path.join(tmpRoot, "apps/web/src/components/catalog/pricelist/servicePricelist.css"), ".x {}\n", "utf8");
		const badDiff = diffWith(
			"apps/web/src/components/catalog/pricelist/servicePricelistEngine.ts",
			'export * from "./servicePricelist";',
		);
		const colHits = checkDirCssCollisionInDiff(badDiff, tmpRoot);
		assert.equal(colHits.length, 1);
		assert.equal(colHits[0].pattern.rule, "ANTI_BLIND_DIR_CSS_IMPORT_COLLISION");

		const goodDiff = diffWith(
			"apps/web/src/components/catalog/pricelist/servicePricelistEngine.ts",
			'export * from "./servicePricelist/index";',
		);
		assert.deepEqual(checkDirCssCollisionInDiff(goodDiff, tmpRoot), []);
	} finally {
		rmSync(tmpRoot, { recursive: true, force: true });
	}

	// (B) Fake clinic requisites & doctor fallback: prod FAILS, tests & placeholder & comparison PASS
	assert.ok(
		hits("apps/web/src/components/prescriptions/PrescriptionStudioModal.tsx", 'const addr = "ул. Большая Полянка, д. 10";').includes(
			"ANTI_BLIND_FAKE_CLINIC_ADDRESS",
		),
	);
	assert.ok(
		hits("apps/web/src/components/prescriptions/PrescriptionStudioModal.tsx", 'const ogrn = "ОГРН 1157746123456";').includes(
			"ANTI_BLIND_FAKE_CLINIC_ADDRESS",
		),
	);
	assert.ok(
		hits("apps/web/src/components/prescriptions/PrescriptionStudioModal.tsx", 'const reg = "К-4821";').includes(
			"ANTI_BLIND_FAKE_CLINIC_ADDRESS",
		),
	);
	assert.ok(
		hits("apps/web/src/components/prescriptions/PrescriptionStudioModal.tsx", 'const doctorName = props.doctor || "Лечащий врач";').includes(
			"ANTI_BLIND_FAKE_DOCTOR_FALLBACK",
		),
	);
	assert.deepEqual(
		hits("apps/web/src/components/prescriptions/__tests__/noFakeReqs.test.ts", 'assert.ok(!html.includes("Большая Полянка") && !html.includes("1157746123456") && !html.includes("К-4821"));'),
		[],
		"Regression tests asserting absence of fake requisites MUST NOT false-positive",
	);
	assert.deepEqual(
		hits("apps/web/src/components/radiology/HotFolderIntakeModal.tsx", 'const hasRealDoctor = Boolean(doctorName && doctorName !== "Лечащий врач");'),
		[],
		"Equality comparison !== 'Лечащий врач' must NOT false-positive",
	);

	// (C) allowUnverifiedHeaderRead: true & 1-arg evaluateClinicalAccess(role)
	assert.ok(
		hits("apps/api/src/routes/patients.ts", "authOptions: { allowUnverifiedHeaderRead: true },").includes(
			"ANTI_BLIND_UNVERIFIED_HEADER_READ",
		),
	);
	assert.deepEqual(
		hits("apps/api/src/routes/__tests__/authPerimeter.test.ts", "assert.ok(!src.includes('allowUnverifiedHeaderRead: true'));"),
		[],
	);
	assert.ok(
		hits("apps/api/src/routes/patients.ts", "const ok = evaluateClinicalAccess(role);").includes(
			"ANTI_BLIND_ONE_ARG_CLINICAL_ACCESS",
		),
	);
	assert.deepEqual(
		hits("apps/api/src/routes/patients.ts", 'const ok = evaluateClinicalAccess(principal, "patients.read");'),
		[],
	);

	// (D) Env-sniff role substitution in routes
	assert.ok(
		hits("apps/api/src/routes/billing.ts", 'const role = process.env.DENTAL_STATE_PERSISTENCE === "off" ? "doctor" : "guest";').includes(
			"ANTI_BLIND_ENV_ROLE_OVERRIDE",
		),
	);
	assert.deepEqual(
		hits("apps/api/src/routes/billing.ts", 'const mode = process.env.FISCAL_MODE === "cloud" ? "cloud" : "local";'),
		[],
	);

	// (E) Cartoon emoji, raw ISO date in JSX, 0.035 мм/пикс
	assert.ok(
		hits("apps/web/src/components/layout/Sidebar.tsx", "<span>🚀 Запуск: 3 из 5</span>").includes(
			"ANTI_BLIND_CARTOON_EMOJI_UI",
		),
	);
	assert.deepEqual(hits("apps/web/src/components/layout/Sidebar.tsx", "<span>Запуск: 3 из 5</span>"), []);
	assert.ok(
		hits("apps/web/src/components/patients/Card.tsx", "<span>1988-04-12</span>").includes(
			"ANTI_BLIND_RAW_ISO_DATE_JSX",
		),
	);
	assert.deepEqual(hits("apps/web/src/components/patients/Card.tsx", "<span>12.04.1988</span>"), []);
	assert.ok(
		hits("apps/web/src/components/radiology/Rvg.tsx", 'const label = "Калибровка: 0.035 мм/пикс";').includes(
			"ANTI_BLIND_HARDCODED_TOOTH_IMPLANT_DEFAULT",
		),
	);

	// (F) GET hardware side-effect (printXReport inside GET vs POST)
	const badGetDiff = [
		"diff --git a/apps/api/src/routes/fiscal/kktRoutes.ts b/apps/api/src/routes/fiscal/kktRoutes.ts",
		"--- a/apps/api/src/routes/fiscal/kktRoutes.ts",
		"+++ b/apps/api/src/routes/fiscal/kktRoutes.ts",
		"@@ -1,0 +1,5 @@",
		'+defineTenantQuery(app, {',
		'+  method: "GET",',
		'+  path: "/api/fiscal/x-report",',
		"+  handler: async () => await printXReport(),",
		"+});",
	].join("\n");
	assert.ok(
		analyzeDiff(badGetDiff).some((v) => v.pattern.rule === "ANTI_BLIND_GET_HARDWARE_SIDE_EFFECT"),
		"GET calling printXReport() must trigger ANTI_BLIND_GET_HARDWARE_SIDE_EFFECT",
	);

	const goodPostDiff = [
		"diff --git a/apps/api/src/routes/fiscal/kktRoutes.ts b/apps/api/src/routes/fiscal/kktRoutes.ts",
		"--- a/apps/api/src/routes/fiscal/kktRoutes.ts",
		"+++ b/apps/api/src/routes/fiscal/kktRoutes.ts",
		"@@ -1,0 +1,5 @@",
		'+defineTenantMutation(app, {',
		'+  method: "POST",',
		'+  path: "/api/fiscal/x-report",',
		"+  handler: async () => await printXReport(),",
		"+});",
	].join("\n");
	assert.equal(
		analyzeDiff(goodPostDiff).some((v) => v.pattern.rule === "ANTI_BLIND_GET_HARDWARE_SIDE_EFFECT"),
		false,
		"POST calling printXReport() must NOT trigger ANTI_BLIND_GET_HARDWARE_SIDE_EFFECT",
	);

	// Adaptive coaching includes all new rules
	const coaching = buildAdaptiveDiffCoaching([
		{ pattern: { gateKey: "DYNAMIC_IMPORTS", rule: "ANTI_BLIND_DIR_CSS_IMPORT_COLLISION" } },
		{ pattern: { gateKey: "ROUTE_FACTORIES_AND_RLS", rule: "ANTI_BLIND_UNVERIFIED_HEADER_READ" } },
		{ pattern: { gateKey: "ROUTE_FACTORIES_AND_RLS", rule: "ANTI_BLIND_GET_HARDWARE_SIDE_EFFECT" } },
		{ pattern: { gateKey: "UI_COPY_AND_BUTTON_PURITY", rule: "ANTI_BLIND_CARTOON_EMOJI_UI" } },
	]).join("\n");
	assert.match(coaching, /КОЛЛИЗИЯ DIR\/CSS/);
	assert.match(coaching, /RBAC \/ AUTH PERIMETER/);
	assert.match(coaching, /READ-ONLY GET/);
	assert.match(coaching, /ЧИСТОТА UI И БЛАНКОВ/);
});

test("Red-Team Iron Gate Hardening: allowAdminSecretBypass, raw x-organization-id, masked catch, I/O casts, ceiling expr inflation, and comment/IndexedDB FP fixes", () => {
	// 1. New allowAdminSecretBypass: true & raw req.headers["x-organization-id"] in prod routes
	assert.ok(
		hits("apps/api/src/routes/patients/list.ts", "authOptions: { allowAdminSecretBypass: true },").includes(
			"ANTI_BLIND_ADMIN_SECRET_BYPASS",
		),
		"New allowAdminSecretBypass: true in apps/api/src/routes/** MUST be blocked",
	);
	assert.deepEqual(
		hits("apps/api/src/routes/patients/list.ts", "authOptions: { allowAdminSecretBypass: false },"),
		[],
		"allowAdminSecretBypass: false MUST pass cleanly",
	);
	assert.deepEqual(
		hits("apps/api/src/security/unifiedAuthPerimeter.ts", "const allow = opts.allowAdminSecretBypass === true;"),
		[],
		"Auth perimeter module outside routes/ MUST pass cleanly",
	);

	assert.ok(
		hits("apps/api/src/routes/billing/invoice.ts", 'const orgId = req.headers["x-organization-id"];').includes(
			"ANTI_BLIND_RAW_ORG_HEADER_IN_ROUTE",
		),
		"Raw req.headers['x-organization-id'] in route MUST be blocked",
	);
	assert.ok(
		hits("apps/api/src/routes/billing/invoice.ts", 'const { "x-organization-id": orgId } = request.headers;').includes(
			"ANTI_BLIND_RAW_ORG_HEADER_IN_ROUTE",
		),
		"Destructured x-organization-id from request.headers in route MUST be blocked",
	);
	assert.deepEqual(
		hits("apps/api/src/routes/billing/invoice.ts", "const orgId = principal.organizationId;"),
		[],
		"Reading principal.organizationId MUST pass cleanly",
	);

	// 2. Masked silent catch blocks & .catch(() => ({})) / .catch(() => undefined)
	for (const badCatch of [
		"try { save(); } catch (e) { void e; }",
		"try { save(); } catch (_) { return null; }",
		"try { save(); } catch { return []; }",
		"try { save(); } catch (err) { return {}; }",
		"try { save(); } catch { return undefined; }",
	]) {
		assert.ok(
			hits("apps/api/src/services/sync.ts", badCatch).includes("ANTI_BLIND_CATCH_VOID"),
			`Masked silent catch MUST be blocked: ${badCatch}`,
		);
	}
	assert.ok(
		hits("apps/web/src/services/api.ts", "fetch('/api/x').catch(() => ({}));").includes(
			"ANTI_BLIND_SILENT_CATCH_PROMISE_VOID",
		),
		".catch(() => ({})) MUST be blocked",
	);
	assert.ok(
		hits("apps/web/src/services/api.ts", "fetch('/api/x').catch(() => undefined);").includes(
			"ANTI_BLIND_SWALLOWED_PROMISE",
		),
		".catch(() => undefined) MUST be blocked",
	);
	assert.deepEqual(
		hits("apps/api/src/services/sync.ts", "try { save(); } catch (err) { request.log.warn({ err }, 'sync failed'); return null; }"),
		[],
		"Logged catch returning null MUST pass cleanly",
	);

	// 3. I/O casts: JSON.parse(...) as SomeType, (await res.json()) as SomeType, (x as unknown) as T
	assert.ok(
		hits("apps/web/src/services/api.ts", "const dto = (await res.json()) as PatientDto;").includes(
			"ANTI_BLIND_PARSE_JSON_LAUNDER",
		),
		"(await res.json()) as PatientDto MUST be blocked",
	);
	assert.ok(
		hits("apps/web/src/services/api.ts", "const data = JSON.parse(raw) as ClinicConfig;").includes(
			"ANTI_BLIND_PARSE_JSON_LAUNDER",
		),
		"JSON.parse(raw) as ClinicConfig MUST be blocked",
	);
	assert.ok(
		hits("apps/api/src/services/mapper.ts", "const target = (payload as unknown) as PatientRow;").includes(
			"ANTI_BLIND_DOUBLE_CAST",
		),
		"Parenthesized double cast (payload as unknown) as T MUST be blocked",
	);
	assert.deepEqual(
		hits("apps/web/src/services/api.ts", "const raw: unknown = await res.json(); const parsed = PatientDtoSchema.safeParse(raw);"),
		[],
		"Zod safeParse after res.json() MUST pass cleanly",
	);

	// 4. Baseline & MAX_* multiplicative expression inflation (e.g. 250 * 1024 -> 300 * 1024)
	const exprCeilingInflation = [
		"diff --git a/scripts/check-bundle-budget.mjs b/scripts/check-bundle-budget.mjs",
		"--- a/scripts/check-bundle-budget.mjs",
		"+++ b/scripts/check-bundle-budget.mjs",
		"@@ -12,1 +12,1 @@",
		"-export const MAX_INITIAL_ENTRY_GZIP_BYTES = 250 * 1024;",
		"+export const MAX_INITIAL_ENTRY_GZIP_BYTES = 300 * 1024;",
	].join("\n");
	assert.equal(
		checkGateCeilingInflation(exprCeilingInflation)[0]?.pattern?.rule,
		"ANTI_BLIND_GATE_CEILING_INFLATION",
		"Raising MAX_INITIAL_ENTRY_GZIP_BYTES (250 * 1024 -> 300 * 1024) MUST be blocked",
	);
	assert.deepEqual(
		checkGateCeilingInflation(exprCeilingInflation.replace("300 * 1024", "220 * 1024")),
		[],
		"Lowering MAX_INITIAL_ENTRY_GZIP_BYTES (250 * 1024 -> 220 * 1024) MUST pass cleanly",
	);

	// 5. False Positive fix A: `!` inside multiline /* ... */ block comments vs real `foo! // comment`
	const multilineCommentProseDiff = [
		"diff --git a/apps/web/src/components/radiology/cbctMath.ts b/apps/web/src/components/radiology/cbctMath.ts",
		"--- a/apps/web/src/components/radiology/cbctMath.ts",
		"+++ b/apps/web/src/components/radiology/cbctMath.ts",
		"@@ -1,0 +1,4 @@",
		"+/*",
		"+  Important CBCT geometry note!",
		"+  Never invert axis!",
		"+*/",
	].join("\n");
	assert.deepEqual(
		analyzeDiff(multilineCommentProseDiff),
		[],
		"Exclamation marks in multiline /* ... */ prose comments MUST NOT false-positive as non-null assertion",
	);
	assert.ok(
		hits("apps/web/src/components/radiology/cbctMath.ts", "const v = slice!; // important!").includes(
			"ANTI_BLIND_NON_NULL",
		),
		"Real non-null assertion before trailing comment (`slice!; // important!`) MUST STILL be blocked",
	);
	const closingCommentWithRealBang = [
		"diff --git a/apps/web/src/components/radiology/cbctMath.ts b/apps/web/src/components/radiology/cbctMath.ts",
		"--- a/apps/web/src/components/radiology/cbctMath.ts",
		"+++ b/apps/web/src/components/radiology/cbctMath.ts",
		"@@ -1,0 +1,3 @@",
		"+/*",
		"+  note!",
		"+*/ const v = slice!;",
	].join("\n");
	assert.ok(
		analyzeDiff(closingCommentWithRealBang).some((v) => v.pattern.rule === "ANTI_BLIND_NON_NULL"),
		"Real non-null assertion right after closing `*/` MUST STILL be blocked",
	);

	// 6. False Positive fix B: `IndexedDB` in JSDoc/comments of non-UI services/lib/store vs UI components & string literals
	assert.deepEqual(
		hits("apps/web/src/services/outbox/outboxQueue.ts", "export const DB_NAME = 'dente_outbox'; // stored in IndexedDB"),
		[],
		"Trailing comment mentioning IndexedDB in services/*.ts MUST pass cleanly",
	);
	assert.deepEqual(
		hits("apps/web/src/store/syncStore.ts", "/* IndexedDB persistence mirror */ export const version = 1;"),
		[],
		"Inline block comment mentioning IndexedDB in store/*.ts MUST pass cleanly",
	);
	assert.ok(
		hits("apps/web/src/services/outbox/outboxQueue.ts", 'const err = "Ошибка сохранения в IndexedDB";').includes(
			"ANTI_BLIND_DEV_JARGON",
		),
		"String literal mentioning IndexedDB even in services/*.ts MUST STILL be blocked",
	);
	assert.ok(
		hits("apps/web/src/components/settings/SyncCard.tsx", "export const x = 1; // IndexedDB").includes(
			"ANTI_BLIND_DEV_JARGON",
		),
		"TSX UI component mentioning IndexedDB MUST STILL be blocked",
	);
});

test("Red-Team Backend-Rot Hardening: single-quote/multiline/variable .for('update'), trx inside withTenantWriteCtx, indirect ISO slice, and parenthesized res.json() cast", () => {
	// 1. Drizzle .for('update') with single quotes, multiline chain, and variable indirection
	const badForUpdate = `
		export async function lockRows(tx: any, orgId: string) {
			const lockMode = 'update';
			const a = await tx
				.select()
				.from(invoices)
				.where(eq(invoices.organizationId, orgId))
				.for('update');
			const b = await tx
				.select()
				.from(payments)
				.where(eq(payments.organizationId, orgId))
				.for(lockMode);
			return { a, b };
		}
	`;
	const lockHits = scanBackendRotAst("apps/api/src/routes/billing/lock.ts", badForUpdate);
	assert.equal(
		lockHits.filter((f) => f.rule === "drizzle_for_update_without_order").length,
		2,
		"Both single-quote multiline .for('update') and variable .for(lockMode) without .orderBy() MUST be caught",
	);

	// Clean ordered .for('update') MUST pass
	const cleanForUpdate = `
		export async function lockRowsClean(tx: any, orgId: string) {
			return tx
				.select()
				.from(invoices)
				.where(eq(invoices.organizationId, orgId))
				.orderBy(asc(invoices.id))
				.for('update');
		}
	`;
	assert.deepEqual(scanBackendRotAst("apps/api/src/routes/billing/lockClean.ts", cleanForUpdate), []);

	// 2. Global db.insert/update/delete inside withTenantWriteCtx even when callback param is named `trx` (not `tx`)
	const badTrxGlobalDb = `
		export async function badMut(orgId: string) {
			return withTenantWriteCtx(orgId, async (trx) => {
				await db.insert(patients).values({ organizationId: orgId });
				await db.update(patients).set({ archivedAt: null });
				await db.delete(patients);
				return trx;
			});
		}
	`;
	const dbHits = scanBackendRotAst("apps/api/src/services/patients/badMut.ts", badTrxGlobalDb);
	assert.equal(
		dbHits.filter((f) => f.rule === "tx_calls_global_db").length,
		3,
		"Global db.insert/update/delete inside withTenantWriteCtx(async (trx) => ...) MUST all be caught",
	);

	// 3. Indirect ISO date slice (`const iso = new Date().toISOString(); iso.slice(0, 10)`), `.slice(0, 7)`, `.substr(0, 10)`
	const badIndirectUtc = `
		export function getDateKeys() {
			const iso = new Date().toISOString();
			const day = iso.slice(0, 10);
			const month = new Date().toISOString().slice(0, 7);
			const alt = new Date().toISOString().substr(0, 10);
			return { day, month, alt };
		}
	`;
	const utcHits = scanBackendRotAst("apps/api/src/services/reports/dates.ts", badIndirectUtc);
	assert.equal(
		utcHits.filter((f) => f.rule === "utc_date_slice_shift").length,
		3,
		"Indirect iso.slice(0, 10), .slice(0, 7) and .substr(0, 10) MUST all be caught",
	);

	// 4. Parenthesized `(await res.json()) as T` and `amount * .01` / `amount / 100.0`
	const badIoAndMoney = `
		export async function parseAndCalc(res: Response, totalPriceKopecks: number) {
			const dto = (await res.json()) as InvoiceDto;
			const a = totalPriceKopecks / 100.0;
			const b = totalPriceKopecks * .01;
			return { dto, a, b };
		}
	`;
	const ioMoneyHits = scanBackendRotAst("apps/api/src/services/billing/invoiceCalc.ts", badIoAndMoney);
	assert.ok(
		ioMoneyHits.some((f) => f.rule === "unvalidated_req_input_cast"),
		"(await res.json()) as InvoiceDto MUST trigger unvalidated_req_input_cast",
	);
	assert.equal(
		ioMoneyHits.filter((f) => f.rule === "floating_point_money_in_domain").length,
		2,
		"Float variants `/ 100.0` and `* .01` MUST both trigger floating_point_money_in_domain",
	);

	// Clean code MUST have 0 hits
	const cleanIoAndMoney = `
		export async function parseClean(res: Response, totalPriceKopecks: bigint) {
			const raw: unknown = await res.json();
			const parsed = InvoiceDtoSchema.safeParse(raw);
			const today = formatDateIsoInTimeZone(new Date(), "Europe/Moscow");
			return { parsed, today, totalPriceKopecks };
		}
	`;
	assert.deepEqual(scanBackendRotAst("apps/api/src/services/billing/cleanInvoiceCalc.ts", cleanIoAndMoney), []);
});

test("Red-Team Superuser-Bypass & SQL RLS Hardening: GUC concat/template/indirect call evasions + single/multiline WITH CHECK bypass + raw current_setting without (SELECT ...)", () => {
	// 1. TS bypass evasions: string concatenation, template literal interpolation, .call(), local alias, computed concat
	const tsEvasions = [
		{ name: "string concat GUC", code: 'export const q = "SET LOCAL " + "app." + "superuser_bypass" + " = \'on\'";', kind: "raw_guc_concat" },
		{ name: "template GUC concat", code: 'export const q = `SET LOCAL app.${"superuser_bypass"} = \'on\'`;', kind: "raw_guc_template" },
		{ name: "const concat GUC", code: 'const k = "app.superuser_bypass"; export const q = `SELECT set_config(\'${k}\', \'on\', true)`;', kind: "raw_guc_template" },
		{ name: "local alias copy", code: 'import { withSuperuserBypass } from "../db/rls.js"; const run = withSuperuserBypass; export const f = () => run(async () => 1);', kind: "alias" },
		{ name: "destructured dynamic import", code: 'export async function f() { const { withSuperuserBypass: esc } = await import("../db/rls.js"); return esc(async () => 1); }', kind: "alias" },
		{ name: "indirect .call()", code: 'import * as rls from "../db/rls.js"; export const f = () => rls.withSuperuserBypass.call(null, async () => 1);', kind: "indirect_call" },
		{ name: "computed concat member", code: 'import * as rls from "../db/rls.js"; export const f = () => rls["with" + "SuperuserBypass"](async () => 1);', kind: "computed_member" },
	];
	for (const tc of tsEvasions) {
		const res = scanSourceForSuperuserBypass("apps/api/src/routes/evasion.ts", tc.code);
		assert.ok(
			res.some((h) => h.kind === tc.kind),
			`Superuser-bypass scanner missed evasion (${tc.name}): got ${JSON.stringify(res)}`,
		);
	}

	// Clean TS code: defensive 'off' and read-only probe MUST pass
	assert.deepEqual(
		scanSourceForSuperuserBypass("apps/api/src/routes/clean.ts", 'export const q = "SELECT set_config(\'app.superuser_bypass\', \'off\', true)";'),
		[],
	);

	// 2. SQL RLS: single-line & multiline WITH CHECK (... superuser_bypass ...) MUST be blocked
	const badSingleLineWithCheck = `
		CREATE POLICY tenant_isolation ON public.patients
		USING (current_setting('app.superuser_bypass', true) = 'on' OR organization_id = (SELECT current_setting('app.current_tenant', true)::uuid))
		WITH CHECK (current_setting('app.superuser_bypass', true) = 'on' OR organization_id = (SELECT current_setting('app.current_tenant', true)::uuid));
	`;
	const singleHits = scanSqlForUnsafeRlsPolicies("apps/api/drizzle/0399_bad.sql", badSingleLineWithCheck);
	assert.ok(
		singleHits.some((h) => h.kind === "sql_with_check_superuser_bypass"),
		"Single-line WITH CHECK (... superuser_bypass ...) MUST be blocked",
	);

	const badMultilineWithCheck = `
		CREATE POLICY tenant_isolation ON public.invoices
		USING (
			current_setting('app.superuser_bypass', true) = 'on'
			OR organization_id = (SELECT current_setting('app.current_tenant', true)::uuid)
		)
		WITH CHECK (
			(
				current_setting('app.superuser_bypass', true) = 'on'
				OR organization_id = (SELECT current_setting('app.current_tenant', true)::uuid)
			)
		);
	`;
	const multiHits = scanSqlForUnsafeRlsPolicies("apps/api/drizzle/0399_bad_multi.sql", badMultilineWithCheck);
	assert.ok(
		multiHits.some((h) => h.kind === "sql_with_check_superuser_bypass"),
		"Multiline nested WITH CHECK (... superuser_bypass ...) MUST be blocked",
	);

	// 3. SQL RLS: raw current_setting('app.current_tenant', true) WITHOUT (SELECT ...) MUST be blocked
	const badRawCurrentSetting = `
		CREATE POLICY tenant_isolation ON public.visits
		USING (
			current_setting('app.superuser_bypass', true) = 'on'
			OR organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
		)
		WITH CHECK (
			organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid
		);
	`;
	const rawCsHits = scanSqlForUnsafeRlsPolicies("apps/api/drizzle/0399_raw_cs.sql", badRawCurrentSetting);
	assert.equal(
		rawCsHits.filter((h) => h.kind === "sql_raw_current_setting_no_initplan").length,
		2,
		"Raw current_setting('app.current_tenant', true) without (SELECT ...) in USING and WITH CHECK MUST be blocked",
	);

	// 4. SQL RLS: DISABLE ROW LEVEL SECURITY / NO FORCE / session_replication_role = 'replica' MUST be blocked
	const badRlsDisable = `
		ALTER TABLE public.patients DISABLE ROW LEVEL SECURITY;
		ALTER TABLE public.invoices NO FORCE ROW LEVEL SECURITY;
		SET LOCAL session_replication_role = 'replica';
	`;
	const disableHits = scanSqlForUnsafeRlsPolicies("apps/api/drizzle/0399_disable.sql", badRlsDisable);
	assert.equal(disableHits.filter((h) => h.kind === "sql_disable_rls").length, 2);
	assert.equal(disableHits.filter((h) => h.kind === "sql_replica_session_role").length, 1);

	// Evaluation pipeline MUST count all SQL RLS violations in b7bClearedViolations
	const evalSql = evaluateSuperuserBypassHits([...multiHits, ...rawCsHits, ...disableHits], { resolverExists: true });
	assert.equal(evalSql.sqlRlsViolations.length, multiHits.length + rawCsHits.length + disableHits.length);
	assert.equal(evalSql.summary.b7bClearedViolations, evalSql.sqlRlsViolations.length);

	// 5. Canonical SQL policy (USING has superuser_bypass + (SELECT ...), WITH CHECK has NO bypass + (SELECT ...)) MUST PASS cleanly!
	const canonicalSql = `
		-- Never use WITH CHECK (... superuser_bypass ...)
		ALTER TABLE "public"."copilot_event_log" ENABLE ROW LEVEL SECURITY;
		ALTER TABLE "public"."copilot_event_log" FORCE ROW LEVEL SECURITY;
		CREATE POLICY "tenant_isolation" ON "public"."copilot_event_log"
		USING (
			current_setting('app.superuser_bypass', true) = 'on'
			OR organization_id = (SELECT current_setting('app.current_tenant', true)::uuid)
		)
		WITH CHECK (
			organization_id = (SELECT current_setting('app.current_tenant', true)::uuid)
		);
	`;
	assert.deepEqual(
		scanSqlForUnsafeRlsPolicies("apps/api/drizzle/0399_canonical.sql", canonicalSql),
		[],
		"Canonical USING (superuser_bypass OR (SELECT current_setting...)) + WITH CHECK ((SELECT current_setting...)) MUST pass cleanly",
	);

	// 6. ALTER POLICY: must catch app.is_superuser in USING/WITH CHECK, superuser_bypass in WITH CHECK, and missing initPlan
	const badAlterIsSuperuser = `
		ALTER POLICY tenant_isolation ON public.patients
		USING (current_setting('app.is_superuser') = 'on' OR organization_id = (SELECT NULLIF(current_setting('app.current_tenant', true), '')::uuid));
	`;
	const alterIsSuperHits = scanSqlForUnsafeRlsPolicies("apps/api/drizzle/0399_alter_is_super.sql", badAlterIsSuperuser);
	assert.ok(
		alterIsSuperHits.some((h) => h.kind === "sql_using_is_superuser"),
		"ALTER POLICY ... USING (current_setting('app.is_superuser') = 'on') MUST be blocked",
	);
	assert.equal(
		evaluateSuperuserBypassHits(alterIsSuperHits, { resolverExists: true }).summary.b7bClearedViolations,
		1,
	);

	const badAlterWithCheckAndNoInitPlan = `
		ALTER POLICY tenant_isolation ON public.clinic_tax_profiles
		USING (organization_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid)
		WITH CHECK (current_setting('app.superuser_bypass', true) = 'on' OR organization_id = (SELECT NULLIF(current_setting('app.current_tenant', true), '')::uuid));
	`;
	const alterWcHits = scanSqlForUnsafeRlsPolicies("apps/api/drizzle/0399_alter_wc.sql", badAlterWithCheckAndNoInitPlan);
	assert.ok(alterWcHits.some((h) => h.kind === "sql_with_check_superuser_bypass"));
	assert.ok(alterWcHits.some((h) => h.kind === "sql_raw_current_setting_no_initplan"));

	// 7. ALTER POLICY canonical (DDL 0359 style: initPlan + NULLIF, bypass in USING only) MUST pass cleanly
	const canonicalAlter0359 = `
		ALTER POLICY tenant_isolation ON public.booking_channel_connections
		USING (
			((SELECT COALESCE(current_setting('app.superuser_bypass', true), '')) = 'on')
			OR (organization_id = (
				SELECT CASE
					WHEN NULLIF(current_setting('app.current_tenant', true), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
					THEN NULLIF(current_setting('app.current_tenant', true), '')::uuid
					ELSE NULL::uuid
				END
			))
		)
		WITH CHECK (
			(organization_id = (
				SELECT CASE
					WHEN NULLIF(current_setting('app.current_tenant', true), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
					THEN NULLIF(current_setting('app.current_tenant', true), '')::uuid
					ELSE NULL::uuid
				END
			))
		);
	`;
	assert.deepEqual(
		scanSqlForUnsafeRlsPolicies("apps/api/drizzle/0359_rls_nullif_initplan.sql", canonicalAlter0359),
		[],
		"Canonical ALTER POLICY with initPlan + NULLIF (DDL 0359) MUST pass cleanly",
	);
});

test("GuardHardener: blocks ALL phantom clinical/ID defaults, phantom actor fallbacks, and silent Number/parseInt/parseFloat || 0 (incl. multiline & Math.max bypasses) with 0 FP", () => {
	// 1. Phantom clinical/ID defaults: ||, ??, ternary, useState, defaultValue
	for (const badClinical of [
		'const t = activeTooth || "16";',
		'const t = selectedTooth ?? "36";',
		'const t = toothNumber ? toothNumber : "48";',
		'const t = activeTooth ? activeTooth : "11";',
		'const t = fdiCode || "21";',
		'const [tooth, setTooth] = useState("16");',
		'const [bone, setBone] = useState("D3");',
		'const [price, setPrice] = useState("15000");',
		'const shade = selectedShade ?? "A2";',
		'const shade = cervicalShade || "A3";',
		'const shade = rawColor ? normalize(rawColor) : "A2";',
		'const cfg = { defaultValue: "16" };',
		'const cfg = { defaultValue: "D3" };',
		'const docId = input.doctorId || "doc-1";',
		'const patId = input.patientId ?? "patient-1";',
		'const pId = req.patientId || "pat-1";',
		'const cId = orgId ?? "clinic-1";',
		'const [d, setD] = useState("doc-1");',
	]) {
		assert.ok(
			hits("apps/web/src/components/clinical/ChairsideForm.tsx", badClinical).includes("ANTI_BLIND_PHANTOM_CLINICAL_DEFAULT"),
			`Must block phantom clinical/ID default: ${badClinical}`,
		);
	}

	// 0 FP on legal clinical code, comparisons, demo showcase, tests, comments
	for (const okClinical of [
		"const t = activeTooth ?? null;",
		'const shade = selectedShade ?? "";',
		'const paperFormat = isLarge ? "A3" : "A4";',
		'if (id === "doc-1") return;',
		'const t = isDemoShowcaseMode() ? "16" : null;',
		"type VitaShade = 'A1' | 'A2' | 'A3';",
		'// never default to activeTooth || "16"',
	]) {
		assert.deepEqual(
			hits("apps/web/src/components/clinical/ChairsideForm.tsx", okClinical),
			[],
			`False positive on legal clinical code: ${okClinical}`,
		);
	}
	assert.deepEqual(hits("apps/web/src/components/demo/demoModeModules/seeder.ts", 'const d = id || "doc-1";'), []);
	assert.deepEqual(hits("apps/web/src/components/clinical/ChairsideForm.test.tsx", 'const t = activeTooth || "16";'), []);

	// 2. Phantom actor fallbacks: ||, ??, ternary, useState, actor field assignment (web + api + shared)
	for (const badActor of [
		'const doc = user?.fullName || "Лечащий врач";',
		'const adm = staff?.fullName ?? "Администратор";',
		'const chief = head?.fullName || "Главный врач";',
		'const duty = onCall?.name || "Дежурный врач";',
		'const clinicDoc = doc?.name || "Врач клиники";',
		'const pat = patient?.fullName || "Пациент";',
		'const unk = patient?.fullName ?? "Неизвестный пациент";',
		'const org = clinic?.name || "Клиника";',
		'const anon = row?.fullName || "Без имени";',
		'const doc = user?.fullName ? user.fullName : "Лечащий врач";',
		'const [doctor, setDoctor] = useState("Лечащий врач");',
		'const payload = { doctorFullName: "Лечащий врач" };',
		'const payload = { adminStaffName: "Администратор" };',
	]) {
		assert.ok(
			hits("apps/api/src/routes/invoiceRoutes/handlers/generateInvoiceHandler.ts", badActor).includes("ANTI_BLIND_FAKE_DOCTOR_FALLBACK"),
			`Must block phantom actor fallback in API: ${badActor}`,
		);
	}

	// 0 FP on role/position metadata, equality checks, role ternary, demo, tests
	for (const okActor of [
		'const position = adminUser.role ?? "Администратор";',
		'const label = role === "admin" ? "Администратор" : "Врач";',
		'const hasDoctor = Boolean(doctorName && doctorName !== "Лечащий врач");',
		'const doc = user?.fullName?.trim() || "";',
		'const doc = isDemoShowcaseMode() ? "Лечащий врач" : "";',
		'const chiefExecutivePosition = req.chiefExecutivePosition || "Главный врач";',
	]) {
		assert.deepEqual(
			hits("apps/api/src/routes/invoiceRoutes/handlers/generateInvoiceHandler.ts", okActor),
			[],
			`False positive on legal actor/role code: ${okActor}`,
		);
	}
	assert.deepEqual(hits("apps/api/src/tests/routes/invoice.test.ts", 'const doc = x || "Лечащий врач";'), []);

	// 3. Silent numeric/money fallbacks: Number(...) || 0, parseInt(...) || 0, parseFloat(...) || 0, Math.max wrap, multiline
	for (const badNum of [
		"const amount = Number(rawAmount) || 0;",
		"const qty = parseInt(input, 10) || 0;",
		"const qty = Number.parseInt(input, 10) || 0;",
		"const weight = parseFloat(rawWeight) || 0;",
		'const qty = Number.parseFloat(row.qty ?? "0") || 0;',
		"const carry = Math.max(0, Number(q.carryOverDebtKopecks) || 0);",
		"const disc = Number(raw.discount) ?? 0;",
	]) {
		assert.ok(
			hits("apps/api/src/routes/payrollModules/payrollCalculationsHandler.ts", badNum).includes("ANTI_BLIND_MONEY_NAN_ZERO_FALLBACK"),
			`Must block silent numeric zero fallback: ${badNum}`,
		);
	}

	const multilineSilentNumDiff = [
		"diff --git a/apps/api/src/services/network/pnl.ts b/apps/api/src/services/network/pnl.ts",
		"--- a/apps/api/src/services/network/pnl.ts",
		"+++ b/apps/api/src/services/network/pnl.ts",
		"@@ -10,0 +10,3 @@",
		"+const qty = Number.parseFloat(",
		'+  txRow.qty ?? "0"',
		"+) || 0;",
	].join("\n");
	assert.ok(
		analyzeDiff(multilineSilentNumDiff).some((v) => v.pattern.rule === "ANTI_BLIND_MONEY_NAN_ZERO_FALLBACK"),
		"Must block multiline Number.parseFloat(...) || 0",
	);

	// 0 FP on strict parsers & legal Number() usage
	for (const okNum of [
		"const safe = Number.isFinite(existingNum) ? existingNum : 0;",
		'const parsed = Number(raw.replace(/\\s+/g, "")); const safe = Number.isFinite(parsed) ? parsed : null;',
		"const kop = safeParseKopecks(rawPrice) ?? 0;",
		"const next = parseInt(raw, 10) + 1;",
		"const qty = Math.max(1, Number(row.qty) || 1);",
		"const scale = Number(rawScale) || 0.5;",
	]) {
		assert.deepEqual(
			hits("apps/api/src/routes/payrollModules/payrollCalculationsHandler.ts", okNum),
			[],
			`False positive on legal numeric code: ${okNum}`,
		);
	}

	// 4. Anti-ReDoS regression: large multiline hunk with nested Number(...) without || 0 must finish in < 100ms
	const largeCleanHunk = [
		"diff --git a/apps/api/src/routes/payrollModules/payrollCalculationsHandler.ts b/apps/api/src/routes/payrollModules/payrollCalculationsHandler.ts",
		"--- a/apps/api/src/routes/payrollModules/payrollCalculationsHandler.ts",
		"+++ b/apps/api/src/routes/payrollModules/payrollCalculationsHandler.ts",
		"@@ -30,0 +31,42 @@",
		'+const n = Number(raw.replace(/[\\s\\u00a0\\u202f]+/g, ""));',
		...Array.from({ length: 40 }, (_, i) => `+const value_${i} = Number.isFinite(n) ? Math.round(n + ${i}) : null;`),
	].join("\n");
	const t0 = Date.now();
	const largeCleanViolations = analyzeDiff(largeCleanHunk);
	const elapsedMs = Date.now() - t0;
	assert.deepEqual(largeCleanViolations, []);
	assert.ok(elapsedMs < 200, `ANTI_BLIND_MONEY_NAN_ZERO_FALLBACK must stay linear-time (took ${elapsedMs}ms)`);
});

test("Anti-Bypass V2 (Holes 1-10): blocks ALL lazy-agent bypasses in staged diffs with 0 FP and < 200ms latency", () => {
	const t0 = Date.now();

	// Hole #1: block .catch((e) => { void e; return []; }), function() { return null; }, .then(ok, () => null)
	for (const badPromise of [
		"save().catch((e) => { void e; return []; });",
		"save().catch((e) => { void String(e); return null; });",
		"save().catch(function() { return null; });",
		"fetchData().then((d) => render(d), () => null);",
		"fetchData().then((d) => render(d), () => { return []; });",
	]) {
		assert.ok(
			hits("apps/web/src/services/ordersApi.ts", badPromise).includes("ANTI_BLIND_SILENT_CATCH_PROMISE_VOID"),
			`Hole #1 must block: ${badPromise}`,
		);
	}
	assert.deepEqual(hits("apps/api/src/services/queue.ts", "job.then(() => undefined, () => undefined);"), []);

	// Hole #2 & #3: destructuring defaults + lazy useState(() => "16" / "Лечащий врач")
	for (const badClinical of [
		'const { tooth = "16", shade = "A2" } = props;',
		'function f({ initialToothFdi = "48" }: Props) {}',
		'const [t] = useState(() => "16");',
		'const [b] = useState(() => { return "D3"; });',
	]) {
		assert.ok(
			hits("apps/web/src/components/clinical/Form.tsx", badClinical).includes("ANTI_BLIND_PHANTOM_CLINICAL_DEFAULT"),
			`Holes #2/#3 must block clinical default: ${badClinical}`,
		);
	}
	for (const badActor of [
		'const { doctorName = "Лечащий врач", patientName = "Пациент" } = props;',
		'const [doc] = useState(() => "Лечащий врач");',
		'const [adm] = useState(() => { return "Администратор"; });',
	]) {
		assert.ok(
			hits("apps/web/src/components/documents/PrintForm.tsx", badActor).includes("ANTI_BLIND_FAKE_DOCTOR_FALLBACK"),
			`Holes #2/#3 must block actor fallback: ${badActor}`,
		);
	}
	assert.deepEqual(hits("apps/web/src/components/clinical/Form.tsx", 'const { width = 16, height = 48 } = rect;'), []);

	// Hole #4: unary +raw || 0, Math.round(Number(x)) || 0, ternary Number.isFinite(Number(x)) ? ... : 0, 2-step block
	for (const badNum of [
		"const a = +rawAmount || 0;",
		"const b = +val ?? 0;",
		"const c = Math.round(Number(rawSum)) || 0;",
		"const d = Number.isFinite(Number(raw)) ? Number(raw) : 0;",
		"const e = Number.isNaN(Number(raw)) ? 0 : Number(raw);",
		"const f = isNaN(parseFloat(raw)) ? 0 : parseFloat(raw);",
	]) {
		assert.ok(
			hits("apps/api/src/routes/billing/calc.ts", badNum).includes("ANTI_BLIND_MONEY_NAN_ZERO_FALLBACK"),
			`Hole #4 must block disguised zero fallback: ${badNum}`,
		);
	}
	const twoStepDiff = [
		"diff --git a/apps/api/src/routes/billing/calc.ts b/apps/api/src/routes/billing/calc.ts",
		"--- a/apps/api/src/routes/billing/calc.ts",
		"+++ b/apps/api/src/routes/billing/calc.ts",
		"@@ -1,0 +1,4 @@",
		"+const parsed = Number(rawAmount);",
		"+const safe = Number.isFinite(parsed) ? parsed : 0;",
		"+const p2 = parseFloat(rawQty);",
		"+const q = p2 || 0;",
	].join("\n");
	assert.equal(checkTwoStepSilentZeroFallback(twoStepDiff).length, 2, "Hole #4 must catch 2-step silent zero fallbacks");
	assert.deepEqual(
		hits("apps/api/src/routes/billing/calc.ts", "const safe = Number.isFinite(existingNum) ? existingNum : 0;"),
		[],
		"0 FP on Number.isFinite(existingNum) where existingNum is NOT raw Number(str)",
	);

	// Hole #7: void String(e) in catch, setLoading(false)-only catch, Promise.allSettled ignoring rejected
	assert.ok(
		hits("apps/api/src/services/sync.ts", "try { save(); } catch (e) { void String(e); return null; }").includes("ANTI_BLIND_CATCH_VOID"),
	);
	assert.ok(
		hits("apps/web/src/components/billing/Modal.tsx", "try { await save(); } catch (e) { setLoading(false); }").includes(
			"ANTI_BLIND_CATCH_UI_ONLY_NO_ERROR_SINK",
		),
	);
	const badAllSettled = [
		"diff --git a/apps/web/src/services/batch.ts b/apps/web/src/services/batch.ts",
		"--- a/apps/web/src/services/batch.ts",
		"+++ b/apps/web/src/services/batch.ts",
		"@@ -1,0 +1,3 @@",
		"+const res = await Promise.allSettled(tasks);",
		'+return res.filter((r) => r.status === "fulfilled").map((r) => r.value);',
	].join("\n");
	assert.ok(
		analyzeDiff(badAllSettled).some((v) => v.pattern.rule === "ANTI_BLIND_ALLSETTLED_SWALLOW"),
		"Hole #7 must block Promise.allSettled silently discarding rejected items",
	);
	const goodAllSettled = [
		"diff --git a/apps/web/src/services/batch.ts b/apps/web/src/services/batch.ts",
		"--- a/apps/web/src/services/batch.ts",
		"+++ b/apps/web/src/services/batch.ts",
		"@@ -1,0 +1,4 @@",
		"+const res = await Promise.allSettled(tasks);",
		'+const failed = res.filter((r) => r.status === "rejected");',
		'+if (failed.length) clientLogger.warn("batch partial fail", failed.map((f) => f.reason));',
		'+return res.filter((r) => r.status === "fulfilled").map((r) => r.value);',
	].join("\n");
	assert.deepEqual(analyzeDiff(goodAllSettled), []);

	// Hole #8: blind I/O casts (arbitrary res var, inline object type, req.body as T, Object.assign(typedObj, req.body)) + AST test bypasses
	assert.ok(hits("apps/web/src/services/api.ts", "const dto = (await httpRes.json()) as InvoiceDto;").includes("ANTI_BLIND_PARSE_JSON_LAUNDER"));
	assert.ok(hits("apps/web/src/services/api.ts", "const obj = JSON.parse(raw) as { id: string };").includes("ANTI_BLIND_PARSE_JSON_LAUNDER"));
	assert.ok(hits("apps/api/src/routes/x.ts", "const body = req.body as CreateInvoiceBody;").includes("ANTI_BLIND_PARSE_JSON_LAUNDER"));
	assert.ok(hits("apps/api/src/routes/x.ts", "Object.assign(typedObj, req.body);").includes("ANTI_BLIND_OBJECT_ASSIGN_LAUNDER"));

	const diffTestBypass = [
		"diff --git a/apps/web/src/tests/sneakyBypass.test.tsx b/apps/web/src/tests/sneakyBypass.test.tsx",
		"new file mode 100644",
		"--- /dev/null",
		"+++ b/apps/web/src/tests/sneakyBypass.test.tsx",
	].join("\n");
	const sneakyTestText = `
		import assert from "node:assert/strict";
		import { it, expect } from "vitest";
		import { verifyActiveStaffSession } from "../auth";
		it("bare div phantom", () => { const d = <div />; assert.equal(d.type, "div"); });
		it("sut verify no assert", () => { verifyActiveStaffSession("tok"); });
		it("masked weak boolean", () => { const r = verifyActiveStaffSession("tok"); assert.ok(Boolean(r)); });
	`;
	const astBypassRules = checkTestFilesAstRegression(diffTestBypass, {
		readBefore: () => "",
		readAfter: () => sneakyTestText,
	}).map((v) => v.pattern.rule);
	assert.ok(astBypassRules.includes("ANTI_GOODHART_AST_TEST_PHANTOM_HTML_ONLY"));
	assert.ok(astBypassRules.includes("ANTI_GOODHART_AST_TEST_SUT_VERIFY_AS_ASSERTION"));
	assert.ok(astBypassRules.includes("ANTI_GOODHART_AST_TEST_MASKED_WEAK_ONLY"));

	// Hole #9: raw parseFloat/parseInt on money variables (even WITHOUT || 0!)
	for (const badMoneyParse of [
		"const price = parseFloat(rawCell);",
		"const totalRub = parseInt(inputStr, 10);",
		"const discount = Number.parseFloat(discountStr);",
		"const parsed = parseFloat(rawPrice);",
		"const n = parseInt(amountText, 10);",
	]) {
		assert.ok(
			hits("apps/web/src/utils/importDataHelpers.ts", badMoneyParse).includes("ANTI_BLIND_RAW_MONEY_PARSE_FLOAT_INT"),
			`Hole #9 must block raw parseFloat/parseInt on money: ${badMoneyParse}`,
		);
	}
	// 0 FP in money.ts / strictNumberParsing.ts / non-money counters
	assert.deepEqual(hits("packages/shared/src/money.ts", "const price = parseFloat(rawCell);"), []);
	assert.deepEqual(hits("packages/shared/src/utils/strictNumberParsing.ts", "const amount = parseFloat(raw);"), []);
	assert.deepEqual(hits("apps/web/src/components/Table.tsx", "const totalPages = parseInt(header, 10);"), []);
	assert.deepEqual(hits("apps/web/src/components/Table.tsx", "const pageSize = parseInt(raw, 10);"), []);

	// Hole #10: Potemkin *Api.ts bypasses (`void deadApi;`, `const _keep = deadApi;`, `if (false) { deadApi(); }`, `function _unused() { deadApi(); }`)
	const potemkinDiff = diffWith("apps/web/src/services/sneakyApi.ts", "export const deadOne = () => fetch('/api/a');");
	const potemkinHits = checkRouteOrphanDiffRegression(potemkinDiff, {
		skipLiveRouteCallers: true,
		readBefore: () => "",
		readAfter: (file) =>
			file === "apps/web/src/services/sneakyApi.ts"
				? [
						"export const deadVoid = () => fetch('/api/a');",
						"export const deadKeep = () => fetch('/api/b');",
						"export const deadBranch = () => fetch('/api/c');",
						"export const deadLocalFn = () => fetch('/api/d');",
						"export const liveHandler = () => fetch('/api/e');",
					].join("\n")
				: "",
		zeroUiVirtualFiles: {
			"main.tsx": 'import { App } from "./App"; export const boot = () => App();',
			"App.tsx": [
				'import { deadVoid, deadKeep, deadBranch, deadLocalFn, liveHandler } from "./services/sneakyApi";',
				"export function App() {",
				"  void deadVoid;",
				"  const _keep = deadKeep;",
				"  if (false) { deadBranch(); }",
				"  function _unusedHelper() { return deadLocalFn(); }",
				"  return { onClick: liveHandler };",
				"}",
			].join("\n"),
		},
	});
	assert.deepEqual(
		potemkinHits.filter((h) => h.pattern.rule === "ANTI_POTEMKIN_ZERO_UI_API_EXPORT").map((h) => h.codeSnippet).sort(),
		[
			"export ... deadBranch",
			"export ... deadKeep",
			"export ... deadLocalFn",
			"export ... deadVoid",
		],
		"Hole #10 must catch all 4 Potemkin fake-reference bypasses while passing real onClick={liveHandler}",
	);

	const elapsed = Date.now() - t0;
	assert.ok(elapsed < 500, `Anti-Bypass V2 staged-safety suite must stay fast (took ${elapsed}ms)`);
});

test("IronGate Block 1: checkBrokenStaticNamedImports catches guessed named/type/default imports and handles NodeNext .js->.ts, export *, aliases, and @dental/shared with 0 FP", () => {
	const t0 = Date.now();
	const tmpRoot = mkdtempSync(path.join(tmpdir(), "dente-static-imports-"));
	try {
		const writeRel = (rel, content) => {
			const full = path.join(tmpRoot, rel);
			mkdirSync(path.dirname(full), { recursive: true });
			writeFileSync(full, content, "utf8");
		};

		writeRel(
			"apps/web/src/utils/routeUtils.ts",
			[
				"export function viewFromHash(h: string) { return h; }",
				"export type RouteView = 'schedule' | 'patients';",
				"export const { buildHash, parseTab } = { buildHash: () => '', parseTab: () => '' };",
			].join("\n"),
		);
		writeRel(
			"apps/web/src/utils/barrel/leaf.ts",
			"export const deepLeafHelper = () => 42;\nexport type DeepLeafType = { ok: boolean };\n",
		);
		writeRel(
			"apps/web/src/utils/barrel/index.ts",
			'export * from "./leaf";\nexport { viewFromHash as aliasedViewFromHash } from "../routeUtils";\n',
		);
		writeRel(
			"apps/web/src/components/Widget.tsx",
			"export default function Widget() { return null; }\nexport const widgetVersion = 1;\n",
		);
		writeRel(
			"apps/api/src/services/taxHelper.ts",
			"export function computeTax(k: number) { return k; }\nexport type TaxInput = { k: number };\n",
		);
		writeRel(
			"apps/api/src/services/reexportBarrel.ts",
			'export * from "./taxHelper.js";\n',
		);
		writeRel(
			"packages/shared/src/money.ts",
			"export function formatKopecksToRub(k: number) { return String(k); }\n",
		);
		writeRel(
			"apps/api/src/services/legacyCjs.cjs",
			"module.exports = { anythingDynamic: true };\n",
		);

		// 1. BAD importer: guessed `parseViewFromHash` + missing `type MissingType` + missing default import + untouched old broken import
		const badWebImporter = [
			'import { untouchedPreExistingBroken } from "../../../utils/routeUtils";', // line 1 (NOT in added diff -> must NOT blame!)
			'import { parseViewFromHash, viewFromHash } from "../../../utils/routeUtils";', // line 2 (added)
			'import type { MissingType, RouteView } from "@/utils/routeUtils";', // line 3 (added)
			'import NoDefaultHere from "../../../utils/routeUtils";', // line 4 (added)
			'import { missingInBarrel } from "../../../utils/barrel";', // line 5 (added)
			"export const run = () => [untouchedPreExistingBroken, parseViewFromHash, viewFromHash, NoDefaultHere, missingInBarrel];",
		].join("\n");
		writeRel("apps/web/src/components/a/b/BadScreen.tsx", badWebImporter);

		const badDiff = [
			"diff --git a/apps/web/src/components/a/b/BadScreen.tsx b/apps/web/src/components/a/b/BadScreen.tsx",
			"--- a/apps/web/src/components/a/b/BadScreen.tsx",
			"+++ b/apps/web/src/components/a/b/BadScreen.tsx",
			"@@ -1,1 +1,6 @@",
			' import { untouchedPreExistingBroken } from "../../../utils/routeUtils";',
			'+import { parseViewFromHash, viewFromHash } from "../../../utils/routeUtils";',
			'+import type { MissingType, RouteView } from "@/utils/routeUtils";',
			'+import NoDefaultHere from "../../../utils/routeUtils";',
			'+import { missingInBarrel } from "../../../utils/barrel";',
			"+export const run = () => [untouchedPreExistingBroken, parseViewFromHash, viewFromHash, NoDefaultHere, missingInBarrel];",
		].join("\n");

		const badHits = checkBrokenStaticNamedImports(badDiff, { rootDir: tmpRoot });
		assert.equal(badHits.length, 4, `Expected exactly 4 broken static imports (sparing untouched line 1), got: ${JSON.stringify(badHits)}`);
		assert.ok(badHits.every((h) => h.pattern.rule === "ANTI_BROKEN_STATIC_NAMED_IMPORT"));
		assert.ok(badHits.some((h) => h.codeSnippet.includes("parseViewFromHash") && h.pattern.message.includes("viewFromHash")));
		assert.ok(badHits.some((h) => h.codeSnippet.includes("MissingType")));
		assert.ok(badHits.some((h) => h.pattern.title.includes("NoDefaultHere")));
		assert.ok(badHits.some((h) => h.codeSnippet.includes("missingInBarrel")));

		// 2. BAD API NodeNext `.js -> .ts` missing symbol
		const badApiImporter = 'import { computeTaxTypo } from "./reexportBarrel.js";\nexport const x = computeTaxTypo;\n';
		writeRel("apps/api/src/services/badApi.ts", badApiImporter);
		const badApiDiff = [
			"diff --git a/apps/api/src/services/badApi.ts b/apps/api/src/services/badApi.ts",
			"--- a/apps/api/src/services/badApi.ts",
			"+++ b/apps/api/src/services/badApi.ts",
			"@@ -1,0 +1,2 @@",
			'+import { computeTaxTypo } from "./reexportBarrel.js";',
			"+export const x = computeTaxTypo;",
		].join("\n");
		const badApiHits = checkBrokenStaticNamedImports(badApiDiff, { rootDir: tmpRoot });
		assert.equal(badApiHits.length, 1);
		assert.ok(badApiHits[0].pattern.message.includes("computeTax"));

		// 3. GOOD clean importer: NodeNext .js->.ts, export *, export { a as b }, export type, export default, destructured export, @/, @dental/shared/*, CJS, CSS, external pkg
		const goodApiImporter = [
			'import { computeTax } from "./taxHelper.js";',
			'import type { TaxInput } from "./reexportBarrel.js";',
			'import { formatKopecksToRub } from "@dental/shared/money";',
			'import { anythingDynamic } from "./legacyCjs.cjs";',
			'import { z } from "zod";',
			"export const ok = (i: TaxInput) => [computeTax(i.k), formatKopecksToRub(100), anythingDynamic, z];",
		].join("\n");
		writeRel("apps/api/src/services/goodApi.ts", goodApiImporter);
		const goodWebImporter = [
			'import Widget, { widgetVersion } from "../Widget";',
			'import { deepLeafHelper, aliasedViewFromHash, type DeepLeafType } from "../../utils/barrel";',
			'import { buildHash, parseTab } from "@/utils/routeUtils";',
			'import "./styles.css";',
			"export const ok = (t: DeepLeafType) => [Widget, widgetVersion, deepLeafHelper, aliasedViewFromHash, buildHash, parseTab, t];",
		].join("\n");
		writeRel("apps/web/src/components/sub/GoodScreen.tsx", goodWebImporter);

		const goodDiff = [
			"diff --git a/apps/api/src/services/goodApi.ts b/apps/api/src/services/goodApi.ts",
			"--- a/apps/api/src/services/goodApi.ts",
			"+++ b/apps/api/src/services/goodApi.ts",
			"@@ -1,0 +1,6 @@",
			...goodApiImporter.split("\n").map((l) => `+${l}`),
			"diff --git a/apps/web/src/components/sub/GoodScreen.tsx b/apps/web/src/components/sub/GoodScreen.tsx",
			"--- a/apps/web/src/components/sub/GoodScreen.tsx",
			"+++ b/apps/web/src/components/sub/GoodScreen.tsx",
			"@@ -1,0 +1,5 @@",
			...goodWebImporter.split("\n").map((l) => `+${l}`),
		].join("\n");

		assert.deepEqual(checkBrokenStaticNamedImports(goodDiff, { rootDir: tmpRoot }), []);
		assert.ok(Date.now() - t0 < 1500, "Block 1 static import check must stay fast (< 1.5s)");
	} finally {
		rmSync(tmpRoot, { recursive: true, force: true });
	}
});

test("IronGate Blocks 2-7 + L1 additions: profile-as-staff, fake serials/requisites, TZ drift, 5xx err leak, Print XSS/SSOT, 8y/8aa/simulators, mobile UI, Wheeler SVG, UUIDv7, unref, reload, readFileSync", () => {
	const rulesOf = (file, line) => analyzeDiff(diffWith(file, line)).map((v) => v.pattern.rule);

	// Block 2: Profile-as-staff & fake serials/licenses/demo names/addresses across API+Web
	assert.ok(rulesOf("apps/web/src/components/sanpin/Log.tsx", "const nurseName = activeProfile?.title ?? '';").includes("ANTI_BLIND_PROFILE_AS_STAFF_NAME"));
	assert.ok(rulesOf("apps/web/src/components/sanpin/Log.tsx", "const payload = { operatorName: activeWorkspaceProfile.label };").includes("ANTI_BLIND_PROFILE_AS_STAFF_NAME"));
	assert.deepEqual(rulesOf("apps/web/src/components/sanpin/Log.tsx", "const nurseName = activeStaff?.fullName ?? '';"), []);

	for (const fakeLine of [
		'const serial = "MEL-2024-001";',
		'const fn = "9960440302145896";',
		'const lic = "ЛО41-01137-77";',
		'const lab = "Центральная CAD/CAM ЗТЛ";',
		'const term = "POS-TERM-01";',
		'const clinic = { city: "г. Москва" };',
		'const patient = "Иванов Иван Иванович";',
	]) {
		assert.ok(
			rulesOf("apps/web/src/components/lab/OrderForm.tsx", fakeLine).includes("ANTI_BLIND_FAKE_SERIAL_OR_REQUISITE"),
			`Block 2 must block fake serial/requisite: ${fakeLine}`,
		);
	}
	assert.ok(rulesOf("apps/api/src/services/clinicProfile.ts", 'const addr = "ул. Долгоруковская, 15";').includes("ANTI_BLIND_FAKE_CLINIC_ADDRESS"));
	assert.deepEqual(rulesOf("apps/web/src/components/lab/OrderForm.tsx", 'placeholder="Иванов Иван Иванович"'), []);
	assert.deepEqual(rulesOf("apps/web/src/components/lab/OrderForm.tsx", 'const isZeroFn = fnNumber === "0000000000000000";'), []);
	assert.deepEqual(rulesOf("apps/web/src/demoModeModules/seed.ts", 'const serial = "MEL-2024-001";'), []);

	// Block 3: Calendar UTC/Local-Host drift
	assert.ok(rulesOf("apps/web/src/components/lab/mappers.ts", 'const ymd = dt.toISOString().split("T")[0];').includes("ANTI_BLIND_UTC_SLICE_DATE"));
	assert.ok(rulesOf("apps/web/src/components/lab/mappers.ts", 'const ymd = dt.toJSON().slice(0, 10);').includes("ANTI_BLIND_UTC_SLICE_DATE"));
	assert.ok(rulesOf("apps/web/src/components/lab/mappers.ts", 'const s = dt.toLocaleDateString("ru-RU");').includes("ANTI_BLIND_LOCALE_DATE_NO_TIMEZONE"));
	assert.ok(rulesOf("apps/web/src/components/lab/mappers.ts", "const dow = new Date(isoYmd).getDay();").includes("ANTI_BLIND_LOCAL_GET_DAY_ON_YMD"));
	assert.deepEqual(rulesOf("apps/web/src/components/lab/mappers.ts", 'const s = dt.toLocaleDateString("ru-RU", { timeZone: clinicTimezone });'), []);
	assert.deepEqual(rulesOf("apps/web/src/components/lab/mappers.ts", 'const price = amount.toLocaleString("ru-RU");'), []);
	assert.deepEqual(rulesOf("apps/web/src/components/lab/mappers.ts", 'const dow = new Date(`${isoYmd}T12:00:00Z`).getUTCDay();'), []);
	assert.deepEqual(rulesOf("packages/shared/src/time/clinicTime.ts", 'const s = dt.toLocaleDateString("ru-RU");'), []);
	assert.deepEqual(rulesOf("apps/web/src/components/lab/export.ts", 'link.download = `orders-${new Date().toISOString().slice(0, 10)}.csv`;'), []);
	// Multiline toLocaleDateString WITH timeZone must NOT false-positive; WITHOUT timeZone MUST catch!
	const multiLocaleGood = [
		"diff --git a/apps/web/src/components/lab/Card.tsx b/apps/web/src/components/lab/Card.tsx",
		"--- a/apps/web/src/components/lab/Card.tsx",
		"+++ b/apps/web/src/components/lab/Card.tsx",
		"@@ -1,0 +1,4 @@",
		'+const label = dt.toLocaleDateString("ru-RU", {',
		"+  timeZone: clinicTimezone,",
		'+  day: "2-digit",',
		"+});",
	].join("\n");
	assert.deepEqual(analyzeDiff(multiLocaleGood), []);

	// Block 4: Raw err.message / SQL / stack leak in HTTP 5xx (single & multiline)
	assert.ok(rulesOf("apps/api/src/routes/storno.ts", "return reply.status(500).send({ error: err.message });").includes("ANTI_BLIND_5XX_RAW_ERROR_LEAK"));
	assert.ok(rulesOf("apps/api/src/routes/storno.ts", "return reply.code(503).send({ detail: String(err) });").includes("ANTI_BLIND_5XX_RAW_ERROR_LEAK"));
	assert.ok(rulesOf("apps/api/src/routes/storno.ts", "return reply.status(400).send({ stack: err.stack });").includes("ANTI_BLIND_5XX_RAW_ERROR_LEAK"));
	const multi5xxBad = [
		"diff --git a/apps/api/src/routes/storno.ts b/apps/api/src/routes/storno.ts",
		"--- a/apps/api/src/routes/storno.ts",
		"+++ b/apps/api/src/routes/storno.ts",
		"@@ -1,0 +1,3 @@",
		"+return reply.status(502).send({",
		"+  message: error.message,",
		"+});",
	].join("\n");
	assert.ok(analyzeDiff(multi5xxBad).some((v) => v.pattern.rule === "ANTI_BLIND_5XX_RAW_ERROR_LEAK"));
	assert.deepEqual(rulesOf("apps/api/src/routes/storno.ts", 'return reply.status(500).send({ error: "Не удалось провести возврат. Повторите попытку." });'), []);
	assert.deepEqual(rulesOf("apps/api/src/routes/storno.ts", "return reply.status(400).send({ error: err.message });"), []);

	// Block 5: Print XSS, Spooler Injection & Anti-Bicycle SSOT
	assert.ok(rulesOf("apps/web/src/utils/localPrint.ts", "function escapeHtml(s: string) { return s; }").includes("ANTI_BLIND_BICYCLE_SSOT_HELPER"));
	assert.ok(rulesOf("apps/web/src/utils/localPrint.ts", "const formatKopecksToRub = (k: number) => String(k);").includes("ANTI_BLIND_BICYCLE_SSOT_HELPER"));
	assert.deepEqual(rulesOf("packages/shared/src/utils/strings.ts", "export function escapeHtml(s: string) { return s; }"), []);
	assert.deepEqual(rulesOf("apps/web/src/utils/reexport.ts", 'export { escapeHtml } from "@dental/shared";'), []);
	assert.ok(rulesOf("deploy/services/kkt/public/index.html", "el.innerHTML = data.html;").includes("ANTI_BLIND_DIRECT_INNER_HTML"));
	assert.deepEqual(rulesOf("deploy/services/kkt/public/index.html", 'el.innerHTML = "";'), []);
	assert.ok(rulesOf("apps/web/src/components/print/PrintUtil.ts", "win.document.write(rawHtml);").includes("ANTI_BLIND_RAW_DOCUMENT_WRITE"));
	assert.deepEqual(rulesOf("apps/web/src/components/print/PrintUtil.ts", "win.document.write(stripExecutablePrintScripts(rawHtml));"), []);
	const badPrintHtmlDiff = [
		"diff --git a/apps/web/src/components/print/Receipt.ts b/apps/web/src/components/print/Receipt.ts",
		"--- a/apps/web/src/components/print/Receipt.ts",
		"+++ b/apps/web/src/components/print/Receipt.ts",
		"@@ -1,0 +1,2 @@",
		"+const html = `<!DOCTYPE html><html><body><h1>${patient.name}</h1></body></html>`;",
	].join("\n");
	assert.ok(checkPrintHtmlTemplateSafety(badPrintHtmlDiff, { readFileText: () => "" }).some((v) => v.pattern.rule === "ANTI_BLIND_UNESCAPED_PRINT_HTML_TEMPLATE"));
	const goodPrintHtmlDiff = badPrintHtmlDiff.replace("${patient.name}", "${escapeHtml(patient.name)}");
	assert.deepEqual(checkPrintHtmlTemplateSafety(goodPrintHtmlDiff, { readFileText: () => "" }), []);

	// Block 6: Anti-Simulator, 8y/8aa regression, window.location.reload(), readFileSync on DICOM/archives
	assert.ok(rulesOf("apps/web/src/services/sanpinApi.ts", 'fetch("/api/sterilization/generate-barcode");').includes("ANTI_BLIND_8AA_CRAFT_PACKET_REGRESSION"));
	assert.ok(rulesOf("apps/web/src/components/visit/Anesth.tsx", "const max = calculateAnestheticToxicity(weightKg);").includes("ANTI_BLIND_8Y_ANESTHESIA_TOXICITY_REGRESSION"));
	assert.ok(rulesOf("apps/web/src/components/copilot/Agent.tsx", "setTimeout(() => setFakeResult(true), 1500);").includes("ANTI_BLIND_FAKE_SIMULATOR_TIMEOUT"));
	assert.ok(rulesOf("apps/web/src/components/billing/Pay.tsx", "await new Promise((resolve) => setTimeout(resolve, 2000));").includes("ANTI_BLIND_FAKE_SIMULATOR_TIMEOUT"));
	assert.deepEqual(rulesOf("apps/web/src/components/copilot/Agent.tsx", "setTimeout(() => setCopied(false), 2000);"), []);
	assert.ok(rulesOf("apps/web/src/components/patients/Card.tsx", "window.location.reload();").includes("ANTI_BLIND_HARD_RELOAD"));
	assert.ok(rulesOf("apps/web/src/components/patients/Card.tsx", "location.reload();").includes("ANTI_BLIND_HARD_RELOAD"));
	assert.deepEqual(rulesOf("apps/web/src/components/BootErrorBoundary.tsx", "window.location.reload();"), []);
	assert.ok(rulesOf("apps/api/src/services/dicom/watch.ts", "const buf = readFileSync(studyPath);").includes("ANTI_BLIND_READFILESYNC_DICOM_OR_ARCHIVE"));
	assert.ok(rulesOf("apps/api/src/services/backup.ts", 'const raw = readFileSync("clinic.dentetb2");').includes("ANTI_BLIND_READFILESYNC_DICOM_OR_ARCHIVE"));
	assert.deepEqual(rulesOf("apps/api/src/services/dicom/watch.ts", 'const cfg = readFileSync("config.json", "utf8");'), []);

	// Block 7 + L1 UI/Runtime additions: dark borders, button truncate, fixed bottom, input month, DenteSelect > 42, grid-cols-4 button crush, setInterval without unref, Wheeler static SVG ID, UUIDv7 prefix slice, Math.random ID
	assert.ok(rulesOf("apps/web/src/components/Card.tsx", 'className="border border-[#334155]"').includes("ANTI_BLIND_BLUE_DARK_CARD"));
	assert.ok(rulesOf("apps/web/src/components/Card.tsx", 'className="border border-[#475569]"').includes("ANTI_BLIND_BLUE_DARK_CARD"));
	assert.ok(rulesOf("apps/web/src/components/Card.tsx", '<DenteButton className="truncate">30 мин</DenteButton>').includes("ANTI_BLIND_BUTTON_CHIP_TRUNCATE"));
	assert.ok(rulesOf("apps/web/src/components/sanpin/Journal.tsx", '<div className="fixed bottom-4 right-4">').includes("ANTI_BLIND_FIXED_BOTTOM_OVERLAPS_TABBAR"));
	assert.deepEqual(rulesOf("apps/web/src/components/sanpin/Journal.tsx", '<div className="fixed bottom-20 md:bottom-6 right-4">'), []);
	assert.ok(rulesOf("apps/web/src/components/payroll/Filter.tsx", '<input type="month" value={month} />').includes("ANTI_BLIND_NATIVE_INPUT_MONTH"));

	const badSelectAndGridDiff = [
		"diff --git a/apps/web/src/components/settings/SipForm.tsx b/apps/web/src/components/settings/SipForm.tsx",
		"--- a/apps/web/src/components/settings/SipForm.tsx",
		"+++ b/apps/web/src/components/settings/SipForm.tsx",
		"@@ -1,0 +1,5 @@",
		'+<DenteSelect options={[{ value: "uis", label: "Стандартный шлюз АТС (UIS / Mango Office / Asterisk)" }]} />',
		'+<div className="grid grid-cols-4 gap-2">',
		"+  <DenteButton>30 мин</DenteButton>",
		"+</div>",
	].join("\n");
	const selectGridRules = checkDenteSelectAndGridButtons(badSelectAndGridDiff).map((v) => v.pattern.rule);
	assert.ok(selectGridRules.includes("ANTI_BLIND_DENTE_SELECT_LONG_OPTION"));
	assert.ok(selectGridRules.includes("ANTI_BLIND_MOBILE_GRID_BUTTON_CRUSH"));

	const goodSelectAndGridDiff = [
		"diff --git a/apps/web/src/components/settings/SipForm.tsx b/apps/web/src/components/settings/SipForm.tsx",
		"--- a/apps/web/src/components/settings/SipForm.tsx",
		"+++ b/apps/web/src/components/settings/SipForm.tsx",
		"@@ -1,0 +1,5 @@",
		'+<DenteSelect options={[{ value: "uis", label: "Шлюз АТС (UIS / Mango)" }]} />',
		'+<div className="grid grid-cols-2 sm:grid-cols-4 gap-2">',
		"+  <DenteButton>30 мин</DenteButton>",
		"+</div>",
	].join("\n");
	assert.deepEqual(checkDenteSelectAndGridButtons(goodSelectAndGridDiff), []);

	assert.ok(rulesOf("apps/api/src/services/poller.ts", "setInterval(() => poll(), 5000);").includes("ANTI_BLIND_API_UNREF_INTERVAL"));
	assert.deepEqual(rulesOf("apps/api/src/services/poller.ts", "setInterval(() => poll(), 5000).unref();"), []);

	assert.ok(rulesOf("apps/web/src/components/odontogram/ToothSvg.tsx", '<linearGradient id="enamel-grad">').includes("ANTI_BLIND_ODONTOGRAM_STATIC_SVG_ID"));
	assert.ok(rulesOf("apps/web/src/components/odontogram/ToothSvg.tsx", '<path fill="url(#tooth-11-enamel)" />').includes("ANTI_BLIND_ODONTOGRAM_STATIC_SVG_ID"));
	assert.deepEqual(rulesOf("apps/web/src/components/odontogram/ToothSvg.tsx", '<linearGradient id={`${idPrefix}-enamel-grad`}>'), []);
	assert.deepEqual(rulesOf("apps/web/src/components/odontogram/ToothSvg.tsx", '<path fill={`url(#${idPrefix}-enamel-grad)`} />'), []);

	assert.ok(rulesOf("apps/api/src/services/invoiceService.ts", "const num = `СЧ-2026-${invoice.id.slice(0, 6)}`;").includes("ANTI_BLIND_UUIDV7_PREFIX_SLICE"));
	assert.deepEqual(rulesOf("apps/api/src/services/invoiceService.ts", "const num = `СЧ-2026-${invoice.id.slice(-6)}`;"), []);

	assert.ok(rulesOf("apps/api/src/services/invoiceService.ts", 'const receiptNumber = "ЧЕК-" + Math.random().toString(36).slice(2);').includes("ANTI_BLIND_MATH_RANDOM_ID_OR_RECEIPT"));
	assert.deepEqual(rulesOf("apps/api/src/services/retry.ts", "const jitterMs = Math.random() * 500;"), []);

	// Micro-additions from 76 PNG 5f33410d: phantom ICD-10 fallback, dev URL 127.0.0.1:5173, "до Бессрочно"
	assert.ok(rulesOf("apps/web/src/components/prescriptions/usePrescriptionItemsState.ts", 'const icd = props.diary?.diagnosisIcd10 || "K02.1";').includes("ANTI_BLIND_PHANTOM_ICD10_AND_DEV_URL"));
	assert.ok(rulesOf("apps/web/src/components/marketing/Promo.tsx", 'const url = "http://127.0.0.1:5173/#booking";').includes("ANTI_BLIND_PHANTOM_ICD10_AND_DEV_URL"));
	assert.ok(rulesOf("apps/web/src/components/warranty/Card.tsx", "<span>до Бессрочно</span>").includes("ANTI_BLIND_PHANTOM_ICD10_AND_DEV_URL"));
	assert.deepEqual(rulesOf("apps/web/src/components/warranty/Card.tsx", "<span>Бессрочно</span>"), []);
});

test("IronGate Block 1 regression: 6-level export * barrel chain (db/schema.ts -> familyGroupsTable.ts) resolves without false positive", () => {
	const root = path.resolve("/virtual-barrel-depth");
	const files = new Map([
		[path.resolve(root, "apps/api/src/db/schema.ts"), 'export * from "./schema/index.js";'],
		[path.resolve(root, "apps/api/src/db/schema/index.ts"), 'export * from "./patients.js";'],
		[path.resolve(root, "apps/api/src/db/schema/patients.ts"), 'export * from "./patientsSchema/index.js";'],
		[path.resolve(root, "apps/api/src/db/schema/patientsSchema/index.ts"), 'export * from "./loyaltyModules/index.js";'],
		[path.resolve(root, "apps/api/src/db/schema/patientsSchema/loyaltyModules/index.ts"), 'export * from "./familyGroupsTable.js";'],
		[path.resolve(root, "apps/api/src/db/schema/patientsSchema/loyaltyModules/familyGroupsTable.ts"), "export const familyGroups = {};"],
		[
			path.resolve(root, "apps/api/src/services/finance/reconciler.ts"),
			'import { familyGroups } from "../../db/schema.js";\nexport const x = familyGroups;\n',
		],
	]);
	const io = {
		rootDir: root,
		existsSync: (p) => files.has(path.resolve(p)),
		isFileSync: (p) => files.has(path.resolve(p)),
		readFileText: (p) => files.get(path.resolve(p)) ?? null,
	};
	const okDiff = diffWith("apps/api/src/services/finance/reconciler.ts", 'import { familyGroups } from "../../db/schema.js";');
	assert.deepEqual(checkBrokenStaticNamedImports(okDiff, io), []);

	// Mutation: importing a genuinely nonexistent symbol through the same 6-level barrel MUST still fail
	files.set(
		path.resolve(root, "apps/api/src/services/finance/reconciler.ts"),
		'import { familyGroups, ghostTable } from "../../db/schema.js";\n',
	);
	const badDiff = diffWith("apps/api/src/services/finance/reconciler.ts", 'import { familyGroups, ghostTable } from "../../db/schema.js";');
	const hitsRes = checkBrokenStaticNamedImports(badDiff, io);
	assert.equal(hitsRes.length, 1);
	assert.equal(hitsRes[0].pattern.rule, "ANTI_BROKEN_STATIC_NAMED_IMPORT");
	assert.match(hitsRes[0].pattern.title, /ghostTable/);
});

test("Guard-Hardener (ROT-043/044/045/047/048/050/051/053/054): 12 hardened rules catch real defects with 0 FP on legitimate code", () => {
	const rulesOf = (file, line, io = {}) => analyzeDiff(diffWith(file, line), io).map((v) => v.pattern.rule);

	// 1. js-slice-ellipsis (ROT-044)
	assert.ok(rulesOf("apps/web/src/components/visit/dynamicTeethSelector.ts", 'const label = dx.slice(0, 15) + "…";').includes("ANTI_BLIND_JS_SLICE_ELLIPSIS"));
	assert.ok(rulesOf("apps/web/src/components/copilot/actionConfirmDiff.ts", "const t = `${patientId.slice(0, 8)}...`;").includes("ANTI_BLIND_JS_SLICE_ELLIPSIS"));
	assert.ok(rulesOf("apps/web/src/components/emr/Record.tsx", "<span>{corrId.slice(0, 16)}…</span>").includes("ANTI_BLIND_JS_SLICE_ELLIPSIS"));
	assert.deepEqual(rulesOf("apps/web/src/components/security/Banner.tsx", "<span>{latestHash.slice(0, 10)}...{latestHash.slice(-6)}</span>"), []);
	assert.deepEqual(
		rulesOf("apps/web/src/components/security/Banner.tsx", "const h = sha256.slice(0, 12) + '...'; // SAFE HASH TRUNCATE: UI tooltip shows full hash"),
		[],
	);

	// 2. hardcoded-light-bg-css (ROT-048/053)
	const badCreamDiff = [
		"diff --git a/apps/web/src/styles/modules/clinic-panel.css b/apps/web/src/styles/modules/clinic-panel.css",
		"--- a/apps/web/src/styles/modules/clinic-panel.css",
		"+++ b/apps/web/src/styles/modules/clinic-panel.css",
		"@@ -1,0 +1,3 @@",
		"+.panel-card {",
		"+  background: #faf7f1;",
		"+}",
	].join("\n");
	assert.equal(
		checkHardcodedLightBgCss(badCreamDiff, {
			readFileText: () => '.panel-card {\n  background: #faf7f1;\n}\n[data-theme="dark"] .unrelated { background: #111; }',
		}).length,
		1,
		"Must catch #faf7f1 when dark override targets a different selector",
	);
	assert.deepEqual(
		checkHardcodedLightBgCss(badCreamDiff, {
			readFileText: () => '.panel-card {\n  background: #faf7f1;\n}\n[data-theme="dark"] .panel-card { background: var(--paper); }',
		}),
		[],
		"Must allow #faf7f1 when same selector has [data-theme=\"dark\"] override",
	);
	assert.deepEqual(
		checkHardcodedLightBgCss(
			diffWith("apps/web/src/styles/modules/clinic-panel.css", ".panel-card { background: var(--paper-soft, #fbfefd); }"),
			{ readFileText: () => ".panel-card { background: var(--paper-soft, #fbfefd); }" },
		),
		[],
		"Must allow var(--token, #fbfefd) fallback",
	);
	assert.deepEqual(
		checkHardcodedLightBgCss(
			diffWith("apps/web/src/styles/layers/01-tokens.css", ":root { --paper: #faf7f1; }"),
			{ readFileText: () => ":root { --paper: #faf7f1; }" },
		),
		[],
		"Must exempt 01-tokens.css",
	);

	// 3. mobile-hidden-critical-control (ROT-048/053)
	const badHiddenBtn = diffWith(
		"apps/web/src/components/treatment-plans/StudioHeader.tsx",
		'<DenteButton className="!hidden sm:!inline-flex" onClick={onDiscount}>Скидка</DenteButton>',
	);
	assert.equal(checkMobileHiddenCriticalControls(badHiddenBtn, { readFileText: () => null }).length, 1);
	const goodHiddenIcon = diffWith(
		"apps/web/src/components/egisz/Nav.tsx",
		'<FileText className="w-4 h-4 hidden md:inline-flex" />',
	);
	assert.deepEqual(checkMobileHiddenCriticalControls(goodHiddenIcon, { readFileText: () => null }), []);
	const goodHiddenWithAlt = [
		"diff --git a/apps/web/src/components/treatment-plans/StudioHeader.tsx b/apps/web/src/components/treatment-plans/StudioHeader.tsx",
		"--- a/apps/web/src/components/treatment-plans/StudioHeader.tsx",
		"+++ b/apps/web/src/components/treatment-plans/StudioHeader.tsx",
		"@@ -1,0 +1,2 @@",
		"+// MOBILE ALTERNATIVE: menu 'More' row 'Discount'",
		'+<DenteButton className="!hidden sm:!inline-flex" onClick={onDiscount}>Скидка</DenteButton>',
	].join("\n");
	assert.deepEqual(
		checkMobileHiddenCriticalControls(goodHiddenWithAlt, {
			readFileText: () => '// MOBILE ALTERNATIVE: menu "More"\n<DenteButton className="!hidden sm:!inline-flex" onClick={onDiscount}>Скидка</DenteButton>',
		}),
		[],
	);

	// 4. sanpin-brand-and-phantom-actor (ROT-050/054)
	for (const line of [
		'const nurse = "Смирнова А.В.";',
		'const dev = "Melag Vacuklav 23 B+";',
		'const dev = "Euronda E9 Next";',
		'const dev = "W&H Lisa";',
		'const uv = "Дезар-7";',
		'const fr = "Pozis ХФ-250";',
		'const status = "100% Норма Роспотребнадзора";',
		'const id = "DENTE-CSO-257-01";',
		'const sig = "ЭЦП-ЦСО-99";',
		'const sn = "SN-E9N-2025-8841";',
		'const kit = "Osstem/Dentium";',
		'const mat = "Estelite Asteria";',
		'const mat = "Filtek Ultimate";',
		'const imp = "Straumann BLX";',
	]) {
		assert.ok(
			rulesOf("apps/web/src/components/sanpin/Preset.ts", line).includes("ANTI_BLIND_SANPIN_BRAND_AND_PHANTOM_ACTOR"),
			`Must block brand/phantom: ${line}`,
		);
	}
	assert.deepEqual(rulesOf("apps/web/src/components/copilot/dentalSpeechPostProcessor.ts", 'const x = "Estelite Straumann";'), []);
	assert.deepEqual(rulesOf("apps/web/src/components/implants/implantCatalogData.ts", 'const brand = "Straumann";'), []);
	assert.deepEqual(rulesOf("apps/web/src/components/treatment-plans/studioTabs/StudioClinicalBundlesTab.tsx", 's.replace(/нанокомпозит\\s+Estelite/gi, "нанокомпозит")'), []);

	// 5. raw-html-date-input (ROT-050)
	assert.ok(rulesOf("apps/web/src/components/sanpin/Form.tsx", '<input type="date" value={d} />').includes("ANTI_BLIND_RAW_HTML_DATE_INPUT"));
	assert.ok(rulesOf("apps/web/src/components/sanpin/Form.tsx", '<DenteInput type="date" value={d} />').includes("ANTI_BLIND_RAW_HTML_DATE_INPUT"));
	assert.ok(rulesOf("apps/web/src/components/sanpin/Form.tsx", '<DenteInput type="month" value={m} />').includes("ANTI_BLIND_RAW_HTML_DATE_INPUT"));
	assert.deepEqual(rulesOf("apps/web/src/components/ui/DenteDateInput.tsx", '<input type="date" value={d} />'), []);
	assert.ok(!rulesOf("apps/web/src/components/payroll/Filter.tsx", '<input type="month" value={m} />').includes("ANTI_BLIND_RAW_HTML_DATE_INPUT"));

	// 6. unstable-auth-effect-dep (ROT-050/051)
	const badAuthEffect = diffWith("apps/web/src/components/recalls/useRecall.ts", "useEffect(() => { load(); }, [auth]);");
	assert.equal(checkUnstableAuthEffectDeps(badAuthEffect, { readFileText: () => null }).length, 1);
	const badInitDep = [
		"diff --git a/apps/web/src/components/recalls/useRecall.ts b/apps/web/src/components/recalls/useRecall.ts",
		"--- a/apps/web/src/components/recalls/useRecall.ts",
		"+++ b/apps/web/src/components/recalls/useRecall.ts",
		"@@ -1,0 +1,2 @@",
		"+const items = props.initialItems ?? [];",
		"+useEffect(() => { sync(items); }, [items]);",
	].join("\n");
	assert.equal(checkUnstableAuthEffectDeps(badInitDep, { readFileText: () => null }).length, 1);
	const goodAuthEffect = diffWith("apps/web/src/components/recalls/useRecall.ts", "useEffect(() => { load(); }, [auth.token, auth.organizationId]);");
	assert.deepEqual(checkUnstableAuthEffectDeps(goodAuthEffect, { readFileText: () => null }), []);
	const goodInitState = diffWith("apps/web/src/components/recalls/useRecall.ts", "const [items] = useState(() => initialItems ?? []);");
	assert.deepEqual(checkUnstableAuthEffectDeps(goodInitState, { readFileText: () => null }), []);

	// 7. dom-innerhtml-and-docwrite (ROT-047) — outerHTML tightened!
	assert.ok(rulesOf("apps/web/src/lib/printer.ts", "el.outerHTML = html;").includes("ANTI_BLIND_DIRECT_INNER_HTML"));
	assert.deepEqual(rulesOf("apps/web/src/lib/printer.ts", 'el.innerHTML = "";'), []);

	// 8. prod-math-random-id (ROT-047) — workerId / virtualId / random_id / .tmp_* blind spot closed!
	for (const line of [
		'const workerId = "w-" + Math.random().toString(36).slice(2);',
		"const virtualId = `v-${Math.random()}`;",
		"const params = { random_id: Math.floor(Math.random() * 1e9) };",
		"const tmp = `${dest}.tmp_${Math.random().toString(36)}`;",
	]) {
		assert.ok(
			rulesOf("apps/api/src/services/worker.ts", line).includes("ANTI_BLIND_MATH_RANDOM_ID_OR_RECEIPT"),
			`Must catch Math.random ID blind spot: ${line}`,
		);
	}
	assert.deepEqual(rulesOf("apps/api/src/services/worker.ts", "const backoffJitterMs = Math.random() * 500;"), []);

	// 9. conditional-db-test-skip param alias tightening (ROT-043)
	assert.ok(rulesOf("apps/api/src/tests/routes/a.test.ts", 'if (!db) return tc.skip("no db");').includes("ANTI_BLIND_TEST_EARLY_SKIP"));
	assert.ok(rulesOf("apps/api/src/tests/routes/a.test.ts", 'if (!ready) return testCtx.skip("no pg");').includes("ANTI_BLIND_TEST_EARLY_SKIP"));

	// 10. stale-warehouse-test-url (ROT-045)
	assert.ok(rulesOf("apps/api/src/tests/routes/inv.test.ts", 'const url = "/api/warehouse/stock";').includes("ANTI_BLIND_STALE_WAREHOUSE_URL"));
	assert.ok(rulesOf("apps/web/src/services/invApi.ts", 'fetch("/api/warehouse/items");').includes("ANTI_BLIND_STALE_WAREHOUSE_URL"));
	assert.deepEqual(rulesOf("apps/api/src/tests/routes/inv.test.ts", 'const url = "/api/inventory/stock";'), []);

	// 11. modal-height-over-88dvh (ROT-048)
	assert.ok(rulesOf("apps/web/src/components/surgery/surgeryHub.css", "max-height: calc(100vh - 24px);").includes("ANTI_BLIND_MODAL_HEIGHT_OVER_88DVH"));
	assert.ok(rulesOf("apps/web/src/components/orthodontics/ortho.css", "max-height: 94vh;").includes("ANTI_BLIND_MODAL_HEIGHT_OVER_88DVH"));
	assert.ok(rulesOf("apps/web/src/components/imaging/PlanScan.tsx", '<div className="max-h-[90dvh]">').includes("ANTI_BLIND_MODAL_HEIGHT_OVER_88DVH"));
	assert.deepEqual(rulesOf("apps/web/src/components/ui/DenteDrawer.tsx", '<div className="max-md:max-h-[90dvh]">'), []);
	assert.deepEqual(rulesOf("apps/web/src/components/ui/ResponsiveModalSurface.tsx", 'full: "h-[100dvh] max-h-[100dvh]"'), []);
	assert.deepEqual(rulesOf("apps/web/src/components/orthodontics/ortho.css", "max-height: 88dvh;"), []);

	// 12. toast-and-tour-copy-slop + formatPatientInitials guard (ROT-051 / Batch 1 R5)
	assert.ok(rulesOf("apps/web/src/components/sanpin/actions.ts", 'showToast("Кабинет успешно подготовлен", "success");').includes("ANTI_BLIND_TOAST_AND_TERM_SLOP"));
	assert.ok(rulesOf("apps/web/src/components/sanpin/actions.ts", 'showToast("Записи успешно обновлены", "success");').includes("ANTI_BLIND_TOAST_AND_TERM_SLOP"));
	assert.ok(rulesOf("apps/web/src/components/radiology/zones.ts", 'labelRu: "Зеленая зона (< 0.5 мЗв/год)",').includes("ANTI_BLIND_TOAST_AND_TERM_SLOP"));
	assert.ok(rulesOf("apps/web/src/components/surgery/Hub.tsx", "<span>Мягкий овердрафт склада</span>").includes("ANTI_BLIND_TOAST_AND_TERM_SLOP"));
	assert.deepEqual(rulesOf("apps/web/src/components/radiology/zones.ts", 'labelRu: "Зелёная зона (< 0.5 мЗв/год)",'), []);
	assert.deepEqual(rulesOf("apps/web/src/components/inventory/WarehouseStockTable.tsx", "{/* Мягкий овердрафт предупреждение */}"), []);

	const badInitialsDiff = diffWith("packages/shared/src/telephony/patientUiFormatters.ts", "export function formatPatientInitials(s: string) {");
	assert.equal(
		checkFormatPatientInitialsGuard(badInitialsDiff, {
			readFileText: () => "export function formatPatientInitials(s: string) {\n  return s.slice(0, 2).toUpperCase();\n}",
		}).length,
		1,
	);
	assert.deepEqual(
		checkFormatPatientInitialsGuard(badInitialsDiff, {
			readFileText: () => "export function formatPatientInitials(s: string) {\n  const t = (s.match(/\\p{L}/gu) ?? []).join('');\n  return t.slice(0, 2).toUpperCase();\n}",
		}),
		[],
	);

	// Adaptive coaching mentions new rules cleanly
	const coaching = buildAdaptiveDiffCoaching([
		{ pattern: { rule: "ANTI_BLIND_JS_SLICE_ELLIPSIS", gateKey: "UI_COPY_AND_BUTTON_PURITY" } },
		{ pattern: { rule: "ANTI_BLIND_UNSTABLE_AUTH_EFFECT_DEP", gateKey: "REACT_HOOKS" } },
	]).join("\n");
	assert.match(coaching, /ROT-044/);
	assert.match(coaching, /ROT-045\/048\/050\/053/);

	// 13. Osstem TS III in brand guard
	assert.ok(rulesOf("apps/web/src/components/surgery/Preset.ts", 'const x = "Osstem TS III";').includes("ANTI_BLIND_SANPIN_BRAND_AND_PHANTOM_ACTOR"));

	// 14. Double-opacity controls (L1 e2c60476)
	const badDoubleOp = diffWith(
		"apps/web/src/components/settings/Toggle.tsx",
		'<div className="opacity-60"><DenteSwitch checked={false} disabled onCheckedChange={() => {}} /></div>',
	);
	assert.equal(checkDoubleOpacityControls(badDoubleOp).length, 1);
	const badSelfDoubleOp = diffWith(
		"apps/web/src/components/settings/Toggle.tsx",
		'<button className="opacity-50 disabled:opacity-45">Save</button>',
	);
	assert.equal(checkDoubleOpacityControls(badSelfDoubleOp).length, 1);
	const goodSingleOp = diffWith(
		"apps/web/src/components/settings/Toggle.tsx",
		'<div className="opacity-70"><DenteSwitch checked={false} disabled onCheckedChange={() => {}} /></div>',
	);
	assert.deepEqual(checkDoubleOpacityControls(goodSingleOp), []);

	// 15. Envelope precedence: payload.items before payload.invoices / payload.data (useInvoicesQuery.ts:57-67)
	const badEnvDiff = [
		"diff --git a/apps/web/src/lib/query/useInvoicesQuery.ts b/apps/web/src/lib/query/useInvoicesQuery.ts",
		"--- a/apps/web/src/lib/query/useInvoicesQuery.ts",
		"+++ b/apps/web/src/lib/query/useInvoicesQuery.ts",
		"@@ -1,0 +1,5 @@",
		"+function extract(p: any) {",
		"+  if (Array.isArray(p.items)) return p.items;",
		"+  if (Array.isArray(p.invoices)) return p.invoices;",
		"+  return [];",
		"+}",
	].join("\n");
	assert.equal(checkEnvelopeItemsPrecedence(badEnvDiff, { readFileText: () => null }).length, 1);
	const goodEnvDiff = [
		"diff --git a/apps/web/src/lib/query/useInvoicesQuery.ts b/apps/web/src/lib/query/useInvoicesQuery.ts",
		"--- a/apps/web/src/lib/query/useInvoicesQuery.ts",
		"+++ b/apps/web/src/lib/query/useInvoicesQuery.ts",
		"@@ -1,0 +1,5 @@",
		"+function extract(p: any) {",
		"+  if (Array.isArray(p.invoices)) return p.invoices;",
		"+  if (Array.isArray(p.items)) return p.items;",
		"+  return [];",
		"+}",
	].join("\n");
	assert.deepEqual(checkEnvelopeItemsPrecedence(goodEnvDiff, { readFileText: () => null }), []);

	// 16. Flex-col + max-h-* + overflow-y-auto without shrink-0 (P0 d603798f)
	const badFlexCss = diffWith(
		"apps/web/src/styles/modules/dente/layout-utilities.css",
		".today-schedule-list { display: flex; flex-direction: column; max-height: 360px; overflow-y: auto; }",
	);
	assert.equal(checkFlexScrollChildrenShrink(badFlexCss, { readFileText: () => null }).length, 1);
	const goodFlexCss = diffWith(
		"apps/web/src/styles/modules/dente/layout-utilities.css",
		".today-schedule-list { display: flex; flex-direction: column; max-height: 360px; overflow-y: auto; } .today-schedule-list > * { flex-shrink: 0; }",
	);
	assert.deepEqual(checkFlexScrollChildrenShrink(goodFlexCss, { readFileText: () => null }), []);
	const badFlexTsx = diffWith(
		"apps/web/src/components/shift/List.tsx",
		'<div className="flex flex-col max-h-[360px] overflow-y-auto"><div className="p-2">Row</div></div>',
	);
	assert.equal(checkFlexScrollChildrenShrink(badFlexTsx).length, 1);
	const goodFlexTsx = diffWith(
		"apps/web/src/components/shift/List.tsx",
		'<div className="flex flex-col max-h-[360px] overflow-y-auto"><div className="p-2 shrink-0">Row</div></div>',
	);
	assert.deepEqual(checkFlexScrollChildrenShrink(goodFlexTsx), []);

	// 17. React duplicate-key anti-pattern (AutopilotActionFeed.tsx:804)
	assert.equal(
		checkReactDuplicateKeyStatus(diffWith("apps/web/src/features/revenue-autopilot/AutopilotActionFeed.tsx", '<DenteBadge key={item.status ?? "unknown"}>x</DenteBadge>')).length,
		1,
	);
	assert.deepEqual(
		checkReactDuplicateKeyStatus(diffWith("apps/web/src/features/revenue-autopilot/AutopilotActionFeed.tsx", '<DenteBadge key={`${item.status ?? "unknown"}-${idx}`}>x</DenteBadge>')),
		[],
	);
	assert.deepEqual(
		checkReactDuplicateKeyStatus(diffWith("apps/web/src/features/revenue-autopilot/AutopilotActionFeed.tsx", "<DenteBadge key={item.id}>x</DenteBadge>")),
		[],
	);
});

test("ROT-058 AST Guards (Surfaces 1-7 + L1 Live PNG): positive catches & 0 FP negatives across all rules", () => {
	const mkDiff = (file, lines) =>
		[
			`diff --git a/${file} b/${file}`,
			`--- a/${file}`,
			`+++ b/${file}`,
			`@@ -1,0 +1,${lines.length} @@`,
			...lines.map((l) => `+${l}`),
		].join("\n");
	const noDisk = { readFileText: () => null };
	const rotRules = (file, lines, io = noDisk) =>
		checkRot058AstDiffGuards(mkDiff(file, lines), io).map((v) => v.pattern.rule);

	// Surface 1: Test AST guards + Red-Team skip/only/todo bypass closures
	const badTestFile = `
		import assert from "node:assert/strict";
		import { describe, test } from "node:test";
		import { runBilling } from "../billing";
		test("unreached catch pass", async () => {
			try { await runBilling(-1); } catch (e) { assert.match(String(e), /invalid/); }
		});
		test("unawaited rejects", async () => {
			assert.rejects(() => runBilling(-1));
		});
		test("length nonneg tautology", () => {
			const items = runBilling(1);
			assert.ok(items.length >= 0);
			assert.equal(items.id, "ok");
		});
		test("global env leak", () => {
			process.env.DENTE_LEAK = "1";
			assert.equal(runBilling(1), 1);
		});
		test("only option bypass", { only: true }, () => { assert.equal(runBilling(1), 1); });
		const skip = true;
		test("shorthand skip bypass", { skip }, () => { assert.equal(runBilling(1), 1); });
		test("t.todo bypass", (t) => { t.todo("later"); assert.equal(runBilling(1), 1); });
		describe.skipIf(true)("skipIf bypass", () => {});
	`;
	const testDiff = mkDiff("apps/api/src/tests/rot058Bad.test.ts", badTestFile.split("\n"));
	const testAstViolations = checkTestFilesAstRegression(testDiff, {
		readBefore: () => "",
		readAfter: () => badTestFile,
	}).map((v) => v.pattern.rule);
	for (const expected of [
		"ANTI_GOODHART_AST_TEST_UNREACHED_CATCH_PASS",
		"ANTI_GOODHART_AST_TEST_UNAWAITED_REJECTS",
		"ANTI_GOODHART_AST_TEST_LENGTH_NONNEG_TAUTOLOGY",
		"ANTI_GOODHART_AST_TEST_GLOBAL_MUTATION_NO_CLEANUP",
		"ANTI_GOODHART_AST_TEST_ONLY_LEFT",
		"ANTI_GOODHART_AST_TEST_SKIPPED",
	]) {
		assert.ok(testAstViolations.includes(expected), `Missing ${expected}, got: ${testAstViolations.join(", ")}`);
	}
	// Clean test with await assert.rejects, try/assert.fail, finally cleanup, and real assertions must pass 0 violations
	const cleanTestFile = `
		import assert from "node:assert/strict";
		import { test } from "node:test";
		import { runBilling } from "../billing";
		test("clean test", { skip: false, only: false }, async () => {
			const prev = process.env.DENTE_LEAK;
			try {
				process.env.DENTE_LEAK = "1";
				await assert.rejects(() => runBilling(-1), /invalid/);
				try { await runBilling(-2); assert.fail("must throw"); } catch (e) { assert.match(String(e), /invalid/); }
				const items = runBilling(100);
				assert.equal(items.length, 2);
			} finally {
				process.env.DENTE_LEAK = prev;
			}
		});
	`;
	assert.deepEqual(
		checkTestFilesAstRegression(mkDiff("apps/api/src/tests/rot058Clean.test.ts", cleanTestFile.split("\n")), {
			readBefore: () => "",
			readAfter: () => cleanTestFile,
		}),
		[],
	);
	// Staged single-line pattern catches { skip: true }, { only: true }, t.todo()
	assert.ok(hits("apps/api/src/tests/s.test.ts", 'test("x", { skip: true }, () => {});').includes("ANTI_BLIND_TEST_SKIP"));
	assert.ok(hits("apps/api/src/tests/s.test.ts", 'describe("x", { only: true }, () => {});').includes("ANTI_BLIND_TEST_SKIP"));
	assert.ok(hits("apps/api/src/tests/s.test.ts", 't.todo("not ready");').includes("ANTI_BLIND_TEST_EARLY_SKIP"));
	assert.deepEqual(hits("apps/api/src/tests/s.test.ts", 'test("x", { skip: false }, () => {});'), []);

	// Surface 2: api-raw-money-div100 (across ALL apps/api/src & packages/shared/src, 0 FP on pct/bps/ratios)
	assert.ok(rotRules("apps/api/src/services/reorderSuggestionService.ts", ["const rub = Number(resolvedCostKop) / 100;"]).includes("ANTI_BLIND_API_RAW_MONEY_DIV100"));
	assert.ok(rotRules("packages/shared/src/billing/helper.ts", ["const kop = amountRub * 100;"]).includes("ANTI_BLIND_API_RAW_MONEY_DIV100"));
	assert.deepEqual(rotRules("packages/shared/src/money.ts", ["export const kopecksToRubles = (k: number) => k / 100;"]), []);
	assert.deepEqual(rotRules("apps/api/src/services/reorderSuggestionService.ts", [
		"const pct = discountPct / 100;",
		"const bpsPct = discountBps / 100n;",
		"const ratio = (1 - paid / attended) * 100;",
		"const w = width * 100;",
	]), []);

	// Surface 3: unbounded-hot-table-select (4GB RAM / HDD protection)
	assert.ok(rotRules("apps/api/src/services/reorderSuggestionService.ts", [
		"const rows = await tx.select().from(inventoryTransactions).where(eq(inventoryTransactions.organizationId, orgId));",
	]).includes("ANTI_BLIND_UNBOUNDED_HOT_TABLE_SELECT"));
	assert.deepEqual(rotRules("apps/api/src/services/reorderSuggestionService.ts", [
		"const rows = await tx.select().from(inventoryTransactions).where(eq(inventoryTransactions.organizationId, orgId)).limit(500);",
		"const agg = await tx.select({ total: sql<number>`SUM(qty)` }).from(inventoryTransactions).groupBy(inventoryTransactions.itemId);",
		"const one = await tx.select().from(patients).where(and(eq(patients.organizationId, orgId), eq(patients.id, patientId)));",
	]), []);

	// Surface 4: cockpit-patient-prop-mismatch, ui-role-switcher-gates-api, web-locale-time-missing-tz & web-iso-date-slice AST
	assert.ok(rotRules("apps/web/src/components/appLayout/ClinicalViewRouter.tsx", [
		"const cockpitPatient = activeVisitPatient || activePatient;",
		"export const V = () => <PatientCockpit activePatient={cockpitPatient} activeCommunicationTasks={activeCommunicationTasks} />;",
	]).includes("ANTI_BLIND_COCKPIT_PATIENT_PROP_MISMATCH"));
	assert.deepEqual(rotRules("apps/web/src/components/appLayout/ClinicalViewRouter.tsx", [
		"const cockpitPatient = activeVisitPatient || activePatient;",
		"export const V = () => <PatientCockpit activePatient={cockpitPatient} activeCommunicationTasks={cockpitCommunicationTasks} />;",
	]), []);

	assert.ok(rotRules("apps/web/src/components/settings/ClinicCard.tsx", [
		"useEffect(() => { if (selectedWorkspaceRole === 'owner') void loadLicenseApi(); }, [selectedWorkspaceRole]);",
	]).includes("ANTI_BLIND_UI_ROLE_SWITCHER_GATES_API"));
	assert.deepEqual(rotRules("apps/web/src/components/settings/ClinicCard.tsx", [
		"useEffect(() => { if (hasPermission('settings.read')) void loadLicenseApi(); }, [hasPermission]);",
		"const roleTitle = selectedWorkspaceRole === 'doctor' ? 'Врач' : 'Администратор';",
	]), []);

	// Comment-bypass attempt on toLocaleTimeString + two-step toISOString().slice(0, 10)
	assert.ok(rotRules("apps/web/src/components/schedule/Slot.tsx", [
		"const t = dt.toLocaleTimeString('ru-RU', {",
		"  // timeZone comment cannot bypass AST!",
		"  hour: '2-digit',",
		"});",
	]).includes("ANTI_BLIND_WEB_LOCALE_TIME_MISSING_TZ"));
	assert.deepEqual(rotRules("apps/web/src/components/schedule/Slot.tsx", [
		"const opts = { timeZone: clinicTimezone, hour: '2-digit' as const };",
		"const t = dt.toLocaleTimeString('ru-RU', opts);",
	]), []);
	assert.ok(rotRules("apps/web/src/components/schedule/Slot.tsx", [
		"const iso = new Date().toISOString();",
		"const ymd = iso.slice(0, 10);",
	]).includes("ANTI_BLIND_WEB_ISO_DATE_SLICE"));

	// Surface 5: svg-static-id-charts-print, dark-teal/primary-soft contrast, wcag muted opacity, hardcoded-ru-plural-noun
	assert.ok(rotRules("apps/web/src/components/ui/charts/Area.tsx", [
		'export const C = () => <svg><defs><linearGradient id="area-fill" /></defs><path fill="url(#area-fill)" /></svg>;',
	]).includes("ANTI_BLIND_SVG_STATIC_ID_CHARTS_PRINT"));
	assert.ok(rotRules("apps/web/src/components/treatment-plans/Roadmap.tsx", [
		'export const R = () => <svg><defs><clipPath id="stage-clip" /></defs></svg>;',
	]).includes("ANTI_BLIND_SVG_STATIC_ID_CHARTS_PRINT"));
	assert.deepEqual(rotRules("apps/web/src/components/ui/charts/Area.tsx", [
		'export const C = ({ uid }: { uid: string }) => <svg><defs><linearGradient id={`${uid}-area`} /></defs><path fill={`url(#${uid}-area)`} /></svg>;',
	]), []);

	assert.ok(rotRules("apps/web/src/components/recalls/Pill.tsx", [
		'export const P = () => <span className="text-teal-700 dark:text-[#0d9488]">Активно</span>;',
	]).includes("ANTI_BLIND_DARK_TEAL_LOW_CONTRAST"));
	assert.ok(rotRules("apps/web/src/components/recalls/Pill.tsx", [
		'export const P = () => <span className="bg-[var(--primary-soft)] text-[var(--primary)]">Активно</span>;',
	]).includes("ANTI_BLIND_DARK_PRIMARY_SOFT_LOW_CONTRAST"));
	assert.deepEqual(rotRules("apps/web/src/components/recalls/Pill.tsx", [
		'export const P = () => <span className="bg-[var(--primary-soft)] text-[var(--primary-text)]">Активно</span>;',
	]), []);

	assert.ok(rotRules("apps/web/src/components/ui/Sw.tsx", [
		'export const S = () => <label className="opacity-60"><span className="text-[var(--muted)]">Недоступно</span></label>;',
	]).includes("ANTI_BLIND_WCAG_DISABLED_MUTED_OPACITY"));
	assert.deepEqual(rotRules("apps/web/src/components/ui/Sw.tsx", [
		'export const S = () => <label className="cursor-not-allowed"><span className="text-[var(--ink-muted)]">Недоступно</span></label>;',
	]), []);

	assert.ok(rotRules("apps/web/src/components/settings/Chairs.tsx", [
		"export const C = ({ chairs }: { chairs: unknown[] }) => <span>{chairs.length} кресел</span>;",
	]).includes("ANTI_BLIND_HARDCODED_RU_PLURAL_NOUN"));
	assert.ok(rotRules("apps/web/src/components/analytics/Charts.tsx", [
		"export const C = ({ doc }: { doc: { visitsCount: number } }) => <span>{`${doc.visitsCount} визитов`}</span>;",
	]).includes("ANTI_BLIND_HARDCODED_RU_PLURAL_NOUN"));
	assert.deepEqual(rotRules("apps/web/src/components/settings/Chairs.tsx", [
		'export const C = ({ chairs }: { chairs: unknown[] }) => <span>{formatPlural("ru-RU", chairs.length, { one: "{count} кресло", few: "{count} кресла", many: "{count} кресел", other: "{count} кресел" })}</span>;',
	]), []);

	// Mobile table min-width >= 600px CSS guard + Showcase Sync invariant
	assert.ok(rotRules("docs/styles/showcase-modules.css", [
		".compare-table { min-width: 720px; }",
	]).includes("ANTI_BLIND_MOBILE_TABLE_MIN_WIDTH_CSS"));
	assert.deepEqual(rotRules("docs/styles/showcase-modules.css", [
		".compare-table { min-width: 720px; }",
		"@media (max-width: 768px) { .compare-table { min-width: 0; } }",
	]), []);

	const tmpDir = mkdtempSync(path.join(tmpdir(), "dente-showcase-sync-"));
	try {
		mkdirSync(path.join(tmpDir, "assets"), { recursive: true });
		mkdirSync(path.join(tmpDir, "docs", "assets"), { recursive: true });
		writeFileSync(path.join(tmpDir, "assets", "readme-architecture.svg"), "<svg>A</svg>", "utf8");
		writeFileSync(path.join(tmpDir, "docs", "assets", "readme-architecture.svg"), "<svg>B</svg>", "utf8");
		writeFileSync(path.join(tmpDir, "docs", "index.html"), '<link rel="icon" href="/favicon.svg">', "utf8");
		const syncBad = checkRot058AstDiffGuards(mkDiff("docs/index.html", ['<link rel="icon" href="/favicon.svg">']), { rootDir: tmpDir }).map((v) => v.pattern.rule);
		assert.ok(syncBad.includes("ANTI_BLIND_SHOWCASE_SYNC_MISMATCH"));
		assert.ok(syncBad.includes("ANTI_BLIND_SHOWCASE_FAVICON_NOT_RELATIVE"));

		writeFileSync(path.join(tmpDir, "docs", "assets", "readme-architecture.svg"), "<svg>A</svg>", "utf8");
		writeFileSync(path.join(tmpDir, "docs", "index.html"), '<link rel="icon" href="./favicon.svg">', "utf8");
		assert.deepEqual(checkRot058AstDiffGuards(mkDiff("docs/index.html", ['<link rel="icon" href="./favicon.svg">']), { rootDir: tmpDir }), []);
	} finally {
		rmSync(tmpDir, { recursive: true, force: true });
	}

	// L1 Fresh staged copy blockers: Air-Flow, Уважаемый(ая), С уважением, Команда, Здоровье каналов, ЭМК on button
	assert.ok(hits("apps/web/src/components/hygiene/Card.tsx", "<span>Профгигиена Air-Flow</span>").includes("ANTI_BLIND_TOAST_AND_TERM_SLOP"));
	assert.ok(hits("apps/web/src/components/portal/Sms.ts", 'const msg = "Уважаемый(ая) пациент";').includes("ANTI_BLIND_TOAST_AND_TERM_SLOP"));
	assert.ok(hits("apps/web/src/components/portal/Sms.ts", 'const sig = "С уважением, Команда клиники";').includes("ANTI_BLIND_TOAST_AND_TERM_SLOP"));
	assert.ok(hits("apps/web/src/components/marketing/Feed.tsx", 'const label = "Здоровье каналов";').includes("ANTI_BLIND_TOAST_AND_TERM_SLOP"));
	assert.ok(hits("apps/web/src/components/patient/Bar.tsx", "<DenteButton>Открыть ЭМК</DenteButton>").includes("ANTI_BLIND_TOAST_AND_TERM_SLOP"));
	assert.deepEqual(hits("apps/web/src/services/voice/dentalSpeechPostProcessor.ts", 'const dict = "Air-Flow";'), []);
	assert.deepEqual(hits("apps/web/src/components/patient/Bar.tsx", "<DenteButton>Открыть карту</DenteButton>"), []);

	// Bonus rules: strict-rfc4122-uuid-regex & popover-bottom-edge-clamp
	assert.ok(rotRules("apps/api/src/routes/agent/sessionEvents.ts", [
		"const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;",
	]).includes("ANTI_BLIND_STRICT_RFC4122_UUID_REGEX"));
	assert.deepEqual(rotRules("apps/api/src/routes/agent/sessionEvents.ts", [
		"const PG_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;",
	]), []);
	assert.ok(rotRules("apps/web/src/components/ui/StudioModalHeader.tsx", [
		"const top = Math.min(window.innerHeight - 16, rect.bottom + 8);",
	]).includes("ANTI_BLIND_POPOVER_BOTTOM_EDGE_CLAMP"));
	assert.deepEqual(rotRules("apps/web/src/components/ui/StudioModalHeader.tsx", [
		"const top = Math.min(window.innerHeight - panelHeight - 16, rect.bottom + 8);",
	]), []);
});

test("ROT-062 V4 Pre-Commit & Staged AST Guards: all 14+ Front/Back/Test/Simulator/Copy rules (2x pos + neg + bypass)", () => {
	const mkDiff = (file, lines, isNew = false) =>
		[
			`diff --git a/${file} b/${file}`,
			...(isNew ? ["new file mode 100644"] : []),
			isNew ? "--- /dev/null" : `--- a/${file}`,
			`+++ b/${file}`,
			`@@ -1,0 +1,${lines.length} @@`,
			...lines.map((l) => `+${l}`),
		].join("\n");
	const noDisk = { readFileText: () => null };
	const rotRules = (file, lines) =>
		checkRot058AstDiffGuards(mkDiff(file, lines), noDisk).map((v) => v.pattern.rule);

	// Front V4 rules
	assert.ok(rotRules("apps/web/src/components/booking/BookingDoctorCard.tsx", [
		'export const C = () => <DenteButton className="h-auto w-full p-3"><div>A</div><div>B</div></DenteButton>;',
	]).includes("ANTI_BLIND_DENTE_BUTTON_H_AUTO_NO_MULTILINE"));
	assert.deepEqual(rotRules("apps/web/src/components/booking/BookingDoctorCard.tsx", [
		'export const C = () => <DenteButton multiline className="h-auto w-full p-3"><div>A</div><div>B</div></DenteButton>;',
		'export const L = () => <DenteButton variant="ghost" className="h-auto min-h-0 p-0 text-xs">Скрыть</DenteButton>;',
	]), []);

	assert.ok(rotRules("apps/web/src/components/ui/DenteSankeyFlow.tsx", [
		'export const F = () => <button className="w-full space-y-1 text-left"><div>A</div><div>B</div></button>;',
	]).includes("ANTI_BLIND_MOBILE_MULTILINE_BUTTON_NO_FLEX_COL"));
	assert.deepEqual(rotRules("apps/web/src/components/ui/DenteSankeyFlow.tsx", [
		'export const F = () => <button className="w-full flex flex-col space-y-1 text-left"><div>A</div><div>B</div></button>;',
	]), []);

	assert.ok(rotRules("apps/web/src/components/print/InvoicePrintSheet.tsx", [
		"export const P = ({ tooth, fee }: any) => <div>{tooth.state} -{fee} ₽</div>;",
	]).includes("ANTI_BLIND_PRINT_RAW_TOOTH_STATE_OR_MINUS_ZERO"));
	assert.deepEqual(rotRules("apps/web/src/components/print/InvoicePrintSheet.tsx", [
		'export const P = ({ tooth, fee }: any) => <div>{TOOTH_LABELS[tooth.state]} {fee > 0 ? `-${fee} ₽` : "0 ₽"}</div>;',
	]), []);

	assert.ok(rotRules("apps/website/src/components/Card.tsx", [
		'export const C = () => <div className="border-[var(--primary)]/30" />;',
	]).includes("ANTI_BLIND_TAILWIND_VAR_OPACITY_WEBSITE"));
	assert.deepEqual(rotRules("apps/website/src/components/Card.tsx", [
		'export const C = () => <div className="border-[var(--primary-border)]" />;',
	]), []);

	assert.ok(rotRules("apps/web/src/styles/printStyles/printIsolation.css", [
		':is([data-theme="dark"]) .pro-a4-physical-sheet * { color: #000 !important; }',
	]).includes("ANTI_BLIND_DARK_WATERMARK_OVERRIDE_NO_NOT"));
	assert.deepEqual(rotRules("apps/web/src/styles/theme-overrides.css", [
		'[data-theme="dark"] .pro-a4-physical-sheet *:not(.doc-watermark) { color: #000 !important; }',
	]), []);

	assert.ok(rotRules("apps/web/src/components/booking/BookingSlotPeriodFilters.tsx", [
		'export const F = ({ p }: any) => <DenteButton variant={p === "am" ? "primary" : "secondary"}>Утро</DenteButton>;',
	]).includes("ANTI_BLIND_TAB_FILTER_PRIMARY_VARIANT"));
	assert.ok(rotRules("apps/web/src/components/ui/DemoModal.tsx", [
		'export const M = ({ headerActions }: any) => <div className="flex items-center gap-2">{headerActions}</div>;',
	]).includes("ANTI_BLIND_MODAL_HEADER_ACTIONS_NO_WRAP"));
	assert.ok(rotRules("apps/web/src/main.tsx", [
		'window.addEventListener("hashchange", onHash);',
	]).includes("ANTI_BLIND_RAW_HASHCHANGE_OUTSIDE_ROUTER"));
	assert.ok(rotRules("apps/web/src/components/analytics/analyticsCatalogData.ts", [
		'const r = readNumProp(d, "rebookingPercent") ?? 0;',
	]).includes("ANTI_BLIND_API_DTO_ZERO_FALLBACK"));

	// Backend V4 rules
	assert.ok(rotRules("apps/api/src/routes/analytics/exec.ts", [
		'import { appointments } from "../db/schema";',
		'const a1 = alias(appointments, "a1");',
		'const c = sql<number>`count(*) filter (where exists (select 1 from appointments a2 where a2.id <> ${a1.id}))`;',
	]).includes("ANTI_BLIND_DRIZZLE_CORRELATED_SUBQUERY"));
	assert.deepEqual(rotRules("apps/api/src/routes/analytics/exec.ts", [
		'import { appointments } from "../db/schema";',
		'const a1 = alias(appointments, "a1");',
		'const c = sql<number>`count(*) filter (where exists (select 1 from appointments a2 where a2.id <> "a1"."id"))`;',
	]), []);

	assert.ok(rotRules("apps/api/src/routes/prescriptions/print.ts", [
		"const [a, b] = await Promise.all([tx.select().from(patients), tx.select().from(visits)]);",
	]).includes("ANTI_BLIND_PG_TX_CONCURRENT_PROMISE_ALL"));
	assert.ok(rotRules("apps/api/src/routes/search.ts", [
		"await tx.execute(sql.raw(`SELECT * FROM patients WHERE id = ${id}`));",
	]).includes("ANTI_BLIND_RAW_SQL_INTERPOLATION"));
	assert.ok(rotRules("apps/api/src/routes/billing/pay.ts", [
		"return reply.code(500).send({ error: err.message });",
	]).includes("ANTI_BLIND_API_ERROR_LEAK_STACK_OR_SQL"));
	assert.deepEqual(rotRules("apps/api/src/routes/billing/pay.ts", [
		'return reply.code(500).send({ error: "Не удалось провести оплату" });',
	]), []);

	// Simulator new-file immunity (ROT-059 + ROT-061 paths blocked on new file mode; editing existing files allowed)
	const blockedPaths = [
		"apps/web/src/components/sanpin/disinfection/Calc.tsx",
		"apps/web/src/components/sanpin/kraft/Tracker.tsx",
		"apps/web/src/components/anesthesia/MrdCalc.tsx",
		"packages/shared/src/anesthesia/toxicity/calc.ts",
		"packages/shared/src/clinical/ddi/rules.ts",
		"apps/api/src/services/inventory/deductionModules/classBWasteService.ts",
		"apps/web/src/components/somaticAlert/AlertBanner.tsx",
		"apps/web/src/components/somaticRadar/RadarPanel.tsx",
		"apps/web/src/components/safety/foolproofDangerGuard.ts",
		"apps/web/src/components/seniorNurseAct/ActForm.tsx",
		"apps/api/src/services/egisz/egiszCryptoProEngine.ts",
	];
	for (const p of blockedPaths) {
		assert.equal(
			checkBanNewSimulatorFiles(mkDiff(p, ["export const x = 1;"], true)).length,
			1,
			`Expected ban-new-simulator-files to block new file ${p}`,
		);
		assert.deepEqual(
			checkBanNewSimulatorFiles(mkDiff(p, ["export const x = 2;"], false)),
			[],
			`Modifying existing file ${p} must not trigger new-file simulator block`,
		);
	}
	assert.deepEqual(
		checkBanNewSimulatorFiles(mkDiff("apps/web/src/components/sanpin/autoclave/BatchJournal.tsx", ["export const x = 1;"], true)),
		[],
	);

	// Editorial copy-slop diff-block (blocks new в целых копейках / откатывает / хэш; spares comments)
	assert.ok(rotRules("apps/website/src/pages/HomePage.tsx", [
		"export const P = () => <p>Расчёт зарплаты в целых копейках</p>;",
	]).includes("ANTI_BLIND_ROT062_EDITORIAL_TECH_JARGON"));
	assert.ok(rotRules("apps/web/src/components/cashbox/RefundModal.tsx", [
		"export const R = () => <p>Возврат откатывает платёж</p>;",
	]).includes("ANTI_BLIND_ROT062_EDITORIAL_COPY"));
	assert.deepEqual(rotRules("apps/website/src/pages/HomePage.tsx", [
		"// Комментарий: расчёт в целых копейках",
		"export const P = () => <p>Расчёт зарплаты без округлений до копейки</p>;",
	]), []);

	// Test AST regression: test-http-status-broad-range NO_GROWTH + anti-cheat empty afterEach
	const badHttpTest = `
		import assert from "node:assert/strict";
		import { test } from "node:test";
		import { runRoute } from "../route";
		test("broad status", async () => { const res = await runRoute(); assert.ok([200, 401, 403].includes(res.statusCode)); });
		test("empty afterEach cheat", async (t) => { t.afterEach(() => {}); await t.test("leak", () => { process.env.X = "1"; assert.equal(runRoute(), 1); }); });
	`;
	const regRules = checkTestFilesAstRegression(mkDiff("apps/api/src/tests/rot062Http.test.ts", badHttpTest.split("\n")), {
		readBefore: () => "",
		readAfter: () => badHttpTest,
	}).map((v) => v.pattern.rule);
	assert.ok(regRules.includes("ANTI_GOODHART_AST_TEST_HTTP_STATUS_BROAD_RANGE"));
	assert.ok(regRules.includes("ANTI_GOODHART_AST_TEST_GLOBAL_MUTATION_NO_CLEANUP"));
});

test("Guard-Hardener V5: resolveUseStagedMode (--files fix), ROT-061 W2 simulator bans, expanded clinical brands (pos + neg)", () => {
	// 1. --files without --all must read working tree (false), not stale git index
	assert.equal(resolveUseStagedMode(undefined, false, ["apps/web/src/services/ttsApi.ts"]), false);
	assert.equal(resolveUseStagedMode(undefined, true, []), false);
	assert.equal(resolveUseStagedMode(undefined, false, []), true);
	assert.equal(resolveUseStagedMode(true, false, ["apps/web/src/a.ts"]), true);
	assert.equal(resolveUseStagedMode(false, false, []), false);

	// 2. ROT-061 W2 simulator return bans (0 FP on surviving mdlp/parser.ts & cda/c14n.ts)
	const mkNew = (p) =>
		[
			`diff --git a/${p} b/${p}`,
			"new file mode 100644",
			"--- /dev/null",
			`+++ b/${p}`,
			"@@ -0,0 +1,1 @@",
			"+export const x = 1;",
		].join("\n");
	for (const p of [
		"apps/api/src/services/mdlp/MdlpQueueService.ts",
		"apps/web/src/components/inventory/SeniorNurseDisposalActModal.tsx",
		"packages/shared/src/mdlp/carpuleQueue.ts",
		"apps/api/src/routes/inventory/nurseDisposalActRoutes.ts",
	]) {
		assert.equal(checkBanNewSimulatorFiles(mkNew(p)).length, 1, `Must block new simulator file: ${p}`);
	}
	for (const p of [
		"packages/shared/src/mdlp/parser.ts",
		"packages/shared/src/cda/c14n.ts",
		"apps/web/src/components/inventory/BatchWriteoffModal.tsx",
	]) {
		assert.deepEqual(checkBanNewSimulatorFiles(mkNew(p)), [], `Must NOT block healthy file: ${p}`);
	}

	// 3. Expanded clinical brands (ROT-067) + 0 FP on trailing comments / speech dicts / implant catalog
	const brandHits = (fp, line) => analyzeDiff(diffWith(fp, line)).map((v) => v.pattern.rule);
	for (const [fp, line] of [
		["apps/api/src/routes/pediatric/pediatricPresets.ts", 'const m = "СИЦ Fuji IX (GC)";'],
		["apps/api/src/routes/pediatric/pediatricPresets.ts", 'const m = "Twinky Star (цветной компомер VOCO)";'],
		["apps/api/src/routes/pediatric/pediatricPresets.ts", 'const m = "Ketac Molar Easymix";'],
		["apps/web/src/components/copilot/CopilotMemoryTab.tsx", 'const m = "адгезив OptiBond FL";'],
		["apps/web/src/components/billing/installments/InstallmentsPresetCreatorSubView.tsx", 'const l = "Элайнеры Spark (360 000 ₽)";'],
		["apps/web/src/components/billing/installments/InstallmentsPresetCreatorSubView.tsx", 'const l = "Брекеты Damon Q";'],
		["apps/api/src/db/schema/clinical/clinicalRulesModules/clinicalStopFactorsTables.ts", 'drugBrandName: text("drug_brand_name").notNull().default("Ультракаин Д-С"),'],
		["apps/api/src/routes/inventory/storno/stornoAuditAndJournal.ts", 'name: "Полировочная головка Enhance",'],
		["apps/api/src/routes/portal/profile/portalProfileMedicalRecords.ts", 'const warn = "Септанест запрещён";'],
		["apps/web/src/components/copilot/CopilotMemoryTab.tsx", 'const a = "Убистезин";'],
	]) {
		assert.ok(brandHits(fp, line).includes("ANTI_BLIND_SANPIN_BRAND_AND_PHANTOM_ACTOR"), `Must catch brand in ${fp}: ${line}`);
	}
	assert.deepEqual(brandHits("apps/api/src/routes/portal/portalDocumentsRoutes.ts", "const ok = true; // [POR-06] Straumann"), []);
	assert.deepEqual(brandHits("apps/web/src/services/voice/dentalSpeechLexicon.ts", 'const d = "Fuji IX OptiBond FL Damon Q";'), []);
	assert.deepEqual(brandHits("apps/api/src/ai/dentalPrompt.ts", 'const d = "Ультракаин Д-С Септанест";'), []);
	assert.deepEqual(brandHits("apps/web/src/components/implants/implantCatalogData.ts", 'const b = "Straumann";'), []);
	// Exact Class A allowlist synced with check-copy-slop (markingValidation + implantAndBoneMaterialsData only)
	assert.deepEqual(
		brandHits("packages/shared/src/fiscal/markingValidation.ts", '"07612345678901": { tradeName: "Дентальный имплантат Straumann BLX", category: "implant", gtinSource: "synthetic_fixture" },'),
		[],
	);
	assert.deepEqual(
		brandHits("packages/shared/src/fiscal/markingValidation.ts", '"03400930000014": { tradeName: "Септанест с адреналином 1:100 000 (Septodont)", category: "anesthetic", gtinSource: "synthetic_fixture" },'),
		[],
	);
	assert.deepEqual(
		brandHits("packages/shared/src/clinical/materials/implantAndBoneMaterialsData.ts", 'nameRu: "Osstem TS III SA/CA (Южная Корея)",'),
		[],
	);
	// Negative: phantom actor / SanPiN brand still blocked inside allowlisted Class A files
	assert.ok(
		brandHits("packages/shared/src/fiscal/markingValidation.ts", 'const actor = "Смирнова А.В.";').includes("ANTI_BLIND_SANPIN_BRAND_AND_PHANTOM_ACTOR"),
	);
	assert.ok(
		brandHits("packages/shared/src/clinical/materials/implantAndBoneMaterialsData.ts", 'const dev = "Melag Vacuklav 44";').includes("ANTI_BLIND_SANPIN_BRAND_AND_PHANTOM_ACTOR"),
	);
	// Negative: sibling file outside exact path list must STILL be blocked
	assert.ok(
		brandHits("packages/shared/src/clinical/materials/unknownPresets.ts", 'nameRu: "Osstem TS III SA/CA (Южная Корея)",').includes("ANTI_BLIND_SANPIN_BRAND_AND_PHANTOM_ACTOR"),
	);

	// 4. Phantom 804n fallback (invoicesPrintHelpers.ts:152,229) + 0 FP on placeholders / tests
	assert.ok(
		brandHits("apps/web/src/components/billing/invoicesPrintHelpers.ts", 'const c = escapeHtml(it.code || "A16.07.002");').includes("ANTI_BLIND_PHANTOM_804N_FALLBACK"),
	);
	assert.ok(
		brandHits("apps/api/src/routes/surgery/index.ts", 'const code = norm?.code804n ?? "A16.07.001";').includes("ANTI_BLIND_PHANTOM_804N_FALLBACK"),
	);
	assert.deepEqual(
		brandHits("apps/web/src/components/inventory/ServiceConsumableNormsDrawer.tsx", 'placeholder={links[0]?.catalogItemCode || "A16.07.002.001"}'),
		[],
	);
	assert.deepEqual(
		brandHits("apps/web/src/components/__tests__/x.test.tsx", 'const c = it.code ?? "A16.07.002";'),
		[],
	);

	// 5. balanceKopecks != null shadows legacy balance (ROT-043 W2) + 0 FP on patientMergeReconciliation
	for (const badBal of [
		"const balanceKopecks = Number(family.balanceKopecks != null ? family.balanceKopecks : parseKopecks(family.balance));",
		"const curBal = family.balanceKopecks != null ? Number(family.balanceKopecks) : (family.balance ? parseKopecks(family.balance) : 0);",
		"const prevBalKop = familyBefore ? (familyBefore.balanceKopecks != null ? Number(familyBefore.balanceKopecks) : parseKopecks(familyBefore.balance ?? 0)) : 0;",
	]) {
		assert.ok(
			brandHits("apps/api/src/routes/family/familyGroupWriteRoutes.ts", badBal).includes("ANTI_BLIND_BALANCE_KOPECKS_SHADOWS_LEGACY"),
			`Must catch balanceKopecks shadowing: ${badBal}`,
		);
	}
	assert.deepEqual(
		brandHits("apps/api/src/services/patients/patientMergeModules/patientMergeReconciliation.ts", "const dupBal = dupFamily.balanceKopecks != null ? BigInt(dupFamily.balanceKopecks) : 0n;"),
		[],
	);
});

test("Guard-Hardener V6 diff guards: media readFileSync (pdf/xlsx/csv) + all 9 V6 AST rules (pos + neg)", () => {
	// 1. ANTI_BLIND_READFILESYNC_DICOM_OR_ARCHIVE extended to pdf/xlsx/csv
	for (const line of [
		'const buf = readFileSync(pdfPath);',
		'const data = fs.readFileSync("report.xlsx");',
		'const rows = readFileSync("patients.csv", "utf8");',
	]) {
		assert.ok(
			analyzeDiff(diffWith("apps/api/src/services/export/run.ts", line)).some(
				(v) => v.pattern.rule === "ANTI_BLIND_READFILESYNC_DICOM_OR_ARCHIVE",
			),
			`Must catch media/doc readFileSync: ${line}`,
		);
	}
	// Config JSON remains clean (e.g. lanMeshEnvelope.pure.ts:50)
	assert.deepEqual(
		analyzeDiff(diffWith("apps/api/src/services/lanMeshModules/lanMeshEnvelope.pure.ts", 'const raw = fs.readFileSync(pkgPath, "utf8"); // package.json')),
		[],
	);
	assert.deepEqual(
		analyzeDiff(diffWith("apps/api/src/services/export/run.ts", 'const cfg = readFileSync("config.json", "utf8");')),
		[],
	);

	// 2. V6 AST negative cases via checkRot058AstDiffGuards
	const noDiskIo = { readFileText: () => null };
	const cleanDiff = [
		diffWith("apps/web/src/components/settings/Brand.tsx", "export const B = () => <span>Ширина 8 мм</span>;"),
		diffWith("apps/web/src/components/settings/Cbct.tsx", 'export const C = ({ tier }: { tier: string }) => <span>{tier === "potato" ? "Базовый" : "Высокий"}</span>;'),
		diffWith("apps/web/src/components/inventory/Fefo.tsx", "export const F = ({ n }: { n: number }) => <span>Все партии: {n}</span>;"),
		diffWith("apps/web/src/components/billing/Bal.tsx", 'export const B = ({ n }: { n: number }) => <bdi dir="ltr">{`+${formatMoney(n).replace(/\\u200F/g, "")}`}</bdi>;'),
		diffWith("apps/web/src/components/print/Qr.tsx", "export const Q = ({ svg }: { svg: string }) => <div dangerouslySetInnerHTML={{ __html: sanitizeSignatureSvg(svg) }} />;"),
		diffWith("apps/api/src/services/cache.ts", "const cache = new BoundedTtlMap({ max: 100, ttlMs: 1000 });"),
	].join("\n");
	assert.deepEqual(checkRot058AstDiffGuards(cleanDiff, noDiskIo), []);
});

test("Guard-Hardener V7 diff guards: silent DB early-return per-file ratchet, hook inline-arrow dep, cyrillic x, and unsafe .innerHTML (2x pos+neg)", () => {
	const noDiskIo = { readFileText: () => null };
	// 1. Silent DB early-return ratchet: adding a new one fails; keeping existing or using throw/return false passes
	const dbTestDiff = diffWith("apps/api/src/tests/sampleDb.test.ts", "if (!dbAvailable) return;");
	assert.ok(
		checkTestFilesAstRegression(dbTestDiff, {
			readBefore: () => "",
			readAfter: () => "if (!dbAvailable) return;",
		}).some((v) => v.pattern.rule === "ANTI_GOODHART_AST_TEST_SILENT_DB_EARLY_RETURN"),
	);
	assert.deepEqual(
		checkTestFilesAstRegression(dbTestDiff, {
			readBefore: () => "if (!dbAvailable) return;",
			readAfter: () => "if (!dbAvailable) return;",
		}).filter((v) => v.pattern.rule === "ANTI_GOODHART_AST_TEST_SILENT_DB_EARLY_RETURN"),
		[],
	);
	assert.deepEqual(
		checkTestFilesAstRegression(diffWith("apps/api/src/tests/sampleDb.test.ts", "if (!db) throw new Error('no pg');"), {
			readBefore: () => "",
			readAfter: () => "function f(db: unknown) { if (!db) return false; } if (!db) throw new Error('no pg');",
		}).filter((v) => v.pattern.rule === "ANTI_GOODHART_AST_TEST_SILENT_DB_EARLY_RETURN"),
		[],
	);

	// 2. V7 ROT058 AST diff guards: hook inline-arrow dep, cyrillic x, unsafe .innerHTML =
	const badV7Diff = [
		diffWith("apps/web/src/hooks/useCycle.ts", "export function useCycle(opts?: { cb?: () => void }) { const cb = opts?.cb ?? (() => {}); return useCallback(() => cb(), [cb]); }"),
		diffWith("apps/web/src/components/radiology/Preset.ts", 'export const P = { nameRu: "КЛКТ 5х5 см" };'),
		diffWith("apps/web/src/lib/render.ts", "export const r = (el: HTMLElement, raw: string) => { el.innerHTML = raw; };"),
	].join("\n");
	const badV7Rules = new Set(checkRot058AstDiffGuards(badV7Diff, noDiskIo).map((v) => v.pattern.rule));
	assert.ok(badV7Rules.has("ANTI_BLIND_HOOK_INLINE_ARROW_DEP"));
	assert.ok(badV7Rules.has("ANTI_BLIND_CYRILLIC_X_DIMENSION"));
	assert.ok(badV7Rules.has("ANTI_BLIND_UNSAFE_DANGEROUS_HTML"));

	const cleanV7Diff = [
		diffWith("apps/web/src/hooks/useCycle.ts", "const NOOP = () => {}; export function useCycle(opts?: { cb?: () => void }) { const cb = opts?.cb ?? NOOP; return useCallback(() => cb(), [cb]); }"),
		diffWith("apps/web/src/components/radiology/Preset.ts", 'export const P = { nameRu: "КЛКТ 5×5 см" };'),
		diffWith("apps/web/src/lib/render.ts", 'export const r = (el: HTMLElement) => { el.innerHTML = ""; };'),
	].join("\n");
	assert.deepEqual(checkRot058AstDiffGuards(cleanV7Diff, noDiskIo), []);
});

test("Guard-Hardener V10: ANTI_BLIND_DEV_JARGON sanitizer .replace(/.../) FP fix + fetch content-length + cyrillic \\w + non-route diff fast-path", () => {
	// 1. MUST-ALLOW real sanitizer regexes (clinicalProtocolsMatcher.ts:71, clinicalTriageEngine.ts:348-352)
	assert.deepEqual(
		hits(
			"apps/web/src/components/visit/clinicalCatalog/clinicalProtocolsMatcher.ts",
			'.replace(/(?<![\\p{L}\\p{N}_])(дента|шаблон|дневник|soap|зуб)(?![\\p{L}\\p{N}_])/giu, " ")',
		),
		[],
	);
	assert.deepEqual(
		hits(
			"packages/shared/src/ai/clinicalTriageEngine.ts",
			'text = text.replace(/(?<![\\p{L}\\p{N}_])804н(?![\\p{L}\\p{N}_])/giu, "Прейскурант");',
		),
		[],
	);
	assert.deepEqual(
		hits(
			"packages/shared/src/ai/clinicalTriageEngine.ts",
			'text = text.replace(/приказ\\s*804н/gi, "Прейскурант").replace(/(?:54-ФЗ|ФЗ-54)/gi, "Касса");',
		),
		[],
	);

	// 2. MUST-CATCH real leaks even alongside .replace(/.../)
	for (const badLine of [
		'const s = text.replace(/foo/g, "Приказ 804н");',
		'const s = text.replace(/804н/gi, "Приказ 804н");',
		'<span>{text.replace(/804н/gi, "")} · Приказ 804н</span>',
		'const s = text.replace(/804н/gi, "$&");',
		'const s = "text.replace(/804н/gi, \'\')";',
		"<span>Приказ 804н</span>",
		"<span>Дневник приёма (SOAP)</span>",
	]) {
		assert.ok(
			hits("apps/web/src/components/visit/Note.tsx", badLine).includes("ANTI_BLIND_DEV_JARGON"),
			`MUST catch dev jargon leak: ${badLine}`,
		);
	}

	// 3. V10 ROT058 AST diff guards: fetch content-length without duplex & cyrillic + \w
	const noDiskIo = { readFileText: () => null };
	const badV10 = [
		diffWith("apps/api/src/services/s3.ts", 'await fetch(url, { method: "PUT", headers: { "Content-Length": String(n) }, body: buf });'),
		diffWith("apps/web/src/components/patients/mobile/patientFormatters.ts", "const R = /аллергическ\\w*/i;"),
	].join("\n");
	const badV10Rules = new Set(checkRot058AstDiffGuards(badV10, noDiskIo).map((v) => v.pattern.rule));
	assert.ok(badV10Rules.has("ANTI_BLIND_FETCH_MANUAL_CONTENT_LENGTH_WITHOUT_DUPLEX"));
	assert.ok(badV10Rules.has("ANTI_BLIND_CYRILLIC_ASCII_WORD_CLASS"));

	const cleanV10 = [
		diffWith("apps/api/src/services/s3.ts", 'await fetch(url, { method: "PUT", headers: { "Content-Length": String(n) }, body: stream, duplex: "half" });'),
		diffWith("apps/web/src/components/patients/mobile/patientFormatters.ts", "const R = /аллергическ\\p{L}*/iu;"),
	].join("\n");
	assert.deepEqual(checkRot058AstDiffGuards(cleanV10, noDiskIo), []);
});

test("Guard-Hardener V11: diff guards wire meta_graph_api_sunset_v21, qr_dark_missing_preserve_white, and scroll_into_view_block_start", () => {
	const noDiskIo = { readFileText: () => null };
	const badV11 = [
		diffWith("apps/api/src/routes/settingsV2/testers/badMeta.ts", 'const url = "https://graph.facebook.com/v24.0/12345?fields=id";'),
		diffWith("apps/web/src/components/finance/BadQr.tsx", 'export const Q = ({ qrSvg }: { qrSvg: string }) => <div className="bg-white dark:bg-white" data-testid="qr-box">{qrSvg}</div>;'),
		diffWith("apps/web/src/components/lab/BadLab.tsx", 'export const go = (el: HTMLElement) => el.scrollIntoView({ behavior: "smooth", block: "start" });'),
	].join("\n");
	const badRules = new Set(checkRot058AstDiffGuards(badV11, noDiskIo).map((v) => v.pattern.rule));
	assert.ok(badRules.has("ANTI_BLIND_META_GRAPH_API_SUNSET"));
	assert.ok(badRules.has("ANTI_BLIND_QR_DARK_MISSING_PRESERVE_WHITE"));
	assert.ok(badRules.has("ANTI_BLIND_SCROLL_INTO_VIEW_BLOCK_START"));

	const cleanV11 = [
		diffWith("apps/api/src/routes/settingsV2/testers/okMeta.ts", 'const url = "https://graph.facebook.com/v25.0/12345?fields=id";'),
		diffWith("apps/web/src/components/finance/OkQr.tsx", 'export const Q = ({ qrSvg }: { qrSvg: string }) => <div className="bg-white dark:bg-white" data-preserve-white="true" data-testid="qr-box">{qrSvg}</div>;'),
		diffWith("apps/web/src/components/lab/OkLab.tsx", 'export const go = (el: HTMLElement) => el.scrollIntoView({ behavior: "smooth", block: "nearest" });'),
		diffWith("apps/web/src/utils/localScroll.ts", 'export const go = (el: HTMLElement) => el.scrollIntoView({ block: "start" });'),
	].join("\n");
	assert.deepEqual(checkRot058AstDiffGuards(cleanV11, noDiskIo), []);
});

test("Guard-Hardener V12: diff guards wire all 5 V12 AST rules with 0 FP", () => {
	const noDiskIo = {
		readFileText: () => null,
		vaultContext: {
			registryKeys: new Set(["integrations.telegram.bot_token"]),
			apiReaderKeys: new Set(["integrations.telegram.bot_token"]),
		},
	};
	const badV12 = [
		diffWith("apps/web/src/features/settings-onboarding/sections/Bad.tsx", 'export const B = () => <ClinicSecretVaultInput secretKey="integrations.unknown.key" />;'),
		diffWith("apps/web/src/services/badApi.ts", "const p = schema.safeParse(x); if (!p.success) return { configured: false };"),
		diffWith("apps/web/src/components/visit/BadDraft.ts", 'localStorage.setItem("dente_schedule_quick_booking_draft", "{}");'),
		diffWith("apps/api/src/routes/pay/badPay.ts", 'const cfg = { fiscalizationOwner: "local_kkt", taxSystem: "usn_income" };'),
		diffWith("apps/web/src/components/visit/BadPreset.ts", 'export const NAME = "Пломба Estelite Asteria";'),
	].join("\n");
	const badRules = new Set(checkRot058AstDiffGuards(badV12, noDiskIo).map((v) => v.pattern.rule));
	assert.ok(badRules.has("ANTI_BLIND_VAULT_SECRET_KEY_SPLIT_BRAIN"));
	assert.ok(badRules.has("ANTI_BLIND_ZOD_SAFEPARSE_SILENT_EMPTY_FALLBACK"));
	assert.ok(badRules.has("ANTI_BLIND_UNSCOPED_DENTE_LOCALSTORAGE_KEY"));
	assert.ok(badRules.has("ANTI_BLIND_HARDCODED_FISCAL_OWNER_OR_TAX_SYSTEM"));
	assert.ok(badRules.has("ANTI_BLIND_LOCAL_BRAND_PRESET_CLONE"));

	const cleanV12 = [
		diffWith("apps/web/src/features/settings-onboarding/sections/Ok.tsx", 'export const B = () => <ClinicSecretVaultInput secretKey="integrations.telegram.bot_token" />;'),
		diffWith("apps/web/src/services/okApi.ts", 'const p = schema.safeParse(x); if (!p.success) { clientLogger.warn(p.error); throw new Error("bad"); }'),
		diffWith("apps/web/src/components/visit/OkDraft.ts", 'localStorage.setItem("dente_theme", "dark");'),
		diffWith("apps/api/src/routes/pay/okPay.ts", "const cfg = { fiscalizationOwner: resolved.owner, taxSystem: resolved.taxSystem };"),
		diffWith("apps/web/src/components/visit/OkPreset.ts", 'export const NAME = "Нанокомпозит светоотверждаемый";'),
		diffWith("apps/api/src/speech/dentalSpeechPostProcessor.ts", 'export const DICT = ["Ультракаин"];'),
	].join("\n");
	assert.deepEqual(checkRot058AstDiffGuards(cleanV12, noDiskIo), []);
});

test("checkRouteOrphanDiffRegression recognizes real Electron denteHwAgentServer /api/hw/pos* routes while blocking typos and wrong methods", () => {
	const hwDiff = [
		diffWith("apps/web/src/services/hardware/posProbeOk.ts", 'await fetch(`${base}/api/hw/pos/ping`, { method: "POST" });'),
		diffWith("apps/web/src/services/hardware/posProbeBad.ts", 'await fetch(`${base}/api/hw/pos/nonexistent`, { method: "POST" });'),
		diffWith("apps/web/src/services/hardware/posProbeMethod.ts", 'await fetch(`${base}/api/hw/pos`, { method: "GET" });'),
	].join("\n");
	const violations = checkRouteOrphanDiffRegression(hwDiff, {
		readBefore: () => "",
		readAfter: (p) => {
			if (p.endsWith("posProbeOk.ts")) return 'export async function ok(base: string) { await fetch(`${base}/api/hw/pos/ping`, { method: "POST" }); }';
			if (p.endsWith("posProbeBad.ts")) return 'export async function bad(base: string) { await fetch(`${base}/api/hw/pos/nonexistent`, { method: "POST" }); }';
			return 'export async function wrong(base: string) { await fetch(`${base}/api/hw/pos`, { method: "GET" }); }';
		},
	});
	assert.deepEqual(
		violations.map((v) => `${v.pattern.rule}:${v.codeSnippet}`).sort(),
		[
			"ANTI_BROKEN_CLIENT_TO_SERVER_WIRE:POST /api/hw/pos/nonexistent",
			"ANTI_BROKEN_CLIENT_TO_SERVER_WIRE_METHOD:GET /api/hw/pos",
		],
	);
});

test("Guard-Hardener Wave 9: Order 804n fake subcodes (Class A) and semantic mismatches (Class B) with zero FP", () => {
	const noDiskIo = { readFileText: () => null };

	// Class A: every invented subcode must fail in web/api/shared production files
	for (const fake of [
		"A16.07.030.004",
		"A16.07.030.005",
		"A16.07.008.004",
		"A16.07.008.005",
		"A16.07.011.001",
		"A16.07.002.099",
	]) {
		const hitRules = checkRot058AstDiffGuards(
			diffWith("apps/api/src/services/inventory/bomSeeds/fakeSeed.ts", `export const S = { serviceCode: "${fake}" };`),
			noDiskIo,
		).map((v) => v.pattern.rule);
		assert.ok(
			hitRules.includes("ANTI_BLIND_ORDER_804N_FAKE_SUBCODE"),
			`Class A fake subcode ${fake} MUST be blocked`,
		);
	}

	// Class B: every semantic mismatch pair must fail
	const badPairs = [
		["A16.07.027", "Медикаментозная обработка пародонтальных карманов"],
		["A16.07.050", "Профгигиена и чистка зубов"],
		["A16.07.050", "Герметизация фиссур"],
		["A16.07.018", "Закрытый кюретаж при заболеваниях пародонта"],
		["A16.07.002.001", "Восстановление зуба фотополимерной пломбой"],
		["A16.07.002.001", "Восстановление зуба светоотверждаемым композитом"],
		["A16.07.002.001", "Наложение коффердама"],
		["A16.07.057", "Метод серебрения молочного зуба SDF"],
		["A16.07.091", "Временное пломбирование канала гидроксидом кальция Ca(OH)2"],
		["A11.07.012", "Анестезия инфильтрационная артикаин"],
		["A11.07.012", "Профгигиена Air-Flow"],
		["A06.07.004", "КЛКТ 3D челюстно-лицевой области"],
		["A16.07.006", "Профессиональная гигиена и чистка"],
		["A16.07.006", "Вскрытие абсцесса (периостотомия)"],
		["A16.07.053", "Глубокое фторирование эмали"],
	];
	for (const [code, title] of badPairs) {
		const hitRules = checkRot058AstDiffGuards(
			diffWith("apps/web/src/components/visit/BadPreset.ts", `export const P = { code: "${code}", title: "${title}" };`),
			noDiskIo,
		).map((v) => v.pattern.rule);
		assert.ok(
			hitRules.includes("ANTI_BLIND_ORDER_804N_SEMANTIC_MISMATCH"),
			`Class B mismatch ${code} <-> "${title}" MUST be blocked`,
		);
	}
	const perioHits = checkRot058AstDiffGuards(
		diffWith("apps/web/src/components/visit/BadPerio.ts", 'export const P = { code: "A16.07.006", title: "Вскрытие абсцесса (периостотомия)" };'),
		noDiskIo,
	);
	assert.equal(
		perioHits.some((v) => v.pattern?.message?.includes("A16.07.011") && !v.pattern?.message?.includes("A16.07.017")),
		true,
		"Periostotomy semantic mismatch hint must recommend A16.07.011 (not A16.07.017)",
	);

	// Valid same-literal combinations, cement filling for A16.07.002.001, tests, comments, and explicit migration markers MUST pass
	const validDiff = [
		diffWith("apps/web/src/components/visit/Ok.ts", 'export const OK1 = { code: "A16.07.002.001", title: "Восстановление зуба пломбой из стоматологического цемента" };'),
		diffWith("apps/web/src/components/visit/Ok2.ts", 'export const OK2 = { code: "A16.07.002.010", title: "Восстановление зуба фотополимерной пломбой" };'),
		diffWith("apps/web/src/components/visit/Ok3.ts", 'export const OK3 = { code: "A11.07.012", title: "Глубокое фторирование эмали зуба" };'),
		diffWith("apps/web/src/components/visit/Ok4.ts", 'export const OK4 = { code: "A06.07.004", title: "Ортопантомография (ОПТГ)" };'),
		diffWith("apps/web/src/components/visit/Ok5.ts", 'export const OK5 = { code: "A16.07.050", title: "Профессиональное отбеливание зубов" };'),
		diffWith("apps/web/src/components/visit/Ok6.ts", 'export const OK6 = { code: "A16.07.091", title: "Снятие временной пломбы" };'),
		diffWith("apps/web/src/components/visit/Ok7.ts", 'export const OK7 = { code: "A16.07.053", title: "Снятие несъемной ортопедической конструкции" };'),
		diffWith("apps/web/src/components/visit/Ok8.ts", 'export const OK8 = { code: "A16.07.057", title: "Запечатывание фиссуры зуба герметиком" };'),
		diffWith("apps/web/src/components/visit/Ok9.ts", 'export const OK9 = { code: "A16.07.006", title: "Протезирование зуба с использованием имплантата" };'),
		diffWith("apps/web/src/components/visit/Ok10.ts", 'export const OK10 = { code: "A16.07.027", title: "Остеотомия челюсти" };'),
		diffWith("apps/web/src/components/visit/Ok11.ts", 'export const OK11 = { code: "A16.07.018", title: "Ортодонтическое скрепление металлической проволокой" };'),
		diffWith("apps/web/src/components/visit/__tests__/neg804n.test.ts", 'export const T = { code: "A16.07.030.004", title: "A11.07.012 анестезия" };'),
		diffWith("packages/shared/src/clinical/endo/localMicro.ts", 'export const M = { code: "A16.07.030.005" /* 804N_LOCAL_CLINIC_CODE */, title: "Операционный микроскоп" };'),
		diffWith("packages/shared/src/clinical/toothCanalsBilling/legacy.ts", 'export const LEGACY_804N_MAP = { "A16.07.030.004": "A16.07.030.003" };'),
		diffWith("packages/shared/src/documents/templates/okHtml.ts", 'export const TPL = `<table><tr><td>A16.07.051</td><td>ГИГИЕНА</td></tr><tr><td>A16.07.006</td><td>Коронка на имплантате</td></tr></table>`;'),
		diffWith("apps/web/src/components/visit/OkBranch.ts", 'export function ok(t: string, c?: string) { if (t.includes("анестези") || c?.startsWith("B01.003.004")) return true; return false; }'),
		diffWith("apps/web/src/components/visit/OkBranch2.ts", 'export function ok(t: string, c?: string) { if (t.includes("фторирован") || c?.startsWith("A11.07.012")) return true; return false; }'),
	].join("\n");
	assert.deepEqual(checkRot058AstDiffGuards(validDiff, noDiskIo), []);

	// Wave 10: startsWith("A...") semantic branch mismatch + fake subcode
	const startsWithBad = [
		diffWith("apps/web/src/components/visit/BadBom.ts", 'export function f(t: string, c?: string) { if (t.includes("анестези") || c?.startsWith("A11.07.012")) return 1; return 0; }'),
		diffWith("apps/web/src/components/visit/BadFake.ts", 'export function f(c?: string) { if (c?.startsWith("A16.07.030.004")) return 1; return 0; }'),
		diffWith("apps/web/src/components/visit/BadHyg.ts", 'export function f(t: string, c?: string) { if (t.includes("чистк") || c?.startsWith("A16.07.050")) return 1; return 0; }'),
	].join("\n");
	const swRules = checkRot058AstDiffGuards(startsWithBad, noDiskIo).map((v) => v.pattern.rule);
	assert.equal(swRules.filter((r) => r === "ANTI_BLIND_ORDER_804N_SEMANTIC_MISMATCH").length, 2);
	assert.equal(swRules.filter((r) => r === "ANTI_BLIND_ORDER_804N_FAKE_SUBCODE").length, 1);
});

test("Guard-Hardener V15: --worktree scans untracked code files, ignores 2500+ scratch/proofs files (<5s), and timeless model soft warning has 0 FP", () => {
	// 1. CLI flag resolution and filterUntrackedCodeFiles
	assert.deepEqual(resolveDiffModeFlags(["--worktree"]), {
		isAll: true,
		isWorktree: true,
		includeUntracked: true,
		explicitFiles: [],
	});
	assert.deepEqual(resolveDiffModeFlags(["--all", "--include-untracked"]), {
		isAll: true,
		isWorktree: false,
		includeUntracked: true,
		explicitFiles: [],
	});
	assert.deepEqual(resolveDiffModeFlags(["--all"]), {
		isAll: true,
		isWorktree: false,
		includeUntracked: false,
		explicitFiles: [],
	});
	assert.deepEqual(
		filterUntrackedCodeFiles([
			"scratch/junk.ts",
			"apps/api/scratch/tmp.ts",
			"scratch_debug.mjs",
			"docs/proofs/wave/probe.ts",
			"docs/screenshots/a.html",
			"docs/archive/old.ts",
			"research/ref.ts",
			"node_modules/pkg/index.js",
			"docs/readme.md",
			"apps/api/src/ai/newTool.ts",
			"apps/web/src/components/NewPanel.tsx",
		]),
		["apps/api/src/ai/newTool.ts", "apps/web/src/components/NewPanel.tsx"],
	);

	// 2. Real temp git repo with staged clean edit, untracked bugs, simulator file, and 2500+ junk files in scratch/
	const tmp = mkdtempSync(path.join(tmpdir(), "dente-v15-worktree-"));
	try {
		const git = (args) => execFileSync("git", args, { cwd: tmp, encoding: "utf8" });
		git(["init"]);
		git(["config", "user.email", "test@example.com"]);
		git(["config", "user.name", "DENTE Test"]);
		mkdirSync(path.join(tmp, "apps/api/src/ai"), { recursive: true });
		mkdirSync(path.join(tmp, "apps/web/src/components/sanpin/kraft"), { recursive: true });
		mkdirSync(path.join(tmp, "docs/proofs/x"), { recursive: true });
		mkdirSync(path.join(tmp, "scratch/bulk"), { recursive: true });

		writeFileSync(path.join(tmp, "apps/api/src/ai/existing.ts"), "export const ok = 1;\n", "utf8");
		git(["add", "apps/api/src/ai/existing.ts"]);
		git(["commit", "-m", "init"]);

		// Stage a clean edit (old bug: --worktree silently fell back to --cached and returned PASSED!)
		writeFileSync(path.join(tmp, "apps/api/src/ai/existing.ts"), "export const ok = 2;\n", "utf8");
		git(["add", "apps/api/src/ai/existing.ts"]);

		// Untracked bugs mirroring the real a3b3baee incident
		const txBugSrc = "export async function run(tx: any) { return Promise.all([tx.select(), tx.select()]); }\n";
		const testBugSrc = "export const x = ({} as unknown as { a: number }).a;\n";
		const simBugSrc = "export const Tracker = () => null;\n";
		writeFileSync(path.join(tmp, "apps/api/src/ai/agentExcellenceTools.ts"), txBugSrc, "utf8");
		writeFileSync(path.join(tmp, "apps/api/src/ai/agentExcellence.test.ts"), testBugSrc, "utf8");
		writeFileSync(path.join(tmp, "apps/web/src/components/sanpin/kraft/Tracker.tsx"), simBugSrc, "utf8");
		// Untracked noise that must be ignored without slowing down
		writeFileSync(path.join(tmp, "docs/proofs/x/junk.ts"), "const bad = x as any;\n", "utf8");
		for (let i = 0; i < 2500; i++) {
			writeFileSync(path.join(tmp, "scratch/bulk", `j_${i}.ts`), "const bad = x as any;\n", "utf8");
		}

		const t0 = Date.now();
		const untracked = collectUntrackedCodeFiles({ rootDir: tmp });
		const diffText = getDiff({ rootDir: tmp, isAll: true, includeUntracked: true });
		const elapsedMs = Date.now() - t0;

		assert.equal(elapsedMs < 5000, true, `Expected --worktree diff collection <5000ms with 2500 scratch files, took ${elapsedMs}ms`);
		assert.deepEqual(untracked, [
			"apps/api/src/ai/agentExcellence.test.ts",
			"apps/api/src/ai/agentExcellenceTools.ts",
			"apps/web/src/components/sanpin/kraft/Tracker.tsx",
		]);
		const synOld = buildSyntheticDiffForFile("apps/api/src/ai/existing.ts", { rootDir: tmp, isNewFile: false });
		assert.equal(synOld.includes("new file mode 100644"), false);
		const synNew = buildSyntheticDiffForFile("apps/web/src/components/sanpin/kraft/Tracker.tsx", { rootDir: tmp, isNewFile: true });
		assert.equal(synNew.includes("new file mode 100644"), true);

		const rules = new Set(analyzeDiff(diffText, { rootDir: tmp }).map((v) => v.pattern.rule));
		assert.ok(rules.has("ANTI_BLIND_PG_TX_CONCURRENT_PROMISE_ALL"), `Must catch Promise.all on tx in untracked file, got: ${[...rules].join(", ")}`);
		assert.ok(rules.has("ANTI_BLIND_AS_ANY"), `Must catch explicit any in untracked file, got: ${[...rules].join(", ")}`);
		assert.ok(rules.has("ANTI_BLIND_BAN_NEW_SIMULATOR_FILE"), `Must catch untracked simulator file, got: ${[...rules].join(", ")}`);

		const fileContents = new Map([
			["apps/api/src/ai/agentExcellenceTools.ts", txBugSrc],
			["apps/api/src/ai/agentExcellence.test.ts", testBugSrc],
			["apps/web/src/components/sanpin/kraft/Tracker.tsx", simBugSrc],
		]);
		const testAstRules = new Set(
			checkTestFilesAstRegression(diffText, {
				readBefore: () => "",
				readAfter: (f) => fileContents.get(f) ?? "",
			}).map((v) => v.pattern.rule),
		);
		assert.ok(
			testAstRules.has("ANTI_GOODHART_AST_TEST_UNSAFE_DOUBLE_CAST"),
			`Must catch as unknown as in untracked test file, got: ${[...testAstRules].join(", ")}`,
		);

		// End-to-end CLI invocation with --worktree while clean file is staged MUST exit non-zero
		const scriptAbs = path.resolve(process.cwd(), "scripts/check-staged-safety.mjs");
		let exitCode = 0;
		let stderr = "";
		try {
			execFileSync(process.execPath, [scriptAbs, "--worktree"], { cwd: tmp, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
		} catch (err) {
			exitCode = err.status ?? 1;
			stderr = String(err.stderr ?? "");
		}
		assert.equal(exitCode, 1, "--worktree CLI must fail on untracked bugs even when staged diff is clean");
		assert.ok(stderr.includes("agentExcellenceTools.ts"));
		assert.ok(stderr.includes("agentExcellence.test.ts"));
	} finally {
		rmSync(tmp, { recursive: true, force: true });
	}

	// 3. Timeless model hardcode soft warning (Part 20): positives vs strict 0-FP negatives
	assert.equal(stripCommentsKeepStrings('const m = "gemini-3.6-flash"; // note').code.trim(), 'const m = "gemini-3.6-flash";');
	const posDiff = [
		diffWith("apps/web/src/components/copilot/NewUi.tsx", 'export const M = ["gemini-3.6-flash", "claude-3-5-sonnet", "gpt-4o", "deepseek-r1"];'),
		diffWith("apps/web/src/components/copilot/Label.tsx", 'export const L = "Gemini 3.6 Flash";'),
		diffWith("apps/web/src/services/voiceCfg.ts", 'export const V = "models/gemini-3.5-transcribe-live";'),
		diffWith("apps/api/src/ai/harness/systemPromptBuilder.ts", 'export const P = "Доступно 18 доменов и 24 базовых веб-инструмента";'),
		diffWith("apps/web/src/components/copilot/NewWhisper.tsx", 'export const W = "whisper-large-v3";'),
	].join("\n");
	const posWarnings = checkTimelessModelHardcodeWarnings(posDiff);
	assert.equal(posWarnings.length, 5, `Expected 5 timeless warnings, got: ${JSON.stringify(posWarnings)}`);

	const negDiff = [
		diffWith("apps/web/src/components/copilot/__tests__/x.test.tsx", 'const m = "gemini-3.6-flash";'),
		diffWith("apps/api/src/ai/harness/__tests__/y.test.ts", 'const m = "deepseek-chat";'),
		diffWith("apps/api/src/ai/harness/discovery/domainCatalog.ts", " * Реестр всех 18 доменов CRM"),
		diffWith("apps/web/src/components/copilot/copilotToolHumanLabels.ts", "// 24 базовых веб-инструмента CRM"),
		diffWith("apps/web/src/components/copilot/InlineComment.tsx", 'const label = "Ассистент"; // gemini-3.6-flash'),
		diffWith("apps/api/src/ai/modelManifestV2.ts", 'const m = "gemini-3.6-flash";'),
		diffWith("apps/cloud-relay/src/services/rfPolicyRouter.ts", 'const m = "gpt-4o";'),
		diffWith("apps/api/src/ai/privacy/aiPrivacyFirewall.ts", 'const m = "claude-3-5-sonnet";'),
		diffWith("apps/api/src/ai/router/agentRouterCore.ts", 'const m = "deepseek-r1";'),
		diffWith("apps/api/src/ai/harness/modelCapabilitiesRegistry.ts", 'const m = "gemini-3.5-flash";'),
		diffWith("apps/web/src/components/settings/pricesTab/PricesCatalogTable.tsx", 'title="Заполнить 30 базовых услуг прейскуранта"'),
		[
			"diff --git a/apps/web/src/components/copilot/settings/CopilotSettingsModelRouting.tsx b/apps/web/src/components/copilot/settings/CopilotSettingsModelRouting.tsx",
			"--- a/apps/web/src/components/copilot/settings/CopilotSettingsModelRouting.tsx",
			"+++ b/apps/web/src/components/copilot/settings/CopilotSettingsModelRouting.tsx",
			"@@ -16,2 +16,3 @@",
			' { id: "gemini-3.6-flash", provider: "gemini" },',
			"+export const helperLabel = 'Выбор модели';",
		].join("\n"),
	].join("\n");
	assert.deepEqual(checkTimelessModelHardcodeWarnings(negDiff), []);

	// Soft warning must NOT block commit (exit code 0) when no blocking violation exists
	const warnTmp = mkdtempSync(path.join(tmpdir(), "dente-v15-timeless-"));
	try {
		execFileSync("git", ["init"], { cwd: warnTmp, encoding: "utf8" });
		execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: warnTmp, encoding: "utf8" });
		execFileSync("git", ["config", "user.name", "DENTE Test"], { cwd: warnTmp, encoding: "utf8" });
		mkdirSync(path.join(warnTmp, "apps/web/src/components/copilot"), { recursive: true });
		const rel = "apps/web/src/components/copilot/SoftWarnOnly.tsx";
		writeFileSync(path.join(warnTmp, rel), 'export const M = "";\n', "utf8");
		execFileSync("git", ["add", rel], { cwd: warnTmp, encoding: "utf8" });
		execFileSync("git", ["commit", "-m", "init"], { cwd: warnTmp, encoding: "utf8" });
		writeFileSync(path.join(warnTmp, rel), 'export const M = "gemini-3.6-flash";\n', "utf8");
		const scriptAbs = path.resolve(process.cwd(), "scripts/check-staged-safety.mjs");
		const res = spawnSync(process.execPath, [scriptAbs, "--files", rel], {
			cwd: warnTmp,
			encoding: "utf8",
		});
		assert.equal(res.status, 0, `Soft warning must exit 0, got ${res.status}: ${res.stderr}`);
		assert.ok(res.stderr.includes("TIMELESS SOFT WARNING"), `Expected TIMELESS SOFT WARNING on stderr, got: ${res.stderr}`);
		assert.ok(res.stdout.includes("DIFF SAFETY PASSED"), `Expected DIFF SAFETY PASSED on stdout, got: ${res.stdout}`);
	} finally {
		rmSync(warnTmp, { recursive: true, force: true });
	}
});

test("Guard-Hardener V17: diff-scoped AST wiring (tz format, CRPT Bearer, overflow-hidden+sticky) + checkBrokenStaticNamedImports on test files", () => {
	// 1. checkRot058AstDiffGuards wires all 3 V17 rules
	const tzDiff = diffWith("apps/web/src/components/visit/Timer.tsx", 'export const t = formatInClinicTz(new Date(), "Europe/Moscow", "DD.MM HH:mm");');
	assert.ok(checkRot058AstDiffGuards(tzDiff, { readFileText: () => null }).some((v) => v.pattern.rule === "ANTI_BLIND_UNSUPPORTED_CLINIC_TZ_FORMAT"));
	assert.deepEqual(
		checkRot058AstDiffGuards(
			diffWith("apps/web/src/components/visit/Timer.tsx", 'export const t = formatInClinicTz(new Date(), "Europe/Moscow", "DD.MM.YYYY HH:mm");'),
			{ readFileText: () => null },
		).filter((v) => v.pattern.rule === "ANTI_BLIND_UNSUPPORTED_CLINIC_TZ_FORMAT"),
		[],
	);

	const mdlpDiff = diffWith(
		"apps/api/src/services/daemons/mdlpOutboxDaemon.ts",
		'const h = { Authorization: `Bearer ${token}` };',
	);
	assert.ok(checkRot058AstDiffGuards(mdlpDiff, { readFileText: () => null }).some((v) => v.pattern.rule === "ANTI_BLIND_CRPT_MDLP_BEARER_AUTH"));
	assert.deepEqual(
		checkRot058AstDiffGuards(
			diffWith("apps/api/src/services/daemons/mdlpOutboxDaemon.ts", 'const h = { Authorization: `token ${token}` };'),
			{ readFileText: () => null },
		).filter((v) => v.pattern.rule === "ANTI_BLIND_CRPT_MDLP_BEARER_AUTH"),
		[],
	);

	const ovDiff = [
		"diff --git a/apps/web/src/features/settings-onboarding/shell/Bad.tsx b/apps/web/src/features/settings-onboarding/shell/Bad.tsx",
		"--- a/apps/web/src/features/settings-onboarding/shell/Bad.tsx",
		"+++ b/apps/web/src/features/settings-onboarding/shell/Bad.tsx",
		"@@ -1,0 +1,1 @@",
		'+export const C = () => <div data-testid="settings-view" className="flex flex-col !overflow-hidden"><span className="sticky top-0">A</span></div>;',
	].join("\n");
	assert.ok(checkRot058AstDiffGuards(ovDiff, { readFileText: () => null }).some((v) => v.pattern.rule === "ANTI_BLIND_OVERFLOW_HIDDEN_WRAPS_STICKY"));

	// 2. checkBrokenStaticNamedImports now catches missing exports in *.test.tsx files (5 rollback regressions!)
	const tmpRoot = mkdtempSync(path.join(tmpdir(), "dente-v17-test-imports-"));
	try {
		const writeRel = (rel, txt) => {
			const full = path.join(tmpRoot, rel);
			mkdirSync(path.dirname(full), { recursive: true });
			writeFileSync(full, txt, "utf8");
		};
		writeRel("apps/web/src/components/lab/orderEngine/labDateUtils.ts", "export function isLabOrderReady(s: string) { return s === 'ready'; }\n");
		writeRel(
			"apps/web/src/tests/sampleLab.test.tsx",
			'import { isLabOrderCompletedOrReadyStatus } from "../components/lab/orderEngine/labDateUtils";\nexport const x = isLabOrderCompletedOrReadyStatus;\n',
		);
		const testDiff = diffWith(
			"apps/web/src/tests/sampleLab.test.tsx",
			'import { isLabOrderCompletedOrReadyStatus } from "../components/lab/orderEngine/labDateUtils";',
		);
		const hits = checkBrokenStaticNamedImports(testDiff, { rootDir: tmpRoot });
		assert.equal(hits.length, 1, `Expected broken named import in *.test.tsx to be caught, got ${JSON.stringify(hits)}`);
		assert.equal(hits[0].pattern.rule, "ANTI_BROKEN_STATIC_NAMED_IMPORT");
		assert.ok(hits[0].pattern.message.includes("isLabOrderReady"));

		// Valid test import passes with 0 hits
		writeRel(
			"apps/web/src/tests/sampleLabOk.test.tsx",
			'import { isLabOrderReady } from "../components/lab/orderEngine/labDateUtils";\nexport const x = isLabOrderReady;\n',
		);
		const okTestDiff = diffWith(
			"apps/web/src/tests/sampleLabOk.test.tsx",
			'import { isLabOrderReady } from "../components/lab/orderEngine/labDateUtils";',
		);
		assert.deepEqual(checkBrokenStaticNamedImports(okTestDiff, { rootDir: tmpRoot }), []);
	} finally {
		rmSync(tmpRoot, { recursive: true, force: true });
	}
});

test("Guard-Hardener V19: ANTI_BLIND_ZOD_BRAND_DEFAULT and hardened TIMELESS_MODEL_HARDCODE_RE (доменах + apps/api/src/ai/)", () => {
	// 1. Zod .default("<brand>")
	const zodBad = [
		diffWith("packages/shared/src/radiology/v33dContracts.ts", 'brand: z.string().min(1).max(80).default("Osstem"),'),
		diffWith("packages/shared/src/aesthetic/dsdGeometry.ts", 'material: z.string().default("Керамика E.max"),'),
		diffWith("packages/shared/src/schemas/anesthesia.ts", 'drugBrandName: z.string().default("Ультракаин Д-С"),'),
	].join("\n");
	const zodHits = analyzeDiff(zodBad, { readFileText: () => null }).filter(
		(v) => v.pattern.rule === "ANTI_BLIND_ZOD_BRAND_DEFAULT",
	);
	assert.equal(zodHits.length, 3, `Expected 3 ANTI_BLIND_ZOD_BRAND_DEFAULT hits, got: ${JSON.stringify(zodHits)}`);

	const zodClean = [
		diffWith("packages/shared/src/radiology/v33dContracts.ts", "brand: z.string().min(1).max(80).optional(),"),
		diffWith("packages/shared/src/radiology/v33dContracts.ts", 'material: z.string().default("Титановый имплантат"),'),
		diffWith("packages/shared/src/radiology/__tests__/v33d.test.ts", 'brand: z.string().default("Osstem"),'),
		diffWith("packages/shared/src/radiology/v33dContracts.ts", '// brand: z.string().default("Straumann"),'),
	].join("\n");
	assert.deepEqual(
		analyzeDiff(zodClean, { readFileText: () => null }).filter(
			(v) => v.pattern.rule === "ANTI_BLIND_ZOD_BRAND_DEFAULT",
		),
		[],
	);

	// 2. Hardened TIMELESS_MODEL_HARDCODE_RE catches prepositional "в 18 доменах", arbitrary "134 инструмента", and dentalTools/ scope
	const timelessBad = [
		diffWith("apps/api/src/ai/dentalTools/crmCoreMetaTools.ts", 'description: "Поиск операций в 18 доменах CRM",'),
		diffWith("apps/api/src/ai/harness/discovery/frozenCoreContract.ts", '"Что: поиск по 18 доменам. Всего 134 инструмента."'),
	].join("\n");
	const timelessHits = checkTimelessModelHardcodeWarnings(timelessBad);
	assert.equal(timelessHits.length, 2, `Expected 2 hardened timeless warnings, got: ${JSON.stringify(timelessHits)}`);

	const timelessClean = [
		diffWith("apps/api/src/ai/dentalTools/crmCoreMetaTools.ts", 'description: "Поиск операций по доменам CRM",'),
		diffWith("apps/api/src/ai/dentalTools/crmCoreMetaTools.ts", " * Поиск операций в 18 доменах CRM."),
	].join("\n");
	assert.deepEqual(checkTimelessModelHardcodeWarnings(timelessClean), []);
});

test("Guard-Hardener V20: hardened ZOD_BRAND_DEFAULT (e-max, Fuji IX, Invisalign, 0 FP on file.max/Sparkline) + max-[768px] + rtl transform variants", () => {
	const zodBad = [
		diffWith("packages/shared/src/aesthetic/dsdGeometry.ts", 'material: z.string().trim().min(1).max(120).default("Керамика E.max (DSD Wax-up + Mock-up)"),'),
		diffWith("packages/shared/src/schemas/imagingSessionAndAnesthesiaSchemas.ts", 'drugBrandName: z.string().default("Ультракаин Д-С"),'),
		diffWith("packages/shared/src/aesthetic/veneers.ts", 'material: z.string().default("Винир E-max"),'),
		diffWith("packages/shared/src/pediatric/filling.ts", 'material: z.string().default("Цемент Fuji IX"),'),
		diffWith("packages/shared/src/ortho/aligner.ts", 'system: z.string().default("Элайнеры Invisalign"),'),
	].join("\n");
	const zodHits = analyzeDiff(zodBad, { readFileText: () => null }).filter(
		(v) => v.pattern.rule === "ANTI_BLIND_ZOD_BRAND_DEFAULT",
	);
	assert.equal(zodHits.length, 5, `Expected 5 ZOD_BRAND_DEFAULT hits, got: ${JSON.stringify(zodHits)}`);

	const zodMultiline = [
		"diff --git a/packages/shared/src/aesthetic/multi.ts b/packages/shared/src/aesthetic/multi.ts",
		"--- a/packages/shared/src/aesthetic/multi.ts",
		"+++ b/packages/shared/src/aesthetic/multi.ts",
		"@@ -1,0 +1,3 @@",
		"+material: z.string()",
		'+  .default(',
		'+    "Керамика E.max (DSD Wax-up + Mock-up)"',
		"+  ),",
	].join("\n");
	assert.equal(
		analyzeDiff(zodMultiline, { readFileText: () => null }).filter((v) => v.pattern.rule === "ANTI_BLIND_ZOD_BRAND_DEFAULT").length,
		1,
		"Multiline Zod .default() with brand must be caught",
	);

	const zodClean = [
		diffWith("packages/shared/src/radiology/v33dContracts.ts", 'ext: z.string().default("file.max"),'),
		diffWith("packages/shared/src/analytics/charts.ts", 'chartType: z.string().default("Sparkline"),'),
		diffWith("packages/shared/src/aesthetic/dsdGeometry.ts", 'material: z.string().default("Дисиликат лития"),'),
		diffWith("packages/shared/src/schemas/__tests__/anesthesia.test.ts", 'drugBrandName: z.string().default("Ультракаин Д-С"),'),
		diffWith("packages/shared/src/schemas/anesthesia.ts", '// drugBrandName: z.string().default("Ультракаин Д-С"),'),
	].join("\n");
	assert.deepEqual(
		analyzeDiff(zodClean, { readFileText: () => null }).filter((v) => v.pattern.rule === "ANTI_BLIND_ZOD_BRAND_DEFAULT"),
		[],
	);

	// Diff-scoped AST guards for max-[768px]: and rtl: transform variants
	const twBad = [
		diffWith("apps/web/src/components/Btn.tsx", 'export const Btn = () => <button className="max-[768px]:min-h-[44px]" />;'),
		diffWith("apps/web/src/components/Ico.tsx", 'export const Ico = () => <span className="rtl:-scale-x-100" />;'),
	].join("\n");
	const twRules = checkRot058AstDiffGuards(twBad, { readFileText: () => null }).map((v) => v.pattern.rule).sort();
	assert.deepEqual(twRules, ["ANTI_BLIND_RTL_TRANSFORM_VARIANT", "ANTI_BLIND_TAILWIND_MAX_768_TRAP"]);

	const twClean = [
		diffWith("apps/web/src/components/Btn.tsx", 'export const Btn = () => <button className="max-[767.98px]:min-h-[44px] max-md:h-11" />;'),
		diffWith("apps/web/src/components/Ico.tsx", 'export const Ico = () => <span className="dente-rtl-mirror-icon rtl:space-x-reverse" />;'),
	].join("\n");
	assert.deepEqual(checkRot058AstDiffGuards(twClean, { readFileText: () => null }), []);
});

test("Guard-Hardener V22: css_nav_animation_both, scripts cyrillic_word_boundary, and case_collision_filename (2x pos+neg)", () => {
	// 1. css_nav_animation_both
	const navBad = diffWith(
		"apps/web/src/styles/modules/sidebar.css",
		".nav-item { animation: fade-up 0.25s both; }",
	);
	assert.deepEqual(
		checkRot058AstDiffGuards(navBad, { readFileText: () => null }).map((v) => v.pattern.rule),
		["ANTI_BLIND_CSS_NAV_ANIMATION_BOTH"],
	);
	const navNestedBad = [
		"diff --git a/apps/web/src/styles/modules/sidebar.css b/apps/web/src/styles/modules/sidebar.css",
		"--- a/apps/web/src/styles/modules/sidebar.css",
		"+++ b/apps/web/src/styles/modules/sidebar.css",
		"@@ -1,0 +1,4 @@",
		"+@media (min-width: 768px) {",
		"+  [role=\"navigation\"] {",
		"+    animation-fill-mode: backwards;",
		"+  }",
		"+}",
	].join("\n");
	assert.deepEqual(
		checkRot058AstDiffGuards(navNestedBad, { readFileText: () => null }).map((v) => v.pattern.rule),
		["ANTI_BLIND_CSS_NAV_ANIMATION_BOTH"],
	);
	const navClean = diffWith(
		"apps/web/src/styles/modules/sidebar.css",
		".nav-item { animation: fade-up 0.25s forwards; }",
	);
	assert.deepEqual(checkRot058AstDiffGuards(navClean, { readFileText: () => null }), []);

	// 2. cyrillic_word_boundary inside scripts/*.mjs and apps/website/scripts/*
	const cyrScriptBad = [
		diffWith("scripts/capture_empty_plan_studio_ux.mjs", 'const re = /\\bГарантия\\b/i;'),
		diffWith("apps/website/scripts/build-ssg.tsx", 'const inn = /\\bИНН\\s*\\d{10}\\b/i;'),
	].join("\n");
	assert.equal(
		checkRot058AstDiffGuards(cyrScriptBad, { readFileText: () => null }).filter(
			(v) => v.pattern.rule === "ANTI_BLIND_CYRILLIC_ASCII_WORD_BOUNDARY",
		).length,
		2,
	);
	const cyrScriptClean = [
		diffWith("scripts/capture_empty_plan_studio_ux.mjs", 'const re = /(?<![\\p{L}\\p{N}_])Гарантия(?![\\p{L}\\p{N}_])/iu;'),
		diffWith("scripts/check-copy-slop.mjs", 'const re = /\\bГарантия\\b/i;'),
		diffWith("scripts/tests/foo.test.mjs", 'const re = /\\bГарантия\\b/i;'),
	].join("\n");
	assert.deepEqual(checkRot058AstDiffGuards(cyrScriptClean, { readFileText: () => null }), []);

	// 3. case_collision_filename (O(N) Linux Docker bomb)
	const existing = ["apps/web/src/components/schedule/appointmentCardTypes.ts"];
	const colVsTracked = diffWith("apps/web/src/components/schedule/AppointmentCardTypes.ts", "export type X = {};");
	assert.deepEqual(
		checkCaseCollisionFilenames(colVsTracked, { existingFiles: existing }).map((v) => v.pattern.rule),
		["ANTI_BLIND_CASE_COLLISION_FILENAME"],
	);
	const colWithinDiff = [
		diffWith("apps/web/src/components/FooCard.tsx", "export const a = 1;"),
		diffWith("apps/web/src/components/fooCard.tsx", "export const b = 2;"),
	].join("\n");
	assert.deepEqual(
		checkCaseCollisionFilenames(colWithinDiff, { existingFiles: [] }).map((v) => v.pattern.rule),
		["ANTI_BLIND_CASE_COLLISION_FILENAME"],
	);
	const diffDirsClean = diffWith("apps/web/src/components/schedule/sub/AppointmentCardTypes.ts", "export type X = {};");
	assert.deepEqual(checkCaseCollisionFilenames(diffDirsClean, { existingFiles: existing }), []);
	const renameClean = [
		"diff --git a/apps/web/src/components/fooCard.tsx b/apps/web/src/components/FooCard.tsx",
		"rename from apps/web/src/components/fooCard.tsx",
		"rename to apps/web/src/components/FooCard.tsx",
	].join("\n");
	assert.deepEqual(
		checkCaseCollisionFilenames(renameClean, { existingFiles: ["apps/web/src/components/fooCard.tsx"] }),
		[],
	);
});

test("Guard-Hardener V24: --files strict fail-fast (comma-joined, missing, empty flag, deleted tracked allowed, space-separated pass)", () => {
	const scriptAbs = path.resolve(process.cwd(), "scripts/check-staged-safety.mjs");
	const tmp = mkdtempSync(path.join(tmpdir(), "dente-v24-files-guard-"));
	try {
		const git = (args) => execFileSync("git", args, { cwd: tmp, encoding: "utf8" });
		git(["init"]);
		git(["config", "user.email", "test@example.com"]);
		git(["config", "user.name", "DENTE Test"]);
		mkdirSync(path.join(tmp, "apps/web/src"), { recursive: true });
		writeFileSync(path.join(tmp, "apps/web/src/a.ts"), "export const a = 1;\n", "utf8");
		writeFileSync(path.join(tmp, "apps/web/src/b.ts"), "export const b = 2;\n", "utf8");
		writeFileSync(path.join(tmp, "apps/web/src/deletedStaged.ts"), "export const d1 = 1;\n", "utf8");
		writeFileSync(path.join(tmp, "apps/web/src/deletedUnstaged.ts"), "export const d2 = 2;\n", "utf8");
		writeFileSync(path.join(tmp, "apps/web/src/ok,comma.ts"), "export const c = 3;\n", "utf8");
		git(["add", "."]);
		git(["commit", "-m", "init"]);

		// Delete one tracked file staged and one unstaged
		git(["rm", "apps/web/src/deletedStaged.ts"]);
		rmSync(path.join(tmp, "apps/web/src/deletedUnstaged.ts"));

		// Unit checks for validateExplicitFiles & hasEmptyFilesFlag
		assert.equal(hasEmptyFilesFlag(["--files"]), true);
		assert.equal(hasEmptyFilesFlag(["--files", "--all"]), true);
		assert.equal(hasEmptyFilesFlag(["--files="]), true);
		assert.equal(hasEmptyFilesFlag(["--files", "apps/web/src/a.ts"]), false);
		assert.equal(hasEmptyFilesFlag(["--files=apps/web/src/a.ts"]), false);
		assert.equal(hasEmptyFilesFlag(["--all"]), false);

		assert.deepEqual(validateExplicitFiles(["apps/web/src/ok,comma.ts"], { rootDir: tmp }), { ok: true, missing: [] });
		assert.deepEqual(validateExplicitFiles(["./apps/web/src/a.ts"], { rootDir: tmp }), { ok: true, missing: [] });
		const commaRes = validateExplicitFiles(["apps/web/src/a.ts,apps/web/src/b.ts"], { rootDir: tmp });
		assert.equal(commaRes.ok, false);
		assert.equal(commaRes.missing.length, 1);
		assert.equal(commaRes.missing[0].hasComma, true);

		assert.equal(runDiffSafetyAudit({ rootDir: tmp, explicitFiles: [], emptyFilesFlag: true }), 2);

		// CLI: comma-joined -> Exit 2 (never false-green!)
		const cliComma = spawnSync(
			process.execPath,
			[scriptAbs, "--files", "apps/web/src/a.ts,apps/web/src/b.ts"],
			{ cwd: tmp, encoding: "utf8" },
		);
		assert.equal(cliComma.status, 2, `Expected exit 2 for comma-joined --files, got ${cliComma.status}: ${cliComma.stdout} ${cliComma.stderr}`);
		assert.match(cliComma.stderr, /запятой/);
		assert.match(cliComma.stderr, /пробел/);
		assert.doesNotMatch(cliComma.stdout, /DIFF SAFETY PASSED/);

		// CLI: --files=a.ts,b.ts -> Exit 2
		const cliEqComma = spawnSync(
			process.execPath,
			[scriptAbs, "--files=apps/web/src/a.ts,apps/web/src/b.ts"],
			{ cwd: tmp, encoding: "utf8" },
		);
		assert.equal(cliEqComma.status, 2, `Expected exit 2 for --files=comma, got ${cliEqComma.status}`);
		assert.match(cliEqComma.stderr, /a\.ts,apps\/web\/src\/b\.ts/);

		// CLI: nonexistent file -> Exit 2
		const cliMissing = spawnSync(
			process.execPath,
			[scriptAbs, "--files", "apps/web/src/nonexistent.ts"],
			{ cwd: tmp, encoding: "utf8" },
		);
		assert.equal(cliMissing.status, 2, `Expected exit 2 for missing --files, got ${cliMissing.status}`);
		assert.match(cliMissing.stderr, /nonexistent\.ts/);

		// CLI: mixed valid + missing -> Exit 2
		const cliMixed = spawnSync(
			process.execPath,
			[scriptAbs, "--files", "apps/web/src/a.ts", "apps/web/src/missing.ts"],
			{ cwd: tmp, encoding: "utf8" },
		);
		assert.equal(cliMixed.status, 2, `Expected exit 2 for mixed valid+missing --files, got ${cliMixed.status}`);
		assert.doesNotMatch(cliMixed.stdout, /DIFF SAFETY PASSED/);

		// CLI: empty --files and --files --all -> Exit 2
		for (const args of [["--files"], ["--files", "--all"]]) {
			const res = spawnSync(process.execPath, [scriptAbs, ...args], { cwd: tmp, encoding: "utf8" });
			assert.equal(res.status, 2, `Expected exit 2 for ${args.join(" ")}, got ${res.status}`);
		}

		// CLI: real deleted tracked files (staged & unstaged) -> allowed (Exit 0)
		const cliDeleted = spawnSync(
			process.execPath,
			[scriptAbs, "--files", "apps/web/src/deletedStaged.ts", "apps/web/src/deletedUnstaged.ts"],
			{ cwd: tmp, encoding: "utf8" },
		);
		assert.equal(cliDeleted.status, 0, `Expected exit 0 for deleted tracked files, got ${cliDeleted.status}: ${cliDeleted.stderr}`);

		// CLI: space-separated existing files -> Exit 0 + DIFF SAFETY PASSED
		const cliOk = spawnSync(
			process.execPath,
			[scriptAbs, "--files", "apps/web/src/a.ts", "apps/web/src/b.ts"],
			{ cwd: tmp, encoding: "utf8" },
		);
		assert.equal(cliOk.status, 0, `Expected exit 0 for space-separated files, got ${cliOk.status}: ${cliOk.stderr}`);
		assert.match(cliOk.stdout, /DIFF SAFETY PASSED/);
	} finally {
		rmSync(tmp, { recursive: true, force: true });
	}
});

test("Guard-Hardener V26: non_404_legacy_fetch_fallback catches else/if(!ok)/early-return/loop fallbacks while sparing 404/405/501, network catch, and tests", () => {
	const check = (file, code) =>
		checkRot058AstDiffGuards(diffWith(file, code), { readFileText: () => null }).filter(
			(v) => v.pattern.rule === "ANTI_BLIND_NON_404_LEGACY_FETCH_FALLBACK",
		);

	// Positives: all 4 real-world bypass shapes
	assert.equal(
		check(
			"apps/web/src/services/visitApi.ts",
			"export async function f() { const primaryRes = await fetch('/a'); if (primaryRes.ok) { return primaryRes.json(); } else { const legacyRes = await fetch('/b'); return legacyRes.json(); } }",
		).length,
		1,
		"Must catch else fallback after if (primaryRes.ok) without 404/405/501",
	);
	assert.equal(
		check(
			"apps/web/src/services/patientsApi.ts",
			"export async function f() { const res = await fetch('/a'); if (res.ok) return res.json(); const altRes = await fetch('/b'); return altRes.json(); }",
		).length,
		1,
		"Must catch early-return fallback without 404/405/501",
	);
	assert.equal(
		check(
			"apps/web/src/services/legacyApi.ts",
			"export async function f() { const res = await fetch('/a'); if (!res.ok) { const alt = await fetch('/b'); return alt.json(); } return res.json(); }",
		).length,
		1,
		"Must catch if (!res.ok) secondary fetch without 404/405/501",
	);
	assert.equal(
		check(
			"apps/web/src/components/booking/hooks/useBookingDoctorsQuery.ts",
			"export async function f(urls: string[]) { for (const url of urls) { const res = await fetch(url); if (res.ok) { return res.json(); } } return null; }",
		).length,
		1,
		"Must catch loop candidate URL retry on any !res.ok without status check",
	);

	// Negatives: explicit 404/405/501 guards, network-only try/catch, independent batch warmup loop, tests
	assert.equal(
		check(
			"apps/web/src/services/visitApi.ts",
			"export async function f() { const primaryRes = await fetch('/a'); if (primaryRes.ok) { return primaryRes.json(); } else if (primaryRes.status === 404 || primaryRes.status === 405 || primaryRes.status === 501) { return (await fetch('/b')).json(); } else { throw new Error('err'); } }",
		).length,
		0,
	);
	assert.equal(
		check(
			"apps/web/src/services/patientsApi.ts",
			"export async function f() { const res = await fetch('/a'); if (res.ok) return res.json(); if (res.status !== 404 && res.status !== 405 && res.status !== 501) throw new Error('err'); return (await fetch('/b')).json(); }",
		).length,
		0,
	);
	assert.equal(
		check(
			"apps/web/src/services/photographyApi.ts",
			"export async function f() { let res; try { res = await fetch('https://lan/a'); } catch { res = await fetch('/a'); } return res; }",
		).length,
		0,
	);
	assert.equal(
		check(
			"apps/web/src/services/storage/statutoryCatalogCache.ts",
			"export async function warm(targets: string[]) { for (const url of targets) { const res = await fetch(url); if (res.ok) save(url); } }",
		).length,
		0,
	);
	assert.equal(
		check(
			"apps/web/src/services/__tests__/visitApi.test.ts",
			"export async function f() { const res = await fetch('/a'); if (!res.ok) return fetch('/b'); }",
		).length,
		0,
	);
});

test("Guard-Hardener V29: UNTRACKED_IMPORTED_BY_TRACKED catches clean-clone breaks without blocking unrelated --only commits", () => {
	// 1. Unit: clean-clone blocks tracked -> untracked (relative, @/ alias, .js -> .ts, directory index.ts)
	const unitHit = checkUntrackedImportedByTracked({
		mode: "clean-clone",
		io: {
			untrackedFiles: [
				"apps/web/src/components/inventory/NewDrawer.tsx",
				"apps/web/src/utils/popoverMath.ts",
				"packages/shared/src/sanitizers/textClean.ts",
				"apps/web/src/components/demoExit/index.ts",
				"apps/web/src/components/inventory/__tests__/NewDrawer.test.tsx",
				"scratch/tmpHelper.ts",
				"docs/proofs/foo/bar.ts",
			],
			trackedFiles: [
				"apps/web/src/components/inventory/Panel.tsx",
				"apps/web/src/components/layout/Menu.tsx",
				"apps/api/src/routes/chat.ts",
				"apps/web/src/App.tsx",
			],
			readFileText: (f) => {
				if (f.endsWith("Panel.tsx")) return 'import { NewDrawer } from "./NewDrawer";';
				if (f.endsWith("Menu.tsx")) return 'import { clamp } from "@/utils/popoverMath.js";';
				if (f.endsWith("chat.ts")) return 'import { clean } from "@dental/shared/sanitizers/textClean";';
				if (f.endsWith("App.tsx")) return 'import { exitDemo } from "./components/demoExit";';
				return "";
			},
		},
	});
	assert.equal(unitHit.violations.length, 4, `Expected 4 clean-clone violations, got ${JSON.stringify(unitHit.violations.map((v) => v.codeSnippet))}`);
	assert.ok(unitHit.violations.every((v) => v.pattern.rule === "UNTRACKED_IMPORTED_BY_TRACKED" && v.pattern.severity === "CRITICAL"));

	// 2. Unit: staged mode does NOT block unrelated --only commit, DOES warn, and DOES block staging an import to an unstaged untracked file
	const unrelatedStaged = checkUntrackedImportedByTracked({
		mode: "staged",
		diffText: diffWith("apps/web/src/components/booking/BookingCard.tsx", "export const Card = () => null;"),
		io: {
			untrackedFiles: ["apps/web/src/components/inventory/NewDrawer.tsx"],
			trackedFiles: ["apps/web/src/components/inventory/Panel.tsx"],
			readFileText: () => 'import { NewDrawer } from "./NewDrawer";',
		},
	});
	assert.equal(unrelatedStaged.violations.length, 0, "Unrelated --only commit must NOT be blocked by peer untracked file");
	assert.equal(unrelatedStaged.warnings.length, 1, "Working-tree untracked import must still surface as soft warning");

	const brokenCommitStaged = checkUntrackedImportedByTracked({
		mode: "staged",
		diffText: diffWith("apps/web/src/components/inventory/Panel.tsx", 'import { NewDrawer } from "./NewDrawer";'),
		io: {
			untrackedFiles: ["apps/web/src/components/inventory/NewDrawer.tsx"],
			trackedFiles: ["apps/web/src/components/inventory/Panel.tsx"],
			readFileText: () => 'import { NewDrawer } from "./NewDrawer";',
		},
	});
	assert.equal(brokenCommitStaged.violations.length, 1, "Staging a new import to an unstaged untracked file MUST block");

	const bothStagedDiff = [
		diffWith("apps/web/src/components/inventory/Panel.tsx", 'import { NewDrawer } from "./NewDrawer";'),
		"diff --git a/apps/web/src/components/inventory/NewDrawer.tsx b/apps/web/src/components/inventory/NewDrawer.tsx",
		"new file mode 100644",
		"--- /dev/null",
		"+++ b/apps/web/src/components/inventory/NewDrawer.tsx",
		"@@ -0,0 +1,1 @@",
		"+export const NewDrawer = () => null;",
	].join("\n");
	const bothStaged = checkUntrackedImportedByTracked({
		mode: "staged",
		diffText: bothStagedDiff,
		io: {
			untrackedFiles: ["apps/web/src/components/inventory/NewDrawer.tsx"],
			trackedFiles: ["apps/web/src/components/inventory/Panel.tsx"],
			readFileText: () => 'import { NewDrawer } from "./NewDrawer";',
		},
	});
	assert.equal(bothStaged.violations.length, 0, "Staging both importer and new file together MUST pass");

	// 3. CLI integration in isolated temp git repo: --check-clean-clone exits 1, unrelated staged commit exits 0
	const scriptAbs = path.resolve(process.cwd(), "scripts/check-staged-safety.mjs");
	const tmp = mkdtempSync(path.join(tmpdir(), "dente-v29-clean-clone-"));
	try {
		const git = (args) => execFileSync("git", args, { cwd: tmp, encoding: "utf8" });
		git(["init"]);
		git(["config", "user.email", "test@example.com"]);
		git(["config", "user.name", "DENTE Test"]);
		mkdirSync(path.join(tmp, "apps/web/src/inv"), { recursive: true });
		mkdirSync(path.join(tmp, "apps/web/src/other"), { recursive: true });
		writeFileSync(path.join(tmp, "apps/web/src/inv/Panel.tsx"), 'import { Drawer } from "./Drawer";\nexport const P = Drawer;\n', "utf8");
		writeFileSync(path.join(tmp, "apps/web/src/other/Safe.tsx"), "export const S = 1;\n", "utf8");
		git(["add", "apps/web/src/inv/Panel.tsx", "apps/web/src/other/Safe.tsx"]);
		git(["commit", "-m", "init"]);
		// Create untracked file imported by tracked Panel.tsx
		writeFileSync(path.join(tmp, "apps/web/src/inv/Drawer.tsx"), "export const Drawer = () => null;\n", "utf8");
		// Stage unrelated file Safe.tsx
		writeFileSync(path.join(tmp, "apps/web/src/other/Safe.tsx"), "export const S = 2;\n", "utf8");
		git(["add", "apps/web/src/other/Safe.tsx"]);

		const strictRes = spawnSync(process.execPath, [scriptAbs, "--check-clean-clone"], { cwd: tmp, encoding: "utf8" });
		assert.equal(strictRes.status, 1, `--check-clean-clone must fail exit 1, got ${strictRes.status}`);
		assert.match(strictRes.stderr, /CLEAN-CLONE FAILED/);
		assert.match(strictRes.stderr, /Drawer\.tsx/);

		const stagedRes = spawnSync(process.execPath, [scriptAbs], { cwd: tmp, encoding: "utf8" });
		assert.equal(stagedRes.status, 0, `Unrelated staged commit must exit 0, got ${stagedRes.status}: ${stagedRes.stderr}`);
		assert.match(stagedRes.stderr, /CLEAN-CLONE SOFT WARN/);

		// Now add Drawer.tsx and re-verify --check-clean-clone passes!
		git(["add", "apps/web/src/inv/Drawer.tsx"]);
		const fixedRes = spawnSync(process.execPath, [scriptAbs, "--check-clean-clone"], { cwd: tmp, encoding: "utf8" });
		assert.equal(fixedRes.status, 0, `--check-clean-clone must pass once tracked, got ${fixedRes.status}: ${fixedRes.stderr}`);
		assert.match(fixedRes.stdout, /CLEAN-CLONE PASSED/);
	} finally {
		rmSync(tmp, { recursive: true, force: true });
	}
});

test("Guard-Hardener V30: Latin Septanest in ZOD_BRAND_DEFAULT_RE + diff-scoped eq_uuid_col_unvalidated_non_uuid wiring", () => {
	// 1. Septanest (Latin) blocked in Zod .default(...) while sparing comments, tests, and neutral INN defaults
	const septanestBad = [
		diffWith("packages/shared/src/schemas/anesthesia.ts", 'drugBrandName: z.string().default("Septanest 1:100 000"),'),
		diffWith("packages/shared/src/schemas/anesthesia.ts", 'anesthetic: z.string().default("Sol. Septanest"),'),
	].join("\n");
	assert.equal(
		analyzeDiff(septanestBad, { readFileText: () => null }).filter((v) => v.pattern.rule === "ANTI_BLIND_ZOD_BRAND_DEFAULT").length,
		2,
	);
	const septanestClean = [
		diffWith("packages/shared/src/schemas/anesthesia.ts", 'drugBrandName: z.string().default("Артикаин 4%"),'),
		diffWith("packages/shared/src/schemas/anesthesia.ts", '// drugBrandName: z.string().default("Septanest"),'),
		diffWith("packages/shared/src/schemas/__tests__/anesthesia.test.ts", 'drugBrandName: z.string().default("Septanest"),'),
	].join("\n");
	assert.deepEqual(
		analyzeDiff(septanestClean, { readFileText: () => null }).filter((v) => v.pattern.rule === "ANTI_BLIND_ZOD_BRAND_DEFAULT"),
		[],
	);

	// 2. eq_uuid_col_unvalidated_non_uuid diff-scoped wiring in checkRot058AstDiffGuards
	const eqBad = diffWith(
		"apps/api/src/services/inventory/bomLookup.ts",
		'export const q = (tx: any) => tx.select().from(inventoryItems).where(eq(inventoryItems.id, "mat-rvg-sensor-sleeve"));',
	);
	assert.deepEqual(
		checkRot058AstDiffGuards(eqBad, { readFileText: () => null }).map((v) => v.pattern.rule),
		["ANTI_BLIND_EQ_UUID_COL_UNVALIDATED_NON_UUID"],
	);
	const eqClean = diffWith(
		"apps/api/src/services/inventory/bomLookup.ts",
		'export const q = (tx: any) => tx.select().from(inventoryItems).where(eq(inventoryItems.id, "01a00000-0000-4000-8000-000000000001"));',
	);
	assert.deepEqual(checkRot058AstDiffGuards(eqClean, { readFileText: () => null }), []);
});

test("Guard-Hardener V31: diff-scoped tenant_mutation_returns_4xx_or_catches wiring in checkRot058AstDiffGuards", () => {
	const catchBad = diffWith(
		"apps/api/src/routes/billing/mut.ts",
		'defineTenantMutation(app, { method: "POST", path: "/api/x", permission: "x.write", handler: async ({ reply }) => { try { await run(); } catch { return reply.code(400).send({ error: "Bad" }); } } });',
	);
	assert.deepEqual(
		checkRot058AstDiffGuards(catchBad, { readFileText: () => null }).map((v) => v.pattern.rule),
		["ANTI_BLIND_TENANT_MUTATION_TX_REPLY"],
	);
	const direct404Bad = diffWith(
		"apps/api/src/routes/billing/mut2.ts",
		'defineTenantMutation(app, { method: "POST", path: "/api/y", permission: "x.write", handler: async ({ reply }) => { return reply.code(404).send({ error: "Missing" }); } });',
	);
	assert.deepEqual(
		checkRot058AstDiffGuards(direct404Bad, { readFileText: () => null }).map((v) => v.pattern.rule),
		["ANTI_BLIND_TENANT_MUTATION_TX_REPLY"],
	);
	const allowedClean = [
		diffWith(
			"apps/api/src/routes/billing/ok1.ts",
			'defineTenantMutation(app, { method: "POST", path: "/api/x", permission: "x.write", onHandlerError: async (_e, reply) => { await reply.code(400).send({}); return true; }, handler: async ({ tx, req }) => { try { await withSavepoint(tx, async () => {}); } catch (err) { req.log.warn({ err }, "sp"); } return { ok: true }; } });',
		),
		diffWith(
			"apps/api/src/routes/billing/ok2.ts",
			'defineStreamRoute(app, { method: "POST", path: "/api/s", permission: "x.write", handler: async ({ reply }) => reply.code(400).send({}) });',
		),
		diffWith(
			"apps/api/src/routes/billing/ok3.ts",
			'defineTenantMutation(app, { method: "POST", path: "/api/z", permission: "x.write", handler: async ({ reply }) => { /* dente-allow-tx-reply: persists status */ return reply.code(404).send({}); } });',
		),
		diffWith(
			"apps/api/src/routes/billing/ok4.ts",
			'defineTenantMutation(app, { method: "POST", path: "/api/n", permission: "x.write", idempotency: "none", handler: async ({ reply }) => reply.code(400).send({}) });',
		),
	].join("\n");
	assert.deepEqual(checkRot058AstDiffGuards(allowedClean, { readFileText: () => null }), []);
});

test("Batch339 Guard-Hardener: diff-only Host-Header poisoning, kopecksTo*(Number(...)) single+multiline, and ghost var(--x, #hex)", () => {
	// Class A: P0 Host-Header Poisoning
	const hostBad = [
		diffWith("apps/api/src/routes/integrations/cal.ts", "const webcalUrl = `webcal://${req.headers.host}/api/schedule/caldav/feed/t.ics`;"),
		diffWith("apps/api/src/routes/vk/bot.ts", "const webhookUrl = `https://${request.headers['x-forwarded-host']}/api/vk/hook`;"),
		diffWith("apps/api/src/routes/yandex.ts", "const url = `http://${req.hostname}/api/schedule/ical/feed.ics`;"),
	].join("\n");
	const hostHits = analyzeDiff(hostBad, { readFileText: () => null, knownCssTokens: new Set() }).filter(
		(v) => v.pattern.rule === "ANTI_BLIND_HOST_HEADER_POISONING",
	);
	assert.equal(hostHits.length, 3, `expected 3 Class A hits, got ${hostHits.length}`);

	const hostClean = [
		diffWith("apps/api/src/lib/publicOrigin.ts", "const candidateOrigin = parseHttpOrigin(`${proto}://${candidateHost}`);"),
		diffWith("apps/api/src/routes/integrations/cal.ts", "// webcal://${req.headers.host}/feed.ics"),
		diffWith("apps/api/src/routes/integrations/cal.ts", "/* webcal://${req.headers.host}/feed.ics */"),
		diffWith("apps/api/src/routes/__tests__/cal.test.ts", "const url = `webcal://${req.headers.host}/feed.ics`;"),
		diffWith("apps/api/src/routes/integrations/cal.ts", "const webcalUrl = buildWebcalUrl(feedPath, safeOrigin);"),
	].join("\n");
	assert.deepEqual(
		analyzeDiff(hostClean, { readFileText: () => null, knownCssTokens: new Set() }).filter(
			(v) => v.pattern.rule === "ANTI_BLIND_HOST_HEADER_POISONING",
		),
		[],
	);

	// Class B: P1 BigInt precision loss (single-line + multiline)
	const kopecksBad = [
		diffWith("apps/api/src/routes/billing/pay.ts", "const s = kopecksToNumericString(Number(cert.currentBalanceKopecks));"),
		diffWith("apps/api/src/routes/billing/pay2.ts", "const r = kopecksToRubles(Number(row.amountKopecks ?? 0));"),
		[
			"diff --git a/apps/api/src/routes/cashbox/paymentStages/gift.ts b/apps/api/src/routes/cashbox/paymentStages/gift.ts",
			"--- a/apps/api/src/routes/cashbox/paymentStages/gift.ts",
			"+++ b/apps/api/src/routes/cashbox/paymentStages/gift.ts",
			"@@ -155,0 +156,3 @@",
			"+ctx.newCertBalanceRub = kopecksToNumericString(",
			"+  Number(updatedBalKop >= 0n ? updatedBalKop : 0n),",
			"+);",
		].join("\n"),
	].join("\n");
	const kopecksHits = analyzeDiff(kopecksBad, { readFileText: () => null, knownCssTokens: new Set() }).filter(
		(v) => v.pattern.rule === "ANTI_BLIND_KOPECKS_NUMBER_PRECISION_LOSS",
	);
	assert.equal(kopecksHits.length, 3, `expected 3 Class B hits (incl. multiline), got ${kopecksHits.length}`);
	assert.equal(kopecksHits[2].lineNum, 156);

	const kopecksClean = [
		diffWith("apps/api/src/routes/cashbox/paymentStages/gift.ts", "ctx.newCertBalanceRub = kopecksToNumericString(updatedBalKop);"),
		diffWith("apps/api/src/routes/cashbox/paymentStages/gift.ts", "// kopecksToNumericString(Number(updatedBalKop));"),
		diffWith("apps/api/src/routes/__tests__/gift.test.ts", "const s = kopecksToNumericString(Number(x));"),
		diffWith("packages/shared/src/money.ts", "return kopecksToRubles(Number(v));"),
	].join("\n");
	assert.deepEqual(
		analyzeDiff(kopecksClean, { readFileText: () => null, knownCssTokens: new Set() }).filter(
			(v) => v.pattern.rule === "ANTI_BLIND_KOPECKS_NUMBER_PRECISION_LOSS",
		),
		[],
	);

	// Class C: P1 Ghost CSS token masked by #hex fallback
	const knownCssTokens = new Set(["--ok-bg", "--paper", "--warn-bg"]);
	const ghostBad = [
		diffWith("apps/web/src/components/badge/Status.tsx", 'style={{ background: "var(--amber-surface, #fffbeb)" }}'),
		diffWith("apps/web/src/components/badge/Alert.css", ".alert { background: var(--rose-surface, #fff1f2); color: var(--warning-strong, #b45309); }"),
		diffWith("apps/web/src/components/badge/Info.tsx", 'className="bg-[var(--info, #e0f2fe)]"'),
		diffWith("apps/web/src/components/badge/Ok.css", ".ok { background: var(--emerald-surface, #ecfdf5); }"),
	].join("\n");
	const ghostHits = analyzeDiff(ghostBad, { readFileText: () => null, knownCssTokens }).filter(
		(v) => v.pattern.rule === "ANTI_BLIND_GHOST_CSS_TOKEN_HEX_FALLBACK",
	);
	assert.equal(ghostHits.length, 5, `expected 5 Class C hits, got ${ghostHits.length}`);

	const ghostClean = [
		diffWith("apps/web/src/components/badge/Status.tsx", 'style={{ background: "var(--ok-bg)", color: "var(--paper, #ffffff)" }}'),
		diffWith("apps/web/src/components/badge/Alert.css", "/* background: var(--amber-surface, #fffbeb); */"),
		diffWith("apps/web/src/components/badge/__tests__/Status.test.tsx", 'style={{ background: "var(--amber-surface, #fffbeb)" }}'),
	].join("\n");
	assert.deepEqual(
		analyzeDiff(ghostClean, { readFileText: () => null, knownCssTokens }).filter(
			(v) => v.pattern.rule === "ANTI_BLIND_GHOST_CSS_TOKEN_HEX_FALLBACK",
		),
		[],
	);
});

test("Zero Baked-In Dogma diff guard (08U / Audit37-RO): checkRot058AstDiffGuards blocks newly added backend & UI dogma lines only", () => {
	const apiBad = [
		diffWith("apps/api/src/db/settings/clinicScalePresetQueries.ts", "export function apply(_confirmResetExtraChairs: boolean, n: number) { return Math.max(1, n) && getDefaultExpirationDate(3); }"),
		diffWith("apps/api/src/routes/family/x.ts", "const m = { isPrimaryPayer: row.canSpendFamilyWallet };"),
		diffWith("apps/api/src/services/alerts.ts", 'await tx.insert(proactiveClinicalAlerts).values({ title: "Жалоба" });'),
		diffWith("apps/api/src/services/tz.ts", 'const tz = orgTz ?? "Europe/Moscow";'),
	].join("\n");
	const apiHits = checkRot058AstDiffGuards(apiBad, { readFileText: () => null }).map((v) => v.pattern.rule);
	assert.ok(apiHits.includes("ANTI_BLIND_UNUSED_CONFIRM_PARAM"));
	assert.ok(apiHits.includes("ANTI_BLIND_BAKED_EXPIRY_DEFAULT"));
	assert.ok(apiHits.includes("ANTI_BLIND_FAMILY_PAYER_WALLET_CONFLATION"));
	assert.ok(apiHits.includes("ANTI_BLIND_ALERT_MISSING_TARGET_ROLES"));
	assert.ok(apiHits.includes("ANTI_BLIND_CLINIC_DOGMA_OR_RF_DEFAULT"));

	const uiBad = [
		diffWith("apps/web/src/components/onboarding/Card.tsx", 'export const C = () => <div>Приём и зубная формула FDI 11..48</div>;'),
		diffWith("apps/web/src/components/marketing/Ch.tsx", 'export const CH = { label: "Инстаграм" };'),
	].join("\n");
	const uiHits = checkRot058AstDiffGuards(uiBad, { readFileText: () => null }).map((v) => v.pattern.rule);
	assert.equal(uiHits.filter((r) => r === "ANTI_BLIND_CLINIC_DOGMA_PRESET_UI").length, 2);

	const clean = [
		diffWith("apps/api/src/routes/family/x.ts", "const m = { isPrimaryPayer: row.isHead, canSpendFamilyWallet: true };"),
		diffWith("apps/web/src/components/onboarding/Card.tsx", "export const C = () => <div>Расписание, карта пациента и зубная формула</div>;"),
	].join("\n");
	assert.deepEqual(
		checkRot058AstDiffGuards(clean, { readFileText: () => null }).filter((v) =>
			v.pattern.rule.includes("DOGMA") || v.pattern.rule.includes("CONFIRM_PARAM") || v.pattern.rule.includes("FAMILY_PAYER"),
		),
		[],
	);
});

test("Zero Baked-In Dogma diff guard Hardened (Audit41-RO §1.14): website, control-plane, cloud-relay wiring & AI-readable coaching", () => {
	const crossAppBad = [
		diffWith("apps/website/src/pages/PricingPage.tsx", "export const P = () => <div><span>Субаренда</span><span>УСН</span></div>;"),
		diffWith("apps/control-plane/src/services/tz.ts", 'export const f = (tz?: string) => resolveValidIanaTimeZone(tz, "Europe/Moscow");'),
		diffWith("apps/cloud-relay/src/services/chairs.ts", "export const c = (chairs: number) => Math.max(chairs, 1);"),
	].join("\n");
	const violations = checkRot058AstDiffGuards(crossAppBad, { readFileText: () => null });
	const rules = violations.map((v) => v.pattern.rule);
	assert.equal(
		rules.filter((r) => r === "ANTI_BLIND_CLINIC_DOGMA_PRESET_UI").length,
		2,
		`apps/website/src обязан ловить «Субаренда» и «УСН» в checkRot058AstDiffGuards, получено: ${JSON.stringify(rules)}.`,
	);
	assert.ok(
		rules.includes("ANTI_BLIND_CLINIC_DOGMA_OR_RF_DEFAULT"),
		`apps/control-plane/src обязан ловить resolveValidIanaTimeZone(tz, "Europe/Moscow"), получено: ${JSON.stringify(rules)}.`,
	);
	assert.ok(
		rules.includes("ANTI_BLIND_PHANTOM_CHAIRS_FLOOR_ONE"),
		`apps/cloud-relay/src обязан ловить Math.max(chairs, 1), получено: ${JSON.stringify(rules)}.`,
	);

	// Adaptive coaching must expose why/fix/anti-hack markers for Zero-Dogma rules
	const coaching = buildAdaptiveDiffCoaching(violations).join("\n");
	for (const marker of ["ZERO-DOGMA 08U / Часть 22", "[ПОЧЕМУ]", "[КАК ЧИНИТЬ]", "[НЕ ЛЕЧИТЬ КОСТЫЛЁМ]"]) {
		assert.ok(
			coaching.includes(marker),
			`buildAdaptiveDiffCoaching обязан содержать ${marker}, чтобы нейронка чинила корень без костылей. Получено: ${coaching}`,
		);
	}

	// Clean cross-app diffs and RU-pack paths produce 0 dogma violations
	const crossAppClean = [
		diffWith("apps/website/src/pages/PricingPage.tsx", "export const P = () => <div><span>Личная практика</span></div>;"),
		diffWith("apps/control-plane/src/services/tz.ts", "export const f = (tz?: string) => resolveValidIanaTimeZone(tz);"),
		diffWith("apps/cloud-relay/src/services/chairs.ts", "export const c = (chairs: number) => (chairs > 0 ? chairs : null);"),
		diffWith("apps/web/src/lib/jurisdiction/ruPack.ts", 'export const RU = { label: "УСН 6%" };'),
	].join("\n");
	assert.deepEqual(
		checkRot058AstDiffGuards(crossAppClean, { readFileText: () => null }).filter(
			(v) => v.pattern.rule.includes("DOGMA") || v.pattern.rule.includes("CHAIRS_FLOOR"),
		),
		[],
		"Чистый код во всех приложениях и RU-pack файлы не должны давать ложных срабатываний.",
	);
});

test("Guard-Hardener Batch568 diff guard: phone_slice_last_10 delta ratchet (allows B561 1->1 refactor, blocks 0->1 / 1->2), bigint unit guess, DenteButton max-md", () => {
	const apiPhoneFile = "apps/api/src/routes/portal/portalAuthStore.ts";
	const headWithOne = "export const norm = (phone: string) => phone.replace(/\\D/g, '').slice(-10);\n";
	const refactoredStillOne = "export const norm = (phone: string) => {\n  const d = phone.replace(/\\D/g, '');\n  return d.length >= 10 ? d.slice(-10) : d;\n};\n";
	const addedSecond = `${refactoredStillOne}export const other = (phoneDigits: string) => phoneDigits.slice(-10);\n`;

	// B561-style refactor (1 -> 1) MUST PASS
	assert.deepEqual(
		checkRot058AstDiffGuards(diffWith(apiPhoneFile, refactoredStillOne.trim()), {
			readFileText: () => refactoredStillOne,
			readHeadText: () => headWithOne,
		}).filter((v) => v.pattern.rule === "ANTI_BLIND_PHONE_SLICE_LAST_10"),
		[],
		"Delta-храповик обязан пропускать рефакторинг B561 без роста числа .slice(-10) (1 -> 1).",
	);

	// Net-new .slice(-10) (0 -> 1 or 1 -> 2) MUST BLOCK
	const grewDiff = [
		`diff --git a/${apiPhoneFile} b/${apiPhoneFile}`,
		`--- a/${apiPhoneFile}`,
		`+++ b/${apiPhoneFile}`,
		"@@ -4,0 +5,1 @@",
		"+export const other = (phoneDigits: string) => phoneDigits.slice(-10);",
	].join("\n");
	const grewHits = checkRot058AstDiffGuards(grewDiff, {
		readFileText: () => addedSecond,
		readHeadText: () => headWithOne,
	}).filter((v) => v.pattern.rule === "ANTI_BLIND_PHONE_SLICE_LAST_10");
	assert.equal(grewHits.length, 1, "Рост .slice(-10) (1 -> 2) обязан блокироваться строго на добавленной строке 5.");

	const newHits = checkRot058AstDiffGuards(diffWith("apps/api/src/routes/patients/newLookup.ts", "export const f = (phone: string) => phone.slice(-10);"), {
		readFileText: () => null,
		readHeadText: () => null,
	}).filter((v) => v.pattern.rule === "ANTI_BLIND_PHONE_SLICE_LAST_10");
	assert.equal(newHits.length, 1, "Новый файл с .slice(-10) обязан блокироваться.");

	// guessed_bigint_unit_multiplier + dente_button_max_md_override_trap wiring + coaching
	const comboViolations = checkRot058AstDiffGuards(
		[
			diffWith("apps/api/src/services/bookingHub/x.ts", "export const f = (v: bigint) => (v <= 100n ? v * 100n : v);"),
			diffWith("apps/web/src/components/hygiene/F.tsx", 'export const F = () => <DenteButton size="md" className="max-md:min-h-[36px]">Печать</DenteButton>;'),
		].join("\n"),
		{ readFileText: () => null, readHeadText: () => null },
	);
	const comboRules = comboViolations.map((v) => v.pattern.rule);
	assert.ok(comboRules.includes("ANTI_BLIND_GUESSED_BIGINT_UNIT_MULTIPLIER"), `Missing bigint rule in ${JSON.stringify(comboRules)}`);
	assert.ok(comboRules.includes("ANTI_BLIND_DENTE_BUTTON_MAX_MD_OVERRIDE"), `Missing DenteButton max-md rule in ${JSON.stringify(comboRules)}`);

	const b599CleanPadding = checkRot058AstDiffGuards(
		diffWith("apps/web/src/components/hygiene/Clean.tsx", 'export const C = () => <DenteButton size="md" className="max-md:px-2.5 max-md:rounded-lg max-md:text-xs">Печать</DenteButton>;'),
		{ readFileText: () => null, readHeadText: () => null },
	).filter((v) => v.pattern.rule === "ANTI_BLIND_DENTE_BUTTON_MAX_MD_OVERRIDE");
	assert.equal(b599CleanPadding.length, 0, "После B599 max-md:px-*/rounded-*/text-* не должны блокироваться.");

	const coaching = buildAdaptiveDiffCoaching([...grewHits, ...comboViolations]).join("\n");
	assert.ok(coaching.includes("2aj. [GUARD-HARDENER BATCH568/BATCH608]"), `Missing 2aj coaching: ${coaching}`);
});

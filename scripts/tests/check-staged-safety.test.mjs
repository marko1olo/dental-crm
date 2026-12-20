import assert from "node:assert/strict";
import { test } from "node:test";
import {
	analyzeDiff,
	buildAdaptiveDiffCoaching,
	checkRouteOrphanDiffRegression,
	checkTestFilesAstRegression,
	codeOnly,
	extractKnownDeadRoutes,
	extractParityDebt,
	FORBIDDEN_DIFF_PATTERNS,
	FORBIDDEN_TEST_PATTERNS,
	NON_NULL_RE,
	RAW_MONEY_MATH_RE,
} from "../check-staged-safety.mjs";
import { detectMatchingManifestoKeys } from "../manifests/failure-manifestos.mjs";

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

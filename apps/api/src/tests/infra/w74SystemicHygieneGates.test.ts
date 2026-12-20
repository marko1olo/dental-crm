import assert from "node:assert/strict";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { W74_GATE_SCRIPT, createW74FixtureWorkspace } from "./w74FixtureRunner.js";

const gateModule = (await import(pathToFileURL(W74_GATE_SCRIPT).href)) as {
	CLINIC_TIME_RULES: string[];
	FAKE_REQUISITES_RULES: string[];
	scanFileForHygiene: (
		relPath: string,
		content: string,
		domains?: { clinicTime: boolean; fakeRequisites: boolean },
	) => Array<{ domain: string; rule: string; file: string; line: number; snippet: string; detail: string }>;
	runSystemicHygieneSelfTest: () => void;
};

test("built-in self-test passes and catches all positive + bypass patterns", () => {
	assert.doesNotThrow(() => gateModule.runSystemicHygieneSelfTest());

	// Clinic time positive + bypasses (slice, substring, substr, split("T")[0], today.getFullYear(), 2027)
	const ctViolations = gateModule.scanFileForHygiene(
		"apps/web/src/components/billing/BadTime.tsx",
		[
			`const a = new Date().toISOString().slice(0, 10);`,
			`const b = createdAt`,
			`  .toISOString()`,
			`  .substring(0, 10);`,
			`const c = new Date().toISOString().substr(0, 10);`,
			`const d = new Date().toISOString().split("T")[0];`,
			`const e = someDate.toISOString().split('T')[0];`,
			`const y = new Date().getFullYear();`,
			`const now = new Date();`,
			`const m = now.getMonth() + 1;`,
			`const today = new Date();`,
			`const ty = today.getFullYear();`,
			`const years = [2024, 2025, 2026];`,
			`const years2 = [2025, 2026, 2027];`,
			`export function TaxModal(taxYear = 2026) {`,
			`  const [yr] = useState<number>(2027);`,
			`  const fallback = yr || 2027;`,
			`  return [a, b, c, d, e, y, m, ty, years, years2, taxYear, fallback];`,
			`}`,
		].join("\n"),
	);

	const ctRules = new Set(ctViolations.map((v) => v.rule));
	assert.ok(ctRules.has("utc_date_slice"), "must detect utc_date_slice (slice, substring, substr, split('T')[0])");
	assert.ok(ctRules.has("local_date_year_or_parts"), "must detect direct & indirect local Date parts");
	assert.ok(ctRules.has("hardcoded_year_array_or_default"), "must detect year arrays, defaults, useState & || 2026/2027");
	assert.equal(
		ctViolations.filter((v) => v.rule === "utc_date_slice").length,
		5,
		"all 5 UTC slice variants (slice, multiline substring, substr, split(\"T\")[0], split('T')[0]) must be caught",
	);
	assert.equal(
		ctViolations.filter((v) => v.rule === "local_date_year_or_parts").length,
		3,
		"direct new Date().getFullYear(), indirect now.getMonth(), and today.getFullYear() must all be caught",
	);

	// Fake requisites positive + bypasses (extended dictionary + window.navigator + fake demo bypass)
	const frViolations = gateModule.scanFileForHygiene(
		"apps/web/src/components/settings/BadRequisites.tsx",
		[
			`const inn = "7701234567";`,
			`const inn2 = "7704123456";`,
			`const inn3 = "7728412345";`,
			`const kpp = '770101001';`,
			"const snils = `123-456-789 01`;",
			`const zeroInn = org?.inn ?? "0000000000";`,
			`const license = "ЛО-77-01-019842";`,
			`const code = "7A4K-9M2N";`,
			`const addr = "ул. Тверская, д. 10";`,
			`const addr2 = 'ул. Долгоруковская, д. 7';`,
			`const phone = "+7 (495) 789-45-60";`,
			`const phone2 = "+7 (999) 111-22-33";`,
			`const labName = "Арт-Дент Лаб";`,
			`// demo comment must NOT bypass!`,
			`const isDemo = false;`,
			`const bypassedInn = isDemo ? "7701234560" : "7701987654";`,
			`const prodBranchInn = isDemoShowcaseMode() ? "" : "7701234567";`,
			`const actorId = user.id`,
			`  || '00000000-0000-0000-0000-000000000000';`,
			`const docId = input.id ?? "00000000-0000-4000-8000-000000000001";`,
			`await navigator?.clipboard`,
			`  ?.writeText(phone);`,
			`await window.navigator.clipboard?.writeText(phone2);`,
		].join("\n"),
	);

	assert.equal(
		frViolations.filter((v) => v.rule === "fake_russian_inn_kpp_ogrn_snils").length,
		10,
		"must detect all fake INNs/KPP/SNILS/license/7A4K-9M2N AND reject const isDemo=false / false-branch bypasses",
	);
	assert.equal(
		frViolations.filter((v) => v.rule === "fake_clinic_address_or_phone").length,
		5,
		"must detect fake addresses, phones (+7 (999) 111-22-33), and Арт-Дент Лаб",
	);
	assert.equal(
		frViolations.filter((v) => v.rule === "phantom_nil_uuid_fallback").length,
		2,
		"must detect multiline || and ?? NIL UUID fallbacks",
	);
	assert.equal(
		frViolations.filter((v) => v.rule === "raw_navigator_clipboard").length,
		2,
		"must detect multiline navigator?.clipboard?.writeText AND window.navigator.clipboard?.writeText",
	);

	// Obfuscation & bypass regression matrix (concat, split.at(0), lazy useState, parenthesized nil UUID, same-line placeholder leak)
	const bypassHits = gateModule.scanFileForHygiene(
		"apps/web/src/components/settings/BypassMatrix.tsx",
		[
			`const s1 = new Date().toISOString().split("T").at(0);`,
			`const s2 = createdAt.toISOString().split("T", 1)[0];`,
			`const [y] = useState<number>(() => 2026);`,
			`const inn = "77012" + "34567";`,
			`const addr = "ул. " + "Тверская, д. 1";`,
			`const nil1 = input.id ?? ("00000000-0000-0000-0000-000000000000");`,
			`const nil2 = input.id || "00000000-0000-" + "0000-0000-000000000000";`,
			`const el = <input placeholder="ИНН" defaultValue="7701234567" />;`,
			`return [s1, s2, y, inn, addr, nil1, nil2, el];`,
		].join("\n"),
	);
	assert.equal(bypassHits.filter((v) => v.rule === "utc_date_slice").length, 2);
	assert.equal(bypassHits.filter((v) => v.rule === "hardcoded_year_array_or_default").length, 1);
	assert.equal(bypassHits.filter((v) => v.rule === "fake_russian_inn_kpp_ogrn_snils").length, 2);
	assert.equal(bypassHits.filter((v) => v.rule === "fake_clinic_address_or_phone").length, 1);
	assert.equal(bypassHits.filter((v) => v.rule === "phantom_nil_uuid_fallback").length, 2);
});

test("zero false positives on safe UTC anchors, sentinels, placeholders, demo guards, comments, and CopyableValue SSOT", () => {
	// 1. Safe UTC anchors (like useSanpinScheduleSyncLogic.ts and Excel parser)
	const safeSanpin = gateModule.scanFileForHygiene(
		"apps/web/src/hooks/domains/safeSanpinRange.ts",
		[
			`const todayIso = getClinicTodayYmd(resolvedTz, referenceDate);`,
			`const [baseYear = 2026, baseMonth = 1, baseDay = 1] = todayIso.split("-").map(Number);`,
			`const yest = new Date(Date.UTC(baseYear, baseMonth - 1, baseDay - 1));`,
			`const yestIso = yest.toISOString().slice(0, 10);`,
			`const excelDate = new Date(Date.UTC(1899, 11, 30) + wholeDays * 86_400_000);`,
			`const excelIso = excelDate.toISOString().slice(0, 10);`,
			`const inlineUtc = new Date(Date.UTC(2026, 0, 1)).toISOString().slice(0, 10);`,
			`if (taxYear >= 2024) { return 150_000; }`,
			`const appVer = process.env.DENTE_VER || "2026.12.0";`,
		].join("\n"),
	);
	assert.deepEqual(safeSanpin, [], `Expected 0 false positives on safe UTC anchors, got: ${JSON.stringify(safeSanpin)}`);

	// 2. Comments, sentinels, placeholders, demo guards, PDF xref, and float zeros
	const safeRequisites = gateModule.scanFileForHygiene(
		"apps/web/src/components/settings/SafeForm.tsx",
		[
			`// new Date().toISOString().slice(0, 10) "7701234567" "ул. Тверская"`,
			`/* new Date().getFullYear() || "00000000-0000-0000-0000-000000000000" navigator.clipboard.writeText(x) */`,
			`const NIL_UUID = "00000000-0000-0000-0000-000000000000";`,
			`if (id === NIL_UUID || id !== "00000000-0000-0000-0000-000000000000") return null;`,
			`if (!clinicInn || clinicInn === "0000000000") throw new Error("INN required");`,
			`const demoInn = isDemoShowcaseMode() ? "7701234567" : "";`,
			`if (isDemoShowcaseMode()) {`,
			`  const demoAddress = "ул. Долгоруковская, д. 1";`,
			`  const demoPhone = "+7 (495) 123-45-67";`,
			`}`,
			`const pdfXref = "0000000000 65535 f ";`,
			`const floatText = "0.00000000001";`,
			`const hint = "КПП должен состоять из 9 символов (например, 770101001)";`,
			`const el = (<>`,
			`  <input placeholder="+7 (999) 000-00-00" />`,
			`  <input placeholder="ул. Тверская, д. 1" />`,
			`  <input placeholder={isIp ? "Для ИП КПП отсутствует" : "770101001"} />`,
			`</>);`,
		].join("\n"),
	);
	assert.deepEqual(
		safeRequisites,
		[],
		`Expected 0 false positives on comments/sentinels/placeholders/demo, got: ${JSON.stringify(safeRequisites)}`,
	);

	// 3. CopyableValue.tsx SSOT is exempt from raw_navigator_clipboard (but NOT from fake INNs!)
	const ssotClipboard = gateModule.scanFileForHygiene(
		"apps/web/src/components/ui/CopyableValue.tsx",
		`export async function copyToClinicClipboard(text: string) { await navigator.clipboard.writeText(text); return true; }`,
	);
	assert.deepEqual(ssotClipboard, []);

	const ssotWithFakeInn = gateModule.scanFileForHygiene(
		"apps/web/src/components/ui/CopyableValue.tsx",
		`const fallbackInn = "7701234567";`,
	);
	assert.equal(ssotWithFakeInn.length, 1);
	assert.equal(ssotWithFakeInn[0]?.rule, "fake_russian_inn_kpp_ogrn_snils");

	// 4. Skipped paths (tests, fixtures, sampleData, demo)
	const skippedHits = [
		...gateModule.scanFileForHygiene("apps/api/src/foo.test.ts", `const x = new Date().toISOString().slice(0, 10);`),
		...gateModule.scanFileForHygiene("apps/web/src/__tests__/a.tsx", `const inn = "7701234567";`),
		...gateModule.scanFileForHygiene("apps/api/src/sampleData/org.ts", `const addr = "ул. Тверская, 1";`),
		...gateModule.scanFileForHygiene("apps/web/src/demoModeModules/seed.ts", `const inn = "7701234567";`),
	];
	assert.deepEqual(skippedHits, []);
});

test("CLI ratchet lifecycle: intact -> EXIT 0, rule/file growth -> EXIT 1 with Russian manifesto, reduction tightens downward", () => {
	const ws = createW74FixtureWorkspace();

	try {
		// Seed initial fixture repo with 1 clinic-time issue and 1 fake-requisites issue
		ws.writeFile(
			"apps/web/src/components/billing/ExistingTime.ts",
			`export const today = () => new Date().toISOString().slice(0, 10);\n`,
		);
		ws.writeFile(
			"apps/api/src/routes/existingRoute.ts",
			`export const actor = (id?: string) => id || "00000000-0000-0000-0000-000000000000";\n`,
		);

		// Step 1: Initialize baseline explicitly
		const init = ws.runCli(["--all", "--root", ws.root, "--baseline", ws.baselinePath, "--update-baseline"]);
		assert.equal(init.status, 0, `Baseline init failed: ${init.stderr}`);

		// Step 2: Baseline intact -> EXIT 0 for --clinic-time, --fake-requisites, and --all
		const passCt = ws.runCli(["--clinic-time", "--root", ws.root, "--baseline", ws.baselinePath, "--no-tighten"]);
		assert.equal(passCt.status, 0, `Expected EXIT 0 on intact clinic-time: ${passCt.stderr}`);

		const passFr = ws.runCli(["--fake-requisites", "--root", ws.root, "--baseline", ws.baselinePath, "--no-tighten"]);
		assert.equal(passFr.status, 0, `Expected EXIT 0 on intact fake-requisites: ${passFr.stderr}`);

		// Step 3: Introduce regression in a NEW clinic-time file -> --clinic-time EXIT 1, --fake-requisites still EXIT 0!
		ws.writeFile(
			"apps/web/src/components/settings/NewRegress.ts",
			`export const yr = new Date().getFullYear();\n`,
		);
		const failCt = ws.runCli(["--clinic-time", "--root", ws.root, "--baseline", ws.baselinePath, "--no-tighten"]);
		assert.equal(failCt.status, 1, "Expected EXIT 1 on clinic-time regression");
		assert.match(failCt.stderr, /@dental\/shared\/time\/clinicTime/, "Russian manifesto must cite clinicTime SSOT");
		assert.match(failCt.stderr, /NewRegress\.ts:1/, "Failure output must include exact [FILE:LINE]");

		const stillPassFr = ws.runCli([
			"--fake-requisites",
			"--root",
			ws.root,
			"--baseline",
			ws.baselinePath,
			"--no-tighten",
		]);
		assert.equal(stillPassFr.status, 0, "--fake-requisites must remain EXIT 0 when only clinic-time regressed");

		// Step 4: Clean NewRegress.ts and move existing bug to a DIFFERENT file (same total=1, but NEW file has 1 > 0!)
		ws.removeFile("apps/web/src/components/settings/NewRegress.ts");
		ws.writeFile(
			"apps/web/src/components/billing/ExistingTime.ts",
			`export const today = () => "clean";\n`,
		);
		ws.writeFile(
			"apps/web/src/components/billing/OtherFile.ts",
			`export const today = () => new Date().toISOString().slice(0, 10);\n`,
		);
		const failPerFile = ws.runCli(["--clinic-time", "--root", ws.root, "--baseline", ws.baselinePath, "--no-tighten"]);
		assert.equal(
			failPerFile.status,
			1,
			"Per-file ratchet must EXIT 1 when a new file gains a violation even if global total stays equal",
		);
		assert.match(failPerFile.stderr, /OtherFile\.ts/, "Failure must point to the newly regressed file");

		// Step 5: Fake-requisites regression (raw navigator.clipboard.writeText) -> EXIT 1 with copyToClinicClipboard SSOT
		ws.writeFile(
			"apps/web/src/components/other/BadCopy.tsx",
			`export async function copy(v: string) { await navigator.clipboard.writeText(v); }\n`,
		);
		const failFr = ws.runCli(["--fake-requisites", "--root", ws.root, "--baseline", ws.baselinePath, "--no-tighten"]);
		assert.equal(failFr.status, 1, "Expected EXIT 1 on raw_navigator_clipboard regression");
		assert.match(failFr.stderr, /copyToClinicClipboard/, "Russian manifesto must cite copyToClinicClipboard SSOT");
		assert.match(failFr.stderr, /BadCopy\.tsx:1/, "Failure must include exact [FILE:LINE]");

		// Step 6: Fix ALL violations -> --no-tighten keeps baseline unchanged; default run auto-tightens to 0!
		ws.removeFile("apps/web/src/components/billing/OtherFile.ts");
		ws.removeFile("apps/web/src/components/other/BadCopy.tsx");
		ws.writeFile(
			"apps/api/src/routes/existingRoute.ts",
			`export const actor = (id: string) => id;\n`,
		);

		const beforeNoTighten = ws.readBaselineText();
		const passNoTighten = ws.runCli(["--all", "--root", ws.root, "--baseline", ws.baselinePath, "--no-tighten"]);
		assert.equal(passNoTighten.status, 0);
		assert.equal(ws.readBaselineText(), beforeNoTighten, "--no-tighten must not modify baseline JSON");

		const passTighten = ws.runCli(["--all", "--root", ws.root, "--baseline", ws.baselinePath]);
		assert.equal(passTighten.status, 0);
		const tightenedJson = ws.readBaselineJson();
		assert.equal(tightenedJson.clinicTime.totals.utc_date_slice, 0);
		assert.deepEqual(tightenedJson.clinicTime.files, {});
		assert.equal(tightenedJson.fakeRequisites.totals.phantom_nil_uuid_fallback, 0);
		assert.deepEqual(tightenedJson.fakeRequisites.files, {});
	} finally {
		ws.cleanup();
	}
});

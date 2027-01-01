import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import {
	SCREEN_TARGETS,
	resolveScreenTargets,
	resolveStates,
} from "../../.agents/skills/visual-audit-pipeline/scripts/screen-targets.mjs";
import {
	runAggregation,
	validateVerdictPayload,
} from "../../.agents/skills/visual-audit-pipeline/scripts/aggregate_verdicts.mjs";
import { compareRounds } from "../../.agents/skills/visual-audit-pipeline/scripts/verify_round_diff.mjs";
import {
	buildBlindSlotPlan,
	computePngDiff,
	evaluateCaptureTelemetry,
	parseCaptureCliArgs,
	parseModalTrigger,
} from "../../.agents/skills/visual-audit-pipeline/scripts/visualCaptureCli.mjs";
import {
	CBCT_AXIS_IDS,
	diffCriticReports,
	prepareCriticRun,
	runCriticValidate,
	validateCriticReport,
} from "../../.agents/skills/visual-audit-pipeline/scripts/criticRails.mjs";
import { buildAdhocCaptureInventory } from "../../.agents/skills/visual-audit-pipeline/scripts/inventoryAdhocCaptures.mjs";
import { buildClinicWorkdaySlotIso } from "../../.agents/skills/visual-audit-pipeline/scripts/capture_full_audit.mjs";

function makeFullAxes(defectAxis = null) {
	return [1, 2, 3, 4, 5, 6, 7, 8, 9].map((ax) => ({
		axis: ax,
		status: ax === defectAxis ? "DEFECT" : "CLEAN",
		evidence: `Verified axis ${ax} via screenshot and DOM X-Ray probe`,
	}));
}

describe("Visual Audit Pipeline Infrastructure", () => {
	it("screen-targets.mjs has unique IDs, valid groups, and non-empty hashes", () => {
		assert.ok(SCREEN_TARGETS.length >= 45, `Expected >=45 screen targets, got ${SCREEN_TARGETS.length}`);
		const seenIds = new Set();
		const validGroups = new Set(["views", "overlays", "modals", "portals", "empty"]);
		for (const t of SCREEN_TARGETS) {
			assert.ok(!seenIds.has(t.id), `Duplicate target id: ${t.id}`);
			seenIds.add(t.id);
			assert.ok(validGroups.has(t.group), `Invalid group ${t.group} on ${t.id}`);
			assert.ok(t.hash && t.hash.startsWith("#"), `Target ${t.id} hash must start with '#': ${t.hash}`);
			assert.ok(Array.isArray(t.files) && t.files.length > 0, `Target ${t.id} must declare source files`);
		}
	});

	it("validateVerdictPayload rejects lazy verdicts missing axes or proposals", () => {
		const lazy = {
			targetId: "002",
			domain: "schedule",
			component: "ScheduleView",
			axes: [{ axis: 1, status: "CLEAN", evidence: "ok" }],
			defects: [],
		};
		const errors = validateVerdictPayload(lazy, "lazy.json");
		assert.ok(errors.length > 0, "Expected lazy verdict with 1 axis to be rejected");

		const vagueDefect = {
			targetId: "002",
			domain: "schedule",
			component: "ScheduleView",
			axes: makeFullAxes(2),
			defects: [
				{
					axis: 2,
					severity: "P1",
					scopeType: "DOMAIN_LOCAL",
					observation: "bad",
					designerProposal: "",
				},
			],
		};
		const dErrors = validateVerdictPayload(vagueDefect, "vague.json");
		assert.ok(dErrors.length >= 2, "Expected defect without detailed observation & designerProposal to fail");
	});

	it("aggregate_verdicts preserves every small defect, splits FOUNDATION vs DOMAIN_LOCAL, and reopens recurrences", () => {
		const tmpRoot = mkdtempSync(path.join(os.tmpdir(), "vap-test-"));
		try {
			const verdictsDirR1 = path.join(tmpRoot, "r1_verdicts");
			const verdictsDirR2 = path.join(tmpRoot, "r2_verdicts");
			const outDir = path.join(tmpRoot, "out");
			mkdirSync(verdictsDirR1, { recursive: true });
			mkdirSync(verdictsDirR2, { recursive: true });

			writeFileSync(
				path.join(verdictsDirR1, "002_ScheduleView.json"),
				JSON.stringify({
					targetId: "002",
					domain: "schedule",
					component: "ScheduleView",
					screenshotRef: "round_1/shots/002_desktop_light.png",
					axes: makeFullAxes(1),
					defects: [
						{
							axis: 1,
							severity: "P1",
							scopeType: "DOMAIN_LOCAL",
							viewport: "desktop",
							theme: "light",
							zone: "schedule-toolbar",
							elementSelector: ".schedule-toolbar",
							elementText: "Фильтры",
							fileHint: "apps/web/src/ScheduleView.tsx:45",
							domEvidence: "topChromeHeightPx=210",
							observation: "Суммарная высота трёх шапок 210px превышает бюджет 180px.",
							designerProposal: "Объединить фильтр врачей и зум в одну строку 48px.",
						},
						{
							axis: 6,
							severity: "P0",
							scopeType: "FOUNDATION",
							viewport: "desktop",
							theme: "dark",
							zone: "global-dropdown",
							elementSelector: ".dente-dropdown",
							fileHint: "apps/web/src/styles/dente-redesign.css:300",
							observation: "Белый фон выпадающего списка в Dark Mode (lum=255).",
							designerProposal: "Заменить #ffffff на var(--paper-strong) и border var(--line).",
						},
					],
				}),
			);

			writeFileSync(
				path.join(verdictsDirR1, "003_PatientsView.json"),
				JSON.stringify({
					targetId: "003",
					domain: "patients",
					component: "PatientsView",
					axes: makeFullAxes(null),
					defects: [],
				}),
			);

			const res1 = runAggregation({ round: 1, verdictsDir: verdictsDirR1, outDir });
			assert.equal(res1.processedVerdicts, 2);
			assert.equal(res1.totalActive, 2);
			assert.equal(res1.foundationCount, 1);
			assert.deepEqual(res1.domainBatches, ["schedule"]);

			const ledger1 = JSON.parse(readFileSync(res1.ledgerPath, "utf8"));
			assert.deepEqual(ledger1.protectedCleanTargets, ["003_PatientsView"]);
			assert.equal(ledger1.defects[0].id, "VAP-R1-0001");
			assert.equal(ledger1.defects[1].id, "VAP-R1-0002");

			// Simulate fixer marking VAP-R1-0001 FIXED before Round 2
			ledger1.defects[0].status = "FIXED";
			writeFileSync(res1.ledgerPath, JSON.stringify(ledger1, null, 2));

			// Round 2 still reports the same schedule toolbar defect -> must REOPEN
			writeFileSync(
				path.join(verdictsDirR2, "002_ScheduleView.json"),
				readFileSync(path.join(verdictsDirR1, "002_ScheduleView.json")),
			);
			const res2 = runAggregation({ round: 2, verdictsDir: verdictsDirR2, outDir });
			const ledger2 = JSON.parse(readFileSync(res2.ledgerPath, "utf8"));
			const reopened = ledger2.defects.find((d) => d.id === "VAP-R1-0001");
			assert.equal(reopened.status, "REOPENED");
			assert.equal(reopened.lastSeenRound, 2);
		} finally {
			rmSync(tmpRoot, { recursive: true, force: true });
		}
	});

	it("verify_round_diff detects improvements and regressions accurately", () => {
		const tmpRoot = mkdtempSync(path.join(os.tmpdir(), "vap-diff-"));
		try {
			const r1 = path.join(tmpRoot, "round_1", "shots");
			const r2 = path.join(tmpRoot, "round_2", "shots");
			mkdirSync(r1, { recursive: true });
			mkdirSync(r2, { recursive: true });

			writeFileSync(
				path.join(r1, "002_schedule_ScheduleView_390x844_light.metrics.json"),
				JSON.stringify({
					dom: {
						horizontalOverflowPx: 14,
						clippedTextsCount: 3,
						containerOverflowControlsCount: 2,
						textCollisionsCount: 1,
						typographyBloatCount: 2,
						styleBloatCount: 1,
						undersizedTargetsCount: 2,
						allCapsViolationsCount: 1,
						inputIconOverlapsCount: 0,
						darkModeWhiteBlobsCount: 0,
						overlappingControlsCount: 0,
						primaryCtaCount: 1,
					},
					consoleErrors: [],
				}),
			);

			writeFileSync(
				path.join(r2, "002_schedule_ScheduleView_390x844_light.metrics.json"),
				JSON.stringify({
					dom: {
						horizontalOverflowPx: 0,
						clippedTextsCount: 0,
						containerOverflowControlsCount: 0,
						textCollisionsCount: 0,
						typographyBloatCount: 0,
						styleBloatCount: 0,
						undersizedTargetsCount: 4, // REGRESSION: 2 -> 4
						allCapsViolationsCount: 0,
						inputIconOverlapsCount: 0,
						darkModeWhiteBlobsCount: 0,
						overlappingControlsCount: 0,
						primaryCtaCount: 1,
					},
					consoleErrors: [],
				}),
			);

			const diff = compareRounds({
				prevRound: 1,
				currRound: 2,
				artifactsRoot: tmpRoot,
				outFile: path.join(tmpRoot, "diff.md"),
			});
			assert.equal(diff.improvements.length, 7);
			assert.equal(diff.regressions.length, 1);
			assert.equal(diff.regressions[0].prev, 2);
			assert.equal(diff.regressions[0].curr, 4);
		} finally {
			rmSync(tmpRoot, { recursive: true, force: true });
		}
	});
});

function makeValidUiSlot(slotId, overrides = {}) {
	return {
		slotId,
		score: 8.5,
		verdict: "ACCEPT",
		mainDefect: "Дефектов не обнаружено",
		axes: [1, 2, 3, 4, 5, 6, 7, 8, 9].map((axis) => ({
			axis,
			status: "CLEAN",
			evidence: `Ось ${axis} проверена по снимку и телеметрии`,
		})),
		defects: [],
		...overrides,
	};
}

function makeValidCbctSlot(slotId, overrides = {}) {
	return {
		slotId,
		score: 8.0,
		verdict: "ACCEPT",
		mainDefect: "Критических искажений нет",
		criticalPhysicsFail: false,
		axes: CBCT_AXIS_IDS.map((axis) => ({
			axis,
			status: "CLEAN",
			evidence: `Параметр ${axis} подтверждён на паре снимков`,
		})),
		defects: [],
		...overrides,
	};
}

async function writeSolidPng(filePath, width, height, color) {
	const buf = await sharp({
		create: { width, height, channels: 4, background: color },
	}).png().toBuffer();
	writeFileSync(filePath, buf);
	return buf;
}

describe("Unified QA Capture & Critic Rails", () => {
	it("resolveScreenTargets and resolveStates handle presets, changed files, scales, and reject invalid input", () => {
		const core = resolveScreenTargets({ preset: "core" });
		assert.ok(core.length >= 10 && core.length < SCREEN_TARGETS.length);
		const all = resolveScreenTargets({ preset: "all" });
		assert.equal(all.length, SCREEN_TARGETS.length);
		const changed = resolveScreenTargets({
			preset: "changed",
			changedFiles: ["apps/web/src/components/cashbox/CashRegisterStudioModal.tsx"],
		});
		assert.ok(changed.some((t) => t.id === "032"));
		const picked = resolveScreenTargets({ screens: ["001", "schedule"] });
		assert.ok(picked.some((t) => t.id === "001"));
		assert.ok(picked.some((t) => t.id === "002"));
		assert.throws(() => resolveScreenTargets({ screens: ["nonexistent_screen_xyz"] }), /не найдены/i);

		const states = resolveStates("desktop-light,mobile-dark", 2);
		assert.equal(states.length, 2);
		assert.equal(states[0].deviceScaleFactor, 2);
		assert.equal(states[1].mobile, true);
		assert.throws(() => resolveStates("tablet-neon"), /Неизвестное состояние/i);
		assert.throws(() => resolveStates("desktop-light", 3), /device-scale/i);
	});

	it("visualCaptureCli helpers parse args/triggers, blind slots cleanly, enforce fail-closed telemetry, and compute sharp PNG diffs", async () => {
		const opts = parseCaptureCliArgs([
			"--screens", "001,004",
			"--states", "desktop-light,mobile-dark",
			"--device-scale", "2",
			"--blind",
			"--full-scroll",
			"--crop", ".panel",
			"--modal", "click:.open-btn",
			"--tag", "smoke",
			"--spawn-servers",
			"--no-warmup",
			"--keep-welcome",
		]);
		assert.deepEqual(opts.screens, ["001", "004"]);
		assert.equal(opts.blind, true);
		assert.equal(opts.spawnServers, true);
		assert.equal(opts.warmup, false);
		assert.equal(opts.keepWelcome, true);
		assert.equal(opts.fullScroll, true);
		assert.equal(opts.crop, ".panel");
		assert.deepEqual(opts.modal, { type: "click", selector: ".open-btn", waitSelector: "[role='dialog']" });
		assert.throws(() => parseModalTrigger("invalid"), /Неверный формат/i);

		const { plan, blindKey } = buildBlindSlotPlan([
			{ baseName: "006_finance_Cashbox_1440x900_light", target: { id: "006", component: "Cashbox", domain: "finance" }, state: { id: "desktop-light", width: 1440, height: 900, theme: "light" } },
			{ baseName: "002_schedule_Schedule_390x844_dark", target: { id: "002", component: "Schedule", domain: "schedule" }, state: { id: "mobile-dark", width: 390, height: 844, theme: "dark" } },
		], "seed-1");
		assert.deepEqual(plan.map((p) => p.outputFile).sort(), ["slot_01.png", "slot_02.png"]);
		assert.ok(!plan.some((p) => p.outputFile.includes("Cashbox") || p.outputFile.includes("Schedule")));
		assert.equal(Object.keys(blindKey).length, 2);

		const clean = evaluateCaptureTelemetry({
			slotId: "slot_01",
			pngBytes: 25000,
			isSplashOrBlank: false,
			xOverflowPx: 0,
			pageErrors: [],
			http4xx5xx: [],
			xrayBlockers: [],
		});
		assert.equal(clean.ok, true);

		const broken = evaluateCaptureTelemetry({
			slotId: "slot_02",
			pngBytes: 12000,
			isSplashOrBlank: true,
			expectedSelectorMissing: true,
			expectedSelector: "[role='dialog']",
			expectedHash: "#cashbox",
			finalHash: "#finance",
			dialogsCount: 0,
			xOverflowPx: 12,
			pageErrors: ["ReferenceError: boom"],
			http4xx5xx: ["500 /api/patients"],
			xrayBlockers: [],
		});
		assert.equal(broken.ok, false);
		const codes = new Set(broken.blockers.map((b) => b.code));
		assert.ok(codes.has("PNG_TOO_SMALL"));
		assert.ok(codes.has("SPLASH_OR_BLANK"));
		assert.ok(codes.has("EXPECTED_SELECTOR_MISSING"));
		assert.ok(codes.has("HORIZONTAL_OVERFLOW"));
		assert.ok(codes.has("PAGE_ERROR"));
		assert.ok(codes.has("HTTP_ERROR"));

		const tmpDir = mkdtempSync(path.join(os.tmpdir(), "qa-diff-"));
		try {
			const a = path.join(tmpDir, "a.png");
			const b = path.join(tmpDir, "b.png");
			const c = path.join(tmpDir, "c.png");
			const d = path.join(tmpDir, "d.png");
			await writeSolidPng(a, 64, 64, { r: 20, g: 120, b: 120, alpha: 1 });
			await writeSolidPng(b, 64, 64, { r: 20, g: 120, b: 120, alpha: 1 });
			await writeSolidPng(c, 64, 64, { r: 220, g: 40, b: 40, alpha: 1 });
			await writeSolidPng(d, 80, 64, { r: 20, g: 120, b: 120, alpha: 1 });

			const same = await computePngDiff(a, b);
			assert.equal(same.available, true);
			assert.equal(same.pixelDiffRatio, 0);
			assert.equal(same.sha256Changed, false);

			const changed = await computePngDiff(a, c);
			assert.equal(changed.available, true);
			assert.equal(changed.sha256Changed, true);
			assert.ok(changed.pixelDiffRatio > 0.9);

			const resized = await computePngDiff(a, d);
			assert.equal(resized.dimensionsChanged, true);
		} finally {
			rmSync(tmpDir, { recursive: true, force: true });
		}
	});

	it("criticRails prepare --blind stages neutral slots without filename leaks and validate enforces schema, coverage, disagreements, ledger, and diff", async () => {
		const tmpDir = mkdtempSync(path.join(os.tmpdir(), "qa-critic-"));
		try {
			const runDir = path.join(tmpDir, "run");
			mkdirSync(runDir, { recursive: true });
			const buf1 = await writeSolidPng(path.join(runDir, "006_cashbox_light.png"), 320, 240, { r: 10, g: 140, b: 130, alpha: 1 });
			const buf2 = await writeSolidPng(path.join(runDir, "002_schedule_dark.png"), 320, 240, { r: 15, g: 25, b: 30, alpha: 1 });
			// Ensure files exceed 20KB floor via deterministic pseudo-random buffer (PNG compresses linear stripes too well)
			const noise1 = Buffer.alloc(320 * 240 * 4);
			const noise2 = Buffer.alloc(320 * 240 * 4);
			let s1 = 0x12345678;
			let s2 = 0x9e3779b9;
			for (let i = 0; i < noise1.length; i += 4) {
				s1 = (Math.imul(s1, 1664525) + 1013904223) >>> 0;
				s2 = (Math.imul(s2, 1664525) + 1013904223) >>> 0;
				noise1[i] = s1 & 0xff;
				noise1[i + 1] = (s1 >>> 8) & 0xff;
				noise1[i + 2] = (s1 >>> 16) & 0xff;
				noise1[i + 3] = 255;
				noise2[i] = s2 & 0xff;
				noise2[i + 1] = (s2 >>> 8) & 0xff;
				noise2[i + 2] = (s2 >>> 16) & 0xff;
				noise2[i + 3] = 255;
			}
			const big1 = await sharp(noise1, { raw: { width: 320, height: 240, channels: 4 } }).png().toBuffer();
			const big2 = await sharp(noise2, { raw: { width: 320, height: 240, channels: 4 } }).png().toBuffer();
			assert.ok(big1.length > 20480 && big2.length > 20480 && buf1.length > 0 && buf2.length > 0);
			writeFileSync(path.join(runDir, "006_cashbox_light.png"), big1);
			writeFileSync(path.join(runDir, "002_schedule_dark.png"), big2);

			const prep = prepareCriticRun({ runDir, profile: "ui_4state", blind: true, commit: "abc1234" });
			const manifestJson = JSON.stringify(prep.manifest);
			assert.equal(prep.manifest.blind, true);
			assert.deepEqual(prep.manifest.items.map((i) => i.slotId), ["slot_01", "slot_02"]);
			assert.doesNotMatch(manifestJson, /cashbox|schedule/, "manifest leaked original filename");
			assert.doesNotMatch(prep.promptText, /cashbox|schedule/, "prompt leaked original filename");
			assert.match(prep.promptText, /CRITIQUE_RUBRIC\.md/);
			assert.match(prep.promptText, /dente-editorial-copy/);

			const validReport = {
				version: 1,
				profile: "ui_4state",
				runId: prep.manifest.runId,
				criticId: "flash-critic-1",
				slots: [
					makeValidUiSlot("slot_01", { score: 9.0, verdict: "ACCEPT" }),
					makeValidUiSlot("slot_02", {
						score: 4.5,
						verdict: "REJECT",
						mainDefect: "Кнопка оплаты срезана краем экрана",
						defects: [{
							axis: 2,
							severity: "P0",
							scopeType: "DOMAIN_LOCAL",
							zone: "footer",
							coordinates: "240,800,150,44",
							observation: "Правый край кнопки выходит за границу экрана на 14 пикселей.",
							designerProposal: "Добавить min-w-0 и перенести второстепенную кнопку во второй ряд.",
						}],
					}),
				],
			};

			const reportPath = path.join(runDir, "critic_report.json");
			writeFileSync(reportPath, JSON.stringify(validReport), "utf8");
			const ledgerPath = path.join(tmpDir, "critic_ledger.jsonl");
			const vOk = runCriticValidate({ manifestPath: prep.manifestPath, reportPath, ledgerPath });
			assert.equal(vOk.ok, true);
			assert.ok(vOk.summaryMd.search(/slot_02/) < vOk.summaryMd.search(/slot_01/), "Summary must sort worst REJECT before ACCEPT");
			assert.equal(vOk.ledgerEntry?.runId, prep.manifest.runId);

			// Second validate appends to ledger (2 distinct recorded entries)
			const vSecond = runCriticValidate({ manifestPath: prep.manifestPath, reportPath, ledgerPath });
			assert.equal(vSecond.ledgerEntry?.runId, prep.manifest.runId);
			assert.equal(vSecond.ledgerEntry?.manifestSha256, vOk.ledgerEntry?.manifestSha256);

			// Missing 1 slot -> FAIL
			const missingSlot = { ...validReport, slots: [validReport.slots[0]] };
			const vMissing = validateCriticReport({ manifest: prep.manifest, report: missingSlot });
			assert.equal(vMissing.ok, false);
			assert.ok(vMissing.errors.some((e) => e.includes("MISSING_SLOT: slot_02")));

			// Missing required field -> FAIL
			const badField = { ...validReport, slots: [{ ...validReport.slots[0], mainDefect: undefined }, validReport.slots[1]] };
			const vBadField = validateCriticReport({ manifest: prep.manifest, report: badField });
			assert.equal(vBadField.ok, false);
			assert.ok(vBadField.errors.some((e) => e.includes("SCHEMA")));

			// False ACCEPT when telemetry has xOverflowPx / splash / http5xx / <20KB / selector / pageErrors / consoleCrash / xrayBlockers / navLastItemClipped -> DISAGREEMENT + FAIL
			const telDisagree = new Map([
				["slot_01", {
					xOverflowPx: 8,
					isSplashOrBlank: true,
					expectedSelectorMissing: true,
					http5xxCount: 1,
					pageErrorsCount: 2,
					consoleCrashCount: 1,
					xrayBlockersCount: 2,
					xrayBlockerCodes: ["TEXT_COLLISION_OVERLAP", "HEADER_STACK_OVERFLOW"],
					navLastItemClipped: true,
					pngBytes: 1000,
				}],
			]);
			const fakeAccept = {
				...validReport,
				slots: [makeValidUiSlot("slot_01", { score: 9.0, verdict: "ACCEPT" }), makeValidUiSlot("slot_02")],
			};
			const vDis = validateCriticReport({ manifest: prep.manifest, report: fakeAccept, telemetryBySlot: telDisagree });
			assert.equal(vDis.ok, false);
			assert.ok(vDis.disagreements.some((d) => d.includes("isSplashOrBlank=true")));
			assert.ok(vDis.disagreements.some((d) => d.includes("expectedSelectorMissing=true")));
			assert.ok(vDis.disagreements.some((d) => d.includes("xOverflowPx=8px")));
			assert.ok(vDis.disagreements.some((d) => d.includes("http5xx=1")));
			assert.ok(vDis.disagreements.some((d) => d.includes("pageErrors=2")));
			assert.ok(vDis.disagreements.some((d) => d.includes("consoleCrash=1")));
			assert.ok(vDis.disagreements.some((d) => d.includes("TEXT_COLLISION_OVERLAP")));
			assert.ok(vDis.disagreements.some((d) => d.includes("navLastItemClipped=true")));
			assert.ok(vDis.disagreements.some((d) => d.includes("pngBytes=1000")));

			// CBCT profile + criticalPhysicsFail disagreement
			const cbctDir = path.join(tmpDir, "cbct");
			mkdirSync(cbctDir, { recursive: true });
			writeFileSync(path.join(cbctDir, "pair_01.png"), big1);
			const cbctPrep = prepareCriticRun({ runDir: cbctDir, profile: "cbct_arch_opg", commit: "abc1234" });
			const cbctOk = validateCriticReport({
				manifest: cbctPrep.manifest,
				report: {
					version: 1,
					profile: "cbct_arch_opg",
					runId: cbctPrep.manifest.runId,
					criticId: "cbct-flash-1",
					slots: [makeValidCbctSlot("pair_01")],
				},
			});
			assert.equal(cbctOk.ok, true);
			const cbctBad = validateCriticReport({
				manifest: cbctPrep.manifest,
				report: {
					version: 1,
					profile: "cbct_arch_opg",
					runId: cbctPrep.manifest.runId,
					criticId: "cbct-flash-1",
					slots: [makeValidCbctSlot("pair_01", { criticalPhysicsFail: true, verdict: "ACCEPT" })],
				},
			});
			assert.equal(cbctBad.ok, false);
			assert.ok(cbctBad.disagreements.some((d) => d.includes("criticalPhysicsFail=true")));

			// diff catches regression 8.5 -> 5.0 and improvement 3.5 -> 8.5
			const before = {
				version: 1,
				profile: "ui_4state",
				runId: "r1",
				criticId: "c1",
				slots: [
					makeValidUiSlot("slot_01", { score: 8.5, verdict: "ACCEPT" }),
					makeValidUiSlot("slot_02", { score: 3.5, verdict: "REJECT", mainDefect: "Обрезка кнопки в шапке" }),
				],
			};
			const after = {
				version: 1,
				profile: "ui_4state",
				runId: "r2",
				criticId: "c2",
				slots: [
					makeValidUiSlot("slot_01", { score: 5.0, verdict: "REJECT", mainDefect: "Новый скролл на мобильном" }),
					makeValidUiSlot("slot_02", { score: 8.5, verdict: "ACCEPT", mainDefect: "Дефектов не обнаружено" }),
				],
			};
			const diffRes = diffCriticReports({ beforeReport: before, afterReport: after });
			assert.equal(diffRes.ok, false);
			assert.equal(diffRes.regressions, 1);
			assert.equal(diffRes.newRejects, 1);
			assert.equal(diffRes.resolvedRejects, 1);
			assert.equal(diffRes.improvements, 1);
		} finally {
			rmSync(tmpDir, { recursive: true, force: true });
		}
	});

	it("buildClinicWorkdaySlotIso picks deterministic 11:00-12:00 slot in clinicTimezone even at night and across DST", () => {
		// Night in Samara (UTC+4): 2027-01-01T21:15Z is 2027-01-02 01:15 local -> slot must be 2027-01-02 11:00-12:00 (+04) = 07:00-08:00Z
		const samara = buildClinicWorkdaySlotIso({
			clinicTimezone: "Europe/Samara",
			hour: 11,
			minute: 0,
			durationMinutes: 60,
			now: new Date("2027-01-01T21:15:00.000Z"),
		});
		assert.equal(samara.clinicTimezone, "Europe/Samara");
		assert.equal(samara.dateYmd, "2027-01-02");
		assert.equal(samara.startsAt, "2027-01-02T07:00:00.000Z");
		assert.equal(samara.endsAt, "2027-01-02T08:00:00.000Z");

		// Vladivostok (UTC+10): 2027-01-01T15:30Z is 2027-01-02 01:30 local -> 11:00-12:00 (+10) = 01:00-02:00Z
		const vlad = buildClinicWorkdaySlotIso({
			clinicTimezone: "Asia/Vladivostok",
			hour: 11,
			minute: 0,
			durationMinutes: 45,
			now: new Date("2027-01-01T15:30:00.000Z"),
		});
		assert.equal(vlad.dateYmd, "2027-01-02");
		assert.equal(vlad.startsAt, "2027-01-02T01:00:00.000Z");
		assert.equal(vlad.endsAt, "2027-01-02T01:45:00.000Z");

		// DST spring-forward in America/New_York (2027-03-14 switches EST -05 -> EDT -04 at 02:00)
		const nyDst = buildClinicWorkdaySlotIso({
			clinicTimezone: "America/New_York",
			hour: 11,
			minute: 0,
			durationMinutes: 60,
			now: new Date("2027-03-14T06:30:00.000Z"),
		});
		assert.equal(nyDst.dateYmd, "2027-03-14");
		assert.equal(nyDst.startsAt, "2027-03-14T15:00:00.000Z");
		assert.equal(nyDst.endsAt, "2027-03-14T16:00:00.000Z");

		// Invalid timezone falls back gracefully without crashing; invalid hour/duration throws RangeError
		const fallback = buildClinicWorkdaySlotIso({
			clinicTimezone: "Invalid/Zone_XYZ",
			now: new Date("2027-01-02T00:10:00.000Z"),
		});
		assert.ok(fallback.startsAt.endsWith("Z"));
		assert.ok(new Date(fallback.endsAt).getTime() - new Date(fallback.startsAt).getTime() === 60 * 60 * 1000);
		assert.throws(() => buildClinicWorkdaySlotIso({ hour: 24 }), RangeError);
		assert.throws(() => buildClinicWorkdaySlotIso({ durationMinutes: 0 }), RangeError);
	});

	it("inventoryAdhocCaptures classifies scratch capture scripts and detects references without deleting files", () => {
		const tmpRoot = mkdtempSync(path.join(os.tmpdir(), "qa-inv-"));
		try {
			mkdirSync(path.join(tmpRoot, "scratch"), { recursive: true });
			mkdirSync(path.join(tmpRoot, "apps", "web"), { recursive: true });
			writeFileSync(path.join(tmpRoot, "scratch", "capture_cashbox_proof.mjs"), "// cashbox");
			writeFileSync(path.join(tmpRoot, "scratch", "capture_zeta_preview.cjs"), "// preview");
			writeFileSync(path.join(tmpRoot, "apps", "web", "capture_sample.mjs"), "// ui");
			writeFileSync(path.join(tmpRoot, "package.json"), JSON.stringify({ scripts: { old: "node scratch/capture_cashbox_proof.mjs" } }));

			const inv = buildAdhocCaptureInventory(tmpRoot);
			assert.equal(inv.rows.length, 3);
			assert.equal(inv.referencedCount, 1);
			assert.equal(inv.unreferencedCount, 2);
			assert.equal(inv.byDomain.finance_cashbox, 1);
			assert.equal(inv.byDomain.preview_obsolete, 1);
		} finally {
			rmSync(tmpRoot, { recursive: true, force: true });
		}
	});
});

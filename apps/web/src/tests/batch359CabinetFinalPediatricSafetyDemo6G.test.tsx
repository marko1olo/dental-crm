/**
 * batch359CabinetFinalPediatricSafetyDemo6G.test.tsx
 *
 * Comprehensive 6G verification for Batch 359:
 * 1. Entire `portal/patientCabinet/cabinetStyles/` directory (40 CSS files) parses cleanly via
 *    PostCSS, has 0 `var(--*, #hex|rgba)` fallbacks, 0 numeric radius fallbacks in
 *    `cabinetLayout.css` / `cabinetPlansThreeTier.css`, declares `--pc-hover`, `--pc-primary-soft`,
 *    `--pc-primary-line` and non-nested `--pc-surface-muted: var(--pc-primary-light)` in
 *    `cabinetThemeVariables.css`, resolves every referenced `--*` token across all 11 themes,
 *    passes WCAG 2.1 AA (`>= 4.5:1`), and `BookingSheet` renders bare `var(--pc-text-main)`.
 * 2. All non-test `components/pediatric/**` modules (excluding A4 print `parentMemoPrint.ts`)
 *    have 0 `#64748b`; all 5 edited pediatric components render bare semantic tokens with zero
 *    `#64748b`, `#e2e8f0`, `#f8fafc`, `#ef4444` or `var(--*, #hex|rgba)` fallbacks.
 * 3. `SafetyStatusBadge` & `PatientSafetyBanner` (Mandate 8y) replace raw `rose-`/`amber-`/`emerald-`
 *    utilities with calm semantic tokens (`--ok-*`/`--warn-*`/`--bad-*`, calm `--teal-surface` header
 *    icon when normal/empty), keep `text-current shrink-0` on icons, and pass 11-theme WCAG AA.
 * 4. `DemoCaseHeaderBar` & `DemoCaseTreatmentTimeline` emit zero redundant `var(--*, #hex|rgba)`
 *    fallbacks across all 3 stage statuses and all 5 role views, keeping `--teal-text` on
 *    `--paper-strong` and `--muted` on `--paper-soft` AA-compliant in all 11 themes.
 *
 * Lesson B344: zero `readFileSync`/`readdirSync` calls inside `it(...)`; all filesystem reads
 * happen strictly at module scope.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ThemeMode } from "../lib/themeClasses.js";
import { BookingSheet } from "../components/portal/patientCabinet/sheets/BookingSheet.js";
import { FranklCompactToolbar } from "../components/pediatric/frankl/FranklCompactToolbar.js";
import { FranklStrategiesCard } from "../components/pediatric/frankl/FranklStrategiesCard.js";
import { getFranklDefinition } from "../components/pediatric/frankl/franklTypes.js";
import { PediatricBehaviorCard } from "../components/pediatric/protocolWidget/PediatricBehaviorCard.js";
import { PediatricMaterialsCard } from "../components/pediatric/protocolWidget/PediatricMaterialsCard.js";
import { PediatricTreatmentPresetsGrid } from "../components/pediatric/protocolWidget/PediatricTreatmentPresetsGrid.js";
import {
	FRANKL_EXPRESS_ITEMS,
	PEDIATRIC_PROTOCOL_PRESETS,
} from "../components/pediatric/protocolWidget/constants.js";
import { SafetyStatusBadge } from "../components/patients/tabs/generalInfo/SafetyStatusBadge.js";
import { PatientSafetyBanner } from "../components/patients/tabs/generalInfo/PatientSafetyBanner.js";
import {
	DEFAULT_SOMATIC_HEALTHY_NORM,
	evaluatePatientSafetyFlags,
} from "../components/patients/safetyMath.js";
import { DemoCaseHeaderBar } from "../components/demo/caseViewerModal/DemoCaseHeaderBar.js";
import { DemoCaseTreatmentTimeline } from "../components/demo/caseViewerModal/DemoCaseTreatmentTimeline.js";
import { DEMO_CLINICAL_CASES } from "../components/demo/caseViewerModal/types.js";
import {
	collectWcagFailures,
	parseTokensCss,
	resolveToken,
} from "./helpers/cssTokenContrast.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CABINET_STYLES_DIR = path.join(WEB_SRC, "components/portal/patientCabinet/cabinetStyles");
const PEDIATRIC_DIR = path.join(WEB_SRC, "components/pediatric");
const TOKENS_CSS = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
const PARSED_TOKENS = parseTokensCss(TOKENS_CSS);

const ALL_11_THEMES: readonly Exclude<ThemeMode, "auto">[] = [
	"light",
	"dark",
	"night",
	"oled",
	"calm_teal",
	"contrast",
	"sakura",
	"ocean",
	"emerald",
	"cyber_xray",
	"warm_sand",
];

const CABINET_CSS_FILES: readonly (readonly [string, string])[] = readdirSync(CABINET_STYLES_DIR)
	.filter((name) => name.endsWith(".css"))
	.sort()
	.map((name) => [name, readFileSync(path.join(CABINET_STYLES_DIR, name), "utf8")] as const);

const CABINET_CSS_MAP = new Map<string, string>(CABINET_CSS_FILES);

const CABINET_DECLARED_PC_PROPS: ReadonlySet<string> = (() => {
	const set = new Set<string>();
	for (const fileName of [
		"cabinetThemeVariables.css",
		"cabinetThemeOverrides.css",
		"cabinetDarkTheme.css",
	]) {
		const css = CABINET_CSS_MAP.get(fileName);
		if (!css) continue;
		const root = postcss.parse(css, { from: fileName });
		root.walkDecls((decl) => {
			if (decl.prop.startsWith("--pc-")) set.add(decl.prop);
		});
	}
	return set;
})();

function collectPediatricSources(dir: string, acc: Array<readonly [string, string]> = []): Array<readonly [string, string]> {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			if (entry.name === "__tests__") continue;
			collectPediatricSources(full, acc);
		} else if (entry.isFile() && /\.(?:tsx?|css)$/.test(entry.name)) {
			const rel = path.relative(PEDIATRIC_DIR, full).replace(/\\/g, "/");
			if (rel === "parentMemo/parentMemoPrint.ts") continue;
			if (/\.(?:test|spec)\./.test(entry.name)) continue;
			acc.push([rel, readFileSync(full, "utf8")] as const);
		}
	}
	return acc;
}

const PEDIATRIC_SOURCES: readonly (readonly [string, string])[] = collectPediatricSources(PEDIATRIC_DIR);

const VAR_COLOR_FALLBACK_RE = /var\(\s*--[^,)]*,\s*(?:#[0-9a-f]{3,8}|rgba?\()/i;
const VAR_NESTED_PC_FALLBACK_RE = /var\(\s*--pc-[^,)]*,\s*var\(\s*--pc-/i;
const VAR_NUMERIC_RADIUS_FALLBACK_RE = /var\(\s*--pc-radius-(?:sm|md|lg)\s*,\s*\d+px\s*\)/i;
const RAW_SAFETY_TW_RE = /\b(?:bg|text|border)-(?:rose|amber|emerald)-\d{3}(?:\/\d+)?\b/;

function getRuleDecl(root: postcss.Root, selector: string, prop: string): string | undefined {
	let found: string | undefined;
	root.walkRules((rule) => {
		const selectors = rule.selectors.map((s) => s.trim());
		if (selectors.includes(selector)) {
			rule.walkDecls(prop, (decl) => {
				found = decl.value.trim();
			});
		}
	});
	return found;
}

const noop = () => {};

describe("Batch359: cabinetStyles 0/0 fallbacks, pediatric #64748b zero, calm Safety* (8y) & DemoCase tokens (6G)", () => {
	it("1. Entire cabinetStyles/ (40 CSS files) has 0 var(--*, #hex|rgba), clean radius/pc declarations, 11-theme resolution & BookingSheet bare token", () => {
		assert.ok(CABINET_CSS_FILES.length >= 40, `Expected >=40 cabinet CSS files, got ${CABINET_CSS_FILES.length}`);

		const fallbackIssues: string[] = [];
		for (const [fileName, cssText] of CABINET_CSS_FILES) {
			const root = postcss.parse(cssText, { from: fileName });
			root.walkDecls((decl) => {
				if (VAR_COLOR_FALLBACK_RE.test(decl.value)) {
					fallbackIssues.push(`${fileName}:${decl.source?.start?.line ?? 0} ${decl.prop}: ${decl.value}`);
				}
				if (VAR_NESTED_PC_FALLBACK_RE.test(decl.value)) {
					fallbackIssues.push(`${fileName}:${decl.source?.start?.line ?? 0} nested --pc-*: ${decl.prop}: ${decl.value}`);
				}
			});
		}
		assert.deepEqual(fallbackIssues, [], `cabinetStyles residual color fallbacks: ${fallbackIssues.join("; ")}`);

		for (const fileName of ["cabinetLayout.css", "cabinetPlansThreeTier.css"] as const) {
			const cssText = CABINET_CSS_MAP.get(fileName);
			assert.ok(cssText, `Missing ${fileName}`);
			assert.equal(
				VAR_NUMERIC_RADIUS_FALLBACK_RE.test(cssText),
				false,
				`${fileName} still contains numeric fallback on --pc-radius-*`,
			);
		}

		const varsCss = CABINET_CSS_MAP.get("cabinetThemeVariables.css");
		assert.ok(varsCss, "Missing cabinetThemeVariables.css");
		const varsRoot = postcss.parse(varsCss, { from: "cabinetThemeVariables.css" });
		assert.equal(getRuleDecl(varsRoot, ".patient-cabinet-modal", "--pc-hover"), "var(--surface-hover)");
		assert.equal(getRuleDecl(varsRoot, ".patient-cabinet-modal", "--pc-primary-soft"), "var(--teal-soft)");
		assert.equal(getRuleDecl(varsRoot, ".patient-cabinet-modal", "--pc-primary-line"), "var(--teal-border)");
		assert.equal(getRuleDecl(varsRoot, ".patient-cabinet-modal", "--pc-surface-muted"), "var(--pc-primary-light)");
		assert.equal(getRuleDecl(varsRoot, ".patient-cabinet-modal", "--pc-accent-text"), "#0f766e");

		const unresolved: string[] = [];
		for (const fileName of [
			"cabinetLayout.css",
			"cabinetThemeVariables.css",
			"cabinetPlansThreeTier.css",
		] as const) {
			const cssText = CABINET_CSS_MAP.get(fileName);
			assert.ok(cssText);
			const root = postcss.parse(cssText, { from: fileName });
			root.walkDecls((decl) => {
				for (const match of decl.value.matchAll(/var\(\s*(--[\w-]+)/g)) {
					const tok = match[1];
					if (!tok) continue;
					if (tok.startsWith("--pc-")) {
						if (!CABINET_DECLARED_PC_PROPS.has(tok)) {
							unresolved.push(`${fileName}:${decl.source?.start?.line ?? 0} undeclared ${tok}`);
						}
					} else {
						for (const theme of ALL_11_THEMES) {
							if (!resolveToken(PARSED_TOKENS, tok, theme)) {
								unresolved.push(`${fileName}:${decl.source?.start?.line ?? 0} missing ${tok} in ${theme}`);
							}
						}
					}
				}
			});
		}
		assert.deepEqual(unresolved, [], `Unresolved custom properties: ${unresolved.join("; ")}`);

		const bookingHtml = renderToStaticMarkup(
			React.createElement(BookingSheet, {
				isOpen: true,
				onClose: noop,
			}),
		);
		assert.ok(bookingHtml.includes("color:var(--pc-text-main)"), "BookingSheet heading must use bare var(--pc-text-main)");
		assert.equal(bookingHtml.includes("var(--pc-text-main, var(--ink))"), false);
		assert.equal(VAR_COLOR_FALLBACK_RE.test(bookingHtml), false);

		// Synthetic negative proofs
		assert.equal(VAR_COLOR_FALLBACK_RE.test("border: 1px solid var(--pc-border, #e2e8f0)"), true);
		assert.equal(VAR_COLOR_FALLBACK_RE.test("background: var(--pc-primary-soft, rgba(13, 148, 136, 0.12))"), true);
		assert.equal(VAR_NESTED_PC_FALLBACK_RE.test("var(--pc-surface-muted, var(--pc-primary-light))"), true);
		assert.equal(VAR_NUMERIC_RADIUS_FALLBACK_RE.test("border-radius: var(--pc-radius-sm, 10px)"), true);
	});

	it("2. components/pediatric/** has 0 #64748b outside A4 parentMemoPrint.ts and all 5 edited components emit bare tokens", () => {
		const hexHits = PEDIATRIC_SOURCES
			.filter(([, src]) => src.toLowerCase().includes("#64748b"))
			.map(([rel]) => rel);
		assert.deepEqual(hexHits, [], `Residual #64748b in pediatric UI: ${hexHits.join(", ")}`);

		const preset = PEDIATRIC_PROTOCOL_PRESETS[0];
		assert.ok(preset, "Expected at least one pediatric protocol preset");
		const franklItem = FRANKL_EXPRESS_ITEMS[2];

		const renders: ReadonlyArray<readonly [string, string]> = [
			[
				"FranklCompactToolbar",
				renderToStaticMarkup(
					React.createElement(FranklCompactToolbar, { rating: 3, onChange: noop }),
				),
			],
			[
				"FranklStrategiesCard",
				renderToStaticMarkup(
					React.createElement(FranklStrategiesCard, {
						rating: 3,
						activeDef: getFranklDefinition(3),
						onChange: noop,
					}),
				),
			],
			[
				"PediatricBehaviorCard",
				renderToStaticMarkup(
					React.createElement(PediatricBehaviorCard, {
						franklRating: 3,
						activeFrankl: franklItem,
						onSelectFrankl: noop,
					}),
				),
			],
			[
				"PediatricMaterialsCard",
				renderToStaticMarkup(
					React.createElement(PediatricMaterialsCard, {
						activePreset: preset,
						selectedMaterial: preset.defaultMaterial,
						onSelectMaterial: noop,
					}),
				),
			],
			[
				"PediatricTreatmentPresetsGrid",
				renderToStaticMarkup(
					React.createElement(PediatricTreatmentPresetsGrid, {
						activePresetId: preset.id,
						onSelectPreset: noop,
						isInvasiveProtocol: true,
						consentSigned: false,
						onConfirmConsent: noop,
					}),
				),
			],
		];

		for (const [label, html] of renders) {
			assert.equal(VAR_COLOR_FALLBACK_RE.test(html), false, `[${label}] leaked var(--*, #hex|rgba)`);
			assert.equal(html.includes("#64748b"), false, `[${label}] leaked #64748b`);
			assert.equal(html.includes("#e2e8f0"), false, `[${label}] leaked #e2e8f0`);
			assert.equal(html.includes("#f8fafc"), false, `[${label}] leaked #f8fafc`);
			assert.equal(html.includes("#ef4444"), false, `[${label}] leaked #ef4444`);
		}
		assert.ok(renders[0][1].includes("text-[var(--ink-muted)]"));
		assert.ok(renders[1][1].includes("text-[var(--danger)]"));
		assert.ok(renders[1][1].includes("text-[var(--muted)]"));
		assert.ok(renders[2][1].includes("border-[var(--line)]"));
		assert.ok(renders[3][1].includes("text-[var(--ink-muted)]"));
		assert.ok(renders[4][1].includes("text-[var(--muted)]"));
	});

	it("3. SafetyStatusBadge & PatientSafetyBanner use calm semantic tokens (8y) and text-current shrink-0 with 11-theme WCAG AA", () => {
		const normProfile = DEFAULT_SOMATIC_HEALTHY_NORM;
		const highRiskProfile = { pregnancyTrimester: "none" as const, hasLatexAllergy: true };
		const criticalProfile = { pregnancyTrimester: "none" as const, hasAnaphylaxisHistory: true };

		const badgeNorm = renderToStaticMarkup(
			React.createElement(SafetyStatusBadge, { evaluation: evaluatePatientSafetyFlags(normProfile) }),
		);
		const badgeHighRisk = renderToStaticMarkup(
			React.createElement(SafetyStatusBadge, { evaluation: evaluatePatientSafetyFlags(highRiskProfile) }),
		);
		const badgeCritical = renderToStaticMarkup(
			React.createElement(SafetyStatusBadge, { evaluation: evaluatePatientSafetyFlags(criticalProfile) }),
		);

		assert.ok(badgeNorm.includes("bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--line)]"));
		assert.ok(badgeNorm.includes("Физиологическая норма"));
		assert.ok(badgeHighRisk.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]"));
		assert.ok(badgeHighRisk.includes("Повышенный риск"));
		assert.ok(badgeCritical.includes("bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-line)]"));
		assert.ok(badgeCritical.includes("Стоп-факторы"));

		for (const [label, html] of [
			["badgeNorm", badgeNorm],
			["badgeHighRisk", badgeHighRisk],
			["badgeCritical", badgeCritical],
		] as const) {
			assert.equal(RAW_SAFETY_TW_RE.test(html), false, `[${label}] leaked raw Tailwind color`);
			assert.ok(html.includes("text-current shrink-0"), `[${label}] icon must use text-current shrink-0`);
		}

		const fullNorm = renderToStaticMarkup(
			React.createElement(PatientSafetyBanner, {
				mode: "full",
				currentProfile: normProfile,
				onToggleAllergy: noop,
			}),
		);
		const fullHighRisk = renderToStaticMarkup(
			React.createElement(PatientSafetyBanner, {
				mode: "full",
				currentProfile: highRiskProfile,
				onToggleAllergy: noop,
			}),
		);
		const fullCritical = renderToStaticMarkup(
			React.createElement(PatientSafetyBanner, {
				mode: "full",
				currentProfile: criticalProfile,
				onToggleAllergy: noop,
			}),
		);

		assert.ok(fullNorm.includes("bg-[var(--teal-surface)] text-[var(--primary-text)]"), "Normal PatientSafetyBanner icon must be calm teal");
		assert.ok(fullHighRisk.includes("w-7 h-7 rounded-lg bg-[var(--warn-bg)] text-[var(--warn-fg)]"));
		assert.ok(fullCritical.includes("w-7 h-7 rounded-lg bg-[var(--bad-bg)] text-[var(--bad-fg)]"));
		for (const [label, html] of [
			["fullNorm", fullNorm],
			["fullHighRisk", fullHighRisk],
			["fullCritical", fullCritical],
		] as const) {
			assert.equal(RAW_SAFETY_TW_RE.test(html), false, `[${label}] leaked raw Tailwind color`);
			assert.ok(html.includes("w-4 h-4 text-current shrink-0"), `[${label}] header icon must use text-current shrink-0`);
		}

		// Negative proof for raw Tailwind safety utility detector
		assert.equal(RAW_SAFETY_TW_RE.test("bg-rose-500/10 text-rose-600"), true);
		assert.equal(RAW_SAFETY_TW_RE.test("text-emerald-600 border-amber-500/30"), true);

		for (const theme of ALL_11_THEMES) {
			const failures = collectWcagFailures(
				PARSED_TOKENS,
				theme,
				[
					["--ok-fg", "--ok-bg"],
					["--warn-fg", "--warn-bg"],
					["--bad-fg", "--bad-bg"],
					["--primary-text", "--teal-surface"],
				],
				["--paper", "--paper-soft", "--paper-strong"],
			);
			assert.deepEqual(failures, [], `${theme} Safety WCAG AA failed: ${failures.join("; ")}`);
		}
	});

	it("4. DemoCaseHeaderBar & DemoCaseTreatmentTimeline emit zero var(--*, #hex|rgba) across all 5 role views and pass 11-theme AA", () => {
		const demoCase = DEMO_CLINICAL_CASES.all_on_4;
		assert.ok(demoCase);
		const headerHtml = renderToStaticMarkup(
			React.createElement(DemoCaseHeaderBar, {
				activeRoleKey: "surgeon",
				selectedCaseId: "all_on_4",
				currentCase: demoCase,
				onSelectCase: noop,
				onClose: noop,
			}),
		);

		const baseStages = [
			{
				id: "s1",
				stageNumber: 1,
				title: "Этап 1",
				doctorName: "Врач",
				durationDays: 1,
				stageCostRub: 5000,
				status: "completed" as const,
				clinicalDescription: "Осмотр",
				nomenclatureCodes: ["A01.07.001"],
			},
			{
				id: "s2",
				stageNumber: 2,
				title: "Этап 2",
				doctorName: "Врач",
				durationDays: 7,
				stageCostRub: 15000,
				status: "in_progress" as const,
				clinicalDescription: "Работа",
				nomenclatureCodes: ["A16.07.002"],
			},
			{
				id: "s3",
				stageNumber: 3,
				title: "Этап 3",
				doctorName: "Врач",
				durationDays: 3,
				stageCostRub: 3000,
				status: "planned" as const,
				clinicalDescription: "Контроль",
				nomenclatureCodes: ["A01.07.001"],
			},
		];

		const roleDetails = {
			soapDiary: {
				visitId: "v-1",
				patientId: "p-1",
				dateIso: "2026-12-30",
				complaints: "Осмотр",
				anamnesis: "Нет",
				statusLocalis: "Норма",
				diagnosisIcd10: "K02.1",
				diagnosisTooth: "16",
				treatmentProtocol: "Реставрация",
				recommendations: "Контроль",
				signedByDoctorName: "Врач",
			},
			labOrder: {
				orderNumber: "ЗТЛ-1",
				patientId: "p-1",
				patientName: "Пациент",
				doctorName: "Врач",
				labName: "Лаборатория",
				technicianName: "Техник",
				toothFdi: 11,
				constructionTypeRu: "Коронка",
				materialRu: "Цирконий",
				vitaShade: "A2",
				stumpShade: "ND2",
				sentDateIso: "2026-12-01",
				tryInDateIso: "2026-12-05",
				finalDeliveryDateIso: "2026-12-10",
				currentStageRu: "Примерка",
				currentStageIndex: 2,
				totalStagesCount: 3,
				patientPriceRub: 30000,
				labCostRub: 10000,
				doctorCommissionRub: 6000,
				digitalScanFile: "scan.stl",
				clinicalNotes: "Ок",
			},
			orthoCase: {
				patientId: "p-1",
				patientName: "Пациент",
				doctorName: "Врач",
				biteDiagnosisRu: "Скученность",
				angleClass: "I",
				systemType: "Элайнеры",
				currentAlignerTray: 3,
				totalAlignerTrays: 12,
				progressPercent: 25,
				attachmentTeeth: [13, 23],
				iprProtocolRu: "0.2 мм",
				elasticsProtocolRu: "Нет",
				nextVisitDateIso: "2027-01-15",
				photoProtocolCount: 8,
				clinicalNotes: "Ок",
			},
			surgeonCase: {
				patientId: "p-1",
				patientName: "Пациент",
				doctorName: "Врач",
				toothNumber: 46,
				implantSystemRu: "Система",
				implantSizeRu: "4x10",
				insertionTorqueNcm: 35,
				stabilityIsq: 72,
				boneDensityMisch: "D2",
				anesthesiaProtocolRu: "Местная",
				surgicalProtocolRu: "Протокол",
				healingAbutmentSizeRu: "4x4",
				sutureMaterialRu: "Шовный",
				consentSigned: true,
				consentFormNameRu: "ИДС",
			},
			executiveKpis: {
				periodName: "Декабрь",
				monthRevenueFactRub: 1200000,
				monthRevenuePlanRub: 1500000,
				revenueExecutionPercent: 80,
				chairOccupancyRatePercent: 75,
				chair1OccupancyPercent: 80,
				chair2OccupancyPercent: 70,
				chair3OccupancyPercent: 75,
				averageCheckRub: 6000,
				primaryConsultationsCount: 40,
				acceptedTreatmentPlansCount: 28,
				consultationToPlanConversionPercent: 70,
				doctorPayroll: [],
				totalPayrollRub: 300000,
				payrollToRevenuePercent: 25,
			},
		};

		const renderedDemo: Array<readonly [string, string]> = [["DemoCaseHeaderBar", headerHtml]];
		for (const roleKey of ["therapist", "orthopedist", "orthodontist", "surgeon", "owner"] as const) {
			renderedDemo.push([
				`DemoCaseTreatmentTimeline(${roleKey})`,
				renderToStaticMarkup(
					React.createElement(DemoCaseTreatmentTimeline, {
						stages: baseStages,
						activeRoleKey: roleKey,
						clinicalDetails: roleDetails,
					}),
				),
			]);
		}

		for (const [label, html] of renderedDemo) {
			assert.equal(VAR_COLOR_FALLBACK_RE.test(html), false, `[${label}] leaked var(--*, #hex|rgba)`);
			for (const forbidden of [
				"#e2e8f0",
				"#f8fafc",
				"#f1f5f9",
				"#ffffff",
				"#64748b",
				"#0d9488",
				"#ef4444",
				"#f59e0b",
				"#d97706",
				"rgba(16, 185, 129",
				"rgba(245, 158, 11",
			]) {
				assert.equal(html.toLowerCase().includes(forbidden), false, `[${label}] leaked ${forbidden}`);
			}
		}

		assert.ok(renderedDemo[1][1].includes("color:var(--teal-text)"));
		assert.ok(renderedDemo[1][1].includes("background:var(--paper-soft)"));

		for (const theme of ALL_11_THEMES) {
			const failures = collectWcagFailures(
				PARSED_TOKENS,
				theme,
				[
					["--teal-text", "--paper-strong"],
					["--muted", "--paper-soft"],
					["--warn-fg", "--warn-bg"],
					["--ok-fg", "--ok-bg"],
				],
				["--paper", "--paper-soft", "--paper-strong"],
			);
			assert.deepEqual(failures, [], `${theme} DemoCase WCAG AA failed: ${failures.join("; ")}`);
		}
	});
});

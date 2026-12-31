/**
 * batch385HandoffChipsStageFooterCssYoSettings6G.test.tsx
 *
 * TS AST + PostCSS AST + 11-theme × 5-backdrop WCAG 2.1 AA + live React 19 SSR
 * + real event-bus behavioral verification for Batch 385:
 * 1. VisitPlanStageHandoffChips: removes `--muted,#64748b`, `text-white`, `text-emerald-600`,
 *    and fixes active target pill `rgba(255,255,255,0.25)` (3.37:1 FAIL) -> `var(--primary-strong)` (>=7.27:1).
 * 2. StageFooterLabAndDiscountActions: replaces raw `emerald-500/10`, `rose-500/10`, and
 *    `var(--line,var(--border,#cbd5e1))` with `--ok-*`/`--bad-*`/`--line` + `text-current shrink-0`.
 * 3. chairsideObjectiveGrid.css: replaces `#10b981`/`#047857` and `var(--*, #hex)` fallbacks with pure tokens.
 * 4. pricesServiceRows.css: wraps `.catalog-item-badges*` inside `@layer components` so Tailwind v4
 *    utilities on VAT badges are never overridden while keeping specialty/`.badge-tax`/`.badge-inactive`.
 * 5. Four Russian `ё` / typo fixes: `"Применен пресет"` -> `"Применён пресет"` (plus `"Применен шаблон"`,
 *    `"Приём"`, `"Безлатексный"`, `"применён"`, `"сохранён"`, `"защищённый"`).
 * 6. Top-6 settings/ files off `(emerald|rose|amber|cyan)-500/(5|10|15)` with `max-md:` (768px) touch targets.
 *
 * Zero `readFileSync` inside `it(...)`.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { toExactKopecks } from "@dental/shared";
import postcss from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import {
	applyAnamnesisPreset,
} from "../components/patients/anamnesisPresets/anamnesisPresetApplier.js";
import type { AnamnesisPresetType } from "../components/patients/anamnesisPresets/anamnesisPresetTypes.js";
import { DEFAULT_ANAMNESIS_PROFILE } from "../components/patients/anamnesisPresets/anamnesisPresetTypes.js";
import {
	dispatchPresetSideEffects,
	applyExpressPerioPreset,
	createDefaultPerioTeeth,
} from "../components/perio/perioCatalogData.js";
import { DoctorClinicalPreferencesSection } from "../components/settings/DoctorClinicalPreferencesSection.js";
import { StaffActionJournalSection } from "../components/settings/audit/StaffActionJournalSection.js";
import { BackupSnapshotList } from "../components/settings/backupVaultModules/BackupSnapshotList.js";
import { DoctorCbctCardHeader } from "../components/settings/cbct/DoctorCbctCardHeader.js";
import { ClinicEgiszAutonomousRow } from "../components/settings/clinic/legalModules/ClinicEgiszAutonomousRow.js";
import { ClinicEgiszHeader } from "../components/settings/clinic/legalModules/ClinicEgiszHeader.js";
import { useDoctorPieceRateCalculator } from "../components/settings/owner/pieceRateModules/useDoctorPieceRateCalculator.js";
import type { PieceRatePreset } from "../components/settings/owner/pieceRateModules/pieceRateTypes.js";
import { StageFooterLabAndDiscountActions } from "../components/treatment-plans/stageFooter/StageFooterLabAndDiscountActions.js";
import type { TreatmentPlanStage } from "../components/treatment-plans/types/planStageTypes.js";
import { VisitPlanStageHandoffChips } from "../components/visit/VisitPlanStageHandoffChips.js";
import { onClinicEvent } from "../lib/clinicEventBus.js";
import type { ThemeMode } from "../lib/themeClasses.js";
import {
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS_RAW = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
const PARSED_TOKENS = parseTokensCss(TOKENS_RAW);

const CHAIRSIDE_CSS_PATH = "components/visit/chairsideStyles/chairsideObjectiveGrid.css";
const PRICES_ROWS_CSS_PATH = "components/settings/pricesTab/styles/catalogStyles/pricesServiceRows.css";
const CHAIRSIDE_CSS_AST = postcss.parse(readFileSync(path.join(WEB_SRC, CHAIRSIDE_CSS_PATH), "utf8"), {
	from: CHAIRSIDE_CSS_PATH,
});
const PRICES_ROWS_CSS_AST = postcss.parse(readFileSync(path.join(WEB_SRC, PRICES_ROWS_CSS_PATH), "utf8"), {
	from: PRICES_ROWS_CSS_PATH,
});

const UI_TSX_FILES = [
	"components/visit/VisitPlanStageHandoffChips.tsx",
	"components/treatment-plans/stageFooter/StageFooterLabAndDiscountActions.tsx",
	"components/settings/DoctorClinicalPreferencesSection.tsx",
	"components/settings/audit/StaffActionJournalSection.tsx",
	"components/settings/backupVaultModules/BackupSnapshotList.tsx",
	"components/settings/cbct/DoctorCbctCardHeader.tsx",
	"components/settings/clinic/legalModules/ClinicEgiszAutonomousRow.tsx",
	"components/settings/clinic/legalModules/ClinicEgiszHeader.tsx",
] as const;

const ALL_TS_FILES = [
	...UI_TSX_FILES,
	"components/patients/anamnesisPresets/anamnesisPresetApplier.ts",
	"components/perio/perioCatalogData.ts",
	"components/radiology/cephModal/useCephLandmarks.ts",
	"components/settings/owner/pieceRateModules/useDoctorPieceRateCalculator.ts",
] as const;

const UI_SOURCE_RECORDS = UI_TSX_FILES.map((relPath) => ({
	relPath,
	source: readFileSync(path.join(WEB_SRC, relPath), "utf8"),
}));
const ALL_SOURCE_RECORDS = ALL_TS_FILES.map((relPath) => ({
	relPath,
	source: readFileSync(path.join(WEB_SRC, relPath), "utf8"),
}));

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
const SOLID_BACKDROPS = ["--bg", "--paper", "--paper-soft", "--paper-strong", "--elev"] as const;

const RAW_TW_PALETTE_RE =
	/\b(?:bg|text|border|hover:bg|hover:border|hover:text|dark:bg|dark:text|dark:border|ring|from|to|via)-(?:emerald|rose|amber|cyan|blue|indigo|sky|teal|slate|zinc|red|green|gray|white|black)(?:-\d{2,3})?(?:\/\d+)?\b/;
const RAW_SEMANTIC_500_RE = /\b(?:emerald|rose|amber|cyan)-500\/(?:5|10|15)\b/;
const VAR_FALLBACK_RE = /var\(\s*--[\w-]+\s*,/;
const VAR_REF_RE = /var\(\s*(--[\w-]+)/g;
const RAW_HEX_RE = /#[0-9a-fA-F]{3,8}\b/;
const MISSING_YO_RE = /(?:Применен (?:пресет|шаблон)|Беслатексный|защищенный файл|Ортодонтический прием|Пресет применен к координатам|протокол ТРГ сохранен)/;
const RAW_WHITE_25_RE = /rgba\(\s*255\s*,\s*255\s*,\s*255\s*,\s*0\.25\s*\)/;
const RAW_GREEN_ALPHA_RE = /rgba\(\s*16\s*,\s*185\s*,\s*129\s*,/;
const NOOP = () => undefined;

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function resolveColor(token: string, theme: Exclude<ThemeMode, "auto">): Rgba {
	const entry = resolveToken(PARSED_TOKENS, token, theme);
	assert.ok(entry, `Missing token ${token} in ${theme}`);
	return parseColor(entry.value);
}

function scanTsStringLiterals(relPath: string, source: string, pattern: RegExp): string[] {
	const re = new RegExp(pattern.source, pattern.flags);
	const hits: string[] = [];
	const kind = relPath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
	const sf = ts.createSourceFile(relPath, source, ts.ScriptTarget.Latest, true, kind);
	const visit = (node: ts.Node): void => {
		if (
			ts.isStringLiteral(node) ||
			ts.isNoSubstitutionTemplateLiteral(node) ||
			ts.isTemplateHead(node) ||
			ts.isTemplateMiddle(node) ||
			ts.isTemplateTail(node)
		) {
			if (re.test(node.text)) {
				const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
				hits.push(`${relPath}:${line + 1} ${node.text.trim()}`);
			}
		}
		ts.forEachChild(node, visit);
	};
	visit(sf);
	return hits;
}

describe("Batch 385 — HandoffChips, StageFooter, CSS DAG, Russian yo & Top-6 settings (6G)", () => {
	it("1. TS AST: zero raw palette, zero var() fallbacks, zero raw hex in UI files, zero missing yo/typos, resolved tokens", () => {
		const violations: string[] = [];
		const unresolved: string[] = [];

		for (const { relPath, source } of UI_SOURCE_RECORDS) {
			violations.push(...scanTsStringLiterals(relPath, source, RAW_TW_PALETTE_RE));
			violations.push(...scanTsStringLiterals(relPath, source, RAW_SEMANTIC_500_RE));
			violations.push(...scanTsStringLiterals(relPath, source, VAR_FALLBACK_RE));
			violations.push(...scanTsStringLiterals(relPath, source, RAW_HEX_RE));
			violations.push(...scanTsStringLiterals(relPath, source, RAW_WHITE_25_RE));
			violations.push(...scanTsStringLiterals(relPath, source, RAW_GREEN_ALPHA_RE));
			// Ensure no comment/code dev-jargon "1 клик" leaked in DoctorClinicalPreferencesSection
			if (source.includes("1 клик")) {
				violations.push(`${relPath}: forbidden "1 клик"`);
			}

			for (const literal of scanTsStringLiterals(relPath, source, VAR_REF_RE)) {
				for (const m of literal.matchAll(VAR_REF_RE)) {
					const tok = m[1];
					if (!tok) continue;
					if (!resolveToken(PARSED_TOKENS, tok, null)) {
						unresolved.push(`${relPath} ${tok} (:root)`);
					}
					for (const theme of ALL_11_THEMES) {
						if (!resolveToken(PARSED_TOKENS, tok, theme)) {
							unresolved.push(`${relPath} ${tok} (${theme})`);
						}
					}
				}
			}
		}

		for (const { relPath, source } of ALL_SOURCE_RECORDS) {
			violations.push(...scanTsStringLiterals(relPath, source, MISSING_YO_RE));
		}

		// Touch threshold discipline: sm: must not shrink buttons below 44px on 640-767px phones
		const cbctSrc = UI_SOURCE_RECORDS.find((r) => r.relPath.endsWith("DoctorCbctCardHeader.tsx"))?.source ?? "";
		const auditSrc = UI_SOURCE_RECORDS.find((r) => r.relPath.endsWith("StaffActionJournalSection.tsx"))?.source ?? "";
		assert.equal(cbctSrc.includes("sm:h-9"), false, "DoctorCbctCardHeader must use max-md:, not sm:h-9");
		assert.equal(auditSrc.includes("sm:min-h-0"), false, "StaffActionJournalSection must use max-md:, not sm:min-h-0");

		assert.deepEqual(violations, [], `TS AST violations:\n${violations.join("\n")}`);
		assert.deepEqual(unresolved, [], `Unresolved CSS tokens:\n${unresolved.join("\n")}`);

		// Negative controls proving AST detectors fire immediately
		assert.equal(scanTsStringLiterals("neg.tsx", 'const c = "bg-emerald-500/10 text-emerald-600";', RAW_TW_PALETTE_RE).length, 1);
		assert.equal(scanTsStringLiterals("neg.tsx", 'const c = "text-[#115e59]";', RAW_HEX_RE).length, 1);
		assert.equal(scanTsStringLiterals("neg.tsx", 'const c = "var(--muted,#64748b)";', VAR_FALLBACK_RE).length, 1);
		assert.equal(scanTsStringLiterals("neg.tsx", 'const c = "rgba(255,255,255,0.25)";', RAW_WHITE_25_RE).length, 1);
		assert.equal(scanTsStringLiterals("neg.ts", 'const m = "Применен пресет: Тест";', MISSING_YO_RE).length, 1);
		assert.equal(scanTsStringLiterals("neg.ts", 'const m = "Беслатексный режим";', MISSING_YO_RE).length, 1);
		assert.equal(scanTsStringLiterals("ok.tsx", '// bg-rose-500/10\nconst c = "bg-[var(--bad-bg)]";', RAW_TW_PALETTE_RE).length, 0);
	});

	it("2. PostCSS AST: chairsideObjectiveGrid.css pure tokens & pricesServiceRows.css @layer components", () => {
		const cssViolations: string[] = [];
		let teethNormBg = "";
		let teethNormBorder = "";
		let teethNormColor = "";

		CHAIRSIDE_CSS_AST.walkRules((rule) => {
			rule.walkDecls((decl) => {
				const prop = decl.prop.toLowerCase();
				const val = decl.value.trim();
				if (/#(?:10b981|047857)\b/i.test(val)) {
					cssViolations.push(`${CHAIRSIDE_CSS_PATH}:${decl.source?.start?.line ?? 0} raw hex ${prop}: ${val}`);
				}
				if (VAR_FALLBACK_RE.test(val)) {
					cssViolations.push(`${CHAIRSIDE_CSS_PATH}:${decl.source?.start?.line ?? 0} fallback ${prop}: ${val}`);
				}
				if (rule.selector.trim() === ".mobile-chairside-teeth-norm-action") {
					if (prop === "background") teethNormBg = val;
					if (prop === "border") teethNormBorder = val;
					if (prop === "color") teethNormColor = val;
				}
				if (
					rule.selector.includes(".dark .mobile-chairside-norm-btn.is-applied") ||
					rule.selector.includes(".dark .mobile-chairside-teeth-norm-action")
				) {
					if (prop === "background" && val !== "var(--ok-bg)") {
						cssViolations.push(`${CHAIRSIDE_CSS_PATH} dark ${prop} expected var(--ok-bg), got ${val}`);
					}
					if (prop === "color" && val !== "var(--ok-fg)") {
						cssViolations.push(`${CHAIRSIDE_CSS_PATH} dark ${prop} expected var(--ok-fg), got ${val}`);
					}
				}
			});
		});

		assert.equal(teethNormBg, "var(--ok-bg)");
		assert.equal(teethNormBorder, "1px solid var(--ok-border)");
		assert.equal(teethNormColor, "var(--ok-fg)");

		const layeredBadgeSelectors: string[] = [];
		const unlayeredBadgeSelectors: string[] = [];
		let badgeTaxBg = "";
		let badgeTaxColor = "";
		let badgeInactiveBg = "";
		let badgeInactiveColor = "";

		PRICES_ROWS_CSS_AST.walkDecls((decl) => {
			if (VAR_FALLBACK_RE.test(decl.value)) {
				cssViolations.push(`${PRICES_ROWS_CSS_PATH}:${decl.source?.start?.line ?? 0} fallback ${decl.prop}: ${decl.value}`);
			}
		});
		PRICES_ROWS_CSS_AST.walkRules((rule) => {
			const sel = rule.selector.trim();
			if (sel.includes(".catalog-item-badges")) {
				const parent = rule.parent;
				const inComponentsLayer =
					parent !== undefined &&
					parent.type === "atrule" &&
					parent.name === "layer" &&
					parent.params.trim() === "components";
				if (inComponentsLayer) layeredBadgeSelectors.push(sel);
				else unlayeredBadgeSelectors.push(sel);

				rule.walkDecls((decl) => {
					if (sel === ".catalog-item-badges .badge-tax") {
						if (decl.prop === "background") badgeTaxBg = decl.value.trim();
						if (decl.prop === "color") badgeTaxColor = decl.value.trim();
					}
					if (sel === ".catalog-item-badges .badge-inactive") {
						if (decl.prop === "background") badgeInactiveBg = decl.value.trim();
						if (decl.prop === "color") badgeInactiveColor = decl.value.trim();
					}
				});
			}
		});

		assert.deepEqual(unlayeredBadgeSelectors, [], "No .catalog-item-badges rule may stay unlayered");
		assert.deepEqual(layeredBadgeSelectors, [
			".catalog-item-badges",
			".catalog-item-badges span",
			".catalog-item-badges .badge-tax",
			".catalog-item-badges .badge-inactive",
		]);
		assert.equal(badgeTaxBg, "var(--ok-bg)");
		assert.equal(badgeTaxColor, "var(--ok-fg)");
		assert.equal(badgeInactiveBg, "var(--bad-bg)");
		assert.equal(badgeInactiveColor, "var(--bad-fg)");
		assert.deepEqual(cssViolations, [], `CSS AST violations:\n${cssViolations.join("\n")}`);
	});

	it("3. Live SSR: VisitPlanStageHandoffChips & StageFooterLabAndDiscountActions emit WCAG semantic tokens", () => {
		const chipsHtml = renderToStaticMarkup(
			React.createElement(VisitPlanStageHandoffChips, {
				stages: [
					{
						stageNumber: 1,
						stageTitle: "Гигиена",
						items: [{ id: "1", name: "Чистка", price: 5000 }],
						totalPriceRub: 5000,
						isCurrentTarget: true,
						isCompleted: true,
					},
					{
						stageNumber: 2,
						stageTitle: "Ортопедия",
						items: [{ id: "2", name: "Коронка", price: 25000 }],
						totalPriceRub: 25000,
						isCurrentTarget: true,
						isCompleted: true,
					},
				],
				allPlanItemsCount: 2,
				selectedStageKey: 1,
				onSelectStageKey: NOOP,
			}),
		);
		assert.equal(RAW_TW_PALETTE_RE.test(chipsHtml), false);
		assert.equal(RAW_WHITE_25_RE.test(chipsHtml), false);
		assert.equal(VAR_FALLBACK_RE.test(chipsHtml), false);
		assert.ok(chipsHtml.includes("flex-wrap"), "Chips selector must wrap on 390px instead of causing x-scroll");
		assert.ok(chipsHtml.includes("text-[var(--muted)]"));
		assert.ok(chipsHtml.includes("text-[var(--primary-fg)]"));
		assert.ok(chipsHtml.includes("text-[var(--ok-fg)]"));
		assert.ok(chipsHtml.includes("background-color:var(--primary-strong)"));
		assert.ok(chipsHtml.includes("background-color:var(--teal-surface)"));
		const layersSvg = /<svg[^>]*>/.exec(chipsHtml)?.[0] ?? "";
		assert.ok(layersSvg.includes("text-current") && layersSvg.includes("shrink-0"));

		const stage: TreatmentPlanStage = {
			id: "stg-385",
			stageNumber: 2,
			stageKind: "stage_2_therapy",
			title: "Терапия",
			subtitle: "Реставрация",
			clinicalGoal: "Санация",
			items: [],
			totalRub: 18000,
			totalKopecks: toExactKopecks(1800000),
			estimatedVisits: 2,
			estimatedWeeks: 2,
		};
		const footerHtml = renderToStaticMarkup(
			React.createElement(StageFooterLabAndDiscountActions, {
				stage,
				flags: {
					isLabOrderEligible: false,
					isAction1Start: false,
					isAction1WriteOff: false,
					isAction2Estimate: false,
					isAction2Pay: false,
					isAction2WriteOff: false,
					showWriteOffInMenu: false,
					showPayInMenu: false,
					showEstimateInMenu: false,
					hasSecondaryActions: true,
				},
				onClose: NOOP,
				onApplyStageDiscount: NOOP,
				onOpenInstallment: NOOP,
				onDeleteStage: NOOP,
			}),
		);
		assert.equal(RAW_TW_PALETTE_RE.test(footerHtml), false);
		assert.equal(VAR_FALLBACK_RE.test(footerHtml), false);
		assert.ok(footerHtml.includes("!text-[var(--ok-fg)] hover:!bg-[var(--ok-bg)]"));
		assert.ok(footerHtml.includes("!text-[var(--bad-fg)] hover:!bg-[var(--bad-bg)]"));
		assert.ok(footerHtml.includes("border-[var(--line)]"));
		const instBlock = /data-testid="stage-2-installment-btn"[\s\S]*?<\/button>/.exec(footerHtml)?.[0] ?? "";
		const delBlock = /data-testid="stage-2-delete-btn"[\s\S]*?<\/button>/.exec(footerHtml)?.[0] ?? "";
		assert.ok(instBlock.includes("text-current") && instBlock.includes("shrink-0"));
		assert.ok(delBlock.includes("text-current") && delBlock.includes("shrink-0"));
	});

	it("4. Live behavioral execution: all 10 anamnesis presets, perio toast & piece-rate hook emit Russian yo", () => {
		const presetTypes: readonly AnamnesisPresetType[] = [
			"clean",
			"cardio",
			"anticoag",
			"bisphosphonate",
			"pregnant_2",
			"diabetes",
			"allergy_articaine",
			"allergy_penicillin",
			"allergy_nsaid",
			"allergy_latex",
		];
		for (const presetType of presetTypes) {
			const res = applyAnamnesisPreset(DEFAULT_ANAMNESIS_PROFILE, presetType);
			assert.equal(
				res.toastMessage.includes("Применён"),
				true,
				`${presetType} expected Применён, got: ${res.toastMessage}`,
			);
			assert.equal(MISSING_YO_RE.test(res.toastMessage), false, `${presetType}: ${res.toastMessage}`);
			if (presetType === "anticoag") {
				assert.ok(res.toastMessage.includes("Приём антикоагулянтов"));
			}
			if (presetType === "allergy_latex") {
				assert.ok(res.toastMessage.includes("Безлатексный режим"));
			}
		}

		const toasts: string[] = [];
		const unsub = onClinicEvent("toast:show", (detail) => {
			if (detail && typeof detail === "object" && "text" in detail && typeof detail.text === "string") {
				toasts.push(detail.text);
			}
		});
		try {
			const perioResult = applyExpressPerioPreset(createDefaultPerioTeeth(2), "perio_norm_express");
			dispatchPresetSideEffects(perioResult);
			assert.ok(
				toasts.some((t) => t.startsWith("Применён пресет:")),
				`Expected perio toast with Применён пресет, got: ${toasts.join(" | ")}`,
			);

			let capturedApply: ((preset: PieceRatePreset) => void) | null = null;
			function Harness() {
				const calc = useDoctorPieceRateCalculator();
				capturedApply = calc.handleApplyPreset;
				return null;
			}
			renderToStaticMarkup(React.createElement(Harness));
			assert.ok(capturedApply !== null, "Expected piece-rate hook handleApplyPreset");
			const samplePreset: PieceRatePreset = {
				id: "test_preset",
				title: "Тестовый",
				subtitle: "Сценарий",
				therapyRatePct: 25,
				orthopedicsRatePct: 20,
				surgeryRatePct: 25,
				hygieneRatePct: 30,
				labDeductionPct: 100,
				materialDeductionPct: 0,
				baseShiftSalaryRub: 0,
				sampleTherapyRub: 100000,
				sampleOrthopedicsRub: 0,
				sampleSurgeryRub: 0,
				sampleHygieneRub: 0,
				sampleLabRub: 0,
				sampleMaterialRub: 0,
			};
			(capturedApply as (preset: PieceRatePreset) => void)(samplePreset);
			assert.ok(
				toasts.some((t) => t === "Применён пресет: «Тестовый»"),
				`Expected piece-rate toast with Применён пресет, got: ${toasts.join(" | ")}`,
			);
		} finally {
			unsub();
		}
	});

	it("5. Live SSR: Top-6 settings/ components emit semantic tokens, currentColor icons & max-md 44px", () => {
		const prefsHtml = renderToStaticMarkup(React.createElement(DoctorClinicalPreferencesSection, {}));
		assert.equal(RAW_SEMANTIC_500_RE.test(prefsHtml), false);
		assert.ok(prefsHtml.includes("bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-border)]"));
		const prefsShieldSvg = prefsHtml.includes("Автосохранение включено")
			? /<svg[^>]*>/.exec(prefsHtml.slice(0, prefsHtml.indexOf("Автосохранение включено")).slice(-600))?.[0] ?? ""
			: "";
		assert.ok(
			prefsShieldSvg.includes("text-current") && prefsShieldSvg.includes("shrink-0"),
			`Expected ShieldCheck svg with text-current shrink-0, got: ${prefsShieldSvg}`,
		);

		const journalHtml = renderToStaticMarkup(
			React.createElement(StaffActionJournalSection, {
				visibility: { role: "owner", clinicMode: "small_clinic", isSoloDoctor: false },
			}),
		);
		assert.equal(RAW_SEMANTIC_500_RE.test(journalHtml), false);
		assert.equal(journalHtml.includes("sm:min-h-0"), false);

		const backupHtml = renderToStaticMarkup(
			React.createElement(BackupSnapshotList, {
				vaultSnapshots: [
					{
						id: "manual-1",
						timestamp: "2026-12-31T08:00:00.000Z",
						timestampMs: 1798704000000,
						filename: "manual.dentalbackup",
						sizeBytes: 10240,
						itemsCount: { mutations: 0, drafts: 0, clinicalCache: 1, patients: 2 },
						payloadSha256: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
						autoSnapshot: false,
					},
				],
				serverBackupsError: "Сервер недоступен",
				handleRestoreSnapshot: NOOP,
				handleDeleteSnapshot: NOOP,
				onRefreshServerBackups: NOOP,
			}),
		);
		assert.equal(RAW_SEMANTIC_500_RE.test(backupHtml), false);
		assert.equal(RAW_GREEN_ALPHA_RE.test(backupHtml), false);
		assert.equal(VAR_FALLBACK_RE.test(backupHtml), false);
		assert.ok(backupHtml.includes("background:var(--ok-bg)"));
		assert.ok(backupHtml.includes("border-[var(--bad-line)] bg-[var(--bad-bg)]"));
		assert.ok(backupHtml.includes("text-[var(--bad-fg)]"));
		assert.ok(backupHtml.includes("защищённый файл .dentalbackup"));

		const cbctCanonHtml = renderToStaticMarkup(
			React.createElement(DoctorCbctCardHeader, { isCanonical: true, onReset: NOOP, onOpenTuner: NOOP }),
		);
		const cbctCustomHtml = renderToStaticMarkup(
			React.createElement(DoctorCbctCardHeader, { isCanonical: false, onReset: NOOP, onOpenTuner: NOOP }),
		);
		assert.equal(RAW_SEMANTIC_500_RE.test(cbctCustomHtml), false);
		assert.equal(cbctCanonHtml.includes("#115e59"), false);
		assert.ok(cbctCanonHtml.includes("bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-border)]"));
		assert.ok(cbctCustomHtml.includes("bg-[var(--teal-soft)] text-[var(--primary-text)] border border-[var(--teal-border)]"));
		assert.ok(cbctCustomHtml.includes("h-9 min-h-[36px] max-md:h-11 max-md:min-h-[44px]"));
		assert.equal(cbctCustomHtml.includes("sm:h-9"), false);

		const egiszAutoHtml = renderToStaticMarkup(
			React.createElement(ClinicEgiszAutonomousRow, {
				isAutonomousMode: true,
				updateClinicProfileDraft: NOOP,
			}),
		);
		assert.equal(RAW_SEMANTIC_500_RE.test(egiszAutoHtml), false);
		assert.ok(egiszAutoHtml.includes("bg-[var(--ok-bg)] border border-[var(--ok-border)]"));
		const egiszBannerSvg = /data-testid="egisz-autonomous-banner"[\s\S]*?<svg[^>]*>/.exec(egiszAutoHtml)?.[0] ?? "";
		assert.ok(egiszBannerSvg.includes("text-current") && egiszBannerSvg.includes("shrink-0"));

		const egiszHeaderHtml = renderToStaticMarkup(
			React.createElement(ClinicEgiszHeader, {
				isEgiszEnabled: true,
				isAutonomousMode: true,
				updateClinicProfileDraft: NOOP,
			}),
		);
		assert.equal(RAW_SEMANTIC_500_RE.test(egiszHeaderHtml), false);
		assert.ok(egiszHeaderHtml.includes("bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-border)]"));
		const egiszBadgeSvg = /data-testid="badge-egisz-autonomous"[\s\S]*?<svg[^>]*>/.exec(egiszHeaderHtml)?.[0] ?? "";
		assert.ok(egiszBadgeSvg.includes("text-current") && egiszBadgeSvg.includes("shrink-0"));
	});

	it("6. WCAG 2.1 AA >= 4.5:1 holds across ALL 11 themes × 5 backdrops with negative proofs", () => {
		const pairs: ReadonlyArray<readonly [string, string]> = [
			["--muted", "--teal-surface"],
			["--muted", "--paper"],
			["--muted", "--paper-soft"],
			["--muted-dark", "--background"],
			["--primary-text", "--teal-surface"],
			["--primary-text", "--teal-soft"],
			["--primary-text", "--primary-soft"],
			["--primary-fg", "--primary"],
			["--primary-fg", "--primary-strong"],
			["--ok-fg", "--ok-bg"],
			["--ok-fg", "--paper"],
			["--ok-fg", "--paper-soft"],
			["--warn-fg", "--warn-bg"],
			["--bad-fg", "--bad-bg"],
			["--ink", "--ok-bg"],
			["--ink", "--warn-bg"],
			["--ink", "--bad-bg"],
		];
		const failures: string[] = [];
		const ALL_12_THEMES: ReadonlyArray<Exclude<ThemeMode, "auto"> | null> = [null, ...ALL_11_THEMES];

		for (const theme of ALL_12_THEMES) {
			const themeLabel = theme ?? ":root";
			for (const backdropTok of SOLID_BACKDROPS) {
				const backdropEntry = resolveToken(PARSED_TOKENS, backdropTok, theme);
				assert.ok(backdropEntry, `Missing backdrop ${backdropTok} in ${themeLabel}`);
				const backdrop = parseColor(backdropEntry.value);
				for (const [fgTok, bgTok] of pairs) {
					const bgEntry = resolveToken(PARSED_TOKENS, bgTok, theme);
					assert.ok(bgEntry, `Missing bg ${bgTok} in ${themeLabel}`);
					const rawBg = parseColor(bgEntry.value);
					const bg = rawBg[3] < 1 ? alphaOver(rawBg, backdrop) : rawBg;
					const fgEntry = resolveToken(PARSED_TOKENS, fgTok, theme);
					assert.ok(fgEntry, `Missing fg ${fgTok} in ${themeLabel}`);
					const rawFg = parseColor(fgEntry.value);
					const fg = rawFg[3] < 1 ? alphaOver(rawFg, bg) : rawFg;
					const ratio = contrastRatio(fg, bg);
					if (ratio < 4.5) {
						failures.push(`${themeLabel}/${backdropTok} ${fgTok} on ${bgTok}: ${ratio.toFixed(2)}:1`);
					}
				}
			}
		}
		assert.deepEqual(failures, [], `WCAG 2.1 AA failures:\n${failures.join("\n")}`);

		// Negative proofs: prove why each Batch 385 fix was mandatory
		const lightPrimary = resolveColor("--primary", "light");
		const whitePillOnPrimary = alphaOver([255, 255, 255, 0.25], lightPrimary);
		assert.ok(contrastRatio([255, 255, 255, 1], whitePillOnPrimary) < 4.5, "Old white/25% pill fails AA (3.37:1)");
		assert.ok(contrastRatio(parseColor("#047857"), resolveColor("--paper", "dark")) < 4.5, "Old #047857 fails dark AA");
		const sakTealSurf = alphaOver(resolveColor("--teal-surface", "sakura"), resolveColor("--paper-soft", "sakura"));
		assert.ok(contrastRatio(resolveColor("--ok-fg", "sakura"), sakTealSurf) < 4.5, "Unbacked --ok-fg on --teal-surface fails sakura AA (4.10:1)");
		const emTealSurf = alphaOver(resolveColor("--teal-surface", "emerald"), resolveColor("--paper-strong", "emerald"));
		const emOkUnbacked = alphaOver(resolveColor("--ok-bg", "emerald"), emTealSurf);
		assert.ok(contrastRatio(resolveColor("--ok-fg", "emerald"), emOkUnbacked) < 4.5, "Unbacked --ok-bg inside --teal-surface fails emerald AA (4.12:1)");
	});
});

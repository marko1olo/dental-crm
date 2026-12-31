/**
 * apps/web/src/tests/batch413HygieneZeroAndFormulaLabels6G.test.tsx
 *
 * Batch413 Red Team 6G suite:
 * 1. useHygieneCalculations starts unmeasured for all 4 indices (no phantom norm on Day 1),
 *    computes partial entries honestly without diluting across unmeasured teeth/surfaces,
 *    and sets norm only when handleSetIdeal* is called explicitly.
 * 2. HygieneIndicesPanel, HygieneOhisTab, HygieneFedorovTab, HygienePmaTab, HygieneSilnessLoeTab
 *    show "не измерено" and zero aria-pressed="true" score buttons on empty Day-1 state.
 * 3. odontogramModuleConstants TOOTH_STATE_ACTIONS & formulaConstants STAMP_OPTIONS have zero
 *    duplicate parenthetical codes ((0), (R)); Planned_Crown is present with 12-theme AA tokens.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { HygieneIndicesPanel } from "../components/hygiene/HygieneIndicesPanel.js";
import { HygieneOhisTab } from "../components/hygiene/HygieneOhisTab.js";
import {
	HygieneFedorovTab,
	HygienePmaTab,
} from "../components/hygiene/HygienePediatricAndPmaTabs.js";
import { HygieneSilnessLoeTab } from "../components/hygiene/HygieneSilnessLoeTab.js";
import { useHygieneCalculations } from "../components/hygiene/useHygieneCalculations.js";
import { TOOTH_STATE_ACTIONS } from "../components/odontogram/odontogramModuleConstants.js";
import { STAMP_OPTIONS } from "../components/patients/formula/formulaConstants.js";
import {
	collectWcagFailures,
	parseTokensCss,
} from "./helpers/cssTokenContrast.js";
import { createHookRunner } from "./helpers/reactHookTestRunner.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PARSED_TOKENS = parseTokensCss(
	readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8"),
);

const ALL_12_THEMES: readonly (string | null)[] = [
	null,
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

const noop = () => {};

function extractParenCode(label: string): string | null {
	const matches = [...label.matchAll(/\(([^)]+)\)/g)];
	return matches.length > 0 ? (matches[matches.length - 1]?.[1] ?? null) : null;
}

describe("Batch413 — Hygiene Day-1 Unmeasured State & Formula Label Disambiguation (6G)", () => {
	it("1. useHygieneCalculations initializes all 4 indices as unmeasured and sets norm only via handleSetIdeal*", () => {
		const runner = createHookRunner(() => useHygieneCalculations());
		let calc = runner.render(undefined);

		assert.equal(calc.ohisResult.isMeasured, false);
		assert.equal(calc.ohisResult.score, null);
		assert.equal(calc.ohisResult.debris, null);
		assert.equal(calc.ohisResult.calculus, null);
		assert.equal(calc.ohisResult.label, "Не измерено");

		assert.equal(calc.fedorovResult.isMeasured, false);
		assert.equal(calc.fedorovResult.score, null);
		assert.equal(calc.fedorovResult.ratingText, "Не измерено");

		assert.equal(calc.pmaResult.isMeasured, false);
		assert.equal(calc.pmaResult.pmaPercent, null);
		assert.equal(calc.pmaResult.ratingText, "Не измерено");

		assert.equal(calc.silnessResult.isMeasured, false);
		assert.equal(calc.silnessResult.score, null);
		assert.equal(calc.silnessResult.ratingText, "Не измерено");
		assert.equal(calc.silnessResult.ratingText.includes("Отличная гигиена"), false);

		// Partial measurement must NOT dilute across unmeasured teeth/surfaces
		calc.setOhisTeeth({ 16: { debris: 2, calculus: 1 } });
		calc.setSilnessScores({ 16: { vestibular: 2 } });
		calc = runner.rerender();
		assert.equal(calc.ohisResult.isMeasured, true);
		assert.equal(calc.ohisResult.debris, 2);
		assert.equal(calc.ohisResult.calculus, 1);
		assert.equal(calc.ohisResult.score, 3);
		assert.equal(calc.silnessResult.isMeasured, true);
		assert.equal(calc.silnessResult.score, 2);

		// Explicit handleSetIdeal* sets healthy norms
		calc.handleSetIdealOhis();
		calc.handleSetIdealFedorov();
		calc.handleSetIdealPma();
		calc.handleSetIdealSilness();
		calc = runner.rerender();

		assert.equal(calc.ohisResult.isMeasured, true);
		assert.equal(calc.ohisResult.score, 0);
		assert.equal(calc.ohisResult.label, "Идеальная (0.0)");

		assert.equal(calc.fedorovResult.isMeasured, true);
		assert.equal(calc.fedorovResult.score, 1);

		assert.equal(calc.pmaResult.isMeasured, true);
		assert.equal(calc.pmaResult.pmaPercent, 0);

		assert.equal(calc.silnessResult.isMeasured, true);
		assert.equal(calc.silnessResult.score, 0);
		assert.equal(calc.silnessResult.ratingText, "Отличная гигиена (налет отсутствует)");
		runner.unmount();
	});

	it("2. Hygiene UI consumers show honest unmeasured state with zero pre-pressed score buttons on empty Day-1", () => {
		const panelHtml = renderToStaticMarkup(<HygieneIndicesPanel />);
		assert.ok(panelHtml.includes("OHI-S: не измерено"));
		assert.equal(panelHtml.includes("Отличная гигиена (налет отсутствует)"), false);
		assert.equal(panelHtml.includes("OHI-S = 0.0"), false);
		assert.equal(panelHtml.includes('aria-pressed="true"'), false);

		const ohisEmpty = renderToStaticMarkup(
			<HygieneOhisTab
				ohisTeeth={{}}
				ohisResult={{
					score: null,
					debris: null,
					calculus: null,
					label: "Не измерено",
					badgeClass: "bg-[var(--paper-soft)] text-[var(--ink-muted)] border-[var(--line)]",
				}}
				onSetIdealOhis={noop}
				onUpdateTooth={noop}
			/>,
		);
		assert.ok(ohisEmpty.includes("OHI-S: не измерено"));
		assert.equal(ohisEmpty.includes('aria-pressed="true"'), false);

		const fedorovEmpty = renderToStaticMarkup(
			<HygieneFedorovTab
				fedorovScores={{}}
				fedorovResult={{ score: null, ratingText: "Не измерено" }}
				onSetIdealFedorov={noop}
				onUpdateTooth={noop}
			/>,
		);
		assert.ok(fedorovEmpty.includes("Kср: не измерено"));

		const pmaEmpty = renderToStaticMarkup(
			<HygienePmaTab
				pmaScores={{}}
				pmaResult={{ pmaPercent: null, isHealthy: false, ratingText: "Не измерено" }}
				onSetIdealPma={noop}
				onUpdateTooth={noop}
			/>,
		);
		assert.ok(pmaEmpty.includes("PMA: не измерено"));
		const pmaBadgeMatch = /<span class="text-\[11px\] px-2 py-0\.5 rounded-full font-bold border ([^"]*)">Не измерено<\/span>/.exec(pmaEmpty);
		assert.ok(pmaBadgeMatch, "PMA unmeasured badge must render");
		assert.equal(pmaBadgeMatch[1]?.includes("text-[var(--danger)]"), false);
		assert.equal(pmaBadgeMatch[1]?.includes("text-[var(--success)]"), false);
		assert.equal(pmaEmpty.includes('aria-pressed="true"'), false);

		const silnessEmpty = renderToStaticMarkup(
			<HygieneSilnessLoeTab
				silnessScores={{}}
				silnessResult={{
					score: null,
					ratingText: "Не измерено",
					badgeClass: "bg-[var(--paper-soft)] text-[var(--ink-muted)] border-[var(--line)]",
				}}
				onSetIdealSilness={noop}
				onUpdateSurface={noop}
			/>,
		);
		assert.ok(silnessEmpty.includes("Silness-Löe: не измерено"));
		assert.ok(silnessEmpty.includes("Ср: —"));
		assert.equal(silnessEmpty.includes("Отличная гигиена"), false);
		assert.equal(silnessEmpty.includes('aria-pressed="true"'), false);
	});

	it("3. TOOTH_STATE_ACTIONS & STAMP_OPTIONS eliminate (0)/(R) collisions and include Planned_Crown with 12-theme AA tokens", () => {
		const healthy = TOOTH_STATE_ACTIONS.find((a) => a.state === "Healthy");
		const missing = TOOTH_STATE_ACTIONS.find((a) => a.state === "Missing");
		const root = TOOTH_STATE_ACTIONS.find((a) => a.state === "Root");
		const plannedCrown = TOOTH_STATE_ACTIONS.find((a) => a.state === "Planned_Crown");
		const crown = TOOTH_STATE_ACTIONS.find((a) => a.state === "Crown");

		assert.equal(healthy?.label, "Здоров (Зд)");
		assert.equal(missing?.label, "Отсутствует (0)");
		assert.equal(root?.label, "Корень (R)");
		assert.equal(plannedCrown?.label, "Коронка в плане (Кп)");
		assert.ok(plannedCrown && crown && plannedCrown.className !== crown.className);
		assert.ok(plannedCrown?.className.includes("bg-[var(--teal-surface)]"));
		assert.ok(plannedCrown?.className.includes("text-[var(--primary-text)]"));
		assert.ok(plannedCrown?.className.includes("border-dashed"));
		assert.equal(
			/\b(?:rose|blue|amber|slate|indigo|sky|purple|emerald|cyan)-\d{2,3}\b/.test(plannedCrown?.className ?? ""),
			false,
		);

		const actionCodes = TOOTH_STATE_ACTIONS.map((a) => extractParenCode(a.label)).filter(
			(c): c is string => c !== null,
		);
		assert.equal(
			new Set(actionCodes).size,
			actionCodes.length,
			`Duplicate codes in TOOTH_STATE_ACTIONS: ${actionCodes.join(", ")}`,
		);

		const formulaMissing = STAMP_OPTIONS.find((s) => s.state === "Missing");
		assert.equal(formulaMissing?.label, "Удалён (0)");
		assert.equal(formulaMissing?.label.includes("(R)"), false);

		const formulaCodes = STAMP_OPTIONS.map((s) => extractParenCode(s.label)).filter(
			(c): c is string => c !== null,
		);
		assert.equal(
			new Set(formulaCodes).size,
			formulaCodes.length,
			`Duplicate codes in STAMP_OPTIONS: ${formulaCodes.join(", ")}`,
		);

		for (const theme of ALL_12_THEMES) {
			const failures = collectWcagFailures(
				PARSED_TOKENS,
				theme,
				[["--primary-text", "--teal-surface"]],
				["--paper", "--paper-soft", "--paper-strong"],
			);
			assert.deepEqual(
				failures,
				[],
				`Planned_Crown tokens failed WCAG AA in ${theme ?? ":root"}: ${failures.join("; ")}`,
			);
		}
	});
});

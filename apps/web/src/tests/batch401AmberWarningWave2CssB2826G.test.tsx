/**
 * batch401AmberWarningWave2CssB2826G.test.tsx
 *
 * PostCSS AST + live SSR + 24-scope (12 theme + 12 Darkroom overlay) WCAG 2.1 AA verification
 * for Batch 401:
 * 1. Wave #2 elimination of `bg-amber-600`, `bg-amber-700`, `bg-[var(--warning)]`, and white-on-warning/danger
 *    across 10 clinical/radiology/sync/visit/pipeline TSX components.
 * 2. CSS fixes in `bookingDoctorBadges.css` (+ `BookingDoctorCard` `fill="currentColor"`) and
 *    `inventoryCategoryBar.css` (`--primary-strong` / `--primary-fg` / `opacity: 1`).
 * 3. Honest hook check confirming `useHygieneCalculations` emits `--warn-bg`/`--warn-fg` and
 *    `--bad-bg`/`--bad-fg` matching updated `batch282CssStatusFallbacksWave2A6G.test.ts`.
 * 4. Negative proofs verifying old defect combinations genuinely fail WCAG 2.1 AA (<4.5:1).
 *
 * NOTE: `readFileSync` is executed strictly at module scope (zero calls inside `it(...)`).
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { createDefaultPerioTeeth } from "@dental/shared";
import postcss, { type Root } from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BookingDoctorCard } from "../components/booking/BookingDoctorCard";
import { useHygieneCalculations } from "../components/hygiene/useHygieneCalculations";
import { PatientAnonymousIntakeCard } from "../components/patients/patientCreation/PatientAnonymousIntakeCard";
import { PendingCashierOrdersSection } from "../components/payroll/PendingCashierOrdersSection";
import { PerioDetailedProbeSection } from "../components/perio/PerioDetailedProbeSection";
import { CbctNerveTracingHud } from "../components/radiology/CbctNerveTracingHud";
import { RadiologyArchiveFilters } from "../components/radiology/archive/modules/RadiologyArchiveFilters";
import { CbctTools3DMenu } from "../components/radiology/mpr/CbctTools3DMenu";
import { CbctFullArchToothMapPanel } from "../components/radiology/mpr/toothArch/CbctFullArchToothMapPanel";
import type { FullArchToothEntry } from "../components/radiology/mpr/toothArch/archToothSdfEnsemble";
import { LanCitoEmergencyBanner } from "../components/sync/LanCitoEmergencyBanner";
import { VisitEmkCompletionSection } from "../components/visit/emkTab/VisitEmkCompletionSection";
import { TreatmentPipelineHeader } from "../pages/coordinator/pipeline/TreatmentPipelineHeader";
import {
	contrastRatio,
	parseColor,
	parseTokensCss,
	type Rgba,
} from "./helpers/cssTokenContrast";
import { createHookRunner } from "./helpers/reactHookTestRunner";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS_RAW = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
const MOBILE_RAD_RAW = readFileSync(
	path.join(WEB_SRC, "components/radiology/mobileRadiology.css"),
	"utf8",
);
const BOOKING_BADGES_CSS = postcss.parse(
	readFileSync(path.join(WEB_SRC, "components/booking/styles/bookingDoctorBadges.css"), "utf8"),
	{ from: "components/booking/styles/bookingDoctorBadges.css" },
);
const INVENTORY_BAR_CSS = postcss.parse(
	readFileSync(path.join(WEB_SRC, "components/inventory/styles/inventoryCategoryBar.css"), "utf8"),
	{ from: "components/inventory/styles/inventoryCategoryBar.css" },
);
const PARSED_TOKENS = parseTokensCss(TOKENS_RAW);

const NOOP = () => {};
const ASYNC_NOOP = async () => {};

function extractDarkroomVars(cssText: string): Record<string, string> {
	const root = postcss.parse(cssText);
	const vars: Record<string, string> = {};
	root.walkRules((rule) => {
		if (!rule.selector.includes('[data-radiology-darkroom="true"]')) return;
		rule.walkDecls((decl) => {
			if (decl.prop.startsWith("--")) {
				vars[decl.prop.trim()] = decl.value.trim();
			}
		});
	});
	return vars;
}

const DARKROOM_VARS = extractDarkroomVars(MOBILE_RAD_RAW);

const THEME_NAMES: readonly (string | null)[] = [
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

interface ScopeTable {
	readonly name: string;
	readonly vars: Readonly<Record<string, string>>;
}

function buildScopeVars(theme: string | null): Record<string, string> {
	const out: Record<string, string> = {};
	for (const [k, v] of Object.entries(PARSED_TOKENS.rootVars)) out[k] = v.value;
	if (theme !== null) {
		const themeTable = PARSED_TOKENS.themeVars[theme];
		if (themeTable) {
			for (const [k, v] of Object.entries(themeTable)) out[k] = v.value;
		}
	}
	return out;
}

const THEME_SCOPES: readonly ScopeTable[] = THEME_NAMES.map((t) => ({
	name: t ?? ":root",
	vars: buildScopeVars(t),
}));

const DARKROOM_SCOPES: readonly ScopeTable[] = THEME_NAMES.map((t) => ({
	name: `darkroom(${t ?? ":root"})`,
	vars: { ...buildScopeVars(t), ...DARKROOM_VARS },
}));

const ALL_24_SCOPES: readonly ScopeTable[] = [...THEME_SCOPES, ...DARKROOM_SCOPES];

function resolveFromTable(
	table: Readonly<Record<string, string>>,
	name: string,
	depth = 0,
): string {
	assert.ok(depth <= 10, `Token cycle detected for ${name}`);
	const raw = table[name];
	assert.ok(raw !== undefined, `Missing token ${name}`);
	const varMatch = /^var\(\s*(--[\w-]+)(?:\s*,\s*(.+))?\s*\)$/.exec(raw.trim());
	if (varMatch?.[1]) {
		if (table[varMatch[1]] !== undefined) {
			return resolveFromTable(table, varMatch[1], depth + 1);
		}
		assert.ok(varMatch[2], `Unresolved fallback for ${varMatch[1]}`);
		return varMatch[2].trim();
	}
	return raw.trim();
}

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	const a = top[3];
	const inv = 1 - a;
	return [
		a * top[0] + inv * bottom[0],
		a * top[1] + inv * bottom[1],
		a * top[2] + inv * bottom[2],
		1,
	];
}

function stackContrast(
	table: Readonly<Record<string, string>>,
	fgToken: string,
	bgLayers: readonly string[],
): number {
	const baseName = bgLayers[bgLayers.length - 1];
	assert.ok(baseName !== undefined, "bgLayers must be non-empty");
	let bg = parseColor(resolveFromTable(table, baseName));
	for (let i = bgLayers.length - 2; i >= 0; i -= 1) {
		const layerName = bgLayers[i];
		if (layerName === undefined) continue;
		const layer = parseColor(resolveFromTable(table, layerName));
		bg = layer[3] < 1 ? alphaOver(layer, bg) : layer;
	}
	const rawFg = parseColor(resolveFromTable(table, fgToken));
	const fg = rawFg[3] < 1 ? alphaOver(rawFg, bg) : rawFg;
	return contrastRatio(fg, bg);
}

function getRuleDecls(root: Root, selectorExact: string): Map<string, string> {
	const decls = new Map<string, string>();
	root.walkRules((rule) => {
		const normalized = rule.selector.replace(/\s+/g, " ").trim();
		if (normalized !== selectorExact) return;
		rule.walkDecls((decl) => {
			decls.set(decl.prop.trim().toLowerCase(), decl.value.trim());
		});
	});
	return decls;
}

const SAMPLE_TOOTH: FullArchToothEntry = {
	segmentId: 0,
	fdi: 46,
	toothNumber: 6,
	quadrant: 4,
	structureKind: "implant",
	centroidMm: { x: 0, y: 0, z: 0 },
	longAxisUnit: { x: 0, y: 0, z: 1 },
	rootApexMm: { x: 0, y: 0, z: -10 },
	crownEndMm: { x: 0, y: 0, z: 10 },
	lengthMm: 18,
	widthMm: 9,
	thicknessMm: 8,
	tiltFromVerticalDeg: 5,
	elongationRatio: 2,
	ways: 3,
	passesFound: ["axes", "polar", "shed"],
	gapMm: 0.3,
	hasMetalArtifact: true,
	overlapFraction: 0,
	overlappingFdi: null,
	overlapFlag: false,
	lowFdiConfidence: false,
	conflictDuplicateFdi: false,
	fdiConfidence: 0.96,
	qualityFlags: [],
	roots: {
		expectedRootCount: 2,
		detectedRootCount: 2,
		roots: [],
		isMultiRootDoubtful: false,
		noteRu: null,
	},
	consensusVoxelIndices: new Int32Array(0),
	warningsRu: ["Проверьте контур имплантата на срезах."],
	hasAttentionFlag: true,
};

describe("Batch 401 — 24-scope WCAG AA math & negative proofs", () => {
	it("proves every remediated token stack passes WCAG 2.1 AA (>=4.5:1) across 12 themes + 12 Darkroom overlays", () => {
		const checks: readonly [string, string, readonly string[], readonly ScopeTable[]][] = [
			["--warn-fg on --warn-bg/--paper", "--warn-fg", ["--warn-bg", "--paper"], ALL_24_SCOPES],
			["--warn-fg on --warn-bg/--paper-soft", "--warn-fg", ["--warn-bg", "--paper-soft"], ALL_24_SCOPES],
			["--warn-fg on --warn-bg/--paper-strong", "--warn-fg", ["--warn-bg", "--paper-strong"], ALL_24_SCOPES],
			["--warn-fg on opaque --paper", "--warn-fg", ["--paper"], ALL_24_SCOPES],
			["--warn-fg on --paper-soft", "--warn-fg", ["--paper-soft"], ALL_24_SCOPES],
			["--warn-fg on --glass-panel/--paper (non-darkroom)", "--warn-fg", ["--glass-panel", "--paper"], THEME_SCOPES],
			["--ink on --warn-bg/--paper-strong", "--ink", ["--warn-bg", "--paper-strong"], ALL_24_SCOPES],
			["--ink-2 on --warn-bg/--paper-strong", "--ink-2", ["--warn-bg", "--paper-strong"], ALL_24_SCOPES],
			["--bad-fg on --bad-bg/--paper", "--bad-fg", ["--bad-bg", "--paper"], ALL_24_SCOPES],
			["--bad-fg on --bad-bg/--paper-strong", "--bad-fg", ["--bad-bg", "--paper-strong"], ALL_24_SCOPES],
			["--ok-fg on --ok-bg/--paper-strong", "--ok-fg", ["--ok-bg", "--paper-strong"], ALL_24_SCOPES],
			["--primary-fg on --primary-strong", "--primary-fg", ["--primary-strong"], ALL_24_SCOPES],
			["--ink-muted on --paper-strong (darkroom)", "--ink-muted", ["--paper-strong"], DARKROOM_SCOPES],
			["--ink-muted on --paper-soft (darkroom)", "--ink-muted", ["--paper-soft"], DARKROOM_SCOPES],
		];
		for (const [label, fg, bg, scopes] of checks) {
			for (const scope of scopes) {
				const r = stackContrast(scope.vars, fg, bg);
				assert.ok(r >= 4.5, `[${scope.name}] ${label} = ${r.toFixed(2)}:1 < 4.5:1`);
			}
		}
	});

	it("proves legacy amber-600/white, white-on-warning, rgba(255,255,255,0.25)/primary, and dark #b45309 genuinely fail AA", () => {
		const white = parseColor("#ffffff");
		assert.ok(contrastRatio(white, parseColor("#d97706")) < 4.5, "white on amber-600 must fail");
		const cyberVars = buildScopeVars("cyber_xray");
		assert.ok(
			contrastRatio(white, parseColor(resolveFromTable(cyberVars, "--warning"))) < 2.0,
			"white on --warning in cyber_xray must fail sharply",
		);
		const darkVars = buildScopeVars("dark");
		assert.ok(
			contrastRatio(white, parseColor(resolveFromTable(darkVars, "--danger"))) < 3.0,
			"white on --danger in dark must fail sharply",
		);
		const lightVars = buildScopeVars("light");
		assert.ok(
			contrastRatio(
				white,
				alphaOver([255, 255, 255, 0.25], parseColor(resolveFromTable(lightVars, "--primary"))),
			) < 4.5,
			"white on rgba(255,255,255,0.25)/--primary must fail in light",
		);
		assert.ok(
			contrastRatio(
				parseColor("#b45309"),
				alphaOver([245, 158, 11, 0.18], parseColor("#111918")),
			) < 3.5,
			"#b45309 star fill must fail on dark booking badge",
		);
	});
});

describe("Batch 401 — CSS AST & BookingDoctorCard", () => {
	it("bookingDoctorBadges.css uses semantic --warn-fg/--warn-bg with zero hardcoded amber/dark overrides", () => {
		const decls = getRuleDecls(BOOKING_BADGES_CSS, ".dbw-badge-rating");
		assert.equal(decls.get("color"), "var(--warn-fg)");
		assert.equal(decls.get("background"), "var(--warn-bg)");
		assert.ok(decls.get("border")?.includes("var(--warn-fg)"), "Expected border tied to --warn-fg");

		const rawRules: string[] = [];
		BOOKING_BADGES_CSS.walkDecls((decl) => {
			if (/#b45309|#fef3c7|#fbbf24|rgba\(245,\s*158,\s*11/i.test(decl.value)) {
				rawRules.push(`${decl.prop}: ${decl.value}`);
			}
		});
		assert.deepEqual(rawRules, [], `Hardcoded amber left in bookingDoctorBadges.css: ${rawRules.join(", ")}`);

		const darkBadgeHtml = renderToStaticMarkup(
			React.createElement(BookingDoctorCard, {
				doctor: {
					id: "doc-401",
					fullName: "Врач Тестовый",
					specialties: ["therapy"],
					experienceYears: 5,
					rating: 4.9,
					reviewsCount: 12,
					categoryIds: [],
				},
				isSelected: false,
				onSelect: NOOP,
			}),
		);
		assert.ok(darkBadgeHtml.includes("dbw-badge-rating"));
		assert.ok(darkBadgeHtml.includes('fill="currentColor"'));
		assert.equal(darkBadgeHtml.includes('fill="#b45309"'), false);
	});

	it("inventoryCategoryBar.css uses --primary-strong / --primary-fg / opacity:1 on active badge", () => {
		const decls = getRuleDecls(
			INVENTORY_BAR_CSS,
			".warehouse-category-pill.active .warehouse-category-badge",
		);
		assert.equal(decls.get("background"), "var(--primary-strong)");
		assert.equal(decls.get("color"), "var(--primary-fg)");
		assert.equal(decls.get("opacity"), "1");
	});
});

describe("Batch 401 — Live SSR assertions across all 10 Wave #2 TSX targets", () => {
	it("PatientAnonymousIntakeCard renders calm --warn-bg/--warn-fg/--paper active state and aria-pressed", () => {
		const idleHtml = renderToStaticMarkup(
			React.createElement(PatientAnonymousIntakeCard, {
				isAnonymous: false,
				onToggleAnonymous: NOOP,
			}),
		);
		assert.ok(idleHtml.includes('aria-pressed="false"'));
		assert.ok(idleHtml.includes("Включить"));

		const activeHtml = renderToStaticMarkup(
			React.createElement(PatientAnonymousIntakeCard, {
				isAnonymous: true,
				onToggleAnonymous: NOOP,
			}),
		);
		assert.ok(activeHtml.includes('aria-pressed="true"'));
		assert.ok(activeHtml.includes("background-color:var(--warn-bg)"));
		assert.ok(activeHtml.includes("color:var(--warn-fg)"));
		assert.ok(activeHtml.includes("background-color:var(--paper)"));
		assert.ok(activeHtml.includes("color:var(--ink-2)"));
		assert.ok(activeHtml.includes("bg-[var(--paper)]!"));
		assert.ok(activeHtml.includes("text-[var(--warn-fg)]!"));
		assert.ok(activeHtml.includes("border-[var(--warn-fg)]/70!"));
		assert.equal(/bg-amber-700|border-amber-700|#f59e0b|#b45309|rgba\(245,\s*158,\s*11/i.test(activeHtml), false);
	});

	it("PendingCashierOrdersSection renders empty cleanly and uses --warn-fg dot & mobile amount", () => {
		const emptyHtml = renderToStaticMarkup(
			React.createElement(PendingCashierOrdersSection, { pendingOrders: [], rub: () => "0 ₽" }),
		);
		assert.equal(emptyHtml, "");

		const filledHtml = renderToStaticMarkup(
			React.createElement(PendingCashierOrdersSection, {
				pendingOrders: [
					{
						id: "ord-401",
						orderNumber: "Н-401",
						dateIso: "2026-12-31",
						patientName: "Пациент Тестовый",
						medicalCardNumber: "М-401",
						serviceNameRu: "Профгигиена",
						category: "hygiene",
						categoryLabelRu: "Гигиена",
						grossKopecks: 450_000,
						labCostKopecks: 0,
						materialCostKopecks: 0,
						isPaid54Fz: false,
						doctorId: "doc-1",
					},
				],
				rub: () => "4 500 ₽",
			}),
		);
		assert.ok(filledHtml.includes("bg-[var(--warn-fg)]"));
		assert.equal(filledHtml.includes("bg-[var(--warning)]"), false);
		assert.equal(filledHtml.includes("text-[var(--warning)]"), false);
	});

	it("PerioDetailedProbeSection uses --warn-bg/--warn-fg and aria-pressed on plaque & gingival margin chips", () => {
		const teeth = createDefaultPerioTeeth(4).map((t) =>
			t.toothNumber === 16
				? {
						...t,
						distoBuccal: {
							...t.distoBuccal,
							probingDepthMm: 4,
							plaque: true,
							suppuration: true,
							bleedingOnProbing: false,
							gingivalMarginMm: 1,
						},
					}
				: t,
		);
		const html = renderToStaticMarkup(
			React.createElement(PerioDetailedProbeSection, {
				isDetailedExpanded: true,
				onToggleDetailedExpanded: NOOP,
				teeth,
				selectedToothNum: 16,
				onSelectToothNum: NOOP,
				selectedSiteKey: "distoBuccal",
				onSelectSiteKey: NOOP,
				onUpdateMobility: NOOP,
				onUpdateDepth: NOOP,
				onToggleBop: NOOP,
				onTogglePlaque: NOOP,
				onToggleSuppuration: NOOP,
				onUpdateGingivalMargin: NOOP,
			}),
		);
		assert.equal(html.includes("bg-[var(--warning)]"), false);
		assert.equal(html.includes("text-[var(--warning)]"), false);
		assert.equal(html.includes("bg-[var(--warning-soft)]"), false);
		assert.ok(html.includes("bg-[var(--warn-fg)]"));
		assert.ok(html.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)]"));
		assert.ok(html.includes("border-[var(--warn-fg)]/70 ring-1 ring-[var(--warn-fg)]/45"));
		assert.ok(html.includes('aria-pressed="true"'));
	});

	it("CbctNerveTracingHud uses --warn-fg dot at step 2 and hides cleanly when tool is inactive", () => {
		const hidden = renderToStaticMarkup(
			React.createElement(CbctNerveTracingHud, {
				activeTool: "ruler",
				activeSide: "right",
				onSwitchSide: NOOP,
				nervePoints: [],
				nerveTotalLengthMm: 0,
				onResetNerve: NOOP,
			}),
		);
		assert.equal(hidden, "");

		const step2 = renderToStaticMarkup(
			React.createElement(CbctNerveTracingHud, {
				activeTool: "nerve",
				activeSide: "right",
				onSwitchSide: NOOP,
				nervePoints: [{ x: 1, y: 2, z: 3 }],
				nerveTotalLengthMm: 0,
				onResetNerve: NOOP,
			}),
		);
		assert.ok(step2.includes('data-nerve-step="2"'));
		assert.ok(step2.includes("bg-[var(--warn-fg)]"));
		assert.equal(step2.includes("bg-[var(--warning)]"), false);
	});

	it("RadiologyArchiveFilters replaces destructive bg-amber-600 with secondary --warn-bg/--warn-fg + aria-pressed", () => {
		const activeHtml = renderToStaticMarkup(
			React.createElement(RadiologyArchiveFilters, {
				searchQuery: "",
				setSearchQuery: NOOP,
				modalityFilter: "all",
				setModalityFilter: NOOP,
				bindingFilter: "pending_review",
				setBindingFilter: NOOP,
			}),
		);
		assert.equal(/bg-amber-600|bg-amber-700|border-amber-600/.test(activeHtml), false);
		assert.ok(activeHtml.includes('aria-pressed="true"'));
		assert.ok(activeHtml.includes("bg-[var(--warn-bg)]!"));
		assert.ok(activeHtml.includes("text-[var(--warn-fg)]!"));
		assert.ok(activeHtml.includes("border-[var(--warn-fg)]/70!"));
		assert.ok(activeHtml.includes("max-md:min-h-[44px]"));
		assert.ok(activeHtml.includes("md:h-7"));
	});

	it("CbctTools3DMenu isolates portal in Darkroom with clean semantic labels and zero disabled buttons", () => {
		const openHtml = renderToStaticMarkup(
			React.createElement(CbctTools3DMenu, {
				volume: null,
				studyId: "st-401",
				initialOpen: true,
			}),
		);
		assert.ok(openHtml.includes('data-radiology-darkroom="true"'));
		assert.equal(/bg-\[var\(--warning\)\]|border-\[var\(--warning\)\]|bg-\[var\(--danger\)\]/.test(openHtml), false);
		assert.equal(/\bdisabled(?:=""|\s|>)/.test(openHtml), false);
	});

	it("CbctFullArchToothMapPanel uses --warn-bg/--warn-fg + opaque --paper retry wrapper in error and done states", () => {
		const errHtml = renderToStaticMarkup(
			React.createElement(CbctFullArchToothMapPanel, {
				volume: null,
				initialStatus: "error",
				initialErrorRu: "Сначала загрузите снимок КТ.",
			}),
		);
		assert.ok(errHtml.includes("border-[var(--warn-fg)]/45 bg-[var(--warn-bg)]"));
		assert.ok(errHtml.includes("text-[var(--warn-fg)]"));
		assert.ok(errHtml.includes('class="rounded-lg bg-[var(--paper)]"><button'));
		assert.equal(/bg-\[var\(--warning\)\]|text-\[var\(--warning\)\]|border-\[var\(--warning\)\]/.test(errHtml), false);

		const doneHtml = renderToStaticMarkup(
			React.createElement(CbctFullArchToothMapPanel, {
				volume: null,
				initialResult: {
					ok: true,
					arch: "lower",
					teeth: [SAMPLE_TOOTH],
					missingFdis: [],
					unassignedSegmentIds: [],
					duplicateFdis: [],
					seamCount: 0,
					midlineArcMm: 40,
					metalThresholdHuUsed: 3000,
					peakWorkingBytes: 100_000,
					elapsedMs: 12,
					warningsRu: [],
					simplifiedNotesRu: [],
				},
			}),
		);
		assert.ok(doneHtml.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-fg)]/40"));
		assert.equal(doneHtml.includes("bg-[var(--warning)]"), false);
	});

	it("LanCitoEmergencyBanner replaces white-on-warning/danger with --warn-bg/--warn-fg and --bad-bg/--bad-fg", () => {
		const emptyHtml = renderToStaticMarkup(
			React.createElement(LanCitoEmergencyBanner, { alerts: [], onDismiss: NOOP }),
		);
		assert.equal(emptyHtml, "");

		const html = renderToStaticMarkup(
			React.createElement(LanCitoEmergencyBanner, {
				alerts: [
					{
						callId: "c1",
						alertId: "a1",
						status: "pending",
						calledAt: "2026-12-31T05:00:00Z",
						receivedAt: "2026-12-31T05:00:01Z",
						cabinetNumber: "1",
						doctorId: "d1",
						doctorName: "Врач Первый",
						urgency: "normal",
						reason: "assistance",
						timestamp: 1,
					},
					{
						callId: "c2",
						alertId: "a2",
						status: "pending",
						calledAt: "2026-12-31T05:00:00Z",
						receivedAt: "2026-12-31T05:00:01Z",
						cabinetNumber: "2",
						doctorId: "d2",
						doctorName: "Врач Второй",
						urgency: "cito_emergency",
						reason: "emergency",
						timestamp: 2,
					},
				],
				onDismiss: NOOP,
				onAcknowledge: NOOP,
			}),
		);
		assert.equal(/bg-\[var\(--warning\)\]|bg-\[var\(--danger\)\]/.test(html), false);
		assert.ok(html.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-fg)]/45"));
		assert.ok(html.includes("bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-fg)]/45"));
	});

	it("VisitEmkCompletionSection uses --warn-bg/--warn-fg and >=44px mobile controls in signed revision mode", () => {
		const revisingHtml = renderToStaticMarkup(
			React.createElement(VisitEmkCompletionSection, {
				isSignedVisit: true,
				isRevisingVisitNote: true,
				setIsRevisingVisitNote: NOOP,
				handleSaveVisitNote: ASYNC_NOOP,
				handleCompleteVisitAndGenerateReceipt: ASYNC_NOOP,
				isDraftAccepting: false,
				isCompletingVisit: false,
				completionResult: null,
				completionError: null,
				setIsSbpQrModalOpen: NOOP,
				activeEmkTab: "complaints",
				setActiveEmkTab: NOOP,
			}),
		);
		assert.equal(/bg-\[var\(--warning\)\]|text-\[var\(--warning\)\]|border-\[var\(--warning\)\]/.test(revisingHtml), false);
		assert.equal(revisingHtml.includes("text-white"), false);
		assert.ok(revisingHtml.includes("bg-[var(--warn-bg)] border-[var(--warn-fg)]/45 text-[var(--ink)]"));
		assert.ok(revisingHtml.includes("bg-[var(--warn-bg)]! hover:brightness-95 text-[var(--warn-fg)]! border-[var(--warn-fg)]/70!"));
		assert.ok(revisingHtml.includes("md:h-7 max-md:min-h-[44px]"));

		const viewSignedHtml = renderToStaticMarkup(
			React.createElement(VisitEmkCompletionSection, {
				isSignedVisit: true,
				isRevisingVisitNote: false,
				setIsRevisingVisitNote: NOOP,
				handleSaveVisitNote: ASYNC_NOOP,
				handleCompleteVisitAndGenerateReceipt: ASYNC_NOOP,
				isDraftAccepting: false,
				isCompletingVisit: false,
				completionResult: null,
				completionError: null,
				setIsSbpQrModalOpen: NOOP,
				activeEmkTab: "complaints",
				setActiveEmkTab: NOOP,
			}),
		);
		assert.ok(viewSignedHtml.includes("bg-[var(--warn-bg)]! text-[var(--warn-fg)]! hover:bg-[var(--paper-soft)]! border-[var(--warn-fg)]/60!"));
	});

	it("TreatmentPipelineHeader renders opaque --paper count badge with --warn-fg and single primary CTA", () => {
		const zeroHtml = renderToStaticMarkup(
			React.createElement(TreatmentPipelineHeader, {
				dropoutRiskCount: 0,
				isRunningDropout: false,
				isLoading: false,
				viewMode: "horizontal",
				onViewModeChange: NOOP,
				onRunDropoutPrevention: NOOP,
				onRefresh: NOOP,
			}),
		);
		assert.equal(zeroHtml.includes("bg-[var(--warn-bg)]"), false);

		const riskHtml = renderToStaticMarkup(
			React.createElement(TreatmentPipelineHeader, {
				dropoutRiskCount: 3,
				isRunningDropout: false,
				isLoading: false,
				viewMode: "horizontal",
				onViewModeChange: NOOP,
				onRunDropoutPrevention: NOOP,
				onRefresh: NOOP,
			}),
		);
		assert.equal(riskHtml.includes("bg-[var(--warning)]"), false);
		assert.ok(riskHtml.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-fg)]/60"));
		assert.ok(riskHtml.includes("bg-[var(--paper)] text-[var(--warn-fg)] border border-[var(--warn-fg)]/55"));
		assert.equal((riskHtml.match(/primary-button/g) ?? []).length, 1);
	});

	it("useHygieneCalculations emits canonical --warn-bg/--warn-fg and --bad-bg/--bad-fg (B282 honest alignment)", () => {
		const runner = createHookRunner(() => useHygieneCalculations());
		let hook = runner.render(undefined);
		hook.setSilnessScores({
			16: { vestibular: 1, oral: 1, mesial: 1, distal: 1 },
			12: { vestibular: 1, oral: 1, mesial: 1, distal: 1 },
			24: { vestibular: 1, oral: 1, mesial: 1, distal: 1 },
			36: { vestibular: 1, oral: 1, mesial: 1, distal: 1 },
			32: { vestibular: 1, oral: 1, mesial: 1, distal: 1 },
			44: { vestibular: 1, oral: 1, mesial: 1, distal: 1 },
		});
		hook = runner.rerender();
		assert.ok(hook.silnessResult.badgeClass.includes("bg-[var(--warn-bg)]"));
		assert.ok(hook.silnessResult.badgeClass.includes("text-[var(--warn-fg)]"));

		hook.setSilnessScores({
			16: { vestibular: 3, oral: 3, mesial: 3, distal: 3 },
			12: { vestibular: 3, oral: 3, mesial: 3, distal: 3 },
			24: { vestibular: 3, oral: 3, mesial: 3, distal: 3 },
			36: { vestibular: 3, oral: 3, mesial: 3, distal: 3 },
			32: { vestibular: 3, oral: 3, mesial: 3, distal: 3 },
			44: { vestibular: 3, oral: 3, mesial: 3, distal: 3 },
		});
		hook = runner.rerender();
		assert.ok(hook.silnessResult.badgeClass.includes("bg-[var(--bad-bg)]"));
		assert.ok(hook.silnessResult.badgeClass.includes("text-[var(--bad-fg)]"));
		runner.unmount();
	});
});

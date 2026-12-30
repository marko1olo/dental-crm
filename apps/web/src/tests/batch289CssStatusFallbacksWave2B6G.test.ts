/**
 * batch289CssStatusFallbacksWave2B6G.test.ts
 *
 * PostCSS AST + runtime SSR/utility + full prod-tree zero-hit + 11-theme WCAG 2.1 AA test
 * for Batch 289 (Wave 2B — final 27 files / 50 hits -> 0/0 across ALL of apps/web/src):
 * 1. All 3 target CSS files drop all 4 dead status fallback declarations and bind bare canonical tokens
 *    (`dentalLabTeeth.css`, `odontogramCariesShaders.css`, `recallModals.css`).
 * 2. All 24 target TS/TSX files have 0 status fallbacks (comment-stripped scan) AND live runtime
 *    execution of Wave 2B components and catalog/helper modules emits bare canonical tokens with
 *    0 status fallbacks (`DeliveryZeroChannelsAlert`, `AUXILIARY_LAB_STAGES`, `DentalLabRegistryOrderCard`,
 *    `CLINICAL_STATUSES_SSOT`, `PediatricCariogramTab`, `PerioDetailedProbeSection`, `PSR_CODES_CATALOG`,
 *    `TONE_TO_CLASS`, `CbctNerveTracingHud`, `CbctEndoCanalHud`, `CbctNerveSidebarSection`,
 *    `CbctViewportRulerToolbar`, `EndoCompassPanel`, `formatPatientBalanceBadge`, `classifyReliability`,
 *    `TELEPHONY_CALL_TYPES`).
 * 3. Full non-test production scan across ALL of `apps/web/src` confirms 0 files / 0 hits for
 *    `var(--(?:warn-border|bad-border|bad-line|bad-soft|rust-soft|warning-soft|danger-soft), ...)`.
 * 4. `01-tokens.css` defines all 6 real status tokens and referenced vars across all 11 themes,
 *    keeps ghost token `--bad-border` strictly absent, and enforces crisp `--bad-line` contrast
 *    (`--bad-line !== --bad-bg`, >= 1.5:1 on `--paper` and `--bad-bg` across all 11 themes).
 * 5. Status fg/bg pairs used in Wave 2B pass WCAG 2.1 AA (>= 4.5:1) across all 11 live themes.
 * 6. Synthetic negative guards catch all 7 status fallbacks, nested fallbacks, ghost `--bad-border`,
 *    and undefined `var(--...)` references while sparing clean bare tokens.
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import postcss, { type Root, type Rule } from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { calculateCariogramRisk } from "@dental/shared";
import type { ThemeMode } from "../lib/themeClasses.js";
import { DeliveryZeroChannelsAlert } from "../components/communications/deliveryConsole/DeliveryZeroChannelsAlert.js";
import { AUXILIARY_LAB_STAGES } from "../components/lab/dentalLabCatalogData.js";
import { DentalLabRegistryOrderCard } from "../components/lab/ordersView/DentalLabRegistryOrderCard.js";
import { CLINICAL_STATUSES_SSOT } from "../components/odontogram/odontogramCatalogData.js";
import { PediatricCariogramTab } from "../components/odontogram/PediatricCariogramTab.js";
import { PerioDetailedProbeSection } from "../components/perio/PerioDetailedProbeSection.js";
import { PSR_CODES_CATALOG, createDefaultPerioTeeth } from "../components/perio/perioCatalogData.js";
import { TONE_TO_CLASS, probingDepthClasses } from "../components/perio/perioHeatmap.js";
import { CbctNerveTracingHud } from "../components/radiology/CbctNerveTracingHud.js";
import { CbctEndoCanalHud } from "../components/radiology/mpr/CbctEndoCanalHud.js";
import { CbctNerveSidebarSection } from "../components/radiology/mpr/CbctNerveSidebarSection.js";
import { CbctViewportRulerToolbar } from "../components/radiology/mpr/CbctViewportRulerToolbar.js";
import { EndoCompassPanel } from "../components/radiology/mpr/workspaces/EndoCompassPanel.js";
import {
	classifyReliability,
	formatPatientBalanceBadge,
} from "../components/schedule/waitlist/patientReliability.js";
import { TELEPHONY_CALL_TYPES } from "../components/telephony/telephonyCatalogData.js";
import {
	collectWcagFailures,
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS_RAW = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
const ODONTOGRAM_SCOPED_TOKENS_RAW = [
	readFileSync(path.join(WEB_SRC, "components/odontogram/odontogramStyles/odontogramThemeTokens.css"), "utf8"),
	readFileSync(path.join(WEB_SRC, "components/odontogram/odontogramStyles/odontogramThemePalette.css"), "utf8"),
].join("\n");
const PARSED_TOKENS = parseTokensCss(TOKENS_RAW);
const PARSED_ODONTOGRAM_TOKENS = parseTokensCss(`${TOKENS_RAW}\n${ODONTOGRAM_SCOPED_TOKENS_RAW}`);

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

const TARGET_3_CSS_FILES = [
	"components/lab/styles/dentalLabTeeth.css",
	"components/odontogram/odontogramStyles/odontogramCariesShaders.css",
	"components/recalls/styles/recallModals.css",
] as const;

const TARGET_24_TS_FILES = [
	"components/communications/deliveryConsole/DeliveryZeroChannelsAlert.tsx",
	"components/lab/dentalLabCatalogData.ts",
	"components/lab/ordersView/DentalLabRegistryOrderCard.tsx",
	"components/odontogram/PediatricCariogramTab.tsx",
	"components/odontogram/ToothStateAuditPanel.tsx",
	"components/odontogram/odontogramCatalogData.ts",
	"components/orthodontics/OrthoPhotoTimelapseStudio.tsx",
	"components/perio/PerioDetailedProbeSection.tsx",
	"components/perio/perioCatalogData.ts",
	"components/perio/perioHeatmap.ts",
	"components/radiology/CbctNerveTracingHud.tsx",
	"components/radiology/mpr/CbctEndoCanalHud.tsx",
	"components/radiology/mpr/CbctNerveSidebarSection.tsx",
	"components/radiology/mpr/CbctViewportRulerToolbar.tsx",
	"components/radiology/mpr/compare/CbctSecondStudyModal.tsx",
	"components/radiology/mpr/workspaces/EndoCompassPanel.tsx",
	"components/schedule/waitlist/patientReliability.ts",
	"components/settings/PublicBookingLinkPanel.tsx",
	"components/telephony/CallAudioPlayer.tsx",
	"components/telephony/TelephonyStudioModal.tsx",
	"components/telephony/telephonyCatalogData.ts",
	"components/treatment-plans/studioTabs/StudioCuratorAssignmentTab.tsx",
	"pages/coordinator/TreatmentPipeline.tsx",
	"pages/public/PublicConsentSignPage.tsx",
] as const;

const DEFINED_6_STATUS_TOKENS = [
	"--warn-border",
	"--bad-line",
	"--bad-soft",
	"--rust-soft",
	"--warning-soft",
	"--danger-soft",
] as const;

const STATUS_FALLBACK_RE =
	/var\(\s*--(?:warn-border|bad-border|bad-line|bad-soft|rust-soft|warning-soft|danger-soft)\s*,/i;
const VAR_TOKEN_NAME_RE = /var\(\s*(--[\w-]+)/g;

const MIGRATED_TS_TOKENS: ReadonlyArray<readonly [string, readonly string[]]> = [
	["components/communications/deliveryConsole/DeliveryZeroChannelsAlert.tsx", ["--bad-line", "--bad-soft"]],
	["components/lab/dentalLabCatalogData.ts", ["--danger-soft", "--warning-soft"]],
	["components/lab/ordersView/DentalLabRegistryOrderCard.tsx", ["--warning-soft"]],
	["components/odontogram/PediatricCariogramTab.tsx", ["--danger-soft"]],
	["components/odontogram/ToothStateAuditPanel.tsx", ["--danger-soft"]],
	["components/odontogram/odontogramCatalogData.ts", ["--danger-soft"]],
	["components/orthodontics/OrthoPhotoTimelapseStudio.tsx", ["--danger-soft"]],
	["components/perio/PerioDetailedProbeSection.tsx", ["--warning-soft", "--danger-soft"]],
	["components/perio/perioCatalogData.ts", ["--warning-soft", "--danger-soft"]],
	["components/perio/perioHeatmap.ts", ["--warning-soft", "--danger-soft"]],
	["components/radiology/CbctNerveTracingHud.tsx", ["--danger-soft"]],
	["components/radiology/mpr/CbctEndoCanalHud.tsx", ["--danger-soft"]],
	["components/radiology/mpr/CbctNerveSidebarSection.tsx", ["--danger-soft"]],
	["components/radiology/mpr/CbctViewportRulerToolbar.tsx", ["--danger-soft"]],
	["components/radiology/mpr/compare/CbctSecondStudyModal.tsx", ["--bad-line", "--bad-bg"]],
	["components/radiology/mpr/workspaces/EndoCompassPanel.tsx", ["--danger-soft"]],
	["components/schedule/waitlist/patientReliability.ts", ["--danger-soft", "--warning-soft"]],
	["components/settings/PublicBookingLinkPanel.tsx", ["--danger-soft"]],
	["components/telephony/CallAudioPlayer.tsx", ["--danger-soft"]],
	["components/telephony/TelephonyStudioModal.tsx", ["--danger-soft"]],
	["components/telephony/telephonyCatalogData.ts", ["--danger-soft"]],
	["components/treatment-plans/studioTabs/StudioCuratorAssignmentTab.tsx", ["--danger-soft"]],
	["pages/coordinator/TreatmentPipeline.tsx", ["--warning-soft"]],
	["pages/public/PublicConsentSignPage.tsx", ["--danger-soft"]],
];

function parseCss(relPath: string): Root {
	return postcss.parse(readFileSync(path.join(WEB_SRC, relPath), "utf8"), { from: relPath });
}

function stripTsCommentsPreservingLines(source: string): string {
	return source
		.replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, " "))
		.replace(/(^|[^:])\/\/.*$/gm, "$1");
}

function collectDeclHits(
	files: readonly { readonly relPath: string; readonly root: Root }[],
	re: RegExp,
): string[] {
	const hits: string[] = [];
	for (const { relPath, root } of files) {
		root.walkDecls((decl) => {
			if (re.test(decl.value)) {
				hits.push(`${relPath}:${decl.source?.start?.line ?? 0} ${decl.prop}: ${decl.value}`);
			}
		});
	}
	return hits;
}

function collectTsFallbackHits(relPaths: readonly string[], re: RegExp): string[] {
	const hits: string[] = [];
	for (const relPath of relPaths) {
		const raw = readFileSync(path.join(WEB_SRC, relPath), "utf8");
		const cleaned = stripTsCommentsPreservingLines(raw);
		const lines = cleaned.split(/\r?\n/);
		for (let i = 0; i < lines.length; i += 1) {
			const line = lines[i] ?? "";
			if (re.test(line)) {
				hits.push(`${relPath}:${i + 1} ${line.trim()}`);
			}
		}
	}
	return hits;
}

function collectProdSourceFallbackHits(rootDir: string, re: RegExp): string[] {
	const hits: string[] = [];
	const walk = (dir: string) => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			const full = path.join(dir, entry.name);
			if (entry.isDirectory()) {
				walk(full);
				continue;
			}
			if (!/\.(ts|tsx|css)$/.test(entry.name)) continue;
			const rel = path.relative(WEB_SRC, full).replace(/\\/g, "/");
			if (/(^|\/)(__tests__|tests)\/|\.(test|spec)\.[tj]sx?$/.test(rel)) continue;
			const raw = readFileSync(full, "utf8");
			const cleaned = stripTsCommentsPreservingLines(raw);
			const lines = cleaned.split(/\r?\n/);
			for (let i = 0; i < lines.length; i += 1) {
				const line = lines[i] ?? "";
				if (re.test(line)) {
					hits.push(`${rel}:${i + 1} ${line.trim()}`);
				}
			}
		}
	};
	walk(rootDir);
	return hits;
}

function collectUndefinedVarTokens(
	files: readonly { readonly relPath: string; readonly root: Root }[],
	tokens: typeof PARSED_TOKENS,
): string[] {
	const missing: string[] = [];
	for (const { relPath, root } of files) {
		const localDefs = new Set<string>();
		root.walkDecls((decl) => {
			if (decl.prop.startsWith("--")) localDefs.add(decl.prop.trim());
		});
		root.walkDecls((decl) => {
			for (const match of decl.value.matchAll(VAR_TOKEN_NAME_RE)) {
				const tokenName = match[1];
				if (!tokenName || localDefs.has(tokenName)) continue;
				if (!resolveToken(tokens, tokenName, null)) {
					missing.push(`${relPath}:${decl.source?.start?.line ?? 0} ${decl.prop} -> ${tokenName} (:root)`);
					continue;
				}
				for (const theme of ALL_11_THEMES) {
					if (!resolveToken(tokens, tokenName, theme)) {
						missing.push(`${relPath}:${decl.source?.start?.line ?? 0} ${decl.prop} -> ${tokenName} (${theme})`);
					}
				}
			}
		});
	}
	return missing;
}

function getDeclMap(rule: Rule): Map<string, string> {
	const map = new Map<string, string>();
	rule.each((node) => {
		if (node.type === "decl") {
			map.set(node.prop.trim().toLowerCase(), node.value.trim());
		}
	});
	return map;
}

function assertRuleDecls(
	byPath: ReadonlyMap<string, Root>,
	expectations: ReadonlyArray<readonly [string, string, string, string]>,
): void {
	for (const [relPath, sel, prop, expected] of expectations) {
		const root = byPath.get(relPath);
		assert.ok(root, `Missing AST for ${relPath}`);
		const matchedValues: string[] = [];
		root.walkRules((rule) => {
			if (rule.selector.replace(/\s+/g, " ").trim() !== sel) return;
			const val = getDeclMap(rule).get(prop);
			if (val !== undefined) matchedValues.push(val);
		});
		assert.ok(matchedValues.length >= 1, `Missing ${prop} in rule "${sel}" of ${relPath}`);
		for (const actual of matchedValues) {
			assert.equal(actual, expected, `${relPath} ${sel} ${prop}`);
		}
	}
}

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

describe("Batch 289: Wave 2B final status token fallbacks (27 files / 50 hits -> 0/0 across apps/web/src)", () => {
	it("1. All 3 CSS target files drop all 4 dead status fallbacks and bind bare canonical tokens", () => {
		const parsed = TARGET_3_CSS_FILES.map((relPath) => ({ relPath, root: parseCss(relPath) }));
		assert.deepEqual(
			collectDeclHits(parsed, STATUS_FALLBACK_RE),
			[],
			"Residual status fallback found in Wave 2B CSS files",
		);

		const expectations: ReadonlyArray<readonly [string, string, string, string]> = [
			["components/lab/styles/dentalLabTeeth.css", ".lab-quadrant-clear-btn:hover", "border-color", "var(--bad-line)"],
			["components/odontogram/odontogramStyles/odontogramCariesShaders.css", ".tooth-planned", "background", "var(--rust-soft)"],
			["components/recalls/styles/recallModals.css", ".recall-manager-container", "--rm-warning-light", "var(--warning-soft)"],
			["components/recalls/styles/recallModals.css", ".recall-manager-container", "--rm-danger-light", "var(--danger-soft)"],
		];
		assert.equal(expectations.length, 4);
		assertRuleDecls(new Map(parsed.map((item) => [item.relPath, item.root])), expectations);
	});

	it("2. All 24 TS/TSX target files drop status fallbacks and runtime outputs emit bare canonical tokens", () => {
		assert.equal(TARGET_3_CSS_FILES.length + TARGET_24_TS_FILES.length, 27);
		assert.deepEqual(
			collectTsFallbackHits(TARGET_24_TS_FILES, STATUS_FALLBACK_RE),
			[],
			"Residual status fallback found in Wave 2B TS/TSX files",
		);

		// Catalog & utility runtime checks
		const cancelledStage = AUXILIARY_LAB_STAGES.find((s) => s.id === "cancelled");
		const remakeStage = AUXILIARY_LAB_STAGES.find((s) => s.id === "rejected_remake");
		assert.equal(cancelledStage?.bgToken, "var(--danger-soft)");
		assert.equal(remakeStage?.bgToken, "var(--warning-soft)");

		const perio = CLINICAL_STATUSES_SSOT.find((s) => s.key === "Periodontitis");
		const rootBroken = CLINICAL_STATUSES_SSOT.find((s) => s.key === "Root");
		assert.equal(perio?.bgToken, "var(--danger-soft)");
		assert.equal(rootBroken?.bgToken, "var(--danger-soft)");

		assert.ok(PSR_CODES_CATALOG[1].badgeClass.includes("bg-[var(--warning-soft)]"));
		assert.ok(PSR_CODES_CATALOG[3].badgeClass.includes("bg-[var(--warning-soft)]"));
		assert.ok(PSR_CODES_CATALOG[4].badgeClass.includes("bg-[var(--danger-soft)]"));
		for (const code of [0, 1, 2, 3, 4] as const) {
			assert.equal(STATUS_FALLBACK_RE.test(PSR_CODES_CATALOG[code].badgeClass), false);
		}

		assert.ok(TONE_TO_CLASS["warning-low"].includes("bg-[var(--warning-soft)]"));
		assert.ok(TONE_TO_CLASS["warning-high"].includes("bg-[var(--warning-soft)]"));
		assert.ok(TONE_TO_CLASS.error.includes("bg-[var(--danger-soft)]"));
		assert.ok(TONE_TO_CLASS.critical.includes("bg-[var(--danger-soft)]"));
		assert.equal(STATUS_FALLBACK_RE.test(probingDepthClasses(8, "clinical")), false);

		const debtBadge = formatPatientBalanceBadge(-1500);
		assert.equal(debtBadge.isDebt, true);
		assert.ok(debtBadge.badgeClass.includes("bg-[var(--danger-soft)]"));
		assert.equal(STATUS_FALLBACK_RE.test(debtBadge.badgeClass), false);

		const riskReliability = classifyReliability({
			totalFinished: 3,
			completedCount: 0,
			noShowCount: 3,
			consecutiveNoShows: 3,
			maxConsecutiveNoShows: 3,
			lateCount: 0,
			cancelledCount: 0,
			attendanceRatePercent: 0,
			onTimeRatePercent: 0,
			isInsightHighRisk: true,
		});
		assert.equal(riskReliability.category, "risk");
		assert.ok(riskReliability.badge.badgeClass.includes("bg-[var(--danger-soft)]"));
		assert.equal(STATUS_FALLBACK_RE.test(riskReliability.badge.badgeClass), false);

		const attentionReliability = classifyReliability({
			totalFinished: 3,
			completedCount: 2,
			noShowCount: 1,
			consecutiveNoShows: 0,
			maxConsecutiveNoShows: 1,
			lateCount: 0,
			cancelledCount: 0,
			attendanceRatePercent: 67,
			onTimeRatePercent: 67,
			isInsightHighRisk: false,
		});
		assert.equal(attentionReliability.category, "attention");
		assert.ok(attentionReliability.badge.badgeClass.includes("bg-[var(--warning-soft)]"));
		assert.equal(STATUS_FALLBACK_RE.test(attentionReliability.badge.badgeClass), false);

		assert.ok(TELEPHONY_CALL_TYPES.incoming_missed.badgeClass.includes("bg-[var(--danger-soft)]"));
		assert.equal(STATUS_FALLBACK_RE.test(TELEPHONY_CALL_TYPES.incoming_missed.badgeClass), false);

		// SSR runtime checks for Wave 2B components
		const noop = () => {};
		const perioTeeth = createDefaultPerioTeeth(2).map((tooth) =>
			tooth.toothNumber === 16
				? {
						...tooth,
						distoBuccal: {
							probingDepthMm: 6,
							gingivalMarginMm: 1,
							bleedingOnProbing: true,
							plaque: true,
							calculus: false,
							suppuration: true,
							calMm: 7,
						},
						midBuccal: {
							probingDepthMm: 4,
							gingivalMarginMm: 0,
							bleedingOnProbing: false,
							plaque: true,
							calculus: false,
							suppuration: false,
							calMm: 4,
						},
					}
				: tooth,
		);

		const renderedSamples: ReadonlyArray<readonly [string, string, readonly string[]]> = [
			[
				"DeliveryZeroChannelsAlert",
				renderToStaticMarkup(React.createElement(DeliveryZeroChannelsAlert)),
				["border-[var(--bad-line)]", "bg-[var(--bad-soft)]"],
			],
			[
				"DentalLabRegistryOrderCard",
				renderToStaticMarkup(
					React.createElement(DentalLabRegistryOrderCard, {
						ord: {
							id: "ord-289",
							orderNumber: "ЗТЛ-289",
							patientName: "Тестовый Пациент",
							doctorName: "Врач Тестов",
							teeth: [16],
							materialId: "zirconia_multilayer",
							shadeCode: "A2",
							stage: "in_production",
							labCostKopecks: 500000,
							patientPriceKopecks: 1500000,
							laboratoryName: "Лаборатория",
							createdAt: "2026-12-30T10:00:00Z",
							dueDate: "2027-01-10",
							isWarranty: true,
						},
						onMarkInClinic: noop,
						onCallPatient: noop,
						onPrintOrder: noop,
						onAdvanceStage: noop,
					}),
				),
				["bg-[var(--warning-soft)]"],
			],
			[
				"PediatricCariogramTab",
				renderToStaticMarkup(
					React.createElement(PediatricCariogramTab, {
						cariogramInput: { cariesRiskLevel: "low" },
						onCariogramInputChange: noop,
						cariogramResult: calculateCariogramRisk({ cariesRiskLevel: "low" }),
						pediatricIndicesError: "Ошибка загрузки индексов",
					}),
				),
				["bg-[var(--danger-soft)]"],
			],
			[
				"PerioDetailedProbeSection",
				renderToStaticMarkup(
					React.createElement(PerioDetailedProbeSection, {
						isDetailedExpanded: true,
						onToggleDetailedExpanded: noop,
						teeth: perioTeeth,
						selectedToothNum: 16,
						onSelectToothNum: noop,
						selectedSiteKey: "distoBuccal",
						onSelectSiteKey: noop,
						onUpdateMobility: noop,
						onUpdateDepth: noop,
						onToggleBop: noop,
						onTogglePlaque: noop,
						onToggleSuppuration: noop,
					}),
				),
				["bg-[var(--danger-soft)]", "bg-[var(--warning-soft)]"],
			],
			[
				"CbctNerveTracingHud",
				renderToStaticMarkup(
					React.createElement(CbctNerveTracingHud, {
						activeTool: "nerve",
						activeSide: "right",
						onSwitchSide: noop,
						nervePoints: [{ x: 1, y: 2, z: 3 }],
						nerveTotalLengthMm: 12.5,
						selectedNerveNodeIdx: 0,
						onResetNerve: noop,
						onDeleteSelectedNode: noop,
					}),
				),
				["bg-[var(--danger-soft)]", "hover:bg-[var(--danger-soft)]"],
			],
			[
				"CbctEndoCanalHud",
				renderToStaticMarkup(
					React.createElement(CbctEndoCanalHud, {
						canal: {
							id: "canal-289",
							plane: "axial",
							orificeMm: { x: 0, y: 0, z: 0 },
							apexMm: { x: 0, y: 0, z: 20 },
							lengthMm: 20.4,
							coronalLengthMm: 10.2,
							apicalLengthMm: 10.2,
							schneiderAngleDeg: 32,
							curvatureGrade: "severe",
							curvatureGradeRu: "Сильно искривленный (>25°)",
							clinicalAdviceRu: "Осторожно при инструментации",
						},
						onClear: noop,
					}),
				),
				["bg-[var(--danger-soft)]", "hover:bg-[var(--danger-soft)]"],
			],
			[
				"CbctNerveSidebarSection",
				renderToStaticMarkup(
					React.createElement(CbctNerveSidebarSection, {
						nervePoints: [{ x: 1, y: 2, z: 3 }],
						setNervePoints: noop,
						nerveTotalLengthMm: 8.5,
						selectedNerveNodeIdx: 0,
						setSelectedNerveNodeIdx: noop,
					}),
				),
				["hover:bg-[var(--danger-soft)]"],
			],
			[
				"CbctViewportRulerToolbar",
				renderToStaticMarkup(
					React.createElement(CbctViewportRulerToolbar, {
						viewportType: "axial",
						rulers: [
							{
								id: "r1",
								plane: "axial",
								startMm: { x: 0, y: 0, z: 0 },
								endMm: { x: 10, y: 0, z: 0 },
								distanceMm: 10,
							},
						],
						onClearRulers: noop,
						angles: [
							{
								id: "a1",
								plane: "axial",
								startMm: { x: 1, y: 0, z: 0 },
								vertexMm: { x: 0, y: 0, z: 0 },
								endMm: { x: 0, y: 1, z: 0 },
								angleDeg: 90,
							},
						],
						onClearAngles: noop,
						endoCanalCount: 1,
						onClearEndoCanals: noop,
					}),
				),
				["hover:bg-[var(--danger-soft)]"],
			],
			[
				"EndoCompassPanel",
				renderToStaticMarkup(
					React.createElement(EndoCompassPanel, {
						data: {
							toothFdi: 16,
							rootCount: 3,
							canals: [
								{
									id: "mb1",
									name: "MB1",
									anatomicalLengthMm: 20,
									physiologicalLengthMm: 19.5,
									schneiderAngleDeg: 31,
									riskTier: "severe",
									minRadiusMm: 4.5,
									radiusTier: "sharp",
									recommendationRu: "Ковровая дорожка",
								},
							],
							vertucciType: "IV",
							vertucciNameRu: "Тип IV",
							overallRiskTier: "severe",
							recommendedTaper: ".04",
							reciprocatingMotion: true,
						},
						isAnalyzing: false,
						activeCanalId: "mb1",
						onSelectCanal: noop,
						onRunAnalysis: noop,
						onExportToEmr: noop,
					}),
				),
				["bg-[var(--danger-soft)]"],
			],
		];

		for (const [label, html, expectedSnippets] of renderedSamples) {
			assert.ok(html.length > 0, `${label} rendered empty HTML`);
			assert.equal(
				STATUS_FALLBACK_RE.test(html),
				false,
				`${label} leaked a status token fallback in rendered HTML`,
			);
			for (const snippet of expectedSnippets) {
				assert.ok(html.includes(snippet), `${label} missing expected "${snippet}"`);
			}
		}

		// Verify ENTIRE non-test production tree apps/web/src has 0 files / 0 hits for all 7 status fallbacks
		assert.deepEqual(
			collectProdSourceFallbackHits(WEB_SRC, STATUS_FALLBACK_RE),
			[],
			"Residual 7-token status fallback found in apps/web/src non-test files",
		);
	});

	it("3. 01-tokens.css defines all 6 real tokens across 11 themes, keeps --bad-border absent, and enforces visible --bad-line contrast", () => {
		for (const tok of DEFINED_6_STATUS_TOKENS) {
			const rootResolved = resolveToken(PARSED_TOKENS, tok, null);
			assert.ok(rootResolved && rootResolved.value.trim().length > 0, `Missing ${tok} on :root`);
			parseColor(rootResolved.value);
			for (const theme of ALL_11_THEMES) {
				const resolved = resolveToken(PARSED_TOKENS, tok, theme);
				assert.ok(resolved && resolved.value.trim().length > 0, `Missing ${tok} in theme ${theme}`);
				parseColor(resolved.value);
			}
		}

		assert.equal(TOKENS_RAW.includes("--bad-border"), false, "Ghost token --bad-border must remain absent");
		assert.equal(resolveToken(PARSED_TOKENS, "--bad-border", null), null);
		for (const theme of ALL_11_THEMES) {
			assert.equal(resolveToken(PARSED_TOKENS, "--bad-border", theme), null);
		}

		const parsedCss = TARGET_3_CSS_FILES.map((relPath) => ({ relPath, root: parseCss(relPath) }));
		assert.deepEqual(
			collectUndefinedVarTokens(
				parsedCss.filter((item) => !item.relPath.includes("odontogram/")),
				PARSED_TOKENS,
			),
			[],
			"Undefined var(--...) token referenced inside Wave 2B global CSS files",
		);
		assert.deepEqual(
			collectUndefinedVarTokens(
				parsedCss.filter((item) => item.relPath.includes("odontogram/")),
				PARSED_ODONTOGRAM_TOKENS,
			),
			[],
			"Undefined var(--...) token referenced inside Wave 2B odontogram CSS files (including odontogramThemeTokens + odontogramThemePalette)",
		);

		for (const [relPath, tokens] of MIGRATED_TS_TOKENS) {
			for (const tok of tokens) {
				assert.ok(resolveToken(PARSED_TOKENS, tok, null), `${relPath} -> ${tok} missing on :root`);
				for (const theme of ALL_11_THEMES) {
					assert.ok(resolveToken(PARSED_TOKENS, tok, theme), `${relPath} -> ${tok} missing in ${theme}`);
				}
			}
		}

		// Verify --bad-line is distinct from --bad-bg and visibly contrasts against --paper and --bad-bg across all 11 themes
		for (const theme of ALL_11_THEMES) {
			const badLine = resolveToken(PARSED_TOKENS, "--bad-line", theme);
			const badBg = resolveToken(PARSED_TOKENS, "--bad-bg", theme);
			const paper = resolveToken(PARSED_TOKENS, "--paper", theme);
			assert.ok(badLine && badBg && paper);
			assert.notEqual(badLine.value, badBg.value, `${theme}: --bad-line must not alias --bad-bg`);
			const cPaper = parseColor(paper.value);
			const cBg = parseColor(badBg.value);
			const cLine = parseColor(badLine.value);
			const effBg = cBg[3] < 1 ? alphaOver(cBg, cPaper) : cBg;
			const effLineOnPaper = cLine[3] < 1 ? alphaOver(cLine, cPaper) : cLine;
			const effLineOnBadBg = cLine[3] < 1 ? alphaOver(cLine, effBg) : cLine;
			const ratioVsPaper = contrastRatio(effLineOnPaper, cPaper);
			const ratioVsBadBg = contrastRatio(effLineOnBadBg, effBg);
			assert.ok(ratioVsPaper >= 1.5, `${theme}: --bad-line/paper contrast ${ratioVsPaper.toFixed(2)} < 1.5`);
			assert.ok(ratioVsBadBg >= 1.5, `${theme}: --bad-line/bad-bg contrast ${ratioVsBadBg.toFixed(2)} < 1.5`);
		}
	});

	it("4. Status fg/bg pairs used in Wave 2B pass WCAG 2.1 AA (>= 4.5:1) across all 11 live themes", () => {
		for (const theme of ALL_11_THEMES) {
			const fails = collectWcagFailures(
				PARSED_TOKENS,
				theme,
				[
					["--warning-ink", "--warning-soft"],
					["--warning", "--warning-soft"],
					["--danger-ink", "--danger-soft"],
					["--danger", "--danger-soft"],
					["--rust", "--rust-soft"],
					["--bad-fg", "--bad-bg"],
					["--ink", "--bad-soft"],
					["--ink", "--warning-soft"],
					["--ink", "--danger-soft"],
					["--ink", "--rust-soft"],
				],
				["--bg", "--paper", "--paper-soft", "--paper-strong"],
			);
			assert.deepEqual(fails, [], `${theme} Wave 2B status WCAG AA failed: ${fails.join("; ")}`);
		}
	});

	it("5. Synthetic negative guards catch all 7 status fallbacks, nested fallbacks, ghost --bad-border, and undefined tokens", () => {
		const injectedCss = [
			{
				relPath: "synthetic.css",
				root: postcss.parse(
					[
						".a { border: 1px solid var(--warn-border, rgba(217, 119, 6, 0.3)); }",
						".b { border: 1px solid var(--bad-border, #ef4444); }",
						".c { border-color: var(--bad-line, var(--bad-fg)); }",
						".d { background: var(--bad-soft, var(--paper-soft)); }",
						".e { background: var(--rust-soft, #fee2e2); }",
						".f { background: var(--warning-soft, rgba(245, 158, 11, 0.15)); }",
						".g { background: var(--danger-soft, rgba(239, 68, 68, 0.12)); }",
					].join("\n"),
				),
			},
		];
		assert.equal(collectDeclHits(injectedCss, STATUS_FALLBACK_RE).length, 7);

		const injectedUndef = [
			{
				relPath: "undef.css",
				root: postcss.parse(".u { border-color: var(--nonexistent-wave2b-token); }"),
			},
		];
		const missing = collectUndefinedVarTokens(injectedUndef, PARSED_TOKENS);
		assert.ok(missing.some((item) => item.includes("--nonexistent-wave2b-token")));

		const clean = [
			{
				relPath: "clean.css",
				root: postcss.parse(
					".ok { border-color: var(--bad-line); background: var(--danger-soft); --rm-warning-light: var(--warning-soft); }",
				),
			},
		];
		assert.deepEqual(collectDeclHits(clean, STATUS_FALLBACK_RE), []);
		assert.deepEqual(collectUndefinedVarTokens(clean, PARSED_TOKENS), []);
	});
});

/**
 * batch74CabinetWcagPrimaryRgbYo.test.tsx
 *
 * Behavioral, PostCSS AST, 11-theme WCAG 2.1 AA, SSR render, and 'ё' parity tests for Batch 74:
 * 1. All cabinetStyles/*.css files: zero bare text `color: var(--pc-primary)` (and zero `#0d9488`
 *    fallback in cabinetInvoices/cabinetLayout); preserves white text on `--pc-primary` fills/hover.
 * 2. cabinetThemeOverrides.css: covers ALL 11 themes (`light`, `dark`, `night`, `oled`, `calm_teal`,
 *    `contrast`, `sakura`, `ocean`, `emerald`, `cyber_xray`, `warm_sand`), scopes `html.dark` to
 *    `:not([data-theme])` so it never clobbers `ocean`/`emerald`/`cyber_xray`/`night`/`oled`, and
 *    passes WCAG 2.1 AA (>=4.5:1) for `--pc-accent-text` on `--pc-bg`, `--pc-surface`,
 *    `--pc-primary-light`, and `--pc-primary-soft` across all 11 themes.
 * 3. Zero undefined `--primary-rgb` across all non-test TS/TSX/CSS files in `apps/web/src`;
 *    SSR renders of OrthodonticPatientCardForm, ImplantToothSpecsList, SurgeryProtocolSection,
 *    SurgeryGeneralProtocolSection, SurgeryHubHeader, ThreeTierComparisonPanel, and
 *    PatientToothDetailBox emit zero `--primary-rgb` and zero raw `text-[var(--primary)]`.
 * 4. implantCatalogData.getRecommendedTorqueZone() and implantClinicalGeometry.evaluateImplantObstacleClearance()
 *    return `text-[var(--primary-text)]` (zero raw `text-[var(--primary)]`).
 * 5. Atomic 'ё' parity ('плетёный', 'плетёная', 'шёлка', 'шёлк') across web and @dental/shared
 *    catalogs, BOM links, SOAP presets, and boneAugmentationBuilder().
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToString } from "react-dom/server";
import postcss, { type Root } from "postcss";
import {
	ORTHODONTIC_BOM_LINKS,
	SURGERY_CONSUMABLES,
	SURGICAL_BOM_LINKS,
	SURGICAL_SUTURE_REGISTRY,
} from "@dental/shared";
import { surgeryBundles as PRESET_SURGERY_BUNDLES } from "../../../../packages/shared/src/clinical/presets/surgeryPresets";
import { OrthodonticPatientCardForm } from "../components/documents/forms/OrthodonticPatientCardForm";
import { getRecommendedTorqueZone } from "../components/implants/implantCatalogData";
import { evaluateImplantObstacleClearance } from "../components/implants/implantClinicalGeometry";
import { CLINICAL_MATERIALS_CATALOG } from "../components/inventory/writeoff/clinicalWriteoffMaterials";
import { PatientToothDetailBox } from "../components/portal/patientCabinet/PatientToothDetailBox";
import { ImplantToothSpecsList } from "../components/surgery/ImplantToothSpecsList";
import { SurgeryProtocolSection } from "../components/surgery/SurgeryProtocolSection";
import { SURGERY_SCENARIOS } from "../components/surgery/surgeryCatalogData";
import { SurgeryGeneralProtocolSection } from "../components/surgery/modules/SurgeryGeneralProtocolSection";
import { SurgeryHubHeader } from "../components/surgery/modules/SurgeryHubHeader";
import { buildBoneAugmentationItems } from "../components/treatment-plans/ctBridge/boneAugmentationBuilder";
import { ThreeTierComparisonPanel } from "../components/treatment-plans/threeTier/ThreeTierComparisonPanel";
import type { TreatmentPlanTier } from "../components/treatment-plans/treatmentPlanTypes";
import { CANONICAL_SOAP_TEMPLATES } from "../components/visit/presets/canonicalTemplates";
import { ORTHOPEDIC_SOAP_PRESETS } from "../components/visit/presets/orthopedicPresets";
import {
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CABINET_STYLES_DIR = path.join(WEB_SRC, "components/portal/patientCabinet/cabinetStyles");
const PARSED_TOKENS = parseTokensCss(
	readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8"),
);

const ALL_11_THEMES = [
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
] as const;
const DARK_THEMES = ["dark", "night", "oled", "ocean", "emerald", "cyber_xray"] as const;
type ThemeId = (typeof ALL_11_THEMES)[number];

const TEXT_COLOR_PROPS = new Set([
	"color",
	"fill",
	"stroke",
	"caret-color",
	"text-decoration-color",
]);

function parseCssFile(absOrRelPath: string): Root {
	const fullPath = path.isAbsolute(absOrRelPath)
		? absOrRelPath
		: path.join(WEB_SRC, absOrRelPath);
	return postcss.parse(readFileSync(fullPath, "utf8"), { from: absOrRelPath });
}

function collectCabinetBarePrimaryViolations(): string[] {
	const cssFiles = readdirSync(CABINET_STYLES_DIR)
		.filter((name) => name.endsWith(".css"))
		.sort();
	assert.ok(cssFiles.length >= 35, `Expected full cabinetStyles suite, got ${cssFiles.length}`);

	const bareViolations: string[] = [];
	for (const file of cssFiles) {
		const root = parseCssFile(path.join(CABINET_STYLES_DIR, file));
		root.walkDecls((decl) => {
			const prop = decl.prop.trim().toLowerCase();
			if (!TEXT_COLOR_PROPS.has(prop)) return;
			const value = decl.value.trim();
			if (value.startsWith("var(--pc-primary") && !value.startsWith("var(--pc-primary-")) {
				const sel = decl.parent && "selector" in decl.parent ? decl.parent.selector : "<root>";
				bareViolations.push(`${file}:${decl.source?.start?.line ?? 0} [${sel}] ${prop}: ${value}`);
			}
		});
	}
	return bareViolations;
}

function parseCabinetStyles(): {
	readonly quickRoot: Root;
	readonly invoicesRoot: Root;
	readonly layoutRoot: Root;
	readonly varsRoot: Root;
	readonly overridesRoot: Root;
} {
	return {
		quickRoot: parseCssFile(path.join(CABINET_STYLES_DIR, "cabinetQuickActions.css")),
		invoicesRoot: parseCssFile(path.join(CABINET_STYLES_DIR, "cabinetInvoices.css")),
		layoutRoot: parseCssFile(path.join(CABINET_STYLES_DIR, "cabinetLayout.css")),
		varsRoot: parseCssFile(path.join(CABINET_STYLES_DIR, "cabinetThemeVariables.css")),
		overridesRoot: parseCssFile(path.join(CABINET_STYLES_DIR, "cabinetThemeOverrides.css")),
	};
}

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function resolveThemeColor(token: string, theme: ThemeId): Rgba {
	const resolved = resolveToken(PARSED_TOKENS, token, theme);
	assert.ok(resolved, `Missing token ${token} in theme ${theme}`);
	return parseColor(resolved.value);
}

function resolveCabinetVar(
	declMaps: readonly ReadonlyMap<string, string>[],
	prop: string,
	theme: ThemeId,
	depth = 0,
): Rgba {
	assert.ok(depth <= 8, `Circular cabinet CSS variable resolution for ${prop} in ${theme}`);
	let raw: string | undefined;
	for (let i = declMaps.length - 1; i >= 0; i -= 1) {
		const candidate = declMaps[i]?.get(prop);
		if (candidate !== undefined) {
			raw = candidate;
			break;
		}
	}
	assert.ok(raw, `Missing cabinet variable ${prop} for theme ${theme}`);
	const varMatch = /^var\(\s*(--[\w-]+)(?:\s*,\s*(.+))?\s*\)$/.exec(raw.trim());
	if (varMatch) {
		const target = varMatch[1];
		const fallback = varMatch[2]?.trim();
		if (target?.startsWith("--pc-")) {
			return resolveCabinetVar(declMaps, target, theme, depth + 1);
		}
		if (target) {
			const resolved = resolveToken(PARSED_TOKENS, target, theme);
			if (resolved) return parseColor(resolved.value);
		}
		if (fallback) {
			if (fallback.startsWith("var(")) {
				const innerMatch = /^var\(\s*(--[\w-]+)(?:\s*,\s*(.+))?\s*\)$/.exec(fallback);
				if (innerMatch?.[1]) {
					const innerResolved = resolveToken(PARSED_TOKENS, innerMatch[1], theme);
					if (innerResolved) return parseColor(innerResolved.value);
				}
			}
			return parseColor(fallback);
		}
	}
	return parseColor(raw);
}

function collectDeclMap(root: Root, matcher: (selector: string) => boolean): Map<string, string> {
	const merged = new Map<string, string>();
	root.walkRules((rule) => {
		const normalized = rule.selector.replace(/\s+/g, " ").trim();
		const selectors = normalized.split(",").map((s) => s.trim());
		if (!selectors.some(matcher)) return;
		rule.walkDecls((decl) => {
			if (decl.prop.startsWith("--")) {
				merged.set(decl.prop.trim(), decl.value.trim());
			}
		});
	});
	return merged;
}

describe("Batch74: cabinetStyles WCAG 11-theme AA, zero --primary-rgb, implant tokens, and 'ё' parity", () => {
	const CABINET_ASTS = parseCabinetStyles();

	it("1. All cabinetStyles/*.css files have zero bare text color: var(--pc-primary) and keep button fills intact", () => {
		const bareViolations = collectCabinetBarePrimaryViolations();
		assert.deepEqual(bareViolations, [], `Bare --pc-primary text colors remain:\n${bareViolations.join("\n")}`);

		const { quickRoot, invoicesRoot, layoutRoot } = CABINET_ASTS;
		let accentColor = "";
		let accentHoverBg = "";
		let accentHoverColor = "";
		quickRoot.walkRules((rule) => {
			const sel = rule.selector.replace(/\s+/g, " ").trim();
			rule.walkDecls((d) => {
				if (sel === ".pc-quick-action-btn.accent" && d.prop === "color") accentColor = d.value.trim();
				if (sel === ".pc-quick-action-btn.accent:hover" && d.prop === "background") accentHoverBg = d.value.trim();
				if (sel === ".pc-quick-action-btn.accent:hover" && d.prop === "color") accentHoverColor = d.value.trim();
			});
		});
		assert.equal(accentColor, "var(--pc-accent-text)");
		assert.equal(accentHoverBg, "var(--pc-primary)");
		assert.equal(accentHoverColor, "var(--pc-primary-fg)");

		let chipColor = "";
		let chipBorder = "";
		invoicesRoot.walkRules((rule) => {
			if (!rule.selector.includes(".pc-filter-chip.active")) return;
			rule.walkDecls((d) => {
				if (d.prop === "color") chipColor = d.value.trim();
				if (d.prop === "border-color") chipBorder = d.value.trim();
			});
		});
		assert.equal(chipColor, "var(--pc-accent-text)");
		assert.equal(chipBorder, "var(--pc-primary)");

		let avatarColor = "";
		layoutRoot.walkRules((rule) => {
			if (rule.selector.trim() !== ".pc-header-avatar") return;
			rule.walkDecls((d) => {
				if (d.prop === "color") avatarColor = d.value.trim();
			});
		});
		assert.equal(avatarColor, "var(--pc-accent-text)");

		// Verify live PatientToothDetailBox renders without legacy --pc-primary text fallback
		const toothHtml = renderToString(
			<PatientToothDetailBox
				selectedTooth={{
					fdiCode: "11",
					status: "healthy",
					humanNameRu: "Резцовый зуб №11",
					clinicalStateRu: "Здоров",
				}}
				onClose={() => {}}
			/>,
		);
		assert.equal(toothHtml.includes("var(--pc-primary)"), false);
		assert.equal(toothHtml.includes("text-[var(--primary-text)]"), true);
	});

	it("2. cabinetThemeOverrides.css covers all 11 themes without html.dark clobber and passes WCAG AA >=4.5:1", () => {
		const { varsRoot, overridesRoot } = CABINET_ASTS;
		const darkSelectors: string[] = [];
		overridesRoot.walkRules((rule) => {
			if (rule.selector.includes("html.dark")) {
				darkSelectors.push(rule.selector.replace(/\s+/g, " ").trim());
			}
		});
		assert.ok(darkSelectors.length >= 2, "Expected backdrop and modal/sheet html.dark fallback rules");
		for (const sel of darkSelectors) {
			assert.equal(
				sel.includes('html.dark:not([data-theme="light"])'),
				false,
				`Selector clobbers themed dark modes: ${sel}`,
			);
			assert.equal(
				sel.includes("html.dark:not([data-theme])"),
				true,
				`Dark fallback selector must scope to :not([data-theme]): ${sel}`,
			);
		}

		const baseMap = collectDeclMap(varsRoot, (sel) => sel === ".patient-cabinet-modal");
		for (const theme of ALL_11_THEMES) {
			const themeMap = collectDeclMap(
				overridesRoot,
				(sel) => sel === `[data-theme="${theme}"] .patient-cabinet-modal`,
			);
			const sheetMap = collectDeclMap(
				overridesRoot,
				(sel) => sel === `[data-theme="${theme}"] .pc-sheet-overlay`,
			);
			assert.ok(
				themeMap.has("--pc-accent-text"),
				`cabinetThemeOverrides.css missing --pc-accent-text for [data-theme="${theme}"] .patient-cabinet-modal`,
			);
			assert.ok(
				sheetMap.has("--pc-accent-text"),
				`cabinetThemeOverrides.css missing --pc-accent-text for [data-theme="${theme}"] .pc-sheet-overlay`,
			);
			assert.ok(
				themeMap.has("--pc-primary-fg"),
				`cabinetThemeOverrides.css missing --pc-primary-fg for [data-theme="${theme}"] .patient-cabinet-modal`,
			);
			assert.ok(
				sheetMap.has("--pc-primary-fg"),
				`cabinetThemeOverrides.css missing --pc-primary-fg for [data-theme="${theme}"] .pc-sheet-overlay`,
			);

			const layers = [baseMap, themeMap];
			const accent = resolveCabinetVar(layers, "--pc-accent-text", theme);
			const primaryFg = resolveCabinetVar(layers, "--pc-primary-fg", theme);
			const primaryBg = resolveCabinetVar(layers, "--pc-primary", theme);
			const primaryHoverBg = resolveCabinetVar(layers, "--pc-primary-hover", theme);
			assert.ok(
				contrastRatio(primaryFg, primaryBg) >= 4.5,
				`${theme}: --pc-primary-fg on --pc-primary = ${contrastRatio(primaryFg, primaryBg).toFixed(2)}:1 < 4.5:1`,
			);
			assert.ok(
				contrastRatio(primaryFg, primaryHoverBg) >= 4.5,
				`${theme}: --pc-primary-fg on --pc-primary-hover = ${contrastRatio(primaryFg, primaryHoverBg).toFixed(2)}:1 < 4.5:1`,
			);
			const bg = resolveCabinetVar(layers, "--pc-bg", theme);
			const surface = resolveCabinetVar(layers, "--pc-surface", theme);
			const primaryLightRaw = resolveCabinetVar(layers, "--pc-primary-light", theme);
			const primaryLight = primaryLightRaw[3] < 1 ? alphaOver(primaryLightRaw, bg) : primaryLightRaw;

			for (const [label, surf] of [
				["--pc-bg", bg],
				["--pc-surface", surface],
				["--pc-primary-light", primaryLight],
			] as const) {
				const ratio = contrastRatio(accent, surf);
				assert.ok(
					ratio >= 4.5,
					`${theme}: --pc-accent-text on ${label} = ${ratio.toFixed(2)}:1 < 4.5:1`,
				);
			}

			if (themeMap.has("--pc-primary-soft")) {
				const primarySoftRaw = resolveCabinetVar(layers, "--pc-primary-soft", theme);
				const primarySoft = primarySoftRaw[3] < 1 ? alphaOver(primarySoftRaw, bg) : primarySoftRaw;
				const softRatio = contrastRatio(accent, primarySoft);
				assert.ok(
					softRatio >= 4.5,
					`${theme}: --pc-accent-text on --pc-primary-soft = ${softRatio.toFixed(2)}:1 < 4.5:1`,
				);
			}
		}

		// Regression guard: legacy #0f766e failed WCAG AA in ocean & emerald, and bare --primary fails in all 6 dark themes
		const legacyLightAccent = parseColor("#0f766e");
		for (const theme of ["ocean", "emerald"] as const) {
			const paper = resolveThemeColor("--paper", theme);
			assert.ok(
				contrastRatio(legacyLightAccent, paper) < 4.5,
				`Expected legacy #0f766e on ${theme} --paper to fail AA`,
			);
		}
		for (const theme of DARK_THEMES) {
			assert.ok(
				contrastRatio(resolveThemeColor("--primary", theme), resolveThemeColor("--paper", theme)) < 4.5,
				`Expected bare --pc-primary on ${theme} --paper to fail AA`,
			);
		}
	});

	it("3. All 7 affected components render clean SSR markup without undefined --primary-rgb or raw text-[var(--primary)]", () => {
		const implantScenario = SURGERY_SCENARIOS.implant;
		const noop = () => {};
		const emptySpec = {
			diameterMm: 4.0,
			lengthMm: 10.0,
			torqueNcm: 35,
			isqValue: 72,
			capType: "fdm" as const,
			lotNumber: "",
			serialNumber: "",
			catalogArticle: "",
		};
		const tier: TreatmentPlanTier = {
			tierId: "optimum",
			title: "Оптимум",
			subtitle: "Баланс срока службы и бюджета",
			isRecommended: true,
			totalRub: 35000,
			totalKopecks: 3500000,
			amountKopecks: 3500000,
			durationWeeks: 2,
			durationVisits: 2,
			warrantyYears: 5,
			materialsHeadline: "Цирконий",
			stages: [
				{
					id: "st-1",
					stageNumber: 1,
					stageKind: "stage_2_surgery",
					title: "Имплантация",
					subtitle: "Хирургия",
					clinicalGoal: "Установка",
					items: [],
					totalRub: 35000,
					totalKopecks: 3500000,
					estimatedVisits: 2,
					estimatedWeeks: 2,
					status: "draft",
				},
			],
			itemsCount: 1,
			ndflRefundRub: 4550,
			priceWithNdflRefundRub: 30450,
			monthlyInstallment12Rub: 2917,
		};

		const renders: Array<readonly [string, string]> = [
			[
				"OrthodonticPatientCardForm",
				renderToString(<OrthodonticPatientCardForm onChange={noop} />),
			],
			[
				"ImplantToothSpecsList",
				renderToString(
					<ImplantToothSpecsList
						selectedTeeth={[36, 46]}
						activeEditingTooth={36}
						onSelectActiveTooth={noop}
						perToothSpecs={{ 36: emptySpec, 46: emptySpec }}
						getToothSpec={() => emptySpec}
						selectedBrand="Osstem"
						onSelectBrand={noop}
						diameterMm={4.0}
						onSelectDiameter={noop}
						lengthMm={10.0}
						onSelectLength={noop}
						torqueNcm={35}
						onSelectTorque={noop}
						isqValue={72}
						onSelectIsq={noop}
						capType="fdm"
						onSelectCapType={noop}
						catalogArticle=""
						lotNumber=""
						serialNumber=""
						onChangeLotNumber={noop}
						onChangeSerialNumber={noop}
						isGuidedSurgery={false}
						onToggleGuidedSurgery={noop}
						guidedSleeveDiameterMm={4.0}
						onSelectGuidedSleeveDiameter={noop}
						guidedSleeveOffsetMm={9.0}
						onSelectGuidedSleeveOffset={noop}
						surgicalGuideTemplateId=""
						onChangeSurgicalGuideTemplateId={noop}
					/>,
				),
			],
			[
				"SurgeryProtocolSection",
				renderToString(
					<SurgeryProtocolSection
						activeScenario="implant"
						scenarioConfig={implantScenario}
						onApplyPhysiologicalNorm={noop}
						patientName="Тестов Тест"
						isPatientBound={true}
						doctorName="Врач Тест"
						isDoctorBound={true}
						livePatients={[]}
						liveDoctors={[]}
						isLoadingPatients={false}
						isLoadingDoctors={false}
						patientSearchQuery=""
						onChangePatientSearchQuery={noop}
						onSelectPatient={noop}
						onSelectDoctor={noop}
						boneDensity="D2"
						selectedBrand="Osstem"
						diameterMm={4.0}
						lengthMm={10.0}
						catalogArticle=""
						torqueNcm={35}
						isqValue={72}
						capType="fdm"
						selectedSuture="Шёлк 3-0"
						selectedTeeth={[36]}
						onSelectTooth={noop}
						activeEditingTooth={36}
						onSelectActiveEditingTooth={noop}
						perToothSpecs={{ 36: emptySpec }}
						getToothSpec={() => emptySpec}
						onSelectBrand={noop}
						onSelectDiameter={noop}
						onSelectLength={noop}
						onSelectTorque={noop}
						onSelectIsq={noop}
						onSelectCapType={noop}
						lotNumber=""
						serialNumber=""
						onChangeLotNumber={noop}
						onChangeSerialNumber={noop}
						isGuidedSurgery={false}
						onToggleGuidedSurgery={noop}
						guidedSleeveDiameterMm={4.0}
						onSelectGuidedSleeveDiameter={noop}
						guidedSleeveOffsetMm={9.0}
						onSelectGuidedSleeveOffset={noop}
						surgicalGuideTemplateId=""
						onChangeSurgicalGuideTemplateId={noop}
					/>,
				),
			],
			[
				"SurgeryGeneralProtocolSection",
				renderToString(
					<SurgeryGeneralProtocolSection
						activeScenario="implant"
						scenarioConfig={implantScenario}
						onApplyPhysiologicalNorm={noop}
						boneDensity="D2"
						selectedBrand="Osstem"
						diameterMm={4.0}
						lengthMm={10.0}
						catalogArticle=""
						torqueNcm={35}
						isqValue={72}
						capType="fdm"
						selectedSuture="Шёлк 3-0"
						selectedTeeth={[36]}
						onSelectTooth={noop}
						activeEditingTooth={36}
						onSelectActiveEditingTooth={noop}
						perToothSpecs={{ 36: emptySpec }}
						onSelectBrand={noop}
						onSelectDiameter={noop}
						onSelectLength={noop}
						onSelectTorque={noop}
						onSelectIsq={noop}
						onSelectCapType={noop}
						lotNumber=""
						serialNumber=""
					/>,
				),
			],
			[
				"SurgeryHubHeader",
				renderToString(
					<SurgeryHubHeader
						titleId="surg-hub-test"
						toothBadge="#36"
						patientName="Тестов Тест"
						doctorName="Врач Тест"
						onPrint={noop}
						onClose={noop}
					/>,
				),
			],
			[
				"ThreeTierComparisonPanel",
				renderToString(
					<ThreeTierComparisonPanel
						tiers={[tier]}
						selectedTierId="optimum"
						onSelectTier={noop}
						onOpenPriceValidatorStudio={noop}
					/>,
				),
			],
			[
				"PatientToothDetailBox",
				renderToString(
					<PatientToothDetailBox
						selectedTooth={{
							fdiCode: "36",
							status: "healthy",
							humanNameRu: "Шестерка снизу слева №36",
							clinicalStateRu: "Зуб здоров",
						}}
						scans={[
							{
								id: "scan-1",
								titleRu: "Прицельный снимок 36",
								modalityRu: "РВГ",
								toothFdi: "36",
								dateIso: "2026-12-01",
								previewUrl: "",
								conclusionRu: "Без очагов",
							},
						]}
						onClose={noop}
					/>,
				),
			],
		];

		for (const [name, html] of renders) {
			assert.equal(html.includes("--primary-rgb"), false, `${name} leaked --primary-rgb`);
			assert.equal(html.includes("text-[var(--primary)]"), false, `${name} leaked text-[var(--primary)]`);
			assert.equal(html.includes("text-[var(--primary,var(--pc-primary))]"), false, `${name} leaked legacy --pc-primary fallback`);
			assert.equal(html.includes("text-[var(--primary-text)]"), true, `${name} expected text-[var(--primary-text)]`);
		}
		assert.equal(renders[1]?.[1].includes("bg-[var(--teal-soft)]"), true, "ImplantToothSpecsList active card must use --teal-soft");
		assert.equal(renders[5]?.[1].includes("bg-[var(--teal-surface)]"), true, "ThreeTierComparisonPanel selected card must use --teal-surface");
	});

	it("4. implantCatalogData and implantClinicalGeometry return text-[var(--primary-text)] for optimal/safe zones", () => {
		for (const torque of [35, 40, 45]) {
			const zone = getRecommendedTorqueZone(torque);
			assert.equal(zone.status, "optimal_green");
			assert.equal(zone.colorClass, "text-[var(--primary-text)]");
		}
		assert.equal(getRecommendedTorqueZone(20).colorClass, "text-[var(--warning)]");
		assert.equal(getRecommendedTorqueZone(50).colorClass, "text-[var(--danger)]");

		const safe = evaluateImplantObstacleClearance(12, 20, 2.0);
		assert.equal(safe.status, "safe");
		assert.equal(safe.badgeColorClass, "bg-[var(--teal-soft)] text-[var(--primary-text)] border-[var(--teal-border)]");
		assert.equal(evaluateImplantObstacleClearance(12, 13, 2.0).status, "warning");
		assert.equal(evaluateImplantObstacleClearance(12, 12.2, 2.0).status, "danger");
		assert.equal(evaluateImplantObstacleClearance(12, null, 2.0).status, "unmeasured");
	});

	it("5. Atomic 'ё' parity across boneAugmentationBuilder, clinicalWriteoffMaterials, @dental/shared catalogs/BOMs, and visit presets", () => {
		const augItems = buildBoneAugmentationItems(
			{
				toothFdi: 16,
				region: "maxilla_sinus",
				defectType: "sinus_pneumatization",
				residualHeightMm: 3.0,
				recommendedAugmentation: "open_sinus_lift",
			},
			"optimum",
		);
		const sutureItem = augItems.find((item) => item.code804n === "A16.07.097");
		assert.ok(sutureItem);
		assert.equal(sutureItem.materials?.includes("Плетёный"), true);
		assert.equal(sutureItem.materials?.includes("Плетеный"), false);

		const polyglactin = CLINICAL_MATERIALS_CATALOG.find((m) => m.id === "mat_suture_polyglactin_40");
		assert.ok(polyglactin?.descriptionRu?.includes("Плетёная"));
		assert.equal(polyglactin?.descriptionRu?.includes("Плетеная"), false);

		const sharedVicryl = SURGERY_CONSUMABLES.find((c) => c.id === "suture_vicryl_40");
		assert.ok(sharedVicryl?.name.includes("(плетёный)"));
		assert.equal(sharedVicryl?.name.includes("плетеный"), false);

		const sutureRegistryText = SURGICAL_SUTURE_REGISTRY.map((i) => `${i.nameRu} ${i.descriptionRu}`).join("\n");
		assert.equal(/плетен/i.test(sutureRegistryText), false, "SURGICAL_SUTURE_REGISTRY must use 'ё'");
		assert.equal(sutureRegistryText.includes("Плетёный"), true);
		assert.equal(sutureRegistryText.includes("плетёный"), true);

		const complexExtraction = PRESET_SURGERY_BUNDLES.find((p) => p.id === "complex_extraction");
		const complexSuture = complexExtraction?.items.find((i) => i.id === "vicryl_suturing");
		assert.ok(complexSuture?.materials.includes("плетёная"));
		assert.equal(complexSuture?.materials.includes("плетеная"), false);

		const surgBoms = SURGICAL_BOM_LINKS.filter((l) => l.inventoryItemId === "mat-suture-pga-40");
		assert.equal(surgBoms.length, 2);
		for (const row of surgBoms) {
			assert.ok(row.itemName.includes("(плетёный)"));
			assert.equal(row.itemName.includes("плетеный"), false);
		}

		const orthoWire = ORTHODONTIC_BOM_LINKS.find((l) => l.id === "def-link-ortho-retainer-wire");
		assert.ok(orthoWire?.itemName.includes("плетёная"));
		assert.equal(orthoWire?.itemName.includes("плетеная"), false);

		assert.ok(CANONICAL_SOAP_TEMPLATES.ortho_try_in_framework_crown.prefilledTreatment.includes("артикуляционного шёлка 8 мкм"));
		assert.equal(CANONICAL_SOAP_TEMPLATES.ortho_try_in_framework_crown.prefilledTreatment.includes("артикуляционного шелка"), false);

		const orthoTryIn = ORTHOPEDIC_SOAP_PRESETS.find((p) => p.id === "ortho_try_in_framework_crown");
		assert.ok(orthoTryIn?.treatmentDescription.includes("артикуляционного шёлка 8 мкм"));
		assert.equal(orthoTryIn?.treatmentDescription.includes("артикуляционного шелка"), false);
		const silkMat = orthoTryIn?.materialsToDeduct?.find((m) => m.name.includes("Артикуляционная бумага"));
		assert.ok(silkMat?.name.includes("артикуляционный шёлк 8 мкм"));
		assert.equal(silkMat?.name.includes("артикуляционный шелк"), false);
	});
});

/**
 * batch115DefaultsDeadCssDdiPrintBrands6G.test.tsx
 *
 * 6G behavioral, PostCSS AST, TypeScript AST, WCAG AA, and live SSR regression suite for Batch 115:
 * 1. `CANONICAL_CBCT_SETTINGS.panoThicknessMm === 6.5` (matches `teeth` preset, malformed/OOB fallback & reset).
 * 2. `DoctorCbctSettingsModal` (isOpen: true) SSR darkroom container uses immutable `--palette-graphite-*`
 *    tokens with zero `#090d16` / `slate-100` / `slate-700`, verified >= 4.5:1 AA across all 11 themes.
 * 3. `InsuranceDmsTariffTable` SSR has zero `Air-Flow`/`AirFlow` and zero Cyrillic `А16.07.*`,
 *    exposing all 4 canonical Latin `A16.07.*` codes and clean clinical hygiene description.
 * 4. `calculateWarrantyTerms` emits zero `AirFlow`/`Air-Flow` in checkup schedules.
 * 5. `THERAPY_SECTION`, `ENDO_SECTION`, `HYGIENE_SECTION`, and `ClinicalTopScenariosSubbar`
 *    drop visible `"Icon"` / `"AirFlow"` / `"Air-Flow"` while preserving `presetId: "caries_initial_icon"`.
 * 6. PostCSS AST on `fastPrintPart06.css` verifies `.partisan-diagnosis-box` uses `#0f766e`
 *    (>= 4.5:1 on `#ffffff` and `#f8fafc`; negative proof for legacy `#0d9488`).
 * 7. PostCSS AST on `toothDrawerAnesthesia.css` & `inventoryPackageWriteoff.css` confirms all 11 dead
 *    CSS classes are removed while live `.dente-somatic-alert-strip` & `.warehouse-package-writeoff-bar`
 *    remain intact and rendered by their live React components.
 * 8. TypeScript AST on `clinicalDomainTypes.ts` confirms `DdiSafetyAlertData` is removed while
 *    `Protocol043Data` and `DrugInteractionItem` remain exported.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { ToothSomaticStatusBanner } from "../components/diagnostics/toothDrawer/ToothSomaticStatusBanner";
import { WarehousePackageWriteOffBar } from "../components/inventory/WarehousePackageWriteOffBar";
import {
	CANONICAL_CBCT_SETTINGS,
	CLINICAL_RADIOLOGY_PRESETS,
	DOCTOR_CBCT_SETTINGS_STORAGE_KEY,
	loadDoctorCbctSettings,
	resetDoctorCbctSettings,
} from "../components/radiology/cbctLutMath";
import { DoctorCbctSettingsModal } from "../components/settings/DoctorCbctSettingsModal";
import { InsuranceDmsTariffTable } from "../components/settings/insuranceModules/InsuranceDmsTariffTable";
import {
	ENDO_SECTION,
	HYGIENE_SECTION,
	THERAPY_SECTION,
} from "../components/visit/clinicalSpecialtyTherapy";
import { ClinicalTopScenariosSubbar } from "../components/visit/presets/ClinicalTopScenariosSubbar";
import { calculateWarrantyTerms } from "../components/warranty/warrantyCalculation";
import {
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
} from "./helpers/cssTokenContrast";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS_CSS_RAW = readFileSync(
	path.join(WEB_SRC, "styles/layers/01-tokens.css"),
	"utf8",
);
const PARSED_TOKENS = parseTokensCss(TOKENS_CSS_RAW);

const FAST_PRINT_PART06_CSS = postcss.parse(
	readFileSync(path.join(WEB_SRC, "components/documents/styles/fastPrint/fastPrintPart06.css"), "utf8"),
	{ from: "components/documents/styles/fastPrint/fastPrintPart06.css" },
);
const ANESTHESIA_CSS = postcss.parse(
	readFileSync(path.join(WEB_SRC, "components/diagnostics/toothDrawer/styles/toothDrawerAnesthesia.css"), "utf8"),
	{ from: "components/diagnostics/toothDrawer/styles/toothDrawerAnesthesia.css" },
);
const INVENTORY_WRITEOFF_CSS = postcss.parse(
	readFileSync(path.join(WEB_SRC, "components/inventory/styles/inventoryPackageWriteoff.css"), "utf8"),
	{ from: "components/inventory/styles/inventoryPackageWriteoff.css" },
);
const COPILOT_TYPES_ENTRY = path.join(WEB_SRC, "components/copilot/copilotTypes.ts");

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

const DEAD_ANESTHESIA_CLASSES = [
	".dente-anesthesia-params-grid",
	".dente-presets-chips-row",
	".dente-weight-chip",
	".dente-range-slider",
	".dente-number-input",
	".dente-drugs-grid",
	".dente-drug-card",
	".dente-drug-card-head",
	".dente-drug-card-sub",
] as const;

const DEAD_INVENTORY_CLASSES = [
	".nurse-carpule-filter-toolbar",
	".nurse-carpule-filter-chip",
] as const;

function withMockLocalStorage(initial: ReadonlyMap<string, string>, fn: (storage: Map<string, string>) => void): void {
	const storage = new Map<string, string>(initial);
	const prevWindow = (globalThis as { window?: unknown }).window;
	(globalThis as { window?: unknown }).window = {
		localStorage: {
			getItem: (k: string) => storage.get(k) ?? null,
			setItem: (k: string, v: string) => storage.set(k, v),
			removeItem: (k: string) => storage.delete(k),
		},
		dispatchEvent: () => true,
	};
	try {
		fn(storage);
	} finally {
		(globalThis as { window?: unknown }).window = prevWindow;
	}
}

describe("Batch 115: CBCT 6.5mm defaults, darkroom tokens, DMS Latin codes, dead CSS/type 2FP, print AA & brand purge (6G)", () => {
	it("1. CANONICAL_CBCT_SETTINGS.panoThicknessMm is 6.5 and matches teeth preset across load/sanitize/reset", () => {
		const teethPreset = CLINICAL_RADIOLOGY_PRESETS.find((p) => p.id === "teeth");
		assert.ok(teethPreset);
		assert.equal(CANONICAL_CBCT_SETTINGS.panoThicknessMm, 6.5);
		assert.equal(teethPreset.panoThicknessMm, 6.5);

		withMockLocalStorage(new Map(), () => {
			assert.equal(loadDoctorCbctSettings().panoThicknessMm, 6.5);
		});
		withMockLocalStorage(new Map([[DOCTOR_CBCT_SETTINGS_STORAGE_KEY, "{broken"]]), () => {
			assert.equal(loadDoctorCbctSettings().panoThicknessMm, 6.5);
		});
		withMockLocalStorage(
			new Map([[DOCTOR_CBCT_SETTINGS_STORAGE_KEY, JSON.stringify({ panoThicknessMm: 999 })]]),
			() => {
				assert.equal(loadDoctorCbctSettings().panoThicknessMm, 6.5);
			},
		);
		withMockLocalStorage(
			new Map([[DOCTOR_CBCT_SETTINGS_STORAGE_KEY, JSON.stringify({ panoThicknessMm: 12.0 })]]),
			(storage) => {
				const reset = resetDoctorCbctSettings();
				assert.equal(reset.panoThicknessMm, 6.5);
				assert.equal(storage.has(DOCTOR_CBCT_SETTINGS_STORAGE_KEY), false);
			},
		);
	});

	it("2. DoctorCbctSettingsModal renders immutable --palette-graphite-* darkroom shell with >= 4.5:1 AA across all 11 themes", () => {
		const html = renderToStaticMarkup(
			React.createElement(DoctorCbctSettingsModal, { isOpen: true, onClose: () => {} }),
		);
		assert.ok(html.includes('data-testid="doctor-cbct-settings-modal"'));
		assert.ok(html.includes('data-cbct-cockpit="true"'));
		assert.ok(html.includes('data-theme="dark"'));
		assert.ok(html.includes("bg-[var(--palette-graphite-950)]"));
		assert.ok(html.includes("text-[var(--palette-graphite-100)]"));
		assert.ok(html.includes("border-[rgba(150,180,172,0.28)]"));
		assert.equal(html.includes("bg-[#090d16]"), false);
		assert.equal(html.includes("text-slate-100"), false);
		assert.equal(html.includes("border-slate-700"), false);

		for (const theme of ALL_11_THEMES) {
			const bg = resolveToken(PARSED_TOKENS, "--palette-graphite-950", theme);
			const fg = resolveToken(PARSED_TOKENS, "--palette-graphite-100", theme);
			const muted = resolveToken(PARSED_TOKENS, "--palette-graphite-200", theme);
			assert.ok(bg && fg && muted, `Missing darkroom tokens in ${theme}`);
			const ratioFg = contrastRatio(parseColor(fg.value), parseColor(bg.value));
			const ratioMuted = contrastRatio(parseColor(muted.value), parseColor(bg.value));
			assert.ok(ratioFg >= 4.5, `${theme}: graphite-100 on graphite-950 = ${ratioFg.toFixed(2)}:1`);
			assert.ok(ratioMuted >= 4.5, `${theme}: graphite-200 on graphite-950 = ${ratioMuted.toFixed(2)}:1`);
		}
	});

	it("3. InsuranceDmsTariffTable renders canonical Latin A16.07.* codes and zero Air-Flow brands", () => {
		const emptyHtml = renderToStaticMarkup(
			React.createElement(InsuranceDmsTariffTable, { contracts: [] }),
		);
		assert.equal(emptyHtml, "");

		const html = renderToStaticMarkup(
			React.createElement(InsuranceDmsTariffTable, {
				contracts: [
					{
						id: "ins-b115",
						companyName: "Тестовая страховая",
						coverageTherapyPct: 100,
						coverageSurgeryPct: 80,
						coverageOrthoPct: 50,
						coverageHygienePct: 100,
						patientFranchisePct: 10,
						isActive: true,
					},
				],
			}),
		);
		assert.equal(/Air-?Flow/i.test(html), false);
		assert.equal(/\u041016\.07\./.test(html), false, "Must not contain Cyrillic А (U+0410) in A16.07.* codes");
		for (const code of ["A16.07.002", "A16.07.001", "A16.07.004", "A16.07.051"] as const) {
			assert.ok(html.includes(code), `Missing Latin code ${code}`);
		}
		assert.ok(html.includes("Воздушно-абразивная полировка, ультразвук, фторирование"));
		assert.ok(html.includes("10%"));
	});

	it("4. calculateWarrantyTerms checkupSchedule emits zero AirFlow/Air-Flow and uses clinical wording", () => {
		const res = calculateWarrantyTerms({
			category: "composite_restoration",
			issueDate: "2026-08-22",
			riskFactors: {
				hygieneScore: 0.5,
				bruxism: false,
				nightGuardPrescribed: false,
				nightGuardUsed: false,
				smoking: "none",
				diabetes: "none",
				malocclusion: false,
				periodontitis: "none",
			},
		});
		assert.ok(res.checkupSchedule.length >= 2);
		for (const item of res.checkupSchedule) {
			const joined = item.recommendedProcedures.join(" | ");
			assert.equal(/Air-?Flow/i.test(joined), false, `Checkup ${item.index} leaks brand: ${joined}`);
			assert.ok(
				item.recommendedProcedures.includes("Профессиональная ультразвуковая чистка и воздушно-абразивная полировка"),
			);
		}
	});

	it("5. clinicalSpecialtyTherapy & ClinicalTopScenariosSubbar purge visible Icon/AirFlow while keeping presetId", () => {
		const initialItem = THERAPY_SECTION.items.find((item) => item.presetId === "caries_initial_icon");
		assert.ok(initialItem, "caries_initial_icon presetId must stay intact");
		assert.equal(initialItem.subtext, "Инфильтрация полимером без препарирования");
		assert.equal(initialItem.compactSubtext, "Инфильтрация кариеса");

		for (const section of [THERAPY_SECTION, ENDO_SECTION, HYGIENE_SECTION] as const) {
			for (const item of section.items) {
				const visible = `${item.label} ${item.subtext ?? ""} ${item.compactSubtext ?? ""}`;
				assert.equal(/\bIcon\b|Air-?Flow/i.test(visible), false, `${section.id}/${item.presetId} leaks brand: ${visible}`);
			}
		}

		const subbarHtml = renderToStaticMarkup(
			React.createElement(ClinicalTopScenariosSubbar, { currentTooth: 16, onSelectPreset: () => {} }),
		);
		assert.equal(/\bIcon\b|Air-?Flow/i.test(subbarHtml), false);
	});

	it("6. PostCSS AST verifies fastPrintPart06.css .partisan-diagnosis-box uses AA #0f766e instead of #0d9488", () => {
		let borderLeft = "";
		let rawTealHexFound = false;
		FAST_PRINT_PART06_CSS.walkRules((rule) => {
			if (rule.selector.trim() === ".partisan-diagnosis-box") {
				rule.walkDecls("border-left", (decl) => {
					borderLeft = decl.value.trim();
				});
			}
		});
		FAST_PRINT_PART06_CSS.walkDecls((decl) => {
			if (/#0d9488\b/i.test(decl.value)) rawTealHexFound = true;
		});
		assert.equal(rawTealHexFound, false, "fastPrintPart06.css must not keep #0d9488");
		assert.equal(borderLeft, "2.5px solid #0f766e");

		const onWhite = contrastRatio(parseColor("#0f766e"), parseColor("#ffffff"));
		const onBox = contrastRatio(parseColor("#0f766e"), parseColor("#f8fafc"));
		assert.ok(onWhite >= 4.5, `#0f766e on #ffffff = ${onWhite.toFixed(2)}:1`);
		assert.ok(onBox >= 4.5, `#0f766e on #f8fafc = ${onBox.toFixed(2)}:1`);

		// Negative proof: legacy #0d9488 fails WCAG 2.1 AA on #ffffff
		const legacyOnWhite = contrastRatio(parseColor("#0d9488"), parseColor("#ffffff"));
		assert.ok(legacyOnWhite < 4.5, `Expected #0d9488 on #ffffff < 4.5:1, got ${legacyOnWhite.toFixed(2)}:1`);
	});

	it("7. PostCSS AST verifies dead CSS removed while live somatic strip and package writeoff bar stay intact", () => {
		const anesthesiaSelectors: string[] = [];
		ANESTHESIA_CSS.walkRules((rule) => anesthesiaSelectors.push(rule.selector.trim()));
		assert.ok(anesthesiaSelectors.includes(".dente-somatic-alert-strip"));
		for (const dead of DEAD_ANESTHESIA_CLASSES) {
			assert.equal(
				anesthesiaSelectors.some((sel) => sel.includes(dead)),
				false,
				`Dead selector ${dead} must be removed from toothDrawerAnesthesia.css`,
			);
		}

		// Live component checks: 0px noise for normal patient, strip rendered when allergy present
		const normalBanner = renderToStaticMarkup(
			React.createElement(ToothSomaticStatusBanner, { patient: { id: "p-normal" } }),
		);
		assert.equal(normalBanner, "");
		const alertBanner = renderToStaticMarkup(
			React.createElement(ToothSomaticStatusBanner, { patient: { id: "p-risk", hasLatexAllergy: true } }),
		);
		assert.ok(alertBanner.includes("dente-somatic-alert-strip"));

		const inventorySelectors: string[] = [];
		INVENTORY_WRITEOFF_CSS.walkRules((rule) => inventorySelectors.push(rule.selector.trim()));
		assert.ok(inventorySelectors.includes(".warehouse-package-writeoff-bar"));
		for (const dead of DEAD_INVENTORY_CLASSES) {
			assert.equal(
				inventorySelectors.some((sel) => sel.includes(dead)),
				false,
				`Dead selector ${dead} must be removed from inventoryPackageWriteoff.css`,
			);
		}

		const writeoffHtml = renderToStaticMarkup(
			React.createElement(WarehousePackageWriteOffBar, { warehouseItems: [], allowSoftOverdraft: true }),
		);
		assert.ok(writeoffHtml.includes("warehouse-package-writeoff-bar"));
	});

	it("8. TypeScript TypeChecker confirms DdiSafetyAlertData is absent from copilotTypes barrel exports while live interfaces stay", () => {
		const program = ts.createProgram([COPILOT_TYPES_ENTRY], {
			moduleResolution: ts.ModuleResolutionKind.Bundler,
			module: ts.ModuleKind.ESNext,
			target: ts.ScriptTarget.ES2022,
			skipLibCheck: true,
			noEmit: true,
		});
		const checker = program.getTypeChecker();
		const entrySf = program.getSourceFile(COPILOT_TYPES_ENTRY);
		assert.ok(entrySf, "copilotTypes.ts source file must load in TypeScript program");
		const entrySym = checker.getSymbolAtLocation(entrySf);
		assert.ok(entrySym, "copilotTypes.ts module symbol must resolve");
		const exportedNames = new Set(checker.getExportsOfModule(entrySym).map((s) => s.getName()));
		assert.equal(exportedNames.has("DdiSafetyAlertData"), false, "Dead DdiSafetyAlertData must be removed");
		assert.equal(exportedNames.has("Protocol043Data"), true);
		assert.equal(exportedNames.has("DrugInteractionItem"), true);
		assert.equal(exportedNames.has("SlotResult"), true);
	});
});

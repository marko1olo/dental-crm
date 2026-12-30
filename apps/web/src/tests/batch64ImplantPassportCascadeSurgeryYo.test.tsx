/**
 * batch64ImplantPassportCascadeSurgeryYo.test.tsx
 *
 * Behavioral, PostCSS cascade-layer, 11-theme WCAG 2.1 AA, and surgery 'ё' parity tests for Batch 64:
 * 1. ImplantPassportCard: zero text-[var(--primary)], zero undefined --primary-rgb,
 *    fill="var(--primary-fg)" on active SVG tooth (>=4.5:1 across all 11 themes vs var(--paper) failure in 6 dark themes),
 *    preserves brand text, A5 print markup, and QR verification block.
 * 2. CSS Cascade Layers (PostCSS AST): verifies layer order in styles/index.css, confirms zero !important
 *    and zero legacy hex on .document-manual-override in layer(legacy) (dente-redesign.css + modules/dente/documents.css),
 *    so layer(overrides) contrast-fixes.css wins; verifies all 6 dark themes + html.dark use --teal-text.
 * 3. AuditTrailMetricsGrid: renders var(--teal-text) without #0284c7 fallback and passes AA across all 11 themes.
 * 4. cabinetButtons.css: .pc-btn-outline uses var(--pc-accent-text) (passes AA across all 11 themes incl. cyber_xray,
 *    emerald, ocean, sakura; old --pc-primary fails in all 6 dark themes).
 * 5. Atomic suture 'ё' ('плетёный', 'Шёлк 3-0') stays synchronized across catalog, financials, bars,
 *    and resolveSurgicalNormProtocolText().
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToString } from "react-dom/server";
import postcss, { type Root } from "postcss";
import { CANONICAL_SURGICAL_OPERATION_NORMS } from "@dental/shared";
import { ImplantPassportCard } from "../components/implants/ImplantPassportCard";
import { createDefaultPassportRecord } from "../components/implants/implantQuickPresets";
import { AuditTrailMetricsGrid } from "../components/security/auditTrailHubModalModules/AuditTrailMetricsGrid";
import {
	CANONICAL_SURGERY_BASE_KIT_COST_RUB,
	SURGERY_SUTURE_CATALOG,
	calculateSurgeryFinancials,
} from "../components/surgery/surgeryCatalogData";
import { VisitSurgeryImplantBar } from "../components/visit/surgery/VisitSurgeryImplantBar";
import { ExtractionHemostasisSelector } from "../components/visit/surgery/barModules/ExtractionHemostasisSelector";
import { resolveSurgicalNormProtocolText } from "../components/visit/surgery/modules/useVisitSurgeryState";
import { setRuntimeDemoMode } from "../lib/demoMode";
import {
	collectWcagFailures,
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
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
const LIGHT_THEMES = ["light", "calm_teal", "contrast", "sakura", "warm_sand"] as const;
const DARK_THEMES = ["dark", "night", "oled", "ocean", "emerald", "cyber_xray"] as const;

function parseCss(relPath: string): Root {
	return postcss.parse(readFileSync(path.join(WEB_SRC, relPath), "utf8"), { from: relPath });
}

function resolveColor(token: string, theme: (typeof ALL_11_THEMES)[number]): Rgba {
	const resolved = resolveToken(PARSED_TOKENS, token, theme);
	assert.ok(resolved, `Missing token ${token} in theme ${theme}`);
	return parseColor(resolved.value);
}

function findMatchingRules(
	root: Root,
	predicate: (selector: string) => boolean,
): Array<{ selector: string; decls: Map<string, { value: string; important: boolean }> }> {
	const found: Array<{ selector: string; decls: Map<string, { value: string; important: boolean }> }> = [];
	root.walkRules((rule) => {
		const normalizedSelector = rule.selector.replace(/\s+/g, " ").trim();
		if (!predicate(normalizedSelector)) return;
		const decls = new Map<string, { value: string; important: boolean }>();
		rule.walkDecls((decl) => {
			decls.set(decl.prop.trim().toLowerCase(), {
				value: decl.value.trim(),
				important: Boolean(decl.important),
			});
		});
		found.push({ selector: normalizedSelector, decls });
	});
	return found;
}

describe("Batch64: ImplantPassport WCAG AA, CSS Cascade, Audit/Cabinet tokens, and Surgery 'ё' parity", () => {
	it("1. ImplantPassportCard renders zero text-[var(--primary)], zero --primary-rgb, AA SVG tooth fill, and keeps brand/QR intact", () => {
		const filledData = {
			...createDefaultPassportRecord({
				toothFdi: 46,
				brand: "Osstem",
				patientName: "Тестовый Пациент",
				doctorName: "Воронов Алексей",
			}),
			model: "TS III",
			diameterMm: 4.0,
			lengthMm: 10.0,
			torqueNcm: 35,
			boneDensity: "D2",
			capType: "fdm" as const,
			isqDay0: 75,
			lotNumber: "LOT-2026-01",
			serialNumber: "SN-001",
			expirationDate: "2030-01-01",
			osteointegrationExpectedDate: "2027-04-01",
			passportId: "IMP-2026-0001",
		};
		const filledHtml = renderToString(<ImplantPassportCard data={filledData} />);
		const blankHtml = renderToString(
			<ImplantPassportCard
				data={createDefaultPassportRecord({ toothFdi: null, brand: "", patientName: "" })}
			/>,
		);

		for (const [label, html] of [
			["filled", filledHtml],
			["blank", blankHtml],
		] as const) {
			assert.equal(html.includes("text-[var(--primary)]"), false, `${label}: raw text-[var(--primary)] leaked`);
			assert.equal(html.includes("--primary-rgb"), false, `${label}: undefined --primary-rgb leaked`);
			assert.equal(html.includes("text-[var(--primary-text)]"), true, `${label}: expected text-[var(--primary-text)]`);
			assert.equal(html.includes('data-testid="passport-qr-verification"'), true, `${label}: QR block must stay intact`);
		}
		assert.equal(filledHtml.includes("Osstem TS III"), true, "Brand/model must remain untouched");
		assert.equal(filledHtml.includes("IMP-2026-0001"), true, "Passport ID must remain intact");
		assert.equal(filledHtml.includes("bg-[var(--teal-soft)]"), true);
		assert.equal(filledHtml.includes("border-[var(--teal-border)]"), true);
		assert.equal(filledHtml.includes('fill="var(--primary-fg)"'), true);
		assert.equal(/<text[^>]*fill="var\(--paper\)"/.test(filledHtml), false, "Active SVG tooth <text> must not use fill=var(--paper)");
		assert.equal(filledHtml.includes("bg-[var(--primary)] border-[var(--primary)] text-[var(--primary-fg)]"), true);
		assert.equal(filledHtml.includes("bg-[var(--primary)] border-[var(--primary)] text-white"), false);

		for (const theme of ALL_11_THEMES) {
			const failures = collectWcagFailures(
				PARSED_TOKENS,
				theme,
				[
					["--primary-text", "--paper"],
					["--primary-text", "--paper-soft"],
					["--primary-text", "--teal-soft"],
					["--primary-fg", "--primary"],
				],
				["--paper", "--paper-soft"],
			);
			assert.deepEqual(failures, [], `ImplantPassportCard WCAG AA failures in ${theme}: ${failures.join("; ")}`);
		}
		for (const darkTheme of DARK_THEMES) {
			assert.ok(
				contrastRatio(resolveColor("--paper", darkTheme), resolveColor("--primary", darkTheme)) < 4.5,
				`Expected SVG var(--paper) on var(--primary) to fail AA in ${darkTheme}`,
			);
			assert.ok(
				contrastRatio(resolveColor("--primary", darkTheme), resolveColor("--paper-soft", darkTheme)) < 4.5,
				`Expected raw text-[var(--primary)] on --paper-soft to fail AA in ${darkTheme}`,
			);
		}
	});

	it("2. CSS Cascade Layers (PostCSS AST): layer(legacy) drops !important/hex so layer(overrides) wins across all 6 dark themes", () => {
		const indexRoot = parseCss("styles/index.css");
		let layerOrder = "";
		let redesignLayer = "";
		let docsFacadeLayer = "";
		let contrastFixesLayer = "";
		indexRoot.walkAtRules("layer", (atRule) => {
			if (!atRule.nodes && atRule.params.includes("legacy")) {
				layerOrder = atRule.params.replace(/\s+/g, " ").trim();
			}
		});
		indexRoot.walkAtRules("import", (atRule) => {
			const match = /layer\(([^)]+)\)/.exec(atRule.params);
			const layerName = match?.[1]?.trim() ?? "";
			if (atRule.params.includes("./dente-redesign.css")) redesignLayer = layerName;
			if (atRule.params.includes("./modules/documents.css")) docsFacadeLayer = layerName;
			if (atRule.params.includes("./contrast-fixes.css")) contrastFixesLayer = layerName;
		});
		assert.equal(layerOrder, "tokens, base, legacy, components, utilities, overrides");
		assert.equal(redesignLayer, "legacy");
		assert.equal(docsFacadeLayer, "legacy");
		assert.equal(contrastFixesLayer, "overrides");

		// Verify dente-redesign.css and modules/dente/documents.css have zero !important & zero hard hex on .document-manual-override
		for (const rel of ["styles/dente-redesign.css", "styles/modules/dente/documents.css"] as const) {
			const root = parseCss(rel);
			const cardRules = findMatchingRules(root, (s) => s === ".document-manual-override");
			const summaryRules = findMatchingRules(root, (s) => s === ".document-manual-override > summary");
			assert.equal(cardRules.length, 1, `${rel} must define .document-manual-override`);
			assert.equal(summaryRules.length, 1, `${rel} must define .document-manual-override > summary`);
			for (const rule of [...cardRules, ...summaryRules]) {
				for (const [prop, entry] of rule.decls.entries()) {
					assert.equal(entry.important, false, `${rel} ${rule.selector} { ${prop} } must not use !important in layer(legacy)`);
					assert.equal(/#(?:f8fafc|e2e8f0|0f172a)\b/i.test(entry.value), false, `${rel} ${prop} must not hardcode legacy hex`);
				}
			}
			assert.equal(cardRules[0]?.decls.get("background")?.value, "var(--paper-soft)");
			assert.equal(cardRules[0]?.decls.get("border")?.value, "1px solid var(--line)");
		}

		// Verify dark selectors in both documentsPayloadCard.css and modules/dente/documents.css cover all 6 dark themes + html.dark with --teal-text
		for (const [rel, matchSel] of [
			["styles/documentStyles/documentsPayloadCard.css", ".document-factory .document-manual-override summary"],
			["styles/modules/dente/documents.css", ".document-manual-override > summary"],
		] as const) {
			const root = parseCss(rel);
			const darkRules = findMatchingRules(
				root,
				(s) => s.includes(matchSel) && s.includes('[data-theme="dark"]'),
			);
			assert.equal(darkRules.length, 1, `Expected 1 dark override block in ${rel}`);
			const sel = darkRules[0]?.selector ?? "";
			const colorDecl = darkRules[0]?.decls.get("color");
			for (const darkTheme of DARK_THEMES) {
				assert.ok(sel.includes(`[data-theme="${darkTheme}"]`), `${rel} dark block missing ${darkTheme}`);
			}
			assert.ok(sel.includes("html.dark"), `${rel} dark block missing html.dark`);
			assert.equal(colorDecl?.value, "var(--teal-text)");
			assert.equal(colorDecl?.important, false);
		}

		// Verify layer(overrides) contrast-fixes.css wins cleanly (zero !important needed once legacy !important removed)
		const cfRoot = parseCss("styles/contrast-fixes.css");
		const cfCard = findMatchingRules(
			cfRoot,
			(s) => s.includes(".document-manual-override") && !s.includes("summary") && s.includes("html.dark"),
		);
		const cfSummary = findMatchingRules(
			cfRoot,
			(s) => s.includes(".document-manual-override summary") && s.includes("html.dark"),
		);
		assert.equal(cfCard.length, 1);
		assert.equal(cfSummary.length, 1);
		for (const darkTheme of DARK_THEMES) {
			assert.ok(cfCard[0]?.selector.includes(`[data-theme="${darkTheme}"]`), `contrast-fixes.css missing ${darkTheme} card`);
			assert.ok(cfSummary[0]?.selector.includes(`[data-theme="${darkTheme}"]`), `contrast-fixes.css missing ${darkTheme} summary`);
			const failures = collectWcagFailures(
				PARSED_TOKENS,
				darkTheme,
				[
					["--teal-text", "--paper-soft"],
					["--teal-text", "--surface-100"],
				],
				["--paper", "--paper-soft"],
			);
			assert.deepEqual(failures, [], `Dark summary AA failed in ${darkTheme}: ${failures.join("; ")}`);
		}
		assert.equal(cfCard[0]?.decls.get("background")?.value, "var(--surface-100)");
		assert.equal(cfSummary[0]?.decls.get("color")?.value, "var(--teal-text)");

		// Verify docNavPart09.css intentional unlayered flattening inside .documents-panel remains intact
		const nav09Root = parseCss("components/documents/styles/navigation/docNavPart09.css");
		const flattenRules = findMatchingRules(nav09Root, (s) => s === ".documents-panel .document-manual-override");
		assert.equal(flattenRules[0]?.decls.get("background")?.value, "transparent");
	});

	it("3. AuditTrailMetricsGrid renders var(--teal-text) without #0284c7 fallback and passes AA across all 11 themes", () => {
		const htmlWithAnomaly = renderToString(
			<AuditTrailMetricsGrid
				metrics={{ total: 10, viewCards: 4, bills: 3, consents: 2, anomaliesCount: 1 }}
			/>,
		);
		const htmlClean = renderToString(
			<AuditTrailMetricsGrid
				metrics={{ total: 5, viewCards: 2, bills: 1, consents: 2, anomaliesCount: 0 }}
			/>,
		);
		for (const html of [htmlWithAnomaly, htmlClean]) {
			assert.equal(html.includes("var(--teal-text)"), true);
			assert.equal(html.includes("var(--teal,"), false);
			assert.equal(html.includes("#0284c7"), false);
		}
		for (const theme of ALL_11_THEMES) {
			const failures = collectWcagFailures(
				PARSED_TOKENS,
				theme,
				[
					["--teal-text", "--surface"],
					["--ok-fg", "--surface"],
					["--info-fg", "--surface"],
					["--bad-fg", "--paper-strong"],
				],
				["--paper", "--paper-strong"],
			);
			assert.deepEqual(failures, [], `AuditTrailMetricsGrid AA failed in ${theme}: ${failures.join("; ")}`);
		}
	});

	it("4. cabinetButtons.css .pc-btn-outline uses var(--pc-accent-text) and passes AA across all 11 themes (incl. cyber_xray, emerald, ocean)", () => {
		const buttonsRoot = parseCss("components/portal/patientCabinet/cabinetStyles/cabinetButtons.css");
		const overridesRoot = parseCss("components/portal/patientCabinet/cabinetStyles/cabinetThemeOverrides.css");
		const varsRoot = parseCss("components/portal/patientCabinet/cabinetStyles/cabinetThemeVariables.css");

		const outlineRules = findMatchingRules(buttonsRoot, (s) => s === ".pc-btn-outline");
		assert.equal(outlineRules.length, 1);
		assert.equal(outlineRules[0]?.decls.get("color")?.value, "var(--pc-accent-text)");
		assert.equal(outlineRules[0]?.decls.get("border")?.value, "1.5px solid var(--pc-primary)");

		const baseAccent = findMatchingRules(varsRoot, (s) => s.includes(".patient-cabinet-modal"))[0]?.decls.get("--pc-accent-text")?.value;
		const darkAccent = findMatchingRules(
			overridesRoot,
			(s) => s.includes('[data-theme="dark"] .patient-cabinet-modal'),
		)[0]?.decls.get("--pc-accent-text")?.value;
		const cyberAccentDecl = findMatchingRules(
			overridesRoot,
			(s) => s.includes('[data-theme="cyber_xray"] .patient-cabinet-modal'),
		)[0]?.decls.get("--pc-accent-text")?.value;
		assert.equal(baseAccent, "#0f766e");
		assert.equal(darkAccent, "#5eead4");
		assert.equal(cyberAccentDecl, "var(--teal-text)");

		for (const theme of LIGHT_THEMES) {
			const fg = parseColor(baseAccent!);
			for (const surfaceTok of ["--paper", "--paper-soft"] as const) {
				const ratio = contrastRatio(fg, resolveColor(surfaceTok, theme));
				assert.ok(ratio >= 4.5, `${theme} .pc-btn-outline on ${surfaceTok} = ${ratio.toFixed(2)}:1 < 4.5:1`);
			}
		}
		for (const theme of DARK_THEMES) {
			const fg = theme === "cyber_xray" ? resolveColor("--teal-text", theme) : parseColor(darkAccent!);
			for (const surfaceTok of ["--paper", "--paper-soft"] as const) {
				const ratio = contrastRatio(fg, resolveColor(surfaceTok, theme));
				assert.ok(ratio >= 4.5, `${theme} .pc-btn-outline on ${surfaceTok} = ${ratio.toFixed(2)}:1 < 4.5:1`);
			}
			assert.ok(
				contrastRatio(resolveColor("--primary", theme), resolveColor("--paper", theme)) < 4.5,
				`Regression guard: --pc-primary fails AA as text on ${theme} --paper`,
			);
		}
	});

	it("5. Atomic 'ё' suture names ('плетёный', 'Шёлк 3-0') stay synchronized across catalog, financials, bars, and resolveSurgicalNormProtocolText", () => {
		const pga = SURGERY_SUTURE_CATALOG.find((s) => s.id === "sut-pga-40");
		const silk = SURGERY_SUTURE_CATALOG.find((s) => s.id === "sut-silk-30");
		assert.equal(pga?.name, "Полигликолид / ПГА 4-0 (плетёный)");
		assert.equal(silk?.name, "Шёлк 3-0");

		setRuntimeDemoMode(true);
		try {
			const pgaFin = calculateSurgeryFinancials({
				scenario: "implant",
				sutureName: "Полигликолид / ПГА 4-0 (плетёный)",
			});
			const silkFin = calculateSurgeryFinancials({
				scenario: "implant",
				sutureName: "Шёлк 3-0",
			});
			assert.equal(pgaFin.consumablesCostRub, CANONICAL_SURGERY_BASE_KIT_COST_RUB + 950);
			assert.equal(silkFin.consumablesCostRub, CANONICAL_SURGERY_BASE_KIT_COST_RUB + 750);
		} finally {
			setRuntimeDemoMode(null);
		}

		const implantPgaHtml = renderToString(
			<VisitSurgeryImplantBar
				implantBrand=""
				setImplantBrand={() => {}}
				implantDiameter={0}
				setImplantDiameter={() => {}}
				implantLength={0}
				setImplantLength={() => {}}
				implantTorque={0}
				setImplantTorque={() => {}}
				implantIsq={0}
				setImplantIsq={() => {}}
				implantCap=""
				setImplantCap={() => {}}
				implantSuture="Полигликолид / ПГА 4-0 (плетёный)"
				setImplantSuture={() => {}}
				onApplyPreset={() => {}}
			/>,
		);
		const pgaBtn = implantPgaHtml.match(/<button[^>]*data-testid="btn-suture-pga_4-0"[^>]*>/);
		assert.ok(pgaBtn?.[0]?.includes('aria-pressed="true"'), "PGA 4-0 chip must match 'плетёный' key");
		assert.ok(implantPgaHtml.includes("ПГА 4-0 (плетёный)"));
		assert.ok(implantPgaHtml.includes("Шёлк 3-0"));
		assert.equal(implantPgaHtml.includes("плетеный"), false);
		assert.equal(implantPgaHtml.includes("Шелк 3-0"), false);

		const extractionSilkHtml = renderToString(
			<ExtractionHemostasisSelector
				selectedHemostasis={[]}
				sutureMaterial="Шёлк 3-0"
				onToggleHemostasis={() => {}}
				onSelectSutureMaterial={() => {}}
			/>,
		);
		assert.ok(extractionSilkHtml.includes("ПГА 4-0 (плетёный)"));
		assert.ok(extractionSilkHtml.includes("Шёлк 3-0"));
		assert.equal(extractionSilkHtml.includes("плетеный"), false);
		assert.equal(extractionSilkHtml.includes("Шелк 3-0"), false);
		const silkBtn = extractionSilkHtml.match(/<button[^>]*data-testid="btn-suture-Шёлк-3-0"[^>]*>/);
		assert.ok(silkBtn?.[0]?.includes('aria-pressed="true"'), "ExtractionHemostasisSelector must select 'Шёлк 3-0'");

		const extractionNorm = CANONICAL_SURGICAL_OPERATION_NORMS.find((n) => n.category === "extraction");
		assert.ok(extractionNorm);
		const protocol = resolveSurgicalNormProtocolText({
			norm: extractionNorm,
			effectiveTooth: 36,
			implantBrand: "",
			implantDiameter: 0,
			implantLength: 0,
			implantTorque: 0,
			implantIsq: 0,
			implantCap: "",
			implantSuture: "",
		});
		assert.ok(protocol.includes("Полигликолид / ПГА 4-0 (плетёный)"));
		assert.equal(protocol.includes("плетеный"), false);
	});
});

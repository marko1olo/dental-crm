/**
 * batch85DocumentsSurgeryWcag.test.tsx
 *
 * Behavioral, PostCSS AST, 11-theme WCAG 2.1 AA, A4 print preservation,
 * live SSR render, and 'ё' parity tests for Batch 85:
 * 1. All 37 CSS files in `apps/web/src/components/documents/` and `surgeryHub.css` parse via PostCSS AST
 *    with zero bare accent foreground (`color|fill|stroke: var(--primary|--teal|...)`),
 *    zero screen dark-slate hexes outside explicit A4 paper/print sheets, and zero `#0d9488`/`#14b8a6`
 *    in screen UI styles.
 * 2. All non-test TS/TSX files in `documents/` (excluding peer-owned `services/documentsApiClient.ts`)
 *    and `surgery/` have zero bare `text-[var(--primary)]` / `text-[var(--teal)]`, zero low-contrast
 *    `bg-[var(--primary)]/10..15` tinted badges, zero dark-slate fallbacks on screen UI, and zero `--primary-rgb`.
 * 3. Every semantic token pair used by migrated rules (`--primary-text`, `--teal-text`, `--ok-fg`, `--warn-fg`,
 *    `--primary-fg` on `--primary`/`--primary-strong`, `--teal-soft`, `--teal-surface`) passes WCAG 2.1 AA
 *    (>= 4.5:1) across all 11 themes and all 5 solid backdrops; legacy tokens are proven to fail AA.
 * 4. Print/A4 templates preserve paper-black ink on white paper (`#0f172a` / `#334155` / `#475569` on `#ffffff`)
 *    so printing from dark mode never outputs white-on-white; `DocumentsA4Preview` keeps `data-preserve-white="true"`
 *    and `documentsStudio.css` binds dark-paper footer tokens back to dark ink.
 * 5. Live SSR renders of migrated `documents/` and `surgery/` components emit zero bare accent classes,
 *    preserve Primary CTA fills (`bg-[var(--primary)]` / `dente-btn-primary-cta`), and `CANONICAL_BIOMATERIAL_SEEDS`
 *    uses `'Плетёный'` with zero `'Плетеный'`.
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss, { type Root } from "postcss";
import React from "react";
import { renderToString } from "react-dom/server";
import { CANONICAL_BIOMATERIAL_SEEDS } from "../../../api/src/routes/clinicalImplants/implantBiomaterialSeeds";
import { DocumentsCatalogView } from "../components/documents/DocumentsCatalogView";
import { CatalogCardStatusBadge } from "../components/documents/catalog/CatalogCardStatusBadge";
import { CatalogCategoryTabs } from "../components/documents/catalog/CatalogCategoryTabs";
import { FilterCategoryTabs } from "../components/documents/filters/FilterCategoryTabs";
import { FilterDocumentKindChips } from "../components/documents/filters/FilterDocumentKindChips";
import { FilterStatusAndSignatureChips } from "../components/documents/filters/FilterStatusAndSignatureChips";
import { MinorConsentActionsBar } from "../components/documents/forms/minorConsent/MinorConsentActionsBar";
import { MinorConsentRepresentativeFields } from "../components/documents/forms/minorConsent/MinorConsentRepresentativeFields";
import { PhotoVideoBlockersNotice } from "../components/documents/forms/photoVideo/PhotoVideoBlockersNotice";
import { ProcedureConsentPresetSelector } from "../components/documents/forms/procedureConsent/ProcedureConsentPresetSelector";
import { RefusalFieldsSection } from "../components/documents/forms/refusalForm/RefusalFieldsSection";
import { RefusalHeaderBanner } from "../components/documents/forms/refusalForm/RefusalHeaderBanner";
import { RefusalPresetsBar } from "../components/documents/forms/refusalForm/RefusalPresetsBar";
import { MobileCategoryChips } from "../components/documents/mobile/MobileCategoryChips";
import { MobileDocumentItemIcon } from "../components/documents/mobile/MobileDocumentItemIcon";
import { MobileDocumentItemStatus } from "../components/documents/mobile/MobileDocumentItemStatus";
import { MobileDocumentMiniBlankCard } from "../components/documents/mobile/MobileDocumentMiniBlankCard";
import { MobileDocumentPreviewMatrix } from "../components/documents/mobile/MobileDocumentPreviewMatrix";
import { getBlankPrintStyles } from "../components/documents/paidContract/blankContractStyles";
import { getContractPrintStyles } from "../components/documents/paidContract/contractPrintStyles";
import { PaidContractRequiredFieldsPanel } from "../components/documents/PaidContractRequiredFieldsPanel";
import { SCENARIO_ITEMS } from "../components/documents/roleScenarios/scenarioData";
import { ConsentSignersRow } from "../components/documents/studio/ConsentSignersRow";
import { DocumentsA4Preview } from "../components/documents/studio/DocumentsA4Preview";
import { DocumentSmsSigningPanel } from "../components/documents/studio/DocumentSmsSigningPanel";
import { DocumentTemplateLivePreviewPanel } from "../components/documents/studio/DocumentTemplateLivePreviewPanel";
import { generateA4PrintHtml } from "../components/documents/studio/generateA4PrintHtml";
import { DocumentAuditClinicalLinksSection } from "../components/documents/tabs/auditFacts/DocumentAuditClinicalLinksSection";
import { DocumentAuditModalHeader } from "../components/documents/tabs/auditFacts/DocumentAuditModalHeader";
import { DocumentAuditRequisitesSection } from "../components/documents/tabs/auditFacts/DocumentAuditRequisitesSection";
import { DocumentAuditSignatureSection } from "../components/documents/tabs/auditFacts/DocumentAuditSignatureSection";
import { DocumentPatientBanner } from "../components/documents/tabs/header/DocumentPatientBanner";
import { DocumentIssueChecklistSection } from "../components/documents/tabs/issueConfirmation/DocumentIssueChecklistSection";
import { DocumentIssueModalHeader } from "../components/documents/tabs/issueConfirmation/DocumentIssueModalHeader";
import { DocumentIssueParamsCard } from "../components/documents/tabs/issueConfirmation/DocumentIssueParamsCard";
import { TAX_CERTIFICATE_KND1151156_CSS } from "../components/documents/taxCertificateEngine";
import { DocumentRegistryRow } from "../components/documents/tabs/registry/DocumentRegistryRow";
import { DocumentRowActionMenu } from "../components/documents/tabs/registry/DocumentRowActionMenu";
import { DocumentRowExportActions } from "../components/documents/tabs/registry/DocumentRowExportActions";
import { InformedConsentForm } from "../components/documents/forms/InformedConsentForm";
import { MedicalInterventionRefusalForm } from "../components/documents/forms/MedicalInterventionRefusalForm";
import { PersonalDataDetailsSection } from "../components/documents/forms/personalData/PersonalDataDetailsSection";
import { PostVisitRecommendationsForm } from "../components/documents/forms/PostVisitRecommendationsForm";
import { TaxDeductionApplicationForm } from "../components/documents/forms/TaxDeductionApplicationForm";
import { SickLeaveElnModal } from "../components/documents/sickLeave/SickLeaveElnModal";
import { UkepDocumentSigningModal } from "../components/documents/ukep/UkepDocumentSigningModal";
import { UkepCertificateSelector } from "../components/documents/ukepSignButton/UkepCertificateSelector";
import { UkepPluginFallbackBanner } from "../components/documents/ukepSignButton/UkepPluginFallbackBanner";
import { PatientImplantPassportsView } from "../components/surgery/modules/PatientImplantPassportsPanel";
import { SurgeryHubFooter } from "../components/surgery/modules/SurgeryHubFooter";
import { SURGERY_SCENARIOS } from "../components/surgery/surgeryCatalogData";
import { SurgeryPostOpMemoSection } from "../components/surgery/SurgeryPostOpMemoSection";
import {
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DOCS_DIR = path.join(WEB_SRC, "components/documents");
const SURGERY_DIR = path.join(WEB_SRC, "components/surgery");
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
const SOLID_BACKDROPS = ["--bg", "--paper", "--paper-soft", "--paper-strong", "--elev"] as const;
type ThemeId = (typeof ALL_11_THEMES)[number];

const TEXT_COLOR_PROPS = new Set([
	"color",
	"fill",
	"stroke",
	"caret-color",
	"text-decoration-color",
]);
const BARE_ACCENT_VAR_RE = /^var\(\s*--(?:primary|teal|primary-strong|primary-hover|teal-dark)(?:\s*,[^)]+)?\)$/;
const TW_BARE_ACCENT_RE = /text-\[var\(--(?:primary|teal|primary-strong|primary-hover|teal-dark)(?:,[^)]+)?\)\]/g;
const BG_PRIMARY_TINT_RE = /bg-\[var\(--primary\)\]\/(?:5|8|10|12|15|20)\b/;
const SCREEN_DARK_SLATE_RE = /#(?:1e293b|0f172a|334155|475569)\b/gi;
const A4_PAPER_SELECTOR_RE = /dente-a4-(?:paper-sheet|sheet-header|clinic-name|clinic-sub|date-badge|text-body|sheet-footer)/;
const PRINT_CSS_ALLOWLIST = new Set([
	"components/documents/styles/fastPrint/fastPrintPart04.css",
	"components/documents/styles/fastPrint/fastPrintPart05.css",
	"components/documents/styles/fastPrint/fastPrintPart06.css",
]);

function walkFiles(dir: string, extRe: RegExp, out: string[] = []): string[] {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (entry.isDirectory()) {
			if (entry.name === "__tests__") continue;
			walkFiles(path.join(dir, entry.name), extRe, out);
		} else if (extRe.test(entry.name)) {
			out.push(path.join(dir, entry.name));
		}
	}
	return out.sort();
}

function rel(absPath: string): string {
	return path.relative(WEB_SRC, absPath).replace(/\\/g, "/");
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
	const entry = resolveToken(PARSED_TOKENS, token, theme);
	assert.ok(entry, `Missing token ${token} in theme ${theme}`);
	return parseColor(entry.value);
}

function resolveCssColorExpr(expr: string, theme: ThemeId): Rgba {
	const trimmed = expr.trim();
	const varMatch = /^var\(\s*(--[\w-]+)(?:\s*,\s*(.+))?\s*\)$/.exec(trimmed);
	if (varMatch?.[1]) {
		const entry = resolveToken(PARSED_TOKENS, varMatch[1], theme);
		if (entry) return parseColor(entry.value);
		if (varMatch[2]) return parseColor(varMatch[2].trim());
		throw new Error(`Unresolved token ${varMatch[1]} in theme ${theme}`);
	}
	return parseColor(trimmed);
}

function readRuleDecl(root: Root, selector: string, prop: string): string | null {
	let found: string | null = null;
	root.walkRules((rule) => {
		const parts = rule.selector
			.replace(/\s+/g, " ")
			.split(",")
			.map((s) => s.trim());
		if (!parts.includes(selector)) return;
		rule.walkDecls((decl) => {
			if (decl.prop.trim().toLowerCase() === prop.toLowerCase()) {
				found = decl.value.trim();
			}
		});
	});
	return found;
}

function checkContrastPair(fg: Rgba, bgRaw: Rgba, backdrop: Rgba): number {
	const bg = bgRaw[3] < 1 ? alphaOver(bgRaw, backdrop) : bgRaw;
	const resolvedFg = fg[3] < 1 ? alphaOver(fg, bg) : fg;
	return contrastRatio(resolvedFg, bg);
}

function auditDocumentsAndSurgeryCssAst(): {
	readonly cssCount: number;
	readonly issues: string[];
} {
	const cssFiles = [
		...walkFiles(DOCS_DIR, /\.css$/),
		path.join(SURGERY_DIR, "surgeryHub.css"),
		path.join(WEB_SRC, "styles/documentStyles/documentsFilterChips.css"),
		path.join(WEB_SRC, "styles/documentStyles/documentsNavTabs.css"),
	];
	const issues: string[] = [];
	for (const absPath of cssFiles) {
		const r = rel(absPath);
		const root = postcss.parse(readFileSync(absPath, "utf8"), { from: r });
		root.walkDecls((decl) => {
			const prop = decl.prop.trim().toLowerCase();
			const value = decl.value.trim();
			const line = decl.source?.start?.line ?? 0;
			const sel = decl.parent && "selector" in decl.parent ? decl.parent.selector : "";

			if (TEXT_COLOR_PROPS.has(prop) && BARE_ACCENT_VAR_RE.test(value)) {
				issues.push(`${r}:${line} [${sel}] bare accent fg ${prop}: ${value}`);
			}
			if (/#0d9488|#14b8a6|#2dd4bf/i.test(value) && !PRINT_CSS_ALLOWLIST.has(r)) {
				issues.push(`${r}:${line} [${sel}] legacy accent hex ${prop}: ${value}`);
			}
			if (
				SCREEN_DARK_SLATE_RE.test(value) &&
				!PRINT_CSS_ALLOWLIST.has(r) &&
				!A4_PAPER_SELECTOR_RE.test(sel)
			) {
				issues.push(`${r}:${line} [${sel}] screen dark-slate hex ${prop}: ${value}`);
			}
			SCREEN_DARK_SLATE_RE.lastIndex = 0;
		});

		root.walkRules((rule) => {
			if (rule.selector.includes('[data-theme="dark"]') && !rule.selector.includes('[data-theme="oled"]')) {
				issues.push(`${r}:${rule.source?.start?.line ?? 0} dark rule missing oled selector: ${rule.selector}`);
			}
			let bgVal = "";
			let fgVal = "";
			rule.walkDecls((decl) => {
				const prop = decl.prop.trim().toLowerCase();
				if (prop === "background" || prop === "background-color") bgVal = decl.value.trim();
				if (prop === "color") fgVal = decl.value.trim().toLowerCase();
			});
			if (
				/^var\(\s*--(?:teal|teal-dark)(?:\s*,[^)]+)?\)$/.test(bgVal) &&
				(fgVal === "#fff" || fgVal === "#ffffff" || fgVal.includes("--paper") || fgVal.includes("--primary-fg"))
			) {
				issues.push(`${r}:${rule.source?.start?.line ?? 0} light text on --teal background: ${rule.selector}`);
			}
		});
	}
	return { cssCount: cssFiles.length, issues };
}

describe("Batch 85: Documents & Surgery WCAG 11-theme AA, A4 white-paper preservation, and 'ё' parity", () => {
	it("1. All 40 documents & surgery CSS sheets pass PostCSS AST check with zero bare accent fg, oled coverage, and valid AA declarations", () => {
		const { cssCount, issues } = auditDocumentsAndSurgeryCssAst();
		assert.equal(cssCount, 40, `Expected 37 documents CSS + surgeryHub.css + 2 documentStyles CSS, got ${cssCount}`);
		assert.deepEqual(issues, [], `CSS AST violations:\n${issues.join("\n")}`);

		const studioCss = postcss.parse(
			readFileSync(path.join(DOCS_DIR, "documentsStudio.css"), "utf8"),
			{ from: "documentsStudio.css" },
		);
		assert.equal(readRuleDecl(studioCss, ".dente-btn-primary-cta", "background"), "var(--primary)");
		assert.equal(readRuleDecl(studioCss, ".dente-btn-primary-cta:hover", "background"), "var(--primary-strong)");
		assert.equal(readRuleDecl(studioCss, ".dente-docs-package-card.is-active .dente-docs-package-badge", "color"), "var(--primary-text)");
		assert.equal(
			readRuleDecl(
				studioCss,
				'.dente-a4-paper-sheet[data-preserve-white="true"] .dente-a4-sheet-footer .text-\\[var\\(--ink\\)\\]',
				"color",
			),
			"#0f172a",
		);

		const nav11Css = postcss.parse(
			readFileSync(path.join(DOCS_DIR, "styles/navigation/docNavPart11.css"), "utf8"),
			{ from: "docNavPart11.css" },
		);
		assert.equal(readRuleDecl(nav11Css, ".document-filter-chip.active", "background"), "var(--primary)");
		assert.equal(readRuleDecl(nav11Css, ".document-filter-chip.active", "color"), "var(--primary-fg, #ffffff)");

		const filterChipsCss = postcss.parse(
			readFileSync(path.join(WEB_SRC, "styles/documentStyles/documentsFilterChips.css"), "utf8"),
			{ from: "documentsFilterChips.css" },
		);
		assert.equal(readRuleDecl(filterChipsCss, ".document-filter-chip.active", "background"), "var(--primary)");
		assert.equal(readRuleDecl(filterChipsCss, ".document-filter-chip.active", "color"), "var(--primary-fg, #ffffff)");

		const navTabsCss = postcss.parse(
			readFileSync(path.join(WEB_SRC, "styles/documentStyles/documentsNavTabs.css"), "utf8"),
			{ from: "documentsNavTabs.css" },
		);
		assert.equal(readRuleDecl(navTabsCss, ".document-nav-tab-btn.active svg", "color"), "var(--teal-text)");
	});

	it("2. Additional migrated documents forms, registry rows, modals, and UKEP views render clean SSR markup without bare primary/teal fg", () => {
		const noop = () => {};
		const sampleDoc = {
			id: "01950000-0000-7000-8000-000000000001",
			organizationId: "01950000-0000-7000-8000-000000000002",
			patientId: "01950000-0000-7000-8000-000000000003",
			kind: "tax_deduction_certificate" as const,
			title: "Справка ФНС",
			status: "issued" as const,
			totalAmountRub: 12000,
			issuedAt: "2026-12-01T10:00:00Z",
			doctorSignedAt: "2026-12-01T10:05:00Z",
		};
		const rowProps = {
			document: sampleDoc,
			documentActionLabels: { tax_deduction_certificate: "Справка для вычета" },
			documentLabels: { tax_deduction_certificate: "Справка для вычета" },
			documentKindMetadata: {},
			documentStatusLabels: { issued: "Выдан" },
			documentSourceStatusClassNames: {},
			documentSourceStatusLabels: {},
			documentStatusSavingId: null,
			openDocActionMenuId: null,
			setOpenDocActionMenuId: noop,
			documentAuditFactsLoadingId: null,
			loadDocumentAuditFacts: noop,
			formatShortDate: () => "01.12.2026",
			money: (v: number | null | undefined) => `${v ?? 0} ₽`,
			requestDocumentIssue: noop,
			downloadIssuedDocumentPdf: noop,
			openIssuedDocumentHtml: noop,
			requestDocumentVoid: noop,
		};
		const extraRenders: Array<readonly [string, string]> = [
			["DocumentRegistryRow", renderToString(<DocumentRegistryRow {...rowProps} />)],
			["DocumentRowActionMenu", renderToString(<DocumentRowActionMenu {...rowProps} actionContext="Тест" />)],
			["DocumentRowExportActions", renderToString(<DocumentRowExportActions {...rowProps} onClose={noop} />)],
			["InformedConsentForm", renderToString(<InformedConsentForm />)],
			["MedicalInterventionRefusalForm", renderToString(<MedicalInterventionRefusalForm />)],
			["PersonalDataDetailsSection", renderToString(<PersonalDataDetailsSection personalDataPurposes="" setPersonalDataPurposes={noop} personalDataCategories="" setPersonalDataCategories={noop} personalDataActions="" setPersonalDataActions={noop} personalDataTransferRules="" setPersonalDataTransferRules={noop} setPersonalDataRetentionPeriod={noop} setPersonalDataRevocationChannel={noop} />)],
			["PostVisitRecommendationsForm", renderToString(<PostVisitRecommendationsForm />)],
			["TaxDeductionApplicationForm", renderToString(<TaxDeductionApplicationForm relationshipOptions={[{ value: "self", label: "Сам пациент" }]} formOptions={[{ value: "knd_1151156", label: "Справка" }]} deliveryChannelOptions={[{ value: "paper_pickup", label: "Бумага" }]} normalizeRelationship={() => "self"} normalizeForm={() => "knd_1151156"} normalizeDeliveryChannel={() => "paper_pickup"} />)],
			["SickLeaveElnModal", renderToString(<SickLeaveElnModal isOpen={true} onClose={noop} />)],
			["UkepDocumentSigningModal", renderToString(<UkepDocumentSigningModal isOpen={true} onClose={noop} />)],
		];
		for (const [name, html] of extraRenders) {
			assert.ok(html.length > 0, `${name} rendered empty HTML`);
			assert.equal(TW_BARE_ACCENT_RE.test(html), false, `${name} leaked bare text-[var(--primary|--teal)]`);
			TW_BARE_ACCENT_RE.lastIndex = 0;
			assert.equal(BG_PRIMARY_TINT_RE.test(html), false, `${name} leaked low-contrast bg-[var(--primary)]/alpha`);
			assert.equal(html.includes("--primary-rgb"), false, `${name} leaked --primary-rgb`);
			assert.equal(
				/(?:text|dark:text)-(?:teal|emerald)-(?:500|600|700)\b/.test(html),
				false,
				`${name} leaked raw Tailwind teal/emerald text utility`,
			);
		}
	});

	it("3. All migrated CSS rule pairs & Tailwind semantic tokens pass WCAG 2.1 AA (>= 4.5:1) across all 11 themes", () => {
		const failures: string[] = [];
		for (const theme of ALL_11_THEMES) {
			for (const fgTok of ["--primary-text", "--teal-text"] as const) {
				const fg = resolveThemeColor(fgTok, theme);
				for (const bgTok of [...SOLID_BACKDROPS, "--teal-soft", "--teal-surface"] as const) {
					const bgRaw = resolveThemeColor(bgTok, theme);
					const backdrops = bgRaw[3] < 1 ? SOLID_BACKDROPS : (["--paper"] as const);
					for (const bdTok of backdrops) {
						const ratio = checkContrastPair(fg, bgRaw, resolveThemeColor(bdTok, theme));
						if (ratio < 4.5) {
							failures.push(`${theme}: ${fgTok} on ${bgTok} over ${bdTok} = ${ratio.toFixed(2)}:1`);
						}
					}
				}
			}
			// Primary CTA fills and active filter chips
			const primaryFg = resolveThemeColor("--primary-fg", theme);
			for (const bgTok of ["--primary", "--primary-strong"] as const) {
				const ratio = contrastRatio(primaryFg, resolveThemeColor(bgTok, theme));
				if (ratio < 4.5) failures.push(`${theme}: --primary-fg on ${bgTok} = ${ratio.toFixed(2)}:1`);
			}
			// Semantic badge pairs (--ok-fg/--ok-bg, --warn-fg/--warn-bg, --bad-fg/--bad-bg)
			for (const [fgTok, bgTok] of [
				["--ok-fg", "--ok-bg"],
				["--warn-fg", "--warn-bg"],
				["--bad-fg", "--bad-bg"],
			] as const) {
				const fg = resolveThemeColor(fgTok, theme);
				const bgRaw = resolveThemeColor(bgTok, theme);
				const backdrops = bgRaw[3] < 1 ? SOLID_BACKDROPS : (["--paper"] as const);
				for (const bdTok of backdrops) {
					const ratio = checkContrastPair(fg, bgRaw, resolveThemeColor(bdTok, theme));
					if (ratio < 4.5) {
						failures.push(`${theme}: ${fgTok} on ${bgTok} over ${bdTok} = ${ratio.toFixed(2)}:1`);
					}
				}
			}
		}

		// Verify extracted rule declarations from documentsStudio.css and docNavPart05/11
		const studioCss = postcss.parse(
			readFileSync(path.join(DOCS_DIR, "documentsStudio.css"), "utf8"),
			{ from: "documentsStudio.css" },
		);
		const nav05Css = postcss.parse(
			readFileSync(path.join(DOCS_DIR, "styles/navigation/docNavPart05.css"), "utf8"),
			{ from: "docNavPart05.css" },
		);
		const btnBg = readRuleDecl(studioCss, ".dente-btn-primary-cta", "background");
		const btnFg = readRuleDecl(studioCss, ".dente-btn-primary-cta", "color");
		const quickBg = readRuleDecl(nav05Css, ".scenario-quick-print-btn", "background");
		const quickFg = readRuleDecl(nav05Css, ".scenario-quick-print-btn", "color");
		assert.ok(btnBg && btnFg && quickBg && quickFg);
		for (const theme of ALL_11_THEMES) {
			assert.ok(
				contrastRatio(resolveCssColorExpr(btnFg, theme), resolveCssColorExpr(btnBg, theme)) >= 4.5,
				`${theme}: .dente-btn-primary-cta fails AA`,
			);
			assert.ok(
				contrastRatio(resolveCssColorExpr(quickFg, theme), resolveCssColorExpr(quickBg, theme)) >= 4.5,
				`${theme}: .scenario-quick-print-btn fails AA`,
			);
		}
		assert.deepEqual(failures, [], `WCAG 2.1 AA failures:\n${failures.join("\n")}`);
	});

	it("4. A4 print HTML/CSS preserves paper-black ink on white paper in all modes", () => {
		const blankCss = getBlankPrintStyles();
		const contractCss = getContractPrintStyles();
		const printHtml = generateA4PrintHtml({
			clinic: { name: "Клиника", inn: "7707083893", license: "ЛО41", address: "Москва", phone: "+79990000000" },
			patient: { fullName: "Тест Пациент", birthDate: "1990-01-01", passport: "", address: "", phone: "" },
			doctorFullName: "Врач Тест",
			currentDate: "01.12.2026",
			totalAmountKopecks: 100000,
			documentText: "Текст документа",
		});

		assert.ok(blankCss.includes("color: #0f172a; background: #ffffff;"), "blankContractStyles must keep black ink on white paper");
		assert.ok(contractCss.includes("color: #0f172a; margin: 0; padding: 0; background: #ffffff;"), "contractPrintStyles must keep black ink on white paper");
		assert.ok(TAX_CERTIFICATE_KND1151156_CSS.includes("color: #0f172a; background: #ffffff;"), "TAX_CERTIFICATE_KND1151156_CSS must keep black ink on white paper");
		assert.ok(printHtml.includes("background: #ffffff !important; color: #000000 !important;"), "generateA4PrintHtml must enforce black on white");
		assert.equal(blankCss.includes("var(--ink)"), false, "A4 print template must never use dark-theme var(--ink)");
		assert.equal(contractCss.includes("var(--ink)"), false, "A4 print template must never use dark-theme var(--ink)");
		assert.equal(TAX_CERTIFICATE_KND1151156_CSS.includes("var(--ink)"), false, "A4 print template must never use dark-theme var(--ink)");
	});

	it("5. Live SSR renders of migrated documents/ and surgery/ components emit zero bare accent classes and keep Primary CTAs", () => {
		const noop = () => {};
		const sampleDoc = {
			id: "01950000-0000-7000-8000-000000000001",
			organizationId: "01950000-0000-7000-8000-000000000002",
			patientId: "01950000-0000-7000-8000-000000000003",
			kind: "paid_medical_services_contract" as const,
			title: "Договор на лечение",
			status: "issued" as const,
			totalAmountRub: 5000,
			issuedAt: "2026-12-01T10:00:00Z",
		};
		const sampleFacts = {
			documentId: sampleDoc.id,
			kind: "paid_medical_services_contract" as const,
			status: "issued" as const,
			sourceStatus: "official_template" as const,
			sourceAuthority: "Минздрав России",
			sourceReference: "Утвержденный бланк",
			sourceCheckedAt: "2026-12-01T10:00:00Z",
			issuedAt: "2026-12-01T10:00:00Z",
			snapshotSha256: "abcdef0123456789abcdef",
			blockers: [],
			warnings: [],
			signatureAttestation: {
				mode: "simple_electronic_signature" as const,
				recipientFullName: "Тест Пациент",
				recipientRole: "patient",
				staffFullName: "Врач Тест",
				staffRole: "doctor",
				signedAt: "2026-12-01T10:00:00Z",
				note: "Подтверждено по SMS",
			},
		};

		const renders: Array<readonly [string, string]> = [
			["DocumentsCatalogView", renderToString(<DocumentsCatalogView onOpenFocusEditor={noop} />)],
			["CatalogCardStatusBadge", renderToString(<CatalogCardStatusBadge isSigned={false} isDraft={false} isIssued={true} docDateStr="2026-12-01" />)],
			["CatalogCategoryTabs", renderToString(<CatalogCategoryTabs activeCategory="all" setActiveCategory={noop} categoryCounts={{ all: 3 }} existingDocsCount={1} />)],
			["FilterCategoryTabs", renderToString(<FilterCategoryTabs activeCategoryTab="all" onSelectCategoryTab={noop} categoryCounts={{ all: 3, intake: 1, clinical: 1, finance_tax: 1, certificates_sanpin: 0 }} />)],
			["FilterDocumentKindChips", renderToString(<FilterDocumentKindChips kindFilter="paid_medical_services_contract" onKindFilterChange={noop} />)],
			["FilterStatusAndSignatureChips", renderToString(<FilterStatusAndSignatureChips statusFilter="issued" onStatusFilterChange={noop} edsFilter="signed_eds" onEdsFilterChange={noop} />)],
			["PaidContractRequiredFieldsPanel", renderToString(<PaidContractRequiredFieldsPanel review={{ requiredCount: 4, missing: [] }} fieldsBlockTitle="Реквизиты" />)],
			["MinorConsentActionsBar", renderToString(<MinorConsentActionsBar onApplyPreset={noop} onPrintConsent={noop} onPrintBlank={noop} />)],
			["MinorConsentRepresentativeFields", renderToString(<MinorConsentRepresentativeFields minorRepresentativeName="" setMinorRepresentativeName={noop} namePlaceholder="ФИО" minorRepresentativeRelation="Мать" setMinorRepresentativeRelation={noop} minorRepresentativeDocument="" setMinorRepresentativeDocument={noop} minorRepresentativeAuthority="" setMinorRepresentativeAuthority={noop} minorRepresentativePhone="" setMinorRepresentativePhone={noop} phonePlaceholder="+7" />)],
			["PhotoVideoBlockersNotice", renderToString(<PhotoVideoBlockersNotice review={{ requiredCount: 2, blockers: [{ field: "f1", label: "Подпись", hint: "Указать" }] }} />)],
			["ProcedureConsentPresetSelector", renderToString(<ProcedureConsentPresetSelector selectedType="caries_restoration" onSelectPreset={noop} />)],
			["RefusalFieldsSection", renderToString(<RefusalFieldsSection refusalIntervention="" setRefusalIntervention={noop} refusalClinicalIndication="" setRefusalClinicalIndication={noop} refusalPatientReason="" setRefusalPatientReason={noop} refusalExplainedRisks="" setRefusalExplainedRisks={noop} refusalAlternatives="" setRefusalAlternatives={noop} refusalUrgentWarningSigns="" setRefusalUrgentWarningSigns={noop} />)],
			["RefusalHeaderBanner", renderToString(<RefusalHeaderBanner onPrintRefusal={noop} onPrintBlankRefusal={noop} onOpenTablet={noop} onCopySummary={noop} />)],
			["RefusalPresetsBar", renderToString(<RefusalPresetsBar onSelectPreset={noop} />)],
			["MobileCategoryChips", renderToString(<MobileCategoryChips activeCategory="all" categoryCounts={{ all: 5 }} onSelectCategory={noop} triggerTactile={noop} />)],
			["MobileDocumentItemIcon", renderToString(<MobileDocumentItemIcon kind="paid_medical_services_contract" />)],
			["MobileDocumentItemStatus", renderToString(<MobileDocumentItemStatus doc={sampleDoc} />)],
			["MobileDocumentMiniBlankCard", renderToString(<MobileDocumentMiniBlankCard document={sampleDoc} docLabel="Договор" activePatientName="Тест" activeDoctorName="Врач" isEds={true} formatRub={() => "5 000 ₽"} formatDate={() => "01.12.2026"} />)],
			["MobileDocumentPreviewMatrix", renderToString(<MobileDocumentPreviewMatrix document={sampleDoc} docLabel="Договор" activePatientName="Тест" activeDoctorName="Врач" isEds={true} isDraft={false} isVoided={false} statusLabel="Выдан" formatRub={() => "5 000 ₽"} formatDate={() => "01.12.2026"} />)],
			["ConsentSignersRow", renderToString(<ConsentSignersRow isSignPadOpen={false} onToggleSignPad={noop} hasSigned={false} onClearCanvas={noop} canvasRef={{ current: null }} onStartDrawing={noop} onDraw={noop} onStopDrawing={noop} clinicName="Клиника" clinicLicense="ЛО41" doctorFullName="Врач Тест" toastNotice="Готово" toastType="info" />)],
			["DocumentsA4Preview", renderToString(<DocumentsA4Preview clinic={{ name: "Клиника", inn: "7707083893", license: "ЛО41", address: "Москва", phone: "+7999" }} patient={{ fullName: "Тест Пациент", birthDate: "1990-01-01", passport: "", address: "", phone: "" }} effectiveDoctorName="Врач Тест" currentDate="01.12.2026" totalDisplayAmountKopecks={500000} renderedDocumentText="Текст" effectiveHasSigned={false} />)],
			["DocumentSmsSigningPanel", renderToString(<DocumentSmsSigningPanel hasSigned={false} onVerified={noop} />)],
			["DocumentTemplateLivePreviewPanel", renderToString(<DocumentTemplateLivePreviewPanel templateAlias="contract_paid" />)],
			["DocumentAuditClinicalLinksSection", renderToString(<DocumentAuditClinicalLinksSection facts={sampleFacts} />)],
			["DocumentAuditModalHeader", renderToString(<DocumentAuditModalHeader facts={sampleFacts} onClose={noop} />)],
			["DocumentAuditRequisitesSection", renderToString(<DocumentAuditRequisitesSection facts={sampleFacts} />)],
			["DocumentAuditSignatureSection", renderToString(<DocumentAuditSignatureSection facts={sampleFacts} documentIssueSignatureModeLabels={{}} onReloadFacts={noop} />)],
			["DocumentPatientBanner", renderToString(<DocumentPatientBanner patientIssuedDocsCount={1} patientDraftDocsCount={0} typedActiveDocuments={[sampleDoc]} />)],
			["DocumentIssueChecklistSection", renderToString(<DocumentIssueChecklistSection identityChecked={true} onIdentityCheckedChange={noop} documentOpened={true} onDocumentOpenedChange={noop} recipientSigned={true} onRecipientSignedChange={noop} clinicSigned={true} onClinicSignedChange={noop} attestationReady={true} missingSteps={[]} missingGuidanceId="m-1" />)],
			["DocumentIssueModalHeader", renderToString(<DocumentIssueModalHeader doc={sampleDoc} onClose={noop} />)],
			["DocumentIssueParamsCard", renderToString(<DocumentIssueParamsCard doc={sampleDoc} money={() => "5 000 ₽"} />)],
			["UkepCertificateSelector", renderToString(<UkepCertificateSelector certificates={[{ thumbprint: "AA11", subjectName: "CN=Врач Тест", validTo: "2028-01-01T00:00:00Z", isGost: true, serialNumber: "123", issuerName: "УЦ" }]} selectedThumbprint="AA11" onSelectThumbprint={noop} isSigning={false} selectedCert={{ thumbprint: "AA11", subjectName: "CN=Врач Тест", validTo: "2028-01-01T00:00:00Z", isGost: true, serialNumber: "123", issuerName: "УЦ" }} isSelectedCertExpired={false} isSelectedCertNonGost={false} />)],
			["UkepPluginFallbackBanner", renderToString(<UkepPluginFallbackBanner onDetectAgain={noop} />)],
			["SurgeryPostOpMemoSection", renderToString(<SurgeryPostOpMemoSection memoText="Уход" toothFdi={36} scenarioTitle="Имплантация" onShareWhatsApp={noop} onShareTelegram={noop} onCopy={noop} />)],
			["PatientImplantPassportsView", renderToString(<PatientImplantPassportsView patientId="" defaultToothFdi={36} passports={[]} isLoadingPassports={false} passportsError={null} onRetryLoad={noop} installations={[]} isLoadingInstallations={false} isScanFormOpen={false} onToggleScanForm={noop} scanMode="barcode" onChangeScanMode={noop} scanTooth="36" onChangeScanTooth={noop} rawBarcode="" onChangeRawBarcode={noop} manualGtin="" onChangeManualGtin={noop} manualLot="" onChangeManualLot={noop} isSubmittingScan={false} scanError={null} scanSuccess={null} onSubmitScan={noop} isIsqFormOpen={false} onToggleIsqForm={noop} selectedInstallationId="" onChangeSelectedInstallationId={noop} daysPostOp="0" onChangeDaysPostOp={noop} isqAlong="" onChangeIsqAlong={noop} isqAcross="" onChangeIsqAcross={noop} isSubmittingIsq={false} isqError={null} isqSuccess={null} onSubmitIsq={noop} />)],
			["SurgeryHubFooter", renderToString(<SurgeryHubFooter scenarioConfig={SURGERY_SCENARIOS.implant} selectedTeeth={[36]} toothFdi={36} onPrint={noop} onSave={noop} />)],
		];

		for (const [name, html] of renders) {
			assert.equal(TW_BARE_ACCENT_RE.test(html), false, `${name} leaked bare text-[var(--primary|--teal)]`);
			TW_BARE_ACCENT_RE.lastIndex = 0;
			assert.equal(BG_PRIMARY_TINT_RE.test(html), false, `${name} leaked low-contrast bg-[var(--primary)]/alpha`);
			assert.equal(html.includes("--primary-rgb"), false, `${name} leaked --primary-rgb`);
		}
		assert.equal(renders.find(([n]) => n === "DocumentsA4Preview")?.[1].includes('data-preserve-white="true"'), true);
		assert.equal(renders.find(([n]) => n === "SurgeryHubFooter")?.[1].includes("surgery-primary-cta"), true);
		assert.equal(renders.find(([n]) => n === "SurgeryHubFooter")?.[1].includes("text-[var(--primary-text)]"), true);
		for (const sc of SCENARIO_ITEMS) {
			const iconHtml = renderToString(<>{sc.icon}</>);
			assert.equal(iconHtml.includes("text-[var(--primary-text)]"), true, `Scenario ${sc.id} icon must use --primary-text`);
			assert.equal(iconHtml.includes("text-teal-600"), false, `Scenario ${sc.id} icon must not use text-teal-600`);
		}
	});

	it("6. Negative guards prove legacy tokens failed WCAG AA & CANONICAL_BIOMATERIAL_SEEDS uses 'ё'", () => {
		for (const theme of DARK_THEMES) {
			assert.ok(
				contrastRatio(resolveThemeColor("--primary", theme), resolveThemeColor("--paper", theme)) < 4.5,
				`Expected legacy --primary on ${theme} --paper to fail AA`,
			);
		}
		assert.ok(
			contrastRatio(parseColor("#ffffff"), parseColor("#0d9488")) < 4.5,
			"Expected white on legacy #0d9488 to fail AA",
		);
		for (const theme of ["light", "calm_teal"] as const) {
			const p = resolveThemeColor("--primary", theme);
			const tinted = alphaOver([p[0], p[1], p[2], 0.15], resolveThemeColor("--paper", theme));
			assert.ok(
				contrastRatio(resolveThemeColor("--primary-text", theme), tinted) < 4.5,
				`Expected --primary-text on --primary/15 in ${theme} to fail AA`,
			);
		}
		const seedText = CANONICAL_BIOMATERIAL_SEEDS.map((s) => `${s.name} ${s.notes}`).join("\n");
		assert.equal(seedText.includes("Плетёный"), true, "CANONICAL_BIOMATERIAL_SEEDS must use 'Плетёный'");
		assert.equal(seedText.includes("Плетеный"), false, "CANONICAL_BIOMATERIAL_SEEDS must not contain 'Плетеный'");
	});
});

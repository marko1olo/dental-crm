/**
 * batch111PatientRecordsDoctorJoinAndAdminLabel6G.test.tsx
 *
 * PostCSS AST, 11-theme WCAG 2.1 AA, live SSR & 7-locale SSOT verification for Batch111:
 * 1. `01-tokens.css` parsed strictly with PostCSS AST across ALL 11 themes (`light`, `dark`,
 *    `night`, `oled`, `calm_teal`, `contrast`, `sakura`, `ocean`, `emerald`, `cyber_xray`,
 *    `warm_sand`) × 5 backdrops (`--bg`, `--paper`, `--paper-soft`, `--paper-strong`, `--elev`):
 *    `--teal-text` on solid surfaces and alpha-composited `--teal-soft` / `--teal-surface` >= 4.5:1.
 * 2. Live SSR of all 14 migrated `patients/` components verifies semantic tokens are emitted
 *    and zero hardcoded `teal-*` Tailwind utilities remain in rendered markup.
 * 3. `ROLE_REGISTRY.admin.labelRu` SSOT parity across `ru-RU` + all 7 locale `nav.ts` files,
 *    `WorkspaceShell` default role labels (omitted prop fallback), and `widgetFetchUtils.roleLabel`.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ROLE_REGISTRY } from "@dental/shared";
import postcss from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { roleLabel } from "../components/analytics/analyticsWidgetModules/widgetFetchUtils";
import { DrawerFooter } from "../components/patients/patientHistory/DrawerFooter";
import { DrawerHeader } from "../components/patients/patientHistory/DrawerHeader";
import { DrawerSoapSection } from "../components/patients/patientHistory/DrawerSoapSection";
import { HistoryDetailDrawer } from "../components/patients/patientHistory/HistoryDetailDrawer";
import { HistoryFiltersBar } from "../components/patients/patientHistory/HistoryFiltersBar";
import { HistoryFinancialMetrics } from "../components/patients/patientHistory/HistoryFinancialMetrics";
import { HistoryFinancialSummary } from "../components/patients/patientHistory/HistoryFinancialSummary";
import { HistoryTimelineDesktopRow } from "../components/patients/patientHistory/HistoryTimelineDesktopRow";
import { HistoryTimelineExpandedPane } from "../components/patients/patientHistory/HistoryTimelineExpandedPane";
import { HistoryTimelineMobileHeader } from "../components/patients/patientHistory/HistoryTimelineMobileHeader";
import { TimelineSoapGrid } from "../components/patients/patientHistory/TimelineSoapGrid";
import type {
	ClinicalVisitItem,
	PatientHistoryFinancialSummaryData,
} from "../components/patients/patientHistory/types";
import { MarketingSourceCard } from "../components/patients/tabs/generalInfo/MarketingSourceCard";
import { PatientIdentitySection } from "../components/patients/tabs/generalInfo/PatientIdentitySection";
import { PatientRepresentativesSection } from "../components/patients/tabs/generalInfo/PatientRepresentativesSection";
import { arAeNav } from "../i18n/dictionaries/ar-AE/nav";
import { deDeNav } from "../i18n/dictionaries/de-DE/nav";
import { enUsNav } from "../i18n/dictionaries/en-US/nav";
import { esEsNav } from "../i18n/dictionaries/es-ES/nav";
import { kkKzNav } from "../i18n/dictionaries/kk-KZ/nav";
import { ruRuNav } from "../i18n/dictionaries/ru-RU/nav";
import { uzLatnUzNav } from "../i18n/dictionaries/uz-Latn-UZ/nav";
import { WorkspaceShell } from "../workspaceShell";
import { staffRoleLabels } from "../workspaceUiLabels";
import {
	contrastRatio,
	parseColor,
	type Rgba,
} from "./helpers/cssTokenContrast";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS_CSS = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");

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
const BACKDROPS = ["--bg", "--paper", "--paper-soft", "--paper-strong", "--elev"] as const;
const RAW_TEAL_CLASS_RE = /\b(?:text|bg|border|ring|from|to|via|divide|placeholder|outline|decoration|accent|caret|fill|stroke)-teal-\d{2,3}\b/;

type ThemeTokenMap = Record<string, string>;

function parseTokensViaPostCss(cssSource: string): {
	root: ThemeTokenMap;
	themes: Record<string, ThemeTokenMap>;
} {
	const root: ThemeTokenMap = {};
	const themes: Record<string, ThemeTokenMap> = {};
	const ast = postcss.parse(cssSource, { from: "01-tokens.css" });

	ast.walkRules((rule) => {
		const decls: ThemeTokenMap = {};
		rule.walkDecls((decl) => {
			if (decl.prop.startsWith("--")) {
				decls[decl.prop] = decl.value.trim();
			}
		});
		for (const selector of rule.selectors) {
			const trimmed = selector.trim();
			if (trimmed === ":root") {
				Object.assign(root, decls);
				continue;
			}
			const match = /^:root\[data-theme="([^"]+)"\]$/.exec(trimmed);
			if (match?.[1]) {
				themes[match[1]] = { ...(themes[match[1]] ?? {}), ...decls };
			}
		}
	});

	return { root, themes };
}

function resolveAstToken(
	parsed: { root: ThemeTokenMap; themes: Record<string, ThemeTokenMap> },
	token: string,
	theme: string,
	depth = 0,
): string {
	assert.ok(depth <= 8, `Cyclic CSS variable reference for ${token} in ${theme}`);
	const raw = parsed.themes[theme]?.[token] ?? parsed.root[token];
	assert.ok(raw, `Missing token ${token} in theme ${theme}`);
	const varMatch = /^var\(\s*(--[\w-]+)(?:\s*,\s*(.+))?\s*\)$/.exec(raw);
	if (varMatch?.[1]) {
		const target = varMatch[1];
		if (parsed.themes[theme]?.[target] !== undefined || parsed.root[target] !== undefined) {
			return resolveAstToken(parsed, target, theme, depth + 1);
		}
		assert.ok(varMatch[2], `Unresolved fallback for ${target} in ${theme}`);
		return varMatch[2].trim();
	}
	return raw;
}

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

const SAMPLE_VISIT: ClinicalVisitItem = {
	id: "b111-visit-1",
	date: "2026-12-20T09:30:00.000Z",
	time: "09:30",
	year: 2026,
	monthNumber: 12,
	monthNameRu: "Декабрь 2026",
	toothNumber: "16",
	diagnosisCode: "K02.1",
	diagnosisTitle: "Кариес дентина",
	doctorName: "Д-р Орлова М.И.",
	specialty: "therapy",
	specialtyLabelRu: "Терапия",
	amountRub: 6500,
	isPaid: true,
	paymentStatus: "paid",
	complaints: "Боль от сладкого",
	anamnesis: "Симптомы 2 недели",
	statusLocalis: "Кариозная полость на 16",
	treatmentProtocol: "Препарирование и пломбирование",
	recommendations: "Контрольный осмотр",
	isSigned: true,
};

const SAMPLE_SUMMARY: PatientHistoryFinancialSummaryData = {
	totalBilledRub: 6500,
	totalPaidRub: 6500,
	totalPendingRub: 0,
	visitsCount: 1,
	warrantiesCount: 1,
};

describe("Batch111 — Patients Teal Tokens (PostCSS AST + 11 Themes), Admin SSOT & 7 Locales (6G)", () => {
	it("1. PostCSS AST verifies --teal-text contrast >= 4.5:1 across all 11 themes × 5 backdrops + --teal-soft / --teal-surface", () => {
		const parsed = parseTokensViaPostCss(TOKENS_CSS);
		const failures: string[] = [];

		for (const theme of ALL_11_THEMES) {
			const fg = parseColor(resolveAstToken(parsed, "--teal-text", theme));
			for (const backdropTok of BACKDROPS) {
				const backdrop = parseColor(resolveAstToken(parsed, backdropTok, theme));
				const directRatio = contrastRatio(fg, backdrop);
				if (directRatio < 4.5) {
					failures.push(`${theme}: --teal-text on ${backdropTok} = ${directRatio.toFixed(2)}:1 < 4.5:1`);
				}
				for (const tintTok of ["--teal-soft", "--teal-surface"] as const) {
					const rawTint = parseColor(resolveAstToken(parsed, tintTok, theme));
					const composited = rawTint[3] < 1 ? alphaOver(rawTint, backdrop) : rawTint;
					const tintRatio = contrastRatio(fg, composited);
					if (tintRatio < 4.5) {
						failures.push(
							`${theme}: --teal-text on ${tintTok} over ${backdropTok} = ${tintRatio.toFixed(2)}:1 < 4.5:1`,
						);
					}
				}
			}
			// Also verify --teal-border resolves cleanly without cyclic references in every theme
			assert.ok(resolveAstToken(parsed, "--teal-border", theme).length > 0);
		}

		assert.deepEqual(failures, [], `WCAG AA failures:\n${failures.join("\n")}`);
	});

	it("2. All 14 migrated patients/ components render zero raw teal-* classes and emit semantic CSS variables", () => {
		const rendered: ReadonlyArray<readonly [string, string]> = [
			[
				"MarketingSourceCard",
				renderToStaticMarkup(
					React.createElement(MarketingSourceCard, {
						patient: { acquisitionSource: "Яндекс.Карты" },
					}),
				),
			],
			[
				"PatientRepresentativesSection",
				renderToStaticMarkup(
					React.createElement(PatientRepresentativesSection, {
						mode: "full",
						patient: { representativeType: "parent" },
					}),
				),
			],
			[
				"PatientIdentitySection",
				renderToStaticMarkup(
					React.createElement(PatientIdentitySection, {
						summary: "4500 123456",
						isOpen: false,
						onToggle: () => {},
					}),
				),
			],
			[
				"DrawerFooter",
				renderToStaticMarkup(
					React.createElement(DrawerFooter, {
						visit: SAMPLE_VISIT,
						onAddToTreatmentPlan: () => {},
					}),
				),
			],
			[
				"DrawerHeader",
				renderToStaticMarkup(
					React.createElement(DrawerHeader, {
						visit: SAMPLE_VISIT,
						formattedDateStr: "20.12.2026 09:30",
						onClose: () => {},
					}),
				),
			],
			[
				"DrawerSoapSection",
				renderToStaticMarkup(
					React.createElement(DrawerSoapSection, { visit: SAMPLE_VISIT }),
				),
			],
			[
				"HistoryDetailDrawer",
				renderToStaticMarkup(
					React.createElement(HistoryDetailDrawer, {
						visit: SAMPLE_VISIT,
						isOpen: true,
						onClose: () => {},
						onAddToTreatmentPlan: () => {},
					}),
				),
			],
			[
				"HistoryFiltersBar",
				renderToStaticMarkup(
					React.createElement(HistoryFiltersBar, {
						selectedSpecialty: "all",
						onSelectSpecialty: () => {},
						searchQuery: "",
						onSearchQueryChange: () => {},
						onClearSearch: () => {},
						totalVisitsCount: 1,
						getSpecialtyCount: () => 1,
						onExpandAll: () => {},
						onCollapseAll: () => {},
					}),
				),
			],
			[
				"HistoryFinancialMetrics",
				renderToStaticMarkup(
					React.createElement(HistoryFinancialMetrics, { summary: SAMPLE_SUMMARY }),
				),
			],
			[
				"HistoryFinancialSummary",
				renderToStaticMarkup(
					React.createElement(HistoryFinancialSummary, {
						summary: SAMPLE_SUMMARY,
						patientName: "Тест Пациент",
					}),
				),
			],
			[
				"HistoryTimelineDesktopRow",
				renderToStaticMarkup(
					React.createElement(HistoryTimelineDesktopRow, {
						visit: SAMPLE_VISIT,
						isExpanded: false,
						formattedDateStr: "20.12.2026 09:30",
						onToggle: () => {},
					}),
				),
			],
			[
				"HistoryTimelineExpandedPane",
				renderToStaticMarkup(
					React.createElement(HistoryTimelineExpandedPane, {
						visit: SAMPLE_VISIT,
						onAddToTreatmentPlan: () => {},
						onOpenDetailDrawer: () => {},
					}),
				),
			],
			[
				"HistoryTimelineMobileHeader",
				renderToStaticMarkup(
					React.createElement(HistoryTimelineMobileHeader, {
						visit: SAMPLE_VISIT,
						isExpanded: false,
						formattedDateStr: "20.12.2026 09:30",
						onToggle: () => {},
					}),
				),
			],
			[
				"TimelineSoapGrid",
				renderToStaticMarkup(
					React.createElement(TimelineSoapGrid, { visit: SAMPLE_VISIT }),
				),
			],
		];

		for (const [name, html] of rendered) {
			assert.equal(
				RAW_TEAL_CLASS_RE.test(html),
				false,
				`${name} leaked hardcoded teal-* utility in SSR markup`,
			);
			assert.equal(
				html.includes("var(--teal-text)"),
				true,
				`${name} must emit semantic var(--teal-text)`,
			);
		}
		const marketingHtml = rendered[0]?.[1] ?? "";
		const repsHtml = rendered[1]?.[1] ?? "";
		const identityHtml = rendered[2]?.[1] ?? "";
		assert.equal(marketingHtml.includes("var(--teal-soft)"), true);
		assert.equal(repsHtml.includes("var(--teal-surface)"), true);
		assert.equal(repsHtml.includes("var(--teal-soft)"), true);
		assert.equal(repsHtml.includes("var(--teal-border)"), true);
		assert.equal(identityHtml.includes("var(--teal-surface)"), true);
		assert.equal(identityHtml.includes("var(--teal-border)"), true);

		const drawerHeaderHtml = rendered[4]?.[1] ?? "";
		assert.equal(drawerHeaderHtml.includes("Д-р Орлова М.И."), true);
		assert.equal(drawerHeaderHtml.includes("Врач-стоматолог"), false);
	});

	it("3. roleAdmin matches clinic-admin SSOT across all 7 locales and stays distinct from roleSystemAdmin", () => {
		const expectedByLocale: ReadonlyArray<readonly [string, { roleAdmin: string; roleSystemAdmin: string }, string, string]> = [
			["ru-RU", ruRuNav, ROLE_REGISTRY.admin.labelRu, "Администратор системы"],
			["en-US", enUsNav, "Clinic administrator", "System administrator"],
			["de-DE", deDeNav, "Praxisadministrator", "Systemadministrator"],
			["es-ES", esEsNav, "Administrador de la clínica", "Administrador del sistema"],
			["kk-KZ", kkKzNav, "Клиника әкімшісі", "Жүйе әкімшісі"],
			["uz-Latn-UZ", uzLatnUzNav, "Klinika administratori", "Tizim administratori"],
			["ar-AE", arAeNav, "مدير العيادة", "مدير النظام"],
		];

		for (const [locale, dict, expected, staleValue] of expectedByLocale) {
			assert.equal(dict.roleAdmin, expected, `${locale}.roleAdmin drifted`);
			assert.notEqual(dict.roleAdmin, staleValue, `${locale}.roleAdmin still has stale system-admin wording`);
			assert.notEqual(dict.roleAdmin, dict.roleSystemAdmin, `${locale}.roleAdmin collided with roleSystemAdmin`);
		}
	});

	it("4. WorkspaceShell default staffRoleLabels & widgetFetchUtils.roleLabel match ROLE_REGISTRY SSOT", () => {
		const queryClient = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const html = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: queryClient },
				React.createElement(WorkspaceShell, {
					currentView: "patients",
					role: "admin",
					collapsed: false,
					onToggleCollapsed: () => {},
					onViewIntent: () => {},
					roleFocusOrder: ["admin", "doctor", "system_admin", "administrator"],
					selectedWorkspaceRole: "admin",
					children: React.createElement("div", null, "content"),
				}),
			),
		);

		assert.equal(html.includes(staffRoleLabels.admin), true);
		assert.equal(html.includes("Администратор клиники"), true);
		assert.equal(html.includes("Администратор системы"), false);

		assert.equal(roleLabel("admin"), ROLE_REGISTRY.admin.labelRu);
		assert.equal(roleLabel("ADMIN"), "Администратор клиники");
		assert.equal(roleLabel("administrator"), "Администратор");
		assert.equal(roleLabel("system_admin"), "Системный администратор");
		assert.equal(roleLabel("registrar"), "Регистратор");
		assert.equal(roleLabel("constructor"), "constructor");
	});
});

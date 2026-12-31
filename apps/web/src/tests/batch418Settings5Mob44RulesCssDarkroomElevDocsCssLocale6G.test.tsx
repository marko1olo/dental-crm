/**
 * batch418Settings5Mob44RulesCssDarkroomElevDocsCssLocale6G.test.tsx
 *
 * 6G behavioral, PostCSS AST, TS AST, and 24-scope (12 theme + 12 Darkroom overlay) WCAG 2.1 AA
 * suite for Batch 418:
 * 1. All 5 residual `settings/` modules use `md:` (never `sm:min-h-[32|34|36px]`) so 640-767px
 *    controls preserve `>=44px` touch targets while keeping compact desktop sizing (`>=768px`).
 * 2. `SettingsRulesTab.css` + `SettingsRulesTab.tsx` eliminate all raw `rgb(...)` status colors
 *    and pass WCAG 2.1 AA (`>=4.5:1`) across `:root` + all 11 clinical themes (plus `Сохраняем` copy).
 * 3. `PediatricCariogramTab.tsx` replaces the last `bg-[var(--warning)]` dot in `odontogram/`
 *    with `bg-[var(--warn-bg)] border border-[var(--warn-fg)]` (passing `cyber_xray` contrast),
 *    and `mobileRadiology.css` isolates `--elev: var(--palette-graphite-750)` inside
 *    `[data-radiology-darkroom="true"]` so `--warn-fg` on `--warn-bg`/`--elev` passes `>=4.5:1`
 *    even when global clinic theme is `light`.
 * 4. `DocumentsView.tsx` removes the duplicate unlayered `import "./styles/modules/documents.css"`
 *    while `styles/index.css` preserves its single `layer(legacy)` import.
 * 5. `OfflineMutationQueueViewer.tsx` emits `"Отправляем"` (zero `...`) while syncing.
 * 6. `ClinicLocaleSwitcherPanel.tsx` uses `getSamplePhoneForCountry` (RU phone != `+971`, AE == `+971`).
 * 7. `HardwareDeviceEditor.tsx` formats `lastCheckedAt` via `useClinicLocale().formatTime(..., { timeZone: resolvedTz })`,
 *    respecting active locale (`ru-RU` 24h vs `en-US` 12h AM/PM) and explicit clinic IANA timezone.
 *
 * NOTE: `readFileSync` is executed strictly at module scope (zero calls inside `it(...)`).
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { calculateCariogramRisk, type StaffProfileExtended } from "@dental/shared";
import postcss from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { PediatricCariogramTab } from "../components/odontogram/PediatricCariogramTab.js";
import { SettingsRulesTab } from "../components/settings/SettingsRulesTab.js";
import { DoctorOdontogramSettingsCard } from "../components/settings/doctorClinical/DoctorOdontogramSettingsCard.js";
import { DoctorVisitDurationCard } from "../components/settings/doctorClinical/DoctorVisitDurationCard.js";
import { HardwareDeviceEditor } from "../components/settings/hardware/HardwareDeviceEditor.js";
import { StaffOffboardingSummaryBanner } from "../components/settings/staff/security/StaffOffboardingSummaryBanner.js";
import { StaffSecurityPasswordSection } from "../components/settings/staff/security/StaffSecurityPasswordSection.js";
import { StaffSecurityPinSection } from "../components/settings/staff/security/StaffSecurityPinSection.js";
import { OfflineMutationQueueViewer } from "../components/sync/OfflineMutationQueueViewer.js";
import { AppLogicProvider } from "../contexts/AppLogicContext.js";
import { ClinicLocaleProvider } from "../i18n/ClinicLocaleContext.js";
import { ClinicLocaleSwitcherPanel } from "../i18n/ClinicLocaleSwitcherPanel.js";
import { createI18nStore } from "../i18n/i18nStore.js";
import { loadLocaleDictionary } from "../i18n/loaders.js";
import { useOfflineStore } from "../store/offlineStore.js";
import { createComponentRunner, extractReactTreeText } from "./helpers/reactHookTestRunner.js";
import {
	contrastRatio,
	parseColor,
	parseTokensCss,
	type Rgba,
} from "./helpers/cssTokenContrast.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const FIVE_SETTINGS_FILES = [
	"components/settings/doctorClinical/DoctorOdontogramSettingsCard.tsx",
	"components/settings/doctorClinical/DoctorVisitDurationCard.tsx",
	"components/settings/staff/security/StaffOffboardingSummaryBanner.tsx",
	"components/settings/staff/security/StaffSecurityPasswordSection.tsx",
	"components/settings/staff/security/StaffSecurityPinSection.tsx",
] as const;

const FIVE_SETTINGS_SOURCES = FIVE_SETTINGS_FILES.map((relPath) => ({
	relPath,
	source: readFileSync(path.join(WEB_SRC, relPath), "utf8"),
}));

const RULES_CSS_RAW = readFileSync(
	path.join(WEB_SRC, "components/settings/SettingsRulesTab.css"),
	"utf8",
);
const RULES_CSS_AST = postcss.parse(RULES_CSS_RAW, {
	from: "components/settings/SettingsRulesTab.css",
});
const RULES_TSX_RAW = readFileSync(
	path.join(WEB_SRC, "components/settings/SettingsRulesTab.tsx"),
	"utf8",
);
const MOBILE_RAD_RAW = readFileSync(
	path.join(WEB_SRC, "components/radiology/mobileRadiology.css"),
	"utf8",
);
const MOBILE_RAD_AST = postcss.parse(MOBILE_RAD_RAW, {
	from: "components/radiology/mobileRadiology.css",
});
const DOCUMENTS_VIEW_RAW = readFileSync(
	path.join(WEB_SRC, "DocumentsView.tsx"),
	"utf8",
);
const STYLES_INDEX_AST = postcss.parse(
	readFileSync(path.join(WEB_SRC, "styles/index.css"), "utf8"),
	{ from: "styles/index.css" },
);
const TOKENS_RAW = readFileSync(
	path.join(WEB_SRC, "styles/layers/01-tokens.css"),
	"utf8",
);
const ODONTO_THEME_RAW = [
	readFileSync(
		path.join(WEB_SRC, "components/odontogram/odontogramStyles/odontogramThemeTokens.css"),
		"utf8",
	),
	readFileSync(
		path.join(WEB_SRC, "components/odontogram/odontogramStyles/odontogramThemePalette.css"),
		"utf8",
	),
].join("\n");
const NORMALIZED_ODONTO_THEME_RAW = ODONTO_THEME_RAW.replace(
	/(?<!:root)\[data-theme="([^"]+)"\]/g,
	':root[data-theme="$1"]',
);
const PARSED_TOKENS = parseTokensCss(TOKENS_RAW);
const PARSED_ODONTO_TOKENS = parseTokensCss(`${TOKENS_RAW}\n${NORMALIZED_ODONTO_THEME_RAW}`);

const ALL_THEMES: readonly (string | null)[] = [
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

const SM_SHRINK_RE = /\bsm:(?:min-h|h|min-w|w)-\[(?:2[0-9]|3[0-9])px\]/g;
const RAW_RGB_RE = /\brgba?\s*\(/i;
const NOOP = () => {};

function extractDarkroomVars(root: postcss.Root): Record<string, string> {
	const out: Record<string, string> = {};
	root.walkRules((rule) => {
		if (!rule.selector.includes('[data-radiology-darkroom="true"]')) return;
		rule.walkDecls((decl) => {
			if (decl.prop.startsWith("--")) out[decl.prop.trim()] = decl.value.trim();
		});
	});
	return out;
}

const DARKROOM_VARS = extractDarkroomVars(MOBILE_RAD_AST);

function buildScopeVars(
	parsed: ReturnType<typeof parseTokensCss>,
	theme: string | null,
	extra: Readonly<Record<string, string>> = {},
): Record<string, string> {
	const out: Record<string, string> = {};
	for (const [k, v] of Object.entries(parsed.rootVars)) out[k] = v.value;
	if (theme !== null) {
		const themeTable = parsed.themeVars[theme];
		if (themeTable) {
			for (const [k, v] of Object.entries(themeTable)) out[k] = v.value;
		}
	}
	return { ...out, ...extra };
}

function resolveFromTable(
	table: Readonly<Record<string, string>>,
	name: string,
	depth = 0,
): string {
	assert.ok(depth <= 10, `Token cycle detected for ${name}`);
	const raw = table[name];
	assert.ok(raw !== undefined, `Missing token ${name}`);
	const m = /^var\(\s*(--[\w-]+)(?:\s*,\s*(.+))?\s*\)$/.exec(raw.trim());
	if (m?.[1]) {
		if (table[m[1]] !== undefined) {
			return resolveFromTable(table, m[1], depth + 1);
		}
		assert.ok(m[2], `Unresolved fallback for ${m[1]}`);
		return m[2].trim();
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

function extractAstStringLiterals(
	fileName: string,
	source: string,
): readonly string[] {
	const sf = ts.createSourceFile(
		fileName,
		source,
		ts.ScriptTarget.Latest,
		true,
		fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
	);
	const out: string[] = [];
	const visit = (node: ts.Node): void => {
		if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
			out.push(node.text);
		} else if (ts.isTemplateExpression(node)) {
			out.push(node.head.text);
			for (const span of node.templateSpans) out.push(span.literal.text);
		}
		ts.forEachChild(node, visit);
	};
	visit(sf);
	return out;
}

function getRuleDecls(root: postcss.Root, selectorExact: string): Map<string, string> {
	const out = new Map<string, string>();
	root.walkRules((rule) => {
		if (rule.selector.replace(/\s+/g, " ").trim() !== selectorExact) return;
		rule.walkDecls((decl) => {
			out.set(decl.prop.trim().toLowerCase(), decl.value.trim());
		});
	});
	return out;
}

const SAMPLE_STAFF: StaffProfileExtended = {
	id: "staff-b418",
	organizationId: "org-b418",
	fullName: "Врач Тестовый",
	role: "doctor",
	specialty: "therapy",
	isActive: true,
	phone: "+79990001122",
	email: "doctor@clinic.local",
} as StaffProfileExtended;

describe("Batch418 — Settings 5 mob 44px, Rules CSS AA, Darkroom --elev, DocumentsView CSS, Copy & i18n", () => {
	it("1. All 5 residual settings files remove sm:min-h-[32..36px] and keep >=44px for 640-767px via md:", () => {
		const shrinkViolations: string[] = [];
		for (const rec of FIVE_SETTINGS_SOURCES) {
			for (const lit of extractAstStringLiterals(rec.relPath, rec.source)) {
				const hits = lit.match(SM_SHRINK_RE);
				if (hits) shrinkViolations.push(`${rec.relPath}: ${hits.join(", ")}`);
			}
		}
		assert.deepEqual(shrinkViolations, [], shrinkViolations.join(" | "));

		const renders: ReadonlyArray<readonly [string, string]> = [
			["DoctorOdontogramSettingsCard", renderToStaticMarkup(React.createElement(DoctorOdontogramSettingsCard))],
			["DoctorVisitDurationCard", renderToStaticMarkup(React.createElement(DoctorVisitDurationCard))],
			[
				"StaffOffboardingSummaryBanner:error",
				renderToStaticMarkup(
					React.createElement(StaffOffboardingSummaryBanner, {
						summary: null,
						loading: false,
						error: "Ошибка проверки",
						onRetry: NOOP,
						reassignCandidates: [],
						isReassigning: false,
						conflictingAppointmentsCount: 0,
						onReassign: NOOP,
					}),
				),
			],
			[
				"StaffOffboardingSummaryBanner:tails",
				renderToStaticMarkup(
					React.createElement(StaffOffboardingSummaryBanner, {
						summary: {
							futureAppointmentsCount: 2,
							futureDoctorAppointmentsCount: 2,
							futureAssistantAppointmentsCount: 0,
							activeTreatmentPlansCount: 1,
							activeInstallmentContractsCount: 0,
							activeInstallmentRemainingKopecks: "0",
							activeOrthoCoursesCount: 0,
							orthoUnearnedAdvanceKopecks: "0",
							openLabOrdersCount: 0,
							openLabOrdersCostKopecks: "0",
							unpaidPayrollStatementsCount: 0,
							unpaidPayrollPayoutKopecks: "0",
							payrollDebtCarryOverKopecks: "0",
							pendingPayrollClawbacksCount: 0,
							pendingPayrollClawbacksKopecks: "0",
							telegramUnlinkedCount: 0,
							sessionsRevokedCount: 1,
						},
						loading: false,
						error: null,
						onRetry: NOOP,
						reassignCandidates: [{ id: "doc-2", fullName: "Коллега Тестов", role: "doctor" }],
						isReassigning: false,
						conflictingAppointmentsCount: 1,
						onReassign: NOOP,
					}),
				),
			],
			[
				"StaffSecurityPasswordSection",
				renderToStaticMarkup(
					React.createElement(StaffSecurityPasswordSection, { staffMember: SAMPLE_STAFF }),
				),
			],
			[
				"StaffSecurityPinSection",
				renderToStaticMarkup(
					React.createElement(StaffSecurityPinSection, { staffMember: SAMPLE_STAFF }),
				),
			],
		];

		for (const [label, html] of renders) {
			SM_SHRINK_RE.lastIndex = 0;
			assert.equal(SM_SHRINK_RE.test(html), false, `${label} rendered sm: 640-767px shrink class`);
			assert.ok(html.includes("min-h-[44px]"), `${label} missing mobile min-h-[44px]`);
			assert.ok(html.includes("md:min-h-[36px]"), `${label} missing desktop md:min-h-[36px]`);
		}

		const odontoHtml = renders.find(([n]) => n === "DoctorOdontogramSettingsCard")?.[1] ?? "";
		assert.equal(odontoHtml.includes("sm:min-h-[34px]"), false);
		const durationHtml = renders.find(([n]) => n === "DoctorVisitDurationCard")?.[1] ?? "";
		assert.ok(durationHtml.includes("h-11 min-h-[44px] md:h-9 md:min-h-[36px]"));
		const offboardErrHtml = renders.find(([n]) => n === "StaffOffboardingSummaryBanner:error")?.[1] ?? "";
		assert.ok(offboardErrHtml.includes("btn-offboarding-retry"));
		assert.ok(offboardErrHtml.includes("h-11 min-h-[44px] md:h-9 md:min-h-[36px]"));
		const offboardTailsHtml = renders.find(([n]) => n === "StaffOffboardingSummaryBanner:tails")?.[1] ?? "";
		assert.ok(offboardTailsHtml.includes("btn-offboarding-reassign"));
		assert.ok(offboardTailsHtml.includes("btn-offboarding-open-schedule"));
		const pinHtml = renders.find(([n]) => n === "StaffSecurityPinSection")?.[1] ?? "";
		assert.ok(pinHtml.includes("h-11 min-h-[44px] md:h-9 md:min-h-[36px]"));
		const passHtml = renders.find(([n]) => n === "StaffSecurityPasswordSection")?.[1] ?? "";
		assert.ok(passHtml.includes("btn-staff-security-save-password"));
		assert.ok(passHtml.includes("btn-staff-security-generate-password"));
		assert.ok(passHtml.includes("btn-staff-security-issue-recovery-link"));
	});

	it("2. SettingsRulesTab.css & SettingsRulesTab.tsx use 11-theme AA semantic tokens with zero raw rgb() status colors and zero 'Сохраняю...'", () => {
		const rulesPairs: ReadonlyArray<readonly [string, string, string]> = [
			[".premium-rule-conditions span.blocked", "var(--bad-bg)", "var(--bad-fg)"],
			[".severity-critical .status-pill", "var(--bad-bg)", "var(--bad-fg)"],
			[".severity-warning .status-pill", "var(--warn-bg)", "var(--warn-fg)"],
			[".severity-info .status-pill", "var(--info-bg)", "var(--info-fg)"],
		];
		for (const [selector, expectedBg, expectedFg] of rulesPairs) {
			const decls = getRuleDecls(RULES_CSS_AST, selector);
			assert.equal(decls.get("background"), expectedBg, `${selector} background`);
			assert.equal(decls.get("color"), expectedFg, `${selector} color`);
		}

		// Verify zero raw rgb() in SettingsRulesTab.css severity/blocked rules and SettingsRulesTab.tsx blockers card
		const rawRulesHits: string[] = [];
		RULES_CSS_AST.walkRules((rule) => {
			if (!rule.selector.includes("blocked") && !rule.selector.includes("severity-")) return;
			rule.walkDecls((decl) => {
				if (RAW_RGB_RE.test(decl.value)) rawRulesHits.push(`${rule.selector}: ${decl.prop}: ${decl.value}`);
			});
		});
		assert.deepEqual(rawRulesHits, [], rawRulesHits.join(" | "));
		assert.equal(RULES_TSX_RAW.includes("rgb(220, 38, 38)"), false);
		assert.equal(RULES_TSX_RAW.includes("rgba(239, 68, 68"), false);
		assert.equal(RULES_TSX_RAW.includes("Сохраняю..."), false);

		const html = renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{
					value: {
						dashboard: {
							clinicalRuleSummary: {
								activeRules: 1,
								blockers: 2,
								unresolved: 1,
								requiredServices: 1,
							},
							clinicalRules: [
								{
									id: "r1",
									title: "Контрольный снимок",
									severity: "critical",
									action: "block_service",
									active: true,
									warningText: "Сделайте снимок",
									blockedServiceIds: ["srv-1"],
								},
							],
						},
						clinicalRuleActionLabels: { block_service: "Блокировать" },
						clinicalRuleSeverityLabels: { critical: "Критично" },
						serviceCategoryLabels: { surgery: "Хирургия" },
						serviceTitle: () => "Имплантация",
						isClinicalRuleSaving: true,
					},
				},
				React.createElement(SettingsRulesTab),
			),
		);
		assert.ok(html.includes("background:var(--bad-bg)"));
		assert.ok(html.includes("1px solid var(--bad-line)"));
		assert.ok(html.includes("color:var(--bad-fg)"));
		assert.ok(html.includes("Сохраняем"));
		assert.equal(html.includes("rgb(220, 38, 38)"), false);
		assert.equal(html.includes("Сохраняю..."), false);

		for (const theme of ALL_THEMES) {
			const vars = buildScopeVars(PARSED_TOKENS, theme);
			const lbl = theme ?? ":root";
			for (const [fg, bg] of [
				["--bad-fg", "--bad-bg"],
				["--warn-fg", "--warn-bg"],
				["--info-fg", "--info-bg"],
			] as const) {
				for (const surf of ["--paper", "--paper-soft"] as const) {
					const ratio = stackContrast(vars, fg, [bg, surf]);
					assert.ok(ratio >= 4.5, `[${lbl}] ${fg} on ${bg}/${surf} = ${ratio.toFixed(2)}:1 < 4.5:1`);
				}
			}
		}

		// Negative proof: legacy raw rgb() colors fail AA
		assert.ok(contrastRatio(parseColor("#ef4444"), parseColor("#ffffff")) < 4.5);
		assert.ok(contrastRatio(parseColor("#dc2626"), parseColor("#111918")) < 4.5);
		assert.ok(contrastRatio(parseColor("#d97706"), parseColor("#ffffff")) < 4.5);
		assert.ok(contrastRatio(parseColor("#2563eb"), parseColor("#111918")) < 4.5);
	});

	it("3. PediatricCariogramTab drops bg-[var(--warning)] and mobileRadiology.css isolates --elev across 24 scopes", () => {
		const html = renderToStaticMarkup(
			React.createElement(PediatricCariogramTab, {
				cariogramInput: { cariesRiskLevel: "moderate" },
				onCariogramInputChange: NOOP,
				cariogramResult: calculateCariogramRisk({ cariesRiskLevel: "moderate" }),
			}),
		);
		assert.equal(html.includes("bg-[var(--warning)]"), false);
		assert.ok(html.includes("bg-[var(--warn-bg)] border border-[var(--warn-fg)] shrink-0"));

		for (const theme of ALL_THEMES) {
			const odontoVars = buildScopeVars(PARSED_ODONTO_TOKENS, theme);
			const lbl = theme ?? ":root";
			const dotBorderContrast = stackContrast(odontoVars, "--warn-fg", ["--odontogram-paper"]);
			const dotBgContrast = stackContrast(odontoVars, "--warn-fg", ["--warn-bg", "--odontogram-paper"]);
			assert.ok(dotBorderContrast >= 4.5, `[${lbl}] --warn-fg on --odontogram-paper = ${dotBorderContrast.toFixed(2)}:1`);
			assert.ok(dotBgContrast >= 4.5, `[${lbl}] --warn-fg on --warn-bg/--odontogram-paper = ${dotBgContrast.toFixed(2)}:1`);
		}
		// Negative proof: white on cyber_xray --warning fails sharply (1.40:1)
		const cyberVars = buildScopeVars(PARSED_ODONTO_TOKENS, "cyber_xray");
		assert.ok(
			contrastRatio(parseColor("#ffffff"), parseColor(resolveFromTable(cyberVars, "--warning"))) < 2.0,
		);

		// Darkroom --elev must be isolated inside [data-radiology-darkroom="true"]
		assert.equal(DARKROOM_VARS["--elev"], "var(--palette-graphite-750)");

		// Negative proof: without --elev override in light darkroom, --warn-fg on --warn-bg/--elev fails (<2.5:1)
		const darkroomWithoutElev = { ...DARKROOM_VARS };
		delete darkroomWithoutElev["--elev"];
		const brokenLightDarkroom = buildScopeVars(PARSED_TOKENS, "light", darkroomWithoutElev);
		assert.ok(
			stackContrast(brokenLightDarkroom, "--warn-fg", ["--warn-bg", "--elev"]) < 2.5,
			"Expected light darkroom without --elev override to fail AA",
		);

		for (const theme of ALL_THEMES) {
			const drVars = buildScopeVars(PARSED_TOKENS, theme, DARKROOM_VARS);
			const lbl = `darkroom(${theme ?? ":root"})`;
			for (const [fg, bgs] of [
				["--warn-fg", ["--warn-bg", "--elev"]],
				["--bad-fg", ["--bad-bg", "--elev"]],
				["--ok-fg", ["--ok-bg", "--elev"]],
				["--info-fg", ["--info-bg", "--elev"]],
				["--ink", ["--elev"]],
				["--ink-2", ["--elev"]],
				["--ink-muted", ["--elev"]],
				["--primary-text", ["--elev"]],
			] as const) {
				const r = stackContrast(drVars, fg, bgs);
				assert.ok(r >= 4.5, `[${lbl}] ${fg} on ${bgs.join("/")} = ${r.toFixed(2)}:1 < 4.5:1`);
			}
		}
	});

	it("4. DocumentsView.tsx removes duplicate unlayered documents.css import while index.css keeps layer(legacy)", () => {
		const sf = ts.createSourceFile(
			"DocumentsView.tsx",
			DOCUMENTS_VIEW_RAW,
			ts.ScriptTarget.Latest,
			true,
			ts.ScriptKind.TSX,
		);
		const importSpecifiers: string[] = [];
		for (const stmt of sf.statements) {
			if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
				importSpecifiers.push(stmt.moduleSpecifier.text);
			}
		}
		assert.equal(importSpecifiers.includes("./styles/modules/documents.css"), false);
		assert.ok(importSpecifiers.includes("./components/documents/documentNavigation.css"));

		let legacyDocsImportCount = 0;
		STYLES_INDEX_AST.walkAtRules("import", (atRule) => {
			if (atRule.params.includes("./modules/documents.css") && atRule.params.includes("layer(legacy)")) {
				legacyDocsImportCount += 1;
			}
		});
		assert.equal(legacyDocsImportCount, 1);
	});

	it("5. OfflineMutationQueueViewer renders 'Отправляем' (zero ellipsis) while syncing", () => {
		const prevSyncing = useOfflineStore.getState().isSyncing;
		const runner = createComponentRunner(() =>
			React.createElement(OfflineMutationQueueViewer, { items: [] }),
		);
		try {
			useOfflineStore.setState({ isSyncing: true });
			runner.render(undefined);
			const syncingBtn = runner.findByTestId("drain-outbox-button");
			assert.ok(syncingBtn, "Missing drain-outbox-button while syncing");
			const syncingText = extractReactTreeText(syncingBtn);
			assert.ok(
				syncingText.includes("Отправляем"),
				`Expected 'Отправляем' while syncing, got: ${syncingText}`,
			);
			assert.equal(syncingText.includes("Отправка..."), false);
			assert.equal(runner.getText().includes("..."), false);

			useOfflineStore.setState({ isSyncing: false });
			runner.rerender(undefined);
			const idleBtn = runner.findByTestId("drain-outbox-button");
			assert.ok(idleBtn, "Missing drain-outbox-button when idle");
			assert.ok(extractReactTreeText(idleBtn).includes("Отправить сейчас"));
		} finally {
			runner.unmount();
			useOfflineStore.setState({ isSyncing: prevSyncing });
		}
	});

	it("6. ClinicLocaleSwitcherPanel uses localized sample phone (RU != +971, AE == +971)", async () => {
		const [ruDict, arDict] = await Promise.all([
			loadLocaleDictionary("ru-RU"),
			loadLocaleDictionary("ar-AE"),
		]);

		const ruStore = createI18nStore({
			staffUiLocale: "ru-RU",
			patientPreferredLocale: "ru-RU",
			initialDictionaries: { "ru-RU": ruDict },
		});
		const ruHtml = renderToStaticMarkup(
			React.createElement(
				ClinicLocaleProvider,
				{ store: ruStore, syncDocumentDir: false },
				React.createElement(ClinicLocaleSwitcherPanel, null),
			),
		);
		const ruPhoneMatch = /data-testid="i18n-patient-phone"[^>]*>([^<]+)</.exec(ruHtml);
		assert.ok(ruPhoneMatch?.[1], "Missing RU patient phone preview");
		assert.equal(ruPhoneMatch[1].includes("+971"), false, `RU preview leaked UAE phone: ${ruPhoneMatch[1]}`);
		assert.ok(ruPhoneMatch[1].startsWith("+7"), `Expected RU phone prefix +7, got ${ruPhoneMatch[1]}`);

		const aeStore = createI18nStore({
			staffUiLocale: "ar-AE",
			patientPreferredLocale: "ar-AE",
			initialDictionaries: { "ru-RU": ruDict, "ar-AE": arDict },
		});
		const aeHtml = renderToStaticMarkup(
			React.createElement(
				ClinicLocaleProvider,
				{ store: aeStore, syncDocumentDir: false },
				React.createElement(ClinicLocaleSwitcherPanel, null),
			),
		);
		const aePhoneMatch = /data-testid="i18n-patient-phone"[^>]*>([^<]+)</.exec(aeHtml);
		assert.ok(aePhoneMatch?.[1], "Missing AE patient phone preview");
		assert.ok(aePhoneMatch[1].startsWith("+971"), `Expected AE phone prefix +971, got ${aePhoneMatch[1]}`);
	});

	it("7. HardwareDeviceEditor formats lastCheckedAt via useClinicLocale().formatTime honoring locale & clinicTimezone", async () => {
		const [ruDict, enDict] = await Promise.all([
			loadLocaleDictionary("ru-RU"),
			loadLocaleDictionary("en-US"),
		]);
		const device = {
			id: "hw-b418",
			presetId: "vatech_ezdent",
			name: "Тест КТ",
			vendor: "Vatech",
			category: "cbct" as const,
			protocol: "hot_folder" as const,
			executablePath: "",
			hotFolderPath: "",
			protocolTemplate: "",
			supportedExtensions: [".dcm"],
			autoAttachToVisit: true,
			isActive: true,
			status: "connected" as const,
			statusMessage: "Готово",
			latencyMs: 12,
			lastCheckedAt: "2026-12-31T13:05:00.000Z",
		};

		const ruStore = createI18nStore({
			staffUiLocale: "ru-RU",
			clinicTimeZone: "Europe/Moscow",
			timeFormatStyle: "24h",
			initialDictionaries: { "ru-RU": ruDict },
		});
		const ruSamaraHtml = renderToStaticMarkup(
			React.createElement(
				ClinicLocaleProvider,
				{ store: ruStore, syncDocumentDir: false },
				React.createElement(HardwareDeviceEditor, {
					dev: device,
					clinicTimezone: "Europe/Samara",
					onUpdate: NOOP,
					onResetDefaults: NOOP,
					onRemove: NOOP,
				}),
			),
		);
		assert.ok(ruSamaraHtml.includes("17:05"), `Expected Samara UTC+4 17:05, got ${ruSamaraHtml}`);
		assert.equal(ruSamaraHtml.includes("16:05"), false, "Must honor explicit clinicTimezone over store default");

		const enStore = createI18nStore({
			staffUiLocale: "en-US",
			clinicTimeZone: "Europe/Moscow",
			timeFormatStyle: "12h",
			initialDictionaries: { "ru-RU": ruDict, "en-US": enDict },
		});
		const enMskHtml = renderToStaticMarkup(
			React.createElement(
				ClinicLocaleProvider,
				{ store: enStore, syncDocumentDir: false },
				React.createElement(HardwareDeviceEditor, {
					dev: device,
					clinicTimezone: "Europe/Moscow",
					onUpdate: NOOP,
					onResetDefaults: NOOP,
					onRemove: NOOP,
				}),
			),
		);
		assert.ok(/04:05\s*PM/i.test(enMskHtml), `Expected en-US 12h 04:05 PM MSK, got ${enMskHtml}`);

		// Fallback to DEFAULT_CLINIC_TIMEZONE when clinicTimezone is invalid
		const invalidTzHtml = renderToStaticMarkup(
			React.createElement(
				ClinicLocaleProvider,
				{ store: ruStore, syncDocumentDir: false },
				React.createElement(HardwareDeviceEditor, {
					dev: device,
					clinicTimezone: "Invalid/Zone",
					onUpdate: NOOP,
					onResetDefaults: NOOP,
					onRemove: NOOP,
				}),
			),
		);
		assert.ok(invalidTzHtml.includes("16:05"), `Expected fallback Europe/Moscow 16:05, got ${invalidTzHtml}`);
	});
});

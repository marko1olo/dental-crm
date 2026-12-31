import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { AppLogicProvider } from "../contexts/AppLogicContext.js";
import { PublicBookingLinkPanel } from "../components/settings/PublicBookingLinkPanel.js";
import { SettingsBpmnTab } from "../components/settings/SettingsBpmnTab.js";
import { SettingsProtocolsTab } from "../components/settings/SettingsProtocolsTab.js";
import { SettingsRulesTab } from "../components/settings/SettingsRulesTab.js";
import { DoctorSpecialtyPresetsCard } from "../components/settings/doctor/DoctorSpecialtyPresetsCard.js";
import { DoctorQuickProtocolsCard } from "../components/settings/doctorClinical/DoctorQuickProtocolsCard.js";
import { RoleActionButtons } from "../components/settings/roleMatrix/RoleActionButtons.js";
import { RoleSelectorSegmentedBar } from "../components/settings/roleMatrix/RoleSelectorSegmentedBar.js";
import { StaffProfileFooter } from "../components/settings/staff/profile/StaffProfileFooter.js";
import { DoctorCbctCardHeader } from "../components/settings/cbct/DoctorCbctCardHeader.js";
import { MobileCategoryChips } from "../components/documents/mobile/MobileCategoryChips.js";
import {
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const NINE_SETTINGS_FILES = [
	"components/settings/PublicBookingLinkPanel.tsx",
	"components/settings/SettingsBpmnTab.tsx",
	"components/settings/SettingsProtocolsTab.tsx",
	"components/settings/SettingsRulesTab.tsx",
	"components/settings/doctor/DoctorSpecialtyPresetsCard.tsx",
	"components/settings/doctorClinical/DoctorQuickProtocolsCard.tsx",
	"components/settings/roleMatrix/RoleActionButtons.tsx",
	"components/settings/roleMatrix/RoleSelectorSegmentedBar.tsx",
	"components/settings/staff/profile/StaffProfileFooter.tsx",
] as const;

const ALL_TARGET_FILES = [
	...NINE_SETTINGS_FILES,
	"components/settings/cbct/DoctorCbctCardHeader.tsx",
	"components/documents/mobile/MobileCategoryChips.tsx",
] as const;

const SOURCE_RECORDS = ALL_TARGET_FILES.map((relPath) => ({
	relPath,
	source: readFileSync(path.join(WEB_SRC, relPath), "utf8"),
}));

const PARSED_TOKENS = parseTokensCss(
	readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8"),
);

const ALL_THEMES = [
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
] as const;

const SM_SHRINK_RE = /\bsm:(?:min-h|h|min-w|w)-\[(?:2[0-9]|3[0-9])px\]/g;
const RAW_BAD_ICON_COLOR_RE =
	/\btext-(?:blue|amber|emerald|rose|red|green)-(?:400|500|600)\b/g;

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
		if (
			ts.isStringLiteral(node) ||
			ts.isNoSubstitutionTemplateLiteral(node)
		) {
			out.push(node.text);
		} else if (ts.isTemplateExpression(node)) {
			out.push(node.head.text);
			for (const span of node.templateSpans) {
				out.push(span.literal.text);
			}
		}
		ts.forEachChild(node, visit);
	};
	visit(sf);
	return out;
}

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function resolveColor(token: string, theme: string | null): Rgba {
	const entry = resolveToken(PARSED_TOKENS, token, theme);
	assert.ok(entry, `Missing CSS token ${token} in theme ${theme ?? ":root"}`);
	return parseColor(entry.value);
}

const NOOP = () => {};

function extractButtonOpeningTags(html: string): string[] {
	return [...html.matchAll(/<button\b[^>]*>/gi)].map((m) => m[0]);
}

describe("Batch404 — Settings 640-767px >=44px, semantic icon colors & MobileCategoryChips", () => {
	it("1. AST verifies zero sm:min-h/h/min-w/w-[20..39px] and zero raw 400/500/600 icon colors across all 11 target files", () => {
		const shrinkViolations: string[] = [];
		const colorViolations: string[] = [];

		for (const rec of SOURCE_RECORDS) {
			for (const literal of extractAstStringLiterals(rec.relPath, rec.source)) {
				const shrinkMatches = literal.match(SM_SHRINK_RE);
				if (shrinkMatches) {
					shrinkViolations.push(`${rec.relPath}: ${shrinkMatches.join(", ")}`);
				}
				const colorMatches = literal.match(RAW_BAD_ICON_COLOR_RE);
				if (colorMatches) {
					colorViolations.push(`${rec.relPath}: ${colorMatches.join(", ")}`);
				}
			}
		}

		assert.deepEqual(
			shrinkViolations,
			[],
			`Found 640-767px shrink classes: ${shrinkViolations.join(" | ")}`,
		);
		assert.deepEqual(
			colorViolations,
			[],
			`Found raw low-contrast Tailwind icon colors: ${colorViolations.join(" | ")}`,
		);
	});

	it("2. Live SSR renders all 9 settings modules + DoctorCbctCardHeader with md: breakpoint (never sm:min-h-[32..36px]) and zero raw palette leaks", () => {
		const providerWrap = (node: React.ReactElement) =>
			renderToStaticMarkup(
				React.createElement(
					AppLogicProvider,
					{
						value: {
							dashboard: {
								clinicSettings: {
									profile: {
										organizationId: "00000000-0000-4000-8000-000000000001",
										clinicName: "Тест Клиника",
									},
								},
								protocolTemplates: [],
								clinicalRules: [
									{
										id: "rule-1",
										title: "КТ перед имплантацией",
										severity: "warning",
										action: "require_service",
										active: true,
										warningText: "Проверьте КТ",
										triggerServiceIds: ["srv-1"],
										requiredServiceIds: ["srv-2"],
										requiresCompletedServiceIds: ["srv-3"],
										blockedServiceIds: ["srv-4"],
									},
								],
								clinicalRuleSummary: {
									activeRules: 1,
									blockers: 0,
									unresolved: 0,
									requiredServices: 1,
								},
							},
							clinicalRuleActionLabels: { require_service: "Добавить услугу" },
							clinicalRuleSeverityLabels: { warning: "Важно" },
							serviceCategoryLabels: { surgery: "Хирургия" },
							serviceTitle: (id: string) => `Услуга ${id}`,
						},
					},
					node,
				),
			);

		const renders: Array<[string, string]> = [
			["PublicBookingLinkPanel", providerWrap(React.createElement(PublicBookingLinkPanel))],
			["SettingsBpmnTab", renderToStaticMarkup(React.createElement(SettingsBpmnTab))],
			["SettingsProtocolsTab", providerWrap(React.createElement(SettingsProtocolsTab))],
			["SettingsRulesTab", providerWrap(React.createElement(SettingsRulesTab))],
			["DoctorSpecialtyPresetsCard", renderToStaticMarkup(React.createElement(DoctorSpecialtyPresetsCard))],
			["DoctorQuickProtocolsCard", renderToStaticMarkup(React.createElement(DoctorQuickProtocolsCard))],
			[
				"RoleActionButtons",
				renderToStaticMarkup(
					React.createElement(RoleActionButtons, {
						onSave: NOOP,
						onReset: NOOP,
						isSaving: false,
						hasUnsavedChanges: true,
						grantedCount: 10,
						blockedCount: 2,
					}),
				),
			],
			[
				"RoleSelectorSegmentedBar",
				renderToStaticMarkup(
					React.createElement(RoleSelectorSegmentedBar, {
						selectedRole: "doctor",
						onSelectRole: NOOP,
						activeCategory: "all",
						onChangeCategory: NOOP,
						showAdvanced: true,
						onToggleAdvanced: NOOP,
					}),
				),
			],
			[
				"StaffProfileFooter",
				renderToStaticMarkup(
					React.createElement(StaffProfileFooter, {
						onClose: NOOP,
						onSave: NOOP,
						isSaving: false,
					}),
				),
			],
			[
				"DoctorCbctCardHeader",
				renderToStaticMarkup(
					React.createElement(DoctorCbctCardHeader, {
						isCanonical: false,
						onReset: NOOP,
						onOpenTuner: NOOP,
					}),
				),
			],
		];

		for (const [name, html] of renders) {
			assert.equal(
				SM_SHRINK_RE.test(html),
				false,
				`${name} rendered a sm: 640-767px shrink class`,
			);
			SM_SHRINK_RE.lastIndex = 0;
			assert.equal(
				RAW_BAD_ICON_COLOR_RE.test(html),
				false,
				`${name} rendered a raw Tailwind 400/500/600 icon color`,
			);
			RAW_BAD_ICON_COLOR_RE.lastIndex = 0;
			assert.ok(extractButtonOpeningTags(html).length > 0, `${name} rendered no buttons`);
		}

		const bpmnHtml = renders.find(([n]) => n === "SettingsBpmnTab")?.[1] ?? "";
		assert.ok(bpmnHtml.includes("md:min-h-[36px]"));
		assert.ok(bpmnHtml.includes("text-[var(--warn-fg)]"));

		const bookingHtml = renders.find(([n]) => n === "PublicBookingLinkPanel")?.[1] ?? "";
		assert.ok(bookingHtml.includes("h-11 min-h-[44px] md:h-9 md:min-h-[36px]"));

		const protocolsHtml = renders.find(([n]) => n === "SettingsProtocolsTab")?.[1] ?? "";
		assert.ok(protocolsHtml.includes("md:min-h-[36px]"));

		const rulesHtml = renders.find(([n]) => n === "SettingsRulesTab")?.[1] ?? "";
		assert.ok(rulesHtml.includes("text-[var(--warn-fg)]"));
		assert.ok(rulesHtml.includes("text-[var(--ok-fg)]"));
		assert.ok(rulesHtml.includes("text-[var(--bad-fg)]"));
		assert.ok(rulesHtml.includes("h-11 min-h-[44px] md:h-9 md:min-h-[36px]"));

		const specialtyHtml = renders.find(([n]) => n === "DoctorSpecialtyPresetsCard")?.[1] ?? "";
		assert.ok(specialtyHtml.includes("h-11 min-h-[44px] md:h-9 md:min-h-[36px]"));

		const quickProtoHtml = renders.find(([n]) => n === "DoctorQuickProtocolsCard")?.[1] ?? "";
		assert.ok(quickProtoHtml.includes("h-auto!"));
		assert.ok(quickProtoHtml.includes("md:min-h-[36px]"));

		const roleActionHtml = renders.find(([n]) => n === "RoleActionButtons")?.[1] ?? "";
		assert.ok(roleActionHtml.includes("text-[var(--warn-fg)]"));
		assert.ok(roleActionHtml.includes("md:min-h-[36px] md:h-9"));

		const roleSegHtml = renders.find(([n]) => n === "RoleSelectorSegmentedBar")?.[1] ?? "";
		assert.ok(roleSegHtml.includes("md:h-auto md:min-h-[34px]"));
		assert.ok(roleSegHtml.includes("md:h-9 md:min-h-[36px]"));

		const staffFooterHtml = renders.find(([n]) => n === "StaffProfileFooter")?.[1] ?? "";
		assert.ok(staffFooterHtml.includes("text-[var(--ok-fg)]"));
		assert.ok(staffFooterHtml.includes("h-11 min-h-[44px] md:h-9 md:min-h-[36px]"));

		const cbctHtml = renders.find(([n]) => n === "DoctorCbctCardHeader")?.[1] ?? "";
		assert.ok(cbctHtml.includes("max-md:h-11 max-md:min-h-[44px]"));
	});

	it("3. Live SSR renders SettingsProtocolsTab with cards verifying 44px mobile / 36px md icon buttons", () => {
		const html = renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{
					value: {
						dashboard: {
							protocolTemplates: [
								{
									id: "tpl-1",
									specialty: "therapist",
									title: "Кариес дентина",
									visitReason: "Лечение",
									defaultDurationMinutes: 45,
									diagnosisHints: ["K02.1"],
									requiredDocuments: ["informed_consent"],
									suggestedImaging: ["rvg"],
									safetyWarnings: ["Проверить окклюзию"],
								},
							],
						},
						specialtyLabels: { therapist: "Терапевт" },
						documentLabels: { informed_consent: "ИДС" },
						imagingKindLabels: { rvg: "Визиография" },
					},
				},
				React.createElement(SettingsProtocolsTab),
			),
		);
		assert.equal(SM_SHRINK_RE.test(html), false);
		SM_SHRINK_RE.lastIndex = 0;
		assert.ok(
			html.includes("w-11 h-11 min-w-[44px] min-h-[44px] md:w-9 md:h-9 md:min-w-[36px] md:min-h-[36px]"),
		);
	});

	it("4. Live SSR renders MobileCategoryChips with semantic --info-fg / --warn-fg icons, 44px buttons, and zero ellipsis", () => {
		const html = renderToStaticMarkup(
			React.createElement(MobileCategoryChips, {
				activeCategory: "contracts",
				categoryCounts: {
					all: 12,
					contracts: 3,
					consents: 4,
					acts: 2,
					fns: 1,
					clinical: 1,
					sanpin: 1,
				},
				onSelectCategory: NOOP,
				triggerTactile: NOOP,
			}),
		);
		assert.equal(html.includes("text-blue-500"), false);
		assert.equal(html.includes("text-amber-500"), false);
		assert.ok(html.includes("text-[var(--info-fg)] shrink-0") || html.includes("shrink-0 text-[var(--info-fg)]"));
		assert.ok(html.includes("text-[var(--warn-fg)] shrink-0") || html.includes("shrink-0 text-[var(--warn-fg)]"));
		assert.ok(html.includes("text-[var(--ok-fg)]"));
		assert.equal(html.includes("..."), false);

		const buttons = extractButtonOpeningTags(html);
		assert.equal(buttons.length, 7);
		for (const tag of buttons) {
			assert.ok(tag.includes("min-h-[44px]"), `MobileCategoryChips button missing 44px min-height: ${tag}`);
			assert.ok(tag.includes("whitespace-nowrap"), `MobileCategoryChips button must avoid wrapping: ${tag}`);
		}
	});

	it("5. All semantic tokens used in migrated components pass WCAG AA (>=4.5:1) across :root + 11 themes, while legacy raw colors fail on light", () => {
		for (const theme of ALL_THEMES) {
			const label = theme ?? ":root";
			const paper = resolveColor("--paper", theme);
			const paperSoft = alphaOver(resolveColor("--paper-soft", theme), paper);
			const tealSurface = alphaOver(resolveColor("--teal-surface", theme), paper);
			for (const tok of ["--info-fg", "--warn-fg", "--ok-fg", "--bad-fg", "--primary-text"] as const) {
				const fg = resolveColor(tok, theme);
				assert.ok(
					contrastRatio(fg, paper) >= 4.5,
					`${label} ${tok} on --paper < 4.5:1`,
				);
				assert.ok(
					contrastRatio(fg, paperSoft) >= 4.5,
					`${label} ${tok} on --paper-soft < 4.5:1`,
				);
			}
			assert.ok(
				contrastRatio(resolveColor("--warn-fg", theme), tealSurface) >= 4.5,
				`${label} --warn-fg on --teal-surface < 4.5:1`,
			);
		}

		const lightPaper = resolveColor("--paper", "light");
		assert.ok(contrastRatio(parseColor("#3b82f6"), lightPaper) < 4.5);
		assert.ok(contrastRatio(parseColor("#f59e0b"), lightPaper) < 4.5);
		assert.ok(contrastRatio(parseColor("#10b981"), lightPaper) < 4.5);
		assert.ok(contrastRatio(parseColor("#f43f5e"), lightPaper) < 4.5);
		assert.ok(contrastRatio(parseColor("#d97706"), lightPaper) < 4.5);
	});
});

/**
 * batch82CopilotWcagAndDarkSlate.test.tsx
 *
 * Pure behavioral, PostCSS AST, 11-theme WCAG 2.1 AA, and live SSR verification for Batch 82
 * (`apps/web/src/components/copilot/**`):
 * 1. Parses all 50 CSS files via PostCSS AST: zero `#1e293b`/`#334155`/`#475569`/`#0f172a`
 *    or `#0d9488`, zero bare foreground `color: var(--primary|--teal|--primary-strong|--primary-hover|--teal-dark)`,
 *    zero `background(-color): var(--teal)` paired with white text, zero cyclic custom properties,
 *    and `-16 !important` verified (`<= 23` total, `0` in `copilotActionConfirmForms.css` and `copilotHudQuickApply.css`).
 * 2. Extracted CSS rule token pairs & semantic tinted surfaces (`--teal-soft`, `--teal-surface`)
 *    pass WCAG 2.1 AA (>= 4.5:1) across all 11 live themes and all 5 solid backdrops.
 * 3. Renders live SSR markup for all 36 migrated Copilot components & render helpers and verifies:
 *    - zero bare `text-[var(--primary)]` / `text-[var(--teal)]` (including `hover:`/`dark:`/`focus:`)
 *    - zero dark-slate hexes, `#0d9488`, undefined `--primary-rgb`, or low-contrast `bg-[var(--primary)]/8..20`
 *    - preserved solid Primary CTA fills (`bg-[var(--primary)] text-white`)
 *    - preserved Batch48 mobile header hooks (`copilot-history-trigger`, `copilot-mobile-mode-toggle`, `max-md:min-h-[44px]`).
 * 4. Negative guards prove pre-Batch82 tokens failed WCAG 2.1 AA on dark/ocean/emerald/cyber_xray/light/calm_teal/sakura.
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss, { type Root } from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ActionConfirmDiffBox } from "../components/copilot/actionConfirm/ActionConfirmDiffBox";
import { AiActionUndoBar } from "../components/copilot/AiActionUndoBar";
import { AmbientVisitBar } from "../components/copilot/AmbientVisitBar";
import { ActiveDiffCard } from "../components/copilot/cards/ActiveDiffCard";
import { CopilotCashboxInvoiceCard } from "../components/copilot/cards/CopilotCashboxInvoiceCard";
import { CopilotClinicalProtocolCard } from "../components/copilot/cards/CopilotClinicalProtocolCard";
import { CopilotSurgeryPassportCard } from "../components/copilot/cards/CopilotSurgeryPassportCard";
import { CopilotToolLogsView } from "../components/copilot/cards/CopilotToolLogsView";
import { EstimateTierCard } from "../components/copilot/cards/EstimateTierCard";
import { PatientProfileCard } from "../components/copilot/cards/PatientProfileCard";
import { PrescriptionCard } from "../components/copilot/cards/PrescriptionCard";
import {
	ProactiveAlertCardView,
	WhatsAppApprovalCardView,
} from "../components/copilot/cards/ProactiveAndWhatsAppCards";
import { ChairsideHUDCapsule } from "../components/copilot/chairside/ChairsideHUDCapsule";
import { ChairsideHUDProposals } from "../components/copilot/chairside/ChairsideHUDProposals";
import { ChairsideCopilotHUD } from "../components/copilot/ChairsideCopilotHUD";
import { ConfigDiffPreviewCard } from "../components/copilot/ConfigDiffPreviewCard";
import { CopilotHistoryDrawer } from "../components/copilot/CopilotHistoryDrawer";
import { CopilotLabOrderCard } from "../components/copilot/CopilotLabOrderCard";
import { CopilotMemoryTab } from "../components/copilot/CopilotMemoryTab";
import { CopilotSettingsModal } from "../components/copilot/CopilotSettingsModal";
import { CopilotSlotCard } from "../components/copilot/CopilotSlotCard";
import { CopilotStudioActionsTab } from "../components/copilot/CopilotStudioActionsTab";
import { CopilotStudioToolProposalCard } from "../components/copilot/CopilotStudioToolProposalCard";
import { CopilotTimelineCard } from "../components/copilot/CopilotTimelineCard";
import { CopilotVisitClinicalDigest } from "../components/copilot/CopilotVisitClinicalDigest";
import { CopilotVoiceStenographer } from "../components/copilot/CopilotVoiceStenographer";
import { renderInlineMarkdown } from "../components/copilot/markdown/renderInlineMarkdown";
import { CopilotThinkingMessage } from "../components/copilot/message/CopilotThinkingMessage";
import { CopilotToolMessage } from "../components/copilot/message/CopilotToolMessage";
import { renderClinicalAndReActSection } from "../components/copilot/resultCards/ResultClinicalAndReActSection";
import { renderFamilyBalanceSection } from "../components/copilot/resultCards/ResultFamilyBalanceSection";
import { renderFinancialAndGenericSection } from "../components/copilot/resultCards/ResultFinancialAndGenericSection";
import { renderWorkstationSection } from "../components/copilot/resultCards/ResultWorkstationSection";
import { SecretInputSheet } from "../components/copilot/SecretInputSheet";
import { CopilotSettingsGranularPermissions } from "../components/copilot/settings/CopilotSettingsGranularPermissions";
import { CopilotSettingsIntelligenceTab } from "../components/copilot/settings/CopilotSettingsIntelligenceTab";
import { CopilotSettingsMemoryTab } from "../components/copilot/settings/CopilotSettingsMemoryTab";
import { CopilotSettingsModelRouting } from "../components/copilot/settings/CopilotSettingsModelRouting";
import { CopilotSettingsPersonaTab } from "../components/copilot/settings/CopilotSettingsPersonaTab";
import { CopilotSettingsTrustTab } from "../components/copilot/settings/CopilotSettingsTrustTab";
import { CopilotSettingsVoicePrivacyTab } from "../components/copilot/settings/CopilotSettingsVoicePrivacyTab";
import { CopilotMessageFeed } from "../components/copilot/studio/CopilotMessageFeed";
import { CopilotStudioHeaderAndTabs } from "../components/copilot/studio/CopilotStudioHeaderAndTabs";
import { CopilotVoiceDock } from "../components/copilot/studio/CopilotVoiceDock";
import { CopilotContextTelemetryBar } from "../components/copilot/telemetry/CopilotContextTelemetryBar";
import {
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const COPILOT_CSS_ROOT = path.join(WEB_SRC, "components/copilot");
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
const DARK_SLATE_HEX_RE = /#(?:1e293b|334155|475569|0f172a)\b/gi;
const RAW_0D9488_RE = /#0d9488\b/gi;
const TW_BARE_ACCENT_RE = /text-\[var\(--(?:primary|teal)(?:,[^)]+)?\)\]/g;
const LOW_CONTRAST_TINT_RE = /bg-\[var\(--primary\)\]\/(?:8|10|12|15|20)\b/g;
const CYCLIC_VAR_RE = /^var\(\s*(--[\w-]+)(?:\s*,[^)]+)?\)$/;

function walkCssFiles(dir: string, out: string[] = []): string[] {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (entry.isDirectory()) {
			if (entry.name === "__tests__") continue;
			walkCssFiles(path.join(dir, entry.name), out);
		} else if (entry.name.endsWith(".css")) {
			out.push(path.join(dir, entry.name));
		}
	}
	return out.sort();
}

function parseCopilotCssAst(relOrAbsCss: string): Root {
	const abs = path.isAbsolute(relOrAbsCss) ? relOrAbsCss : path.join(WEB_SRC, relOrAbsCss);
	return postcss.parse(readFileSync(abs, "utf8"), { from: relOrAbsCss });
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

describe("Batch 82: Copilot WCAG 11-theme AA, zero dark-slate & zero #0d9488", () => {
	it("1. All 50 copilot CSS ASTs have zero dark-slate, #0d9488, bare fg tokens, or white-on-teal buttons", () => {
		const cssFiles = walkCssFiles(COPILOT_CSS_ROOT);
		assert.equal(cssFiles.length, 50, `Expected 50 CSS files in copilot/, found ${cssFiles.length}`);

		let importantCount = 0;
		const violations: string[] = [];
		const bgTealWithWhiteText: string[] = [];
		const importantByFile = new Map<string, number>();

		for (const absPath of cssFiles) {
			const r = path.relative(WEB_SRC, absPath).replace(/\\/g, "/");
			const root = parseCopilotCssAst(absPath);
			let fileImportant = 0;

			root.walkDecls((decl) => {
				const prop = decl.prop.trim().toLowerCase();
				const value = decl.value.trim();
				const line = decl.source?.start?.line ?? 0;

				if (decl.important) {
					importantCount += 1;
					fileImportant += 1;
				}
				if (DARK_SLATE_HEX_RE.test(value)) {
					violations.push(`${r}:${line} dark-slate hex in ${prop}: ${value}`);
				}
				DARK_SLATE_HEX_RE.lastIndex = 0;
				if (RAW_0D9488_RE.test(value)) {
					violations.push(`${r}:${line} #0d9488 in ${prop}: ${value}`);
				}
				RAW_0D9488_RE.lastIndex = 0;
				if (TEXT_COLOR_PROPS.has(prop) && BARE_ACCENT_VAR_RE.test(value)) {
					violations.push(`${r}:${line} bare accent fg ${prop}: ${value}`);
				}
				if (prop.startsWith("--")) {
					const m = CYCLIC_VAR_RE.exec(value);
					if (m?.[1] === prop) {
						violations.push(`${r}:${line} cyclic custom property ${prop}: ${value}`);
					}
				}
			});

			root.walkRules((rule) => {
				let bgVal = "";
				let fgVal = "";
				rule.walkDecls((decl) => {
					const prop = decl.prop.trim().toLowerCase();
					if (prop === "background" || prop === "background-color") bgVal = decl.value.trim();
					if (prop === "color") fgVal = decl.value.trim().toLowerCase();
				});
				if (
					/^var\(\s*--(?:teal|teal-dark)(?:\s*,[^)]+)?\)$/.test(bgVal) &&
					(fgVal === "#fff" || fgVal === "#ffffff" || fgVal.includes("--primary-fg"))
				) {
					bgTealWithWhiteText.push(`${r}:${rule.source?.start?.line ?? 0} ${rule.selector}`);
				}
			});

			if (fileImportant > 0) importantByFile.set(r, fileImportant);
		}

		assert.deepEqual(violations, [], `CSS AST violations:\n${violations.join("\n")}`);
		assert.deepEqual(bgTealWithWhiteText, [], `White text on --teal background:\n${bgTealWithWhiteText.join("\n")}`);
		assert.equal(importantByFile.get("components/copilot/actionStyles/copilotActionConfirmForms.css") ?? 0, 0);
		assert.equal(importantByFile.get("components/copilot/hudStyles/copilotHudQuickApply.css") ?? 0, 0);
		assert.ok(importantCount <= 23, `Expected !important <= 23 in copilot CSS, got ${importantCount}`);
	});

	it("2. Extracted CSS rule token pairs & semantic tinted surfaces pass WCAG 2.1 AA (>= 4.5:1) across all 11 themes", () => {
		const rulesToCheck: Array<{
			file: string;
			selector: string;
			fgProp?: string;
			bgProp?: string;
			fallbackBgToken?: string;
		}> = [
			{ file: "components/copilot/styles/copilotStudio.css", selector: ".copilot-voice-status", fallbackBgToken: "--teal-soft" },
			{ file: "components/copilot/styles/copilotStudio.css", selector: ".copilot-studio-icon-badge", bgProp: "background-color" },
			{ file: "components/copilot/styles/copilotStudio.css", selector: ".copilot-primary-cta", bgProp: "background-color" },
			{ file: "components/copilot/styles/copilotStudio.css", selector: ".copilot-send-btn.dente-btn-primary", bgProp: "background-color" },
			{ file: "components/copilot/styles/copilotStudio.css", selector: ".copilot-send-btn.dente-btn-primary:hover", bgProp: "background-color" },
			{ file: "components/copilot/actionStyles/copilotActionConfirmDiff.css", selector: ".copilot-action-confirm-diff-badge", bgProp: "background-color" },
			{ file: "components/copilot/actionStyles/copilotActionConfirmDiff.css", selector: ".copilot-action-confirm-diff-text.highlight", fallbackBgToken: "--teal-soft" },
			{ file: "components/copilot/actionStyles/copilotActionConfirmParams.css", selector: ".copilot-action-confirm-field-icon", fallbackBgToken: "--paper" },
			{ file: "components/copilot/cardsStyles/copilotEstimateTierStages.css", selector: ".copilot-et-apply-btn", bgProp: "background-color" },
			{ file: "components/copilot/cardsStyles/copilotEstimateTierStages.css", selector: ".copilot-et-apply-btn:hover", bgProp: "background-color" },
			{ file: "components/copilot/cardsStyles/copilotHitlActions.css", selector: ".copilot-hitl-approve-btn", bgProp: "background-color" },
			{ file: "components/copilot/cardsStyles/copilotHitlActions.css", selector: ".copilot-hitl-discuss-btn", bgProp: "background-color" },
			{ file: "components/copilot/cardsStyles/copilotHitlDraft.css", selector: ".copilot-hitl-edit-toggle", fallbackBgToken: "--paper" },
			{ file: "components/copilot/cardsStyles/copilotPatientActions.css", selector: ".copilot-pp-primary-btn", bgProp: "background-color" },
			{ file: "components/copilot/cardsStyles/copilotPatientActions.css", selector: ".copilot-pp-primary-btn:hover", bgProp: "background-color" },
			{ file: "components/copilot/cardsStyles/copilotPatientFinanceStrip.css", selector: ".copilot-pp-finance-val.positive", fallbackBgToken: "--paper" },
			{ file: "components/copilot/cardsStyles/copilotPrescriptionActions.css", selector: ".copilot-rx-sign-btn", bgProp: "background-color" },
			{ file: "components/copilot/cardsStyles/copilotPrescriptionActions.css", selector: ".copilot-rx-sign-btn:hover", bgProp: "background-color" },
			{ file: "components/copilot/cardsStyles/copilotProactiveAlertBody.css", selector: ".copilot-proactive-action-btn.primary", bgProp: "background-color" },
			{ file: "components/copilot/cardsStyles/copilotProactiveAlertBody.css", selector: ".copilot-proactive-action-btn.primary:hover", bgProp: "background-color" },
			{ file: "components/copilot/cardsStyles/copilotProtocol043Fields.css", selector: ".copilot-043-save-btn", bgProp: "background-color" },
			{ file: "components/copilot/cardsStyles/copilotProtocol043Fields.css", selector: ".copilot-043-save-btn:hover:not(:disabled)", bgProp: "background-color" },
			{ file: "components/copilot/cardsStyles/copilotRetentionGapCards.css", selector: ".copilot-gap-invite-btn", bgProp: "background-color" },
			{ file: "components/copilot/cardsStyles/copilotRetentionGapCards.css", selector: ".copilot-gap-invite-btn:hover", bgProp: "background-color" },
			{ file: "components/copilot/cardsStyles/copilotSchedulePickerHeader.css", selector: ".copilot-sp-doctor-icon", bgProp: "background-color" },
			{ file: "components/copilot/cardsStyles/copilotSchedulePickerHeader.css", selector: ".copilot-sp-date-chip.active", bgProp: "background-color" },
			{ file: "components/copilot/cardsStyles/copilotScheduleSlotsGrid.css", selector: ".copilot-sp-slot-btn.selected", bgProp: "background-color" },
			{ file: "components/copilot/cardsStyles/copilotScheduleSlotsGrid.css", selector: ".copilot-sp-book-btn", bgProp: "background-color" },
			{ file: "components/copilot/cardsStyles/copilotScheduleSlotsGrid.css", selector: ".copilot-sp-book-btn:hover", bgProp: "background-color" },
			{ file: "components/copilot/cardsStyles/copilotSentimentBadges.css", selector: ".copilot-sentiment-badge.sentiment-positive", bgProp: "background-color" },
			{ file: "components/copilot/cardsStyles/copilotZtlLabOrders.css", selector: ".copilot-ztl-book-btn", bgProp: "background-color" },
			{ file: "components/copilot/cardsStyles/copilotZtlLabOrders.css", selector: ".copilot-ztl-book-btn:hover", bgProp: "background-color" },
			{ file: "components/copilot/CopilotVoiceStenographer.css", selector: ".copilot-entity-pill--tooth", bgProp: "background" },
			{ file: "components/copilot/hudStyles/copilotHudQuickApply.css", selector: '[data-testid="btn-chairside-choose-another-protocol"]', bgProp: "background-color" },
		];

		const roots = new Map<string, Root>();
		const getRoot = (file: string): Root => {
			let r = roots.get(file);
			if (!r) {
				r = parseCopilotCssAst(file);
				roots.set(file, r);
			}
			return r;
		};

		const failures: string[] = [];
		for (const spec of rulesToCheck) {
			const root = getRoot(spec.file);
			const fgExpr =
				readRuleDecl(root, spec.selector, spec.fgProp ?? "color") ??
				(spec.selector.includes(":hover") ? "var(--primary-fg, #ffffff)" : null);
			const bgExpr = spec.bgProp
				? readRuleDecl(root, spec.selector, spec.bgProp)
				: `var(${spec.fallbackBgToken ?? "--paper"})`;
			assert.ok(fgExpr, `Missing fg declaration for ${spec.file} ${spec.selector}`);
			assert.ok(bgExpr, `Missing bg declaration for ${spec.file} ${spec.selector}`);

			for (const theme of ALL_11_THEMES) {
				const rawFg = resolveCssColorExpr(fgExpr, theme);
				const rawBg = resolveCssColorExpr(bgExpr, theme);
				if (rawBg[3] < 1) {
					for (const backdropTok of SOLID_BACKDROPS) {
						const bg = alphaOver(rawBg, resolveThemeColor(backdropTok, theme));
						const fg = rawFg[3] < 1 ? alphaOver(rawFg, bg) : rawFg;
						const ratio = contrastRatio(fg, bg);
						if (ratio < 4.5) {
							failures.push(`${theme} ${spec.file} ${spec.selector} over ${backdropTok}: ${ratio.toFixed(2)}:1`);
						}
					}
				} else {
					const fg = rawFg[3] < 1 ? alphaOver(rawFg, rawBg) : rawFg;
					const ratio = contrastRatio(fg, rawBg);
					if (ratio < 4.5) {
						failures.push(`${theme} ${spec.file} ${spec.selector}: ${ratio.toFixed(2)}:1`);
					}
				}
			}
		}

		for (const theme of ALL_11_THEMES) {
			const fg = resolveThemeColor("--primary-text", theme);
			for (const surfaceTok of ["--teal-soft", "--teal-surface"] as const) {
				const rawBg = resolveThemeColor(surfaceTok, theme);
				if (rawBg[3] < 1) {
					for (const backdropTok of SOLID_BACKDROPS) {
						const bg = alphaOver(rawBg, resolveThemeColor(backdropTok, theme));
						const ratio = contrastRatio(fg, bg);
						if (ratio < 4.5) {
							failures.push(`${theme}: --primary-text on ${surfaceTok} over ${backdropTok} = ${ratio.toFixed(2)}:1`);
						}
					}
				} else {
					const ratio = contrastRatio(fg, rawBg);
					if (ratio < 4.5) {
						failures.push(`${theme}: --primary-text on ${surfaceTok} = ${ratio.toFixed(2)}:1`);
					}
				}
			}
		}

		assert.deepEqual(failures, [], `WCAG 2.1 AA failures:\n${failures.join("\n")}`);
	});

	it("3. All 36 migrated Copilot components & helpers render clean SSR markup with AA tokens, preserved CTAs, and B48 mobile hooks", () => {
		const noop = () => {};
		const endRef = { current: null as HTMLDivElement | null };
		const toothProposal = { toothNumber: 36, state: "caries" as const, stateLabel: "Кариес", surfaces: ["O"] };
		const renders: Array<readonly [string, string]> = [
			[
				"AiActionUndoBar",
				renderToStaticMarkup(
					<AiActionUndoBar
						batches={[{ undoBatchId: "b-1", summaryRu: "Обновление", createdAtIso: "2026-12-01T10:00:00Z", isReverted: false, itemsCount: 1 }]}
					/>,
				),
			],
			[
				"AmbientVisitBar",
				renderToStaticMarkup(
					<AmbientVisitBar
						inlineHeader
						initialProposal={{
							teethUpdates: [{ toothNumber: 36, state: "caries", label: "Кариес" }],
							soapPatch: { diagnosis: "K02.1" },
							billingItems: [],
						}}
					/>,
				),
			],
			[
				"ChairsideCopilotHUD",
				renderToStaticMarkup(<ChairsideCopilotHUD initialOpen activeTooth={36} patientName="Тестов Тест" />),
			],
			[
				"ConfigDiffPreviewCard",
				renderToStaticMarkup(
					<ConfigDiffPreviewCard
						patches={[{ key: "clinic.name", value: "Новое" }]}
						initialDiffs={[
							{
								key: "clinic.name",
								titleRu: "Название",
								scopeType: "org",
								scopeId: null,
								oldValue: "Старое",
								newValue: "Новое",
								changed: true,
								isSecret: false,
								saveMode: "live",
							},
						]}
					/>,
				),
			],
			[
				"CopilotHistoryDrawer",
				renderToStaticMarkup(<CopilotHistoryDrawer isOpen onClose={noop} onSelectThread={noop} />),
			],
			[
				"CopilotSettingsModal",
				renderToStaticMarkup(<CopilotSettingsModal isOpen embedded onClose={noop} />),
			],
			[
				"CopilotStudioActionsTab",
				renderToStaticMarkup(
					<CopilotStudioActionsTab
						activeTooth={36}
						runtimeMode="web_browser"
						toolExecutionLogs={[]}
						activeDiff={null}
						setActiveDiff={noop}
						applyActiveDiff={noop}
						rejectActiveDiff={noop}
						executeApiTool={async () => {}}
					/>,
				),
			],
			[
				"CopilotVoiceStenographer",
				renderToStaticMarkup(<CopilotVoiceStenographer isOpen initialTranscript="кариес 36" onClose={noop} />),
			],
			[
				"SecretInputSheet",
				renderToStaticMarkup(
					<SecretInputSheet
						open
						prompt={{ secretKey: "test.key", providerGroup: "ai", labelRu: "Ключ" }}
						onClose={noop}
					/>,
				),
			],
			[
				"ActionConfirmDiffBox",
				renderToStaticMarkup(
					<ActionConfirmDiffBox clinicalDiff={{ target: "Зуб 36", from: "Норма", to: "Кариес", badge: "Изменение" }} />,
				),
			],
			[
				"CopilotClinicalProtocolCard",
				renderToStaticMarkup(
					<CopilotClinicalProtocolCard
						data={{
							procedureName: "Лечение кариеса",
							tooth: 36,
							matchedIcd10: "K02.1",
							patch: { diagnosis: "K02.1" },
							alternatives: [{ id: "a1", procedureName: "Пульпит", matchedIcd10: "K04.0" }],
						}}
					/>,
				),
			],
			[
				"ProactiveAlertCardView",
				renderToStaticMarkup(
					<ProactiveAlertCardView
						alert={{ id: "al-1", title: "Напоминание", description: "Осмотр", urgency: "NORMAL", actions: [] }}
					/>,
				),
			],
			[
				"WhatsAppApprovalCardView",
				renderToStaticMarkup(
					<WhatsAppApprovalCardView
						card={{
							approvalId: "wa-1",
							patientName: "Тестов",
							phone: "+79000000000",
							incomingSnippet: "Когда запись?",
							draftReply: "Завтра в 10:00",
							urgency: "NORMAL",
							status: "pending",
						}}
					/>,
				),
			],
			[
				"ChairsideHUDCapsule",
				renderToStaticMarkup(
					<ChairsideHUDCapsule
						displayPatientName="Тестов Тест"
						isListening={false}
						onToggleVoice={noop}
						ttsAutoSpeak={true}
						onToggleTtsAutoSpeak={noop}
						toothProposal={toothProposal}
						onRemoveTooth={noop}
						diagnosis="K02.1"
						onRemoveDiagnosis={noop}
						anestheticProposal={null}
						onRemoveAnesthetic={noop}
						servicesProposal={[]}
						servicesTotalPrice={0}
						onRemoveServices={noop}
						onApplyAllActions={noop}
						isDrawerOpen={true}
						onToggleDrawer={noop}
						isDocked={false}
						onToggleDock={noop}
						onMinimize={noop}
						onClose={noop}
						onExpandToStudio={noop}
					/>,
				),
			],
			[
				"ChairsideHUDProposals",
				renderToStaticMarkup(
					<ChairsideHUDProposals
						toothProposal={toothProposal}
						servicesProposal={[{ id: "s1", title: "Пломба", priceRub: 5000, quantity: 1 }]}
						servicesTotalPrice={5000}
						soapProposal={{ complaint: "", anamnesis: "", objectiveStatus: "", diagnosis: "K02.1", treatmentPlan: "", recommendations: "" }}
						anestheticProposal={{ drugName: "Артикаин", carpulesCount: 1 }}
						consentProposal={{ consentCode: "IDS", procedureType: "Кариес" }}
						safetyAlert={{ title: "Заметка", description: "Проверка" }}
						onApplyTooth={noop}
						onApplyServices={noop}
						onApplySoap={noop}
						onDismissSafetyAlert={noop}
					/>,
				),
			],
			[
				"CopilotThinkingMessage",
				renderToStaticMarkup(
					<CopilotThinkingMessage message={{ kind: "thinking", id: "th-1", text: "Разбор", streaming: true }} />,
				),
			],
			[
				"CopilotToolMessage",
				renderToStaticMarkup(
					<CopilotToolMessage
						message={{
							kind: "tool",
							id: "tm-1",
							callId: "c-1",
							name: "updateToothStatus",
							status: "confirmation_required",
							args: { tooth: 36 },
						}}
					/>,
				),
			],
			[
				"renderInlineMarkdown",
				renderToStaticMarkup(<>{renderInlineMarkdown("Код `36` и [ссылка](https://example.com)")}</>),
			],
			[
				"renderClinicalAndReActSection",
				renderToStaticMarkup(<>{renderClinicalAndReActSection("update_tooth", { toothNumber: 36, newState: "caries", success: true })}</>),
			],
			[
				"renderFamilyBalanceSection",
				renderToStaticMarkup(<>{renderFamilyBalanceSection("family_balance", { total_family_balance_rub: 15000, members: [] })}</>),
			],
			[
				"renderFinancialAndGenericSection",
				renderToStaticMarkup(<>{renderFinancialAndGenericSection("finance_revenue", { total_rub: 25000 })}</>),
			],
			[
				"renderWorkstationSection",
				renderToStaticMarkup(<>{renderWorkstationSection("capture_screen", { appName: "RVG", filePath: "a.png" }, null, "desktop_native")}</>),
			],
			[
				"CopilotSettingsGranularPermissions",
				renderToStaticMarkup(<CopilotSettingsGranularPermissions setGranularPermissions={noop} />),
			],
			[
				"CopilotSettingsIntelligenceTab",
				renderToStaticMarkup(
					<CopilotSettingsIntelligenceTab speedMode="turbo" setSpeedMode={noop} showThinkingProcess={true} setShowThinkingProcess={noop} />,
				),
			],
			[
				"CopilotSettingsMemoryTab",
				renderToStaticMarkup(<CopilotSettingsMemoryTab />),
			],
			[
				"CopilotSettingsPersonaTab",
				renderToStaticMarkup(
					<CopilotSettingsPersonaTab
						clinicalSpecialization="therapy"
						setClinicalSpecialization={noop}
						diaryTemplate="soap"
						setDiaryTemplate={noop}
						customInstructions=""
						setCustomInstructions={noop}
					/>,
				),
			],
			[
				"CopilotMessageFeed",
				renderToStaticMarkup(
					<CopilotMessageFeed
						messages={[
							{
								id: "mf-1",
								role: "assistant",
								text: "Ответ",
								timestamp: "10:00",
								citation: "Протокол",
								actionProposals: [
									{ id: "p1", toolName: "updateToothStatus", description: "Зуб 36", payload: { tooth: 36 } },
									{ id: "p2", toolName: "generateSoapDiary", description: "Дневник", payload: { tooth: 36 } },
								],
								secretPrompt: { secretKey: "k", providerGroup: "ai", labelRu: "Ключ" },
							},
						]}
						activeTooth={36}
						activeDiff={null}
						applyActiveDiff={noop}
						rejectActiveDiff={noop}
						appliedActionIds={new Set()}
						actionError={null}
						onApplyAction={noop}
						onApplyAllActions={noop}
						onRejectMessageAction={noop}
						onSendMessage={noop}
						isStreaming={false}
						speedMode="turbo"
						showThinkingProcess={false}
						currentThought=""
						activeToolName={null}
						messagesEndRef={endRef}
					/>,
				),
			],
			[
				"CopilotVoiceDock",
				renderToStaticMarkup(
					<CopilotVoiceDock
						messages={[{ id: "vd-1", role: "assistant", text: "Ответ готов", timestamp: "10:00", suggestedReplies: ["Далее"] }]}
						isStreaming={false}
						isListening={true}
						audioLevel={0.4}
						audioMode="gemini_live"
						speechHealth={{ checked: true, cloudReady: true, activeEngine: "gemini_live" }}
						streamManager={null}
						inputText="Привет"
						onInputChange={noop}
						onToggleListening={noop}
						onStopListening={noop}
						onSendMessage={noop}
					/>,
				),
			],
			[
				"CopilotContextTelemetryBar",
				renderToStaticMarkup(
					<CopilotContextTelemetryBar patientName="Тестов Тест" activeTooth={36} activeDoctor="Врач" activeView="Визит" />,
				),
			],
			[
				"CopilotStudioHeaderAndTabs",
				renderToStaticMarkup(
					<CopilotStudioHeaderAndTabs
						ctxSnapshot={{ patientName: "Тестов Тест", patientId: "p-1", activeTooth: 36, activeDoctor: "Врач Тест", activeViewLabel: "Визит" }}
						activeTab="dialog"
						setActiveTab={noop}
						onInteractionModeChange={noop}
						onToggleTtsAutoSpeak={noop}
						ttsAutoSpeak={true}
						onOpenHistory={noop}
						onOpenSettings={noop}
						onCollapseToHud={noop}
						onClose={noop}
					/>,
				),
			],
			[
				"CopilotStudioToolProposalCard",
				renderToStaticMarkup(
					<CopilotStudioToolProposalCard
						message={{
							id: "m-1",
							role: "assistant",
							text: "Предложение",
							timestamp: "10:00",
							actionProposal: { id: "ap-1", toolName: "updateToothStatus", description: "Кариес 36", payload: { tooth: 36 } },
						}}
						isActionApplied={false}
						activeTooth={36}
						actionError={null}
						onApply={noop}
						onReject={noop}
					/>,
				),
			],
			[
				"CopilotVisitClinicalDigest",
				renderToStaticMarkup(<CopilotVisitClinicalDigest activeTooth={36} onSendMessage={noop} />),
			],
			["CopilotMemoryTab", renderToStaticMarkup(<CopilotMemoryTab />)],
			[
				"CopilotSettingsTrustTab",
				renderToStaticMarkup(
					<CopilotSettingsTrustTab
						trustLevel="balanced"
						setTrustLevel={noop}
						granularPermissions={{
							autoApproveFileReads: true,
							autoApproveFileWrites: false,
							autoApproveClinicalMutations: true,
							autoApproveFinancialDrafts: true,
							autoApproveExternalSoftware: false,
						}}
						setGranularPermissions={noop}
					/>,
				),
			],
			[
				"CopilotSettingsVoicePrivacyTab",
				renderToStaticMarkup(
					<CopilotSettingsVoicePrivacyTab
						webSpeechSensitivity="normal"
						setSpeechSensitivity={noop}
						autoSaveDrafts={true}
						setAutoSaveDrafts={noop}
						maskPhiData={false}
						setMaskPhiData={noop}
						autoMicOnAppointmentOpen={false}
						setAutoMic={noop}
						setSpeechEngine={noop}
						setGlobalHotkey={noop}
						setTtsAutoSpeak={noop}
						voiceGatewayStatus="ready"
					/>,
				),
			],
			[
				"CopilotSettingsModelRouting",
				renderToStaticMarkup(
					<CopilotSettingsModelRouting
						modelRoutingMode="server_managed"
						setModelRoutingMode={noop}
						byokProvider="gemini"
						setByokProvider={noop}
						byokApiKey=""
						setByokApiKey={noop}
						byokModel=""
						setByokModel={noop}
						skipRemoteFetch
					/>,
				),
			],
			[
				"CopilotLabOrderCard",
				renderToStaticMarkup(
					<CopilotLabOrderCard orders={[{ id: "l-1", order_number: "12", status: "in_production", prosthesis_kind: "Коронка" }]} />,
				),
			],
			[
				"CopilotTimelineCard",
				renderToStaticMarkup(
					<CopilotTimelineCard events={[{ id: "e-1", type: "visit", title: "Осмотр", date: "2026-12-01T10:00:00Z" }]} patientId="p-1" onSelectPatient={noop} />,
				),
			],
			[
				"CopilotSlotCard",
				renderToStaticMarkup(
					<CopilotSlotCard slot={{ start_time: "2026-12-01T10:00:00Z", end_time: "2026-12-01T10:30:00Z", doctor_name: "Врач" }} />,
				),
			],
			[
				"ActiveDiffCard",
				renderToStaticMarkup(
					<ActiveDiffCard diff={{ id: "d-1", title: "Изменение", targetEntity: "Зуб 36", beforeText: "Норма", afterText: "Кариес", applied: true }} />,
				),
			],
			[
				"CopilotCashboxInvoiceCard",
				renderToStaticMarkup(
					<CopilotCashboxInvoiceCard data={{ totalKopecks: 500000, items: [{ name: "Пломба", priceRub: 5000 }] }} />,
				),
			],
			[
				"CopilotSurgeryPassportCard",
				renderToStaticMarkup(
					<CopilotSurgeryPassportCard data={{ toothNumber: 36, procedureName: "Имплантация", torqueNcm: 35, isqIndex: 72 }} />,
				),
			],
			[
				"CopilotToolLogsView",
				renderToStaticMarkup(
					<CopilotToolLogsView
						logs={[{ id: "t-1", toolName: "update_tooth", category: "clinical", status: "success", args: { tooth: 36 }, resultSummary: "Обновлено", timestamp: "10:00" }]}
					/>,
				),
			],
			["EstimateTierCard", renderToStaticMarkup(<EstimateTierCard data={{ selectedTier: "optimum" }} />)],
			[
				"PrescriptionCard",
				renderToStaticMarkup(
					<PrescriptionCard
						prescription={{
							id: "rx-1",
							patientName: "Тестов Тест",
							doctorName: "Врач Тест",
							drugs: [{ id: "d1", mnn: "Ibuprofen", dosage: "400 мг", quantity: "10", signa: "По 1 таб." }],
							isSignedUkep: true,
							ukepCertificate: "CERT-123",
							ukepSignedAt: "2026-12-01",
						}}
					/>,
				),
			],
			[
				"PatientProfileCard",
				renderToStaticMarkup(
					<PatientProfileCard
						patient={{ id: "p-1", fullName: "Тестов Тест", lastVisitDate: "2026-12-01", nextAppointmentDate: "2026-12-10" }}
					/>,
				),
			],
		];

		const byName = new Map<string, string>();
		for (const [name, html] of renders) {
			byName.set(name, html);
			assert.equal(TW_BARE_ACCENT_RE.test(html), false, `${name} emitted bare text-[var(--primary|--teal)]`);
			TW_BARE_ACCENT_RE.lastIndex = 0;
			assert.equal(LOW_CONTRAST_TINT_RE.test(html), false, `${name} emitted low-contrast bg-[var(--primary)]/alpha`);
			LOW_CONTRAST_TINT_RE.lastIndex = 0;
			assert.equal(DARK_SLATE_HEX_RE.test(html), false, `${name} emitted dark-slate hex`);
			DARK_SLATE_HEX_RE.lastIndex = 0;
			assert.equal(RAW_0D9488_RE.test(html), false, `${name} emitted #0d9488`);
			RAW_0D9488_RE.lastIndex = 0;
			assert.equal(html.includes("--primary-rgb"), false, `${name} emitted --primary-rgb`);
		}

		// Ensure migrated accent classes actually appear in rendered DOM
		for (const key of [
			"AmbientVisitBar",
			"CopilotStudioHeaderAndTabs",
			"CopilotStudioToolProposalCard",
			"CopilotVisitClinicalDigest",
			"CopilotMemoryTab",
			"CopilotSettingsTrustTab",
			"CopilotSettingsVoicePrivacyTab",
			"CopilotSettingsModelRouting",
			"CopilotLabOrderCard",
			"CopilotTimelineCard",
			"CopilotSlotCard",
			"ActiveDiffCard",
			"CopilotCashboxInvoiceCard",
			"CopilotSurgeryPassportCard",
			"CopilotToolLogsView",
			"EstimateTierCard",
			"PrescriptionCard",
			"PatientProfileCard",
		]) {
			const html = byName.get(key) ?? "";
			assert.equal(
				html.includes("var(--primary-text)") || html.includes("var(--teal-text)"),
				true,
				`${key} expected --primary-text or --teal-text in rendered output`,
			);
		}

		// Verify solid Primary CTA button fills and theme-aware --primary-fg ink remain intact in rendered DOM
		for (const key of ["CopilotMessageFeed", "CopilotVoiceDock", "CopilotSettingsTrustTab"]) {
			const html = byName.get(key) ?? "";
			assert.equal(html.includes("bg-[var(--primary)]"), true, `${key} lost bg-[var(--primary)] CTA fill`);
			assert.equal(html.includes("text-[var(--primary-fg)]"), true, `${key} lost text-[var(--primary-fg)] CTA ink`);
		}
		for (const theme of ALL_11_THEMES) {
			const fg = resolveThemeColor("--primary-fg", theme);
			const bg = resolveThemeColor("--primary", theme);
			const hoverBg = resolveThemeColor("--primary-hover", theme);
			assert.ok(
				contrastRatio(fg, bg) >= 4.5,
				`${theme}: --primary-fg on --primary = ${contrastRatio(fg, bg).toFixed(2)}:1 < 4.5:1`,
			);
			assert.ok(
				contrastRatio(fg, hoverBg) >= 4.5,
				`${theme}: --primary-fg on --primary-hover = ${contrastRatio(fg, hoverBg).toFixed(2)}:1 < 4.5:1`,
			);
		}

		// Verify Batch48 mobile hooks in rendered header DOM
		const headerHtml = byName.get("CopilotStudioHeaderAndTabs") ?? "";
		assert.equal(headerHtml.includes('data-testid="copilot-history-trigger"'), true);
		assert.equal(headerHtml.includes('data-testid="copilot-mobile-mode-toggle"'), true);
		assert.equal(headerHtml.includes("max-md:min-h-[44px]"), true);
	});

	it("4. Negative guards confirm legacy Batch82 tokens failed WCAG 2.1 AA across themes", () => {
		for (const theme of DARK_THEMES) {
			assert.ok(
				contrastRatio(resolveThemeColor("--primary", theme), resolveThemeColor("--paper", theme)) < 4.5,
				`Expected bare --primary on ${theme} --paper to fail AA`,
			);
		}
		for (const theme of ["dark", "night", "oled"] as const) {
			assert.ok(
				contrastRatio(resolveThemeColor("--teal", theme), resolveThemeColor("--paper", theme)) < 4.5,
				`Expected bare --teal on ${theme} --paper to fail AA`,
			);
		}
		assert.ok(
			contrastRatio(resolveThemeColor("--teal", "sakura"), resolveThemeColor("--paper-soft", "sakura")) < 4.5,
		);
		const white = parseColor("#ffffff");
		for (const theme of ["ocean", "emerald", "cyber_xray"] as const) {
			assert.ok(
				contrastRatio(white, resolveThemeColor("--teal", theme)) < 4.5,
				`Expected white on --teal to fail AA in ${theme}`,
			);
			assert.ok(
				contrastRatio(white, resolveThemeColor("--teal-dark", theme)) < 4.5,
				`Expected white on --teal-dark to fail AA in ${theme}`,
			);
		}
		assert.ok(contrastRatio(white, resolveThemeColor("--teal", "sakura")) >= 4.5);
		assert.ok(contrastRatio(white, parseColor("#0d9488")) < 4.5);
		for (const theme of ["light", "calm_teal", "sakura"] as const) {
			const p = resolveThemeColor("--primary", theme);
			const bg = alphaOver([p[0], p[1], p[2], 0.2], resolveThemeColor("--paper", theme));
			assert.ok(contrastRatio(resolveThemeColor("--primary-text", theme), bg) < 4.5);
		}
	});
});

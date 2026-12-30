/**
 * batch127VisitWcag11ThemesAndChannel6G.test.tsx
 *
 * PostCSS AST, 11-theme + OLED WCAG 2.1 AA, live SSR, mobile HIG touch targets,
 * and A4 print #0f766e verification for Batch127 (`apps/web/src/components/visit/**`).
 *
 * Zero `test-source-grep`:
 * - Parses `styles/layers/01-tokens.css` and every modified `visit/**\/*.css` via PostCSS AST.
 * - Executes live `renderToStaticMarkup` across key migrated `visit/` components and helpers.
 * - Executes `renderPatientMemoPrintHtml` directly to assert `#0f766e` (`5.47:1` on `#ffffff`).
 * - Includes negative contrast guards proving legacy tokens fail WCAG 2.1 AA.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { CANONICAL_DIAGNOSIS_BUNDLES } from "@dental/shared";
import postcss from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { renderPatientMemoPrintHtml } from "../lib/clinicalProtocols";
import { ChairsidePackageHeader } from "../components/visit/ChairsidePackageHeader";
import { ChairsideToothFdiGrid } from "../components/visit/ChairsideToothFdiGrid";
import { ChairsideToothSelector } from "../components/visit/ChairsideToothSelector";
import { PatientMemoPrintModal } from "../components/visit/PatientMemoPrintModal";
import { AnamnesisBottomBar } from "../components/visit/anamnesisTab/AnamnesisBottomBar";
import { VisitBillingEmptyState } from "../components/visit/billing/VisitBillingEmptyState";
import { DiagnosticsSegmentedModes } from "../components/visit/diagnosticsTab/DiagnosticsSegmentedModes";
import { EmkProtocolStepper } from "../components/visit/emkControlBoard/EmkProtocolStepper";
import { VisitEmkCompletionSection } from "../components/visit/emkTab/VisitEmkCompletionSection";
import { IntakeCockpitHeader } from "../components/visit/intakeCockpitModules/IntakeCockpitHeader";
import { IntakePatientsCardGridColumn } from "../components/visit/intakeCockpitModules/IntakePatientsCardGridColumn";
import {
	IntakeQueueListColumn,
	QUEUE_STATUS_META,
} from "../components/visit/intakeCockpitModules/IntakeQueueListColumn";
import { ChairsideProtocolsSection } from "../components/visit/mobileChairside/ChairsideProtocolsSection";
import { ChairsideSmartMicrophone } from "../components/visit/mobileChairside/ChairsideSmartMicrophone";
import { DentitionStatusBanner } from "../components/visit/odontogramTab/DentitionStatusBanner";
import { OdontogramSkeleton } from "../components/visit/odontogramTab/OdontogramSkeleton";
import { ClinicalAllPresetsGrid } from "../components/visit/presets/ClinicalAllPresetsGrid";
import { ClinicalPresetsHeader } from "../components/visit/presets/ClinicalPresetsHeader";
import { ClinicalQuickToothSelectorStrip } from "../components/visit/presets/ClinicalQuickToothSelectorStrip";
import { ClinicalTopScenariosSubbar } from "../components/visit/presets/ClinicalTopScenariosSubbar";
import { SpecialtyFocusBar } from "../components/visit/specialtyFocusModules/SpecialtyFocusBar";
import { SpecialtyFocusBarCompact } from "../components/visit/specialtyFocusModules/SpecialtyFocusBarCompact";
import { VisitBillingSummarySection } from "../components/visit/summaryModal/VisitBillingSummarySection";
import { VisitFollowUpSection } from "../components/visit/summaryModal/VisitFollowUpSection";
import { VisitRecommendationsSection } from "../components/visit/summaryModal/VisitRecommendationsSection";
import { TherapySurfaceSelector } from "../components/visit/therapy/modules/TherapySurfaceSelector";
import { TherapyWidgetHeader } from "../components/visit/therapy/modules/TherapyWidgetHeader";
import { VisitTabNav } from "../components/visit/view/VisitTabNav";
import { VisitFlowProgressSteps } from "../components/visit/visitFlowProgressModules/VisitFlowProgressSteps";
import { getStatusColor } from "../components/visit/visitFlowProgressModules/visitFlowProgressHelpers";
import {
	collectWcagFailures,
	contrastRatio,
	parseColor,
	type ParsedTokens,
	type Rgba,
	type TokenEntry,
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

const SOLID_BACKDROPS = ["--bg", "--paper", "--paper-soft", "--paper-strong", "--elev"] as const;

const MODIFIED_VISIT_CSS_FILES = [
	"components/visit/anamnesisTab/styles/anamnesisClarifyInputs.css",
	"components/visit/anamnesisTab/styles/anamnesisRootAndTopButtons.css",
	"components/visit/anamnesisTab/styles/anamnesisVariantsTopButtons.css",
	"components/visit/chairsideStyles/chairsideBottomBar.css",
	"components/visit/chairsideStyles/chairsideComplaintEditor.css",
	"components/visit/chairsideStyles/chairsideDiagnosisSelect.css",
	"components/visit/chairsideStyles/chairsideObjectiveGrid.css",
	"components/visit/chairsideStyles/chairsideServicesCart.css",
	"components/visit/diagnosticsTabStyles/diagnosticsSegmentedAndBtn.css",
	"components/visit/diaryStyles/clinicalDiaryHeader.css",
	"components/visit/diaryStyles/clinicalDiaryPresets.css",
	"components/visit/diaryStyles/clinicalDiarySoapFields.css",
	"components/visit/diaryStyles/clinicalDiarySomaticNorm.css",
	"components/visit/diaryStyles/clinicalDiaryTokens.css",
	"components/visit/flowProgressStyles/flowProgressRootAndBadges.css",
] as const;

const MODIFIED_VISIT_CSS_ASTS = MODIFIED_VISIT_CSS_FILES.map((relPath) => ({
	relPath,
	ast: postcss.parse(readFileSync(path.join(WEB_SRC, relPath), "utf8"), { from: relPath }),
}));

const RAW_TEAL_TW_RE =
	/\b(?:text|bg|border|ring|from|to|via|divide|placeholder|outline|decoration|accent|caret|fill|stroke)-teal-\d{2,3}\b/;
const BARE_ACCENT_TW_RE =
	/(?:^|[\s"'`:])(?:[a-z0-9-]+:)*(?:text-\[var\(--(?:primary|teal)(?:,[^\]\s]+)?\)\]|bg-\[var\(--(?:primary|teal)(?:,[^\]\s]+)?\)\]\/(?:5|8|10|12|15|20|25)(?=\s|["'`]|$))/;
const BG_PRIMARY_TEXT_WHITE_RE = /bg-\[var\(--(?:primary|teal)\)\]\s+text-white/;

function parseTokensViaPostCss(cssSource: string): ParsedTokens {
	const rootVars: Record<string, TokenEntry> = {};
	const themeVars: Record<string, Record<string, TokenEntry>> = {};
	const ast = postcss.parse(cssSource, { from: "01-tokens.css" });

	ast.walkRules((rule) => {
		const decls: Record<string, TokenEntry> = {};
		rule.walkDecls((decl) => {
			if (decl.prop.startsWith("--")) {
				decls[decl.prop] = {
					value: decl.value.trim(),
					line: decl.source?.start?.line ?? 0,
				};
			}
		});
		for (const selector of rule.selectors) {
			const trimmed = selector.trim();
			if (trimmed === ":root") {
				Object.assign(rootVars, decls);
				continue;
			}
			const match = /^:root\[data-theme="([^"]+)"\]$/.exec(trimmed);
			if (match?.[1]) {
				themeVars[match[1]] = { ...(themeVars[match[1]] ?? {}), ...decls };
			}
		}
	});

	return { rootVars, themeVars };
}

function resolveAstToken(
	parsed: ParsedTokens,
	token: string,
	theme: string,
	depth = 0,
): string {
	assert.ok(depth <= 8, `Cyclic CSS variable reference for ${token} in ${theme}`);
	const entry = parsed.themeVars[theme]?.[token] ?? parsed.rootVars[token];
	assert.ok(entry, `Missing token ${token} in theme ${theme}`);
	const varMatch = /^var\(\s*(--[\w-]+)(?:\s*,\s*(.+))?\s*\)$/.exec(entry.value);
	if (varMatch?.[1]) {
		const target = varMatch[1];
		if (
			parsed.themeVars[theme]?.[target] !== undefined ||
			parsed.rootVars[target] !== undefined
		) {
			return resolveAstToken(parsed, target, theme, depth + 1);
		}
		assert.ok(varMatch[2], `Unresolved fallback for ${target} in ${theme}`);
		return varMatch[2].trim();
	}
	return entry.value;
}

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

describe("Batch127 — Visit WCAG AA (11 themes + OLED), PostCSS AST, Mobile HIG & A4 Print (6G)", () => {
	it("1. PostCSS AST verifies semantic accent tokens >= 4.5:1 across all 11 themes + OLED, dark overlay & A4 print", () => {
		const parsed = parseTokensViaPostCss(TOKENS_CSS);
		const pairs: ReadonlyArray<readonly [string, string]> = [
			["--teal-text", "--paper"],
			["--teal-text", "--paper-soft"],
			["--teal-text", "--teal-soft"],
			["--teal-text", "--teal-surface"],
			["--primary-text", "--paper"],
			["--primary-text", "--paper-soft"],
			["--primary-text", "--teal-soft"],
			["--primary-text", "--teal-surface"],
			["--primary-fg", "--primary"],
			["--primary-fg", "--primary-hover"],
			["--on-teal", "--teal-fill"],
		];

		const failures: string[] = [];
		for (const theme of ALL_11_THEMES) {
			failures.push(...collectWcagFailures(parsed, theme, pairs, SOLID_BACKDROPS));
			for (const fgTok of ["--teal-text", "--primary-text"] as const) {
				const fg = parseColor(resolveAstToken(parsed, fgTok, theme));
				for (const backdropTok of SOLID_BACKDROPS) {
					const bg = parseColor(resolveAstToken(parsed, backdropTok, theme));
					if (contrastRatio(fg, bg) < 4.5) {
						failures.push(`${theme}: ${fgTok} on ${backdropTok} < 4.5:1`);
					}
					for (const tintTok of ["--teal-soft", "--teal-surface"] as const) {
						const tint = parseColor(resolveAstToken(parsed, tintTok, theme));
						const composited = tint[3] < 1 ? alphaOver(tint, bg) : tint;
						if (contrastRatio(fg, composited) < 4.5) {
							failures.push(`${theme}: ${fgTok} on ${tintTok} over ${backdropTok} < 4.5:1`);
						}
					}
				}
			}
			assert.ok(resolveAstToken(parsed, "--teal-border", theme).length > 0);
			assert.ok(resolveAstToken(parsed, "--teal-ring", theme).length > 0);
		}

		// Permanent dark photo overlay contrast (#030712)
		const darkPhoto = parseColor("#030712");
		const paletteTeal300 = parseColor(resolveAstToken(parsed, "--palette-teal-300", "light"));
		assert.ok(
			contrastRatio(paletteTeal300, darkPhoto) >= 4.5,
			"--palette-teal-300 must maintain >= 4.5:1 on #030712 photo overlays",
		);

		// A4 print contrast (#0f766e on #ffffff = 5.47:1)
		const printRatio = contrastRatio(parseColor("#0f766e"), parseColor("#ffffff"));
		assert.ok(printRatio >= 4.5, `Expected #0f766e on #ffffff >= 4.5:1, got ${printRatio.toFixed(2)}`);

		assert.deepEqual(failures, [], `WCAG AA failures:\n${failures.join("\n")}`);
	});

	it("2. PostCSS AST validates all 15 modified visit CSS stylesheets contain zero #0d9488, zero color: var(--primary|teal), and mobile >= 44px", () => {
		let hasMobileTopBtn44px = false;
		const violations: string[] = [];

		for (const { relPath, ast } of MODIFIED_VISIT_CSS_ASTS) {
			ast.walkRules((rule) => {
				let bgVal = "";
				let colorVal = "";
				rule.walkDecls((decl) => {
					const prop = decl.prop.toLowerCase();
					const val = decl.value.trim();
					if (/#0d9488/i.test(val)) {
						violations.push(`${relPath}:${decl.source?.start?.line ?? 0} ${prop}: ${val} (legacy #0d9488)`);
					}
					if (prop === "color" && /^var\(\s*--(?:primary|teal)(?:\s*,|\s*\))/i.test(val)) {
						violations.push(`${relPath}:${decl.source?.start?.line ?? 0} color: ${val}`);
					}
					if (prop === "background" || prop === "background-color") {
						bgVal = val;
					}
					if (prop === "color") {
						colorVal = val;
					}
					if (
						relPath.endsWith("anamnesisRootAndTopButtons.css") &&
						/\.anamnesis-top-btn\b/.test(rule.selector) &&
						prop === "min-height" &&
						val === "44px"
					) {
						hasMobileTopBtn44px = true;
					}
				});

				if (
					/var\(\s*--(?:primary|teal)\b/i.test(bgVal) &&
					/^#fff(?:fff)?$/i.test(colorVal)
				) {
					violations.push(`${relPath} (${rule.selector}): hardcoded ${colorVal} on ${bgVal}`);
				}
			});
		}

		assert.deepEqual(violations, [], `Visit CSS violations:\n${violations.join("\n")}`);
		assert.equal(hasMobileTopBtn44px, true, "anamnesisRootAndTopButtons.css must enforce min-height: 44px on mobile");
	});

	it("3. Live SSR across key migrated visit/ components emits zero raw teal-*, zero bare primary/teal text, and uses semantic tokens", () => {
		const noop = () => {};
		const asyncNoop = async () => {};
		const firstBundle = CANONICAL_DIAGNOSIS_BUNDLES[0];
		assert.ok(firstBundle, "CANONICAL_DIAGNOSIS_BUNDLES must contain at least one bundle");

		const rendered: ReadonlyArray<readonly [string, string, readonly string[]]> = [
			[
				"ChairsidePackageHeader",
				renderToStaticMarkup(
					React.createElement(ChairsidePackageHeader, {
						activeBundle: firstBundle,
						selectedTooth: "16",
						onSelectBundle: noop,
					}),
				),
				["bg-[var(--primary)]", "text-[var(--primary-fg)]"],
			],
			[
				"ChairsideToothFdiGrid",
				renderToStaticMarkup(
					React.createElement(ChairsideToothFdiGrid, {
						selectedTeethList: ["16"],
						toothStateByCode: { "16": "Caries" },
						onToothClick: noop,
					}),
				),
				["var(--teal-"],
			],
			[
				"ChairsideToothSelector",
				renderToStaticMarkup(
					React.createElement(ChairsideToothSelector, {
						selectedTooth: "16",
						onSelectTooth: noop,
						isToothGridOpen: false,
						onToggleToothGrid: noop,
					}),
				),
				["data-testid"],
			],
			[
				"AnamnesisBottomBar",
				renderToStaticMarkup(
					React.createElement(AnamnesisBottomBar, {
						onApplyPhysiologicalNorm: noop,
						onApplyToDiary: noop,
					}),
				),
				["max-md:min-h-[44px]"],
			],
			[
				"VisitBillingEmptyState",
				renderToStaticMarkup(
					React.createElement(VisitBillingEmptyState, {
						readOnly: false,
						onAddService: noop,
					}),
				),
				["Выбрать услугу"],
			],
			[
				"DiagnosticsSegmentedModes",
				renderToStaticMarkup(
					React.createElement(DiagnosticsSegmentedModes, {
						diagnosticMode: "photo",
						setDiagnosticMode: noop,
						photoAttachmentsCount: 3,
					}),
				),
				["bg-[var(--primary)]", "text-[var(--primary-fg)]"],
			],
			[
				"EmkProtocolStepper",
				renderToStaticMarkup(
					React.createElement(EmkProtocolStepper, {
						activeStepId: "complaints",
						onSelectStep: noop,
					}),
				),
				["var(--teal-border)", "var(--primary-fg)"],
			],
			[
				"VisitEmkCompletionSection(completed)",
				renderToStaticMarkup(
					React.createElement(VisitEmkCompletionSection, {
						isSignedVisit: false,
						isRevisingVisitNote: false,
						setIsRevisingVisitNote: noop,
						handleSaveVisitNote: asyncNoop,
						handleCompleteVisitAndGenerateReceipt: asyncNoop,
						isDraftAccepting: false,
						isCompletingVisit: false,
						completionResult: {
							visitId: "b127-visit-1",
							invoiceId: "b127-inv-1",
							receiptNumber: "127",
							totalNetRub: 5000,
							items: [],
						},
						completionError: null,
						setIsSbpQrModalOpen: noop,
						activeEmkTab: "complaints",
						setActiveEmkTab: noop,
					}),
				),
				["bg-[var(--primary)]", "text-[var(--primary-fg)]"],
			],
			[
				"IntakeCockpitHeader",
				renderToStaticMarkup(
					React.createElement(IntakeCockpitHeader, {
						hasAppointments: true,
						onStartNextInQueue: noop,
						isChairsideTriageOpen: true,
						onToggleChairsideTriage: noop,
						onEmergencyIntake: noop,
						onOpenPricelist: noop,
					}),
				),
				["var(--teal-surface)", "var(--teal-text)", "var(--primary-text)"],
			],
			[
				"IntakeQueueListColumn",
				renderToStaticMarkup(
					React.createElement(IntakeQueueListColumn, {
						todayQueue: [],
						queueFilter: "all",
						setQueueFilter: noop,
						onSelectPatient: noop,
					}),
				),
				["var(--teal-text)"],
			],
			[
				"IntakePatientsCardGridColumn",
				renderToStaticMarkup(
					React.createElement(IntakePatientsCardGridColumn, {
						filteredPatients: [
							{
								id: "b127-p1",
								fullName: "Тестова Анна Сергеевна",
								phone: "+79990001122",
								birthDate: "1990-01-01",
								email: null,
								notes: null,
							},
						],
						searchQuery: "",
						onSelectPatient: noop,
					}),
				),
				["var(--teal-text)"],
			],
			[
				"ChairsideProtocolsSection(diagnosis)",
				renderToStaticMarkup(
					React.createElement(ChairsideProtocolsSection, {
						currentStep: "diagnosis",
						visitNoteForm: {},
						updateVisitNoteField: noop,
						activePatient: null,
						activeAppointment: null,
						loadedTreatmentPlan: null,
						isStageTaken: false,
						onTakeStage: noop,
						activeQuadrant: 1,
						onQuadrantChange: noop,
						toothStateByCode: {},
						setToothState: noop,
						billingItems: [],
						totalBillingAmountRub: 0,
						onAddBillingItem: noop,
						onRemoveBillingItem: noop,
						isCheckoutSheetOpen: false,
						onCloseCheckoutSheet: noop,
						onConfirmCheckout: noop,
					}),
				),
				["var(--teal-surface)", "var(--primary-text)"],
			],
			[
				"ChairsideSmartMicrophone",
				renderToStaticMarkup(
					React.createElement(ChairsideSmartMicrophone, {
						isRecording: false,
						onToggleRecording: noop,
						onAppendPhrase: noop,
						recognizedSnippet: "",
					}),
				),
				["var(--primary-text)"],
			],
			[
				"DentitionStatusBanner",
				renderToStaticMarkup(
					React.createElement(DentitionStatusBanner, {
						badge: { label: "Молочный прикус", hint: "FDI 51–85" },
						smartDentitionMode: "pediatric",
					}),
				),
				["var(--teal-surface)", "var(--teal-border)", "var(--teal-text)"],
			],
			[
				"OdontogramSkeleton",
				renderToStaticMarkup(React.createElement(OdontogramSkeleton)),
				["var(--teal-text)"],
			],
			[
				"ClinicalAllPresetsGrid",
				renderToStaticMarkup(
					React.createElement(ClinicalAllPresetsGrid, {
						currentTooth: 16,
						onSelectPreset: noop,
						onOpenProtocolsCatalog: noop,
					}),
				),
				["var(--teal-text)"],
			],
			[
				"ClinicalPresetsHeader",
				renderToStaticMarkup(
					React.createElement(ClinicalPresetsHeader, {
						currentTooth: 16,
						isCollapsed: true,
						onToggleCollapse: noop,
						onOpenTemplatesModal: noop,
					}),
				),
				["var(--teal-soft)", "var(--teal-text)", "var(--primary-text)"],
			],
			[
				"ClinicalQuickToothSelectorStrip",
				renderToStaticMarkup(
					React.createElement(ClinicalQuickToothSelectorStrip, {
						currentTooth: 16,
						dynamicTeethData: { isIntact: true, totalPathologies: 0, teeth: [] },
						showAllQuadrantsView: true,
						setShowAllQuadrantsView: noop,
						selectedIntactQuadrant: "Q1",
						setSelectedIntactQuadrant: noop,
						activeQuadrantDef: {
							id: "Q1",
							shortLabel: "Q1",
							label: "Верх справа",
							rangeText: "11–18",
							teeth: [18, 17, 16, 15, 14, 13, 12, 11],
						},
						handleToothSelect: noop,
					}),
				),
				["var(--teal-text)"],
			],
			[
				"ClinicalTopScenariosSubbar",
				renderToStaticMarkup(
					React.createElement(ClinicalTopScenariosSubbar, {
						currentTooth: 16,
						onSelectPreset: noop,
					}),
				),
				["var(--primary-text)", "var(--teal-text)"],
			],
			[
				"SpecialtyFocusBar",
				renderToStaticMarkup(
					React.createElement(SpecialtyFocusBar, {
						isChildDentition: false,
						isSurgery: false,
						activeTooth: 16,
						isProtocolDrawerOpen: false,
						setIsProtocolDrawerOpen: noop,
						currentSpecialtyLabel: "Терапия",
						focusOptions: [{ specialty: "therapy", title: "Терапия" }],
						selectedSpecialty: "therapy",
					}),
				),
				["bg-[var(--primary)]", "text-[var(--primary-fg)]", "var(--teal-text)"],
			],
			[
				"SpecialtyFocusBarCompact",
				renderToStaticMarkup(
					React.createElement(SpecialtyFocusBarCompact, {
						specialtyName: "Терапия",
						activeTooth: 16,
						isProtocolDrawerOpen: false,
						setIsProtocolDrawerOpen: noop,
					}),
				),
				["var(--primary-text)", "var(--teal-text)"],
			],
			[
				"VisitBillingSummarySection",
				renderToStaticMarkup(
					React.createElement(VisitBillingSummarySection, {
						isVisitPaid: false,
						paidTenderMethod: "sbp_qr",
						paidAmountRub: 0,
						effectiveTotalDueRub: 3500,
						effectiveDepositRub: 0,
						onOpenPaymentModal: noop,
						canUseChairsidePos: true,
					}),
				),
				["var(--teal-text)", "var(--teal-border)", "var(--primary-text)"],
			],
			[
				"VisitFollowUpSection",
				renderToStaticMarkup(
					React.createElement(VisitFollowUpSection, {
						onScheduleNextStage: noop,
					}),
				),
				["var(--teal-text)"],
			],
			[
				"VisitRecommendationsSection",
				renderToStaticMarkup(
					React.createElement(VisitRecommendationsSection, {
						diary: {},
						abnormalTeeth: [{ toothNumber: 16, state: "Caries" }],
						onScheduleNextStage: noop,
						onOpenProtocolGenerator: noop,
						onOpenMemoModal: noop,
					}),
				),
				["var(--primary-text)", "var(--teal-fill)", "var(--on-teal)", "var(--teal-text)"],
			],
			[
				"TherapySurfaceSelector",
				renderToStaticMarkup(
					React.createElement(TherapySurfaceSelector, {
						selectedSurfaces: ["O"],
						onApplySurfacePreset: noop,
						onToggleSurface: noop,
					}),
				),
				["var(--primary-text)"],
			],
			[
				"TherapyWidgetHeader",
				renderToStaticMarkup(
					React.createElement(TherapyWidgetHeader, {
						effectiveTooth: 16,
						selectedSurfaces: ["O"],
						blackClass: "class_I",
						warranty: { warrantyMonths: 12, rationaleRu: "Стандартная гарантия" },
						showDetailsAccordion: false,
						onToggleDetails: noop,
					}),
				),
				["var(--primary-text)"],
			],
			[
				"VisitTabNav",
				renderToStaticMarkup(
					React.createElement(VisitTabNav, {
						activeTab: "emk",
						onTabChange: noop,
					}),
				),
				["var(--teal-border)", "var(--primary-text)"],
			],
			[
				"VisitFlowProgressSteps",
				renderToStaticMarkup(
					React.createElement(VisitFlowProgressSteps, {
						steps: [
							{ key: "draft", label: "Распознавание", status: "running", msg: null },
							{ key: "plan", label: "План", status: "success", msg: null },
						],
					}),
				),
				["var(--teal-text)", "background:var(--primary)"],
			],
		];

		for (const [name, html, expected] of rendered) {
			assert.equal(RAW_TEAL_TW_RE.test(html), false, `${name} leaked raw teal-* class`);
			assert.equal(BARE_ACCENT_TW_RE.test(html), false, `${name} leaked bare primary/teal text or alpha tint`);
			assert.equal(BG_PRIMARY_TEXT_WHITE_RE.test(html), false, `${name} paired bg-[var(--primary|teal)] with text-white`);
			for (const token of expected) {
				assert.equal(html.includes(token), true, `${name} missing expected token/text: ${token}`);
			}
		}

		// Verify VisitBillingEmptyState doesn't duplicate "+ " before leftIcon={<Plus />}
		const emptyHtml = rendered.find(([name]) => name === "VisitBillingEmptyState")?.[1] ?? "";
		assert.equal(emptyHtml.includes("+ Выбрать услугу"), false);

		// Verify non-DenteButton markup does not hardcode bg-[var(--primary|teal)] text-white
		// (Note: DenteButton.tsx:34 itself emits `bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white` — tracked for UI kit batch.)
		assert.equal(getStatusColor("running"), "var(--primary)");
		assert.equal(QUEUE_STATUS_META.confirmed?.dotColor, "var(--primary)");
	});

	it("4. PatientMemoPrintModal and renderPatientMemoPrintHtml use #0f766e for A4 print, never #0d9488", () => {
		const modalHtml = renderToStaticMarkup(
			React.createElement(PatientMemoPrintModal, {
				isOpen: true,
				onClose: noopPrint,
				patient: { fullName: "Тестова Анна Сергеевна" },
				doctorName: "Д-р Орлова М.И.",
				clinicName: "Тест Клиника",
				toothNumber: "16",
				onApplyToSoap: noopPrint,
			}),
		);
		assert.equal(modalHtml.includes("print:text-[#0f766e]"), true);
		assert.equal(modalHtml.includes("#0d9488"), false);
		assert.equal(RAW_TEAL_TW_RE.test(modalHtml), false);

		const printHtml = renderPatientMemoPrintHtml("surgery_extraction", {
			clinicName: "Тест Клиника",
			patientFullName: "Тестова Анна Сергеевна",
		});
		assert.equal(printHtml.includes("#0f766e"), true);
		assert.equal(printHtml.includes("#0d9488"), false);
	});

	it("5. Negative guards prove legacy #0d9488, #059669, and light --teal-text on #030712 fail WCAG AA", () => {
		const parsed = parseTokensViaPostCss(TOKENS_CSS);
		const white = parseColor("#ffffff");
		const darkPhoto = parseColor("#030712");

		assert.ok(contrastRatio(white, parseColor("#0d9488")) < 4.5);
		assert.ok(contrastRatio(white, parseColor("#059669")) < 4.5);

		const lightTealText = parseColor(resolveAstToken(parsed, "--teal-text", "light"));
		assert.ok(contrastRatio(lightTealText, darkPhoto) < 4.5);

		for (const theme of ["ocean", "emerald", "cyber_xray"] as const) {
			const themeTeal = parseColor(resolveAstToken(parsed, "--teal", theme));
			assert.ok(
				contrastRatio(white, themeTeal) < 4.5,
				`${theme}: white on --teal (${themeTeal.join(",")}) should fail WCAG AA`,
			);
		}

		assert.equal(RAW_TEAL_TW_RE.test('class="text-teal-600"'), true);
		assert.equal(BARE_ACCENT_TW_RE.test('class="text-[var(--teal)]"'), true);
		assert.equal(BG_PRIMARY_TEXT_WHITE_RE.test('class="bg-[var(--primary)] text-white"'), true);
	});
});

function noopPrint() {}

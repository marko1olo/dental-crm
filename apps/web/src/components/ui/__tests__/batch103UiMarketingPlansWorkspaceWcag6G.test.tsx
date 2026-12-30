import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import postcss from "postcss";
import { Sparkles } from "lucide-react";
import type { Kopecks } from "@dental/shared";
import { DenteCard } from "../DenteCard";
import { DenteFileDropzone } from "../DenteFileDropzone";
import { DenteSelect } from "../DenteSelect";
import { DenteStatTile } from "../DenteStatTile";
import { DenteChartCard } from "../charts/DenteChartCard";
import { DenteDonutChartInner } from "../charts/DenteDonutChartImpl";
import { MarketingCampaignAnalytics } from "../../marketing/MarketingCampaignAnalytics";
import { MarketingCampaignHeader } from "../../marketing/MarketingCampaignHeader";
import { MarketingCampaignLaunchControls } from "../../marketing/MarketingCampaignLaunchControls";
import { MarketingCampaignLaunchSection } from "../../marketing/MarketingCampaignLaunchSection";
import { MarketingCampaignMessageCard } from "../../marketing/MarketingCampaignMessageCard";
import { MarketingPromoCard } from "../../marketing/MarketingPromoCard";
import { MarketingRetentionRadarCard } from "../../marketing/MarketingRetentionRadarCard";
import { MarketingRomiEmptyState } from "../../marketing/MarketingRomiEmptyState";
import { MarketingRomiTable } from "../../marketing/MarketingRomiTable";
import { MarketingRomiTableHeader } from "../../marketing/MarketingRomiTableHeader";
import { MarketingSourcesCardsGrid } from "../../marketing/MarketingSourcesCardsGrid";
import { MarketingViewHeader } from "../../marketing/MarketingViewHeader";
import type { MarketingPromo } from "../../marketing/marketingTypes";
import {
	buildStudioWarrantyPassportHtml,
	StudioWarrantyPassportTab,
} from "../../treatment-plans/studioTabs/StudioWarrantyPassportTab";
import { StudioClinicalBundlesTab } from "../../treatment-plans/studioTabs/StudioClinicalBundlesTab";
import { StudioCuratorAssignmentTab } from "../../treatment-plans/studioTabs/StudioCuratorAssignmentTab";
import { StudioInstallmentTab } from "../../treatment-plans/studioTabs/StudioInstallmentTab";
import { StudioPhotoProtocolTab } from "../../treatment-plans/studioTabs/StudioPhotoProtocolTab";
import { StudioTiersAndStagesTab } from "../../treatment-plans/studioTabs/StudioTiersAndStagesTab";
import { TreatmentPlanContractClinicPatientInfo } from "../../treatment-plans/TreatmentPlanContractClinicPatientInfo";
import { TreatmentPlanContractFinancialSummary } from "../../treatment-plans/TreatmentPlanContractFinancialSummary";
import { TreatmentPlanContractInstallmentsAndTax } from "../../treatment-plans/TreatmentPlanContractInstallmentsAndTax";
import { TreatmentPlanContractPrintHeader } from "../../treatment-plans/TreatmentPlanContractPrintHeader";
import { TreatmentPlanContractServicesTable } from "../../treatment-plans/TreatmentPlanContractServicesTable";
import { TreatmentPlanContractSignatures } from "../../treatment-plans/TreatmentPlanContractSignatures";
import { TreatmentPlanStageDoctorSelector } from "../../treatment-plans/TreatmentPlanStageDoctorSelector";
import { TreatmentPlanStageItemsList } from "../../treatment-plans/TreatmentPlanStageItemsList";
import { TreatmentPlanStageMaterialsAccordion } from "../../treatment-plans/TreatmentPlanStageMaterialsAccordion";
import { TreatmentPlanStageStatusMenu } from "../../treatment-plans/TreatmentPlanStageStatusMenu";
import { CreateStageModalHeader } from "../../treatment-plans/createStageModal/CreateStageModalHeader";
import { SignatureModalHeader } from "../../treatment-plans/signatureModal/SignatureModalHeader";
import { SignaturePlanSummary } from "../../treatment-plans/signatureModal/SignaturePlanSummary";
import { SignatureSmsBlock } from "../../treatment-plans/signatureModal/SignatureSmsBlock";
import { SplitCatalogToothQuickBar } from "../../treatment-plans/splitCatalog/SplitCatalogToothQuickBar";
import { SplitStagesHeaderBar } from "../../treatment-plans/splitCatalog/SplitStagesHeaderBar";
import { StageServicesTableFooter } from "../../treatment-plans/stageEditor/StageServicesTableFooter";
import { StageFooterAccountingActions } from "../../treatment-plans/stageFooter/StageFooterAccountingActions";
import { StageFooterLabAndDiscountActions } from "../../treatment-plans/stageFooter/StageFooterLabAndDiscountActions";
import { StageFooterPrimaryActions } from "../../treatment-plans/stageFooter/StageFooterPrimaryActions";
import { StageFooterStatusPicker } from "../../treatment-plans/stageFooter/StageFooterStatusPicker";
import { StageItemActionsAndPrice } from "../../treatment-plans/stageRow/StageItemActionsAndPrice";
import { StageItemArchivedAlert } from "../../treatment-plans/stageRow/StageItemArchivedAlert";
import { StageItemLabOrderButtons } from "../../treatment-plans/stageRow/StageItemLabOrderButtons";
import { StageItemMetaAndDoctor } from "../../treatment-plans/stageRow/StageItemMetaAndDoctor";
import { ActMaterialsTableRow } from "../../treatment-plans/completedActPrint/ActMaterialsTableRow";
import { ActPrintActionBarMeta } from "../../treatment-plans/completedActPrint/actionBar/ActPrintActionBarMeta";
import { STAGE_COLOR_MAP, STAGE_STATUS_CONFIG } from "../../treatment-plans/treatmentPlanStageConfig";
import { TIER_METAS } from "../../treatment-plans/ctBridge/tierMetas";
import type { TreatmentPlanItem, TreatmentPlanStage, TreatmentPlanTier } from "../../treatment-plans/types";
import { WorkspaceFeaturesSelector } from "../../workspace/featuresSelector/WorkspaceFeaturesSelectorView";
import { ClinicalRoleSelectorBar } from "../../workspace/featuresSelector/ClinicalRoleSelectorBar";
import { CLINICAL_ROLE_PRESETS } from "../../workspace/workspaceRolePresets";
import {
	ClinicLearningTopButton,
	DoctorQuestHeaderChip,
	WorkspaceHeaderBar,
} from "../../workspace/WorkspaceHeaderBar";
import { RecentPatientsGridView } from "../../workspace/recentPatients/RecentPatientsGridView";
import { RecentPatientsDropdownView } from "../../workspace/recentPatients/RecentPatientsDropdownView";
import { TrainingTourTooltipHeader } from "../../workspace/trainingTourModules/tooltip/TrainingTourTooltipHeader";
import { TrainingTourTooltipStepBody } from "../../workspace/trainingTourModules/tooltip/TrainingTourTooltipStepBody";
import { CLINICAL_QUEST_TRACKS } from "../../workspace/trainingTourModules/questCatalogTracks";
import { loadQuestProgress } from "../../workspace/trainingTourModules/questProgressStateMachine";

const ALL_THEMES = [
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

type ThemeName = (typeof ALL_THEMES)[number];
type Rgba = readonly [number, number, number, number];

function parseColor(input: string): Rgba | null {
	const s = input.trim();
	if (s.startsWith("#")) {
		const raw = s.slice(1);
		const hex = raw.length === 3 ? raw.split("").map((c) => c + c).join("") : raw;
		if (hex.length !== 6) return null;
		return [
			Number.parseInt(hex.slice(0, 2), 16),
			Number.parseInt(hex.slice(2, 4), 16),
			Number.parseInt(hex.slice(4, 6), 16),
			1,
		];
	}
	const rgba = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(s);
	if (rgba) {
		return [
			Number(rgba[1]),
			Number(rgba[2]),
			Number(rgba[3]),
			rgba[4] !== undefined ? Number(rgba[4]) : 1,
		];
	}
	return null;
}

function alphaComposite(fg: Rgba, bg: Rgba): Rgba {
	const a = fg[3];
	return [
		fg[0] * a + bg[0] * (1 - a),
		fg[1] * a + bg[1] * (1 - a),
		fg[2] * a + bg[2] * (1 - a),
		1,
	];
}

function relLuminance(c: Rgba): number {
	const channel = (v: number) => {
		const s = v / 255;
		return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
	};
	return 0.2126 * channel(c[0]) + 0.7152 * channel(c[1]) + 0.0722 * channel(c[2]);
}

function contrastRatio(a: Rgba, b: Rgba): number {
	const l1 = relLuminance(a);
	const l2 = relLuminance(b);
	return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function parseTokenMaps(cssText: string): Record<ThemeName, Record<string, string>> {
	const root = postcss.parse(cssText);
	const maps = Object.fromEntries(ALL_THEMES.map((t) => [t, {} as Record<string, string>])) as Record<
		ThemeName,
		Record<string, string>
	>;
	root.walkRules((rule) => {
		const targets = new Set<ThemeName>();
		if (rule.selector.split(",").some((s) => s.trim() === ":root")) {
			for (const t of ALL_THEMES) targets.add(t);
		}
		for (const t of ALL_THEMES) {
			if (rule.selector.includes(`data-theme="${t}"`)) {
				targets.add(t);
			}
		}
		if (targets.size === 0) return;
		const isBaseRootOnly = rule.selector.trim() === ":root";
		rule.walkDecls((decl) => {
			if (!decl.prop.startsWith("--")) return;
			for (const t of targets) {
				if (isBaseRootOnly && t !== "light" && maps[t][decl.prop] !== undefined) continue;
				maps[t][decl.prop] = decl.value.trim();
			}
		});
	});
	return maps;
}

function resolveVar(map: Record<string, string>, token: string, depth = 0): string {
	if (depth > 8) return token;
	const value = map[token];
	if (!value) return token;
	const ref = /^var\((--[a-z0-9-]+)(?:\s*,\s*(.+))?\)$/i.exec(value);
	if (ref && ref[1]) {
		return resolveVar(map, ref[1], depth + 1);
	}
	return value;
}

function resolveRepoPath(rel: string): string {
	const direct = path.resolve(process.cwd(), rel);
	if (fs.existsSync(direct)) return direct;
	return path.resolve(process.cwd(), "..", "..", rel);
}

function loadParsedStylesheet(rel: string): postcss.Root {
	return postcss.parse(fs.readFileSync(resolveRepoPath(rel), "utf8"));
}

const SAMPLE_ITEM: TreatmentPlanItem = {
	id: "item-1",
	name: "Профессиональная гигиена",
	category: "Гигиена",
	serviceCode: "A16.07.051",
	priceRub: 6500,
	unitPriceRub: 6500,
	discountRub: 500,
	quantity: 1,
	toothNumber: 36,
	materials: "Биосовместимый порошок глицина",
	isCompleted: false,
	isArchivedInCatalog: true,
	requiresManualPricing: false,
};

const SAMPLE_STAGE: TreatmentPlanStage = {
	id: "stage-1",
	stageNumber: 1,
	title: "Санация и гигиена",
	subtitle: "Подготовка полости рта",
	clinicalGoal: "Снятие воспаления",
	estimatedVisits: 2,
	estimatedWeeks: 1,
	totalRub: 6500,
	status: "agreed",
	items: [SAMPLE_ITEM],
};

const SAMPLE_TIER: TreatmentPlanTier = {
	id: "tier-opt",
	tierId: "optimum",
	title: "Оптимум",
	subtitle: "Сбалансированный стандарт",
	description: "Клинический стандарт",
	badge: "Оптимум",
	isRecommended: true,
	warrantyYears: 3,
	totalRub: 120000,
	totalKopecks: 12_000_000 as Kopecks,
	stages: [SAMPLE_STAGE],
};

const SAMPLE_PROMO: MarketingPromo = {
	id: "promo-1",
	title: "Весенний осмотр",
	description: "Комплексная проверка полости рта",
	category: "Профилактика",
	badge: "Активно",
	promoCode: "SPRING2026",
	discountText: "10% на гигиену",
	validUntil: "2026-05-31",
	status: "active",
	stats: {
		reach: 120,
		delivered: 110,
		deliveredPercent: 92,
		visits: 18,
		conversionPercent: 15,
		revenueRub: 95000,
		budgetSpentRub: 12000,
		romiPercent: 691,
	},
};

function assertCleanWcagClasses(html: string, label: string): void {
	assert.equal(html.includes("text-[var(--primary)]"), false, `${label}: raw text-[var(--primary)] found`);
	assert.equal(html.includes("text-[var(--teal)]"), false, `${label}: raw text-[var(--teal)] found`);
	assert.equal(html.includes("hover:text-[var(--primary)]"), false, `${label}: raw hover:text-[var(--primary)] found`);
	assert.equal(html.includes("dark:text-[var(--primary)]"), false, `${label}: raw dark:text-[var(--primary)] found`);
	assert.equal(html.includes("bg-[var(--primary)]/10"), false, `${label}: raw bg-[var(--primary)]/10 found`);
	assert.equal(html.includes("bg-[var(--teal)]/5"), false, `${label}: raw bg-[var(--teal)]/5 found`);
	assert.equal(html.includes("bg-[var(--teal)]"), false, `${label}: forbidden bg-[var(--teal)] found`);
	assert.equal(html.includes("text-teal-600"), false, `${label}: raw text-teal-600 found`);
	assert.equal(html.includes("text-teal-400"), false, `${label}: raw text-teal-400 found`);
	assert.equal(html.includes("#0d9488"), false, `${label}: raw #0d9488 found`);
	assert.equal(html.includes("#2dd4bf"), false, `${label}: raw #2dd4bf found`);
	assert.equal(/color:\s*var\(--teal\)/i.test(html), false, `${label}: inline color:var(--teal) found`);
	assert.equal(/color:\s*var\(--primary\)/i.test(html), false, `${label}: inline color:var(--primary) found`);
	assert.equal(/background(?:-color)?:\s*var\(--teal\)/i.test(html), false, `${label}: inline bg:var(--teal) found`);
}

describe("Batch103 UI Kit, Marketing, Treatment Plans & Workspace WCAG AA (11 themes + OLED)", () => {
	it("1. PostCSS AST: --primary-text meets WCAG AA (>=4.5:1) across all 11 themes on paper/soft/strong/teal-soft/teal-surface", () => {
		const tokenRoot = loadParsedStylesheet("apps/web/src/styles/layers/01-tokens.css");
		const maps = parseTokenMaps(tokenRoot.toString());

		for (const theme of ALL_THEMES) {
			const m = maps[theme];
			const paper = parseColor(resolveVar(m, "--paper"));
			const paperSoft = parseColor(resolveVar(m, "--paper-soft"));
			const paperStrong = parseColor(resolveVar(m, "--paper-strong"));
			const tealSoftRaw = parseColor(resolveVar(m, "--teal-soft"));
			const tealSurfRaw = parseColor(resolveVar(m, "--teal-surface"));
			const primaryText = parseColor(resolveVar(m, "--primary-text"));
			const primaryFg = parseColor(resolveVar(m, "--primary-fg"));
			const primary = parseColor(resolveVar(m, "--primary"));
			const teal = parseColor(resolveVar(m, "--teal"));

			assert.ok(paper && paperSoft && paperStrong && tealSoftRaw && tealSurfRaw && primaryText && primaryFg && primary && teal, `${theme}: missing tokens`);

			const tealSoftOnPaper = alphaComposite(tealSoftRaw, paper);
			const tealSoftOnSoft = alphaComposite(tealSoftRaw, paperSoft);
			const tealSurfOnPaper = alphaComposite(tealSurfRaw, paper);
			const tealSurfOnStrong = alphaComposite(tealSurfRaw, paperStrong);

			for (const [bgName, bg] of [
				["--paper", paper],
				["--paper-soft", paperSoft],
				["--paper-strong", paperStrong],
				["--teal-soft/--paper", tealSoftOnPaper],
				["--teal-soft/--paper-soft", tealSoftOnSoft],
				["--teal-surface/--paper", tealSurfOnPaper],
				["--teal-surface/--paper-strong", tealSurfOnStrong],
			] as const) {
				const cr = contrastRatio(primaryText, bg);
				assert.ok(cr >= 4.5, `${theme}: --primary-text on ${bgName} = ${cr.toFixed(2)}:1 < 4.5`);
			}

			const ctaCr = contrastRatio(primaryFg, primary);
			assert.ok(ctaCr >= 4.5, `${theme}: --primary-fg on --primary = ${ctaCr.toFixed(2)}:1 < 4.5`);

			if (theme === "ocean" || theme === "emerald" || theme === "cyber_xray") {
				assert.ok(contrastRatio(primaryFg, teal) < 3.0, `${theme}: sanity check expects white on --teal to fail`);
			}
		}
	});

	it("2. PostCSS AST: chartsTokens.css heatmap WCAG AA (>=4.5:1) and dark theme coverage incl. ocean/emerald/cyber_xray", () => {
		const root = loadParsedStylesheet("apps/web/src/components/ui/charts/chartsTokens.css");

		const lightVars: Record<string, string> = {};
		let darkCoversAllSix = false;
		root.walkRules((rule) => {
			if (rule.selector.includes(':root[data-theme="light"]')) {
				rule.walkDecls((d) => {
					if (d.prop.startsWith("--")) lightVars[d.prop] = d.value.trim();
				});
			}
			if (
				rule.selector.includes('data-theme="dark"') &&
				rule.selector.includes('data-theme="night"') &&
				rule.selector.includes('data-theme="oled"') &&
				rule.selector.includes('data-theme="ocean"') &&
				rule.selector.includes('data-theme="emerald"') &&
				rule.selector.includes('data-theme="cyber_xray"')
			) {
				darkCoversAllSix = true;
			}
		});

		assert.equal(darkCoversAllSix, true, "chartsTokens.css dark block must cover dark, night, oled, ocean, emerald, cyber_xray");

		for (const lvl of ["0", "1", "2", "3", "4", "overload"] as const) {
			const bg = parseColor(lightVars[`--chart-heat-${lvl}`] ?? "");
			const fg = parseColor(lightVars[`--chart-heat-fg-${lvl}`] ?? "");
			assert.ok(bg && fg, `Missing heatmap token pair for level ${lvl}`);
			const cr = contrastRatio(fg, bg);
			assert.ok(cr >= 4.5, `chartsTokens light heat-${lvl}: ${cr.toFixed(2)}:1 < 4.5`);
		}
		assert.notEqual(lightVars["--chart-heat-3"], "#0d9488", "--chart-heat-3 must not remain #0d9488 under white text");
	});

	it("3. PostCSS AST: edited marketing, splitCatalog & treatment-plans stylesheets have zero raw #0d9488 or fg var(--teal/--primary)", () => {
		const cssFiles = [
			"apps/web/src/components/marketing/romiStyles/marketingRomiAddForm.css",
			"apps/web/src/components/marketing/romiStyles/marketingRomiKpis.css",
			"apps/web/src/components/marketing/romiStyles/marketingRomiTableView.css",
			"apps/web/src/components/treatment-plans/splitCatalog/styles/splitCatalogFooter.css",
			"apps/web/src/components/treatment-plans/splitCatalog/styles/splitCatalogSearch.css",
			"apps/web/src/components/treatment-plans/splitCatalog/styles/splitCatalogServiceItem.css",
			"apps/web/src/components/treatment-plans/splitCatalog/styles/splitCatalogStageActions.css",
			"apps/web/src/components/treatment-plans/splitCatalog/styles/splitCatalogStageTabs.css",
			"apps/web/src/components/treatment-plans/splitCatalog/styles/splitCatalogToothAndPresets.css",
			"apps/web/src/components/treatment-plans/styles/tierCardBasics.css",
			"apps/web/src/components/treatment-plans/styles/treatmentPlanStudio.css",
		];

		for (const rel of cssFiles) {
			const root = loadParsedStylesheet(rel);
			root.walkDecls((decl) => {
				assert.equal(/#0d9488|#2dd4bf/i.test(decl.value), false, `${rel} ${decl.prop}: ${decl.value} contains raw teal hex`);
				if (decl.prop === "color") {
					assert.equal(/var\(--(?:teal|primary)\b(?!-text|-fg)/i.test(decl.value), false, `${rel} color uses low-contrast ${decl.value}`);
				}
				if (decl.prop === "background" || decl.prop === "background-color") {
					assert.equal(/var\(--teal\b(?!-soft|-surface|-border|-ring|-glow)/i.test(decl.value), false, `${rel} ${decl.prop} uses unsafe --teal fill: ${decl.value}`);
				}
			});
		}
	});

	it("4. buildStudioWarrantyPassportHtml: print A4 #0f766e meets WCAG AA (>=4.5:1) on white and escapes HTML", () => {
		const html = buildStudioWarrantyPassportHtml({
			effectiveClinicName: "Клиника <script>alert(1)</script>",
			sanitizedTitle: "Оптимум",
			warrantyYears: 3,
			serviceLifeYears: 10,
			patientName: "Тест Пациент",
			doctorFullName: "Тест Врач",
			certificateNumber: "WAR-103",
			integritySha256: "abc123",
			materialStandards: [
				{ name: "Дисиликат лития", cert: "ISO 13485", warranty: "3 года" },
			],
		});

		assert.equal(html.includes("<script>"), false, "Must escape HTML in clinic name");
		assert.equal(html.includes("#0d9488"), false, "Print HTML must not use #0d9488");
		assert.equal(html.includes("color: #0f766e"), true, "Print HTML .clinic-name must use WCAG AA #0f766e");

		const styleMatch = /<style>([\s\S]*?)<\/style>/i.exec(html);
		assert.ok(styleMatch?.[1], "Print HTML must contain <style>");
		const root = postcss.parse(styleMatch[1]);
		const white = parseColor("#ffffff");
		const mintPaper = parseColor("#f0fdfa");
		assert.ok(white && mintPaper);
		root.walkRules((r) => {
			if (r.selector === ".clinic-name" || r.selector === ".highlight-val") {
				r.walkDecls("color", (d) => {
					const fg = parseColor(d.value);
					assert.ok(fg, `${r.selector}: unparseable color ${d.value}`);
					const bg = r.selector === ".highlight-val" ? mintPaper : white;
					const cr = contrastRatio(fg, bg);
					assert.ok(cr >= 4.5, `${r.selector}: ${d.value} = ${cr.toFixed(2)}:1 < 4.5`);
				});
			}
		});
	});

	it("5. SSR UI Kit: DenteCard, DenteFileDropzone, DenteSelect, DenteStatTile, DenteChartCard, DenteDonutChartInner", () => {
		const html = renderToStaticMarkup(
			React.createElement(
				React.Fragment,
				null,
				React.createElement(
					DenteCard,
					{ title: "Карточка", icon: React.createElement(Sparkles) },
					React.createElement("span", null, "Тело"),
				),
				React.createElement(DenteFileDropzone, {
					compact: true,
					selectLabel: "Загрузить",
					onFilesSelected: () => undefined,
				}),
				React.createElement(DenteSelect, {
					label: "Выбор",
					value: "a",
					options: [{ value: "a", label: "Опция А" }],
					onChange: () => undefined,
				}),
				React.createElement(DenteStatTile, {
					label: "Показатель",
					value: "12",
					accentTone: "primary",
					icon: React.createElement(Sparkles),
				}),
				React.createElement(
					DenteChartCard,
					{
						title: "Выручка",
						smooth: true,
						onSmoothChange: () => undefined,
						brushPoints: [
							{ date: "2026-12-01", label: "1 дек" },
							{ date: "2026-12-02", label: "2 дек" },
						],
						selectedRange: { fromDate: "2026-12-01", toDate: "2026-12-02" },
						onRangeSelect: () => undefined,
					},
					React.createElement("div", null, "График"),
				),
				React.createElement(DenteDonutChartInner, {
					data: [{ key: "card", label: "Карта", valueKopecks: 100_000 }],
					activeKey: "card",
					disableAnimation: true,
				}),
			),
		);

		assertCleanWcagClasses(html, "UI Kit SSR");
		assert.equal(html.includes("text-[var(--primary-text)]"), true, "UI Kit must render text-[var(--primary-text)]");
		assert.equal(html.includes("bg-[var(--teal-soft)]"), true, "DenteChartCard smooth toggle must use --teal-soft");
	});

	it("6. SSR Marketing: MarketingRomiTable, Header, ViewHeader, Analytics, Launch, MessageCard, PromoCard, RetentionRadar, SourcesGrid", () => {
		const viewHeaderHtml = renderToStaticMarkup(
			React.createElement(MarketingViewHeader, {
				activeTab: "promos",
				onSelectTab: () => undefined,
				onOpenNewPromoModal: () => undefined,
			}),
		);
		assertCleanWcagClasses(viewHeaderHtml, "MarketingViewHeader");
		assert.equal(viewHeaderHtml.includes("bg-[var(--teal-surface)]"), true);
		assert.equal(viewHeaderHtml.includes("bg-[var(--primary)]"), true, "Primary CTA must be preserved on promos tab");

		const restHtml = renderToStaticMarkup(
			React.createElement(
				React.Fragment,
				null,
				React.createElement(MarketingRomiTable, { onOpenChannelFunnel: () => undefined }),
				React.createElement(MarketingRomiTableHeader, {
					onSyncWithCrm: () => undefined,
					onOpenRoiModal: () => undefined,
					onResetDefaults: () => undefined,
					isAddingChannel: false,
					onToggleAddChannel: () => undefined,
				}),
				React.createElement(MarketingRomiEmptyState, {
					onAddChannel: () => undefined,
					onSyncWithCrm: () => undefined,
					onResetDefaults: () => undefined,
				}),
				React.createElement(MarketingCampaignAnalytics, { stats: SAMPLE_PROMO.stats }),
				React.createElement(MarketingCampaignHeader, {
					promo: SAMPLE_PROMO,
					onTogglePromoStatus: () => undefined,
				}),
				React.createElement(MarketingCampaignLaunchControls, {
					consentOnly: true,
					onChangeConsentOnly: () => undefined,
					estimatedCostRub: "1 200",
					activeSegmentCount: 120,
					channelRateRub: 10,
				}),
				React.createElement(MarketingCampaignLaunchSection, {
					segments: [{ id: "all", name: "Все", description: "Все пациенты", count: 120 }],
					selectedSegmentId: "all",
					onSelectSegment: () => undefined,
					consentOnly: true,
					onChangeConsentOnly: () => undefined,
					estimatedCostRub: "1 200",
					activeSegment: { id: "all", name: "Все", description: "Все пациенты", count: 120 },
					channelRateRub: 10,
					isSending: false,
					testSent: false,
					onLaunch: () => undefined,
					onTestSend: () => undefined,
				}),
				React.createElement(MarketingCampaignMessageCard, {
					selectedChannel: "sms",
					onSelectChannel: () => undefined,
					compiledText: "Приходите на осмотр",
					channelRateLabel: "10 ₽ / SMS",
				}),
				React.createElement(MarketingPromoCard, {
					promo: SAMPLE_PROMO,
					isSelected: true,
					onSelect: () => undefined,
				}),
				React.createElement(MarketingRetentionRadarCard),
				React.createElement(MarketingSourcesCardsGrid, {
					metrics: [],
					onSyncWithCrm: () => undefined,
				}),
			),
		);

		assertCleanWcagClasses(restHtml, "Marketing SSR");
		assert.equal(restHtml.includes("подтверждённым"), true, "Expected ё in подтверждённым");
		assert.equal(restHtml.includes("Расчётный бюджет:"), true, "Expected ё in Расчётный бюджет:");
		assert.equal(restHtml.includes("Автоматический учёт"), true, "Expected ё in Автоматический учёт");
		assert.equal(restHtml.includes("Автоматический расчёт"), true, "Expected ё in Автоматический расчёт");
	});

	it("7. SSR Treatment Plans: StudioWarrantyPassportTab, Studio tabs, Contract, Stage, Signature & Split headers", () => {
		const html = renderToStaticMarkup(
			React.createElement(
				React.Fragment,
				null,
				React.createElement(StudioWarrantyPassportTab, {
					activeTier: SAMPLE_TIER,
					patientName: "Тест Пациент",
					doctorFullName: "Тест Врач",
				}),
				React.createElement(StudioClinicalBundlesTab, {
					onAddBundleToStages: () => undefined,
				}),
				React.createElement(StudioCuratorAssignmentTab, {
					doctorFullName: "Тест Врач",
				}),
				React.createElement(StudioInstallmentTab, { activeTier: SAMPLE_TIER }),
				React.createElement(StudioPhotoProtocolTab, { activeTier: SAMPLE_TIER }),
				React.createElement(StudioTiersAndStagesTab, {
					computedTiers: [SAMPLE_TIER],
					activeTier: SAMPLE_TIER,
					selectedTierId: "optimum",
					onSelectTierId: () => undefined,
					expandedStageId: "stage-1",
					onToggleExpandStage: () => undefined,
					onSelectDiagnosisPreset: () => undefined,
					onResetToCanonical: () => undefined,
					onAddItemToStage: () => undefined,
					onGenerateStageInvoice: () => undefined,
				}),
				React.createElement(TreatmentPlanContractClinicPatientInfo, {
					clinicName: "Клиника",
					displayContractNumber: "ПЛ-103",
					todayRu: "30.12.2026",
					qrPayload: "https://example.invalid/qr",
					doctorFullName: "Тест Врач",
					patientName: "Тест Пациент",
					patientId: "pat-1",
					tier: SAMPLE_TIER,
				}),
				React.createElement(TreatmentPlanContractFinancialSummary, {
					tier: SAMPLE_TIER,
					activeStages: [SAMPLE_STAGE],
					grossTotalRub: 120000,
					discountPercent: 0,
					discountTotalRub: 0,
					bonusPointsDeductedRub: 0,
					finalTotalKopecks: 12_000_000 as Kopecks,
					finalTotalRub: 120000,
					installmentMonths: 12,
				}),
				React.createElement(TreatmentPlanContractInstallmentsAndTax, {
					tier: SAMPLE_TIER,
					finalTotalKopecks: 12_000_000 as Kopecks,
					finalTotalRub: 120000,
					installmentMonths: 12,
				}),
				React.createElement(TreatmentPlanContractPrintHeader, {
					viewMode: "patient_friendly",
					setViewMode: () => undefined,
					isCopiedMessenger: true,
					onCopyForMessenger: () => undefined,
					onClose: () => undefined,
				}),
				React.createElement(TreatmentPlanContractServicesTable, {
					activeStages: [SAMPLE_STAGE],
					allItemsCount: 1,
					viewMode: "patient_friendly",
					showMicroConsumables: false,
					setShowMicroConsumables: () => undefined,
				}),
				React.createElement(TreatmentPlanContractSignatures, {
					tier: SAMPLE_TIER,
					doctorFullName: "Тест Врач",
					qrPayload: "https://example.invalid/qr",
					patientName: "Тест Пациент",
					signedAgreement: {
						patientId: "pat-1",
						patientName: "Тест Пациент",
						planTierId: "optimum",
						planTitle: "Оптимум",
						totalAmountRub: 120000,
						signatureBase64: "data:image/png;base64,iVBORw0KGgo=",
						agreedAtIso: "2026-12-30T10:00:00.000Z",
						doctorFullName: "Тест Врач",
						clinicName: "Клиника",
						termsAccepted: true,
					},
				}),
				React.createElement(TreatmentPlanStageDoctorSelector, {
					stage: { ...SAMPLE_STAGE, doctorName: "Тест Врач" },
				}),
				React.createElement(TreatmentPlanStageItemsList, {
					stage: { ...SAMPLE_STAGE, items: [] },
					showMicroConsumables: false,
					setShowMicroConsumables: () => undefined,
					onAddItem: () => undefined,
				}),
				React.createElement(TreatmentPlanStageMaterialsAccordion, {
					showMaterials: true,
					setShowMaterials: () => undefined,
					presentationMaterials: [],
					materialSummary: {
						totalMaterialsCostKopecks: 10000,
						serviceRevenueKopecks: 650000,
						grossMarginKopecks: 640000,
						marginPercent: 98,
						hasDeficit: false,
						deficitCount: 0,
					},
				}),
				React.createElement(TreatmentPlanStageStatusMenu, {
					stage: SAMPLE_STAGE,
					currentStatus: "agreed",
					isStatusMenuOpen: true,
					setIsStatusMenuOpen: () => undefined,
					onSelectStatus: () => undefined,
				}),
				React.createElement(CreateStageModalHeader, { onClose: () => undefined }),
				React.createElement(SignatureModalHeader, { onClose: () => undefined }),
				React.createElement(SignaturePlanSummary, {
					tier: SAMPLE_TIER,
					patientName: "Тест Пациент",
				}),
				React.createElement(SignatureSmsBlock, {
					phone: "+79990000000",
					setPhone: () => undefined,
					smsCode: "",
					setSmsCode: () => undefined,
					smsSent: true,
					countdown: 0,
					isRequestingSms: false,
					onRequestSmsCode: () => undefined,
				}),
				React.createElement(SplitCatalogToothQuickBar, {
					selectedTooth: 36,
					onSelectTooth: () => undefined,
				}),
				React.createElement(SplitStagesHeaderBar, {
					stages: [SAMPLE_STAGE],
					activeStageNumber: 1,
					onSelectActiveStage: () => undefined,
					onOpenCreateStageModal: () => undefined,
					onExecuteCopilot: () => undefined,
					totalPlanRub: 6500,
				}),
				React.createElement(StageServicesTableFooter, {
					stage: SAMPLE_STAGE,
					onPayStage: () => undefined,
				}),
				React.createElement(StageFooterAccountingActions, {
					stage: SAMPLE_STAGE,
					flags: {
						isAction1Start: true,
						isAction1WriteOff: false,
						isAction2Pay: true,
						isAction2Estimate: false,
						isAction2WriteOff: false,
						showWriteOffInMenu: true,
						showPayInMenu: true,
						showEstimateInMenu: true,
						isLabOrderEligible: true,
					},
					onClose: () => undefined,
				}),
				React.createElement(StageFooterLabAndDiscountActions, {
					stage: SAMPLE_STAGE,
					flags: {
						isAction1Start: false,
						isAction1WriteOff: false,
						isAction2Pay: false,
						isAction2Estimate: false,
						isAction2WriteOff: false,
						showWriteOffInMenu: false,
						showPayInMenu: false,
						showEstimateInMenu: false,
						isLabOrderEligible: true,
					},
					onClose: () => undefined,
					onApplyStageDiscount: () => undefined,
					onOpenLabOrder: () => undefined,
				}),
				React.createElement(StageFooterPrimaryActions, {
					stage: SAMPLE_STAGE,
					flags: {
						isAction1Start: true,
						isAction1WriteOff: false,
						isAction2Pay: true,
						isAction2Estimate: false,
						isAction2WriteOff: false,
						showWriteOffInMenu: false,
						showPayInMenu: false,
						showEstimateInMenu: false,
						isLabOrderEligible: false,
					},
					onStartStageClick: () => undefined,
				}),
				React.createElement(StageFooterStatusPicker, {
					currentStatus: "agreed",
					stageStatusConfig: STAGE_STATUS_CONFIG,
					onSelectStatus: () => undefined,
					onClose: () => undefined,
				}),
				React.createElement(StageItemActionsAndPrice, {
					item: SAMPLE_ITEM,
					isLabOrderEligible: true,
					catalogPrice: 7000,
					itemUnitPrice: 6500,
					hasPriceDrift: true,
					onOpenLabOrder: () => undefined,
				}),
				React.createElement(StageItemArchivedAlert, { item: SAMPLE_ITEM }),
				React.createElement(StageItemLabOrderButtons, {
					item: SAMPLE_ITEM,
					onOpenLabOrder: () => undefined,
				}),
				React.createElement(StageItemMetaAndDoctor, {
					item: { ...SAMPLE_ITEM, doctorName: "Тест Врач" },
				}),
				React.createElement(ActMaterialsTableRow, {
					mat: {
						id: "m1",
						materialName: "Глицин",
						procedureName: "Гигиена",
						toothNumber: 36,
						unitOfMeasure: "г",
						quantityRequired: 2,
						unitCostKopecks: 5000,
						totalCostKopecks: 10000,
						isDeficit: false,
						serviceCode: "A16.07.051",
					},
					idx: 0,
				}),
				React.createElement(ActPrintActionBarMeta, {
					actData: {
						actNumber: "АКТ-1",
						actDate: "30.12.2026",
						contractNumber: "ПЛ-103",
						patientId: "pat-1",
						patientName: "Тест Пациент",
						doctorFullName: "Тест Врач",
						clinicName: "Клиника",
						stageNumber: 1,
						stageTitle: "Гигиена",
						completedProcedures: [],
						writtenOffMaterials: [],
						totalServiceRub: 6500,
						totalServiceKopecks: 650000 as Kopecks,
						totalMaterialCostRub: 100,
						totalMaterialCostKopecks: 10000 as Kopecks,
						marginRub: 6400,
						marginPercent: 98,
						status: "signed",
						createdAtIso: "2026-12-30T10:00:00.000Z",
					},
					palette: {
						id: "emerald",
						name: "Изумруд",
						description: "Клиническая палитра",
						primary: "#0f766e",
						primaryDark: "#115e59",
						softBg: "#f0fdfa",
						border: "#99f6e4",
						accent: "#0d9488",
					},
				}),
			),
		);

		assertCleanWcagClasses(html, "TreatmentPlans SSR");
		assert.equal(html.includes("В этом этапе пока нет процедур"), true);
		assert.equal(html.includes("В данном этапе"), false);
		assert.equal(html.includes("Акт сдачи-приёмки"), true);
		assert.equal(STAGE_STATUS_CONFIG.completed.label, "Завершён");
		assert.equal(STAGE_COLOR_MAP[1].headerBg, "bg-[var(--teal-surface)]");
		assert.equal(TIER_METAS.standard.badgeClass.includes("text-[var(--primary-text)]"), true);
	});

	it("8. SSR Workspace: WorkspaceFeaturesSelector, ClinicalRoleSelectorBar, WorkspaceHeaderBar, RecentPatients & TrainingTour", () => {
		const track = CLINICAL_QUEST_TRACKS[0];
		assert.ok(track && track.steps[0], "Expected at least one quest track step");
		const progress = loadQuestProgress();

		const html = renderToStaticMarkup(
			React.createElement(
				React.Fragment,
				null,
				React.createElement(WorkspaceFeaturesSelector),
				React.createElement(ClinicalRoleSelectorBar, {
					presets: CLINICAL_ROLE_PRESETS,
					selectedRoleKey: "therapist",
					currentDoctorSpecialty: "therapist",
					onSelectRole: () => undefined,
				}),
				React.createElement(WorkspaceHeaderBar, { clinicName: "Клиника Тест" }),
				React.createElement(DoctorQuestHeaderChip),
				React.createElement(ClinicLearningTopButton),
				React.createElement(RecentPatientsGridView, {
					patients: [],
					activeLastPatient: {
						patientId: "p1",
						patientName: "Тест Пациент",
						phone: "+79990000000",
						lastViewedAt: new Date().toISOString(),
					},
					loading: false,
					failed: false,
					onOpenPatient: () => undefined,
				}),
				React.createElement(RecentPatientsDropdownView, {
					isOpen: true,
					onToggleOpen: () => undefined,
					patients: [],
					activeLastPatient: {
						patientId: "p1",
						patientName: "Тест Пациент",
						phone: "+79990000000",
						lastViewedAt: new Date().toISOString(),
					},
					loading: false,
					failed: false,
					onOpenPatient: () => undefined,
				}),
				React.createElement(TrainingTourTooltipHeader, {
					progress,
					progressPercentage: 50,
					onTrackChange: () => undefined,
					onClose: () => undefined,
				}),
				React.createElement(TrainingTourTooltipStepBody, {
					activeTrack: track,
					currentStep: track.steps[0],
					onFocusTarget: () => undefined,
				}),
			),
		);

		assertCleanWcagClasses(html, "Workspace SSR");
		assert.equal(html.includes("background:var(--primary);color:var(--primary-fg)"), true, "RecentPatientsGridView icon box must use --primary / --primary-fg");
		assert.equal(html.includes("color:var(--primary-text)"), true, "Workspace inline labels/icons must use --primary-text");
	});
});

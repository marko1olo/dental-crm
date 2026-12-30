import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import postcss, { type ChildNode, type Root } from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createDefaultPerioTeeth, getFranklDefinition, parseKopecks } from "@dental/shared";
import {
	collectWcagFailures,
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
} from "./helpers/cssTokenContrast";
import { ContextualScreenHint } from "../components/onboarding/ContextualScreenHint";
import { RoleOnboardingPanel } from "../components/onboarding/RoleOnboardingPanel";
import { SoftScreenBeacon } from "../components/onboarding/SoftScreenBeacon";
import { SovereignScalePresetsCard, SOVEREIGN_PRESETS } from "../components/onboarding/SovereignScalePresetsCard";
import { SovereignPresetConfirmModal } from "../components/onboarding/scalePresetsModules/SovereignPresetConfirmModal";
import { WelcomeSlideshowModal } from "../components/onboarding/WelcomeSlideshowModal";
import { OrthopedicPassportA4Modal } from "../components/orthopedics/OrthopedicPassportA4Modal";
import { OrthopedicsProtocolsGrid } from "../components/orthopedics/OrthopedicsProtocolsGrid";
import { OrthopedicsChairsideFooterBar } from "../components/orthopedics/banner/OrthopedicsChairsideFooterBar";
import { OrthopedicsChairsideLabOrderBanner } from "../components/orthopedics/banner/OrthopedicsChairsideLinkedBanner";
import { OrthopedicsChairsideTopBar } from "../components/orthopedics/banner/OrthopedicsChairsideTopBar";
import { OrthopedicPassportMobileBar } from "../components/orthopedics/passport/OrthopedicPassportMobileBar";
import { ZtlFixationSelector } from "../components/orthopedics/selectors/ZtlFixationSelector";
import { ZtlManufacturingStageTracker } from "../components/orthopedics/selectors/ZtlManufacturingStageTracker";
import { ZtlOcclusionDrawer } from "../components/orthopedics/selectors/ZtlOcclusionDrawer";
import { ZtlPrepMarginSelector } from "../components/orthopedics/selectors/ZtlPrepMarginSelector";
import { ZtlPresetsGrid } from "../components/orthopedics/selectors/ZtlPresetsGrid";
import { ZtlSoloEconomicsCard } from "../components/orthopedics/selectors/ZtlSoloEconomicsCard";
import {
	BANK_INSTALLMENT_PROVIDERS,
	calculateBankInstallment,
} from "../components/payments/bankInstallmentEngine";
import { BankInstallmentQrModal } from "../components/payments/BankInstallmentQrModal";
import { BankInstallmentHeader } from "../components/payments/bankInstallmentModules/BankInstallmentHeader";
import { BankInstallmentProviderSelector } from "../components/payments/bankInstallmentModules/BankInstallmentProviderSelector";
import { BankInstallmentQrView } from "../components/payments/bankInstallmentModules/BankInstallmentQrView";
import { BankInstallmentBreakdownCard } from "../components/payments/bankInstallmentModules/BankInstallmentBreakdownCard";
import { BankInstallmentFooter } from "../components/payments/bankInstallmentModules/BankInstallmentFooter";
import { PediatricWeightQuickChips } from "../components/pediatric/PediatricWeightQuickChips";
import { BRAVERY_DIPLOMA_THEMES } from "../components/pediatric/diploma/diplomaThemes";
import { FranklStrategiesCard } from "../components/pediatric/frankl/FranklStrategiesCard";
import { PediatricParentMemoFranklSelect } from "../components/pediatric/parentMemo/PediatricParentMemoFranklSelect";
import { buildParentMemoHtml } from "../components/pediatric/parentMemo/parentMemoPrint";
import { PediatricMaterialsCard } from "../components/pediatric/protocolWidget/PediatricMaterialsCard";
import { PediatricMobileBottomBar } from "../components/pediatric/protocolWidget/PediatricMobileBottomBar";
import { PediatricOrthoNormGrid } from "../components/pediatric/protocolWidget/PediatricOrthoNormGrid";
import { PediatricProtocolDesktopActionBar } from "../components/pediatric/protocolWidget/PediatricProtocolDesktopActionBar";
import { PediatricProtocolDetailsAccordion } from "../components/pediatric/protocolWidget/PediatricProtocolDetailsAccordion";
import {
	FRANKL_EXPRESS_ITEMS,
	PEDIATRIC_PROTOCOL_PRESETS,
} from "../components/pediatric/protocolWidget/constants";
import { PediatricProtocolTopBar } from "../components/pediatric/protocolWidget/PediatricProtocolToolbar";
import { PediatricSedationProtocol } from "../components/pediatric/protocolWidget/PediatricSedationProtocol";
import { PediatricToothSurfacesCard } from "../components/pediatric/protocolWidget/PediatricToothSurfacesCard";
import { PediatricTreatmentPresetsGrid } from "../components/pediatric/protocolWidget/PediatricTreatmentPresetsGrid";
import { PediatricLegalRepresentativeSection } from "../components/pediatric/somatic/PediatricLegalRepresentativeSection";
import { PediatricSomaticNormSection } from "../components/pediatric/somatic/PediatricSomaticNormSection";
import { PediatricActiveToothToolbar } from "../components/pediatric/teethChart/PediatricActiveToothToolbar";
import { PediatricTeethHeader } from "../components/pediatric/teethChart/PediatricTeethHeader";
import { PediatricTeethMobileQuadrant } from "../components/pediatric/teethChart/PediatricTeethMobileQuadrant";
import { PerioDetailedProbeSection } from "../components/perio/PerioDetailedProbeSection";
import { PerioHealingProgressChart } from "../components/perio/PerioHealingProgressChart";
import { PerioIndicesPanel } from "../components/perio/PerioIndicesPanel";
import { PerioPresetActions } from "../components/perio/PerioPresetActions";
import { PerioProtocolsAndConclusion } from "../components/perio/PerioProtocolsAndConclusion";
import { PerioPsrSextantsGrid } from "../components/perio/PerioPsrSextantsGrid";
import { PerioSnapshotsHistorySection } from "../components/perio/PerioSnapshotsHistorySection";
import { PerioStudioHeader } from "../components/perio/PerioStudioHeader";
import { PerioStudioModal } from "../components/perio/PerioStudioModal";
import { PerioVoiceDictationBar } from "../components/perio/PerioVoiceDictationBar";
import { PSR_CODES_CATALOG } from "../components/perio/perioCatalogData";
import { probingDepthClasses, probingDepthHex } from "../components/perio/perioHeatmap";
import { DoctorChairShiftSelector } from "../components/schedule/doctorChairSchedule/DoctorChairShiftSelector";

const WEB_SRC_ROOT = path.resolve(import.meta.dirname, "..");
const TOKENS_CSS_PATH = path.join(WEB_SRC_ROOT, "styles/layers/01-tokens.css");
const BANK_CSS_PATH = path.join(WEB_SRC_ROOT, "components/payments/bankInstallment.css");
const PERIO_CSS_PATH = path.join(WEB_SRC_ROOT, "components/perio/perioChart.css");
const DIPLOMA_CSS_PATH = path.join(WEB_SRC_ROOT, "components/pediatric/diploma/diplomaSheet.css");

const ALL_11_THEMES_PLUS_OLED = [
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

const FORBIDDEN_HEX_RE = /#(?:0d9488|2dd4bf|1e293b|334155|0f172a)\b/i;
const noop = () => {};

function getAtRuleCtx(node: ChildNode): string {
	const parts: string[] = [];
	let cur = node.parent;
	while (cur) {
		if (cur.type === "atrule") parts.unshift(`@${cur.name} ${cur.params}`.trim());
		cur = cur.parent;
	}
	return parts.join(" | ");
}

function assertCleanRenderedMarkup(label: string, html: string): void {
	assert.equal(
		/text-\[var\(--(?:primary|teal)(?:,[^)]*)?\)\]/.test(html),
		false,
		`[${label}] must not render bare text-[var(--primary)] or text-[var(--teal)]`,
	);
	assert.equal(
		/(?:hover:)?bg-\[var\(--(?:primary|teal)(?:,[^)]*)?\)\]\/[\d.]+/.test(html),
		false,
		`[${label}] must not render translucent bg-[var(--primary|--teal)]/* tint`,
	);
	// Shared UI-kit primitives (DenteInput/DenteTextarea/DenteDateInput) use focus:ring-[var(--primary)]/20
	// outside Batch128 scope; strip only those exact focus-ring tokens and AnnotatedScreenIllustration.tsx:355 callout ring.
	const scopedHtml = html
		.replace(/focus(?:-visible)?:ring-\[var\(--primary\)\]\/[\d.]+/g, "")
		.replace(/ring-4 ring-\[var\(--primary\)\]\/30/g, "");
	assert.equal(
		/(?:border|ring)-\[var\(--(?:primary|teal)(?:,[^)]*)?\)\]\/[\d.]+/.test(scopedHtml),
		false,
		`[${label}] must not render translucent border/ring-[var(--primary|--teal)]/* tint`,
	);
	assert.equal(
		/(?:dark:|hover:|focus:)?(?:bg|text|border)-teal-[34567]00\b/.test(html),
		false,
		`[${label}] must not render non-themed Tailwind teal-300..700 utility`,
	);
	assert.equal(
		/(?:dark:|hover:|focus:)?(?:bg|text|border)-amber-[456]00\b/.test(html),
		false,
		`[${label}] must not render non-themed Tailwind amber-400..600 utility`,
	);
	assert.equal(
		/(?:dark:|hover:|focus:)?(?:bg|text|border)-emerald-[4567]00\b/.test(html),
		false,
		`[${label}] must not render non-themed Tailwind emerald-400..700 utility`,
	);
	assert.equal(
		/dark:text-slate-200\b/.test(html),
		false,
		`[${label}] must not render dark:text-slate-200`,
	);
	assert.equal(FORBIDDEN_HEX_RE.test(html), false, `[${label}] must not render forbidden raw hex`);
}

function collectDecls(root: Root, selectorMatch: string): Map<string, string> {
	const found = new Map<string, string>();
	root.walkRules((rule) => {
		if (rule.selector.trim() === selectorMatch) {
			rule.walkDecls((decl) => {
				found.set(decl.prop.trim().toLowerCase(), decl.value.trim());
			});
		}
	});
	return found;
}

function parseCssAst(filePath: string): Root {
	return postcss.parse(fs.readFileSync(filePath, "utf8"), { from: filePath });
}

function assertNoForbiddenMediaTrap(root: Root, label: string): boolean {
	let has76798 = false;
	root.walkDecls((decl) => {
		assert.equal(FORBIDDEN_HEX_RE.test(decl.value), false, `${label} ${decl.prop}: ${decl.value}`);
		const ctx = getAtRuleCtx(decl);
		assert.equal(/max-width:\s*768px\b/i.test(ctx), false, `${label} must avoid 768px 1px trap`);
	});
	root.walkAtRules("media", (rule) => {
		if (/767\.98px/.test(rule.params)) has76798 = true;
	});
	return has76798;
}

describe("Batch128 — Onboarding, Orthopedics, Payments, Pediatric, Perio WCAG (11 themes + oled) & Schedule placeholder", () => {
	it("1. 01-tokens.css passes WCAG AA >= 4.5:1 across all 11 themes + oled and A4/diploma #0f766e on white/cream", () => {
		const parsed = parseTokensCss(fs.readFileSync(TOKENS_CSS_PATH, "utf8"));
		for (const theme of ALL_11_THEMES_PLUS_OLED) {
			const failures = collectWcagFailures(parsed, theme);
			assert.deepEqual(failures, [], `WCAG AA failures in theme ${theme}: ${failures.join("; ")}`);

			const tealText = resolveToken(parsed, "--teal-text", theme);
			const paper = resolveToken(parsed, "--paper", theme);
			assert.ok(tealText && paper, `Missing --teal-text/--paper in ${theme}`);
			const ratio = contrastRatio(parseColor(tealText.value), parseColor(paper.value));
			assert.ok(
				ratio >= 4.5,
				`${theme}: --teal-text (${tealText.value}) on --paper (${paper.value}) = ${ratio.toFixed(2)}:1 < 4.5:1`,
			);
		}

		// A4 print & bravery diploma light-paper contrast (#0f766e)
		assert.ok(contrastRatio(parseColor("#0f766e"), parseColor("#ffffff")) >= 4.5);
		assert.ok(contrastRatio(parseColor("#0f766e"), parseColor("#fffdf7")) >= 4.5);
		assert.ok(contrastRatio(parseColor("#0f766e"), parseColor("#e6f6f3")) >= 4.5);
	});

	it("2. PostCSS AST audit verifies bankInstallment.css, perioChart.css, and diplomaSheet.css", () => {
		const bankRoot = parseCssAst(BANK_CSS_PATH);
		bankRoot.walkDecls((decl) => {
			assert.notEqual(decl.prop.trim().toLowerCase(), "flex-col", "flex-col typo must be fixed to flex-direction");
			assert.equal(FORBIDDEN_HEX_RE.test(decl.value), false, `bankInstallment.css ${decl.prop}: ${decl.value}`);
		});
		const bankContainer = collectDecls(bankRoot, ".bank-installment-container");
		assert.equal(bankContainer.get("flex-direction"), "column");
		assert.equal(bankContainer.get("max-height"), "88dvh");
		const termActive = collectDecls(bankRoot, ".bank-term-chip.active");
		assert.equal(termActive.get("background-color"), "var(--teal-soft)");
		assert.equal(termActive.get("color"), "var(--primary-text)");
		const qrBox = collectDecls(bankRoot, ".qr-display-box");
		assert.equal(qrBox.get("background-color"), "var(--paper-strong)");
		assert.equal(qrBox.get("color"), "var(--ink)");

		const perioRoot = parseCssAst(PERIO_CSS_PATH);
		const has76798 = assertNoForbiddenMediaTrap(perioRoot, "perioChart.css");
		assert.equal(collectDecls(perioRoot, ".perio-primary-cta-btn").get("color"), "var(--primary-fg)");
		assert.equal(has76798, true, "perioChart.css must use @media (max-width: 767.98px)");

		const diplomaRoot = parseCssAst(DIPLOMA_CSS_PATH);
		const diplomaSheet = collectDecls(diplomaRoot, ".dente-diploma-sheet");
		assert.equal(diplomaSheet.get("--diploma-border-inner"), "#0f766e");
		assert.equal(diplomaSheet.get("--diploma-accent"), "#0f766e");
		assert.equal(diplomaSheet.get("--diploma-accent-text"), "#0f766e");
		diplomaRoot.walkDecls((decl) => {
			assert.equal(/#0d9488\b/i.test(decl.value), false, `diplomaSheet.css must not use #0d9488`);
		});
	});

	it("3. Onboarding SSR renders clean semantic tokens across all 6 components", () => {
		const soloPreset = SOVEREIGN_PRESETS[0];
		assert.ok(soloPreset);
		const cases: ReadonlyArray<[string, string]> = [
			["ContextualScreenHint", renderToStaticMarkup(<ContextualScreenHint activeView="schedule" />)],
			["RoleOnboardingPanel", renderToStaticMarkup(<RoleOnboardingPanel role="doctor" forceVisible />)],
			[
				"SoftScreenBeacon",
				renderToStaticMarkup(
					<SoftScreenBeacon
						initialRequest={{ id: "b1", title: "Подсказка", description: "Описание", articleId: "schedule" }}
					/>,
				),
			],
			["SovereignScalePresetsCard", renderToStaticMarkup(<SovereignScalePresetsCard />)],
			[
				"SovereignPresetConfirmModal",
				renderToStaticMarkup(
					<SovereignPresetConfirmModal
						confirmingPreset={soloPreset}
						currentPresetId="standard_clinic"
						isApplying={true}
						onClose={noop}
						onConfirm={noop}
					/>,
				),
			],
			[
				"WelcomeSlideshowModal",
				renderToStaticMarkup(<WelcomeSlideshowModal open={true} onClose={noop} role="doctor" />),
			],
		];

		for (const [name, html] of cases) {
			assert.ok(html.length > 0, `${name} must render`);
			assertCleanRenderedMarkup(name, html);
		}
		assert.equal(cases[4]?.[1].includes("Применение..."), false, "Confirm button must not contain ellipsis");
		assert.equal(cases[4]?.[1].includes("var(--warn-bg)"), true, "Downsizing warning must use --warn-bg");
	});

	it("4. Orthopedics SSR & A4 print CSS use semantic tokens on screen and #0f766e on white paper", () => {
		const passport = {
			orderNumber: "ЗТЛ-128",
			toothFdi: "16",
			constructionName: "Коронка",
			material: "Диоксид циркония",
			colorVita: "A2",
		};
		const passportModalHtml = renderToStaticMarkup(
			<OrthopedicPassportA4Modal isOpen={true} onClose={noop} passport={passport} />,
		);
		const passportEmbeddedHtml = renderToStaticMarkup(
			<OrthopedicPassportA4Modal isOpen={true} embedded={true} onClose={noop} passport={passport} />,
		);
		for (const [label, html] of [
			["OrthopedicPassportA4Modal", passportModalHtml],
			["OrthopedicPassportA4Modal(embedded)", passportEmbeddedHtml],
		] as const) {
			assertCleanRenderedMarkup(label, html);
			assert.equal(html.includes("--primary: #0f766e"), true, `${label} @media print must define #0f766e`);
			assert.equal(html.includes("data-preserve-white=\"true\""), true, `${label} must preserve white QR box`);
		}

		const footerSendingHtml = renderToStaticMarkup(
			<OrthopedicsChairsideFooterBar
				overrideActive={true}
				overrideReason="Срочный приём"
				onToggleOverride={noop}
				onChangeOverrideReason={noop}
				isWarrantyRework={false}
				onToggleWarrantyRework={noop}
				warrantyLiabilityType="clinic_warranty"
				onSelectWarrantyLiability={noop}
				labOrderSentNumber="ЗТЛ-42"
				isLabOrderSending={true}
				onImmediateSendToLab={noop}
				onOpenLabOrder={noop}
				onOpenPassportA4={noop}
			/>,
		);
		assertCleanRenderedMarkup("OrthopedicsChairsideFooterBar", footerSendingHtml);
		assert.equal(footerSendingHtml.includes("Отправка в ЗТЛ..."), false, "Send button must not use ellipsis");
		assert.equal(footerSendingHtml.includes("Отправка в ЗТЛ"), true);

		const topBarHtml = renderToStaticMarkup(
			<OrthopedicsChairsideTopBar
				selectId="ortho-test"
				activeTeethInput="16"
				onChangeActiveTeethInput={noop}
				activeXrayUrl="https://example.invalid/xray.png"
				onDetachXray={noop}
				jawScope="upper"
				onChangeJawScope={noop}
				selectedMaterial="ZrO2 Multi-Layer"
				onChangeSelectedMaterial={noop}
				is3dViewerOpen={true}
				onToggle3dViewer={noop}
			/>,
		);
		assertCleanRenderedMarkup("OrthopedicsChairsideTopBar", topBarHtml);
		assert.equal(topBarHtml.includes("max-md:min-h-[44px]"), true, "Mobile detach button must be >=44px");

		const orthoCases: ReadonlyArray<[string, string]> = [
			["OrthopedicsProtocolsGrid", renderToStaticMarkup(<OrthopedicsProtocolsGrid appliedProtocolId="ortho_standard_crown_complete" onApplyProtocol={noop} />)],
			[
				"OrthopedicsChairsideLabOrderBanner",
				renderToStaticMarkup(
					<OrthopedicsChairsideLabOrderBanner
						readinessHeadline="Работа готова"
						orderNumber="ЗТЛ-12"
						technicianName="Техник"
						selectedMaterial="ZrO2"
						selectedShade="A2"
						warrantyPassport="ГП-12"
						fittingConfirmed={true}
						onConfirmFitting={noop}
						onOpenPassportA4={noop}
					/>,
				),
			],
			["OrthopedicPassportMobileBar", renderToStaticMarkup(<OrthopedicPassportMobileBar onCopyText={noop} onPrint={noop} onClose={noop} />)],
			["ZtlFixationSelector", renderToStaticMarkup(<ZtlFixationSelector fixationType="cement" onSelectFixationType={noop} hasAntagonists={true} onToggleAntagonists={noop} />)],
			["ZtlManufacturingStageTracker", renderToStaticMarkup(<ZtlManufacturingStageTracker selectedStageId="impression" onSelectStage={noop} />)],
			["ZtlOcclusionDrawer", renderToStaticMarkup(<ZtlOcclusionDrawer activeArticulator="bio_art" onSelectArticulator={noop} activeFacebow={true} onToggleFacebow={noop} />)],
			["ZtlPrepMarginSelector", renderToStaticMarkup(<ZtlPrepMarginSelector preparationMargin="chamfer" onSelectPreparationMargin={noop} />)],
			["ZtlPresetsGrid", renderToStaticMarkup(<ZtlPresetsGrid activeZtlPresetId="zirconia_multilayer" onSelectZtlPreset={noop} />)],
			["ZtlSoloEconomicsCard", renderToStaticMarkup(<ZtlSoloEconomicsCard marginPercent={64} dueDate="30.12.2026" />)],
		];
		for (const [label, html] of orthoCases) {
			assert.ok(html.length > 0);
			assertCleanRenderedMarkup(label, html);
		}
	});

	it("5. Payments SSR preserves scannable black-on-white QR box and uses semantic tokens + Russian month pluralization", () => {
		const amount = parseKopecks(1_200_000);
		const provider = BANK_INSTALLMENT_PROVIDERS.sberbank;
		const calc = calculateBankInstallment(amount, "sberbank", 24);
		assert.equal(calc.totalKopecks, amount);

		for (const [id, cfg] of Object.entries(BANK_INSTALLMENT_PROVIDERS)) {
			assert.equal(/emerald|yellow|rose|red/.test(cfg.badgeClass), false, `${id} badgeClass must use semantic tokens`);
		}

		const modalHtml = renderToStaticMarkup(
			<BankInstallmentQrModal
				isOpen={true}
				onClose={noop}
				stageAmountKopecks={amount}
				patientName=""
			/>,
		);
		assertCleanRenderedMarkup("BankInstallmentQrModal", modalHtml);

		const headerHtml = renderToStaticMarkup(
			<BankInstallmentHeader stageAmountKopecks={amount} stageTitle="Имплантация" patientName="" onClose={noop} />,
		);
		assertCleanRenderedMarkup("BankInstallmentHeader", headerHtml);
		assert.equal(headerHtml.includes("> · Имплантация"), false, "Empty patientName must not render leading separator");

		const selectorHtml = renderToStaticMarkup(
			<BankInstallmentProviderSelector
				selectedProvider="sberbank"
				onProviderChange={noop}
				activeProviderConfig={provider}
				selectedTerm={24}
				onSelectTerm={noop}
			/>,
		);
		assertCleanRenderedMarkup("BankInstallmentProviderSelector", selectorHtml);
		assert.equal(selectorHtml.includes("24 месяца"), true, "24 must pluralize as '24 месяца'");

		const qrViewHtml = renderToStaticMarkup(
			<BankInstallmentQrView
				qrPayload="https://example.invalid/installment/123"
				activeProviderConfig={provider}
				isCopied={true}
				isSmsSent={true}
				onCopyLink={noop}
				onSendSms={noop}
			/>,
		);
		assertCleanRenderedMarkup("BankInstallmentQrView", qrViewHtml);
		assert.equal(qrViewHtml.includes("p-2 rounded-xl bg-white dark:bg-white text-black"), true);
		assert.equal(qrViewHtml.includes('data-preserve-white="true"'), true);
		assert.equal(qrViewHtml.includes('fill="#000000"'), true, "QR modules must render pure #000000 on #ffffff");
		assert.equal(qrViewHtml.includes('fill="#ffffff"'), true, "QR quiet zone background must be pure #ffffff");

		const breakdownHtml = renderToStaticMarkup(
			<BankInstallmentBreakdownCard calculation={calc} selectedProvider="sberbank" activeProviderConfig={provider} />,
		);
		assertCleanRenderedMarkup("BankInstallmentBreakdownCard", breakdownHtml);

		const footerPendingHtml = renderToStaticMarkup(
			<BankInstallmentFooter isApprovedState={false} stageAmountKopecks={amount} onClose={noop} onApprove={noop} />,
		);
		const footerApprovedHtml = renderToStaticMarkup(
			<BankInstallmentFooter isApprovedState={true} stageAmountKopecks={amount} onClose={noop} onApprove={noop} />,
		);
		assertCleanRenderedMarkup("BankInstallmentFooter(pending)", footerPendingHtml);
		assertCleanRenderedMarkup("BankInstallmentFooter(approved)", footerApprovedHtml);
	});

	it("6. Pediatric SSR & print HTML use semantic tokens, #0f766e print ink, 44px mobile quadrants, and no fake 100% norm", () => {
		const preset = PEDIATRIC_PROTOCOL_PRESETS[0];
		const franklItem = FRANKL_EXPRESS_ITEMS[2];
		assert.equal(BRAVERY_DIPLOMA_THEMES.fairy.accent, "#0f766e");
		assert.equal(BRAVERY_DIPLOMA_THEMES.fairy.borderInner, "#0f766e");

		const memoHtml = buildParentMemoHtml({
			patientName: "Тест Ребёнок",
			memoText: "Рекомендации после приёма",
			clinicName: "Клиника",
			doctorName: "Врач",
		});
		assert.equal(memoHtml.includes("#0f766e"), true);
		assert.equal(FORBIDDEN_HEX_RE.test(memoHtml), false);

		const sampleTeeth = [{ toothNumber: 16, label: "16", isPrimary: false }];
		const mobileQuadHtml = renderToStaticMarkup(
			<PediatricTeethMobileQuadrant
				activeTooth={16}
				onSelectTooth={noop}
				toothFindings={{ 16: "Healthy" }}
				q5Teeth={sampleTeeth}
				q6Teeth={[]}
				q7Teeth={[]}
				q8Teeth={[]}
				isPermanent={false}
			/>,
		);
		assertCleanRenderedMarkup("PediatricTeethMobileQuadrant", mobileQuadHtml);
		assert.equal(mobileQuadHtml.includes("bg-[var(--ink-muted)] px-1 text-[8px] font-medium text-white"), false);
		assert.equal(mobileQuadHtml.includes("min-w-[44px]"), true);

		const orthoNormHtml = renderToStaticMarkup(
			<PediatricOrthoNormGrid
				orthoFrenulumNormal={true}
				setOrthoFrenulumNormal={noop}
				orthoNasalBreathing={true}
				setOrthoNasalBreathing={noop}
				orthoNoHarmfulHabits={true}
				setOrthoNoHarmfulHabits={noop}
			/>,
		);
		assertCleanRenderedMarkup("PediatricOrthoNormGrid", orthoNormHtml);
		assert.equal(orthoNormHtml.includes("100%"), false, "Ortho norm header must not display fake (100%)");

		const cases: ReadonlyArray<[string, string]> = [
			["PediatricWeightQuickChips", renderToStaticMarkup(<PediatricWeightQuickChips weightKg={18} onWeightChange={noop} />)],
			["FranklStrategiesCard", renderToStaticMarkup(<FranklStrategiesCard rating={3} activeDef={getFranklDefinition(3)} onChange={noop} />)],
			["PediatricParentMemoFranklSelect", renderToStaticMarkup(<PediatricParentMemoFranklSelect frankl={3} setFrankl={noop} />)],
			["PediatricMaterialsCard", renderToStaticMarkup(<PediatricMaterialsCard activePreset={preset} selectedMaterial={preset.defaultMaterial} onSelectMaterial={noop} />)],
			[
				"PediatricMobileBottomBar",
				renderToStaticMarkup(
					<PediatricMobileBottomBar
						currentTooth={54}
						activePreset={preset}
						diagnosisIcd10="Z01.2"
						servicesCount={1}
						onAddServicesToInvoice={noop}
						onOpenMemoModal={noop}
						onOpenDiplomaModal={noop}
					/>,
				),
			],
			[
				"PediatricProtocolDesktopActionBar",
				renderToStaticMarkup(
					<PediatricProtocolDesktopActionBar
						onAddServicesToInvoice={noop}
						onOpenMemoModal={noop}
						onOpenDiplomaModal={noop}
						servicesCount={1}
						diagnosisIcd10="Z01.2"
					/>,
				),
			],
			["PediatricProtocolDetailsAccordion", renderToStaticMarkup(<PediatricProtocolDetailsAccordion show={true} currentTooth={54} onSelectTooth={noop} fullClinicalNoteText="Осмотр" />)],
			[
				"PediatricProtocolTopBar",
				renderToStaticMarkup(
					<PediatricProtocolTopBar
						currentTooth={54}
						anatomicalToothName="Верхний правый первый моляр"
						activeFrankl={franklItem}
						showDetailsAccordion={false}
						onApplyPhysiologicalNorm={noop}
						onApplyAdaptationVisit={noop}
						onOpenDiplomaModal={noop}
						onCycleFrankl={noop}
						onToggleDetailsAccordion={noop}
					/>,
				),
			],
			[
				"PediatricSedationProtocol",
				renderToStaticMarkup(
					<PediatricSedationProtocol
						sedation={{ enabled: true, gasRatioN2O: 30, gasRatioO2: 70, spO2Percent: 99, pulseBpm: 92, durationMinutes: 20, postOxygenationMinutes: 5 }}
						onSedationChange={noop}
					/>,
				),
			],
			["PediatricToothSurfacesCard", renderToStaticMarkup(<PediatricToothSurfacesCard selectedSurfaces={["O"]} onToggleSurface={noop} onApplySurfacePreset={noop} />)],
			[
				"PediatricTreatmentPresetsGrid",
				renderToStaticMarkup(
					<PediatricTreatmentPresetsGrid
						activePresetId={preset.id}
						onSelectPreset={noop}
						isInvasiveProtocol={true}
						consentSigned={false}
						onConfirmConsent={noop}
					/>,
				),
			],
			[
				"PediatricLegalRepresentativeSection",
				renderToStaticMarkup(
					<PediatricLegalRepresentativeSection
						representative={{ role: "Мать", fullName: "", phone: "", consentSigned: false }}
						setRepresentative={noop}
						patientAge={16}
					/>,
				),
			],
			[
				"PediatricSomaticNormSection",
				renderToStaticMarkup(
					<PediatricSomaticNormSection
						somaticStatus={{ isNormal: true, summaryRu: "Без особенностей", allergiesRu: "", chronicDiseasesRu: "" }}
						setSomaticStatus={noop}
					/>,
				),
			],
			["PediatricActiveToothToolbar", renderToStaticMarkup(<PediatricActiveToothToolbar activeTooth={54} toothFindings={{ 54: "Healthy" }} onToothFindingChange={noop} onSurfaceToggle={noop} />)],
			["PediatricTeethHeader", renderToStaticMarkup(<PediatricTeethHeader mode="primary" onSetAllHealthy={noop} onApplyPhysiologicalResorption={noop} onApplyMixedDentitionPreset={noop} />)],
		];
		for (const [label, html] of cases) {
			assert.ok(html.length > 0);
			assertCleanRenderedMarkup(label, html);
		}
	});

	it("7. Perio SSR & heatmap tokens fix dark-mode white-on-amber/pink defects and remove ellipses", () => {
		assert.equal(probingDepthHex(2), "var(--teal-text)");
		assert.equal(FORBIDDEN_HEX_RE.test(probingDepthClasses(2)), false);
		assert.equal(PSR_CODES_CATALOG[2].colorHex, "#0f766e");
		assertCleanRenderedMarkup("PSR_CODES_CATALOG[2]", PSR_CODES_CATALOG[2].badgeClass);

		const teeth = createDefaultPerioTeeth(2);
		const detailedHtml = renderToStaticMarkup(
			<PerioDetailedProbeSection
				isDetailedExpanded={true}
				onToggleDetailedExpanded={noop}
				teeth={teeth}
				selectedToothNum={16}
				onSelectToothNum={noop}
				selectedSiteKey="distoBuccal"
				onSelectSiteKey={noop}
				onUpdateMobility={noop}
				onUpdateDepth={noop}
				onToggleBop={noop}
				onTogglePlaque={noop}
			/>,
		);
		assertCleanRenderedMarkup("PerioDetailedProbeSection", detailedHtml);
		assert.equal(detailedHtml.includes("bg-[var(--warning,#f59e0b)] text-white"), false);

		const sextantsHtml = renderToStaticMarkup(
			<PerioPsrSextantsGrid
				screeningMap={{
					S1: { code: 4, asterisk: true },
					S2: { code: 0 },
					S3: { code: 0 },
					S4: { code: 0 },
					S5: { code: 0 },
					S6: { code: 0 },
				}}
				onUpdateSextant={noop}
				onToggleAsterisk={noop}
			/>,
		);
		assertCleanRenderedMarkup("PerioPsrSextantsGrid", sextantsHtml);
		assert.equal(sextantsHtml.includes("bg-[var(--danger,#e11d48)] hover:bg-[var(--danger,#e11d48)] text-white"), false);
		assert.equal(sextantsHtml.includes("bg-[var(--bad-bg)]"), true);

		const summary = {
			totalTeethExamined: 28,
			totalSitesExamined: 168,
			bleedingSitesCount: 0,
			fmbsPercent: 0,
			plaqueSitesCount: 0,
			fmpsPercent: 0,
			deepPocketsCount: 0,
			furcationInvolvementCount: 0,
			pathologicalMobilityCount: 0,
		};
		const cases: ReadonlyArray<[string, string]> = [
			["PerioHealingProgressChart", renderToStaticMarkup(<PerioHealingProgressChart patientId="demo-patient" />)],
			[
				"PerioIndicesPanel",
				renderToStaticMarkup(
					<PerioIndicesPanel
						isOpen={true}
						onClose={noop}
						olearySummary={{ totalSites: 168, plaqueSites: 0, pcrPercent: 0, rating: "excellent", ratingDescriptionRu: "Хорошо", isSurgicalClearanceMet: true }}
						ohiResult={{ debrisScore: 0, calculusScore: 0, totalScore: 0, ratingText: "Хорошо" }}
						pmaResult={{ pmaPercent: 0, ratingText: "Норма" }}
						summary={summary}
						psrFormula="PSR: 0 / 0 / 0 / 0 / 0 / 0"
						suggestedDiagnosisRu="Здоров"
						onInsertDiagnosisToVisit={noop}
					/>,
				),
			],
			["PerioPresetActions", renderToStaticMarkup(<PerioPresetActions onSetAllIntact={noop} onApplyPreset={noop} onApplyUpperJawNorm={noop} onApplyLowerJawNorm={noop} onApplyZeroBop={noop} onApplyZeroCalculus={noop} />)],
			[
				"PerioProtocolsAndConclusion",
				renderToStaticMarkup(
					<PerioProtocolsAndConclusion
						selectedProtocolId="prophy_airflow_ultrasound"
						onSelectProtocol={noop}
						psrSummary={{ maxPsrCode: 0, hasAsterisk: false, psrFormula: "PSR: 0 / 0 / 0 / 0 / 0 / 0", suggestedDiagnosisRu: "Здоров", icd10Code: "Z01.2", hygienePlanRu: "Осмотр", requiresDetailedCharting: false }}
						teeth={teeth}
						summary={summary}
						doctorName=""
					/>,
				),
			],
			["PerioSnapshotsHistorySection", renderToStaticMarkup(<PerioSnapshotsHistorySection patientId="pat-128" teeth={teeth} selectedToothNum={16} selectedSiteKey="distoBuccal" onLoadSnapshotTeeth={noop} />)],
			["PerioStudioHeader", renderToStaticMarkup(<PerioStudioHeader psrFormula="PSR: 0 / 0 / 0 / 0 / 0 / 0" patientName="" summary={summary} isModal={false} onPrintProtocol={noop} onToggleIndices={noop} />)],
			["PerioStudioModal", renderToStaticMarkup(<PerioStudioModal isModal={true} isOpen={true} onClose={noop} />)],
			["PerioVoiceDictationBar", renderToStaticMarkup(<PerioVoiceDictationBar teeth={teeth} onChangeTeeth={noop} />)],
		];
		for (const [label, html] of cases) {
			assert.ok(html.length > 0);
			assertCleanRenderedMarkup(label, html);
		}
		assert.equal(cases[6]?.[1].includes("Сохранение..."), false);
	});

	it("8. DoctorChairShiftSelector inline quick-add removes phantom surname 'Смирнов' from placeholder", () => {
		const html = renderToStaticMarkup(
			<DoctorChairShiftSelector
				selectedShiftPreset="morning"
				onSelectShiftPreset={noop}
				doctors={[]}
				selectedDoctorId=""
				onSelectDoctorId={noop}
				selectedEveningDoctorId=""
				onSelectEveningDoctorId={noop}
				isInlineDoctorFormOpen={true}
				onToggleInlineDoctorForm={noop}
				newDocName=""
				onChangeNewDocName={noop}
				newDocSpecialty="therapist"
				onChangeNewDocSpecialty={noop}
				onSubmitInlineDoctor={async () => {}}
			/>,
		);
		assertCleanRenderedMarkup("DoctorChairShiftSelector", html);
		assert.equal(html.includes('placeholder="ФИО врача"'), true);
		assert.equal(html.includes("Смирнов"), false, "Inline placeholder must not contain phantom surname Смирнов");
	});
});

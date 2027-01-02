/**
 * apps/web/src/tests/batch427HygieneStudioShared8yPatients446G.test.tsx
 *
 * Batch427 Red Team 6G Suite:
 * 1. HygieneStudioModal Day-1 starts unmeasured (no fake 0.0 / "Улучшение на 100%"),
 *    shows explicit "✓ Норма (0.0)" button, and resets to unmeasured on close.
 * 2. HygienePediatricAndPmaTabs uses 12-theme WCAG AA semantic tokens (--ok-bg/--ok-fg,
 *    --bad-bg/--bad-fg) and md: desktop breakpoints (>=44px up to 768px).
 * 3. Shared perio calculators return honest null / "не измерено" on empty input.
 * 4. procedureSafetyChecker uses Cyrillic word boundaries — extraction, intact tooth,
 *    retraction, contact point, activation are NOT falsely blocked as CT in trimester 1,
 *    while КЛКТ / КТ / ОПТГ / панорамный снимок ARE blocked; also checks уз-, йод, адреналин.
 * 5. All 8 patients/ components keep >=44px touch targets across 640–767px (md: breakpoint).
 * 6. PerioIndicesPanel handles null unmeasured OHI-S / PMA honestly with "—".
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import {
	calculateCombinedHygieneReport,
	calculateFedorovVolodkinaScore,
	calculateOhiSScore,
	calculatePhpScore,
	calculatePmaScore,
	calculateSilnessLoeScore,
} from "@dental/shared";
import { HygieneStudioModal } from "../components/hygiene/HygieneStudioModal.js";
import { HygieneStudioOhisSection } from "../components/hygiene/HygieneStudioOhisSection.js";
import {
	HygieneFedorovTab,
	HygienePmaTab,
} from "../components/hygiene/HygienePediatricAndPmaTabs.js";
import {
	computeMeasuredOhiSOrNull,
	createIdealOhiSTeethScores,
	UNMEASURED_OHI_S_STATE,
} from "../components/hygiene/hygieneCatalogData.js";
import { PerioIndicesPanel } from "../components/perio/PerioIndicesPanel.js";
import { checkProcedureSafety } from "../components/patients/safetyEvaluation/procedureSafetyChecker.js";
import { FamilyWalletNavTabs } from "../components/patients/family/familyWalletModal/FamilyWalletNavTabs.js";
import { ArchiveConfirmModal } from "../components/patients/patientArchive/ArchiveConfirmModal.js";
import { EmergencyCareAlertBanner } from "../components/patients/patientArchive/EmergencyCareAlertBanner.js";
import { PatientCardModalFooter } from "../components/patients/patientCardModalModules/PatientCardModalFooter.js";
import { PatientCardModalHeader } from "../components/patients/patientCardModalModules/PatientCardModalHeader.js";
import { PatientCardFloatingSaveBar } from "../components/patients/savePill/PatientCardFloatingSaveBar.js";
import { QuickDepositOperationsPanel } from "../components/patients/tabs/finance/QuickDepositOperationsPanel.js";
import { WhatsappSendActions } from "../components/patients/whatsapp/WhatsappSendActions.js";
import { DEFAULT_PATIENT_FIELD_REQUIREMENTS } from "../components/patients/patientFieldRequirementsConfig.js";
import { emptyPatientAdministrativeProfileDraft } from "../utils/draftDefaults.js";
import { collectWcagFailures, parseTokensCss } from "./helpers/cssTokenContrast.js";
import { findButtonTags, getTagClassAttr } from "./helpers/htmlButtonAssertions.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PARSED_TOKENS = parseTokensCss(
	readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8"),
);

const ALL_12_THEMES: readonly (string | null)[] = [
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

const PATIENTS_MD_FILES: readonly string[] = [
	"components/patients/family/familyWalletModal/FamilyWalletNavTabs.tsx",
	"components/patients/patientArchive/ArchiveConfirmModal.tsx",
	"components/patients/patientArchive/EmergencyCareAlertBanner.tsx",
	"components/patients/patientCardModalModules/PatientCardModalFooter.tsx",
	"components/patients/patientCardModalModules/PatientCardModalHeader.tsx",
	"components/patients/savePill/PatientCardFloatingSaveBar.tsx",
	"components/patients/tabs/finance/QuickDepositOperationsPanel.tsx",
	"components/patients/whatsapp/WhatsappSendActions.tsx",
];

const BAD_SM_HEIGHT_RE = /\bsm:(?:min-h-|h-)(?:7|8|9|\[(?:28|30|32|34|36)px\])|\bmax-sm:min-h-\[44px\]/;

const noop = () => {};

function collectBadSmLiterals(relPath: string): string[] {
	const fullPath = path.join(WEB_SRC, relPath);
	const sourceText = readFileSync(fullPath, "utf8");
	const sf = ts.createSourceFile(fullPath, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
	const hits: string[] = [];
	const inspect = (text: string, node: ts.Node) => {
		const m = BAD_SM_HEIGHT_RE.exec(text);
		if (m) {
			const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
			hits.push(`${relPath}:${line + 1}:${m[0]}`);
		}
	};
	const visit = (node: ts.Node) => {
		if (
			ts.isStringLiteral(node) ||
			ts.isNoSubstitutionTemplateLiteral(node) ||
			ts.isTemplateHead(node) ||
			ts.isTemplateMiddle(node) ||
			ts.isTemplateTail(node)
		) {
			inspect(node.text, node);
		}
		ts.forEachChild(node, visit);
	};
	visit(sf);
	return hits;
}

const AST_BAD_SM_HITS = PATIENTS_MD_FILES.flatMap(collectBadSmLiterals);

describe("Batch427 — HygieneStudio Day-1 Null, Shared Perio Null, 8y Word Boundaries & Patients 44px md:", () => {
	it("1. HygieneStudioModal Day-1 starts unmeasured (no fake 0.0 / 100% improvement) and offers explicit Норма (0.0)", () => {
		const html = renderToStaticMarkup(
			<HygieneStudioModal
				isOpen={true}
				onClose={noop}
				patientName="Тестов Павел"
				previousOhiS={2.4}
			/>,
		);
		assert.equal(html.includes('data-testid="ohi-s-dynamics-banner"'), false);
		assert.equal(html.includes("Улучшение на 100%"), false);
		assert.equal(html.includes("OHI-S: 0.0"), false);
		assert.equal(html.includes("OHI-S: 0,0"), false);
		assert.ok(html.includes("Индекс OHI-S"));
		assert.match(html, /data-testid="hygiene-ohis-status-badge"[^>]*>.*(?:·\s*не измерено|Не измерено)<\/span>/);
		assert.equal(UNMEASURED_OHI_S_STATE.ratingText, "OHI-S: не измерено");
		assert.ok(html.includes("Отметить норму"));
		assert.equal(html.includes("1 клик"), false);
		assert.equal(html.includes('aria-pressed="true"'), false);

		assert.deepEqual(computeMeasuredOhiSOrNull({}), UNMEASURED_OHI_S_STATE);
		const partial = computeMeasuredOhiSOrNull({ 16: { debris: 2 } });
		assert.equal(partial.score, 2);
		assert.equal(partial.debris, 2);
		assert.equal(partial.calculus, 0);

		const ideal = computeMeasuredOhiSOrNull(createIdealOhiSTeethScores());
		assert.equal(ideal.score, 0);
		assert.equal(ideal.id, "ideal");

		const sectionHtml = renderToStaticMarkup(
			<HygieneStudioOhisSection
				ohisTeeth={{}}
				setOhisTeeth={noop}
				selectedOhiS={UNMEASURED_OHI_S_STATE}
				defaultDetailedOpen={true}
			/>,
		);
		assert.ok(sectionHtml.includes("—/—"));
		assert.equal(sectionHtml.includes("(DI:"), false);
		assert.ok(sectionHtml.includes("Отметить норму"));
		assert.equal(sectionHtml.includes("✓ Норма (0.0)"), false);
	});

	it("2. HygienePediatricAndPmaTabs uses 12-theme AA --ok-bg/--ok-fg & --bad-bg/--bad-fg tokens (zero bg-[var(--danger)] text-white)", () => {
		const pmaHtml = renderToStaticMarkup(
			<HygienePmaTab
				pmaScores={{ 16: 2 }}
				pmaResult={{ pmaPercent: 66.7, isHealthy: false, ratingText: "PMA = 66.7% (Тяжелая степень)" }}
				onSetIdealPma={noop}
				onUpdateTooth={noop}
			/>,
		);
		assert.equal(pmaHtml.includes("bg-[var(--danger)]"), false);
		assert.equal(pmaHtml.includes("text-white"), false);
		assert.equal(pmaHtml.includes("text-[var(--success)]"), false);
		assert.equal(pmaHtml.includes("sm:min-h-[28px]"), false);
		assert.ok(pmaHtml.includes("bg-[var(--bad-bg)]"));
		assert.ok(pmaHtml.includes("text-[var(--bad-fg)]"));
		assert.ok(pmaHtml.includes("border-[var(--ok-fg)]/30!"));
		assert.ok(pmaHtml.includes("bg-[var(--ok-bg)]!"));
		assert.ok(pmaHtml.includes("text-[var(--ok-fg)]!"));

		const fedorovHtml = renderToStaticMarkup(
			<HygieneFedorovTab
				fedorovScores={{ 43: 1 }}
				fedorovResult={{ score: 1.0, ratingText: "Хорошая гигиена" }}
				onSetIdealFedorov={noop}
				onUpdateTooth={noop}
			/>,
		);
		assert.equal(fedorovHtml.includes("text-[var(--success)]"), false);
		assert.equal(fedorovHtml.includes("sm:min-h-[28px]"), false);
		assert.ok(fedorovHtml.includes("md:min-h-[28px]"));
		assert.ok(fedorovHtml.includes("bg-[var(--ok-bg)]!"));

		for (const theme of ALL_12_THEMES) {
			const failures = collectWcagFailures(
				PARSED_TOKENS,
				theme,
				[
					["--ok-fg", "--ok-bg"],
					["--bad-fg", "--bad-bg"],
					["--warn-fg", "--warn-bg"],
				],
				["--paper", "--paper-soft", "--paper-strong"],
			);
			assert.deepEqual(failures, [], `WCAG AA failure in ${theme ?? ":root"}: ${failures.join("; ")}`);
		}
	});

	it("3. Shared perio calculators return honest null and unmeasured state on empty input", () => {
		const ohi = calculateOhiSScore({});
		assert.equal(ohi.totalScore, null);
		assert.equal(ohi.debrisScore, null);
		assert.equal(ohi.calculusScore, null);
		assert.equal(ohi.clinicalEvaluation, "unmeasured");
		assert.equal(ohi.isOptimal, false);

		const pma = calculatePmaScore([]);
		assert.equal(pma.pmaPercent, null);
		assert.equal(pma.severity, "unmeasured");
		assert.equal(pma.isHealthy, false);

		const silness = calculateSilnessLoeScore({});
		assert.equal(silness.score, null);
		assert.equal(silness.evaluation, "unmeasured");
		assert.equal(silness.isOptimal, false);

		const fedorov = calculateFedorovVolodkinaScore([]);
		assert.equal(fedorov.score, null);
		assert.equal(fedorov.evaluation, "unmeasured");
		assert.equal(fedorov.isOptimal, false);

		const php = calculatePhpScore({});
		assert.equal(php.score, null);
		assert.equal(php.evaluation, "unmeasured");
		assert.equal(php.isOptimal, false);

		const report = calculateCombinedHygieneReport({});
		assert.equal(report.ohiS.totalScore, null);
		assert.equal(report.pma.pmaPercent, null);
		assert.equal(report.clinicalProtocolSummaryRu.includes("интактны"), false);

		const panelHtml = renderToStaticMarkup(
			<PerioIndicesPanel
				isOpen={true}
				onClose={noop}
				olearySummary={{ totalSites: 0, plaqueSites: 0, pcrPercent: 0, rating: "excellent", ratingDescriptionRu: "Нет данных", isSurgicalClearanceMet: false }}
				ohiResult={ohi}
				pmaResult={pma}
				summary={{
					totalTeethExamined: 0,
					totalSitesExamined: 0,
					bleedingSitesCount: 0,
					fmbsPercent: 0,
					plaqueSitesCount: 0,
					fmpsPercent: 0,
					deepPocketsCount: 0,
					furcationInvolvementCount: 0,
					pathologicalMobilityCount: 0,
				}}
				psrFormula="PSR: —"
				suggestedDiagnosisRu="Осмотр не проведён"
			/>,
		);
		assert.ok(panelHtml.includes("Налёт DI-S: —"));
		assert.ok(panelHtml.includes("Камень CI-S: —"));
		assert.equal(panelHtml.includes("OHI-S: не измерено"), true);
		assert.equal(panelHtml.includes("PMA: не измерено"), true);
	});

	it("4. procedureSafetyChecker uses Cyrillic word boundaries for кт, уз-, йод, адреналин, ретракцион", () => {
		const trim1 = { pregnancyTrimester: "trimester_1" as const };
		for (const safeProc of [
			"Экстракция зуба 36",
			"Интактный зуб",
			"Ретракция десны",
			"Контактный пункт 16/15",
			"Активация брекет-системы",
		]) {
			const res = checkProcedureSafety(safeProc, trim1);
			assert.equal(res.isAllowed, true, `False CT block for "${safeProc}"`);
			assert.equal(res.warnings.length, 0, `Unexpected warning for "${safeProc}"`);
		}

		for (const blockedProc of [
			"КЛКТ обеих челюстей",
			"КТ пазух",
			"ОПТГ обзорный снимок",
			"Панорамный снимок челюстей",
		]) {
			const res = checkProcedureSafety(blockedProc, trim1);
			assert.equal(res.isAllowed, false, `Must block "${blockedProc}" in trimester 1`);
			assert.equal(res.severity, "critical");
		}

		// Pacemaker уз- boundary
		assert.equal(checkProcedureSafety("Союз-профилактика", { pregnancyTrimester: "none", hasPacemakerExs: true }).isAllowed, true);
		assert.equal(checkProcedureSafety("УЗ-скейлер обработка", { pregnancyTrimester: "none", hasPacemakerExs: true }).isAllowed, false);

		// Iodine boundary
		assert.equal(checkProcedureSafety("Установлен диод лазер", { pregnancyTrimester: "none", hasIodineAllergy: true }).isAllowed, true);
		assert.equal(checkProcedureSafety("Йодоформная турунда", { pregnancyTrimester: "none", hasIodineAllergy: true }).isAllowed, false);

		// Adrenaline boundary
		assert.equal(checkProcedureSafety("Безадреналиновый анестетик", { pregnancyTrimester: "none", hasPheochromocytoma: true }).isAllowed, true);
		assert.equal(checkProcedureSafety("Адреналин 1:100 000", { pregnancyTrimester: "none", hasPheochromocytoma: true }).isAllowed, false);
		assert.equal(checkProcedureSafety("Ретракционная нить", { pregnancyTrimester: "none", hasPheochromocytoma: true }).isAllowed, false);
	});

	it("5. All 8 patients/ components pass AST zero-sm:-height check and render md: >=44px controls", () => {
		assert.deepEqual(AST_BAD_SM_HITS, [], `Found forbidden sm: height classes: ${AST_BAD_SM_HITS.join(", ")}`);

		const navHtml = renderToStaticMarkup(<FamilyWalletNavTabs activeTab="info" setActiveTab={noop} />);
		assert.ok(navHtml.includes("min-h-[44px] md:min-h-[34px]"));

		const archiveHtml = renderToStaticMarkup(
			<ArchiveConfirmModal
				isBlacklisted={false}
				patientName="Тест"
				archiveReason=""
				setArchiveReason={noop}
				modalIsBlacklisted={false}
				setModalIsBlacklisted={noop}
				blacklistReason=""
				setBlacklistReason={noop}
				isApplying={false}
				onConfirm={noop}
				onCancel={noop}
			/>,
		);
		assert.ok(archiveHtml.includes("min-h-[44px] md:min-h-[36px]"));

		const bannerHtml = renderToStaticMarkup(<EmergencyCareAlertBanner />);
		assert.ok(bannerHtml.includes("min-h-[44px] md:min-h-[32px]"));

		const footerHtml = renderToStaticMarkup(
			<PatientCardModalFooter
				isCreateMode={false}
				creationForm={{
					fieldRequirements: DEFAULT_PATIENT_FIELD_REQUIREMENTS,
					advertisingSource: "",
					setAdvertisingSource: noop,
					showDocFields: false,
					setShowDocFields: noop,
					isEmergencyOrPrimary: false,
					setIsEmergencyOrPrimary: noop,
					isSomaticNorm: true,
					setIsSomaticNorm: noop,
					isMinorUnder14: false,
					isChild: false,
					isChildManual: false,
					setIsChildManual: noop,
					parentRole: "",
					setParentRole: noop,
					parentName: "",
					setParentName: noop,
					parentPhone: "",
					setParentPhone: noop,
					nameInputRef: { current: null },
					potentialDuplicates: [],
					duplicateConflict: null,
					validationResult: { isValid: true, errors: {}, missingRequiredLabels: [], guidanceMessage: null },
					patientCreateReady: true,
					patientCreateGuidance: null,
					quickActionReady: true,
					handlePrintBlankContract: noop,
					handleCreate: async () => {},
					handleCreateAndBook: async () => {},
					handleCreateAndOpenVisit: async () => {},
					handleCreateAsNewDuplicate: async () => {},
					handleQuickCreateKeyDown: noop,
					handleToggleAnonymous: noop,
					newPatientName: "",
					setNewPatientName: noop,
					newPatientPhone: "",
					setNewPatientPhone: noop,
					effectivePhone: "",
					effectiveBirthDate: "",
					setNewPatientBirthDate: noop,
					isPatientCreating: false,
					setSelectedPatientId: noop,
					patientAdministrativeProfileDraft: emptyPatientAdministrativeProfileDraft(),
					setPatientAdministrativeProfileDraft: noop,
				}}
				onClose={noop}
				onSave={noop}
			/>,
		);
		assert.ok(footerHtml.includes("min-h-[44px] h-11 md:min-h-[36px] md:h-9"));

		const headerHtml = renderToStaticMarkup(
			<PatientCardModalHeader
				isCreateMode={false}
				patientData={{ id: "p-1", fullName: "Тест" }}
				isChildPatient={false}
				isAnySubModalOpen={false}
				defaultMoreOpen={true}
				onSetActiveMode={noop}
				onOpenDiplomaModal={noop}
				onOpenPhotoModal={noop}
				onOpenTaxDeductionModal={noop}
				onOpenMedicalRecordStudio={noop}
				onPrintPatientCard={noop}
				onClose={noop}
			/>,
		);
		assert.ok(headerHtml.includes("h-11 md:h-9 min-h-[44px] md:min-h-0"));

		const saveBarHtml = renderToStaticMarkup(
			<PatientCardFloatingSaveBar isDirty={true} saveState="idle" onSave={noop} />,
		);
		assert.ok(saveBarHtml.includes("min-h-[44px] md:min-h-[36px] h-11 md:h-9"));

		const depositHtml = renderToStaticMarkup(
			<QuickDepositOperationsPanel personalBalance={5000} isSubmitting={false} onExecute={noop} />,
		);
		assert.ok(depositHtml.includes("min-h-[44px] md:min-h-[36px]"));

		const waHtml = renderToStaticMarkup(
			<WhatsappSendActions
				busy={false}
				cleanPhone="79990000000"
				phoneHint="+7 999 000-00-00"
				message="Привет"
				channel="whatsapp"
				onSend={noop}
				onOpenWebWhatsApp={noop}
			/>,
		);
		assert.ok(waHtml.includes("md:min-h-[32px]"));
		assert.ok(waHtml.includes("max-md:min-h-[44px]"));
		assert.equal(waHtml.includes("wa.me"), false);
		for (const tag of findButtonTags(waHtml)) {
			assert.equal(getTagClassAttr(tag).includes("max-sm:min-h-[44px]"), false);
		}
	});
});

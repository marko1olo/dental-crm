/**
 * batch398PatientsSemanticFormulaAaGeneralInfo446G.test.tsx
 *
 * Live SSR, TypeScript AST sweep, kopeck-safe summation, and 11-theme + :root WCAG 2.1 AA tests
 * for Batch 398:
 * 1. Patients directory AST sweep: zero bg|border-(emerald|rose|amber)-500/(10|15) in non-test code,
 *    zero sm:min-h-[28..32px] in generalInfo/, zero white-on-amber/emerald/rose-500/600 in formulaConstants.
 * 2. Live SSR verification across all 12 semantic-migrated modules in patients/.
 * 3. formulaConstants STAMP_OPTIONS + FormulaStampBar + FormulaHeaderBar semantic contrast & mobile 44px.
 * 4. generalInfo last 4 compact chip components aligned to md:h-7! md:min-h-[28px] matching DenteButton max-md.
 * 5. FamilyWalletTaxSection kopeck-safe computeFamilyTaxTotals (eliminates 0.1 + 0.2 float drift).
 * 6. Full 11-theme + :root WCAG 2.1 AA (>=4.5:1) proof + negative regression guards.
 *
 * NOTE: All filesystem reads stay strictly at module scope (zero readFileSync inside it()).
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { GeneratedDocument, Patient } from "@dental/shared";
import { PatientAttachmentsPanelContent } from "../components/patients/PatientAttachmentsPanel";
import {
	computeFamilyTaxTotals,
	FamilyWalletTaxSection,
} from "../components/patients/family/familyWalletModal/FamilyWalletTaxSection";
import { FormulaHeaderBar } from "../components/patients/formula/FormulaHeaderBar";
import { FormulaStampBar } from "../components/patients/formula/FormulaStampBar";
import { STAMP_OPTIONS } from "../components/patients/formula/formulaConstants";
import { PatientHeaderAllergiesAlert } from "../components/patients/headerModules/PatientHeaderAllergiesAlert";
import { MobilePatientDocumentsTab } from "../components/patients/mobileProfile/MobilePatientDocumentsTab";
import { PatientPotentialDuplicatesList } from "../components/patients/patientCreation/PatientPotentialDuplicatesList";
import { DrawerScansAndMaterialsSection } from "../components/patients/patientHistory/DrawerScansAndMaterialsSection";
import { HistoryFinancialMetrics } from "../components/patients/patientHistory/HistoryFinancialMetrics";
import type { ClinicalVisitItem } from "../components/patients/patientHistory/types";
import { PatientSearchDuplicateHint } from "../components/patients/patientSearchAutocomplete/PatientSearchDuplicateHint";
import { PatientPhotosTab } from "../components/patients/tabs/PatientPhotosTab";
import { PatientRadiologyTab } from "../components/patients/tabs/PatientRadiologyTab";
import { PatientDocumentItemCard } from "../components/patients/tabs/documents/PatientDocumentItemCard";
import { PatientSafetyBannerCompact } from "../components/patients/tabs/generalInfo/PatientSafetyBannerCompact";
import { RegistryNotesCard } from "../components/patients/tabs/generalInfo/RegistryNotesCard";
import { RepresentativeFamilyQuickPicker } from "../components/patients/tabs/generalInfo/RepresentativeFamilyQuickPicker";
import { RepresentativeRelationshipChips } from "../components/patients/tabs/generalInfo/RepresentativeRelationshipChips";
import { evaluatePatientSafetyFlags } from "../components/patients/safetyMath";
import {
	collectWcagFailures,
	contrastRatio,
	parseColor,
	parseTokensCss,
} from "./helpers/cssTokenContrast";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PATIENTS_DIR = path.join(WEB_SRC, "components/patients");
const GENERAL_INFO_DIR = path.join(PATIENTS_DIR, "tabs/generalInfo");
const PARSED_TOKENS = parseTokensCss(
	readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8"),
);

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

const SEMANTIC_500_ALPHA_RE = /\b(?:bg|border)-(?:emerald|rose|amber)-500\/(?:10|15)\b/;
const RAW_SEMANTIC_COLOR_RE =
	/\b(?:dark:)?(?:hover:)?(?:bg|text|border)-(?:emerald|rose|amber)-(?:50|100|200|300|400|500|600|700|800|900|950)(?:\/\d+)?\b/;
const SM_COMPACT_HEIGHT_RE = /\bsm:(?:min-h-\[(?:28|30|32|36)px\]|h-7\b)/;

function collectSourceFiles(dir: string): string[] {
	const results: string[] = [];
	for (const entry of readdirSync(dir)) {
		const full = path.join(dir, entry);
		const st = statSync(full);
		if (st.isDirectory()) {
			if (entry === "__tests__") continue;
			results.push(...collectSourceFiles(full));
			continue;
		}
		if ((full.endsWith(".ts") || full.endsWith(".tsx")) && !/\.test\.tsx?$/.test(full)) {
			results.push(full);
		}
	}
	return results;
}

function collectStringLiteralsFromAst(filePath: string, source: string): string[] {
	const kind = filePath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
	const sf = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true, kind);
	const out: string[] = [];
	const visit = (node: ts.Node) => {
		if (
			ts.isStringLiteral(node) ||
			ts.isNoSubstitutionTemplateLiteral(node) ||
			ts.isTemplateHead(node) ||
			ts.isTemplateMiddle(node) ||
			ts.isTemplateTail(node)
		) {
			out.push(node.text);
		}
		ts.forEachChild(node, visit);
	};
	visit(sf);
	return out;
}

// Pre-load AST strings at module scope so tests contain zero filesystem I/O.
const PATIENTS_AST_LITERALS: readonly { readonly rel: string; readonly literals: readonly string[] }[] =
	collectSourceFiles(PATIENTS_DIR).map((filePath) => ({
		rel: path.relative(PATIENTS_DIR, filePath).replace(/\\/g, "/"),
		literals: collectStringLiteralsFromAst(filePath, readFileSync(filePath, "utf8")),
	}));

const GENERAL_INFO_AST_LITERALS = PATIENTS_AST_LITERALS.filter((item) =>
	item.rel.startsWith("tabs/generalInfo/"),
);

const SAMPLE_PATIENT: Patient = {
	id: "pat-b398-1",
	organizationId: "org-b398",
	status: "active",
	fullName: "Тестов Дмитрий Сергеевич",
	phone: "+7 (900) 111-22-33",
	email: null,
	notes: null,
	gender: "male",
	birthDate: "1990-04-12",
	balanceRub: 0,
	administrativeProfile: null,
	createdAt: "2026-01-01T00:00:00.000Z",
	updatedAt: "2026-01-01T00:00:00.000Z",
};

const SAMPLE_VISIT: ClinicalVisitItem = {
	id: "vis-b398",
	date: "2026-12-30T10:00:00.000Z",
	time: "10:00",
	year: 2026,
	monthNumber: 12,
	monthNameRu: "Декабрь 2026",
	toothNumber: "16",
	diagnosisCode: "K02.1",
	diagnosisTitle: "Кариес дентина",
	doctorName: "Врач Тест",
	specialty: "therapy",
	specialtyLabelRu: "Терапия",
	amountRub: 5000,
	isPaid: true,
	paymentStatus: "paid",
	complaints: "",
	anamnesis: "",
	statusLocalis: "",
	treatmentProtocol: "",
	recommendations: "",
	isSigned: true,
	warrantyUntil: "30.12.2027",
	materialsDeducted: [{ name: "Материал", quantity: 1, unit: "шт" }],
};

const SAMPLE_DOC_DRAFT: GeneratedDocument = {
	id: "doc-b398-draft",
	patientId: SAMPLE_PATIENT.id,
	kind: "informed_consent",
	title: "Информированное добровольное согласие на стоматологическое лечение",
	status: "draft",
	signatureAttestation: { mode: "simple_electronic_signature" },
	legalSignatureClass: "pep_sms",
} satisfies Partial<GeneratedDocument> as GeneratedDocument;

const SAMPLE_DOC_ISSUED: GeneratedDocument = {
	id: "doc-b398-issued",
	patientId: SAMPLE_PATIENT.id,
	kind: "contract",
	title: "Договор на оказание услуг",
	status: "issued",
	issuedSnapshotSha256: "abcdef1234567890",
	frozenPdfSha256: "1234567890abcdef",
	cryptoSignaturePkcs7: "sig-stub",
} satisfies Partial<GeneratedDocument> as GeneratedDocument;

describe("Batch398: patients/ 500/(10|15) -> 0/0, formulaConstants AA & generalInfo 44px", () => {
	it("1. AST sweep confirms zero bg|border-(emerald|rose|amber)-500/(10|15) in patients/ and zero sm:min-h-[28..36] in generalInfo/", () => {
		const alphaHits: string[] = [];
		for (const file of PATIENTS_AST_LITERALS) {
			for (const lit of file.literals) {
				const match = SEMANTIC_500_ALPHA_RE.exec(lit);
				if (match) alphaHits.push(`${file.rel}: ${match[0]}`);
			}
		}
		assert.deepEqual(alphaHits, [], `Remaining 500/(10|15) hits:\n${alphaHits.join("\n")}`);

		const smHits: string[] = [];
		for (const file of GENERAL_INFO_AST_LITERALS) {
			for (const lit of file.literals) {
				const match = SM_COMPACT_HEIGHT_RE.exec(lit);
				if (match) smHits.push(`${file.rel}: ${match[0]}`);
			}
		}
		assert.deepEqual(smHits, [], `Remaining sm: compact height hits in generalInfo/:\n${smHits.join("\n")}`);
		assert.ok(GENERAL_INFO_DIR.endsWith(path.join("tabs", "generalInfo")));
	});

	it("2. formulaConstants STAMP_OPTIONS migrates Healthy/Caries/Pulpitis off low-contrast fills while preserving Filled & state separation", () => {
		const byState = new Map(STAMP_OPTIONS.map((opt) => [opt.state, opt.colorClass]));
		assert.equal(
			byState.get("Healthy"),
			"bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-fg)]/70",
		);
		assert.equal(
			byState.get("Caries"),
			"bg-[var(--bad-bg)] text-[var(--bad-fg)] border border-[var(--bad-fg)]/70",
		);
		assert.equal(
			byState.get("Pulpitis"),
			"bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-fg)]/70",
		);
		assert.equal(byState.get("Filled"), "bg-[var(--primary)] text-[var(--primary-fg)]");
		assert.equal(new Set(STAMP_OPTIONS.map((o) => o.colorClass)).size, STAMP_OPTIONS.length);

		for (const opt of STAMP_OPTIONS) {
			assert.equal(opt.colorClass.includes("bg-amber-600"), false);
			assert.equal(opt.colorClass.includes("bg-emerald-600"), false);
			assert.equal(opt.colorClass.includes("bg-rose-500"), false);
		}

		const stampHtml = renderToStaticMarkup(
			<FormulaStampBar
				activeStamp="Pulpitis"
				onSelectStamp={() => {}}
				onResetStamp={() => {}}
				selectedTeeth={[]}
				lastSavedTime="12:00"
			/>,
		);
		assert.ok(stampHtml.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-fg)]/70"));

		const headerHtml = renderToStaticMarkup(
			<FormulaHeaderBar
				patientAge={8}
				dentitionMode="pediatric"
				onDentitionModeChange={() => {}}
				kpuStats={{ c: 1, p: 1, u: 0, total: 2, primaryC: 2, primaryP: 1, primaryTotal: 3, isMixed: false, isPediatricOnly: true }}
				onMarkIntact={() => {}}
				onMarkWisdomMissing={() => {}}
			/>,
		);
		assert.equal(RAW_SEMANTIC_COLOR_RE.test(headerHtml), false, `FormulaHeaderBar leaked raw color: ${headerHtml}`);
		assert.ok(headerHtml.includes("bg-[var(--paper)]! border-[var(--ok-fg)]/70! text-[var(--ok-fg)]! hover:bg-[var(--ok-bg)]!"));
		assert.ok(headerHtml.includes("h-auto! min-h-[44px] md:h-7! md:min-h-[28px]"));
		assert.ok(headerHtml.includes("text-[var(--bad-fg)]"));
		assert.ok(headerHtml.includes("text-[var(--warn-fg)]"));
	});

	it("3. PatientAttachmentsPanelContent & FamilyWalletTaxSection render semantic tokens and kopeck-safe totals", () => {
		const attHtml = renderToStaticMarkup(
			<PatientAttachmentsPanelContent
				patientName="Тест"
				files={[]}
				loading={false}
				uploading={false}
				error="Нет связи с сервером."
				errorStatus={500}
				accessDenied={false}
				accessDeniedMessage={null}
				downloadingId={null}
				onOpenScanner={() => {}}
				onUploadFile={() => {}}
				onDownload={() => {}}
				onRetry={() => {}}
			/>,
		);
		assert.equal(RAW_SEMANTIC_COLOR_RE.test(attHtml), false);
		assert.ok(attHtml.includes("text-[var(--bad-fg)] bg-[var(--bad-bg)] border border-[var(--bad-line)]"));
		assert.ok(attHtml.includes("min-h-[44px] md:min-h-[32px]"));
		assert.equal(attHtml.includes("sm:min-h-[32px]"), false);

		// Float drift guard: 0.1 + 0.2 = 0.3 exact via kopeck integer sum
		const totals = computeFamilyTaxTotals([
			{ code01AmountRub: 0.1, code02AmountRub: 100.1, grandTotalRub: 100.2, estimated13PercentRefundRub: 13.03 },
			{ code01AmountRub: 0.2, code02AmountRub: 200.2, grandTotalRub: 200.4, estimated13PercentRefundRub: 26.05 },
		]);
		assert.equal(totals.totalCode01, 0.3);
		assert.equal(totals.totalCode02, 300.3);
		assert.equal(totals.totalGrand, 300.6);
		assert.equal(totals.totalRefund13, 39.08);

		const emptyTaxTotals = computeFamilyTaxTotals([]);
		assert.deepEqual(emptyTaxTotals, { totalCode01: 0, totalCode02: 0, totalGrand: 0, totalRefund13: 0 });

		const taxHtml = renderToStaticMarkup(
			<FamilyWalletTaxSection familyData={null} patientId={SAMPLE_PATIENT.id} />,
		);
		assert.equal(RAW_SEMANTIC_COLOR_RE.test(taxHtml), false);
		assert.equal(/043\/у|804н|ФФД 1\.2/.test(taxHtml), false);
		assert.equal(taxHtml.includes("0 ₽"), false, "Empty tax section must not show fake 0 ₽");
		assert.ok(taxHtml.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-fg)]/70"));
	});

	it("4. PatientHeaderAllergiesAlert, MobilePatientDocumentsTab & PatientDocumentItemCard render semantic AA tokens without truncation", () => {
		const alertHtml = renderToStaticMarkup(
			<PatientHeaderAllergiesAlert
				allergyText="Лидокаин, пенициллины, латексные перчатки"
				criticalSomaticFlags={[{ id: "pm", titleRu: "Кардиостимулятор" }]}
			/>,
		);
		assert.equal(RAW_SEMANTIC_COLOR_RE.test(alertHtml), false);
		assert.equal(alertHtml.includes("purple-500"), false);
		assert.equal(alertHtml.includes("truncate"), false, "Allergy text must not truncate with ...");
		assert.ok(alertHtml.includes("break-words"));
		assert.ok(alertHtml.includes("Аллергия / непереносимость:"));
		assert.ok(alertHtml.includes("bg-[var(--bad-bg)] border border-[var(--bad-line)] text-[var(--bad-fg)]"));
		assert.ok(alertHtml.includes("bg-[var(--violet-50)] border border-[var(--violet-200)] text-[var(--violet-700)]"));
		assert.ok(alertHtml.includes("bg-[var(--paper)] text-[var(--violet-700)] border border-[var(--violet-200)]"));

		const mobileDocsHtml = renderToStaticMarkup(
			<MobilePatientDocumentsTab patient={SAMPLE_PATIENT} onOpenTaxModal={() => {}} />,
		);
		assert.equal(RAW_SEMANTIC_COLOR_RE.test(mobileDocsHtml), false);
		assert.equal(mobileDocsHtml.includes("indigo-500"), false);
		assert.ok(mobileDocsHtml.includes("bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-fg)]/30"));
		assert.ok(mobileDocsHtml.includes("bg-[var(--info-bg)] text-[var(--info-fg)] border border-[var(--info-fg)]/30"));
		assert.ok(mobileDocsHtml.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-fg)]/30"));

		const draftDocHtml = renderToStaticMarkup(
			<PatientDocumentItemCard
				doc={SAMPLE_DOC_DRAFT}
				onAuditDoc={() => {}}
				onOpenDocHtml={() => {}}
				onDownloadPdf={() => {}}
			/>,
		);
		const issuedDocHtml = renderToStaticMarkup(
			<PatientDocumentItemCard
				doc={SAMPLE_DOC_ISSUED}
				onAuditDoc={() => {}}
				onOpenDocHtml={() => {}}
				onDownloadPdf={() => {}}
			/>,
		);
		assert.equal(RAW_SEMANTIC_COLOR_RE.test(draftDocHtml), false);
		assert.equal(RAW_SEMANTIC_COLOR_RE.test(issuedDocHtml), false);
		assert.ok(draftDocHtml.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-fg)]/70"));
		assert.ok(draftDocHtml.includes('<strong class="text-xs sm:text-sm font-bold text-[var(--ink)] break-words">'));
		assert.equal(/<strong[^>]*truncate/.test(draftDocHtml), false, "Document title must not truncate with ...");
		assert.ok(issuedDocHtml.includes("bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-fg)]/40"));
		assert.ok(issuedDocHtml.includes("bg-[var(--info-bg)] text-[var(--info-fg)] border border-[var(--info-fg)]/40"));
		assert.ok(issuedDocHtml.includes("bg-[var(--violet-50)] text-[var(--violet-700)] border border-[var(--violet-200)]"));
	});

	it("5. Duplicate hints, DrawerScansAndMaterialsSection, HistoryFinancialMetrics, Photos & Radiology tabs emit zero raw semantic colors", () => {
		const dupListHtml = renderToStaticMarkup(
			<PatientPotentialDuplicatesList
				potentialDuplicates={[
					{
						patient: SAMPLE_PATIENT,
						score: 91,
						duplicateReason: "both",
						explanation: "Совпали ФИО и телефон",
						fullNameHighlights: [{ text: "Тестов", isMatch: true }, { text: " Дмитрий", isMatch: false }],
						phoneHighlights: [{ text: "+7 (900) 111-22-33", isMatch: true }],
					},
				]}
				onSelectExistingPatient={() => {}}
			/>,
		);
		assert.equal(RAW_SEMANTIC_COLOR_RE.test(dupListHtml), false);
		assert.equal(/<span class="font-bold text-\[var\(--ink\)\][^"]*truncate/.test(dupListHtml), false, "Duplicate patient name must not truncate with ...");
		assert.ok(dupListHtml.includes('<span class="font-bold text-[var(--ink)] break-words text-xs">'));
		assert.ok(dupListHtml.includes("bg-[var(--warn-bg)] border border-[var(--warn-fg)]/70 text-[var(--warn-fg)]"));
		assert.ok(dupListHtml.includes("text-[var(--ink-2)]"));
		assert.ok(dupListHtml.includes("md:h-8 md:min-h-[30px] max-md:min-h-[44px] max-md:h-11"));

		const dupHintHtml = renderToStaticMarkup(
			<PatientSearchDuplicateHint
				potentialDuplicate={{
					patient: SAMPLE_PATIENT,
					similarity: 0.9,
					explanation: "Совпадение по телефону",
				}}
				onSelect={() => {}}
				onTriggerQuickCreate={() => {}}
			/>,
		);
		assert.equal(RAW_SEMANTIC_COLOR_RE.test(dupHintHtml), false);
		assert.ok(dupHintHtml.includes("bg-[var(--warn-bg)] border border-[var(--warn-fg)]/70"));
		assert.ok(dupHintHtml.includes("text-[var(--ink-2)]"));
		assert.equal(dupHintHtml.includes('disabled=""'), false);

		const drawerHtml = renderToStaticMarkup(<DrawerScansAndMaterialsSection visit={SAMPLE_VISIT} />);
		assert.equal(RAW_SEMANTIC_COLOR_RE.test(drawerHtml), false);
		assert.equal(drawerHtml.includes("text-purple-500"), false);
		assert.ok(drawerHtml.includes("text-[var(--violet-700)] shrink-0"));
		assert.ok(drawerHtml.includes("bg-[var(--ok-bg)] border border-[var(--ok-fg)]/40 text-[var(--ok-fg)]"));

		const pendingMetricsHtml = renderToStaticMarkup(
			<HistoryFinancialMetrics
				summary={{
					totalBilledRub: 10000,
					totalPaidRub: 6000,
					totalPendingRub: 4000,
					visitsCount: 2,
					warrantiesCount: 1,
				}}
			/>,
		);
		const zeroDebtMetricsHtml = renderToStaticMarkup(
			<HistoryFinancialMetrics
				summary={{
					totalBilledRub: 10000,
					totalPaidRub: 10000,
					totalPendingRub: 0,
					visitsCount: 2,
					warrantiesCount: 0,
				}}
			/>,
		);
		assert.equal(RAW_SEMANTIC_COLOR_RE.test(pendingMetricsHtml), false);
		assert.equal(RAW_SEMANTIC_COLOR_RE.test(zeroDebtMetricsHtml), false);
		assert.equal(pendingMetricsHtml.includes("indigo-600"), false);
		assert.ok(pendingMetricsHtml.includes("text-[var(--info-fg)]"));
		assert.ok(pendingMetricsHtml.includes("bg-[var(--ok-bg)] text-[var(--ok-fg)]"));
		assert.ok(pendingMetricsHtml.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)]"));
		assert.ok(zeroDebtMetricsHtml.includes("text-[var(--ink-2)]"));

		const photosHtml = renderToStaticMarkup(
			<PatientPhotosTab patientId={null} onOpenPhotoStudio={() => {}} />,
		);
		assert.equal(photosHtml.includes("var(--teal-soft,rgba("), false);
		assert.equal(RAW_SEMANTIC_COLOR_RE.test(photosHtml), false);

		const radioHtml = renderToStaticMarkup(
			<PatientRadiologyTab patientId={null} patientName="Тест" />,
		);
		assert.equal(RAW_SEMANTIC_COLOR_RE.test(radioHtml), false);
	});

	it("6. Last 4 generalInfo chip components enforce h-auto! min-h-[44px] md:h-7! md:min-h-[28px] and preserve B368 WCAG & aria-pressed", () => {
		const normProfile = {
			pregnancyTrimester: "none" as const,
			hasNsaidAllergy: false,
			hasPenicillinAllergy: false,
			hasLatexAllergy: false,
		};
		const riskProfile = { ...normProfile, hasPenicillinAllergy: true };

		const safetyNormHtml = renderToStaticMarkup(
			<PatientSafetyBannerCompact
				currentProfile={normProfile}
				safetyEvaluation={evaluatePatientSafetyFlags(normProfile)}
				handleApplyNormAction={() => {}}
				onToggleAllergy={() => {}}
			/>,
		);
		const safetyRiskHtml = renderToStaticMarkup(
			<PatientSafetyBannerCompact
				currentProfile={riskProfile}
				safetyEvaluation={evaluatePatientSafetyFlags(riskProfile)}
				handleApplyNormAction={() => {}}
				onToggleAllergy={() => {}}
			/>,
		);
		const registryHtml = renderToStaticMarkup(
			<RegistryNotesCard
				patient={{ serviceAlertTags: ["VIP-пациент"] }}
				onToggleServiceTag={() => {}}
			/>,
		);
		const pickerHtml = renderToStaticMarkup(
			<RepresentativeFamilyQuickPicker
				relationships={[
					{
						id: "rel-1",
						relatedPatientId: "pat-2",
						relatedPatientName: "Тестова Ольга",
						relationshipLabelRu: "Мать (законный представитель)",
						relatedPatientPhone: "+79001112233",
					},
				]}
			/>,
		);
		const repChipsHtml = renderToStaticMarkup(
			<RepresentativeRelationshipChips patient={{ representativeType: "Мать" }} />,
		);

		for (const [label, html] of [
			["PatientSafetyBannerCompact(norm)", safetyNormHtml],
			["PatientSafetyBannerCompact(risk)", safetyRiskHtml],
			["RegistryNotesCard", registryHtml],
			["RepresentativeFamilyQuickPicker", pickerHtml],
			["RepresentativeRelationshipChips", repChipsHtml],
		] as const) {
			assert.ok(html.includes("h-auto! min-h-[44px] md:h-7! md:min-h-[28px]"), `${label}: missing canonical 44px->md:28px`);
			assert.equal(html.includes("sm:min-h-[28px]"), false, `${label}: leaked sm:min-h-[28px]`);
			assert.equal(html.includes("sm:h-7"), false, `${label}: leaked sm:h-7`);
		}

		// Preserve B368 active RegistryNotesCard WCAG fix + aria-pressed
		assert.ok(registryHtml.includes("bg-[var(--warn-bg)]! hover:bg-[var(--warn-bg)]! text-[var(--warn-fg)]! border-[var(--warn-border)]!"));
		assert.ok(registryHtml.includes('aria-pressed="true"'));
		assert.ok(repChipsHtml.includes('aria-pressed="true"'));
		assert.ok(repChipsHtml.includes('aria-pressed="false"'));
		assert.ok(repChipsHtml.includes("bg-[var(--primary-strong)] text-[var(--primary-fg)]"));
	});

	it("7. All Batch398 semantic pairs satisfy WCAG 2.1 AA (>=4.5:1) across :root and all 11 themes with negative guards", () => {
		const pairs: ReadonlyArray<readonly [string, string]> = [
			["--ok-fg", "--ok-bg"],
			["--ok-fg", "--paper"],
			["--ok-fg", "--paper-soft"],
			["--warn-fg", "--warn-bg"],
			["--warn-fg", "--paper"],
			["--warn-fg", "--paper-soft"],
			["--bad-fg", "--bad-bg"],
			["--bad-fg", "--paper"],
			["--bad-fg", "--paper-soft"],
			["--info-fg", "--info-bg"],
			["--info-fg", "--paper"],
			["--info-fg", "--paper-soft"],
			["--violet-700", "--violet-50"],
			["--violet-700", "--paper"],
			["--violet-700", "--paper-soft"],
			["--ink-2", "--warn-bg"],
			["--ink-2", "--paper-soft"],
			["--muted", "--paper"],
			["--muted", "--paper-soft"],
			["--teal-text", "--teal-surface"],
			["--primary-text", "--teal-soft"],
			["--primary-fg", "--primary"],
			["--primary-fg", "--primary-strong"],
			["--success-ink", "--paper"],
			["--success-ink", "--paper-soft"],
		];

		for (const theme of ALL_THEMES) {
			const failures = collectWcagFailures(
				PARSED_TOKENS,
				theme,
				pairs,
				["--paper", "--paper-soft", "--paper-strong"],
			);
			assert.deepEqual(failures, [], `Batch398 WCAG AA failed in ${theme ?? ":root"}: ${failures.join("; ")}`);
		}

		// Negative regression proofs for legacy defects eliminated in Batch398
		assert.ok(contrastRatio(parseColor("#ffffff"), parseColor("#d97706")) < 4.5); // amber-600 3.19:1
		assert.ok(contrastRatio(parseColor("#ffffff"), parseColor("#059669")) < 4.5); // emerald-600 3.77:1
		assert.ok(contrastRatio(parseColor("#ffffff"), parseColor("#f43f5e")) < 4.5); // rose-500 3.67:1
		assert.ok(contrastRatio(parseColor("#fef3c7"), parseColor("#fefce8")) < 1.2); // warm_sand warn-bg vs paper-soft 1.08:1
		assert.ok(
			collectWcagFailures(PARSED_TOKENS, "sakura", [["--ok-fg", "--teal-surface"]], ["--paper-soft"]).length > 0,
			"Expected --ok-fg on --teal-surface over --paper-soft to fail AA in sakura (requires opaque --paper wrapper)",
		);
	});
});

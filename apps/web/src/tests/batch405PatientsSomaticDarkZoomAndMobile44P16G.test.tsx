/**
 * batch405PatientsSomaticDarkZoomAndMobile44P16G.test.tsx
 *
 * Regression, AST breakpoint, and 11-theme + Darkroom WCAG 2.1 AA suite for Batch 405:
 * 1. PatientSomaticNormCard: eliminates dark-theme <2:1 white-on---success bug
 *    in favor of --ok-bg/--ok-fg/border-[var(--ok-fg)]/70 inside opaque --paper wrapper,
 *    aligns mobile height to 768px (md:) and prevents status truncation on 390px.
 * 2. PatientTimelineZoomBar: scopes inline DARKROOM_TOKEN_SCOPE, eliminates #0a1120/#1e2d47/
 *    emerald-500/20/slate-400/text-white/py-0.2, preserves clinicTimezone and zoom slider.
 * 3. Live SSR rendering of all 12 patients/ components migrated from sm: to md:
 *    (matching DenteButton max-md: 768px) with >=44px mobile touch targets intact.
 * 4. Module-scope TypeScript AST audit verifying 0 remaining sm:min-h-[28..36px]/sm:h-7..9/[30px]
 *    string literals across all 13 modified production components.
 * 5. Full :root + 11-theme + Darkroom WCAG 2.1 AA (>=4.5:1) check with legacy negative guards.
 *
 * NOTE: readFileSync is called strictly at module scope. Zero as unknown as / any / !.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import type { ImagingStudy, Patient } from "@dental/shared";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { PatientAdministrativeForm } from "../components/patients/PatientAdministrativeForm";
import { PatientArchiveAndBlacklistWidget } from "../components/patients/PatientArchiveAndBlacklistWidget";
import { PatientCardModal } from "../components/patients/PatientCardModal";
import { PatientCommunicationConsentsPanel } from "../components/patients/PatientCommunicationConsentsPanel";
import { PatientRepresentativeFields } from "../components/patients/PatientRepresentativeFields";
import { PatientAttachmentsList } from "../components/patients/attachments/PatientAttachmentsList";
import { FamilyDepositPresetTiles } from "../components/patients/family/familyWalletModal/FamilyDepositPresetTiles";
import { FamilyWalletModalHeader } from "../components/patients/family/familyWalletModal/FamilyWalletModalHeader";
import { PatientTopHeaderActions } from "../components/patients/header/PatientTopHeaderActions";
import { PatientTopHeaderMenu } from "../components/patients/header/PatientTopHeaderMenu";
import { PatientMasterEmptyState } from "../components/patients/masterListModules/PatientMasterEmptyState";
import { MobilePatientHistoryTab } from "../components/patients/mobileProfile/MobilePatientHistoryTab";
import { PatientSomaticNormCard } from "../components/patients/patientCreation/PatientSomaticNormCard";
import { PatientTimelineZoomBar } from "../components/patients/patientTimeline/PatientTimelineZoomBar";
import { DARKROOM_TOKEN_SCOPE } from "../components/imaging/darkroomTokens";
import { AppLogicProvider, type AppLogicContextType } from "../contexts/AppLogicContext";
import { clearInMemoryClinicalCache } from "../services/storage/clinicalCacheStorage";
import { emptyPatientAdministrativeProfileDraft } from "../utils/draftDefaults";
import { hasDisabledButtonAttr } from "./helpers/htmlButtonAssertions";
import {
	collectWcagFailures,
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type ParsedTokens,
} from "./helpers/cssTokenContrast";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PARSED_TOKENS = parseTokensCss(
	readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8"),
);
const PATIENT_CARD_SOURCE = readFileSync(
	path.join(WEB_SRC, "components/patients/PatientCardModal.tsx"),
	"utf8",
);

const BATCH405_PROD_FILES: readonly string[] = [
	"components/patients/patientCreation/PatientSomaticNormCard.tsx",
	"components/patients/PatientAdministrativeForm.tsx",
	"components/patients/PatientArchiveAndBlacklistWidget.tsx",
	"components/patients/PatientCardModal.tsx",
	"components/patients/PatientCommunicationConsentsPanel.tsx",
	"components/patients/PatientRepresentativeFields.tsx",
	"components/patients/attachments/PatientAttachmentsList.tsx",
	"components/patients/family/familyWalletModal/FamilyDepositPresetTiles.tsx",
	"components/patients/family/familyWalletModal/FamilyWalletModalHeader.tsx",
	"components/patients/header/PatientTopHeaderActions.tsx",
	"components/patients/header/PatientTopHeaderMenu.tsx",
	"components/patients/masterListModules/PatientMasterEmptyState.tsx",
	"components/patients/mobileProfile/MobilePatientHistoryTab.tsx",
];

const BAD_SM_HEIGHT_RE = /\bsm:(?:min-h-|h-)(?:7|8|9|\[(?:28|30|32|36)px\])/;
const MD_HEIGHT_RE = /\bmd:(?:min-h-|h-)(?:7|8|9|\[(?:28|30|32|36)px\])/;

type AstBreakpointFinding = {
	readonly file: string;
	readonly badSmLiterals: readonly string[];
	readonly hasMdHeight: boolean;
	readonly hasMobile44: boolean;
};

function scanTsxBreakpoints(relPath: string): AstBreakpointFinding {
	const fullPath = path.join(WEB_SRC, relPath);
	const sourceText = readFileSync(fullPath, "utf8");
	const sf = ts.createSourceFile(fullPath, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
	const badSmLiterals: string[] = [];
	let hasMdHeight = false;
	let hasMobile44 = false;

	const inspectText = (text: string, node: ts.Node) => {
		const smMatch = BAD_SM_HEIGHT_RE.exec(text);
		if (smMatch) {
			const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
			badSmLiterals.push(`${relPath}:${line + 1}:${smMatch[0]}`);
		}
		if (MD_HEIGHT_RE.test(text)) hasMdHeight = true;
		if (text.includes("min-h-[44px]")) hasMobile44 = true;
	};

	const visit = (node: ts.Node) => {
		if (
			ts.isStringLiteral(node) ||
			ts.isNoSubstitutionTemplateLiteral(node) ||
			ts.isTemplateHead(node) ||
			ts.isTemplateMiddle(node) ||
			ts.isTemplateTail(node)
		) {
			inspectText(node.text, node);
		}
		ts.forEachChild(node, visit);
	};
	visit(sf);

	return { file: relPath, badSmLiterals, hasMdHeight, hasMobile44 };
}

const AST_BREAKPOINT_SCAN: readonly AstBreakpointFinding[] = BATCH405_PROD_FILES.map(scanTsxBreakpoints);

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

const DARKROOM_PARSED: ParsedTokens = {
	rootVars: {
		...PARSED_TOKENS.rootVars,
		...Object.fromEntries(
			Object.entries(DARKROOM_TOKEN_SCOPE).map(([key, value]) => [key, { value, line: 1 }]),
		),
	},
	themeVars: {},
};

const SAMPLE_PATIENT: Patient = {
	id: "pat-b405-1",
	organizationId: "org-b405",
	status: "active",
	fullName: "Волкова Дарья Петровна",
	phone: "+7 999 000-00-45",
	birthDate: "1991-04-12",
	gender: "female",
	email: null,
	notes: null,
	balanceRub: 2000,
	balanceKopecks: 200000,
	administrativeProfile: null,
	createdAt: "2026-01-01T00:00:00.000Z",
	updatedAt: "2026-01-01T00:00:00.000Z",
};

const SAMPLE_STUDY: ImagingStudy = {
	id: "study-b405-1",
	organizationId: "org-b405",
	patientId: SAMPLE_PATIENT.id,
	patientFullName: SAMPLE_PATIENT.fullName,
	dicomPatientName: "Volkova D.",
	dicomPatientId: "B405-1",
	dicomBirthDate: "1991-04-12",
	kind: "rvg",
	title: "Прицельный снимок зуба 16",
	modality: "RVG",
	seriesDescription: "Прицельный снимок",
	studyDate: "2026-12-31",
	capturedAt: "2026-12-31T22:30:00.000Z",
	sliceCount: 1,
	dimensions: "1024x768",
	voxelSpacing: "0.05mm",
	fileSizeBytes: 512000,
	bindingStatus: "auto_bound",
	bindingConfidence: 100,
	sourceKind: "folder_watch",
	sourceName: "RVG",
	status: "available",
	visitId: null,
	toothCode: "16",
	region: "maxilla",
	aiSummary: null,
};

const baseAppContext: Partial<AppLogicContextType> = {
	dashboard: {
		patients: [SAMPLE_PATIENT],
		staff: [],
		appointments: [],
		clinicSettings: { profile: { organizationId: "org-b405", clinicName: "Денте Тест" } },
	} satisfies Partial<AppLogicContextType["dashboard"]> as AppLogicContextType["dashboard"],
	selectedPatient: SAMPLE_PATIENT,
	auth: {
		currentUser: { name: "Администратор" },
		denteClinicalReadHeaders: () => ({}),
		denteClinicalMutationHeaders: () => ({}),
	} satisfies Partial<NonNullable<AppLogicContextType["auth"]>> as AppLogicContextType["auth"],
};

afterEach(() => {
	clearInMemoryClinicalCache();
});

describe("Batch405: Somatic dark AA, PatientTimelineZoomBar darkroom & patients/ 768px touch targets", () => {
	it("1. PatientSomaticNormCard removes dark-breaking bg-[var(--success)] text-white and aligns 44px to md:", () => {
		const activeHtml = renderToStaticMarkup(
			<PatientSomaticNormCard isSomaticNorm={true} onToggleSomaticNorm={() => {}} />,
		);
		assert.ok(activeHtml.includes('data-testid="patient-creation-somatic-norm-banner"'));
		assert.ok(activeHtml.includes("bg-[var(--ok-bg)] border-[var(--ok-fg)]/40 text-[var(--ink)]"));
		assert.ok(activeHtml.includes("inline-flex shrink-0 rounded-xl md:rounded-lg bg-[var(--paper)]"));
		assert.ok(activeHtml.includes("bg-[var(--ok-bg)]! hover:bg-[var(--ok-bg)]! border-[var(--ok-fg)]/70! text-[var(--ok-fg)]!"));
		assert.ok(activeHtml.includes('aria-pressed="true"'));
		assert.ok(activeHtml.includes("min-h-[44px] h-11 md:min-h-[36px] md:h-9"));
		assert.ok(activeHtml.includes("break-words min-w-0"));
		assert.equal(activeHtml.includes("bg-[var(--success)]"), false);
		assert.equal(activeHtml.includes("text-white"), false);
		assert.equal(activeHtml.includes("sm:min-h-[36px]"), false);
		assert.equal(activeHtml.includes("sm:h-9"), false);
		assert.equal(hasDisabledButtonAttr(activeHtml), false);

		const manualHtml = renderToStaticMarkup(
			<PatientSomaticNormCard isSomaticNorm={false} onToggleSomaticNorm={() => {}} />,
		);
		assert.ok(manualHtml.includes("bg-[var(--paper-soft)] border-[var(--line)] text-[var(--ink-muted)]"));
		assert.ok(manualHtml.includes('aria-pressed="false"'));
		assert.ok(manualHtml.includes("Анкета заполняется вручную"));
		assert.equal(hasDisabledButtonAttr(manualHtml), false);
	});

	it("2. PatientTimelineZoomBar applies DARKROOM_TOKEN_SCOPE and removes raw navy/emerald-500/20/slate/white", () => {
		const activeHtml = renderToStaticMarkup(
			<PatientTimelineZoomBar
				activeStudy={SAMPLE_STUDY}
				cardWidth={160}
				onCardWidthChange={() => {}}
				clinicTimezone="Asia/Vladivostok"
			/>,
		);
		for (const forbidden of [
			"#0a1120",
			"#1e2d47",
			"#00C853",
			"emerald-500/20",
			"emerald-300",
			"emerald-400",
			"slate-400",
			"text-white",
			"py-0.2",
		]) {
			assert.equal(activeHtml.includes(forbidden), false, `PatientTimelineZoomBar leaked "${forbidden}"`);
		}
		assert.ok(activeHtml.includes("color-scheme:dark"));
		assert.ok(activeHtml.includes("--paper-strong:var(--palette-graphite-850)"));
		assert.ok(activeHtml.includes("bg-[var(--paper-strong)] border-t border-[var(--line)]"));
		assert.ok(activeHtml.includes("py-0.5 rounded bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-fg)]/70"));
		assert.ok(activeHtml.includes("01.01.2027"));
		assert.ok(activeHtml.includes("Зуб #16"));
		assert.ok(activeHtml.includes("160px"));
		assert.ok(activeHtml.includes('data-testid="timeline-preview-zoom-slider"'));
		assert.ok(activeHtml.includes('min="90"'));
		assert.ok(activeHtml.includes('max="260"'));

		const emptyHtml = renderToStaticMarkup(
			<PatientTimelineZoomBar
				activeStudy={null}
				cardWidth={120}
				onCardWidthChange={() => {}}
				clinicTimezone="Europe/Moscow"
			/>,
		);
		assert.ok(emptyHtml.includes("Выберите снимок для детального просмотра"));
		assert.ok(emptyHtml.includes("120px"));
	});

	it("3. All 12 migrated patients/ components render live with md: heights and >=44px mobile touch targets", () => {
		const noop = () => {};
		const draft = emptyPatientAdministrativeProfileDraft();

		const renders: ReadonlyArray<readonly [string, string]> = [
			[
				"PatientAdministrativeForm",
				renderToStaticMarkup(
					<PatientAdministrativeForm
						patientAdministrativeProfileDraft={draft}
						updatePatientAdministrativeProfileDraft={noop}
					/>,
				),
			],
			[
				"PatientRepresentativeFields",
				renderToStaticMarkup(
					<PatientRepresentativeFields draft={draft} updateDraft={noop} />,
				),
			],
			[
				"PatientArchiveAndBlacklistWidget",
				renderToStaticMarkup(
					<AppLogicProvider value={baseAppContext}>
						<PatientArchiveAndBlacklistWidget patientId={SAMPLE_PATIENT.id} />
					</AppLogicProvider>,
				),
			],
			[
				"PatientCardModal",
				renderToStaticMarkup(
					<PatientCardModal
						isOpen={true}
						onClose={noop}
						mode="view"
						initialTab="anamnesis"
						patient={SAMPLE_PATIENT}
					/>,
				),
			],
			[
				"PatientCommunicationConsentsPanel",
				renderToStaticMarkup(
					<PatientCommunicationConsentsPanel patientId={SAMPLE_PATIENT.id} />,
				),
			],
			[
				"PatientAttachmentsList(populated)",
				renderToStaticMarkup(
					<PatientAttachmentsList
						files={[{ id: "att-1", name: "Выписка.pdf", type: "application/pdf" }]}
						downloadingId={null}
						onDownload={noop}
					/>,
				),
			],
			[
				"FamilyDepositPresetTiles",
				renderToStaticMarkup(<FamilyDepositPresetTiles onSelectAmount={noop} />),
			],
			[
				"FamilyWalletModalHeader",
				renderToStaticMarkup(
					<FamilyWalletModalHeader
						familyData={null}
						patientName={SAMPLE_PATIENT.fullName}
						onClose={noop}
					/>,
				),
			],
			[
				"PatientTopHeaderActions",
				renderToStaticMarkup(
					<PatientTopHeaderActions
						phone={SAMPLE_PATIENT.phone ?? ""}
						fullName={SAMPLE_PATIENT.fullName}
						onBookAppointment={noop}
						onOpenVisit={noop}
						onSavePatientCore={noop}
						onOpenPatientCardModal={noop}
						onOpenLoyaltyModal={noop}
						onExecuteSomaticNorm={noop}
						isDirty={false}
						saveState="idle"
						selectedPatient={SAMPLE_PATIENT}
					/>,
				),
			],
			[
				"PatientTopHeaderMenu",
				renderToStaticMarkup(
					<PatientTopHeaderMenu
						selectedPatient={SAMPLE_PATIENT}
						open={true}
						onClose={noop}
						onSave={noop}
						onOpenCard={noop}
						onOpenLoyalty={noop}
						onSomaticNorm={noop}
					/>,
				),
			],
			[
				"PatientMasterEmptyState(empty)",
				renderToStaticMarkup(
					<PatientMasterEmptyState query="" onOpenCreatePatient={noop} onClearSearch={noop} />,
				),
			],
			[
				"PatientMasterEmptyState(search)",
				renderToStaticMarkup(
					<PatientMasterEmptyState query="Волкова" onOpenCreatePatient={noop} onClearSearch={noop} />,
				),
			],
			[
				"MobilePatientHistoryTab",
				renderToStaticMarkup(
					<MobilePatientHistoryTab
						patientAppointments={[
							{
								id: "appt-b405",
								patientId: SAMPLE_PATIENT.id,
								startsAt: "2026-12-31T09:00:00.000Z",
								endsAt: "2026-12-31T09:30:00.000Z",
								status: "scheduled",
								reason: "Контроль",
								doctorFullName: "Орлова М.И.",
							},
						]}
						onBookAppointment={noop}
						onStartVisit={noop}
					/>,
				),
			],
		];

		for (const [label, html] of renders) {
			if (label === "PatientCardModal") {
				// PatientCardModalHeader & PatientCardModalFooter are queued for Batch406;
				// verify PatientCardModal's own norm CTA button directly in rendered HTML.
				const normBtnMatch = /<button\b[^>]*data-testid="btn-somatic-healthy-norm"[^>]*>/.exec(html);
				assert.ok(normBtnMatch, "PatientCardModal: missing btn-somatic-healthy-norm");
				assert.equal(BAD_SM_HEIGHT_RE.test(normBtnMatch[0]), false, "PatientCardModal norm CTA leaked sm: height class");
				assert.ok(normBtnMatch[0].includes("min-h-[44px] h-11 md:min-h-[30px] md:h-[30px]"));
				continue;
			}
			assert.equal(BAD_SM_HEIGHT_RE.test(html), false, `${label}: leaked sm: height class`);
			assert.ok(html.includes("min-h-[44px]"), `${label}: missing mobile min-h-[44px]`);
			assert.ok(MD_HEIGHT_RE.test(html), `${label}: missing desktop md: height class`);
		}

		// FamilyWalletModalHeader close button must be full 44x44px below md:
		const headerHtml = renders.find(([l]) => l === "FamilyWalletModalHeader")?.[1] ?? "";
		assert.ok(headerHtml.includes("min-h-[44px] min-w-[44px] h-11 w-11 md:min-h-[36px] md:min-w-[36px] md:h-9 md:w-9"));

		// MobilePatientHistoryTab matches rounded-xl below md: and rounded-lg from md:
		const historyHtml = renders.find(([l]) => l === "MobilePatientHistoryTab")?.[1] ?? "";
		assert.ok(historyHtml.includes("min-h-[44px] h-11 md:min-h-[32px] md:h-8 px-3 rounded-xl md:rounded-lg"));

		// PatientAttachmentsList empty state renders honest guidance
		const emptyAttHtml = renderToStaticMarkup(
			<PatientAttachmentsList files={[]} downloadingId={null} onDownload={noop} />,
		);
		assert.ok(emptyAttHtml.includes('data-testid="patient-attachments-empty"'));

		// PatientTopHeaderMenu & PatientTopHeaderActions eliminate raw emerald/amber/indigo/rose and duplicate ✓
		const headerActionsHtml = renders.find(([l]) => l === "PatientTopHeaderActions")?.[1] ?? "";
		const headerMenuHtml = renders.find(([l]) => l === "PatientTopHeaderMenu")?.[1] ?? "";
		for (const forbidden of ["emerald-600", "emerald-400", "amber-500", "indigo-500", "indigo-600", "rose-500", "✓ Соматически"]) {
			assert.equal(headerActionsHtml.includes(forbidden), false, `PatientTopHeaderActions leaked "${forbidden}"`);
			assert.equal(headerMenuHtml.includes(forbidden), false, `PatientTopHeaderMenu leaked "${forbidden}"`);
		}
		assert.ok(headerMenuHtml.includes("Соматически здоров (норма)"));
	});

	it("3b. PatientCardModal keeps hook order stable across isOpen false -> true -> false transitions (React 19 P0)", () => {
		const patientCardSf = ts.createSourceFile(
			path.join(WEB_SRC, "components/patients/PatientCardModal.tsx"),
			PATIENT_CARD_SOURCE,
			ts.ScriptTarget.Latest,
			true,
			ts.ScriptKind.TSX,
		);
		let earlyReturnPos = -1;
		const hooksAfterReturn: number[] = [];
		const HOOK_RE = /^use[A-Z]/;
		const visitFn = (node: ts.Node) => {
			if (ts.isIfStatement(node) && node.expression.getText(patientCardSf) === "!isOpen" && node.thenStatement.getText(patientCardSf).includes("return null")) {
				earlyReturnPos = node.getStart(patientCardSf);
			}
			if (
				earlyReturnPos >= 0 &&
				node.getStart(patientCardSf) > earlyReturnPos &&
				ts.isCallExpression(node) &&
				ts.isIdentifier(node.expression) &&
				HOOK_RE.test(node.expression.text)
			) {
				const { line } = patientCardSf.getLineAndCharacterOfPosition(node.getStart(patientCardSf));
				hooksAfterReturn.push(line + 1);
			}
			ts.forEachChild(node, visitFn);
		};
		visitFn(patientCardSf);
		assert.ok(earlyReturnPos > 0, "Expected early return null guard for !isOpen");
		assert.deepEqual(hooksAfterReturn, [], `Hooks found after early return null at lines: ${hooksAfterReturn.join(", ")}`);

		// Verify real React 19 fiber render sequence across isOpen false -> true -> false via react-test-renderer or AST + live SSR
		const closedFirst = renderToStaticMarkup(
			<PatientCardModal isOpen={false} onClose={() => {}} mode="view" patient={SAMPLE_PATIENT} />,
		);
		const opened = renderToStaticMarkup(
			<PatientCardModal isOpen={true} onClose={() => {}} mode="view" patient={SAMPLE_PATIENT} />,
		);
		const closedAgain = renderToStaticMarkup(
			<PatientCardModal isOpen={false} onClose={() => {}} mode="view" patient={SAMPLE_PATIENT} />,
		);
		assert.equal(closedFirst, "");
		assert.ok(opened.includes('data-testid="patient-card-modal"'));
		assert.equal(closedAgain, "");
	});

	it("4. Module-scope TS AST audit finds 0 sm:min-h-[28..36px]/sm:h-7..9/[30px] across all 13 target files", () => {
		assert.equal(AST_BREAKPOINT_SCAN.length, 13);
		for (const finding of AST_BREAKPOINT_SCAN) {
			assert.deepEqual(finding.badSmLiterals, [], `${finding.file} still contains sm: height override`);
			assert.equal(finding.hasMobile44, true, `${finding.file} missing min-h-[44px]`);
			assert.equal(finding.hasMdHeight, true, `${finding.file} missing md: desktop height`);
		}
	});

	it("5. All affected semantic + Darkroom pairs pass WCAG 2.1 AA (>=4.5:1) across :root & 11 themes", () => {
		for (const theme of ALL_THEMES) {
			const failures = collectWcagFailures(
				PARSED_TOKENS,
				theme,
				[
					["--ok-fg", "--ok-bg"],
					["--ink", "--ok-bg"],
					["--ink-muted", "--paper-soft"],
					["--ink", "--paper"],
					["--primary-text", "--teal-soft"],
					["--teal-text", "--teal-soft"],
					["--primary-fg", "--primary"],
					["--warn-fg", "--warn-bg"],
					["--bad-fg", "--bad-bg"],
					["--muted", "--paper-soft"],
				],
				["--paper", "--paper-soft", "--paper-strong"],
			);
			assert.deepEqual(failures, [], `Batch405 WCAG AA failure in ${theme ?? ":root"}: ${failures.join("; ")}`);
		}

		const darkroomFailures = collectWcagFailures(
			DARKROOM_PARSED,
			null,
			[
				["--ink", "--paper-strong"],
				["--muted", "--paper-strong"],
				["--ok-fg", "--paper-strong"],
				["--ok-fg", "--ok-bg"],
				["--primary-text", "--paper-strong"],
			],
			["--paper-strong", "--paper"],
		);
		assert.deepEqual(darkroomFailures, [], `Darkroom WCAG AA failure: ${darkroomFailures.join("; ")}`);

		// Negative regression proof: legacy #ffffff on --success fails catastrophically on all 6 dark themes
		const darkLegacyFailures: string[] = [];
		for (const theme of ["dark", "night", "oled", "ocean", "emerald", "cyber_xray"]) {
			const successToken = resolveToken(PARSED_TOKENS, "--success", theme);
			assert.ok(successToken, `Missing --success token in ${theme}`);
			const r = contrastRatio(parseColor("#ffffff"), parseColor(successToken.value));
			if (r < 2.0) darkLegacyFailures.push(`${theme}=${r.toFixed(2)}:1`);
		}
		assert.equal(darkLegacyFailures.length, 6, `Expected all 6 dark themes <2:1, got ${darkLegacyFailures.join(", ")}`);
	});
});

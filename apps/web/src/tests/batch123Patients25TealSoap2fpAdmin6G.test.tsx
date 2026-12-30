/**
 * batch123Patients25TealSoap2fpAdmin6G.test.tsx
 *
 * PostCSS AST, 11-theme + OLED WCAG 2.1 AA, live SSR, mobile HIG touch target,
 * clean Russian SOAP labels, and ROLE_REGISTRY.admin.labelRu SSOT verification for Batch123:
 * 1. Parses `styles/layers/01-tokens.css` via PostCSS AST and evaluates WCAG 2.1 AA (>= 4.5:1)
 *    across all 11 themes (`light`, `dark`, `night`, `oled`, `calm_teal`, `contrast`, `sakura`,
 *    `ocean`, `emerald`, `cyber_xray`, `warm_sand`) × 5 solid backdrops and alpha-composited tints
 *    plus permanent darkroom `#000000` with `--palette-teal-300`.
 * 2. Live SSR (`renderToStaticMarkup`) of all 24 migrated `patients/` components plus direct
 *    execution of `STAMP_OPTIONS` and `getModalityColor("stl")`: zero raw `teal-*` Tailwind
 *    utilities, zero bare `text-[var(--primary)]` / `bg-[var(--primary)]/8..20`, zero gradient
 *    residue on tax summary card, tabular sans `.dente-money` on amounts, and >=44px mobile targets.
 * 3. `DrawerSoapSection` & `TimelineSoapGrid` render clean Russian clinical labels without
 *    `(Subjective)`, `(Status Localis)`, `(Assessment & Plan)` and use semantic icon tokens.
 * 4. `StudioCuratorAssignmentTab` and `formatConfigAuditSnapshotMarkdown` use
 *    `ROLE_REGISTRY.admin.labelRu` (`"Администратор клиники"`), never `"Администратор системы"`.
 * 5. Negative contrast guards prove legacy `#0d9488` white-text fill and light `--teal-text` on
 *    permanent `#000000` darkroom canvas fail WCAG 2.1 AA.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	ROLE_REGISTRY,
	formatConfigAuditSnapshotMarkdown,
	type ConfigAuditSnapshot,
	type Dashboard,
	type GeneratedDocument,
	type ImagingStudy,
	type Patient,
} from "@dental/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import postcss from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PatientAdministrativeForm } from "../components/patients/PatientAdministrativeForm";
import { PatientRepresentativeFields } from "../components/patients/PatientRepresentativeFields";
import { PatientPassportCollapsible } from "../components/patients/details/PatientPassportCollapsible";
import { FamilyDepositTopupSection } from "../components/patients/family/familyWalletModal/FamilyDepositTopupSection";
import { FamilyMemberRowItem } from "../components/patients/family/familyWalletModal/FamilyMemberRowItem";
import { FamilyWalletHistoryRow } from "../components/patients/family/familyWalletModal/FamilyWalletHistoryRow";
import {
	FamilyWalletTaxSection,
	FamilyWalletTaxSummaryCard,
	getAvailableTaxYearsInClinicTz,
} from "../components/patients/family/familyWalletModal/FamilyWalletTaxSection";
import { FormulaHeaderBar } from "../components/patients/formula/FormulaHeaderBar";
import { FormulaStampBar } from "../components/patients/formula/FormulaStampBar";
import { STAMP_OPTIONS } from "../components/patients/formula/formulaConstants";
import { PatientHeaderActionsMenu } from "../components/patients/headerModules/PatientHeaderActionsMenu";
import { PatientRowContextMenu } from "../components/patients/masterListModules/PatientRowContextMenu";
import { MobilePatientDocumentsTab } from "../components/patients/mobileProfile/MobilePatientDocumentsTab";
import { MobilePatientFamilySection } from "../components/patients/mobileProfile/MobilePatientFamilySection";
import { MobilePatientHistoryTab } from "../components/patients/mobileProfile/MobilePatientHistoryTab";
import { MobilePatientPlansTab } from "../components/patients/mobileProfile/MobilePatientPlansTab";
import { PatientChildRepresentativeSection } from "../components/patients/patientCreation/PatientChildRepresentativeSection";
import { DrawerSoapSection } from "../components/patients/patientHistory/DrawerSoapSection";
import { TimelineSoapGrid } from "../components/patients/patientHistory/TimelineSoapGrid";
import type { ClinicalVisitItem } from "../components/patients/patientHistory/types";
import { PatientTimelineCardActions } from "../components/patients/patientTimeline/PatientTimelineCardActions";
import { PatientTimelineThumbnail } from "../components/patients/patientTimeline/PatientTimelineThumbnail";
import { getModalityColor } from "../components/patients/patientTimeline/types";
import type { PatientAdministrativeProfileDraft } from "../components/patients/patientsViewModules";
import { PatientDocumentsTab } from "../components/patients/tabs/PatientDocumentsTab";
import { PatientReclamationsHistoryTab } from "../components/patients/tabs/PatientReclamationsHistoryTab";
import { PatientDocumentItemCard } from "../components/patients/tabs/documents/PatientDocumentItemCard";
import { DepositOperationsHistoryPanel } from "../components/patients/tabs/finance/DepositOperationsHistoryPanel";
import { TreatmentPlansSavedListSelector } from "../components/patients/tabs/treatmentPlans/TreatmentPlansSavedListSelector";
import {
	buildCuratorStaffOptions,
	formatCuratorRoleLabel,
} from "../components/treatment-plans/studioTabs/StudioCuratorAssignmentTab";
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

const RAW_TEAL_TW_RE =
	/\b(?:text|bg|border|ring|from|to|via|divide|placeholder|outline|decoration|accent|caret|fill|stroke)-teal-\d{2,3}\b/;
const BARE_ACCENT_TW_RE =
	/(?:^|[\s"'`:])(?:[a-z0-9-]+:)*(?:text-\[var\(--(?:primary|teal)(?:,[^\]\s]+)?\)\]|bg-\[var\(--(?:primary|teal)(?:,[^\]\s]+)?\)\]\/(?:5|8|10|12|15|20|25)(?=\s|["'`]|$))/;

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

const SAMPLE_PATIENT: Patient = {
	id: "01945000-0000-7000-8000-000000000123",
	fullName: "Тестова Анна Сергеевна",
	phone: "+79990001122",
	birthDate: "1992-05-14",
	email: null,
	notes: null,
};

const SAMPLE_DRAFT: PatientAdministrativeProfileDraft = {
	identityDocument: "",
	registrationAddress: "",
	taxpayerInn: "",
	snils: "",
	legalRepresentativeFullName: "",
	legalRepresentativeRelationship: "Мать",
	legalRepresentativeIdentityDocument: "",
	legalRepresentativePhone: "",
	preferredDocumentRecipient: "",
	dataProcessingBasisNote: "",
	preferredVisitWeekdays: [],
	preferredVisitTimeStart: "",
	preferredVisitTimeEnd: "",
};

const SAMPLE_VISIT: ClinicalVisitItem = {
	id: "b123-visit-1",
	date: "2026-12-30T10:00:00.000Z",
	time: "10:00",
	year: 2026,
	monthNumber: 12,
	monthNameRu: "Декабрь 2026",
	toothNumber: "36",
	diagnosisCode: "K02.1",
	diagnosisTitle: "Кариес дентина",
	doctorName: "Д-р Орлова М.И.",
	specialty: "therapy",
	specialtyLabelRu: "Терапия",
	amountRub: 6500,
	isPaid: true,
	paymentStatus: "paid",
	complaints: "Боль от сладкого",
	anamnesis: "Симптомы 1 неделю",
	statusLocalis: "Кариозная полость на 36",
	treatmentProtocol: "Препарирование и реставрация",
	recommendations: "Контрольный осмотр через 6 месяцев",
	isSigned: true,
};

const SAMPLE_STUDY: ImagingStudy = {
	id: "01945000-0000-7000-8000-000000000222",
	patientId: SAMPLE_PATIENT.id,
	title: "3D-скан верхней челюсти",
	modality: "stl",
	studyDate: "2026-12-30T09:00:00.000Z",
	toothCode: "16",
} as ImagingStudy;

const SAMPLE_DOC: GeneratedDocument = {
	id: "01945000-0000-7000-8000-000000000333",
	patientId: SAMPLE_PATIENT.id,
	kind: "informed_consent",
	title: "Информированное согласие",
	status: "draft",
	signatureAttestation: { mode: "simple_electronic_signature" },
} as GeneratedDocument;

const SAMPLE_DASHBOARD: Dashboard = {
	patients: [SAMPLE_PATIENT],
	appointments: [],
	treatmentPlanScenarios: [
		{
			id: "b123-plan-1",
			patientId: SAMPLE_PATIENT.id,
			title: "Комплексное лечение",
			status: "approved",
			totalCostRub: 45000,
		},
	],
	clinicSettings: {
		chairs: [],
		staff: [],
		profile: { mode: "solo_doctor", timezone: "Europe/Moscow" },
	},
} as Dashboard;

const SAMPLE_AUDIT_SNAPSHOT: ConfigAuditSnapshot = {
	batchId: "01945000-0000-7000-8000-000000000444",
	targetScope: "org",
	targetClinicId: null,
	targetBranchName: null,
	sourceOrganizationName: "Клиника Альфа",
	sourceBranchName: null,
	actorUserId: null,
	actorDisplayName: null,
	appliedAt: "2026-12-30T08:00:00.000Z",
	appliedCount: 1,
	roleMatrixUpdated: false,
	revertedAt: null,
	revertBatchId: null,
	reason: null,
	summaryLineRu: "Применение конфигурации организации (1 изм.): Тема: Светлая → Тёмная",
	added: [],
	changed: [
		{
			key: "theme",
			titleRu: "Тема",
			section: "appearance",
			subsection: "theme",
			riskLevel: "safe",
			beforeValue: "light",
			afterValue: "dark",
			beforeTextRu: "Светлая",
			afterTextRu: "Тёмная",
		},
	],
	skippedProtectedCount: 0,
};

describe("Batch123 — Patients 25 Teal Tokens, Clean Russian SOAP, 2FP DrawerHeader & Admin SSOT (6G)", () => {
	it("1. PostCSS AST + cssTokenContrast verify semantic tokens >= 4.5:1 across all 11 themes + OLED & darkroom", () => {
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
			["--warn-fg", "--warn-bg"],
			["--info-fg", "--info-bg"],
			["--ok-fg", "--ok-bg"],
		];

		const failures: string[] = [];
		for (const theme of ALL_11_THEMES) {
			failures.push(...collectWcagFailures(parsed, theme, pairs, SOLID_BACKDROPS));
			for (const fgTok of ["--teal-text", "--primary-text"] as const) {
				const fg = parseColor(resolveAstToken(parsed, fgTok, theme));
				for (const backdropTok of SOLID_BACKDROPS) {
					const bg = parseColor(resolveAstToken(parsed, backdropTok, theme));
					const directRatio = contrastRatio(fg, bg);
					if (directRatio < 4.5) {
						failures.push(`${theme}: ${fgTok} on ${backdropTok} = ${directRatio.toFixed(2)}:1`);
					}
					for (const tintTok of ["--teal-soft", "--teal-surface"] as const) {
						const tint = parseColor(resolveAstToken(parsed, tintTok, theme));
						const composited = tint[3] < 1 ? alphaOver(tint, bg) : tint;
						const tintRatio = contrastRatio(fg, composited);
						if (tintRatio < 4.5) {
							failures.push(`${theme}: ${fgTok} on ${tintTok} over ${backdropTok} = ${tintRatio.toFixed(2)}:1`);
						}
					}
				}
			}
			// Ensure border/ring tokens resolve cleanly without cycles
			assert.ok(resolveAstToken(parsed, "--teal-border", theme).length > 0);
			assert.ok(resolveAstToken(parsed, "--teal-ring", theme).length > 0);
		}

		// Permanent darkroom (#000000) contrast check for --palette-teal-300
		const black = parseColor("#000000");
		const paletteTeal300 = parseColor(resolveAstToken(parsed, "--palette-teal-300", "light"));
		assert.ok(
			contrastRatio(paletteTeal300, black) >= 4.5,
			"--palette-teal-300 must maintain >= 4.5:1 on #000000 darkroom",
		);
		assert.deepEqual(failures, [], `WCAG AA failures:\n${failures.join("\n")}`);
	});

	it("2. All 24 active patients/ components + formulaConstants + patientTimeline/types emit zero raw teal-* and use semantic tokens", () => {
		const noop = () => {};
		const queryClient = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});

		const rendered: ReadonlyArray<readonly [string, string, readonly string[]]> = [
			[
				"PatientAdministrativeForm",
				renderToStaticMarkup(
					React.createElement(PatientAdministrativeForm, {
						patientAdministrativeProfileDraft: SAMPLE_DRAFT,
						updatePatientAdministrativeProfileDraft: noop,
					}),
				),
				["var(--teal-text)", "var(--warn-fg)"],
			],
			[
				"PatientRepresentativeFields",
				renderToStaticMarkup(
					React.createElement(PatientRepresentativeFields, {
						draft: SAMPLE_DRAFT,
						updateDraft: noop,
					}),
				),
				["var(--teal-soft)", "var(--teal-text)", "var(--teal-border)"],
			],
			[
				"PatientPassportCollapsible",
				renderToStaticMarkup(
					React.createElement(PatientPassportCollapsible, {
						patientAdministrativeProfileDraft: SAMPLE_DRAFT,
						updatePatientAdministrativeProfileDraft: noop,
						weekdayOptions: [],
						savePatientAdministrativeProfile: noop,
						patientAdministrativeProfileSaveState: "idle",
						patientAdministrativeSaveGuidance: null,
						patientAdministrativeSaveGuidanceId: "guid-1",
						patientAdministrativeProfileValidationMessage: null,
					}),
				),
				["var(--teal-text)"],
			],
			[
				"FamilyDepositTopupSection",
				renderToStaticMarkup(
					React.createElement(FamilyDepositTopupSection, {
						topupAmount: "5000",
						setTopupAmount: noop,
						topupPayerId: SAMPLE_PATIENT.id,
						setTopupPayerId: noop,
						topupMethod: "card",
						setTopupMethod: noop,
						topupComment: "",
						setTopupComment: noop,
						membersList: [],
						submitting: false,
						topupAmountInputId: "topup-amt",
						onSubmitTopup: noop,
					}),
				),
				["var(--teal-surface)", "var(--teal-border)", "var(--teal-text)", "Пополнить счёт семьи"],
			],
			[
				"FamilyDepositTopupSection(submitting)",
				renderToStaticMarkup(
					React.createElement(FamilyDepositTopupSection, {
						topupAmount: "5000",
						setTopupAmount: noop,
						topupPayerId: SAMPLE_PATIENT.id,
						setTopupPayerId: noop,
						topupMethod: "card",
						setTopupMethod: noop,
						topupComment: "",
						setTopupComment: noop,
						membersList: [],
						submitting: true,
						topupAmountInputId: "topup-amt",
						onSubmitTopup: noop,
					}),
				),
				["Пополняю…"],
			],
			[
				"FamilyMemberRowItem",
				renderToStaticMarkup(
					React.createElement(FamilyMemberRowItem, {
						member: { id: "m1", fullName: "Тестова Анна", roleRu: "Мать", personalBalanceRub: 2000 },
						isCurrent: true,
						isHead: true,
						canSpend: true,
						onTogglePermission: noop,
					}),
				),
				["var(--teal-soft)", "var(--teal-text)"],
			],
			[
				"FamilyWalletHistoryRow",
				renderToStaticMarkup(
					React.createElement(FamilyWalletHistoryRow, {
						tx: {
							id: "tx-1",
							operationType: "topup",
							amountRub: 5000,
							date: "30.12.2026",
							payerName: "Тестова Анна",
						},
					}),
				),
				["var(--teal-soft)", "var(--teal-text)"],
			],
			[
				"FamilyWalletTaxSection",
				renderToStaticMarkup(
					React.createElement(FamilyWalletTaxSection, {
						familyData: null,
						patientId: SAMPLE_PATIENT.id,
					}),
				),
				["var(--teal-soft)", "var(--teal-text)"],
			],
			[
				"FamilyWalletTaxSummaryCard",
				renderToStaticMarkup(
					React.createElement(FamilyWalletTaxSummaryCard, {
						selectedYear: 2026,
						totalGrand: 50000,
						totalCode01: 30000,
						totalCode02: 20000,
						totalRefund13: 6500,
					}),
				),
				["var(--teal-surface)", "var(--teal-border)", "dente-money font-sans tabular-nums"],
			],
			[
				"FormulaHeaderBar(adult)",
				renderToStaticMarkup(
					React.createElement(FormulaHeaderBar, {
						patientAge: 34,
						dentitionMode: "adult",
						onDentitionModeChange: noop,
						kpuStats: { c: 1, p: 2, u: 0, total: 3, isMixed: false, isPediatricOnly: false },
						onMarkIntact: noop,
						onMarkWisdomMissing: noop,
					}),
				),
				["var(--teal-surface)", "var(--teal-text)"],
			],
			[
				"FormulaHeaderBar(pediatric)",
				renderToStaticMarkup(
					React.createElement(FormulaHeaderBar, {
						patientAge: 6,
						dentitionMode: "pediatric",
						onDentitionModeChange: noop,
						kpuStats: { c: 1, p: 1, u: 0, total: 2, primaryC: 1, primaryP: 1, primaryTotal: 2, isMixed: false, isPediatricOnly: true },
						onMarkIntact: noop,
						onMarkWisdomMissing: noop,
					}),
				),
				["var(--teal-surface)", "var(--teal-text)"],
			],
			[
				"FormulaStampBar",
				renderToStaticMarkup(
					React.createElement(FormulaStampBar, {
						activeStamp: "Filled",
						onSelectStamp: noop,
						onResetStamp: noop,
						selectedTeeth: [16, 26],
						lastSavedTime: "10:15",
					}),
				),
				["bg-[var(--primary)]", "text-[var(--primary-fg)]", "var(--teal-surface)", "var(--teal-text)"],
			],
			[
				"PatientHeaderActionsMenu",
				renderToStaticMarkup(
					React.createElement(PatientHeaderActionsMenu, {
						resolvedPatient: SAMPLE_PATIENT,
						fullName: SAMPLE_PATIENT.fullName,
						phone: SAMPLE_PATIENT.phone ?? "",
						onOpenFamilyWallet: noop,
						onClose: noop,
					}),
				),
				["var(--teal-text)"],
			],
			[
				"PatientRowContextMenu",
				renderToStaticMarkup(
					React.createElement(PatientRowContextMenu, {
						patient: SAMPLE_PATIENT,
						onClose: noop,
						onSelectPatient: noop,
						onOpenVisit: noop,
						onBookAppointment: noop,
						onOpenPatientCard: noop,
					}),
				),
				["var(--teal-text)"],
			],
			[
				"MobilePatientDocumentsTab",
				renderToStaticMarkup(
					React.createElement(MobilePatientDocumentsTab, {
						patient: SAMPLE_PATIENT,
						onOpenTaxModal: noop,
					}),
				),
				["var(--teal-surface)", "var(--teal-text)", "min-h-[64px]"],
			],
			[
				"MobilePatientFamilySection",
				renderToStaticMarkup(
					React.createElement(MobilePatientFamilySection, {
						patient: SAMPLE_PATIENT,
						balanceRub: 1500,
						money: (n) => `${n} ₽`,
						onSelectPatient: noop,
						onOpenFamilyTaxCertificate: noop,
					}),
				),
				["var(--primary-text)", "max-md:min-h-[44px]"],
			],
			[
				"MobilePatientHistoryTab",
				renderToStaticMarkup(
					React.createElement(MobilePatientHistoryTab, {
						patientAppointments: [
							{
								id: "appt-1",
								patientId: SAMPLE_PATIENT.id,
								startsAt: "2026-12-30T09:00:00.000Z",
								endsAt: "2026-12-30T09:30:00.000Z",
								status: "in_treatment",
								reason: "Осмотр",
								doctorFullName: "Д-р Орлова М.И.",
							},
						],
						onBookAppointment: noop,
						onStartVisit: noop,
					}),
				),
				["var(--teal-soft)", "var(--teal-text)", "var(--teal-border)", "min-h-[44px]"],
			],
			[
				"MobilePatientPlansTab",
				renderToStaticMarkup(
					React.createElement(MobilePatientPlansTab, {
						patient: SAMPLE_PATIENT,
						dashboard: SAMPLE_DASHBOARD,
						money: (n) => `${n} ₽`,
					}),
				),
				["dente-money font-sans tabular-nums", "var(--teal-text)", "min-h-[44px]"],
			],
			[
				"PatientChildRepresentativeSection",
				renderToStaticMarkup(
					React.createElement(PatientChildRepresentativeSection, {
						parentRole: "Мама",
						onParentRoleChange: noop,
						parentName: "",
						onParentNameChange: noop,
						parentPhone: "",
						onParentPhoneChange: noop,
						onCopyChildPhone: noop,
						hasEffectivePhone: true,
					}),
				),
				["var(--teal-surface)", "var(--teal-border)", "var(--teal-ring)", "max-md:min-h-[44px]"],
			],
			[
				"PatientTimelineCardActions",
				renderToStaticMarkup(
					React.createElement(PatientTimelineCardActions, {
						study: SAMPLE_STUDY,
						isCbct: false,
						is3DScan: true,
						onOpenScan3d: noop,
					}),
				),
				["text-current"],
			],
			[
				"PatientTimelineThumbnail",
				renderToStaticMarkup(
					React.createElement(PatientTimelineThumbnail, {
						imgSrc: null,
						formattedDate: "30.12.2026",
						cardWidth: 160,
						is3DScan: true,
						isCbct: false,
						badge: getModalityColor("stl"),
						toothCode: "16",
						isSelected: false,
					}),
				),
				["var(--palette-teal-300)"],
			],
			[
				"PatientDocumentsTab",
				renderToStaticMarkup(
					React.createElement(
						QueryClientProvider,
						{ client: queryClient },
						React.createElement(PatientDocumentsTab, { patient: SAMPLE_PATIENT }),
					),
				),
				["var(--teal-surface)", "var(--teal-text)"],
			],
			[
				"PatientReclamationsHistoryTab",
				renderToStaticMarkup(
					React.createElement(PatientReclamationsHistoryTab, {
						patientId: null,
						patientName: SAMPLE_PATIENT.fullName,
					}),
				),
				["var(--teal-text)", "var(--teal-border)"],
			],
			[
				"PatientDocumentItemCard",
				renderToStaticMarkup(
					React.createElement(PatientDocumentItemCard, {
						doc: SAMPLE_DOC,
						onAuditDoc: noop,
						onOpenDocHtml: noop,
						onDownloadPdf: noop,
					}),
				),
				["var(--teal-surface)", "var(--teal-text)", "var(--teal-border)"],
			],
			[
				"DepositOperationsHistoryPanel",
				renderToStaticMarkup(
					React.createElement(DepositOperationsHistoryPanel, {
						operationsLog: [],
						patientId: SAMPLE_PATIENT.id,
						onOpenTaxCertificate: noop,
					}),
				),
				["var(--teal-border)", "var(--teal-surface)", "var(--teal-text)"],
			],
			[
				"TreatmentPlansSavedListSelector",
				renderToStaticMarkup(
					React.createElement(TreatmentPlansSavedListSelector, {
						loadedPlans: [
							{ id: "p1", patientId: SAMPLE_PATIENT.id, name: "План А", status: "Active", totalPrice: 12000 },
							{ id: "p2", patientId: SAMPLE_PATIENT.id, name: "План Б", status: "Draft", totalPrice: 8000 },
						],
						selectedPlanId: "p1",
						onSelectPlan: noop,
						onNewPlan: noop,
					}),
				),
				["var(--teal-soft)", "var(--teal-text)", "var(--teal-border)", "var(--teal-ring)"],
			],
		];

		for (const [name, html, expectedTokens] of rendered) {
			assert.equal(RAW_TEAL_TW_RE.test(html), false, `${name} leaked raw teal-* class`);
			assert.equal(BARE_ACCENT_TW_RE.test(html), false, `${name} leaked bare primary/teal text or alpha tint`);
			assert.equal(html.includes("from-teal-"), false, `${name} leaked legacy teal gradient`);
			for (const expected of expectedTokens) {
				assert.equal(html.includes(expected), true, `${name} missing expected token/text: ${expected}`);
			}
		}

		// Verify formulaConstants SSOT directly
		const filledStamp = STAMP_OPTIONS.find((opt) => opt.state === "Filled");
		assert.equal(filledStamp?.colorClass, "bg-[var(--primary)] text-[var(--primary-fg)]");
		for (const opt of STAMP_OPTIONS) {
			assert.equal(RAW_TEAL_TW_RE.test(opt.colorClass), false, `STAMP_OPTIONS.${opt.state} leaked teal-*`);
		}

		// Verify patientTimeline/types.ts returns semantic darkroom palette token
		const stlBadge = getModalityColor("stl");
		assert.equal(stlBadge.text, "var(--palette-teal-300)");
		assert.equal(RAW_TEAL_TW_RE.test(stlBadge.text), false);

		// Sanity-check exported helper from FamilyWalletTaxSection
		const taxYears = getAvailableTaxYearsInClinicTz("Europe/Moscow", "2026-12-30T10:00:00.000Z");
		assert.deepEqual(taxYears, [2026, 2025, 2024]);
	});

	it("3. DrawerSoapSection & TimelineSoapGrid render clean Russian labels and semantic icon colors", () => {
		const drawerHtml = renderToStaticMarkup(
			React.createElement(DrawerSoapSection, { visit: SAMPLE_VISIT }),
		);
		const gridHtml = renderToStaticMarkup(
			React.createElement(TimelineSoapGrid, {
				visit: { ...SAMPLE_VISIT, treatmentProtocol: "" },
			}),
		);

		for (const [name, html] of [
			["DrawerSoapSection", drawerHtml],
			["TimelineSoapGrid", gridHtml],
		] as const) {
			assert.equal(html.includes("(Subjective)"), false, `${name} leaked (Subjective)`);
			assert.equal(html.includes("(Status Localis)"), false, `${name} leaked (Status Localis)`);
			assert.equal(html.includes("(Assessment &amp; Plan)"), false, `${name} leaked (Assessment & Plan)`);
			assert.equal(html.includes("(Assessment & Plan)"), false, `${name} leaked (Assessment & Plan)`);
			assert.equal(html.includes("Жалобы"), true);
			assert.equal(html.includes("Объективно"), true);
			assert.equal(html.includes("Лечение и манипуляции"), true);
			assert.equal(html.includes("var(--warn-fg)"), true);
			assert.equal(html.includes("var(--teal-text)"), true);
			assert.equal(html.includes("var(--primary-text)"), true);
			assert.equal(html.includes("var(--ok-fg)"), true);
			assert.equal(html.includes("clinical-diary-card"), true);
			assert.equal(html.includes("clinical-diary-body"), true);
			assert.equal(html.includes("clinical-soap-"), false);
			assert.equal(html.includes("text-amber-500"), false);
			assert.equal(html.includes("text-indigo-500"), false);
			assert.equal(html.includes("text-emerald-500"), false);
		}
		assert.equal(drawerHtml.includes("var(--info-fg)"), true);
		assert.equal(drawerHtml.includes("text-blue-500"), false);
		assert.equal(gridHtml.includes("Проведён плановый осмотр."), true);
		assert.equal(gridHtml.includes("Проведено плановый осмотр."), false);
	});

	it("4. StudioCuratorAssignmentTab & configAuditSnapshot use ROLE_REGISTRY.admin.labelRu SSOT", () => {
		assert.equal(formatCuratorRoleLabel("admin"), ROLE_REGISTRY.admin.labelRu);
		assert.equal(formatCuratorRoleLabel("admin"), "Администратор клиники");
		assert.notEqual(formatCuratorRoleLabel("admin"), "Администратор системы");

		const options = buildCuratorStaffOptions([
			{ id: "admin-1", fullName: "Иванов И.И.", role: "admin" },
		]);
		assert.equal(options[1]?.label, "Иванов И.И. (Администратор клиники)");

		const markdownDefaultActor = formatConfigAuditSnapshotMarkdown(SAMPLE_AUDIT_SNAPSHOT);
		assert.equal(markdownDefaultActor.includes("Администратор клиники"), true);
		assert.equal(markdownDefaultActor.includes("Администратор системы"), false);

		const markdownExplicitActor = formatConfigAuditSnapshotMarkdown({
			...SAMPLE_AUDIT_SNAPSHOT,
			actorDisplayName: "Петрова Ольга",
		});
		assert.equal(markdownExplicitActor.includes("Петрова Ольга"), true);
		assert.equal(markdownExplicitActor.includes("Администратор системы"), false);
	});

	it("5. Negative guards prove legacy #0d9488 white text, light --teal-text on darkroom #000000, and raw teal-* regex catch regressions", () => {
		const parsed = parseTokensViaPostCss(TOKENS_CSS);
		const white = parseColor("#ffffff");
		const black = parseColor("#000000");
		const legacyTeal600 = parseColor("#0d9488");
		assert.ok(contrastRatio(white, legacyTeal600) < 4.5, "White on #0d9488 must fail WCAG AA");

		const lightTealText = parseColor(resolveAstToken(parsed, "--teal-text", "light"));
		assert.ok(
			contrastRatio(lightTealText, black) < 4.5,
			"Light --teal-text on #000000 darkroom must fail WCAG AA (justifies --palette-teal-300)",
		);

		assert.equal(RAW_TEAL_TW_RE.test('class="text-teal-600"'), true);
		assert.equal(RAW_TEAL_TW_RE.test('class="bg-teal-500/10"'), true);
		assert.equal(RAW_TEAL_TW_RE.test('class="text-[var(--palette-teal-300)]"'), false);
		assert.equal(BARE_ACCENT_TW_RE.test('class="text-[var(--primary)]"'), true);
		assert.equal(BARE_ACCENT_TW_RE.test('class="bg-[var(--primary)]/10"'), true);
		assert.equal(BARE_ACCENT_TW_RE.test('class="text-[var(--primary-text)]"'), false);
	});
});

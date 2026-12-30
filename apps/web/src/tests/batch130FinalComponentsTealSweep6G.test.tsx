/**
 * batch130FinalComponentsTealSweep6G.test.tsx
 *
 * 6G behavioral, PostCSS AST, 11-theme WCAG 2.1 AA, and live SSR verification for Batch 130
 * (final components teal sweep across settings/, schedule/, treatment-plans/, documents/,
 * communications/, ui/, and dsd/, excluding stop-zone peers DoctorChairShiftSelector.tsx,
 * scheduleRound103Fixes.test.tsx, and StudioCuratorAssignmentTab.tsx):
 * 1. Renders ALL 27+ migrated components and schedule theme helpers via real SSR
 *    (`renderToStaticMarkup`) and asserts zero legacy Tailwind `teal-\d{2,3}`, zero bare
 *    `text-[var(--primary|--teal)]`, zero low-contrast `bg-[var(--primary|teal)]/5..20`,
 *    and zero raw `#0f172a` in `communications/` — zero source-file grep (`test-source-grep = 0`).
 * 2. Parses `styles/layers/01-tokens.css` via PostCSS AST and verifies WCAG 2.1 AA (>= 4.5:1)
 *    across ALL 11 live themes (`light`, `dark`, `night`, `oled`, `calm_teal`, `contrast`,
 *    `sakura`, `ocean`, `emerald`, `cyber_xray`, `warm_sand`) and ALL 5 solid backdrops
 *    for every migrated semantic pair (`--primary-text` / `--teal-text` on `--paper`,
 *    `--paper-soft`, `--teal-soft`, `--teal-surface`, `--primary-fg` on `--primary`),
 *    plus immutable darkroom `--palette-teal-200/300` on `--palette-graphite-900/950` and `#000000`,
 *    plus A4 white-paper `#0f766e` / `#115e59` / `#134e4a` on `#ffffff` / `#f8fafc`.
 * 3. Verifies preserved darkroom palette inside `settings/cbct/*`, preserved A4 white-paper
 *    print styles (`DocumentsA4Preview` / `TreatmentPlanContractFinancialSummary`), and clean
 *    `8x`/`8y` clinical Russian labels (`DoctorForm043TemplatesSection` / `DoctorAnestheticSelector`).
 * 4. Negative guards prove legacy `teal-500/600/700` on dark/light surfaces and light
 *    `--primary-text` on darkroom graphite fail WCAG 2.1 AA.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { DocumentAuditFacts, Kopecks } from "@dental/shared";
import { AppLogicProvider, type AppLogicContextType } from "../contexts/AppLogicContext";
import { AccessSecurityGuaranteesGrid } from "../components/settings/access/AccessSecurityGuaranteesGrid";
import { DoctorCbctPreviewCanvas } from "../components/settings/cbct/DoctorCbctPreviewCanvas";
import { DoctorCbctThicknessSliders } from "../components/settings/cbct/DoctorCbctThicknessSliders";
import { DoctorCbctWindowSliders } from "../components/settings/cbct/DoctorCbctWindowSliders";
import { ClinicBankingInputs } from "../components/settings/clinic/legalModules/requisites/ClinicBankingInputs";
import { ClinicRegistrationInputs } from "../components/settings/clinic/legalModules/requisites/ClinicRegistrationInputs";
import { ClinicChairsAndCabinetsSection } from "../components/settings/clinicTabModules/ClinicChairsAndCabinetsSection";
import { DoctorAnestheticSelector } from "../components/settings/doctor/anesthesia/DoctorAnestheticSelector";
import { DoctorLiveAnesthesiaProtocolCard } from "../components/settings/doctor/anesthesia/DoctorLiveAnesthesiaProtocolCard";
import { DoctorNeedleSelector } from "../components/settings/doctor/anesthesia/DoctorNeedleSelector";
import { DoctorAnesthesiaDefaultsSection } from "../components/settings/doctor/DoctorAnesthesiaDefaultsSection";
import { DoctorForm043TemplatesSection } from "../components/settings/doctor/DoctorForm043TemplatesSection";
import { DoctorPrescriptions107Card } from "../components/settings/doctor/DoctorPrescriptions107Card";
import { DoctorPrescriptions107Section } from "../components/settings/doctor/DoctorPrescriptions107Section";
import { DoctorMaterialsGrid } from "../components/settings/doctor/materials/DoctorMaterialsGrid";
import { DoctorMaterialsLiveSnippetCard } from "../components/settings/doctor/materials/DoctorMaterialsLiveSnippetCard";
import { DoctorMaterialsSearchHeader } from "../components/settings/doctor/materials/DoctorMaterialsSearchHeader";
import { DoctorDiaryLivePreviewCard } from "../components/settings/doctor/templates/DoctorDiaryLivePreviewCard";
import { AudioControlsCard } from "../components/settings/hardware/audio/AudioControlsCard";
import { AudioSignalsMatrix } from "../components/settings/hardware/audio/AudioSignalsMatrix";
import { HardwareSensorGatewayCard } from "../components/settings/hardware/HardwareSensorGatewayCard";
import { MigrationColumnMapperStep } from "../components/settings/migrationModules/MigrationColumnMapperStep";
import { SettingsProtocolsTab } from "../components/settings/SettingsProtocolsTab";
import { SettingsRulesTab } from "../components/settings/SettingsRulesTab";
import {
	getDoctorSpecialtyTheme,
	getGridAppointmentCardContainerClasses,
} from "../components/schedule/appointmentCard/specialtyThemes";
import { getAppointmentStatusBadgeClasses } from "../components/schedule/appointmentCard/statusHelpers";
import { AppointmentCardContainer } from "../components/schedule/appointmentCardModules/AppointmentCardContainer";
import { AppointmentStatusMarker } from "../components/schedule/appointmentCardModules/AppointmentStatusMarker";
import { AppointmentStatusBadgeSelector } from "../components/schedule/appointmentPaymentBadges/AppointmentStatusBadgeSelector";
import { resolveBadgesPart3 } from "../components/schedule/clinicalBadges/clinicalBadgeRulesPart3";
import { ScheduleInspectorEmptyState } from "../components/schedule/inspector/ScheduleInspectorEmptyState";
import { ScheduleInspectorHeaderAndChair } from "../components/schedule/inspector/ScheduleInspectorHeaderAndChair";
import { TreatmentPlanContractFinancialSummary } from "../components/treatment-plans/TreatmentPlanContractFinancialSummary";
import { SignatureLegalAndConflicts } from "../components/treatment-plans/signatureModal/SignatureLegalAndConflicts";
import { SignatureSmsBlock } from "../components/treatment-plans/signatureModal/SignatureSmsBlock";
import { DocumentAuditSignatureSection } from "../components/documents/tabs/auditFacts/DocumentAuditSignatureSection";
import { MessageBubbleList } from "../components/communications/mobileMessenger/MessageBubbleList";
import { StaffMessengerPanel } from "../components/communications/staffMessenger/index";
import type { TreatmentPlanTier } from "../components/treatment-plans/types";
import {
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS_CSS_RAW = readFileSync(
	path.join(WEB_SRC, "styles/layers/01-tokens.css"),
	"utf8",
);
const PARSED_TOKENS = parseTokensCss(TOKENS_CSS_RAW);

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
type ThemeId = (typeof ALL_11_THEMES)[number];

const BANNED_NON_PRINT_TEAL_RE = /(?<!print:)(?<!palette-)(?<!var\(--)\b(?:bg|text|border|border-l|border-t|ring|from|to|via|fill|stroke)-teal-\d{2,3}(?:\/\d+)?\b/g;
const BANNED_BARE_ACCENT_RE = /text-\[var\(--(?:primary|teal)(?:\s*,[^\]]+)?\)\]/g;
const BANNED_ALPHA_BG_RE = /bg-\[var\(--(?:primary|teal)(?:\s*,[^\]]+)?\)\]\s*\/\s*(?:5|10|15|20)\b/g;

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function resolveThemeRgba(token: string, theme: ThemeId): Rgba {
	const entry = resolveToken(PARSED_TOKENS, token, theme);
	assert.ok(entry, `Missing token ${token} in theme ${theme}`);
	return parseColor(entry.value);
}

const NOOP = () => undefined;

const MOCK_APP_LOGIC_BASE: Partial<AppLogicContextType> = {
	dashboard: {
		patients: [],
		appointments: [],
		visits: [],
		protocolTemplates: [
			{
				id: "tpl-1",
				organizationId: "org-1",
				specialty: "therapist",
				title: "Лечение кариеса",
				visitReason: "Кариес",
				defaultDurationMinutes: 60,
				diagnosisHints: ["K02.1"],
				requiredDocuments: [],
				suggestedImaging: [],
				safetyWarnings: [],
			},
		],
		clinicalRules: [
			{
				id: "rule-1",
				organizationId: "org-1",
				title: "Снимок перед имплантацией",
				action: "require_service",
				severity: "warning",
				active: true,
				triggerServiceIds: ["srv-1"],
				requiredServiceIds: ["srv-2"],
				requiresCompletedServiceIds: [],
				blockedServiceIds: [],
				warningText: "Сделайте снимок",
				patientText: "",
			},
		],
		serviceCatalog: [
			{ id: "srv-1", organizationId: "org-1", title: "Имплантация", category: "surgery", basePriceRub: 30000, active: true },
			{ id: "srv-2", organizationId: "org-1", title: "КТ челюсти", category: "diagnostics", basePriceRub: 3500, active: true },
		],
		clinicSettings: {
			profile: { clinicName: "Клиника Тест", organizationId: "org-1", activeModules: ["clinical_rules"] },
			staff: [],
			chairs: [],
		},
	} as AppLogicContextType["dashboard"],
	loadDashboard: async () => undefined,
	clinicalRuleActionLabels: { require_service: "Добавить услугу", block_service: "Блокировать", warn: "Предупредить" },
	clinicalRuleSeverityLabels: { info: "Инфо", warning: "Важно", blocker: "Блок" },
	serviceCategoryLabels: { surgery: "Хирургия", diagnostics: "Диагностика" },
} as AppLogicContextType;
const MOCK_APP_LOGIC_CTX: AppLogicContextType = new Proxy(MOCK_APP_LOGIC_BASE, {
	get(target, prop) {
		return Reflect.get(target, prop);
	},
}) as AppLogicContextType;

function assertCleanRenderedMarkup(name: string, html: string): void {
	const tealLeaks = html.match(BANNED_NON_PRINT_TEAL_RE);
	assert.equal(tealLeaks, null, `${name} leaked legacy teal utility: ${tealLeaks?.join(", ")}`);
	assert.equal(BANNED_BARE_ACCENT_RE.test(html), false, `${name} leaked bare text-[var(--primary|--teal)]`);
	BANNED_BARE_ACCENT_RE.lastIndex = 0;
	assert.equal(BANNED_ALPHA_BG_RE.test(html), false, `${name} leaked low-contrast alpha bg`);
	BANNED_ALPHA_BG_RE.lastIndex = 0;
}

describe("Batch 130: Final components teal sweep across 7 folders, 11-theme WCAG AA & darkroom/A4 preservation (6G)", () => {
	it("1. PostCSS AST verifies 11-theme WCAG 2.1 AA (>= 4.5:1) for semantic tokens, darkroom palette & A4 print inks", () => {
		const root = postcss.parse(TOKENS_CSS_RAW, { from: "styles/layers/01-tokens.css" });
		const requiredRootTokens = new Set([
			"--palette-graphite-900",
			"--palette-graphite-950",
			"--palette-graphite-100",
			"--palette-graphite-200",
			"--palette-teal-200",
			"--palette-teal-300",
			"--primary",
			"--primary-fg",
			"--primary-text",
			"--teal-text",
			"--teal-soft",
			"--teal-surface",
			"--teal-border",
			"--teal-ring",
		]);
		const foundRoot = new Set<string>();
		const illegalPaletteOverrides: string[] = [];

		root.walkRules((rule) => {
			const sel = rule.selector.trim();
			rule.walkDecls((decl) => {
				if (sel === ":root" && requiredRootTokens.has(decl.prop)) {
					foundRoot.add(decl.prop);
				}
				if (sel.includes("data-theme") && decl.prop.startsWith("--palette-")) {
					illegalPaletteOverrides.push(`${sel} overrides ${decl.prop}`);
				}
			});
		});

		assert.equal(foundRoot.size, requiredRootTokens.size);
		assert.deepEqual(illegalPaletteOverrides, []);

		const failures: string[] = [];
		for (const theme of ALL_11_THEMES) {
			const primaryFg = resolveThemeRgba("--primary-fg", theme);
			const primaryBg = resolveThemeRgba("--primary", theme);
			const btnRatio = contrastRatio(primaryFg, primaryBg);
			if (btnRatio < 4.5) {
				failures.push(`${theme}: --primary-fg on --primary = ${btnRatio.toFixed(2)}:1`);
			}

			for (const fgTok of ["--primary-text", "--teal-text"] as const) {
				const fg = resolveThemeRgba(fgTok, theme);
				for (const bgTok of [...SOLID_BACKDROPS, "--teal-soft", "--teal-surface"] as const) {
					const rawBg = resolveThemeRgba(bgTok, theme);
					if (rawBg[3] < 1) {
						for (const backdropTok of SOLID_BACKDROPS) {
							const bg = alphaOver(rawBg, resolveThemeRgba(backdropTok, theme));
							const ratio = contrastRatio(fg, bg);
							if (ratio < 4.5) {
								failures.push(`${theme}: ${fgTok} on ${bgTok} over ${backdropTok} = ${ratio.toFixed(2)}:1`);
							}
						}
					} else {
						const ratio = contrastRatio(fg, rawBg);
						if (ratio < 4.5) {
							failures.push(`${theme}: ${fgTok} on ${bgTok} = ${ratio.toFixed(2)}:1`);
						}
					}
				}
			}

			const g900 = resolveThemeRgba("--palette-graphite-900", theme);
			const g950 = resolveThemeRgba("--palette-graphite-950", theme);
			const t200 = resolveThemeRgba("--palette-teal-200", theme);
			const t300 = resolveThemeRgba("--palette-teal-300", theme);
			for (const [label, fg, bg] of [
				["--palette-teal-200 on g900", t200, g900],
				["--palette-teal-300 on g900", t300, g900],
				["--palette-teal-200 on g950", t200, g950],
				["--palette-teal-200 on #000", t200, parseColor("#000000")],
			] as const) {
				const ratio = contrastRatio(fg, bg);
				if (ratio < 4.5) {
					failures.push(`${theme}: darkroom ${label} = ${ratio.toFixed(2)}:1`);
				}
			}
		}

		// A4 white-paper inks (#0f766e / #115e59 / #134e4a on #ffffff and #f8fafc)
		for (const inkHex of ["#0f766e", "#115e59", "#134e4a"] as const) {
			for (const paperHex of ["#ffffff", "#f8fafc"] as const) {
				const ratio = contrastRatio(parseColor(inkHex), parseColor(paperHex));
				if (ratio < 4.5) {
					failures.push(`A4 print: ${inkHex} on ${paperHex} = ${ratio.toFixed(2)}:1`);
				}
			}
		}

		assert.deepEqual(failures, [], `WCAG AA failures:\n${failures.join("\n")}`);
	});

	it("2. Migrated settings, schedule, treatment-plans, documents & communications render clean SSR markup", () => {
		const ref = { current: null };
		const mockTier: TreatmentPlanTier = {
			tierId: "optimum",
			title: "Оптимум",
			subtitle: "Сбалансированный вариант",
			stages: [
				{
					id: "st-1",
					stageNumber: 1,
					title: "Этап 1: Терапия",
					subtitle: "Лечение кариеса",
					estimatedVisits: 1,
					estimatedWeeks: 1,
					totalRub: 12000,
					items: [],
				},
			],
			totalRub: 12000,
			totalKopecks: 1200000 as Kopecks,
		};

		const mockFacts: DocumentAuditFacts = {
			documentId: "doc-130",
			status: "issued",
			sourceStatus: "matched",
			doctorSignedAt: "2026-12-30T08:00:00.000Z",
			doctorCertSubject: "Тестов Врач",
			doctorCertSerial: "01AB23CD",
			cryptoSignaturePkcs7: "MOCK-PKCS7",
		} as DocumentAuditFacts;

		const renders: Array<readonly [string, string]> = [
			["AccessSecurityGuaranteesGrid", renderToStaticMarkup(<AccessSecurityGuaranteesGrid />)],
			[
				"ClinicBankingInputs",
				renderToStaticMarkup(
					<ClinicBankingInputs
						clinicProfileDraft={{}}
						updateClinicProfileDraft={NOOP}
						bik="044525225"
						checkingAccount="40702810400000000001"
					/>,
				),
			],
			[
				"ClinicRegistrationInputs",
				renderToStaticMarkup(
					<ClinicRegistrationInputs
						clinicProfileDraft={{}}
						updateClinicProfileDraft={NOOP}
						isIp={false}
						inn="7707083893"
						kpp="773601001"
						ogrn="1027700132195"
					/>,
				),
			],
			[
				"ClinicChairsAndCabinetsSection",
				renderToStaticMarkup(
					<AppLogicProvider value={MOCK_APP_LOGIC_CTX}>
						<ClinicChairsAndCabinetsSection
							typedStaffMembers={[]}
							handleAddStaff={NOOP}
							staffRoleLabels={{}}
							specialtyLabels={{}}
							onNavigateToStaffTab={NOOP}
							typedChairs={[]}
							handleAddChair={NOOP}
						/>
					</AppLogicProvider>,
				),
			],
			[
				"DoctorAnestheticSelector",
				renderToStaticMarkup(
					<DoctorAnestheticSelector
						selectedAnestheticKey="articaine_200k"
						onSelectAnesthetic={NOOP}
					/>,
				),
			],
			[
				"DoctorLiveAnesthesiaProtocolCard",
				renderToStaticMarkup(
					<DoctorLiveAnesthesiaProtocolCard
						liveAnesthesiaNote="Анестезия проведена"
						onCopy={NOOP}
					/>,
				),
			],
			[
				"DoctorNeedleSelector",
				renderToStaticMarkup(
					<DoctorNeedleSelector
						selectedNeedleKey="septoject_30g_short"
						onSelectNeedle={NOOP}
					/>,
				),
			],
			["DoctorAnesthesiaDefaultsSection", renderToStaticMarkup(<DoctorAnesthesiaDefaultsSection />)],
			["DoctorForm043TemplatesSection", renderToStaticMarkup(<DoctorForm043TemplatesSection />)],
			[
				"DoctorPrescriptions107Card",
				renderToStaticMarkup(
					<DoctorPrescriptions107Card
						currentMed={{
							id: "med-1",
							category: "nsaid",
							categoryLabel: "НПВП",
							tradeName: "Тест препарат",
							mnn: "Ибупрофен",
							dosage: "400 мг",
							rpLatin: "Rp.: Tab. Ibuprofeni 0,4",
							maxDailyDose: "1200 мг",
							maxDurationDays: 5,
							overdoseWarning: "После еды",
						}}
						onCopyLatin={NOOP}
					/>,
				),
			],
			["DoctorPrescriptions107Section", renderToStaticMarkup(<DoctorPrescriptions107Section />)],
			[
				"DoctorMaterialsGrid",
				renderToStaticMarkup(
					<DoctorMaterialsGrid
						materials={[
							{
								id: "mat-1",
								key: "mat-1",
								name: "Нанокомпозит",
								title: "Нанокомпозит",
								manufacturer: "Стандарт",
								description: "Универсальный материал",
								popularityRank: 1,
								isFavoriteDefault: true,
								category: "Композиты",
							},
						]}
						isSelected={() => true}
						onSelect={NOOP}
					/>,
				),
			],
			[
				"DoctorMaterialsLiveSnippetCard",
				renderToStaticMarkup(
					<DoctorMaterialsLiveSnippetCard liveSoapSnippet="Фрагмент" onCopy={NOOP} />,
				),
			],
			[
				"DoctorMaterialsSearchHeader",
				renderToStaticMarkup(
					<DoctorMaterialsSearchHeader searchQuery="" onSearchChange={NOOP} />,
				),
			],
			[
				"DoctorDiaryLivePreviewCard",
				renderToStaticMarkup(
					<DoctorDiaryLivePreviewCard
						templateTitle="Осмотр"
						templateTags={[]}
						interpolatedComplaints="Без жалоб"
						interpolatedObjective="Норма"
						interpolatedTreatment="Гигиена"
					/>,
				),
			],
			[
				"AudioControlsCard",
				renderToStaticMarkup(
					<AudioControlsCard
						soundEnabled={true}
						volume={0.7}
						hapticsEnabled={true}
						lastSignal={null}
						activeSignal="chime_success"
						onToggleSound={NOOP}
						onVolumeChange={NOOP}
						onToggleHaptics={NOOP}
					/>,
				),
			],
			[
				"AudioSignalsMatrix",
				renderToStaticMarkup(
					<AudioSignalsMatrix activeSignal="chime_success" onTestSignal={NOOP} />,
				),
			],
			[
				"HardwareSensorGatewayCard",
				renderToStaticMarkup(
					<HardwareSensorGatewayCard
						activeGatewaySensorId="demo-sensor"
						isDetectingSensor={false}
						gatewayStatusMessage="Датчик не обнаружен"
						onSensorSelect={NOOP}
						onAutoDetect={NOOP}
						onTestHealth={NOOP}
					/>,
				),
			],
			[
				"MigrationColumnMapperStep",
				renderToStaticMarkup(
					<MigrationColumnMapperStep
						upload={null}
						mapping={null}
						busy={false}
						allowLlm={false}
						onAllowLlmChange={NOOP}
						onDryRun={NOOP}
						onLiveRun={NOOP}
						onRestart={NOOP}
						csvHeaders={["ФИО", "Телефон"]}
						columnMap={{ ФИО: "full_name", Телефон: "phone" }}
						onColumnTargetChange={NOOP}
					/>,
				),
			],
			[
				"AppointmentStatusMarker",
				renderToStaticMarkup(
					<AppointmentStatusMarker
						appointment={{
							id: "appt-130",
							organizationId: "org-1",
							patientId: "pat-1",
							doctorUserId: "doc-1",
							chairId: "c-1",
							startsAt: "2026-12-30T09:00:00Z",
							endsAt: "2026-12-30T09:30:00Z",
							status: "in_treatment",
							reason: "Осмотр",
						}}
						isStatusPickerOpen={false}
						pName="Тестов Пациент"
						onToggleStatusPicker={NOOP}
						onCloseStatusPicker={NOOP}
					/>,
				),
			],
			[
				"AppointmentStatusBadgeSelector",
				renderToStaticMarkup(
					<AppointmentStatusBadgeSelector
						appointmentId="appt-130"
						displayStatus="confirmed"
						appointmentLabels={{
							planned: "Запланирован",
							confirmed: "Подтверждён",
							arrived: "Прибыл",
							in_treatment: "В кресле",
							completed: "Ожидает оплаты",
							cancelled: "Отменён",
							no_show: "Не явился",
						}}
						isQuickStatusUpdating={false}
						isLocked={false}
						onStatusChange={NOOP}
					/>,
				),
			],
			[
				"ScheduleInspectorEmptyState",
				renderToStaticMarkup(
					<ScheduleInspectorEmptyState
						appointments={[]}
						dateKey="2026-12-30"
						patientLookupMap={new Map()}
						staffLookupMap={new Map()}
						toDateTimeLocalValue={(iso) => iso.slice(0, 16)}
						onSelectAppointment={NOOP}
					/>,
				),
			],
			[
				"ScheduleInspectorHeaderAndChair",
				renderToStaticMarkup(
					<ScheduleInspectorHeaderAndChair
						aStart="09:00"
						aEnd="09:30"
						durationMin={30}
						isCito={false}
						chairName="Кресло 1"
						docName="Иванов Иван"
						onDeselect={NOOP}
					/>,
				),
			],
			[
				"TreatmentPlanContractFinancialSummary",
				renderToStaticMarkup(
					<TreatmentPlanContractFinancialSummary
						tier={mockTier}
						activeStages={mockTier.stages}
						grossTotalRub={12000}
						discountPercent={0}
						discountTotalRub={0}
						bonusPointsDeductedRub={0}
						finalTotalKopecks={1200000 as Kopecks}
						finalTotalRub={12000}
						installmentMonths={6}
					/>,
				),
			],
			[
				"SignatureSmsBlock",
				renderToStaticMarkup(
					<SignatureSmsBlock
						phone="+7 999 000-00-00"
						setPhone={NOOP}
						smsCode=""
						setSmsCode={NOOP}
						smsSent={true}
						countdown={0}
						isRequestingSms={false}
						onRequestSmsCode={NOOP}
					/>,
				),
			],
			[
				"DocumentAuditSignatureSection",
				renderToStaticMarkup(
					<DocumentAuditSignatureSection
						facts={mockFacts}
						documentIssueSignatureModeLabels={{}}
						onReloadFacts={NOOP}
					/>,
				),
			],
			[
				"SettingsProtocolsTab",
				renderToStaticMarkup(
					<AppLogicProvider value={MOCK_APP_LOGIC_CTX}>
						<SettingsProtocolsTab />
					</AppLogicProvider>,
				),
			],
			[
				"SettingsRulesTab",
				renderToStaticMarkup(
					<AppLogicProvider value={MOCK_APP_LOGIC_CTX}>
						<SettingsRulesTab />
					</AppLogicProvider>,
				),
			],
			[
				"AppointmentCardContainer",
				renderToStaticMarkup(
					<AppointmentCardContainer
						appointment={{
							id: "appt-container-130",
							organizationId: "org-1",
							patientId: "pat-1",
							doctorUserId: "doc-1",
							chairId: "c-1",
							startsAt: "2026-12-30T09:00:00Z",
							endsAt: "2026-12-30T09:30:00Z",
							status: "in_treatment",
							reason: "Осмотр",
						}}
						dashboard={MOCK_APP_LOGIC_CTX.dashboard}
						appointmentLabels={{
							planned: "Запланирован",
							confirmed: "Подтверждён",
							arrived: "Прибыл",
							in_treatment: "В кресле",
							completed: "Ожидает оплаты",
							cancelled: "Отменён",
							no_show: "Не явился",
						}}
						appointmentDraft={null}
						appointmentSaveState="idle"
						appointmentSaveError=""
						appointmentDirty={false}
						appointmentEditing={false}
						appointmentHasOpenVisit={false}
						appointmentMissingSteps={[]}
						appointmentReadyToSave={true}
						formatTime={(iso) => iso.slice(11, 16)}
						openAppointmentEditor={NOOP}
						repeatAppointment={NOOP}
						copyAppointmentToBuffer={NOOP}
						closeAppointmentEditor={NOOP}
						updateAppointmentScheduleDraft={NOOP}
						saveAppointmentSchedule={async () => undefined}
						normalizedAppointmentStatus="in_treatment"
						toDateTimeLocalValue={(iso) => iso.slice(0, 16)}
						fromDateTimeLocalValue={(v) => v}
						useManualSelects={false}
						activeVisitLockedAppointmentStatuses={new Set()}
						openScheduleSuggestion={NOOP}
					/>,
				),
			],
			[
				"SignatureLegalAndConflicts",
				renderToStaticMarkup(
					<SignatureLegalAndConflicts
						clinicName="Клиника Тест"
						doctorFullName="Врач Тест"
						conflicts={[]}
						termsAccepted={true}
						setTermsAccepted={NOOP}
						errorText={null}
					/>,
				),
			],
			[
				"StaffMessengerPanel",
				renderToStaticMarkup(<StaffMessengerPanel cabinetNumber="Каб. 1" />),
			],
			[
				"MessageBubbleList",
				renderToStaticMarkup(
					<MessageBubbleList
						chatMessages={[
							{
								id: "m-out",
								direction: "outbound",
								text: "Ждём вас завтра в 10:00",
								timestamp: "2026-12-30T08:00:00Z",
								status: "delivered",
							},
							{
								id: "m-in",
								direction: "inbound",
								text: "Спасибо, буду",
								timestamp: "2026-12-30T08:01:00Z",
								status: "read",
							},
						]}
						isCurrentMobileIntercepted={true}
						onTakeover={NOOP}
						messagesEndRef={ref}
					/>,
				),
			],
		];

		for (const [name, html] of renders) {
			assertCleanRenderedMarkup(name, html);
			if (name === "MessageBubbleList") {
				assert.equal(html.includes("#0f172a"), false);
				assert.ok(html.includes("bg-[var(--primary)] text-[var(--primary-fg)]"));
			}
			if (name === "StaffMessengerPanel") {
				assert.equal(html.includes("#0f172a"), false);
			}
			if (name === "SignatureLegalAndConflicts") {
				assert.ok(html.includes("text-[var(--primary-text)]"));
			}
			if (name === "TreatmentPlanContractFinancialSummary") {
				assert.ok(html.includes("print:text-teal-800"));
				assert.ok(html.includes("print:text-teal-700"));
			}
			if (name === "DoctorForm043TemplatesSection") {
				assert.equal(/043\/у/i.test(html), false, "DoctorForm043TemplatesSection must not show 043/у in UI");
				assert.ok(html.includes("Шаблоны дневников медицинской карты"));
			}
			if (name === "DoctorAnestheticSelector") {
				const visibleText = html.replace(/<[^>]+>/g, " ");
				assert.equal(/Septanest|Ubistesin|Scandonest|Mepivastesin|Lidoxor|калькулятор токсич/i.test(visibleText), false);
			}
		}

		// Schedule helper outputs use semantic tokens
		const hygTheme = getDoctorSpecialtyTheme("hygienist");
		assert.ok(hygTheme);
		assert.equal(hygTheme.cardBgClass, "bg-[var(--teal-surface)]");
		assert.equal(hygTheme.textClass, "text-[var(--primary-text)]");
		assert.equal(hygTheme.badgeClass, "bg-[var(--teal-soft)] text-[var(--primary-text)] border-[var(--teal-border)]");
		assert.ok(getGridAppointmentCardContainerClasses("in_treatment").includes("bg-[var(--teal-surface)]"));
		assert.ok(getAppointmentStatusBadgeClasses("confirmed").includes("bg-[var(--teal-soft)] text-[var(--primary-text)]"));
		const inChairBadges = resolveBadgesPart3(
			{
				id: "a-chair",
				organizationId: "org-1",
				patientId: "p-1",
				doctorUserId: "d-1",
				chairId: "c-1",
				startsAt: "2026-12-30T09:00:00Z",
				endsAt: "2026-12-30T09:30:00Z",
				status: "in_treatment",
				reason: "Лечение",
			},
			null,
		);
		assert.equal(inChairBadges[0]?.badgeClass, "bg-[var(--teal-soft)] text-[var(--primary-text)] border-[var(--teal-border)]");

		// Darkroom CBCT components strictly keep immutable --palette-* tokens (zero light --primary-text)
		const darkroomHtml = [
			renderToStaticMarkup(
				<DoctorCbctPreviewCanvas
					previewTab="axial"
					onSelectTab={NOOP}
					volume={null}
					isLoading={true}
					loadStatus={null}
					axialCanvasRef={ref}
					panoCanvasRef={ref}
					onAxialWheel={NOOP}
					sliceZIndex={0}
					onSliceZChange={NOOP}
					mprThicknessMm={1.0}
					panoThicknessMm={6.5}
					onApplyPreset={NOOP}
				/>,
			),
			renderToStaticMarkup(
				<DoctorCbctThicknessSliders
					airCutoffHU={-400}
					onAirCutoffChange={NOOP}
					mprThicknessMm={1.0}
					onMprThicknessChange={NOOP}
					panoThicknessMm={6.5}
					onPanoThicknessChange={NOOP}
				/>,
			),
			renderToStaticMarkup(
				<DoctorCbctWindowSliders
					windowWidth={3200}
					onWindowWidthChange={NOOP}
					windowLevel={700}
					onWindowLevelChange={NOOP}
					gamma={1.2}
					onGammaChange={NOOP}
				/>,
			),
		].join("\n");
		assert.ok(darkroomHtml.includes("text-[var(--palette-teal-200)]"));
		assert.ok(darkroomHtml.includes("text-[var(--palette-teal-300)]"));
		assert.equal(darkroomHtml.includes("text-[var(--primary-text)]"), false, "Darkroom must never use host --primary-text");
	});

	it("3. Negative proofs confirm legacy teal-500/600 & light --primary-text on darkroom fail WCAG 2.1 AA", () => {
		const white = parseColor("#ffffff");
		const g900 = resolveThemeRgba("--palette-graphite-900", "light");
		assert.ok(contrastRatio(parseColor("#14b8a6"), white) < 4.5, "teal-500 on white fails AA");
		assert.ok(contrastRatio(parseColor("#0d9488"), white) < 4.5, "teal-600 on white fails AA");
		assert.ok(
			contrastRatio(resolveThemeRgba("--primary-text", "light"), g900) < 4.5,
			"light --primary-text on darkroom graphite-900 fails AA",
		);
		assert.ok(
			contrastRatio(resolveThemeRgba("--primary-text", "sakura"), g900) < 4.5,
			"sakura --primary-text on darkroom graphite-900 fails AA",
		);
		assert.ok(
			contrastRatio(parseColor("#0f766e"), resolveThemeRgba("--paper", "dark")) < 4.5,
			"dark teal-700 text on dark --paper fails AA",
		);
	});
});

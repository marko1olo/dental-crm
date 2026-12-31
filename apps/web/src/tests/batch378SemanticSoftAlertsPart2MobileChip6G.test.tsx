/**
 * batch378SemanticSoftAlertsPart2MobileChip6G.test.tsx
 *
 * Live SSR, cache-backed state, and 11-theme WCAG 2.1 AA regression tests for Batch 378:
 * 1. DoctorClinicalNotesCard: mobile chip height h-auto! min-h-[44px] md:h-7! md:min-h-[28px]
 *    aligned with DenteButton max-md: (768px) breakpoint, disabled propagation.
 * 2. DemoCaseMediaGallery: removes hardcoded #064e3b/#022c22/#10b981/#6ee7b7/#a7f3d0/#38bdf8/#0f172a
 *    gradients/colors in favor of --ok-bg/--paper/--ok-border/--ok-fg/--ink/--primary/--primary-fg.
 * 3. HygieneSilnessLoeTab & hygieneCatalogData: semantic OHI-S badge classes across score boundaries
 *    (0.0, 1.2, 1.3, 3.0, 3.1) and Silness-Löe ideal button with mobile >=44px touch safety.
 * 4. PatientArchiveAndBlacklistWidget, ArchiveConfirmModal & EmergencyCareAlertBanner:
 *    semantic --bad / --warn / --ok tokens, opaque bg-[var(--paper)] wrapper preventing translucent
 *    --ok-bg hover over rose --bad-bg card, eliminates 3.19:1 white-on-amber-600 button, unlocks
 *    ArchiveConfirmModal CTA (Mandate 8e).
 * 5. PatientCommunicationTimelineWidget & PatientNoShowRisk: alert/needs-call/risk/recommended banners
 *    on semantic tokens, zero raw rose/amber/emerald/red/slate utilities.
 * 6. SettingsMarketingTab & StaffCommissionsPanel: semantic icon tile & alert states.
 * 7. DoctorShiftCloseReconciliationCard, DoctorShiftCloseVisitsSection, ShiftDrawerActions,
 *    ShiftJournalList: zero raw rose/emerald/amber/sky/indigo/slate, zero var(--*, fallback) leaks,
 *    all 4 OFD statuses and balanced/discrepancy reconciliation branches verified.
 * 8. Full 11-theme + :root WCAG 2.1 AA (>=4.5:1) check including alpha compositing over
 *    --paper / --paper-soft / --paper-strong, plus negative regression guards.
 *
 * NOTE: readFileSync is called strictly at module scope for 01-tokens.css only.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DoctorClinicalNotesCard } from "../components/patients/tabs/generalInfo/DoctorClinicalNotesCard";
import { DOCTOR_CLINICAL_TAGS } from "../components/patients/tabs/generalInfo/constants";
import { DemoCaseMediaGallery } from "../components/demo/caseViewerModal/DemoCaseMediaGallery";
import { DEMO_CLINICAL_CASES } from "../components/demo/caseViewerModal/types";
import { HygieneSilnessLoeTab } from "../components/hygiene/HygieneSilnessLoeTab";
import {
	OHI_S_PRESETS,
	computeCanonicalOhiS,
} from "../components/hygiene/hygieneCatalogData";
import { PatientArchiveAndBlacklistWidget } from "../components/patients/PatientArchiveAndBlacklistWidget";
import { ArchiveConfirmModal } from "../components/patients/patientArchive/ArchiveConfirmModal";
import { EmergencyCareAlertBanner } from "../components/patients/patientArchive/EmergencyCareAlertBanner";
import { PatientCommunicationTimelineWidget } from "../components/patients/PatientCommunicationTimelineWidget";
import {
	PatientNoShowRiskStats,
	createNewPatientFallbackRisk,
	getRiskClass,
	getRiskIcon,
} from "../components/patients/PatientNoShowRisk";
import { SettingsMarketingTab } from "../components/settings/SettingsMarketingTab";
import { StaffCommissionsPanel } from "../components/settings/StaffCommissionsPanel";
import { DoctorShiftCloseReconciliationCard } from "../components/shift/doctorShiftClose/DoctorShiftCloseReconciliationCard";
import { DoctorShiftCloseVisitsSection } from "../components/shift/doctorShiftClose/DoctorShiftCloseVisitsSection";
import { ShiftDrawerActions } from "../components/shift/studio/ShiftDrawerActions";
import { ShiftJournalList } from "../components/shift/studio/ShiftJournalList";
import type { CashShiftRecord } from "../components/shift/shiftCatalogData";
import { AppLogicProvider, type AppLogicContextType } from "../contexts/AppLogicContext";
import type { ClinicalCachedEntity } from "../services/storage/storageTypes";
import {
	buildCacheKey,
	clearInMemoryClinicalCache,
	inMemoryEntityCacheMap,
} from "../services/storage/clinicalCacheStorage";
import {
	collectWcagFailures,
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
} from "./helpers/cssTokenContrast";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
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

const RAW_TAILWIND_COLOR_RE =
	/\b(?:dark:)?(?:hover:)?(?:bg|text|border)-(?:rose|emerald|amber|sky|indigo|red|slate)-\d+(?:\/\d+)?\b/;

function assertNoRawSemanticTailwind(label: string, html: string): void {
	const match = RAW_TAILWIND_COLOR_RE.exec(html);
	assert.equal(match, null, `${label}: leaked raw Tailwind color class "${match?.[0] ?? ""}"`);
}

function seedPatientResource(patientId: string, endpoint: string, data: unknown): void {
	const resourceId = `${patientId}:${endpoint}`;
	const cacheKey = buildCacheKey("patient_resource", resourceId);
	const record: ClinicalCachedEntity<unknown> = {
		cacheKey,
		entityKind: "patient_resource",
		entityId: resourceId,
		data,
		cachedAtMs: Date.now(),
		cachedAt: new Date().toISOString(),
	};
	inMemoryEntityCacheMap.set(cacheKey, record);
}

function makeShiftRecord(overrides: Partial<CashShiftRecord> = {}): CashShiftRecord {
	return {
		id: "shift-b378-1",
		shiftNumber: 78,
		status: "open",
		openedAt: "2026-12-30T06:30:00.000Z",
		closedAt: null,
		cashierId: "staff-1",
		cashierFullName: "Соколова Елена",
		clinicLegalName: "Клиника Тест",
		cashboxModel: "Основная касса",
		initialChangeFundKopecks: 500000,
		revenue: {
			cashKopecks: 150000,
			cardKopecks: 300000,
			sbpKopecks: 0,
			depositKopecks: 0,
		},
		totalRevenueKopecks: 450000,
		countedCashKopecks: 650000,
		expectedCashInDrawerKopecks: 650000,
		cashDiscrepancyKopecks: 0,
		isBalanced: true,
		isTerminalReconciled: true,
		encashmentKopecks: 0,
		retainedChangeFundKopecks: 500000,
		ofdStatus: "delivered",
		zReportNumber: null,
		doctorsEarnings: [],
		...overrides,
	};
}

const baseAppContext: Partial<AppLogicContextType> = {
	dashboard: {
		patients: [],
		staff: [],
		appointments: [],
		clinicSettings: { profile: { organizationId: "org-b378", clinicName: "Тест" } },
	} satisfies Partial<AppLogicContextType["dashboard"]> as AppLogicContextType["dashboard"],
	selectedPatient: null,
	auth: {
		currentUser: { name: "Администратор" },
		denteClinicalReadHeaders: () => ({}),
		denteClinicalMutationHeaders: () => ({}),
	} satisfies Partial<NonNullable<AppLogicContextType["auth"]>> as AppLogicContextType["auth"],
};

afterEach(() => {
	clearInMemoryClinicalCache();
});

describe("Batch378: Soft alerts part 2, mobile chip height, DemoCaseMediaGallery & 11-theme WCAG AA", () => {
	it("1. DoctorClinicalNotesCard enforces h-auto! min-h-[44px] md:h-7! md:min-h-[28px] matching DenteButton max-md", () => {
		const html = renderToStaticMarkup(
			<DoctorClinicalNotesCard
				patient={{ doctorClinicalNotes: "Контроль" }}
				onAppendDoctorTag={() => {}}
			/>,
		);
		assert.ok(html.includes("h-auto! min-h-[44px] md:h-7! md:min-h-[28px]"));
		assert.equal(html.includes("sm:min-h-[28px]"), false);
		assert.equal(html.includes("h-7 "), false);
		assert.ok(html.includes(DOCTOR_CLINICAL_TAGS[0]));
		assert.ok(html.includes("Контроль"));

		const disabledHtml = renderToStaticMarkup(
			<DoctorClinicalNotesCard
				patient={{}}
				disabled={true}
				onAppendDoctorTag={() => {}}
			/>,
		);
		const firstBtn = /<button\b[^>]*>/.exec(disabledHtml);
		assert.ok(firstBtn?.[0]?.includes('disabled=""'), "disabled must propagate to doctor tag buttons");
	});

	it("2. DemoCaseMediaGallery renders split mode with zero hardcoded dark green/sky hexes or gradients", () => {
		const media = DEMO_CLINICAL_CASES.all_on_4?.media;
		assert.ok(media && media.length > 0);
		const html = renderToStaticMarkup(<DemoCaseMediaGallery media={media} />);

		for (const forbidden of [
			"#064e3b",
			"#022c22",
			"#10b981",
			"#6ee7b7",
			"#a7f3d0",
			"#38bdf8",
			"#0f172a",
			"#ffffff",
			"linear-gradient",
			"rgba(16, 185, 129, 0.2)",
			"rgba(56, 189, 248, 0.6)",
		]) {
			assert.equal(html.includes(forbidden), false, `DemoCaseMediaGallery leaked "${forbidden}"`);
		}
		assert.equal(/var\(--[^,)]+,/.test(html), false, "DemoCaseMediaGallery must not emit var() fallbacks");
		assert.ok(html.includes("background:var(--ok-bg)"));
		assert.ok(html.includes("background:var(--paper);border:1px solid var(--ok-border);color:var(--ok-fg)"));
		assert.ok(html.includes("font-size:12px;color:var(--ink)"));
		assert.ok(html.includes("background:var(--primary);color:var(--primary-fg)"));
		assert.ok(html.includes("box-shadow:0 0 0 2px var(--paper), var(--shadow-2)"));
		assert.ok(html.includes("text-current shrink-0"));
		assertNoRawSemanticTailwind("DemoCaseMediaGallery", html);
	});

	it("3. hygieneCatalogData & HygieneSilnessLoeTab emit semantic badge classes across all OHI-S thresholds", () => {
		const ideal = computeCanonicalOhiS({ 16: { debris: 0, calculus: 0 } });
		const fairBoundary = computeCanonicalOhiS({
			16: { debris: 1, calculus: 0 },
			11: { debris: 1, calculus: 0 },
			26: { debris: 1, calculus: 0 },
			31: { debris: 1, calculus: 0 },
			36: { debris: 1, calculus: 0 },
			46: { debris: 2, calculus: 0 }, // sum = 7 / 6 = 1.17 -> <= 1.2 fair
		});
		const poorBoundary = computeCanonicalOhiS({
			16: { debris: 1, calculus: 0 },
			11: { debris: 1, calculus: 0 },
			26: { debris: 2, calculus: 0 },
			31: { debris: 2, calculus: 0 },
			36: { debris: 1, calculus: 0 },
			46: { debris: 1, calculus: 0 }, // sum = 8 / 6 = 1.33 -> poor
		});
		const severeBoundary = computeCanonicalOhiS({
			16: { debris: 2, calculus: 2 },
			11: { debris: 2, calculus: 1 },
			26: { debris: 2, calculus: 1 },
			31: { debris: 2, calculus: 1 },
			36: { debris: 2, calculus: 1 },
			46: { debris: 2, calculus: 1 }, // 2.0 + 1.17 = 3.17 -> severe
		});

		assert.equal(ideal.id, "ideal");
		assert.equal(ideal.badgeClass, "bg-[var(--teal-soft)] text-[var(--primary-text)] border-[var(--teal-border)]");
		assert.equal(fairBoundary.id, "fair");
		assert.equal(fairBoundary.badgeClass, "bg-[var(--info-bg)] text-[var(--info-fg)] border-[var(--info-fg)]/30");
		assert.equal(poorBoundary.id, "poor");
		assert.equal(poorBoundary.badgeClass, "bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]");
		assert.equal(severeBoundary.id, "severe");
		assert.equal(severeBoundary.badgeClass, "bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-line)]");

		assert.equal(OHI_S_PRESETS.length, 4);
		for (const preset of OHI_S_PRESETS) {
			assertNoRawSemanticTailwind(`OHI_S_PRESETS.${preset.id}`, preset.badgeClass);
		}

		const silnessHtml = renderToStaticMarkup(
			<HygieneSilnessLoeTab
				silnessScores={{
					16: { vestibular: 0, oral: 0, mesial: 0, distal: 0 },
					12: { vestibular: 1, oral: 0, mesial: 0, distal: 0 },
				}}
				silnessResult={{
					score: 0.4,
					ratingText: "Хорошая гигиена",
					badgeClass: "bg-[var(--teal-soft)] text-[var(--primary-text)] border-[var(--teal-border)]",
				}}
				onSetIdealSilness={() => {}}
				onUpdateSurface={() => {}}
			/>,
		);
		assertNoRawSemanticTailwind("HygieneSilnessLoeTab", silnessHtml);
		assert.ok(silnessHtml.includes("border-[var(--ok-fg)]/30! bg-[var(--ok-bg)]! text-[var(--ok-fg)]!"));
		assert.ok(silnessHtml.includes("max-md:min-h-[44px]"));
		assert.ok(silnessHtml.includes("Ср: 0.3"));
	});

	it("4. PatientArchiveAndBlacklistWidget, ArchiveConfirmModal & EmergencyCareAlertBanner pass WCAG & 8e autonomy", () => {
		const patientId = "pat-b378-blacklisted";
		seedPatientResource(patientId, `/api/patients/${patientId}/archive-status`, [
			{
				id: "arch-1",
				organizationId: "org-b378",
				reasonName: "Неявки",
				isBookingBlocked: true,
				allowRebooking: false,
				createdAt: "2026-12-01T10:00:00.000Z",
			},
		]);

		const widgetHtml = renderToStaticMarkup(
			<AppLogicProvider value={baseAppContext}>
				<PatientArchiveAndBlacklistWidget patientId={patientId} />
			</AppLogicProvider>,
		);
		assertNoRawSemanticTailwind("PatientArchiveAndBlacklistWidget(blacklisted)", widgetHtml);
		assert.ok(widgetHtml.includes("bg-[var(--bad-bg)] border-[var(--bad-line)]"));
		assert.ok(widgetHtml.includes("text-[var(--bad-fg)]"));
		assert.ok(widgetHtml.includes("inline-flex rounded-xl bg-[var(--paper)]"));
		assert.ok(widgetHtml.includes("hover:bg-[var(--ok-bg)]! text-[var(--ok-fg)]! hover:border-[var(--ok-border)]!"));
		assert.equal(
			(widgetHtml.match(/inline-flex rounded-xl bg-\[var\(--paper\)\]/g) ?? []).length,
			2,
			"Both restore buttons must sit on opaque --paper wrapper over --bad-bg card",
		);
		assert.equal(widgetHtml.includes("bg-amber-600"), false);
		assert.equal(widgetHtml.includes("text-white"), false);
		assert.ok(widgetHtml.includes("Экстренная запись при острой боли"));

		const bannerHtml = renderToStaticMarkup(<EmergencyCareAlertBanner />);
		assertNoRawSemanticTailwind("EmergencyCareAlertBanner", bannerHtml);
		assert.ok(bannerHtml.includes("bg-[var(--warn-bg)] border border-[var(--warn-border)] text-[var(--warn-fg)]"));
		assert.ok(bannerHtml.includes("bg-[var(--paper)]! hover:bg-[var(--paper-soft)]! border-[var(--warn-border)]! text-[var(--warn-fg)]!"));
		assert.ok(bannerHtml.includes("text-current shrink-0"));

		const modalHtml = renderToStaticMarkup(
			<ArchiveConfirmModal
				isBlacklisted={false}
				patientName="Тестовый Пациент"
				archiveReason="Переезд"
				setArchiveReason={() => {}}
				modalIsBlacklisted={false}
				setModalIsBlacklisted={() => {}}
				blacklistReason=""
				setBlacklistReason={() => {}}
				archiveReasonsError="Не удалось загрузить причины"
				onRetryLoadReasons={() => {}}
				archiveBlockers={{
					activeUpcomingAppointmentsCount: 1,
					nextAppointmentAt: "2026-12-31T10:00:00.000Z",
					accountBalanceKopecks: -50000,
					unpaidDebtKopecks: 50000,
					depositKopecks: 0,
					familyWalletKopecks: 0,
					hasBlockers: true,
				}}
				archiveBlockersMessage="Есть открытая запись и долг."
				isApplying={true}
				onConfirm={() => {}}
				onCancel={() => {}}
			/>,
		);
		assertNoRawSemanticTailwind("ArchiveConfirmModal", modalHtml);
		assert.ok(modalHtml.includes("text-[var(--bad-fg)]"));
		assert.ok(modalHtml.includes("border-[var(--warn-border)] bg-[var(--warn-bg)] p-3 space-y-1.5 text-xs text-[var(--warn-fg)]"));
		assert.ok(modalHtml.includes("text-current"));
		const confirmBtn = /<button\b[^>]*data-testid="btn-force-archive-patient"[^>]*>/.exec(modalHtml);
		assert.ok(confirmBtn, "Force archive CTA must render");
		assert.equal(confirmBtn[0].includes('disabled=""'), false, "Mandate 8e: clinicalAutonomy CTA must stay enabled");
	});

	it("5. PatientCommunicationTimelineWidget & PatientNoShowRisk emit semantic alert and risk tokens", () => {
		const patientId = "pat-b378-comm";
		seedPatientResource(patientId, `/api/patients/${patientId}/communication-timelines`, {
			entries: [],
			totalEvents: 0,
			needsCallCount: 3,
			lastNeedsCallAt: "2026-12-30T09:00:00.000Z",
			firstEventAt: null,
			lastEventAt: null,
			truncated: false,
		});
		const needsCallHtml = renderToStaticMarkup(
			<AppLogicProvider value={baseAppContext}>
				<PatientCommunicationTimelineWidget patientId={patientId} />
			</AppLogicProvider>,
		);
		assertNoRawSemanticTailwind("PatientCommunicationTimelineWidget(needsCall)", needsCallHtml);
		assert.ok(needsCallHtml.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]"));
		assert.ok(needsCallHtml.includes("text-current shrink-0"));

		seedPatientResource(patientId, `/api/patients/${patientId}/communication-timelines`, []);
		const malformedHtml = renderToStaticMarkup(
			<AppLogicProvider value={baseAppContext}>
				<PatientCommunicationTimelineWidget patientId={patientId} />
			</AppLogicProvider>,
		);
		assertNoRawSemanticTailwind("PatientCommunicationTimelineWidget(malformed)", malformedHtml);
		assert.ok(malformedHtml.includes("bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-line)]"));

		assert.equal(getRiskClass("high"), "text-[var(--bad-fg)]");
		assert.equal(getRiskClass("medium"), "text-[var(--warn-fg)]");
		assert.equal(getRiskClass("low"), "text-[var(--ok-fg)]");
		assert.equal(getRiskClass("unknown"), "text-[var(--muted)]");

		const highIconHtml = renderToStaticMarkup(getRiskIcon("high", 2, 4));
		const medIconHtml = renderToStaticMarkup(getRiskIcon("medium", 1, 4));
		assert.ok(highIconHtml.includes("text-[var(--bad-fg)] shrink-0"));
		assert.ok(medIconHtml.includes("text-[var(--warn-fg)] shrink-0"));

		const riskHtml = renderToStaticMarkup(
			<PatientNoShowRiskStats
				riskData={{
					...createNewPatientFallbackRisk(4),
					riskLevel: "high",
					isNewPatient: false,
					history: { attended: 2, noShows: 2, cancellations: 0, consideredAppointments: 4 },
				}}
			/>,
		);
		assertNoRawSemanticTailwind("PatientNoShowRiskStats", riskHtml);
		assert.ok(riskHtml.includes("text-[var(--bad-fg)]"));
		assert.ok(riskHtml.includes("bg-[var(--ok-bg)] border border-[var(--ok-fg)]/30 text-xs text-[var(--ok-fg)]"));
	});

	it("6. SettingsMarketingTab & StaffCommissionsPanel emit semantic tokens", () => {
		const marketingHtml = renderToStaticMarkup(
			<AppLogicProvider value={baseAppContext}>
				<SettingsMarketingTab />
			</AppLogicProvider>,
		);
		assertNoRawSemanticTailwind("SettingsMarketingTab", marketingHtml);
		assert.ok(marketingHtml.includes("bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-fg)]/30"));
		assert.ok(marketingHtml.includes("text-current shrink-0"));

		const commissionsHtml = renderToStaticMarkup(
			<AppLogicProvider value={baseAppContext}>
				<StaffCommissionsPanel />
			</AppLogicProvider>,
		);
		assertNoRawSemanticTailwind("StaffCommissionsPanel", commissionsHtml);
	});

	it("7. Shift close & studio components emit semantic tokens with zero var() fallbacks", () => {
		const balancedHtml = renderToStaticMarkup(
			<DoctorShiftCloseReconciliationCard
				cashRub={10000}
				countedCashRub={10000}
				onSetCountedCashRub={() => {}}
				cashboxName="Касса 1"
				printZReport={true}
				onSetPrintZReport={() => {}}
				printShiftSummary={true}
				onSetPrintShiftSummary={() => {}}
			/>,
		);
		const mismatchHtml = renderToStaticMarkup(
			<DoctorShiftCloseReconciliationCard
				cashRub={10000}
				countedCashRub={10500}
				onSetCountedCashRub={() => {}}
				cashboxName="Касса 1"
				printZReport={true}
				onSetPrintZReport={() => {}}
				printShiftSummary={true}
				onSetPrintShiftSummary={() => {}}
				onExecuteEncashment={() => {}}
				isEncashmentDone={true}
			/>,
		);
		for (const [label, html] of [
			["Reconciliation(balanced)", balancedHtml],
			["Reconciliation(mismatch)", mismatchHtml],
		] as const) {
			assertNoRawSemanticTailwind(label, html);
			assert.equal(/var\(--[^,)]+,/.test(html), false, `${label}: leaked var() fallback`);
		}
		assert.ok(balancedHtml.includes("bg-[var(--success-soft)] text-[var(--success-ink)] border-[var(--success-line)]"));
		assert.ok(mismatchHtml.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]"));
		assert.ok(mismatchHtml.includes("text-current shrink-0"));
		assert.ok(mismatchHtml.includes("излишек"));

		const visitsHtml = renderToStaticMarkup(
			<DoctorShiftCloseVisitsSection
				shiftStats={{ totalAppointments: 5, completedCount: 3, inProgressCount: 2 }}
				emrSigned={3}
				emrPending={2}
			/>,
		);
		assertNoRawSemanticTailwind("DoctorShiftCloseVisitsSection", visitsHtml);
		assert.equal(/var\(--[^,)]+,/.test(visitsHtml), false);
		assert.ok(visitsHtml.includes("border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-fg)]"));
		assert.ok(visitsHtml.includes("text-[var(--info-fg)]"));

		const drawerMatchHtml = renderToStaticMarkup(
			<ShiftDrawerActions
				expectedCashInDrawerKop={100000}
				countedCashRub={1000}
				setCountedCashRub={() => {}}
				cashDiscrepancyKop={0}
				isCashMatched={true}
				cardRevenueKop={50000}
				isTerminalReconciled={true}
				setIsTerminalReconciled={() => {}}
				encashmentOption="full"
				setEncashmentOption={() => {}}
				retainedChangeRub={0}
				setRetainedChangeRub={() => {}}
				printZReport={true}
				setPrintZReport={() => {}}
			/>,
		);
		const drawerDiffHtml = renderToStaticMarkup(
			<ShiftDrawerActions
				expectedCashInDrawerKop={100000}
				countedCashRub={1500}
				setCountedCashRub={() => {}}
				cashDiscrepancyKop={50000}
				isCashMatched={false}
				cardRevenueKop={50000}
				isTerminalReconciled={false}
				setIsTerminalReconciled={() => {}}
				encashmentOption="retain_change"
				setEncashmentOption={() => {}}
				retainedChangeRub={500}
				setRetainedChangeRub={() => {}}
				printZReport={false}
				setPrintZReport={() => {}}
			/>,
		);
		assertNoRawSemanticTailwind("ShiftDrawerActions(matched)", drawerMatchHtml);
		assertNoRawSemanticTailwind("ShiftDrawerActions(diff)", drawerDiffHtml);
		assert.ok(drawerMatchHtml.includes("bg-[var(--ok-bg)] border border-[var(--ok-fg)]/30 text-[var(--ok-fg)]"));
		assert.ok(drawerDiffHtml.includes("bg-[var(--warn-bg)] border border-[var(--warn-border)] text-[var(--warn-fg)]"));
		assert.ok(drawerDiffHtml.includes("+500"));
		assert.ok(drawerMatchHtml.includes("text-[var(--info-fg)] shrink-0"));

		const journalHtml = renderToStaticMarkup(
			<ShiftJournalList
				shifts={[
					makeShiftRecord({ id: "s1", shiftNumber: 1, status: "open", ofdStatus: "delivered" }),
					makeShiftRecord({ id: "s2", shiftNumber: 2, status: "closed", ofdStatus: "error" }),
					makeShiftRecord({ id: "s3", shiftNumber: 3, status: "closed", ofdStatus: "not_fiscalized" }),
					makeShiftRecord({ id: "s4", shiftNumber: 4, status: "open", ofdStatus: "pending" }),
				]}
				filter="all"
				onFilterChange={() => {}}
				clinicTimezone="Europe/Moscow"
			/>,
		);
		assertNoRawSemanticTailwind("ShiftJournalList", journalHtml);
		assert.ok(journalHtml.includes("bg-[var(--ok-bg)] text-[var(--ok-fg)]"));
		assert.ok(journalHtml.includes("bg-[var(--paper-soft)] text-[var(--ink-2)] border border-[var(--line)]"));
		assert.ok(journalHtml.includes("text-[var(--bad-fg)]"));
		assert.ok(journalHtml.includes("text-[var(--warn-fg)]"));
	});

	it("8. All semantic pairs satisfy WCAG 2.1 AA (>=4.5:1) in :root and all 11 themes with negative regression guards", () => {
		for (const theme of ALL_THEMES) {
			const failures = collectWcagFailures(
				PARSED_TOKENS,
				theme,
				[
					["--ok-fg", "--ok-bg"],
					["--ok-fg", "--paper"],
					["--ok-fg", "--paper-soft"],
					["--ok-fg", "--paper-strong"],
					["--ink", "--ok-bg"],
					["--warn-fg", "--warn-bg"],
					["--warn-fg", "--paper"],
					["--warn-fg", "--paper-soft"],
					["--bad-fg", "--bad-bg"],
					["--bad-fg", "--paper"],
					["--bad-fg", "--paper-soft"],
					["--info-fg", "--info-bg"],
					["--info-fg", "--paper"],
					["--info-fg", "--paper-soft"],
					["--ink-2", "--paper-soft"],
					["--muted", "--paper"],
					["--muted", "--paper-soft"],
					["--primary-fg", "--primary"],
					["--teal-text", "--teal-surface"],
				],
				["--paper", "--paper-soft", "--paper-strong"],
			);
			assert.deepEqual(failures, [], `Batch378 WCAG AA failure in ${theme ?? ":root"}: ${failures.join("; ")}`);
		}

		// Negative regression proofs for legacy defects eliminated or avoided
		assert.ok(
			contrastRatio(parseColor("#ffffff"), parseColor("#d97706")) < 4.5,
			"Expected legacy white on amber-600 (EmergencyCareAlertBanner) to fail AA",
		);
		assert.ok(
			collectWcagFailures(PARSED_TOKENS, "cyber_xray", [["--bad-fg", "--warn-bg"]], ["--paper"]).length > 0,
			"Expected --bad-fg on --warn-bg to fail AA in cyber_xray",
		);
		const contrastMuted = resolveToken(PARSED_TOKENS, "--muted", "contrast");
		const contrastLine = resolveToken(PARSED_TOKENS, "--line", "contrast");
		assert.ok(contrastMuted && contrastLine);
		assert.ok(
			contrastRatio(parseColor(contrastMuted.value), parseColor(contrastLine.value)) < 4.5,
			"Expected --muted on --line to fail AA in contrast theme",
		);
	});
});

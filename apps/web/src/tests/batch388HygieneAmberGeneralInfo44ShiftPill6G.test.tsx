/**
 * Batch388 — Red Team verification suite (6G):
 * - Hygiene OHI-S active calculus chips (no white-on-amber 3.19:1 / 2.15:1), >=44px on <768px
 * - HygieneExpressPresetsStrip (--warn-fg, md:min-h-[40px], no fallback ghosts)
 * - generalInfo AllergyChipsGrid / DmsPolicyCard / MarketingSourceCard (>=44px on 640–767px, Mandate 8y calm chips)
 * - ShiftSummaryCard / ShiftZReportPreview / DoctorShiftClose* (semantic tokens, zero raw Tailwind colors / var(--*,) fallbacks)
 * - ClinicControlPillView & SidebarClinicControlPillView (zero animate-bounce/animate-pulse, opaque bg-[var(--paper)] backing for warm_sand)
 * - 12-theme (:root + 11 data-theme) WCAG 2.1 AA contrast proof parsed directly from 01-tokens.css
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast";
import {
	findButtonTags,
	getTagClassAttr,
	hasDisabledAttrOnTag,
} from "./helpers/htmlButtonAssertions";
import { HygieneOhisTab } from "../components/hygiene/HygieneOhisTab";
import { HygieneStudioOhisSection } from "../components/hygiene/HygieneStudioOhisSection";
import { HygieneExpressPresetsStrip } from "../components/hygiene/HygieneExpressPresetsStrip";
import { useHygieneCalculations } from "../components/hygiene/useHygieneCalculations";
import {
	computeCanonicalOhiS,
	createIdealOhiSTeethScores,
} from "../components/hygiene/hygieneCatalogData";
import { AllergyChipsGrid } from "../components/patients/tabs/generalInfo/AllergyChipsGrid";
import { DmsPolicyCard } from "../components/patients/tabs/generalInfo/DmsPolicyCard";
import { MarketingSourceCard } from "../components/patients/tabs/generalInfo/MarketingSourceCard";
import { DEFAULT_SOMATIC_HEALTHY_NORM } from "../components/patients/safetyMath";
import { ShiftSummaryCard } from "../components/shift/studio/ShiftSummaryCard";
import { ShiftZReportPreview } from "../components/shift/studio/ShiftZReportPreview";
import { DoctorShiftCloseFooter } from "../components/shift/doctorShiftClose/DoctorShiftCloseFooter";
import { DoctorShiftCloseHeader } from "../components/shift/doctorShiftClose/DoctorShiftCloseHeader";
import { DoctorShiftCompensationInputs } from "../components/shift/doctorShiftClose/DoctorShiftCompensationInputs";
import { ClinicControlPillView } from "../components/headerModules/headerStatus/ClinicControlPillView";
import { SidebarClinicControlPillView } from "../components/headerModules/headerStatus/SidebarClinicControlPillView";
import type { ClinicSystemStatus } from "../components/headerModules/headerStatus/headerStatusTypes";
import type { CashShiftRecord } from "../components/shift/shiftCatalogData";

const TOKENS_CSS_PATH = path.resolve(import.meta.dirname, "../styles/layers/01-tokens.css");
const PARSED_TOKENS = parseTokensCss(fs.readFileSync(TOKENS_CSS_PATH, "utf8"));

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

const noop = () => {};
const asyncNoop = async () => {};

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		Math.round(top[0] * top[3] + bottom[0] * (1 - top[3])),
		Math.round(top[1] * top[3] + bottom[1] * (1 - top[3])),
		Math.round(top[2] * top[3] + bottom[2] * (1 - top[3])),
		1,
	];
}

function resolveColor(token: string, theme: string | null): Rgba {
	const entry = resolveToken(PARSED_TOKENS, token, theme);
	assert.ok(entry, `Missing CSS token ${token} in ${theme ?? ":root"}`);
	return parseColor(entry.value);
}

function buildStatus(overrides: Partial<ClinicSystemStatus> = {}): ClinicSystemStatus {
	return {
		isOnline: true,
		isReconnecting: false,
		connectionLabel: "Клиника онлайн",
		syncLatencyMs: 24,
		isSyncing: false,
		lastSyncTime: new Date("2026-12-31T05:00:00Z"),
		formattedLastSync: "08:00:00",
		pendingMutationCount: 0,
		l2PatientSnapshotsCount: 4,
		isShiftOpen: true,
		shiftNumber: 7,
		shiftDurationSeconds: 1800,
		formattedShiftTime: "00:30",
		activeCall: null,
		agentState: "online",
		agentStateLabel: "Онлайн",
		isTelephonyConnected: true,
		isFiscalVerified: true,
		activeLineId: 1,
		isMuted: false,
		handleManualSync: asyncNoop,
		handleToggleShift: asyncNoop,
		setAgentState: noop,
		switchLine: noop,
		toggleMute: noop,
		...overrides,
	};
}

function buildShift(overrides: Partial<CashShiftRecord> = {}): CashShiftRecord {
	return {
		id: "shift-b388-1",
		shiftNumber: 12,
		status: "open",
		openedAt: "2026-12-31T06:00:00Z",
		closedAt: null,
		cashierId: "staff-1",
		cashierFullName: "Кассир Тестов А.Б.",
		clinicLegalName: "Клиника Тест",
		cashboxModel: "Тестовая касса",
		initialChangeFundKopecks: 500000,
		revenue: {
			cashKopecks: 1000000,
			cardKopecks: 2000000,
			sbpKopecks: 500000,
			depositKopecks: 300000,
		},
		totalRevenueKopecks: 3800000,
		countedCashKopecks: 1500000,
		expectedCashInDrawerKopecks: 1500000,
		cashDiscrepancyKopecks: 0,
		isBalanced: true,
		isTerminalReconciled: true,
		encashmentKopecks: 0,
		retainedChangeFundKopecks: 500000,
		ofdStatus: "delivered",
		zReportNumber: "Z-12",
		doctorsEarnings: [
			{
				doctorId: "doc-1",
				doctorFullName: "Д-р Тестов В.Г.",
				specialty: "Терапевт",
				completedVisitsCount: 4,
				grossRevenueKopecks: 3800000,
				materialsCostKopecks: 200000,
				labCostKopecks: 0,
				netRevenueKopecks: 3600000,
				doctorPercent: 30,
				wagePayableKopecks: 1080000,
			},
		],
		...overrides,
	};
}

function HygieneCalcProbe() {
	const calc = useHygieneCalculations();
	return (
		<div
			data-testid="hygiene-calc-probe"
			data-ohis-score={calc.ohisResult.score === null ? "unmeasured" : String(calc.ohisResult.score)}
			data-silness-badge={calc.silnessResult.badgeClass}
		>
			{calc.silnessResult.ratingText}
		</div>
	);
}

describe("Batch388 — Hygiene Amber AA, generalInfo 44px, Shift Tokens & Calm Control Pills (6G)", () => {
	it("1. verifies WCAG 2.1 AA (>=4.5:1) across all 12 theme scopes and proves legacy white-on-amber / warm_sand failures", () => {
		const white = parseColor("#ffffff");
		assert.ok(contrastRatio(white, parseColor("#d97706")) < 3.5, "white on amber-600 must fail AA");
		assert.ok(contrastRatio(white, parseColor("#f59e0b")) < 2.5, "white on amber-500 must fail AA");
		assert.ok(contrastRatio(white, parseColor("#10b981")) < 3.0, "white on emerald-500 must fail AA");

		for (const theme of ALL_12_THEMES) {
			const label = theme ?? ":root";
			const paper = resolveColor("--paper", theme);
			const paperSoft = alphaOver(resolveColor("--paper-soft", theme), paper);
			const tealSurface = alphaOver(resolveColor("--teal-surface", theme), paper);
			const warnBg = resolveColor("--warn-bg", theme);
			const okBg = resolveColor("--ok-bg", theme);
			const badBg = resolveColor("--bad-bg", theme);
			const warnFg = resolveColor("--warn-fg", theme);
			const okFg = resolveColor("--ok-fg", theme);
			const badFg = resolveColor("--bad-fg", theme);
			const infoFg = resolveColor("--info-fg", theme);
			const violet700 = resolveColor("--violet-700", theme);

			assert.ok(contrastRatio(warnFg, alphaOver(warnBg, paper)) >= 4.5, `[${label}] warn-fg/warn-bg over paper`);
			assert.ok(contrastRatio(warnFg, alphaOver(warnBg, paperSoft)) >= 4.5, `[${label}] warn-fg/warn-bg over paper-soft`);
			assert.ok(contrastRatio(warnFg, alphaOver(warnBg, tealSurface)) >= 4.5, `[${label}] warn-fg/warn-bg over teal-surface`);
			assert.ok(contrastRatio(warnFg, paperSoft) >= 4.5, `[${label}] warn-fg border/icon over paper-soft`);

			assert.ok(contrastRatio(okFg, alphaOver(okBg, paper)) >= 4.5, `[${label}] ok-fg/ok-bg over paper`);
			assert.ok(contrastRatio(okFg, alphaOver(okBg, tealSurface)) >= 4.5, `[${label}] ok-fg/ok-bg over teal-surface`);
			assert.ok(contrastRatio(okFg, paper) >= 4.5, `[${label}] ok-fg over opaque paper`);
			assert.ok(contrastRatio(okFg, paperSoft) >= 4.5, `[${label}] ok-fg over paper-soft`);

			assert.ok(contrastRatio(badFg, alphaOver(badBg, paper)) >= 4.5, `[${label}] bad-fg/bad-bg over paper`);
			assert.ok(contrastRatio(badFg, paperSoft) >= 4.5, `[${label}] bad-fg over paper-soft`);
			assert.ok(contrastRatio(infoFg, paper) >= 4.5, `[${label}] info-fg over paper`);
			assert.ok(contrastRatio(infoFg, paperSoft) >= 4.5, `[${label}] info-fg over paper-soft`);
			assert.ok(contrastRatio(violet700, paper) >= 4.5, `[${label}] violet-700 over paper`);
			assert.ok(contrastRatio(violet700, paperSoft) >= 4.5, `[${label}] violet-700 over paper-soft`);
		}

		// Prove why ClinicControlPillView wraps ok-fg icons with opaque bg-[var(--paper)] when open (--teal-surface)
		const warmSandPaper = resolveColor("--paper", "warm_sand");
		const warmSandTealSurface = alphaOver(resolveColor("--teal-surface", "warm_sand"), warmSandPaper);
		const warmSandOkFg = resolveColor("--ok-fg", "warm_sand");
		assert.ok(
			contrastRatio(warmSandOkFg, warmSandTealSurface) < 4.5,
			"warm_sand ok-fg directly on --teal-surface drops below AA (<4.5:1) and requires opaque --paper backing",
		);
	});

	it("2. HygieneOhisTab & HygieneStudioOhisSection render accessible active calculus chips and >=44px controls up to 768px", () => {
		const ohisTeeth = {
			...createIdealOhiSTeethScores(),
			16: { debris: 1, calculus: 2 },
		};
		const ohisResult = computeCanonicalOhiS(ohisTeeth);
		const tabHtml = renderToStaticMarkup(
			<HygieneOhisTab ohisTeeth={ohisTeeth} ohisResult={ohisResult} onSetIdealOhis={noop} onUpdateTooth={noop} />,
		);
		const studioHtml = renderToStaticMarkup(
			<HygieneStudioOhisSection ohisTeeth={ohisTeeth} setOhisTeeth={noop} selectedOhiS={ohisResult} />,
		);

		for (const [name, html, desktopMinH] of [
			["HygieneOhisTab", tabHtml, "md:min-h-[24px]"],
			["HygieneStudioOhisSection", studioHtml, "md:min-h-[28px]"],
		] as const) {
			assert.equal(html.includes("bg-amber-600"), false, `[${name}] must not use bg-amber-600`);
			assert.equal(html.includes("var(--warning,#f59e0b)"), false, `[${name}] must not use var(--warning,#f59e0b)`);
			assert.equal(html.includes("sm:min-h-[24px]"), false, `[${name}] must not shrink buttons below 44px at 640–767px`);
			assert.equal(html.includes("sm:min-h-[28px]"), false, `[${name}] must not shrink buttons below 44px at 640–767px`);

			const buttons = findButtonTags(html);
			assert.ok(buttons.length >= 49, `[${name}] expected >=49 buttons, got ${buttons.length}`);
			for (const tag of buttons) {
				assert.equal(hasDisabledAttrOnTag(tag), false, `[${name}] Mandate 8e: zero disabled buttons`);
			}

			const activeCalcTag = buttons.find((tag) => tag.includes('aria-label="16 щечная камень 2"')) ?? "";
			const activeCls = getTagClassAttr(activeCalcTag);
			assert.ok(activeCalcTag.includes('aria-pressed="true"'), `[${name}] active calculus chip must expose aria-pressed=true`);
			assert.ok(activeCls.includes("bg-[var(--warn-bg)]!"), `[${name}] active calculus chip must force --warn-bg`);
			assert.ok(activeCls.includes("text-[var(--warn-fg)]!"), `[${name}] active calculus chip must force --warn-fg`);
			assert.ok(activeCls.includes("border-[var(--warn-fg)]/70!"), `[${name}] active calculus chip must use distinguishable --warn-fg border`);
			assert.equal(activeCls.includes("text-white"), false, `[${name}] active calculus chip must never render white text`);
			assert.ok(activeCls.includes("min-h-[44px]"), `[${name}] active calculus chip must keep 44px mobile height`);
			assert.ok(activeCls.includes(desktopMinH), `[${name}] active calculus chip must compact only at md: (${desktopMinH})`);

			const activeDebrisTag = buttons.find((tag) => tag.includes('aria-label="16 щечная налет 1"')) ?? "";
			const debrisCls = getTagClassAttr(activeDebrisTag);
			assert.ok(activeDebrisTag.includes('aria-pressed="true"'), `[${name}] active debris chip must expose aria-pressed=true`);
			assert.ok(debrisCls.includes("min-h-[44px]") && debrisCls.includes(desktopMinH), `[${name}] debris chip must use min-h-[44px] ${desktopMinH}`);

			const idealBtn = buttons.find((tag) => tag.includes("hygiene-btn-ideal-ohis")) ?? "";
			const idealCls = getTagClassAttr(idealBtn);
			assert.ok(idealCls.includes("bg-[var(--ok-bg)]!") && idealCls.includes("text-[var(--ok-fg)]!"), `[${name}] ideal button must force --ok-bg/--ok-fg`);
		}

		// Studio presets must also keep >=44px on 640–767px
		const presetTags = findButtonTags(studioHtml).filter((t) => t.includes("data-testid=\"hygiene-preset-"));
		assert.equal(presetTags.length, 4, "HygieneStudioOhisSection must render 4 OHI-S preset buttons");
		for (const tag of presetTags) {
			const cls = getTagClassAttr(tag);
			assert.ok(cls.includes("min-h-[44px]") && cls.includes("md:min-h-[28px]"), `Preset button missing md: breakpoint: ${cls}`);
		}
	});

	it("3. HygieneExpressPresetsStrip and useHygieneCalculations use canonical semantic tokens", () => {
		const stripHtml = renderToStaticMarkup(
			<HygieneExpressPresetsStrip
				onPresetPeriodontalNorm={noop}
				onPresetCatarrhalGingivitis={noop}
				onPresetMildPeriodontitis={noop}
				onPresetModeratePeriodontitis={noop}
				onPresetSeverePeriodontitis={noop}
				onPresetProHygieneDone={noop}
				onPresetDeepFluoridation={noop}
				onPresetPerioAntiseptic={noop}
			/>,
		);
		assert.equal(stripHtml.includes("text-amber-500"), false, "Strip must not use raw text-amber-500");
		assert.equal(stripHtml.includes("sm:min-h-[40px]"), false, "Strip secondary cards must keep 44px until md:");
		assert.equal(stripHtml.includes("var(--paper-strong,var(--paper))"), false, "Strip must not carry redundant fallback");
		assert.ok(stripHtml.includes("text-[var(--warn-fg)]"), "Strip warning icons must use --warn-fg");
		assert.ok(stripHtml.includes("md:min-h-[40px]"), "Strip secondary cards must compact at md:");

		const probeHtml = renderToStaticMarkup(<HygieneCalcProbe />);
		assert.ok(probeHtml.includes('data-testid="hygiene-calc-probe"'));
		assert.ok(probeHtml.includes('data-ohis-score="unmeasured"'));
		assert.ok(probeHtml.includes("Не измерено"));
		assert.equal(probeHtml.includes("Отличная гигиена"), false);
	});

	it("4. generalInfo AllergyChipsGrid (empty norm & active), DmsPolicyCard, MarketingSourceCard enforce md: height breakpoints & Mandate 8y calm chips", () => {
		const emptyAllergyFull = renderToStaticMarkup(
			<AllergyChipsGrid currentProfile={DEFAULT_SOMATIC_HEALTHY_NORM} onToggleAllergy={noop} variant="full" />,
		);
		const emptyAllergyCompact = renderToStaticMarkup(
			<AllergyChipsGrid currentProfile={DEFAULT_SOMATIC_HEALTHY_NORM} onToggleAllergy={noop} variant="compact" />,
		);
		const activeAllergyCompact = renderToStaticMarkup(
			<AllergyChipsGrid
				currentProfile={{
					...DEFAULT_SOMATIC_HEALTHY_NORM,
					hasPenicillinAllergy: true,
					hasNsaidAllergy: true,
					hasLatexAllergy: true,
				}}
				onToggleAllergy={noop}
				variant="compact"
			/>,
		);
		assert.ok(emptyAllergyFull.includes("(Норма)") && !emptyAllergyFull.includes("(Аллергия)"));
		assert.equal(hasDisabledAttrOnTag(findButtonTags(emptyAllergyFull)[0] ?? ""), false, "Allergy chips must stay unlocked by default (8y)");
		assert.ok(activeAllergyCompact.includes("bg-[var(--bad-bg)] text-[var(--bad-fg)]"));
		assert.ok(activeAllergyCompact.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)]"));

		for (const tag of findButtonTags(emptyAllergyFull)) {
			const cls = getTagClassAttr(tag);
			assert.ok(cls.includes("h-auto!") && cls.includes("min-h-[44px]") && cls.includes("md:h-8!") && cls.includes("md:min-h-[32px]"), cls);
			assert.equal(cls.includes("sm:min-h-"), false, `Unexpected sm:min-h- in full AllergyChipsGrid: ${cls}`);
		}
		for (const tag of findButtonTags(emptyAllergyCompact)) {
			const cls = getTagClassAttr(tag);
			assert.ok(cls.includes("h-auto!") && cls.includes("min-h-[44px]") && cls.includes("md:h-7!") && cls.includes("md:min-h-[28px]"), cls);
			assert.equal(cls.includes("sm:min-h-"), false, `Unexpected sm:min-h- in compact AllergyChipsGrid: ${cls}`);
		}

		const dmsHtml = renderToStaticMarkup(<DmsPolicyCard patient={null} onUpdatePatient={noop} />);
		assert.equal(dmsHtml.includes("sm:min-h-[28px]"), false, "DmsPolicyCard must not drop below 44px at 640–767px");
		const dmsButtons = findButtonTags(dmsHtml);
		assert.ok(dmsButtons.length >= 2, "Expected DMS header button and company chips");
		for (const tag of dmsButtons) {
			const cls = getTagClassAttr(tag);
			assert.ok(cls.includes("h-auto!") && cls.includes("min-h-[44px]") && cls.includes("md:h-7!") && cls.includes("md:min-h-[28px]"), `DmsPolicyCard button missing md: rule: ${cls}`);
		}

		const marketingHtml = renderToStaticMarkup(<MarketingSourceCard patient={null} onUpdatePatient={noop} />);
		assert.equal(marketingHtml.includes("sm:min-h-[28px]"), false, "MarketingSourceCard must not drop below 44px at 640–767px");
		const mktButtons = findButtonTags(marketingHtml);
		assert.ok(mktButtons.length >= 5, "Expected marketing source chips");
		for (const tag of mktButtons) {
			const cls = getTagClassAttr(tag);
			assert.ok(cls.includes("h-auto!") && cls.includes("min-h-[44px]") && cls.includes("md:h-7!") && cls.includes("md:min-h-[28px]"), `MarketingSourceCard chip missing md: rule: ${cls}`);
		}
	});

	it("5. ShiftSummaryCard, ShiftZReportPreview, and DoctorShiftClose* eliminate raw Tailwind colors and CSS fallback ghosts", () => {
		const summaryHtml = renderToStaticMarkup(
			<div>
				<ShiftSummaryCard shift={buildShift({ status: "open" })} totalRevenueKop={3800000} />
				<ShiftSummaryCard shift={buildShift({ status: "closed" })} totalRevenueKop={3800000} />
			</div>,
		);
		for (const banned of ["text-emerald-700", "dark:text-emerald-400", "text-sky-600", "text-amber-600", "text-indigo-600"]) {
			assert.equal(summaryHtml.includes(banned), false, `ShiftSummaryCard must not contain ${banned}`);
		}
		assert.ok(summaryHtml.includes("text-[var(--ok-fg)]"));
		assert.ok(summaryHtml.includes("text-[var(--info-fg)]"));
		assert.ok(summaryHtml.includes("text-[var(--warn-fg)]"));
		assert.ok(summaryHtml.includes("text-[var(--violet-700)]"));

		const zDelivered = renderToStaticMarkup(<ShiftZReportPreview shift={buildShift({ ofdStatus: "delivered", closedAt: "2026-12-31T18:00:00Z" })} />);
		const zPending = renderToStaticMarkup(<ShiftZReportPreview shift={buildShift({ ofdStatus: "pending" })} />);
		const zError = renderToStaticMarkup(<ShiftZReportPreview shift={buildShift({ ofdStatus: "error" })} />);
		const zNone = renderToStaticMarkup(<ShiftZReportPreview shift={buildShift({ ofdStatus: "not_fiscalized" })} />);
		for (const html of [zDelivered, zPending, zError, zNone]) {
			assert.equal(html.includes("text-emerald-600"), false);
			assert.equal(html.includes("text-amber-600"), false);
			assert.equal(html.includes("text-[var(--danger)]"), false);
		}
		assert.ok(zDelivered.includes("text-[var(--ok-fg)]"));
		assert.ok(zPending.includes("text-[var(--warn-fg)]"));
		assert.ok(zError.includes("text-[var(--bad-fg)]"));
		assert.ok(zNone.includes("text-[var(--muted)]"));

		const closeHtml = renderToStaticMarkup(
			<div>
				<DoctorShiftCloseHeader
					doctorFullName="Д-р Тестов В.Г."
					doctorSpecialtyRu="Терапевт"
					todayLabel="31 декабря"
					onClose={noop}
				/>
				{(["piece_rate", "chair_rental", "salary_plus_bonus"] as const).map((model) => (
					<DoctorShiftCompensationInputs
						key={model}
						compensationModel={model}
						commissionPct={30}
						onSetCommissionPct={noop}
						labDeductionsRub={0}
						onSetLabDeductionsRub={noop}
						fixedRentRub={5000}
						onSetFixedRentRub={noop}
						baseSalaryRub={3000}
						onSetBaseSalaryRub={noop}
					/>
				))}
				<DoctorShiftCloseFooter
					onPrintShiftStatement={noop}
					onSendTelegramSummary={noop}
					onClose={noop}
					onConfirmClose={noop}
				/>
			</div>,
		);
		assert.equal(/var\(--(?:line|paper|paper-soft|muted),/.test(closeHtml), false, "DoctorShiftClose* must not emit legacy var(--token,#hex) fallbacks");
		assert.ok(closeHtml.includes('data-testid="btn-confirm-close-shift-1click"'));
	});

	it("6. ClinicControlPillView & SidebarClinicControlPillView stay calm (0 bounce/pulse, opaque paper backing) across activeCall/offline/reconnecting", () => {
		const headerActiveCall = renderToStaticMarkup(
			<ClinicControlPillView
				isOpen={true}
				status={buildStatus({ activeCall: { id: "call-1" }, pendingMutationCount: 3 })}
				onToggleOpen={noop}
			/>,
		);
		const headerReconnecting = renderToStaticMarkup(
			<ClinicControlPillView
				isOpen={false}
				status={buildStatus({ isOnline: false, isReconnecting: true, isSyncing: false, isShiftOpen: false, syncLatencyMs: null })}
				onToggleOpen={noop}
			/>,
		);
		const headerOffline = renderToStaticMarkup(
			<ClinicControlPillView
				isOpen={false}
				status={buildStatus({ isOnline: false, isReconnecting: false, isSyncing: false, syncLatencyMs: null })}
				onToggleOpen={noop}
			/>,
		);

		for (const [name, html] of [
			["headerActiveCall", headerActiveCall],
			["headerReconnecting", headerReconnecting],
			["headerOffline", headerOffline],
		] as const) {
			assert.equal(html.includes("animate-bounce"), false, `[${name}] must not bounce`);
			assert.equal(html.includes("animate-pulse"), false, `[${name}] must not pulse`);
			assert.equal(html.includes("bg-emerald-500"), false, `[${name}] must not use raw bg-emerald-500`);
			assert.equal(html.includes("text-emerald-500"), false, `[${name}] must not use raw text-emerald-500`);
			assert.equal(html.includes("text-amber-500"), false, `[${name}] must not use raw text-amber-500`);
			assert.equal(html.includes("bg-amber-500/10"), false, `[${name}] must not use raw bg-amber-500/10`);
			assert.equal(html.includes("text-rose-500"), false, `[${name}] must not use raw text-rose-500`);
			assert.ok(html.includes('data-testid="clinic-control-center-trigger"'), `[${name}] preserves testid`);
		}

		assert.ok(headerActiveCall.includes('aria-expanded="true"'));
		assert.ok(headerActiveCall.includes("bg-[var(--ok-bg)] text-[var(--ok-fg)]"), "active call badge must use --ok-bg/--ok-fg");
		assert.ok(headerActiveCall.includes("bg-[var(--warn-bg)] border border-[var(--warn-fg)]/35"), "pending mutation count badge must use --warn-bg/--warn-fg");
		assert.ok(
			headerActiveCall.includes('rounded-full bg-[var(--paper)] ring-1 ring-[var(--ok-fg)]/45'),
			"header activeCall PhoneCall icon wrapper must sit on opaque bg-[var(--paper)] backing (warm_sand AA)",
		);
		assert.ok(headerActiveCall.includes('class="inline-flex rounded bg-[var(--paper)] ml-0.5"'), "pending mutation badge must sit on opaque bg-[var(--paper)] backing");
		assert.ok(headerReconnecting.includes("ring-1 ring-[var(--warn-fg)]/45"), "reconnecting icon uses calm static ring");
		assert.ok(headerOffline.includes("text-[var(--bad-fg)]"), "offline icon uses semantic --bad-fg");

		const sidebarStates = [
			["sidebarCollapsedActive", true, buildStatus({ activeCall: { id: "c1" } })],
			["sidebarCollapsedReconnecting", true, buildStatus({ isOnline: false, isReconnecting: true })],
			["sidebarCollapsedOffline", true, buildStatus({ isOnline: false, isReconnecting: false })],
			["sidebarExpandedActive", false, buildStatus({ activeCall: { id: "c1" } })],
			["sidebarExpandedReconnecting", false, buildStatus({ isOnline: false, isReconnecting: true })],
			["sidebarExpandedOffline", false, buildStatus({ isOnline: false, isReconnecting: false })],
		] as const;

		for (const [name, collapsed, status] of sidebarStates) {
			const html = renderToStaticMarkup(
				<SidebarClinicControlPillView isOpen={false} status={status} onToggleOpen={noop} collapsed={collapsed} />,
			);
			assert.equal(html.includes("animate-bounce"), false, `[${name}] must not bounce`);
			assert.equal(html.includes("animate-pulse"), false, `[${name}] must not pulse`);
			assert.equal(html.includes("bg-emerald-500"), false, `[${name}] must not use bg-emerald-500`);
			assert.equal(html.includes("bg-amber-500"), false, `[${name}] must not use bg-amber-500`);
			assert.equal(html.includes("bg-rose-500"), false, `[${name}] must not use bg-rose-500`);
			assert.ok(html.includes('data-testid="clinic-control-center-trigger"'), `[${name}] preserves testid`);
			if (status.activeCall) {
				assert.ok(html.includes("bg-[var(--paper)]") && html.includes("text-[var(--ok-fg)]"), `[${name}] activeCall phone icon needs opaque backing & --ok-fg`);
			}
			if (!status.isOnline && status.isReconnecting) {
				assert.ok(html.includes("bg-[var(--warn-fg)]"), `[${name}] reconnecting dot must use --warn-fg`);
			}
			if (!status.isOnline && !status.isReconnecting) {
				assert.ok(html.includes("bg-[var(--bad-fg)]"), `[${name}] offline dot must use --bad-fg`);
			}
		}
	});
});

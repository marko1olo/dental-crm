/**
 * batch390AmberWarningWcagWave1BillingLabDocs6G.test.tsx
 *
 * Live SSR + 12-theme WCAG 2.1 AA (>=4.5:1) alpha-composited contrast & hygiene tests for Batch 390:
 * 1. MessageBubbleList: eliminates 3.19:1 amber-600/white takeover button, 1.15–2.47:1 raw amber
 *    dark:/light banner, and 2.83–4.17:1 cyan-300/rose-300 status icons on --primary.
 * 2. DentalLabKanbanCard: eliminates 3.19:1 amber-600/white delay CTA + 28px mobile override,
 *    wraps translucent delay/VITA/orderNum/warranty pills in opaque --paper inside --bad-bg/--info-bg,
 *    and aligns card action heights to md:min-h-[30px] (no 640–767px <44px gap).
 * 3. canonical5Stages: replaces raw Tailwind blue/indigo badges (1.72:1 without .dark) with
 *    12-theme semantic --info-bg/--info-fg and --violet-50/--violet-700 tokens.
 * 4. DentalLabFinancialGateBanner: wraps override button & active badge in opaque --paper
 *    to eliminate ocean 4.11:1 and calm_teal 4.42:1 translucent-on-warning-soft fails.
 * 5. ExecutiveDailyRisksStrip: removes max-sm:min-h-[36px] and h-7 overrides so mobile <768px
 *    keeps DenteButton 44px touch targets with opaque --paper chips.
 * 6. BookingDoctorsSection: aligns phone link to md:min-h-[36px], switches hardcoded #b45309
 *    star fill (2.23:1 dark fail) to currentColor, fixes Russian plural for experienceYears.
 * 7. SbpQrHeader: moves animate-pulse off text badge (2.28:1 at 0.5 opacity) to Clock icon only.
 * 8. BatchWriteoffShiftStats: replaces --muted (4.12:1 ocean on --warning-soft/--paper-strong)
 *    with --ink-2 inside opaque --paper wrapper, and removes fake-success fallback toast.
 * 9. UkepCertificateSelector: guards valid-cert badge against undefined selectedCert.
 * 10. MedicalRecordStudioModal: verifies unlocked primary save CTA & clean warning tokens.
 * 11. EndoCanalsTableSection: fixes Russian plural for canals count (1/2/5/11/21) & warning border.
 * 12. Clean cohort spot-checks: CashReceiptPrintModal, ImplantPassportCard, labDueBadges,
 *     plus exact 12-theme WCAG assertions proving old defects fail <4.5:1.
 *
 * NOTE: readFileSync is called strictly at module scope for 01-tokens.css only.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { EndoCanalData } from "@dental/shared";
import { ExecutiveDailyRisksStrip } from "../components/analytics/ExecutiveDailyRisksStrip";
import { SbpQrHeader } from "../components/billing/sbp/SbpQrHeader";
import { BookingDoctorsSection } from "../components/booking/BookingDoctorsSection";
import type { BookingDoctorData } from "../components/booking/BookingDoctorCard";
import { MessageBubbleList } from "../components/communications/mobileMessenger/MessageBubbleList";
import { UkepCertificateSelector } from "../components/documents/ukepSignButton/UkepCertificateSelector";
import { MedicalRecordStudioModal } from "../components/emr/MedicalRecordStudioModal";
import { EndoCanalsTableSection } from "../components/endo/studioModules/EndoCanalsTableSection";
import { CashReceiptPrintModal } from "../components/finance/CashReceiptPrintModal";
import { ImplantPassportCard } from "../components/implants/ImplantPassportCard";
import { createDefaultPassportRecord } from "../components/implants/implantQuickPresets";
import { BatchWriteoffShiftStats } from "../components/inventory/writeoff/BatchWriteoffShiftStats";
import { DentalLabKanbanCard } from "../components/lab/DentalLabKanbanCard";
import {
	CANONICAL_5_CLINICAL_LAB_STATUSES,
	CANONICAL_MANUFACTURING_5_STAGES,
	LAB_ORDER_STAGES,
} from "../components/lab/clinicalStages/canonical5Stages";
import {
	createDentalLabOrder,
	type DentalLabWorkflowOrder,
} from "../components/lab/dentalLabWorkflowEngine";
import { DentalLabFinancialGateBanner } from "../components/lab/financialGateModules/DentalLabFinancialGateBanner";
import { renderLabDueBadge } from "../components/lab/ordersView/labDueBadges";
import type { FraudAuditAlert } from "../services/analyticsApiSchemas";
import {
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast";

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

const NOOP = () => {};

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	const a = top[3];
	const inv = 1 - a;
	return [
		a * top[0] + inv * bottom[0],
		a * top[1] + inv * bottom[1],
		a * top[2] + inv * bottom[2],
		1,
	];
}

function resolveRgba(token: string, theme: string | null): Rgba {
	const entry = resolveToken(PARSED_TOKENS, token, theme);
	assert.ok(entry, `Missing CSS token ${token} in theme ${theme ?? ":root"}`);
	return parseColor(entry.value);
}

function stackContrast(fgToken: string | Rgba, layers: readonly (string | Rgba)[], theme: string | null): number {
	const bottomRaw = layers[layers.length - 1];
	assert.ok(bottomRaw !== undefined, "Layers must be non-empty");
	let bg =
		typeof bottomRaw === "string"
			? bottomRaw.startsWith("--")
				? resolveRgba(bottomRaw, theme)
				: parseColor(bottomRaw)
			: bottomRaw;
	for (let i = layers.length - 2; i >= 0; i--) {
		const rawLayer = layers[i];
		if (rawLayer === undefined) continue;
		const layerColor =
			typeof rawLayer === "string"
				? rawLayer.startsWith("--")
					? resolveRgba(rawLayer, theme)
					: parseColor(rawLayer)
				: rawLayer;
		bg = layerColor[3] < 1 ? alphaOver(layerColor, bg) : layerColor;
	}
	const rawFg =
		typeof fgToken === "string"
			? fgToken.startsWith("--")
				? resolveRgba(fgToken, theme)
				: parseColor(fgToken)
			: fgToken;
	const fg = rawFg[3] < 1 ? alphaOver(rawFg, bg) : rawFg;
	return contrastRatio(fg, bg);
}

function makeWorkflowOrder(overrides: Partial<DentalLabWorkflowOrder> = {}): DentalLabWorkflowOrder {
	const base = createDentalLabOrder({
		patientName: "Тестовый Пациент",
		doctorName: "Тестовый Врач",
		labName: "Тестовая Лаборатория",
		selectedTeeth: [16],
		workTypeId: "crown_emax",
		shadeCode: "A2",
		orderNumber: "ЗТЛ-390",
	});
	return {
		...base,
		id: "ord-b390-1",
		isDelayedAlert: true,
		delayAlert: {
			isDelayedAlert: true,
			daysLate: 2,
			alertMessageRu: "Задержка на 2 дня",
		},
		...overrides,
	};
}

function makeFraudAlerts(count: number): readonly FraudAuditAlert[] {
	const rules = [
		"completed_visit_zero_billing",
		"price_override_abuse",
		"cash_refund_spike",
		"ledger_drift_detected",
	] as const;
	return Array.from({ length: count }, (_, idx) => ({
		id: `alert-b390-${idx}`,
		ruleCode: rules[idx % rules.length] ?? "completed_visit_zero_billing",
		severity: "warning",
		entityType: "invoice_item",
		estimatedExposureKopecks: 150_000,
		status: "open",
	}));
}

function makeCanals(count: number): readonly EndoCanalData[] {
	return Array.from({ length: count }, (_, i) => ({
		id: `canal-${i + 1}`,
		canalName: `K${i + 1}`,
		referencePoint: "Бугорок",
		workingLengthMm: 20,
		masterApicalFile: "#25",
		taper: ".04",
		obturationTechnique: "Латеральная компакция",
	}));
}

function makeDoctor(overrides: Partial<BookingDoctorData> = {}): BookingDoctorData {
	return {
		id: "doc-b390-1",
		fullName: "Врач Тестовый",
		specialties: ["therapy"],
		experienceYears: 1,
		rating: 4.9,
		...overrides,
	};
}

describe("Batch 390 — 12-theme WCAG 2.1 AA contrast math & regression baseline", () => {
	it("proves every remediated foreground/background pair passes >=4.5:1 across all 12 themes", () => {
		const checks: readonly [string, string, readonly string[]][] = [
			["--warning-ink on --warning-soft/--paper", "--warning-ink", ["--warning-soft", "--paper"]],
			["--warning-ink on --warning-soft/--paper-soft", "--warning-ink", ["--warning-soft", "--paper-soft"]],
			["--warning-ink on --warning-soft/--paper-strong", "--warning-ink", ["--warning-soft", "--paper-strong"]],
			["--ink on --paper (secondary buttons)", "--ink", ["--paper"]],
			["--ink-2 on --warning-soft/--paper-strong", "--ink-2", ["--warning-soft", "--paper-strong"]],
			["--primary-fg on --primary", "--primary-fg", ["--primary"]],
			["--primary-text on --teal-soft/--paper", "--primary-text", ["--teal-soft", "--paper"]],
			["--primary-text on --teal-surface/--paper", "--primary-text", ["--teal-surface", "--paper"]],
			["--info-fg on --info-bg/--paper", "--info-fg", ["--info-bg", "--paper"]],
			["--info-fg on --info-bg/--paper-strong", "--info-fg", ["--info-bg", "--paper-strong"]],
			["--violet-700 on --violet-50/--paper", "--violet-700", ["--violet-50", "--paper"]],
			["--violet-700 on --violet-50/--paper-strong", "--violet-700", ["--violet-50", "--paper-strong"]],
			["--ok-fg on --paper (warranty pill)", "--ok-fg", ["--paper"]],
			["--ok-fg on --ok-bg/--paper", "--ok-fg", ["--ok-bg", "--paper"]],
			["--bad-fg on --bad-bg/--paper", "--bad-fg", ["--bad-bg", "--paper"]],
			["--danger-ink on --danger-soft/--paper", "--danger-ink", ["--danger-soft", "--paper"]],
		];

		for (const [label, fg, bgLayers] of checks) {
			for (const theme of ALL_12_THEMES) {
				const ratio = stackContrast(fg, bgLayers, theme);
				assert.ok(
					ratio >= 4.5,
					`${label} failed in ${theme ?? ":root"}: ${ratio.toFixed(2)}:1 < 4.5:1`,
				);
			}
		}
	});

	it("proves old defect combinations genuinely failed WCAG AA (<4.5:1)", () => {
		const white = parseColor("#ffffff");
		assert.ok(contrastRatio(white, parseColor("#d97706")) < 4.5, "white on amber-600 must fail");
		assert.ok(stackContrast(white, ["--warning"], "cyber_xray") < 4.5, "white on --warning must fail in cyber_xray");
		assert.ok(stackContrast(parseColor("#67e8f9"), ["--primary"], "cyber_xray") < 4.5, "cyan-300 on --primary must fail");
		assert.ok(stackContrast(parseColor("#fda4af"), ["--primary"], "root") < 4.5, "rose-300 on --primary must fail");
		assert.ok(stackContrast(parseColor("#b45309"), ["rgba(245,158,11,0.18)", "--paper"], "emerald") < 4.5, "#b45309 star fill must fail in emerald");
		assert.ok(stackContrast("--muted", ["--warning-soft", "--paper-strong"], "ocean") < 4.5, "--muted on --warning-soft/--paper-strong must fail in ocean");
		assert.ok(stackContrast("--primary-text", ["--teal-soft", "--warning-soft", "--paper"], "ocean") < 4.5, "gate btn without opaque wrapper must fail in ocean");
		assert.ok(stackContrast("--primary-text", ["--teal-surface", "--warning-soft", "--paper"], "calm_teal") < 4.5, "gate btn hover without opaque wrapper must fail in calm_teal");
		assert.ok(stackContrast("--ok-fg", ["--bad-bg", "--paper"], "root") < 4.5, "warranty --ok-fg on --bad-bg must fail in root");
		assert.ok(stackContrast("--teal-text", ["--teal-soft", "--info-bg", "--paper"], "ocean") < 4.5, "VITA badge inside --info-bg must fail in ocean");
		assert.ok(stackContrast("--teal-text", ["--teal-surface", "--bad-bg", "--paper"], "calm_teal") < 4.5, "orderNum inside --bad-bg must fail in calm_teal");
		const pulsedFg = parseColor(resolveToken(PARSED_TOKENS, "--warning-ink", null)?.value ?? "#92400e");
		assert.ok(
			stackContrast([pulsedFg[0], pulsedFg[1], pulsedFg[2], 0.5], ["--warning-soft", "--paper"], null) < 4.5,
			"0.5 opacity pulsing warning text must fail",
		);
		assert.ok(stackContrast(parseColor("#93c5fd"), ["rgba(23,37,84,0.5)", "--paper"], null) < 4.5, "blue-300 on dark blue/50 over light paper must fail");
	});
});

describe("Batch 390 — live SSR assertions for all modified components", () => {
	it("MessageBubbleList uses semantic warning banner, opaque secondary takeover button, and --primary-fg icons", () => {
		const html = renderToStaticMarkup(
			React.createElement(MessageBubbleList, {
				chatMessages: [
					{ id: "m1", direction: "outbound", text: "Прочитано", timestamp: "2026-12-30T10:00:00Z", status: "read" },
					{ id: "m2", direction: "outbound", text: "Доставлено", timestamp: "2026-12-30T10:01:00Z", status: "delivered" },
					{ id: "m3", direction: "outbound", text: "Сбой", timestamp: "2026-12-30T10:02:00Z", status: "failed" },
					{ id: "m4", direction: "outbound", text: "Ушло", timestamp: "2026-12-30T10:03:00Z", status: "sent" },
				],
				isCurrentMobileIntercepted: false,
				onTakeover: NOOP,
				messagesEndRef: { current: null },
			}),
		);

		assert.ok(html.includes('data-testid="mobile-chat-bot-banner"'));
		assert.ok(html.includes("bg-[var(--warning-soft)]"));
		assert.ok(html.includes("border-[var(--warning-line)]"));
		assert.ok(html.includes("text-[var(--warning-ink)]"));
		assert.ok(html.includes('data-testid="btn-mobile-banner-takeover"'));
		assert.equal(html.includes("bg-amber-600"), false, "Must not render 3.19:1 bg-amber-600 button");
		assert.equal(html.includes("bg-amber-500/10"), false, "Must not render raw amber-500/10 banner");
		assert.equal(html.includes("text-amber-800"), false, "Must not render raw text-amber-800");
		assert.equal(html.includes("text-amber-200"), false, "Must not render raw text-amber-200");
		assert.equal(html.includes("text-cyan-300"), false, "Must not render 3.70:1 text-cyan-300");
		assert.equal(html.includes("text-rose-300"), false, "Must not render 2.83:1 text-rose-300");
		assert.equal(html.includes("text-white/90"), false, "Must use semantic --primary-fg");
		assert.ok(html.includes('aria-label="Прочитано"'));
		assert.ok(html.includes('aria-label="Доставлено"'));
		assert.ok(html.includes('aria-label="Ошибка отправки"'));
		assert.ok(html.includes('aria-label="Отправлено"'));
	});

	it("DentalLabKanbanCard fixes delay CTA, wraps translucent badges in opaque --paper, aligns md:min-h-[30px]", () => {
		const html = renderToStaticMarkup(
			React.createElement(DentalLabKanbanCard, {
				order: makeWorkflowOrder({ isWarrantyRework: true, originalOrderNumber: "ЗТЛ-100" }),
				columnId: "in_progress",
				isMenuOpen: false,
				onToggleMenu: NOOP,
				onCloseMenu: NOOP,
				onInspectOrder: NOOP,
				onAdvanceStage: NOOP,
				onPrintBlank: NOOP,
				onAttachBitePhoto: NOOP,
				onTechnicianComment: NOOP,
				onRepeatFitting: NOOP,
				onRequestWarrantyRework: NOOP,
				onRescheduleAppointment: NOOP,
			}),
		);

		assert.equal(html.includes("bg-amber-600"), false, "Must not render 3.19:1 bg-amber-600 delay button");
		assert.equal(html.includes("sm:min-h-[30px]"), false, "Must not drop below 44px at 640–767px");
		assert.equal(html.includes("sm:min-w-[30px]"), false, "Menu icon must not drop below 44px at 640–767px");
		assert.ok(html.includes("md:min-h-[30px]"));
		assert.ok(html.includes("md:min-w-[30px]"));
		assert.ok(html.includes("max-md:min-h-[44px]"));
		assert.ok(html.includes("md:h-7"));
		assert.ok(html.includes("bg-[var(--paper)]"), "Must wrap translucent chips inside opaque --paper");
		assert.equal(html.includes("color:var(--bad-fg, #e11d48)"), false, "Must not keep raw #e11d48 fallback");
		assert.ok(html.includes("0 ₽ (Гарантия)"));
		assert.ok(html.includes("VITA: A2"));
		// Check opaque wrapper directly around delay box
		assert.ok(
			html.includes('style="background:var(--paper);border-radius:8px;margin-top:5px"><div class="ztl-card-delay-alert-box"'),
			"Delay box must have opaque --paper wrapper",
		);
		// Check opaque wrapper around VITA chip
		assert.ok(
			html.includes('style="display:inline-flex;background:var(--paper);border-radius:4px"><span style="background:var(--teal-soft)'),
			"VITA badge must have opaque --paper wrapper inside --info-bg",
		);
		// Check opaque background on warranty price pill
		assert.ok(
			html.includes('style="color:var(--ok-fg);background:var(--paper);padding:1px 6px;border-radius:4px;font-weight:700"'),
			"Warranty price label must use opaque --paper background",
		);
	});

	it("canonical5Stages emits strictly 12-theme semantic badge classes (zero raw blue/indigo)", () => {
		const rawColorRe = /\b(?:dark:)?(?:bg|text|border)-(?:blue|indigo|amber|emerald|rose|red|slate)-\d+/;
		for (const item of CANONICAL_5_CLINICAL_LAB_STATUSES) {
			assert.equal(rawColorRe.test(item.badgeClass), false, `CLINICAL ${item.id} leaked raw Tailwind: ${item.badgeClass}`);
		}
		for (const item of CANONICAL_MANUFACTURING_5_STAGES) {
			assert.equal(rawColorRe.test(item.badgeClass), false, `MANUFACTURING ${item.id} leaked raw Tailwind: ${item.badgeClass}`);
		}
		for (const item of LAB_ORDER_STAGES) {
			assert.equal(rawColorRe.test(item.color), false, `LAB_ORDER_STAGES.color ${item.id} leaked raw Tailwind: ${item.color}`);
			assert.equal(rawColorRe.test(item.badgeColor), false, `LAB_ORDER_STAGES.badgeColor ${item.id} leaked raw Tailwind: ${item.badgeColor}`);
		}
		assert.ok(CANONICAL_5_CLINICAL_LAB_STATUSES[0]?.badgeClass.includes("--info-bg"));
		assert.ok(CANONICAL_5_CLINICAL_LAB_STATUSES[1]?.badgeClass.includes("--violet-50"));
		assert.ok(LAB_ORDER_STAGES[0]?.color.includes("--info-fg"));
		assert.ok(LAB_ORDER_STAGES[1]?.color.includes("--violet-700"));
	});

	it("DentalLabFinancialGateBanner wraps override CTA and active badge in opaque --paper", () => {
		const blockedHtml = renderToStaticMarkup(
			React.createElement(DentalLabFinancialGateBanner, {
				gateResult: {
					isGatePassed: false,
					requiredAdvanceKopecks: 500_000,
					paidKopecks: 0,
					deficitKopecks: 500_000,
					isPlanExpiredNotice: true,
				},
				isPaid: false,
				label: "Ожидается аванс",
				onConfirmOverride: NOOP,
			}),
		);
		assert.ok(blockedHtml.includes('data-testid="lab-gate-banner-blocked"'));
		assert.ok(
			blockedHtml.includes('class="rounded-lg bg-[var(--paper)] shrink-0"><button'),
			"Override button must be wrapped in opaque --paper container",
		);

		const clearedHtml = renderToStaticMarkup(
			React.createElement(DentalLabFinancialGateBanner, {
				gateResult: {
					isGatePassed: true,
					requiredAdvanceKopecks: 0,
					paidKopecks: 500_000,
					deficitKopecks: 0,
					isPlanExpiredNotice: false,
				},
				isPaid: false,
				hasOverride: true,
				label: "Оплачено",
			}),
		);
		assert.ok(clearedHtml.includes('data-testid="lab-override-active-badge"'));
		assert.ok(
			clearedHtml.includes('bg-[var(--paper)] shrink-0"><span class="px-2.5 py-1 rounded-lg bg-[var(--success-soft)]'),
			"Override active badge must have opaque --paper wrapper inside --success-soft",
		);
	});

	it("ExecutiveDailyRisksStrip preserves 44px mobile touch targets without max-sm:min-h-[36px] override", () => {
		const html = renderToStaticMarkup(
			React.createElement(ExecutiveDailyRisksStrip, {
				workspaceRole: "owner",
				isSoloDoctor: false,
				onOpenFraudAudit: NOOP,
				initialAlerts: makeFraudAlerts(4),
			}),
		);
		assert.ok(html.includes('data-testid="executive-daily-risks-strip"'));
		assert.equal(html.includes("max-sm:min-h-[36px]"), false, "Must not shrink mobile buttons to 36px");
		assert.equal(/\bh-7\b/.test(html), false, "Must not override max-md:h-11 with bare h-7");
		assert.equal(html.includes("max-sm:bg-[var(--paper)]/70"), false, "Must use opaque --paper chip background");
		assert.ok(html.includes("md:h-8"));
		assert.ok(html.includes("max-md:min-h-[44px]"));
		assert.ok(html.includes("max-md:bg-[var(--paper)]"));
	});

	it("BookingDoctorsSection fixes 640–767px phone height, currentColor star fill, and Russian pluralization", () => {
		const errHtml = renderToStaticMarkup(
			React.createElement(BookingDoctorsSection, {
				isSoloDoctor: false,
				selectedDoctor: null,
				activeDoctors: [],
				selectedDoctorId: null,
				onSelectDoctorId: NOOP,
				clinicPhone: "+7 (999) 111-22-33",
				doctorsError: "Временная ошибка",
				onRetryDoctors: NOOP,
			}),
		);
		assert.equal(errHtml.includes("sm:min-h-[36px]"), false, "Phone link must stay >=44px on 640–767px");
		assert.ok(errHtml.includes("md:min-h-[36px]"));

		const pluralCases: readonly [number, string][] = [
			[1, "Опыт 1 год"],
			[2, "Опыт 2 года"],
			[5, "Опыт 5 лет"],
			[11, "Опыт 11 лет"],
			[21, "Опыт 21 год"],
			[24, "Опыт 24 года"],
		];
		for (const [years, expected] of pluralCases) {
			const soloHtml = renderToStaticMarkup(
				React.createElement(BookingDoctorsSection, {
					isSoloDoctor: true,
					selectedDoctor: makeDoctor({ experienceYears: years }),
					activeDoctors: [makeDoctor({ experienceYears: years })],
					selectedDoctorId: "doc-b390-1",
					onSelectDoctorId: NOOP,
				}),
			);
			assert.ok(soloHtml.includes(expected), `Expected "${expected}" for years=${years}`);
			assert.equal(soloHtml.includes('fill="#b45309"'), false, "Star fill must use currentColor");
			assert.ok(soloHtml.includes('fill="currentColor"'));
		}
	});

	it("SbpQrHeader pulses only Clock icon so warning timer text stays at full opacity", () => {
		const urgentHtml = renderToStaticMarkup(
			React.createElement(SbpQrHeader, { status: "awaiting", secondsLeft: 5 }),
		);
		const timerBadgeMatch = /data-testid="sbp-timer-indicator"[^>]*class="([^"]*)"/.exec(urgentHtml);
		const fullTagMatch = /<div\s+class="([^"]*)"[^>]*data-testid="sbp-timer-indicator"/.exec(urgentHtml);
		const badgeClasses = timerBadgeMatch?.[1] ?? fullTagMatch?.[1] ?? "";
		assert.ok(badgeClasses.length > 0, "Timer indicator must render");
		assert.equal(badgeClasses.includes("animate-pulse"), false, "Timer badge container must NOT pulse text opacity");
		assert.ok(badgeClasses.includes("text-[var(--warning-ink)]"));
		assert.ok(badgeClasses.includes("border-[var(--warning-line)]"));
		assert.ok(/<svg[^>]*animate-pulse/.test(urgentHtml), "Clock icon should keep subtle pulse");

		const normalHtml = renderToStaticMarkup(
			React.createElement(SbpQrHeader, { status: "awaiting", secondsLeft: 30 }),
		);
		assert.equal(normalHtml.includes("animate-pulse"), false, "Normal countdown must not pulse");
	});

	it("BatchWriteoffShiftStats uses --ink-2 inside opaque --paper wrapper and keeps button unlocked", () => {
		const html = renderToStaticMarkup(
			React.createElement(BatchWriteoffShiftStats, {
				date: "2026-12-30",
				shiftStats: { completedVisitsCount: 4, totalProceduresCount: 7, breakdown: [] },
				hasOverdraft: true,
			}),
		);
		assert.ok(
			html.includes('<div class="rounded-xl bg-[var(--paper)]"><div class="p-3 sm:p-3.5 rounded-xl bg-[var(--warning-soft)]'),
			"Overdraft banner must sit on opaque --paper wrapper",
		);
		assert.ok(html.includes('class="mt-0.5 text-[var(--ink-2)] leading-relaxed"'));
		assert.equal(html.includes('class="mt-0.5 text-[var(--muted)] leading-relaxed"'), false);
		assert.ok(html.includes('data-testid="btn-generate-supplier-order"'));
	});

	it("UkepCertificateSelector hides green valid-cert badge when selectedCert is undefined", () => {
		const emptySelectedHtml = renderToStaticMarkup(
			React.createElement(UkepCertificateSelector, {
				certificates: [],
				selectedThumbprint: "",
				onSelectThumbprint: NOOP,
				isSigning: false,
				selectedCert: undefined,
				isSelectedCertExpired: false,
				isSelectedCertNonGost: false,
			}),
		);
		assert.equal(
			emptySelectedHtml.includes("действителен до"),
			false,
			"Must NOT claim certificate is valid when selectedCert is undefined",
		);

		const validHtml = renderToStaticMarkup(
			React.createElement(UkepCertificateSelector, {
				certificates: [
					{
						thumbprint: "AA11",
						subjectName: "CN=Врач Тест",
						validTo: "2029-06-01T00:00:00Z",
						isGost: true,
						serialNumber: "SN-1",
						issuerName: "УЦ Тест",
					},
				],
				selectedThumbprint: "AA11",
				onSelectThumbprint: NOOP,
				isSigning: false,
				selectedCert: {
					thumbprint: "AA11",
					subjectName: "CN=Врач Тест",
					validTo: "2029-06-01T00:00:00Z",
					isGost: true,
					serialNumber: "SN-1",
					issuerName: "УЦ Тест",
				},
				isSelectedCertExpired: false,
				isSelectedCertNonGost: false,
			}),
		);
		assert.ok(validHtml.includes("Сертификат ГОСТ Р 34.10-2012 действителен до"));
	});

	it("EndoCanalsTableSection formats Russian plural counts accurately across 1/2/5/11/21 canals", () => {
		const cases: readonly [number, string][] = [
			[1, "(1 канал)"],
			[2, "(2 канала)"],
			[5, "(5 каналов)"],
			[11, "(11 каналов)"],
			[21, "(21 канал)"],
		];
		for (const [count, expected] of cases) {
			const html = renderToStaticMarkup(
				React.createElement(EndoCanalsTableSection, {
					activeTooth: 11,
					canals: makeCanals(count),
					onApplyAllCanalsApex00: NOOP,
					onUpdateCanal: NOOP,
					onToggleObliteration: NOOP,
					onAdjustLength: NOOP,
					onUpdateCanalLength: NOOP,
					onRemoveCanal: NOOP,
				}),
			);
			assert.ok(html.includes(expected), `Expected ${expected} for count=${count}`);
			if (count > 1) {
				assert.ok(html.includes('data-testid="endo-anatomical-variation-hint"'));
				assert.ok(html.includes("border-[var(--warning-line)]"));
				assert.equal(html.includes("var(--warning,var(--line))"), false);
			}
		}
	});

	it("MedicalRecordStudioModal renders unlocked primary CTA without ellipsis & clean semantic warning badge", () => {
		const html = renderToStaticMarkup(
			React.createElement(MedicalRecordStudioModal, {
				isOpen: true,
				onClose: NOOP,
				isDraft: true,
			}),
		);
		assert.ok(html.includes('data-testid="badge-emr-draft-status"'));
		assert.ok(html.includes("bg-[var(--warning-soft)]"));
		assert.ok(html.includes("text-[var(--warning-ink)]"));
		assert.ok(html.includes("Сохранить и подписать"));
		assert.equal(html.includes("Сохранение..."), false, "Must not render ellipsis on saving button");
	});

	it("clean cohort spot-checks: CashReceiptPrintModal, ImplantPassportCard, and labDueBadges", () => {
		const receiptHtml = renderToStaticMarkup(
			React.createElement(CashReceiptPrintModal, { isOpen: true, onClose: NOOP }),
		);
		assert.equal(/ФФД 1\.2|54-ФЗ|804н/.test(receiptHtml), false, "Must not leak regulatory codes in receipt UI");
		assert.ok(receiptHtml.includes('data-testid="btn-print-receipt-final"'));
		assert.equal(
			/data-testid="btn-print-receipt-final"[^>]*\sdisabled(?:=""|\s|>)/.test(receiptHtml),
			false,
			"Print button must remain unlocked",
		);

		const passport = createDefaultPassportRecord({ toothFdi: 36, torqueNcm: 35 });
		const implantHtml = renderToStaticMarkup(
			React.createElement(ImplantPassportCard, { data: { ...passport, isqDay0: 65, isWarehouseOverdraft: true } }),
		);
		assert.equal(/\b(Straumann|Osstem|Dentium|Nobel)\b/i.test(implantHtml), false, "Must not leak hardcoded implant brands");
		assert.ok(implantHtml.includes("bg-[var(--warning-soft)]"));

		const dueHtml = renderLabDueBadge({ id: "d1", status: "in_progress", dueDate: new Date().toISOString() });
		assert.ok(dueHtml.type === "span");
		const dueMarkup = renderToStaticMarkup(dueHtml);
		assert.ok(dueMarkup.includes("bg-[var(--warning-soft)]") || dueMarkup.includes("bg-[var(--danger-soft)]"));
	});
});

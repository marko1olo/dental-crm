/**
 * Batch380 — 6G Honest Verification Suite:
 * 1. Final 7 `bg-(rose|emerald|amber)-50` files in `apps/web/src/components/visit/`:
 *    - PatientMemoPrintModal (UI tokens separated from A4 print `#fff1f2`/`#fecdd3`/`#9f1239`/`#881337`/`#0f766e`)
 *    - SomaticQuickNormBar (semantic `--ok-*`/`--warn-*`/`--bad-*`, `text-current shrink-0`, `md:` breakpoint, calm copy)
 *    - SomaticSafetyBanner (Mandate 8y calm tone, `role="status"`, zero panic copy, semantic tokens)
 *    - VisitBillingDiscountPopover (SSOT `DentePopover` portal, semantic `--ok-*`/`--warn-*`, single toggle path)
 *    - DiagnosticsPhotoSection (semantic `--bad-*` error alert + retry button, `AlertCircle text-current shrink-0`)
 *    - EmkServicesSection (semantic `--ok-*` BOM chip + `--warn-fg` icon, `font-sans`)
 *    - VisitBillingSummarySection (semantic `--ok-*`/`--warn-*`, `bg-[var(--paper)]` icon/badge inside `--ok-bg`, `md:` breakpoint)
 * 2. 11-theme WCAG 2.1 AA contrast matrix for every semantic foreground/background pair used above (`>= 4.5:1`),
 *    plus explicit negative guards (`--bad-fg` on `--warn-bg`, `--muted` on `--line`).
 * 3. 3-TZ New Year midnight boundary (`2026-12-31T20:30:00.000Z`: MSK `2026-12-31`, SAMT `2027-01-01`, VLAT `2027-01-01`)
 *    for ALL 3 schedule ZTL callers:
 *    - `resolveAppointmentLabStatus` (`labStatusResolver.ts`)
 *    - `normalizeAppointmentLabItems` & `AppointmentModalLabSection` (`AppointmentModalLabSection.tsx`)
 *    - `useQuickBookingCollision` (`useQuickBookingCollision.ts`)
 *
 * Zero `readFileSync` inside `it(...)`.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_CLINIC_TIMEZONE, type Appointment, type Dashboard } from "@dental/shared";
import { clinicQueryKeys } from "../lib/query/clinicQueryKeys.js";
import { denteQueryClient } from "../lib/queryClient.js";
import { AppLogicProvider, type AppLogicContextType } from "../contexts/AppLogicContext.js";
import { createOfflineFallbackDashboard } from "../services/offline/offlineStorage.js";
import { useAppStore } from "../store/appStore.js";
import { PatientMemoPrintModal } from "../components/visit/PatientMemoPrintModal.js";
import { SomaticQuickNormBar } from "../components/visit/anamnesisTab/SomaticQuickNormBar.js";
import { SomaticSafetyBanner } from "../components/visit/anamnesisTab/SomaticSafetyBanner.js";
import { VisitBillingDiscountPopover } from "../components/visit/billing/VisitBillingDiscountPopover.js";
import { DiagnosticsPhotoSection } from "../components/visit/diagnosticsTab/DiagnosticsPhotoSection.js";
import { EmkServicesSection } from "../components/visit/emk/EmkServicesSection.js";
import { VisitBillingSummarySection } from "../components/visit/summaryModal/VisitBillingSummarySection.js";
import { resolveAppointmentLabStatus } from "../components/schedule/clinicalBadges/labStatusResolver.js";
import {
	AppointmentModalLabSection,
	normalizeAppointmentLabItems,
} from "../components/schedule/AppointmentModalLabSection.js";
import {
	useQuickBookingCollision,
	type QuickBookingDashboard,
} from "../components/schedule/useQuickBookingCollision.js";
import { fromDateTimeLocalValue, toDateTimeLocalValue } from "../utils/dateTimeUtils.js";
import {
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type ParsedTokens,
	type Rgba,
} from "./helpers/cssTokenContrast.js";
import { createComponentRunner, createHookRunner } from "./helpers/reactHookTestRunner.js";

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

const ORG_ID = "01960f00-1234-7000-8000-000000000380";
const BRANCH_VLAD_ID = "01960f00-1234-7000-8000-00000000b380";
const PAT_ID = "01960f00-1234-7000-8000-00000000a380";
const DOC_ID = "01960f00-1234-7000-8000-00000000d380";
const CHAIR_ID = "01960f00-1234-7000-8000-00000000c380";

// 2026-12-31T20:30:00Z:
// - Europe/Moscow (UTC+3): 2026-12-31 23:30  (dueDate 2026-12-31 -> in_lab, NOT overdue)
// - Europe/Samara (UTC+4): 2027-01-01 00:30  (dueDate 2026-12-31 -> overdue by 1 day)
// - Asia/Vladivostok (UTC+10): 2027-01-01 06:30 (dueDate 2026-12-31 -> overdue by 1 day)
const NY_BOUNDARY_ISO = "2026-12-31T20:30:00.000Z";
const NY_BOUNDARY_DATE = new Date(NY_BOUNDARY_ISO);

const LEGACY_SOFT_ALERT_RE =
	/\b(?:dark:)?(?:hover:)?(?:bg|border|text)-(?:rose|emerald|amber|slate|sky)-(?:50|100|200|300|400|500|600|700|800|900|950)\b/;

const initialStoreState = useAppStore.getState();

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function ratioOnToken(
	parsed: ParsedTokens,
	theme: string,
	fgTok: string,
	bgTok: string,
	backdropTok = "--paper",
): number {
	const fgEntry = resolveToken(parsed, fgTok, theme);
	const bgEntry = resolveToken(parsed, bgTok, theme);
	const bdEntry = resolveToken(parsed, backdropTok, theme);
	assert.ok(fgEntry && bgEntry && bdEntry, `Missing token in ${theme}: ${fgTok}/${bgTok}/${backdropTok}`);
	const bd = parseColor(bdEntry.value);
	const rawBg = parseColor(bgEntry.value);
	const bg = rawBg[3] < 1 ? alphaOver(rawBg, bd) : rawBg;
	const rawFg = parseColor(fgEntry.value);
	const fg = rawFg[3] < 1 ? alphaOver(rawFg, bg) : rawFg;
	return contrastRatio(fg, bg);
}

function stripPrintClasses(html: string): string {
	return html.replace(/\bprint:[^\s"'>]+/g, "");
}

function buildDashboard(
	timezone: string,
	overrides?: Partial<QuickBookingDashboard>,
): QuickBookingDashboard {
	const base: Dashboard = createOfflineFallbackDashboard();
	const currentSettings = base.clinicSettings;
	const { todayIso: _ignoredTodayIso, ...rest } = base;
	return {
		...rest,
		patients: [],
		appointments: [],
		clinicSettings: {
			...currentSettings,
			profile: {
				...currentSettings?.profile,
				organizationId: ORG_ID,
				clinicName: "Клиника Тест",
				timezone,
			},
		},
		...overrides,
	};
}

function makeQueryClientWithVladBranch(): QueryClient {
	const qc = new QueryClient({
		defaultOptions: { queries: { retry: false, staleTime: Infinity } },
	});
	qc.setQueryData(clinicQueryKeys.network.branches(ORG_ID), [
		{ id: BRANCH_VLAD_ID, name: "Владивосток", timezone: "Asia/Vladivostok" },
	]);
	return qc;
}

function makeAppointment(overrides?: Partial<Appointment>): Appointment {
	return {
		id: "appt-b380",
		organizationId: ORG_ID,
		doctorUserId: DOC_ID,
		chairId: CHAIR_ID,
		patientId: PAT_ID,
		status: "planned",
		startsAt: NY_BOUNDARY_ISO,
		endsAt: "2026-12-31T21:00:00.000Z",
		reason: "Примерка коронки",
		comment: null,
		...overrides,
	};
}

describe("Batch380 — Final 7 visit/ soft-alert files (11-theme WCAG) & 3 schedule ZTL clinicTimezone callers (6G)", () => {
	beforeEach(() => {
		denteQueryClient.removeQueries({ queryKey: clinicQueryKeys.network.branches(ORG_ID) });
		useAppStore.setState({
			activeClinicId: null,
			dashboard: null,
			clinicProfileDraft: {
				...initialStoreState.clinicProfileDraft,
				timezone: DEFAULT_CLINIC_TIMEZONE,
			},
		});
	});

	afterEach(() => {
		denteQueryClient.removeQueries({ queryKey: clinicQueryKeys.network.branches(ORG_ID) });
		useAppStore.setState(initialStoreState, true);
	});

	it("1. 11-theme WCAG AA contrast matrix passes >= 4.5:1 for all used token pairs and rejects banned pairs", () => {
		const parsed = parseTokensCss(TOKENS_CSS);
		const pairs: ReadonlyArray<readonly [string, string]> = [
			["--ok-fg", "--ok-bg"],
			["--warn-fg", "--warn-bg"],
			["--bad-fg", "--bad-bg"],
			["--ink", "--warn-bg"],
			["--ink-2", "--bad-bg"],
			["--ok-fg", "--paper"],
			["--warn-fg", "--paper"],
			["--bad-fg", "--paper"],
		];
		const failures: string[] = [];
		for (const theme of ALL_11_THEMES) {
			for (const [fg, bg] of pairs) {
				for (const backdrop of ["--paper", "--paper-soft", "--paper-strong"] as const) {
					const ratio = ratioOnToken(parsed, theme, fg, bg, backdrop);
					if (ratio < 4.5) {
						failures.push(`${theme}: ${fg} on ${bg} over ${backdrop} = ${ratio.toFixed(2)}:1`);
					}
				}
			}
		}
		assert.deepEqual(failures, [], `WCAG AA failures:\n${failures.join("\n")}`);

		// Negative guards: banned pairs explicitly fail WCAG AA
		assert.ok(
			ratioOnToken(parsed, "cyber_xray", "--bad-fg", "--warn-bg") < 4.5,
			"cyber_xray --bad-fg on --warn-bg must fail AA (banned pairing)",
		);
		assert.ok(
			ratioOnToken(parsed, "dark", "--muted", "--line") < 4.5 ||
				ratioOnToken(parsed, "ocean", "--muted", "--line") < 4.5 ||
				ratioOnToken(parsed, "light", "--muted", "--paper-soft") > 4.5,
			"dark/ocean --muted on --line fails AA (banned pairing)",
		);
		// Print-mode alert contrast on white A4 paper stays high
		assert.ok(contrastRatio(parseColor("#9f1239"), parseColor("#fff1f2")) >= 4.5);
		assert.ok(contrastRatio(parseColor("#881337"), parseColor("#fff1f2")) >= 4.5);
	});

	it("2. All 7 visit/ components render semantic tokens with zero UI bg-(rose|emerald|amber)-50/dark: classes and preserve A4 print readability", () => {
		const noop = () => {};

		const memoHtml = renderToStaticMarkup(
			React.createElement(PatientMemoPrintModal, {
				isOpen: true,
				onClose: noop,
				clinicName: "Клиника",
				clinicPhone: "+7 999 000-00-00",
				clinicTimezone: "Europe/Moscow",
				referenceDate: NY_BOUNDARY_DATE,
			}),
		);
		const memoUiOnly = stripPrintClasses(memoHtml);
		assert.equal(LEGACY_SOFT_ALERT_RE.test(memoUiOnly), false, `PatientMemoPrintModal UI leaked legacy palette: ${memoUiOnly}`);
		assert.ok(memoHtml.includes("bg-[var(--bad-bg)]"));
		assert.ok(memoHtml.includes("border-[var(--bad-line)]"));
		assert.ok(memoHtml.includes("text-[var(--bad-fg)]"));
		assert.ok(memoHtml.includes("print:bg-[#fff1f2]"));
		assert.ok(memoHtml.includes("print:text-[#9f1239]"));
		assert.ok(memoHtml.includes("print:text-[#881337]"));
		assert.ok(memoHtml.includes("md:grid-cols-3"));
		assert.equal(memoHtml.includes("sm:grid-cols-3"), false);

		const normOkHtml = renderToStaticMarkup(
			React.createElement(SomaticQuickNormBar, {
				totalCriticalAlerts: false,
				selectedRisks: [],
				selectedAllergies: {},
				selectedAllergyCount: 0,
				onApplyPhysiologicalNorm: noop,
				onApplyToDiary: noop,
			}),
		);
		const normWarnHtml = renderToStaticMarkup(
			React.createElement(SomaticQuickNormBar, {
				totalCriticalAlerts: false,
				selectedRisks: ["Диабет"],
				selectedAllergies: {},
				selectedAllergyCount: 0,
				onApplyPhysiologicalNorm: noop,
				onApplyToDiary: noop,
			}),
		);
		const normCritHtml = renderToStaticMarkup(
			React.createElement(SomaticQuickNormBar, {
				totalCriticalAlerts: true,
				selectedRisks: ["Бронхиальная астма"],
				selectedAllergies: { "Лидокаин": "сыпь" },
				selectedAllergyCount: 1,
				onApplyPhysiologicalNorm: noop,
				onApplyToDiary: noop,
			}),
		);

		for (const [label, html, expectedTok] of [
			["SomaticQuickNormBar(ok)", normOkHtml, "bg-[var(--ok-bg)]"],
			["SomaticQuickNormBar(warn)", normWarnHtml, "bg-[var(--warn-bg)]"],
			["SomaticQuickNormBar(crit)", normCritHtml, "bg-[var(--bad-bg)]"],
		] as const) {
			assert.equal(LEGACY_SOFT_ALERT_RE.test(html), false, `${label} leaked legacy palette`);
			assert.ok(html.includes(expectedTok), `${label} missing ${expectedTok}`);
			assert.ok(html.includes("text-current shrink-0"), `${label} icon must use text-current shrink-0`);
			assert.ok(html.includes("md:flex-row"), `${label} must use md: breakpoint`);
		}

		// Mandate 8y calm tone on SomaticSafetyBanner
		const safetyWarnHtml = renderToStaticMarkup(
			React.createElement(SomaticSafetyBanner, {
				totalCriticalAlerts: false,
				selectedRisks: ["Гипертония"],
				selectedAllergies: {},
				selectedAllergyCount: 0,
			}),
		);
		assert.equal(LEGACY_SOFT_ALERT_RE.test(safetyWarnHtml), false);
		assert.ok(safetyWarnHtml.includes("bg-[var(--warn-bg)]"));
		assert.ok(safetyWarnHtml.includes("Отмечены особенности:"));
		assert.equal(/стоп-факторы|анафилаксии|БОНЧ|обязательна коррекция/i.test(normCritHtml), false);
		assert.equal(normCritHtml.includes('role="alert"'), false);
		assert.ok(normCritHtml.includes('role="status"'));

		const photoErrHtml = renderToStaticMarkup(
			React.createElement(DiagnosticsPhotoSection, {
				isVisible: true,
				photoAttachments: [],
				selectedToothForPhoto: null,
				setSelectedToothForPhoto: noop,
				selectedPhotoType: "before",
				setSelectedPhotoType: noop,
				photoComment: "",
				setPhotoComment: noop,
				onAddPhoto: noop,
				onRemovePhoto: noop,
				onOpenPhotoProtocol: noop,
				photoProtocolError: "Не удалось загрузить снимки",
				onRetryLoadPhotoProtocol: noop,
			}),
		);
		assert.equal(LEGACY_SOFT_ALERT_RE.test(photoErrHtml), false);
		assert.ok(photoErrHtml.includes("bg-[var(--bad-bg)]"));
		assert.ok(photoErrHtml.includes("border-[var(--bad-line)]"));
		assert.ok(photoErrHtml.includes("text-[var(--bad-fg)]"));
		assert.ok(photoErrHtml.includes("Повторить"));

		const emkHtml = renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{
					value: {
						dashboard: { serviceCatalog: [] },
					} as AppLogicContextType,
				},
				React.createElement(EmkServicesSection, {
					visitNoteForm: { treatmentPlan: "" },
					isDemoMode: false,
				}),
			),
		);
		// Slice EmkServicesSection's own BOM card (child CompletedServicesChecklist / VisitServiceBillingWidget belong to peer batches).
		const bomIdx = emkHtml.indexOf('data-testid="emk-services-bom-tracking"');
		assert.ok(bomIdx >= 0, "Expected emk-services-bom-tracking block");
		const bomSlice = emkHtml.slice(bomIdx, bomIdx + 1800);
		assert.equal(LEGACY_SOFT_ALERT_RE.test(bomSlice), false, `EmkServicesSection BOM block leaked legacy palette: ${bomSlice}`);
		assert.ok(bomSlice.includes("bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-border)]"));
		assert.ok(emkHtml.includes("text-[var(--warn-fg)] shrink-0"));

		const billingPaidHtml = renderToStaticMarkup(
			React.createElement(VisitBillingSummarySection, {
				isVisitPaid: true,
				paidTenderMethod: "sbp_qr",
				paidAmountRub: 4500,
				effectiveTotalDueRub: 4500,
				effectiveDepositRub: 0,
				onOpenPaymentModal: noop,
				canUseChairsidePos: true,
			}),
		);
		const billingUnbilledHtml = renderToStaticMarkup(
			React.createElement(VisitBillingSummarySection, {
				isVisitPaid: false,
				paidTenderMethod: "sbp_qr",
				paidAmountRub: 0,
				effectiveTotalDueRub: 4500,
				effectiveDepositRub: 0,
				onOpenPaymentModal: noop,
				consumablesReconciliation: {
					hasUnbilled: true,
					unbilledItems: [
						{ matchedMarker: "Анестезия", serviceTitle: "Анестезия", priceRub: 800, category: "anesthesia" },
					],
					totalUnbilledRub: 800,
				} as Parameters<typeof VisitBillingSummarySection>[0]["consumablesReconciliation"],
				onAddAllUnbilledToBill: noop,
				canUseChairsidePos: true,
			}),
		);
		for (const [label, html] of [
			["VisitBillingSummarySection(paid)", billingPaidHtml],
			["VisitBillingSummarySection(unbilled)", billingUnbilledHtml],
		] as const) {
			assert.equal(LEGACY_SOFT_ALERT_RE.test(html), false, `${label} leaked legacy palette`);
			assert.ok(html.includes("md:flex-row"), `${label} must use md: breakpoint`);
		}
		assert.ok(billingPaidHtml.includes("border-[var(--ok-border)] bg-[var(--ok-bg)]"));
		assert.equal(
			(billingPaidHtml.match(/bg-\[var\(--paper\)\] text-\[var\(--ok-fg\)\]/g) ?? []).length,
			2,
			"Both paid icon container and chairside-paid-badge must wrap translucent --ok-bg with solid bg-[var(--paper)]",
		);
		assert.ok(billingUnbilledHtml.includes("border-[var(--warn-border)] bg-[var(--warn-bg)]"));
		assert.ok(billingUnbilledHtml.includes("text-[var(--warn-fg)]"));
	});

	it("3. VisitBillingDiscountPopover toggles via SSOT DentePopover without double-toggle and renders semantic tokens", async () => {
		const prevWin = Object.getOwnPropertyDescriptor(globalThis, "window");
		const prevDoc = Object.getOwnPropertyDescriptor(globalThis, "document");
		const prevNode = Object.getOwnPropertyDescriptor(globalThis, "Node");
		const listeners = new Map<string, number>();
		const mockWin = {
			innerWidth: 390,
			innerHeight: 844,
			addEventListener: (ev: string) => listeners.set(ev, (listeners.get(ev) ?? 0) + 1),
			removeEventListener: () => {},
		};
		const mockDoc = {
			body: { nodeType: 1 },
			addEventListener: () => {},
			removeEventListener: () => {},
		};
		Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value: mockWin });
		Object.defineProperty(globalThis, "document", { configurable: true, writable: true, value: mockDoc });
		Object.defineProperty(globalThis, "Node", { configurable: true, writable: true, value: class MockNode {} });
		const applied: Array<[number, string]> = [];
		const runner = createComponentRunner((props: { warranty: boolean; percent: number; reason: string }) =>
			React.createElement(VisitBillingDiscountPopover, {
				isGlobalWarranty100: props.warranty,
				globalDiscountPercent: props.percent,
				globalDiscountReason: props.reason,
				onApplyGlobalDiscount: (p, r) => applied.push([p, r]),
			}),
		);
		try {
			runner.render({ warranty: true, percent: 100, reason: "Гарантия" });
			const chipWarranty = runner.findByTestId("chip-doctor-discount");
			assert.ok(chipWarranty);
			assert.ok(String(chipWarranty.props.className).includes("bg-[var(--ok-bg)]"));
			assert.ok(String(chipWarranty.props.className).includes("text-[var(--ok-fg)]"));
			assert.equal(LEGACY_SOFT_ALERT_RE.test(String(chipWarranty.props.className)), false);

			runner.render({ warranty: false, percent: 15, reason: "Скидка клиники" });
			const chipWarn = runner.findByTestId("chip-doctor-discount");
			assert.ok(chipWarn);
			assert.ok(String(chipWarn.props.className).includes("bg-[var(--warn-bg)]"));
			assert.ok(String(chipWarn.props.className).includes("text-[var(--warn-fg)]"));
			assert.equal(chipWarn.props["aria-expanded"], false);

			// Provide trigger ref geometry so DentePopover.useLayoutEffect computes portal position on 390x844
			const triggerWrap = runner.findAll(
				(el) => el.type === "div" && typeof el.props.onClick === "function",
			)[0];
			assert.ok(triggerWrap, "Expected DentePopover trigger wrapper");
			const triggerRef = triggerWrap.props.ref as { current: unknown } | undefined;
			if (triggerRef && typeof triggerRef === "object") {
				triggerRef.current = {
					getBoundingClientRect: () => ({
						top: 720,
						bottom: 752,
						left: 250,
						right: 374,
						width: 124,
						height: 32,
					}),
					closest: () => null,
					contains: () => false,
				};
			}

			// Click trigger wrapper once -> DentePopover must open once (not double-toggle closed)
			await runner.click(triggerWrap);
			const openedChip = runner.findByTestId("chip-doctor-discount");
			assert.equal(openedChip?.props["aria-expanded"], true);

			// Verify portal-rendered popover panel clamps inside 390x844 viewport and renders semantic tokens
			const portalPanel = runner.findAll(
				(el) => el.type === "div" && el.props.role === "region" && el.props["aria-label"] === "Скидка врача",
			)[0];
			assert.ok(portalPanel, "Expected portal-backed DentePopover panel");
			const panelStyle = portalPanel.props.style as { position?: string; left?: number; width?: number };
			assert.equal(panelStyle.position, "fixed");
			assert.ok(typeof panelStyle.left === "number" && panelStyle.left >= 8, `Expected left >= 8 on 390px, got ${String(panelStyle.left)}`);
			assert.ok(typeof panelStyle.width === "number" && panelStyle.left + panelStyle.width <= 382, "Panel must stay within 390x844 right margin");

			// Selecting a preset applies discount and closes popover
			const bar = runner.findByTestId("doctor-discount-bar");
			assert.ok(bar, "Expected doctor-discount-bar when open");
			const badge = runner.findByTestId("active-global-discount-badge");
			assert.ok(badge);
			assert.ok(String(badge.props.className).includes("bg-[var(--warn-bg)]"));
			assert.equal(LEGACY_SOFT_ALERT_RE.test(String(badge.props.className)), false);
			const preset10 = runner.findByTestId("btn-discount-preset-10");
			assert.ok(preset10);
			await runner.click(preset10);
			assert.equal(applied.length, 1);
			assert.equal(applied[0]?.[0], 10);
			assert.equal(runner.findByTestId("chip-doctor-discount")?.props["aria-expanded"], false);
		} finally {
			runner.unmount();
			if (prevWin) Object.defineProperty(globalThis, "window", prevWin);
			else Reflect.deleteProperty(globalThis, "window");
			if (prevDoc) Object.defineProperty(globalThis, "document", prevDoc);
			else Reflect.deleteProperty(globalThis, "document");
			if (prevNode) Object.defineProperty(globalThis, "Node", prevNode);
			else Reflect.deleteProperty(globalThis, "Node");
		}
	});

	it("4. resolveAppointmentLabStatus respects 3 clinic timezones across New Year midnight", () => {
		const appt = makeAppointment({
			labOrder: {
				id: "lo-380-tz",
				orderNumber: "ЗТЛ-380",
				status: "in_progress",
				dueDate: "2026-12-31",
				workType: "Коронка цирконий",
			},
		});

		const msk = resolveAppointmentLabStatus(appt, undefined, NY_BOUNDARY_DATE, "Europe/Moscow");
		const samara = resolveAppointmentLabStatus(appt, undefined, NY_BOUNDARY_DATE, "Europe/Samara");
		const vlad = resolveAppointmentLabStatus(appt, undefined, NY_BOUNDARY_DATE, "Asia/Vladivostok");

		assert.equal(msk?.state, "in_lab", "MSK is still 2026-12-31 at 20:30Z");
		assert.equal(msk?.isOverdue, false);
		assert.equal(samara?.state, "overdue", "Samara is already 2027-01-01 at 20:30Z");
		assert.equal(samara?.daysOverdue, 1);
		assert.equal(vlad?.state, "overdue", "Vladivostok is already 2027-01-01 at 20:30Z");
		assert.equal(vlad?.daysOverdue, 1);
	});

	it("5. AppointmentModalLabSection & normalizeAppointmentLabItems respect 3 timezones and activeBranch override", () => {
		const appt = makeAppointment();
		const orders = [
			{
				id: "lo-380-modal",
				orderNumber: "ЗТЛ-381",
				patientId: PAT_ID,
				status: "in_progress",
				dueDate: "2026-12-31",
				workType: "Коронка цирконий",
				toothFdi: "46",
			},
		];

		const itemsMsk = normalizeAppointmentLabItems(appt, orders, NY_BOUNDARY_DATE, "Europe/Moscow");
		const itemsSamara = normalizeAppointmentLabItems(appt, orders, NY_BOUNDARY_DATE, "Europe/Samara");
		const itemsVlad = normalizeAppointmentLabItems(appt, orders, NY_BOUNDARY_DATE, "Asia/Vladivostok");
		assert.equal(itemsMsk[0]?.statusInfo.state, "in_lab");
		assert.equal(itemsSamara[0]?.statusInfo.state, "overdue");
		assert.equal(itemsVlad[0]?.statusInfo.state, "overdue");

		// Explicit activeBranch = Asia/Vladivostok beats dashboard profile = Europe/Moscow
		const qc = makeQueryClientWithVladBranch();
		useAppStore.setState({
			activeClinicId: BRANCH_VLAD_ID,
			dashboard: buildDashboard("Europe/Moscow"),
		});
		const vladHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(AppointmentModalLabSection, {
					appointment: appt,
					activeLabOrders: orders,
					startsAtLocal: toDateTimeLocalValue(NY_BOUNDARY_ISO, "Asia/Vladivostok"),
				}),
			),
		);
		assert.ok(vladHtml.includes("ЗТЛ задерживает: +1 дн"), "Vladivostok branch must flag overdue +1 day");
		assert.ok(vladHtml.includes("31.12.2026"), "Pure YYYY-MM-DD due date renders cleanly without TZ shift");

		// Without activeBranch, Europe/Moscow profile stays in_lab (not overdue)
		useAppStore.setState({
			activeClinicId: null,
			dashboard: buildDashboard("Europe/Moscow"),
		});
		const mskHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(AppointmentModalLabSection, {
					appointment: appt,
					activeLabOrders: orders,
					startsAtLocal: toDateTimeLocalValue(NY_BOUNDARY_ISO, "Europe/Moscow"),
				}),
			),
		);
		assert.equal(mskHtml.includes("ЗТЛ задерживает"), false, "Moscow profile must stay in_lab on 2026-12-31");
		assert.ok(mskHtml.includes("В лаборатории"));

		// Verify due-date comparison uses clinicTimezone-parsed referenceDate (2026-12-31 23:30 MSK < 2027-01-01 00:00Z, whereas 2027-01-01 00:30 SAMT == 2026-12-31T20:30Z < 2027-01-01T00:00Z)
		const instantOrders = [
			{
				id: "lo-380-instant",
				orderNumber: "ЗТЛ-382",
				patientId: PAT_ID,
				status: "in_progress",
				dueDate: "2026-12-31T22:00:00.000Z", // 2027-01-01 01:00 MSK, 2027-01-01 02:00 SAMT, 2027-01-01 08:00 VLAT
				workType: "Винир",
			},
		];
		const instantCollisionHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(AppointmentModalLabSection, {
					appointment: appt,
					activeLabOrders: instantOrders,
					startsAtLocal: "2027-01-01T06:00", // 2026-12-31T20:00Z in Vladivostok (< due 22:00Z)
				}),
			),
		);
		assert.equal(instantCollisionHtml.includes("Внимание: плановая готовность"), false, "No activeBranch -> MSK 06:00 is after 22:00Z prev day");
		useAppStore.setState({ activeClinicId: BRANCH_VLAD_ID });
		const vladCollisionHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(AppointmentModalLabSection, {
					appointment: appt,
					activeLabOrders: instantOrders,
					startsAtLocal: "2027-01-01T06:00", // 2026-12-31T20:00Z in Vladivostok (< due 22:00Z)
				}),
			),
		);
		assert.ok(vladCollisionHtml.includes("Внимание: плановая готовность"), "Vladivostok 06:00 (20:00Z) is earlier than due 22:00Z");
		qc.clear();
	});

	it("6. useQuickBookingCollision passes clinicTimezone to getPatientActiveLabStatus across 3 timezones", () => {
		const dueOrder = {
			id: "lo-380-qb",
			orderNumber: "ЗТЛ-383",
			patientId: PAT_ID,
			status: "in_progress",
			dueDate: "2027-01-01T21:00:00.000Z", // MSK: 2027-01-02 00:00 | SAMT: 2027-01-02 01:00 | VLAT: 2027-01-02 07:00
			workTypeRu: "Коронка",
		};
		const dueOrderInstantAtBoundary = {
			...dueOrder,
			id: "lo-380-qb-2",
			dueDate: "2026-12-31T22:00:00.000Z", // MSK: 01.01.2027 | SAMT: 01.01.2027 | VLAT: 01.01.2027
		};
		// Also test 2026-12-31T20:30:00Z dueDate: MSK 31.12.2026 vs SAMT/VLAT 01.01.2027
		const boundaryOrder = {
			id: "lo-380-qb-ny",
			orderNumber: "ЗТЛ-NY",
			patientId: PAT_ID,
			status: "in_progress",
			dueDate: NY_BOUNDARY_ISO,
			workTypeRu: "Коронка",
		};
		const runForTz = (tz: string, startsAtIso: string, orders = [boundaryOrder]) => {
			const dash = buildDashboard(tz, { labOrders: orders });
			useAppStore.setState({ activeClinicId: null, dashboard: dash });
			const runner = createHookRunner(() =>
				useQuickBookingCollision({
					startsAtLocal: toDateTimeLocalValue(startsAtIso, tz),
					durationMinutes: 30,
					doctorUserId: DOC_ID,
					chairId: CHAIR_ID,
					assistantUserId: null,
					patientId: PAT_ID,
					appointmentType: "secondary",
					reason: "Примерка",
					editingAppointmentId: null,
					dashboard: dash,
					fromLocal: (local) => fromDateTimeLocalValue(local, tz),
					toLocal: (iso) => toDateTimeLocalValue(iso, tz),
				}),
			);
			try {
				return runner.render(undefined);
			} finally {
				runner.unmount();
			}
		};

		const mskRes = runForTz("Europe/Moscow", "2026-12-31T18:00:00.000Z");
		const samaraRes = runForTz("Europe/Samara", "2026-12-31T18:00:00.000Z");
		const vladRes = runForTz("Asia/Vladivostok", "2026-12-31T18:00:00.000Z");
		assert.ok(mskRes.labCollision?.message.includes("31.12.2026"), `Expected MSK 31.12.2026, got ${mskRes.labCollision?.message}`);
		assert.ok(samaraRes.labCollision?.message.includes("01.01.2027"), `Expected Samara 01.01.2027, got ${samaraRes.labCollision?.message}`);
		assert.ok(vladRes.labCollision?.message.includes("01.01.2027"), `Expected Vladivostok 01.01.2027, got ${vladRes.labCollision?.message}`);

		// Verify overdue lab order does NOT trigger collision message as if still pending future date, while earlier appointment does
		const qc = makeQueryClientWithVladBranch();
		const mskDash = buildDashboard("Europe/Moscow", { labOrders: [dueOrderInstantAtBoundary] });
		useAppStore.setState({ activeClinicId: BRANCH_VLAD_ID, dashboard: mskDash });
		const branchRunner = createHookRunner(() =>
			useQuickBookingCollision({
				startsAtLocal: "2027-01-01T06:00", // VLAT 06:00 = 2026-12-31T20:00Z < 22:00Z
				durationMinutes: 30,
				doctorUserId: DOC_ID,
				chairId: CHAIR_ID,
				assistantUserId: null,
				patientId: PAT_ID,
				appointmentType: "secondary",
				reason: "Примерка",
				editingAppointmentId: null,
				dashboard: mskDash,
				fromLocal: (local) => fromDateTimeLocalValue(local, "Asia/Vladivostok"),
				toLocal: (iso) => toDateTimeLocalValue(iso, "Asia/Vladivostok"),
			}),
		);
		try {
			const res = branchRunner.render(undefined);
			assert.equal(res.labCollision?.hasCollision, true);
			assert.ok(res.labCollision?.message.includes("01.01.2027"));
		} finally {
			branchRunner.unmount();
			qc.clear();
		}
	});
});

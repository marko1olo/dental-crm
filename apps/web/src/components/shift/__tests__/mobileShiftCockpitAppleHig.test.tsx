import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { ShiftMetricsHeader } from "../mobileCockpit/ShiftMetricsHeader";
import { ShiftActionsToolbar } from "../mobileCockpit/ShiftActionsToolbar";
import { MobileShiftCockpitUI } from "../mobileCockpit/MobileShiftCockpitUI";
import { MobileShiftCockpit } from "../mobileCockpit/MobileShiftCockpitFacade";
import { DoctorShiftControlLeft } from "../controlBarModules/DoctorShiftControlLeft";

const EMOJI_REGEX = /[\u{1F300}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

function cleanSsrHtml(html: string): string {
	return html.replace(/<!--.*?-->/g, "").replace(/\u00a0/g, " ").replace(/\s+/g, " ");
}

describe("MobileShiftCockpit Apple iOS HIG & Anti-Desktop-Squeeze Invariants", () => {
	it("1. ShiftMetricsHeader: renders Grouped Card with 42 500 ₽ revenue, 3 channels and shift duration timer (no carsharing rental timer)", () => {
		const rawHtml = renderToString(
			React.createElement(ShiftMetricsHeader, {
				isShiftOpen: true,
				onToggleShift: () => {},
				doctorName: "Д-р Смирнова Е.В.",
				doctorSpecialty: "Врач-стоматолог терапевт-ортопед",
				cabinetName: "Кабинет 1 (Основной)",
				totalRevenueRub: 42500,
				cashInDrawerRub: 15000,
				cardSumRub: 22500,
				sbpSumRub: 5000,
				doctorCommissionPct: 30,
				estimatedDoctorPayoutRub: 12750,
				elapsedTimeDisplay: "06:15:30",
				userRole: "administrator",
			}),
		);
		const html = cleanSsrHtml(rawHtml);

		// Grouped Card & Doctor Row (Mandate 8n: role-aware topbar title)
		assert.ok(html.includes("Смена регистратуры"));
		assert.equal(html.includes("Смена врача"), false, "Administrator shift header must show 'Смена регистратуры', not 'Смена врача'");
		assert.ok(html.includes("Открыта"));
		assert.ok(html.includes("Д-р Смирнова Е.В."));
		assert.ok(html.includes("Кабинет 1 (Основной)"));

		// Revenue Dominance
		assert.ok(html.includes("Выручка за день"));
		assert.ok(html.includes("42 500") && html.includes("₽"));

		// 3 Channels Breakdown
		assert.ok(html.includes("Наличные"));
		assert.ok(html.includes("15 000") && html.includes("₽"));
		assert.ok(html.includes("POS карты"));
		assert.ok(html.includes("22 500") && html.includes("₽"));
		assert.ok(html.includes("СБП QR"));
		assert.ok(html.includes("5 000") && html.includes("₽"));

		// Doctor Payout Strip
		assert.ok(html.includes("Начислено врачу (30%):"));
		assert.ok(html.includes("12 750") && html.includes("₽"));

		// Timer: Shift Duration
		assert.ok(html.includes("06:15:30"));
		assert.equal(
			html.includes("Аренда:"),
			false,
			"В шапке смены НЕ должно быть таймера поминутной аренды кресла",
		);

		// Zero cartoon emojis
		assert.equal(
			EMOJI_REGEX.test(rawHtml),
			false,
			"ShiftMetricsHeader must contain zero emojis",
		);

		// Mandate 8n: non-cash-operator doctor role must NOT see cash register breakdown channels
		const doctorHtml = cleanSsrHtml(
			renderToString(
				React.createElement(ShiftMetricsHeader, {
					isShiftOpen: true,
					onToggleShift: () => {},
					doctorName: "Д-р Смирнова Е.В.",
					doctorSpecialty: "Врач-стоматолог терапевт-ортопед",
					cabinetName: "Кабинет 1 (Основной)",
					totalRevenueRub: 42500,
					cashInDrawerRub: 15000,
					cardSumRub: 22500,
					sbpSumRub: 5000,
					doctorCommissionPct: 30,
					estimatedDoctorPayoutRub: 12750,
					elapsedTimeDisplay: "06:15:30",
					userRole: "doctor",
				}),
			),
		);
		assert.ok(doctorHtml.includes("Смена врача"), "Doctor role keeps 'Смена врача' topbar title");
		assert.equal(doctorHtml.includes("Смена регистратуры"), false);
		assert.equal(doctorHtml.includes("Наличные"), false);
		assert.equal(doctorHtml.includes("POS карты"), false);
		assert.equal(doctorHtml.includes("СБП QR"), false);
	});

	it("2. ShiftActionsToolbar: renders Natural Thumb Zone buttons 'Касса (внесение/выплата)', 'Расходники', 'Закрыть смену'", () => {
		const rawHtml = renderToString(
			React.createElement(ShiftActionsToolbar, {
				isShiftOpen: true,
				onToggleShift: () => {},
				isCashInSheetOpen: false,
				setIsCashInSheetOpen: () => {},
				isCashOutSheetOpen: false,
				setIsCashOutSheetOpen: () => {},
				isConsumablesSheetOpen: false,
				setIsConsumablesSheetOpen: () => {},
				cashInAmount: 0,
				setCashInAmount: () => {},
				cashInReason: "",
				setCashInReason: () => {},
				isSubmittingCashIn: false,
				cashOutMode: "full",
				setCashOutMode: () => {},
				isSubmittingCashOut: false,
				handleConfirmCashIn: () => {},
				handleConfirmCashOutAndZReport: () => {},
				consumables: [],
			}),
		);
		const html = cleanSsrHtml(rawHtml);

		assert.ok(html.includes("Закрыть смену"));
		assert.ok(html.includes("Касса"));
		assert.ok(html.includes("Расходники"));
		assert.ok(html.includes("mobile-shift-btn-primary-cta"));

		// Zero cartoon emojis
		assert.equal(
			EMOJI_REGEX.test(rawHtml),
			false,
			"ShiftActionsToolbar must contain zero emojis",
		);
	});

	it("3. MobileShiftCockpitUI: renders with safe-area padding-bottom to prevent navbar overlap", () => {
		const rawHtml = renderToString(
			React.createElement(MobileShiftCockpitUI, {
				isShiftOpen: true,
				onToggleShift: () => {},
				doctorName: "Д-р Барабаш С.В.",
				totalRevenueRub: 50000,
				totalAppointmentsCount: 4,
				completedCount: 2,
				inChairCount: 1,
				consumables: [],
				handleAdjustConsumable: () => {},
				activePatientFilter: "all",
				setActivePatientFilter: () => {},
				filteredAppointments: [],
			}),
		);

		assert.ok(
			rawHtml.includes("padding-bottom:calc(88px + env(safe-area-inset-bottom, 16px))") ||
			rawHtml.includes("padding-bottom: calc(88px + env(safe-area-inset-bottom, 16px))"),
			"MobileShiftCockpitUI must have safe-area padding-bottom to clear mobile tab bar",
		);
		assert.ok(rawHtml.includes("mobile-shift-ui-container"));
		assert.strictEqual(rawHtml.includes("Субаренда"), false, "Mobile shift cockpit must NOT contain chair rental");
		assert.ok(rawHtml.includes("Пациенты сегодня"), "Must render mobile patient queue directly");
	});

	it("4. Round 106: MobileShiftCockpit open+empty renders exactly 1 'Открыть расписание' CTA and DoctorShiftControlLeft avoids 'Д-р Лечащий врач'", () => {
		const emptyOpenHtml = renderToString(
			React.createElement(MobileShiftCockpit, {
				isShiftOpen: true,
				onToggleShift: () => {},
				doctorName: "Смирнова Е.В.",
				totalAppointmentsCount: 0,
				completedCount: 0,
				inChairCount: 0,
				appointments: [],
				onOpenSchedule: () => {},
			}),
		);
		const scheduleBtnMatches = emptyOpenHtml.match(/Открыть расписание/g) ?? [];
		assert.equal(scheduleBtnMatches.length, 1, "Must render strictly 1 'Открыть расписание' CTA on empty open shift");
		assert.equal(emptyOpenHtml.includes("btn-mobile-empty-open-schedule"), false, "Must suppress duplicate queue empty state when hero empty card is already shown");

		const genericDoctorHtml = cleanSsrHtml(renderToString(
			React.createElement(DoctorShiftControlLeft, {
				isShiftOpen: true,
				cleanDocName: "Лечащий врач",
				cabinetName: "Кабинет №1",
				shiftStats: {
					totalAppointments: 0,
					completedCount: 0,
					inProgressCount: 0,
					totalRevenueRub: 0,
					doctorCommissionPct: null,
					estimatedDoctorPayoutRub: 0,
					hasActiveOvertime: false,
				},
				isOffline: false,
			}),
		));
		assert.equal(genericDoctorHtml.includes("Д-р Лечащий врач"), false, "Must never prepend 'Д-р ' to generic role label");
		assert.ok(genericDoctorHtml.includes("Лечащий врач · Кабинет №1"), "Generic role label must render cleanly");

		const namedDoctorHtml = cleanSsrHtml(renderToString(
			React.createElement(DoctorShiftControlLeft, {
				isShiftOpen: true,
				cleanDocName: "Смирнова Е.В.",
				cabinetName: "Кабинет №1",
				shiftStats: {
					totalAppointments: 0,
					completedCount: 0,
					inProgressCount: 0,
					totalRevenueRub: 0,
					doctorCommissionPct: null,
					estimatedDoctorPayoutRub: 0,
					hasActiveOvertime: false,
				},
				isOffline: false,
			}),
		));
		assert.equal(namedDoctorHtml.includes("Д-р Смирнова Е.В."), false, "Control bar shows surname without redundant 'Д-р ' prefix");
		assert.ok(namedDoctorHtml.includes("Смирнова Е.В. · Кабинет №1"), "Real doctor surname renders cleanly with cabinet");
	});

	it("5. VC-24: ShiftMetricsHeader renders strictly 1 status pill (no duplicate 'Смена открыта') and MobileShiftCockpit exposes finance summary toggle button", () => {
		const fallbackTimerHtml = cleanSsrHtml(
			renderToString(
				React.createElement(ShiftMetricsHeader, {
					isShiftOpen: true,
					onToggleShift: () => {},
					elapsedTimeDisplay: "Смена открыта",
					topbarOnly: true,
				}),
			),
		);
		assert.ok(fallbackTimerHtml.includes('data-testid="shift-status-pill"'));
		assert.equal(
			fallbackTimerHtml.includes('data-testid="shift-duration-timer"'),
			false,
			"Must NOT render duplicate duration badge when elapsedTimeDisplay is fallback text",
		);
		assert.equal(fallbackTimerHtml.includes("Смена открыта"), false);

		const liveTimerHtml = cleanSsrHtml(
			renderToString(
				React.createElement(ShiftMetricsHeader, {
					isShiftOpen: true,
					onToggleShift: () => {},
					elapsedTimeDisplay: "03ч 15м",
					topbarOnly: true,
				}),
			),
		);
		assert.ok(liveTimerHtml.includes("Открыта"));
		assert.ok(liveTimerHtml.includes("03ч 15м"));
		assert.equal((liveTimerHtml.match(/mobile-shift-status-pill/g) ?? []).length, 1);

		const cockpitHtml = renderToString(
			React.createElement(MobileShiftCockpit, {
				isShiftOpen: true,
				onToggleShift: () => {},
				userRole: "doctor",
				doctorName: "Смирнова Е.В.",
				totalRevenueRub: 18000,
				estimatedDoctorPayoutRub: 5400,
			}),
		);
		assert.ok(cockpitHtml.includes('data-testid="mobile-shift-finance-summary-toggle"'));
		assert.ok(cockpitHtml.includes('aria-expanded="false"'));
	});
});

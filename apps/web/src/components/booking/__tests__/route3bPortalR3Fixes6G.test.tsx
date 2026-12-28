import "../../../../testCssStub.mjs";
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Dashboard } from "@dental/shared";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import { renderFinanceAndScheduleSurface } from "../../../app/orchestratorModules/renderFinanceAndScheduleSurface";
import type { ModalOrchestratorRenderContext } from "../../../app/orchestratorModules/orchestratorShared";
import {
	isDoctorScheduledOnDate,
	QuickDoctorSelector,
} from "../../schedule/quickBookingService/QuickDoctorSelector";
import { BookingDaysRibbon } from "../BookingDaysRibbon";
import { BookingSlotGrid, buildClosedDayCopy } from "../BookingSlotGrid";
import {
	formatBookingShortDate,
	shiftBookingYmd,
} from "../engine/bookingCalendarUtils";
import {
	__clearNextOpenDayCacheForTests,
	fetchNextOpenBookingDateResult,
	parseBookingSlotHour,
	probeNextOpenBookingDate,
} from "../hooks/useBookingSlotsQuery";
import { DenteSwitch } from "../../ui/DenteSwitch";
import { resolveTopLevelShellState } from "../../../router/TopLevelSurfaceRouters";
import { createTestDashboard } from "../../schedule/__tests__/scheduleTestFixtures";

const noop = () => {};

function createBookingTestDashboard(): Dashboard {
	return createTestDashboard({
		todayIso: "2026-12-26",
		clinicSettings: {
			profile: { clinicName: "Клиника Тест", timezone: "Europe/Moscow" },
			chairs: [
				{ id: "chair-real-1", name: "Кресло 1", active: true },
				{ id: "chair-real-2", name: "Кресло 2", active: true },
			],
			staff: [
				{
					id: "doc-mon-fri",
					fullName: "Морозова Елена Ивановна",
					role: "doctor",
					specialties: ["therapist"],
					active: true,
					workingHours: [
						{ weekday: 1, enabled: true, start: "09:00", end: "18:00" },
						{ weekday: 2, enabled: true, start: "09:00", end: "18:00" },
						{ weekday: 3, enabled: true, start: "09:00", end: "18:00" },
						{ weekday: 4, enabled: true, start: "09:00", end: "18:00" },
						{ weekday: 5, enabled: true, start: "09:00", end: "18:00" },
						{ weekday: 6, enabled: false, start: "09:00", end: "18:00" },
						{ weekday: 0, enabled: false, start: "09:00", end: "18:00" },
					],
				},
			],
		},
	});
}

function collectElementsWithProp(
	node: React.ReactNode,
	predicate: (el: React.ReactElement<Record<string, unknown>>) => boolean,
	acc: Array<React.ReactElement<Record<string, unknown>>> = [],
): Array<React.ReactElement<Record<string, unknown>>> {
	if (!node || typeof node !== "object") return acc;
	if (Array.isArray(node)) {
		for (const item of node) {
			collectElementsWithProp(item, predicate, acc);
		}
		return acc;
	}
	if (React.isValidElement(node)) {
		const el = node as React.ReactElement<Record<string, unknown>>;
		if (predicate(el)) {
			acc.push(el);
		}
		const children = el.props?.children as React.ReactNode;
		if (children !== undefined) {
			collectElementsWithProp(children, predicate, acc);
		}
	}
	return acc;
}

describe("Route 3B Portal R3 Fixes (6G)", () => {
	beforeEach(() => {
		__clearNextOpenDayCacheForTests();
	});

	it("1a. renderFinanceAndScheduleSurface forwards dashboard and setDashboard to QuickBookingDrawer", () => {
		const dashboard = createBookingTestDashboard();
		const ctx: ModalOrchestratorRenderContext = {
			effectiveSurface: { kind: "quick_booking", slotIso: "2026-12-26T10:00:00.000Z" },
			remountKey: "quick_booking:none:0",
			resolvedPatientId: undefined,
			resolvedPatient: undefined,
			resolvedPatientName: undefined,
			doctorName: "Морозова Е.И.",
			clinicName: "Клиника Тест",
			activeToothNumber: null,
			resolvedToothNum: null,
			reactiveToothData: null,
			exportStudy: undefined,
			dashboard,
			backStackCount: 0,
			loyaltyPayload: null,
			bridgedStaffUserId: null,
			bridgedStaffRole: undefined,
			bridgedClinicMode: "small_clinic",
			bridgedStaffFullName: undefined,
			handleClose: noop,
			openSurface: noop,
		};

		const rendered = renderFinanceAndScheduleSurface(ctx);
		assert.ok(React.isValidElement(rendered), "Expected QuickBookingDrawer React element");
		const props = isPlainRecord(rendered.props) ? rendered.props : null;
		assert.ok(props, "QuickBookingDrawer element must expose plain props object");
		assert.equal(props.dashboard, dashboard, "QuickBookingDrawer must receive live dashboard");
		assert.equal(typeof props.setDashboard, "function", "QuickBookingDrawer must receive setDashboard");
		assert.equal(props.isOpen, true);
	});

	it("1b. isDoctorScheduledOnDate and QuickDoctorSelector keep off-shift doctors selectable with honest labels and handle 0 doctors", () => {
		const monFriDoc = {
			id: "doc-1",
			fullName: "Морозова Елена Ивановна",
			specialties: ["therapist"],
			workingHours: [
				{ weekday: 1, enabled: true, start: "09:00", end: "18:00" },
				{ weekday: 6, enabled: false, start: "09:00", end: "18:00" },
			],
		};
		assert.equal(isDoctorScheduledOnDate(monFriDoc, "2026-12-28"), true, "Monday must be on-shift");
		assert.equal(isDoctorScheduledOnDate(monFriDoc, "2026-12-26"), false, "Saturday must be off-shift");
		assert.equal(isDoctorScheduledOnDate(monFriDoc, "2026-12-27"), false, "Unlisted Sunday must be off-shift when Mon is enabled");
		assert.equal(isDoctorScheduledOnDate({ workingHours: null }, "2026-12-26"), true, "Default schedule stays available");
		assert.equal(isDoctorScheduledOnDate(monFriDoc, "bad-date"), true, "Malformed date must not crash or lie");

		const saturdayHtml = renderToStaticMarkup(
			React.createElement(QuickDoctorSelector, {
				doctorUserId: "doc-1",
				setDoctorUserId: noop,
				doctors: [monFriDoc],
				dutyDoc: null,
				slotDateIso: "2026-12-26",
				todayDateIso: "2026-12-26",
			}),
		);
		assert.equal(saturdayHtml.includes("Нет доступных врачей"), false);
		assert.equal(saturdayHtml.includes("В клинике нет активных врачей"), false);
		assert.ok(saturdayHtml.includes("Морозова Елена Ивановна"));
		assert.ok(saturdayHtml.includes("не на смене сегодня"));
		assert.ok(saturdayHtml.includes('data-testid="all-doctors-off-shift-note"'));

		const mondayHtml = renderToStaticMarkup(
			React.createElement(QuickDoctorSelector, {
				doctorUserId: "doc-1",
				setDoctorUserId: noop,
				doctors: [monFriDoc],
				dutyDoc: null,
				slotDateIso: "2026-12-28",
				todayDateIso: "2026-12-26",
			}),
		);
		assert.equal(mondayHtml.includes("не на смене"), false);
		assert.equal(mondayHtml.includes('data-testid="all-doctors-off-shift-note"'), false);

		const emptyClinicHtml = renderToStaticMarkup(
			React.createElement(QuickDoctorSelector, {
				doctorUserId: "",
				setDoctorUserId: noop,
				doctors: [],
				dutyDoc: null,
				slotDateIso: "2026-12-26",
				todayDateIso: "2026-12-26",
			}),
		);
		assert.ok(emptyClinicHtml.includes("В клинике нет активных врачей"));
		assert.ok(emptyClinicHtml.includes('data-testid="quick-booking-no-doctors-hint"'));
	});

	it("2. BookingDaysRibbon renders multiline vertical stack without truncate wrapper and formats short Russian dates", () => {
		assert.equal(formatBookingShortDate("2026-12-28"), "Пн, 28 дек");
		assert.equal(shiftBookingYmd("2026-12-31", 1).ymd, "2027-01-01");

		const html = renderToStaticMarkup(
			React.createElement(BookingDaysRibbon, {
				selectedDate: "2026-12-26",
				onSelectDate: noop,
				showFullMonthCalendar: false,
				onToggleMonthCalendar: noop,
				clinicTimezone: "Europe/Moscow",
				referenceDate: "2026-12-26T10:00:00.000Z",
			}),
		);

		const firstTabMatch = html.match(/<button[^>]*role="tab"[^>]*>[\s\S]*?<\/button>/);
		assert.ok(firstTabMatch, "Must render ribbon day tab button");
		const tabHtml = firstTabMatch[0];
		assert.equal(tabHtml.includes("truncate"), false, "Ribbon day button must not wrap 3-line stack in .truncate");
		assert.ok(tabHtml.includes("dbw-day-ribbon-content"), "Ribbon day button must wrap content in vertical stack container");
		assert.ok(tabHtml.includes('<span class="dbw-ribbon-weekday">Сегодня</span>'));
		assert.ok(tabHtml.includes('<span class="dbw-ribbon-day">26</span>'));
		assert.ok(tabHtml.includes('<span class="dbw-ribbon-month">дек</span>'));
	});

	it("3a. buildClosedDayCopy deduplicates boilerplate and preserves unique clinic notes", () => {
		const satCopy = buildClosedDayCopy("В этот день клиника не работает. Выберите другую дату.", {
			dateStr: "2026-12-28",
			label: "Пн, 28 дек",
		});
		assert.equal(satCopy.title, "В этот день клиника не работает");
		assert.equal(satCopy.description.includes("В этот день клиника не работает"), false);
		assert.equal(satCopy.description.includes("Выберите другую дату"), false);
		assert.ok(satCopy.description.includes("Пн, 28 дек"));

		const vacationCopy = buildClosedDayCopy("В этот день клиника не работает. Выберите другую дату.", null);
		assert.ok(vacationCopy.description.includes("лист ожидания"));
		assert.equal(vacationCopy.description.includes("Ближайший рабочий день"), false);

		const customCopy = buildClosedDayCopy("Санитарный день. Выберите другую дату.", {
			dateStr: "2026-12-28",
			label: "Пн, 28 дек",
		});
		assert.ok(customCopy.description.includes("Санитарный день."));
		assert.ok(customCopy.description.includes("Пн, 28 дек"));
	});

	it("3b. BookingSlotGrid renders single-hierarchy secondary buttons, jumps to next open day, and hides jump button when all days are closed", () => {
		let jumpedTo: string | null = null;
		const onSelectDate = (d: string) => {
			jumpedTo = d;
		};
		const closedWithNextHtml = renderToStaticMarkup(
			React.createElement(BookingSlotGrid, {
				slotsLoading: false,
				filteredSlots: [],
				activePeriodFilter: "all",
				morningSlots: [],
				afternoonSlots: [],
				eveningSlots: [],
				selectedSlot: null,
				onSelectSlot: noop,
				onJoinWaitlist: noop,
				nextOpenDate: { dateStr: "2026-12-28", label: "Пн, 28 дек" },
				onSelectDate,
				closedDayMessage: "В этот день клиника не работает. Выберите другую дату.",
			}),
		);
		assert.ok(closedWithNextHtml.includes('data-testid="jump-next-open-day-btn"'));
		assert.ok(closedWithNextHtml.includes("Показать окна на Пн, 28 дек"));
		assert.ok(closedWithNextHtml.includes('data-testid="join-waitlist-btn"'));
		assert.equal(closedWithNextHtml.includes("primary-button"), false, "Closed-day actions must not add a second Primary CTA");
		assert.equal(
			(closedWithNextHtml.match(/В этот день клиника не работает/g) ?? []).length,
			1,
			"Closed-day phrase must appear exactly once",
		);

		const tree = BookingSlotGrid({
			slotsLoading: false,
			filteredSlots: [],
			activePeriodFilter: "all",
			morningSlots: [],
			afternoonSlots: [],
			eveningSlots: [],
			selectedSlot: null,
			onSelectSlot: noop,
			onJoinWaitlist: noop,
			nextOpenDate: { dateStr: "2026-12-28", label: "Пн, 28 дек" },
			onSelectDate,
			closedDayMessage: "В этот день клиника не работает. Выберите другую дату.",
		});
		const jumpButtons = collectElementsWithProp(
			tree,
			(el) => el.props["data-testid"] === "jump-next-open-day-btn",
		);
		assert.equal(jumpButtons.length, 1);
		const onClickCandidate = jumpButtons[0]?.props.onClick;
		assert.equal(typeof onClickCandidate, "function");
		if (typeof onClickCandidate === "function") {
			onClickCandidate();
		}
		assert.equal(jumpedTo, "2026-12-28");

		const allClosedHtml = renderToStaticMarkup(
			React.createElement(BookingSlotGrid, {
				slotsLoading: false,
				filteredSlots: [],
				activePeriodFilter: "all",
				morningSlots: [],
				afternoonSlots: [],
				eveningSlots: [],
				selectedSlot: null,
				onSelectSlot: noop,
				onJoinWaitlist: noop,
				nextOpenDate: null,
				onSelectDate,
				closedDayMessage: "В этот день клиника не работает. Выберите другую дату.",
			}),
		);
		assert.equal(allClosedHtml.includes('data-testid="jump-next-open-day-btn"'), false);
		assert.ok(allClosedHtml.includes('data-testid="join-waitlist-btn"'));
	});

	it("3c. probeNextOpenBookingDate calls /next-open-date once (0x 409 probes), caches results, handles null/429/bad JSON/abort", async () => {
		const calls: string[] = [];
		const mockFetch: typeof fetch = async (input) => {
			const url = String(input);
			calls.push(url);
			return new Response(
				JSON.stringify({ nextOpenDate: "2026-12-29", checkedDays: 3 }),
				{ status: 200 },
			);
		};

		const first = await probeNextOpenBookingDate({
			apiBaseUrl: "/api/public/booking",
			effectiveOrgId: "org-1",
			selectedDate: "2026-12-26",
			selectedDoctorId: null,
			fetchImpl: mockFetch,
		});
		assert.deepEqual(first, { dateStr: "2026-12-29", label: "Вт, 29 дек" });
		assert.equal(calls.length, 1);
		assert.ok(
			calls[0]?.startsWith("/api/public/booking/next-open-date?organizationId=org-1&fromDate=2026-12-27"),
			`Expected single /next-open-date request starting next day, got ${calls[0]}`,
		);

		const second = await probeNextOpenBookingDate({
			apiBaseUrl: "/api/public/booking",
			effectiveOrgId: "org-1",
			selectedDate: "2026-12-26",
			selectedDoctorId: null,
			fetchImpl: mockFetch,
		});
		assert.deepEqual(second, first);
		assert.equal(calls.length, 1, "Repeated probe must use TTL cache");

		__clearNextOpenDayCacheForTests();
		const allClosedCalls: string[] = [];
		const vacationResult = await probeNextOpenBookingDate({
			apiBaseUrl: "/api/public/booking",
			effectiveOrgId: "org-vac",
			selectedDate: "2026-12-26",
			selectedDoctorId: null,
			fetchImpl: async (input) => {
				allClosedCalls.push(String(input));
				return new Response(
					JSON.stringify({ nextOpenDate: null, checkedDays: 14 }),
					{ status: 200 },
				);
			},
		});
		assert.equal(vacationResult, null);
		assert.equal(allClosedCalls.length, 1);

		__clearNextOpenDayCacheForTests();
		let rateCalls = 0;
		const rateResult = await fetchNextOpenBookingDateResult({
			apiBaseUrl: "/api/public/booking",
			effectiveOrgId: "org-429",
			selectedDate: "2026-12-26",
			selectedDoctorId: null,
			includeSelectedDate: true,
			fetchImpl: async () => {
				rateCalls += 1;
				return new Response(JSON.stringify({ error: "TooManyRequests" }), { status: 429 });
			},
		});
		assert.equal(rateResult.kind, "error");
		if (rateResult.kind === "error") {
			assert.equal(rateResult.status, 429);
		}
		assert.equal(rateCalls, 1, "Must stop immediately on 429 rate limit");

		__clearNextOpenDayCacheForTests();
		const invalidJsonCalls: string[] = [];
		const badJsonResult = await fetchNextOpenBookingDateResult({
			apiBaseUrl: "http://127.0.0.1:4000/api/public/booking/",
			effectiveOrgId: "org-bad-json",
			selectedDate: "2026-12-26",
			selectedDoctorId: "doc-7",
			includeSelectedDate: true,
			fetchImpl: async (input) => {
				invalidJsonCalls.push(String(input));
				return new Response("{broken-json", { status: 200 });
			},
		});
		assert.equal(badJsonResult.kind, "error");
		assert.equal(invalidJsonCalls.length, 1);
		assert.ok(
			invalidJsonCalls[0]?.startsWith("http://127.0.0.1:4000/api/public/booking/next-open-date?"),
			`Custom base URL with trailing slash must normalize cleanly, got ${invalidJsonCalls[0]}`,
		);
		assert.ok(invalidJsonCalls[0]?.includes("fromDate=2026-12-26"));
		assert.ok(invalidJsonCalls[0]?.includes("doctorId=doc-7"));

		__clearNextOpenDayCacheForTests();
		const abortedController = new AbortController();
		abortedController.abort();
		let abortedCalls = 0;
		const abortedResult = await probeNextOpenBookingDate({
			effectiveOrgId: "org-abort",
			selectedDate: "2026-12-26",
			selectedDoctorId: null,
			signal: abortedController.signal,
			fetchImpl: async () => {
				abortedCalls += 1;
				return new Response(JSON.stringify({ nextOpenDate: "2026-12-28", checkedDays: 1 }), { status: 200 });
			},
		});
		assert.equal(abortedResult, null);
		assert.equal(abortedCalls, 0, "Pre-aborted signal must not issue fetch calls");

		// Strict slot hour parser (00:30 midnight must stay 0, malformed strings return null)
		assert.equal(parseBookingSlotHour("00:30"), 0);
		assert.equal(parseBookingSlotHour("09:15"), 9);
		assert.equal(parseBookingSlotHour("23:59"), 23);
		assert.equal(parseBookingSlotHour("24:00"), null);
		assert.equal(parseBookingSlotHour("10:60"), null);
		assert.equal(parseBookingSlotHour("bad"), null);
		assert.equal(parseBookingSlotHour(""), null);
	});

	it("4. DenteSwitch enforces min-h-[28px] on desktop and >=44px on mobile for both labeled and standalone modes", () => {
		const labeledHtml = renderToStaticMarkup(
			React.createElement(DenteSwitch, {
				checked: true,
				onCheckedChange: noop,
				label: "Автосохранение",
				testId: "sw-labeled",
			}),
		);
		const standaloneHtml = renderToStaticMarkup(
			React.createElement(DenteSwitch, {
				checked: false,
				onCheckedChange: noop,
				size: "sm",
				ariaLabel: "Компактный переключатель",
				testId: "sw-standalone",
			}),
		);
		for (const html of [labeledHtml, standaloneHtml]) {
			const btnMatch = html.match(/<button[^>]*role="switch"[^>]*>/);
			assert.ok(btnMatch, "Switch button must render");
			assert.ok(btnMatch[0].includes("min-h-[28px]"), "Desktop switch hit area must be >= 28px");
			assert.ok(btnMatch[0].includes("max-md:min-h-[44px]"), "Mobile switch hit area must remain >= 44px");
			assert.ok(btnMatch[0].includes("max-md:min-w-[44px]"), "Mobile switch width must remain >= 44px");
		}
	});

	it("5. resolveTopLevelShellState switches cleanly between workspace, public portal, and aux shells", () => {
		const finance = resolveTopLevelShellState(
			{ pathname: "/", search: "", hash: "#finance" },
			() => null,
		);
		const patients = resolveTopLevelShellState(
			{ pathname: "/", search: "", hash: "#patients" },
			() => null,
		);
		assert.equal(finance.kind, "workspace");
		assert.equal(patients.shellKey, finance.shellKey, "Workspace tab changes must keep identical shellKey");

		const cabinet = resolveTopLevelShellState(
			{ pathname: "/", search: "", hash: "#/portal/cabinet/org-42" },
			() => ({ kind: "lounge" }),
		);
		assert.equal(cabinet.kind, "public");
		assert.equal(cabinet.shellKey, "public:cabinet:org-42");

		const booking = resolveTopLevelShellState(
			{ pathname: "/", search: "", hash: "#/portal/booking/org-42" },
			() => null,
		);
		assert.equal(booking.kind, "public");
		assert.equal(booking.shellKey, "public:booking:org-42");
		assert.notEqual(booking.shellKey, cabinet.shellKey, "Booking and cabinet must remount cleanly");

		const labOrder = resolveTopLevelShellState(
			{ pathname: "/", search: "", hash: "#/portal/lab-order/tok-9" },
			() => null,
		);
		assert.equal(labOrder.shellKey, "public:lab-order:tok-9");

		const aux = resolveTopLevelShellState(
			{ pathname: "/reception-board", search: "", hash: "#reception-board" },
			() => ({ kind: "lounge" }),
		);
		assert.equal(aux.kind, "aux");
		assert.equal(aux.shellKey, "aux:lounge");
	});
});

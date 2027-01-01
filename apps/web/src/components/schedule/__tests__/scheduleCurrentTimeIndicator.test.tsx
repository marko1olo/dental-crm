import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	ScheduleCurrentTimeIndicator,
	getCurrentTimeInfo,
	shouldHideTimeAxisLabel,
} from "../grid/ScheduleCurrentTimeIndicator";

const SAMPLE_SLOTS = [
	"08:00",
	"08:30",
	"09:00",
	"09:30",
	"10:00",
	"10:30",
	"11:00",
	"19:30",
	"20:00",
];

describe("ScheduleCurrentTimeIndicator Real-Time Line & Timezone Verification", () => {
	it("1. Renders calm primary-accent pill and 1px hairline under cards (no emergency red)", () => {
		// 2026-06-15T06:50:00Z === 09:50 in Europe/Moscow (UTC+3)
		const fixedNow = new Date("2026-06-15T06:50:00.000Z");
		const html = renderToStaticMarkup(
			<ScheduleCurrentTimeIndicator
				timeSlots={SAMPLE_SLOTS}
				gridStep={30}
				dateKey="2026-06-15"
				timezone="Europe/Moscow"
				baseSlotHeightPx={52}
				now={fixedNow}
			/>,
		);

		assert.ok(
			html.includes('data-testid="schedule-current-time-indicator"'),
			"Must render current time indicator inside working hours",
		);
		assert.ok(
			html.includes('data-time-formatted="09:50"'),
			"Must format clinic wall clock time in Europe/Moscow",
		);
		assert.ok(html.includes("09:50"), "Time pill must display 09:50");
		assert.ok(html.includes("bg-[var(--primary)]"), "Must use calm primary accent token");
		assert.ok(html.includes("z-[1] h-px"), "Hairline must be 1px and sit underneath z-[12] cards");
		assert.equal(html.includes("rose-500"), false, "Must never use emergency red for current time");
		assert.equal(html.includes("bg-red-"), false, "Must never use red background for current time");
	});

	it("2. Hides indicator when selected dateKey is not today in clinic timezone or outside slot range", () => {
		const fixedNow = new Date("2026-06-15T06:50:00.000Z");
		const wrongDayHtml = renderToStaticMarkup(
			<ScheduleCurrentTimeIndicator
				timeSlots={SAMPLE_SLOTS}
				gridStep={30}
				dateKey="2026-06-16"
				timezone="Europe/Moscow"
				now={fixedNow}
			/>,
		);
		assert.equal(wrongDayHtml, "", "Indicator must not render on future/past days");

		const nightHtml = renderToStaticMarkup(
			<ScheduleCurrentTimeIndicator
				timeSlots={SAMPLE_SLOTS}
				gridStep={30}
				dateKey="2026-06-15"
				timezone="Europe/Moscow"
				now={new Date("2026-06-15T19:30:00.000Z")} // 22:30 MSK
			/>,
		);
		assert.equal(nightHtml, "", "Indicator must hide outside schedule timeSlots range");
	});

	it("3. Resolves calendar day across midnight UTC boundary in clinic timezone (e.g. Asia/Vladivostok UTC+10)", () => {
		// 2026-06-15T15:10:00Z === 2026-06-16 01:10 in Asia/Vladivostok
		const info = getCurrentTimeInfo(
			"2026-06-16",
			"Asia/Vladivostok",
			new Date("2026-06-15T15:10:00.000Z"),
		);
		assert.equal(info.isToday, true);
		assert.equal(info.timeFormatted, "01:10");
		assert.equal(info.currentTotalMinutes, 70);
	});

	it("4. Hides overlapping time-axis labels (18px clearance for 11px pill) so 00:48 never overlaps 01:00", () => {
		const at0849 = 8 * 60 + 49;
		// 30-min step, 42px row: 08:30 is 26.6px away (visible), 09:00 is 15.4px away (<18px -> hidden to prevent 11px pill overlap)
		assert.equal(shouldHideTimeAxisLabel("08:30", at0849, 30, 42), false);
		assert.equal(shouldHideTimeAxisLabel("09:00", at0849, 30, 42), true);
		// 00:48 is 16.8px away from 01:00 (<18px -> 01:00 hides cleanly, 00:30 at 25.2px stays visible)
		assert.equal(shouldHideTimeAxisLabel("01:00", 48, 30, 42), true);
		assert.equal(shouldHideTimeAxisLabel("00:30", 48, 30, 42), false);
		// 08:50 is 14px away from 09:00 (<18px -> 09:00 hides, 08:30 stays visible)
		assert.equal(shouldHideTimeAxisLabel("09:00", 8 * 60 + 50, 30, 42), true);
		assert.equal(shouldHideTimeAxisLabel("08:30", 8 * 60 + 50, 30, 42), false);
		// 19:38 is 11.2px from 19:30 (<18px -> hidden), 19:44 is 19.6px from 19:30 (visible)
		assert.equal(shouldHideTimeAxisLabel("19:30", 19 * 60 + 38, 30, 42), true);
		assert.equal(shouldHideTimeAxisLabel("19:30", 19 * 60 + 44, 30, 42), false);
		assert.equal(shouldHideTimeAxisLabel("20:00", 19 * 60 + 44, 30, 42), false);
		// 60-min step, 84px row: 19:52 is 11.2px from 20:00 (<18px -> hidden), 19:00 is visible
		assert.equal(shouldHideTimeAxisLabel("20:00", 19 * 60 + 52, 60, 84), true);
		assert.equal(shouldHideTimeAxisLabel("19:00", 19 * 60 + 52, 60, 84), false);
		// Non-today view never hides axis labels
		assert.equal(shouldHideTimeAxisLabel("19:30", null, 30, 42), false);
	});

	it("5. Respects synchronized timeInfoOverride prop so pill and axis label share one clock", () => {
		const html = renderToStaticMarkup(
			<ScheduleCurrentTimeIndicator
				timeSlots={SAMPLE_SLOTS}
				gridStep={30}
				dateKey="2026-06-15"
				timezone="Europe/Moscow"
				baseSlotHeightPx={52}
				timeInfoOverride={{ isToday: true, currentTotalMinutes: 19 * 60 + 44, timeFormatted: "19:44" }}
			/>,
		);
		assert.ok(html.includes('data-time-formatted="19:44"'));
		assert.ok(html.includes("19:44"));
	});

	it("6. Keeps time pill sticky in gutter during horizontal scroll and clamps top edge at first slot", () => {
		const htmlStartOfDay = renderToStaticMarkup(
			<ScheduleCurrentTimeIndicator
				timeSlots={SAMPLE_SLOTS}
				gridStep={30}
				dateKey="2026-06-15"
				timezone="Europe/Moscow"
				baseSlotHeightPx={52}
				now={new Date("2026-06-15T05:00:00.000Z")} // 08:00 MSK (first slot)
			/>,
		);
		assert.ok(htmlStartOfDay.includes("sticky left-0"), "Pill container must stay sticky inside time-axis gutter");
		assert.ok(htmlStartOfDay.includes("translate-y-0"), "First-slot pill must not clip above top edge");
		assert.ok(htmlStartOfDay.includes("flex-1 min-w-0"), "Hairline stretches cleanly from sticky gutter");

		const htmlMidDay = renderToStaticMarkup(
			<ScheduleCurrentTimeIndicator
				timeSlots={SAMPLE_SLOTS}
				gridStep={30}
				dateKey="2026-06-15"
				timezone="Europe/Moscow"
				baseSlotHeightPx={52}
				now={new Date("2026-06-15T06:50:00.000Z")} // 09:50 MSK
			/>,
		);
		assert.ok(htmlMidDay.includes("-translate-y-1/2"), "Mid-day pill centers cleanly on the hairline");
	});
});

import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { onClinicEvent } from "../../../lib/clinicEventBus.js";
import { ClinicKpiNormSettingsCard } from "../../settings/ClinicKpiNormSettingsCard.js";
import { buildChairComparisonBarData } from "../ChairOccupancyReport.js";
import {
	buildScheduleFreeSlotsHash,
	isChairBarUnderCorridor,
	navigateToScheduleFreeSlots,
	resolveClinicTodayDateKey,
} from "../chairScheduleDrilldown.js";

test("isChairBarUnderCorridor checks active corridor minimum (<65% standard, <70% intensive)", () => {
	assert.equal(isChairBarUnderCorridor({ utilizationPercent: 64.9 }, "utilizationPercent", 65), true);
	assert.equal(isChairBarUnderCorridor({ utilizationPercent: 0 }, "utilizationPercent", 65), true);
	assert.equal(isChairBarUnderCorridor({ utilizationPercent: 65 }, "utilizationPercent", 65), false);
	assert.equal(isChairBarUnderCorridor({ utilizationPercent: 78 }, "utilizationPercent", 65), false);
	assert.equal(isChairBarUnderCorridor({ pct: 68 }, "pct", 70), true);
	assert.equal(isChairBarUnderCorridor({ pct: 70 }, "pct", 70), false);
	assert.equal(isChairBarUnderCorridor({ pct: "not-a-number" }, "pct", 65), false);
});

test("buildChairComparisonBarData preserves chairId alongside chairName and utilizationPercent", () => {
	const bars = buildChairComparisonBarData([
		{
			chairId: "chair-uuid-2",
			chairName: "Кресло №2",
			appointments: 4,
			bookedMinutes: 240,
			utilization: 0.42,
			plannedHours: 10,
			workedHours: 4,
			freeHours: 6,
			utilizationPercent: 42,
			status: "low",
		},
	]);
	assert.deepEqual(bars, [
		{
			chairId: "chair-uuid-2",
			chairName: "Кресло №2",
			utilizationPercent: 42,
		},
	]);
});

test("resolveClinicTodayDateKey respects clinic IANA timezone across UTC midnight", () => {
	const utcBoundary = new Date("2026-12-09T20:30:00.000Z");
	assert.equal(resolveClinicTodayDateKey("UTC", utcBoundary), "2026-12-09");
	assert.equal(resolveClinicTodayDateKey("Asia/Vladivostok", utcBoundary), "2026-12-10");
});

test("buildScheduleFreeSlotsHash and navigateToScheduleFreeSlots update location.hash and emit clinicEventBus", () => {
	const hash = buildScheduleFreeSlotsHash({
		date: "2026-12-09",
		chairId: "chair-2",
		chairName: "Кресло 2",
	});
	assert.equal(
		hash,
		"#schedule?freeSlots=1&date=2026-12-09&chairId=chair-2&chairName=%D0%9A%D1%80%D0%B5%D1%81%D0%BB%D0%BE+2",
	);

	const fakeWin = {
		location: { hash: "#analytics" },
	};
	const receivedEvents: unknown[] = [];
	const unsubscribe = onClinicEvent("schedule:open-free-slots", (detail) => {
		receivedEvents.push(detail);
	});

	try {
		const emittedHash = navigateToScheduleFreeSlots({
			date: "2026-12-09",
			chairId: "chair-2",
			chairName: "Кресло 2",
			win: fakeWin,
		});
		assert.equal(emittedHash, hash);
		assert.equal(fakeWin.location.hash, hash);
		assert.equal(receivedEvents.length, 1);
		assert.deepEqual(receivedEvents[0], {
			source: "chair-occupancy-kpi",
			date: "2026-12-09",
			chairId: "chair-2",
			chairName: "Кресло 2",
		});
	} finally {
		unsubscribe();
	}
});

test("ClinicKpiNormSettingsCard renders preview bar chart for both 65-85% and 70-90% corridors", () => {
	const queryClient = new QueryClient();
	try {
		const standardHtml = renderToStaticMarkup(
			<QueryClientProvider client={queryClient}>
				<ClinicKpiNormSettingsCard />
			</QueryClientProvider>,
		);
		assert.ok(standardHtml.includes('data-testid="clinic-kpi-norm-settings-card"'));
		assert.ok(standardHtml.includes("Норма 65–85%"));

		const intensiveHtml = renderToStaticMarkup(
			<QueryClientProvider client={queryClient}>
				<ClinicKpiNormSettingsCard
					effectivePresetValue={{
						chair_occupancy: [70, 90],
						rebooking: [70, 90],
						plan_execution: [70, 90],
					}}
				/>
			</QueryClientProvider>,
		);
		assert.ok(intensiveHtml.includes("Норма 70–90%"));
	} finally {
		queryClient.clear();
	}
});

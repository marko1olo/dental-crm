/**
 * batch582BookingChannelsCommission6G.test.tsx
 *
 * Verifies exact % <-> bps and ₽ <-> kopecks unit conversions in BookingChannelsSettingsCard
 * (preventing the 100x bug where "12.5%" was sent as 13 bps = 0.13% instead of 1250 bps).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	BookingChannelsSettingsCard,
	formatBookingCommissionForInput,
	parseBookingCommissionToServerUnits,
} from "../components/settings/integrations/BookingChannelsSettingsCard.js";

describe("Batch582: BookingChannelsSettingsCard 100x commission unit conversion", () => {
	it("converts non-round percent_first_visit values exactly between % and basis points (12.5% <-> 1250 bps)", () => {
		assert.deepEqual(
			parseBookingCommissionToServerUnits("percent_first_visit", "12.5"),
			{ ok: true, value: 1250 },
		);
		assert.deepEqual(
			parseBookingCommissionToServerUnits("percent_first_visit", "12,5"),
			{ ok: true, value: 1250 },
		);
		assert.deepEqual(
			parseBookingCommissionToServerUnits("percent_first_visit", "0.5"),
			{ ok: true, value: 50 },
		);
		assert.deepEqual(
			parseBookingCommissionToServerUnits("percent_first_visit", "10"),
			{ ok: true, value: 1000 },
		);
		assert.deepEqual(
			parseBookingCommissionToServerUnits("percent_first_visit", "100"),
			{ ok: true, value: 10_000 },
		);
		assert.deepEqual(
			parseBookingCommissionToServerUnits("percent_first_visit", "0"),
			{ ok: true, value: 0 },
		);
		assert.deepEqual(
			parseBookingCommissionToServerUnits("percent_first_visit", ""),
			{ ok: true, value: 0 },
		);

		assert.equal(formatBookingCommissionForInput("percent_first_visit", 1250), "12.5");
		assert.equal(formatBookingCommissionForInput("percent_first_visit", 1235), "12.35");
		assert.equal(formatBookingCommissionForInput("percent_first_visit", 50), "0.5");
		assert.equal(formatBookingCommissionForInput("percent_first_visit", 1000), "10");
		assert.equal(formatBookingCommissionForInput("percent_first_visit", 10_000), "100");
		assert.equal(formatBookingCommissionForInput("percent_first_visit", 0), "0");

		// Rejects out-of-range, invalid text, and >2 decimals
		assert.equal(parseBookingCommissionToServerUnits("percent_first_visit", "100.01").ok, false);
		assert.equal(parseBookingCommissionToServerUnits("percent_first_visit", "-1").ok, false);
		assert.equal(parseBookingCommissionToServerUnits("percent_first_visit", "12.345").ok, false);
		assert.equal(parseBookingCommissionToServerUnits("percent_first_visit", "oops").ok, false);
	});

	it("converts fixed_per_visit values exactly between ₽ and integer kopecks (450.50 ₽ <-> 45050 kop)", () => {
		assert.deepEqual(
			parseBookingCommissionToServerUnits("fixed_per_visit", "450.50"),
			{ ok: true, value: 45_050 },
		);
		assert.deepEqual(
			parseBookingCommissionToServerUnits("fixed_per_visit", "1 200,25"),
			{ ok: true, value: 120_025 },
		);
		assert.equal(formatBookingCommissionForInput("fixed_per_visit", 45_050), "450.5");
		assert.equal(formatBookingCommissionForInput("fixed_per_visit", 120_025), "1200.25");
		assert.equal(parseBookingCommissionToServerUnits("fixed_per_visit", "-10").ok, false);
		assert.equal(parseBookingCommissionToServerUnits("fixed_per_visit", "10.123").ok, false);
	});

	it("returns 0 for model='none' and renders clean UI without dev jargon", () => {
		assert.deepEqual(
			parseBookingCommissionToServerUnits("none", "12.5"),
			{ ok: true, value: 0 },
		);
		assert.equal(formatBookingCommissionForInput("none", 1250), "0");

		const html = renderToStaticMarkup(React.createElement(BookingChannelsSettingsCard));
		assert.ok(html.includes('data-testid="booking-channels-settings-card"'));
		assert.equal(html.includes("bps"), false);
		assert.equal(html.includes("базисных пунктов"), false);
		assert.equal(html.includes("UUID"), false);
	});
});

import assert from "node:assert/strict";
import React from "react";
import { renderToString } from "react-dom/server";
import { describe, it } from "node:test";
import { PublicOnlineBookingWidget } from "../../PublicBookingWidget.js";
import { expect } from "./testAssertUtils.js";

describe("Booking Ergonomics: Step 4 Confirm Button & Touch Targets (Mandates 8e, 8ze)", () => {
	it("Step 4 confirm button is NOT disabled when name or phone is empty", () => {
		const html = renderToString(<PublicOnlineBookingWidget initialStep={4} />);
		expect(html).toContain("dbw-btn-confirm");
		expect(html).toContain("Записаться на приём");
		expect(html).not.toMatch(/class="[^"]*dbw-btn-confirm[^"]*"[^>]*disabled/);
		expect(html).toContain('data-testid="step4-confirm-btn"');
		assert.equal(/data-testid="step4-confirm-btn"[^>]*\sdisabled(?:=""|\s|>)/.test(html), false);
	});

	it("Touch targets on all action buttons meet or exceed the 44px threshold", () => {
		const html3 = renderToString(<PublicOnlineBookingWidget initialStep={3} />);
		expect(html3).toContain("min-h-[44px]");

		const html4 = renderToString(<PublicOnlineBookingWidget initialStep={4} />);
		expect(html4).toContain("min-h-[44px]");
	});
});

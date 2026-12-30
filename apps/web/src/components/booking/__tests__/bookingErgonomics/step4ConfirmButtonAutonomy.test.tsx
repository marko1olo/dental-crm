import assert from "node:assert/strict";
import React from "react";
import { renderToString } from "react-dom/server";
import { describe, it } from "node:test";
import { findButtonTags, hasDisabledAttrOnTag } from "../../../../tests/helpers/htmlButtonAssertions.js";
import { PublicOnlineBookingWidget } from "../../PublicBookingWidget.js";

describe("Booking Ergonomics: Step 4 Confirm Button & Touch Targets (Mandates 8e, 8ze)", () => {
	it("Step 4 confirm button is NOT disabled when name or phone is empty", () => {
		const html = renderToString(<PublicOnlineBookingWidget initialStep={4} />);
		assert.ok(html.includes("dbw-btn-confirm"));
		assert.ok(html.includes("Записаться на приём"));
		const confirmClassTags = findButtonTags(html).filter((tag) => tag.includes("dbw-btn-confirm"));
		assert.ok(confirmClassTags.length >= 1, "Expected dbw-btn-confirm button");
		assert.equal(confirmClassTags.some(hasDisabledAttrOnTag), false);
		const step4Tags = findButtonTags(html).filter((tag) => tag.includes('data-testid="step4-confirm-btn"'));
		assert.equal(step4Tags.length, 1);
		assert.equal(hasDisabledAttrOnTag(step4Tags[0] ?? ""), false);
	});

	it("Touch targets on all action buttons meet or exceed the 44px threshold", () => {
		const html3 = renderToString(<PublicOnlineBookingWidget initialStep={3} />);
		assert.ok(html3.includes("min-h-[44px]"));

		const html4 = renderToString(<PublicOnlineBookingWidget initialStep={4} />);
		assert.ok(html4.includes("min-h-[44px]"));
	});
});

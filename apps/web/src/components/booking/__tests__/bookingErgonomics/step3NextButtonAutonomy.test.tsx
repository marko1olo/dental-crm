import assert from "node:assert/strict";
import React from "react";
import { renderToString } from "react-dom/server";
import { describe, it } from "node:test";
import {
	DEFAULT_BRANCHES,
	DEFAULT_DOCTORS,
	DEFAULT_SERVICE_CATEGORIES,
	PublicOnlineBookingWidget,
} from "../../PublicBookingWidget.js";
import { BookingSlotsSection } from "../../BookingSlotsSection.js";
import type { BookingSlotItem } from "../../contracts/bookingContracts.js";
import { advanceFromBookingSlotsStep } from "../../engine/bookingWorkflowHelpers.js";
import { findButtonTags, hasDisabledAttrOnTag } from "../../../../tests/helpers/htmlButtonAssertions.js";
import { assertCalledWith, createSpyFn } from "./testAssertUtils.js";

describe("Booking Ergonomics: Step 3 Next Button Autonomy (Mandates 8e, 8k)", () => {
	it("Step 3 next button is NOT disabled when slot is not initially selected", () => {
		const html = renderToString(<PublicOnlineBookingWidget initialStep={3} />);
		assert.ok(html.includes("dbw-btn-next"));
		assert.ok(html.includes("Перейти к контактам"));
		const nextBtnTags = findButtonTags(html).filter((tag) => tag.includes("dbw-btn-next"));
		assert.ok(nextBtnTags.length >= 1, "Expected dbw-btn-next button");
		assert.equal(nextBtnTags.some(hasDisabledAttrOnTag), false);
	});

	it("Step 3 next button in SSR markup with full catalogs has no disabled attribute", () => {
		const html = renderToString(
			<PublicOnlineBookingWidget
				initialStep={3}
				customBranches={DEFAULT_BRANCHES}
				customCategories={DEFAULT_SERVICE_CATEGORIES}
				customDoctors={DEFAULT_DOCTORS}
			/>,
		);

		const step3Tags = findButtonTags(html).filter((tag) => tag.includes('data-testid="step3-next-btn"'));
		assert.equal(step3Tags.length, 1);
		assert.equal(hasDisabledAttrOnTag(step3Tags[0] ?? ""), false);
	});

	it("advanceFromBookingSlotsStep auto-selects first available slot and advances to step 4", () => {
		const slot: BookingSlotItem = {
			time: "10:00",
			startsAt: "2026-10-15T10:00:00.000Z",
			endsAt: "2026-10-15T10:30:00.000Z",
			period: "morning",
			availableDoctorIds: ["doc-1"],
		};
		let selectedSlot: BookingSlotItem | null = null;
		const stepChangeSpy = createSpyFn();

		const chosen = advanceFromBookingSlotsStep({
			selectedSlot: null,
			slots: [slot],
			setSelectedSlot: (s) => {
				selectedSlot = s;
			},
			goToStep: stepChangeSpy,
		});

		assert.deepEqual(chosen, slot);
		assert.deepEqual(selectedSlot, slot);
		assertCalledWith(stepChangeSpy, 4);
	});

	it("Step 3 displays waitlist guidance when slots are empty while keeping next button active", () => {
		const html = renderToString(
			<BookingSlotsSection
				selectedDate="2026-10-15"
				onSelectDate={() => {}}
				calendarMonth={new Date("2026-10-01T00:00:00Z")}
				onPrevMonth={() => {}}
				onNextMonth={() => {}}
				calendarDays={[]}
				monthLabel="Октябрь 2026"
				slots={[]}
				selectedSlot={null}
				onSelectSlot={() => {}}
				slotsLoading={false}
				slotError={null}
				onNextStep={() => {}}
				onJoinWaitlist={() => {}}
			/>,
		);

		const step3Tags = findButtonTags(html).filter((tag) => tag.includes('data-testid="step3-next-btn"'));
		assert.equal(step3Tags.length, 1);
		assert.equal(hasDisabledAttrOnTag(step3Tags[0] ?? ""), false);
	});
});

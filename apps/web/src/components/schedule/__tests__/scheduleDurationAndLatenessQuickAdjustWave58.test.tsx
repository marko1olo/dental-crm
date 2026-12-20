/**
 * scheduleDurationAndLatenessQuickAdjustWave58.test.tsx
 *
 * Targeted Unit & SSR Test Suite for Feature 247 (Wave 58):
 * Quick adjust duration (+15, +30, -15 with 15 min floor), lateness shift (+15 min),
 * notification message formatting, and waitlist cancellation controls.
 *
 * Uses SSR renderToStaticMarkup + pure exported engine helpers (Mandate 8wx, 0 createRoot / setupMockDom).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Appointment, Dashboard } from "@dental/shared";
import { ScheduleGrid } from "../ScheduleGrid";
import { GridAppointmentRescheduleDuration } from "../gridAppointmentMenu/GridAppointmentRescheduleDuration";
import { GridAppointmentCommunicationSubmenu } from "../gridAppointmentMenu/GridAppointmentCommunicationSubmenu";
import { GridAppointmentHudTimeAdjusters } from "../gridAppointmentHoverHudModules/GridAppointmentHudTimeAdjusters";
import { ScheduleMobileSheetAdjustDuration } from "../grid/scheduleMobileSheet/ScheduleMobileSheetAdjustDuration";
import {
	buildLatenessShiftMessage,
	computeAdjustedAppointmentDuration,
	computeShiftedAppointmentLateness,
} from "../grid/interactionModules/useAppointmentDurationAndShift";
import { createTestAppointment, createTestDashboard } from "./scheduleTestFixtures";

const CARTOON_EMOJI_REGEX =
	/[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

function hasCartoonEmojis(value: string): boolean {
	return CARTOON_EMOJI_REGEX.test(value.replace(/[✓✕]/g, ""));
}

const mockAppointmentLabels: Record<Appointment["status"], string> = {
	planned: "Запланирован",
	confirmed: "Подтвержден",
	arrived: "Прибыл",
	in_treatment: "В кресле",
	completed: "Завершен",
	cancelled: "Отменен",
	no_show: "Не явился",
};

const baseSampleAppointment: Appointment = createTestAppointment({
	id: "appt-wave58-1",
	patientId: "pat-1",
	doctorUserId: "doc-1",
	chairId: "chair-1",
	startsAt: "2026-09-09T09:00:00.000Z",
	endsAt: "2026-09-09T09:30:00.000Z",
	organizationId: "clinic-test",
	status: "planned",
	reason: "Лечение кариеса 16",
	comment: "Пациент просил без укола",
});

const mockDashboard: Dashboard = createTestDashboard({
	stats: {},
	todayAppointments: [],
	patients: [
		{
			id: "pat-1",
			fullName: "Кузнецов Алексей Сергеевич",
			phone: "+7 (999) 111-22-33",
			balance: 0,
		},
	],
	clinicSettings: {
		profile: {
			organizationId: "clinic-test",
			clinicName: "Стоматология DENTE",
			timezone: "Europe/Moscow",
			address: "г. Москва, ул. Клиническая 10",
			phone: "+7 (495) 123-45-67",
		},
		chairs: [{ id: "chair-1", name: "Кресло 1 (Терапия)", active: true, color: "#0d9488" }],
		staff: [{ id: "doc-1", fullName: "Иванов Иван Иванович", role: "doctor", active: true }],
	},
});

const noop = () => {};

function assertNoDisabledButtons(html: string, label: string) {
	const buttonMatches = [...html.matchAll(/<button[^>]*>/g)];
	assert.ok(buttonMatches.length > 0, `${label} must render at least one button`);
	for (const match of buttonMatches) {
		assert.strictEqual(
			/\bdisabled(?:=|[\s>])/.test(match[0]),
			false,
			`${label} button must NOT be disabled (Mandate 8e): ${match[0]}`,
		);
	}
}

describe("Wave 58 (Feature 247) — Quick Adjust Duration, Lateness Shift & Free Slot to Waitlist", () => {
	it("computes +15, +30, and -15 min duration adjustments accurately", () => {
		const plus15 = computeAdjustedAppointmentDuration(baseSampleAppointment, 15);
		assert.deepEqual(plus15, {
			ok: true,
			newEndIso: "2026-09-09T09:45:00.000Z",
			newDurationMinutes: 45,
		});

		const plus30 = computeAdjustedAppointmentDuration(baseSampleAppointment, 30);
		assert.deepEqual(plus30, {
			ok: true,
			newEndIso: "2026-09-09T10:00:00.000Z",
			newDurationMinutes: 60,
		});

		const minus15 = computeAdjustedAppointmentDuration(baseSampleAppointment, -15);
		assert.deepEqual(minus15, {
			ok: true,
			newEndIso: "2026-09-09T09:15:00.000Z",
			newDurationMinutes: 15,
		});
	});

	it("rejects shrinking below 15 minutes and rejects invalid ISO timestamps", () => {
		const fifteenMinAppt: Appointment = {
			...baseSampleAppointment,
			id: "appt-15min",
			startsAt: "2026-09-09T09:00:00.000Z",
			endsAt: "2026-09-09T09:15:00.000Z",
		};
		assert.deepEqual(computeAdjustedAppointmentDuration(fifteenMinAppt, -15), {
			ok: false,
			reason: "below_min",
		});

		assert.deepEqual(
			computeAdjustedAppointmentDuration(
				{ startsAt: "invalid-date", endsAt: "2026-09-09T09:30:00.000Z" },
				15,
			),
			{ ok: false, reason: "invalid_time" },
		);
		assert.deepEqual(
			computeAdjustedAppointmentDuration(baseSampleAppointment, Number.NaN),
			{ ok: false, reason: "invalid_time" },
		);
	});

	it("shifts lateness by +15 min, builds SMS message, and rejects invalid shift input", () => {
		const shifted = computeShiftedAppointmentLateness(baseSampleAppointment, 15);
		assert.deepEqual(shifted, {
			ok: true,
			newStartIso: "2026-09-09T09:15:00.000Z",
			newEndIso: "2026-09-09T09:45:00.000Z",
		});

		const message = buildLatenessShiftMessage("Кузнецов А.С.", "09:15");
		assert.ok(message.includes("Кузнецов А.С."));
		assert.ok(message.includes("перенесен на 09:15"));

		assert.deepEqual(
			computeShiftedAppointmentLateness(
				{ startsAt: "not-a-date", endsAt: "2026-09-09T09:30:00.000Z" },
				15,
			),
			{ ok: false, reason: "invalid_time" },
		);
	});

	it("renders context menu duration, lateness, and waitlist controls unlocked with zero emojis", () => {
		const menuHtml = renderToStaticMarkup(
			<>
				<GridAppointmentRescheduleDuration
					appointment={baseSampleAppointment}
					onCloseMenu={noop}
					onAdjustDuration={noop}
					onShiftLateness={noop}
				/>
				<GridAppointmentCommunicationSubmenu
					appointment={baseSampleAppointment}
					pName="Кузнецов А.С."
					patObj={{ phone: "+7 (999) 111-22-33" }}
					docObj={{ fullName: "Иванов И.И.", role: "doctor" }}
					dashboard={mockDashboard}
					onCloseMenu={noop}
					onFreeSlotToWaitlist={noop}
				/>
			</>,
		);

		assert.ok(menuHtml.includes(`data-testid="menu-duration-plus-15-${baseSampleAppointment.id}"`));
		assert.ok(menuHtml.includes(`data-testid="menu-duration-plus-30-${baseSampleAppointment.id}"`));
		assert.ok(menuHtml.includes(`data-testid="menu-duration-minus-15-${baseSampleAppointment.id}"`));
		assert.ok(menuHtml.includes(`data-testid="menu-shift-late-15-${baseSampleAppointment.id}"`));
		assert.ok(menuHtml.includes(`data-testid="menu-free-slot-waitlist-${baseSampleAppointment.id}"`));
		assertNoDisabledButtons(menuHtml, "Context menu");
		assert.equal(hasCartoonEmojis(menuHtml), false);
	});

	it("renders hover HUD time adjusters and mobile sheet controls with max-md:min-h-[44px] touch targets", () => {
		const hoverHtml = renderToStaticMarkup(
			<GridAppointmentHudTimeAdjusters
				appointment={baseSampleAppointment}
				onAdjustDuration={noop}
				onShiftLateness={noop}
			/>,
		);
		assert.ok(hoverHtml.includes(`data-testid="hover-duration-plus-15-${baseSampleAppointment.id}"`));
		assert.ok(hoverHtml.includes(`data-testid="hover-duration-plus-30-${baseSampleAppointment.id}"`));
		assert.ok(hoverHtml.includes(`data-testid="hover-duration-minus-15-${baseSampleAppointment.id}"`));
		assert.ok(hoverHtml.includes(`data-testid="hover-shift-late-15-${baseSampleAppointment.id}"`));
		assertNoDisabledButtons(hoverHtml, "Hover HUD");
		assert.equal(hasCartoonEmojis(hoverHtml), false);

		const mobileHtml = renderToStaticMarkup(
			<ScheduleMobileSheetAdjustDuration
				selectedMobileAppt={baseSampleAppointment}
				handleAdjustAppointmentDuration={noop}
				handleShiftAppointmentLateness={noop}
				handleFreeSlotToWaitlist={noop}
			/>,
		);
		for (const id of [
			`mobile-duration-plus-15-${baseSampleAppointment.id}`,
			`mobile-duration-plus-30-${baseSampleAppointment.id}`,
			`mobile-duration-minus-15-${baseSampleAppointment.id}`,
			`mobile-shift-late-15-${baseSampleAppointment.id}`,
			`mobile-free-slot-waitlist-${baseSampleAppointment.id}`,
		]) {
			const btnMatch = mobileHtml.match(new RegExp(`<button[^>]*data-testid="${id}"[^>]*>`));
			assert.ok(btnMatch, `${id} must render in mobile sheet`);
			assert.ok(
				btnMatch[0].includes("max-md:min-h-[44px]") || btnMatch[0].includes("min-h-[44px]"),
				`${id} must satisfy mobile >=44px touch target floor`,
			);
		}
		assertNoDisabledButtons(mobileHtml, "Mobile sheet");
		assert.equal(hasCartoonEmojis(mobileHtml), false);
	});

	it("renders ScheduleGrid appointment card menu trigger and handles empty appointments list cleanly", () => {
		const gridHtml = renderToStaticMarkup(
			<ScheduleGrid
				dashboard={mockDashboard}
				dateKey="2026-09-09"
				appointments={[baseSampleAppointment]}
				onSlotClick={noop}
				onAppointmentClick={noop}
				onAppointmentMove={noop}
				onQuickStatusChange={noop}
				patientName={(_p, id) => (id === "pat-1" ? "Кузнецов А.С." : "Пациент")}
				formatTime={(iso) => iso.slice(11, 16)}
				toDateTimeLocalValue={(iso) => iso.slice(0, 16)}
				appointmentLabels={mockAppointmentLabels}
			/>,
		);
		assert.ok(gridHtml.includes(`data-testid="appointment-card-${baseSampleAppointment.id}"`));
		assert.ok(gridHtml.includes("Дополнительные действия визита"));
		assert.equal(hasCartoonEmojis(gridHtml), false);

		const emptyGridHtml = renderToStaticMarkup(
			<ScheduleGrid
				dashboard={mockDashboard}
				dateKey="2026-09-09"
				appointments={[]}
				onSlotClick={noop}
				onAppointmentClick={noop}
				patientName={() => "Пациент"}
				formatTime={(iso) => iso.slice(11, 16)}
				toDateTimeLocalValue={(iso) => iso.slice(0, 16)}
				appointmentLabels={mockAppointmentLabels}
			/>,
		);
		assert.strictEqual(
			emptyGridHtml.includes(`data-testid="appointment-card-${baseSampleAppointment.id}"`),
			false,
		);

		// Confirm docObj null/undefined in submenu hides WhatsApp/SMS links cleanly when patient has no phone
		const noPhoneMenuHtml = renderToStaticMarkup(
			<GridAppointmentCommunicationSubmenu
				appointment={baseSampleAppointment}
				pName="Кузнецов А.С."
				patObj={null}
				docObj={null}
				dashboard={mockDashboard}
				onCloseMenu={noop}
				onFreeSlotToWaitlist={noop}
			/>,
		);
		assert.strictEqual(noPhoneMenuHtml.includes("WhatsApp напоминание"), false);
		assert.ok(noPhoneMenuHtml.includes(`data-testid="menu-free-slot-waitlist-${baseSampleAppointment.id}"`));
	});
});

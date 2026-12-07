/**
 * scheduleDurationAndLatenessQuickAdjustWave58.test.tsx
 *
 * Targeted Unit & Integration Test Suite for Feature 247 (Wave 58):
 * «расписание_прием::1_клик_быстрое_изменение_длительности_сдвиг_при_опоздании_и_возврат_в_лист_ожидания»
 * (Schedule & Chair Grid Comprehensive Parity)
 *
 * CONSTITUTIONAL MANDATES TESTED:
 * - Mandate 8c: Dominant Workspace & touch targets floor (>= 44x44px in menus and drawers).
 * - Mandate 8d п. 7: 0 cartoon emojis (Lucide vector icons only).
 * - Mandate 8e: Doctor & Staff Autonomy (0 disabled buttons, soft overbooking, non-blocking defaults).
 * - Mandate 8k: CRM != Reality Simulator (friction-killer law: 1-click duration adjust without opening heavy modal).
 * - Mandate 8n: Solo Doctor & Small Clinic Sovereignty (resilient defaults for 1 chair / 1 doctor).
 */

import assert from "node:assert/strict";
import { describe, it, beforeEach } from "node:test";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Dashboard, Appointment } from "@dental/shared";

import { ScheduleGrid, DEFAULT_SOLO_CHAIR, type ScheduleGridProps } from "../ScheduleGrid";
import { isPlainRecord } from "../../../utils/typeGuards";
import {
	clickNode,
	collectAllText,
	createMockFn,
	findAllNodesByTag,
	findNodeByTestId,
	hasCartoonEmojis,
	isMockDomNode,
	setupMockDom,
	type MockDomNode,
	type MockDomSearchTarget,
	type MockWindow,
} from "./scheduleMockDomHarness";
import { createTestAppointment, createTestDashboard } from "./scheduleTestFixtures";

const vi = {
	fn: <TArgs extends unknown[] = unknown[], TResult = unknown>(
		impl?: (...args: TArgs) => TResult,
	) => createMockFn<TArgs, TResult>(impl),
};

type AppointmentMoveArgs = Parameters<NonNullable<ScheduleGridProps["onAppointmentMove"]>>;

async function mouseEnterNode(node: MockDomSearchTarget) {
	if (!isMockDomNode(node)) return;
	await act(async () => {
		let curr: MockDomNode | null = node;
		while (curr) {
			const reactPropKey = Object.keys(curr).find((k) =>
				k.startsWith("__reactProps$"),
			);
			if (reactPropKey) {
				const props = Reflect.get(curr, reactPropKey);
				if (isPlainRecord(props) && typeof props.onMouseEnter === "function") {
					await props.onMouseEnter({
						type: "mouseenter",
						preventDefault: () => {},
						stopPropagation: () => {},
					});
					return;
				}
			}
			curr = curr.parentNode;
		}
		node.dispatchEvent({ type: "mouseenter" });
	});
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
	endsAt: "2026-09-09T09:30:00.000Z", // 30 mins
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
		chairs: [
			{ id: "chair-1", name: "Кресло 1 (Терапия)", active: true, color: "#0d9488" },
		],
		staff: [
			{ id: "doc-1", fullName: "Иванов Иван Иванович", role: "doctor", active: true },
		],
	},
});

describe("Wave 58 (Feature 247) — Quick Adjust Duration, Lateness Shift & Free Slot to Waitlist", () => {
	let rootNode: HTMLElement;
	let mockDoc: MockDomNode;
	let mockWin: MockWindow;
	let getClipboardText: () => string;
	let reactRoot: Root;

	beforeEach(() => {
		const env = setupMockDom();
		mockDoc = env.mockDoc.body;
		mockWin = env.mockWin;
		getClipboardText = env.getClipboardText;
		env.clearClipboard();
		rootNode = env.doc.createElement("div");
		env.doc.body.appendChild(rootNode);
		reactRoot = createRoot(rootNode);
	});

	it("1-click +15 and +30 min duration adjustment in context menu invokes onAppointmentMove with updated endsAt", async () => {
		const onAppointmentMove = vi.fn<AppointmentMoveArgs, void>();
		const onQuickStatusChange = vi.fn();

		await act(async () => {
			reactRoot.render(
				<ScheduleGrid
					dashboard={mockDashboard}
					dateKey="2026-09-09"
					appointments={[baseSampleAppointment]}
					onSlotClick={() => {}}
					onAppointmentClick={() => {}}
					onAppointmentMove={onAppointmentMove}
					onQuickStatusChange={onQuickStatusChange}
					patientName={(_p, id) => (id === "pat-1" ? "Кузнецов А.С." : "Пациент")}
					formatTime={(iso) => iso.slice(11, 16)}
					toDateTimeLocalValue={(iso) => iso.slice(0, 16)}
					appointmentLabels={mockAppointmentLabels}
				/>,
			);
		});

		// 1. Open context menu
		const menuBtn = findNodeByTestId(mockDoc, `menu-btn-${baseSampleAppointment.id}`) ||
			findAllNodesByTag(mockDoc, "button").find((b) => b.getAttribute("aria-label") === "Дополнительные действия визита");
		assert.ok(menuBtn, "More actions button (...) must exist");

		await clickNode(menuBtn);

		// 2. Check duration buttons exist in menu
		const plus15Btn = findNodeByTestId(mockDoc, `menu-duration-plus-15-${baseSampleAppointment.id}`);
		const plus30Btn = findNodeByTestId(mockDoc, `menu-duration-plus-30-${baseSampleAppointment.id}`);
		const minus15Btn = findNodeByTestId(mockDoc, `menu-duration-minus-15-${baseSampleAppointment.id}`);
		const shiftLateBtn = findNodeByTestId(mockDoc, `menu-shift-late-15-${baseSampleAppointment.id}`);
		const freeSlotBtn = findNodeByTestId(mockDoc, `menu-free-slot-waitlist-${baseSampleAppointment.id}`);

		assert.ok(plus15Btn, "menu-duration-plus-15 button must exist in context menu");
		assert.ok(plus30Btn, "menu-duration-plus-30 button must exist in context menu");
		assert.ok(minus15Btn, "menu-duration-minus-15 button must exist in context menu");
		assert.ok(shiftLateBtn, "menu-shift-late-15 button must exist in context menu");
		assert.ok(freeSlotBtn, "menu-free-slot-waitlist button must exist in context menu");

		// 3. Test +15 min click
		await clickNode(plus15Btn);
		assert.equal(onAppointmentMove.calls.length, 1, "onAppointmentMove should be called once for +15 min");
		const [apptId1, updates1] = onAppointmentMove.calls[0] ?? [];
		assert.equal(apptId1, baseSampleAppointment.id);
		assert.equal(updates1?.endsAt, "2026-09-09T09:45:00.000Z", "+15 min should change endsAt from 09:30 to 09:45");
		assert.equal(updates1?.allowOverbooking, true, "allowOverbooking must be true per Mandate 8e");

		// 4. Test +30 min click (re-open menu)
		await clickNode(menuBtn);
		const plus30BtnReopened = findNodeByTestId(mockDoc, `menu-duration-plus-30-${baseSampleAppointment.id}`);
		assert.ok(plus30BtnReopened);
		await clickNode(plus30BtnReopened);
		assert.equal(onAppointmentMove.calls.length, 2, "onAppointmentMove should be called for +30 min");
		const [apptId2, updates2] = onAppointmentMove.calls[1] ?? [];
		assert.equal(apptId2, baseSampleAppointment.id);
		assert.equal(updates2?.endsAt, "2026-09-09T10:00:00.000Z", "+30 min should change endsAt from 09:30 to 10:00");
	});

	it("1-click -15 min duration reduction with protection against shrinking below 15 minutes", async () => {
		const onAppointmentMove = vi.fn<AppointmentMoveArgs, void>();

		// Case A: 30 min appointment reduced to 15 min succeeds
		await act(async () => {
			reactRoot.render(
				<ScheduleGrid
					dashboard={mockDashboard}
					dateKey="2026-09-09"
					appointments={[baseSampleAppointment]}
					onSlotClick={() => {}}
					onAppointmentClick={() => {}}
					onAppointmentMove={onAppointmentMove}
					patientName={() => "Кузнецов А.С."}
					formatTime={(iso) => iso.slice(11, 16)}
					toDateTimeLocalValue={(iso) => iso.slice(0, 16)}
					appointmentLabels={mockAppointmentLabels}
				/>,
			);
		});

		const menuBtn = findAllNodesByTag(mockDoc, "button").find(
			(b) => b.getAttribute("aria-label") === "Дополнительные действия визита",
		);
		assert.ok(menuBtn);
		await clickNode(menuBtn);

		const minus15Btn = findNodeByTestId(mockDoc, `menu-duration-minus-15-${baseSampleAppointment.id}`);
		assert.ok(minus15Btn);
		await clickNode(minus15Btn);

		assert.equal(onAppointmentMove.calls.length, 1);
		const [, updates] = onAppointmentMove.calls[0] ?? [];
		assert.equal(updates?.endsAt, "2026-09-09T09:15:00.000Z", "-15 min should reduce 30 min appointment to 15 min");

		// Case B: Appointment already at 15 min duration — reduction blocked by protection
		const fifteenMinAppt: Appointment = {
			...baseSampleAppointment,
			id: "appt-15min",
			startsAt: "2026-09-09T09:00:00.000Z",
			endsAt: "2026-09-09T09:15:00.000Z",
		};

		const moveCallsBefore = onAppointmentMove.calls.length;

		await act(async () => {
			reactRoot.render(
				<ScheduleGrid
					dashboard={mockDashboard}
					dateKey="2026-09-09"
					appointments={[fifteenMinAppt]}
					onSlotClick={() => {}}
					onAppointmentClick={() => {}}
					onAppointmentMove={onAppointmentMove}
					patientName={() => "Кузнецов А.С."}
					formatTime={(iso) => iso.slice(11, 16)}
					toDateTimeLocalValue={(iso) => iso.slice(0, 16)}
					appointmentLabels={mockAppointmentLabels}
				/>,
			);
		});

		const menuBtn15 = findAllNodesByTag(mockDoc, "button").find(
			(b) => b.getAttribute("aria-label") === "Дополнительные действия визита",
		);
		assert.ok(menuBtn15);
		await clickNode(menuBtn15);

		const minusBtn15 = findNodeByTestId(mockDoc, `menu-duration-minus-15-${fifteenMinAppt.id}`);
		assert.ok(minusBtn15);
		await clickNode(minusBtn15);

		assert.equal(
			onAppointmentMove.calls.length,
			moveCallsBefore,
			"15-minute appointment must NOT be shrunk further below 15 mins (protection check)",
		);
	});

	it("1-click shift lateness +15 min shifts both startsAt and endsAt and prepares SMS / WhatsApp notification", async () => {
		const onAppointmentMove = vi.fn<AppointmentMoveArgs, void>();

		await act(async () => {
			reactRoot.render(
				<ScheduleGrid
					dashboard={mockDashboard}
					dateKey="2026-09-09"
					appointments={[baseSampleAppointment]}
					onSlotClick={() => {}}
					onAppointmentClick={() => {}}
					onAppointmentMove={onAppointmentMove}
					patientName={() => "Кузнецов А.С."}
					formatTime={(iso) => iso.slice(11, 16)}
					toDateTimeLocalValue={(iso) => iso.slice(0, 16)}
					appointmentLabels={mockAppointmentLabels}
				/>,
			);
		});

		const menuBtn = findAllNodesByTag(mockDoc, "button").find(
			(b) => b.getAttribute("aria-label") === "Дополнительные действия визита",
		);
		assert.ok(menuBtn);
		await clickNode(menuBtn);

		const shiftBtn = findNodeByTestId(mockDoc, `menu-shift-late-15-${baseSampleAppointment.id}`);
		assert.ok(shiftBtn);
		await clickNode(shiftBtn);

		assert.equal(onAppointmentMove.calls.length, 1);
		const [apptId, updates] = onAppointmentMove.calls[0] ?? [];
		assert.equal(apptId, baseSampleAppointment.id);
		assert.equal(updates?.startsAt, "2026-09-09T09:15:00.000Z", "startsAt must be shifted by +15 min (09:00 -> 09:15)");
		assert.equal(updates?.endsAt, "2026-09-09T09:45:00.000Z", "endsAt must be shifted by +15 min (09:30 -> 09:45)");
		assert.equal(updates?.allowOverbooking, true, "allowOverbooking must be true per Mandate 8e");

		// Check clipboard notification text
		const lastCopiedText = getClipboardText();
		assert.ok(lastCopiedText.includes("Кузнецов А.С."), "Notification must address the patient");
		assert.ok(lastCopiedText.includes("перенесен на 09:15"), "Notification must mention new start time 09:15");
	});

	it("Action «Освободить слот -> в лист ожидания» cancels appointment via onQuickStatusChange", async () => {
		const onQuickStatusChange = vi.fn();

		await act(async () => {
			reactRoot.render(
				<ScheduleGrid
					dashboard={mockDashboard}
					dateKey="2026-09-09"
					appointments={[baseSampleAppointment]}
					onSlotClick={() => {}}
					onAppointmentClick={() => {}}
					onQuickStatusChange={onQuickStatusChange}
					patientName={() => "Кузнецов А.С."}
					formatTime={(iso) => iso.slice(11, 16)}
					toDateTimeLocalValue={(iso) => iso.slice(0, 16)}
					appointmentLabels={mockAppointmentLabels}
				/>,
			);
		});

		const menuBtn = findAllNodesByTag(mockDoc, "button").find(
			(b) => b.getAttribute("aria-label") === "Дополнительные действия визита",
		);
		assert.ok(menuBtn);
		await clickNode(menuBtn);

		const freeSlotBtn = findNodeByTestId(mockDoc, `menu-free-slot-waitlist-${baseSampleAppointment.id}`);
		assert.ok(freeSlotBtn);
		await clickNode(freeSlotBtn);

		assert.equal(onQuickStatusChange.calls.length, 1, "onQuickStatusChange must be called once");
		assert.equal(onQuickStatusChange.calls[0]?.[0], baseSampleAppointment.id);
		assert.equal(onQuickStatusChange.calls[0]?.[1], "cancelled", "Status must be set to cancelled");
	});

	it("Hover HUD renders fast buttons: +15, +30, -15, and shift lateness +15 min", async () => {
		const onAppointmentMove = vi.fn<AppointmentMoveArgs, void>();

		await act(async () => {
			reactRoot.render(
				<ScheduleGrid
					dashboard={mockDashboard}
					dateKey="2026-09-09"
					appointments={[baseSampleAppointment]}
					onSlotClick={() => {}}
					onAppointmentClick={() => {}}
					onAppointmentMove={onAppointmentMove}
					patientName={() => "Кузнецов А.С."}
					formatTime={(iso) => iso.slice(11, 16)}
					toDateTimeLocalValue={(iso) => iso.slice(0, 16)}
					appointmentLabels={mockAppointmentLabels}
				/>,
			);
		});

		// Trigger mouse enter on appointment container
		const apptCard = findNodeByTestId(mockDoc, `appointment-card-${baseSampleAppointment.id}`);
		assert.ok(apptCard, "Appointment card element must exist");

		await mouseEnterNode(apptCard);
		// Wait for 150ms hover delay
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 250));
		});

		const hoverPlus15 = findNodeByTestId(mockDoc, `hover-duration-plus-15-${baseSampleAppointment.id}`);
		const hoverPlus30 = findNodeByTestId(mockDoc, `hover-duration-plus-30-${baseSampleAppointment.id}`);
		const hoverMinus15 = findNodeByTestId(mockDoc, `hover-duration-minus-15-${baseSampleAppointment.id}`);
		const hoverShiftLate = findNodeByTestId(mockDoc, `hover-shift-late-15-${baseSampleAppointment.id}`);

		assert.ok(hoverPlus15, "hover-duration-plus-15 button must exist in Hover HUD");
		assert.ok(hoverPlus30, "hover-duration-plus-30 button must exist in Hover HUD");
		assert.ok(hoverMinus15, "hover-duration-minus-15 button must exist in Hover HUD");
		assert.ok(hoverShiftLate, "hover-shift-late-15 button must exist in Hover HUD");

		// Click hover +15 min
		await clickNode(hoverPlus15);
		assert.equal(onAppointmentMove.calls.length, 1);
		assert.equal(onAppointmentMove.calls[0]?.[1]?.endsAt, "2026-09-09T09:45:00.000Z");

		// Click hover shift late +15 min
		await clickNode(hoverShiftLate);
		assert.equal(onAppointmentMove.calls.length, 2);
		assert.equal(onAppointmentMove.calls[1]?.[1]?.startsAt, "2026-09-09T09:15:00.000Z");
		assert.equal(onAppointmentMove.calls[1]?.[1]?.endsAt, "2026-09-09T09:45:00.000Z");
	});

	it("Mobile drawer renders quick duration (+15, +30, -15), shift lateness, and waitlist buttons with >=44px touch targets", async () => {
		const onAppointmentMove = vi.fn<AppointmentMoveArgs, void>();
		const onQuickStatusChange = vi.fn();

		mockWin.innerWidth = 400; // Mobile viewport

		await act(async () => {
			reactRoot.render(
				<ScheduleGrid
					dashboard={mockDashboard}
					dateKey="2026-09-09"
					appointments={[baseSampleAppointment]}
					onSlotClick={() => {}}
					onAppointmentClick={() => {}}
					onAppointmentMove={onAppointmentMove}
					onQuickStatusChange={onQuickStatusChange}
					patientName={() => "Кузнецов А.С."}
					formatTime={(iso) => iso.slice(11, 16)}
					toDateTimeLocalValue={(iso) => iso.slice(0, 16)}
					appointmentLabels={mockAppointmentLabels}
				/>,
			);
		});

		// Find appointment clickable card in grid
		const innerClickable = findNodeByTestId(mockDoc, `appointment-card-clickable-${baseSampleAppointment.id}`);
		assert.ok(innerClickable, "Inner clickable element in card must exist");
		await clickNode(innerClickable);

		const mobilePlus15 = findNodeByTestId(mockDoc, `mobile-duration-plus-15-${baseSampleAppointment.id}`);
		const mobilePlus30 = findNodeByTestId(mockDoc, `mobile-duration-plus-30-${baseSampleAppointment.id}`);
		const mobileMinus15 = findNodeByTestId(mockDoc, `mobile-duration-minus-15-${baseSampleAppointment.id}`);
		const mobileShiftLate = findNodeByTestId(mockDoc, `mobile-shift-late-15-${baseSampleAppointment.id}`);
		const mobileWaitlist = findNodeByTestId(mockDoc, `mobile-free-slot-waitlist-${baseSampleAppointment.id}`);

		assert.ok(mobilePlus15, "mobile-duration-plus-15 must exist in mobile drawer");
		assert.ok(mobilePlus30, "mobile-duration-plus-30 must exist in mobile drawer");
		assert.ok(mobileMinus15, "mobile-duration-minus-15 must exist in mobile drawer");
		assert.ok(mobileShiftLate, "mobile-shift-late-15 must exist in mobile drawer");
		assert.ok(mobileWaitlist, "mobile-free-slot-waitlist must exist in mobile drawer");

		// Touch targets >= 44px
		assert.ok(mobilePlus15.className?.includes("min-h-[44px]"), "mobilePlus15 touch target >= 44px");
		assert.ok(mobilePlus30.className?.includes("min-h-[44px]"), "mobilePlus30 touch target >= 44px");
		assert.ok(mobileMinus15.className?.includes("min-h-[44px]"), "mobileMinus15 touch target >= 44px");
		assert.ok(mobileShiftLate.className?.includes("min-h-[44px]"), "mobileShiftLate touch target >= 44px");
		assert.ok(mobileWaitlist.className?.includes("min-h-[44px]"), "mobileWaitlist touch target >= 44px");

		// Test clicking in mobile drawer
		await clickNode(mobilePlus15);
		assert.equal(onAppointmentMove.calls.length, 1);
		assert.equal(onAppointmentMove.calls[0]?.[1]?.endsAt, "2026-09-09T09:45:00.000Z");

		await clickNode(mobileWaitlist);
		assert.equal(onQuickStatusChange.calls.length, 1);
		assert.equal(onQuickStatusChange.calls[0]?.[1], "cancelled");
	});

	it("Mandate 8e & 8d: 0 disabled buttons and 0 cartoon emojis in all quick adjust controls", async () => {
		await act(async () => {
			reactRoot.render(
				<ScheduleGrid
					dashboard={mockDashboard}
					dateKey="2026-09-09"
					appointments={[baseSampleAppointment]}
					onSlotClick={() => {}}
					onAppointmentClick={() => {}}
					onAppointmentMove={() => {}}
					onQuickStatusChange={() => {}}
					patientName={() => "Кузнецов А.С."}
					formatTime={(iso) => iso.slice(11, 16)}
					toDateTimeLocalValue={(iso) => iso.slice(0, 16)}
					appointmentLabels={mockAppointmentLabels}
				/>,
			);
		});

		// Open menu
		const menuBtn = findAllNodesByTag(mockDoc, "button").find(
			(b) => b.getAttribute("aria-label") === "Дополнительные действия визита",
		);
		assert.ok(menuBtn);
		await clickNode(menuBtn);

		const allButtons = findAllNodesByTag(mockDoc, "button");
		for (const btn of allButtons) {
			assert.equal(btn.disabled, false, `Button ${btn.getAttribute("data-testid") || btn.textContent} must not be disabled (Mandate 8e)`);
		}

		const fullText = collectAllText(mockDoc);
		assert.equal(hasCartoonEmojis(fullText), false, "ScheduleGrid must contain 0 cartoon emojis (Mandate 8d п. 7)");
	});

	it("ScheduleGrid passes onAppointmentMove and onQuickStatusChange and functions seamlessly", async () => {
		const onAppointmentMove = vi.fn<AppointmentMoveArgs, void>();
		const onQuickStatusChange = vi.fn();

		await act(async () => {
			reactRoot.render(
				<ScheduleGrid
					dashboard={mockDashboard}
					dateKey="2026-09-09"
					appointments={[baseSampleAppointment]}
					onSlotClick={() => {}}
					onAppointmentClick={() => {}}
					onAppointmentMove={onAppointmentMove}
					onQuickStatusChange={onQuickStatusChange}
					patientName={() => "Кузнецов А.С."}
					formatTime={(iso) => iso.slice(11, 16)}
					toDateTimeLocalValue={(iso) => iso.slice(0, 16)}
					appointmentLabels={mockAppointmentLabels}
				/>,
			);
		});

		const menuBtn = findAllNodesByTag(mockDoc, "button").find(
			(b) => b.getAttribute("aria-label") === "Дополнительные действия визита",
		);
		assert.ok(menuBtn, "More actions button must exist inside ScheduleGrid");
		await clickNode(menuBtn);

		const plus15Btn = findNodeByTestId(mockDoc, `menu-duration-plus-15-${baseSampleAppointment.id}`);
		assert.ok(plus15Btn, "Duration button must exist inside ScheduleGrid");
		await clickNode(plus15Btn);

		assert.equal(onAppointmentMove.calls.length, 1, "ScheduleGrid must forward onAppointmentMove call");
		assert.equal(onAppointmentMove.calls[0]?.[1]?.endsAt, "2026-09-09T09:45:00.000Z");

		// Test free slot to waitlist via ScheduleGrid
		await clickNode(menuBtn);
		const freeSlotBtn = findNodeByTestId(mockDoc, `menu-free-slot-waitlist-${baseSampleAppointment.id}`);
		assert.ok(freeSlotBtn);
		await clickNode(freeSlotBtn);

		assert.equal(onQuickStatusChange.calls.length, 1, "ScheduleGrid must forward onQuickStatusChange call");
		assert.equal(onQuickStatusChange.calls[0]?.[1], "cancelled");
	});
});

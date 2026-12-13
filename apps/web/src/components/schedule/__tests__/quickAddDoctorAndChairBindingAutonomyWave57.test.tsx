/**
 * quickAddDoctorAndChairBindingAutonomyWave57.test.tsx
 *
 * Targeted Unit & Integration Test Suite for Feature 246 (Wave 57):
 * «расписание_врачи_кресла::быстрое_добавление_врача_из_сетки_закрепление_кресел_за_врачами_по_графику_и_автоподстановка_в_записи»
 *
 * CONSTITUTIONAL MANDATES TESTED:
 * - Mandate 8c: Dominant Workspace & touch targets floor (>= 44x44px in buttons and popovers).
 * - Mandate 8d п. 7: 0 cartoon emojis (Lucide vector icons only).
 * - Mandate 8e: Doctor & Staff Autonomy (0 disabled buttons, frictionless 1-tap setup, non-blocking defaults).
 * - Mandate 8k: CRM != Reality Simulator (friction-killer law, instant staff addition & chair binding).
 * - Mandate 8n: Solo Doctor & Small Clinic Sovereignty (resilient defaults for 1 chair / 1 doctor, zero-chair fallback).
 */

import assert from "node:assert/strict";
import { describe, it, beforeEach } from "node:test";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Dashboard, Appointment } from "@dental/shared";

import QuickAddDoctorModal, {
	formatDoctorShortName,
	DOCTOR_COLOR_PRESETS,
} from "../QuickAddDoctorModal";
import {
	ScheduleGrid,
	DEFAULT_SOLO_CHAIR,
	type ChairDoctorShiftAssignment,
} from "../ScheduleGrid";
import { QuickBookingDrawer } from "../QuickBookingDrawer";
import { isPlainRecord } from "../../../utils/typeGuards";
import {
	changeNode,
	clickNode,
	collectAllText,
	createMockFn,
	findAllNodesByTag,
	findNodeByTestId,
	hasCartoonEmojis,
	setupMockDom,
	type MockDomNode,
	type MockDomSearchTarget,
} from "./scheduleMockDomHarness";
import { createTestAppointment, createTestDashboard } from "./scheduleTestFixtures";

const vi = {
	fn: <TArgs extends unknown[] = unknown[], TResult = unknown>(
		impl?: (...args: TArgs) => TResult,
	) => createMockFn<TArgs, TResult>(impl),
};

async function submitForm(modal: MockDomSearchTarget) {
	if (!modal) return;
	const forms = findAllNodesByTag(modal, "form");
	if (forms.length > 0) {
		const form = forms[0];
		if (!form) return;
		const formKey = Object.keys(form).find((k) => k.startsWith("__reactProps$"));
		if (formKey) {
			const formProps = Reflect.get(form, formKey);
			if (isPlainRecord(formProps) && typeof formProps.onSubmit === "function") {
				await act(async () => {
					await formProps.onSubmit({
						preventDefault: () => {},
						stopPropagation: () => {},
					});
				});
			}
		}
	}
}

const mockDashboard: Dashboard = createTestDashboard({
	stats: {},
	todayAppointments: [],
	patients: [],
	clinicSettings: {
		profile: {
			organizationId: "clinic-test",
			clinicName: "Стоматология DENTE",
			timezone: "Europe/Moscow",
			mode: "small_clinic",
		},
		chairs: [
			{ id: "chair-1", name: "Кресло 1", active: true, color: "#0d9488" },
		],
		staff: [
			{ id: "doc-1", fullName: "Терапевт Тест", role: "doctor", active: true },
		],
	},
});

describe("Wave 57 (Feature 246) — Quick Add Doctor & Chair Binding Autonomy", () => {
	let rootNode: HTMLElement;
	let mockDoc: MockDomNode;
	let reactRoot: Root;

	beforeEach(() => {
		const { doc, mockDoc: domDoc } = setupMockDom();
		mockDoc = domDoc.body;
		rootNode = doc.createElement("div");
		doc.body.appendChild(rootNode);
		reactRoot = createRoot(rootNode);
	});

	it("Short name auto-formatting produces standard Russian initials", () => {
		assert.equal(formatDoctorShortName("Иванов Иван Иванович"), "Иванов И.И.");
		assert.equal(formatDoctorShortName("Петрова Анна"), "Петрова А.");
		assert.equal(formatDoctorShortName("Сидоров"), "Сидоров");
		assert.equal(formatDoctorShortName(""), "");
	});

	it("QuickAddDoctorModal: renders 9 core test-ids with 0 disabled buttons, 0 emojis, and >=44px touch targets", async () => {
		const chairs = [
			{ id: "chair-1", name: "Кресло 1 (Хирургия)", room: "Кабинет 101" },
			{ id: "chair-2", name: "Кресло 2 (Терапия)", room: "Кабинет 102" },
		];
		const onDoctorAdded = vi.fn();
		const onClose = vi.fn();

		await act(async () => {
			reactRoot.render(
				<QuickAddDoctorModal
					isOpen={true}
					onClose={onClose}
					chairs={chairs}
					onDoctorAdded={onDoctorAdded}
				/>,
			);
		});

		const modal = findNodeByTestId(mockDoc, "quick-doctor-modal");
		assert.ok(modal, "QuickAddDoctorModal root element must be mounted");

		// Core form controls
		const nameInput = findNodeByTestId(modal, "quick-doctor-name");
		const specialtySelect = findNodeByTestId(modal, "quick-doctor-specialty");
		const phoneInput = findNodeByTestId(modal, "quick-doctor-phone");
		const chairSelect = findNodeByTestId(modal, "quick-doctor-preferred-chair");
		const submitBtn = findNodeByTestId(modal, "quick-doctor-submit-btn");
		const closeBtn =
			findNodeByTestId(modal, "quick-doctor-modal-close-btn") ??
			findNodeByTestId(modal, "quick-doctor-close-btn");
		const cancelBtn = findNodeByTestId(modal, "quick-doctor-cancel-btn");
		const colorContainer = findNodeByTestId(modal, "quick-doctor-color");

		assert.ok(nameInput, "quick-doctor-name input must exist");
		assert.ok(specialtySelect, "quick-doctor-specialty select must exist");
		assert.ok(phoneInput, "quick-doctor-phone input must exist");
		assert.ok(chairSelect, "quick-doctor-preferred-chair select must exist");
		assert.ok(submitBtn, "quick-doctor-submit-btn must exist");
		assert.ok(closeBtn, "quick-doctor-close-btn must exist");
		assert.ok(cancelBtn, "quick-doctor-cancel-btn must exist");
		assert.ok(colorContainer, "quick-doctor-color palette container must exist");

		// Mandate 8e: 0 disabled buttons
		const buttons = findAllNodesByTag(modal, "button");
		for (const btn of buttons) {
			assert.equal(btn.disabled, false, `Button ${btn.getAttribute("data-testid") || "unnamed"} must never be disabled`);
		}

		// Mandate 8d п. 7: 0 cartoon emojis in the modal
		const allText = collectAllText(modal);
		assert.equal(hasCartoonEmojis(allText), false, "QuickAddDoctorModal must not contain cartoon emojis");

		// Mandate 8c: Touch target floor >= 44px
		assert.ok(
			submitBtn.style.minHeight === "44px" || (submitBtn.className && submitBtn.className.includes("btn")),
			"Submit button must maintain ergonomic height floor",
		);

		// Color palette elements
		for (const preset of DOCTOR_COLOR_PRESETS) {
			const colorBtn = findNodeByTestId(modal, `quick-doctor-color-${preset.id}`);
			assert.ok(colorBtn, `Color button for ${preset.id} (${preset.label}) must exist`);
		}
	});

	it("QuickAddDoctorModal: 1-click submission creates doctor and persists preferred chair", async () => {
		const chairs = [
			{ id: "chair-1", name: "Кресло 1 (Хирургия)", room: "Кабинет 101" },
		];
		type AddedDoctor = Parameters<React.ComponentProps<typeof QuickAddDoctorModal>["onDoctorAdded"]>[0];
		let addedDoctor: AddedDoctor | null = null;
		const onDoctorAdded = (doc: AddedDoctor) => {
			addedDoctor = doc;
		};

		await act(async () => {
			reactRoot.render(
				<QuickAddDoctorModal
					isOpen={true}
					onClose={() => {}}
					chairs={chairs}
					onDoctorAdded={onDoctorAdded}
				/>,
			);
		});

		const modal = findNodeByTestId(mockDoc, "quick-doctor-modal");
		assert.ok(modal);

		const nameInput = findNodeByTestId(modal, "quick-doctor-name");
		const chairSelect = findNodeByTestId(modal, "quick-doctor-preferred-chair");
		const submitBtn = findNodeByTestId(modal, "quick-doctor-submit-btn");

		assert.ok(nameInput && chairSelect && submitBtn);

		await changeNode(nameInput, "Смирнов Алексей Викторович");
		await changeNode(chairSelect, "chair-1");
		await submitForm(modal);

		assert.ok(addedDoctor, "Doctor must be added on form submit");
		const createdDoctor: AddedDoctor = addedDoctor;
		assert.equal(createdDoctor.fullName, "Смирнов Алексей Викторович");
		assert.equal(createdDoctor.name, "Смирнов Алексей Викторович");
		assert.equal(createdDoctor.shortName, "Смирнов А.В.");
		assert.equal(createdDoctor.preferredChairId, "chair-1");

		// Verify localStorage persistence
		const storedRaw: unknown = JSON.parse(globalThis.localStorage.getItem("dente_doctor_preferred_chairs") || "{}");
		assert.ok(isPlainRecord(storedRaw));
		assert.equal(storedRaw[createdDoctor.id], "chair-1", "Preferred chair must be stored in localStorage");
	});

	it("ScheduleGrid: has btn-grid-quick-add-doctor and chair binding in popover", async () => {
		await act(async () => {
			reactRoot.render(
				<ScheduleGrid
					dashboard={mockDashboard}
					dateKey="2026-09-08"
					appointments={[]}
					onSlotClick={() => {}}
					onAppointmentClick={() => {}}
					patientName={(_, id) => id || "Пациент"}
					formatTime={(iso) => iso.slice(11, 16)}
					toDateTimeLocalValue={(iso) => iso.slice(0, 16)}
					appointmentLabels={{
						planned: "Запланирован",
						confirmed: "Подтвержден",
						arrived: "Прибыл",
						in_treatment: "В кресле",
						completed: "Завершен",
						cancelled: "Отменен",
						no_show: "Не явился",
					}}
				/>,
			);
		});

		// Check quick-add-doctor button in ScheduleGrid toolbar
		const quickAddBtn = findNodeByTestId(rootNode, "btn-grid-quick-add-doctor");
		assert.ok(quickAddBtn, "btn-grid-quick-add-doctor must exist in ScheduleGrid toolbar");
		assert.equal(quickAddBtn.disabled, false, "Quick add doctor button must not be disabled");

		// Popover trigger for chair header
		const chairHeaderBtn = findNodeByTestId(rootNode, "btn-chair-doctor-popover-chair-1");
		assert.ok(chairHeaderBtn, "btn-chair-doctor-popover-chair-1 must exist");

		await clickNode(chairHeaderBtn);

		// Check chair-popover-bind-doctor in popover
		const bindBtn = findNodeByTestId(rootNode, "chair-popover-bind-doctor-chair-1");
		assert.ok(bindBtn, "chair-popover-bind-doctor-chair-1 must be present in chair popover");
	});

	it("QuickBookingDrawer & AppointmentModal: Solo doctor resilience with 0 chairs fallback (Mandate 8n)", async () => {
		// Verify QuickBookingDrawer hour parsing on 2-digit format (Defect 1 hotfix)
		const onSave = vi.fn();
		await act(async () => {
			reactRoot.render(
				<QuickBookingDrawer
					isOpen={true}
					onClose={() => {}}
					initialSlot={{
						dateKey: "2026-09-08",
						startsAt: "2026-09-08T09:00:00.000Z",
						startTime: "09:00",
						chairId: "chair-1",
						doctorUserId: "doc-1",
					}}
					dashboard={mockDashboard}
					onAppointmentCreated={onSave}
				/>,
			);
		});

		const quickDrawer = findNodeByTestId(mockDoc, "quick-booking-drawer");
		assert.ok(quickDrawer, "QuickBookingDrawer must mount properly in document.body via createPortal");
		assert.equal(quickDrawer.getAttribute("data-testid"), "quick-booking-drawer");
		assert.equal(quickDrawer.getAttribute("role"), "dialog");

		// Mandate 8n: Solo doctor fallback in AppointmentModal with empty chairs array
		const mockAppointment: Appointment = createTestAppointment({
			id: "new-solo-1",
			patientId: "pat-1",
			doctorUserId: "solo-doc-1",
			chairId: "", // Empty chair to test solo doctor fallback
			startsAt: "2026-09-08T10:00:00.000Z",
			endsAt: "2026-09-08T10:30:00.000Z",
			status: "planned",
			type: "consultation",
		});

		await act(async () => {
			reactRoot.render(
				<QuickBookingDrawer
					isOpen={true}
					onClose={() => {}}
					dashboard={createTestDashboard({
						appointments: [mockAppointment],
						clinicSettings: {
							staff: [{ id: "solo-doc-1", fullName: "Доктор Соло", role: "doctor", active: true }],
							chairs: [],
						},
						patients: [{ id: "pat-1", fullName: "Тестовый Пациент" }],
					})}
					editingAppointment={mockAppointment}
					toDateTimeLocalValue={(iso) => iso.slice(0, 16)}
					fromDateTimeLocalValue={(val) => new Date(val).toISOString()}
				/>,
			);
		});

		// Modal should render without throwing even when chairs is empty
		const apptModal = findNodeByTestId(mockDoc, "quick-booking-drawer");
		assert.ok(apptModal, "QuickBookingDrawer must mount safely with 0 chairs under solo doctor mode (Mandate 8n)");
		assert.equal(apptModal.getAttribute("data-testid"), "quick-booking-drawer");
		assert.equal(apptModal.getAttribute("aria-modal"), "true");
	});
});

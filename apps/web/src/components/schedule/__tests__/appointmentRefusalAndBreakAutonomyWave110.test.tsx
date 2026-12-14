/**
 * appointmentRefusalAndBreakAutonomyWave110.test.tsx
 *
 * Wave 110: StomX Refusal Reasons & Technical Breaks Autonomy Test Suite
 *
 * Scope:
 * 1. Export & availability of STOMX_REFUSE_REASONS_CATALOG from @dental/shared.
 * 2. Validation of createAppointmentSchema with patientId: null and optional.
 * 3. appointmentScheduleMissingFields autonomy: does NOT require patientId for technical breaks (Lunch, Sanitization, Council).
 * 4. AppointmentModal: 10 refusal reasons block in cancelled/no_show status + comment tag updates.
 * 5. AppointmentModal: 1-click technical break presets and patient-free save.
 * 6. AppointmentCard: appointmentPatientName fallback to reason and noteAppend handling.
 */

import assert from "node:assert/strict";
import { describe, it, beforeEach } from "node:test";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
	createAppointmentSchema,
	STOMX_REFUSE_REASONS_CATALOG,
	type Appointment,
	type Dashboard,
} from "@dental/shared";
import { appointmentScheduleMissingFields } from "../../../AppHelpers";
import {
	TECHNICAL_BREAK_PRESETS,
	isTechnicalBreakAppointment,
} from "../scheduleCatalogData";
import { QuickBookingDrawer } from "../QuickBookingDrawer";
import type { AppointmentScheduleDraft } from "../view/scheduleViewTypes";
import {
	clickNode,
	findAllNodesByTag,
	findNodeByTestId,
	setupMockDom,
} from "./scheduleMockDomHarness";
import { createTestDashboard } from "./scheduleTestFixtures";

const mockDashboard: Dashboard = createTestDashboard({
	patients: [
		{
			id: "pat-1",
			fullName: "Иванов Иван Иванович",
			phone: "+79991112233",
			status: "active",
		},
	],
	appointments: [],
	clinicSettings: {
		profile: {
			mode: "small_clinic",
			timezone: "Europe/Moscow",
			clinicName: "Клиника ДЕНТЕ",
		},
		chairs: [
			{ id: "chair-1", name: "Терапевтический", active: true },
		],
		staff: [
			{ id: "doc-1", fullName: "Д-р Смирнов А.В.", role: "doctor", active: true },
		],
	},
});

const defaultAppointmentLabels: Record<Appointment["status"], string> = {
	planned: "Запланирован",
	confirmed: "Подтвержден",
	arrived: "Пришел",
	in_treatment: "В кресле",
	completed: "Завершен",
	cancelled: "Отменен",
	no_show: "Неявка",
};

describe("Wave 110: StomX Refusal Reasons & Technical Breaks Autonomy", () => {
	beforeEach(() => {
		setupMockDom();
	});

	it("1. STOMX_REFUSE_REASONS_CATALOG is exported from @dental/shared with 10 canonical reasons", () => {
		assert.ok(Array.isArray(STOMX_REFUSE_REASONS_CATALOG), "STOMX_REFUSE_REASONS_CATALOG must be an array");
		assert.equal(STOMX_REFUSE_REASONS_CATALOG.length, 10, "Must contain exactly 10 StomX refusal reasons");

		const codes = STOMX_REFUSE_REASONS_CATALOG.map((r) => r.code);
		assert.ok(codes.includes("no_show_confirmed"));
		assert.ok(codes.includes("no_show_unconfirmed"));
		assert.ok(codes.includes("patient_cancelled"));
		assert.ok(codes.includes("patient_refused_clinic"));
		assert.ok(codes.includes("patient_rescheduled"));
		assert.ok(codes.includes("clinic_cancelled"));
		assert.ok(codes.includes("clinic_rescheduled_better_time"));
		assert.ok(codes.includes("clinic_error"));
		assert.ok(codes.includes("no_available_time"));
		assert.ok(codes.includes("expired_slot"));

		for (const item of STOMX_REFUSE_REASONS_CATALOG) {
			assert.ok(item.nameRu && item.nameRu.length > 0, `Reason ${item.code} must have non-empty nameRu`);
			assert.ok(item.responsibility, `Reason ${item.code} must have responsibility`);
		}
	});

	it("2. createAppointmentSchema allows patientId: null and optional (Wave 110 Autonomy)", () => {
		const validPayload = {
			patientId: null,
			doctorUserId: "00000000-0000-0000-0000-000000000001",
			chairId: "00000000-0000-0000-0000-000000000002",
			status: "planned" as const,
			startsAt: "2026-09-11T12:00:00Z",
			endsAt: "2026-09-11T13:00:00Z",
			reason: "Служебный перерыв: Обед",
			comment: "Служебная бронь: Обед врача",
		};

		const parsedNull = createAppointmentSchema.safeParse(validPayload);
		assert.ok(parsedNull.success, `Schema parse with patientId: null must succeed: ${JSON.stringify(parsedNull.error?.issues)}`);

		const { patientId: _omitted, ...omittedPayload } = validPayload;
		const parsedOmitted = createAppointmentSchema.safeParse(omittedPayload);
		assert.ok(parsedOmitted.success, "Schema parse with omitted patientId must succeed");

		const parsedWithPatient = createAppointmentSchema.safeParse({
			...validPayload,
			patientId: "00000000-0000-0000-0000-000000000003",
		});
		assert.ok(parsedWithPatient.success, "Schema parse with valid patientId UUID must succeed");

		const parsedInvalidUuid = createAppointmentSchema.safeParse({
			...validPayload,
			patientId: "not-a-uuid",
		});
		assert.equal(parsedInvalidUuid.success, false, "Schema parse with non-uuid string must fail");
	});

	it("3. appointmentScheduleMissingFields autonomy: bypasses patient requirement for technical breaks", () => {
		const regularDraftWithoutPatient: AppointmentScheduleDraft = {
			patientId: "",
			doctorUserId: "doc-1",
			chairId: "chair-1",
			status: "planned",
			startsAt: "2026-09-11T12:00:00Z",
			endsAt: "2026-09-11T13:00:00Z",
			reason: "Лечение кариеса",
			comment: "",
		};

		const regularMissing = appointmentScheduleMissingFields(
			regularDraftWithoutPatient,
			"small_clinic",
			mockDashboard.clinicSettings.staff,
			{
				chairs: mockDashboard.clinicSettings.chairs,
				patients: mockDashboard.patients,
			},
		);
		assert.ok(
			regularMissing.includes("выберите пациента"),
			"Regular clinical appointment without patientId must require choosing a patient",
		);

		// Technical Break: Lunch
		const lunchDraft: AppointmentScheduleDraft = {
			...regularDraftWithoutPatient,
			reason: "Служебный перерыв: Обед",
			comment: "Служебная бронь: Обед врача / персонала",
		};
		const lunchMissing = appointmentScheduleMissingFields(
			lunchDraft,
			"small_clinic",
			mockDashboard.clinicSettings.staff,
			{
				chairs: mockDashboard.clinicSettings.chairs,
				patients: mockDashboard.patients,
			},
		);
		assert.equal(
			lunchMissing.includes("выберите пациента"),
			false,
			"Technical break (Lunch) must NOT require choosing a patient",
		);

		// Technical Break: Sanitization
		const saniDraft: AppointmentScheduleDraft = {
			...regularDraftWithoutPatient,
			reason: "Технический перерыв: Санобработка",
			comment: "Служебная бронь: Текущая дезинфекция",
		};
		const saniMissing = appointmentScheduleMissingFields(
			saniDraft,
			"small_clinic",
			mockDashboard.clinicSettings.staff,
			{
				chairs: mockDashboard.clinicSettings.chairs,
				patients: mockDashboard.patients,
			},
		);
		assert.equal(
			saniMissing.includes("выберите пациента"),
			false,
			"Technical break (Sanitization) must NOT require choosing a patient",
		);

		// Predicate isTechnicalBreakAppointment check
		assert.equal(isTechnicalBreakAppointment({ reason: "Служебный перерыв: Обед" }), true);
		assert.equal(isTechnicalBreakAppointment({ reason: "Санобработка" }), true);
		assert.equal(isTechnicalBreakAppointment({ comment: "Служебная бронь: Консилиум" }), true);
		assert.equal(isTechnicalBreakAppointment({ reason: "Консультация терапевта" }), false);
	});

	it("4. AppointmentModal: renders 10 refusal reasons on cancelled status and updates comment", async () => {
		const container = document.createElement("div");
		const root: Root = createRoot(container);

		const cancelledAppt: Appointment = {
			id: "appt-cancel-1",
			organizationId: "00000000-0000-0000-0000-000000000001",
			patientId: "pat-1",
			doctorUserId: "doc-1",
			assistantUserId: null,
			chairId: "chair-1",
			status: "cancelled",
			startsAt: "2026-09-11T10:00:00.000Z",
			endsAt: "2026-09-11T11:00:00.000Z",
			reason: "Консультация",
			comment: "",
		};

		await act(async () => {
			root.render(
				<QuickBookingDrawer
					isOpen={true}
					editingAppointment={cancelledAppt}
					dashboard={mockDashboard}
					onClose={() => {}}
					onAppointmentUpdated={async () => true}
					toDateTimeLocalValue={(iso) => iso.slice(0, 16)}
					fromDateTimeLocalValue={(val) => `${val}:00.000Z`}
				/>,
			);
		});

		const refusalBlock = findNodeByTestId(
			document.body,
			"appointment-refusal-reasons-block",
		);
		assert.ok(refusalBlock, "Must render appointment-refusal-reasons-block when status is cancelled");

		// Check buttons inside refusalBlock
		const buttons = findAllNodesByTag(refusalBlock, "BUTTON");
		assert.equal(buttons.length, 10, "Must render exactly 10 1-click refuse reason buttons");

		// Click the first button (no_show_confirmed or patient_cancelled)
		const firstReason = STOMX_REFUSE_REASONS_CATALOG[0]!;
		const firstBtn = buttons.find((b) => b.textContent?.includes(firstReason.nameRu));
		assert.ok(firstBtn, `Must find button for ${firstReason.nameRu}`);

		await clickNode(firstBtn);

		// Find comment field (DenteInput with data-testid or legacy textarea)
		const commentInput = findNodeByTestId(document.body, "quick-booking-comment-input");
		const textareas = findAllNodesByTag(document.body, "TEXTAREA");
		const commentField = (commentInput ?? textareas[0]) as HTMLInputElement | HTMLTextAreaElement | undefined;
		assert.ok(commentField, "Must find comment input/textarea");
		assert.ok(
			commentField.value?.includes(`[Отмена: ${firstReason.nameRu}]`),
			`Comment must include [Отмена: ${firstReason.nameRu}], got: ${commentField.value}`,
		);

		// Click another reason: should replace the tag rather than duplicating
		const secondReason = STOMX_REFUSE_REASONS_CATALOG[2]!; // patient_cancelled
		const secondBtn = buttons.find((b) => b.textContent?.includes(secondReason.nameRu));
		assert.ok(secondBtn, `Must find button for ${secondReason.nameRu}`);

		await clickNode(secondBtn);
		assert.ok(
			commentField.value?.includes(`[Отмена: ${secondReason.nameRu}]`),
			`Comment must include updated [Отмена: ${secondReason.nameRu}]`,
		);
		assert.equal(
			commentField.value?.includes(`[Отмена: ${firstReason.nameRu}]`),
			false,
			"Old cancellation tag must be replaced without duplicating",
		);
	});

	it("5. AppointmentModal: 1-click technical break presets and patient-free save", async () => {
		const container = document.createElement("div");
		const root: Root = createRoot(container);

		let savedDraft: Appointment | null = null;
		const onSaveMock = async (_id: string, draft: Appointment) => {
			savedDraft = draft;
			return true;
		};

		const emptyAppt: Appointment = {
			id: "new-break-1",
			organizationId: "00000000-0000-0000-0000-000000000001",
			patientId: null,
			doctorUserId: "doc-1",
			assistantUserId: null,
			chairId: "chair-1",
			status: "planned",
			startsAt: "2026-09-11T13:00:00.000Z",
			endsAt: "2026-09-11T14:00:00.000Z",
			reason: "",
			comment: "",
		};

		await act(async () => {
			root.render(
				<QuickBookingDrawer
					isOpen={true}
					editingAppointment={emptyAppt}
					dashboard={mockDashboard}
					onClose={() => {}}
					onAppointmentUpdated={async (appt) => {
						await onSaveMock(appt.id, appt);
					}}
					onAppointmentCreated={async (appt) => {
						await onSaveMock(appt.id, appt);
					}}
					toDateTimeLocalValue={(iso) => iso.slice(0, 16)}
					fromDateTimeLocalValue={(val) => `${val}:00.000Z`}
				/>,
			);
		});

		// Expand collapsible quick reason templates if collapsed by default
		let quickReasonsBlock = findNodeByTestId(
			document.body,
			"appointment-quick-reasons",
		);
		if (!quickReasonsBlock) {
			const toggleTemplatesBtn = findNodeByTestId(
				document.body,
				"toggle-quick-reason-chips-btn",
			);
			assert.ok(toggleTemplatesBtn, "Must render toggle-quick-reason-chips-btn when templates are collapsed");
			await clickNode(toggleTemplatesBtn);
			quickReasonsBlock = findNodeByTestId(
				document.body,
				"appointment-quick-reasons",
			);
		}
		assert.ok(quickReasonsBlock, "Must render appointment-quick-reasons block after expanding templates");

		// Find Lunch button
		const buttons = findAllNodesByTag(quickReasonsBlock, "BUTTON");
		const lunchBtn = buttons.find((b) => b.textContent?.includes("Обед (60 мин)"));
		assert.ok(lunchBtn, "Must render 'Обед (60 мин)' preset button");

		await clickNode(lunchBtn);

		// Click save button (QuickBookingDrawer SSOT)
		const saveBtn =
			findNodeByTestId(document.body, "quick-drawer-save-btn") ||
			findNodeByTestId(document.body, "appointment-modal-save-btn");
		assert.ok(saveBtn, "Must find save button");

		await clickNode(saveBtn);
		await act(async () => {
			await new Promise((r) => setTimeout(r, 60));
		});

		// Assert onSave was called successfully with patientId: null or empty
		assert.ok(savedDraft, "onSave must be called without error");
		const verifiedDraft: Appointment = savedDraft;
		assert.equal(verifiedDraft.patientId, null, "patientId must be null for technical break");
		assert.equal(verifiedDraft.reason, "Служебный перерыв: Обед");
		assert.equal(verifiedDraft.comment, "Служебная бронь: Обед врача / персонала");
	});
});

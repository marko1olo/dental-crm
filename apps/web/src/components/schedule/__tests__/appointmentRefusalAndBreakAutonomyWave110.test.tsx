/**
 * appointmentRefusalAndBreakAutonomyWave110.test.tsx
 *
 * Wave 110: StomX Refusal Reasons & Technical Breaks Autonomy Test Suite
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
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
import { applyRefusalReasonToComment } from "../quickBookingService/QuickNotesAndConflictSection";
import {
	QuickPresetChipsBar,
	applyTechnicalBreakPresetDraft,
} from "../quickBookingService/QuickPresetChipsBar";
import { buildQuickBookingPayload } from "../quickBookingSubmitPayload";
import type { AppointmentScheduleDraft } from "../view/scheduleViewTypes";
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
		chairs: [{ id: "chair-1", name: "Терапевтический", active: true }],
		staff: [{ id: "doc-1", fullName: "Д-р Смирнов А.В.", role: "doctor", active: true }],
	},
});

describe("Wave 110: StomX Refusal Reasons & Technical Breaks Autonomy", () => {
	it("1. STOMX_REFUSE_REASONS_CATALOG is exported from @dental/shared with 10 canonical reasons", () => {
		assert.ok(Array.isArray(STOMX_REFUSE_REASONS_CATALOG), "STOMX_REFUSE_REASONS_CATALOG must be an array");
		assert.equal(STOMX_REFUSE_REASONS_CATALOG.length, 10, "Must contain exactly 10 StomX refusal reasons");

		const codes = STOMX_REFUSE_REASONS_CATALOG.map((r) => r.code);
		for (const expectedCode of [
			"no_show_confirmed",
			"no_show_unconfirmed",
			"patient_cancelled",
			"patient_refused_clinic",
			"patient_rescheduled",
			"clinic_cancelled",
			"clinic_rescheduled_better_time",
			"clinic_error",
			"no_available_time",
			"expired_slot",
		]) {
			assert.ok(codes.includes(expectedCode), `Expected refusal code ${expectedCode}`);
		}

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
		assert.ok(parsedNull.success);

		const { patientId: _omitted, ...omittedPayload } = validPayload;
		assert.ok(createAppointmentSchema.safeParse(omittedPayload).success);

		assert.ok(
			createAppointmentSchema.safeParse({
				...validPayload,
				patientId: "00000000-0000-0000-0000-000000000003",
			}).success,
		);

		assert.equal(
			createAppointmentSchema.safeParse({
				...validPayload,
				patientId: "not-a-uuid",
			}).success,
			false,
		);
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
			{ chairs: mockDashboard.clinicSettings.chairs, patients: mockDashboard.patients },
		);
		assert.ok(regularMissing.includes("выберите пациента"));

		const lunchMissing = appointmentScheduleMissingFields(
			{
				...regularDraftWithoutPatient,
				reason: "Служебный перерыв: Обед",
				comment: "Служебная бронь: Обед врача / персонала",
			},
			"small_clinic",
			mockDashboard.clinicSettings.staff,
			{ chairs: mockDashboard.clinicSettings.chairs, patients: mockDashboard.patients },
		);
		assert.equal(lunchMissing.includes("выберите пациента"), false);

		const saniMissing = appointmentScheduleMissingFields(
			{
				...regularDraftWithoutPatient,
				reason: "Технический перерыв: Санобработка",
				comment: "Служебная бронь: Текущая дезинфекция",
			},
			"small_clinic",
			mockDashboard.clinicSettings.staff,
			{ chairs: mockDashboard.clinicSettings.chairs, patients: mockDashboard.patients },
		);
		assert.equal(saniMissing.includes("выберите пациента"), false);

		assert.equal(isTechnicalBreakAppointment({ reason: "Служебный перерыв: Обед" }), true);
		assert.equal(isTechnicalBreakAppointment({ reason: "Санобработка" }), true);
		assert.equal(isTechnicalBreakAppointment({ comment: "Служебная бронь: Консилиум" }), true);
		assert.equal(isTechnicalBreakAppointment({ reason: "Консультация терапевта" }), false);
	});

	it("4. AppointmentModal: renders 10 refusal reasons on cancelled status, hides on planned, and replaces [Отмена:] tag without duplicates", () => {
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

		const cancelledHtml = renderToStaticMarkup(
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

		assert.ok(cancelledHtml.includes('data-testid="appointment-refusal-reasons-block"'));
		const firstReason = STOMX_REFUSE_REASONS_CATALOG[0]!;
		const thirdReason = STOMX_REFUSE_REASONS_CATALOG[2]!;
		assert.ok(cancelledHtml.includes(firstReason.nameRu));
		assert.ok(cancelledHtml.includes(thirdReason.nameRu));

		// Negative case: planned status omits refusal reasons block
		const plannedHtml = renderToStaticMarkup(
			<QuickBookingDrawer
				isOpen={true}
				editingAppointment={{ ...cancelledAppt, status: "planned" }}
				dashboard={mockDashboard}
				onClose={() => {}}
				toDateTimeLocalValue={(iso) => iso.slice(0, 16)}
				fromDateTimeLocalValue={(val) => `${val}:00.000Z`}
			/>,
		);
		assert.equal(plannedHtml.includes('data-testid="appointment-refusal-reasons-block"'), false);

		// Replacing cancellation tag updates cleanly without duplicate tags and preserves user text
		const afterFirst = applyRefusalReasonToComment("Позвонит в понедельник", firstReason.nameRu);
		assert.strictEqual(afterFirst, `[Отмена: ${firstReason.nameRu}] Позвонит в понедельник`);
		const afterSecond = applyRefusalReasonToComment(afterFirst, thirdReason.nameRu);
		assert.strictEqual(afterSecond, `[Отмена: ${thirdReason.nameRu}] Позвонит в понедельник`);
		assert.equal(afterSecond.includes(firstReason.nameRu), false);
	});

	it("5. QuickPresetChipsBar & payload builder support technical break presets without patientId", () => {
		const lunchPreset = TECHNICAL_BREAK_PRESETS.find((p) => p.label.includes("Обед (60 мин)"));
		assert.ok(lunchPreset, "Обед (60 мин) preset must exist in TECHNICAL_BREAK_PRESETS");

		const chipsHtml = renderToStaticMarkup(
			<QuickPresetChipsBar
				reason=""
				setReason={() => {}}
				teethInput=""
				setTeethInput={() => {}}
				comment=""
				setComment={() => {}}
				collapsibleChips={false}
			/>,
		);
		assert.ok(chipsHtml.includes('data-testid="appointment-quick-reasons"'));
		assert.ok(chipsHtml.includes("Обед (60 мин)"));

		const drawerHtml = renderToStaticMarkup(
			<QuickBookingDrawer
				isOpen={true}
				dashboard={mockDashboard}
				onClose={() => {}}
				initialSlot={{
					dateKey: "2026-09-11",
					startTime: "13:00",
					doctorUserId: "doc-1",
					chairId: "chair-1",
				}}
			/>,
		);
		assert.ok(drawerHtml.includes('data-testid="toggle-quick-reason-chips-btn"'));

		const appliedDraft = applyTechnicalBreakPresetDraft(lunchPreset, "");
		assert.strictEqual(appliedDraft.reason, "Служебный перерыв: Обед");
		assert.strictEqual(appliedDraft.comment, "Служебная бронь: Обед врача / персонала");

		// Existing doctor note must NOT be clobbered by preset comment
		const preservedDraft = applyTechnicalBreakPresetDraft(lunchPreset, "Совещание");
		assert.strictEqual(preservedDraft.comment, "Совещание");

		const payload = buildQuickBookingPayload({
			params: {
				patientSearch: {
					selectedPatient: null,
					patientId: "",
					searchQuery: "",
					searchResults: [],
					isSearching: false,
					showDropdown: false,
					setShowDropdown: () => {},
					showInlineNewPatient: false,
					setShowInlineNewPatient: () => {},
					newPatientFullName: "",
					setNewPatientFullName: () => {},
					newPatientPhone: "",
					setNewPatientPhone: () => {},
					newPatientBirthDate: "",
					setNewPatientBirthDate: () => {},
					setSelectedPatient: () => {},
					setPatientId: () => {},
					setSearchQuery: () => {},
					handleSelectPatient: () => {},
				},
				appointmentType: "consultation",
				reason: appliedDraft.reason,
				teethInput: "",
				comment: appliedDraft.comment,
				status: "planned",
				doctorUserId: "doc-1",
				dutyDoctorId: undefined,
				doctors: [{ id: "doc-1", fullName: "Д-р Смирнов А.В." }],
				chairId: "chair-1",
				chairs: [{ id: "chair-1", name: "Терапевтический" }],
				assistantUserId: null,
				isSoloClinic: false,
				startsAtLocal: "2026-09-11T13:00",
				durationMinutes: 60,
				initialSlot: null,
				collision: null,
				setSlotConflict: () => {},
				setSubmitError: () => {},
				isEditing: false,
				editingAppointmentId: undefined,
				dashboard: mockDashboard,
				setDashboard: () => {},
				onClose: () => {},
				fromLocal: (val) => `${val}:00.000Z`,
			},
			activePatientId: null,
			startsAtIso: "2026-09-11T13:00:00.000Z",
			endsAtIso: "2026-09-11T14:00:00.000Z",
			isEmergency: false,
		});

		assert.strictEqual(payload.patientId, null);
		assert.strictEqual(payload.reason, "Служебный перерыв: Обед");
		assert.strictEqual(payload.comment, "Служебная бронь: Обед врача / персонала");
	});
});

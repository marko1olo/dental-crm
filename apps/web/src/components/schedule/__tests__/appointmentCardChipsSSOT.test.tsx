import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Appointment, Dashboard, Patient } from "@dental/shared";
import { AppointmentGridCard } from "../AppointmentGridCard";
import {
	extractTeethList,
	formatCompactProcedureLabel,
	formatProcedureAndTeethDisplay,
	formatTeethNumericChipLabel,
} from "../appointmentCardHelpers";
import {
	SCHEDULE_CARD_CONTROL_CLASS,
	SCHEDULE_CARD_GHOST_ICON_CONTROL_CLASS,
	resolveAppointmentSourceBadge,
} from "../appointmentCardModules/AppointmentCardChips";
import {
	createTestAppointment,
	createTestChair,
	createTestDashboard,
	createTestPatient,
	createTestStaffMember,
} from "./scheduleTestFixtures";

const DOCTOR_ID = "d1000000-0000-4000-8000-000000000001";
const ADMIN_ID = "a1000000-0000-4000-8000-000000000002";
const CHAIR_ID = "c1000000-0000-4000-8000-000000000001";
const PATIENT_ID = "p1000000-0000-4000-8000-000000000001";
const APPT_ID = "e1000000-0000-4000-8000-000000000001";

function renderGridCard(params: {
	appointment: Appointment;
	dashboard: Dashboard;
	patient: Patient;
	exactCardHeightPx?: number;
}) {
	const staffList = params.dashboard.clinicSettings?.staff ?? [];
	const staffLookupMap = new Map(staffList.map((s) => [s.id, s]));
	const doctors = staffList
		.filter((s) => s.role === "doctor")
		.map((s) => ({ id: s.id, fullName: s.fullName, role: s.role }));
	const chair = params.dashboard.clinicSettings?.chairs?.[0] ?? createTestChair({ id: CHAIR_ID, name: "Кабинет 1" });
	return renderToStaticMarkup(
		<AppointmentGridCard
			appointment={params.appointment}
			gridStep={30}
			baseSlotHeightPx={76}
			exactCardHeightPx={params.exactCardHeightPx}
			chair={{ id: chair.id, name: chair.name }}
			effectiveChairs={[{ id: chair.id, name: chair.name }]}
			doctors={doctors}
			patientLookupMap={new Map([[params.patient.id, params.patient]])}
			staffLookupMap={staffLookupMap}
			collisionMap={new Map()}
			dashboard={params.dashboard}
			timezone="Europe/Moscow"
			toDateTimeLocalValue={(iso) => new Date(Date.parse(iso) + 3 * 3600 * 1000).toISOString().slice(0, 16)}
			appointmentLabels={{
				planned: "Запланирован",
				confirmed: "Подтверждён",
				arrived: "В холле",
				in_treatment: "В кресле",
				completed: "Завершён",
				cancelled: "Отменён",
				no_show: "Не явился",
			}}
			isHovered={false}
			isStatusPickerOpen={false}
			isMenuOpen={false}
			isNearBottom={false}
			isNearRightEdge={false}
			onAppointmentClick={() => {}}
			onSelectMobileAppt={() => {}}
			onQuickStatusChange={() => {}}
			onAdjustDuration={() => {}}
			onShiftLateness={() => {}}
			onReassignChair={() => {}}
			onReassignDoctor={() => {}}
			onFreeSlotToWaitlist={() => {}}
			onMouseEnter={() => {}}
			onMouseLeave={() => {}}
			onKeepHovered={() => {}}
			onToggleStatusPicker={() => {}}
			onToggleMenu={() => {}}
			onCloseStatusPicker={() => {}}
			onCloseMenu={() => {}}
		/>,
	);
}

describe("Helium-45: Unified AppointmentCardChips SSOT", () => {
	it("extracts and strips reversed Russian tooth phrase '36 зуба' without mutating reason", () => {
		const appt = createTestAppointment({ reason: "Лечение кариеса 36 зуба" });
		const parsed = formatProcedureAndTeethDisplay(appt);
		assert.deepEqual(parsed.teethList, ["36"]);
		assert.deepEqual(parsed.nonDuplicateTeeth, ["36"]);
		assert.equal(parsed.procedureLabel, "Лечение кариеса");
		assert.equal(formatCompactProcedureLabel(parsed.procedureLabel), "Кариес");
		assert.equal(formatTeethNumericChipLabel(parsed.nonDuplicateTeeth), "36");
		assert.equal(appt.reason, "Лечение кариеса 36 зуба");

		const extraction = formatProcedureAndTeethDisplay(
			createTestAppointment({ reason: "Атипичное удаление 38 зуба" }),
		);
		assert.deepEqual(extraction.nonDuplicateTeeth, ["38"]);
		assert.equal(extraction.procedureLabel, "Атипичное удаление");
		assert.equal(formatCompactProcedureLabel(extraction.procedureLabel), "Сложное удаление");

		const multiSuffix = formatProcedureAndTeethDisplay(
			createTestAppointment({ reason: "Лечение кариеса 16, 17 зубов" }),
		);
		assert.deepEqual(multiSuffix.nonDuplicateTeeth, ["16", "17"]);
		assert.equal(formatTeethNumericChipLabel(multiSuffix.nonDuplicateTeeth), "16, 17");
		assert.equal(formatCompactProcedureLabel(multiSuffix.procedureLabel), "Кариес");
	});

	it("never misclassifies non-dental counts as teeth", () => {
		assert.deepEqual(extractTeethList(createTestAppointment({ reason: "Снятие 12 швов" })), []);
		assert.deepEqual(extractTeethList(createTestAppointment({ reason: "Консультация через 14 дней" })), []);
		assert.deepEqual(extractTeethList(createTestAppointment({ reason: "КЛКТ 16х10" })), []);
		assert.deepEqual(extractTeethList(createTestAppointment({ reason: "Осмотр 15 мин" })), []);
	});

	it("resolves source chip strictly from real DTO fields and returns null when absent or solo", () => {
		const doc = createTestStaffMember({ id: DOCTOR_ID, fullName: "Орлов Алексей Викторович", role: "doctor" });
		const admin = createTestStaffMember({ id: ADMIN_ID, fullName: "Волкова Анна Сергеевна", role: "administrator" });
		const staffMap = new Map([
			[doc.id, doc],
			[admin.id, admin],
		]);

		assert.deepEqual(
			resolveAppointmentSourceBadge(
				{ attributionReason: "acquisitionChannel=yandex_maps", attributedUserId: null, attributedRole: null, doctorUserId: DOCTOR_ID },
				staffMap,
				false,
			),
			{ kind: "channel", label: "Яндекс Карты", title: "Источник записи: Яндекс Карты", tone: "info" },
		);
		assert.deepEqual(
			resolveAppointmentSourceBadge(
				{ attributionReason: "acquisitionChannel=website", attributedUserId: null, attributedRole: null, doctorUserId: DOCTOR_ID },
				staffMap,
				false,
			),
			{ kind: "channel", label: "Онлайн", title: "Источник записи: Онлайн", tone: "info" },
		);
		assert.equal(
			resolveAppointmentSourceBadge(
				{ attributionReason: "chairside_rebooking_under_15m", attributedUserId: DOCTOR_ID, attributedRole: "doctor", doctorUserId: DOCTOR_ID },
				staffMap,
				false,
			)?.label,
			"Повторная",
		);
		assert.equal(
			resolveAppointmentSourceBadge(
				{ attributionReason: "frontdesk_rebooking_over_15m", attributedUserId: ADMIN_ID, attributedRole: "administrator", doctorUserId: DOCTOR_ID },
				staffMap,
				false,
			)?.label,
			"Волкова А.С.",
		);
		assert.equal(
			resolveAppointmentSourceBadge(
				{ attributionReason: "solo_doctor_auto", attributedUserId: DOCTOR_ID, attributedRole: "doctor", doctorUserId: DOCTOR_ID },
				staffMap,
				true,
			),
			null,
		);
		assert.equal(
			resolveAppointmentSourceBadge(
				{ attributionReason: null, attributedUserId: null, attributedRole: null, doctorUserId: DOCTOR_ID },
				staffMap,
				false,
			),
			null,
		);
	});

	it("renders uniform DenteBadge chips, zero font-mono, and matching 28px controls on AppointmentGridCard", () => {
		const doc = createTestStaffMember({ id: DOCTOR_ID, fullName: "Орлов Алексей Викторович", role: "doctor" });
		const pat = createTestPatient({ id: PATIENT_ID, fullName: "Смирнова Екатерина Викторовна", balanceRub: -4500 });
		const chair = createTestChair({ id: CHAIR_ID, name: "Кабинет 1" });
		const appt = createTestAppointment({
			id: APPT_ID,
			patientId: PATIENT_ID,
			doctorUserId: DOCTOR_ID,
			chairId: CHAIR_ID,
			status: "confirmed",
			startsAt: "2026-12-21T17:00:00.000Z", // 20:00 MSK
			endsAt: "2026-12-21T18:00:00.000Z",   // 21:00 MSK
			reason: "Лечение кариеса 36 зуба",
			attributionReason: "acquisitionChannel=yandex_maps",
		});
		const dashboard = createTestDashboard({
			patients: [pat],
			clinicSettings: {
				staff: [doc],
				chairs: [chair],
				profile: { mode: "small_clinic", timezone: "Europe/Moscow" },
			},
		});

		const html = renderGridCard({ appointment: appt, dashboard, patient: pat, exactCardHeightPx: 140 });
		assert.ok(html.includes("20:00–21:00"), "renders time range");
		assert.ok(html.includes("Кариес"), "compacts 'Лечение кариеса 36 зуба' to 'Кариес'");
		assert.ok(!html.includes("Лечение кариеса 36 зуба<"), "must not render raw verbose text inline");
		assert.ok(html.includes(`data-testid="appointment-teeth-badge-${APPT_ID}"`), "renders tooth chip");
		assert.ok(html.includes(">36<"), "renders compact numeric tooth chip 36");
		assert.ok(html.includes(`data-testid="appointment-source-badge-${APPT_ID}"`), "renders real acquisition source chip");
		assert.ok(html.includes("Яндекс Карты"), "renders real source label");
		assert.ok(html.includes("Орлов А.В."), "shows doctor in multi-doctor mode");
		assert.ok(!html.includes("font-mono"), "must not mix font-mono with sans typography inside card");
		assert.ok(html.includes(SCHEDULE_CARD_CONTROL_CLASS), "status and action controls share SSOT geometry");
		assert.ok(html.includes(SCHEDULE_CARD_GHOST_ICON_CONTROL_CLASS), "menu trigger shares 28px rounded-lg geometry");
	});

	it("hides redundant doctor name and solo attribution in solo_doctor mode", () => {
		const doc = createTestStaffMember({ id: DOCTOR_ID, fullName: "Орлов Алексей Викторович", role: "doctor" });
		const pat = createTestPatient({ id: PATIENT_ID, fullName: "Смирнова Екатерина Викторовна" });
		const chair = createTestChair({ id: CHAIR_ID, name: "Кабинет 1" });
		const appt = createTestAppointment({
			id: APPT_ID,
			patientId: PATIENT_ID,
			doctorUserId: DOCTOR_ID,
			chairId: CHAIR_ID,
			status: "confirmed",
			startsAt: "2026-12-21T17:00:00.000Z",
			endsAt: "2026-12-21T18:00:00.000Z",
			reason: "Лечение кариеса 36 зуба",
			attributionReason: "solo_doctor_auto",
			attributedUserId: DOCTOR_ID,
		});
		const soloDashboard = createTestDashboard({
			patients: [pat],
			clinicSettings: {
				staff: [doc],
				chairs: [chair],
				profile: { mode: "solo_doctor", timezone: "Europe/Moscow" },
			},
		});

		const html = renderGridCard({ appointment: appt, dashboard: soloDashboard, patient: pat, exactCardHeightPx: 140 });
		assert.ok(!html.includes("Орлов А.В."), "solo_doctor card must not repeat doctor name");
		assert.ok(!html.includes(`data-testid="appointment-source-badge-${APPT_ID}"`), "solo_doctor_auto must not render noise chip");
		assert.ok(html.includes("Кариес"), "keeps procedure label");
		assert.ok(html.includes(">36<"), "keeps tooth chip");
	});

	it("hides source chip and duration suffix on tight cards (<=56px)", () => {
		const doc = createTestStaffMember({ id: DOCTOR_ID, fullName: "Орлов Алексей Викторович", role: "doctor" });
		const pat = createTestPatient({ id: PATIENT_ID, fullName: "Иванов Петр" });
		const chair = createTestChair({ id: CHAIR_ID, name: "Кабинет 1" });
		const appt = createTestAppointment({
			id: APPT_ID,
			patientId: PATIENT_ID,
			doctorUserId: DOCTOR_ID,
			chairId: CHAIR_ID,
			status: "planned",
			startsAt: "2026-12-21T17:00:00.000Z",
			endsAt: "2026-12-21T17:20:00.000Z",
			reason: "Повторный осмотр 24 зуба",
			attributionReason: "acquisitionChannel=2gis",
		});
		const dashboard = createTestDashboard({
			patients: [pat],
			clinicSettings: {
				staff: [doc],
				chairs: [chair],
				profile: { mode: "small_clinic", timezone: "Europe/Moscow" },
			},
		});

		const html = renderGridCard({ appointment: appt, dashboard, patient: pat, exactCardHeightPx: 48 });
		assert.ok(!html.includes("20 мин"), "tight card omits duration suffix");
		assert.ok(!html.includes(`data-testid="appointment-source-badge-${APPT_ID}"`), "tight card omits source chip");
		assert.ok(html.includes("Осмотр"), "keeps compact procedure label");
		assert.ok(html.includes(">24<"), "keeps tooth chip");
	});
});

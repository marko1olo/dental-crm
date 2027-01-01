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
				completed: "Готово",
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
			{ kind: "channel", label: "Яндекс Карты", title: "Источник записи: Яндекс Карты", tone: "neutral" },
		);
		assert.deepEqual(
			resolveAppointmentSourceBadge(
				{ attributionReason: "acquisitionChannel=website", attributedUserId: null, attributedRole: null, doctorUserId: DOCTOR_ID },
				staffMap,
				false,
			),
			{ kind: "channel", label: "Онлайн", title: "Источник записи: Онлайн", tone: "neutral" },
		);
		assert.equal(
			resolveAppointmentSourceBadge(
				{ attributionReason: "chairside_rebooking_under_15m", attributedUserId: DOCTOR_ID, attributedRole: "doctor", doctorUserId: DOCTOR_ID },
				staffMap,
				false,
			)?.label,
			"Повторная",
		);
		assert.deepEqual(
			resolveAppointmentSourceBadge(
				{ attributionReason: "frontdesk_rebooking_over_15m", attributedUserId: ADMIN_ID, attributedRole: "administrator", doctorUserId: DOCTOR_ID },
				staffMap,
				false,
			),
			{
				kind: "author",
				label: "Зап.: Волкова",
				title: "Автор записи: Волкова Анна Сергеевна",
				tone: "neutral",
			},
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
		const decodedHtml = html.replace(/&amp;/g, "&");
		assert.ok(decodedHtml.includes(SCHEDULE_CARD_CONTROL_CLASS), "status and action controls share SSOT geometry");
		assert.ok(decodedHtml.includes(SCHEDULE_CARD_GHOST_ICON_CONTROL_CLASS), "menu trigger shares 28px rounded-lg geometry");
		assert.ok(html.includes("appointment-card-right-rail"), "menu trigger lives in full-height right rail so status pill and footer CTA align");
		assert.ok(html.includes("h-5 px-1.5 text-[11px] leading-none gap-1 rounded-md"), "all chips use uniform DenteBadge size=sm geometry");
		assert.ok(html.includes(`data-testid="appointment-debt-badge-${APPT_ID}"`), "renders debt chip");
		assert.ok(!html.includes("bg-[var(--warn-bg)]"), "debt chip must use neutral tone instead of warning");
		assert.ok(html.includes("items-center gap-1.5 min-w-0 flex-1 overflow-hidden"), "header aligns time, FIO, and chips on one midline");
	});

	it("separates allergy warning tone from neutral debt tone and strips verbose allergy prefix", () => {
		const doc = createTestStaffMember({ id: DOCTOR_ID, fullName: "Орлов Алексей Викторович", role: "doctor" });
		const pat = createTestPatient({
			id: PATIENT_ID,
			fullName: "Соколова Мария Ивановна",
			allergies: "Лидокаин",
			balanceRub: -3500,
		});
		const chair = createTestChair({ id: CHAIR_ID, name: "Кабинет 1" });
		const appt = createTestAppointment({
			id: APPT_ID,
			patientId: PATIENT_ID,
			doctorUserId: DOCTOR_ID,
			chairId: CHAIR_ID,
			status: "confirmed",
			startsAt: "2026-12-21T10:00:00.000Z",
			endsAt: "2026-12-21T11:00:00.000Z",
			reason: "Лечение кариеса (36 зуб)",
		});
		const dashboard = createTestDashboard({
			patients: [pat],
			clinicSettings: {
				staff: [doc],
				chairs: [chair],
				profile: { mode: "small_clinic", timezone: "Europe/Moscow" },
			},
		});

		const html = renderGridCard({ appointment: appt, dashboard, patient: pat, exactCardHeightPx: 120 });
		assert.ok(html.includes(">Лидокаин<"), "allergy chip displays allergen directly without verbose 'Внимание: ' prefix");
		assert.ok(!html.includes("Внимание: Лидокаин"), "must not truncate allergen behind 'Внимание: '");
		assert.ok(html.includes("bg-[var(--warn-bg)]"), "allergy chip uses quiet warning tone");
		assert.ok(html.includes("bg-[var(--paper-soft)]"), "debt chip uses calm neutral tone");
		assert.ok(!html.includes(`data-testid="appointment-cito-overbooking-badge"`), "non-urgent card has zero cito/danger chips");
		assert.ok(html.includes(">Кариес<") && !html.includes("()"), "parenthesized tooth strips cleanly without empty parens");
		assert.ok(html.includes(">36<"), "parenthesized tooth moves into tooth chip");
	});

	it("strips parenthesized FDI tooth forms cleanly without leaving brackets", () => {
		const withWord = formatProcedureAndTeethDisplay(createTestAppointment({ reason: "Лечение кариеса (36 зуб)" }));
		assert.equal(withWord.procedureLabel, "Лечение кариеса");
		assert.deepEqual(withWord.nonDuplicateTeeth, ["36"]);

		const bareNumber = formatProcedureAndTeethDisplay(createTestAppointment({ reason: "Лечение кариеса (24)" }));
		assert.equal(bareNumber.procedureLabel, "Лечение кариеса");
		assert.deepEqual(bareNumber.nonDuplicateTeeth, ["24"]);
	});

	it("omits dangling separator dot before doctor when procedure is empty (w07r parity)", () => {
		const doc = createTestStaffMember({ id: DOCTOR_ID, fullName: "Орлов Алексей Викторович", role: "doctor" });
		const pat = createTestPatient({ id: PATIENT_ID, fullName: "Иванов Петр" });
		const chair = createTestChair({ id: CHAIR_ID, name: "Кабинет 1" });
		const appt = createTestAppointment({
			id: APPT_ID,
			patientId: PATIENT_ID,
			doctorUserId: DOCTOR_ID,
			chairId: CHAIR_ID,
			status: "planned",
			startsAt: "2026-12-21T10:00:00.000Z",
			endsAt: "2026-12-21T11:00:00.000Z",
			reason: null,
		});
		const dashboard = createTestDashboard({
			patients: [pat],
			clinicSettings: {
				staff: [doc],
				chairs: [chair],
				profile: { mode: "small_clinic", timezone: "Europe/Moscow" },
			},
		});
		const html = renderGridCard({ appointment: appt, dashboard, patient: pat, exactCardHeightPx: 110 });
		assert.ok(html.includes("60 мин"), "shows duration on non-tight card");
		assert.ok(!html.includes("· Орлов А.В."), "no dangling dot before doctor when procedure is empty");
		assert.ok(html.includes("Орлов А.В."), "still renders doctor name");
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

	it("renders advance chip parity, hides comment on 122px card with signals row, and keeps comment on 164px card", () => {
		const doc = createTestStaffMember({ id: DOCTOR_ID, fullName: "Соколов Алексей Викторович", role: "doctor" });
		const patAdvance = createTestPatient({
			id: PATIENT_ID,
			fullName: "Смирнова Анна Сергеевна",
			allergies: "Пенициллины (Амоксиклав)",
			balanceRub: 15000,
		});
		const chair = createTestChair({ id: CHAIR_ID, name: "Кабинет 1" });
		const commentText = "1-й этап завершён, требуется обтурация через 10 дней";
		const appt90 = createTestAppointment({
			id: APPT_ID,
			patientId: PATIENT_ID,
			doctorUserId: DOCTOR_ID,
			chairId: CHAIR_ID,
			status: "completed",
			startsAt: "2026-12-21T09:00:00.000Z",
			endsAt: "2026-12-21T10:30:00.000Z",
			reason: "Эндодонтия зуба 46",
			comment: commentText,
		});
		const dashboard = createTestDashboard({
			patients: [patAdvance],
			clinicSettings: {
				staff: [doc],
				chairs: [chair],
				profile: { mode: "small_clinic", timezone: "Europe/Moscow" },
			},
		});

		const html122 = renderGridCard({ appointment: appt90, dashboard, patient: patAdvance, exactCardHeightPx: 122 });
		assert.ok(html122.includes(`data-testid="appointment-card-signals-row-${APPT_ID}"`), "122px card uses dedicated signals row");
		assert.ok(html122.includes(`data-testid="appointment-allergy-badge-${APPT_ID}"`), "shows allergy chip");
		assert.ok(html122.includes(`data-testid="appointment-advance-badge-${APPT_ID}"`), "shows advance chip on PC");
		assert.ok(html122.replace(/[\u00a0\u202f]/g, " ").includes("+15 000 ₽"), "renders formatted advance sum");
		assert.ok(!html122.includes(commentText), "hides clipped comment on 122px card with signals row");
		assert.ok(html122.includes("py-1"), "uses compact py-1 budget so 4 rows fit inside 122px with zero clipped tooth badge above Оплатить");
		assert.ok(html122.includes("h-[22px] min-h-[22px]"), "uses 22px status header row on 122px 4-row card to prevent vertical clipping");
		assert.ok(html122.includes("appointment-card-row-signals flex items-center flex-nowrap overflow-hidden gap-1.5 w-full min-w-0 h-5 shrink-0"), "signals row is shrink-0 h-5");
		assert.ok(html122.includes("appointment-card-row-procedure flex items-center flex-nowrap h-5 shrink-0"), "procedure + tooth row is shrink-0 h-5 (never crushed above Оплатить)");
		assert.ok(html122.includes(">46<"), "keeps tooth chip intact on 122px card with signals row");
		assert.ok(html122.includes("Оплатить"), "keeps Оплатить CTA intact on 122px card with signals row");

		const html164 = renderGridCard({ appointment: appt90, dashboard, patient: patAdvance, exactCardHeightPx: 164 });
		assert.ok(html164.includes(commentText), "shows comment on 164px card with ample vertical room");
		assert.ok(html164.includes("py-2"), "keeps generous py-2 padding on >=140px card");
		assert.ok(html164.includes(`data-testid="appointment-advance-badge-${APPT_ID}"`), "keeps advance chip on 164px card");
		assert.ok(html164.includes("appointment-card-row-procedure flex items-center flex-wrap"), "tall card keeps flex-wrap on procedure row");

		const html80 = renderGridCard({
			appointment: createTestAppointment({
				...appt90,
				endsAt: "2026-12-21T10:00:00.000Z",
				status: "planned",
				reason: "Контрольный осмотр ортодонта, выдача следующего сета элайнеров",
			}),
			dashboard,
			patient: createTestPatient({ id: PATIENT_ID, fullName: "Ковалева Елена Петровна", balanceRub: 0 }),
			exactCardHeightPx: 80,
		});
		assert.ok(html80.includes("appointment-card-row-procedure flex items-center flex-nowrap"), "60-min (80px) card keeps procedure+duration+doctor on one line without vertical clipping");
		assert.ok(html80.includes("justify-between gap-1.5"), "60-min card keeps >=6px gap between status pill and footer button");
	});

	it("compacts 'Профессиональная гигиена полости рта и зубов' without dangling 'и зубов' and renders DentalToothIcon on tooth chip", () => {
		assert.equal(formatCompactProcedureLabel("Профессиональная гигиена полости рта и зубов"), "Гигиена");
		assert.equal(
			formatCompactProcedureLabel("Профессиональная гигиена полости рта и зубов (воздушно-абразивная чистка)"),
			"Гигиена (воздушно-абразивная чистка)",
		);
		assert.equal(formatCompactProcedureLabel("Профессиональная гигиена полости рта"), "Гигиена");
		assert.equal(formatCompactProcedureLabel("Профессиональная гигиена"), "Гигиена");

		const doc = createTestStaffMember({ id: DOCTOR_ID, fullName: "Воронов Максим Сергеевич", role: "owner" });
		const pat = createTestPatient({ id: PATIENT_ID, fullName: "Ковалева Елена Петровна", balanceRub: 0 });
		const chair = createTestChair({ id: CHAIR_ID, name: "Кабинет 3" });
		const apptHygiene = createTestAppointment({
			id: APPT_ID,
			patientId: PATIENT_ID,
			doctorUserId: DOCTOR_ID,
			chairId: CHAIR_ID,
			status: "completed",
			startsAt: "2026-12-21T06:20:00.000Z",
			endsAt: "2026-12-21T06:55:00.000Z",
			reason: "Профессиональная гигиена полости рта и зубов",
			toothNumber: 11,
		});
		const dashboard = createTestDashboard({
			patients: [pat],
			clinicSettings: {
				staff: [doc],
				chairs: [chair],
				profile: { mode: "small_clinic", timezone: "Europe/Moscow" },
			},
		});

		const html = renderGridCard({ appointment: apptHygiene, dashboard, patient: pat, exactCardHeightPx: 48 });
		assert.ok(html.includes("Гигиена"), "Must show clean 'Гигиена' label");
		assert.equal(html.includes("Гигиена и зубов"), false, "Must never leave dangling 'и зубов'");
		assert.ok(html.includes('data-testid="dental-tooth-icon"'), "Tooth chip must render DentalToothIcon so bare 11 cannot be confused with cabinet number");
		assert.ok(html.includes('aria-label="Зуб 11"'), "Tooth chip must expose explicit aria-label='Зуб 11'");
		assert.ok(html.includes(">11<"), "Tooth chip keeps compact FDI numeral 11");
	});
});

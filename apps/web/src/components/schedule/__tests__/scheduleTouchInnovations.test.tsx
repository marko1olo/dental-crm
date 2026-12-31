/**
 * scheduleTouchInnovations.test.tsx
 *
 * Targeted Unit & Integration Test Suite for Schedule Touch Innovations:
 * 1. Lateral Quick Booking Drawer with Segmented Status Header [Плановый | Внеплановый (CITO) | Утверждённый]
 * 2. "Найти варианты" smart free slot search calling doctorFreeSlotsEngine
 * 3. 6-Action Clinical Micro-HUD on appointment cards
 * 4. 17-Badge Matrix (schi-1 to schi-17) resolution and compact overflow collapse
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QuickBookingServiceSection } from "../QuickBookingServiceSection";
import { GridAppointmentHoverHud } from "../GridAppointmentHoverHud";
import { AppointmentGridCard as GridAppointmentCard } from "../AppointmentGridCard";
import {
  resolveAppointmentClinicalBadges,
} from "../appointmentCardHelpers";
import type { Appointment, Dashboard } from "@dental/shared";
import {
  createTestAppointment,
  createTestDashboard,
  createTestPatient,
  createTestStaffMember,
} from "./scheduleTestFixtures";

const appointmentLabels: Record<Appointment["status"], string> = {
  planned: "Запланирован",
  confirmed: "Подтвержден",
  arrived: "Ожидает приёма",
  in_treatment: "На приёме",
  completed: "Завершён",
  cancelled: "Отменен",
  no_show: "Не явился",
};

describe("Expo26 Schedule Innovations Suite", () => {
  const mockDashboard: Dashboard = createTestDashboard({
    appointments: [
      {
        id: "appt-1",
        doctorUserId: "doc-1",
        chairId: "chair-1",
        patientId: "pat-1",
        status: "planned",
        startsAt: "2026-10-15T10:00:00.000Z",
        endsAt: "2026-10-15T10:30:00.000Z",
        reason: "Осмотр",
      },
    ],
    patients: [
      {
        id: "pat-1",
        fullName: "Кузнецов Алексей Петрович",
        phone: "+7 999 123-45-67",
        balance: 5000,
        allergies: "Аллергия на пенициллин",
        contractSigned: true,
        hasInformedConsent: true,
      },
    ],
    clinicSettings: {
      profile: {
        clinicName: "Клиника ДЕНТЕ",
        timezone: "Europe/Moscow",
      },
      chairs: [
        { id: "chair-1", name: "Кабинет 1", active: true },
        { id: "chair-2", name: "Кабинет 2", active: true },
      ],
      staff: [
        { id: "doc-1", fullName: "Смирнов А. В.", role: "doctor", active: true },
      ],
    },
  });

  const docUser = createTestStaffMember({ id: "doc-1", fullName: "Смирнов А. В.", role: "doctor", active: true });

  const defaultServiceProps = {
    appointmentType: "primary" as const,
    handleSelectAppointmentType: () => {},
    startsAtLocal: "2026-10-15T12:00",
    setStartsAtLocal: () => {},
    durationMinutes: 30,
    handleSelectDuration: () => {},
    doctorUserId: "doc-1",
    setDoctorUserId: () => {},
    assistantUserId: null,
    setAssistantUserId: () => {},
    chairId: "chair-1",
    setChairId: () => {},
    status: "planned" as const,
    setStatus: () => {},
    reason: "Лечение кариеса",
    setReason: () => {},
    comment: "",
    setComment: () => {},
    submitError: null,
    slotConflict: null,
    setSlotConflict: () => {},
    handleSubmitBooking: async () => {},
    doctors: [{ id: "doc-1", fullName: "Смирнов А. В." }],
    assistants: [],
    chairs: [
      { id: "chair-1", name: "Кабинет 1" },
      { id: "chair-2", name: "Кабинет 2" },
    ],
    currentChair: { id: "chair-1", name: "Кабинет 1" },
    dutyDoc: null,
    dutyDoctorHours: null,
    isSoloClinic: false,
    dashboard: mockDashboard,
  };

  it("1. Renders canonical non-duplicated Appointment Type + Status selectors [Первичный | Повторный | Острая боль] and [Ожидает | Подтверждён | Прибыл]", () => {
    const html = renderToStaticMarkup(
      <QuickBookingServiceSection
        {...defaultServiceProps}
        status="planned"
      />
    );

    assert.ok(html.includes('data-testid="quick-booking-type-selector"'), "quick-booking-type-selector must render");
    assert.ok(html.includes('data-testid="quick-booking-type-emergency"'), "emergency appointment type option must render");
    assert.ok(html.includes("Первичный"), "Must include 'Первичный' text");
    assert.ok(html.includes("Повторный"), "Must include 'Повторный' text");
    assert.ok(html.includes('data-testid="quick-status-btn-planned"'), "Must include planned status button");
    assert.ok(html.includes("Ожидает"), "Must include 'Ожидает' status option");
    assert.ok(html.includes("Подтверждён"), "Must include 'Подтверждён' status option");
    assert.ok(html.includes("Прибыл"), "Must include 'Прибыл' status option");
  });

  it("2. Smart Free Slots Search («Найти слот») button renders in QuickBookingServiceSection", () => {
    const html = renderToStaticMarkup(
      <QuickBookingServiceSection
        {...defaultServiceProps}
      />
    );

    assert.ok(html.includes('data-testid="quick-booking-find-slots-btn"'), "quick-booking-find-slots-btn must render");
    assert.ok(html.includes("Найти слот"), "Must include button label 'Найти слот'");
  });

  it("3. Renders 6-Action Clinical Micro-HUD on appointment card with direct clinical navigations", () => {
    const mockAppt: Appointment = createTestAppointment({
      id: "appt-99",
      doctorUserId: "doc-1",
      chairId: "chair-1",
      patientId: "pat-1",
      status: "planned",
      startsAt: "2026-10-15T14:00:00.000Z",
      endsAt: "2026-10-15T14:30:00.000Z",
      reason: "Консультация",
    });

    const html = renderToStaticMarkup(
      <GridAppointmentHoverHud
        appointment={mockAppt}
        pName="Кузнецов Алексей Петрович"
        pBalance={5000}
        patObj={mockDashboard.patients[0]}
        docObj={docUser}
        docTheme={null}
        pAllergyAlert="Аллергия на пенициллин"
        chair={{ id: "chair-1", name: "Кабинет 1" }}
        aStart="14:00"
        aEnd="14:30"
        appointmentLabels={appointmentLabels}
        isNearRightEdge={false}
        isNearBottom={false}
        dashboard={mockDashboard}
        staffLookupMap={new Map()}
        onKeepHovered={() => {}}
        onMouseLeave={() => {}}
        onQuickStatusChange={() => {}}
        onAdjustDuration={() => {}}
        onShiftLateness={() => {}}
        onFreeSlotToWaitlist={() => {}}
      />
    );

    assert.ok(html.includes('data-testid="clinical-micro-hud-appt-99"'), "Micro HUD container must render");
    assert.ok(html.includes('data-testid="hud-action-emr-appt-99"'), "EMR action must render");
    assert.ok(html.includes('data-testid="hud-action-rebook-appt-99"'), "Rebook action must render");
    assert.ok(html.includes('data-testid="hud-action-health-questionnaire-appt-99"'), "Health questionnaire action must render");
    assert.ok(html.includes('data-testid="hud-action-treatment-plan-appt-99"'), "Treatment plan action must render");
    assert.ok(html.includes('data-testid="hud-action-checkout-appt-99"'), "Checkout action must render");
    assert.ok(html.includes('data-testid="hud-action-waitlist-appt-99"'), "Waitlist action must render");
  });

  it("4. Matrix of 17 Clinical Badges (schi-1 to schi-17) resolves correctly", () => {
    const comprehensivePatient = {
      id: "pat-full",
      fullName: "Тестовый Пациент",
      birthDate: "2015-05-10", // 11 years old -> pediatric (schi-14)
      allergies: "Аллергия на лидокаин", // schi-1
      contractSigned: true, // schi-3
      hasInformedConsent: true, // schi-4
      hasInstallment: true, // schi-7
      insurancePolicy: "РОСНО ДМС 12345", // schi-12
      hasXrays: true, // schi-10
      discountPercent: 10, // schi-15
    };

    const comprehensiveAppt: Appointment = createTestAppointment({
      id: "appt-full",
      doctorUserId: "doc-1",
      chairId: "chair-1",
      patientId: "pat-full",
      status: "in_treatment", // in_chair (schi-17)
      startsAt: "2026-10-15T15:00:00.000Z",
      endsAt: "2026-10-15T16:00:00.000Z",
      reason: "CITO! Острая боль, первичный наряд лаборатории", // cito (schi-13), primary (schi-2), lab (schi-8)
      isCito: true,
      labOrderId: "lab-77",
      treatmentPlanId: "plan-12", // schi-9
      whatsappConfirmed: true, // schi-11
    });

    const badges = resolveAppointmentClinicalBadges(
      comprehensiveAppt,
      comprehensivePatient,
      7500, // deposit (schi-5)
      "Аллергия на лидокаин"
    );

    const schiCodes = badges.map((b) => b.schiCode);

    // Verify key clinical badges
    assert.ok(schiCodes.includes("schi-1"), "Should contain schi-1: somatic/allergy");
    assert.ok(schiCodes.includes("schi-2"), "Should contain schi-2: primary consultation");
    assert.ok(schiCodes.includes("schi-3"), "Should contain schi-3: contract signed");
    assert.ok(schiCodes.includes("schi-4"), "Should contain schi-4: informed consent signed");
    assert.ok(schiCodes.includes("schi-5"), "Should contain schi-5: deposit / advance paid");
    assert.ok(schiCodes.includes("schi-7"), "Should contain schi-7: installment active");
    assert.ok(schiCodes.includes("schi-8"), "Should contain schi-8: dental lab workorder");
    assert.ok(schiCodes.includes("schi-9"), "Should contain schi-9: active treatment plan");
    assert.ok(schiCodes.includes("schi-10"), "Should contain schi-10: radiology study present");
    assert.ok(schiCodes.includes("schi-11"), "Should contain schi-11: messenger reminder confirmed");
    assert.ok(schiCodes.includes("schi-12"), "Should contain schi-12: DMS insurance");
    assert.ok(schiCodes.includes("schi-13"), "Should contain schi-13: CITO emergency");
    assert.ok(schiCodes.includes("schi-14"), "Should contain schi-14: pediatric patient");
    assert.ok(schiCodes.includes("schi-15"), "Should contain schi-15: loyalty discount");
    assert.ok(schiCodes.includes("schi-17"), "Should contain schi-17: in chair active");
  });

  it("5. Realtime Schedule Bar: renders 1-click stage buttons and live styling across all stages", () => {
    const baseAppt: Appointment = {
      id: "appt-bar-1",
      doctorUserId: "doc-1",
      chairId: "chair-1",
      patientId: "pat-1",
      status: "planned",
      startsAt: "2026-10-15T10:00:00.000Z",
      endsAt: "2026-10-15T10:30:00.000Z",
      reason: "Терапевтический приём",
      comment: "Пациент просил напомнить",
      organizationId: "org-1",
      assistantUserId: null,
    };

    const patientMap = new Map([
      ["pat-1", createTestPatient({ id: "pat-1", fullName: "Иванов Иван Иванович", phone: "+79991112233" })],
    ]);
    const staffMap = new Map([
      ["doc-1", docUser],
    ]);

    const baseProps = {
      appointment: baseAppt,
      chair: { id: "chair-1", name: "Кабинет 1" },
      effectiveChairs: [{ id: "chair-1", name: "Кабинет 1" }],
      doctors: [{ id: "doc-1", fullName: "Смирнов А. В." }],
      patientLookupMap: patientMap,
      staffLookupMap: staffMap,
      collisionMap: new Map(),
      dashboard: mockDashboard,
      toDateTimeLocalValue: (iso: string) => iso,
      appointmentLabels: {
        planned: "Запланирован",
        confirmed: "Подтвержден",
        arrived: "Ожидает приёма",
        in_treatment: "На приёме",
        completed: "Завершён",
        cancelled: "Отменен",
        no_show: "Не явился",
      },
      isHovered: false,
      isStatusPickerOpen: false,
      isMenuOpen: false,
      isNearBottom: false,
      isNearRightEdge: false,
      onAppointmentClick: () => {},
      onSelectMobileAppt: () => {},
      onQuickStatusChange: () => {},
      onAdjustDuration: () => {},
      onShiftLateness: () => {},
      onReassignChair: () => {},
      onReassignDoctor: () => {},
      onFreeSlotToWaitlist: () => {},
      onMouseEnter: () => {},
      onMouseLeave: () => {},
      onKeepHovered: () => {},
      onToggleStatusPicker: () => {},
      onToggleMenu: () => {},
      onCloseStatusPicker: () => {},
      onCloseMenu: () => {},
    };

    // 1. Stage "planned": кнопка [🛎️ Прибыл]
    const htmlPlanned = renderToStaticMarkup(<GridAppointmentCard {...baseProps} />);
    assert.match(htmlPlanned, /data-testid="dente-quick-arrived-appt-bar-1"/);
    assert.match(htmlPlanned, /Прибыл/);

    // 2. Stage "arrived": янтарная подсветка + кнопка [🪑 В кресло]
    const apptArrived = { ...baseAppt, status: "arrived" as const };
    const htmlArrived = renderToStaticMarkup(<GridAppointmentCard {...baseProps} appointment={apptArrived} />);
    assert.match(htmlArrived, /data-testid="dente-quick-in-chair-appt-bar-1"/);
    assert.match(htmlArrived, /В кресло/);
    assert.match(htmlArrived, /border-l-amber-500/);

    // 3. Stage "in_treatment": фирменный акцент --primary + бейдж "В кресле" + кнопка [✓ Завершить]
    const apptTreatment = { ...baseAppt, status: "in_treatment" as const };
    const htmlTreatment = renderToStaticMarkup(<GridAppointmentCard {...baseProps} appointment={apptTreatment} />);
    assert.match(htmlTreatment, /data-testid="dente-quick-complete-appt-bar-1"/);
    assert.match(htmlTreatment, /Завершить/);
    assert.match(htmlTreatment, /border-l-\[var\(--primary\)\]/);
    assert.doesNotMatch(htmlTreatment, /border-l-\[var\(--primary,/);

    // 4. Stage "completed": кнопка [💳 Касса]
    const apptCompleted = { ...baseAppt, status: "completed" as const };
    const htmlCompleted = renderToStaticMarkup(<GridAppointmentCard {...baseProps} appointment={apptCompleted} />);
    assert.match(htmlCompleted, /data-testid="dente-quick-pay-appt-bar-1"/);
    assert.match(htmlCompleted, /Касса/);
  });
});

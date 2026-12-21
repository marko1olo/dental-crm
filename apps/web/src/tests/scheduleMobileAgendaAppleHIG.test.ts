import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { extractToothBadge } from "../components/schedule/mobile/ScheduleMobileAgendaView";
import type { Appointment, Patient } from "@dental/shared";
import type { ScheduleMobileTimelineRowProps } from "../components/schedule/mobile/ScheduleMobileTimelineRow";

function makeAppt(overrides: Partial<Appointment> & Pick<Appointment, "id" | "status" | "startsAt" | "endsAt">): Appointment {
  return {
    organizationId: "org-1",
    patientId: "pat-1",
    doctorUserId: null,
    chairId: null,
    reason: "",
    comment: "",
    ...overrides,
  };
}

function makeDashboard(patients: Array<Pick<Patient, "id" | "fullName">>): ScheduleMobileTimelineRowProps["dashboard"] {
  const minimalPatients: Patient[] = patients.map((p) => ({
    id: p.id,
    organizationId: "org-1",
    status: "active",
    fullName: p.fullName,
    birthDate: null,
    gender: null,
    phone: "",
    email: null,
    notes: "",
    administrativeProfile: null,
    balanceRub: 0,
    balanceKopecks: 0,
    createdAt: "2026-10-15T00:00:00Z",
    updatedAt: "2026-10-15T00:00:00Z",
  }));
  return {
    patients: minimalPatients,
    clinicSettings: { chairs: [], staff: [] },
  };
}

const APPOINTMENT_LABELS: Record<Appointment["status"], string> = {
  planned: "Запланирован",
  confirmed: "Подтверждён",
  arrived: "Пришёл",
  in_treatment: "В кресле",
  completed: "Завершен",
  cancelled: "Отменён",
  no_show: "Не явился",
};

describe("Schedule Mobile Agenda Apple HIG & Ergonomics", () => {
  it("extracts tooth badge from toothNumber field", () => {
    const appt = Object.assign(
      makeAppt({
        id: "a-1",
        status: "planned",
        startsAt: "2026-10-15T09:00:00Z",
        endsAt: "2026-10-15T10:00:00Z",
      }),
      { toothNumber: "24" },
    );

    const badge = extractToothBadge(appt);
    assert.equal(badge, "Зуб 24");
  });

  it("extracts tooth badge from labOrder toothFdi", () => {
    const appt = Object.assign(
      makeAppt({
        id: "a-2",
        status: "in_treatment",
        startsAt: "2026-10-15T10:30:00Z",
        endsAt: "2026-10-15T11:45:00Z",
      }),
      { labOrder: { toothFdi: "16" } },
    );

    const badge = extractToothBadge(appt);
    assert.equal(badge, "Зуб 16");
  });

  it("extracts tooth badge from reason text with Russian tooth mention", () => {
    const appt = makeAppt({
      id: "a-3",
      status: "arrived",
      reason: "Лечение глубокого кариеса зуба 36",
      startsAt: "2026-10-15T12:00:00Z",
      endsAt: "2026-10-15T13:00:00Z",
    });

    const badge = extractToothBadge(appt);
    assert.equal(badge, "Зуб 36");
  });

  it("extracts normalized tooth badge from dotted notation like 2.4", () => {
    const appt = Object.assign(
      makeAppt({
        id: "a-4",
        status: "completed",
        startsAt: "2026-10-15T14:00:00Z",
        endsAt: "2026-10-15T15:00:00Z",
      }),
      { serviceTitle: "Эндодонтия 2.4" },
    );

    const badge = extractToothBadge(appt);
    assert.equal(badge, "Зуб 24");
  });

  it("rejects non-dental dotted decimals (time, measurements, pH, versions, implants)", () => {
    const nonDentalReasons = [
      "Приём перенесён на 12.30",
      "Разрез 1.5 мм",
      "Орошение раствором рН 7.4",
      "Анестезия pH 7.4 буфер",
      "Инфильтрация 1.7 мл",
      "Версия протокола 2.4.1",
      "Имплант 4.5x10",
    ];
    for (const [idx, reason] of nonDentalReasons.entries()) {
      const appt = makeAppt({
        id: `a-neg-${idx}`,
        status: "planned",
        reason,
        startsAt: "2026-10-15T14:00:00Z",
        endsAt: "2026-10-15T15:00:00Z",
      });
      assert.equal(extractToothBadge(appt), null, `Must not treat "${reason}" as a tooth`);
    }
  });

  it("returns null when no tooth is referenced in appointment", () => {
    const appt = makeAppt({
      id: "a-5",
      status: "planned",
      reason: "Первичная консультация и КТ",
      startsAt: "2026-10-15T16:00:00Z",
      endsAt: "2026-10-15T16:30:00Z",
    });

    const badge = extractToothBadge(appt);
    assert.equal(badge, null);
  });

  it("renders 1-tap 'Прибыл' CTA on planned appointment timeline row", async () => {
    const React = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { ScheduleMobileTimelineRow } = await import("../components/schedule/mobile/ScheduleMobileTimelineRow");

    const appt = makeAppt({
      id: "a-planned-1",
      status: "planned",
      startsAt: "2026-10-15T09:00:00Z",
      endsAt: "2026-10-15T09:30:00Z",
      reason: "Консультация",
    });

    const html = renderToStaticMarkup(
      React.createElement(ScheduleMobileTimelineRow, {
        item: {
          type: "appointment",
          appointment: appt,
          startsAtLocal: "09:00",
          endsAtLocal: "09:30",
          durationMinutes: 30,
        },
        effectiveDateKey: "2026-10-15",
        selectedDoctorId: null,
        selectedChairId: null,
        dashboard: makeDashboard([{ id: "pat-1", fullName: "Кузнецов Петр" }]),
        patientName: () => "Кузнецов Петр",
        appointmentLabels: APPOINTMENT_LABELS,
        onSelectMobileAppt: () => {},
      })
    );

    assert.ok(html.includes('data-testid="mobile-chair-btn-a-planned-1"'));
    assert.ok(html.includes("Прибыл"));
  });

  it("renders 1-tap 'В приём' CTA on in_treatment appointment timeline row", async () => {
    const React = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { ScheduleMobileTimelineRow } = await import("../components/schedule/mobile/ScheduleMobileTimelineRow");

    const appt = makeAppt({
      id: "a-treatment-1",
      status: "in_treatment",
      startsAt: "2026-10-15T10:00:00Z",
      endsAt: "2026-10-15T11:00:00Z",
      reason: "Лечение пульпита",
    });

    const html = renderToStaticMarkup(
      React.createElement(ScheduleMobileTimelineRow, {
        item: {
          type: "appointment",
          appointment: appt,
          startsAtLocal: "10:00",
          endsAtLocal: "11:00",
          durationMinutes: 60,
        },
        effectiveDateKey: "2026-10-15",
        selectedDoctorId: null,
        selectedChairId: null,
        dashboard: makeDashboard([{ id: "pat-1", fullName: "Кузнецов Петр" }]),
        patientName: () => "Кузнецов Петр",
        appointmentLabels: APPOINTMENT_LABELS,
        onSelectMobileAppt: () => {},
      })
    );

    assert.ok(html.includes('data-testid="mobile-chair-btn-a-treatment-1"'));
    assert.ok(html.includes("В приём"));
  });

  it("renders 1-tap 'К оплате' CTA on completed appointment timeline row", async () => {
    const React = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { ScheduleMobileTimelineRow } = await import("../components/schedule/mobile/ScheduleMobileTimelineRow");

    const appt = makeAppt({
      id: "a-completed-1",
      status: "completed",
      startsAt: "2026-10-15T11:00:00Z",
      endsAt: "2026-10-15T12:00:00Z",
      reason: "Установка пломбы",
    });

    const html = renderToStaticMarkup(
      React.createElement(ScheduleMobileTimelineRow, {
        item: {
          type: "appointment",
          appointment: appt,
          startsAtLocal: "11:00",
          endsAtLocal: "12:00",
          durationMinutes: 60,
        },
        effectiveDateKey: "2026-10-15",
        selectedDoctorId: null,
        selectedChairId: null,
        dashboard: makeDashboard([{ id: "pat-1", fullName: "Кузнецов Петр" }]),
        patientName: () => "Кузнецов Петр",
        appointmentLabels: APPOINTMENT_LABELS,
        onSelectMobileAppt: () => {},
      })
    );

    assert.ok(html.includes('data-testid="mobile-pay-btn-a-completed-1"'));
    assert.ok(html.includes("К оплате"));
  });

  it("renders floating bottom bar with '+ Записать визит' CTA conforming to Apple HIG", async () => {
    const React = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { ScheduleMobileBottomBar } = await import("../components/schedule/mobile/ScheduleMobileBottomBar");

    const html = renderToStaticMarkup(
      React.createElement(ScheduleMobileBottomBar, {
        isVisible: true,
        onAction: () => {},
      })
    );

    assert.ok(html.includes('data-testid="schedule-mobile-add-btn"'));
    assert.ok(html.includes("+ Записать визит"));
    assert.ok(html.includes("schedule-mobile-primary-action-btn"));
  });
});

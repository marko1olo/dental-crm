import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QuickBookingDrawerFooter } from "../QuickBookingDrawer";
import { AppointmentCardContextMenu } from "../appointmentContextMenu/index";
import { GridAppointmentQuickActions } from "../GridAppointmentQuickActions";
import { createTestAppointment, createTestDashboard } from "./scheduleTestFixtures";

describe("Schedule, Chair Grid & Quick Booking Button Primitives Inquisition (Red Team)", () => {
  it("2. QuickBookingDrawerFooter enforces Floating Bottom Bar with safe areas and canonical buttons", () => {
    const html = renderToStaticMarkup(
      <QuickBookingDrawerFooter
        isSubmitting={false}
        hasCollision={false}
        isDirty={true}
        onSubmit={() => {}}
        onRequestClose={() => {}}
        onDiscardDraft={() => {}}
        onCopyConfirmation={() => {}}
      />
    );

    // Safe-area footer controls container (sticky/backdrop live on outer ModalSurface footer)
    assert.ok(html.includes("env(safe-area-inset-bottom"));
    assert.ok(html.includes("flex-row-reverse items-center justify-between"));

    // Primary button with «Записать на приём»
    assert.ok(html.includes('data-testid="quick-drawer-save-btn"'));
    assert.ok(html.includes("primary-button"));
    assert.ok(html.includes("Записать на приём"));

    // Cancel button
    assert.ok(html.includes('data-testid="quick-booking-cancel-btn"'));
    assert.ok(html.includes("secondary-button"));
    assert.ok(html.includes("Отмена"));

    // Discard button
    assert.ok(html.includes('data-testid="quick-booking-discard-draft-btn"'));
    assert.ok(html.includes("danger-button"));

    // Copy confirmation button
    assert.ok(html.includes('data-testid="quick-booking-copy-confirmation-btn"'));
    assert.ok(html.includes("secondary-button"));
    assert.strictEqual(html.includes("var(--primary)") || html.includes("var(--teal)"), true);
  });

  it("3. AppointmentCardContextMenu enforces .icon-button trigger and consistent menuitem density", () => {
    const defaultAppointment = createTestAppointment({
      id: "appt-1",
      startsAt: "2026-10-16T10:00:00Z",
      status: "planned",
      reason: "Консультация",
    });

    const html = renderToStaticMarkup(
      <AppointmentCardContextMenu
        appointment={defaultAppointment}
        dashboard={createTestDashboard({ clinicSettings: { staff: [] } })}
        appointmentSuggestions={[]}
        appointmentPatient={{ id: "pat-1", fullName: "Сидоров С.С.", phone: "+79991234567" }}
        appointmentPatientName="Сидоров С.С."
        appointmentDoctor={{ fullName: "Д-р Иванов" }}
        isQuickStatusUpdating={false}
        openScheduleSuggestion={() => {}}
        handleShiftAppointmentTime={() => {}}
        handleQuickStatusChange={() => {}}
        repeatAppointment={() => {}}
        openAppointmentEditor={() => {}}
      />
    );

    // Trigger is canonical .icon-button
    assert.ok(html.includes('data-testid="appointment-context-menu-btn"'));
    assert.ok(html.includes("icon-button"));
    assert.ok(html.includes("var(--teal-text)"));
    assert.equal(html.includes("text-[var(--teal)]"), false);
  });

  it("4. GridAppointmentQuickActions enforces clinical design tokens without hardcoded colors", () => {
    const plannedAppt = createTestAppointment({
      id: "appt-100",
      status: "planned",
    });

    const html = renderToStaticMarkup(
      <GridAppointmentQuickActions
        appointment={plannedAppt}
        pName="Иванов И."
        isHovered={true}
        onQuickStatusChange={() => {}}
      />
    );

    assert.ok(html.includes('data-testid="dente-realtime-bar-appt-100"'));
    assert.ok(html.includes('data-testid="dente-quick-arrived-appt-100"'));
    assert.ok(html.includes('data-testid="dente-quick-start-treatment-appt-100"'));
    assert.ok(html.includes("var(--primary)"));
    assert.ok(!html.includes("primary-button"));
    assert.ok(!html.includes("animate-pulse"));
  });
});

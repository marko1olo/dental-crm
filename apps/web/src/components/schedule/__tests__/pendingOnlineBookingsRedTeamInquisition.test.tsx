import { describe, it, expect, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PendingOnlineBookingsModal } from "../PendingOnlineBookingsModal";
import { PendingOnlineBookingCard } from "../PendingOnlineBookingCard";
import type { Appointment } from "@dental/shared";
import { createTestDashboard } from "./scheduleTestFixtures";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

describe("PendingOnlineBookingsModal Red Team Inquisition (Mandates 8e, 8b, Apple HIG)", () => {
  const mockBooking: Appointment = {
    id: "online-booking-1",
    organizationId: "org-1",
    patientId: "pat-100",
    doctorUserId: "doc-1",
    chairId: "chair-1",
    startsAt: "2026-10-26T10:00:00Z",
    endsAt: "2026-10-26T10:30:00Z",
    status: "planned",
    reason: "Осмотр и чистка",
    comment: "Пациент: Иванов Иван Иванович, +7 999 123-45-67",
  };

  const defaultProps = {
    isOpen: true,
    onClose: vi.fn(),
    pendingBookings: [mockBooking],
    dashboard: createTestDashboard({
      clinicSettings: {
        staff: [{ id: "doc-1", fullName: "Д-р Петров П.П.", role: "doctor" }],
        chairs: [{ id: "chair-1", name: "Терапевтический кабинет №1" }],
      },
      patients: [{ id: "pat-100", fullName: "Иванов Иван Иванович", phone: "+7 (999) 123-45-67" }],
    }),
    onSelectAppointment: vi.fn(),
  };

  it("1. Zero disabled buttons: confirmation and detail buttons NEVER contain disabled={true}", () => {
    const html = renderToStaticMarkup(<PendingOnlineBookingsModal {...defaultProps} />);

    expect(html).toContain('data-testid="confirm-online-booking-btn-online-booking-1"');
    expect(html).toContain('data-test-confirm="slot"');
    expect(html).not.toMatch(/\sdisabled(?:=""|\s|>)/);
  });

  it("2. Touch ergonomics: action buttons enforce mobile-scoped max-md:min-h-[44px] without desktop coarse bloat (Mandate 8am)", () => {
    const html = renderToStaticMarkup(
      <PendingOnlineBookingCard
        booking={mockBooking}
        dashboard={defaultProps.dashboard}
        isConfirming={false}
        onConfirm={vi.fn()}
        onSelectAppointment={vi.fn()}
      />
    );

    expect(html).toContain("max-md:min-h-[44px]");
    expect(html).not.toContain("pointer-coarse:min-h-[44px]");
    expect(html).toContain("Подтвердить и занять слот");
    expect(html).toContain("Детали записи");
  });

  it("3. Non-blocking state: confirming state sets aria-busy without disabled lock", () => {
    const htmlBusy = renderToStaticMarkup(
      <PendingOnlineBookingCard
        booking={mockBooking}
        dashboard={defaultProps.dashboard}
        isConfirming={true}
        onConfirm={vi.fn()}
        onSelectAppointment={vi.fn()}
      />
    );

    expect(htmlBusy).toContain('aria-busy="true"');
    expect(htmlBusy).toContain("animate-spin");
    expect(htmlBusy).not.toMatch(/\sdisabled(?:=""|\s|>)/);
  });

  it("4. Mandate 8b Anti-monolith verification: decomposed modules render concrete modal, card, and empty-state markup", async () => {
    const { PendingOnlineBookingsModal } = await import("../PendingOnlineBookingsModal.js");
    const { PendingOnlineBookingCard } = await import("../PendingOnlineBookingCard.js");
    const { PendingOnlineBookingsEmptyState } = await import("../PendingOnlineBookingsEmptyState.js");

    const cardHtml = renderToStaticMarkup(
      <PendingOnlineBookingCard
        booking={mockBooking}
        dashboard={defaultProps.dashboard}
        isConfirming={false}
        onConfirm={vi.fn()}
      />
    );
    const emptyHtml = renderToStaticMarkup(<PendingOnlineBookingsEmptyState />);
    const closedModalHtml = renderToStaticMarkup(
      <PendingOnlineBookingsModal
        isOpen={false}
        onClose={vi.fn()}
        pendingBookings={[]}
        dashboard={defaultProps.dashboard}
        confirmingId={null}
        onConfirmBooking={vi.fn()}
      />
    );

    expect(cardHtml).toContain(`pending-online-booking-card-${mockBooking.id}`);
    expect(emptyHtml).toContain("Все онлайн-заявки подтверждены");
    expect(closedModalHtml).toBe("");
  });
});

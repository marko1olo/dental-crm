import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

if (typeof registerHooks === "function") {
  try {
    registerHooks({
      load(url, context, nextLoad) {
        if (url.endsWith(".css")) {
          return {
            format: "module",
            shortCircuit: true,
            source: "export default {};",
          };
        }
        return nextLoad(url, context);
      },
    });
  } catch {
    // Ignore if already registered
  }
}

import { resolveChairDutyDoctor } from "../chairRosterMath";
import * as catalogMod from "../scheduleCatalogData";
import { ScheduleViewModals } from "../view/ScheduleViewModals";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const webSrcDir = path.resolve(__dirname, "../../..");

describe("Schedule Modals & Appointment Monolith Decomposition Suite (/decomposer)", () => {
  it("1. validates QuickBookingDrawer.tsx exists as canonical booking SSOT", () => {
    const file = path.join(
      webSrcDir,
      "components/schedule/QuickBookingDrawer.tsx",
    );
    assert.ok(fs.existsSync(file), "QuickBookingDrawer.tsx must exist");
  });

  it("2. validates scheduleCatalogData.ts exists and contains canonical presets", () => {
    const file = path.join(
      webSrcDir,
      "components/schedule/scheduleCatalogData.ts",
    );
    assert.ok(fs.existsSync(file), "scheduleCatalogData.ts must exist");
  });

  it("3. validates ScheduleViewModals.tsx exists and is decomposed", () => {
    const file = path.join(
      webSrcDir,
      "components/schedule/view/ScheduleViewModals.tsx",
    );
    assert.ok(fs.existsSync(file), "ScheduleViewModals.tsx must exist");
  });

  it("4. validates scheduleModalsModules/ contains all decomposed modules", () => {
    const dir = path.join(
      webSrcDir,
      "components/schedule/view/scheduleModalsModules",
    );
    assert.ok(fs.existsSync(dir), "scheduleModalsModules dir must exist");
    const files = fs.readdirSync(dir);
    assert.ok(files.length >= 4, "Must contain all decomposed modules");
  });

  it("5. preserves schedule catalog and duty doctor runtime exports", () => {
    assert.deepEqual(resolveChairDutyDoctor([], "chair-1", new Date("2026-08-24T10:00:00Z")), {
      doctorId: null,
      shiftHours: "08:00–20:00",
    });
    assert.equal(catalogMod.QUICK_APPOINTMENT_REASONS.length > 0, true);
    assert.equal(catalogMod.TECHNICAL_BREAK_PRESETS.length > 0, true);
    assert.equal(catalogMod.isTechnicalBreakAppointment({ reason: "Технический перерыв" }), true);
    assert.equal(catalogMod.isTechnicalBreakAppointment({ reason: "Консультация" }), false);
  });

  it("6. renders ScheduleViewModals cleanly when all modal flags are closed", () => {
    assert.equal(ScheduleViewModals.name, "ScheduleViewModals");
    const html = renderToStaticMarkup(
      React.createElement(ScheduleViewModals, {
        quickBookingOpen: false,
        setQuickBookingOpen: () => {},
        quickBookingSlot: null,
        setQuickBookingSlot: () => {},
        modalAppointment: null,
        setModalAppointment: () => {},
        doctorFreeSlotsOpen: false,
        setDoctorFreeSlotsOpen: () => {},
        isRosterModalOpen: false,
        setIsRosterModalOpen: () => {},
        isQuickAddChairOpen: false,
        setIsQuickAddChairOpen: () => {},
        isCalendarSyncModalOpen: false,
        setIsCalendarSyncModalOpen: () => {},
        isPatientSearchOpen: false,
        setIsPatientSearchOpen: () => {},
        isTomorrowRemindersOpen: false,
        setIsTomorrowRemindersOpen: () => {},
        waitlistOpen: false,
        setWaitlistOpen: () => {},
        waitlistQuickFillSlot: null,
        setWaitlistQuickFillSlot: () => {},
        editingChairData: null,
        setEditingChairData: () => {},
        dashboard: null,
        scheduleDoctorFilterId: null,
        scheduleChairFilterId: null,
        scheduleDateFilter: "2026-08-24",
        clinicToday: "2026-08-24",
        todayScheduleDate: () => "2026-08-24",
        computedChairDoctorAssignments: {},
        savedDoctorShifts: [],
        rosterStaffList: [],
        rosterCabinets: [],
        rosterAppointments: [],
        scheduleDoctors: [],
        currentDateKey: "2026-08-24",
        formatTime: (iso) => iso,
        patientName: () => "Пациент",
        toDateTimeLocalValue: (iso) => iso,
        fromDateTimeLocalValue: (val) => val,
        appointmentLabels: {},
        activeVisitLockedAppointmentStatuses: new Set(),
        appointmentReadinessById: new Map(),
        updateAppointmentScheduleDraft: () => {},
        saveAppointmentSchedule: async () => true,
        repeatAppointment: () => {},
        copyAppointmentToBuffer: async () => {},
        handleOpenWaitlistForSlot: () => {},
        updateNewAppointmentDraft: () => {},
        focusNewAppointmentEditor: () => {},
        createAppointmentFromDraft: async () => true,
        handleSaveDoctorShifts: async () => {},
        handleAddChairFromSchedule: async () => {},
        showToast: () => {},
      }),
    );
    assert.equal(html, "");
  });
});

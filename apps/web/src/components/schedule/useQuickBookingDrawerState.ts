import { useCallback, useEffect, useMemo, useState } from "react";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import type { QuickBookingAppointmentType } from "./patientReliabilityScore";
import type { QuickBookingDrawerProps } from "./QuickBookingDrawerTypes";
import { useQuickBookingPatientSearch } from "./useQuickBookingPatientSearch";
import { useQuickBookingSlotSync } from "./useQuickBookingSlotSync";
import { useQuickBookingCollision } from "./useQuickBookingCollision";
import { useQuickBookingDraft } from "./useQuickBookingDraft";
import { useQuickBookingSubmit } from "./useQuickBookingSubmit";
import { useQuickBookingStaff } from "./useQuickBookingStaff";
import { useQuickBookingDateTime } from "./useQuickBookingDateTime";
import { useScheduleSlotLease } from "./useScheduleSlotLease";
import { onClinicEvent } from "../../lib/clinicEventBus";

export function useQuickBookingDrawerState(props: QuickBookingDrawerProps) {
  const {
    isOpen, onClose, initialSlot, editingAppointment: propEditingAppt, dashboard,
    onAppointmentCreated, onAppointmentUpdated, loadDashboard, setDashboard,
    toDateTimeLocalValue, fromDateTimeLocalValue, chairDoctorAssignments,
    onQuickCreatePatient,
  } = props;

  const editingAppt = propEditingAppt || initialSlot?.editingAppointment || null;
  const editingAppointmentId = editingAppt?.id || initialSlot?.appointmentId || null;
  const isEditing = Boolean(editingAppointmentId);
  const timezone = dashboard?.clinicSettings?.profile?.timezone ?? DEFAULT_CLINIC_TIMEZONE;

  const { toLocal, fromLocal } = useQuickBookingDateTime(timezone, toDateTimeLocalValue, fromDateTimeLocalValue);
  const { staff, doctors, assistants, chairs, isSoloClinic } = useQuickBookingStaff(dashboard);

  const initialMatchedPatient = useMemo(() => {
    const targetPatientId = editingAppt?.patientId || initialSlot?.patientId;
    if (targetPatientId && dashboard?.patients) return dashboard.patients.find((p) => p.id === targetPatientId) || null;
    if (initialSlot?.patientName && dashboard?.patients) {
      const candidate = initialSlot.patientName.trim().toLowerCase();
      return dashboard.patients.find((p) => p.status === "active" && p.fullName.toLowerCase() === candidate) || null;
    }
    return null;
  }, [editingAppt?.patientId, initialSlot?.patientId, initialSlot?.patientName, dashboard?.patients]);

  const patientSearch = useQuickBookingPatientSearch({
    dashboard,
    initialSlot,
    editingAppt,
    initialMatchedPatient,
    setDashboard,
    isOpen,
    onQuickCreatePatient,
  });
  const slotSync = useQuickBookingSlotSync({ isOpen, initialSlot, editingAppt, doctors, chairs, chairDoctorAssignments, isSoloClinic, toLocal });
  const { appointmentType, setAppointmentType } = slotSync;

  const collision = useQuickBookingCollision({
    startsAtLocal: slotSync.startsAtLocal, durationMinutes: slotSync.durationMinutes, doctorUserId: slotSync.doctorUserId,
    chairId: slotSync.chairId, assistantUserId: slotSync.assistantUserId, patientId: patientSearch.patientId,
    appointmentType, reason: slotSync.reason, editingAppointmentId, dashboard, fromLocal, toLocal,
  });

  const draft = useQuickBookingDraft({
    comment: slotSync.comment, reason: slotSync.reason, initialSlot, patientSearch, appointmentType,
    doctorUserId: slotSync.doctorUserId, assistantUserId: slotSync.assistantUserId, chairId: slotSync.chairId,
    startsAtLocal: slotSync.startsAtLocal, durationMinutes: slotSync.durationMinutes, onClose,
  });

  const slotLease = useScheduleSlotLease({
    isOpen: isOpen && !isEditing,
    isSoloClinic,
    startsAtLocal: slotSync.startsAtLocal,
    durationMinutes: slotSync.durationMinutes,
    chairId: slotSync.chairId,
    doctorUserId: slotSync.doctorUserId,
    patientId: patientSearch.patientId,
    fromLocal,
  });

  const submit = useQuickBookingSubmit({
    patientSearch, appointmentType, doctorUserId: slotSync.doctorUserId, dutyDoctorId: slotSync.dutyDoctorId,
    doctors, dutyDoc: slotSync.dutyDoc, chairId: slotSync.chairId, chairs, currentChair: slotSync.currentChair,
    assistantUserId: slotSync.assistantUserId, startsAtLocal: slotSync.startsAtLocal, durationMinutes: slotSync.durationMinutes,
    reason: slotSync.reason, teethInput: slotSync.teethInput, comment: slotSync.comment, status: slotSync.status, isSoloClinic, collision,
    setSlotConflict: slotSync.setSlotConflict, setSubmitError: slotSync.setSubmitError, initialSlot, isEditing,
    editingAppointmentId, dashboard, setDashboard, loadDashboard, onAppointmentCreated, onAppointmentUpdated, onClose, fromLocal,
    leaseToken: slotLease.leaseToken,
    onLeaseConsumed: slotLease.markLeaseConsumed,
  });

  const handleSelectAppointmentType = useCallback((type: QuickBookingAppointmentType) => {
    setAppointmentType(type);
    if (type === "emergency") {
      slotSync.setDurationMinutes(30); slotSync.setStatus("confirmed");
      if (!slotSync.reason.includes("Срочно")) slotSync.setReason((p) => (p ? `Срочно! ${p}` : "Срочно! Острая боль"));
    } else if (type === "primary") {
      slotSync.setDurationMinutes(30);
      if (!slotSync.reason) slotSync.setReason("Первичный осмотр");
    } else if (type === "secondary") {
      slotSync.setDurationMinutes(60);
    }
  }, [slotSync]);

  useEffect(() => {
    if (!isOpen || typeof window === "undefined") return;
    const handleOverbook = () => {
      void submit.handleSubmitBooking(undefined, { overbookOverride: true });
    };
    const unsubClinicEv_0 = onClinicEvent("schedule:quick-booking-overbook", () => { handleOverbook(); });
    return () => {
      unsubClinicEv_0();
    };
  }, [isOpen, submit.handleSubmitBooking]);

  return {
    timezone, toLocal, fromLocal, appointmentType, setAppointmentType, handleSelectAppointmentType,
    ...patientSearch, staff, doctors, assistants, chairs, isSoloClinic, ...slotSync,
    handleSelectDuration: slotSync.setDurationMinutes, collision, ...draft, isEditing,
    editingAppointment: editingAppt,
    leaseToken: slotLease.leaseToken,
    leasedByOtherNotice: slotLease.leasedByOtherNotice,
    leaseRemainingSeconds: slotLease.remainingSeconds,
    ...submit,
  };
}

export type QuickBookingDrawerState = ReturnType<typeof useQuickBookingDrawerState>;

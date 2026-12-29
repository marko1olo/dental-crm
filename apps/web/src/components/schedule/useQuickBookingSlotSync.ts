import { useEffect, useMemo, useRef, useState } from "react";
import type { Appointment, DentalSpecialty } from "@dental/shared";
import { DEFAULT_SOLO_CHAIR } from "./grid/gridConstants";
import { resolveChairDutyDoctor } from "./chairRosterMath";
import type { QuickBookingAppointmentType } from "./patientReliabilityScore";
import type { QuickBookingSlotConflictData, QuickBookingSlotInfo } from "./QuickBookingDrawerTypes";
import { resolveQuickBookingInitialValues } from "./quickBookingSlotMath";
import { extractTeethList } from "./appointmentCard/nameFormatters";
import type { ChairDoctorShiftAssignment } from "./grid/gridTypes";

export function resolveQuickBookingAppointmentType(
  initialSlot: QuickBookingSlotInfo | null | undefined,
): QuickBookingAppointmentType {
  if (
    initialSlot?.isCitoEmergency ||
    initialSlot?.reason?.includes("CITO") ||
    initialSlot?.reason?.includes("Острая боль")
  ) {
    return "emergency";
  }
  if (
    initialSlot?.reason?.includes("Первичн") ||
    initialSlot?.reason?.includes("Консультация")
  ) {
    return "primary";
  }
  return initialSlot?.reason ? "secondary" : "primary";
}

export function buildQuickBookingSlotSessionKey(
  isOpen: boolean,
  editingAppt: Appointment | null,
  initialSlot: QuickBookingSlotInfo | null | undefined,
): string | null {
  if (!isOpen) return null;
  return JSON.stringify([
    editingAppt?.id ?? "",
    initialSlot?.appointmentId ?? "",
    initialSlot?.dateKey ?? "",
    initialSlot?.startTime ?? "",
    initialSlot?.chairId ?? "",
    initialSlot?.doctorUserId ?? "",
    initialSlot?.patientId ?? "",
    initialSlot?.patientName ?? "",
    initialSlot?.patientPhone ?? "",
    initialSlot?.isCitoEmergency ? "1" : "0",
    initialSlot?.reason ?? "",
  ]);
}

export interface UseQuickBookingSlotSyncParams {
  isOpen: boolean;
  initialSlot: QuickBookingSlotInfo | null | undefined;
  editingAppt: Appointment | null;
  doctors: Array<{ id: string; fullName: string; role?: string; specialties?: DentalSpecialty[] }>;
  chairs: Array<{ id: string; name?: string }>;
  chairDoctorAssignments?: Record<string, ChairDoctorShiftAssignment> | undefined;
  isSoloClinic: boolean;
  toLocal: (iso: string) => string;
}

export function useQuickBookingSlotSync({
  isOpen,
  initialSlot,
  editingAppt,
  doctors,
  chairs,
  chairDoctorAssignments,
  isSoloClinic,
  toLocal,
}: UseQuickBookingSlotSyncParams) {
  const initialValues = useMemo(() => {
    return resolveQuickBookingInitialValues({
      initialSlot,
      editingAppt,
      doctors,
      chairs,
      chairDoctorAssignments,
      isSoloClinic,
      toLocal,
    });
  }, [initialSlot, editingAppt, doctors, chairs, chairDoctorAssignments, isSoloClinic, toLocal]);

  const [appointmentType, setAppointmentType] = useState<QuickBookingAppointmentType>(() =>
    resolveQuickBookingAppointmentType(initialSlot),
  );
  const [doctorUserId, setDoctorUserId] = useState<string>(() => initialValues.initDoctor);
  const [assistantUserId, setAssistantUserId] = useState<string | null>(null);
  const [chairId, setChairId] = useState<string>(() => initialValues.initChair);
  const [startsAtLocal, setStartsAtLocal] = useState<string>(() => initialValues.initStartsAtLocal);
  const [durationMinutes, setDurationMinutes] = useState<number>(() => initialValues.initDuration);
  const [status, setStatus] = useState<Appointment["status"]>(() => initialValues.initStatus);
  const [reason, setReason] = useState<string>(() => initialValues.initReason);
  const [teethInput, setTeethInput] = useState<string>(() =>
    extractTeethList(editingAppt ?? (initialValues.initReason ? { reason: initialValues.initReason } : null)).join(", "),
  );
  const [comment, setComment] = useState<string>(() => initialValues.initComment);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [slotConflict, setSlotConflict] = useState<QuickBookingSlotConflictData | null>(null);

  const currentChair = useMemo(() => {
    return chairs.find((c) => c.id === chairId) || (chairId === DEFAULT_SOLO_CHAIR.id ? DEFAULT_SOLO_CHAIR : null);
  }, [chairs, chairId]);

  const dutyDoctorInfo = useMemo(() => {
    const effChair = chairId || initialSlot?.chairId;
    const effStartsAt = startsAtLocal;
    const effChairObj = effChair === chairId ? currentChair : chairs.find((c) => c.id === effChair);
    const chairDefaultDoc = effChairObj && "defaultDoctorId" in effChairObj && typeof effChairObj.defaultDoctorId === "string"
      ? effChairObj.defaultDoctorId
      : null;
    return resolveChairDutyDoctor(
      effChair,
      effStartsAt,
      chairDoctorAssignments,
      effStartsAt ? effStartsAt.slice(0, 10) : undefined,
      initialSlot?.chairId === effChair ? initialSlot?.doctorUserId : null,
      chairDefaultDoc || (isSoloClinic && doctors[0] ? doctors[0].id : null),
    );
  }, [chairId, startsAtLocal, chairDoctorAssignments, initialSlot, currentChair, chairs, doctors, isSoloClinic]);

  const dutyDoctorId = dutyDoctorInfo.doctorId;
  const dutyDoctorHours = dutyDoctorInfo.shiftHours;

  const dutyDoc = useMemo(() => {
    if (!dutyDoctorId) return null;
    return doctors.find((d) => d.id === dutyDoctorId) || null;
  }, [dutyDoctorId, doctors]);

  const lastSyncedSessionKeyRef = useRef<string | null>(null);
  const latestInitialValuesRef = useRef(initialValues);
  latestInitialValuesRef.current = initialValues;
  const latestInitialSlotRef = useRef(initialSlot);
  latestInitialSlotRef.current = initialSlot;
  const latestEditingApptRef = useRef(editingAppt);
  latestEditingApptRef.current = editingAppt;

  const slotSessionKey = buildQuickBookingSlotSessionKey(isOpen, editingAppt, initialSlot);

  useEffect(() => {
    if (!isOpen || !slotSessionKey) {
      lastSyncedSessionKeyRef.current = null;
      return;
    }
    if (lastSyncedSessionKeyRef.current === slotSessionKey) {
      return;
    }
    lastSyncedSessionKeyRef.current = slotSessionKey;
    const vals = latestInitialValuesRef.current;
    setAppointmentType(resolveQuickBookingAppointmentType(latestInitialSlotRef.current));
    setDoctorUserId(vals.initDoctor);
    setAssistantUserId(null);
    setChairId(vals.initChair);
    setStartsAtLocal(vals.initStartsAtLocal);
    setDurationMinutes(vals.initDuration);
    setReason(vals.initReason);
    setTeethInput(
      extractTeethList(latestEditingApptRef.current ?? (vals.initReason ? { reason: vals.initReason } : null)).join(", "),
    );
    setComment(vals.initComment);
    setStatus(vals.initStatus);
    setSubmitError(null);
    setSlotConflict(null);
  }, [isOpen, slotSessionKey]);

  return {
    appointmentType, setAppointmentType,
    doctorUserId, setDoctorUserId, assistantUserId, setAssistantUserId, chairId, setChairId,
    startsAtLocal, setStartsAtLocal, durationMinutes, setDurationMinutes, status, setStatus,
    reason, setReason, teethInput, setTeethInput, comment, setComment, submitError, setSlotConflict, setSubmitError, slotConflict,
    currentChair, dutyDoctorId, dutyDoctorHours, dutyDoc,
  };
}

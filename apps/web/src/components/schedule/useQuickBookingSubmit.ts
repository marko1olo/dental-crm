import { useState, useRef } from "react";
import { z } from "zod";
import { generateUuidV7, type Appointment, type Dashboard } from "@dental/shared";
import { isTechnicalBreakAppointment } from "./scheduleCatalogData";
import { useScheduleStore } from "../../store/scheduleStore";
import { denteClinicalMutationHeaders } from "../../lib/denteRequestHeaders";
import { logger } from "../../utils/logger";
import { fetchWithHandling } from "../../utils/networkUtils";
import { showToast } from "../GlobalToast";
import { safeLocalStorageRemoveItem } from "../../lib/safeLocalStorage";
import {
  clinicQueryKeys,
  resolveActiveClinicQueryOrgId,
  useClinicDomainInvalidation,
  useClinicMutation,
} from "../../lib/query/index";
import type { UseQuickBookingSubmitParams } from "./QuickBookingDrawerTypes";
import { executeCopyConfirmationFlow } from "./quickBookingConfirmationText";
import { resolveOrAutoCreateSubmitPatient } from "./quickBookingInlinePatient";
import { buildQuickBookingPayload, handleBookingError } from "./quickBookingSubmitPayload";
import { emitClinicEvent } from "../../lib/clinicEventBus";
import { isPlainRecord, unwrapApiEnvelope } from "../../lib/apiResponseHandler";

function isAppointmentResult(value: unknown): value is Appointment {
  return (
    isPlainRecord(value) &&
    typeof value.id === "string" &&
    typeof value.startsAt === "string" &&
    typeof value.endsAt === "string" &&
    typeof value.status === "string"
  );
}

function isDashboardResult(value: unknown): value is Dashboard {
  return (
    isPlainRecord(value) &&
    Array.isArray(value.appointments) &&
    Array.isArray(value.patients)
  );
}

const quickBookingResponseSchema = z
  .object({
    success: z.boolean().optional(),
    appointment: z.record(z.string(), z.unknown()).optional(),
    dashboard: z.record(z.string(), z.unknown()).optional(),
  })
  .passthrough();

export function useQuickBookingSubmit(params: UseQuickBookingSubmitParams) {
  const {
    patientSearch, appointmentType, startsAtLocal, durationMinutes, collision,
    setSlotConflict, setSubmitError, isEditing, editingAppointmentId, dashboard,
    setDashboard, onAppointmentCreated, onAppointmentUpdated,
    onClose, fromLocal,
  } = params;

  const activeOrgId = resolveActiveClinicQueryOrgId();
  const invalidateDomains = useClinicDomainInvalidation(activeOrgId);
  useClinicMutation<Record<string, unknown>, z.infer<typeof quickBookingResponseSchema>>({
    endpoint: isEditing && editingAppointmentId
      ? `/api/appointments/${encodeURIComponent(editingAppointmentId)}`
      : "/api/appointments",
    method: isEditing ? "PATCH" : "POST",
    responseSchema: quickBookingResponseSchema,
    invalidates: () => [clinicQueryKeys.schedule.all(activeOrgId), clinicQueryKeys.patients.all(activeOrgId)],
    offlinePolicy: "online_only_with_retry_toast",
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const inFlightRef = useRef(false);

  const handleSubmitBooking = async (e?: React.FormEvent, opts?: { overbookOverride?: boolean }) => {
    if (e) e.preventDefault();
    if (inFlightRef.current || isSubmitting) return;
    inFlightRef.current = true;

    try {
      const isTechBreak = isTechnicalBreakAppointment({ reason: params.reason, comment: params.comment });
      const activePatientId = isTechBreak ? null : await resolveOrAutoCreateSubmitPatient(patientSearch, appointmentType);
      // Mandate 8e / 8n (1-Click Booking & Auto-Defaults):
      // Если пациент не выбран, не блокируем создание записи, а сохраняем слот как анонимную бронь / резерв времени приёма
      const effectivePatientId = activePatientId;
      if (!effectivePatientId && !isTechBreak) {
        // Разрешена анонимная бронь и технический перерыв без пациента
      }

      const startsAtIso = startsAtLocal ? fromLocal(startsAtLocal) : new Date(Math.ceil(Date.now() / 900000) * 900000).toISOString();
      const endsAtIso = new Date(Date.parse(startsAtIso) + durationMinutes * 60_000).toISOString();
      const isEmergency = appointmentType === "emergency";

      if (collision.hasCollision && !isEmergency && !opts?.overbookOverride) {
        const rawSlotStr = collision.suggestedSlot?.timeDisplay || collision.suggestedSlot?.label;
        const validSlotStr = typeof rawSlotStr === "string" && rawSlotStr.trim() ? rawSlotStr.trim() : null;
        const conflictMessage = String(collision.message || "Конфликт времени приёма");
        setSlotConflict({
          message: conflictMessage,
          suggestedSlots: validSlotStr ? [validSlotStr] : [],
        });
        return;
      }

      setIsSubmitting(true);
      setSubmitError(null);

      const payload = buildQuickBookingPayload({
        params, activePatientId, startsAtIso, endsAtIso, isEmergency,
        overbookOverride: opts?.overbookOverride,
      });

      if (isEditing && !editingAppointmentId) {
        const msg = "Не указан идентификатор редактируемой записи";
        setSubmitError(msg);
        showToast(msg, "warning");
        return;
      }

      const url = isEditing && editingAppointmentId ? `/api/appointments/${encodeURIComponent(editingAppointmentId)}` : "/api/appointments";
      const rawKey = Reflect.get(payload, "idempotencyKey");
      const mutationKey = typeof rawKey === "string" && rawKey.length > 0 ? rawKey : generateUuidV7();
      const res = await fetchWithHandling(url, {
        method: isEditing ? "PATCH" : "POST",
        headers: denteClinicalMutationHeaders({
          "Content-Type": "application/json",
          "Idempotency-Key": mutationKey,
        }),
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        await handleBookingError(res, Boolean(isEditing), setSlotConflict, setSubmitError);
        return;
      }

      const rawResult: unknown = await res.json();
      const unwrappedData = unwrapApiEnvelope(rawResult);
      const resultAppointment =
        isPlainRecord(unwrappedData) && isAppointmentResult(unwrappedData.appointment)
          ? unwrappedData.appointment
          : undefined;
      const resultDashboard =
        isPlainRecord(unwrappedData) && isDashboardResult(unwrappedData.dashboard)
          ? unwrappedData.dashboard
          : undefined;
      const scheduleStore = useScheduleStore.getState();
      if (resultAppointment) {
        scheduleStore.upsertAppointment(resultAppointment);
      }
      if (resultDashboard) {
        scheduleStore.setDashboard(resultDashboard);
        if (typeof setDashboard === "function") setDashboard(resultDashboard);
      } else {
        void invalidateDomains(["schedule", "patients"]);
      }

      const patientName = patientSearch.selectedPatient?.fullName || patientSearch.newPatientFullName.trim() || (isTechBreak ? "Технический перерыв" : (activePatientId ? "Пациент" : "Бронь слота"));
      if (isEditing) {
        showToast(activePatientId ? `Запись для «${patientName}» обновлена!` : `Бронь слота обновлена!`, "success", 4000);
        const fallbackUpdatedAppt: Appointment = {
          id: editingAppointmentId ?? generateUuidV7(),
          organizationId: dashboard?.clinicSettings?.profile?.organizationId || "",
          patientId: payload.patientId,
          doctorUserId: payload.doctorUserId,
          chairId: payload.chairId,
          startsAt: startsAtIso,
          endsAt: endsAtIso,
          status: payload.status,
          reason: payload.reason,
          comment: payload.comment,
        };
        const updatedAppt = resultAppointment || fallbackUpdatedAppt;
        if (typeof onAppointmentUpdated === "function") onAppointmentUpdated(updatedAppt);
      } else {
        showToast(
          activePatientId
            ? `Запись для «${patientName}» создана на ${startsAtLocal.slice(11, 16)}!`
            : `Бронь слота на ${startsAtLocal.slice(11, 16)} зафиксирована!`,
          "success",
          5000,
        );
        const fallbackCreatedAppt: Appointment = {
          id: generateUuidV7(),
          organizationId: dashboard?.clinicSettings?.profile?.organizationId || "",
          patientId: payload.patientId,
          doctorUserId: payload.doctorUserId,
          chairId: payload.chairId,
          startsAt: startsAtIso,
          endsAt: endsAtIso,
          status: payload.status,
          reason: payload.reason,
          comment: payload.comment,
        };
        const createdAppt =
          resultAppointment ||
          resultDashboard?.appointments?.find((a) => (a.patientId === activePatientId || a.patientId === patientSearch.patientId) && a.startsAt === startsAtIso) ||
          fallbackCreatedAppt;
        if (typeof onAppointmentCreated === "function") onAppointmentCreated(createdAppt);
        if (typeof window !== "undefined") {
          emitClinicEvent("schedule:stage-appointment-booked", { appointmentId: resultAppointment?.id || createdAppt?.id || null, startsAt: startsAtIso });
        }
      }

      safeLocalStorageRemoveItem("dente_quick_booking_draft");
      onClose();
    } catch (err) {
      logger.error("Quick booking submission failed", err);
      setSubmitError("Не удалось связаться с сервером клиники. Повторите попытку.");
      showToast("Не удалось связаться с сервером клиники. Повторите попытку.", "error");
    } finally {
      inFlightRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handleCopyBookingConfirmation = () =>
    executeCopyConfirmationFlow({
      patientSearch, appointmentType, doctors: params.doctors, doctorUserId: params.doctorUserId,
      dutyDoc: params.dutyDoc, chairs: params.chairs, chairId: params.chairId,
      currentChair: params.currentChair, startsAtLocal, durationMinutes, dashboard, initialSlot: params.initialSlot,
    });

  return { isSubmitting, handleSubmitBooking, handleCopyBookingConfirmation };
}

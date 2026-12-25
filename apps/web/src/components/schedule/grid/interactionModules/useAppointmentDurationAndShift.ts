/**
 * useAppointmentDurationAndShift.ts — Hook managing appointment duration adjustments (+15, +30 min) and lateness shifts.
 */

import { useCallback } from "react";
import type { Appointment, Dashboard } from "@dental/shared";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { showToast } from "../../../GlobalToast";
import { copyToClinicClipboard } from "../../../ui/CopyableValue";
import {
  checkAppointmentResourceCollision,
  isCitoAppointment,
  type ChairMaintenanceBlock,
} from "../../../../utils/scheduleCollisionUtils";

export type DurationAdjustResult =
  | { readonly ok: true; readonly newEndIso: string; readonly newDurationMinutes: number }
  | { readonly ok: false; readonly reason: "below_min" | "invalid_time" };

export function computeAdjustedAppointmentDuration(
  appt: Pick<Appointment, "startsAt" | "endsAt">,
  deltaMinutes: number,
  minDurationMinutes = 15,
): DurationAdjustResult {
  const startMs = Date.parse(appt.startsAt);
  const currentEndMs = Date.parse(appt.endsAt);
  if (!Number.isFinite(startMs) || !Number.isFinite(currentEndMs) || !Number.isFinite(deltaMinutes)) {
    return { ok: false, reason: "invalid_time" };
  }
  const newEndMs = currentEndMs + deltaMinutes * 60000;
  const minDurationMs = minDurationMinutes * 60000;
  if (newEndMs - startMs < minDurationMs) {
    return { ok: false, reason: "below_min" };
  }
  return {
    ok: true,
    newEndIso: new Date(newEndMs).toISOString(),
    newDurationMinutes: Math.round((newEndMs - startMs) / 60000),
  };
}

export type LatenessShiftResult =
  | { readonly ok: true; readonly newStartIso: string; readonly newEndIso: string }
  | { readonly ok: false; readonly reason: "invalid_time" };

export function computeShiftedAppointmentLateness(
  appt: Pick<Appointment, "startsAt" | "endsAt">,
  shiftMinutes: number,
): LatenessShiftResult {
  const startMs = Date.parse(appt.startsAt);
  const endMs = Date.parse(appt.endsAt);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || !Number.isFinite(shiftMinutes)) {
    return { ok: false, reason: "invalid_time" };
  }
  const shiftMs = shiftMinutes * 60000;
  return {
    ok: true,
    newStartIso: new Date(startMs + shiftMs).toISOString(),
    newEndIso: new Date(endMs + shiftMs).toISOString(),
  };
}

export function buildLatenessShiftMessage(patientDisplayName: string, formattedNewStart: string): string {
  const greeting = patientDisplayName.trim() ? `Здравствуйте, ${patientDisplayName.trim()}!` : "Здравствуйте!";
  return `${greeting} Ваш прием в клинике перенесен на ${formattedNewStart}. Ждем Вас!`;
}

export function useAppointmentDurationAndShift(
  appointments: Appointment[],
  dashboard: Dashboard,
  effectiveMaintenanceBlocks: ChairMaintenanceBlock[],
  patientName: (patients: Dashboard["patients"], patientId: string | null) => string,
  formatTime: (iso: string) => string,
  toDateTimeLocalValue: (iso: string, timezone?: string | null) => string,
  timezone: string,
  onAppointmentMove?:
    | ((
        appointmentId: string,
        updates: Partial<Appointment> & { allowOverbooking?: boolean; [key: string]: unknown },
      ) => Promise<boolean | void | unknown> | boolean | void)
    | undefined,
  setSelectedMobileAppt?: React.Dispatch<React.SetStateAction<Appointment | null>> | undefined,
) {
  const handleAdjustAppointmentDuration = useCallback(
    (appt: Appointment, deltaMinutes: number) => {
      const adjusted = computeAdjustedAppointmentDuration(appt, deltaMinutes, 15);
      if (!adjusted.ok) {
        if (adjusted.reason === "below_min") {
          showToast("Минимальная длительность приема — 15 минут", "warning", 3000);
        } else {
          showToast("Некорректное время приёма", "warning", 3000);
        }
        return;
      }

      const { newEndIso, newDurationMinutes: newDuration } = adjusted;
      const pName = patientName ? patientName(dashboard?.patients ?? [], appt.patientId) : "";
      const isCito = isCitoAppointment(appt);

      const collisionCheck = checkAppointmentResourceCollision(
        {
          startsAt: appt.startsAt,
          endsAt: newEndIso,
          doctorUserId: appt.doctorUserId,
          chairId: appt.chairId,
          patientId: appt.patientId,
          isCito,
        },
        appointments,
        {
          excludeAppointmentId: appt.id,
          staff: dashboard?.clinicSettings?.staff,
          chairs: dashboard?.clinicSettings?.chairs,
          patients: dashboard?.patients,
          chairMaintenanceBlocks: effectiveMaintenanceBlocks,
          formatTimeFn: (iso) => (formatTime ? formatTime(iso) : toDateTimeLocalValue(iso, timezone).slice(11, 16)),
          isCito,
          allowCitoOverbooking: isCito,
        },
      );

      if (collisionCheck.isCitoOverbooking) {
        showToast(`Запись по острой боли (наложение слота допустимо): ${collisionCheck.message}`, "warning", 4500);
      } else if (collisionCheck.hasCollision) {
        showToast(`Внимание: ${collisionCheck.message}. Время изменено с совмещением слотов`, "warning", 4500);
      }

      const newStart = formatTime ? formatTime(appt.startsAt) : toDateTimeLocalValue(appt.startsAt, timezone).slice(11, 16);
      const newEnd = formatTime ? formatTime(newEndIso) : toDateTimeLocalValue(newEndIso, timezone).slice(11, 16);

      if (typeof onAppointmentMove === "function") {
        void Promise.resolve(onAppointmentMove(appt.id, { endsAt: newEndIso, allowOverbooking: true })).then((result) => {
          if (result !== false) {
            showToast(`Длительность приема${pName ? ` ${pName}` : ""} изменена: ${newDuration} мин (${newStart}–${newEnd})`, "success", 3000);
          }
        });
      } else {
        showToast(`Длительность приема${pName ? ` ${pName}` : ""} изменена: ${newDuration} мин (${newStart}–${newEnd})`, "success", 3000);
      }

      setSelectedMobileAppt?.((prev) => (prev && prev.id === appt.id ? { ...prev, endsAt: newEndIso } : prev));
    },
    [appointments, dashboard, effectiveMaintenanceBlocks, formatTime, onAppointmentMove, patientName, toDateTimeLocalValue, timezone, setSelectedMobileAppt],
  );

  const handleShiftAppointmentLateness = useCallback(
    (appt: Appointment, shiftMinutes: number) => {
      const shifted = computeShiftedAppointmentLateness(appt, shiftMinutes);
      if (!shifted.ok) {
        showToast("Некорректное время приёма", "warning", 3000);
        return;
      }
      const { newStartIso, newEndIso } = shifted;

      const pName = patientName ? patientName(dashboard?.patients ?? [], appt.patientId) : "";
      const formattedNewStart = formatTime ? formatTime(newStartIso) : toDateTimeLocalValue(newStartIso, timezone).slice(11, 16);
      const isCito = isCitoAppointment(appt);

      const collisionCheck = checkAppointmentResourceCollision(
        {
          startsAt: newStartIso,
          endsAt: newEndIso,
          doctorUserId: appt.doctorUserId,
          chairId: appt.chairId,
          patientId: appt.patientId,
          isCito,
        },
        appointments,
        {
          excludeAppointmentId: appt.id,
          staff: dashboard?.clinicSettings?.staff,
          chairs: dashboard?.clinicSettings?.chairs,
          patients: dashboard?.patients,
          chairMaintenanceBlocks: effectiveMaintenanceBlocks,
          formatTimeFn: (iso) => (formatTime ? formatTime(iso) : toDateTimeLocalValue(iso, timezone).slice(11, 16)),
          isCito,
          allowCitoOverbooking: isCito,
        },
      );

      if (collisionCheck.isCitoOverbooking) {
        showToast(`Запись по острой боли (наложение слота допустимо): ${collisionCheck.message}`, "warning", 4500);
      } else if (collisionCheck.hasCollision) {
        showToast(`Внимание: ${collisionCheck.message}. Прием сдвинут с совмещением слотов`, "warning", 4500);
      }

      const messageText = buildLatenessShiftMessage(pName, formattedNewStart);
      void copyToClinicClipboard(messageText).then((ok) => {
        if (!ok) {
          clientLogger.warn("[useAppointmentDurationAndShift] Clipboard write failed");
        }
      });

      if (typeof onAppointmentMove === "function") {
        void Promise.resolve(onAppointmentMove(appt.id, { startsAt: newStartIso, endsAt: newEndIso, allowOverbooking: true })).then((result) => {
          if (result !== false) {
            showToast(`Прием${pName ? ` ${pName}` : ""} сдвинут на +${shiftMinutes} мин (начало в ${formattedNewStart})`, "success", 3000);
          }
        });
      } else {
        showToast(`Прием${pName ? ` ${pName}` : ""} сдвинут на +${shiftMinutes} мин (начало в ${formattedNewStart})`, "success", 3000);
      }

      setSelectedMobileAppt?.((prev) => (prev && prev.id === appt.id ? { ...prev, startsAt: newStartIso, endsAt: newEndIso } : prev));
    },
    [appointments, dashboard, effectiveMaintenanceBlocks, formatTime, onAppointmentMove, patientName, toDateTimeLocalValue, timezone, setSelectedMobileAppt],
  );

  return {
    handleAdjustAppointmentDuration,
    handleShiftAppointmentLateness,
  };
}

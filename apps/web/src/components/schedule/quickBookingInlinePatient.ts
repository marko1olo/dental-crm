import type { Patient } from "@dental/shared";
import { HttpResponseError } from "../../lib/apiResponseHandler";
import { quickCreateSchedulePatient } from "../../services/scheduleApi";
import { normalizePhoneToNational } from "../../utils/patientSearchUtils";
import { logger } from "../../utils/logger";
import { showToast } from "../GlobalToast";
import type { QuickBookingAppointmentType } from "./patientReliabilityScore";
import {
  buildMinimalSchedulePatient,
  type useQuickBookingPatientSearch,
} from "./useQuickBookingPatientSearch";

export async function resolveOrAutoCreateSubmitPatient(
  patientSearch: ReturnType<typeof useQuickBookingPatientSearch>,
  appointmentType: QuickBookingAppointmentType,
): Promise<string | null> {
  if (patientSearch.patientId) return patientSearch.patientId;

  const rawName = patientSearch.newPatientFullName.trim();
  const rawPhone =
    patientSearch.newPatientPhone.trim() ||
    (/^[0-9+()-\s]+$/.test(patientSearch.searchQuery.trim()) ? patientSearch.searchQuery.trim() : "");
  const fallbackName =
    rawName ||
    (rawPhone ? `Пациент (${rawPhone})` : "") ||
    patientSearch.searchQuery.trim() ||
    (appointmentType === "emergency" ? "Пациент с острой болью (срочно)" : "");

  if (!fallbackName) return null;

  const cleanPhone = rawPhone ? normalizePhoneToNational(rawPhone) : null;
  let inlinePat: Patient | null = null;

  if (typeof patientSearch.onQuickCreatePatient === "function") {
    try {
      const customCreated = await patientSearch.onQuickCreatePatient({
        fullName: fallbackName,
        phone: cleanPhone || rawPhone || null,
      });
      if (customCreated && customCreated.id) {
        inlinePat = buildMinimalSchedulePatient({
          id: customCreated.id,
          fullName: customCreated.fullName || fallbackName,
          phone: customCreated.phone || cleanPhone || rawPhone || null,
        });
      }
    } catch (e) {
      logger.error("[QuickBookingInlinePatient] onQuickCreatePatient error:", e);
    }
  }

  if (!inlinePat) {
    try {
      const result = await quickCreateSchedulePatient({
        fullName: fallbackName,
        phone: rawPhone || null,
        birthDate: patientSearch.newPatientBirthDate.trim() || null,
        allowDuplicate: true,
      });
      if (result.patient) {
        inlinePat = result.patient;
      } else if (result.wasConflict && result.existingPatientId) {
        inlinePat = buildMinimalSchedulePatient({
          id: result.existingPatientId,
          fullName: fallbackName,
          phone: cleanPhone || rawPhone || null,
        });
      }
    } catch (err) {
      logger.error("[QuickBookingInlinePatient] Ошибка создания пациента:", err);
      showToast(
        err instanceof HttpResponseError
          ? err.message
          : "Не удалось создать пациента: проверьте сетевое соединение",
        "error",
      );
    }
  }

  if (!inlinePat?.id) {
    return null;
  }
  patientSearch.setSelectedPatient(inlinePat);
  patientSearch.setPatientId(inlinePat.id);
  return inlinePat.id;
}

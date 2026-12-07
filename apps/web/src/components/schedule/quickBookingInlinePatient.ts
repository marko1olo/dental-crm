import { generateUuidV7, type Patient } from "@dental/shared";
import { isPlainRecord, unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import { denteClinicalMutationHeaders } from "../../lib/denteRequestHeaders";
import { normalizePhoneToNational } from "../../utils/patientSearchUtils";
import { logger } from "../../utils/logger";
import { showToast } from "../GlobalToast";
import type { QuickBookingAppointmentType } from "./patientReliabilityScore";
import {
  buildMinimalSchedulePatient,
  isPatientPayload,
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
      const resp = await fetch("/api/patients", {
        method: "POST",
        headers: denteClinicalMutationHeaders({
          "Content-Type": "application/json",
          "Idempotency-Key": generateUuidV7(),
        }),
        body: JSON.stringify({
          fullName: fallbackName,
          phone: rawPhone || null,
          birthDate: patientSearch.newPatientBirthDate.trim() || null,
          allowDuplicate: true,
        }),
      });
      if (resp.ok) {
        const rawBody: unknown = await resp.json();
        const body = unwrapApiEnvelope(rawBody);
        const candidate = isPlainRecord(body) && "patient" in body ? body.patient : body;
        if (isPatientPayload(candidate)) {
          inlinePat = candidate;
        }
      } else if (resp.status === 409) {
        let existingPatient: Patient | null = null;
        let existingPatientId: string | undefined;
        try {
          const parsed: unknown = await resp.json();
          const payload = unwrapApiEnvelope(parsed);
          if (isPlainRecord(payload)) {
            if (isPatientPayload(payload.existingPatient)) {
              existingPatient = payload.existingPatient;
            } else if (
              isPlainRecord(payload.existingPatient) &&
              typeof payload.existingPatient.id === "string"
            ) {
              existingPatientId = payload.existingPatient.id;
            }
            if (typeof payload.existingPatientId === "string") {
              existingPatientId = payload.existingPatientId;
            }
          }
        } catch (parseErr) {
          logger.warn("[QuickBookingInlinePatient] Failed to parse 409 conflict JSON", parseErr);
        }
        const existingId = existingPatient?.id || existingPatientId;
        if (existingId) {
          inlinePat =
            existingPatient ??
            buildMinimalSchedulePatient({
              id: existingId,
              fullName: fallbackName,
              phone: cleanPhone || rawPhone || null,
            });
        }
      } else {
        showToast(`Не удалось создать пациента (HTTP ${resp.status})`, "error");
      }
    } catch (err) {
      logger.error("[QuickBookingInlinePatient] Ошибка создания пациента:", err);
      showToast("Не удалось создать пациента: проверьте сетевое соединение", "error");
    }
  }

  if (!inlinePat?.id) {
    return null;
  }
  patientSearch.setSelectedPatient(inlinePat);
  patientSearch.setPatientId(inlinePat.id);
  return inlinePat.id;
}

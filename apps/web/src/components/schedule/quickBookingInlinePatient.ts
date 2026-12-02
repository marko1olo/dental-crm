import { generateUuidV7, type Patient } from "@dental/shared";
import { denteClinicalMutationHeaders } from "../../lib/denteRequestHeaders";
import { normalizePhoneToNational } from "../../utils/patientSearchUtils";
import { logger } from "../../utils/logger";
import { showToast } from "../GlobalToast";
import type { QuickBookingAppointmentType } from "./patientReliabilityScore";
import type { useQuickBookingPatientSearch } from "./useQuickBookingPatientSearch";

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

  if (typeof (patientSearch as { onQuickCreatePatient?: unknown }).onQuickCreatePatient === "function") {
    try {
      const customCreated = await (patientSearch as { onQuickCreatePatient: (d: { fullName: string; phone?: string | null }) => Promise<{ id: string; fullName: string; phone?: string | null } | null | void> }).onQuickCreatePatient({
        fullName: fallbackName,
        phone: cleanPhone || rawPhone || null,
      });
      if (customCreated && customCreated.id) {
        inlinePat = {
          id: customCreated.id,
          fullName: customCreated.fullName || fallbackName,
          phone: customCreated.phone || cleanPhone || rawPhone || null,
          status: "active",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        } as Patient;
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
        const body = await resp.json();
        inlinePat = body.patient || body;
      } else if (resp.status === 409) {
        let errBody: { existingPatient?: Patient; existingPatientId?: string } | null = null;
        try {
          const parsed: unknown = await resp.json();
          if (parsed && typeof parsed === "object") {
            errBody = parsed as { existingPatient?: Patient; existingPatientId?: string };
          }
        } catch (parseErr) {
          logger.warn("[QuickBookingInlinePatient] Failed to parse 409 conflict JSON", parseErr);
        }
        const existingId = errBody?.existingPatient?.id || errBody?.existingPatientId;
        if (existingId) {
          inlinePat = (errBody?.existingPatient || {
            id: existingId,
            fullName: fallbackName,
            phone: cleanPhone || rawPhone || null,
            status: "active",
          }) as Patient;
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

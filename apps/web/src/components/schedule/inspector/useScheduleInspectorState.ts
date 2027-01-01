import { useEffect, useRef, useState } from "react";
import type { Appointment, Dashboard, Patient, StaffMember } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import { getEffectiveClinicTimezoneFromStore } from "../../../lib/effectiveClinicTimezone";
import { showToast } from "../../GlobalToast";
import { copyToClinicClipboard } from "../../ui/CopyableValue";
import { navigateClinicHash } from "../../../router/hashRouteBus";
import { usePatientStore } from "../../../store/patientStore";
import { useAppStore } from "../../../store/appStore";
import {
  getDoctorSpecialtyTheme,
  formatRussianAge,
} from "../appointmentCardHelpers";
import { isPlainRecord, readOptionalStringProp } from "../../../utils/typeGuards";

const COPY_FEEDBACK_RESET_MS = 2000;

function readInspectorProp(obj: unknown, key: string): unknown {
  return isPlainRecord(obj) ? obj[key] : undefined;
}

export function useScheduleInspectorState(
  a: Appointment,
  patientLookupMap: Map<string, Patient>,
  staffLookupMap: Map<string, StaffMember>,
  dashboard?: Dashboard | null,
  timezone?: string | null | undefined,
  toDateTimeLocalValue?: (iso: string, tz?: string | null) => string,
  onOpenVisit?: (appointment: Appointment) => void,
) {
  const [isCopiedPhone, setIsCopiedPhone] = useState(false);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const effectiveTimezone =
    (typeof timezone === "string" && timezone.trim()) ||
    getEffectiveClinicTimezoneFromStore() ||
    DEFAULT_CLINIC_TIMEZONE;

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
    };
  }, []);

  const rawNestedPatient = readInspectorProp(a, "patient");
  const nestedPatient = isPlainRecord(rawNestedPatient) ? rawNestedPatient : null;
  const patObj = a.patientId ? patientLookupMap.get(a.patientId) : undefined;
  const pName =
    patObj?.fullName ||
    readOptionalStringProp(nestedPatient, "fullName") ||
    readOptionalStringProp(a, "patientName") ||
    "";
  const pPhone = patObj?.phone || readOptionalStringProp(nestedPatient, "phone") || "";

  const timeVal = toDateTimeLocalValue ? toDateTimeLocalValue(a.startsAt, effectiveTimezone) : a.startsAt;
  const timeEndVal = toDateTimeLocalValue ? toDateTimeLocalValue(a.endsAt, effectiveTimezone) : a.endsAt;
  const aStart = timeVal.slice(11, 16);
  const aEnd = timeEndVal.slice(11, 16);
  const diffMs = Date.parse(a.endsAt) - Date.parse(a.startsAt);
  const rawDuration = readInspectorProp(a, "durationMinutes");
  const durationMin =
    (Number.isFinite(diffMs) && diffMs > 0 ? Math.round(diffMs / 60000) : 0) ||
    (typeof rawDuration === "number" ? rawDuration : undefined) ||
    30;

  const docObj = a.doctorUserId ? staffLookupMap.get(a.doctorUserId) : undefined;
  const doctorSpecialty = docObj?.specialties?.[0] || docObj?.role;
  const docTheme = getDoctorSpecialtyTheme(doctorSpecialty);
  const docName = docObj?.fullName || a.doctorUserId || "Врач не назначен";

  const chairObj = dashboard?.clinicSettings?.chairs?.find((c) => c.id === a.chairId);
  const chairName = chairObj?.name || (a.chairId ? `Кресло ${a.chairId}` : "Кресло не указано");

  let patientAgeLabel: string | null = null;
  if (patObj?.birthDate) {
    const bDate = new Date(patObj.birthDate);
    if (!Number.isNaN(bDate.getTime())) {
      const ageYears = Math.floor((Date.now() - bDate.getTime()) / (365.25 * 24 * 3600 * 1000));
      if (ageYears > 0 && ageYears < 120) patientAgeLabel = formatRussianAge(ageYears);
    }
  }

  const handleOpenVisitClick = () => {
    if (a.patientId) usePatientStore.getState().setSelectedPatientId(a.patientId);
    if (onOpenVisit) {
      onOpenVisit(a);
    } else {
      navigateClinicHash({
        view: "visit",
        ...(a.patientId ? { patientId: a.patientId } : {}),
        preserveParams: true,
      });
      useAppStore.getState().setCurrentView("visit");
      showToast(pName ? `Открыт приём: ${pName}` : "Открыт приём", "info");
    }
  };

  const handleOpenPatientCard = () => {
    if (a.patientId) {
      usePatientStore.getState().setSelectedPatientId(a.patientId);
      useAppStore.getState().setCurrentView("patients");
      showToast(pName ? `Открыта карта: ${pName}` : "Открыта карта", "info");
    }
  };

  const handleCopyPhone = async () => {
    if (!pPhone) return;
    const ok = await copyToClinicClipboard(pPhone);
    if (!ok) {
      showToast(
        "Не удалось скопировать телефон — выделите и скопируйте вручную",
        "warning",
        3000,
      );
      return;
    }
    setIsCopiedPhone(true);
    showToast(`Телефон ${pPhone} скопирован`, "success", 2000);
    if (copiedTimerRef.current) {
      clearTimeout(copiedTimerRef.current);
    }
    copiedTimerRef.current = setTimeout(() => {
      setIsCopiedPhone(false);
      copiedTimerRef.current = null;
    }, COPY_FEEDBACK_RESET_MS);
  };

  const handleWhatsApp = () => {
    if (!pPhone) return;
    const cleanDigits = pPhone.replace(/\D/g, "");
    if (!cleanDigits) return;
    const formattedPhone = cleanDigits.startsWith("8") ? `7${cleanDigits.slice(1)}` : cleanDigits;
    window.open(`https://wa.me/${formattedPhone}`, "_blank", "noopener,noreferrer");
  };

  return {
    patObj,
    pName,
    pPhone,
    aStart,
    aEnd,
    durationMin,
    docTheme,
    docName,
    chairName,
    patientAgeLabel,
    isCopiedPhone,
    handleOpenVisitClick,
    handleOpenPatientCard,
    handleCopyPhone,
    handleWhatsApp,
  };
}

import {
  type Dashboard,
  formatDateKeyInTimeZone,
  resolveValidIanaTimeZone,
} from "@dental/shared";
import { showToast } from "../GlobalToast";
import { copyToClinicClipboard } from "../ui/CopyableValue";
import type { QuickBookingSlotInfo } from "./QuickBookingDrawerTypes";

export interface FormatConfirmationTextParams {
  patientName: string;
  startsAtLocal: string;
  durationMinutes: number;
  doctorName: string;
  chairName: string;
  clinicName: string;
  clinicAddress: string;
  clinicPhone?: string;
  clinicTimezone?: string | null | undefined;
}

export interface QuickBookingConfirmationPatientSearch {
  newPatientFullName?: string | null | undefined;
  newPatientPhone?: string | null | undefined;
  searchQuery?: string | null | undefined;
  selectedPatient?: { fullName?: string | null | undefined } | null | undefined;
}

export interface QuickBookingDoctorSummary {
  id: string;
  fullName: string;
  [key: string]: unknown;
}

export interface QuickBookingChairSummary {
  id: string;
  name?: string | undefined;
  [key: string]: unknown;
}

export interface ExecuteCopyConfirmationFlowParams {
  patientSearch: QuickBookingConfirmationPatientSearch;
  appointmentType: string;
  doctors: QuickBookingDoctorSummary[];
  doctorUserId: string;
  dutyDoc?: QuickBookingDoctorSummary | null | undefined;
  chairs: QuickBookingChairSummary[];
  chairId: string;
  currentChair?: QuickBookingChairSummary | null | undefined;
  startsAtLocal: string;
  durationMinutes: number;
  dashboard?: Dashboard | null | undefined;
  initialSlot?: QuickBookingSlotInfo | null | undefined;
  copyFn?: ((text: string) => Promise<boolean>) | undefined;
}

export function formatBookingConfirmationText({
  patientName,
  startsAtLocal,
  durationMinutes,
  doctorName,
  chairName,
  clinicName,
  clinicAddress,
  clinicPhone,
  clinicTimezone,
}: FormatConfirmationTextParams): string {
  let formattedDate = "";
  let formattedTime = "";
  if (startsAtLocal) {
    const [dPart, tPart] = startsAtLocal.split("T");
    if (dPart) {
      const parts = dPart.split("-");
      formattedDate = parts.length === 3 ? `${parts[2]}.${parts[1]}.${parts[0]}` : dPart;
    }
    if (tPart) formattedTime = tPart.slice(0, 5);
  }
  if (!formattedDate) {
    const fallbackYmd = formatDateKeyInTimeZone(
      new Date(),
      resolveValidIanaTimeZone(clinicTimezone, "Europe/Moscow"),
    );
    const [fy = "", fm = "", fd = ""] = fallbackYmd.split("-");
    formattedDate = fy && fm && fd ? `${fd}.${fm}.${fy}` : fallbackYmd;
  }
  if (!formattedTime) formattedTime = "10:00";

  return [
    `Запись на приём${clinicName ? ` в клинику «${clinicName}»` : ""}:`,
    ...(patientName ? [`Пациент: ${patientName}`] : []),
    `Дата и время: ${formattedDate}, ${formattedTime} (${durationMinutes} мин)`,
    ...(doctorName ? [`Врач: ${doctorName}`] : []),
    ...(chairName ? [`Кабинет / кресло: ${chairName}`] : []),
    ...(clinicAddress ? [`Адрес клиники: ${clinicAddress}`] : []),
    ...(clinicPhone ? [`Телефон для справок: ${clinicPhone}`] : []),
    "Пожалуйста, приходите за 10 минут до начала приёма.",
  ].join("\n");
}

export async function copyBookingConfirmationToClipboard(
  text: string,
  copyFn: (text: string) => Promise<boolean> = copyToClinicClipboard,
): Promise<boolean> {
  const ok = await copyFn(text);
  showToast(
    ok
      ? "Детали записи скопированы в буфер обмена для отправки пациенту"
      : "Не удалось скопировать — выделите и скопируйте вручную",
    ok ? "success" : "warning",
  );
  return ok;
}

export async function executeCopyConfirmationFlow(params: ExecuteCopyConfirmationFlowParams) {
  const { patientSearch, appointmentType, doctors, doctorUserId, dutyDoc, chairs, chairId, currentChair, startsAtLocal, durationMinutes, dashboard, initialSlot } = params;
  const fullName = patientSearch.newPatientFullName?.trim() || patientSearch.selectedPatient?.fullName?.trim() || "";
  const phoneFallback = patientSearch.newPatientPhone?.trim() || initialSlot?.patientPhone?.trim() || "";
  const queryFallback = patientSearch.searchQuery?.trim() || "";
  
  let candidateName = fullName;
  if (!candidateName) {
    if (phoneFallback) {
      candidateName = `Пациент (${phoneFallback})`;
    } else if (queryFallback) {
      if (/^[\d+\s()-]+$/.test(queryFallback)) {
        candidateName = `Пациент (${queryFallback})`;
      } else {
        candidateName = queryFallback;
      }
    } else if (appointmentType === "emergency") {
      candidateName = "Пациент с острой болью (срочно)";
    }
  }
  const patientName = candidateName || "";
  const selectedDoc = doctors.find((d) => d.id === doctorUserId) || dutyDoc;
  const selectedChair = chairs.find((c) => c.id === chairId) || currentChair;

  const text = formatBookingConfirmationText({
    patientName, startsAtLocal, durationMinutes,
    doctorName: selectedDoc?.fullName?.trim() || "",
    chairName: selectedChair?.name || "Основное кресло",
    clinicName: dashboard?.clinicSettings?.profile?.clinicName || dashboard?.clinicSettings?.profile?.legalName || "ДЕНТЕ",
    clinicAddress: dashboard?.clinicSettings?.profile?.address || "г. Москва",
    clinicPhone: dashboard?.clinicSettings?.profile?.phone || "",
    clinicTimezone: dashboard?.clinicSettings?.profile?.timezone,
  });
  await copyBookingConfirmationToClipboard(text, params.copyFn);
  return text;
}

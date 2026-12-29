import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import type { Appointment, Dashboard } from "@dental/shared";
import { fetchScheduleShifts, saveScheduleShifts } from "../../../services/scheduleApi";
import { buildOrgScopedStorageKey } from "../../../lib/orgScope";
import {
  readDenteClinicToken,
  readDenteStaffToken,
  safeLocalStorageGetItem,
  safeLocalStorageSetItem,
  safeLocalStorageRemoveItem,
} from "../../../lib/safeLocalStorage";
import { logger } from "../../../utils/logger";
import { showToast } from "../../GlobalToast";
import type {
  DoctorShift,
  StaffMember as RosterStaffMember,
  CabinetDefinition as RosterCabinetDefinition,
} from "../roster/DoctorShiftRosterModal";
import type { MedicalStaffRole } from "../roster/doctorShiftRosterPresets";
import {
  DEFAULT_CLINIC_STAFF,
  CLINIC_CABINETS_CATALOG,
} from "../roster/doctorShiftRosterPresets";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import { buildChairDoctorAssignmentsByDate } from "./scheduleViewShifts";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { isPlainRecord, readOptionalStringProp } from "../../../utils/typeGuards";

function isDoctorShift(value: unknown): value is DoctorShift {
  return (
    isPlainRecord(value) &&
    typeof value.id === "string" &&
    typeof value.doctorId === "string" &&
    typeof value.dateIso === "string" &&
    typeof value.startTime === "string" &&
    typeof value.endTime === "string"
  );
}

export interface UseScheduleRosterDataParams {
  dashboard: Dashboard | null | undefined;
  sortedAppointments?: Appointment[] | undefined;
  auth?: { denteClinicalMutationHeaders?: () => Record<string, string>; [key: string]: unknown } | null | undefined;
  currentDateKey: string;
}

export function useScheduleRosterData({
  dashboard,
  sortedAppointments,
  auth,
  currentDateKey,
}: UseScheduleRosterDataParams) {
  const [savedDoctorShifts, setSavedDoctorShifts] = useState<DoctorShift[]>(
    () => {
      try {
        const stored = safeLocalStorageGetItem(buildOrgScopedStorageKey("dente_doctor_shifts"));
        if (stored) {
          const parsed = JSON.parse(stored);
          if (Array.isArray(parsed) && parsed.length > 0) {
            return parsed;
          }
        }
      } catch (storageReadErr: unknown) {
        logger.warn("[ScheduleView] Failed to parse local dente_doctor_shifts:", storageReadErr);
      }
      return [];
    },
  );

  const authRef = useRef(auth);
  authRef.current = auth;
  const orgId = dashboard?.clinicSettings?.profile?.organizationId ?? "";
  const staffToken = readDenteStaffToken();
  const clinicToken = readDenteClinicToken();

  useEffect(() => {
    let isMounted = true;
    const controller = new AbortController();
    async function hydratePersistedShifts() {
      try {
        if (typeof fetch === "undefined") return;
        const currentAuth = authRef.current;
        const rawShifts = await fetchScheduleShifts({
          headers: currentAuth?.denteClinicalMutationHeaders
            ? currentAuth.denteClinicalMutationHeaders()
            : undefined,
          signal: controller.signal,
        });
        if (isMounted && !controller.signal.aborted) {
          const shifts = rawShifts.filter(isDoctorShift);
          if (shifts.length > 0) {
            try {
              safeLocalStorageSetItem(
                buildOrgScopedStorageKey("dente_doctor_shifts"),
                JSON.stringify(shifts),
              );
            } catch (storageErr: unknown) {
              logger.warn(
                "[ScheduleView] Error saving dente_doctor_shifts to storage:",
                storageErr,
              );
            }
            setSavedDoctorShifts(shifts);
          } else {
            try {
              safeLocalStorageRemoveItem(buildOrgScopedStorageKey("dente_doctor_shifts"));
            } catch (storageErr: unknown) {
              logger.warn(
                "[ScheduleView] Error removing dente_doctor_shifts from storage:",
                storageErr,
              );
            }
            setSavedDoctorShifts([]);
          }
        }
      } catch (fetchErr: unknown) {
        if (
          controller.signal.aborted ||
          (typeof fetchErr === "object" && fetchErr !== null && "name" in fetchErr && fetchErr.name === "AbortError")
        ) {
          return;
        }
        logger.warn(
          "[ScheduleView] hydratePersistedShifts fetch error:",
          fetchErr,
        );
      }
    }
    void hydratePersistedShifts();
    return () => {
      isMounted = false;
      controller.abort();
    };
  }, [orgId, staffToken, clinicToken]);

  const handleSaveDoctorShifts = useCallback(async (shifts: DoctorShift[]) => {
    setSavedDoctorShifts(shifts);
    try {
      if (shifts.length > 0) {
        safeLocalStorageSetItem(buildOrgScopedStorageKey("dente_doctor_shifts"), JSON.stringify(shifts));
      } else {
        safeLocalStorageRemoveItem(buildOrgScopedStorageKey("dente_doctor_shifts"));
      }

      const shiftsByDate = buildChairDoctorAssignmentsByDate(shifts);
      for (const [dateIso, dateAssignments] of Object.entries(shiftsByDate)) {
        safeLocalStorageSetItem(
          buildOrgScopedStorageKey(`dente_chair_doctor_assignments_${dateIso}`),
          JSON.stringify(dateAssignments),
        );
      }
      if (typeof window !== "undefined") {
        emitClinicEvent("schedule:chair-doctor-assignments-updated", { shifts });
      }
    } catch (storageErr: unknown) {
      logger.warn(
        "[ScheduleView] Error saving dente_doctor_shifts to storage:",
        storageErr,
      );
    }
    try {
      if (typeof fetch !== "undefined") {
        const currentAuth = authRef.current;
        await saveScheduleShifts(
          { shifts },
          {
            headers: currentAuth?.denteClinicalMutationHeaders
              ? currentAuth.denteClinicalMutationHeaders()
              : undefined,
          },
        );
      }
    } catch (apiErr: unknown) {
      logger.warn("[ScheduleView] Error saving shifts to API:", apiErr);
      showToast(
        apiErr instanceof Error ? apiErr.message : "Ошибка сети при сохранении графика смен",
        "error",
      );
    }
  }, []);

  const rosterStaffList: RosterStaffMember[] = useMemo(() => {
    const rawStaff = (dashboard?.clinicSettings?.staff ?? []).filter(
      (s) => s.active !== false,
    );
    if (rawStaff.length === 0) return isDemoShowcaseMode() ? DEFAULT_CLINIC_STAFF : [];

    return rawStaff.map((s, index) => {
      const isDoctor =
        s.role === "doctor" ||
        s.role === "owner" ||
        (Array.isArray(s.specialties) &&
          s.specialties.length > 0 &&
          s.role !== "assistant");
      const isAssistant = s.role === "assistant";

      let role: MedicalStaffRole = "therapist";
      if (isAssistant) {
        role = "assistant";
      } else if (s.specialties?.includes("surgeon")) {
        role = "surgeon";
      } else if (s.specialties?.includes("orthopedist")) {
        role = "orthopedist";
      } else if (s.specialties?.includes("orthodontist")) {
        role = "orthodontist";
      } else if (s.specialties?.includes("pediatric")) {
        role = "pediatric";
      } else if (
        s.specialties?.includes("hygienist") ||
        String(s.role) === "hygienist"
      ) {
        role = "hygienist";
      } else {
        role = isDoctor ? "therapist" : "assistant";
      }

      const cleanName = (s.fullName || "")
        .trim()
        .replace(/^(д-р|доктор|врач)\s+/i, "");
      const parts = cleanName.trim().split(/\s+/);
      const lastName = parts[0] || (isDoctor ? "Врач" : "Сотрудник");
      let shortName = lastName;
      if (parts.length > 1 && parts[1]?.includes(".")) {
        shortName = `${lastName} ${parts.slice(1).join(" ")}`.trim();
      } else {
        const initials = parts
          .slice(1)
          .map((p) => (p[0] ? `${p[0].toUpperCase()}.` : ""))
          .join("");
        shortName = `${lastName}${initials ? ` ${initials}` : ""}`;
      }
      if (isDoctor) {
        shortName = `Д-р ${shortName}`;
      }

      const staffTabNumber = readOptionalStringProp(s, "tabNumber");
      const preferredChairId = readOptionalStringProp(s, "preferredChairId");
      const defaultAssistantId = readOptionalStringProp(s, "defaultAssistantId");

      const tabNumber =
        staffTabNumber ||
        String(101 + index).padStart(5, "0");

      return {
        id: s.id,
        fullName: s.fullName,
        shortName,
        role,
        tabNumber,
        isDoctor,
        isAssistant,
        preferredChairId,
        defaultAssistantId,
        weeklyHourLimit: isDoctor ? 33 : 39,
        avatarColor: s.color || (isDoctor ? "#0d9488" : "#64748b"),
      };
    });
  }, [dashboard?.clinicSettings?.staff]);

  const scheduleDoctors = useMemo(() => {
    return (dashboard?.clinicSettings?.staff ?? [])
      .filter(
        (s) =>
          s.active !== false &&
          (s.role === "doctor" ||
            s.role === "owner" ||
            (Array.isArray(s.specialties) &&
              s.specialties.length > 0 &&
              s.role !== "assistant")),
      )
      .map((s) => ({
        id: s.id,
        fullName: s.fullName,
        role: s.role,
        specialties: s.specialties,
        active: s.active !== false,
      }));
  }, [dashboard?.clinicSettings?.staff]);

  const rosterCabinets: RosterCabinetDefinition[] = useMemo(() => {
    const rawChairs = (dashboard?.clinicSettings?.chairs ?? []).filter(
      (c) => c.active !== false,
    );
    if (rawChairs.length === 0) return isDemoShowcaseMode() ? CLINIC_CABINETS_CATALOG : [];

    const roomMap = new Map<string, typeof rawChairs>();
    rawChairs.forEach((chair, idx) => {
      const roomKey = chair.room?.trim() || `Кабинет ${idx + 1}`;
      const existing = roomMap.get(roomKey);
      if (existing) {
        existing.push(chair);
      } else {
        roomMap.set(roomKey, [chair]);
      }
    });

    let cabNum = 1;
    const result: RosterCabinetDefinition[] = [];
    for (const [roomName, chairsInRoom] of roomMap.entries()) {
      const primarySpec = chairsInRoom[0]?.specialization;
      const specialtyLabel =
        primarySpec === "surgeon"
          ? "Хирургия"
          : primarySpec === "orthopedist"
            ? "Ортопедия"
            : primarySpec === "orthodontist"
              ? "Ортодонтия"
              : primarySpec === "pediatric"
                ? "Детство"
                : primarySpec === "hygienist"
                  ? "Гигиена"
                  : "Терапия";

      result.push({
        id: `cab-${cabNum}`,
        number: cabNum,
        name: roomName.startsWith("Кабинет") ? roomName : `Кабинет ${roomName}`,
        specialty: specialtyLabel,
        chairs: chairsInRoom.map((ch) => {
          const equipmentParts = [
            ch.hasMicroscope ? "Микроскоп" : "",
            ch.hasSurgeryKit ? "Хирургический набор" : "",
            ch.hasXraySensor ? "Визиограф" : "",
            ch.notes || "",
          ].filter(Boolean);
          const equipment =
            equipmentParts.length > 0
              ? equipmentParts.join(", ")
              : "Стоматологическая установка";

          return {
            id: ch.id,
            name: ch.name,
            equipment,
          };
        }),
      });
      cabNum++;
    }
    return result;
  }, [dashboard?.clinicSettings?.chairs]);

  const rosterAppointments = useMemo(() => {
    return (dashboard?.appointments ?? sortedAppointments ?? []).map((app) => ({
      chairId: app.chairId,
      startsAt: app.startsAt,
      endsAt: app.endsAt,
      status: app.status,
    }));
  }, [dashboard?.appointments, sortedAppointments]);

  return {
    savedDoctorShifts,
    setSavedDoctorShifts,
    handleSaveDoctorShifts,
    rosterStaffList,
    scheduleDoctors,
    rosterCabinets,
    rosterAppointments,
  };
}

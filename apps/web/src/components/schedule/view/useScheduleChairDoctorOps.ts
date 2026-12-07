import { useCallback } from "react";
import { z } from "zod";
import { generateUuidV7, type Dashboard } from "@dental/shared";
import { denteClinicalMutationHeaders } from "../../../lib/denteRequestHeaders";
import {
  clinicQueryKeys,
  resolveActiveClinicQueryOrgId,
  useClinicDomainInvalidation,
  useClinicMutation,
} from "../../../lib/query/index";
import {
  safeLocalStorageSetItem,
} from "../../../lib/safeLocalStorage";
import { logger } from "../../../utils/logger";
import type { QuickAddChairData } from "../QuickAddChairModal";
import type { QuickAddDoctorData } from "../QuickAddDoctorModal";
import type { ChairDoctorShiftAssignment } from "../grid/gridTypes";
import type {
  DoctorShift,
  ShiftArchetypeId,
} from "../roster/DoctorShiftRosterModal";
import type { MedicalStaffRole } from "../roster/doctorShiftRosterPresets";
import { buildChairDoctorAssignmentsFromShifts } from "./scheduleViewShifts";

function toMedicalStaffRole(role: string | undefined): MedicalStaffRole {
  switch (role) {
    case "therapist":
    case "surgeon":
    case "orthopedist":
    case "orthodontist":
    case "pediatric":
    case "hygienist":
    case "assistant":
      return role;
    default:
      return "therapist";
  }
}

export interface ScheduleOpsAuthContext {
  readonly denteClinicalMutationHeaders?: (() => Record<string, string>) | undefined;
}

export interface UseScheduleChairDoctorOpsParams {
  loadDashboard?: () => void | Promise<void>;
  setDashboard?: ((updater: (prev: Dashboard) => Dashboard) => void) | undefined;
  setScheduleChairFilterId: (id: string | null) => void;
  setEditingChairData: (data: QuickAddChairData | null) => void;
  setIsQuickAddChairOpen: (open: boolean) => void;
  setSavedDoctorShifts: React.Dispatch<React.SetStateAction<DoctorShift[]>>;
  currentDateKey: string;
  auth?: ScheduleOpsAuthContext | null | undefined;
  showToast: (
    msg: string,
    type?: "success" | "error" | "info" | "warning",
    duration?: number,
  ) => void;
}

export function useScheduleChairDoctorOps({
  setScheduleChairFilterId,
  setEditingChairData,
  setIsQuickAddChairOpen,
  setSavedDoctorShifts,
  currentDateKey,
  auth,
  showToast,
}: UseScheduleChairDoctorOpsParams) {
  const activeOrgId = resolveActiveClinicQueryOrgId();
  const invalidateDomains = useClinicDomainInvalidation(activeOrgId);
  const genericObjectResponseSchema = z.record(z.string(), z.unknown());

  const saveChairMutation = useClinicMutation<
    { chairId?: string | undefined; body: Record<string, unknown> },
    z.infer<typeof genericObjectResponseSchema>
  >({
    endpoint: (input) =>
      input.chairId
        ? `/api/settings/chairs/${encodeURIComponent(input.chairId)}`
        : "/api/settings/chairs",
    method: "POST",
    responseSchema: genericObjectResponseSchema,
    invalidates: () => [clinicQueryKeys.schedule.all(activeOrgId), clinicQueryKeys.staffSettings.all(activeOrgId)],
    offlinePolicy: "online_only_with_retry_toast",
    buildBody: (input) => input.body,
  });

  const addDoctorMutation = useClinicMutation<
    Record<string, unknown>,
    z.infer<typeof genericObjectResponseSchema>
  >({
    endpoint: "/api/settings/staff",
    method: "POST",
    responseSchema: genericObjectResponseSchema,
    invalidates: () => [clinicQueryKeys.schedule.all(activeOrgId), clinicQueryKeys.staffSettings.all(activeOrgId)],
    offlinePolicy: "online_only_with_retry_toast",
  });

  const handleEditChairFromSchedule = useCallback(
    (chairData: QuickAddChairData) => {
      setEditingChairData(chairData);
      setIsQuickAddChairOpen(true);
    },
    [setEditingChairData, setIsQuickAddChairOpen],
  );

  const handleAddChairFromSchedule = useCallback(
    async (chairData: QuickAddChairData) => {
      setScheduleChairFilterId(null);
      const chairId = chairData.id;
      const isUpdate = Boolean(chairId);
      let isSuccess = false;
      try {
        if (isUpdate && chairId) {
          const res = await fetch(`/api/settings/chairs/${encodeURIComponent(chairId)}`, {
            method: "PUT",
            headers: denteClinicalMutationHeaders({
              "Content-Type": "application/json",
              "Idempotency-Key": generateUuidV7(),
            }),
            body: JSON.stringify({
              name: chairData.name,
              room: chairData.roomNumber || chairData.room,
              specialization: chairData.specialization,
              color: chairData.color,
              defaultDoctorId: chairData.defaultDoctorId || null,
              active: chairData.isActive,
            }),
          });
          if (!res.ok) {
            throw new Error(`HTTP ${res.status}`);
          }
        } else {
          await saveChairMutation.mutateAsync({
            body: {
              name: chairData.name,
              room: chairData.roomNumber || chairData.room,
              specialization: chairData.specialization,
              color: chairData.color,
              defaultDoctorId: chairData.defaultDoctorId || null,
            },
          });
        }
        await invalidateDomains(["schedule", "staffSettings"]);
        isSuccess = true;
        showToast(
          isUpdate
            ? `Параметры кресла «${chairData.name}» успешно обновлены`
            : `Кресло «${chairData.name}» успешно добавлено в расписание`,
          "success",
          3500,
        );
      } catch (err) {
        logger.error("Failed to add/update chair via QuickAddChairModal:", err);
        showToast(
          isUpdate
            ? `Не удалось обновить параметры кресла «${chairData.name}» на сервере. Проверьте соединение.`
            : `Не удалось добавить кресло «${chairData.name}» на сервере. Проверьте соединение.`,
          "error",
          4000,
        );
      } finally {
        if (isSuccess) {
          setEditingChairData(null);
        }
      }
    },
    [invalidateDomains, saveChairMutation, setScheduleChairFilterId, setEditingChairData, showToast],
  );

  const handleAddDoctorFromSchedule = useCallback(
    async (doctorData: QuickAddDoctorData) => {
      try {
        const outcome = await addDoctorMutation.mutateAsync({
          fullName: doctorData.fullName,
          role: "doctor",
          specialties: [doctorData.specialty],
          phone: doctorData.phone || null,
          color: doctorData.color,
          preferredChairId: doctorData.preferredChairId || null,
        });
        const createdData = outcome.status === "synced" ? outcome.data : null;
        await invalidateDomains(["schedule", "staffSettings"]);
        showToast(
          `Врач «${doctorData.fullName}» успешно добавлен в расписание`,
          "success",
          3500,
        );
        return createdData || { id: doctorData.id };
      } catch (err) {
        logger.error("Failed to add doctor via QuickAddDoctorModal:", err);
        showToast(
          `Не удалось добавить врача «${doctorData.fullName}» на сервере. Проверьте права доступа.`,
          "error",
          4000,
        );
        return null;
      }
    },
    [addDoctorMutation, invalidateDomains, showToast],
  );

  const handleAssignChairDoctor = useCallback(
    (chairId: string, assignment: ChairDoctorShiftAssignment | null) => {
      const persistAndSyncShifts = (nextShifts: DoctorShift[], scopedChairId: string) => {
        try {
          safeLocalStorageSetItem(
            "dente_doctor_shifts",
            JSON.stringify(nextShifts),
          );
          const dateMap = buildChairDoctorAssignmentsFromShifts(
            nextShifts,
            currentDateKey,
          );
          safeLocalStorageSetItem(
            `dente_chair_doctor_assignments_${currentDateKey}`,
            JSON.stringify(dateMap),
          );
        } catch (storageErr: unknown) {
          logger.warn(
            "[ScheduleView] Error persisting doctor shifts to storage:",
            storageErr,
          );
        }
        try {
          if (typeof fetch !== "undefined") {
            const headers: Record<string, string> = {
              "Content-Type": "application/json",
              "Idempotency-Key": generateUuidV7(),
              ...(auth?.denteClinicalMutationHeaders
                ? auth.denteClinicalMutationHeaders()
                : denteClinicalMutationHeaders()),
            };
            fetch("/api/schedule/shifts", {
              method: "POST",
              headers,
              body: JSON.stringify({
                shifts: nextShifts,
                dateIso: currentDateKey,
                chairId: scopedChairId,
              }),
            })
              .then((res) => {
                if (!res.ok) {
                  logger.warn(
                    "[ScheduleView] Async shift sync failed with HTTP",
                    res.status,
                  );
                  showToast(
                    "Не удалось сохранить смену врача на сервере",
                    "error",
                  );
                }
              })
              .catch((syncErr: unknown) => {
                logger.warn("[ScheduleView] Async shift sync failed:", syncErr);
                showToast(
                  "Ошибка сети при сохранении смены врача",
                  "error",
                );
              });
          }
        } catch (networkErr: unknown) {
          logger.warn(
            "[ScheduleView] Error initiating shift sync fetch:",
            networkErr,
          );
          showToast("Не удалось инициировать сохранение смены врача", "error");
        }
      };

      if (!assignment || !assignment.doctorId) {
        setSavedDoctorShifts((prev) => {
          const next = prev.filter(
            (s) => !(s.dateIso === currentDateKey && s.chairId === chairId),
          );
          persistAndSyncShifts(next, chairId);
          return next;
        });
      } else if (
        (assignment.shiftPreset === "two_shifts" ||
          (assignment.subShifts && assignment.subShifts.length > 1)) &&
        assignment.subShifts &&
        assignment.subShifts.length > 0
      ) {
        const multiShifts: DoctorShift[] = assignment.subShifts.map(
          (sub, idx) => {
            const parsedStart = sub.startTime
              ? Number.parseInt(sub.startTime.slice(0, 2), 10)
              : NaN;
            const parsedEnd = sub.endTime
              ? Number.parseInt(sub.endTime.slice(0, 2), 10)
              : NaN;
            const sH = Number.isFinite(sub.startHour)
              ? sub.startHour
              : Number.isFinite(parsedStart)
                ? parsedStart
                : idx > 0
                  ? 14
                  : 8;
            const eH = Number.isFinite(sub.endHour)
              ? sub.endHour
              : Number.isFinite(parsedEnd)
                ? parsedEnd
                : idx > 0
                  ? 20
                  : 14;
            const isEve = idx > 0 || sH >= 14;
            const archetypeId: ShiftArchetypeId = isEve
              ? "evening_shift"
              : "morning_shift";
            const suffix = isEve ? "eve" : "morn";
            const startTime =
              sub.startTime || `${String(sH).padStart(2, "0")}:00`;
            const endTime =
              sub.endTime || `${String(eH).padStart(2, "0")}:00`;
            const doctorRole: MedicalStaffRole = toMedicalStaffRole(sub.doctorSpecialty);
            return {
              id: `shift-${currentDateKey}-${chairId}-${suffix}`,
              doctorId: sub.doctorId,
              doctorName: sub.doctorName,
              doctorRole,
              assistantId: null,
              assistantName: null,
              cabinetId: chairId,
              chairId: chairId,
              dateIso: currentDateKey,
              archetypeId,
              startTime,
              endTime,
              durationHours: Math.max(1, eH - sH) || 6.0,
              breakMinutes: 0,
              isNight: false,
              nightHours: 0,
              status: "scheduled",
            };
          },
        );
        setSavedDoctorShifts((prev) => {
          const filtered = prev.filter(
            (s) => !(s.dateIso === currentDateKey && s.chairId === chairId),
          );
          const next = [...filtered, ...multiShifts];
          persistAndSyncShifts(next, chairId);
          return next;
        });
      } else {
        const archetypeId: ShiftArchetypeId =
          assignment.shiftPreset === "evening"
            ? "evening_shift"
            : "morning_shift";
        const parts = assignment.shiftHours.split("–");
        const startTime = parts[0]?.trim() || "08:00";
        const endTime = parts[1]?.trim() || "20:00";
        const suffix =
          assignment.shiftPreset === "evening"
            ? "eve"
            : assignment.shiftPreset === "morning"
              ? "morn"
              : "full";
        const doctorRole: MedicalStaffRole = toMedicalStaffRole(assignment.doctorSpecialty);
        const newShift: DoctorShift = {
          id: `shift-${currentDateKey}-${chairId}-${suffix}`,
          doctorId: assignment.doctorId,
          doctorName: assignment.doctorName,
          doctorRole,
          assistantId: null,
          assistantName: null,
          cabinetId: chairId,
          chairId: chairId,
          dateIso: currentDateKey,
          archetypeId,
          startTime,
          endTime,
          durationHours:
            Number.parseInt(endTime.slice(0, 2), 10) -
              Number.parseInt(startTime.slice(0, 2), 10) || 6.0,
          breakMinutes: 0,
          isNight: false,
          nightHours: 0,
          status: "scheduled",
        };
        setSavedDoctorShifts((prev) => {
          const filtered = prev.filter((s) => {
            if (s.dateIso !== currentDateKey || s.chairId !== chairId)
              return true;
            if (assignment.shiftPreset === "full") return false;
            if (
              assignment.shiftPreset === "morning" &&
              (s.archetypeId === "morning_shift" ||
                s.id.endsWith("-morn") ||
                s.id.endsWith("-full"))
            )
              return false;
            if (
              assignment.shiftPreset === "evening" &&
              (s.archetypeId === "evening_shift" ||
                s.id.endsWith("-eve") ||
                s.id.endsWith("-full"))
            )
              return false;
            return true;
          });
          const next = [...filtered, newShift];
          persistAndSyncShifts(next, chairId);
          return next;
        });
      }
    },
    [currentDateKey, auth, setSavedDoctorShifts, showToast],
  );

  return {
    handleEditChairFromSchedule,
    handleAddChairFromSchedule,
    handleAddDoctorFromSchedule,
    handleAssignChairDoctor,
  };
}

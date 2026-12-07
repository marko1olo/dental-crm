import { useState, useEffect, useCallback } from "react";
import { generateUuidV7, type Appointment, type Dashboard } from "@dental/shared";
import { motionSafeScrollIntoView } from "../../../motionPreference";
import { fromDateTimeLocalValue } from "../../../utils/dateTimeUtils";
import { actionFailureToast } from "../../../lib/panelStateText";
import { denteClinicalMutationHeaders } from "../../../lib/denteRequestHeaders";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { useRegisterHotkeys } from "../../../lib/hotkeys/HotkeyScopeRegistry";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import { clientLogger } from "../../../services/logging/clientLogger";
import type { AppointmentScheduleDraft } from "../../../AppHelpers";
import type { QuickBookingSlotInfo } from "../QuickBookingDrawer";

export interface UseScheduleShortcutsParams {
  dashboard: Dashboard | null | undefined;
  scheduleDoctorFilterId: string | null;
  scheduleChairFilterId: string | null;
  scheduleDateFilter: string;
  clinicToday: string;
  todayScheduleDate: () => string;
  auth: { denteClinicalReadHeaders?: () => Record<string, string>; [key: string]: unknown } | null | undefined;
  setQuickBookingSlot: (slot: QuickBookingSlotInfo | null) => void;
  setQuickBookingOpen: (open: boolean) => void;
  showToast: (
    msg: string,
    type?: "success" | "error" | "info" | "warning",
    duration?: number,
  ) => void;
  isPatientSearchOpen: boolean;
  setIsPatientSearchOpen: React.Dispatch<React.SetStateAction<boolean>>;
  quickBookingOpen: boolean;
  modalAppointment: Appointment | null;
  setModalAppointment: (app: Appointment | null) => void;
  waitlistOpen: boolean;
  setWaitlistOpen: (open: boolean) => void;
  showCreateForm: boolean;
  setShowCreateForm: (show: boolean) => void;
  updateNewAppointmentDraft: <K extends keyof AppointmentScheduleDraft>(key: K, val: AppointmentScheduleDraft[K]) => void;
  focusNewAppointmentEditor: () => void;
  patientName?: ((patients: Dashboard["patients"], id: string | null) => string) | undefined;
  setUseManualSelects: (use: boolean) => void;
  setShowClipboardPanel: (show: boolean) => void;
  setShowFreedSlotsPanel: (show: boolean) => void;
  setShowConfirmationsPanel: (show: boolean) => void;
  setClipboardReloadToken: React.Dispatch<React.SetStateAction<number>>;
}

export function useScheduleShortcuts({
  dashboard,
  scheduleDoctorFilterId,
  scheduleChairFilterId,
  scheduleDateFilter,
  clinicToday,
  todayScheduleDate,
  auth,
  setQuickBookingSlot,
  setQuickBookingOpen,
  showToast,
  isPatientSearchOpen,
  setIsPatientSearchOpen,
  quickBookingOpen,
  modalAppointment,
  setModalAppointment,
  waitlistOpen,
  setWaitlistOpen,
  showCreateForm,
  setShowCreateForm,
  updateNewAppointmentDraft,
  focusNewAppointmentEditor,
  patientName,
  setUseManualSelects,
  setShowClipboardPanel,
  setShowFreedSlotsPanel,
  setShowConfirmationsPanel,
  setClipboardReloadToken,
}: UseScheduleShortcutsParams) {
  const handleEmergencyCitoBooking = useCallback(() => {
    const staff = dashboard?.clinicSettings?.staff ?? [];
    const activeDoctors = staff.filter(
      (m) => m.active && (m.role === "doctor" || m.role === "owner"),
    );
    const dutyDoctor =
      (scheduleDoctorFilterId
        ? activeDoctors.find((d) => d.id === scheduleDoctorFilterId)
        : null) ||
      activeDoctors.find(
        (d) =>
          d.specialties?.includes("therapist") ||
          d.specialties?.includes("surgeon") ||
          d.specialties?.includes("universal"),
      ) ||
      activeDoctors[0] ||
      null;

    const chairs = (dashboard?.clinicSettings?.chairs ?? []).filter(
      (c) => c.active,
    );
    const chair =
      (scheduleChairFilterId
        ? chairs.find((c) => c.id === scheduleChairFilterId)
        : null) ||
      chairs[0] ||
      null;

    const now = new Date();
    const mins = now.getMinutes();
    const roundedMins = Math.ceil(mins / 5) * 5;
    now.setMinutes(roundedMins, 0, 0);
    const hoursStr = String(now.getHours()).padStart(2, "0");
    const minsStr = String(now.getMinutes()).padStart(2, "0");
    const urgentTimeStr = `${hoursStr}:${minsStr}`;

    const targetDate = scheduleDateFilter || clinicToday || todayScheduleDate();
    const profile = dashboard?.clinicSettings?.profile;
    const clinicTz = isPlainRecord(profile) && typeof profile.timezone === "string" ? profile.timezone : undefined;

    emitClinicEvent("schedule:open-cito-intake", {
      dateKey: targetDate,
      startTime: urgentTimeStr,
      startsAt: fromDateTimeLocalValue(`${targetDate}T${urgentTimeStr}`, clinicTz),
      doctorUserId: dutyDoctor?.id || null,
      chairId: chair?.id || null,
    });
  }, [
    dashboard?.clinicSettings?.staff,
    dashboard?.clinicSettings?.chairs,
    scheduleDoctorFilterId,
    scheduleChairFilterId,
    scheduleDateFilter,
    clinicToday,
    todayScheduleDate,
    setQuickBookingSlot,
    setQuickBookingOpen,
    showToast,
  ]);

  const [waitlistCount, setWaitlistCount] = useState(0);

  useEffect(() => {
    if (waitlistOpen) return;
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch("/api/waitlist", {
          headers: auth?.denteClinicalReadHeaders
            ? auth.denteClinicalReadHeaders()
            : {},
        });
        if (!response.ok) return;
        const rows = await response.json();
        if (!cancelled)
          setWaitlistCount(Array.isArray(rows) ? rows?.length : 0);
      } catch (err) {
        clientLogger.warn("[useScheduleShortcuts] Waitlist count fetch failed", err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [waitlistOpen, auth]);

  useRegisterHotkeys([
    {
      id: "schedule-escape",
      combo: "escape",
      scope: "view",
      allowInInputs: true,
      handler: () => {
        if (isPatientSearchOpen) {
          setIsPatientSearchOpen(false);
          return true;
        }
        if (quickBookingOpen) {
          setQuickBookingOpen(false);
          return true;
        }
        if (modalAppointment) {
          setModalAppointment(null);
          return true;
        }
        if (waitlistOpen) {
          setWaitlistOpen(false);
          return true;
        }
        if (showCreateForm) {
          setShowCreateForm(false);
          return true;
        }
        return false;
      },
    },
    {
      id: "schedule-new-booking",
      combo: "n",
      scope: "view",
      title: "Новая запись на приём",
      category: "navigation",
      context: "Расписание",
      displayKeys: ["N"],
      handler: () => {
        setQuickBookingSlot({
          dateKey: scheduleDateFilter || clinicToday || todayScheduleDate(),
          doctorUserId: scheduleDoctorFilterId || null,
          chairId: scheduleChairFilterId || null,
          durationMinutes: 30,
        });
        setQuickBookingOpen(true);
      },
    },
    {
      id: "schedule-cito-emergency",
      combo: "c",
      scope: "view",
      title: "Острая боль (быстрый приём)",
      category: "visit",
      context: "Расписание",
      displayKeys: ["C"],
      handler: () => {
        handleEmergencyCitoBooking();
      },
    },
    {
      id: "schedule-arrow-down",
      combo: "arrowdown",
      scope: "view",
      handler: () => {
        const focusableNodes = Array.from(
          document.querySelectorAll<HTMLElement>(
            "[data-timeline-focusable='true'], [data-appointment-id]",
          ),
        );
        if (focusableNodes.length === 0) return false;
        const currentIndex = focusableNodes.findIndex(
          (n) =>
            n === document.activeElement || n.contains(document.activeElement),
        );
        const nextIndex =
          currentIndex < 0 ? 0 : (currentIndex + 1) % focusableNodes.length;
        const target = focusableNodes[nextIndex];
        target?.focus();
        if (target) motionSafeScrollIntoView(target, { block: "nearest" });
        return true;
      },
    },
    {
      id: "schedule-nav-j",
      combo: "j",
      scope: "view",
      handler: () => {
        const focusableNodes = Array.from(
          document.querySelectorAll<HTMLElement>(
            "[data-timeline-focusable='true'], [data-appointment-id]",
          ),
        );
        if (focusableNodes.length === 0) return false;
        const currentIndex = focusableNodes.findIndex(
          (n) =>
            n === document.activeElement || n.contains(document.activeElement),
        );
        const nextIndex =
          currentIndex < 0 ? 0 : (currentIndex + 1) % focusableNodes.length;
        const target = focusableNodes[nextIndex];
        target?.focus();
        if (target) motionSafeScrollIntoView(target, { block: "nearest" });
        return true;
      },
    },
    {
      id: "schedule-arrow-up",
      combo: "arrowup",
      scope: "view",
      handler: () => {
        const focusableNodes = Array.from(
          document.querySelectorAll<HTMLElement>(
            "[data-timeline-focusable='true'], [data-appointment-id]",
          ),
        );
        if (focusableNodes.length === 0) return false;
        const currentIndex = focusableNodes.findIndex(
          (n) =>
            n === document.activeElement || n.contains(document.activeElement),
        );
        const prevIndex =
          currentIndex <= 0 ? focusableNodes.length - 1 : currentIndex - 1;
        const target = focusableNodes[prevIndex];
        target?.focus();
        if (target) motionSafeScrollIntoView(target, { block: "nearest" });
        return true;
      },
    },
    {
      id: "schedule-nav-k",
      combo: "k",
      scope: "view",
      handler: () => {
        const focusableNodes = Array.from(
          document.querySelectorAll<HTMLElement>(
            "[data-timeline-focusable='true'], [data-appointment-id]",
          ),
        );
        if (focusableNodes.length === 0) return false;
        const currentIndex = focusableNodes.findIndex(
          (n) =>
            n === document.activeElement || n.contains(document.activeElement),
        );
        const prevIndex =
          currentIndex <= 0 ? focusableNodes.length - 1 : currentIndex - 1;
        const target = focusableNodes[prevIndex];
        target?.focus();
        if (target) motionSafeScrollIntoView(target, { block: "nearest" });
        return true;
      },
    },
  ]);

  useEffect(() => {
    const handleOpenQuickBookingEvent = (e?: Event) => {
      let draft: {
        doctorId?: string;
        doctorUserId?: string;
        doctorName?: string;
        chairId?: string;
        durationMinutes?: number;
        patientId?: string;
        patientName?: string;
        title?: string;
        reason?: string;
      } | null = null;
      const eventDetail: unknown = e instanceof CustomEvent ? e.detail : null;
      if (isPlainRecord(eventDetail)) {
        draft = {
          ...(typeof eventDetail.doctorId === "string" ? { doctorId: eventDetail.doctorId } : {}),
          ...(typeof eventDetail.doctorUserId === "string" ? { doctorUserId: eventDetail.doctorUserId } : {}),
          ...(typeof eventDetail.doctorName === "string" ? { doctorName: eventDetail.doctorName } : {}),
          ...(typeof eventDetail.chairId === "string" ? { chairId: eventDetail.chairId } : {}),
          ...(typeof eventDetail.durationMinutes === "number" ? { durationMinutes: eventDetail.durationMinutes } : {}),
          ...(typeof eventDetail.patientId === "string" ? { patientId: eventDetail.patientId } : {}),
          ...(typeof eventDetail.patientName === "string" ? { patientName: eventDetail.patientName } : {}),
          ...(typeof eventDetail.title === "string" ? { title: eventDetail.title } : {}),
          ...(typeof eventDetail.reason === "string" ? { reason: eventDetail.reason } : {}),
        };
      }
      if (!draft && typeof window !== "undefined") {
        try {
          const raw = window.localStorage.getItem("dente_schedule_quick_booking_draft");
          if (raw) {
            const parsedDraft: unknown = JSON.parse(raw);
            if (isPlainRecord(parsedDraft)) {
              draft = {
                ...(typeof parsedDraft.doctorId === "string" ? { doctorId: parsedDraft.doctorId } : {}),
                ...(typeof parsedDraft.doctorUserId === "string" ? { doctorUserId: parsedDraft.doctorUserId } : {}),
                ...(typeof parsedDraft.doctorName === "string" ? { doctorName: parsedDraft.doctorName } : {}),
                ...(typeof parsedDraft.chairId === "string" ? { chairId: parsedDraft.chairId } : {}),
                ...(typeof parsedDraft.durationMinutes === "number" ? { durationMinutes: parsedDraft.durationMinutes } : {}),
                ...(typeof parsedDraft.patientId === "string" ? { patientId: parsedDraft.patientId } : {}),
                ...(typeof parsedDraft.patientName === "string" ? { patientName: parsedDraft.patientName } : {}),
                ...(typeof parsedDraft.title === "string" ? { title: parsedDraft.title } : {}),
                ...(typeof parsedDraft.reason === "string" ? { reason: parsedDraft.reason } : {}),
              };
            }
          }
        } catch (err: unknown) {
          clientLogger.warn("Failed to parse quick booking draft from localStorage", err, { module: "useScheduleShortcuts" });
        }
      }

      setQuickBookingSlot({
        dateKey: scheduleDateFilter || clinicToday || todayScheduleDate(),
        doctorUserId: draft?.doctorId || draft?.doctorUserId || scheduleDoctorFilterId || null,
        doctorName: draft?.doctorName || null,
        chairId: scheduleChairFilterId || null,
        durationMinutes: draft?.durationMinutes || 45,
        patientId: draft?.patientId || null,
        patientName: draft?.patientName || null,
        reason: draft?.title || draft?.reason || "Приём врача",
      });
      setQuickBookingOpen(true);
    };

    window.addEventListener(
      "dente-open-quick-booking",
      handleOpenQuickBookingEvent,
    );
    return () => {
      window.removeEventListener(
        "dente-open-quick-booking",
        handleOpenQuickBookingEvent,
      );
    };
  }, [
    scheduleDateFilter,
    clinicToday,
    todayScheduleDate,
    scheduleDoctorFilterId,
    scheduleChairFilterId,
    setQuickBookingSlot,
    setQuickBookingOpen,
  ]);

  const repeatAppointment = (appointment: Appointment) => {
    const startsAtMs = Date.parse(appointment.startsAt);
    const endsAtMs = Date.parse(appointment.endsAt);
    const durationMs =
      Number.isFinite(startsAtMs) &&
      Number.isFinite(endsAtMs) &&
      endsAtMs > startsAtMs
        ? endsAtMs - startsAtMs
        : (dashboard?.clinicSettings?.profile?.defaultVisitMinutes ?? 30) *
          60_000;
    const weekMs = 7 * 24 * 60 * 60_000;
    const nextSameWeekdayMs = () => {
      if (!Number.isFinite(startsAtMs)) return Date.now() + weekMs;
      let candidate = startsAtMs + weekMs;
      const now = Date.now();
      while (candidate <= now) candidate += weekMs;
      return candidate;
    };
    const weekAhead = new Date(nextSameWeekdayMs());

    // Mandate 8n / 8e: Assistant assignment is strictly optional.
    // Repeating an appointment preserves assistantUserId if originally set, otherwise defaults to null.
    // Never auto-force staff assistants onto solo doctor or clinic appointments.
    const repeatAssistantId = appointment.assistantUserId ?? null;

    updateNewAppointmentDraft("patientId", appointment.patientId);
    updateNewAppointmentDraft("doctorUserId", appointment.doctorUserId ?? "");
    updateNewAppointmentDraft("assistantUserId", repeatAssistantId);
    updateNewAppointmentDraft("chairId", appointment.chairId ?? "");
    updateNewAppointmentDraft("status", "planned");
    updateNewAppointmentDraft("startsAt", weekAhead.toISOString());
    updateNewAppointmentDraft(
      "endsAt",
      new Date(weekAhead.getTime() + durationMs).toISOString(),
    );
    updateNewAppointmentDraft("reason", appointment.reason ?? "");
    updateNewAppointmentDraft("comment", "");
    setUseManualSelects(true);
    focusNewAppointmentEditor();
    showToast(
      "Форма заполнена как в прошлой записи: тот же день недели и время, ближайший такой день впереди. Проверьте дату и время и нажмите «Создать запись».",
      "info",
      7000,
    );
  };

  const copyAppointmentToBuffer = async (appointment: Appointment) => {
    const patientLabel = patientName
      ? patientName(dashboard?.patients ?? [], appointment.patientId ?? "")
      : "Пациент";
    try {
      let response: Response;
      try {
        response = await fetch("/api/schedule/clipboard-items", {
          method: "POST",
          headers: denteClinicalMutationHeaders({
            "Content-Type": "application/json",
            "Idempotency-Key": generateUuidV7(),
          }),
          body: JSON.stringify({ appointmentId: appointment.id }),
        });
      } catch {
        showToast(
          "Сервер клиники не ответил. Запись в буфер не скопирована.",
          "error",
        );
        return;
      }
      if (!response.ok) {
        let serverMessage = "";
        try {
          const parsed: unknown = await response.json();
          if (isPlainRecord(parsed) && typeof parsed.message === "string") {
            serverMessage = parsed.message.trim();
          }
        } catch (parseErr) {
          showToast(
            actionFailureToast(
              parseErr instanceof Error ? "Не удалось прочитать ответ сервера" : "Ошибка ответа сервера",
              response.status,
            ),
            "error",
          );
        }
        if (serverMessage && /[а-яё]/i.test(serverMessage)) {
          showToast(serverMessage, "error");
        } else if (response.status === 401 || response.status === 403) {
          showToast(
            "Не удалось скопировать в буфер: нет прав. Введите секрет администратора расписания и повторите.",
            "error",
          );
        } else {
          showToast(
            "Не удалось скопировать запись в буфер. Повторите, а если повторится — сообщите администратору.",
            "error",
          );
        }
        return;
      }
      showToast(
        `«${patientLabel}» скопирован в буфер. Укажите новое время и нажмите «Вставить».`,
        "success",
        5000,
      );
      setShowClipboardPanel(true);
      setShowFreedSlotsPanel(false);
      setShowConfirmationsPanel(false);
      setClipboardReloadToken((token) => token + 1);
    } catch {
      showToast(
        "Не удалось скопировать запись в буфер. Повторите, а если повторится — сообщите администратору.",
        "error",
      );
    }
  };

  return {
    handleEmergencyCitoBooking,
    waitlistCount,
    repeatAppointment,
    copyAppointmentToBuffer,
  };
}

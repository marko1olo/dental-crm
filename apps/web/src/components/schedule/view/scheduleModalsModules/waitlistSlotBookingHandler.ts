import type { Dashboard, CreateAppointmentInput } from "@dental/shared";
import { clientLogger } from "../../../../services/logging/clientLogger";
import {
  createScheduleAppointment,
  fulfillScheduleWaitlistEntry,
  updateScheduleAppointment,
} from "../../../../services/scheduleApi";
import type { AppLogicContextType } from "../../../../contexts/AppLogicContext";
import type { WaitlistCandidateItem } from "../../waitlist/waitlistTypes";
import type { TargetSlotInfo } from "./scheduleModalsTypes";
import { useScheduleStore } from "../../../../store/scheduleStore";
import { denteQueryClient } from "../../../../lib/queryClient";
import { invalidateClinicDomains } from "../../../../lib/query/index";
import { isPlainRecord, readOptionalStringProp } from "../../../../utils/typeGuards";

function readAuthUser(authObj: unknown): unknown {
  return isPlainRecord(authObj) ? authObj.user : null;
}

function readStringField(obj: unknown, key: string): string {
  if (typeof obj !== "object" || obj === null) {
    return "";
  }
  const value = Reflect.get(obj, key);
  return typeof value === "string" ? value : "";
}

export interface BookWaitlistDashboard {
  clinicSettings?: {
    staff?: Array<{ id: string; role?: string; specialties?: string[] }>;
  };
  appointments?: Array<{ doctorUserId?: string | null }>;
  reloadAppointments?: () => Promise<void> | void;
  showNotification?: (msg: string, type?: string) => void;
}

export interface BookWaitlistSlotParams {
  candidate: WaitlistCandidateItem;
  slot: TargetSlotInfo;
  dashboard?: Dashboard | BookWaitlistDashboard | null | undefined;
  auth?: AppLogicContextType["auth"] | null | undefined;
  loadDashboard?: (() => Promise<void> | void) | undefined;
  showToast?: ((msg: string, type?: "success" | "error" | "warning" | "info", duration?: number) => void) | undefined;
  onSuccess: () => void;
}

/**
 * handleBookWaitlistSlot — Боевое бронирование слота из листа ожидания с реальным запросом в Fastify API
 * Мандат 8b / 8d: декомпозиция обработчика мутаций из ScheduleViewModals.tsx.
 */
export async function handleBookWaitlistSlot({
  candidate,
  slot,
  dashboard,
  auth,
  showToast,
  onSuccess,
}: BookWaitlistSlotParams): Promise<void> {
  try {
    const customHeaders = auth?.denteClinicalMutationHeaders
      ? auth.denteClinicalMutationHeaders()
      : undefined;

    // 1. Если у слота есть appointmentId (окно от отмененного приема), переводим его в planned
    if (slot.appointmentId) {
      await updateScheduleAppointment(
        slot.appointmentId,
        {
          patientId: candidate.patientId,
          status: "planned",
          reason: candidate.treatmentCategory || "Запись из листа ожидания",
          comment: `Окно занято из листа ожидания: ${candidate.patientName}`,
          expectedCurrentStatus: ["cancelled", "no_show"],
        },
        { headers: customHeaders },
      );
    } else {
      // 2. Если appointmentId нет — создаем новую полноценную запись приема через POST /api/appointments
      const defaultDocFromStore = useScheduleStore.getState().scheduleDefaultDoctorUserId;
      const filterDocFromStore = useScheduleStore.getState().scheduleDoctorFilterId;
      const doctorUserId =
        slot.doctorUserId ||
        candidate.preferredDoctorId ||
        defaultDocFromStore ||
        filterDocFromStore ||
        dashboard?.clinicSettings?.staff?.find(
          (s: { id: string; role?: string }) =>
            s.role === "doctor" ||
            s.role === "dentist" ||
            s.role === "owner" ||
            s.role === "head_doctor" ||
            s.role === "chief_doctor",
        )?.id ||
        dashboard?.appointments?.[0]?.doctorUserId ||
        auth?.activeWorkspaceProfile?.id ||
        readOptionalStringProp(readAuthUser(auth), "id");

      if (!doctorUserId) {
        throw new Error("Не удалось определить врача для записи. Пожалуйста, укажите врача в расписании.");
      }

      const payload: CreateAppointmentInput = {
        patientId: candidate.patientId,
        doctorUserId,
        startsAt: slot.startsAt,
        endsAt: slot.endsAt,
        status: "planned",
        reason: candidate.treatmentCategory || "Запись из листа ожидания",
        comment: candidate.notes || undefined,
        ...(slot.chairId && slot.chairId.trim() ? { chairId: slot.chairId.trim() } : {}),
      };

      await createScheduleAppointment(payload, { headers: customHeaders });
    }

    // 3. Переводим заявку в листе ожидания в канонический статус 'fulfilled' на бэкенде
    const entryId = candidate.id;
    if (entryId) {
      try {
        await fulfillScheduleWaitlistEntry(entryId, { headers: customHeaders });
      } catch (err) {
        clientLogger.warn("[waitlistSlotBookingHandler] Failed to fulfill waitlist entry:", err);
      }
    }

    if (typeof showToast === "function") {
      showToast(
        `Пациент «${candidate.patientName}» успешно записан в расписание!`,
        "success",
        5000,
      );
    }

    await invalidateClinicDomains(denteQueryClient, ["schedule", "patients"]);

    onSuccess();
  } catch (err: unknown) {
    const errorMsg =
      err instanceof Error
        ? err.message
        : readStringField(err, "message") || "Не удалось записать пациента из листа ожидания";
    if (typeof showToast === "function") {
      showToast(errorMsg, "error");
    }
    throw err;
  }
}

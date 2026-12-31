import type { Appointment, Dashboard } from "@dental/shared";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import type { QuickBookingSlotInfo } from "../QuickBookingDrawer";
import { getPatientAllergyAlert } from "../appointmentCard/patientAlerts";
import { extractTeethList, formatTeethCompactLabel } from "../appointmentCard/nameFormatters";
import { getNormalizedAppointmentStatusLabel } from "../appointmentCard/statusHelpers";

export interface ScheduleMobileAgendaViewProps {
  dashboard: Dashboard;
  dateKey: string;
  appointments: Appointment[];
  onDateChange: (newDateKey: string) => void;
  onSlotClick?: ((slot: QuickBookingSlotInfo) => void) | undefined;
  onAppointmentClick?: ((appointment: Appointment) => void) | undefined;
  onQuickStatusChange?: ((appointmentId: string, status: Appointment["status"]) => Promise<boolean> | boolean | void) | undefined;
  onAppointmentMove?: ((appointmentId: string, updates: { startsAt?: string | undefined; endsAt?: string | undefined; chairId?: string | null | undefined; doctorUserId?: string | null | undefined; allowOverbooking?: boolean | undefined; status?: Appointment["status"] | undefined }) => void | Promise<unknown>) | undefined;
  patientName: (patients: Dashboard["patients"], id: string | null) => string;
  formatTime: (iso: string) => string;
  toDateTimeLocalValue: (iso: string, timezone?: string | null) => string;
  appointmentLabels: Record<Appointment["status"], string>;
  selectedChairId?: string | null | undefined;
  onSelectChair?: ((id: string | null) => void) | undefined;
  selectedDoctorId?: string | null | undefined;
  onSelectDoctor?: ((id: string | null) => void) | undefined;
  chairDoctorAssignments?: Record<string, unknown> | undefined;
  onQuickBooking?: (() => void) | undefined;
  onOpenVisit?: ((appointment?: Appointment) => void) | undefined;
  timezone?: string | undefined;
}

export interface WeekDayItem {
  dateIso: string;
  dayLabel: string;
  dayNumber: number;
  isToday: boolean;
  isSelected: boolean;
  hasAppointments: boolean;
  appointmentCount: number;
}

export type TimelineItem =
  | { type: "appointment"; appointment: Appointment; startsAtLocal: string; endsAtLocal: string; durationMinutes: number }
  | { type: "gap"; startsAt: string; endsAt: string; durationMinutes: number; startsAtLocal: string; endsAtLocal: string };

export const RUSSIAN_MONTHS = [
  "Январь", "Февраль", "Март", "Апрель", "Май", "Июнь",
  "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"
];

export const RUSSIAN_DAY_NAMES = ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];

export const extractToothBadge = (appt: Appointment): string | null => {
  const teeth = extractTeethList(appt);
  const label = formatTeethCompactLabel(teeth);
  return label || null;
};

function readRecordProp(obj: unknown, key: string): unknown {
  return isPlainRecord(obj) ? obj[key] : undefined;
}

export const resolveMobileAllergyBadge = (appt: Appointment, pat: Dashboard["patients"][number] | null | undefined): string | null => {
  const anamnesisVal = readRecordProp(pat, "anamnesis");
  const anamnesisObj = isPlainRecord(anamnesisVal)
    ? {
        allergies: readRecordProp(anamnesisVal, "allergies"),
      }
    : null;
  const rawAllergies = readRecordProp(pat, "allergies");
  const rawNotes = readRecordProp(pat, "notes");
  return getPatientAllergyAlert(
    pat
      ? {
          allergies: rawAllergies,
          anamnesis: anamnesisObj,
          notes: typeof rawNotes === "string" ? rawNotes : null,
        }
      : null,
    appt.reason,
  );
};

export type StatusTheme = ReturnType<typeof getStatusTheme>;

export const getStatusTheme = (status: Appointment["status"], labels: Record<string, string>) => {
  switch (status) {
    case "in_treatment":
      return {
        stripe: "bg-[var(--primary)]",
        badgeBg: "bg-[var(--teal-soft)] text-[var(--teal-text)] border border-[var(--teal-border)]",
        label: "В кресле",
      };
    case "confirmed": {
      const rawConfirmed = labels[status] || "Подтверждён";
      return {
        stripe: "bg-emerald-500",
        badgeBg: "bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-border)]",
        label: rawConfirmed === "Подтвержден" ? "Подтверждён" : rawConfirmed,
      };
    }
    case "arrived":
      return {
        stripe: "bg-amber-500",
        badgeBg: "bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-border)]",
        label: "В холле",
      };
    case "completed":
      return {
        stripe: "bg-slate-400 dark:bg-slate-600",
        badgeBg: "bg-[var(--paper-soft)] text-[var(--muted)] border border-[var(--line)]",
        label: getNormalizedAppointmentStatusLabel("completed", labels),
      };
    case "cancelled":
    case "no_show": {
      const rawCancelled = labels[status] || "Отменён";
      return {
        stripe: "bg-rose-500",
        badgeBg: "bg-[var(--bad-bg)] text-[var(--bad-fg)] border border-[var(--bad-line)]",
        label: rawCancelled === "Отменен" ? "Отменён" : rawCancelled,
      };
    }
    default:
      return {
        stripe: "bg-sky-500",
        badgeBg: "bg-[var(--info-bg)] text-[var(--info-fg)] border border-[var(--info-border)]",
        label: labels[status] || "Запланирован",
      };
  }
};

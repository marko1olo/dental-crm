import React from "react";
import { Clock, CheckCircle2, Armchair, Users } from "lucide-react";
import type { Appointment, Dashboard, Patient, StaffMember } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import { EmptyStateIllustration } from "../../ui/emptyStates/EmptyStateIllustrations";
import { isPlainRecord, readOptionalStringProp } from "../../../utils/typeGuards";

function readInspectorNestedPatient(appt: unknown): unknown {
  return isPlainRecord(appt) && isPlainRecord(appt.patient) ? appt.patient : null;
}
import {
  formatDoctorShortName,
  formatPatientDisplayFio,
  getNormalizedAppointmentStatusLabel,
  getAppointmentStatusBadgeClasses,
} from "../appointmentCardHelpers";

export interface ScheduleInspectorEmptyStateProps {
  appointments?: Appointment[] | undefined;
  dateKey: string;
  patientLookupMap: Map<string, Patient>;
  staffLookupMap: Map<string, StaffMember>;
  toDateTimeLocalValue: (iso: string, tz?: string | null) => string;
  timezone?: string | undefined;
  appointmentLabels?: Record<string, string> | undefined;
  onSelectAppointment: (appointment: Appointment) => void;
}

export const ScheduleInspectorEmptyState: React.FC<ScheduleInspectorEmptyStateProps> = ({
  appointments = [],
  dateKey,
  patientLookupMap,
  staffLookupMap,
  toDateTimeLocalValue,
  timezone = DEFAULT_CLINIC_TIMEZONE,
  appointmentLabels,
  onSelectAppointment,
}) => {
  // Filter and strictly sort appointments chronologically for the active dateKey
  const dayAppointments = appointments
    .filter((a) => {
      if (!a.startsAt) return false;
      const apptDate = toDateTimeLocalValue(a.startsAt, timezone).slice(0, 10);
      return apptDate === dateKey;
    })
    .sort((a, b) => {
      const ta = Date.parse(a.startsAt);
      const tb = Date.parse(b.startsAt);
      if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) {
        return ta - tb;
      }
      return a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id);
    });

  const totalCount = dayAppointments.length;
  const confirmedCount = dayAppointments.filter((a) => a.status === "confirmed").length;
  const inTreatmentCount = dayAppointments.filter(
    (a) => a.status === "in_treatment" || a.status === "arrived",
  ).length;
  const completedCount = dayAppointments.filter((a) => a.status === "completed").length;

  return (
    <div
      className="schedule-inspector-empty flex flex-col gap-3 text-xs select-none"
      data-testid="schedule-inspector-empty-state"
    >
      {/* 1. Daily Summary Cards */}
      <div className="flex flex-col gap-1.5">
        <span className="font-extrabold text-[12px] text-[var(--ink)] tracking-tight">
          Сводка дня
        </span>
        <div className="grid grid-cols-2 gap-1.5">
          <div className="p-2 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)]/50 flex flex-col gap-0.5 min-w-0">
            <span className="text-[11px] text-[var(--muted)] flex items-center gap-1 min-w-0">
              <Users size={12} className="text-sky-600 dark:text-sky-400 shrink-0" />
              <span className="truncate">Всего записей:</span>
            </span>
            <span className="font-bold text-sm text-[var(--ink)] tabular-nums">{totalCount}</span>
          </div>
          <div className="p-2 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)]/50 flex flex-col gap-0.5 min-w-0">
            <span className="text-[11px] text-[var(--muted)] flex items-center gap-1 min-w-0">
              <CheckCircle2 size={12} className="text-[var(--primary-text)] shrink-0" />
              <span className="truncate">Подтверждено:</span>
            </span>
            <span className="font-bold text-sm text-[var(--primary-text)] tabular-nums">{confirmedCount}</span>
          </div>
          <div className="p-2 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)]/50 flex flex-col gap-0.5 min-w-0">
            <span className="text-[11px] text-[var(--muted)] flex items-center gap-1 min-w-0">
              <Armchair size={12} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span className="truncate">В клинике:</span>
            </span>
            <span className="font-bold text-sm text-emerald-600 dark:text-emerald-400 tabular-nums">{inTreatmentCount}</span>
          </div>
          <div className="p-2 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)]/50 flex flex-col gap-0.5 min-w-0">
            <span className="text-[11px] text-[var(--muted)] flex items-center gap-1 min-w-0">
              <Clock size={12} className="text-violet-600 dark:text-violet-400 shrink-0" />
              <span className="truncate">Завершено:</span>
            </span>
            <span className="font-bold text-sm text-violet-600 dark:text-violet-400 tabular-nums">{completedCount}</span>
          </div>
        </div>
      </div>

      {/* 2. Today's Appointments List */}
      <div className="flex flex-col gap-1.5 flex-1 min-h-0">
        <div className="flex items-center justify-between text-xs leading-snug">
          <span className="font-extrabold text-[var(--ink)] tracking-tight">
            Приёмы на дату ({totalCount})
          </span>
          <span className="text-xs leading-snug text-[var(--muted)]">Список визитов</span>
        </div>

        {dayAppointments.length === 0 ? (
          <div className="p-4 rounded-xl border border-dashed border-[var(--line)] bg-[var(--surface-l2,var(--paper-soft))] text-center flex flex-col items-center justify-center gap-2 text-[var(--muted)]">
            <EmptyStateIllustration kind="schedule" className="w-10 h-10 text-[var(--ink-muted)]" />
            <p className="text-xs leading-snug">На выбранный день записей нет</p>
          </div>
        ) : (
          <div className="flex flex-col gap-1 max-h-[300px] overflow-y-auto pr-0.5">
            {dayAppointments.map((a) => {
              const aTime = toDateTimeLocalValue(a.startsAt, timezone).slice(11, 16);
              const patObj = a.patientId ? patientLookupMap.get(a.patientId) : undefined;
              const nestedPatient = readInspectorNestedPatient(a);
              const pName =
                patObj?.fullName ||
                readOptionalStringProp(nestedPatient, "fullName") ||
                "";
              const docObj = a.doctorUserId ? staffLookupMap.get(a.doctorUserId) : undefined;
              const docName = docObj?.fullName || "";
              const statusLabel = getNormalizedAppointmentStatusLabel(a.status, appointmentLabels);

              return (
                <div
                  key={a.id}
                  onClick={() => onSelectAppointment(a)}
                  className="p-2 rounded-lg border border-[var(--line)] bg-[var(--paper)] hover:bg-sky-500/[0.06] hover:border-sky-400/50 cursor-pointer transition-all flex flex-col gap-1 text-xs shadow-2xs"
                  title="Выбрать приём для детального просмотра"
                >
                  <div className="flex items-center gap-2 min-w-0 w-full">
                    <span className="font-mono font-bold text-xs text-[var(--ink)] shrink-0">
                      {aTime}
                    </span>
                    <span className="font-bold text-xs text-[var(--ink)] leading-snug break-words min-w-0">
                      {pName ? formatPatientDisplayFio(pName) : "ФИО не заполнено"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 w-full">
                    <span className="text-xs leading-snug text-[var(--muted)] truncate min-w-0">
                      {docName ? formatDoctorShortName(docName) : "Врач не назначен"}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-xs leading-snug font-semibold shrink-0 ${getAppointmentStatusBadgeClasses(
                        a.status,
                      )}`}
                    >
                      {statusLabel}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="p-2 rounded-lg bg-[var(--paper-soft)]/50 border border-[var(--line)] text-center text-xs leading-snug text-[var(--muted)]">
        Выберите приём в сетке для просмотра телефона, связи с пациентом и смены статуса.
      </div>
    </div>
  );
};

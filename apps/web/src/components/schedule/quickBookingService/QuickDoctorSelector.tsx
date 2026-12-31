import { dentalSpecialtySchema } from "@dental/shared";
import { UserCheck } from "lucide-react";
import React from "react";
import { DenteButton, DenteSelect } from "../../ui";
import { specialtyLabels } from "../../../workspaceUiLabels";
import { formatDoctorShortName } from "../appointmentCardHelpers";

export interface DoctorWorkingHoursEntry {
  readonly weekday: number;
  readonly enabled?: boolean | undefined;
  readonly start?: string | undefined;
  readonly end?: string | undefined;
}

export interface QuickDoctorOption {
  id: string;
  fullName: string;
  specialties?: string[] | undefined;
  workingHours?: readonly DoctorWorkingHoursEntry[] | null | undefined;
}

export function isDoctorScheduledOnDate(
  doctor: { readonly workingHours?: readonly DoctorWorkingHoursEntry[] | null | undefined },
  dateYmd?: string | null,
): boolean {
  const hours = doctor.workingHours;
  if (!Array.isArray(hours) || hours.length === 0) return true;
  if (typeof dateYmd !== "string") return true;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateYmd.trim());
  if (!match) return true;
  const year = Number.parseInt(match[1] ?? "", 10);
  const month = Number.parseInt(match[2] ?? "", 10);
  const day = Number.parseInt(match[3] ?? "", 10);
  const dt = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  if (
    Number.isNaN(dt.getTime()) ||
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return true;
  }
  const weekday = dt.getUTCDay();
  const entry = hours.find((h) => h.weekday === weekday);
  if (!entry) return false;
  return entry.enabled !== false;
}

export interface QuickDoctorSelectorProps {
  doctorUserId: string;
  setDoctorUserId: (id: string) => void;
  doctors: Array<QuickDoctorOption>;
  dutyDoc: { id: string; fullName: string } | null;
  dutyDoctorHours?: string | null | undefined;
  currentChair?: { id: string; name: string } | null | undefined;
  slotDateIso?: string | null | undefined;
  todayDateIso?: string | null | undefined;
}

export function QuickDoctorSelector({
  doctorUserId,
  setDoctorUserId,
  doctors,
  dutyDoc,
  dutyDoctorHours,
  currentChair,
  slotDateIso,
  todayDateIso,
}: QuickDoctorSelectorProps) {
  const effectiveDateYmd = slotDateIso?.trim().slice(0, 10) || "";
  const isToday = Boolean(effectiveDateYmd && todayDateIso && effectiveDateYmd === todayDateIso.trim().slice(0, 10));
  const offShiftSuffix = isToday ? "не на смене сегодня" : "не на смене";
  const scheduledFlags = doctors.map((d) =>
    effectiveDateYmd ? isDoctorScheduledOnDate(d, effectiveDateYmd) : true,
  );
  const allDoctorsOffShift = doctors.length > 0 && scheduledFlags.every((ok) => !ok);

  const doctorOptions = [
    { value: "", label: "Выберите врача" },
    ...doctors.map((d, idx) => {
      const specKey = d.specialties?.[0];
      const parsedSpec = specKey ? dentalSpecialtySchema.safeParse(specKey) : null;
      const specLabel = parsedSpec?.success ? specialtyLabels[parsedSpec.data] : specKey;
      const baseLabel = specLabel ? `${d.fullName} (${specLabel})` : d.fullName;
      const isOnShift = scheduledFlags[idx] ?? true;
      return {
        value: d.id,
        label: isOnShift ? baseLabel : `${baseLabel} — ${offShiftSuffix}`,
      };
    }),
  ];

  return (
    <div>
      <div className="flex items-center justify-between gap-2 mb-1">
        <span className="text-xs font-semibold text-[var(--muted)]">Врач</span>
        {dutyDoc && dutyDoc.id !== doctorUserId && (
          <DenteButton
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setDoctorUserId(dutyDoc.id)}
            className="text-xs text-[var(--primary-text)] font-bold"
            title="Выбрать дежурного врача по расписанию кресла"
          >
            Назначить
          </DenteButton>
        )}
      </div>
      <DenteSelect
        value={doctorUserId}
        onChange={setDoctorUserId}
        options={doctorOptions}
        placeholder="Выберите врача"
        testId="select-booking-doctor"
        ariaLabel="Врач"
      />
      {doctors.length === 0 && (
        <div
          className="mt-1.5 text-xs text-[var(--ink-muted)]"
          data-testid="quick-booking-no-doctors-hint"
        >
          В клинике нет активных врачей. Добавьте сотрудника в настройках, чтобы привязать запись.
        </div>
      )}
      {allDoctorsOffShift && (
        <div
          className="mt-1.5 p-2 rounded-lg text-xs bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-fg)]/70"
          data-testid="all-doctors-off-shift-note"
        >
          На выбранную дату все врачи {offShiftSuffix} — записать всё равно можно, выберите специалиста вручную.
        </div>
      )}
      {dutyDoc && (
        <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
          <div
            className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-medium bg-[var(--primary-soft)] text-[var(--ink)] border border-[var(--primary)]/25 leading-snug"
            data-testid="duty-doctor-badge"
          >
            <UserCheck size={12} className="shrink-0 text-[var(--primary-text)]" />
            <span>Дежурный врач: {formatDoctorShortName(dutyDoc.fullName)} ({dutyDoctorHours || "смена"})</span>
          </div>
        </div>
      )}
      {dutyDoc && doctorUserId && doctorUserId !== dutyDoc.id && (
        <div
          className="mt-2 p-2 rounded-lg text-xs bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-fg)]/70"
          data-testid="duty-doctor-override-note"
          title="Назначить врача на приём"
        >
          <span>
            На кресле «{currentChair?.name || "Кресло"}» дежурит {formatDoctorShortName(dutyDoc.fullName)}. Запись создаётся к выбранному врачу (не блокируется).
          </span>
        </div>
      )}
    </div>
  );
}

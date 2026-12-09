import { dentalSpecialtySchema } from "@dental/shared";
import { UserCheck } from "lucide-react";
import React from "react";
import { specialtyLabels } from "../../../workspaceUiLabels";
import { formatDoctorShortName } from "../appointmentCardHelpers";

export interface QuickDoctorSelectorProps {
  doctorUserId: string;
  setDoctorUserId: (id: string) => void;
  doctors: Array<{ id: string; fullName: string; specialties?: string[] }>;
  dutyDoc: { id: string; fullName: string } | null;
  dutyDoctorHours?: string | null;
  currentChair?: { id: string; name: string } | null;
}

export function QuickDoctorSelector({
  doctorUserId,
  setDoctorUserId,
  doctors,
  dutyDoc,
  dutyDoctorHours,
  currentChair,
}: QuickDoctorSelectorProps) {
  return (
    <div>
      <div className="flex justify-between items-center mb-1">
        <span className="text-xs font-semibold text-[var(--muted)]">Врач</span>
        {dutyDoc && dutyDoc.id !== doctorUserId && (
          <button
            type="button"
            onClick={() => setDoctorUserId(dutyDoc.id)}
            className="text-xs min-h-[28px] px-1.5 inline-flex items-center text-[var(--primary)] font-bold hover:underline cursor-pointer"
            title="Выбрать дежурного врача по расписанию кресла"
          >
            Дежурный: {formatDoctorShortName(dutyDoc.fullName)}
          </button>
        )}
      </div>
      <select
        value={doctorUserId}
        onChange={(e) => setDoctorUserId(e.target.value)}
        className="w-full px-3 py-1.5 h-11 sm:h-9 min-h-[44px] sm:min-h-[36px] leading-normal rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] text-[var(--ink)] text-sm outline-none focus:ring-2 focus:ring-[var(--primary)] cursor-pointer"
        data-testid="select-booking-doctor"
        data-legacy-testid="select-appointment-doctor"
      >
        <option value="">Выберите врача</option>
        {doctors.map((d) => {
          const specKey = d.specialties?.[0];
          const parsedSpec = specKey ? dentalSpecialtySchema.safeParse(specKey) : null;
          const specLabel =
            parsedSpec?.success
              ? specialtyLabels[parsedSpec.data]
              : specKey;
          return (
            <option key={d.id} value={d.id}>
              {d.fullName} {specLabel ? `(${specLabel})` : ""}
            </option>
          );
        })}
      </select>
      {dutyDoc && (
        <div
          className="mt-1.5 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold bg-[var(--teal-soft,var(--paper-soft))] text-[var(--teal-dark,var(--teal))] border border-[var(--teal)]/20"
          data-testid="duty-doctor-badge"
        >
          <UserCheck size={13} className="shrink-0 text-[var(--teal)]" />
          <span>Дежурный врач: {formatDoctorShortName(dutyDoc.fullName)} ({dutyDoctorHours || "смена"})</span>
        </div>
      )}
      {dutyDoc && doctorUserId && doctorUserId !== dutyDoc.id && (
        <div
          className="mt-2 p-2 rounded-lg text-xs bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-500/20"
          data-testid="duty-doctor-override-note"
          title="Назначить врача на приём"
        >
          <span>
            На кресле «{currentChair?.name || "Кресло"}» дежурит {formatDoctorShortName(dutyDoc.fullName)}. Запись создается к выбранному врачу (не блокируется).
          </span>
        </div>
      )}
    </div>
  );
}

import { dentalSpecialtySchema } from "@dental/shared";
import { UserCheck } from "lucide-react";
import React from "react";
import { DenteButton, DenteSelect } from "../../ui";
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
  const doctorOptions = [
    { value: "", label: "Выберите врача" },
    ...doctors.map((d) => {
      const specKey = d.specialties?.[0];
      const parsedSpec = specKey ? dentalSpecialtySchema.safeParse(specKey) : null;
      const specLabel = parsedSpec?.success ? specialtyLabels[parsedSpec.data] : specKey;
      return {
        value: d.id,
        label: specLabel ? `${d.fullName} (${specLabel})` : d.fullName,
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
            className="text-xs text-[var(--primary)] font-bold"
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
      {dutyDoc && (
        <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
          <div
            className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-medium bg-[var(--primary-soft)] text-[var(--ink)] border border-[var(--primary)]/25 leading-snug"
            data-testid="duty-doctor-badge"
          >
            <UserCheck size={12} className="shrink-0 text-[var(--primary)]" />
            <span>Дежурный врач: {formatDoctorShortName(dutyDoc.fullName)} ({dutyDoctorHours || "смена"})</span>
          </div>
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

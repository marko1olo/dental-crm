import React from "react";
import { Users, User, Armchair } from "lucide-react";
import { DenteButton } from "../../ui";
import { formatDoctorShortName } from "../AppointmentGridCard";
import { useScheduleStore } from "../../../store/scheduleStore";

export interface ScheduleMobileFilterChipsProps {
  selectedDoctorId: string | null;
  selectedChairId: string | null;
  doctors: Array<{ id: string; fullName: string }>;
  chairs: Array<{ id: string; name: string }>;
  isSoloDoctor?: boolean | undefined;
  onSelectDoctor?: ((id: string | null) => void) | undefined;
  onSelectChair?: ((id: string | null) => void) | undefined;
}

export const ScheduleMobileFilterChips: React.FC<ScheduleMobileFilterChipsProps> = ({
  selectedDoctorId,
  selectedChairId,
  doctors,
  chairs,
  isSoloDoctor = false,
  onSelectDoctor,
  onSelectChair,
}) => {
  if (isSoloDoctor || (doctors.length <= 1 && chairs.length <= 1)) {
    return null;
  }

  return (
    <div className="schedule-mobile-chips-wrapper">
      <div className="schedule-mobile-chips-scroller">
        <DenteButton
          variant="secondary"
          size="sm"
          aria-pressed={!selectedDoctorId && !selectedChairId}
          onClick={() => {
            useScheduleStore.getState().setScheduleDoctorFilterId(null);
            useScheduleStore.getState().setScheduleChairFilterId(null);
            if (onSelectDoctor) onSelectDoctor(null);
            if (onSelectChair) onSelectChair(null);
          }}
          leftIcon={<Users />}
          className={`shrink-0 min-h-[44px] ${!selectedDoctorId && !selectedChairId ? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-text)] font-semibold" : ""}`}
        >
          Все врачи и кабинеты
        </DenteButton>

        {doctors.map((doc) => {
          const isSelected = selectedDoctorId === doc.id;
          return (
            <DenteButton
              key={doc.id}
              variant="secondary"
              size="sm"
              aria-pressed={isSelected}
              onClick={() => {
                const nextVal = isSelected ? null : doc.id;
                useScheduleStore.getState().setScheduleDoctorFilterId(nextVal);
                if (onSelectDoctor) onSelectDoctor(nextVal);
              }}
              leftIcon={<User />}
              className={`shrink-0 min-h-[44px] ${isSelected ? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-text)] font-semibold" : ""}`}
            >
              {formatDoctorShortName(doc.fullName).replace(/\.([А-ЯЁA-Z]\.)/gu, ". $1")}
            </DenteButton>
          );
        })}

        {chairs.map((chair) => {
          const isSelected = selectedChairId === chair.id;
          return (
            <DenteButton
              key={chair.id}
              variant="secondary"
              size="sm"
              aria-pressed={isSelected}
              onClick={() => {
                const nextVal = isSelected ? null : chair.id;
                useScheduleStore.getState().setScheduleChairFilterId(nextVal);
                if (onSelectChair) onSelectChair(nextVal);
              }}
              leftIcon={<Armchair />}
              className={`shrink-0 min-h-[44px] ${isSelected ? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-text)] font-semibold" : ""}`}
            >
              {chair.name}
            </DenteButton>
          );
        })}
      </div>
    </div>
  );
};

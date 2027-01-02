import React from "react";
import { Plus } from "lucide-react";
import { DenteButton } from "../../ui";
import { formatDoctorShortName } from "../AppointmentGridCard";
import type { ChairDoctorShiftAssignment } from "./gridTypes";
import { ScheduleChairMultiShiftCard } from "./ScheduleChairMultiShiftCard";
import { ScheduleChairSingleShiftCard } from "./ScheduleChairSingleShiftCard";

export interface ScheduleChairDutySectionProps {
  chair: { id: string; name?: string; [key: string]: unknown };
  assignment?: ChairDoctorShiftAssignment | undefined;
  hasDoctor: boolean;
  isToday: boolean;
  currentHour: number;
  doctors: Array<{ id: string; fullName: string; role?: string; specialties?: string[] }>;
  suggestedDoctor: { id: string; fullName: string; role?: string } | null;
  isSoloDoctor: boolean;
  dateKey?: string | undefined;
  openAssignModal: (chairId: string) => void;
  handleConfirmAssignDoctor: (
    chairId: string,
    docId: string,
    shiftPreset: string | unknown,
    eveningDocId?: string,
  ) => void;
}

export function ScheduleChairDutySection({
  chair,
  assignment,
  hasDoctor,
  isToday,
  currentHour,
  doctors,
  suggestedDoctor,
  isSoloDoctor,
  dateKey,
  openAssignModal,
  handleConfirmAssignDoctor,
}: ScheduleChairDutySectionProps) {
  if (hasDoctor && assignment) {
    const subShifts = assignment.subShifts;
    const isMultiShift = Boolean(
      (subShifts && subShifts.length > 1) ||
      assignment.shiftPreset === "two_shifts",
    );

    if (isMultiShift) {
      return (
        <ScheduleChairMultiShiftCard
          chair={chair}
          assignment={assignment}
          isToday={isToday}
          currentHour={currentHour}
          openAssignModal={openAssignModal}
          handleConfirmAssignDoctor={handleConfirmAssignDoctor}
        />
      );
    }

    return (
      <ScheduleChairSingleShiftCard
        chair={chair}
        assignment={assignment}
        isToday={isToday}
        currentHour={currentHour}
        dateKey={dateKey}
        openAssignModal={openAssignModal}
        handleConfirmAssignDoctor={handleConfirmAssignDoctor}
      />
    );
  }

  // Unassigned chair: clear, compact single CTA with data-testid (no stretched 540px dashed bar)
  return (
    <div className="w-full flex flex-col gap-0.5">
      <div className="flex items-center justify-center w-full min-w-0">
        <DenteButton
          variant="secondary"
          size="sm"
          onClick={() => openAssignModal(chair.id)}
          className="w-auto max-md:min-h-[44px] max-md:h-11 md:h-7 md:min-h-[28px] px-2.5 justify-center border-dashed border-[var(--primary)]/50 hover:border-[var(--primary)] text-[var(--primary-text)]"
          title={`Назначить врача на кресло «${chair.name}»`}
          aria-label={`Назначить врача на кресло ${chair.name}`}
          data-testid={`btn-assign-doctor-${chair.id}`}
          leftIcon={<Plus />}
        >
          <span className="truncate font-semibold text-xs text-[var(--primary-text)]">
            <span className="sr-only">+ Назначить врача</span>
            <span aria-hidden="true">Назначить врача</span>
          </span>
          <span
            className="sr-only"
            data-testid={`chair-shift-strip-${chair.id}`}
          >
            <span
              className="sr-only"
              data-testid={`chair-status-morning-${chair.id}`}
              title="Смена дежурного врача: не назначена"
            >
              Смена не назначена
            </span>
            <span
              className="sr-only"
              data-testid={`chair-status-evening-${chair.id}`}
              title="Вечерняя смена (14:00–20:00): Свободно"
            >
              Своб.
            </span>
          </span>
        </DenteButton>
      </div>
      {suggestedDoctor &&
        !isSoloDoctor &&
        doctors.length > 1 && (
          <DenteButton
            variant="ghost"
            size="sm"
            onClick={() => handleConfirmAssignDoctor(chair.id, suggestedDoctor.id, "full")}
            className="sr-only"
            title={`Быстро назначить: ${suggestedDoctor.fullName}`}
            data-testid={`btn-quick-assign-${chair.id}`}
          >
            Назначить: {formatDoctorShortName(suggestedDoctor.fullName)}
          </DenteButton>
        )}
    </div>
  );
}

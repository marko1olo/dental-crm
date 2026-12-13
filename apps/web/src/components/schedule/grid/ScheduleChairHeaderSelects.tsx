import React, { useMemo } from "react";
import { DenteSelect } from "../../ui";
import { formatDoctorShortName } from "../AppointmentGridCard";
import type { ChairDoctorShiftAssignment } from "./gridTypes";

export interface ScheduleChairHeaderSelectsProps {
  chair: { id: string; name?: string; [key: string]: unknown };
  doctors: Array<{ id: string; fullName: string }>;
  assignment?: ChairDoctorShiftAssignment | undefined;
  openAssignModal: (chairId: string) => void;
  handleBindDoctorToChair: (chairId: string, doctorId: string) => void;
  handleConfirmAssignDoctor: (chairId: string, docId: string, shiftPreset: string | unknown) => void;
  handleUnassignDoctor: (chairId: string) => void;
}

const SHIFT_PRESET_OPTIONS = [
  { value: "morning_9", label: "09–15" },
  { value: "evening_15", label: "15–21" },
  { value: "full", label: "08–20" },
  { value: "full_9_21", label: "09–21" },
  { value: "morning", label: "08–14" },
  { value: "evening", label: "14–20" },
  { value: "two_shifts", label: "2 см" },
];

export const ScheduleChairHeaderSelects: React.FC<ScheduleChairHeaderSelectsProps> = ({
  chair,
  doctors,
  assignment,
  openAssignModal,
  handleBindDoctorToChair,
  handleConfirmAssignDoctor,
  handleUnassignDoctor,
}) => {
  const doctorOptions = useMemo(
    () => [
      {
        value: "",
        label: assignment?.doctorId ? "Снять врача (без назначения)" : "+ Врач...",
      },
      ...doctors.map((d) => ({
        value: d.id,
        label: formatDoctorShortName(d.fullName),
      })),
    ],
    [assignment?.doctorId, doctors],
  );

  if (!doctors || doctors.length === 0) return null;

  const currentPreset = assignment?.shiftPreset || "full";

  return (
    <div
      className="hidden"
      data-testid={`chair-doctor-badge-${chair.id}`}
      onClick={() => openAssignModal(chair.id)}
      title={
        assignment?.doctorName
          ? `Врач на смене: ${assignment.doctorName} (${assignment.shiftHours || "08:00–20:00"}). Нажмите для смены`
          : undefined
      }
      aria-label={
        assignment?.doctorName
          ? `Врач ${assignment.doctorName}, ${assignment.shiftHours || "08:00–20:00"}. Нажмите для изменения`
          : undefined
      }
    >
      <div onClick={(e) => e.stopPropagation()}>
        <DenteSelect
          value={assignment?.doctorId || ""}
          onChange={(docId) => {
            if (docId) {
              handleBindDoctorToChair(chair.id, docId);
              handleConfirmAssignDoctor(chair.id, docId, currentPreset);
            } else {
              handleUnassignDoctor(chair.id);
            }
          }}
          options={doctorOptions}
          testId={`chair-duty-doctor-select-${chair.id}`}
          ariaLabel={`Дежурный врач для ${chair.name}`}
          className="sr-only"
        />
      </div>
      <div onClick={(e) => e.stopPropagation()}>
        <DenteSelect
          value={currentPreset}
          onChange={(newPreset) => {
            const currentDocId = assignment?.doctorId || doctors[0]?.id || "";
            if (currentDocId) {
              handleConfirmAssignDoctor(chair.id, currentDocId, newPreset);
            }
          }}
          options={SHIFT_PRESET_OPTIONS}
          testId={`chair-shift-select-${chair.id}`}
          ariaLabel={`Смена для ${chair.name}`}
          className="sr-only"
        />
      </div>
    </div>
  );
};

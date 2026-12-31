import React from "react";
import { Moon, Sun } from "lucide-react";
import { DenteButton } from "../../ui";
import { formatDoctorShortName } from "../AppointmentGridCard";
import type { ChairDoctorShiftAssignment } from "./gridTypes";
import { normalizeDualChairSubShifts } from "./chairDuty/chairDutySubShiftNormalizer";

export interface ScheduleChairMultiShiftCardProps {
  chair: { id: string; name?: string; [key: string]: unknown };
  assignment: ChairDoctorShiftAssignment;
  isToday: boolean;
  currentHour: number;
  openAssignModal: (chairId: string) => void;
  handleConfirmAssignDoctor: (
    chairId: string,
    docId: string,
    shiftPreset: string | unknown,
    eveningDocId?: string,
  ) => void;
}

export function ScheduleChairMultiShiftCard({
  chair,
  assignment,
  isToday,
  currentHour,
  openAssignModal,
  handleConfirmAssignDoctor,
}: ScheduleChairMultiShiftCardProps) {
  const normalizedSubShifts = normalizeDualChairSubShifts(assignment.subShifts);
  const mornSub = normalizedSubShifts[0] || {
    doctorId: assignment.doctorId,
    doctorName: assignment.doctorName,
    startHour: 8,
    endHour: 14,
    shiftHours: "08:00–14:00",
  };
  const eveSub = normalizedSubShifts[1] || {
    doctorId: assignment.doctorId,
    doctorName: assignment.doctorName,
    startHour: 14,
    endHour: 20,
    shiftHours: "14:00–20:00",
  };
  const mornStart = mornSub.startHour ?? 8;
  const mornEnd = mornSub.endHour ?? 14;
  const eveStart = eveSub.startHour ?? 14;
  const eveEnd = eveSub.endHour ?? 20;
  const mornHoursLabel = mornSub.shiftHours || "08:00–14:00";
  const eveHoursLabel = eveSub.shiftHours || "14:00–20:00";
  const mornCompactHours = `${String(mornStart).padStart(2, "0")}–${String(mornEnd).padStart(2, "0")}`;
  const eveCompactHours = `${String(eveStart).padStart(2, "0")}–${String(eveEnd).padStart(2, "0")}`;
  const isMornOnDuty =
    isToday && currentHour >= mornStart && currentHour < mornEnd;
  const isEveOnDuty =
    isToday &&
    currentHour >= eveStart &&
    (currentHour < eveEnd || (eveEnd >= 20 && currentHour <= 20));

  return (
    <div
      className="w-full flex flex-col text-left min-w-0"
      data-testid={`chair-doctor-multishift-${chair.id}`}
    >
      <DenteButton
        variant="secondary"
        size="sm"
        fullWidth
        multiline
        onClick={() => openAssignModal(chair.id)}
        className="md:min-h-[28px] md:px-2 md:py-0.5 @[440px]:h-7 @[440px]:min-h-[28px] @[440px]:py-0 bg-[var(--paper)] border-[var(--line)]/75 hover:border-[var(--primary)]/50 text-left shadow-none"
        data-testid={`chair-doctor-duty-badge-${chair.id}`}
        title={`Нажмите для настройки смен: Утро ${mornSub.doctorName} (${mornHoursLabel}), Вечер ${eveSub.doctorName} (${eveHoursLabel})`}
        aria-label={`Дежурные врачи: Утро ${mornSub.doctorName} ${mornHoursLabel}, Вечер ${eveSub.doctorName} ${eveHoursLabel}`}
      >
        <div className="w-full flex flex-col @[440px]:flex-row @[440px]:items-center divide-y @[440px]:divide-y-0 @[440px]:divide-x divide-[var(--line)]/70">
          {/* Morning Shift Row */}
          <div
            className="flex items-center justify-between gap-1.5 w-full @[440px]:flex-1 min-w-0 py-[1px] @[440px]:py-0 @[440px]:pr-2 whitespace-nowrap text-[11px] leading-[16px]"
            data-testid={`chair-shift-morning-${chair.id}`}
          >
            <div className="flex items-center gap-1 min-w-0 flex-1">
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  isMornOnDuty ? "bg-[var(--ok-fg)]" : "bg-[var(--ink-muted)]/40"
                }`}
                title={isMornOnDuty ? "На смене" : "Не на смене"}
              />
              <Sun
                size={12}
                className="text-[var(--warn-fg)] shrink-0"
                aria-hidden="true"
              />
              <span className="font-semibold text-[var(--ink)] truncate text-[11px]">
                {formatDoctorShortName(mornSub?.doctorName || "").replace(/\.([А-ЯЁA-Z]\.)/gu, ". $1")}
              </span>
              <span className="text-[11px] text-[var(--ink-muted)] truncate hidden @[310px]:inline @[440px]:hidden">
                · {mornSub?.doctorSpecialty || "Утро"}
              </span>
            </div>
            <div className="flex items-center gap-1 shrink-0 ml-auto">
              <span className="font-mono tabular-nums text-[11px] text-[var(--ink-muted)] font-medium">
                <span className="sr-only">{mornHoursLabel}:</span>
                <span className="hidden @[250px]:inline">{mornHoursLabel}</span>
                <span className="@[250px]:hidden" aria-hidden="true">{mornCompactHours}</span>
              </span>
              {isMornOnDuty && (
                <span className="inline-flex rounded bg-[var(--paper)] shrink-0">
                  <span
                    className="text-[10px] leading-none text-[var(--ok-fg)] font-semibold px-1 py-0.5 rounded bg-[var(--ok-bg)] border border-[var(--ok-fg)]/30 shrink-0"
                    data-testid={`chair-duty-morning-badge-${chair.id}`}
                  >
                    <span className="sr-only">● На смене</span>
                    На смене
                  </span>
                </span>
              )}
            </div>
          </div>

          {/* Evening Shift Row */}
          <div
            className="flex items-center justify-between gap-1.5 w-full @[440px]:flex-1 min-w-0 py-[1px] @[440px]:py-0 @[440px]:pl-2 whitespace-nowrap text-[11px] leading-[16px]"
            data-testid={`chair-shift-evening-${chair.id}`}
          >
            <div className="flex items-center gap-1 min-w-0 flex-1">
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  isEveOnDuty ? "bg-[var(--ok-fg)]" : "bg-[var(--ink-muted)]/40"
                }`}
                title={isEveOnDuty ? "На смене" : "Не на смене"}
              />
              <Moon
                size={12}
                className="text-[var(--violet-700)] shrink-0"
                aria-hidden="true"
              />
              <span className="font-semibold text-[var(--ink)] truncate text-[11px]">
                {formatDoctorShortName(eveSub?.doctorName || "").replace(/\.([А-ЯЁA-Z]\.)/gu, ". $1")}
              </span>
              <span className="text-[11px] text-[var(--ink-muted)] truncate hidden @[310px]:inline @[440px]:hidden">
                · {eveSub?.doctorSpecialty || "Вечер"}
              </span>
            </div>
            <div className="flex items-center gap-1 shrink-0 ml-auto">
              <span className="font-mono tabular-nums text-[11px] text-[var(--ink-muted)] font-medium">
                <span className="sr-only">{eveHoursLabel}:</span>
                <span className="hidden @[250px]:inline">{eveHoursLabel}</span>
                <span className="@[250px]:hidden" aria-hidden="true">{eveCompactHours}</span>
              </span>
              {isEveOnDuty && (
                <span className="inline-flex rounded bg-[var(--paper)] shrink-0">
                  <span
                    className="text-[10px] leading-none text-[var(--ok-fg)] font-semibold px-1 py-0.5 rounded bg-[var(--ok-bg)] border border-[var(--ok-fg)]/30 shrink-0"
                    data-testid={`chair-duty-evening-badge-${chair.id}`}
                  >
                    <span className="sr-only">● На смене</span>
                    На смене
                  </span>
                </span>
              )}
            </div>
          </div>
        </div>
      </DenteButton>
      <div className="sr-only" aria-hidden="true">
        {mornSub && (
          <DenteButton
            variant="ghost"
            size="sm"
            onClick={() => handleConfirmAssignDoctor(chair.id, mornSub.doctorId, "morning")}
            data-testid={`chair-quick-morning-${chair.id}`}
          >
            Утро
          </DenteButton>
        )}
        {eveSub && (
          <DenteButton
            variant="ghost"
            size="sm"
            onClick={() => handleConfirmAssignDoctor(chair.id, eveSub.doctorId, "evening")}
            data-testid={`chair-quick-evening-${chair.id}`}
          >
            Вечер
          </DenteButton>
        )}
        {mornSub && (
          <DenteButton
            variant="ghost"
            size="sm"
            onClick={() => handleConfirmAssignDoctor(chair.id, mornSub.doctorId, "full")}
            data-testid={`chair-quick-full-${chair.id}`}
          >
            Весь день
          </DenteButton>
        )}
      </div>
    </div>
  );
}

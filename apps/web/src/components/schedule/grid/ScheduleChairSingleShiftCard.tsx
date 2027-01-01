import React from "react";
import {
  Building2,
  ChevronDown,
  Clock,
  Moon,
  Sun,
  Zap,
} from "lucide-react";
import { DenteButton } from "../../ui";
import { formatDoctorShortName } from "../AppointmentGridCard";
import type { ChairDoctorShiftAssignment } from "./gridTypes";

export interface ScheduleChairSingleShiftCardProps {
  chair: { id: string; name?: string; [key: string]: unknown };
  assignment: ChairDoctorShiftAssignment;
  isToday: boolean;
  currentHour: number;
  dateKey?: string | undefined;
  openAssignModal: (chairId: string) => void;
  handleConfirmAssignDoctor: (
    chairId: string,
    docId: string,
    shiftPreset: string | unknown,
    eveningDocId?: string,
  ) => void;
}

export function ScheduleChairSingleShiftCard({
  chair,
  assignment,
  isToday,
  currentHour,
  dateKey,
  openAssignModal,
  handleConfirmAssignDoctor,
}: ScheduleChairSingleShiftCardProps) {
  const sStart = assignment.startHour ?? 8;
  const sEnd = assignment.endHour ?? 20;
  const isOnDuty =
    isToday &&
    currentHour >= sStart &&
    (currentHour < sEnd || (sEnd >= 20 && currentHour <= 20));

  return (
    <div
      className="w-full flex items-center justify-between gap-2 text-left min-w-0"
      data-testid={`chair-header-doctor-badge-${chair.id}`}
    >
      <DenteButton
        variant="secondary"
        size="sm"
        onClick={() => openAssignModal(chair.id)}
        className="md:h-6 md:min-h-[24px] md:px-2 md:py-0 text-left min-w-0 max-w-full bg-[var(--paper)] border-[var(--line)]/85 hover:border-[var(--primary)]/50"
        data-testid={`chair-doctor-duty-badge-${chair.id}`}
        title="Нажмите для смены дежурного врача"
        aria-label={`Дежурный врач: ${assignment.doctorName}, ${assignment.shiftHours || "08:00–20:00"}`}
      >
        <span className="flex items-center gap-1.5 min-w-0">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              isOnDuty ? "bg-emerald-500" : "bg-[var(--ink-muted)]/40"
            }`}
            data-testid={`chair-duty-now-badge-${chair.id}`}
            title={isOnDuty ? "На смене" : "Не на смене"}
          />
          <span className="font-medium text-[var(--ink)] truncate text-xs">
            {formatDoctorShortName(assignment.doctorName).replace(/\.([А-ЯЁA-Z]\.)/gu, ". $1")}
          </span>
        </span>
      </DenteButton>
      {/* Индикатор покрытия смен кресла (sr-only для сохранения тестовых якорей без 3-го этажа в шапке) */}
      {assignment.shiftPreset !== "two_shifts" && (
        <div
          className="sr-only"
          data-testid={`chair-shift-strip-${chair.id}`}
        >
          <div data-testid={`chair-status-morning-${chair.id}`}>
            <span>
              {assignment.shiftPreset === "morning" ||
              (!assignment.shiftPreset && sStart <= 8)
                ? (formatDoctorShortName(assignment.doctorName)?.split(" ")?.[0] || "Занят")
                : "Своб."}
            </span>
          </div>
          <div data-testid={`chair-status-evening-${chair.id}`}>
            <span>
              {assignment.shiftPreset === "evening" ||
              (!assignment.shiftPreset && sEnd >= 20)
                ? (formatDoctorShortName(assignment.doctorName)?.split(" ")?.[0] || "Занят")
                : "Своб."}
            </span>
          </div>
        </div>
      )}
      {/* Компактный инлайн-селектор смены с интервалом часов (0 дублирования «08:00–20:00» + «Весь день») */}
      <details className="group relative shrink-0 ml-auto">
        <summary
          className="h-6 min-h-[24px] px-2 py-0 inline-flex items-center gap-1 rounded-lg border border-transparent hover:border-[var(--line)] bg-transparent hover:bg-[var(--paper)] text-[11px] font-medium text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer select-none list-none transition-colors [&::-webkit-details-marker]:hidden"
          title="Изменить график смены кресла"
        >
          <Clock
            size={11}
            className="text-[var(--ink-muted)] shrink-0"
          />
          <span className="font-mono tabular-nums whitespace-nowrap">
            {assignment.shiftHours || "08:00–20:00"}
          </span>
          <ChevronDown
            size={11}
            className="shrink-0 text-[var(--ink-muted)] group-open:rotate-180 transition-transform"
          />
        </summary>
        <div
          className="absolute right-0 top-full mt-1 z-30 min-w-[230px] flex items-center justify-between p-1 rounded-xl bg-[var(--paper)] border border-[var(--line)] shadow-lg gap-0.5"
          role="group"
          aria-label="Переключение смены кресла"
        >
          <DenteButton
            variant={assignment.shiftPreset === "morning" ? "primary" : "ghost"}
            size="sm"
            onClick={() => handleConfirmAssignDoctor(chair.id, assignment.doctorId, "morning")}
            className="flex-1 px-1.5"
            title="1-я смена: Утро (08:00–14:00)"
            aria-label="Утренняя смена"
            data-testid={`chair-quick-morning-${chair.id}`}
            leftIcon={<Sun />}
          >
            Утро
          </DenteButton>
          <DenteButton
            variant={assignment.shiftPreset === "evening" ? "primary" : "ghost"}
            size="sm"
            onClick={() => handleConfirmAssignDoctor(chair.id, assignment.doctorId, "evening")}
            className="flex-1 px-1.5"
            title="2-я смена: Вечер (14:00–20:00)"
            aria-label="Вечерняя смена"
            data-testid={`chair-quick-evening-${chair.id}`}
            leftIcon={<Moon />}
          >
            Вечер
          </DenteButton>
          <DenteButton
            variant={assignment.shiftPreset === "full" ? "primary" : "ghost"}
            size="sm"
            onClick={() => handleConfirmAssignDoctor(chair.id, assignment.doctorId, "full")}
            className="flex-1 px-1.5"
            title="Полный день (08:00–20:00)"
            aria-label="Весь день"
            data-testid={`chair-quick-full-${chair.id}`}
            leftIcon={<Building2 />}
          >
            Весь день
          </DenteButton>
          <DenteButton
            variant={assignment.shiftLabel?.includes("Чет") ? "primary" : "ghost"}
            size="sm"
            onClick={() => {
              const dayOfMonth = Number.parseInt(dateKey ? dateKey.slice(8, 10) : "1", 10) || 1;
              const isEven = dayOfMonth % 2 === 0;
              handleConfirmAssignDoctor(chair.id, assignment.doctorId, isEven ? "morning" : "evening");
            }}
            className="flex-1 px-1.5"
            title="Чётные/Нечётные дни (авто-смена утро/вечер)"
            aria-label="Четные и нечетные дни"
            data-testid={`chair-quick-evenodd-${chair.id}`}
            leftIcon={<Zap />}
          >
            Ч/Н
          </DenteButton>
        </div>
      </details>
    </div>
  );
}

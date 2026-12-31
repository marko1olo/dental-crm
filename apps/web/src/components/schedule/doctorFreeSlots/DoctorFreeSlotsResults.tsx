import React from "react";
import { Sparkles } from "lucide-react";
import type { DoctorFreeSlot } from "@dental/shared";
import { DenteButton } from "../../ui";
import type { useDoctorFreeSlotsController } from "./useDoctorFreeSlotsController";

export interface DoctorFreeSlotsResultsProps {
  ctrl: ReturnType<typeof useDoctorFreeSlotsController>;
  onSelectSlot: (slot: DoctorFreeSlot) => void;
  onClose: () => void;
}

export function DoctorFreeSlotsResults({
  ctrl,
  onSelectSlot,
  onClose,
}: DoctorFreeSlotsResultsProps) {
  const { totalSlotsCount, freeSlotsByDay, staffDoctors, selectedDoctorId, selectedDoctor } = ctrl;

  if (totalSlotsCount === 0) {
    return (
      <div className="p-4 sm:p-5 md:overflow-y-auto md:flex-1 space-y-3.5 [scrollbar-width:thin]">
        <div className="py-12 text-center text-[var(--muted)] space-y-2">
          <Sparkles className="w-8 h-8 mx-auto text-[var(--muted)] opacity-60 shrink-0" />
          <p className="text-sm font-medium">Нет свободных окон по заданным критериям.</p>
          <p className="text-xs">Попробуйте уменьшить длительность приёма или выбрать другой диапазон дат.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-5 md:overflow-y-auto md:flex-1 space-y-3.5 [scrollbar-width:thin]">
      {freeSlotsByDay.map((day) => (
        <div
          key={day.date}
          className={`p-3.5 rounded-2xl border space-y-2.5 ${
            day.isDayOff
              ? "bg-[var(--paper-soft)]/60 border-[var(--line)] opacity-75"
              : "bg-[var(--paper-soft)] border-[var(--line)]"
          }`}
        >
          <div className="flex items-center justify-between border-b border-[var(--line)] pb-1.5">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-[var(--ink)]">
                {day.dateFormatted}
              </span>
              {day.isDayOff && (
                <span className="inline-flex rounded bg-[var(--paper)] shrink-0">
                  <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-border)]">
                    {day.dayOffReason || "Выходной"}
                  </span>
                </span>
              )}
            </div>
            <span className="text-[11px] font-semibold text-[var(--primary-text)]">
              {day.isDayOff ? "—" : `Свободно окон: ${day.slots.length}`}
            </span>
          </div>

          {day.isDayOff ? (
            <div className="py-1.5 text-xs text-[var(--muted)] italic">
              Приём не ведётся в этот день
            </div>
          ) : day.slots.length === 0 ? (
            <div className="py-1.5 text-xs text-[var(--muted)] italic">
              Все окна на этот день заняты
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
              {day.slots.map((slot, sIdx) => {
                const slotDoc = staffDoctors.find((d) => d.id === slot.doctorId);
                return (
                  <DenteButton
                    key={`${slot.date}-${slot.startTime}-${slot.chairId}-${sIdx}`}
                    variant="secondary"
                    size="sm"
                    multiline
                    onClick={() => {
                      onSelectSlot(slot);
                      onClose();
                    }}
                    className="min-h-[58px] max-md:min-h-[60px] flex-col items-center justify-center text-center border-[var(--primary)]/30 hover:bg-[var(--primary-soft)] hover:border-[var(--primary)]"
                    title={`Записать на ${slot.timeDisplay}${slotDoc?.fullName ? ` • ${slotDoc.fullName}` : ""} (${slot.chairName})`}
                    data-testid={`free-slot-card-${slot.date}-${slot.startTime}`}
                  >
                    <span className="font-mono text-xs font-bold text-[var(--ink)]">
                      {slot.timeDisplay}
                    </span>
                    <span className="text-[11px] leading-snug text-[var(--ink-muted)] font-normal break-words w-full mt-0.5">
                      {slot.chairName}
                    </span>
                    {(!selectedDoctorId || !selectedDoctor) && slotDoc && (
                      <span className="text-[10px] leading-tight text-[var(--primary-text)] font-medium break-words w-full mt-0.5">
                        {slotDoc.fullName.split(" ")[0]}
                      </span>
                    )}
                  </DenteButton>
                );
              })}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

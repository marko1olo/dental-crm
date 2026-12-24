import { AlertTriangle } from "lucide-react";
import React from "react";
import { APPOINTMENT_REFUSAL_REASONS_CATALOG } from "@dental/shared";
import { showToast } from "../../GlobalToast";
import { parseStrictFiniteNumber } from "../../../utils/strictNumberParsing";
import { SlotConflictModal } from "../SlotConflictModal";
import { QuickPresetChipsBar } from "./QuickPresetChipsBar";
import { QuickStatusSelector } from "./QuickStatusSelector";
import type { QuickBookingServiceSectionProps } from "./types";
import { DenteButton } from "../../ui";

export type QuickNotesAndConflictSectionProps = Pick<
  QuickBookingServiceSectionProps,
  | "status"
  | "setStatus"
  | "reason"
  | "setReason"
  | "teethInput"
  | "setTeethInput"
  | "comment"
  | "setComment"
  | "submitError"
  | "slotConflict"
  | "setSlotConflict"
  | "handleSubmitBooking"
  | "selectedPatientName"
  | "doctors"
  | "doctorUserId"
  | "chairs"
  | "chairId"
  | "setChairId"
  | "startsAtLocal"
  | "setStartsAtLocal"
>;

export function applyRefusalReasonToComment(comment: string, reasonNameRu: string): string {
  const tag = `[Отмена: ${reasonNameRu}]`;
  const clean = comment.replace(/\[Отмена:[^\]]*\]/g, "").trim();
  return clean ? `${tag} ${clean}` : tag;
}

export function QuickNotesAndConflictSection({
  status,
  setStatus,
  reason,
  setReason,
  teethInput,
  setTeethInput,
  comment,
  setComment,
  submitError,
  slotConflict,
  setSlotConflict,
  handleSubmitBooking,
  selectedPatientName,
  doctors,
  doctorUserId,
  chairs,
  chairId,
  setChairId,
  startsAtLocal,
  setStartsAtLocal,
}: QuickNotesAndConflictSectionProps) {
  const handleShiftMinutes = (minutes: number) => {
    if (startsAtLocal) {
      const [datePart, timePart] = startsAtLocal.split("T");
      if (datePart && timePart) {
        const [hStr, mStr] = timePart.split(":");
        const parsedH = parseStrictFiniteNumber(hStr);
        const parsedM = parseStrictFiniteNumber(mStr);
        if (parsedH === null || parsedM === null) {
          showToast("Не удалось разобрать текущее время записи. Выберите слот вручную.", "warning");
          setSlotConflict(null);
          return;
        }
        const totalMins = Math.trunc(parsedH) * 60 + Math.trunc(parsedM) + minutes;
        const newH = Math.floor(totalMins / 60) % 24;
        const newM = totalMins % 60;
        const newTimeStr = `${String(newH).padStart(2, "0")}:${String(newM).padStart(2, "0")}`;
        const newStart = `${datePart}T${newTimeStr}`;
        setStartsAtLocal(newStart);
        showToast(`Время сдвинуто на +${minutes} мин (${newTimeStr}). Нажмите «Записать на прием».`, "success");
      }
    }
    setSlotConflict(null);
  };

  return (
    <>
      <QuickPresetChipsBar
        reason={reason}
        setReason={setReason}
        teethInput={teethInput}
        setTeethInput={setTeethInput}
        comment={comment}
        setComment={setComment}
        collapsibleChips={true}
      />
      <QuickStatusSelector status={status} setStatus={setStatus} />

      {(status === "cancelled" || status === "no_show") && (
        <div
          data-testid="appointment-refusal-reasons-block"
          className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-2"
        >
          <label className="text-xs font-bold text-[var(--muted)]">
            Причина отмены / неявки:
          </label>
          <div className="flex flex-wrap gap-1.5">
            {APPOINTMENT_REFUSAL_REASONS_CATALOG.map((refuse) => (
              <DenteButton
                key={refuse.id}
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  setComment(applyRefusalReasonToComment(comment, refuse.nameRu));
                }}
                className="active:scale-95"
              >
                {refuse.nameRu}
              </DenteButton>
            ))}
          </div>
        </div>
      )}

      {submitError && (
        <div className="p-3 rounded-xl bg-[var(--danger-soft)] border border-[var(--danger)]/30 text-[var(--danger)] text-xs font-semibold flex items-center gap-1.5" role="alert">
          <AlertTriangle size={14} className="shrink-0" />
          <span>{submitError}</span>
        </div>
      )}

      <SlotConflictModal
        isOpen={Boolean(slotConflict)}
        inline={true}
        onClose={() => setSlotConflict(null)}
        conflictMessage={slotConflict?.message}
        suggestedSlots={slotConflict?.suggestedSlots ?? []}
        patientName={selectedPatientName}
        doctorName={doctors.find((d) => d.id === doctorUserId)?.fullName}
        currentChairName={chairs.find((c) => c.id === chairId)?.name}
        alternativeChairs={chairs.filter((c) => c.id !== chairId).map((c) => ({ id: c.id, name: c.name }))}
        onMoveToChair={(newChairId) => {
          setChairId(newChairId);
          const chName = chairs.find((c) => c.id === newChairId)?.name || newChairId;
          showToast(`Кресло изменено на «${chName}». Нажмите «Записать на прием».`, "success");
          setSlotConflict(null);
        }}
        onShiftMinutes={handleShiftMinutes}
        onOverbook={() => void handleSubmitBooking(undefined, { overbookOverride: true })}
        onSelectSlot={(slotTime) => {
          if (startsAtLocal) {
            const datePrefix = startsAtLocal.slice(0, 11);
            setStartsAtLocal(`${datePrefix}${slotTime}`);
            showToast(`Время изменено на ${slotTime}. Нажмите «Записать на прием» для подтверждения.`, "success");
          }
          setSlotConflict(null);
        }}
      />
    </>
  );
}

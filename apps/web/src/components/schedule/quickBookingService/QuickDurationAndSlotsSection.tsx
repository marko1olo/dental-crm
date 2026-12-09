import { Clock, Search } from "lucide-react";
import React, { useEffect, useState } from "react";
import { resolveChairDutyDoctor } from "../chairRosterMath";
import { QuickFreeSlotsPanel } from "./QuickFreeSlotsPanel";
import { QuickDurationPresetsRow } from "./QuickDurationPresetsRow";
import { NetworkAvailableSlotsPanel } from "../../../features/network-hq/NetworkAvailableSlotsPanel";
import type { SelectedServicesSummaryCardProps } from "./types";

function isoDateToRuDisplay(isoDate: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(isoDate)
    ? `${isoDate.slice(8, 10)}.${isoDate.slice(5, 7)}.${isoDate.slice(0, 4)}`
    : isoDate;
}

function parseRuOrIsoDate(raw: string): string | null {
  const trimmed = raw.trim();
  const ruMatch = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(trimmed);
  if (ruMatch) {
    return `${ruMatch[3]}-${ruMatch[2]}-${ruMatch[1]}`;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed;
  }
  return null;
}

export function QuickDurationAndSlotsSection({
  startsAtLocal,
  setStartsAtLocal,
  durationMinutes,
  handleSelectDuration,
  chairId,
  setChairId,
  doctorUserId,
  setDoctorUserId,
  chairDoctorAssignments,
  isSearchingSlots,
  setIsSearchingSlots,
  freeSlotsList,
  handleFindFreeSlots,
}: Omit<SelectedServicesSummaryCardProps, "initialSlot">) {
  const [datePartRaw = "", timePartRaw = ""] = startsAtLocal.split("T");
  const canonicalTime = timePartRaw.slice(0, 5);
  const [dateDraft, setDateDraft] = useState(() => isoDateToRuDisplay(datePartRaw));
  const [timeDraft, setTimeDraft] = useState(() => canonicalTime);

  useEffect(() => {
    setDateDraft(isoDateToRuDisplay(datePartRaw));
    setTimeDraft(canonicalTime);
  }, [datePartRaw, canonicalTime]);

  const commitStartsAt = (nextVal: string) => {
    setStartsAtLocal(nextVal);
    if (chairId && nextVal) {
      const newDuty = resolveChairDutyDoctor(
        chairId,
        nextVal,
        chairDoctorAssignments,
        nextVal.slice(0, 10),
      );
      if (newDuty.doctorId) {
        setDoctorUserId(newDuty.doctorId);
      }
    }
  };

  return (
    <div className="space-y-2 sm:space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label className="text-xs font-bold text-[var(--muted)] flex items-center gap-1.5 whitespace-nowrap min-w-0">
          <Clock size={14} className="text-[var(--primary)] shrink-0" />
          <span className="whitespace-nowrap">Время и длительность *</span>
        </label>
        <button
          type="button"
          onClick={handleFindFreeSlots}
          className="text-xs font-medium text-[var(--ink)] hover:bg-[var(--paper-soft)] flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[var(--line)] bg-[var(--paper)] transition-all cursor-pointer shrink-0"
          data-testid="quick-booking-find-slots-btn"
          title="Интеллектуальный поиск свободных окон"
        >
          <Search size={12} className="shrink-0" />
          <span className="whitespace-nowrap">Найти варианты</span>
        </button>
      </div>

      {isSearchingSlots && (
        <QuickFreeSlotsPanel
          durationMinutes={durationMinutes}
          freeSlotsList={freeSlotsList}
          setIsSearchingSlots={setIsSearchingSlots}
          setStartsAtLocal={setStartsAtLocal}
          setChairId={setChairId}
          setDoctorUserId={setDoctorUserId}
          doctorUserId={doctorUserId}
        />
      )}

      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
        <div className="sm:col-span-4">
          <span className="text-xs font-semibold text-[var(--muted)] block mb-1">
            Начало
          </span>
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              inputMode="numeric"
              aria-label="Дата начала (ДД.ММ.ГГГГ)"
              placeholder="ДД.ММ.ГГГГ"
              data-testid="quick-booking-starts-at-input"
              value={dateDraft}
              onChange={(e) => {
                const raw = e.target.value;
                if (raw.includes("T")) {
                  const [dPart, tPart] = raw.split("T");
                  const parsedIso = dPart ? parseRuOrIsoDate(dPart) : null;
                  const cleanTime = tPart ? tPart.slice(0, 5) : "";
                  if (parsedIso && /^\d{2}:\d{2}$/.test(cleanTime)) {
                    setDateDraft(isoDateToRuDisplay(parsedIso));
                    setTimeDraft(cleanTime);
                    commitStartsAt(`${parsedIso}T${cleanTime}`);
                    return;
                  }
                }
                setDateDraft(raw);
                const parsed = parseRuOrIsoDate(raw);
                const timeForCommit = /^\d{2}:\d{2}$/.test(timeDraft) ? timeDraft : (canonicalTime || "09:00");
                if (parsed) {
                  commitStartsAt(`${parsed}T${timeForCommit}`);
                }
              }}
              onBlur={() => {
                const parsed = parseRuOrIsoDate(dateDraft);
                setDateDraft(parsed ? isoDateToRuDisplay(parsed) : isoDateToRuDisplay(datePartRaw));
              }}
              className="flex-1 sm:flex-none sm:w-[110px] min-w-0 px-2 py-1.5 min-h-[44px] sm:min-h-[36px] sm:h-9 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] text-[var(--ink)] text-xs sm:text-sm font-mono tabular-nums text-center outline-none focus:ring-2 focus:ring-[var(--primary)]"
            />
            <input
              type="text"
              inputMode="numeric"
              aria-label="Время начала (ЧЧ:ММ)"
              placeholder="ЧЧ:ММ"
              data-testid="quick-booking-starts-time-input"
              value={timeDraft}
              onChange={(e) => {
                const raw = e.target.value;
                setTimeDraft(raw);
                const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(raw.trim());
                if (match && datePartRaw) {
                  commitStartsAt(`${datePartRaw}T${match[1]}:${match[2]}`);
                }
              }}
              onBlur={() => {
                const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(timeDraft.trim());
                setTimeDraft(match ? `${match[1]}:${match[2]}` : canonicalTime);
              }}
              className="w-[74px] sm:w-[66px] shrink-0 px-1.5 py-1.5 min-h-[44px] sm:min-h-[36px] sm:h-9 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] text-[var(--ink)] text-xs sm:text-sm font-mono tabular-nums text-center outline-none focus:ring-2 focus:ring-[var(--primary)]"
            />
          </div>
        </div>

        <QuickDurationPresetsRow
          durationMinutes={durationMinutes}
          handleSelectDuration={handleSelectDuration}
        />
      </div>

      <NetworkAvailableSlotsPanel
        durationMinutes={durationMinutes}
        onSelectNetworkSlot={(slot) => {
          setStartsAtLocal(`${slot.localDate}T${slot.localTime.slice(0, 5)}`);
          if (slot.chairId) setChairId(slot.chairId);
          setDoctorUserId(slot.doctorId);
        }}
      />
    </div>
  );
}

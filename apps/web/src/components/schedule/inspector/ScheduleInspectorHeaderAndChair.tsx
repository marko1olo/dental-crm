import React from "react";
import { Clock, X, Armchair, User } from "lucide-react";
import { DenteButton } from "../../ui";
import { formatDoctorShortName } from "../appointmentCardHelpers";

export interface ScheduleInspectorHeaderAndChairProps {
  aStart: string;
  aEnd: string;
  durationMin: number;
  isCito: boolean;
  chairName: string;
  docName: string;
  docTheme?: { badgeClass: string; label: string } | null;
  onDeselect: () => void;
}

export const ScheduleInspectorHeaderAndChair: React.FC<ScheduleInspectorHeaderAndChairProps> = ({
  aStart,
  aEnd,
  durationMin,
  isCito,
  chairName,
  docName,
  docTheme,
  onDeselect,
}) => {
  return (
    <>
      <div className="flex items-center justify-between gap-1 border-b border-[var(--line)] pb-2">
        <div className="flex items-center gap-1.5 flex-wrap min-w-0">
          <span className="font-extrabold text-[13px] text-[var(--ink)] font-mono flex items-center gap-1">
            <Clock size={13} className="text-[var(--info-fg)] shrink-0" aria-hidden="true" />
            <span>{`${aStart} – ${aEnd}`}</span>
          </span>
          <span className="text-[11px] font-medium text-[var(--muted)]">
            {`(${durationMin} мин)`}
          </span>
          {isCito && (
            <span className="inline-flex rounded bg-[var(--paper)] shrink-0">
              <span className="text-[11px] px-1.5 py-0.5 rounded bg-[var(--bad-bg)] text-[var(--bad-fg)] border border-[var(--bad-line)] font-bold">
                Срочно
              </span>
            </span>
          )}
        </div>
        <DenteButton
          type="button"
          variant="ghost"
          size="sm"
          onClick={onDeselect}
          className="text-[var(--ink-muted)] hover:text-[var(--ink)] shrink-0"
          title="Закрыть карточку приёма"
          aria-label="Закрыть инспектор приёма"
          data-testid="schedule-inspector-close-btn"
          leftIcon={<X />}
        />
      </div>

      <div className="p-2 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)]/50 flex flex-col gap-1.5">
        <div className="flex items-start justify-between gap-2 text-[11px]">
          <span className="text-[var(--muted)] flex items-center gap-1 shrink-0 pt-0.5">
            <Armchair size={12} className="text-[var(--primary-text)] shrink-0" aria-hidden="true" />
            <span>Кабинет / Кресло:</span>
          </span>
          <span className="font-bold text-[var(--ink)] text-right leading-snug">{chairName}</span>
        </div>
        <div className="flex items-center justify-between gap-1 text-[11px]">
          <span className="text-[var(--muted)] flex items-center gap-1">
            <User size={12} className="text-[var(--violet-700)] shrink-0" aria-hidden="true" />
            <span>Лечащий врач:</span>
          </span>
          <span className="font-bold text-[var(--ink)] truncate max-w-[170px]" title={docName}>
            {formatDoctorShortName(docName)}
          </span>
        </div>
        {docTheme && (
          <div className="self-end">
            <span className={`text-[11px] px-1.5 py-0.5 rounded border font-bold ${docTheme.badgeClass}`}>
              {docTheme.label}
            </span>
          </div>
        )}
      </div>
    </>
  );
};

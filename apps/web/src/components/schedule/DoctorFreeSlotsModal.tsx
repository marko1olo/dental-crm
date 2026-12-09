import React from "react";
import { Search, X } from "lucide-react";
import type { Dashboard, DoctorFreeSlot } from "@dental/shared";
import { useDoctorFreeSlotsController } from "./doctorFreeSlots/useDoctorFreeSlotsController";
import { DoctorFreeSlotsFilters } from "./doctorFreeSlots/DoctorFreeSlotsFilters";
import { DoctorFreeSlotsResults } from "./doctorFreeSlots/DoctorFreeSlotsResults";

export interface DoctorFreeSlotsModalProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
  readonly dashboard: Dashboard;
  readonly initialDoctorId?: string | null | undefined;
  readonly initialDate?: string | null | undefined;
  readonly initialChairId?: string | null | undefined;
  readonly initialChairName?: string | null | undefined;
  readonly drilldownNonce?: number | undefined;
  readonly onSelectSlot: (slot: DoctorFreeSlot) => void;
}

export const DoctorFreeSlotsModal: React.FC<DoctorFreeSlotsModalProps> = ({
  isOpen,
  onClose,
  dashboard,
  initialDoctorId,
  initialDate,
  initialChairId,
  initialChairName,
  drilldownNonce,
  onSelectSlot,
}) => {
  const ctrl = useDoctorFreeSlotsController({
    dashboard,
    isOpen,
    initialDoctorId,
    initialDate,
    initialChairId,
    initialChairName,
    drilldownNonce,
  });

  if (!isOpen) return null;

  return (
    <div
      className="dente-modal-backdrop fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-4 max-md:items-end max-md:p-0 bg-black/60 backdrop-blur-[2px] select-none"
      data-testid="doctor-free-slots-modal"
      role="dialog"
      aria-modal="true"
      aria-label="Подбор свободных окон расписания"
    >
      <div className="w-full max-w-4xl max-h-[92vh] rounded-2xl max-md:w-full max-md:max-w-full max-md:rounded-t-[24px] max-md:rounded-b-none max-md:max-h-[90dvh] max-md:pb-[env(safe-area-inset-bottom,0px)] bg-[var(--paper,#ffffff)] border border-[var(--line,#e2e8f0)] shadow-2xl flex flex-col overflow-hidden text-[var(--ink,#0f172a)]">
        {/* Mobile swipe drag handle */}
        <div
          aria-hidden="true"
          className="hidden max-md:flex justify-center pt-3 pb-1 shrink-0"
        >
          <div className="w-9 h-1.5 rounded-full bg-[var(--line-strong,var(--line))]" />
        </div>

        {/* Header */}
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 border-b border-[var(--line,#e2e8f0)] bg-[var(--paper-soft,#f8fafc)] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <div className="w-9 h-9 rounded-xl bg-[var(--teal-soft,var(--paper-soft))] text-[var(--teal,var(--brand-primary))] flex items-center justify-center border border-[var(--teal,var(--brand-primary))]/30 shrink-0">
              <Search className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base max-md:text-[15px] font-semibold m-0 leading-snug break-words">
                Умный подбор времени и свободных окон
              </h2>
              <p className="text-xs text-[var(--muted,#64748b)] m-0 mt-0.5 break-words">
                {ctrl.activeRangeLabel} ({ctrl.horizonDays} дн.) • Найдено вариантов: <strong>{ctrl.totalSlotsCount}</strong>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="secondary-button h-8 w-8 min-h-[32px] max-md:w-11 max-md:h-11 max-md:min-w-[44px] max-md:min-h-[44px] !p-0 rounded-lg flex items-center justify-center cursor-pointer shrink-0"
            aria-label="Закрыть окно подбора окон"
            data-testid="btn-close-free-slots-modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable sheet body on mobile; split fixed-filters + scrollable-results on desktop */}
        <div className="flex-1 min-h-0 flex flex-col max-md:overflow-y-auto overflow-hidden">
          <DoctorFreeSlotsFilters ctrl={ctrl} />

          <DoctorFreeSlotsResults
            ctrl={ctrl}
            onSelectSlot={onSelectSlot}
            onClose={onClose}
          />
        </div>

        {/* Summary footer (single [X] in header — no duplicate Close button per Mandate 8d) */}
        <div className="px-4 sm:px-6 py-2.5 border-t border-[var(--line,#e2e8f0)] bg-[var(--paper-soft,#f8fafc)] text-xs text-[var(--muted,#64748b)] shrink-0">
          Врач: <strong>{ctrl.selectedDoctor?.fullName || "Любой врач"}</strong> • Кресло: <strong>{ctrl.selectedChair?.name || "Любое кресло"}</strong> • Длительность: <strong>{ctrl.durationMinutes} мин</strong>
        </div>
      </div>
    </div>
  );
};

export default DoctorFreeSlotsModal;

import React from "react";
import { Settings, UserCheck, UserPlus } from "lucide-react";
import { DEFAULT_SOLO_CHAIR } from "./gridConstants";
import type { QuickAddChairData } from "../QuickAddChairModal";
import type { ScheduleChairItem } from "./scheduleChairHeaderTypes";
import type { ChairDoctorShiftAssignment } from "./gridTypes";

export interface ScheduleChairHeaderTopBarProps {
  chair: ScheduleChairItem;
  chairAccentColor: string;
  chairPalette: { nameRu?: string; bright_code?: string; [key: string]: unknown };
  doctors: Array<{ id: string; fullName: string; role?: string; specialties?: string[] }>;
  hasDoctor: boolean;
  activeHeaderDoctorPopoverChairId: string | null;
  assignment?: ChairDoctorShiftAssignment | undefined;
  setActiveHeaderMaintenanceChairId?: ((id: string | null | ((prev: string | null) => string | null)) => void) | undefined;
  setActiveHeaderDoctorPopoverChairId: (id: string | null) => void;
  onEditChair?: ((chairData: QuickAddChairData) => void) | undefined;
  handleConfirmAssignDoctor?: ((chairId: string, docId: string, shiftPreset: string | unknown) => void) | undefined;
}

export const ScheduleChairHeaderTopBar: React.FC<ScheduleChairHeaderTopBarProps> = (props) => {
  const {
    chair, chairAccentColor, chairPalette, doctors, hasDoctor,
    activeHeaderDoctorPopoverChairId, assignment,
    setActiveHeaderDoctorPopoverChairId, onEditChair, handleConfirmAssignDoctor,
  } = props;

  return (
    <div className="flex items-center justify-between gap-1 w-full min-w-0">
      <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-hidden">
        <div className="w-[4px] h-5 rounded-full shrink-0" style={{ backgroundColor: chairAccentColor }} data-testid={`chair-accent-bar-${chair.id}`} />
        {(() => {
          const rawName = chair.name.replace(/^Кабинет\s*/i, "Кресло ");
          const match = rawName.match(/^(.*?)\s*\((.*?)\)$/);
          const baseTitle = match ? match[1] : rawName;
          const subTitle = match ? match[2] : null;
          return (
            <div className="flex flex-col min-w-0 flex-1 overflow-hidden leading-tight">
              <span className="truncate text-xs sm:text-[13px] font-black text-[var(--ink)] tracking-tight" title={chair.name} data-testid={`chair-title-${chair.id}`}>
                {baseTitle}
              </span>
              {subTitle ? (
                <span className="truncate text-xs text-[var(--muted)] font-medium leading-snug" title={subTitle}>
                  {subTitle}
                </span>
              ) : null}
            </div>
          );
        })()}
        <span className="hidden 2xl:inline text-xs px-1.5 py-0.5 rounded font-medium border shrink-0 leading-snug" data-chair-palette={chairPalette.nameRu}
          style={{ color: chairPalette.bright_code, borderColor: `${chairPalette.bright_code}50`, backgroundColor: "var(--paper)" }}
          title={`Рабочее место: ${chairPalette.nameRu}`} data-testid={`chair-palette-badge-${chair.id}`}>
          {chairPalette.nameRu}
        </span>
      </div>

      <div className="flex items-center gap-1 shrink-0">
        {/* Кнопка быстрого выбора врача (поповер) с тач-таргетом >=44x44px по Apple HIG */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setActiveHeaderDoctorPopoverChairId(
              activeHeaderDoctorPopoverChairId === chair.id ? null : chair.id,
            );
          }}
          className="max-md:min-h-[44px] max-md:min-w-[44px] md:h-7 md:min-h-[28px] md:min-w-[28px] px-2 py-0.5 rounded-lg border border-[var(--line)] bg-[var(--paper)] hover:bg-[var(--paper-soft)] hover:border-[var(--primary)] text-[var(--ink)] flex items-center justify-center gap-1 text-xs font-medium cursor-pointer transition-colors touch-manipulation"
          title={`Быстрый выбор врача для ${chair.name}`}
          aria-label={`Быстрый выбор врача для ${chair.name}`}
          data-testid={`btn-chair-doctor-popover-${chair.id}`}
        >
          <UserPlus size={12} className="text-[var(--primary)] shrink-0" />
          {!hasDoctor && (
            <span
              className="text-xs font-bold text-[var(--primary)] leading-snug"
              data-testid={`chair-grid-unstaffed-badge-${chair.id}`}
            >
              + Врач
            </span>
          )}
        </button>

        {onEditChair && chair.id !== DEFAULT_SOLO_CHAIR.id && (
          <button type="button" onClick={(e) => {
            e.stopPropagation();
            onEditChair({
              id: chair.id,
              name: chair.name,
              roomNumber: chair.roomNumber || chair.room || "",
              branchId: chair.branchId || undefined,
              color: chair.color || "var(--teal, #0d9488)",
              specialization: chair.specialization || undefined,
              isActive: chair.active ?? chair.isActive ?? true,
            });
          }} className="min-h-[28px] min-w-[28px] h-7 w-7 p-0 rounded-lg hover:bg-[var(--line)]/50 text-[var(--muted)] flex items-center justify-center cursor-pointer shrink-0 transition-colors"
          title={`Редактировать параметры кресла «${chair.name}»`} aria-label={`Редактировать параметры кресла ${chair.name}`} data-testid={`btn-edit-chair-${chair.id}`}>
            <Settings size={14} className="opacity-75 hover:opacity-100 shrink-0" />
          </button>
        )}
      </div>
    </div>
  );
};

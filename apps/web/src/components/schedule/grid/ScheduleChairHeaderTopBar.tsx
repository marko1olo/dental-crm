import React from "react";
import { Settings, UserPlus } from "lucide-react";
import { DenteButton } from "../../ui";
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
        <DenteButton
          variant="secondary"
          size="sm"
          onClick={(e) => {
            e.stopPropagation();
            setActiveHeaderDoctorPopoverChairId(
              activeHeaderDoctorPopoverChairId === chair.id ? null : chair.id,
            );
          }}
          className="max-md:min-h-[44px] max-md:min-w-[44px] md:h-7 md:min-h-[28px] px-2 text-[var(--primary)]"
          title={`Быстрый выбор врача для ${chair.name}`}
          aria-label={`Быстрый выбор врача для ${chair.name}`}
          data-testid={`btn-chair-doctor-popover-${chair.id}`}
          leftIcon={<UserPlus />}
        >
          {!hasDoctor ? (
            <span data-testid={`chair-grid-unstaffed-badge-${chair.id}`}>+ Врач</span>
          ) : null}
        </DenteButton>

        {onEditChair && chair.id !== DEFAULT_SOLO_CHAIR.id && (
          <DenteButton
            variant="ghost"
            size="sm"
            onClick={(e) => {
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
            }}
            className="md:h-7 md:w-7 md:min-h-[28px] md:min-w-[28px]"
            title={`Редактировать параметры кресла «${chair.name}»`}
            aria-label={`Редактировать параметры кресла ${chair.name}`}
            data-testid={`btn-edit-chair-${chair.id}`}
            leftIcon={<Settings />}
          />
        )}
      </div>
    </div>
  );
};

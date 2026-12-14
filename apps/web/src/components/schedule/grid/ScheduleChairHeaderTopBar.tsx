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
    <div className="flex items-center justify-between gap-1.5 w-full min-w-0">
      <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-hidden">
        <span
          className="w-2.5 h-2.5 rounded-full shrink-0"
          style={{ backgroundColor: chairAccentColor }}
          data-testid={`chair-accent-bar-${chair.id}`}
          aria-hidden="true"
        />
        {(() => {
          const rawName = chair.name;
          const match = rawName.match(/^(.*?)\s*\((.*?)\)$/);
          const baseTitle = match ? match[1] : rawName;
          const subTitle = match ? match[2] : null;
          return (
            <div className="flex items-baseline gap-1.5 min-w-0 flex-1 overflow-hidden">
              <span className="truncate text-[13px] font-bold text-[var(--ink)] tracking-tight" title={chair.name} data-testid={`chair-title-${chair.id}`}>
                {baseTitle}
              </span>
              {subTitle ? (
                <span className="truncate text-xs text-[var(--muted)] font-normal" title={subTitle}>
                  · {subTitle}
                </span>
              ) : null}
            </div>
          );
        })()}
      </div>

      <div className="flex items-center gap-1 shrink-0">
        <DenteButton
          variant="ghost"
          size="sm"
          onClick={(e) => {
            e.stopPropagation();
            setActiveHeaderDoctorPopoverChairId(
              activeHeaderDoctorPopoverChairId === chair.id ? null : chair.id,
            );
          }}
          className={
            hasDoctor
              ? "max-md:min-h-[44px] max-md:min-w-[44px] md:h-8 md:min-h-[32px] md:min-w-[32px] px-1.5 text-[var(--muted)] hover:text-[var(--primary)]"
              : "sr-only"
          }
          tabIndex={hasDoctor ? 0 : -1}
          aria-hidden={!hasDoctor}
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
            className="md:h-8 md:w-8 md:min-h-[32px] md:min-w-[32px]"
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

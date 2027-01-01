import React from "react";
import { Settings, UserPlus } from "lucide-react";
import { DenteButton } from "../../ui";
import { countLabel } from "../../../lib/russianPlural";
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
  chairLoad?: { readonly appointmentsCount: number; readonly occupancyPercent: number } | null | undefined;
  activeHeaderDoctorPopoverChairId: string | null;
  assignment?: ChairDoctorShiftAssignment | undefined;
  setActiveHeaderMaintenanceChairId?: ((id: string | null | ((prev: string | null) => string | null)) => void) | undefined;
  setActiveHeaderDoctorPopoverChairId: (id: string | null) => void;
  onEditChair?: ((chairData: QuickAddChairData) => void) | undefined;
  handleConfirmAssignDoctor?: ((chairId: string, docId: string, shiftPreset: string | unknown) => void) | undefined;
  inlineLayout?: boolean | undefined;
}

export const ScheduleChairHeaderTopBar: React.FC<ScheduleChairHeaderTopBarProps> = (props) => {
  const {
    chair, chairAccentColor, hasDoctor, chairLoad,
    activeHeaderDoctorPopoverChairId,
    setActiveHeaderDoctorPopoverChairId, onEditChair, inlineLayout = false,
  } = props;

  const rawName = chair.name;
  const match = rawName.match(/^(.*?)\s*\((.*?)\)$/);
  const baseTitle = match ? match[1] : rawName;
  const subTitle = match ? match[2] : null;

  return (
    <div className={inlineLayout ? "flex flex-col gap-0.5 w-full min-w-0 @[560px]:contents" : "flex flex-col gap-0.5 w-full min-w-0"}>
      <div className={inlineLayout ? "flex items-center justify-between gap-2 w-full min-w-0 min-h-[32px] @[560px]:contents" : "flex items-center justify-between gap-2 w-full min-w-0 min-h-[32px]"}>
        <div className={inlineLayout ? "flex items-center gap-2 min-w-0 flex-1 overflow-hidden @[560px]:order-1 @[560px]:flex-none" : "flex items-center gap-2 min-w-0 flex-1 overflow-hidden"}>
          <span
            className="w-2.5 h-2.5 rounded-full shrink-0"
            style={{ backgroundColor: chairAccentColor }}
            data-testid={`chair-accent-bar-${chair.id}`}
            aria-hidden="true"
          />
          <div className="flex items-baseline gap-1.5 min-w-0 overflow-hidden leading-tight">
            <span className="shrink-0 whitespace-nowrap text-[13px] font-semibold text-[var(--ink)] tracking-tight" title={chair.name} data-testid={`chair-title-${chair.id}`}>
              {baseTitle}
            </span>
            {subTitle ? (
              <span className="truncate text-xs text-[var(--ink-muted)] font-normal min-w-0" title={subTitle}>
                · {subTitle}
              </span>
            ) : null}
          </div>
        </div>

        <div className={inlineLayout ? "flex items-center gap-2 shrink-0 @[560px]:order-3 @[560px]:ml-auto" : "flex items-center gap-2 shrink-0"}>
          {chairLoad && chairLoad.appointmentsCount > 0 && (
            <span
              className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium tabular-nums text-[var(--ink-muted)] bg-[var(--paper)] border border-[var(--line)]/70 whitespace-nowrap"
              data-testid={`chair-load-badge-${chair.id}`}
              title={`Загруженность кресла: ${chairLoad.occupancyPercent}%`}
            >
              {`${countLabel(chairLoad.appointmentsCount, "запись", "записи", "записей")} · загрузка ${chairLoad.occupancyPercent}%`}
            </span>
          )}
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
                  ? "max-md:min-h-[44px] max-md:min-w-[44px] max-md:h-11 max-md:w-11 md:h-8 md:w-8 md:min-h-[32px] md:min-w-[32px] md:max-w-[32px] p-0 gap-0 rounded-lg border border-transparent hover:border-[var(--line)] hover:bg-[var(--paper)] text-[var(--ink-muted)] hover:text-[var(--primary-text)]"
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
                className="max-md:min-h-[44px] max-md:min-w-[44px] max-md:h-11 max-md:w-11 md:h-8 md:w-8 md:min-h-[32px] md:min-w-[32px] md:max-w-[32px] p-0 gap-0 rounded-lg border border-transparent hover:border-[var(--line)] hover:bg-[var(--paper)] text-[var(--ink-muted)] hover:text-[var(--ink)]"
                title={`Редактировать параметры кресла «${chair.name}»`}
                aria-label={`Редактировать параметры кресла ${chair.name}`}
                data-testid={`btn-edit-chair-${chair.id}`}
                leftIcon={<Settings />}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

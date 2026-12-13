import React from "react";
import type { Dashboard, DoctorFreeSlot } from "@dental/shared";
import { ResponsiveModalSurface } from "../ui";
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
    <ResponsiveModalSurface
      open={isOpen}
      onClose={onClose}
      title="Подбор времени и свободных окон"
      mobileTitle="Свободные окна"
      subtitle={`${ctrl.activeRangeLabel} (${ctrl.horizonDays} дн.) • Найдено вариантов: ${ctrl.totalSlotsCount}`}
      size="xl"
      mobilePresentation="bottom-sheet"
      testId="doctor-free-slots-modal"
      footer={
        <div className="text-xs text-[var(--ink-muted)] w-full">
          Врач: <strong className="text-[var(--ink)]">{ctrl.selectedDoctor?.fullName || "Любой врач"}</strong> • Кресло:{" "}
          <strong className="text-[var(--ink)]">{ctrl.selectedChair?.name || "Любое кресло"}</strong> • Длительность:{" "}
          <strong className="text-[var(--ink)]">{ctrl.durationMinutes} мин</strong>
        </div>
      }
    >
      <div className="-m-4 sm:-m-5 flex flex-col">
        <DoctorFreeSlotsFilters ctrl={ctrl} />

        <DoctorFreeSlotsResults
          ctrl={ctrl}
          onSelectSlot={onSelectSlot}
          onClose={onClose}
        />
      </div>
    </ResponsiveModalSurface>
  );
};

export default DoctorFreeSlotsModal;

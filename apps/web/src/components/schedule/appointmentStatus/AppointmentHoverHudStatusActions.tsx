import React from "react";
import { CreditCard, Stethoscope } from "lucide-react";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";
import { useAppStore } from "../../../store/appStore";
import { usePatientStore } from "../../../store/patientStore";
import type { AppointmentStatusPopupProps } from "./types";
import { AppointmentHoverHudStatusButtons } from "./AppointmentHoverHudStatusButtons";

export function AppointmentHoverHudStatusActions({
  appointment,
  displayStatus,
  appointmentPatient,
  appointmentPatientName,
  handleQuickStatusChange,
  onCloseHover,
  onOpenVisit,
}: AppointmentStatusPopupProps) {
  return (
    <div className="space-y-2 pt-2 border-t border-[var(--line)]">
      <div className="text-xs font-semibold text-[var(--ink-muted)]">
        Быстрая смена статуса
      </div>
      <AppointmentHoverHudStatusButtons
        appointmentId={appointment.id}
        displayStatus={displayStatus}
        handleQuickStatusChange={handleQuickStatusChange}
        onCloseHover={onCloseHover}
      />

      <div className="grid grid-cols-2 gap-1.5 pt-1.5 border-t border-[var(--line)]">
        <DenteButton
          variant="secondary"
          size="sm"
          clinicalAutonomy
          data-testid="hover-start-visit-btn"
          id={`timeline-hover-start-visit-${appointment.id}`}
          className="border-[var(--primary)]/50 text-[var(--primary-text)] hover:bg-[var(--primary-soft)] font-semibold"
          onClick={(e) => {
            e.stopPropagation();
            onCloseHover();
            void handleQuickStatusChange("in_treatment");
            if (appointmentPatient?.id) {
              usePatientStore.getState().setSelectedPatientId(appointmentPatient.id);
            }
            if (onOpenVisit) {
              onOpenVisit();
            } else {
              useAppStore.getState().setCurrentView("visit");
            }
            showToast(`Приём начат: ${appointmentPatientName} в кресле`, "success");
          }}
          title="Начать приём: перевести в статус «В кресле» и открыть медицинскую карту"
          leftIcon={<Stethoscope />}
        >
          Начать приём
        </DenteButton>

        <DenteButton
          variant="secondary"
          size="sm"
          data-testid="hover-pay-54fz-btn"
          id={`timeline-hover-pay-54fz-${appointment.id}`}
          onClick={(e) => {
            e.stopPropagation();
            onCloseHover();
            if (displayStatus === "in_treatment") {
              void handleQuickStatusChange("completed");
            }
            if (appointmentPatient?.id) {
              usePatientStore.getState().setSelectedPatientId(appointmentPatient.id);
            }
            useAppStore.getState().setCurrentView("finance");
            showToast(`Быстрый расчёт: ${appointmentPatientName}`, "info");
          }}
          title="Быстрый расчёт: перейти к оплате"
          leftIcon={<CreditCard />}
        >
          Быстрый расчёт
        </DenteButton>
      </div>
    </div>
  );
}

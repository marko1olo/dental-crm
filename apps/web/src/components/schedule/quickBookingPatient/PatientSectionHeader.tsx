import type { Dashboard, Patient } from "@dental/shared";
import { FileText, Flame, User } from "lucide-react";
import React from "react";
import type { QuickBookingAppointmentType } from "../patientReliabilityScore";
import { usePatientSectionHeaderActions } from "./usePatientSectionHeaderActions";

export interface PatientSectionHeaderProps {
  showInlineNewPatient: boolean;
  setShowInlineNewPatient: (show: boolean) => void;
  selectedPatient: Patient | null;
  newPatientFullName: string;
  setNewPatientFullName: (name: string) => void;
  newPatientPhone: string;
  setNewPatientPhone: (phone: string) => void;
  newPatientBirthDate: string;
  searchQuery: string;
  setAppointmentType: (t: QuickBookingAppointmentType) => void;
  setReason: (r: string) => void;
  setComment: (c: string) => void;
  setDurationMinutes: (d: number) => void;
  doctors: Array<{ id: string; fullName: string }>;
  doctorUserId: string;
  dashboard?: Dashboard | null | undefined;
  isTechnicalBreak?: boolean | undefined;
}

export function PatientSectionHeader(props: PatientSectionHeaderProps) {
  const { showInlineNewPatient, setShowInlineNewPatient, isTechnicalBreak } = props;
  const { handleCitoClick, handlePrintBlank, handleNewPatientToggle } = usePatientSectionHeaderActions(props);

  return (
    <div className="flex flex-col gap-2 w-full">
      <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-2 w-full">
        <label className="text-xs font-bold text-[var(--muted)] flex items-center gap-1.5 shrink-0">
          <User size={14} className="text-[var(--primary)]" />
          <span>Пациент {isTechnicalBreak ? "(не требуется)" : "*"}</span>
        </label>
        <div
          className="p-1 sm:p-0.5 bg-[var(--paper-soft)] rounded-xl sm:rounded-lg border border-[var(--line)] grid grid-cols-2 sm:inline-flex items-center gap-2 sm:gap-0.5 w-full sm:w-auto shrink-0"
          role="group"
          aria-label="Способ выбора пациента"
        >
          <button
            type="button"
            onClick={() => setShowInlineNewPatient(false)}
            data-testid="appointment-patient-mode-select"
            className={`text-xs px-2.5 min-h-[44px] sm:min-h-[28px] sm:h-7 rounded-lg sm:rounded-md cursor-pointer transition-colors whitespace-nowrap border ${
              !showInlineNewPatient
                ? "bg-[var(--paper)] text-[var(--ink)] font-semibold border-[var(--line)] shadow-xs"
                : "bg-transparent text-[var(--ink-muted)] hover:text-[var(--ink)] font-medium border-transparent"
            }`}
          >
            Из базы
          </button>
          <button
            type="button"
            onClick={() => {
              if (!showInlineNewPatient) {
                handleNewPatientToggle();
              }
            }}
            data-testid="quick-booking-new-patient-toggle"
            data-legacy-testid="appointment-patient-mode-create"
            className={`text-xs px-2.5 min-h-[44px] sm:min-h-[28px] sm:h-7 rounded-lg sm:rounded-md cursor-pointer transition-colors whitespace-nowrap border ${
              showInlineNewPatient
                ? "bg-[var(--paper)] text-[var(--primary)] font-semibold border-[var(--line)] shadow-xs"
                : "bg-transparent text-[var(--ink-muted)] hover:text-[var(--ink)] font-medium border-transparent"
            }`}
          >
            + Новый пациент
          </button>
        </div>
      </div>
      {!showInlineNewPatient && (
        <details className="w-full">
          <summary className="flex items-center gap-1.5 min-h-[44px] sm:min-h-[28px] w-full list-none text-xs font-medium text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer select-none py-1">
            <span aria-hidden="true">▸</span>
            <span>Срочный приём или бланк договора</span>
          </summary>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1.5 w-full">
            <button
              type="button"
              onClick={handleCitoClick}
              className="text-xs font-semibold text-rose-700 dark:text-rose-300 flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] sm:h-9 px-2.5 bg-rose-500/10 hover:bg-rose-500/15 border border-rose-500/25 rounded-lg cursor-pointer transition-colors text-center"
              title="Создать временную карту для пациента с острой болью"
              data-testid="quick-booking-cito-express-btn"
            >
              <Flame size={14} className="shrink-0" />
              <span className="leading-tight">+ Срочный пациент (острая боль)</span>
            </button>
            <button
              type="button"
              onClick={handlePrintBlank}
              className="text-xs font-medium text-[var(--ink)] hover:text-[var(--primary)] flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] sm:h-9 px-2.5 bg-[var(--paper)] hover:bg-[var(--paper-soft)] rounded-lg border border-[var(--line)] cursor-pointer transition-colors text-center"
              title="Распечатать типовой медицинский договор со строками _______ для ручного заполнения"
              data-testid="quick-booking-print-blank-contract-btn"
            >
              <FileText size={13} className="text-[var(--primary)] shrink-0" />
              <span className="leading-tight">Бланк договора (_______)</span>
            </button>
          </div>
        </details>
      )}
    </div>
  );
}

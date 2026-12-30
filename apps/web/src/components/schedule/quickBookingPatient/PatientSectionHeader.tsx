import type { Dashboard, Patient } from "@dental/shared";
import { FileText, Flame, User } from "lucide-react";
import React from "react";
import { useIsMobile } from "../../../hooks/useIsMobile";
import { DenteButton, DenteSegmented } from "../../ui";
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
  const isMobile = useIsMobile();

  return (
    <div className="flex flex-col gap-2 w-full">
      <div className="flex flex-row justify-between items-center gap-2 w-full">
        <div className="flex items-center justify-start gap-2 min-w-0">
          <label className="text-xs font-bold text-[var(--muted)] flex items-center gap-1.5 shrink-0">
            <User size={14} className="text-[var(--primary-text)]" />
            <span>{isTechnicalBreak ? "Пациент (не требуется)" : "Пациент"}</span>
          </label>
          {!showInlineNewPatient && !isMobile && (
            <div className="flex items-center gap-1 shrink-0">
              <DenteButton
                variant="ghost"
                size="sm"
                onClick={handlePrintBlank}
                title="Распечатать типовой медицинский договор со строками для ручного заполнения"
                data-testid="quick-booking-print-blank-contract-btn"
                leftIcon={<FileText />}
                className="text-[var(--ink-muted)] hover:text-[var(--ink)]"
              >
                Бланк договора
              </DenteButton>
              <DenteButton
                variant="destructive-ghost"
                size="sm"
                onClick={handleCitoClick}
                title="Создать временную карту для пациента с острой болью"
                data-testid="quick-booking-cito-express-btn"
                leftIcon={<Flame />}
              >
                Срочно
              </DenteButton>
            </div>
          )}
        </div>
        {isMobile ? (
          <DenteButton
            type="button"
            variant="secondary"
            size="md"
            onClick={() => {
              if (showInlineNewPatient) {
                setShowInlineNewPatient(false);
              } else {
                handleNewPatientToggle();
              }
            }}
            data-testid={showInlineNewPatient ? "appointment-patient-mode-select" : "quick-booking-new-patient-toggle"}
            className="shrink-0 min-h-[44px] h-11 px-3.5 text-sm rounded-xl"
          >
            {showInlineNewPatient ? "Из базы" : "+ Новый"}
          </DenteButton>
        ) : (
          <DenteSegmented<"select" | "create">
            size="sm"
            value={showInlineNewPatient ? "create" : "select"}
            onChange={(mode) => {
              if (mode === "select") {
                setShowInlineNewPatient(false);
              } else if (!showInlineNewPatient) {
                handleNewPatientToggle();
              }
            }}
            ariaLabel="Способ выбора пациента"
            className="shrink-0"
            options={[
              {
                value: "select",
                label: "Из базы",
                testId: "appointment-patient-mode-select",
              },
              {
                value: "create",
                label: "+ Новый пациент",
                testId: "quick-booking-new-patient-toggle",
              },
            ]}
          />
        )}
      </div>
    </div>
  );
}

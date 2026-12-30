import type { Dashboard, Patient } from "@dental/shared";
import { UserPlus } from "lucide-react";
import React from "react";
import type { PotentialDuplicateItem } from "./patientSearchEngine";
import { InlinePatientDuplicatesAlert } from "./quickBookingPatient/InlinePatientDuplicatesAlert";
import { InlinePatientFormInputs } from "./quickBookingPatient/InlinePatientFormInputs";
import { DenteButton } from "../ui";

export interface QuickBookingInlinePatientFormProps {
  dashboard?: Dashboard | null | undefined;
  showInlineNewPatient: boolean;
  setShowInlineNewPatient: (show: boolean) => void;
  newPatientFullName: string;
  setNewPatientFullName: (name: string) => void;
  newPatientPhone: string;
  setNewPatientPhone: (phone: string) => void;
  newPatientBirthDate: string;
  setNewPatientBirthDate: (bd: string) => void;
  isCreatingPatient: boolean;
  handleCreateInlinePatient: (e: React.FormEvent) => Promise<void>;
  newPatientFullNameInputRef: React.RefObject<HTMLInputElement | null>;
  potentialDuplicates: PotentialDuplicateItem[];
  selectPatient: (p: Patient) => void;
  doctorUserId: string;
  doctors: Array<{ id: string; fullName: string }>;
}

export function QuickBookingInlinePatientForm(props: QuickBookingInlinePatientFormProps) {
  const {
    dashboard,
    showInlineNewPatient,
    setShowInlineNewPatient,
    newPatientFullName,
    setNewPatientFullName,
    newPatientPhone,
    setNewPatientPhone,
    newPatientBirthDate,
    setNewPatientBirthDate,
    isCreatingPatient,
    handleCreateInlinePatient,
    newPatientFullNameInputRef,
    potentialDuplicates,
    selectPatient,
    doctorUserId,
    doctors,
  } = props;

  if (!showInlineNewPatient) return null;

  return (
    <form
      onSubmit={handleCreateInlinePatient}
      className="p-4 rounded-xl bg-[var(--paper-soft)] border border-[var(--teal)]/40 space-y-3 mt-2"
      data-testid="quick-booking-inline-patient-form"
      data-legacy-testid="appointment-inline-new-patient-panel"
    >
      <div className="flex justify-between items-center">
        <h4 className="text-xs font-bold text-[var(--teal-text)] flex items-center gap-1.5 m-0">
          <UserPlus size={14} />
          <span>Создание нового пациента</span>
        </h4>
        <DenteButton
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setShowInlineNewPatient(false)}
          className="font-semibold text-[var(--muted)] hover:bg-[var(--paper)] hover:text-[var(--ink)]"
          data-testid="quick-booking-inline-cancel-btn"
          data-legacy-testid="appointment-quick-patient-cancel-btn"
        >
          Отмена
        </DenteButton>
      </div>

      <InlinePatientDuplicatesAlert
        potentialDuplicates={potentialDuplicates}
        selectPatient={selectPatient}
      />

      <InlinePatientFormInputs
        newPatientFullName={newPatientFullName}
        setNewPatientFullName={setNewPatientFullName}
        newPatientPhone={newPatientPhone}
        setNewPatientPhone={setNewPatientPhone}
        newPatientBirthDate={newPatientBirthDate}
        setNewPatientBirthDate={setNewPatientBirthDate}
        newPatientFullNameInputRef={newPatientFullNameInputRef}
        isCreatingPatient={isCreatingPatient}
        doctors={doctors}
        doctorUserId={doctorUserId}
        dashboard={dashboard ?? undefined}
        handleCreateInlinePatient={handleCreateInlinePatient}
      />
    </form>
  );
}

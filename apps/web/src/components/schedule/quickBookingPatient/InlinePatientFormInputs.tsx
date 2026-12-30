import type { Dashboard } from "@dental/shared";
import { Check, FileText } from "lucide-react";
import React from "react";
import { printBlankMedicalContract } from "../../patients/blankContractPrint";
import { DenteButton, DenteDateInput, DenteInput, DenteMaskedInput } from "../../ui";

export interface InlinePatientFormInputsProps {
  newPatientFullName: string;
  setNewPatientFullName: (name: string) => void;
  newPatientPhone: string;
  setNewPatientPhone: (phone: string) => void;
  newPatientBirthDate: string;
  setNewPatientBirthDate: (bd: string) => void;
  newPatientFullNameInputRef: React.RefObject<HTMLInputElement | null>;
  isCreatingPatient: boolean;
  doctors: Array<{ id: string; fullName: string }>;
  doctorUserId: string;
  dashboard?: Dashboard | null | undefined;
  handleCreateInlinePatient?: ((e: React.FormEvent) => Promise<void>) | undefined;
}

export function InlinePatientFormInputs({
  newPatientFullName,
  setNewPatientFullName,
  newPatientPhone,
  setNewPatientPhone,
  newPatientBirthDate,
  setNewPatientBirthDate,
  newPatientFullNameInputRef,
  isCreatingPatient,
  doctors,
  doctorUserId,
  dashboard,
  handleCreateInlinePatient,
}: InlinePatientFormInputsProps) {
  const handlePrintContract = () => {
    void printBlankMedicalContract(
      newPatientFullName.trim()
        ? {
            fullName: newPatientFullName.trim(),
            phone: newPatientPhone.trim() || undefined,
            birthDate: newPatientBirthDate.trim() || undefined,
          }
        : null,
      {
        doctorName: doctors.find((d) => d.id === doctorUserId)?.fullName,
        clinicName: dashboard?.clinicSettings?.profile?.legalName ?? undefined,
      },
    );
  };

  return (
    <>
      <div className="space-y-2">
        <DenteInput
          ref={newPatientFullNameInputRef}
          label="ФИО пациента"
          type="text"
          data-testid="quick-booking-new-patient-name-input"
          data-legacy-testid="appointment-quick-patient-name"
          value={newPatientFullName}
          onChange={(e) => setNewPatientFullName(e.target.value)}
          placeholder="Фамилия Имя Отчество"
        />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div className="min-w-0">
            <DenteMaskedInput
              mask="phone"
              label="Телефон"
              data-testid="quick-booking-new-patient-phone-input"
              data-legacy-testid="appointment-quick-patient-phone"
              value={newPatientPhone}
              onValueChange={(formatted) => setNewPatientPhone(formatted)}
              placeholder="+7 (___) ___-__-__"
            />
          </div>
          <div className="min-w-0">
            <DenteDateInput
              mode="date"
              label="Дата рождения"
              value={newPatientBirthDate}
              onChange={setNewPatientBirthDate}
            />
          </div>
        </div>
      </div>
      <div className="flex flex-col sm:flex-row gap-2">
        <DenteButton
          type="button"
          variant="secondary"
          size="md"
          onClick={handlePrintContract}
          leftIcon={<FileText size={14} className="text-[var(--primary-text)] shrink-0" />}
          className="secondary-button flex-1"
          data-testid="quick-booking-inline-print-contract-btn"
          title="Распечатать типовой медицинский договор для заполнения"
        >
          Бланк договора
        </DenteButton>
        <DenteButton
          type="submit"
          variant="secondary"
          size="md"
          loading={isCreatingPatient}
          leftIcon={<Check size={14} className="shrink-0 text-[var(--primary-text)]" />}
          onClick={(e) => {
            if (handleCreateInlinePatient) {
              void handleCreateInlinePatient(e);
            }
          }}
          data-testid="quick-booking-create-inline-patient-btn"
          data-legacy-testid="appointment-quick-patient-save-btn"
          className="flex-1 border-[var(--primary)]/40 bg-[var(--primary-soft)] text-[var(--primary-text)] font-semibold"
        >
          {isCreatingPatient ? "Создаю пациента…" : "Создать и выбрать"}
        </DenteButton>
      </div>
    </>
  );
}

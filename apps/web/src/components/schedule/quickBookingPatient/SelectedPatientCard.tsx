import type { Patient } from "@dental/shared";
import { AlertCircle, AlertTriangle, Bell, CreditCard } from "lucide-react";
import React, { useMemo } from "react";
import type { PatientReliabilityAssessment } from "../patientReliabilityScore";
import { getPatientAllergyAlert } from "../appointmentCard/patientAlerts";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";
import { copyToClinicClipboard } from "../../ui/CopyableValue";

export interface SelectedPatientCardProps {
  selectedPatient: Patient;
  onClearPatient: () => void;
  patientReliability: PatientReliabilityAssessment | null;
  hasActivePatientVisit: boolean;
  onRemindDebt?: ((patient: Patient, formattedAmount: string) => void) | undefined;
}

export async function triggerPatientDebtReminder(
  patient: Patient,
  formattedAmount: string,
  onRemindDebt?: (patient: Patient, formattedAmount: string) => void,
): Promise<void> {
  if (typeof onRemindDebt === "function") {
    onRemindDebt(patient, formattedAmount);
    return;
  }
  const cleanName = patient.fullName.trim();
  const reminderText = `Здравствуйте${cleanName ? `, ${cleanName}` : ""}! Напоминаем об остатке к оплате: ${formattedAmount}. Уточнить детали или получить ссылку на оплату можно у администратора клиники.`;
  const copied = await copyToClinicClipboard(reminderText);
  if (copied) {
    showToast(`Текст напоминания об оплате (${formattedAmount}) скопирован в буфер обмена`, "success", 4500);
  } else {
    showToast(`Не удалось скопировать текст напоминания (${formattedAmount}). Скопируйте вручную из карты пациента.`, "warning", 4500);
  }
}

export function SelectedPatientCard({
  selectedPatient,
  onClearPatient,
  patientReliability,
  hasActivePatientVisit,
  onRemindDebt,
}: SelectedPatientCardProps) {
  const allergyAlert = useMemo(() => {
    return getPatientAllergyAlert(selectedPatient);
  }, [selectedPatient]);
  const financialBadge = patientReliability?.financialBadge;
  const hasDebt = Boolean(financialBadge?.isDebt);
  const hasDeposit = Boolean(financialBadge && !financialBadge.isDebt && financialBadge.label !== "Баланс: 0 ₽");
  const debtAmount = financialBadge?.formattedAmount ?? "";
  return (
    <div className="p-2.5 rounded-xl bg-[var(--paper)] space-y-1.5" data-testid="selected-patient-card">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <div className="w-9 h-9 rounded-full bg-[var(--primary-soft)] text-[var(--primary-text)] font-bold text-xs flex items-center justify-center border border-[var(--primary)]/30 shrink-0">
            {selectedPatient.fullName.slice(0, 2).toUpperCase()}
          </div>
          <div className="min-w-0">
            <h4 className="text-sm font-bold text-[var(--ink)] m-0 leading-snug whitespace-normal break-words">{selectedPatient.fullName}</h4>
            <div className="text-xs text-[var(--muted)] flex gap-2 mt-0.5 items-center flex-wrap">
              {selectedPatient.phone && <span>{selectedPatient.phone}</span>}
              {selectedPatient.birthDate && (
                <span>
                  д.р.{" "}
                  {/^\d{4}-\d{2}-\d{2}$/.test(selectedPatient.birthDate)
                    ? `${selectedPatient.birthDate.slice(8, 10)}.${selectedPatient.birthDate.slice(5, 7)}.${selectedPatient.birthDate.slice(0, 4)}`
                    : selectedPatient.birthDate}
                </span>
              )}
              {allergyAlert && (
                <span
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300 bg-amber-500/10 px-1.5 py-0.5 rounded-md border border-amber-500/20"
                  data-testid="selected-patient-allergy-alert"
                  title={allergyAlert}
                >
                  <AlertTriangle size={12} className="text-amber-600 dark:text-amber-400 shrink-0" />
                  <span className="truncate max-w-[200px]">{allergyAlert.replace(/^Внимание:\s*/, "")}</span>
                </span>
              )}
            </div>
          </div>
        </div>
        <DenteButton
          type="button"
          variant="secondary"
          size="sm"
          onClick={onClearPatient}
          data-testid="select-appointment-patient"
          title="Выбрать другого пациента"
          aria-label="Сменить пациента"
        >
          Сменить
        </DenteButton>
      </div>

      {patientReliability && (hasDebt || hasDeposit) && financialBadge && (
        <div className="pt-1.5 border-t border-[var(--line)] space-y-1.5" data-testid="patient-reliability-section">
          {hasDeposit && (
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold font-sans tabular-nums border ${financialBadge.badgeClass}`}
                data-testid="patient-financial-badge"
                title={`Баланс пациента: ${financialBadge.label}`}
              >
                <CreditCard size={14} className="shrink-0 opacity-80" />
                <span>{financialBadge.label}</span>
              </div>
            </div>
          )}

          {hasDebt && (
            <div
              className="p-2 rounded-lg bg-[var(--danger-soft)] text-[var(--danger-ink)] text-xs flex items-center justify-between gap-2 flex-wrap"
              data-testid="patient-reliability-debt-alert"
            >
              <div
                className="inline-flex items-center gap-1.5 font-semibold font-sans tabular-nums min-w-0"
                data-testid="patient-financial-badge"
                title="Отрицательный баланс пациента"
              >
                <CreditCard size={14} className="shrink-0 opacity-80" />
                <span>Долг {debtAmount}</span>
              </div>
              <DenteButton
                type="button"
                variant="secondary"
                size="sm"
                leftIcon={<Bell size={13} className="shrink-0" />}
                onClick={() => void triggerPatientDebtReminder(selectedPatient, debtAmount, onRemindDebt)}
                data-testid="btn-remind-patient-debt"
                title="Скопировать текст напоминания об оплате для отправки пациенту"
                className="shrink-0 max-md:min-h-[44px] max-md:h-11 max-md:px-3 max-md:rounded-xl"
              >
                Напомнить об оплате
              </DenteButton>
            </div>
          )}
        </div>
      )}

      {hasActivePatientVisit && (
        <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-900 dark:text-amber-100 text-xs flex items-start gap-2" data-testid="quick-booking-active-visit-warning">
          <div data-testid="appointment-open-visit-warning" className="contents">
            <AlertCircle size={15} className="text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="m-0 font-bold">У пациента сейчас идёт приём в кресле</p>
              <p className="m-0 font-normal text-[11px] text-[var(--muted)]">Новую запись можно создать сразу — текущий приём не мешает.</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

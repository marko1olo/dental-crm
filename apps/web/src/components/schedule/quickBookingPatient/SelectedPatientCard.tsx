import type { Patient } from "@dental/shared";
import { AlertCircle, AlertTriangle, Check, CreditCard, ShieldCheck, Sparkles } from "lucide-react";
import React, { useMemo } from "react";
import type { PatientReliabilityAssessment } from "../patientReliabilityScore";
import { getPatientAllergyAlert } from "../appointmentCard/patientAlerts";

export interface SelectedPatientCardProps {
  selectedPatient: Patient;
  onClearPatient: () => void;
  patientReliability: PatientReliabilityAssessment | null;
  hasActivePatientVisit: boolean;
}

export function SelectedPatientCard({
  selectedPatient,
  onClearPatient,
  patientReliability,
  hasActivePatientVisit,
}: SelectedPatientCardProps) {
  const allergyAlert = useMemo(() => {
    return getPatientAllergyAlert(selectedPatient);
  }, [selectedPatient]);
  return (
    <div className="p-2.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-1.5" data-testid="selected-patient-card">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <div className="w-9 h-9 rounded-full bg-[var(--primary-soft)] text-[var(--primary)] font-bold text-xs flex items-center justify-center border border-[var(--primary)]/30 shrink-0">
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
        <button
          type="button"
          onClick={onClearPatient}
          data-testid="select-appointment-patient"
          className="min-h-[44px] sm:min-h-[32px] sm:h-8 px-2.5 inline-flex items-center justify-center text-xs font-medium text-[var(--ink)] bg-[var(--paper)] border border-[var(--line)] hover:bg-[var(--paper-soft)] rounded-lg transition-colors cursor-pointer shrink-0 whitespace-nowrap"
          title="Выбрать другого пациента"
          aria-label="Сменить пациента"
        >
          Сменить
        </button>
      </div>

      {patientReliability && (
        <div className="pt-1.5 border-t border-[var(--line)] space-y-1.5" data-testid="patient-reliability-section">
          {patientReliability.financialBadge &&
            (patientReliability.financialBadge.isDebt ||
              patientReliability.financialBadge.label !== "Баланс: 0 ₽") && (
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold font-mono border ${patientReliability.financialBadge.badgeClass}`}
                data-testid="patient-financial-badge"
                title={`Баланс пациента: ${patientReliability.financialBadge.label}`}
              >
                <CreditCard size={14} className="shrink-0 opacity-80" />
                <span>{patientReliability.financialBadge.label}</span>
              </div>
            </div>
          )}

          {patientReliability.financialBadge?.isDebt && (
            <div className="p-2 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-800 dark:text-rose-200 text-xs flex items-center justify-between gap-2" data-testid="patient-reliability-debt-alert">
              <span className="font-semibold">Финансовый долг: {patientReliability.financialBadge.formattedAmount}</span>
              <span className="text-[11px] text-rose-700 dark:text-rose-300">Напомнить об оплате</span>
            </div>
          )}
        </div>
      )}

      {hasActivePatientVisit && (
        <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-900 dark:text-amber-100 text-xs flex items-start gap-2" data-testid="quick-booking-active-visit-warning">
          <div data-testid="appointment-open-visit-warning" className="contents">
            <AlertCircle size={15} className="text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="m-0 font-bold">По пациенту сейчас идет активный приём в кресле (активный визит не блокирует новую карту)</p>
              <p className="m-0 font-normal text-[11px] text-[var(--muted)]">(Запись на следующий приём не блокируется, врач или администратор может сразу забронировать слот)</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

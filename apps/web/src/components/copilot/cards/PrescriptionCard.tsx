import React, { useState, useCallback } from "react";
import { CheckCircle2, PenTool, Pill, Printer } from "lucide-react";
import type { PrescriptionCardProps, PrescriptionData } from "./types";
import { PrescriptionUkepStamp } from "./PrescriptionUkepStamp";
import { DenteButton } from "../../ui/index.js";
import { showToast, type ToastType } from "../../GlobalToast";

export const UKEP_CERT_REQUIRED_MESSAGE =
  "Подписание доступно после подключения сертификата.";

export function isPrescriptionUkepSigned(prescription: PrescriptionData): boolean {
  const certificate = prescription.ukepCertificate?.trim() ?? "";
  const signedAt = prescription.ukepSignedAt?.trim() ?? "";
  return Boolean(prescription.isSignedUkep && certificate.length > 0 && signedAt.length > 0);
}

export interface PrescriptionSignRequestResult {
  dispatched: boolean;
  notice: string | null;
}

export function requestPrescriptionUkepSign(
  prescription: PrescriptionData,
  onSignUkep: ((prescription: PrescriptionData) => void) | undefined,
  notify: (text: string, type: ToastType) => void = showToast,
): PrescriptionSignRequestResult {
  if (isPrescriptionUkepSigned(prescription)) {
    const notice = "Документ уже подписан электронной подписью.";
    notify(notice, "info");
    return { dispatched: false, notice };
  }
  if (!onSignUkep) {
    notify(UKEP_CERT_REQUIRED_MESSAGE, "info");
    return { dispatched: false, notice: UKEP_CERT_REQUIRED_MESSAGE };
  }
  onSignUkep(prescription);
  return { dispatched: true, notice: null };
}

export const PrescriptionCard: React.FC<PrescriptionCardProps> = ({
  prescription,
  onPrint,
  onSignUkep,
}) => {
  const isVerifiedDigitalSignature = isPrescriptionUkepSigned(prescription);
  const [signNotice, setSignNotice] = useState<string | null>(null);

  const handlePrint = useCallback(() => {
    if (onPrint) onPrint(prescription);
    else if (typeof window !== "undefined") window.print();
  }, [onPrint, prescription]);

  const handleSign = useCallback(() => {
    const result = requestPrescriptionUkepSign(prescription, onSignUkep);
    setSignNotice(result.notice);
  }, [onSignUkep, prescription]);

  const series = prescription.series?.trim() ?? "";
  const number = prescription.number?.trim() ?? "";
  const blankNumberLabel =
    series && number
      ? `${series} № ${number}`
      : number
        ? `№ ${number}`
        : series
          ? series
          : "Бланк без номера";
  const validityText = prescription.isChronicallyIll
    ? "Действителен 1 год (при хроническом заболевании)"
    : `Срок действия: ${prescription.validityDays || 60} дней`;

  return (
    <div className="copilot-gen-card copilot-prescription-card" data-testid="copilot-prescription-card">
      <div className="copilot-rx-header">
        <div className="copilot-rx-title-box">
          <h4 className="copilot-rx-title">
            <Pill size={16} className="text-[var(--teal-text)]" />
            <span>Рецептурный бланк</span>
          </h4>
        </div>
        <div className="flex flex-col items-end gap-1">
          <span className="copilot-rx-series-badge">{blankNumberLabel}</span>
          <span className="text-[10px] font-semibold text-[var(--muted)]">{validityText}</span>
        </div>
      </div>

      <div className="copilot-rx-meta-grid">
        <div className="copilot-rx-meta-col">
          <span className="copilot-rx-meta-label">Пациент</span>
          <span className="copilot-rx-meta-val">{prescription.patientName.trim() || "—"}</span>
          {prescription.patientBirthDate && <span className="text-[11px] text-[var(--muted)]">Дата рожд.: {prescription.patientBirthDate}</span>}
        </div>
        <div className="copilot-rx-meta-col">
          <span className="copilot-rx-meta-label">Врач</span>
          <span className="copilot-rx-meta-val">{prescription.doctorName.trim() || "—"}</span>
          {prescription.doctorSpecialty && <span className="text-[11px] text-[var(--muted)]">{prescription.doctorSpecialty}</span>}
        </div>
      </div>

      {Boolean(prescription.diagnosisIcd10 || prescription.diagnosisName) && (
        <div className="text-xs text-[var(--ink)] bg-[var(--paper-soft)] p-2 rounded border border-[var(--line)]">
          <strong>Диагноз:</strong> {prescription.diagnosisIcd10} {prescription.diagnosisName ? `(${prescription.diagnosisName})` : ""}
        </div>
      )}

      <div className="copilot-rx-drug-list">
        {prescription.drugs.map((drug, idx) => (
          <div key={drug.id || idx} className="copilot-rx-drug-item">
            <div className="copilot-rx-latin-line">
              {`Rp.: ${drug.latinName || drug.mnn}${drug.dosage ? ` ${drug.dosage}` : " — Уточните дозировку"}`.trim()}
            </div>
            <div className="copilot-rx-signa-line">
              <strong>D.t.d.</strong> {drug.quantity ? `N ${drug.quantity}` : "Уточните количество"} • <strong>D.S.</strong> {drug.signa || "Уточните схему приёма"}
            </div>
            {drug.tradeName && (
              <div className="text-xs text-[var(--muted)] mt-0.5">
                Торговое наименование: {drug.tradeName}{drug.dosageForm ? ` (${drug.dosageForm})` : ""}
              </div>
            )}
          </div>
        ))}
      </div>

      <PrescriptionUkepStamp isSigned={isVerifiedDigitalSignature} prescription={prescription} />

      <div className="copilot-rx-actions">
        <DenteButton
          type="button"
          variant="secondary"
          size="md"
          onClick={handlePrint}
          className="copilot-rx-print-btn"
          title="Распечатать официальный рецептурный бланк"
          leftIcon={<Printer size={15} />}
        >
          Печать рецепта
        </DenteButton>

        <DenteButton
          type="button"
          variant="primary"
          size="md"
          onClick={handleSign}
          className="copilot-rx-sign-btn"
          data-testid="copilot-rx-sign-btn"
          title="Подписать рецепт усиленной квалифицированной электронной подписью"
          leftIcon={isVerifiedDigitalSignature ? <CheckCircle2 size={15} /> : <PenTool size={15} />}
        >
          {isVerifiedDigitalSignature ? "Подписано УКЭП" : "Подписать УКЭП"}
        </DenteButton>
      </div>
      {signNotice && (
        <p
          className="text-xs text-[var(--muted)] mt-2"
          role="status"
          data-testid="copilot-rx-sign-notice"
        >
          {signNotice}
        </p>
      )}
    </div>
  );
};

export const Prescription107Card = PrescriptionCard;

import React from 'react';
import { AlertCircle, FileSignature } from 'lucide-react';
import type { PrescriptionData } from './types';

export interface PrescriptionUkepStampProps {
  isSigned: boolean;
  prescription: PrescriptionData;
}
export type Prescription107UkepStampProps = PrescriptionUkepStampProps;

export const PrescriptionUkepStamp: React.FC<PrescriptionUkepStampProps> = ({
  isSigned,
  prescription,
}) => {
  const certificate = prescription.ukepCertificate?.trim() ?? '';
  const signedAt = prescription.ukepSignedAt?.trim() ?? '';
  const hasRealSignature = isSigned && certificate.length > 0 && signedAt.length > 0;

  if (hasRealSignature) {
    return (
      <div className="copilot-rx-ukep-stamp signed">
        <FileSignature size={18} className="text-[var(--teal-text)] flex-shrink-0" />
        <div style={{ minWidth: 0 }}>
          <div className="font-semibold text-xs tracking-wider text-[var(--primary-text)]">
            Электронный документ подписан УКЭП
          </div>
          <div className="text-[11px] text-[var(--ink)] mt-0.5">
            Сертификат: <code className="font-mono">{certificate}</code>
          </div>
          <div className="text-[10px] text-[var(--muted)]">
            Владелец: {prescription.doctorName} • {signedAt}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="copilot-rx-ukep-stamp">
      <AlertCircle size={15} className="text-[var(--amber)] flex-shrink-0" />
      <span>Не подписано электронной подписью. Черновик рецепта.</span>
    </div>
  );
};

export const Prescription107UkepStamp = PrescriptionUkepStamp;

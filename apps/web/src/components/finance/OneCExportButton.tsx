import React, { useEffect, useRef, useState } from 'react';
import { FileCode2, Check } from 'lucide-react';
import {
  DEFAULT_CLINIC_TIMEZONE,
  getClinicTodayYmd,
  isValidIanaTimeZone,
} from '@dental/shared/time/clinicTime';
import {
  generateOneCEnterpriseXml,
  generateUuidV7,
  type OneCDocumentType,
} from '@dental/shared';
import { showToast } from '../GlobalToast';
import { DenteButton } from '../ui';
import { OverlayLoadingFallback } from '../../app/orchestratorModules/OverlayLoadingFallback';
import { buildOneCExportParams } from './one-c/buildOneCExportParams';

const Billing1CExportModal = React.lazy(() =>
  import('./Billing1CExportModal').then((m) => ({ default: m.Billing1CExportModal }))
);

export interface OneCExportItem {
  id?: string | undefined;
  code804n?: string | undefined;
  name: string;
  toothNumber?: number | undefined;
  quantity?: number | undefined;
  priceRub: number;
  discountRub?: number | undefined;
}

export interface OneCExportButtonProps {
  actNumber: string;
  documentDate?: string | undefined;
  docType?: OneCDocumentType | undefined;
  patientName?: string | undefined;
  patientId?: string | undefined;
  patientPhone?: string | undefined;
  patientAddress?: string | undefined;
  doctorName?: string | undefined;
  clinicId?: string | undefined;
  clinicName?: string | undefined;
  clinicInn?: string | undefined;
  clinicKpp?: string | undefined;
  clinicAddress?: string | undefined;
  clinicPhone?: string | undefined;
  clinicTimezone?: string | null | undefined;
  items: readonly OneCExportItem[];
  totalRub: number;
  contractNumber?: string | undefined;
  contractDate?: string | undefined;
  className?: string | undefined;
  label?: string | undefined;
  variant?: 'primary' | 'secondary' | 'outline' | 'compact' | undefined;
}

function triggerXmlDownload(xmlContent: string, filename: string) {
  const blob = new Blob([xmlContent], { type: 'application/xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export const OneCExportButton: React.FC<OneCExportButtonProps> = ({
  actNumber,
  documentDate,
  docType = 'act',
  patientName = '',
  patientId = '',
  patientPhone = '',
  patientAddress = '',
  doctorName = '',
  clinicId = '',
  clinicName = '',
  clinicInn = '',
  clinicKpp = '',
  clinicAddress = '',
  clinicPhone = '',
  clinicTimezone,
  items,
  totalRub,
  contractNumber = '',
  contractDate,
  className = '',
  label = 'Экспорт в 1С (XML)',
  variant = 'secondary',
}) => {
  const [isExporting, setIsExporting] = useState(false);
  const [isExported, setIsExported] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const exportedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (exportedTimerRef.current !== null) {
        clearTimeout(exportedTimerRef.current);
        exportedTimerRef.current = null;
      }
    };
  }, []);

  const handleExport = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (e.shiftKey) {
      setIsModalOpen(true);
      return;
    }
    if (items.length === 0) {
      showToast('Нет позиций для выгрузки в 1С', 'warning');
      return;
    }
    const normalizedPatientId = patientId.trim();
    if (!normalizedPatientId) {
      showToast('Не указан идентификатор пациента для выгрузки в 1С', 'warning');
      return;
    }
    if (!clinicName.trim()) {
      showToast('Укажите название клиники в настройках перед выгрузкой в 1С', 'warning');
      return;
    }

    setIsExporting(true);
    try {
      const tz = typeof clinicTimezone === 'string' && clinicTimezone.trim() && isValidIanaTimeZone(clinicTimezone.trim())
        ? clinicTimezone.trim()
        : DEFAULT_CLINIC_TIMEZONE;
      const todayIso = getClinicTodayYmd(tz, new Date());
      const effectiveDate = documentDate || todayIso;
      const exportId = generateUuidV7();

      const exportParams = buildOneCExportParams({
        actNumber,
        docDate: effectiveDate,
        docType,
        clinicId,
        clinicName,
        clinicInn,
        clinicKpp,
        clinicAddress,
        clinicPhone,
        exportId,
        patientId: normalizedPatientId,
        patientName,
        patientPhone,
        patientAddress,
        items,
        calculatedTotalRub: totalRub,
        selectedContract: contractNumber,
        selectedContractDate: contractDate,
        customDoctorName: doctorName,
      });

      const xml = generateOneCEnterpriseXml(exportParams);
      const filename = `1C_Export_${actNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}_${effectiveDate}.xml`;
      triggerXmlDownload(xml, filename);

      setIsExported(true);
      showToast(`Файл выгрузки 1С (${filename}) готов и скачан`, 'success', 5000);
      if (exportedTimerRef.current !== null) {
        clearTimeout(exportedTimerRef.current);
      }
      exportedTimerRef.current = setTimeout(() => {
        exportedTimerRef.current = null;
        setIsExported(false);
      }, 4000);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Проверьте данные акта и повторите выгрузку';
      showToast(`Ошибка формирования XML для 1С: ${msg}`, 'error');
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <>
      <DenteButton
        type="button"
        variant={variant === 'primary' ? 'primary' : variant === 'compact' ? 'secondary' : 'secondary'}
        size={variant === 'compact' ? 'sm' : 'md'}
        onClick={(e) => {
          if (!isExporting) void handleExport(e);
        }}
        aria-busy={isExporting}
        title="Сформировать и скачать официальный файл выгрузки в 1С:Бухгалтерия 8.3 и УТ (CommerceML 2.09) (Shift+Click: расширенная студия 1С)"
        data-testid="1c-export-xml-button"
        leftIcon={
          isExported
            ? <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
            : <FileCode2 className="w-4 h-4 shrink-0" aria-hidden="true" />
        }
        className={`gap-1.5 ${className}`.trim()}
      >
        <span className="whitespace-nowrap">{isExported ? '1C XML скачан' : label}</span>
      </DenteButton>

      {isModalOpen && (
        <React.Suspense fallback={<OverlayLoadingFallback label="Открытие выгрузки в 1С…" />}>
          <Billing1CExportModal
            isOpen={isModalOpen}
            onClose={() => setIsModalOpen(false)}
            actNumber={actNumber}
            contractNumber={contractNumber}
            contractDate={contractDate}
            doctorName={doctorName}
            patientName={patientName}
            patientId={patientId}
            patientPhone={patientPhone}
            patientAddress={patientAddress}
            clinicName={clinicName}
            clinicInn={clinicInn}
            clinicKpp={clinicKpp}
            clinicId={clinicId}
            clinicAddress={clinicAddress}
            clinicPhone={clinicPhone}
            items={items}
            totalRub={totalRub}
          />
        </React.Suspense>
      )}
    </>
  );
};

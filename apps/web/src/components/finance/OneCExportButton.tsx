import React, { useState } from 'react';
import { FileCode2, Check } from 'lucide-react';
import { type OneCDocumentType } from '@dental/shared';
import { readApiErrorMessage } from '../../lib/apiResponseHandler';
import { denteClinicalReadHeaders } from '../../lib/denteRequestHeaders';
import { showToast } from '../GlobalToast';
import { DenteButton } from '../ui';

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
  clinicName?: string | undefined;
  clinicInn?: string | undefined;
  clinicKpp?: string | undefined;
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
  docType,
  patientName,
  patientId,
  patientPhone,
  patientAddress,
  doctorName,
  clinicName,
  clinicInn,
  clinicKpp,
  items,
  totalRub,
  contractNumber,
  contractDate,
  className = '',
  label = 'Экспорт в 1С (XML)',
  variant = 'secondary',
}) => {
  const [isExporting, setIsExporting] = useState(false);
  const [isExported, setIsExported] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);

  // Единственный SSOT-контур — серверный экспорт CommerceML из PostgreSQL:
  // реквизиты клиники, номенклатура и суммы собираются на сервере из боевых
  // данных. Клиентская генерация XML с подставными реквизитами снесена
  // (Потемкинская деревня недопустима в бухгалтерском документе).
  const handleExport = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (e.shiftKey) {
      setIsModalOpen(true);
      return;
    }
    if (items.length === 0) {
      showToast('Нет позиций для выгрузки в 1С', 'warning');
      return;
    }

    setIsExporting(true);
    try {
      const todayIso = new Date().toISOString().slice(0, 10);
      const effectiveDate = documentDate || todayIso;
      const url = `/api/v1/integrations/1c/commerceml/export?startDateIso=${encodeURIComponent(effectiveDate)}&endDateIso=${encodeURIComponent(effectiveDate)}&format=xml`;
      const res = await fetch(url, {
        headers: denteClinicalReadHeaders(),
        cache: 'no-store',
      });
      if (!res.ok) {
        const msg = await readApiErrorMessage(res, `Сервер не сформировал выгрузку 1С (HTTP ${res.status})`);
        showToast(msg, 'error');
        return;
      }
      const xml = await res.text();
      if (!xml || !xml.trim()) {
        showToast('Сервер вернул пустой файл выгрузки 1С за выбранную дату', 'error');
        return;
      }
      const filename = `1C_Export_${actNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}_${effectiveDate}.xml`;
      triggerXmlDownload(xml, filename);

      setIsExported(true);
      showToast(`Файл выгрузки 1С:Предприятие (${filename}) сформирован на сервере и скачан`, 'success', 5000);
      setTimeout(() => setIsExported(false), 4000);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Неизвестная ошибка';
      showToast(`Ошибка выгрузки в 1С: ${msg}`, 'error');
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
        <span className="whitespace-nowrap">{isExported ? '1C XML Скачан' : label}</span>
      </DenteButton>

      {isModalOpen && (
        <React.Suspense fallback={null}>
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
            items={items}
            totalRub={totalRub}
          />
        </React.Suspense>
      )}
    </>
  );
};

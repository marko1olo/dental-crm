import React from 'react';
import { isPlainRecord } from '../../../utils/typeGuards';
import type { PrescriptionData } from '../cards/types';
import { PrescriptionCard } from '../cards/PrescriptionCard';

type Obj = Record<string, unknown>;

export function renderPrescriptionSection(tool: string, obj: Obj): React.ReactNode | null {
  const isRx =
    tool.includes('prescription') ||
    tool.includes('107') ||
    tool.includes('recipe') ||
    tool.includes('create_prescription_107') ||
    obj.prescription !== undefined ||
    obj.form107 !== undefined ||
    (Array.isArray(obj.drugs) && obj.drugs.length > 0 && isPlainRecord(obj.drugs[0]) && ('latinName' in obj.drugs[0] || 'signa' in obj.drugs[0])) ||
    (Array.isArray(obj.items) && obj.items.length > 0 && isPlainRecord(obj.items[0]) && ('latinName' in obj.items[0] || 'signaRussian' in obj.items[0]));

  if (!isRx) return null;

  const rawRx: Record<string, unknown> = isPlainRecord(obj.prescription)
    ? obj.prescription
    : isPlainRecord(obj.form107)
      ? obj.form107
      : obj;
  const rawDrugs = Array.isArray(rawRx.drugs)
    ? rawRx.drugs
    : Array.isArray(rawRx.items)
    ? rawRx.items
    : [];

  const drugsList: PrescriptionData['drugs'] = rawDrugs.map((d: unknown, i: number) => {
    const dObj: Record<string, unknown> = isPlainRecord(d) ? d : {};
    const mnn = typeof dObj.mnn === 'string' && dObj.mnn.trim()
      ? dObj.mnn.trim()
      : typeof dObj.nameRu === 'string' && dObj.nameRu.trim()
        ? dObj.nameRu.trim()
        : typeof dObj.tradeName === 'string' && dObj.tradeName.trim()
          ? dObj.tradeName.trim()
          : '';
    const latinName = typeof dObj.latinName === 'string' && dObj.latinName.trim()
      ? dObj.latinName.trim()
      : typeof dObj.nameLatin === 'string' && dObj.nameLatin.trim()
        ? dObj.nameLatin.trim()
        : typeof dObj.dispenseLatin === 'string' && dObj.dispenseLatin.trim()
          ? dObj.dispenseLatin.trim()
          : mnn;
    const dosageForm = typeof dObj.dosageForm === 'string' && dObj.dosageForm.trim()
      ? dObj.dosageForm.trim()
      : typeof dObj.form === 'string' && dObj.form.trim()
        ? dObj.form.trim()
        : '';
    const dosage = typeof dObj.dosage === 'string' && dObj.dosage.trim()
      ? dObj.dosage.trim()
      : '';
    const quantityRaw = dObj.quantity ?? dObj.packageCount;
    const quantity = typeof quantityRaw === 'string'
      ? quantityRaw.trim()
      : typeof quantityRaw === 'number' && Number.isFinite(quantityRaw)
        ? String(quantityRaw)
        : '';
    const signa = typeof dObj.signa === 'string' && dObj.signa.trim()
      ? dObj.signa.trim()
      : typeof dObj.signaRussian === 'string' && dObj.signaRussian.trim()
        ? dObj.signaRussian.trim()
        : '';
    return {
      id: typeof dObj.id === 'string' && dObj.id.trim() ? dObj.id.trim() : `drug_${i + 1}`,
      mnn: mnn || 'Укажите препарат',
      tradeName: typeof dObj.tradeName === 'string' && dObj.tradeName.trim() ? dObj.tradeName.trim() : undefined,
      latinName: latinName || 'Укажите наименование',
      dosageForm,
      dosage,
      quantity,
      signa,
      icd10: typeof dObj.icd10 === 'string' ? dObj.icd10 : undefined,
    };
  });

  const rxData: PrescriptionData = {
    id: typeof rawRx.id === 'string' ? rawRx.id : undefined,
    series:
      typeof rawRx.series === 'string' && rawRx.series.trim()
        ? rawRx.series.trim()
        : typeof rawRx.prescriptionSeriesNumber === 'string' && rawRx.prescriptionSeriesNumber.trim()
          ? rawRx.prescriptionSeriesNumber.trim()
          : undefined,
    number: typeof rawRx.number === 'string' && rawRx.number.trim() ? rawRx.number.trim() : undefined,
    issueDate: String(rawRx.issueDate || rawRx.prescriptionDate || new Date().toLocaleDateString('ru-RU')),
    validityDays:
      typeof rawRx.validityDays === 'number' || typeof rawRx.validityDays === 'string'
        ? rawRx.validityDays
        : 60,
    patientName: String(rawRx.patientName || rawRx.patientFullName || '').trim(),
    patientBirthDate: typeof rawRx.patientBirthDate === 'string' ? rawRx.patientBirthDate : undefined,
    patientAgeYears: typeof rawRx.patientAgeYears === 'number' ? rawRx.patientAgeYears : undefined,
    patientAddress: typeof rawRx.patientAddress === 'string' ? rawRx.patientAddress : undefined,
    doctorName: String(rawRx.doctorName || rawRx.doctorFullName || '').trim(),
    doctorSpecialty: typeof rawRx.doctorSpecialty === 'string' && rawRx.doctorSpecialty.trim() ? rawRx.doctorSpecialty.trim() : undefined,
    clinicName: typeof rawRx.clinicName === 'string' ? rawRx.clinicName : typeof rawRx.clinicLegalName === 'string' ? rawRx.clinicLegalName : undefined,
    clinicOgrn: typeof rawRx.clinicOgrn === 'string' ? rawRx.clinicOgrn : undefined,
    clinicAddress: typeof rawRx.clinicAddress === 'string' ? rawRx.clinicAddress : undefined,
    diagnosisIcd10: typeof rawRx.diagnosisIcd10 === 'string' ? rawRx.diagnosisIcd10 : undefined,
    diagnosisName: typeof rawRx.diagnosisName === 'string' ? rawRx.diagnosisName : undefined,
    drugs: drugsList,
    isChronicallyIll: Boolean(rawRx.isChronicallyIll || rawRx.isChronicSpecialCare),
    isSignedUkep: Boolean(rawRx.isSignedUkep),
    ukepCertificate: typeof rawRx.ukepCertificate === 'string' ? rawRx.ukepCertificate : undefined,
    ukepSignedAt: typeof rawRx.ukepSignedAt === 'string' ? rawRx.ukepSignedAt : undefined,
  };

  return <PrescriptionCard prescription={rxData} />;
}

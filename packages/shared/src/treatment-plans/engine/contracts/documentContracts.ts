/**
 * documentContracts.ts — Реквизиты клиники, договоры и документы планов лечения.
 */

import type { Kopecks } from "../../../money.js";
import type { PlanTierKey } from "./stageTierContracts.js";
import type { TreatmentPlanItemInput, TreatmentPlanStageSummary, TreatmentPlanTierEstimate } from "./itemContracts.js";

export interface ClinicLegalRequisites {
	readonly clinicFullName: string;
	readonly clinicBrandName: string;
	readonly clinicAddress: string;
	readonly clinicPhone: string;
	readonly clinicEmail?: string;
	readonly clinicInn: string;
	readonly clinicKpp?: string;
	readonly clinicOgrn: string;
	readonly medicalLicenseNumber: string;
	readonly medicalLicenseDate: string;
	readonly medicalLicenseIssuer: string;
	readonly chiefDoctorFullName?: string;
}

export const DEFAULT_CLINIC_LEGAL_REQUISITES: ClinicLegalRequisites = {
	clinicFullName: "",
	clinicBrandName: "",
	clinicAddress: "",
	clinicPhone: "",
	clinicEmail: "",
	clinicInn: "",
	clinicKpp: "",
	clinicOgrn: "",
	medicalLicenseNumber: "",
	medicalLicenseDate: "",
	medicalLicenseIssuer: "",
	chiefDoctorFullName: "",
};

export interface MultiOptionTreatmentPlanInput {
	readonly planId?: string;
	readonly planNumber?: string;
	readonly clinicId?: string;
	readonly patientId: string;
	readonly patientFullName: string;
	readonly patientBirthDate?: string;
	readonly patientPhone?: string;
	readonly patientPassport?: string;
	readonly doctorFullName: string;
	readonly doctorSpecialty?: string;
	readonly clinicalDiagnosisRu: string;
	readonly createdAtIso?: string;
	readonly validUntilIso?: string;
	readonly clinicRequisites?: Partial<ClinicLegalRequisites>;
	readonly items: readonly TreatmentPlanItemInput[];
	readonly globalDiscountPercent?: number;
	readonly selectedTierKey?: PlanTierKey;
}

export interface MultiOptionTreatmentPlan {
	readonly planId: string;
	readonly planNumber: string;
	readonly clinicId: string;
	readonly patientId: string;
	readonly patientFullName: string;
	readonly patientBirthDate: string;
	readonly patientPhone: string;
	readonly patientPassport: string;
	readonly doctorFullName: string;
	readonly doctorSpecialty: string;
	readonly clinicalDiagnosisRu: string;
	readonly createdAtIso: string;
	readonly validUntilIso: string;
	readonly clinicRequisites: ClinicLegalRequisites;
	readonly tiers: Record<PlanTierKey, TreatmentPlanTierEstimate>;
	readonly availableTierKeys: readonly PlanTierKey[];
	readonly selectedTierKey: PlanTierKey;
	readonly selectedTier: TreatmentPlanTierEstimate;
	readonly isPennyExact: boolean;
}

export interface TreatmentPlanAppendix1DocumentData {
	readonly planNumber: string;
	readonly contractNumber: string;
	readonly documentDateRu: string;
	readonly clinicFullName: string;
	readonly clinicInn: string;
	readonly clinicOgrn: string;
	readonly clinicAddress: string;
	readonly clinicLicense: string;
	readonly patientFullName: string;
	readonly patientBirthDate: string;
	readonly patientPhone: string;
	readonly doctorFullName: string;
	readonly doctorSpecialty: string;
	readonly clinicalDiagnosisRu: string;
	readonly selectedTierNameRu: string;
	readonly selectedTierBadgeRu: string;
	readonly stages: readonly TreatmentPlanStageSummary[];
	readonly totalGrossCostRu: string;
	readonly totalDiscountRu: string;
	readonly totalLaborCostRu: string;
	readonly totalMaterialsCostRu: string;
	readonly totalCostKopecks: Kopecks;
	readonly totalCostRu: string;
	readonly totalCostInWordsRu: string;
	readonly warrantyPeriodRu: string;
	readonly ndflRefundRu: string;
	readonly installment12Ru: string;
	readonly termsAndConditionsAccepted: boolean;
}

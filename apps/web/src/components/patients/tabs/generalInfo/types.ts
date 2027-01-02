import type {
	RepresentativeRelationshipType,
	RepresentativeRelationshipMeta,
} from "@dental/shared";
import type { PatientClinicalSafetyProfile } from "../../safetyMath";

export type {
	RepresentativeRelationshipType,
	RepresentativeRelationshipMeta,
};

export type IdentityDocType =
	| "passport_rf"
	| "birth_certificate"
	| "military_id"
	| "foreign_passport"
	| "residence_permit"
	| "temporary_id"
	| "other";

export interface PatientVisitHistoryItem {
	id: string;
	date: string;
	time?: string;
	doctorName: string;
	specialty: string;
	status: "completed" | "scheduled" | "cancelled" | "in_progress";
	services: string;
	amountRub: number;
	toothNumber?: string;
}

export interface PatientGeneralInfo {
	id?: string | null | undefined;
	fullName?: string | null | undefined;
	cardNumber?: string | null | undefined;
	medicalCardNumber?: string | null | undefined;
	phone?: string | null | undefined;
	email?: string | null | undefined;
	birthDate?: string | null | undefined;
	gender?: "male" | "female" | "other" | string | null | undefined;
	address?: string | null | undefined;
	snils?: string | null | undefined;
	inn?: string | null | undefined;
	taxpayerInn?: string | null | undefined;
	omsPolicyNumber?: string | null | undefined;
	notes?: string | null | undefined;
	acquisitionSource?: string | null | undefined;
	createdAt?: string | null | undefined;
	updatedAt?: string | null | undefined;

	// 1. Паспортные данные (для договоров и чеков)
	docType?: IdentityDocType | string | null | undefined;
	identityDocumentType?: string | null | undefined;
	identityDocument?: string | null | undefined;
	passportSeries?: string | null | undefined;
	passportNumber?: string | null | undefined;
	passportIssuedBy?: string | null | undefined;
	passportDepartmentCode?: string | null | undefined;
	passportIssuedDate?: string | null | undefined;
	registrationAddress?: string | null | undefined;
	residentialAddress?: string | null | undefined;
	addressesMatch?: boolean | null | undefined;

	// 2. Государственная и страховая идентификация
	dmsInsuranceCompany?: string | null | undefined;
	insuranceContractId?: string | null | undefined;
	dmsPolicyNumber?: string | null | undefined;
	dmsProgramName?: string | null | undefined;
	dmsGuaranteeLetterNumber?: string | null | undefined;
	dmsCoverageLimitKopecks?: number | null | undefined;

	// 3. Заметки и особенности обслуживания
	registryNotes?: string | null | undefined;
	doctorClinicalNotes?: string | null | undefined;
	serviceAlertTags?: string[] | null | undefined;

	// 4. Краткая история приёмов и финансовый статус
	patientBalanceRub?: number | string | null | undefined;
	balanceRub?: number | string | null | undefined;
	balanceKopecks?: number | null | undefined;
	familyBalanceRub?: number | string | null | undefined;
	familyBalanceKopecks?: number | null | undefined;
	familyGroupId?: string | null | undefined;
	familyGroupName?: string | null | undefined;
	familyGroup?: {
		id?: string | null | undefined;
		name?: string | null | undefined;
		totalBalanceRub?: number | null | undefined;
		totalBalanceKopecks?: number | null | undefined;
	} | null | undefined;
	visitsHistory?: PatientVisitHistoryItem[] | null | undefined;

	// 5. Законные представители и семейные связи
	representativeType?: string | null | undefined;
	representativeFullName?: string | null | undefined;
	representativePhone?: string | null | undefined;
	representativeDoc?: string | null | undefined;
	representativePassportDetails?: string | null | undefined;
	preferredDocumentRecipient?: string | null | undefined;
	dataProcessingBasisNote?: string | null | undefined;
}

export type PatientGeneralInfoFieldValue =
	| string
	| number
	| boolean
	| string[]
	| PatientVisitHistoryItem[]
	| null
	| undefined
	| {
			id?: string | null | undefined;
			name?: string | null | undefined;
			totalBalanceRub?: number | null | undefined;
			totalBalanceKopecks?: number | null | undefined;
	  };

export type PatientGeneralInfoUpdateFn = (
	field: keyof PatientGeneralInfo,
	value: PatientGeneralInfoFieldValue,
) => void;

export interface PatientGeneralInfoTabProps {
	patient?: PatientGeneralInfo | null | undefined;
	safetyProfile?: PatientClinicalSafetyProfile | null | undefined;
	onUpdatePatient?: PatientGeneralInfoUpdateFn | undefined;
	onUpdateSafetyProfile?: ((profile: PatientClinicalSafetyProfile) => void) | undefined;
	onApplySomaticNorm?: (() => void) | undefined;
	disabled?: boolean | undefined;
	activeSection?: "all" | "general" | "somatic" | "visits" | "family" | undefined;
	onNavigateToVisit?: ((visitId: string) => void) | undefined;
	onNewAppointment?: ((patientId?: string) => void) | undefined;
	onOpenDmsLetters?: (() => void) | undefined;
	onOpenTaxCertificate?: (() => void) | undefined;
}

export * from "./generalInfoSectionProps";

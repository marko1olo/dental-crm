import type { DiaryState } from "../../../lib/protocols/protocolTypes";
import type { VisitDiaryEntry043 } from "../../emr";
import type { RadiologySnapshotItem } from "../VisitSummaryRadiologyGallery";
import type { PaymentMethodTab } from "../../cashbox/cashRegisterSplitsData.js";
import type { ConsumablesReconciliationResult } from "../../odontogram/treatmentEstimatorReconciler";
import type { ClinicalEstimateItem } from "../clinicalVisitWorkflow";

export type { RadiologySnapshotItem, ConsumablesReconciliationResult };

export interface VisitSummaryCompletePayload {
	readonly services: readonly ChairsideSummaryServiceItem[];
	readonly additionalServices: readonly ClinicalEstimateItem[];
	readonly appendedServices: readonly ChairsideSummaryServiceItem[];
	readonly totalDueRub: number;
}

export interface ChairsideSummaryServiceItem {
	readonly id?: string;
	readonly serviceId?: string;
	readonly code804n?: string;
	readonly code?: string;
	readonly name?: string;
	readonly title?: string;
	readonly priceRub?: number;
	readonly unitPriceRub?: number;
	readonly price?: number;
	readonly quantity?: number;
	readonly totalRub?: number;
	readonly toothNumber?: number | string;
	readonly toothCode?: string;
	[key: string]: unknown;
}

export interface VisitSummaryPatient {
	id?: string;
	fullName?: string | null;
	firstName?: string | null;
	lastName?: string | null;
	middleName?: string | null;
	birthDate?: string | null;
	dateOfBirth?: string | null;
	cardNumber?: string | null;
	medicalCardNumber?: string | null;
	chartNumber?: string | null;
	phone?: string | null;
	address?: string | null;
	administrativeProfile?: {
		identityDocument?: string | null;
		insurancePolicyNumber?: string | null;
		omsPolis?: string | null;
		snils?: string | null;
		registrationAddress?: string | null;
		residentialAddress?: string | null;
	} | null;
	identityDocument?: string | null;
	passport?: string | null;
	insurancePolicyNumber?: string | null;
	omsPolis?: string | null;
	snils?: string | null;
	balanceRub?: number | null;
	balanceKopecks?: number | null;
	depositRub?: number | null;
	familyBalanceRub?: number | null;
}

export interface VisitSummaryToothItem {
	toothNumber: number;
	state: string;
	surfaces?: readonly string[] | null;
}

export interface VisitSummaryModalProps {
	isOpen: boolean;
	onClose: () => void;
	patient: VisitSummaryPatient | null;
	diary: DiaryState;
	doctorName?: string | null;
	doctorSpecialty?: string | null;
	clinicName?: string | null | undefined;
	clinicAddress?: string | null | undefined;
	clinicPhone?: string | null | undefined;
	clinicTimezone?: string | null | undefined;
	lockedAt?: string | null;
	diaryHash?: string | null;
	hasCryptoSignature?: boolean;
	isLocked?: boolean;
	teethData?: readonly VisitSummaryToothItem[];
	radiologySnapshots?: readonly RadiologySnapshotItem[];
	onPrint?: () => void;
	onOpenPrescription?: () => void;
	onOpenRadiologyReferral?: () => void;
	onOpenEgiszExport?: () => void;
	onApplySynthesizedDiary?: (diary: VisitDiaryEntry043) => void;
	onOpenProtocolGenerator?: () => void;
	onScheduleNextVisit?: () => void;
	onCompleteVisit?: (payload?: VisitSummaryCompletePayload) => Promise<void> | void;
	canUseChairsidePos?: boolean | undefined;
	services?: readonly ChairsideSummaryServiceItem[];
	totalDueRub?: number;
	patientDepositRub?: number;
	patientFamilyBalanceRub?: number;
	isPaid?: boolean;
	defaultDocsDropupOpen?: boolean;
	onPaymentSuccess?: (paymentData: unknown) => void;
}

export interface ChairsideBillingCalculationResult {
	chairsideServices: readonly ChairsideSummaryServiceItem[];
	calculatedServicesTotalRub: number;
	effectiveTotalDueRub: number;
	effectiveDepositRub: number;
	effectiveFamilyBalanceRub: number;
	vatRatePercent: number;
	warrantyMonths: number;
}

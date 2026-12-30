/**
 * paidContract/contractDefaultFactory.ts
 * Default contract factory with clinic & patient requisites (Mandate 8b <= 120 lines)
 */

import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared";
import { getClinicTodayYmd, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import { calculatePaidContractGrandTotalKopecks } from "./money";
import { DEFAULT_LEGAL_CLAUSES } from "./contractLegalClauses";
import type { PaidContractData, PaidContractServiceItem } from "./contractDataTypes";
import type { CreateDefaultPaidContractParams } from "./contractDefaultParams";
import {
	isPaidContractDemoAllowed,
	parsePassportSeriesNumber,
	resolveDefaultClinic,
	resolveDefaultCustomer,
	resolveDefaultPatient,
	resolveDefaultRepresentative,
} from "./contractDefaultParties";

export type { CreateDefaultPaidContractParams } from "./contractDefaultParams";

const DEFAULT_SERVICES: PaidContractServiceItem[] = [
	{
		code: "B01.065.001",
		name: "Прием (осмотр, консультация) врача-стоматолога первичный",
		toothOrArea: "Полость рта",
		quantity: 1,
		unitPriceKopecks: 150000,
		discountKopecks: 0,
		totalKopecks: 150000,
	},
];

export function createDefaultPaidContract(
	params: CreateDefaultPaidContractParams & { organizationId?: string | null | undefined },
): PaidContractData {
	const trimmedTz = typeof params.clinicTimezone === "string" ? params.clinicTimezone.trim() : "";
	const resolvedTz = trimmedTz && isValidIanaTimeZone(trimmedTz) ? trimmedTz : DEFAULT_CLINIC_TIMEZONE;
	const clinicTodayYmd = getClinicTodayYmd(resolvedTz);
	const today = params.contractDate || clinicTodayYmd;
	const [year, month, day] = today.split("-");
	const formattedDate = year && month && day ? `${day}.${month}.${year}` : today;
	const fallbackYear = clinicTodayYmd.slice(0, 4);

	const isDemo = isPaidContractDemoAllowed(params.organizationId);
	const passport = parsePassportSeriesNumber(params.patientPassport, params.organizationId);
	const resolvedServices = params.services ?? (isDemo ? DEFAULT_SERVICES : []);
	const resolvedTotal = params.totalAmountKopecks !== undefined
		? params.totalAmountKopecks
		: calculatePaidContractGrandTotalKopecks(resolvedServices);

	return {
		contractNumber: params.contractNumber || (isDemo ? `ДПМУ-${year || fallbackYear}-001` : ""),
		contractDate: formattedDate,
		city: params.city || (isDemo ? "г. Москва" : ""),
		clinicTimezone: resolvedTz,
		clinic: resolveDefaultClinic(params),
		patient: resolveDefaultPatient(params, passport),
		customer: resolveDefaultCustomer(params, passport),
		representative: resolveDefaultRepresentative(params),
		clinicalReason: params.clinicalReason || DEFAULT_LEGAL_CLAUSES.clinicalReason,
		serviceScopeSummary: params.serviceScopeSummary || DEFAULT_LEGAL_CLAUSES.serviceScopeSummary,
		services: resolvedServices,
		serviceStart: params.serviceStart || formattedDate,
		serviceEndOrCondition: params.serviceEndOrCondition || "До завершения плана лечения",
		totalAmountKopecks: resolvedTotal,
		paymentTerms: DEFAULT_LEGAL_CLAUSES.paymentTerms,
		priceChangeRules: DEFAULT_LEGAL_CLAUSES.priceChangeRules,
		freeCareNotice: DEFAULT_LEGAL_CLAUSES.freeCareNotice,
		medicalRecommendationWarning: DEFAULT_LEGAL_CLAUSES.medicalRecommendationWarning,
		refusalAndRefundTerms: DEFAULT_LEGAL_CLAUSES.refusalAndRefundTerms,
		warrantyTerms: DEFAULT_LEGAL_CLAUSES.warrantyTerms,
		disputeResolutionTerms: DEFAULT_LEGAL_CLAUSES.disputeResolutionTerms,
		personalDataConsentRef: DEFAULT_LEGAL_CLAUSES.personalDataConsentRef,
		informedConsentRef: DEFAULT_LEGAL_CLAUSES.informedConsentRef,
		doctorFullName: params.doctorFullName || (isDemo ? "Петров Петр Петрович" : ""),
		doctorSpecialty: params.doctorSpecialty || (isDemo ? "Врач-стоматолог-терапевт" : ""),
		signedAt: formattedDate,
		signMethod: "paper",
		confirmedDisclosures: {
			clinicInfoConfirmed: true,
			serviceListAndPriceConfirmed: true,
			paidBasisUnderstood: true,
			writtenChangesConfirmed: true,
			freeCareNoticeUnderstood: true,
			recommendationsWarningUnderstood: true,
		},
	};
}

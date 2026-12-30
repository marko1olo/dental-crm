import { useMemo } from "react";
import { kopecksToRubles, rublesToKopecks } from "@dental/shared";
import { getClinicTodayYmd } from "@dental/shared/time/clinicTime";
import { useEffectiveClinicTimezone } from "../../../../lib/effectiveClinicTimezone";
import { useAppStore } from "../../../../store/appStore";
import { useDocumentStore } from "../../../../store/documentStore";
import { getCurrentClinicTaxYear } from "../../ndflXml/fnsNdflXmlPresets";
import { parseStrictFiniteNumber } from "../../../../utils/strictNumberParsing";
import { parseRublesToKopecks, createDefaultPaidContract, generatePaidContractNumber, generatePaidContractText, printPaidContract736 } from "../../paidContractEngine";
import { type PaidContractRequiredFieldsReview, paidContractRequiredFieldsReview } from "../../paidContractRequiredFields";
import { showToast } from "../../../GlobalToast";
import { copyToClinicClipboard } from "../../../ui/CopyableValue";
import { useShallow } from "zustand/react/shallow";

export interface UsePaidContractStoreProps {
	organizationId?: string | null | undefined;
	documentPatientFullName?: string | null | undefined;
	documentPatientPassport?: string | null | undefined;
	documentPatientBirthDate?: string | null | undefined;
	documentPatientPhone?: string | null | undefined;
	documentPatientAddress?: string | null | undefined;
	documentPatientSnils?: string | null | undefined;
	documentPatientCardNumber?: string | null | undefined;
	activeVisitComplaint?: string | null | undefined;
	activeVisitTreatmentPlan?: string | null | undefined;
	activeVisitDoctorSummary?: string | null | undefined;
	activeDoctorFullName?: string | null | undefined;
	totalRubValue?: number | undefined;
}

function normalizeOrgId(raw: string | null | undefined): string | null {
	if (typeof raw !== "string") return null;
	const trimmed = raw.trim();
	return trimmed.length > 0 ? trimmed : null;
}

export interface BuildPaidContractDataInput {
	readonly organizationId?: string | null | undefined;
	readonly clinicTimezone: string;
	readonly totalRubValue: number;
	readonly store: {
		readonly paidContractNumber: string;
		readonly paidContractDate: string;
		readonly paidContractServiceStart: string;
		readonly paidContractServiceEnd: string;
		readonly paidContractCustomerFullName: string;
		readonly paidContractRepresentativeFullName: string;
		readonly paidContractCareReason: string;
		readonly paidContractServiceScope: string;
		readonly paidContractTotalRub: string;
		readonly paidContractDoctorFullName: string;
		readonly paidContractPaymentTerms: string;
		readonly paidContractPriceChangeRules: string;
		readonly paidContractFreeCareNotice: string;
		readonly paidContractRecommendationWarning: string;
		readonly paidContractRefundTerms: string;
		readonly paidContractWarrantyTerms: string;
		readonly paidContractSignedAt: string;
	};
	readonly props: UsePaidContractStoreProps;
}

export function buildPaidContractData({
	organizationId,
	clinicTimezone,
	totalRubValue,
	store,
	props,
}: BuildPaidContractDataInput) {
	const kopecks = parseRublesToKopecks(store.paidContractTotalRub) || (totalRubValue ? rublesToKopecks(totalRubValue) : 0);
	const resolvedOrgId = normalizeOrgId(organizationId) ?? undefined;
	const c = createDefaultPaidContract({
		organizationId: resolvedOrgId,
		clinicTimezone,
		contractNumber: store.paidContractNumber.trim() || undefined, contractDate: store.paidContractDate.trim() || undefined,
		patientFullName: props.documentPatientFullName || undefined, patientPassport: props.documentPatientPassport || undefined,
		patientBirthDate: props.documentPatientBirthDate || undefined, patientPhone: props.documentPatientPhone || undefined,
		patientAddress: props.documentPatientAddress || undefined, patientSnils: props.documentPatientSnils || undefined,
		cardNumber: props.documentPatientCardNumber || undefined,
		doctorFullName: store.paidContractDoctorFullName.trim() || props.activeDoctorFullName || undefined,
		clinicalReason: store.paidContractCareReason.trim() || props.activeVisitComplaint || undefined,
		serviceScopeSummary: store.paidContractServiceScope.trim() || props.activeVisitTreatmentPlan || undefined,
		totalAmountKopecks: kopecks, serviceStart: store.paidContractServiceStart.trim() || undefined,
		serviceEndOrCondition: store.paidContractServiceEnd.trim() || undefined,
	});
	if (store.paidContractCustomerFullName.trim()) {
		c.customer.fullName = store.paidContractCustomerFullName.trim();
		c.customer.isDifferentFromPatient = store.paidContractCustomerFullName.trim().toLowerCase() !== (props.documentPatientFullName || "").trim().toLowerCase();
	}
	if (store.paidContractRepresentativeFullName.trim()) { c.representative.fullName = store.paidContractRepresentativeFullName.trim(); c.representative.hasRepresentative = true; }
	if (store.paidContractPaymentTerms.trim()) c.paymentTerms = store.paidContractPaymentTerms.trim();
	if (store.paidContractPriceChangeRules.trim()) c.priceChangeRules = store.paidContractPriceChangeRules.trim();
	if (store.paidContractFreeCareNotice.trim()) c.freeCareNotice = store.paidContractFreeCareNotice.trim();
	if (store.paidContractRecommendationWarning.trim()) c.medicalRecommendationWarning = store.paidContractRecommendationWarning.trim();
	if (store.paidContractRefundTerms.trim()) c.refusalAndRefundTerms = store.paidContractRefundTerms.trim();
	if (store.paidContractWarrantyTerms.trim()) c.warrantyTerms = store.paidContractWarrantyTerms.trim();
	if (store.paidContractSignedAt.trim()) c.signedAt = store.paidContractSignedAt.trim();
	return c;
}

export function usePaidContractStore(props: UsePaidContractStoreProps) {
	const store = useDocumentStore(useShallow((s) => s));
	const storeOrganizationId = useAppStore((s) => s.dashboard?.clinicSettings?.profile?.organizationId ?? null);
	const resolvedOrganizationId = normalizeOrgId(props.organizationId) ?? normalizeOrgId(storeOrganizationId);
	const resolvedClinicTz = useEffectiveClinicTimezone();
	const totalRubVal = props.totalRubValue ?? 0;

	const effectiveTotalRub = useMemo(() => {
		const parsedKopecks = parseRublesToKopecks(store.paidContractTotalRub);
		return parsedKopecks > 0 ? kopecksToRubles(parsedKopecks) : totalRubVal;
	}, [store.paidContractTotalRub, totalRubVal]);

	const review: PaidContractRequiredFieldsReview = useMemo(() => paidContractRequiredFieldsReview({
		contractNumber: store.paidContractNumber, serviceStart: store.paidContractServiceStart,
		serviceEnd: store.paidContractServiceEnd, customerFullName: store.paidContractCustomerFullName,
		patientFullName: props.documentPatientFullName ?? "", careReason: store.paidContractCareReason,
		visitComplaint: props.activeVisitComplaint ?? "", serviceScope: store.paidContractServiceScope,
		visitTreatmentPlan: props.activeVisitTreatmentPlan ?? "", visitDoctorSummary: props.activeVisitDoctorSummary ?? "",
		totalRub: effectiveTotalRub, paymentTerms: store.paidContractPaymentTerms,
		priceChangeRules: store.paidContractPriceChangeRules, freeCareNotice: store.paidContractFreeCareNotice,
		recommendationWarning: store.paidContractRecommendationWarning, refundTerms: store.paidContractRefundTerms,
		warrantyTerms: store.paidContractWarrantyTerms, doctorFullName: store.paidContractDoctorFullName,
		activeDoctorFullName: props.activeDoctorFullName ?? "", clinicInfoConfirmed: store.paidContractClinicInfoConfirmed,
		serviceListConfirmed: store.paidContractServiceListConfirmed, paidBasisConfirmed: store.paidContractPaidBasisConfirmed,
		writtenChangesConfirmed: store.paidContractWrittenChangesConfirmed,
	}, { allowBlankForPrint: true }), [store, props, effectiveTotalRub]);

	const handleFillStandardContract = () => {
		const todayIso = getClinicTodayYmd(resolvedClinicTz);
		if (!store.paidContractNumber.trim()) store.setPaidContractNumber(generatePaidContractNumber({ patientFullName: props.documentPatientFullName || null, year: getCurrentClinicTaxYear(resolvedClinicTz) }));
		if (!store.paidContractDate.trim()) store.setPaidContractDate(todayIso);
		if (!store.paidContractServiceStart.trim()) store.setPaidContractServiceStart(todayIso);
		if (!store.paidContractServiceEnd.trim()) store.setPaidContractServiceEnd("до полного исполнения сторонами обязательств");
		if (!store.paidContractCustomerFullName.trim() && props.documentPatientFullName) store.setPaidContractCustomerFullName(props.documentPatientFullName);
		if (!store.paidContractCareReason.trim()) store.setPaidContractCareReason(props.activeVisitComplaint || "Плановое стоматологическое лечение по результатам осмотра");
		if (!store.paidContractServiceScope.trim()) store.setPaidContractServiceScope(props.activeVisitTreatmentPlan || props.activeVisitDoctorSummary || "Комплекс стоматологических услуг согласно согласованному плану лечения");
		if (totalRubVal > 0) {
			store.setPaidContractTotalRub(String(totalRubVal));
		} else {
			const parsedExistingTotal = parseStrictFiniteNumber(store.paidContractTotalRub);
			if (parsedExistingTotal === null || parsedExistingTotal < 0) {
				store.setPaidContractTotalRub("0");
			}
		}
		if (!store.paidContractDoctorFullName.trim() && props.activeDoctorFullName?.trim()) {
			store.setPaidContractDoctorFullName(props.activeDoctorFullName.trim());
		}
		if (!store.paidContractSignedAt.trim()) store.setPaidContractSignedAt(todayIso);
		store.setPaidContractClinicInfoConfirmed(true); store.setPaidContractServiceListConfirmed(true);
		store.setPaidContractPaidBasisConfirmed(true); store.setPaidContractWrittenChangesConfirmed(true);
		showToast("Типовой договор заполнен", "success", 3000);
	};

	const buildContractData = () =>
		buildPaidContractData({
			organizationId: resolvedOrganizationId,
			clinicTimezone: resolvedClinicTz,
			totalRubValue: totalRubVal,
			store,
			props,
		});

	const handleResetContractFields = () => {
		store.setPaidContractNumber(""); store.setPaidContractDate(""); store.setPaidContractServiceStart("");
		store.setPaidContractServiceEnd(""); store.setPaidContractCustomerFullName(""); store.setPaidContractRepresentativeFullName("");
		store.setPaidContractCareReason(""); store.setPaidContractServiceScope(""); store.setPaidContractTotalRub("");
		store.setPaidContractDoctorFullName(""); store.setPaidContractPaymentTerms(""); store.setPaidContractPriceChangeRules("");
		store.setPaidContractFreeCareNotice(""); store.setPaidContractRecommendationWarning(""); store.setPaidContractRefundTerms("");
		store.setPaidContractWarrantyTerms(""); store.setPaidContractSignedAt(""); store.setPaidContractClinicInfoConfirmed(false);
		store.setPaidContractServiceListConfirmed(false); store.setPaidContractPaidBasisConfirmed(false); store.setPaidContractWrittenChangesConfirmed(false);
		showToast("Поля договора очищены", "info", 2500);
	};

	return {
		store, review, effectiveTotalRub, handleFillStandardContract,
		handlePrintFilledContract: () => { printPaidContract736(buildContractData()); showToast("Договор отправлен на печать", "success", 3000); },
		handleCopyContractText: () => {
			void copyToClinicClipboard(generatePaidContractText(buildContractData())).then(
				(ok) => showToast(ok ? "Текст скопирован в буфер" : "Ошибка копирования", ok ? "success" : "error", 3000),
				() => showToast("Ошибка копирования", "error", 3000),
			);
		},
		handleGenerateNewNumber: () => {
			const n = generatePaidContractNumber({ patientFullName: props.documentPatientFullName || null, year: getCurrentClinicTaxYear(resolvedClinicTz) });
			store.setPaidContractNumber(n); showToast(`Сформирован номер: ${n}`, "info", 3000);
		},
		handleResetContractFields,
	};
}

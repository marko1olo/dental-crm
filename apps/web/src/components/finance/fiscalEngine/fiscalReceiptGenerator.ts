import {
	type Ffd12CorrectionType,
	type Ffd12OperationType,
	type Ffd12TaxationSystem,
	type Ffd12VatRate,
	format54FzFtsQrString,
	formatDateKeyInTimeZone,
	kopecksToNumericString,
	resolveClinicDisplayName,
	resolveValidIanaTimeZone,
} from "@dental/shared";
import { useAppStore } from "../../../store/appStore";
import { isDemoShowcaseMode } from "../../../utils/demoModeEngine";
import type { TreatmentPlanItem } from "../../treatment-plans/types";
import {
	FFD12_CORRECTION_LABELS,
	FFD12_OPERATION_LABELS,
	type FiscalReceiptResult,
	type Order804nFiscalReceiptItem,
	type SplitPaymentInput,
} from "./types";
import { calculateSplitPaymentAllocation, calculateTaxDeductionBreakdown, generateSbpPaymentQr } from "./taxAndMathHelpers";
import { mapTreatmentItemsToFiscalReceipt } from "./receiptItemMapper";

export interface GenerateFiscalReceiptParams {
	readonly items: readonly (TreatmentPlanItem | Order804nFiscalReceiptItem)[];
	readonly splitPayment: SplitPaymentInput;
	readonly patientId: string;
	readonly patientName: string;
	readonly customerContact: string;
	readonly cashierFullName?: string | undefined;
	readonly cashierInn?: string | undefined;
	readonly clinicLegalName?: string | undefined;
	readonly clinicInn?: string | undefined;
	readonly clinicAddress?: string | undefined;
	readonly taxationSystem?: Ffd12TaxationSystem | undefined;
	readonly customReceiptNumber?: string | undefined;
	readonly shiftNumber?: number | undefined;
	readonly operationType?: Ffd12OperationType | undefined;
	readonly isCorrection?: boolean | undefined;
	readonly correctionType?: Ffd12CorrectionType | undefined;
	readonly correctionDocDate?: string | undefined;
	readonly correctionDocNumber?: string | undefined;
	readonly correctionReason?: string | undefined;
	readonly originalReceiptNumber?: string | undefined;
	readonly originalFiscalDocumentNumber?: string | undefined;
	readonly originalFiscalSign?: string | undefined;
	readonly refundReason?: string | undefined;
	readonly payerType?: "individual" | "legal_entity" | undefined;
	readonly buyerInn?: string | undefined;
	readonly buyerName?: string | undefined;
	readonly fnSerial?: string | undefined;
	readonly fiscalDocumentNumber?: string | number | undefined;
	readonly fiscalSign?: string | undefined;
	readonly ofdUrl?: string | undefined;
	readonly clinicTimezone?: string | null | undefined;
	readonly now?: Date | undefined;
	readonly retailDefaultVatRate?: Ffd12VatRate | undefined;
}

const TAXATION_NAMES: Record<Ffd12TaxationSystem, string> = {
	osn: "ОСН", usn_income: "УСН Доходы", usn_income_expense: "УСН Доходы-Расходы", esxn: "ЕСХН", psn: "ПСН",
};

export function generateFiscalReceipt(params: GenerateFiscalReceiptParams): FiscalReceiptResult {
	const storeState = useAppStore.getState();
	const storeProfile = storeState.clinicProfileDraft ?? storeState.dashboard?.clinicSettings?.profile;
	const isDemo = isDemoShowcaseMode();
	const defaultClinicName = resolveClinicDisplayName(
		storeProfile?.legalName?.trim() || storeProfile?.clinicName?.trim(),
		{
			isDemo,
			demoFallback: "Стоматологическая клиника (демо)",
			fallback: "Наименование клиники не указано",
		},
	);
	const defaultClinicInn = storeProfile?.inn?.trim() || "";
	const defaultClinicAddress = storeProfile?.address?.trim() || "";

	const {
		items, splitPayment, patientId, patientName, customerContact,
		cashierFullName = "", cashierInn, clinicLegalName = defaultClinicName,
		clinicInn = defaultClinicInn, clinicAddress = defaultClinicAddress, taxationSystem = "usn_income",
		customReceiptNumber, shiftNumber = 0, operationType = "income", isCorrection = false,
		correctionType, correctionDocDate, correctionDocNumber, correctionReason, originalReceiptNumber,
		originalFiscalDocumentNumber, originalFiscalSign, refundReason, payerType = "individual", buyerInn, buyerName,
		fnSerial: passedFnSerial, fiscalDocumentNumber: passedFiscalDocumentNumber, fiscalSign: passedFiscalSign,
		ofdUrl: passedOfdUrl, clinicTimezone, now: nowParam, retailDefaultVatRate,
	} = params;

	const fiscalData = mapTreatmentItemsToFiscalReceipt(items, "full_payment", retailDefaultVatRate);
	const payments = calculateSplitPaymentAllocation(fiscalData.totalKopecks, splitPayment);
	const now = nowParam ?? new Date();
	const resolvedTz = resolveValidIanaTimeZone(clinicTimezone ?? storeProfile?.timezone, "Europe/Moscow");
	const clinicYear = formatDateKeyInTimeZone(now, resolvedTz).slice(0, 4);
	const isWarrantyZeroAct = payments.totalKopecks === 0;
	const prefix = isWarrantyZeroAct ? "АКТ-ГАР" : operationType === "income_return" ? "CHK-RET" : isCorrection ? "CHK-COR" : "CHK";
	const rawFnSerial = !isWarrantyZeroAct && typeof passedFnSerial === "string" ? passedFnSerial.trim() : "";
	const rawFiscalDocNumber =
		!isWarrantyZeroAct &&
		(typeof passedFiscalDocumentNumber === "string" || typeof passedFiscalDocumentNumber === "number")
			? String(passedFiscalDocumentNumber).trim()
			: "";
	const rawFiscalSign = !isWarrantyZeroAct && typeof passedFiscalSign === "string" ? passedFiscalSign.trim() : "";
	const hasRealKktRequisites =
		!isWarrantyZeroAct &&
		rawFnSerial.length > 0 &&
		rawFiscalDocNumber.length > 0 &&
		rawFiscalSign.length > 0;
	const receiptNumber =
		customReceiptNumber?.trim() ||
		(hasRealKktRequisites
			? `${prefix}-${clinicYear}-ФД-${rawFiscalDocNumber}`
			: isDemo
				? `${prefix}-${clinicYear}-0001`
				: isWarrantyZeroAct
					? "АКТ-ГАР-ЧЕРНОВИК"
					: "ЧЕРНОВИК");

	const fnSerial = hasRealKktRequisites ? rawFnSerial : "";
	const fiscalDocumentNumber = hasRealKktRequisites ? rawFiscalDocNumber : "";
	const fiscalSign = hasRealKktRequisites ? rawFiscalSign : "";
	const operationCode =
		operationType === "income_return" ? 2 : operationType === "expense" ? 3 : operationType === "expense_return" ? 4 : 1;
	const ofdUrl = hasRealKktRequisites
		? (passedOfdUrl?.trim() ||
			`https://ofd.ru/check?fn=${encodeURIComponent(fnSerial)}&fd=${encodeURIComponent(fiscalDocumentNumber)}&fpd=${encodeURIComponent(fiscalSign)}&s=${kopecksToNumericString(payments.totalKopecks)}&n=${operationCode}`)
		: "";
	const qrString = hasRealKktRequisites
		? format54FzFtsQrString({
				issuedAt: now,
				totalKopecks: payments.totalKopecks,
				fnSerial,
				fiscalDocumentNumber,
				fiscalSign,
				operationType: operationCode,
				clinicTimezone: resolvedTz,
			})
		: undefined;
	const isNonFiscalPreview = !isWarrantyZeroAct && !hasRealKktRequisites;

	let sbpPayloadUrl: string | undefined;
	let sbpCrc16: string | undefined;
	if (payments.sbpKopecks > 0 && operationType === "income" && receiptNumber && receiptNumber !== "ЧЕРНОВИК") {
		const sbp = generateSbpPaymentQr({ amountKopecks: payments.sbpKopecks, orderNumber: receiptNumber });
		sbpPayloadUrl = sbp.payloadUrl;
		sbpCrc16 = sbp.crc16;
	}

	return {
		receiptNumber, receiptDateIso: now.toISOString(),
		receiptDateRu: new Intl.DateTimeFormat("ru-RU", { timeZone: resolvedTz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(now),
		fnSerial, fiscalDocumentNumber, fiscalSign, shiftNumber, cashierFullName, ...(cashierInn ? { cashierInn } : {}),
		clinicLegalName, clinicInn, clinicAddress, taxationSystem, taxationSystemName: TAXATION_NAMES[taxationSystem] || "УСН Доходы",
		customerContact, patientName, patientId, items: fiscalData.items, payments, totalRub: payments.totalRub, totalKopecks: payments.totalKopecks,
		grossRub: fiscalData.grossRub, grossKopecks: fiscalData.grossKopecks, taxRateKopecks: fiscalData.taxRateKopecks,
		vat20Kopecks: fiscalData.vat20Kopecks, vat20Rub: fiscalData.vat20Rub,
		vat22Kopecks: fiscalData.vat22Kopecks, vat22Rub: fiscalData.vat22Rub,
		vatByRateKopecks: fiscalData.vatByRateKopecks,
		vatNoneKopecks: fiscalData.vatNoneKopecks, vatNoneRub: fiscalData.vatNoneRub, hasMixedItems: fiscalData.hasMixedItems,
		retailTotalKopecks: fiscalData.retailTotalKopecks, medicalTotalKopecks: fiscalData.medicalTotalKopecks, insuranceCoveredRub: payments.insuranceRub,
		...(splitPayment.guaranteeLetterNumber ? { guaranteeLetterNumber: splitPayment.guaranteeLetterNumber } : {}),
		patientCoPayRub: payments.patientCoPayRub, taxDeductionCategory: fiscalData.taxDeductionSummaryCode,
		taxDeductionBreakdown: calculateTaxDeductionBreakdown(fiscalData.items), ofdUrl,
		...(qrString ? { qrString } : {}),
		isFiscalized: hasRealKktRequisites,
		isNonFiscalPreview,
		...(sbpPayloadUrl ? { sbpPayloadUrl } : {}), ...(sbpCrc16 ? { sbpCrc16 } : {}),
		operationType, operationTypeName: FFD12_OPERATION_LABELS[operationType] || "Приход",
		...(isCorrection ? { isCorrection: true } : {}), ...(correctionType ? { correctionType, correctionTypeName: FFD12_CORRECTION_LABELS[correctionType] } : {}),
		...(correctionDocDate ? { correctionDocDate } : {}), ...(correctionDocNumber ? { correctionDocNumber } : {}),
		...(correctionReason ? { correctionReason } : {}), ...(originalReceiptNumber ? { originalReceiptNumber } : {}),
		...(originalFiscalDocumentNumber ? { originalFiscalDocumentNumber } : {}), ...(originalFiscalSign ? { originalFiscalSign } : {}),
		...(refundReason ? { refundReason } : {}), payerType, ...(buyerInn?.trim() ? { buyerInn: buyerInn.trim() } : {}),
		...(buyerName?.trim() ? { buyerName: buyerName.trim() } : {}), ...(isWarrantyZeroAct ? { isWarrantyZeroAct: true } : {}),
	};
}

export const generateFiscalReceipt54Fz = generateFiscalReceipt;

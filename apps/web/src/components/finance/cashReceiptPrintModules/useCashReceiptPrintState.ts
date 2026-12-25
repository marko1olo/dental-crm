import { useEffect, useMemo, useState } from "react";
import { kopecksMul, kopecksToRubles, rubToKopecks, toExactKopecks } from "@dental/shared";
import { useAppStore } from "../../../store/appStore.js";
import { isDemoShowcaseMode } from "../../../utils/demoModeEngine.js";
import {
	parseStrictFiniteNumber,
	parseStrictRublesToKopecks,
} from "../../../utils/strictNumberParsing.js";
import { showToast } from "../../GlobalToast.js";
import { copyToClinicClipboard } from "../../ui/CopyableValue.js";
import {
	generateFiscalReceipt54Fz,
	type FiscalReceipt54FzResult,
	type Order804nFiscalReceiptItem,
} from "../fiscalReceiptEngine.js";
import type { CashReceiptPrintModalProps } from "./cashReceiptPrintTypes.js";

export function useCashReceiptPrintState(props: CashReceiptPrintModalProps) {
	const storeProfile = useAppStore(
		(s) => s.clinicProfileDraft ?? s.dashboard?.clinicSettings?.profile,
	);
	const isDemo = isDemoShowcaseMode();
	const {
		receipt,
		invoice,
		clinicName = storeProfile?.legalName?.trim() ||
			storeProfile?.clinicName?.trim() ||
			(isDemo ? "ООО «ДЕНТЕ СТОМАТОЛОГИЯ»" : "Наименование клиники не указано"),
		clinicInn = storeProfile?.inn?.trim() || "",
		clinicAddress = storeProfile?.address?.trim() || "",
		cashierFullName = "Кассир",
		attendingDoctorName = "",
		defaultFormat = "80mm",
	} = props;
	const clinicTimezone = storeProfile?.timezone;

	const [format, setFormat] = useState<"80mm" | "a4">(defaultFormat);
	const [isCopied, setIsCopied] = useState<boolean>(false);

	useEffect(() => {
		setIsCopied(false);
	}, [receipt?.receiptNumber, invoice?.id, format]);

	const effectiveReceipt: FiscalReceipt54FzResult = useMemo(() => {
		if (receipt) return receipt;

		if (invoice) {
			const isWarranty =
				invoice.status === "warranty_100" || (invoice.totalAmountRub ?? 0) === 0;
			const zeroKop = toExactKopecks(0);
			const invoiceTotalKop = rubToKopecks(invoice.totalAmountRub || 0);

			const invoiceItems: readonly Order804nFiscalReceiptItem[] =
				invoice.items && invoice.items.length > 0
					? invoice.items.map((it, idx) => {
							const parsedPriceKop = parseStrictRublesToKopecks(it.priceRub);
							const priceKop = parsedPriceKop !== null && parsedPriceKop >= 0 ? parsedPriceKop : zeroKop;
							const priceRub = kopecksToRubles(priceKop);
							const parsedQty = parseStrictFiniteNumber(it.quantity);
							const qty = parsedQty !== null && parsedQty > 0 ? parsedQty : 1;
							const totalKop = kopecksMul(priceKop, qty);
							const totalRub = kopecksToRubles(totalKop);

							return {
								id: it.id || `inv-item-${idx}`,
								name: it.name || "Стоматологическая услуга",
								category: "Стоматология",
								code804n: it.code || "A16.07.002",
								toothNumber: undefined,
								stageKind: "stage_1_therapy" as const,
								quantity: qty,
								priceRub: isWarranty ? 0 : priceRub,
								unitPriceRub: isWarranty ? 0 : priceRub,
								unitPriceKopecks: isWarranty ? zeroKop : priceKop,
								discountRub: isWarranty ? priceRub : 0,
								discountKopecks: isWarranty ? priceKop : zeroKop,
								grossRub: priceRub * qty,
								grossKopecks: kopecksMul(priceKop, qty),
								amountRub: isWarranty ? 0 : totalRub,
								amountKopecks: isWarranty ? zeroKop : totalKop,
								vatRate: "vat_none" as const,
								taxRateKopecks: zeroKop,
								paymentSubject: "service" as const,
								paymentMethod: "full_payment" as const,
								quantityMeasure: "piece" as const,
								taxDeductionCategory: "1" as const,
							};
						})
					: [
							{
								id: `inv-item-${invoice.id}`,
								name: isWarranty
									? "Гарантийное обслуживание (скидка 100%)"
									: "Стоматологические услуги по плану лечения",
								category: "Стоматология",
								code804n: "A16.07.002",
								stageKind: "stage_1_therapy" as const,
								quantity: 1,
								priceRub: isWarranty ? 0 : (invoice.totalAmountRub || 0),
								unitPriceRub: isWarranty ? 0 : (invoice.totalAmountRub || 0),
								unitPriceKopecks: isWarranty ? zeroKop : invoiceTotalKop,
								discountRub: isWarranty ? (invoice.totalAmountRub || 0) : 0,
								discountKopecks: isWarranty ? invoiceTotalKop : zeroKop,
								grossRub: invoice.totalAmountRub || 0,
								grossKopecks: invoiceTotalKop,
								amountRub: isWarranty ? 0 : (invoice.totalAmountRub || 0),
								amountKopecks: isWarranty ? zeroKop : invoiceTotalKop,
								vatRate: "vat_none" as const,
								taxRateKopecks: zeroKop,
								paymentSubject: "service" as const,
								paymentMethod: "full_payment" as const,
								quantityMeasure: "piece" as const,
								taxDeductionCategory: "1" as const,
							},
						];

			const splitPayment = isWarranty
				? {}
				: invoice.paymentMethod === "cash"
					? { cashRub: invoice.paidAmountRub ?? invoice.totalAmountRub }
					: invoice.paymentMethod === "sbp"
						? { sbpRub: invoice.paidAmountRub ?? invoice.totalAmountRub }
						: invoice.paymentMethod === "deposit"
							? { depositRub: invoice.paidAmountRub ?? invoice.totalAmountRub }
							: { cardRub: invoice.paidAmountRub ?? invoice.totalAmountRub };

			return generateFiscalReceipt54Fz({
				items: invoiceItems,
				splitPayment,
				patientId: invoice.patientId || "",
				patientName: invoice.patientName?.trim() || "",
				customerContact: invoice.patientPhone || "",
				cashierFullName,
				clinicLegalName: clinicName,
				clinicInn: clinicInn || "",
				clinicAddress: clinicAddress || "",
				clinicTimezone,
				customReceiptNumber: invoice.number,
			});
		}

		return generateFiscalReceipt54Fz({
			items: [],
			splitPayment: {},
			patientId: "",
			patientName: "",
			customerContact: "",
			cashierFullName,
			clinicLegalName: clinicName,
			clinicInn: clinicInn || "",
			clinicAddress: clinicAddress || "",
			clinicTimezone,
			customReceiptNumber: "ЧЕК-0001",
		});
	}, [receipt, invoice, cashierFullName, clinicName, clinicInn, clinicAddress, clinicTimezone]);

	const handlePrint = () => {
		window.print();
		showToast("Документ отправлен на печать", "info");
	};

	const handleCopyText = async () => {
		const textLines = [
			`=== ${effectiveReceipt.clinicLegalName} ===`,
			`ИНН: ${effectiveReceipt.clinicInn}`,
			`КАССОВЫЙ ЧЕК № ${effectiveReceipt.receiptNumber}`,
			`Дата: ${effectiveReceipt.receiptDateRu}`,
			`Кассир: ${effectiveReceipt.cashierFullName}`,
			`Врач: ${attendingDoctorName}`,
			`Пациент: ${effectiveReceipt.patientName}`,
			"----------------------------------------",
			...effectiveReceipt.items.map(
				(it, i) => `${i + 1}. [${it.code804n}] ${it.name} - ${it.amountRub} руб.`,
			),
			"----------------------------------------",
			`ИТОГО: ${effectiveReceipt.totalRub} руб.`,
			...(effectiveReceipt.fiscalDocumentNumber || effectiveReceipt.fiscalSign
				? [`${effectiveReceipt.fiscalDocumentNumber ? `ФД: ${effectiveReceipt.fiscalDocumentNumber}` : ""}${effectiveReceipt.fiscalDocumentNumber && effectiveReceipt.fiscalSign ? "  " : ""}${effectiveReceipt.fiscalSign ? `ФПД: ${effectiveReceipt.fiscalSign}` : ""}`]
				: []),
			...(effectiveReceipt.fnSerial ? [`ФН: ${effectiveReceipt.fnSerial}`] : []),
			...(effectiveReceipt.ofdUrl ? [`Сайт ОФД: ${effectiveReceipt.ofdUrl}`] : []),
		];

		const copied = await copyToClinicClipboard(textLines.join("\n"));
		setIsCopied(copied);
		if (copied) {
			showToast("Реквизиты чека скопированы в буфер обмена", "success");
		} else {
			showToast("Не удалось скопировать реквизиты чека", "warning");
		}
	};

	return {
		format,
		setFormat,
		isCopied,
		effectiveReceipt,
		attendingDoctorName,
		handlePrint,
		handleCopyText,
	};
}

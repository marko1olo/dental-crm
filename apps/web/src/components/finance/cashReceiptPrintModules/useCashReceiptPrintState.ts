import { useEffect, useMemo, useState } from "react";
import {
	formatKopecksHumanRu,
	kopecksMul,
	kopecksToRubles,
	resolveClinicDisplayName,
	toExactKopecks,
} from "@dental/shared";
import { useAppStore } from "../../../store/appStore.js";
import { isDemoShowcaseMode } from "../../../utils/demoModeEngine.js";
import {
	parseStrictFiniteNumber,
	parseStrictRublesToKopecks,
} from "../../../utils/strictNumberParsing.js";
import type { BillingInvoice } from "../../billing/invoiceTypes.js";
import { showToast } from "../../GlobalToast.js";
import { copyToClinicClipboard } from "../../ui/CopyableValue.js";
import {
	generateFiscalReceipt54Fz,
	type FiscalReceipt54FzResult,
	type Order804nFiscalReceiptItem,
} from "../fiscalReceiptEngine.js";
import type { CashReceiptPrintModalProps } from "./cashReceiptPrintTypes.js";

export interface BuiltInvoiceReceiptItems {
	readonly items: readonly Order804nFiscalReceiptItem[];
	readonly error: string | null;
}

export function buildInvoiceReceiptItemsStrict(
	invoice: BillingInvoice,
	isWarranty: boolean,
): BuiltInvoiceReceiptItems {
	const zeroKop = toExactKopecks(0);

	if (invoice.items && invoice.items.length > 0) {
		const validItems: Order804nFiscalReceiptItem[] = [];
		const errors: string[] = [];

		invoice.items.forEach((it, idx) => {
			const label = it.name?.trim() || `позиция ${idx + 1}`;
			const parsedPriceKop = parseStrictRublesToKopecks(it.priceRub);
			if (parsedPriceKop === null || parsedPriceKop < 0) {
				errors.push(`Некорректная цена в позиции «${label}»`);
				return;
			}
			const parsedQty = parseStrictFiniteNumber(it.quantity);
			if (parsedQty === null || parsedQty <= 0) {
				errors.push(`Некорректное количество в позиции «${label}»`);
				return;
			}

			const priceRub = kopecksToRubles(parsedPriceKop);
			const totalKop = kopecksMul(parsedPriceKop, parsedQty);
			const totalRub = kopecksToRubles(totalKop);

			validItems.push({
				id: it.id || `inv-item-${idx}`,
				name: it.name || "Стоматологическая услуга",
				category: "Стоматология",
				code804n: it.code804n?.trim() || it.code?.trim() || "",
				toothNumber: undefined,
				stageKind: "stage_1_therapy" as const,
				quantity: parsedQty,
				priceRub: isWarranty ? 0 : priceRub,
				unitPriceRub: isWarranty ? 0 : priceRub,
				unitPriceKopecks: isWarranty ? zeroKop : parsedPriceKop,
				discountRub: isWarranty ? priceRub : 0,
				discountKopecks: isWarranty ? parsedPriceKop : zeroKop,
				grossRub: kopecksToRubles(totalKop),
				grossKopecks: totalKop,
				amountRub: isWarranty ? 0 : totalRub,
				amountKopecks: isWarranty ? zeroKop : totalKop,
				vatRate: "vat_none" as const,
				taxRateKopecks: zeroKop,
				paymentSubject: "service" as const,
				paymentMethod: "full_payment" as const,
				quantityMeasure: "piece" as const,
				taxDeductionCategory: "1" as const,
			});
		});

		return {
			items: validItems,
			error: errors.length > 0 ? errors.join(". ") : null,
		};
	}

	const parsedTotalKop = parseStrictRublesToKopecks(invoice.totalAmountRub);
	if (parsedTotalKop === null || parsedTotalKop < 0) {
		return {
			items: [],
			error: "Некорректная итоговая сумма счёта — проверьте позиции перед печатью чека.",
		};
	}
	const totalRub = kopecksToRubles(parsedTotalKop);

	return {
		items: [
			{
				id: `inv-item-${invoice.id}`,
				name: isWarranty
					? "Гарантийное обслуживание (скидка 100%)"
					: "Стоматологические услуги по плану лечения",
				category: "Стоматология",
				code804n: "",
				stageKind: "stage_1_therapy" as const,
				quantity: 1,
				priceRub: isWarranty ? 0 : totalRub,
				unitPriceRub: isWarranty ? 0 : totalRub,
				unitPriceKopecks: isWarranty ? zeroKop : parsedTotalKop,
				discountRub: isWarranty ? totalRub : 0,
				discountKopecks: isWarranty ? parsedTotalKop : zeroKop,
				grossRub: totalRub,
				grossKopecks: parsedTotalKop,
				amountRub: isWarranty ? 0 : totalRub,
				amountKopecks: isWarranty ? zeroKop : parsedTotalKop,
				vatRate: "vat_none" as const,
				taxRateKopecks: zeroKop,
				paymentSubject: "service" as const,
				paymentMethod: "full_payment" as const,
				quantityMeasure: "piece" as const,
				taxDeductionCategory: "1" as const,
			},
		],
		error: null,
	};
}

export function useCashReceiptPrintState(props: CashReceiptPrintModalProps) {
	const storeProfile = useAppStore(
		(s) => s.clinicProfileDraft ?? s.dashboard?.clinicSettings?.profile,
	);
	const isDemo = isDemoShowcaseMode();
	const {
		receipt,
		invoice,
		clinicName = resolveClinicDisplayName(
			storeProfile?.legalName?.trim() || storeProfile?.clinicName?.trim(),
			{
				isDemo,
				demoFallback: "Стоматологическая клиника (демо)",
				fallback: "Наименование клиники не указано",
			},
		),
		clinicInn = storeProfile?.inn?.trim() || "",
		clinicAddress = storeProfile?.address?.trim() || "",
		cashierFullName = "",
		attendingDoctorName = "",
		defaultFormat = "80mm",
	} = props;
	const clinicTimezone = storeProfile?.timezone;

	const [format, setFormat] = useState<"80mm" | "a4">(defaultFormat);
	const [isCopied, setIsCopied] = useState<boolean>(false);

	useEffect(() => {
		setIsCopied(false);
	}, [receipt?.receiptNumber, invoice?.id, format]);

	const { effectiveReceipt, receiptValidationError } = useMemo((): {
		readonly effectiveReceipt: FiscalReceipt54FzResult;
		readonly receiptValidationError: string | null;
	} => {
		if (receipt) {
			return { effectiveReceipt: receipt, receiptValidationError: null };
		}

		if (invoice) {
			const isWarranty =
				invoice.status === "warranty_100" || invoice.totalAmountRub === 0;
			const built = buildInvoiceReceiptItemsStrict(invoice, isWarranty);
			const paidRubCandidate = invoice.paidAmountRub ?? invoice.totalAmountRub;
			const paidKop = parseStrictRublesToKopecks(paidRubCandidate);
			const safePaidRub = paidKop !== null && paidKop >= 0 ? kopecksToRubles(paidKop) : undefined;

			const splitPayment = isWarranty || safePaidRub === undefined
				? {}
				: invoice.paymentMethod === "cash"
					? { cashRub: safePaidRub }
					: invoice.paymentMethod === "sbp"
						? { sbpRub: safePaidRub }
						: invoice.paymentMethod === "deposit"
							? { depositRub: safePaidRub }
							: { cardRub: safePaidRub };

			const paymentError =
				!isWarranty && safePaidRub === undefined
					? "Некорректная оплаченная сумма счёта."
					: null;
			const combinedError = [built.error, paymentError].filter(Boolean).join(" ") || null;

			return {
				effectiveReceipt: generateFiscalReceipt54Fz({
					items: built.items,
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
				}),
				receiptValidationError: combinedError,
			};
		}

		return {
			effectiveReceipt: generateFiscalReceipt54Fz({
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
				customReceiptNumber: "",
			}),
			receiptValidationError: null,
		};
	}, [receipt, invoice, cashierFullName, clinicName, clinicInn, clinicAddress, clinicTimezone]);

	const handlePrint = () => {
		window.print();
		showToast("Документ отправлен на печать", "info");
	};

	const handleCopyText = async () => {
		const textLines = [
			`=== ${effectiveReceipt.clinicLegalName} ===`,
			...(effectiveReceipt.clinicInn.trim() ? [`ИНН: ${effectiveReceipt.clinicInn.trim()}`] : []),
			`КАССОВЫЙ ЧЕК${effectiveReceipt.receiptNumber ? ` № ${effectiveReceipt.receiptNumber}` : ""}`,
			`Дата: ${effectiveReceipt.receiptDateRu}`,
			...(effectiveReceipt.cashierFullName.trim() ? [`Кассир: ${effectiveReceipt.cashierFullName.trim()}`] : []),
			...(attendingDoctorName.trim() ? [`Врач: ${attendingDoctorName.trim()}`] : []),
			...(effectiveReceipt.patientName.trim() ? [`Пациент: ${effectiveReceipt.patientName.trim()}`] : []),
			"----------------------------------------",
			...effectiveReceipt.items.map(
				(it, i) => `${i + 1}. ${it.code804n ? `[${it.code804n}] ` : ""}${it.name} — ${formatKopecksHumanRu(it.amountKopecks)}`,
			),
			"----------------------------------------",
			`ИТОГО: ${formatKopecksHumanRu(effectiveReceipt.totalKopecks)}`,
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
		receiptValidationError,
		attendingDoctorName,
		handlePrint,
		handleCopyText,
	};
}

/**
 * apps/web/src/components/documents/hooks/useTaxDeduction.ts
 *
 * Хук реактивного получения чеков и оплат для справки ФНС (КНД 1151156) (Мандаты 8e, 8n).
 * Строгая типизация без any (Мандат 8be), кэширование React Query.
 */
import { useQuery } from "@tanstack/react-query";
import { kopecksToRubles, type TaxDeductionPaymentItem } from "@dental/shared";
import { clientLogger } from "../../../services/logging/clientLogger";
import { parseStrictRublesToKopecks } from "../../../utils/strictNumberParsing";
import { isPlainRecord, readOptionalStringProp } from "../../../utils/typeGuards";
import { fetchTaxDeductionPreview } from "../services/documentsApiClient";

function parseRawReceiptItem(
	item: unknown,
	idx: number,
): { isExcluded: boolean; entry: TaxDeductionPaymentItem } | null {
	if (!isPlainRecord(item)) return null;
	const rawAmount = item["amountRub"];
	const amountKopecks =
		typeof rawAmount === "number" || typeof rawAmount === "string"
			? parseStrictRublesToKopecks(rawAmount)
			: null;
	if (amountKopecks === null) {
		clientLogger.warn(
			"[useTaxDeduction] Пропущен чек с некорректной суммой amountRub",
			{ idx, rawAmount },
			{ module: "Documents" },
		);
		return null;
	}
	const rub = kopecksToRubles(amountKopecks);
	const deductionCode = readOptionalStringProp(item, "deductionCode");
	const isRefund = amountKopecks < 0 || item["isRefund"] === true;
	return {
		isExcluded: item["isExcluded"] === true,
		entry: {
			id: readOptionalStringProp(item, "id") || `preview-rcpt-${idx + 1}`,
			dateIso: readOptionalStringProp(item, "receiptDate") || new Date().toISOString(),
			receiptNumber: readOptionalStringProp(item, "receiptNumber") || String(idx + 1),
			fiscalDocumentNumber: readOptionalStringProp(item, "fiscalDocumentNumber") || "0",
			fiscalSign: "0",
			serviceName: readOptionalStringProp(item, "serviceName") || "Стоматологические медицинские услуги",
			amountRub: rub,
			amountKopecks,
			taxCode: deductionCode === "2" ? "2" : "1",
			...(isRefund ? { isRefund: true } : {}),
		},
	};
}

export const useTaxDeduction = (
	isOpen: boolean,
	activePackage: string,
	patientId: string | undefined,
	taxYear: number,
) => {
	return useQuery<readonly TaxDeductionPaymentItem[]>({
		queryKey: ["tax-deduction-preview", patientId, taxYear],
		queryFn: async (): Promise<readonly TaxDeductionPaymentItem[]> => {
			if (!isOpen || activePackage !== "tax_certificate" || !patientId) return [];
			const payload = await fetchTaxDeductionPreview(patientId, taxYear);
			if (Array.isArray(payload["receipts"])) {
				const out: TaxDeductionPaymentItem[] = [];
				payload["receipts"].forEach((raw, idx) => {
					const parsed = parseRawReceiptItem(raw, idx);
					if (parsed && !parsed.isExcluded) out.push(parsed.entry);
				});
				return out;
			}
			return [];
		},
		enabled: isOpen && activePackage === "tax_certificate" && !!patientId,
		initialData: [],
	});
};

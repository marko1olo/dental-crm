/**
 * apps/web/src/components/documents/hooks/useTaxDeduction.ts
 *
 * Хук реактивного получения чеков и оплат для справки ФНС (КНД 1151156) (Мандаты 8e, 8n).
 * Строгая типизация без any (Мандат 8be), кэширование React Query.
 */
import { useQuery } from "@tanstack/react-query";
import { rublesToKopecks, type TaxDeductionPaymentItem } from "@dental/shared";
import { isPlainRecord, readOptionalStringProp } from "../../../utils/typeGuards";
import { fetchTaxDeductionPreview } from "../services/documentsApiClient";

function parseRawReceiptItem(
	item: unknown,
	idx: number,
): { isExcluded: boolean; entry: TaxDeductionPaymentItem } | null {
	if (!isPlainRecord(item)) return null;
	const rawAmount = item["amountRub"];
	const rub = typeof rawAmount === "number" ? rawAmount : Number(rawAmount) || 0;
	const deductionCode = readOptionalStringProp(item, "deductionCode");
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
			amountKopecks: rublesToKopecks(rub),
			taxCode: deductionCode === "2" ? "2" : "1",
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

import { useMemo } from "react";
import { classifyNdflServiceCode, formatShortEntityCode, kopecksToRubles } from "@dental/shared";
import { parseStrictRublesToKopecks } from "../../../utils/strictNumberParsing";
import type { TaxPaymentRecord } from "../taxCertificateEngine";
import type { DocumentsCatalogViewProps } from "./types";

export function useTaxPaymentsMapper(
	eligibleTaxPayments: DocumentsCatalogViewProps["eligibleTaxPayments"],
): TaxPaymentRecord[] | undefined {
	return useMemo<TaxPaymentRecord[] | undefined>(() => {
		if (!eligibleTaxPayments || eligibleTaxPayments.length === 0) {
			return undefined;
		}
		return eligibleTaxPayments.map((p, idx) => {
			const rawAmountKopecks = p.amountKopecks;
			const amountKopecks =
				typeof rawAmountKopecks === "bigint"
					? Number(rawAmountKopecks)
					: typeof rawAmountKopecks === "number" && Number.isFinite(rawAmountKopecks)
						? rawAmountKopecks
						: (parseStrictRublesToKopecks(p.amountRub ?? p.amount) ?? 0);
			const amountRub = kopecksToRubles(amountKopecks);
			const rawCode804n = p.code804n ? String(p.code804n).trim() : undefined;
			const serviceName = String(
				p.description ||
					p.serviceName ||
					"Стоматологические медицинские услуги",
			);
			const isExplicitlyExpensive =
				p.taxServiceCode === "2" ||
				p.taxCode === "2" ||
				Boolean(p.isExpensiveTreatment);
			const taxCode = isExplicitlyExpensive
				? ("2" as const)
				: classifyNdflServiceCode(serviceName, rawCode804n);
			const shortPaymentId = formatShortEntityCode(
				typeof p.id === "string" || typeof p.id === "number" ? String(p.id) : "",
				8,
			);
			return {
				id: String(p.id || `pay-${idx}`),
				dateIso: String(
					p.paidAt || p.createdAt || p.dateIso || new Date().toISOString(),
				),
				amountRub,
				amountKopecks,
				taxCode,
				serviceName,
				code804n:
					rawCode804n || (taxCode === "2" ? "A16.07.054" : "A16.07.002"),
				receiptNumber: p.receiptNumber?.trim() || (shortPaymentId ? `ПЛ-${shortPaymentId}` : "—"),
				fiscalDocumentNumber: p.fiscalDocumentNumber?.trim() || "—",
				fiscalSign: p.fiscalSign?.trim() || "—",
				isRefund: Boolean(p.status === "refunded" || p.isRefund),
			};
		});
	}, [eligibleTaxPayments]);
}
